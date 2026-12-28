// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Price a repeated walking acknowledgement in actual mixed Paris state envelopes.
use osage_sdk::{
    World, WorldEvent, intent,
    v0::{EntityComponent, Role, ServerMessage, StateDatagram, server_message::Message as Packet},
};
use osage_server::world::{Harness, SessionKind};
use osage_world_paris::{FixedParisWalk, ParisWorld, TICK_HZ, Walkers, proto, types, walk::Walk};
use prost::Message;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf, sync::Arc};

#[path = "walk_split_budget/service.rs"]
mod service;

#[derive(Clone, Copy)]
struct Target {
    actor: u64,
    pose: u32,
}

impl Target {
    fn matches(self, v: &EntityComponent) -> bool {
        v.entity == self.actor && v.component.as_ref().is_some_and(|c| c.r#type == self.pose)
    }
}

fn street(passers: usize) -> Walk {
    let patrols: Vec<_> = (0..passers)
        .map(|i| {
            let z = 2.0 + i as f32 * 1.5;
            [[-5., z], [5., z]]
        })
        .collect();
    let header = json!({"cell":0.5,"columns":32,"rows":168,"origin":[-8,-4],"start":[1,1,1],"patrols":patrols});
    Walk::parse(&header.to_string(), &vec![0; 32 * 168 * 4]).unwrap()
}

fn capture(walk: Walk, passers: usize) -> (Target, World, Vec<Option<StateDatagram>>) {
    capture_session(walk, passers, false)
}

fn capture_session(walk: Walk, passers: usize, second: bool) -> (Target, World, Vec<Option<StateDatagram>>) {
    let world = ParisWorld {
        walk: Arc::new(walk),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 0.,
        door: None,
        manifest_sha256: None,
    };
    let mut region = Harness::new(FixedParisWalk(world).with_admission_hint(true), TICK_HZ);
    let _peer = second.then(|| {
        let peer = region.join(SessionKind::Human, Role::Player, "peer");
        region.run(1);
        peer
    });
    let (session, mut feed) = region.join(SessionKind::Human, Role::Player, "walker");
    region.run(1);
    let mut replica = World::new(&region.welcome());
    while let Ok(m) = feed.try_recv() {
        replica.apply(&m);
    }
    let actor = replica.controlled_by("walker").unwrap();
    let target = Target { actor, pose: region.schema().id(types::WALK_POSE).unwrap() };
    let input = region.schema().id(types::WALK_STEPS).unwrap();
    let step = proto::Stroll { forward: 1., heading: 0.4, ..Default::default() };
    let mut steps = vec![step; 24];
    steps[..4].fill(proto::Stroll::default());
    region.send(session, intent(24, actor, input, &proto::WalkSteps { first: 1, steps }));
    let mut states = Vec::new();
    for n in 1..=15 {
        if n == 15 {
            region.send(session, intent(26, actor, input, &proto::WalkSteps { first: 25, steps: vec![step; 2] }));
        }
        region.run(1);
        let mut sample = None;
        while let Ok(m) = feed.try_recv() {
            if let Some(Packet::State(state)) = m.message {
                assert!(sample.is_none());
                assert!(state.server_time_us > 0);
                assert!(state.values.len() >= passers);
                sample = Some(state);
            }
        }
        let pose = sample
            .as_ref()
            .and_then(|state| state.values.iter().find(|v| target.matches(v)))
            .map(|v| proto::WalkPose::decode(v.component.as_ref().unwrap().value.as_slice()).unwrap());
        if n <= 12 || n == 15 {
            let expected = if n == 15 { (26, Some(26)) } else { (2 * n, Some(24)) };
            let pose = pose.unwrap();
            assert_eq!((pose.applied, pose.admitted_through), expected);
        } else if let Some(pose) = pose {
            assert_eq!((pose.applied, pose.admitted_through), (24, Some(24)));
        }
        states.push(sample);
    }
    (target, replica, states)
}

fn envelope(state: StateDatagram) -> ServerMessage {
    ServerMessage { message: Some(Packet::State(state)) }
}

fn with_values(state: &StateDatagram, values: Vec<EntityComponent>) -> StateDatagram {
    StateDatagram { tick: state.tick, server_time_us: state.server_time_us, values }
}

// Decode the real split, independently checking the ordered datagram and
// stream subsequences. Keep even an empty tick's clock publication.
fn split(state: &StateDatagram, max: usize) -> Vec<StateDatagram> {
    let (packets, fallback) = Harness::split_state(state, max);
    let (ordinary, oversized): (Vec<_>, Vec<_>) =
        state.values.iter().cloned().partition(|v| envelope(with_values(state, vec![v.clone()])).encoded_len() <= max);
    assert_eq!(fallback, oversized);
    let parts: Vec<_> = packets
        .into_iter()
        .map(|bytes| {
            assert!(bytes.len() <= max);
            let Some(Packet::State(part)) = ServerMessage::decode(bytes.as_slice()).unwrap().message else { panic!() };
            assert_eq!((part.tick, part.server_time_us), (state.tick, state.server_time_us));
            assert_eq!(envelope(part.clone()).encode_to_vec(), bytes);
            part
        })
        .collect();
    assert!(parts.iter().flat_map(|p| &p.values).eq(&ordinary));
    if state.values.is_empty() {
        assert_eq!(parts, std::slice::from_ref(state));
    }
    parts
}

fn bytes(parts: &[StateDatagram]) -> usize {
    parts.iter().map(|p| envelope(p.clone()).encoded_len()).sum()
}

#[derive(Debug)]
struct Budget {
    removed: usize,
    saved: usize,
    slots: usize,
    parts: usize,
    mixed: bool,
    standalone: usize,
    piggyback: Option<usize>,
}

// Eligibility for removal is restricted to two still-unsent states
// from this same session, actor, authority and cumulative component.
fn price(window: &[Option<StateDatagram>], target: Target, max: usize) -> Budget {
    let current = window[2].as_ref().unwrap();
    let parts = split(current, max);
    let matching: Vec<_> = current.values.iter().filter(|v| target.matches(v)).collect();
    assert_eq!(matching.len(), 1);
    let value = matching[0];
    let carrying = parts.iter().find(|p| p.values.contains(value)).unwrap();
    let standalone = bytes(&split(&with_values(current, vec![value.clone()]), max));
    let mut removed = 0;
    let mut saved = 0;
    let mut slots = 0;
    for old in window[..2].iter().flatten() {
        assert!(old.tick < current.tick);
        let original = split(old, max);
        let mut kept = old.clone();
        // An oversized pose already belongs to stream fallback. Its
        // removal cannot fund a datagram and must not change the stream.
        kept.values.retain(|v| !target.matches(v) || !original.iter().any(|p| p.values.contains(v)));
        removed += old.values.len() - kept.values.len();
        let reduced = split(&kept, max);
        slots += original.len() - reduced.len();
        saved += bytes(&original) - bytes(&reduced);
    }
    // Never combine distinct clocks or duplicate the pose in its own part.
    let piggyback = copies(&parts, value, max).map(|(_, cost)| cost).min();
    Budget { removed, saved, slots, parts: parts.len(), mixed: carrying.values.len() > 1, standalone, piggyback }
}

fn copies<'a>(
    parts: &'a [StateDatagram],
    value: &'a EntityComponent,
    max: usize,
) -> impl Iterator<Item = (StateDatagram, usize)> + 'a {
    parts.iter().filter(move |p| !p.values.contains(value)).filter_map(move |p| {
        let mut candidate = p.clone();
        candidate.values.push(value.clone());
        let packed = split(&candidate, max);
        (packed.len() == 1 && packed[0] == candidate)
            .then(|| (candidate, bytes(&packed) - envelope(p.clone()).encoded_len()))
    })
}

