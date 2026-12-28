// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay the same numbered Chromium controls through actual fixed Paris player and passer systems.
use osage_sdk::{intent, v0::Role};
use osage_server::world::{
    Discrete, Harness, Replicated, SessionKind, Volatile,
    bevy::prelude::{Quat, Transform, Vec3},
};
use osage_world_paris::{
    FixedParisWalk, ParisWorld, TICK_HZ, WalkTick, Walkers, proto, types,
    walk::{RADIUS, WALK, Walk},
};
use prost::Message;
use serde_json::json;
use std::sync::Arc;

// Run-length encoding of every numbered physical row in the preserved WebSocket capture.
// SHA-256 b9292b98c6e5dbb8ba2df7ee16a2e33db030c543641bc591a59a0947cb4266e8.
// The source script used forward, release, a stationary turn and forward again; neither strafe nor run was used.
fn recorded(sequence: u64) -> proto::Stroll {
    assert!((1..=506).contains(&sequence));
    proto::Stroll {
        forward: if (12..120).contains(&sequence) || (165..493).contains(&sequence) { 1. } else { 0. },
        heading: if sequence < 148 { -2.5688338 } else { -2.6488338 },
        ..Default::default()
    }
}

fn grid(wall: bool) -> Arc<Walk> {
    let n = 80;
    let header = json!({
        "cell": 0.25, "columns": n, "rows": n, "origin": [-8., -8.], "start": [0., 0., 0.],
        "patrols": [[[1.65, 1.75], [-2.5, 1.75]], [[-2.5, -3.], [2.5, -3.]]]
    });
    let mut heights = Vec::with_capacity(n * n * 4);
    for z in 0..n {
        let height = if wall && z == 48 { f32::NAN } else { 0. };
        for _ in 0..n {
            heights.extend_from_slice(&height.to_le_bytes());
        }
    }
    Arc::new(Walk::parse(&header.to_string(), &heights).unwrap())
}

#[derive(Debug, PartialEq)]
struct Frame {
    position: Vec3,
    rotation: Quat,
    applied: u64,
    passers: Vec<(u64, Vec3, Quat)>,
    distance: f64,
    cumulative: f64,
}

fn packet(source_tick: usize) -> proto::WalkSteps {
    let first = 2 * source_tick as u64 + 1;
    proto::WalkSteps { first, steps: vec![recorded(first), recorded(first + 1)] }
}

// Each entry carries the bytes arriving at this region tick. Delaying every remaining
// packet by one tick gives the same wire as a producer that paused for exactly one tick.
type Wire = Vec<Option<Vec<u8>>>;

fn wire(gap: Option<usize>, ticks: usize) -> Wire {
    (0..ticks)
        .map(|t| {
            if gap == Some(t) {
                return None;
            }
            let source_tick = t - usize::from(gap.is_some_and(|k| t > k));
            (source_tick < 253).then(|| packet(source_tick).encode_to_vec())
        })
        .collect()
}

// Leave exactly one of the two physical slots empty, then continue with the next
// two numbered inputs each tick. One extra application would cover this entire deficit.
fn one_empty_slot(gap: usize, ticks: usize) -> Wire {
    let mut first = 1;
    (0..ticks)
        .map(|t| {
            let count = if t == gap { 1 } else { 2 };
            let end = (first + count).min(507);
            if first == end {
                return None;
            }
            let packet = proto::WalkSteps { first, steps: (first..end).map(recorded).collect() };
            first = end;
            Some(packet.encode_to_vec())
        })
        .collect()
}

type Feed = tokio::sync::mpsc::UnboundedReceiver<osage_sdk::v0::ServerMessage>;

fn new_region(grid: &Arc<Walk>) -> (Harness, u64, Feed) {
    let world = ParisWorld {
        walk: grid.clone(),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 0.,
        door: None,
        manifest_sha256: None,
    };
    let mut region = Harness::new(FixedParisWalk(world), TICK_HZ);
    let (session, feed) = region.join(SessionKind::Human, Role::Player, "recording");
    region.run(1);
    (region, session, feed)
}

fn replay(grid: &Arc<Walk>, arrivals: &[Option<Vec<u8>>]) -> Vec<Frame> {
    let (mut region, session, _feed) = new_region(grid);
    advance(&mut region, session, 0., arrivals)
}

