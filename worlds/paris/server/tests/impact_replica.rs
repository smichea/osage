// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

#![cfg(feature = "road-animation")]

#[path = "../../../ville-paris/src/people/human.rs"]
mod human;
#[path = "../../world/tests/road_impact/limits.rs"]
mod limits;
use osage_sdk::{
    World,
    v0::{Role, server_message::Message},
};
use osage_server::world::{
    Harness, Replicated, SessionKind,
    bevy::prelude::{Entity, Quat, Transform, Vec3},
};
use osage_world_paris::{
    FixedParisWalk, ParisWorld, SpatialParis, TICK_HZ, Walkers, proto,
    road_vehicle::{
        DriverInput, RoadSurface, RoadVehicle,
        impact::animation::{
            HumanMotion,
            replica::{ImpactVisit, LIMBS, Limbs, Onset, ROOT, Root, StrikeCursor},
        },
    },
    types,
    walk::Walk,
};
use std::{fs, path::Path, sync::Arc};

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn only_the_nearby_session_receives_the_physical_skeleton() {
    let assets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/quaternius");
    let clip = HumanMotion::load(
        &fs::read(assets.join("humans/Superhero_Male_FullBody.gltf")).unwrap(),
        &fs::read(assets.join("moves/UAL1_Standard.glb")).unwrap(),
        "Walk_Loop",
        &human::human(),
    )
    .unwrap();
    let header = serde_json::json!({"cell":0.25,"columns":160,"rows":200,"origin":[-10,-10],"start":[4,0,6],"patrols":[[[-1.4,2.25],[7.,2.25]]]});
    let walk = Walk::parse(&header.to_string(), &vec![0; 160 * 200 * 4]).unwrap();
    let mut region = Harness::new(
        ImpactVisit(SpatialParis(FixedParisWalk(ParisWorld {
            walk: Arc::new(walk),
            walkers: Walkers::default(),
            light_port: 0,
            horizon: 1.,
            door: None,
            manifest_sha256: None,
        }))),
        TICK_HZ,
    );
    let (_, a) = region.join(SessionKind::Human, Role::Player, "a");
    let (_, b) = region.join(SessionKind::Human, Role::Player, "b");
    let mut feeds = [a, b];
    let mut clients = [World::new(&region.welcome()), World::new(&region.welcome())];
    region.run(30);
    for (client, feed) in clients.iter_mut().zip(&mut feeds) {
        while let Ok(m) = feed.try_recv() {
            client.apply(&m);
        }
    }
    let actor = clients[0]
        .entities()
        .find(|&id| clients[0].get::<proto::Walker>(id, types::WALKER).is_some_and(|p| p.passer_by))
        .unwrap();
    let ids = [clients[0].controlled_by("a").unwrap(), clients[1].controlled_by("b").unwrap()];
    let world = region.app.world_mut();
    let mut entity = |id| world.query::<(Entity, &Replicated)>().iter(world).find(|(_, r)| r.0 == id).unwrap().0;
    let [walker, alice, bob] = [actor, ids[0], ids[1]].map(&mut entity);
    let mut vehicle = RoadVehicle::new(
        vec![[-10., 0., -15.], [-10., 0., 40.], [10., 0., 40.], [10., 0., -15.]],
        vec![[0, 1, 2], [0, 2, 3]],
        [0., 0.],
        [0., 1.],
        RoadSurface::DryAsphalt,
    )
    .unwrap();
    for _ in 0..30 {
        vehicle.step(DriverInput::default());
    }
    vehicle.set_forward_speed(4.).unwrap();
    let mut fall = clip.take_patrol(world, walker, vehicle, 0.6).unwrap();
    let limbs_id = region.schema().id(LIMBS).unwrap();
    let mut matched = [0; 2];
    let mut details = [0; 2];
    for tick in 0..12 {
        let near = usize::from(tick >= 6);
        for (i, p) in [alice, bob].into_iter().enumerate() {
            region.app.world_mut().get_mut::<Transform>(p).unwrap().translation =
                Vec3::new(if i == near { 4. } else { 19. }, 0., 6.);
        }
        for _ in 0..2 {
            fall.step(region.app.world_mut(), DriverInput::default(), |_, _, _| {}).unwrap();
        }
        region.run(1);
        for (i, (client, feed)) in clients.iter_mut().zip(&mut feeds).enumerate() {
            while let Ok(m) = feed.try_recv() {
                let has_detail = match m.message.as_ref().unwrap() {
                    Message::EntityEnter(e) => e.components.iter().any(|c| c.r#type == limbs_id),
                    Message::State(s) => {
                        s.values.iter().any(|v| v.component.as_ref().is_some_and(|c| c.r#type == limbs_id))
                    }
                    _ => false,
                };
                if has_detail {
                    assert_eq!(i, near);
                    details[i] += 1;
                }
                client.apply(&m);
            }
            let root = client.get::<Root>(actor, ROOT).expect("both observers see the root");
            let limbs = client.entities().find_map(|e| client.get::<Limbs>(e, LIMBS));
            assert_eq!(limbs.is_some(), i == near, "tick {tick} session {i}");
            if let Some(limbs) = limbs
                && limbs.tick == root.tick
            {
                assert_eq!(clip.replica_pose(&root, &limbs).unwrap().len(), 66);
                matched[i] += 1;
            }
        }
    }
    println!("detail envelopes {details:?}, matched skeletons {matched:?}");
    assert!(matched.into_iter().all(|n| n >= 2));

    // Continue the same two replicas through rest, rise and return to walking.
    for _ in 0..350 {
        if fall.scene().rested() {
            break;
        }
        for _ in 0..2 {
            fall.step(region.app.world_mut(), DriverInput::default(), |_, _, _| {}).unwrap();
        }
        region.run(1);
    }
    assert!(fall.scene().rested());
    let mut rise = fall.try_recover(region.app.world_mut(), |_| true).ok().unwrap();
    for _ in 0..75 {
        for _ in 0..2 {
            rise.step(region.app.world_mut(), DriverInput::default());
        }
        region.run(1);
    }
    for (client, feed) in clients.iter_mut().zip(&mut feeds) {
        while let Ok(m) = feed.try_recv() {
            client.apply(&m);
        }
        let root = client.get::<Root>(actor, ROOT).unwrap();
        assert_eq!(root.mode(), osage_world_paris::road_vehicle::impact::animation::replica::root::Mode::Cooldown);
    }
    let _car = rise.resume(region.app.world_mut()).ok().unwrap();
    region.run(2);
    for (client, feed) in clients.iter_mut().zip(&mut feeds) {
        while let Ok(m) = feed.try_recv() {
            client.apply(&m);
        }
        assert!(client.get::<proto::Walker>(actor, types::WALKER).unwrap().passer_by);
        assert!(client.get::<Root>(actor, ROOT).is_none());
        assert!(client.entities().all(|id| client.get::<Limbs>(id, LIMBS).is_none()));
    }
}

use osage_world_paris::{
    human_profile,
    road_vehicle::impact::{animation::replica::root::Mode, recovery::MotionChoice},
    road_visit::{Driver, RoadVisit, physical::RoadTrial},
};

const WALL_X: f32 = 1.5;
const WALL_MIN: [f32; 3] = [WALL_X, 0., 6.];
const WALL_MAX: [f32; 3] = [WALL_X + 0.25, 4., 14.];

fn visit(z: f32, impacts: bool, crossing: bool, solid: bool) -> Harness {
    drive_visit(z, impacts, crossing, solid, [0., 1.])
}

fn drive_visit(z: f32, impacts: bool, crossing: bool, solid: bool, heading: [f32; 2]) -> Harness {
    drive_with_library(z, impacts, crossing, solid, heading, true)
}

fn drive_with_library(z: f32, impacts: bool, crossing: bool, solid: bool, heading: [f32; 2], library: bool) -> Harness {
    let assets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/quaternius");
    let model = fs::read(assets.join("humans/Superhero_Male_FullBody.gltf")).unwrap();
    let mut clip = HumanMotion::load(
        &model,
        &fs::read(assets.join("moves/UAL1_Standard.glb")).unwrap(),
        "Walk_Loop",
        &human_profile::human(),
    )
    .unwrap();
    let name = "Move_get_up_from_the_ground";
    let path = assets.with_file_name("kinemiq").join(format!("{name}.glb"));
    if library && path.try_exists().unwrap() {
        clip.set_recovery(&model, &fs::read(path).unwrap(), name).unwrap();
    }
    let end = if crossing { 140. } else { 40. };
    let x = if crossing { -4.1 } else { -3.1 };
    let header = serde_json::json!({"cell":0.25,"columns":160,"rows":600,"origin":[-10,-10],"start":[4,0,6],"patrols":[[[x,z],[7.,z]]]});
    let mut heights = vec![0; 160 * 600 * 4];
    if solid {
        for row in 64..96 {
            let at = (row * 160 + 46) * 4;
            heights[at..at + 4].copy_from_slice(&f32::NAN.to_le_bytes());
        }
    }
    let walk = Walk::parse(&header.to_string(), &heights).unwrap();
    let street = ParisWorld {
        walk: Arc::new(walk),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 1.,
        door: None,
        manifest_sha256: None,
    };
    let car = RoadVehicle::new(
        vec![[-10., 0., -15.], [-10., 0., end], [10., 0., end], [10., 0., -15.]],
        vec![[0, 1, 2], [0, 2, 3]],
        [0., 0.],
        heading,
        RoadSurface::DryAsphalt,
    )
    .unwrap();
    let car = if solid { car.with_wall(WALL_MIN, WALL_MAX).unwrap() } else { car };
    let driver = Driver::new("trial".into(), car);
    let driver = if crossing { driver.with_deck_crossing() } else { driver };
    if impacts {
        Harness::new(
            FixedParisWalk(ImpactVisit(SpatialParis(RoadVisit::new(street, Some(driver.with_patrol_impacts(clip)))))),
            TICK_HZ,
        )
    } else {
        Harness::new(FixedParisWalk(SpatialParis(RoadVisit::new(street, Some(driver)))), TICK_HZ)
    }
}

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn car_replica_reports_wall_slide_and_release() {
    // Keep the patrol outside the drive so there are no actor impulses.
    for solid in [false, true] {
        let mut region = drive_visit(110., true, true, solid, [0.06, 1.]);
        let (_, mut feed) = region.join(SessionKind::Human, Role::Player, "passenger");
        let mut client = World::new(&region.welcome());
        let mut samples = Vec::new();
        let mut last = 0;
        for _ in 0..220 {
            region.run(1);
            while let Ok(message) = feed.try_recv() {
                client.apply(&message);
            }
            if let Some(sound) = client.entities().find_map(|id| {
                client.get::<proto::RoadVehicle>(id, types::ROAD_VEHICLE)?;
                client.get::<proto::RoadSound>(id, types::ROAD_SOUND)
            }) && sound.tick > last
            {
                assert!(sound.wall_power_w.is_finite() && sound.wall_power_w >= 0.);
                last = sound.tick;
                samples.push((last, sound.wall_power_w));
            }
        }
        let loaded: Vec<_> = samples.iter().filter(|(_, power)| *power > 0.).collect();
        println!(
            "wall={solid} controls={} sliding={} first={:?} last={:?}",
            samples.len(),
            loaded.len(),
            loaded.first(),
            loaded.last()
        );
        assert!(samples.len() > 60);
        assert_eq!(samples.first().unwrap().1, 0.);
        assert_eq!(samples.last().unwrap().1, 0.);
        assert_eq!(!loaded.is_empty(), solid);
        let trial = region.app.world().resource::<RoadTrial>();
        assert!(trial.failure.is_none() && trial.cues == 0);
    }
}

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn clear_road_preserves_the_original_drive_and_schema() {
    let mut plain = visit(12., false, false, false);
    let mut physical = visit(12., true, false, false);
    assert!(plain.schema().id(ROOT).is_none() && plain.schema().id(LIMBS).is_none());
    let observe = |region: &mut Harness| {
        let marker = region.schema().id(types::ROAD_VEHICLE).unwrap();
        let world = region.app.world_mut();
        world
            .query::<(&Replicated, &Transform, &osage_server::world::Discrete)>()
            .iter(world)
            .find(|(_, _, d)| d.0.contains_key(&marker))
            .map(|(id, t, _)| (id.0, *t))
            .unwrap()
    };
    for _ in 0..180 {
        plain.run(1);
        physical.run(1);
        assert_eq!(observe(&mut plain), observe(&mut physical));
    }
    let trial = physical.app.world().resource::<RoadTrial>();
    assert_eq!((trial.tick, trial.transfers, trial.cues), (360, 0, 0));
    assert!(trial.failure.is_none());
}

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn visit_driver_transfers_and_returns_without_manual_scene_steps() {
    observe_crossing(true, false);
}

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn recovery_beside_a_solid_wall() {
    observe_crossing(true, true);
}

#[test]
#[ignore = "uses the two local CC0 Quaternius assets in the manifest"]
fn stopped_car_keeps_the_patrol_in_physics() {
    observe_crossing(false, false);
}

fn observe_crossing(crossing: bool, solid: bool) {
    observe_patrol(if crossing { 3.5 } else { 3.3 }, crossing, solid, false);
}

#[test]
#[ignore = "uses the CC0 Quaternius and KinemIQ assets in the manifest"]
fn crossing_can_rejoin_the_patrol_after_a_matched_rise() {
    // At 4.7 m the fall ends near the installed supine clip's entry.
    observe_patrol(4.7, true, false, true);
}

#[test]
#[ignore = "uses the CC0 Quaternius and KinemIQ assets in the manifest"]
fn crossing_rejoins_after_a_moving_entry_with_and_without_a_wall() {
    for solid in [false, true] {
        observe_patrol(3.5, true, solid, true);
    }
}

fn observe_patrol(z: f32, crossing: bool, solid: bool, expect_match: bool) {
    let mut region = drive_with_library(z, true, crossing, solid, [0., 1.], expect_match);
    let (_, mut feed) = region.join(SessionKind::Human, Role::Player, "passenger");
    let (_, mut outside) = region.join(SessionKind::Human, Role::Player, "outside");
    let mut far = World::new(&region.welcome());
    let mut far_roots = 0;
    let mut client = World::new(&region.welcome());
    let mut modes = std::collections::BTreeSet::new();
    let mut ids = None;
    let mut first = None;
    let mut last = None;
    let mut detail_frames = 0;
    let mut resumed_at = None;
    let mut pivot_ticks = 0;
    let mut previous_heading: Option<Quat> = None;
    let mut detour = Vec::new();
    let mut cursor = None;
    let mut alternate = None;
    let mut heard = Vec::new();
    let mut intermittent = Vec::new();
    let mut records = Vec::new();
    let mut recovery = Vec::new();
    let export = std::env::var_os(if expect_match && solid {
        "OSAGE_BLEND_WALL_VIEW"
    } else if expect_match && z == 3.5 {
        "OSAGE_BLEND_VIEW"
    } else if expect_match {
        "OSAGE_MATCHED_VIEW"
    } else if solid {
        "OSAGE_WALL_VIEW"
    } else {
        "OSAGE_RECOVERY_VIEW"
    })
    .filter(|_| crossing);
    let mut frames = Vec::new();
    for tick in 1..=550 {
        if let Some(id) = far.controlled_by("outside") {
            let world = region.app.world_mut();
            let (_, mut t) =
                world.query::<(&Replicated, &mut Transform)>().iter_mut(world).find(|(r, _)| r.0 == id).unwrap();
            t.translation = Vec3::new(19., 0., 6.);
        }
        region.run(1);
        while let Ok(message) = outside.try_recv() {
            far.apply(&message);
        }
        while let Ok(message) = feed.try_recv() {
            client.apply(&message);
        }
        let trial = region.app.world().resource::<RoadTrial>();
        assert!(trial.failure.is_none(), "{trial:?}");
        assert_eq!(trial.tick, tick * 2);
        let walker = client
            .entities()
            .find(|&id| client.get::<proto::Walker>(id, types::WALKER).is_some_and(|p| p.passer_by))
            .unwrap();
        let vehicle = client
            .entities()
            .find(|&id| client.get::<proto::RoadVehicle>(id, types::ROAD_VEHICLE).is_some_and(|v| v.id == "trial"))
            .unwrap_or_else(|| {
                // During the longer detour the car leaves the observer's interest radius.
                assert!(solid && trial.resumed == 1, "premature loss at {tick}");
                trial.last_cue.unwrap().vehicle_id
            });
        assert_eq!(*ids.get_or_insert((walker, vehicle)), (walker, vehicle));
        if let Some(record) = trial.last_cue {
            assert_eq!((record.actor_id, record.vehicle_id), (walker, vehicle));
            assert!(record.cue.witness.tick <= trial.tick);
            if records.last() != Some(&record) {
                records.push(record);
            }
        }
        let limbs = client.entities().find_map(|e| client.get::<Limbs>(e, LIMBS));
        assert!(far.entities().all(|e| far.get::<Limbs>(e, LIMBS).is_none()));
        far_roots += usize::from(far.get::<Root>(walker, ROOT).is_some());
        if let Some(packet) = &limbs {
            let reader = cursor.get_or_insert_with(|| StrikeCursor::new(walker));
            heard.extend(reader.read(packet).unwrap());
            assert!(reader.read(packet).unwrap().is_empty());
            if tick % 2 == 0 {
                intermittent.extend(alternate.get_or_insert_with(|| StrikeCursor::new(walker)).read(packet).unwrap());
            }
        }
        if let Some(root) = client.get::<Root>(walker, ROOT) {
            assert!(resumed_at.is_none());
            first.get_or_insert(tick);
            last = Some(tick);
            modes.insert(root.mode());
            if let Some(focus) = root.recovery_focus() {
                assert_eq!(root.walker, walker);
                recovery.push(focus);
            }
            assert!(root.tick <= trial.tick);
            if export.is_some() {
                frames.push((root.clone(), limbs.clone()));
            }
            if limbs.is_some_and(|l| l.walker == walker && l.tick == root.tick) {
                detail_frames += 1;
            }
        } else if trial.resumed > 0 {
            assert!(limbs.is_none());
            let pose = client.get::<osage_sdk::components::Transform>(walker, osage_sdk::types::TRANSFORM).unwrap();
            let p = pose.translation.unwrap();
            let q = pose.rotation.unwrap();
            let heading = Quat::from_xyzw(q.x, q.y, q.z, q.w);
            let (start, x, start_z) = *resumed_at.get_or_insert((tick, p.x, p.z));
            if let Some(previous) = previous_heading.replace(heading) {
                let turn = previous.angle_between(heading).to_degrees();
                // Only a measured turn in place can delay the walking clock.
                if !solid && tick == start + pivot_ticks + 1 && p.x == x && p.z == start_z {
                    assert!((7.98..8.02).contains(&turn), "pivot {tick} turn {turn}");
                    pivot_ticks += 1;
                    assert!(pivot_ticks <= 17);
                }
            }
            if solid {
                use osage_world_paris::walk::RADIUS;
                let at = Vec3::new(p.x, 0., p.z);
                let nearest = at.clamp(Vec3::from_array(WALL_MIN), Vec3::from_array(WALL_MAX));
                assert!(at.distance(nearest) >= RADIUS, "footprint entered wall at {at:?}");
                if let Some(&prev) = detour.last() {
                    assert!(at.distance(prev) < 0.08);
                } else {
                    assert!(at.x < WALL_X && at.z > WALL_MIN[2]);
                }
                detour.push(at);
                if p.x > WALL_MAX[0] + 0.5 {
                    assert!(p.z < WALL_MIN[2]);
                    println!("resumed around wall in {} ticks to {at:?}", tick - start);
                    break;
                }
            } else if tick == start + pivot_ticks + 15 {
                if expect_match {
                    assert_eq!(pivot_ticks, if z == 4.7 { 16 } else { 1 });
                }
                println!("pivot {pivot_ticks} ticks, advance {}", p.x - x);
                assert!(p.x > x + 0.3, "patrol failed to advance from {x} to {}", p.x);
                break;
            }
        }
    }
    let trial = region.app.world().resource::<RoadTrial>();
    println!("visit {trial:?} visible ticks {first:?}..{last:?}, {detail_frames} matched poses, {modes:?}");
    assert!(far_roots > 60);
    assert_eq!(records.len() as u64, trial.cues);
    assert_eq!(heard.len(), records.len());
    assert_eq!(heard, intermittent);
    use osage_sound_voices::contact::Matter;
    let plate = Matter { tone: 190., ring: 0.7, shape: 1., hardness: 0.9, scuff: 0.08, grain: 0. };
    let sole = Matter { tone: 0., ring: 0., shape: 0., hardness: 0.3, scuff: 0., grain: 0. };
    for (event, record) in heard.iter().zip(records) {
        let w = record.cue.witness;
        assert_eq!((event.vehicle, event.walker), (record.vehicle_id, record.actor_id));
        assert_eq!((event.tick, event.substep, event.part), (w.tick, w.substep, w.part));
        assert_eq!(event.point_m, record.cue.point_m);
        assert_eq!(event.work_j, record.cue.work_j);
        let mut original = [0.; 4800];
        let mut received = [0.; 4800];
        record.strike(&plate, &sole).render(&mut original);
        let mut voice = event.strike(&plate, &sole);
        for block in received.chunks_mut(113) {
            voice.render(block);
        }
        assert!(original.iter().any(|v| v.abs() > 1e-6));
        assert!(original == received);
        println!("identical PCM for {event:?}");
    }
    if !crossing {
        assert_eq!((trial.transfers, trial.rises, trial.resumed), (1, 0, 0));
        assert_eq!(last, Some(550));
        let (walker, vehicle) = ids.unwrap();
        let root = client.get::<Root>(walker, ROOT).unwrap();
        let world = region.app.world_mut();
        let (_, car) = world.query::<(&Replicated, &Transform)>().iter(world).find(|(id, _)| id.0 == vehicle).unwrap();
        let pelvis = Vec3::from_slice(&root.pelvis[..3]);
        let local = car.rotation.inverse() * (pelvis - car.translation);
        println!("stopped chassis, pelvis in vehicle frame {local:?}");
        // Inside the unclipped rectangle of the octagonal footprint, below the floor.
        assert!(local.x.abs() < 0.70 && local.z.abs() < 2.05 && local.y < -0.32);
        assert!(modes.contains(&Mode::Free) && !modes.contains(&Mode::Cooldown));
        return;
    }
    if solid {
        assert!(detour.last().is_some_and(|p| p.x > WALL_MAX[0] + 0.5));
    } else {
        assert_eq!(trial.tick, 2 * (resumed_at.unwrap().0 + pivot_ticks + 15));
    }
    assert_eq!((trial.transfers, trial.rises, trial.resumed), (1, 1, 1));
    assert_eq!(trial.matched_rises, u64::from(expect_match));
    if expect_match && z == 3.5 {
        assert!(matches!(trial.last_motion, Some(MotionChoice::Blended { .. })));
    }
    assert!(trial.cues >= 1 && detail_frames > 60);
    assert!(modes.contains(&Mode::Free) && modes.contains(&Mode::Cooldown));
    assert!(modes.contains(&Mode::RiseUp) || modes.contains(&Mode::RiseDown));
    let views = compare_recovery_views(&recovery, solid);
    if let Some(path) = export {
        use prost::Message as _;
        use serde_json::json;
        let assets = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../assets/quaternius");
        let rig = human_profile::human();
        let clip = HumanMotion::load(
            &fs::read(assets.join("humans/Superhero_Male_FullBody.gltf")).unwrap(),
            &fs::read(assets.join("moves/UAL1_Standard.glb")).unwrap(),
            "Walk_Loop",
            &rig,
        )
        .unwrap();
        let poses = frames
            .into_iter()
            .map(|(root, detail)| {
                let joints = detail.as_ref().filter(|l| l.walker == root.walker && l.tick == root.tick).map(|l| {
                    clip.replica_pose(&root, l)
                        .unwrap()
                        .into_iter()
                        .map(|t| json!([t.translation.to_array(), t.rotation.to_array()]))
                        .collect::<Vec<_>>()
                });
                json!({"root":root.encode_to_vec(),"detail":detail.map(|l|l.encode_to_vec()),"joints":joints})
            })
            .collect::<Vec<_>>();
        let parts = rig
            .iter()
            .map(|p| json!([p.name, p.center.to_array(), p.rotation.to_array(), p.half_segment, p.radius]))
            .collect::<Vec<_>>();
        let trace = json!({"poses":poses,"parts":parts,"names":clip.names().collect::<Vec<_>>(),"views":views});
        fs::write(path, serde_json::to_vec(&trace).unwrap()).unwrap();
    }
}

// Replay the same SDK poses with and without camera obstruction.
// In the solid visit, use the inside face of the solver wall and look along -X.
fn compare_recovery_views(samples: &[Vec3], solid: bool) -> serde_json::Value {
    let mut views = Vec::new();
    use osage_world_paris::walk::camera::{RADIUS, RecoveryRig, Rig, Surface};
    assert!(samples.len() > 15);
    let z = samples.iter().map(|p| p.z).reduce(f32::max).unwrap() + 0.75;
    let heading = if solid { std::f32::consts::FRAC_PI_2 } else { 0. };
    let face = if solid {
        let [x, y, near] = WALL_MIN;
        let [_, top, far] = WALL_MAX;
        assert!(samples.iter().all(|p| p.x < x && (near..far).contains(&p.z)));
        [[x, y, near], [x, y, far], [x, top, far], [x, top, near]]
    } else {
        [[-100., 0., z], [100., 0., z], [100., 8., z], [-100., 8., z]]
    };
    for wall in [false, true] {
        let mut points = vec![[-100., 0., -100.], [-100., 0., 100.], [100., 0., 100.], [100., 0., -100.]];
        let mut indices = vec![[0, 1, 2], [0, 2, 3]];
        if wall {
            points.extend(face);
            indices.extend([[4, 5, 6], [4, 6, 7]]);
        }
        let scene = Surface::new(points.into_iter().map(Vec3::from_array).collect(), indices).unwrap();
        let mut eyes = Vec::new();
        let mut fixed = Rig::default();
        let mut recovery = RecoveryRig::default();
        let mut short = [0; 2];
        let mut casts = [0; 2];
        let mut last: Option<Vec3> = None;
        let mut max_step = 0_f32;
        let mut clearance = f32::INFINITY;
        for &focus in samples {
            let dt = 1. / TICK_HZ as f32;
            let a = fixed.sample(focus, heading, RecoveryRig::PITCH, true, dt, |p, q| {
                casts[0] += 1;
                scene.cast(p, q)
            });
            let b = recovery.sample(focus, heading, dt, |p, q| {
                casts[1] += 1;
                scene.cast(p, q)
            });
            eyes.push(b.to_array());
            if !wall {
                assert_eq!(a, b);
            }
            for (i, eye) in [a, b].into_iter().enumerate() {
                short[i] += usize::from(eye.distance(focus) < RecoveryRig::MIN_DISTANCE);
            }
            // Both permitted half-spaces are convex, so endpoints certify every chord.
            clearance = clearance.min(b.y);
            if wall {
                clearance = clearance.min(if solid { WALL_X - b.x } else { z - b.z });
            }
            if let Some(previous) = last {
                max_step = max_step.max(b.distance(previous));
            }
            last = Some(b);
        }
        println!(
            "recovery wall={wall}, frames={}, short={short:?}, casts={casts:?}, clearance={clearance}, max_step={max_step}",
            samples.len()
        );
        assert!(clearance >= RADIUS && max_step < 0.17);
        if wall {
            assert!(short[1] < short[0]);
            assert_eq!(short[1], 0);
            assert!(casts[1] <= casts[0] + 3);
        } else {
            assert_eq!(casts[0], casts[1]);
        }
        views.push(serde_json::json!({"wall":wall,"face":face,"heading":heading,"eyes":eyes}));
    }
    serde_json::Value::Array(views)
}

#[test]
fn onset_batches_reject_bad_data_without_losing_valid_retries() {
    let mut cursor = StrikeCursor::new(9);
    let onset = Onset { vehicle: 7, tick: 20, substep: 1, part: 0, point_m: vec![0.; 3], work_j: 2. };
    let packet =
        Limbs { walker: 9, tick: 25, onsets: vec![onset.clone(), Onset { tick: 24, ..onset }], ..Default::default() };
    for i in 0..9 {
        let mut bad = packet.clone();
        let last = &mut bad.onsets[1];
        match i {
            0 => last.tick = 26,
            1 => last.tick = 20,
            2 => last.work_j = f32::NAN,
            3 => last.point_m.clear(),
            4 => last.substep = 8,
            5 => last.part = 15,
            6 => bad.walker = 10,
            7 => bad.tick = 26,
            _ => last.vehicle = 9,
        }
        assert!(cursor.read(&bad).is_none());
    }
    assert_eq!(cursor.read(&packet).unwrap().len(), 2);
    let mut earlier = packet.clone();
    earlier.tick = 24;
    assert!(cursor.read(&earlier).unwrap().is_empty());
    assert!(cursor.read(&packet).unwrap().is_empty());
}

#[test]
#[ignore = "28 crossing positions with the local CC0 recovery and patrol assets"]
fn recovery_coverage_across_crossing_positions() {
    let (mut transfers, mut matched, mut resumed) = (0, 0, 0);
    for decimetres in (33..=55).chain((60..=80).step_by(5)) {
        let z = decimetres as f32 / 10.;
        let mut region = visit(z, true, true, false);
        for _ in 0..400 {
            region.run(1);
            let trial = region.app.world().resource::<RoadTrial>();
            assert!(trial.failure.is_none(), "{trial:?}");
            if trial.resumed > 0 {
                break;
            }
        }
        let trial = region.app.world().resource::<RoadTrial>();
        println!(
            "crossing z={z} transfers={} matched={} resumed={} decision={:?}",
            trial.transfers, trial.matched_rises, trial.resumed, trial.last_motion
        );
        if let Some(MotionChoice::Blended { tick, .. }) = trial.last_motion {
            compare_bridge(z, tick);
        }
        transfers += trial.transfers;
        matched += trial.matched_rises;
        resumed += trial.resumed;
        assert!(trial.matched_rises <= trial.rises);
        if decimetres == 47 {
            assert!(matches!(trial.last_motion, Some(MotionChoice::Accepted { .. })));
        }
        // Keep the 400-tick coverage count. Follow any late match through
        // cooldown on the same timeline before checking patrol resumption.
        if trial.matched_rises > trial.resumed {
            for _ in 400..550 {
                region.run(1);
                let current = region.app.world().resource::<RoadTrial>();
                assert!(current.failure.is_none(), "{current:?}");
                if current.resumed > 0 {
                    break;
                }
            }
        }
        let final_trial = region.app.world().resource::<RoadTrial>();
        assert!(final_trial.matched_rises <= final_trial.resumed);
    }
    println!("coverage transfers={transfers} matched={matched} resumed={resumed}");
    assert_eq!(transfers, 24);
    assert!(matched >= 14, "lost a previously supported crossing");
    assert!(resumed >= 22);
}

/// Sample the same physical drop with and without the optional clip.
/// Check centres and joint angles from synchronised client packets.
fn client_rise(z: f32, library: bool) -> (MotionChoice, Vec<(u64, [Vec3; 15])>) {
    let mut region = drive_with_library(z, true, true, false, [0., 1.], library);
    let (_, mut feed) = region.join(SessionKind::Human, Role::Player, "passenger");
    let mut client = World::new(&region.welcome());
    let rig = human::human();
    let mut limits = limits::JointLimits::default();
    let mut frames = Vec::new();
    for _ in 0..550 {
        // Keep the observer inside the detail radius and clear of the landing.
        if let Some(id) = client.controlled_by("passenger")
            && let Some(actor) = region.app.world().resource::<RoadTrial>().last_cue.map(|cue| cue.actor_id)
        {
            let world = region.app.world_mut();
            let at = world
                .query::<(&Replicated, &Transform)>()
                .iter(world)
                .find(|(r, _)| r.0 == actor)
                .unwrap()
                .1
                .translation;
            let (_, mut observer) =
                world.query::<(&Replicated, &mut Transform)>().iter_mut(world).find(|(r, _)| r.0 == id).unwrap();
            observer.translation = at + Vec3::X * 4.;
        }
        region.run(1);
        while let Ok(message) = feed.try_recv() {
            client.apply(&message);
        }
        let trial = region.app.world().resource::<RoadTrial>();
        assert!(trial.failure.is_none(), "{trial:?}");
        if trial.resumed == 1 {
            limits.check(&format!("crossing z={z} library={library}"), &rig);
            return (trial.last_motion.unwrap(), frames);
        }
        let Some(packet) = client.entities().find_map(|e| client.get::<Limbs>(e, LIMBS)) else { continue };
        let Some(root) = client.get::<Root>(packet.walker, ROOT) else { continue };
        if root.tick != packet.tick || !matches!(root.mode(), Mode::RiseUp | Mode::RiseDown) {
            continue;
        }
        assert_eq!(packet.bodies.len(), 196);
        let pelvis = Vec3::from_slice(&root.pelvis);
        let mut points = [pelvis; 15];
        for (p, bytes) in points[1..].iter_mut().zip(packet.bodies.as_chunks::<14>().0) {
            let mm = |i: usize| f32::from(i16::from_le_bytes([bytes[i], bytes[i + 1]]));
            *p += Vec3::new(mm(0), mm(2), mm(4)) / 1000.;
        }
        let tick = (root.phase * 120.).round() as u64;
        limits.observe(&rig, tick as usize, |i| {
            if i == 0 {
                return Quat::from_slice(&root.pelvis[3..]);
            }
            let start = (i - 1) * 14 + 6;
            let q = std::array::from_fn(|k| {
                let j = start + 2 * k;
                f32::from(i16::from_le_bytes([packet.bodies[j], packet.bodies[j + 1]])) / 32767.
            });
            Quat::from_array(q)
        });
        frames.push((tick, points));
    }
    panic!("no patrol resumption at {z}");
}

fn compare_bridge(z: f32, tick: usize) {
    let (a, control) = client_rise(z, false);
    let (b, blended) = client_rise(z, true);
    assert_eq!(a, MotionChoice::NoLibrary);
    assert!(matches!(b, MotionChoice::Blended { tick: t, .. } if t == tick));
    // A volatile detail snapshot can be absent on either connection.
    // Compare identical phase ticks and keep all packets for speed bounds.
    let mut prefix = 0;
    let mut changed = 0;
    for (phase, pose) in &control {
        if let Ok(i) = blended.binary_search_by_key(phase, |(t, _)| *t) {
            if *phase <= tick as u64 {
                assert_eq!(*pose, blended[i].1, "z={z} phase={phase}");
                prefix += 1;
            } else if *pose != blended[i].1 {
                changed += 1;
            }
        }
    }
    assert!(prefix >= tick / 3 && changed >= 10, "z={z} prefix={prefix} changed={changed}");
    for (name, frames) in [("control", control), ("blend", blended)] {
        assert!(frames.len() >= 50, "z={z} poses={}", frames.len());
        let mut pelvis = 0_f32;
        let mut limb = 0_f32;
        for pair in frames.windows(2) {
            let dt = (pair[1].0 - pair[0].0) as f32;
            assert!(dt > 0.);
            let step = |i: usize| pair[0].1[i].distance(pair[1].1[i]) / dt;
            pelvis = pelvis.max(step(0));
            for i in 1..15 {
                limb = limb.max(step(i));
            }
        }
        println!("bridge z={z} {name} tick={tick} prefix={prefix} pelvis={pelvis:.5} limb={limb:.5}");
        assert!(pelvis < 0.05 && limb < 0.101);
    }
}