#[test]
fn mixed_states() {
    for n in [0, 16, 24, 32, 48] {
        let (target, _, states) = capture(street(n), n);
        for max in [1200, 1410] {
            for i in [0, 2, 12] {
                let b = price(&states[i..i + 3], target, max);
                println!("passers={n} max={max} start={i} {b:?}");
                assert_eq!((b.removed, b.slots, b.mixed), (2, 0, true));
                assert!(b.saved >= b.standalone);
                assert_eq!(b.parts > 1, b.piggyback.is_some());
                if let Some(cost) = b.piggyback {
                    assert!(cost < b.standalone);
                }
            }
        }
    }
}

#[test]
fn same_tick_copy_survives_either_loss_but_signals_twice_when_both_arrive() {
    let (target, replica, states) = capture(street(32), 32);
    let current = states[2].as_ref().unwrap();
    let parts = split(current, 1200);
    assert_eq!(parts.len(), 2);
    let value = current.values.iter().find(|v| target.matches(v)).unwrap();
    let original = parts.iter().find(|p| p.values.contains(value)).unwrap();
    let (copy, cost) = copies(&parts, value, 1200).next().unwrap();
    assert!(cost <= price(&states[..3], target, 1200).saved);
    for order in [vec![original], vec![&copy], vec![original, &copy], vec![&copy, original]] {
        let mut world = replica.clone();
        let mut changes = 0;
        for part in &order {
            for event in world.apply(&envelope((*part).clone())) {
                if matches!(event, WorldEvent::Changed { entity, type_name }
                    if entity == target.actor && type_name == types::WALK_POSE)
                {
                    changes += 1;
                }
            }
        }
        assert_eq!(changes, order.len());
        assert_eq!(world.tick(), current.tick);
        let pose = world.get::<proto::WalkPose>(target.actor, types::WALK_POSE).unwrap();
        assert_eq!(pose.encode_to_vec(), value.component.as_ref().unwrap().value);
    }
}