fn advance(region: &mut Harness, session: u64, mut cumulative: f64, arrivals: &[Option<Vec<u8>>]) -> Vec<Frame> {
    let walker = region.schema().id(types::WALKER).unwrap();
    let input = region.schema().id(types::WALK_STEPS).unwrap();
    let pose = region.schema().id(types::WALK_POSE).unwrap();
    let world = region.app.world_mut();
    let mut query = world.query::<(&Replicated, &Discrete, &Transform, Option<&Volatile>)>();
    let actor = query
        .iter(world)
        .find(|(_, d, _, _)| d.get::<proto::Walker>(walker).is_some_and(|w| !w.passer_by))
        .unwrap()
        .0
        .0;
    let mut timeline = Vec::with_capacity(arrivals.len());
    for bytes in arrivals {
        if let Some(bytes) = bytes {
            let steps = proto::WalkSteps::decode(bytes.as_slice()).unwrap();
            region.send(session, intent(steps.first + steps.steps.len() as u64 - 1, actor, input, &steps));
        }
        region.run(1);
        let world = region.app.world();
        let work = world.resource::<WalkTick>();
        assert_eq!((work.substeps, work.player_steps, work.passer_steps), (2, 2, 4));
        assert!((work.simulated_seconds - 1. / 30.).abs() < 1e-8);
        assert!(work.player_distance_m <= f64::from(WALK) / 30. + 1e-5);
        cumulative += work.player_distance_m;
        let (_, _, player, state) = query.iter(world).find(|(id, _, _, _)| id.0 == actor).unwrap();
        let applied = state.unwrap().get::<proto::WalkPose>(pose).map_or(0, |p| p.applied);
        let mut passers: Vec<_> = query
            .iter(world)
            .filter(|(_, d, _, _)| d.get::<proto::Walker>(walker).is_some_and(|w| w.passer_by))
            .map(|(id, _, t, _)| (id.0, t.translation, t.rotation))
            .collect();
        passers.sort_unstable_by_key(|p| p.0);
        assert_eq!(passers.len(), 2);
        timeline.push(Frame {
            position: player.translation,
            rotation: player.rotation,
            applied,
            passers,
            distance: work.player_distance_m,
            cumulative,
        });
    }
    timeline
}

fn passer_error(a: &Frame, b: &Frame, index: usize) -> f32 {
    assert_eq!(a.passers[index].0, b.passers[index].0);
    a.passers[index].1.distance(b.passers[index].1)
}

