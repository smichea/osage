// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Local feasibility oracle for a fixed-step, sequenced walker on identical static walk grids.
use super::{Authority, pose, stride};
use crate::{FixedParisWalk, Ids, ParisWorld, Striding, TICK_HZ, WalkTick, Walkers, proto, walk::Walk};
use bevy::{prelude::*, time::TimeUpdateStrategy};
use osage_world_module_api::{
    Discrete, EntityIds, IntentReceived, Joined, Left, Owner, Replicated, Schema, SessionKind, Tick, Volatile,
    osage_proto::{components, math, v0::Role},
    transform_from_proto, transform_to_proto,
};
use prost::Message;
use std::{collections::BTreeMap, time::Duration};

const SESSION: u64 = 7;

#[derive(Clone, PartialEq, Message)]
struct Snapshot {
    #[prost(uint64, tag = "1")]
    tick: u64,
    #[prost(uint64, tag = "2")]
    actor: u64,
    #[prost(uint64, tag = "3")]
    session: u64,
    #[prost(message, required, tag = "4")]
    transform: components::Transform,
    #[prost(btree_map = "uint32, bytes", tag = "5")]
    discrete: BTreeMap<u32, Vec<u8>>,
    #[prost(message, required, tag = "6")]
    velocity: math::Vec3,
    #[prost(uint64, tag = "7")]
    applied: u64,
    #[prost(message, repeated, tag = "8")]
    pending: Vec<proto::Stroll>,
}

fn region(first_id: u64) -> App {
    // A straight wall starts at x=0.5. The player approaches it, stops and turns.
    let mut heights = vec![0.; 16 * 16];
    for row in heights.as_chunks_mut::<16>().0 {
        row[10..].fill(f32::NAN);
    }
    let mut grid = Walk::new(0.25, 16, 16, Vec2::splat(-2.), heights, Vec3::ZERO);
    grid.patrols = Some(vec![]);
    let module = FixedParisWalk(ParisWorld {
        walk: grid.into(),
        door: None,
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 2.,
        manifest_sha256: None,
    });
    // A restored actor retains its foreign ID, outside the receiver's allocation range.
    let mut block = Some(first_id..=first_id + 63);
    let ids = EntityIds::with_reservations(move || Ok(block.take().expect("one block suffices"))).unwrap();
    let mut app = App::new();
    app.add_plugins(MinimalPlugins)
        .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs_f64(1. / f64::from(TICK_HZ))))
        .insert_resource(Schema::new(&module))
        .insert_resource(ids)
        .insert_resource(Tick(0))
        .add_message::<Joined>()
        .add_message::<Left>()
        .add_message::<IntentReceived>()
        .add_plugins(module);
    app
}

fn tick(app: &mut App) {
    // The server increments this resource before running its world schedule.
    app.world_mut().resource_mut::<Tick>().0 += 1;
    app.update();
    assert_eq!(app.world().resource::<WalkTick>().substeps, 2);
}

fn walker(app: &mut App) -> Entity {
    let world = app.world_mut();
    world.query_filtered::<Entity, With<Striding>>().single(world).expect("exactly one player")
}

fn join(app: &mut App) {
    app.world_mut().write_message(Joined {
        session: SESSION,
        kind: SessionKind::Human,
        role: Role::Player,
        controller: components::Controller {
            kind: components::ControllerKind::Human.into(),
            per_world_id: "shadow-walker".into(),
            ..Default::default()
        },
    });
    tick(app);
    let entity = walker(app);
    app.world_mut().get_mut::<Transform>(entity).unwrap().translation = Vec3::new(0.15, 0., 0.);
}

fn snapshot(app: &mut App) -> Snapshot {
    let entity = walker(app);
    let world = app.world();
    let striding = world.get::<Striding>(entity).unwrap();
    assert!(striding.sequenced);
    let velocity = striding.velocity;
    let transform = world.get::<Transform>(entity).unwrap();
    let applied = striding.steps.applied;
    let published = &world.get::<Volatile>(entity).unwrap().0[&world.resource::<Ids>().walk_pose];
    assert_eq!(published, &pose(applied, transform.translation).encode_to_vec());
    Snapshot {
        tick: world.resource::<Tick>().0,
        actor: world.get::<Replicated>(entity).unwrap().0,
        session: world.get::<Owner>(entity).unwrap().0,
        transform: transform_to_proto(transform),
        discrete: world.get::<Discrete>(entity).unwrap().0.clone(),
        velocity: math::Vec3 { x: velocity.x, y: velocity.y, z: velocity.z },
        applied,
        pending: striding
            .steps
            .pending
            .iter()
            .map(|s| proto::Stroll { forward: s.forward, right: s.right, heading: s.heading, run: s.run })
            .collect(),
    }
}