#[test]
#[ignore = "uses the local Grenelle manifest and its content-addressed walk grid"]
fn grenelle_encoded_budget() {
    let digest = |data: &[u8]| Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect::<String>();
    let path = PathBuf::from(std::env::var_os("OSAGE_WALK_MANIFEST").unwrap());
    let data = fs::read(&path).unwrap();
    assert_eq!(digest(&data), path.file_stem().unwrap().to_str().unwrap());
    let manifest: serde_json::Value = serde_json::from_slice(&data).unwrap();
    let asset = |key: &str| {
        let entry = &manifest["files"][key];
        let bytes = fs::read(path.parent().unwrap().parent().unwrap().join(entry["path"].as_str().unwrap())).unwrap();
        assert_eq!(digest(&bytes), entry["sha256"].as_str().unwrap());
        bytes
    };
    let walk = Walk::parse(std::str::from_utf8(&asset("walkHeader")).unwrap(), &asset("walkHeights")).unwrap();
    let (visitor, replica, snapshots) = capture_session(walk.clone(), 32, true);
    retirement_coverage(&replica, &snapshots);
    second_visitor(visitor, snapshots[2].clone().unwrap());
    let (target, _, states) = capture(walk, 32);
    byte_rate_sweep(&states[2..5], target);
    for i in [0, 2, 12] {
        let mut fits = 0;
        let mut first = 0;
        for max in 1200..=1410 {
            let b = price(&states[i..i + 3], target, max);
            assert_eq!((b.removed, b.slots, b.parts, b.mixed), (2, 0, 2, true));
            let parts = split(states[i + 2].as_ref().unwrap(), max);
            let carrier = parts.iter().position(|p| p.values.iter().any(|v| target.matches(v))).unwrap();
            first += usize::from(carrier == 0);
            fits += usize::from(b.piggyback.is_some_and(|cost| cost <= b.saved));
            if [1200, 1383, 1410].contains(&max) {
                let lengths = parts.iter().map(|p| envelope(p.clone()).encoded_len()).collect::<Vec<_>>();
                println!("Grenelle max={max} start={i} lengths={lengths:?} carrier={carrier} {b:?}");
                assert!(b.piggyback.is_some_and(|cost| cost <= b.saved));
            }
        }
        println!("Grenelle start={i} feasible={fits}/211 pose_in_first={first}/211");
    }
    let window = &states[12..15];
    for last in [false, true] {
        let mut sample = window.to_vec();
        if last {
            for state in sample.iter_mut().flatten() {
                state.values.sort_by_key(|v| target.matches(v));
            }
        }
        let mut direct = 0;
        let mut repacked = 0;
        let mut moved = 0;
        for max in 1200..=1410 {
            let credit = identical_credit(sample[0].as_ref().unwrap(), sample[1].as_ref().unwrap(), target, max);
            let budget = price(&sample, target, max);
            direct += usize::from(budget.piggyback.is_some_and(|cost| cost <= credit));
            if let Some(displaced) = repack(sample[2].as_ref().unwrap(), target, max, credit) {
                repacked += 1;
                moved += usize::from(displaced > 0);
            }
        }
        println!("Grenelle pose_last={last} identical credit direct={direct} repacked={repacked} moved={moved}");
        assert_eq!(repacked, 211);
    }
}

