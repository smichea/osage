// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{DriverInput, Quat, RoadImpact, STEP_SECONDS, Vec3, car, human, recovery::grid};
use bevy::prelude::Transform;
use osage_dynamics::{BodyTransform, RigStart};
use osage_world_paris::road_vehicle::impact::{Posture, animation::HumanMotion};
use std::{collections::HashMap, fs, path::Path};

#[path = "skin.rs"]
mod skin;

fn assets() -> (Vec<u8>, Vec<u8>) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/quaternius");
    (
        fs::read(root.join("humans/Superhero_Male_FullBody.gltf")).unwrap(),
        fs::read(root.join("moves/UAL1_Standard.glb")).unwrap(),
    )
}

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn named_walk_cycle_has_a_continuous_seam_and_finite_motion() {
    let (body, library) = assets();
    let rig = human::human();
    assert!(HumanMotion::load(&body, &library, "missing", &rig).is_err());
    let clip = HumanMotion::load(&body, &library, "Walk_Loop", &rig).unwrap();
    let pelvis = clip.names().position(|n| n == "pelvis").unwrap();
    let first = clip.sample(0.).unwrap();
    assert!((clip.duration_s() - 4. / 3.).abs() < 1e-6);
    // The animation stores its pelvis below a root rotated -90 degrees about X.
    assert!(first[pelvis].translation.distance(Vec3::new(-0.01858352, 0.8706406, -0.04980195)) < 1e-5);
    assert_eq!(first, clip.sample(clip.duration_s()).unwrap());
    assert!(clip.sample(f32::NAN).is_err());
    let mut invalid = first.clone();
    invalid[pelvis].translation.x = f32::NAN;
    assert!(clip.handoff([(&first, 0.), (&invalid, 0.)], STEP_SECONDS).is_err());
    assert!(clip.handoff([(&first, 0.), (&first, 0.)], 0.).is_err());
    assert!(clip.local_pose(&[]).is_err());
    let mut max_angle = 0_f32;
    let mut max_offset = 0_f32;
    let mut thigh_range = (f32::INFINITY, f32::NEG_INFINITY);
    let mut peak_gap = 0_f32;
    for tick in 0..80 {
        let phase = tick as f32 * STEP_SECONDS;
        let a = clip.sample(phase - STEP_SECONDS).unwrap();
        let b = clip.sample(phase).unwrap();
        let samples = clip.handoff([(&a, 0.65), (&b, 0.65)], STEP_SECONDS).unwrap();
        for p in &samples.parts {
            let qa = Quat::from_array(p.previous.rotation_xyzw);
            let qb = Quat::from_array(p.current.rotation_xyzw);
            assert!(qa.is_normalized() && qb.is_normalized());
            max_angle = max_angle.max(qa.angle_between(qb).abs());
            max_offset =
                max_offset.max(Vec3::from_array(p.current.center_m).distance(Vec3::from_array(p.previous.center_m)));
        }
        let thigh = &samples.parts[6];
        let angle = Quat::from_array(thigh.current.rotation_xyzw).angle_between(rig[6].rotation).abs();
        thigh_range = (thigh_range.0.min(angle), thigh_range.1.max(angle));
        for (i, p) in rig.iter().enumerate().skip(1) {
            let at = |j: usize| {
                let body = samples.parts[j].current;
                let delta = Quat::from_array(body.rotation_xyzw) * rig[j].rotation.inverse();
                Vec3::from_array(body.center_m) + delta * (p.anchor - rig[j].center)
            };
            peak_gap = peak_gap.max(at(i).distance(at(p.parent.unwrap())));
        }
    }
    println!(
        "80 walking intervals, largest part step {max_offset:.5} m, turn {max_angle:.5} rad, thigh {thigh_range:?}, anchor gap {peak_gap:.8} m"
    );
    assert!(
        peak_gap < 0.00001
            && thigh_range.1 - thigh_range.0 > 0.05
            && (0.01..0.15).contains(&max_offset)
            && (0.01..0.45).contains(&max_angle)
    );
}

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn walking_skeleton_follows_the_rig_through_contact_and_recovery() {
    let (body, library) = assets();
    let rig = human::human();
    let clip = HumanMotion::load(&body, &library, "Walk_Loop", &rig).unwrap();
    let model = gltf::Gltf::from_slice(&body).unwrap();
    let mut parents = HashMap::new();
    for node in model.nodes() {
        for child in node.children() {
            parents.insert(child.name().unwrap(), node.name().unwrap());
        }
    }
    let names: Vec<_> = clip.names().collect();
    let indices: HashMap<_, _> = names.iter().copied().enumerate().map(|(i, name)| (name, i)).collect();
    let mut bind: Vec<Transform> = Vec::new();
    let parent: Vec<_> = names.iter().map(|name| parents.get(name).map(|p| indices[p])).collect();
    for (i, &name) in names.iter().enumerate() {
        let (t, r, _) = model.nodes().find(|n| n.name() == Some(name)).unwrap().transform().decomposed();
        let local = Transform::from_translation(t.into()).with_rotation(Quat::from_array(r));
        bind.push(parent[i].map_or(local, |j| bind[j] * local));
    }
    let mut peak = 0_f32;
    let mut verify = |solved: &[BodyTransform]| {
        let mut scene = clip.local_pose(solved).unwrap();
        for (i, p) in parent.iter().enumerate() {
            if let Some(j) = p {
                scene[i] = scene[*j] * scene[i];
            }
        }
        for (p, s) in rig.iter().zip(solved) {
            let i = indices[p.name.as_str()];
            let delta = scene[i].rotation * bind[i].rotation.inverse();
            let center = scene[i].translation + delta * (p.center - bind[i].translation);
            peak = peak.max(center.distance(s.center_m.into()));
            assert!((delta * p.rotation).dot(Quat::from_array(s.rotation_xyzw)).abs() > 0.99999);
        }
    };
    let phase = 0.25;
    let a = clip.sample(phase - STEP_SECONDS).unwrap();
    let b = clip.sample(phase).unwrap();
    let samples = clip.handoff([(&a, 0.), (&b, 0.)], STEP_SECONDS).unwrap();
    let start = RigStart { origin_m: [0.5, 2.48, 1.6], velocity_m_s: [0.5, -2., 0.], animation: Some(&samples) };
    let mut impact = RoadImpact::from_rig(car(2.8), &rig, start, 0.6).unwrap();
    assert_eq!(impact.posture(), Posture::Driven);
    let mut hits = 0;
    let mut tick = 0;
    while tick < 700 && !impact.rested() {
        impact.step(DriverInput::default(), |_, _, contacts| hits += contacts.len());
        verify(
            &impact
                .parts()
                .map(|p| BodyTransform { center_m: p.center, rotation_xyzw: p.rotation_xyzw })
                .collect::<Vec<_>>(),
        );
        tick += 1;
    }
    println!(
        "rested={} ticks={tick} loaded witnesses={hits} pelvis={:?}",
        impact.rested(),
        impact.parts().next().unwrap().center
    );
    assert!(hits > 0 && impact.rested());
    let mut recovery = impact.try_recover(&grid(0.), |_| true).ok().unwrap();
    verify(recovery.parts());
    for _ in 0..150 {
        recovery.step(DriverInput::default());
        verify(recovery.parts());
    }
    assert!(recovery.can_reactivate());
    println!("{} bones, {:?}, peak reconstructed centre error {peak:.8} m", names.len(), recovery.landing().clip);
    assert!(peak < 0.0001);
}

