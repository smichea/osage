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