#[test]
fn an_exact_fit_can_free_a_slot_without_touching_another_actor_or_the_stream() {
    let (target, _, states) = capture(street(0), 0);
    let current = states[2].as_ref().unwrap();
    let walker = current.values.iter().find(|v| target.matches(v)).unwrap().clone();
    let mut other = walker.clone();
    other.entity += 1;
    let mut massive = other.clone();
    massive.entity += 1;
    massive.component.as_mut().unwrap().value = vec![7; 4096];
    let mut old = states[1].clone().unwrap();
    old.values.retain(|v| !target.matches(v));
    old.values.push(other.clone());
    let limit = envelope(old.clone()).encoded_len();
    old.values.push(walker);
    old.values.push(massive.clone());
    let mut window = [None, Some(old), Some(current.clone())];
    let budget = price(&window, target, limit);
    assert_eq!((budget.removed, budget.slots, budget.saved), (1, 1, budget.standalone));
    let state = window[1].as_mut().unwrap();
    state.values.retain(|v| !target.matches(v));
    let (parts, fallback) = Harness::split_state(state, limit);
    assert_eq!(fallback, [massive]);
    assert_eq!(parts.len(), 1);
    assert_eq!(parts[0].len(), limit);
    assert!(split(state, limit)[0].values.contains(&other));
    assert_eq!(split(state, limit - 1).len(), 2);
    assert_eq!(price(&window, target, limit).saved, 0);
}

#[test]
fn no_credit_from_a_pose_on_the_stream_or_a_full_sibling() {
    let (target, _, states) = capture(street(0), 0);
    let current = states[2].as_ref().unwrap();
    let mut old = states[1].clone().unwrap();
    let v = old.values.iter_mut().find(|v| target.matches(v)).unwrap();
    v.component.as_mut().unwrap().value.resize(4096, 0);
    let limit = envelope(current.clone()).encoded_len() - 1;
    let budget = price(&[None, Some(old), Some(current.clone())], target, limit);
    assert_eq!((budget.saved, budget.removed, budget.slots), (0, 0, 0));
    assert_eq!(budget.parts, 2);
    assert!(budget.piggyback.is_none());
}

// A causal alternative to removing two earlier poses after movement is
// known. Suppress only the second of two byte-identical acknowledgements.
// The admission hint is part of the comparison. Earlier losses are unknown.
fn identical_credit(previous: &StateDatagram, next: &StateDatagram, target: Target, max: usize) -> usize {
    assert!(previous.tick < next.tick);
    let pose = |s: &StateDatagram| s.values.iter().find(|v| target.matches(v)).cloned();
    let Some(value) = pose(next) else { return 0 };
    if pose(previous).as_ref() != Some(&value) {
        return 0;
    }
    let original = split(next, max);
    if !original.iter().any(|p| p.values.contains(&value)) {
        return 0;
    }
    let mut reduced = next.clone();
    reduced.values.retain(|v| !target.matches(v));
    bytes(&original) - bytes(&split(&reduced, max))
}

// When a sibling is full, try inserting the copy at the opposite end
// before splitting. Count the unrelated values displaced across the cut.
fn repack(current: &StateDatagram, target: Target, max: usize, credit: usize) -> Option<usize> {
    let parts = split(current, max);
    if parts.len() != 2 {
        return None;
    }
    let value = current.values.iter().find(|v| target.matches(v))?;
    let mut changed = current.clone();
    if parts[0].values.contains(value) {
        changed.values.push(value.clone());
    } else {
        changed.values.insert(0, value.clone());
    }
    let trial = split(&changed, max);
    if trial.len() != 2 || bytes(&trial) > bytes(&parts) + credit || !trial.iter().all(|p| p.values.contains(value)) {
        return None;
    }
    let before = parts[0].values.iter().filter(|v| !target.matches(v)).count();
    let after = trial[0].values.iter().filter(|v| !target.matches(v)).count();
    Some(before.abs_diff(after))
}

#[test]
fn an_unchanged_foot_with_a_new_hint_cannot_pay_for_a_copy() {
    let (target, _, states) = capture(street(32), 32);
    let previous = states[12].as_ref().unwrap();
    let mut next = states[13].clone().unwrap();
    let current = states[14].as_ref().unwrap();
    let credit = identical_credit(previous, &next, target, 1200);
    assert!(credit > 0);
    assert_eq!(repack(current, target, 1200, credit), Some(0));
    assert_eq!(repack(current, target, 1200, 0), None);
    let component = next.values.iter_mut().find(|v| target.matches(v)).unwrap().component.as_mut().unwrap();
    let mut pose = proto::WalkPose::decode(component.value.as_slice()).unwrap();
    pose.admitted_through = Some(pose.applied + 1);
    component.value = pose.encode_to_vec();
    assert_eq!(identical_credit(previous, &next, target, 1200), 0);
}

