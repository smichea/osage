// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One-region reference for a pair of moving Paris player bodies. Measures overlap without changing movement.
use bevy::{prelude::*, time::TimeUpdateStrategy};
use osage_world_module_api::{
    EntityIds, IntentReceived, Joined, Left, Owner, Replicated, Schema, SessionKind, Tick, Volatile,
    osage_proto::{
        components::{Controller, ControllerKind},
        v0::Role,
    },
};
use osage_world_paris::{
    FixedParisWalk, ParisWorld, TICK_HZ, WalkTick, Walkers, proto, types,
    walk::{EYES, RADIUS, WALK, Walk},
    walk_steps::DT,
};
use prost::Message;
use std::{fs, sync::Arc, time::Duration};

fn grid() -> Walk {
    match (std::env::var_os("OSAGE_CONTACT_WALK_HEADER"), std::env::var_os("OSAGE_CONTACT_WALK_HEIGHTS")) {
        (Some(header), Some(heights)) => {
            Walk::parse(&fs::read_to_string(header).unwrap(), &fs::read(heights).unwrap()).unwrap()
        }
        (None, None) => Walk::parse(
            r#"{"cell":0.25,"columns":32,"rows":32,"origin":[-4,-4],"start":[0,0,0],"patrols":[]}"#,
            &vec![0; 32 * 32 * 4],
        )
        .unwrap(),
        _ => panic!("supply both Paris walk grid files"),
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Sample {
    tick: u64,
    substep: u32,
    feet: [Vec3; 2],
    velocity: [Vec3; 2],
    gap: f32,
}

#[derive(Resource)]
struct Trace {
    // Replicated IDs in canonical order, independently of ECS storage or session routing.
    pair: [u64; 2],
    previous: [Vec3; 2],
    samples: Vec<Sample>,
}

fn measure(
    tick: Res<Tick>,
    progress: Res<WalkTick>,
    walkers: Query<(&Replicated, &Transform)>,
    mut trace: ResMut<Trace>,
) {
    let feet = trace.pair.map(|actor| walkers.iter().find(|(id, _)| id.0 == actor).unwrap().1.translation);
    let velocity = [0, 1].map(|i| (feet[i] - trace.previous[i]) / DT);
    // Their vertical body segments overlap throughout this same-floor trial. Horizontal disc clearance
    // then gives the signed surface separation of the pair, including shallow penetration.
    assert!((feet[0].y - feet[1].y).abs() < EYES - 2. * RADIUS);
    let gap = feet[0].xz().distance(feet[1].xz()) - 2. * RADIUS;
    trace.samples.push(Sample { tick: tick.0, substep: progress.substeps + 1, feet, velocity, gap });
    trace.previous = feet;
}

fn advance(app: &mut App) {
    app.world_mut().resource_mut::<Tick>().0 += 1;
    app.update();
    assert_eq!(app.world().resource::<WalkTick>().substeps, 2);
}

fn trace(walk: Arc<Walk>, lateral_offset: f32, reverse_delivery: bool) -> Trace {
    let module = FixedParisWalk(ParisWorld {
        door: None,
        walk: walk.clone(),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 1.,
        manifest_sha256: None,
    });
    let mut app = App::new();
    app.add_plugins(MinimalPlugins)
        .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs_f64(1. / f64::from(TICK_HZ))))
        .insert_resource(Schema::new(&module))
        .insert_resource(Tick(0))
        .init_resource::<EntityIds>()
        .add_message::<Joined>()
        .add_message::<Left>()
        .add_message::<IntentReceived>()
        .add_plugins(module);
    for session in [1, 2] {
        app.world_mut().write_message(Joined {
            session,
            kind: SessionKind::Human,
            role: Role::Player,
            controller: Controller {
                kind: ControllerKind::Human.into(),
                per_world_id: format!("walker-{session}"),
                ..Default::default()
            },
        });
    }
    advance(&mut app);

    let world = app.world_mut();
    let walk_steps = world.resource::<Schema>().id(types::WALK_STEPS).unwrap();
    let pose = world.resource::<Schema>().id(types::WALK_POSE).unwrap();
    let mut actors: Vec<_> =
        world.query::<(Entity, &Replicated, &Owner)>().iter(world).map(|(e, id, owner)| (id.0, e, owner.0)).collect();
    actors.sort_by_key(|a| a.0);
    let actors: [_; 2] = actors.try_into().unwrap();
    let pair = actors.map(|(id, _, _)| id);
    let initial = [0, 1].map(|i| {
        let xz = walk.start.xz() + Vec2::new(if i == 0 { -0.32 } else { 0.32 }, lateral_offset * i as f32);
        assert!(walk.holds(xz), "contact fixture requires supported ground near the start");
        let feet = Vec3::new(xz.x, walk.ground(xz).unwrap(), xz.y);
        world.get_mut::<Transform>(actors[i].1).unwrap().translation = feet;
        feet
    });
    // Tick 2..7: approach for seven inputs, then retreat for five.
    let order = if reverse_delivery { [1, 0] } else { [0, 1] };
    for i in order {
        let inward = if i == 0 { 1. } else { -1. };
        let steps = (1..=12)
            .map(|n| proto::Stroll { right: if n <= 7 { inward } else { -inward }, ..Default::default() })
            .collect();
        world.write_message(IntentReceived {
            session: actors[i].2,
            entity: actors[i].1,
            type_id: walk_steps,
            sequence: 12,
            value: proto::WalkSteps { first: 1, steps }.encode_to_vec(),
        });
    }
    world.insert_resource(Trace { pair, previous: initial, samples: Vec::new() });
    WalkTick::after_substep(&mut app, measure);
    for last in [2, 4, 6, 8, 10, 12] {
        advance(&mut app);
        for (_, entity, _) in actors {
            let component = &app.world().get::<Volatile>(entity).unwrap().0[&pose];
            assert_eq!(proto::WalkPose::decode(component.as_slice()).unwrap().applied, last);
        }
    }
    app.world_mut().remove_resource::<Trace>().unwrap()
}