use bevy::{prelude::*, time::TimeUpdateStrategy};
use osage_world_module_api::{EntityIds, IntentReceived, Joined, Left, Replicated, Schema, Tick};
use osage_world_paris::{FixedParisWalk, ParisWorld, TICK_HZ, WalkTick, Walkers, walk::Walk};
use std::{sync::Arc, time::Duration};

use osage_world_paris::road_vehicle::impact::animation::Approach;

use osage_world_module_api::{Audience, InterestAnchors, Reach, ReplicatedVisibility, Volatile, WorldModule};
use osage_world_paris::{
    SpatialParis,
    road_vehicle::impact::animation::replica::{ImpactVisit, LIMBS, Limbs, ROOT, Root, root::Mode},
};

fn region(routes: &[[[f32; 2]; 2]]) -> App {
    setup(walk_module(routes))
}

fn walk_module(routes: &[[[f32; 2]; 2]]) -> FixedParisWalk<ParisWorld> {
    let header = serde_json::json!({
        "cell": 0.25, "columns": 80, "rows": 200, "origin": [-10,-10],
        "start": [0,0,0], "patrols": routes,
    });
    let grid = Walk::parse(&header.to_string(), &vec![0; 80 * 200 * 4]).unwrap();
    FixedParisWalk(ParisWorld {
        door: None,
        walk: Arc::new(grid),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 1.,
        manifest_sha256: None,
    })
}
fn setup(module: impl WorldModule) -> App {
    let mut app = App::new();
    app.add_plugins(MinimalPlugins)
        .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs_f64(1. / f64::from(TICK_HZ))))
        .insert_resource(Schema::new(&module))
        .insert_resource(Tick(0))
        .init_resource::<EntityIds>()
        .init_resource::<InterestAnchors>()
        .add_message::<Joined>()
        .add_message::<Left>()
        .add_message::<IntentReceived>()
        .add_plugins(module);
    app
}