// Hold the lost slots fixed across both schedules. Start one tick before
// the last command drains so losing every idle report has a visible cost.
#[test]
fn spending_an_idle_reminder_trades_recovery_before_and_after_restart() {
    let (target, mut replica, states) = capture(street(32), 32);
    replica.apply(&envelope(states[10].clone().unwrap()));
    let max = 1200;
    let [last, idle, reminder, restart] = std::array::from_fn(|i| states[11 + i].as_ref().unwrap());
    assert_eq!(identical_credit(last, idle, target, max), identical_credit(idle, reminder, target, max));
    let credit = identical_credit(idle, reminder, target, max);
    let mut baseline = Vec::new();
    for state in [last, idle, reminder, restart] {
        let parts = split(state, max);
        assert_eq!(parts.len(), 2);
        baseline.extend(parts);
    }
    let mut trial = baseline.clone();
    // Keep unrelated components in exactly their original slots.
    for part in &mut trial[4..6] {
        part.values.retain(|v| !target.matches(v));
        assert!(!part.values.is_empty());
    }
    let pose = restart.values.iter().find(|v| target.matches(v)).unwrap();
    let (copy, cost) = copies(&baseline[6..], pose, max).next().unwrap();
    assert!(cost <= credit);
    let sibling = baseline[6..].iter().position(|p| !p.values.contains(pose)).unwrap();
    trial[6 + sibling] = copy;
    assert!(bytes(&trial) <= bytes(&baseline));
    let replay = |parts: &[StateDatagram], loss: u8| {
        let mut world = replica.clone();
        let mut applied = [0; 2];
        for (i, part) in parts.iter().enumerate() {
            if loss & (1 << i) == 0 {
                world.apply(&envelope(part.clone()));
            }
            if i == 5 || i == 7 {
                applied[(i - 5) / 2] = world.get::<proto::WalkPose>(target.actor, types::WALK_POSE).unwrap().applied;
            }
        }
        applied
    };
    let mut stale = 0;
    let mut improved = 0;
    let mut regressed = 0;
    for loss in 0..=u8::MAX {
        let [before, after] = replay(&baseline, loss);
        let [held, moving] = replay(&trial, loss);
        if held < before {
            assert!(loss.count_ones() >= 2);
            assert_eq!((held, before), (22, 24));
            stale += 1;
        }
        if moving > after {
            assert_eq!(moving, 26);
            improved += 1;
        }
        if moving < after {
            regressed += 1;
            assert_eq!(loss & 0b1100_0000, 0b1100_0000);
            assert_eq!((moving, after), (22, 24));
        }
    }
    assert_eq!((stale, improved, regressed), (32, 64, 8));
}

