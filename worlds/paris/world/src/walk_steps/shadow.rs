// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Local feasibility oracle for a fixed-step, sequenced walker on identical static walk grids.
use super::pose;
use crate::checkpoint::{self, WalkerCheckpoint as Snapshot, WalkerRole};
use crate::{FixedParisWalk, Ids, ParisWorld, Striding, TICK_HZ, WalkTick, Walkers, proto, walk::Walk};
use bevy::{prelude::*, time::TimeUpdateStrategy};
use osage_world_module_api::{
    EntityIds, IntentReceived, Joined, Left, Owner, Schema, SessionKind, Tick, Volatile,
    osage_proto::{components, v0::Role},
    transform_from_proto,
};
use prost::Message;
use std::time::Duration;

const SESSION: u64 = 7;

pub(crate) fn region(first_id: u64) -> App {
    // A straight wall starts at x=0.5. The player approaches it, stops and turns.
    let mut heights = vec![0.; 16 * 16];
    for row in heights.as_chunks_mut::<16>().0 {
        row[10..].fill(f32::NAN);
    }
    region_on(first_id, Walk::new(0.25, 16, 16, Vec2::splat(-2.), heights, Vec3::ZERO))
}

fn region_on(first_id: u64, mut grid: Walk) -> App {
    grid.patrols = Some(vec![]);
    let module = FixedParisWalk(ParisWorld {
        walk: grid.into(),
        door: None,
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 2.,
        manifest_sha256: Some([1; 32]),
    });
    // A restored actor retains its foreign ID, outside the receiver's allocation range.
    let mut block = Some(first_id..=first_id + 63);
    let ids = EntityIds::with_shared_reservations(
        [2; 16],
        move || Ok(block.take().expect("one block suffices")),
        |actor, _through| {
            if (1..=64).contains(&actor) { Ok(()) } else { Err(std::io::Error::other("unreserved foreign ID")) }
        },
    )
    .unwrap();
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
    let applied = striding.steps.applied;
    let transform = world.get::<Transform>(entity).unwrap();
    let published = &world.get::<Volatile>(entity).unwrap().0[&world.resource::<Ids>().walk_pose];
    assert_eq!(published, &pose(applied, transform.translation).encode_to_vec());
    Snapshot::capture(world, entity, world.resource::<Tick>().0).unwrap()
}