#[test]
fn two_moving_walkers_have_one_contact_start_at_a_numbered_substep() {
    let walk = Arc::new(grid());
    let oracle = trace(walk.clone(), 0., false);
    let replay = trace(walk.clone(), 0., true);
    assert_eq!((oracle.pair, &oracle.samples), (replay.pair, &replay.samples));
    assert!(oracle.pair[0] < oracle.pair[1]);
    assert_eq!(oracle.samples.len(), 12);
    let mut events = Vec::new();
    for pair in oracle.samples.windows(2) {
        let [before, after] = [pair[0], pair[1]];
        if (before.gap > 0.) != (after.gap > 0.) {
            let entering = before.gap > 0.;
            events.push((entering, after.tick, after.substep));
            println!(
                "{} pair={:?} tick={} substep={} before_feet={:?} after_feet={:?} before_velocity={:?} after_velocity={:?} gap={:.6}->{:.6} m",
                if entering { "begin" } else { "end" },
                oracle.pair,
                after.tick,
                after.substep,
                before.feet,
                after.feet,
                before.velocity,
                after.velocity,
                before.gap,
                after.gap
            );
            let sign = if entering { 1. } else { -1. };
            assert!(
                (after.velocity[0].x - sign * WALK).abs() < 0.002 && (after.velocity[1].x + sign * WALK).abs() < 0.002
            );
        }
    }
    assert_eq!(events, [(true, 4, 2), (false, 6, 1)]);
    let miss = trace(walk, 0.26, false);
    assert_eq!(miss.pair, oracle.pair);
    let closest = miss.samples.iter().map(|s| s.gap).fold(f32::INFINITY, f32::min);
    assert!((0.005..0.009).contains(&closest), "near-miss clearance {closest} m");
    println!("near miss at 0.26 m lateral offset: closest gap {closest:.6} m");
    assert!((miss.samples[6].feet[0].x - oracle.samples[6].feet[0].x).abs() < 0.001);
}