fn restore(app: &mut App, bytes: &[u8]) {
    let snapshot = Snapshot::decode(bytes).unwrap();
    let world = app.world_mut();
    assert_eq!(world.query::<&Striding>().iter(world).count(), 0);
    assert!(world.query::<&Replicated>().iter(world).all(|id| id.0 != snapshot.actor));
    assert!(world.resource::<Tick>().0 < snapshot.tick);
    // This isolated receiver has no published timeline or other players.
    world.resource_mut::<Tick>().0 = snapshot.tick;
    let transform = transform_from_proto(&snapshot.transform);
    let volatile =
        Volatile::default().with(world.resource::<Ids>().walk_pose, &pose(snapshot.applied, transform.translation));
    let steps = Authority {
        applied: snapshot.applied,
        pending: snapshot.pending.iter().map(|input| stride(input).unwrap()).collect(),
        ..Default::default()
    };
    let v = snapshot.velocity;
    world.spawn((
        Replicated(snapshot.actor),
        Owner(snapshot.session),
        Discrete(snapshot.discrete),
        transform,
        volatile,
        Striding { steps, sequenced: true, velocity: Vec3::new(v.x, v.y, v.z), ..Default::default() },
    ));
}

fn send(app: &mut App, first: u64, steps: &[proto::Stroll]) {
    let entity = walker(app);
    let type_id = app.world().resource::<Ids>().walk_steps;
    app.world_mut().write_message(IntentReceived {
        session: SESSION,
        entity,
        type_id,
        sequence: first + steps.len() as u64 - 1,
        value: proto::WalkSteps { first, steps: steps.to_vec() }.encode_to_vec(),
    });
}

#[test]
fn fixed_walker_replays_from_a_serialized_full_tick() {
    let right = proto::Stroll { right: 1., ..Default::default() };
    let stop = proto::Stroll::default();
    let turn = proto::Stroll { forward: 1., heading: 0.7, ..Default::default() };
    let run = proto::Stroll { run: true, ..turn };
    let initial = [right, right, right, right, right, right, right, right, stop, stop, turn, turn];
    let mut source = region(1);
    let mut reference = region(1);
    for app in [&mut source, &mut reference] {
        join(app);
        send(app, 1, &initial);
    }
    for _ in 0..2 {
        tick(&mut source);
        tick(&mut reference);
        assert_eq!(snapshot(&mut source), snapshot(&mut reference));
    }
    let cut = snapshot(&mut source);
    assert_eq!((cut.tick, cut.applied, cut.pending.len()), (3, 4, 8));
    let bytes = cut.encode_to_vec();
    drop(source);

    let mut target = region(101);
    tick(&mut target);
    restore(&mut target, &bytes);
    assert_eq!(snapshot(&mut target), cut);

    // Leaving out only the FIFO retains the visible pose but loses inputs 5..12.
    let mut incomplete = region(201);
    tick(&mut incomplete);
    restore(&mut incomplete, &Snapshot { pending: vec![], ..cut.clone() }.encode_to_vec());
    let overlap = [right, right, run, run, run, run]; // Conflicting replacements for accepted 11 and 12.
    send(&mut incomplete, 11, &overlap);
    send(&mut target, 11, &overlap);
    send(&mut reference, 13, &overlap[2..]);

    let mut previous = transform_from_proto(&cut.transform);
    for elapsed in 1..=8 {
        if elapsed == 2 {
            send(&mut target, 11, &overlap); // Same bytes again, after the target advanced.
        }
        tick(&mut target);
        tick(&mut reference);
        let actual = snapshot(&mut target);
        assert_eq!(actual, snapshot(&mut reference), "tick {}", actual.tick);
        assert_eq!((actual.actor, actual.session), (cut.actor, cut.session));
        assert_eq!(actual.tick, cut.tick + elapsed);
        assert_eq!(actual.applied, (4 + 2 * elapsed).min(16));
        let now = transform_from_proto(&actual.transform);
        if elapsed == 1 {
            tick(&mut incomplete);
            let lost = snapshot(&mut incomplete);
            assert_eq!(lost.applied, 4);
            let error = now.translation.distance(transform_from_proto(&lost.transform).translation);
            assert!(error > 0.04);
            println!(
                "cut tick {} actor {} applied 4 pending 8; snapshot {} bytes; without FIFO at tick {}: applied {} vs {}, error {:.6} m",
                cut.tick,
                cut.actor,
                bytes.len(),
                actual.tick,
                lost.applied,
                actual.applied,
                error
            );
        }
        match elapsed {
            2 => assert_eq!(now.translation, previous.translation, "wall blocks right input"),
            3 => assert_eq!(now, previous, "explicit stop"),
            4 => assert!(
                now.translation.z < previous.translation.z && now.rotation != previous.rotation,
                "accepted turn"
            ),
            7 | 8 => assert_eq!(now, previous, "empty queue stays at rest"),
            _ => {}
        }
        previous = now;
    }
}