#[test]
fn a_missing_slot_has_two_indistinguishable_histories_and_published_contacts() {
    let terrain = grid(true);
    let on_time = wire(None, 254);
    let reference = replay(&terrain, &on_time);
    let clear = replay(&grid(false), &on_time);
    let stop = &reference[60..73];
    assert!(stop.iter().all(|f| f.position == stop[0].position && f.distance == 0.));
    assert_eq!(reference[72].position, reference[75].position);
    assert!(reference[72].rotation.angle_between(reference[75].rotation) > 0.075);
    assert!(reference.iter().all(|f| f.position.z < 4. - RADIUS + 1e-4));
    assert!(clear.last().unwrap().position.z > reference.last().unwrap().position.z + 2.);
    assert_eq!(reference.last().unwrap().applied, 506);

    // Sweep every tick in the first continuous walking spell that contains two moving samples.
    let mut observations = Vec::new();
    let mut worst = (0, 0_f32);
    let mut single_worst = (0, 0_f32, 0_f32);
    for gap in 6..59 {
        let delayed = wire(Some(gap), gap + 2);
        let mut late_network = on_time[..gap].to_vec();
        late_network.push(None);
        late_network.push(on_time[gap].clone());
        assert_eq!(delayed, late_network);
        let causal = replay(&terrain, &delayed);
        assert_eq!(reference[..gap], causal[..gap]);
        assert_eq!(causal[gap].distance, 0.);
        assert_eq!(causal[gap].applied + 2, reference[gap].applied);
        let k = gap + 1;
        // Repairing only the late player's endpoint here leaves the other actor on its causal path.
        let published = passer_error(&reference[gap], &causal[gap], 0);
        let current = passer_error(&reference[k], &causal[k], 0);
        let correction = causal[gap].position.distance(reference[k].position);
        let single = replay(&terrain, &one_empty_slot(gap, k + 1));
        assert_eq!(single[gap].applied + 1, reference[gap].applied);
        let single_gap = passer_error(&reference[k], &single[k], 0);
        let single_jump = single[gap].position.distance(reference[k].position);
        if single_gap > single_worst.1 {
            single_worst = (gap, single_gap, single_jump);
        }
        observations.push(json!({"gap_tick":gap,"published_passer_m":published,"next_passer_m":current,
                                 "player_only_jump_m":correction,"one_slot_published_m":passer_error(&reference[gap],&single[gap],0),"one_slot_later_m":single_gap,"one_slot_jump_m":single_jump}));
        if current > worst.1 {
            worst = (gap, current);
        }
    }
    assert!(worst.1 > 0.001, "no active passer interaction in sweep: {worst:?}");
    assert!(single_worst.1 > 0.001 && single_worst.2 > WALK / 30. * 1.4, "{single_worst:?}");
    let hit =
        reference.iter().zip(&clear).position(|(blocked, open)| open.position.z > blocked.position.z + 0.001).unwrap();
    // These empty ticks have different physical meanings despite the same number of missing samples.
    let mut events = Vec::new();
    for (label, k) in
        [("last_forward_then_stop", 59), ("settled_stop", 65), ("turn_while_stopped", 73), ("first_wall_contact", hit)]
    {
        let causal = replay(&terrain, &wire(Some(k), k + 2));
        let position_gap = causal[k].position.distance(reference[k].position);
        let heading_gap = causal[k].rotation.angle_between(reference[k].rotation);
        match label {
            "last_forward_then_stop" => assert!((position_gap - WALK / 60.).abs() < 1e-4),
            "settled_stop" => {
                assert_eq!(position_gap, 0.);
                assert_eq!(causal[k].rotation, reference[k].rotation);
                assert_eq!(causal[k].passers, reference[k].passers);
            }
            "turn_while_stopped" => {
                assert_eq!(position_gap, 0.);
                assert!(heading_gap > 0.075);
            }
            _ => {
                assert!(clear[k].position.z > reference[k].position.z + 0.001);
                assert!(causal[k + 1].position.z <= 4. - RADIUS + 1e-4);
            }
        }
        events.push(json!({"event":label,"gap_tick":k,"applied":reference[k].applied,
                           "player_m":position_gap,"heading_rad":heading_gap,
                           "wall_open_z":clear[k].position.z,"wall_blocked_z":reference[k].position.z}));
    }
    let gap = worst.0;
    let received = wire(Some(gap), 254);
    let causal = replay(&terrain, &received);
    // Reconstruct and retain the full prior ECS world, including the authority, patrol timers
    // and velocities. Reuse only observed packets for both interpretations of the missing tick.
    let (mut checkpoint, session, _feed) = new_region(&terrain);
    let mut restored = advance(&mut checkpoint, session, 0., &received[..gap]);
    assert_eq!(restored, reference[..gap]);
    let cumulative = restored.last().unwrap().cumulative;
    let mut historical = received[gap + 1..].to_vec();
    historical.push(None);
    restored.extend(advance(&mut checkpoint, session, cumulative, &historical));
    assert_eq!(restored, reference);
    assert_eq!(causal[253].applied, 506);
    assert!((causal[253].cumulative - reference[253].cumulative).abs() < 1e-5);
    assert_eq!(causal[253].position, reference[253].position);
    let player_jump = causal[gap].position.distance(restored[gap + 1].position);
    assert!(player_jump > WALK / 30. * 1.9);
    let max_passer = (gap..254).map(|k| passer_error(&reference[k], &causal[k], 0)).fold(0., f32::max);
    let far_passer = (gap..254).map(|k| passer_error(&reference[k], &causal[k], 1)).fold(0., f32::max);
    let clearance = |player: &Frame, other: &Frame| player.position.distance(other.passers[0].1) - 2. * RADIUS;
    let min_observed = |history: &[Frame]| history.iter().map(|f| clearance(f, f)).fold(f32::INFINITY, f32::min);
    println!(
        "SLOT_REPLAY {}",
        json!({"sweep":observations,"events":events,"gap_tick":gap,"next_passer_m":worst.1,
        "single_slot_peak_tick":single_worst.0,"single_slot_next_passer_m":single_worst.1,"single_slot_jump_m":single_worst.2,
        "first_published_passer_m":passer_error(&reference[gap], &causal[gap], 0),
        "on_time_min_tick_clearance_m":min_observed(&reference),"causal_min_tick_clearance_m":min_observed(&causal),
        "rewound_clearance_next_m":clearance(&reference[gap+1],&reference[gap+1]),
        "player_only_clearance_next_m":clearance(&reference[gap+1],&causal[gap+1]),
        "crossing_passer_max_m":max_passer,"other_passer_max_m":far_passer,"player_only_jump_m":player_jump,
        "regular_tick_walk_m":WALK/30.,"player_final_m":reference[253].position.to_array(),
        "clear_final_m":clear[253].position.to_array(),"player_total_m":reference[253].cumulative,
        "final_sequence":reference[253].applied,"region_ticks":reference.len(),"restored_all_frames":restored==reference})
    );
}