fn advance(app: &mut App) -> usize {
    app.world_mut().resource_mut::<Tick>().0 += 1;
    app.update();
    let tick = app.world().resource::<WalkTick>();
    assert_eq!(tick.substeps, 2);
    tick.passer_steps
}
#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn fixed_patrol_crosses_falls_and_rejoins_its_route() {
    let (body, library) = assets();
    let rig = human::human();
    let clip = HumanMotion::load(&body, &library, "Walk_Loop", &rig).unwrap();
    let mut app = setup(ImpactVisit(SpatialParis(walk_module(&[[[-1.4, 2.25], [7., 2.25]]]))));
    let world = app.world_mut();
    let mut anchor = |session, position| {
        let id = world.resource_mut::<EntityIds>().next_id();
        world.resource_mut::<InterestAnchors>().0.insert(session, id.0);
        world
            .spawn((
                id,
                Transform::from_translation(position),
                ReplicatedVisibility { reach: Reach::Nearby, audience: Audience::Everyone },
            ))
            .id()
    };
    let near = anchor(10, Vec3::new(1., 0., 6.));
    let far = anchor(20, Vec3::new(19., 0., 6.));
    for _ in 0..30 {
        assert_eq!(advance(&mut app), 2);
    }
    let world = app.world_mut();
    let walker = world.resource::<Schema>().id(osage_world_paris::types::WALKER).unwrap();
    let (entity, id, at) = world
        .query::<(Entity, &Replicated, &Transform, &osage_world_module_api::Discrete)>()
        .iter(world)
        .find(|(_, _, _, d)| d.0.contains_key(&walker))
        .map(|(e, id, t, _)| (e, id.0, t.translation))
        .unwrap();
    assert!(at.distance(Vec3::new(0., 0., 2.25)) < 0.0001);
    let mut fall = clip.take_patrol(world, entity, car(4.), 0.6).unwrap();
    assert!(clip.take_patrol(world, entity, car(4.), 0.6).is_err());
    let a = clip.sample(1. - STEP_SECONDS).unwrap();
    let b = clip.sample(1.).unwrap();
    let yaw = std::f32::consts::FRAC_PI_2;
    let samples = clip.handoff([(&a, yaw), (&b, yaw)], STEP_SECONDS).unwrap();
    let poses: Vec<_> = fall.scene().parts().collect();
    for (i, (p, s)) in poses.iter().zip(samples.parts).enumerate() {
        let current = Vec3::from_array(s.current.center_m);
        let velocity = Vec3::X * 1.4 + (current - Vec3::from_array(s.previous.center_m)) / STEP_SECONDS;
        assert!(Vec3::from_array(p.center).distance(at + current) < 0.0001);
        if let Some(parent) = rig[i].parent {
            let at_joint = |j: usize| {
                let pose = poses[j];
                let arm =
                    Quat::from_array(pose.rotation_xyzw) * rig[j].rotation.inverse() * (rig[i].anchor - rig[j].center);
                Vec3::from_array(pose.linear_velocity) + Vec3::from_array(pose.angular_velocity).cross(arm)
            };
            assert!(at_joint(i).distance(at_joint(parent)) < 0.00001);
        } else {
            assert!(Vec3::from_array(p.linear_velocity).distance(velocity) < 0.001);
        }
    }
    let schema = world.resource::<Schema>();
    let (root_id, limbs_id) = (schema.id(ROOT).unwrap(), schema.id(LIMBS).unwrap());
    let mut skins = ["Male", "Female"].map(|body| skin::Skin::load(body, &library));
    let mut detail_entity = None;
    let mut peak = 0_f32;
    let mut frames = 0;
    let mut bytes = (0, 0);
    let mut modes = std::collections::BTreeSet::new();
    let mut check = |app: &mut App, tick: u64, solved: &[BodyTransform]| {
        let world = app.world_mut();
        let data = world.get::<Volatile>(entity).unwrap();
        let root = data.get::<Root>(root_id).unwrap();
        assert_eq!((root.walker, root.tick), (id, tick));
        assert!(!data.0.contains_key(&limbs_id));
        modes.insert(root.mode());
        let short = data.0[&root_id].len();
        let (detail, values, visibility) = world
            .query::<(Entity, &Volatile, &ReplicatedVisibility)>()
            .iter(world)
            .find(|(_, values, _)| values.0.contains_key(&limbs_id))
            .unwrap();
        assert_eq!(*detail_entity.get_or_insert(detail), detail);
        assert!(visibility.audience.permits(10));
        assert!(!visibility.audience.permits(20));
        assert!(!visibility.audience.permits(30));
        let limbs = values.get::<Limbs>(limbs_id).unwrap();
        bytes = (short.max(bytes.0), values.0[&limbs_id].len().max(bytes.1));
        let locals = clip.replica_pose(&root, &limbs).unwrap();
        for skin in &mut skins {
            skin.check(&root, &limbs, solved);
        }
        for (a, b) in locals.iter().zip(clip.local_pose(solved).unwrap()) {
            peak = peak.max(a.translation.distance(b.translation));
            assert!(a.rotation.dot(b.rotation).abs() > 0.99999);
        }
        if frames == 0 {
            let mut bad = limbs.clone();
            bad.tick += 1;
            assert!(clip.replica_pose(&root, &bad).is_err());
            bad = limbs.clone();
            bad.walker += 1;
            assert!(clip.replica_pose(&root, &bad).is_err());
            bad = limbs.clone();
            bad.bodies.pop();
            assert!(clip.replica_pose(&root, &bad).is_err());
            bad = limbs;
            bad.bodies[6..14].fill(0);
            assert!(clip.replica_pose(&root, &bad).is_err());
        }
        frames += 1;
    };
    let mut hits = 0;
    let mut ticks = 0;
    while !fall.scene().rested() && ticks < 700 {
        for _ in 0..2 {
            fall.step(app.world_mut(), DriverInput::default(), |_, _, c| hits += c.len()).unwrap();
            ticks += 1;
        }
        let position = app.world().get::<Transform>(entity).unwrap().translation;
        assert_eq!(advance(&mut app), 0);
        assert_eq!(position, app.world().get::<Transform>(entity).unwrap().translation);
        let solved = fall
            .scene()
            .parts()
            .map(|p| BodyTransform { center_m: p.center, rotation_xyzw: p.rotation_xyzw })
            .collect::<Vec<_>>();
        check(&mut app, fall.scene().chassis().tick, &solved);
    }
    println!(
        "crossing at {at:?}, {ticks} steps, {hits} witnesses, pelvis {:?}",
        fall.scene().parts().next().unwrap().center
    );
    assert!(hits > 0 && fall.scene().rested());
    let mut offers = 0;
    let fall = fall
        .try_recover(app.world_mut(), |_| {
            offers += 1;
            false
        })
        .err()
        .unwrap();
    assert!(offers > 0);
    let mut rise = fall.try_recover(app.world_mut(), |_| true).ok().unwrap();
    let landing = Vec3::from_array(rise.scene().landing().feet_m);
    for _ in 0..75 {
        for _ in 0..2 {
            rise = *rise.resume(app.world_mut()).err().unwrap();
            rise.step(app.world_mut(), DriverInput::default());
        }
        assert_eq!(advance(&mut app), 0);
        assert_eq!(app.world().get::<Transform>(entity).unwrap().translation, landing);
        check(&mut app, rise.scene().chassis().tick, rise.scene().parts());
    }
    for skin in &skins {
        skin.report();
    }
    println!("{frames} snapshots, {bytes:?} peak protobuf bytes, local translation error {peak:.7} m, modes {modes:?}");
    assert!(peak < 0.002 && frames > 150);
    assert!(modes.contains(&Mode::Free) && modes.contains(&Mode::Cooldown));
    assert!(modes.contains(&Mode::RiseDown) || modes.contains(&Mode::RiseUp));
    let detail = detail_entity.unwrap();
    let world = app.world_mut();
    world.get_mut::<Transform>(near).unwrap().translation = Vec3::new(18., 0., 6.);
    world.get_mut::<Transform>(far).unwrap().translation = landing;
    assert_eq!(advance(&mut app), 0);
    let visibility = app.world().get::<ReplicatedVisibility>(detail).unwrap();
    assert!(!visibility.audience.permits(10) && visibility.audience.permits(20));
    app.world_mut().get_mut::<ReplicatedVisibility>(entity).unwrap().audience = Audience::Sessions(Default::default());
    assert_eq!(advance(&mut app), 0);
    assert!(!app.world().get::<ReplicatedVisibility>(detail).unwrap().audience.permits(20));
    let car = rise.resume(app.world_mut()).ok().unwrap();
    assert!(app.world().get_entity(detail).is_err());
    assert!(!app.world().get::<Volatile>(entity).unwrap().0.contains_key(&root_id));
    // A previous step from before the fall must never seed a new impact.
    assert!(clip.take_patrol(app.world_mut(), entity, car, 0.6).is_err());
    let mut previous = *app.world().get::<Transform>(entity).unwrap();
    for frame in 0..30 {
        assert_eq!(advance(&mut app), 2);
        let current = *app.world().get::<Transform>(entity).unwrap();
        let speed = previous.translation.distance(current.translation) * 30.;
        let yaw = previous.rotation.angle_between(current.rotation).to_degrees();
        assert!(yaw <= 8.01);
        if frame == 0 {
            assert!((0.22..0.23).contains(&speed));
        }
        if frame >= 5 {
            assert!((speed - 1.4).abs() < 0.001);
        }
        if frame < 8 {
            println!("restart {frame} speed {speed:.5} turn {yaw:.3}");
        }
        previous = current;
    }
    let end = app.world().get::<Transform>(entity).unwrap().translation;
    let target = Vec3::new(7., 0., 2.25);
    println!("landing {landing:?}, resumed to {end:?}");
    assert!(end.distance(target) < landing.distance(target) - 1.3);
    let mut reached = false;
    let mut returned = false;
    for _ in 0..300 {
        assert_eq!(advance(&mut app), 2);
        let point = app.world().get::<Transform>(entity).unwrap().translation;
        reached |= point.distance(target) < 0.2;
        if reached && point.x < 6. && (point.z - target.z).abs() < 0.2 {
            returned = true;
            break;
        }
    }
    assert!(returned, "expected the original return leg after reaching the endpoint");
    assert_eq!(app.world().get::<Replicated>(entity).unwrap().0, id);
}

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn sweep_selects_the_first_crossing_and_leaves_clear_patrols_walking() {
    let (body, library) = assets();
    let clip = HumanMotion::load(&body, &library, "Walk_Loop", &human::human()).unwrap();
    let mut overlap = region(&[[[-1.75, 2.39], [7., 2.39]]]);
    for _ in 0..30 {
        assert_eq!(advance(&mut overlap), 2);
    }
    let Approach::Contact(start, mut touching) = clip.approach(overlap.world_mut(), Box::new(car(0.)), 0.6).unwrap()
    else {
        panic!("expected initial hand overlap")
    };
    assert_eq!(start.time_s, 0.);
    assert_eq!(human::human()[start.part].name, "hand_l");
    let mut loaded = false;
    touching
        .step(overlap.world_mut(), DriverInput::default(), |_, _, c| loaded |= c.iter().any(|w| w.part == start.part))
        .unwrap();
    assert!(loaded);

    // The further patrol spawns first. Both are in range of the moving hull.
    let mut app = region(&[[[-1.05, 2.84], [7., 2.84]], [[-1.75, 2.64], [7., 2.64]]]);
    for _ in 0..30 {
        assert_eq!(advance(&mut app), 4);
    }
    let world = app.world_mut();
    let still = match clip.approach(world, Box::new(car(0.)), 0.6).unwrap() {
        Approach::Clear(car) => car,
        Approach::Contact(hit, scene) => panic!(
            "standing chassis {hit:?} {:?} {:?} {:?}",
            world.get::<Transform>(hit.entity),
            scene.scene().parts().nth(hit.part),
            scene.scene().chassis().center_m
        ),
    };
    let mut approach = still;
    approach.set_forward_speed(40.).unwrap();
    let tick = approach.state().tick;
    let Approach::Contact(hit, mut scene) = clip.approach(world, approach, 0.6).unwrap() else {
        panic!("missed crossing")
    };
    let at = world.get::<Transform>(hit.entity).unwrap().translation;
    println!("predicted {hit:?} at {at:?}");
    assert!((at.z - 2.64).abs() < 0.001);
    assert!(hit.time_s > 0. && hit.time_s < STEP_SECONDS);
    assert_eq!(scene.scene().chassis().tick, tick);
    let mut first = None;
    scene
        .step(world, DriverInput::default(), |step, _, contacts| {
            if !contacts.is_empty() && first.is_none() {
                first = Some((step, contacts.iter().map(|c| c.part).collect::<Vec<_>>()));
            }
        })
        .unwrap();
    let (step, parts) = first.expect("solver must confirm the predicted contact");
    println!("first loaded substep {step}, parts {parts:?}");
    assert!(parts.contains(&hit.part));
    assert!((f32::from(step) * STEP_SECONDS / 8. - hit.time_s).abs() < STEP_SECONDS / 4.);
    assert_eq!(scene.scene().chassis().tick, tick + 1);
    assert_eq!(advance(&mut app), 2);

    // A stress case passes entirely through the crossing in one tick.
    // The chassis starts and finishes more than 3 m from the walking root.
    let mut through = region(&[[[-1.4, 3.5], [7., 3.5]]]);
    for _ in 0..30 {
        assert_eq!(advance(&mut through), 2);
    }
    let Approach::Contact(fast, _) = clip.approach(through.world_mut(), Box::new(car(420.)), 0.6).unwrap() else {
        panic!("missed between endpoints")
    };
    println!("between endpoints {fast:?}");
    assert!(fast.time_s > 0. && fast.time_s < STEP_SECONDS / 2.);

    // Within the broad sphere but beyond the clipped side of the hull.
    let mut near = region(&[[[0.3, 2.35], [7., 2.35]]]);
    for _ in 0..30 {
        assert_eq!(advance(&mut near), 2);
    }
    assert!(matches!(clip.approach(near.world_mut(), Box::new(car(40.)), 0.6).unwrap(), Approach::Clear(_)));
    assert_eq!(advance(&mut near), 2);
}

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn regional_steps_automatically_transfer_the_moving_car() {
    #[derive(Resource, Default)]
    struct Trace {
        steps: u64,
        predicted: Option<u64>,
        loaded: Option<u64>,
    }
    let (body, library) = assets();
    let clip = HumanMotion::load(&body, &library, "Walk_Loop", &human::human()).unwrap();
    let mut app = region(&[[[-0.5, 3.8], [7., 3.8]]]);
    app.init_resource::<Trace>();
    let vehicle = car(4.);
    let start = vehicle.state().tick;
    let mut owner = Some(Approach::Clear(Box::new(vehicle)));
    WalkTick::after_substep(&mut app, move |world: &mut World| {
        let next = match owner.take().unwrap() {
            Approach::Clear(vehicle) => clip.approach(world, vehicle, 0.6).unwrap(),
            running => running,
        };
        let mut loaded = false;
        let mut next = next;
        let (tick, prediction) = match &mut next {
            Approach::Clear(vehicle) => (vehicle.step(DriverInput::default()).tick, None),
            Approach::Contact(hit, scene) => {
                scene.step(world, DriverInput::default(), |_, _, contacts| loaded |= !contacts.is_empty()).unwrap();
                (scene.scene().chassis().tick, Some(*hit))
            }
        };
        let mut trace = world.resource_mut::<Trace>();
        trace.steps += 1;
        let steps = trace.steps;
        assert_eq!(tick, start + steps);
        if let Some(hit) = prediction
            && trace.predicted.is_none()
        {
            println!("automatic transfer step {steps}, {hit:?}");
            trace.predicted = Some(steps);
        }
        if loaded {
            trace.loaded.get_or_insert(steps);
        }
        owner = Some(next);
    });
    let count: usize = (0..30).map(|_| advance(&mut app)).sum();
    let trace = app.world().resource::<Trace>();
    let predicted = trace.predicted.unwrap();
    let loaded = trace.loaded.unwrap();
    println!("first loaded step {loaded}, {count} accepted walking steps");
    assert_eq!(trace.steps, 60);
    assert!((10..40).contains(&predicted));
    assert_eq!(count as u64, predicted);
    assert!((predicted..=predicted + 1).contains(&loaded));
}

