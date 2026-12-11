// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{sync::Arc, time::Duration};

use osage_sdk::{World, intent, v0::Role};
use osage_server::world::{
    Harness, SessionKind,
    bevy::{
        math::{Vec2, Vec3},
        time::TimeUpdateStrategy,
    },
};
use osage_world_paris::{
    FixedParisWalk, ParisWorld, TICK_HZ, WalkTick, Walkers, proto, types,
    walk::{WALK, Walk},
};

fn street() -> ParisWorld {
    ParisWorld {
        walk: Arc::new(Walk::new(0.5, 60, 60, Vec2::splat(-15.), vec![0.; 3600], Vec3::ZERO)),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 0.,
        door: None,
        manifest_sha256: None,
    }
}

#[test]
fn substeps_advance_the_joined_walker_and_two_passers_despite_tick_jitter() {
    assert!(!Harness::new(street(), TICK_HZ).app.world().contains_resource::<WalkTick>());
    let mut region = Harness::new(FixedParisWalk(street()), TICK_HZ);
    let (session, mut feed) = region.join(SessionKind::Human, Role::Player, "walker");
    region.run(1);
    let mut replica = World::new(&region.welcome());
    while let Ok(message) = feed.try_recv() {
        replica.apply(&message);
    }
    let actor = replica.controlled_by("walker").unwrap();
    let right = proto::Stroll { right: 1., ..Default::default() };
    let stroll = region.schema().id(types::STROLL).unwrap();
    region.send(session, intent(1, actor, stroll, &right));
    for milliseconds in [90, 2, 75] {
        region.app.insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_millis(milliseconds)));
        region.run(1);
        let tick = region.app.world().resource::<WalkTick>();
        assert_eq!((tick.substeps, tick.player_steps, tick.passer_steps), (2, 2, 4));
        assert!((tick.simulated_seconds - 1. / 30.).abs() < 1e-8);
        assert!((tick.player_distance_m - f64::from(WALK) / 30.).abs() < 1e-5);
        assert!(tick.passer_distance_m > 0.);
    }
    let queued = proto::WalkSteps { first: 1, steps: vec![right; 10] };
    let sequenced = region.schema().id(types::WALK_STEPS).unwrap();
    region.send(session, intent(10, actor, sequenced, &queued));
    for applied in [2, 4] {
        region.run(1);
        while let Ok(message) = feed.try_recv() {
            replica.apply(&message);
        }
        assert_eq!(replica.get::<proto::WalkPose>(actor, types::WALK_POSE).unwrap().applied, applied);
    }
}

#[test]
fn continuous_prediction_after_two_seconds_without_delivery() {
    use osage_world_paris::{
        walk::Stride,
        walk_steps::{DT, Prediction},
    };

    for fixed in [false, true] {
        let street = street();
        let grid = street.walk.clone();
        let mut region =
            if fixed { Harness::new(FixedParisWalk(street), TICK_HZ) } else { Harness::new(street, TICK_HZ) };
        let (session, mut feed) = region.join(SessionKind::Human, Role::Player, "walker");
        region.run(1);
        let mut replica = World::new(&region.welcome());
        while let Ok(message) = feed.try_recv() {
            replica.apply(&message);
        }
        let actor = replica.controlled_by("walker").unwrap();
        let input = region.schema().id(types::WALK_STEPS).unwrap();
        let initial = replica
            .get::<osage_sdk::components::Transform>(actor, osage_sdk::types::TRANSFORM)
            .unwrap()
            .translation
            .unwrap();
        let mut feet = Vec3::new(initial.x, initial.y, initial.z);
        let mut prediction = Prediction::default();
        let mut baseline = 0;
        let mut caught_up = None;
        let mut last = (0, 0.);
        let mut frozen = 0;
        let mut longest_pause = 0;
        let mut previous = feet;
        let mut saturated_sequence = 0;
        let mut acked_saturation_at = None;
        // Ten warmup ticks, a two-second loss of all input, then three seconds of
        // immediate delivery. The player keeps sampling its held input at 60 Hz.
        for tick in 0..160 {
            for _ in 0..2 {
                assert!(prediction.advance(&grid, &mut feet, Stride { right: 1., ..Default::default() }, DT));
            }
            if tick >= 70 && acked_saturation_at.is_none() {
                assert_eq!(prediction.last_predicted(), saturated_sequence);
            }
            if !(10..70).contains(&tick) {
                let (seq, packet) = prediction.packet().unwrap();
                region.send(session, intent(seq, actor, input, &packet));
            }
            region.run(1);
            while let Ok(message) = feed.try_recv() {
                replica.apply(&message);
            }
            let pose = replica.get::<proto::WalkPose>(actor, types::WALK_POSE).unwrap();
            prediction.reconcile(&grid, &mut feet, &pose);
            last = (prediction.last_predicted() - pose.applied, feet.distance(Vec3::new(pose.x, pose.y, pose.z)));
            if tick == 9 {
                baseline = last.0;
            }
            if tick == 69 {
                assert_eq!(last.0, 48);
                saturated_sequence = prediction.last_predicted();
            }
            if tick >= 70 && pose.applied >= saturated_sequence {
                acked_saturation_at.get_or_insert(tick - 69);
            }
            if tick >= 10 && (feet + prediction.visual_offset).distance(previous) < 0.0001 {
                frozen += 1;
                longest_pause = longest_pause.max(frozen);
            } else {
                frozen = 0;
            }
            previous = feet + prediction.visual_offset;
            if tick >= 70 && last.0 <= baseline {
                caught_up.get_or_insert(tick - 69);
            }
        }
        println!(
            "fixed={fixed} initial_pending={baseline} final_pending={} final_distance_m={:.5} recovery_ticks={caught_up:?} saturation_acked_ticks={acked_saturation_at:?} longest_visible_pause_ticks={longest_pause}",
            last.0, last.1
        );
        assert!(acked_saturation_at.is_some_and(|ticks| ticks <= 24));
        assert!(caught_up.is_some_and(|ticks| ticks <= 24));
        assert!(last.0 <= 1);
        assert!((last.1 - last.0 as f32 * WALK * DT).abs() < 0.001);
        assert!(longest_pause <= 60);
        // Each retained sequence produced exactly one rightward step, also
        // across the cut. A dropped or duplicated input changes this distance.
        let issued = prediction.last_predicted();
        assert!(issued > saturated_sequence);
        assert!((feet.x - initial.x - issued as f32 * WALK * DT).abs() < 0.001);
    }
}
