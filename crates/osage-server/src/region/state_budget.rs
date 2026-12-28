// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Pace volatile updates in a spatial world. A deferred key stores no payload.
//! Read its latest value from the simulation when the session can send it.
use super::*;
use std::{cmp::Reverse, collections::BinaryHeap};

type Key = (u64, u32);

#[derive(Default)]
pub(super) struct Pending {
    since: BTreeMap<Key, u64>,
    credit: f64,
    yield_prefix: bool,
}

fn value_cost(value: &EntityComponent) -> f64 {
    let n = value.encoded_len();
    (1 + prost::length_delimiter_len(n) + n) as f64
}

impl Pending {
    pub(super) fn retain(&mut self, mut visible: impl FnMut(u64) -> bool) {
        self.since.retain(|(entity, _), _| visible(*entity));
    }

    fn batch(
        &mut self,
        ordered: &[u64],
        anchor: Option<u64>,
        dirty: &HashMap<u64, Vec<u32>>,
        clock: &Frame,
        read: impl FnMut(Key) -> Option<EntityComponent>,
    ) -> StateDatagram {
        self.select::<true>(ordered, anchor, dirty, clock, read)
    }

    fn select<const LAZY: bool>(
        &mut self,
        ordered: &[u64],
        anchor: Option<u64>,
        dirty: &HashMap<u64, Vec<u32>>,
        clock: &Frame,
        mut read: impl FnMut(Key) -> Option<EntityComponent>,
    ) -> StateDatagram {
        let mut candidates = Vec::new();
        for (rank, &entity) in ordered.iter().enumerate() {
            for &kind in dirty.get(&entity).into_iter().flatten() {
                self.since.entry((entity, kind)).or_insert(clock.tick);
            }
            // Age wins between actors. Give the local predictor's acknowledgments a head start.
            let lead = if Some(entity) == anchor { clock.hz.div_ceil(2) } else { 0 };
            for (&key, since) in self.since.range((entity, 0)..=(entity, u32::MAX)) {
                let due = if Some(entity) != anchor && Some(key.1) == clock.background {
                    // Effective age is half the elapsed ticks. Keep the true due tick
                    // as a tie breaker when two background ages round together.
                    since + clock.tick.saturating_sub(*since).div_ceil(2)
                } else {
                    since.saturating_sub(lead)
                };
                candidates.push((
                    due,
                    if Some(entity) != anchor && Some(key.1) == clock.background { *since } else { 0 },
                    rank,
                    key.1 != schema::TRANSFORM,
                    key,
                ));
            }
        }
        // Preserve the full priority tuple. A crowded view usually sends only
        // a few values before the next one exhausts its byte allowance.
        let mut heap = BinaryHeap::new();
        if LAZY && candidates.len() > 64 {
            heap = std::mem::take(&mut candidates).into_iter().map(Reverse).collect();
        } else {
            candidates.sort_unstable();
        }
        let next = candidates.into_iter().chain(std::iter::from_fn(|| heap.pop().map(|Reverse(key)| key)));
        let mut batch = StateDatagram { tick: clock.tick, server_time_us: clock.time_us, values: Vec::new() };
        self.credit = (self.credit + clock.allowance).min(clock.allowance);
        // Tag and maximum length prefix for the outer State message. Each value below pays its
        // actual protobuf tag, length and data. A large indivisible value borrows future ticks.
        let header = (batch.encoded_len() + 6) as f64;
        // The age lead alone runs out under sustained crowd load. Bound the
        // predictor prefix and give a blocked large value a full turn next time.
        let mut prefix = 0.;
        let mut preferred = [None; 2];
        if !std::mem::take(&mut self.yield_prefix)
            && let (Some(actor), Some(pose)) = (anchor, clock.background)
            && ordered.contains(&actor)
        {
            for (slot, kind) in [schema::TRANSFORM, pose].into_iter().enumerate() {
                let key = (actor, kind);
                if self.since.contains_key(&key)
                    && let Some(value) = read(key)
                {
                    let cost = value_cost(&value) + if batch.values.is_empty() { header } else { 0. };
                    if cost <= self.credit && prefix + cost <= clock.allowance / 2. {
                        batch.values.push(value);
                        self.since.remove(&key);
                        self.credit -= cost;
                        prefix += cost;
                        preferred[slot] = Some(key);
                    }
                }
            }
        }
        for (_, _, _, _, key) in next {
            if prefix > 0. && preferred.contains(&Some(key)) {
                continue;
            }
            if self.credit <= 0. {
                break;
            }
            let Some(value) = read(key) else {
                self.since.remove(&key);
                continue;
            };
            let bytes = value_cost(&value);
            let cost = bytes + if batch.values.is_empty() { header } else { 0. };
            if cost > self.credit && bytes + header <= clock.allowance {
                self.yield_prefix = prefix > 0. && bytes + prefix > clock.allowance;
                break;
            }
            batch.values.push(value);
            self.since.remove(&key);
            self.credit -= cost;
        }
        batch
    }
}