#[test]
#[ignore = "uses the installed Quaternius assets and optionally writes OSAGE_BONNET_VIEW"]
fn single_bonnet_recording() {
    let output = std::env::var_os("OSAGE_BONNET_VIEW").map(std::path::PathBuf::from);
    let mut rig = human::human();
    let control = bonnet_trial(&rig, output.as_deref());
    // Keep the candidate out of the regional profile until the two server
    // visits pass with the changed settling trajectories.
    for (i, sign) in [(5, 1.), (11, -1.)] {
        let p = &rig[i];
        let name = if sign > 0. { "hand_l" } else { "hand_r" };
        assert_eq!(p.name, name);
        rig[i] = osage_dynamics::Part::between(
            name,
            p.parent,
            [p.anchor.to_array(), [sign * 0.930, 1.453, -0.049]],
            p.radius,
            p.mass,
            p.limits_deg,
        );
    }
    let trial = output.map(|dir| dir.join("extended"));
    let candidate = bonnet_trial(&rig, trial.as_deref());
    assert_eq!(control, candidate);
}

fn bonnet_trial(rig: &[osage_dynamics::Part], output: Option<&Path>) -> (u64, u8, usize) {
    use osage_sound_voices::{RATE, contact::Matter};
    use osage_world_paris::road_vehicle::impact::{SUBSTEPS, sound::ImpactRecord};
    use serde_json::json;

    let (body, library) = assets();
    let clip = HumanMotion::load(&body, &library, "Walk_Loop", rig).unwrap();
    let previous = clip.sample(0.25 - STEP_SECONDS).unwrap();
    let current = clip.sample(0.25).unwrap();
    let yaw = -std::f32::consts::FRAC_PI_2;
    let animation = clip.handoff([(&previous, yaw), (&current, yaw)], STEP_SECONDS).unwrap();
    let start = RigStart { origin_m: [0.25, 2.48, 1.56], velocity_m_s: [-0.5, -2., 0.], animation: Some(&animation) };
    let mut scene = RoadImpact::from_rig(car(0.), rig, start, 0.6).unwrap();
    let first = scene.chassis().tick;
    let mut frames = Vec::new();
    let mut cues = Vec::new();
    let mut loaded = None;
    let mut last_support = None;
    let mut sounded = false;
    let mut episodes = 0;
    let mut clearance = f32::INFINITY;
    for frame in 0..120 {
        if frame > 0 {
            scene.step(DriverInput::default(), |substep, world, points| {
                let step = (frame - 1) * u64::from(SUBSTEPS) + u64::from(substep);
                if world.chassis_contact() {
                    if last_support.is_none_or(|last| step - last > u64::from(SUBSTEPS)) {
                        sounded = false;
                    }
                    last_support = Some(step);
                }
                if !points.is_empty() {
                    assert!(world.chassis_contact());
                    if !sounded {
                        episodes += 1;
                        sounded = true;
                    }
                    loaded.get_or_insert((world.chassis().tick, substep));
                }
            });
            if let Some(cue) = scene.impact_cue() {
                println!("frame {frame}, cue {cue:?}");
                cues.push(cue);
            }
        }
        let chassis = scene.chassis();
        assert_eq!(chassis.tick, first + frame);
        // The visual cabin is outside the simulated chassis. This shot must
        // clear its front plane throughout, including the roof overhang.
        let inverse = Quat::from_array(chassis.rotation_xyzw).inverse();
        for (part, body) in rig.iter().zip(scene.parts()) {
            let at = inverse * (Vec3::from_array(body.center) - Vec3::from_array(chassis.center_m));
            let axis = inverse * Quat::from_array(body.rotation_xyzw) * Vec3::Y;
            clearance = clearance.min(at.z - axis.z.abs() * part.half_segment - part.radius - 0.965);
        }
        let parts: Vec<_> = scene
            .parts()
            .map(|p| {
                assert!(Quat::from_array(p.rotation_xyzw).is_normalized());
                p.center.into_iter().chain(p.rotation_xyzw).collect::<Vec<_>>()
            })
            .collect();
        frames.push(json!({"center":chassis.center_m,"rotation":chassis.rotation_xyzw,"parts":parts}));
    }
    println!("minimum cabin clearance {clearance}");
    assert!(clearance > 0.);
    assert_eq!((episodes, cues.len()), (1, 1));
    let cue = cues[0];
    let w = cue.witness;
    assert_eq!(loaded, Some((w.tick, w.substep)));
    assert!(w.normal[1] > 0.95 && w.chassis_anchor_m[2] > 1. && w.chassis_anchor_m[1] > 0.31);
    assert!([8, 14].contains(&w.part));
    let record = ImpactRecord { vehicle_id: 3, actor_id: 2, cue };
    let plate = Matter { tone: 190., ring: 0.7, shape: 1., hardness: 0.9, scuff: 0.08, grain: 0. };
    let sole = Matter { tone: 0., ring: 0., shape: 0., hardness: 0.3, scuff: 0., grain: 0. };
    let mut strike = record.strike(&plate, &sole);
    let per_tick = RATE as usize / 60;
    let contact_frame = (w.tick - first) as usize;
    let start = (contact_frame - 1) * per_tick;
    let mut pcm = vec![0_f32; frames.len() * per_tick];
    strike.render(&mut pcm[start..]);
    assert!(pcm.iter().all(|v| v.is_finite() && v.abs() <= 1.));
    let onset = pcm.iter().position(|v| v.abs() > 1e-8).unwrap();
    let expected = start + w.substep as usize * per_tick / SUBSTEPS as usize;
    assert!((expected..expected + 8).contains(&onset));
    println!("first loaded frame {contact_frame}, sample {onset}, expected {expected}");
    if let Some(out) = output {
        let bind: Vec<_> = rig.iter().map(|p| (&p.name, p.center.to_array(), p.rotation.to_array())).collect();
        fs::create_dir_all(out).unwrap();
        let data = json!({"bind":bind,"frames":frames,"record":record,"firstTick":first,"onset":onset,"rate":RATE,"substeps":SUBSTEPS});
        fs::write(out.join("trace.json"), serde_json::to_vec(&data).unwrap()).unwrap();
        fs::write(out.join("source.f32"), pcm.into_iter().flat_map(f32::to_le_bytes).collect::<Vec<_>>()).unwrap();
    }
    (w.tick, w.substep, w.part)
}