fn restore(app: &mut App, bytes: &[u8]) {
    let snapshot = Snapshot::decode(bytes).unwrap();
    let world = app.world_mut();
    assert!(world.resource::<Tick>().0 < snapshot.tick);
    // This isolated receiver has no published timeline. The process coordinator instead supplies actor ticks.
    world.resource_mut::<Tick>().0 = snapshot.tick;
    let entity = snapshot.install(world, 2, "shadow-walker", WalkerRole::Simulator).unwrap();
    assert!(world.get::<Owner>(entity).is_none());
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

// A remote owner receives batches through the handoff coordinator, not a local session.
fn relay(app: &mut App, first: u64, steps: &[proto::Stroll]) -> bool {
    let mut cp = snapshot(app);
    let accepted = cp.accept(proto::WalkSteps { first, steps: steps.to_vec() }, first + steps.len() as u64 - 1);
    if accepted {
        cp.install(app.world_mut(), cp.actor, &cp.controller.per_world_id, WalkerRole::Simulator).unwrap();
    }
    accepted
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
    assert!(!relay(&mut incomplete, 11, &overlap));
    assert!(relay(&mut target, 11, &overlap));
    send(&mut reference, 13, &overlap[2..]);

    let mut previous = transform_from_proto(&cut.transform);
    for elapsed in 1..=8 {
        if elapsed == 2 {
            assert!(relay(&mut target, 11, &overlap)); // Same bytes again, after the target advanced.
        }
        tick(&mut target);
        tick(&mut reference);
        let actual = snapshot(&mut target);
        assert_eq!(actual, snapshot(&mut reference), "tick {}", actual.tick);
        assert_eq!((actual.actor, &actual.controller), (cut.actor, &cut.controller));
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

#[test]
fn checkpoint_roles_keep_local_session_ownership_and_reject_conflicting_images() {
    let mut source = region(1);
    let mut destination = region(101);
    for app in [&mut source, &mut destination] {
        join(app);
        send(app, 1, &[proto::Stroll { right: 1., ..Default::default() }; 6]);
        tick(app);
    }
    let local = walker(&mut source);
    let resident = walker(&mut destination);
    let original = snapshot(&mut source);
    let principal = original.controller.per_world_id.as_str();
    let actor = original.actor;
    let mut wrong = original.clone();
    wrong.manifest[0] ^= 1;
    assert!(wrong.install(destination.world_mut(), actor, principal, WalkerRole::Simulator).is_err());
    wrong = original.clone();
    wrong.namespace[0] ^= 1;
    assert!(wrong.install(destination.world_mut(), actor, principal, WalkerRole::Simulator).is_err());
    wrong = original.clone();
    wrong.pending[0].forward = f32::NAN;
    assert!(wrong.install(destination.world_mut(), actor, principal, WalkerRole::Simulator).is_err());
    assert!(original.install(destination.world_mut(), actor, "other-player", WalkerRole::Simulator).is_err());
    assert!(original.install(destination.world_mut(), actor + 1, principal, WalkerRole::Simulator).is_err());
    wrong = original.clone();
    wrong.actor = 600;
    assert!(wrong.install(destination.world_mut(), 600, principal, WalkerRole::Simulator).is_err());
    assert_eq!(walker(&mut destination), resident);
    assert_eq!(original.install(source.world_mut(), actor, principal, WalkerRole::Proxy).unwrap(), local);
    let imported = original.install(destination.world_mut(), actor, principal, WalkerRole::Simulator).unwrap();
    assert_ne!(resident, imported);
    assert_eq!(destination.world().get::<Owner>(resident).unwrap().0, SESSION);
    assert!(destination.world().get::<Owner>(imported).is_none());
    assert_eq!(source.world().get::<Owner>(local).unwrap().0, SESSION);

    // Changing other fields on a bound controller must fail even with the same principal and actor.
    wrong = original.clone();
    wrong.controller.kind = components::ControllerKind::Agent.into();
    assert!(wrong.install(source.world_mut(), actor, principal, WalkerRole::Simulator).is_err());
    send(&mut source, 7, &[proto::Stroll::default(); 2]);
    tick(&mut source);
    tick(&mut destination);
    let frozen = Snapshot::capture(source.world(), local, original.tick).unwrap();
    assert_eq!(frozen, original);
    let moved = Snapshot::capture(destination.world(), imported, original.tick + 1).unwrap();
    assert_eq!(moved.applied, original.applied + 2);
    assert_eq!(destination.world().resource::<WalkTick>().player_steps, 4);
    assert_eq!(source.world().resource::<WalkTick>().player_steps, 0);
    assert_eq!(moved.install(source.world_mut(), actor, principal, WalkerRole::Proxy).unwrap(), local);
    assert_eq!(checkpoint::find_actor(source.world_mut(), actor).unwrap(), Some(local));
    assert_eq!(Snapshot::capture(source.world(), local, moved.tick).unwrap(), moved);
}

#[test]
fn full_tick_hooks_see_admission_then_both_consumed_steps() {
    #[derive(Resource, Default)]
    struct Trace(Vec<(bool, u64, usize)>);
    fn record<const AFTER: bool>(players: Query<&Striding>, mut trace: ResMut<Trace>) {
        let player = players.single().expect("admission is already visible before the first substep");
        trace.0.push((AFTER, player.steps.applied, player.steps.pending_count()));
    }
    let mut app = region(1);
    app.init_resource::<Trace>()
        .add_systems(Update, record::<false>.in_set(checkpoint::BeforeWalk))
        .add_systems(Update, record::<true>.in_set(checkpoint::AfterWalk));
    join(&mut app);
    send(&mut app, 1, &[proto::Stroll::default(); 4]);
    tick(&mut app);
    assert_eq!(app.world().resource::<Trace>().0, [(false, 0, 0), (true, 0, 0), (false, 0, 4), (true, 2, 2)]);
}

pub(crate) mod advisory;

#[cfg(unix)]
pub(crate) fn admitted_home() -> (App, Snapshot, u64) {
    admit(region(1))
}

#[cfg(unix)]
pub(crate) fn admitted_corner(offset: f32) -> (App, Snapshot, u64) {
    // Match the browser's outside corner at x = 0.46, z = -0.18.
    let mut heights = vec![0.; 16 * 16];
    for row in &mut heights.as_chunks_mut::<16>().0[8..] {
        row[10..].fill(f32::NAN);
    }
    admit(region_on(1, Walk::new(0.25, 16, 16, Vec2::new(-2.04 + offset, -2.18), heights, Vec3::ZERO)))
}

#[cfg(unix)]
fn admit(mut app: App) -> (App, Snapshot, u64) {
    join(&mut app);
    let entity = walker(&mut app);
    let image = Snapshot::capture(app.world(), entity, 16).unwrap();
    app.world_mut().resource_mut::<Tick>().0 = 16;
    (app, image, SESSION)
}

#[cfg(unix)]
pub(crate) fn reference_step(app: &mut App, packet: &proto::WalkSteps) -> Snapshot {
    send(app, packet.first, &packet.steps);
    tick(app);
    snapshot(app)
}