struct Frame {
    background: Option<u32>,
    tick: u64,
    time_us: u64,
    hz: u64,
    allowance: f64,
}

pub(super) fn publish(
    prepared: &mut PreparedState,
    sessions: &mut Sessions,
    replicated: &Query<Moving>,
    index: &Index,
    anchors: &InterestAnchors,
    (tick, hz): (u64, u64),
    (bytes_per_second, background, projection): (u32, Option<u32>, Option<&crate::world::RemoteVolatileProjection>),
) {
    let Sessions { spatial: Some(scope), members, .. } = sessions else { return };
    let refresh = tick.is_multiple_of(hz);
    let mut dirty: HashMap<u64, Vec<u32>> = HashMap::new();
    for (id, transform, volatile, period) in replicated {
        if refresh || transform.is_changed() || super::due(tick, id.0, period) {
            dirty.entry(id.0).or_default().push(schema::TRANSFORM);
        }
        if let Some(volatile) = volatile.filter(|v| refresh || v.is_changed()) {
            dirty.entry(id.0).or_default().extend(volatile.0.keys());
        }
    }
    let clock = Frame { background, tick, time_us: now_us(), hz, allowance: f64::from(bytes_per_second) / hz as f64 };
    for (&session, view) in &mut scope.views {
        let anchor = anchors.0.get(&session).copied();
        let state = view.budget.batch(&view.distance_order, anchor, &dirty, &clock, |(id, kind)| {
            let (_, transform, volatile, _) = replicated.get(*index.entities.get(&id)?).ok()?;
            let bytes = if kind == schema::TRANSFORM {
                let mut pose = transform_to_proto(&transform);
                if members[&session].state_identity_defaults {
                    osage_proto::projection::omit_identity(&mut pose);
                }
                pose.encode_to_vec()
            } else {
                let mut bytes = volatile?.0.get(&kind)?.clone();
                if Some(id) != anchor
                    && let Some(rule) = projection.filter(|rule| rule.kind == kind)
                {
                    (rule.project)(&mut bytes, transform.translation);
                }
                bytes
            };
            Some(EntityComponent { entity: id, component: Some(wire(kind, bytes)) })
        });
        if state.values.is_empty() {
            continue;
        }
        let message = if members[&session].snapshot_tick_floor {
            ToGateway::Send { session, message: ServerMessage { message: Some(server_message::Message::State(state)) } }
        } else {
            ToGateway::SendReliableState { session, state }
        };
        prepared.push(members, message);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample((entity, kind): Key, size: usize, marker: u8) -> Option<EntityComponent> {
        Some(EntityComponent { entity, component: Some(wire(kind, vec![marker; size])) })
    }

    #[test]
    fn lazy_selection_matches_sort_through_churn_and_debt() {
        let (mut reference, mut trial) = (Pending::default(), Pending::default());
        let mut ids = (1..=192).collect::<Vec<_>>();
        let mut borrowed = false;
        for tick in 1..=400 {
            ids.rotate_left(7);
            let visible = &ids[..[16, 32, 33, 64, 192, 192, 192][tick as usize % 7]];
            let dirty = visible.iter().map(|&id| (id, vec![schema::TRANSFORM, 200])).collect();
            let frame = Frame {
                background: (tick % 4 != 0).then_some(200),
                tick,
                time_us: tick * 33333,
                hz: 30,
                allowance: 480.,
            };
            let anchor = (tick % 5 != 0).then_some(visible[3]);
            let read = |key: Key| {
                let v = (key.0 + u64::from(key.1) + tick) % 31;
                let size = match v {
                    0 => return None,
                    1 => 650,
                    2 => 430,
                    _ => v as usize + 20,
                };
                sample(key, size, tick as u8)
            };
            reference.retain(|id| visible.contains(&id));
            trial.retain(|id| visible.contains(&id));
            let expected = reference.select::<false>(visible, anchor, &dirty, &frame, read);
            let actual = trial.batch(visible, anchor, &dirty, &frame, read);
            assert_eq!(actual, expected, "tick {tick}");
            assert_eq!(trial.since, reference.since);
            assert_eq!(trial.credit, reference.credit);
            assert_eq!(trial.yield_prefix, reference.yield_prefix);
            borrowed |= trial.credit < 0.;
        }
        assert!(borrowed);
    }

    #[test]
    #[ignore = "release timing comparison of complete reader batches"]
    fn measure_selection() {
        for count in [16, 192] {
            let ids = (1..=count).collect::<Vec<_>>();
            let dirty = ids.iter().map(|&id| (id, vec![schema::TRANSFORM, 200])).collect();
            let mut timings = [Vec::new(), Vec::new()];
            for round in 0..12 {
                for index in [round % 2, 1 - round % 2] {
                    let mut pending = Pending::default();
                    let start = std::time::Instant::now();
                    for tick in 1..=1000 {
                        let frame =
                            Frame { background: Some(200), tick, time_us: tick * 33333, hz: 30, allowance: 480. };
                        let read = |key| sample(key, 41, tick as u8);
                        std::hint::black_box(if index == 0 {
                            pending.select::<false>(&ids, Some(1), &dirty, &frame, read)
                        } else {
                            pending.batch(&ids, Some(1), &dirty, &frame, read)
                        });
                    }
                    if round >= 1 {
                        timings[index].push(start.elapsed().as_nanos() / 1000);
                    }
                }
            }
            for times in &mut timings {
                times.sort_unstable();
            }
            eprintln!("{count} actors, median ns per reader sort={} lazy={}", timings[0][5], timings[1][5]);
        }
    }

    #[test]
    fn predictor_survives_a_resident_crowd_and_yields_to_a_large_remote_value() {
        const POSE: u32 = 200;
        let ids = (1..=192).collect::<Vec<_>>();
        let dirty = ids.iter().map(|&id| (id, vec![schema::TRANSFORM, POSE])).collect();
        let mut pending = Pending::default();
        let mut seen = std::collections::BTreeSet::new();
        let mut large = false;
        for tick in 1..=300 {
            let frame = Frame { background: Some(POSE), tick, time_us: tick * 33333, hz: 30, allowance: 480. };
            let batch = pending.batch(&ids, Some(1), &dirty, &frame, |key| {
                let size = if tick > 200 && key == (2, schema::TRANSFORM) { 430 } else { 41 };
                sample(key, size, tick as u8)
            });
            assert!(
                ServerMessage { message: Some(server_message::Message::State(batch.clone())) }.encoded_len() <= 480
            );
            if tick <= 200 {
                assert_eq!(batch.values.iter().filter(|v| v.entity == 1).count(), 2);
            }
            for value in batch.values {
                let component = value.component.unwrap();
                assert!(seen.insert((tick, value.entity, component.r#type)));
                large |= component.value.len() == 430;
            }
        }
        assert!(large);
        assert!(ids.iter().all(|id| seen.iter().any(|(_, entity, kind)| entity == id && *kind == POSE)));
    }

    #[test]
    fn background_copies_yield_to_motion_but_still_drain_under_continuous_pressure() {
        const POSE: u32 = 200;
        let ids = (1..=64).collect::<Vec<_>>();
        let dirty = ids.iter().map(|&id| (id, vec![schema::TRANSFORM, POSE])).collect();
        let simulate = |background| {
            let mut pending = Pending::default();
            let mut sent = BTreeMap::new();
            let mut totals = [0; 2];
            let mut longest = [0; 2];
            for tick in 1..=300 {
                let frame =
                    Frame { background, tick, time_us: 1_800_000_000_000_000 + tick * 33333, hz: 30, allowance: 480. };
                let batch = pending.batch(&ids, Some(1), &dirty, &frame, |key| {
                    sample(key, if key.1 == POSE { 22 } else { 41 }, tick as u8)
                });
                assert!(
                    ServerMessage { message: Some(server_message::Message::State(batch.clone())) }.encoded_len() <= 480
                );
                assert_eq!(batch.values.iter().filter(|v| v.entity == 1).count(), 2);
                for value in batch.values {
                    let part = value.component.unwrap();
                    assert_eq!(part.value[0], tick as u8);
                    let class = usize::from(part.r#type == POSE);
                    let last = sent.insert((value.entity, part.r#type), tick).unwrap_or(0);
                    if value.entity != 1 {
                        totals[class] += 1;
                        longest[class] = longest[class].max(tick - last);
                    }
                }
            }
            assert_eq!(sent.len(), 128);
            assert!(sent.values().all(|last| 300 - last < 30));
            (totals, longest)
        };
        let baseline = simulate(None);
        let weighted = simulate(Some(POSE));
        assert!(weighted.0[0] > baseline.0[0], "{baseline:?} {weighted:?}");
        assert!(weighted.1[0] < baseline.1[0], "{baseline:?} {weighted:?}");
        assert!(weighted.1[1] < 30, "{weighted:?}");
    }

    #[test]
    fn crowd_stays_within_budget_and_a_deferred_actor_sends_its_latest_value() {
        let mut pending = Pending::default();
        let crowd: Vec<_> = (1..=32).collect();
        let all: HashMap<_, _> = crowd.iter().map(|&id| (id, vec![schema::TRANSFORM])).collect();
        let mut last_sent = BTreeMap::new();
        let mut bytes = 0;
        for tick in 1..=60 {
            let clock = Frame {
                background: None,
                tick,
                time_us: 1_800_000_000_000_000 + tick * 33333,
                hz: 30,
                allowance: 16_000. / 30.,
            };
            let state = pending.batch(&crowd, Some(1), &all, &clock, |key| sample(key, 60, tick as u8));
            let ids: Vec<_> = state.values.iter().map(|v| v.entity).collect();
            assert!(ids.contains(&1), "local input must be acknowledged on each tick of this visit");
            if tick == 1 {
                assert_eq!(ids, crowd[..ids.len()]);
            }
            for value in &state.values {
                assert_eq!(value.component.as_ref().unwrap().value[0], tick as u8);
                last_sent.insert(value.entity, tick);
            }
            bytes += ServerMessage { message: Some(server_message::Message::State(state)) }.encoded_len();
            if tick % 30 == 0 {
                assert!(bytes <= 16_000);
                assert_eq!(last_sent.len(), crowd.len());
                assert!(last_sent.values().all(|last| tick - last < 10));
                bytes = 0;
            }
        }
    }

    #[test]
    fn one_shot_keys_drain_without_new_input_and_a_leave_cancels_deferred_work() {
        let mut pending = Pending::default();
        let ids = [1, 2, 3, 4];
        let dirty = ids.into_iter().map(|id| (id, vec![schema::TRANSFORM])).collect();
        let mut clock = Frame { background: None, tick: 1, time_us: 1, hz: 1, allowance: 85. };
        let first = pending.batch(&ids, None, &dirty, &clock, |k| sample(k, 50, 1));
        assert_eq!(first.values.len(), 1);
        assert_eq!(first.values[0].entity, 1);
        pending.retain(|id| id != 2);
        let mut delivered = vec![];
        for tick in 2..=8 {
            clock.tick = tick;
            let batch = pending.batch(&[1, 3, 4], None, &HashMap::new(), &clock, |k| sample(k, 50, 9));
            for v in batch.values {
                assert_eq!(v.component.unwrap().value[0], 9);
                delivered.push(v.entity);
            }
        }
        assert_eq!(delivered, [3, 4]);
    }

    #[test]
    fn an_indivisible_value_pays_back_future_ticks_even_below_one_header_per_tick() {
        let mut pending = Pending::default();
        let dirty = HashMap::from([(7, vec![20])]);
        let mut clock = Frame { background: None, tick: 1, time_us: 1, hz: 30, allowance: 2. };
        let mut sent = Vec::new();
        for tick in 1..=100 {
            clock.tick = tick;
            let batch = pending.batch(&[7], None, &dirty, &clock, |k| sample(k, 75, 1));
            if !batch.values.is_empty() {
                sent.push(tick);
            }
        }
        assert!((2..=3).contains(&sent.len()));
        assert!(sent.windows(2).all(|pair| pair[1] - pair[0] > 40));
    }
}