#[test]
#[ignore = "uses the CC0 KinemIQ recovery motion and Quaternius body"]
fn get_up_preserves_the_standing_endpoint() {
    let (body, _) = assets();
    let name = "Move_get_up_from_the_ground";
    let library =
        fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../../assets/kinemiq/{name}.glb"))).unwrap();
    let rig = human::human();
    let motion = HumanMotion::load(&body, &library, name, &rig).unwrap();
    let first = motion.sample_once(0.).unwrap();
    let last = motion.sample_once(motion.duration_s()).unwrap();
    assert_eq!(motion.sample_once(9.).unwrap(), last);
    assert_eq!(motion.sample_once(-1.).unwrap(), first);
    assert_ne!(first, last);
    use super::recovery::{horizontal, settle};
    use osage_world_paris::road_vehicle::impact::recovery::Clip;
    let entries = motion.recovery_entries().unwrap();
    let shifted = motion.sample_once(0.1).unwrap();
    let sample = motion.handoff([(&shifted, 1.2), (&last, 0.)], STEP_SECONDS).unwrap();
    let mut query: Vec<_> = sample.parts.iter().map(|b| b.previous).collect();
    for b in &mut query {
        b.center_m = (Vec3::from_array(b.center_m) + Vec3::new(4., 2., -7.)).to_array();
        b.rotation_xyzw = (-Quat::from_array(b.rotation_xyzw)).to_array();
    }
    let entry = entries.closest(&query).unwrap().unwrap();
    println!("shifted {entry:?}");
    assert!(entry.rms_m < 1e-5 && (entry.yaw_rad - 1.2).abs() < 1e-5 && (entry.seconds - 0.1).abs() < 1e-5);
    assert!(!entry.mirrored);
    let reflect = |mut b: BodyTransform| {
        b.center_m[0] = -b.center_m[0];
        let [x, y, z, w] = b.rotation_xyzw;
        b.rotation_xyzw = [x, -y, -z, w];
        b
    };
    let other = [0, 1, 2, 9, 10, 11, 12, 13, 14, 3, 4, 5, 6, 7, 8];
    let mirrored = other.map(|i| reflect(query[i]));
    let flipped = entries.closest(&mirrored).unwrap().unwrap();
    assert!(flipped.mirrored && flipped.rms_m < 1e-5);
    assert!((flipped.yaw_rad + entry.yaw_rad).abs() < 1e-5 && flipped.seconds == entry.seconds);
    let standing: Vec<_> = sample.parts.iter().map(|b| b.current).collect();
    assert!(entries.closest(&standing).unwrap().is_none());
    assert!(standing[0].center_m[1] > 0.8 && standing[2].center_m[1] > 1.4);
    let lying = motion.handoff([(&first, 0.7), (&first, 0.7)], STEP_SECONDS).unwrap();
    let start = RigStart { origin_m: [4., 0.35, 1.], velocity_m_s: [0.; 3], animation: Some(&lying) };
    let dropped = RoadImpact::from_rig(car(0.), &rig, start, 0.6).unwrap();
    let mut reversed = motion.handoff([(&first, 0.7), (&first, 0.7)], STEP_SECONDS).unwrap();
    for (b, i) in reversed.parts.iter_mut().zip(other) {
        b.previous = reflect(lying.parts[i].previous);
        b.current = reflect(lying.parts[i].current);
    }
    let reflected = RoadImpact::from_rig(
        car(0.),
        &rig,
        RigStart { origin_m: [4., 0.35, 1.], velocity_m_s: [0.; 3], animation: Some(&reversed) },
        0.6,
    )
    .unwrap();
    let mut original = None;
    for (label, mut scene) in [
        ("relaxed", dropped),
        ("reflected", reflected),
        ("supine", horizontal(Clip::FaceUp)),
        ("prone", horizontal(Clip::FaceDown)),
    ] {
        settle(&mut scene);
        let pose: Vec<_> =
            scene.parts().map(|b| BodyTransform { center_m: b.center, rotation_xyzw: b.rotation_xyzw }).collect();
        let candidate = entries.closest(&pose).unwrap();
        println!("{label} {candidate:?}");
        assert_eq!(candidate.is_some(), label != "prone");
        if label == "reflected" {
            assert!(candidate.unwrap().mirrored);
        }
        scene.set_recovery(&body, &library, name).unwrap();
        let scene = *scene.try_recover(&grid(0.), |_| false).err().unwrap();
        let mut rise = scene.try_recover(&grid(0.), |_| true).ok().unwrap();
        println!("{label} matched {}", rise.matched());
        assert_eq!(rise.matched(), label != "prone");
        for (a, b) in rise.parts().iter().zip(&pose) {
            assert_eq!(a.center_m, b.center_m);
            assert_eq!(a.rotation_xyzw, b.rotation_xyzw);
        }
        let mut gap = 0_f32;
        let mut jump = 0_f32;
        let mut travel = [0_f32; 2];
        let mut planted = [None::<Vec3>; 2];
        let mut frames = Vec::new();
        for tick in 1..=150 {
            let previous = Vec3::from_array(rise.parts()[0].center_m);
            rise.step(DriverInput::default());
            let frame = rise.parts();
            if tick <= 120 {
                frames.push(
                    frame
                        .iter()
                        .map(|b| {
                            let [x, y, z] = b.center_m;
                            let [a, b, c, d] = b.rotation_xyzw;
                            [x, y, z, a, b, c, d]
                        })
                        .collect::<Vec<_>>(),
                );
            }
            jump = jump.max(previous.distance(frame[0].center_m.into()));
            if rise.matched() {
                let mut support = f32::INFINITY;
                for (i, p) in rig.iter().enumerate() {
                    let axis = Quat::from_array(frame[i].rotation_xyzw) * Vec3::Y;
                    let height = frame[i].center_m[1] - axis.y.abs() * p.half_segment - p.radius;
                    assert!(height >= -1e-5);
                    if tick <= 120 && matches!(i, 8 | 14) {
                        let slot = usize::from(i == 14);
                        let here = (height <= 0.005).then(|| Vec3::from_array(frame[i].center_m).with_y(0.));
                        if let (Some(a), Some(b)) = (planted[slot], here) {
                            travel[slot] += a.distance(b);
                        }
                        planted[slot] = here;
                    }
                    if !matches!(i,3..=5 | 9..=11) {
                        support = support.min(height);
                    }
                }
                assert!(support <= 0.005);
            }
            for (i, p) in rig.iter().enumerate() {
                let Some(j) = p.parent else { continue };
                let anchor = |k: usize| {
                    Vec3::from_array(frame[k].center_m)
                        + Quat::from_array(frame[k].rotation_xyzw)
                            * rig[k].rotation.inverse()
                            * (p.anchor - rig[k].center)
                };
                gap = gap.max(anchor(i).distance(anchor(j)));
            }
        }
        if let Some(dir) = std::env::var_os("OSAGE_RISE_VIEW") {
            fs::create_dir_all(&dir).unwrap();
            fs::write(Path::new(&dir).join(format!("matched-{label}.json")), serde_json::to_vec(&frames).unwrap())
                .unwrap();
        }
        super::recovery::check_rise_limits(label, &rig, &frames);
        if rise.matched() {
            let shares = super::recovery::pressure::check(label, &frames, rise.landing().yaw_rad);
            if label == "relaxed" {
                original = Some(shares);
            } else if label == "reflected" {
                let left = original.take().unwrap();
                assert_eq!(left.len(), shares.len());
                for ((tick, bounds), (other, [both, l, r])) in left.into_iter().zip(shares) {
                    assert_eq!(tick, other);
                    for ((a, b), (c, d)) in bounds.into_iter().zip([both, r, l]) {
                        assert!((a - c).abs() < 0.001 && (b - d).abs() < 0.001);
                    }
                }
            }
            println!("{label} planted foot travel {travel:?}");
            assert!(travel.into_iter().all(|v| v < 0.025));
        }
        println!("{label} peak anchor gap {gap:.7}, pelvis step {jump:.6}");
        assert!(rise.can_reactivate() && gap < 0.00001 && jump < 0.05);
        assert!(rise.parts()[2].center_m[1] > 1.4);
    }
}