// A three-tick FIFO starting empty at first movement. Charge every byte
// before applying loss. The first draw deadline is 100 ms from preparation.
fn byte_rate_sweep(states: &[Option<StateDatagram>], target: Target) {
    let max = 1383;
    let mut parts = Vec::new();
    for state in states.iter().flatten() {
        let pair = split(state, max);
        assert_eq!(pair.len(), 2);
        assert!(pair[0].values.iter().any(|v| target.matches(v)));
        parts.extend(pair);
    }
    assert_eq!(parts.len(), 6);
    let pose = parts[0].values.iter().find(|v| target.matches(v)).unwrap();
    let (copy, cost) = copies(&parts[..2], pose, max).next().unwrap();
    let mut repeated = parts.clone();
    repeated[1] = copy;
    assert_eq!(bytes(&repeated), bytes(&parts) + cost);

    // Time units are 1/(3000 * rate) seconds, exact for 30 Hz and ms.
    let pair_bytes = bytes(&repeated[..2]) as u64;
    let lengths = std::array::from_fn(|i| envelope(parts[i].clone()).encoded_len() as u64);
    service::sweep(lengths, cost as u64);
    let threshold = |ms| (pair_bytes * 1000).div_ceil(ms);
    let first = threshold(20);
    let all = threshold(17);
    for rate in [57150, 60000, 80000, 96000, first - 1, first, 98000, 100000, all - 1, all, 120000] {
        let finish = |schedule: &[StateDatagram]| {
            let mut end = 0;
            schedule
                .iter()
                .enumerate()
                .map(|(i, part)| {
                    let ready = (i / 2) as u64 * 100 * rate;
                    end = end.max(ready) + 3000 * envelope(part.clone()).encoded_len() as u64;
                    end
                })
                .collect::<Vec<_>>()
        };
        let plain = finish(&parts);
        let trial = finish(&repeated);
        assert_eq!(plain[0], trial[0]);
        assert_eq!(trial[1] - plain[1], 3000 * cost as u64);
        let delay_us = |i: usize| (1000 * (trial[i] - plain[i])).div_ceil(3 * rate);
        let mut results = Vec::new();
        for propagation in [40, 80] {
            let mut gains = 0;
            let mut misses = 0;
            let mut regressions = 0;
            for jitter in 0..=3 {
                let limit = (100 - propagation - jitter) * 3 * rate;
                for loss in [0_u8, 1, 2, 4, 8, 16, 32, 3, 6, 12, 24, 48] {
                    let timely = |times: &[u64], duplicate| {
                        times
                            .iter()
                            .enumerate()
                            .any(|(i, &t)| (i % 2 == 0 || (duplicate && i == 1)) && loss & (1 << i) == 0 && t <= limit)
                    };
                    let before = timely(&plain, false);
                    let after = timely(&trial, true);
                    gains += usize::from(!before && after);
                    misses += usize::from(!after);
                    regressions += usize::from(before && !after);
                    if loss == 3 {
                        assert!(!after || before);
                    }
                }
            }
            if propagation == 80 {
                // A later tick cannot make this deadline. Only isolated
                // loss of the first part can be recovered by the copy.
                let expected = (17..=20).filter(|&ms| rate >= threshold(ms)).count();
                assert_eq!((gains, regressions), (expected, 0));
            }
            if trial[2] == plain[2] {
                assert_eq!(regressions, 0);
            }
            results.push((gains, misses, regressions));
        }
        println!(
            "Grenelle rate={rate} extra={cost} sibling_us={} next_us={} (gain,miss,regress)={results:?}",
            delay_us(1),
            delay_us(2)
        );
    }
}

// Match the frame-now visitor's entity and cursor widths. Move the
// acknowledgement to the tail as a controlled second-part placement.
// The other updates come from the harness, not a captured packet.
fn second_visitor(mut target: Target, mut state: StateDatagram) {
    state.tick = 4491;
    for v in &mut state.values {
        v.entity += 1037 - target.actor;
    }
    target.actor = 1037;
    state.values.sort_by_key(|v| target.matches(v));
    let value = state.values.last_mut().unwrap();
    assert!(target.matches(value));
    value.component.as_mut().unwrap().value = proto::WalkPose {
        unimpeded_steps: None,
        current_translation: false,
        applied: 5642,
        admitted_through: Some(5664),
        x: 125.86828,
        y: 0.12,
        z: 150.24908,
    }
    .encode_to_vec();
    let value = value.clone();
    let max = 1383;
    let parts = split(&state, max);
    assert_eq!(parts.len(), 2);
    assert!(parts[1].values.contains(&value));
    assert!(copies(&parts, &value, max).next().is_none());
    let mut trial = state.clone();
    trial.values.insert(0, value.clone());
    let repeated = split(&trial, max);
    assert_eq!(repeated.len(), 2);
    assert!(repeated.iter().all(|p| p.values.contains(&value)));
    let cost = bytes(&repeated) - bytes(&parts);
    let shifted = bytes(&repeated[1..]) - bytes(&parts[1..]);
    let boundary = parts[0].values.last().unwrap();
    assert_eq!(repeated[1].values[0], *boundary);
    assert_ne!(boundary.entity, target.actor);
    assert_eq!(repack(&state, target, max, cost), Some(1));
    let lengths = |parts: &[StateDatagram]| parts.iter().map(|p| envelope(p.clone()).encoded_len()).collect::<Vec<_>>();
    println!("Visitor sizes={:?} repeated={:?} cost={cost} shifted={shifted}", lengths(&parts), lengths(&repeated));
    assert_eq!((cost, shifted), (32, 57));
}

