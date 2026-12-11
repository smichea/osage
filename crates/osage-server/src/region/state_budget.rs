// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Pace volatile updates in a spatial world. A deferred key stores no payload.
//! Read its latest value from the simulation when the session can send it.
use super::*;

type Key = (u64, u32);

#[derive(Default)]
pub(super) struct Pending {
    since: BTreeMap<Key, u64>,
    credit: f64,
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
                candidates.push((since.saturating_sub(lead), rank, key.1 != schema::TRANSFORM, key));
            }
        }
        candidates.sort_unstable();
        let mut batch = StateDatagram { tick: clock.tick, server_time_us: clock.time_us, values: Vec::new() };
        self.credit = (self.credit + clock.allowance).min(clock.allowance);
        // Tag and maximum length prefix for the outer State message. Each value below pays its
        // actual protobuf tag, length and data. A large indivisible value borrows future ticks.
        let header = (batch.encoded_len() + 6) as f64;
        for (_, _, _, key) in candidates {
            if self.credit <= 0. {
                break;
            }
            let Some(value) = read(key) else {
                self.since.remove(&key);
                continue;
            };
            let n = value.encoded_len();
            let bytes = (1 + prost::length_delimiter_len(n) + n) as f64;
            let cost = bytes + if batch.values.is_empty() { header } else { 0. };
            if cost > self.credit && bytes + header <= clock.allowance {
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
    bytes_per_second: u32,
) {
    let Sessions { spatial: Some(scope), members, .. } = sessions else { return };
    let refresh = tick.is_multiple_of(hz);
    let mut dirty: HashMap<u64, Vec<u32>> = HashMap::new();
    for (id, transform, volatile) in replicated {
        if refresh || transform.is_changed() {
            dirty.entry(id.0).or_default().push(schema::TRANSFORM);
        }
        if let Some(volatile) = volatile.filter(|v| refresh || v.is_changed()) {
            dirty.entry(id.0).or_default().extend(volatile.0.keys());
        }
    }
    let clock = Frame { tick, time_us: now_us(), hz, allowance: f64::from(bytes_per_second) / hz as f64 };
    for (&session, view) in &mut scope.views {
        let state =
            view.budget.batch(&view.distance_order, anchors.0.get(&session).copied(), &dirty, &clock, |(id, kind)| {
                let (_, transform, volatile) = replicated.get(*index.entities.get(&id)?).ok()?;
                let bytes = if kind == schema::TRANSFORM {
                    transform_to_proto(&transform).encode_to_vec()
                } else {
                    volatile?.0.get(&kind)?.clone()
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
    fn crowd_stays_within_budget_and_a_deferred_actor_sends_its_latest_value() {
        let mut pending = Pending::default();
        let crowd: Vec<_> = (1..=32).collect();
        let all: HashMap<_, _> = crowd.iter().map(|&id| (id, vec![schema::TRANSFORM])).collect();
        let mut last_sent = BTreeMap::new();
        let mut bytes = 0;
        for tick in 1..=60 {
            let clock = Frame { tick, time_us: 1_800_000_000_000_000 + tick * 33333, hz: 30, allowance: 16_000. / 30. };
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
        let mut clock = Frame { tick: 1, time_us: 1, hz: 1, allowance: 85. };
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
        let mut clock = Frame { tick: 1, time_us: 1, hz: 30, allowance: 2. };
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