#[test]
#[ignore = "uses the CC0 KinemIQ recovery motion and Quaternius body"]
fn second_rise_can_land_when_the_first_is_reserved() {
    use osage_world_paris::road_vehicle::impact::recovery::MotionChoice;
    let (body, _) = assets();
    let name = "Move_get_up_from_the_ground";
    let library =
        fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("../../../assets/kinemiq/{name}.glb"))).unwrap();
    // In-memory test fixture. Keep the entry identical, then move the root
    // sideways before foot contact to give the second track a distinct landing.
    let mut alternate = library.clone();
    let document = gltf::Gltf::from_slice(&library).unwrap();
    let animation = document.animations().next().unwrap();
    let keys = animation
        .channels()
        .find(|c| {
            c.target().property() == gltf::animation::Property::Translation
                && c.target().node().name() == Some("pelvis")
        })
        .unwrap()
        .sampler()
        .output();
    let view = keys.view().unwrap();
    let blob = library.len() - document.blob.as_ref().unwrap().len();
    for i in 4..keys.count() {
        let start = blob + view.offset() + keys.offset() + i * view.stride().unwrap_or(12);
        let x = f32::from_le_bytes(library[start..start + 4].try_into().unwrap());
        let t = ((i - 3) as f32 / 10.).min(1.);
        alternate[start..start + 4].copy_from_slice(&(x + 0.12 * t * t * (3. - 2. * t)).to_le_bytes());
    }
    let rig = human::human();
    let motion = HumanMotion::load(&body, &library, name, &rig).unwrap();
    let first = motion.sample_once(0.).unwrap();
    let sample = motion.handoff([(&first, 0.7), (&first, 0.7)], STEP_SECONDS).unwrap();
    let start = RigStart { origin_m: [4., 0.35, 1.], velocity_m_s: [0.; 3], animation: Some(&sample) };
    let mut scene = RoadImpact::from_rig(car(0.), &rig, start, 0.6).unwrap();
    super::recovery::settle(&mut scene);
    scene.set_recoveries(&body, &[(&library, name), (&alternate, name)]).unwrap();
    assert!(scene.set_recoveries(&body, &[(&library, name), (&alternate, "invalid")]).is_err());
    let mut offered = Vec::new();
    let rise = scene
        .try_recover(&grid(0.), |landing| {
            offered.push(Vec3::from_array(landing.feet_m));
            offered.len() > 1 && offered[0].distance(offered[1]) > 0.08
        })
        .ok()
        .expect("second landing");
    println!("offered {offered:?} choice {:?}", rise.motion_choice());
    assert_eq!(rise.motion_choice(), MotionChoice::Accepted { track: 1, mirrored: false });
    assert_eq!(offered.len(), 2);
}