#[test]
fn reversing_intact_datagrams_changes_pose_order_but_not_final_components() {
    let (target, replica, states) = capture_session(street(32), 32, true);
    let mut state = states[2].clone().unwrap();
    // Exercise the second-part placement seen on the recorded visits.
    state.values.sort_by_key(|v| target.matches(v));
    let (packets, stream) = Harness::split_state(&state, 1200);
    assert!(stream.is_empty());
    assert_eq!(packets.len(), 2);
    let receive = |order: [usize; 2]| {
        let mut world = replica.clone();
        let mut changes = [0; 2];
        for (i, packet) in order.into_iter().enumerate() {
            let message = ServerMessage::decode(packets[packet].as_slice()).unwrap();
            let Some(Packet::State(part)) = &message.message else { panic!() };
            assert_eq!((part.tick, part.server_time_us), (state.tick, state.server_time_us));
            for event in world.apply(&message) {
                if matches!(event, WorldEvent::Changed { entity, type_name }
                    if entity == target.actor && type_name == types::WALK_POSE)
                {
                    changes[i] += 1;
                }
            }
            assert_eq!(world.tick(), state.tick);
        }
        (changes, component_bytes(&world))
    };
    let (normal, before) = receive([0, 1]);
    let (reversed, after) = receive([1, 0]);
    assert_eq!(normal, [0, 1]);
    assert_eq!(reversed, [1, 0]);
    assert_eq!(before, after);
}

fn component_bytes(world: &World) -> std::collections::BTreeMap<(u64, String), Vec<u8>> {
    let mut components = std::collections::BTreeMap::new();
    for entity in world.entities() {
        for (name, value) in world.components(entity) {
            components.insert((entity, name.to_owned()), value.to_vec());
        }
    }
    components
}

// One uninterrupted session, stable entities and complete component values.
// A key match checks coverage only. Losing a replacement can still erase an update.
fn covered_by(old: &StateDatagram, replacements: &[StateDatagram]) -> bool {
    !old.values.is_empty()
        && old.values.iter().all(|v| {
            v.component.as_ref().is_some_and(|c| {
                replacements.iter().any(|part| {
                    part.tick > old.tick
                        && part.values.iter().any(|new| {
                            new.entity == v.entity && new.component.as_ref().is_some_and(|n| n.r#type == c.r#type)
                        })
                })
            })
        })
}

fn retirement_coverage(replica: &World, states: &[Option<StateDatagram>]) {
    let batches: Vec<_> = states.iter().map(|state| split(state.as_ref().unwrap(), 1383)).collect();
    for end in [4, 14] {
        let current = &batches[end];
        assert_eq!(current.len(), 2);
        let older = &batches[end - 4..end];
        let count = |parts: &[StateDatagram]| older.iter().flatten().filter(|old| covered_by(old, parts)).count();
        let total = older.iter().flatten().count();
        let full = count(current);
        let first = count(&current[..1]);
        let second = count(&current[1..]);
        assert_eq!((total, full, first, second), (8, 8, 4, 4));
        let receive = |retire: bool, parts: &[StateDatagram]| {
            let mut world = replica.clone();
            let prefix = if retire { end - 4 } else { end };
            for part in batches[..prefix].iter().flatten().chain(parts) {
                world.apply(&envelope(part.clone()));
            }
            component_bytes(&world)
        };
        let differences = |parts: &[StateDatagram]| {
            let control = receive(false, parts);
            let trial = receive(true, parts);
            assert!(trial.keys().all(|key| control.contains_key(key)));
            control.iter().filter(|(key, value)| trial.get(key) != Some(value)).count()
        };
        let changed = [differences(current), differences(&current[..1]), differences(&current[1..]), differences(&[])];
        println!(
            "Retirement end={end} total={total} full={full} first={first} second={second} differences={changed:?}"
        );
        assert_eq!(changed[0], 0);
        assert!(changed[1] > 0 && changed[2] > 0);
    }
}

#[test]
fn retirement_requires_every_older_key_at_a_later_tick() {
    let (_, replica, states) = capture_session(street(32), 32, true);
    retirement_coverage(&replica, &states);
    let old = &split(states[0].as_ref().unwrap(), 1383)[0];
    assert!(!covered_by(old, std::slice::from_ref(old)));
    let mut newer = old.clone();
    newer.tick += 1;
    assert!(covered_by(old, std::slice::from_ref(&newer)));
    let mut missing = newer.clone();
    missing.values.pop();
    assert!(!covered_by(old, &[missing]));
    newer.values[0].component.as_mut().unwrap().r#type = u32::MAX;
    assert!(!covered_by(old, &[newer]));
}
