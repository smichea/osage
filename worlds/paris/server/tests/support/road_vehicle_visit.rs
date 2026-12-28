// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The same ordinary SDK drive in an unmodified visit and one declaring a road vehicle.
use super::*;
use serde_json::{Value, json};
use std::collections::BTreeMap;

fn fixtures(root: &Path) -> (PathBuf, PathBuf) {
    let original = fixture(root);
    let mut manifest: Value = serde_json::from_slice(&fs::read(&original).unwrap()).unwrap();
    let header_file = root.join(manifest["files"]["walkHeader"]["path"].as_str().unwrap());
    let mut header: Value = serde_json::from_slice(&fs::read(header_file).unwrap()).unwrap();
    header["patrols"] = json!([[[-1., -2.], [1., -2.]]]);
    manifest["files"]["walkHeader"] = put(root, "objects", &header);
    manifest["files"]["contact"] = put(
        root,
        "objects",
        &json!({"scene_sha256":manifest["files"]["visual"]["sha256"],"shapes":[{
            "name":"collider/road","positions":[-4,0,-10,-4,0,15,4,0,15,4,0,-10],"indices":[0,1,2,0,2,3]
        }]}),
    );
    let base = root.join(put(root, "manifests", &manifest)["path"].as_str().unwrap());
    manifest["files"]["roadVehicle"] = put(
        root,
        "objects",
        &json!({"version":1,"id":"grenelle-bridge-car",
        "spawn_xz":[0,0],"forward_xz":[0,1],"collider":"collider/road","surface":"dry-asphalt"}),
    );
    (base, root.join(put(root, "manifests", &manifest)["path"].as_str().unwrap()))
}

fn passer_poses(peer: &Peer) -> BTreeMap<u64, components::Transform> {
    peer.world
        .entities()
        .filter(|&id| peer.world.get::<proto::Walker>(id, types::WALKER).is_some_and(|w| w.passer_by))
        .map(|id| (id, peer.world.get(id, core::TRANSFORM).unwrap()))
        .collect()
}

fn vehicle(peer: &Peer) -> Option<(u64, components::Transform)> {
    let mut cars = peer
        .world
        .entities()
        .filter_map(|id| peer.world.get::<proto::RoadVehicle>(id, types::ROAD_VEHICLE).map(|c| (id, c)));
    let (id, info) = cars.next()?;
    assert!(cars.next().is_none());
    assert_eq!(info.id, "grenelle-bridge-car");
    assert!(peer.world.get::<components::Controller>(id, core::CONTROLLER).is_none());
    assert!(peer.world.get::<proto::Walker>(id, types::WALKER).is_none());
    let pose: components::Transform = peer.world.get(id, core::TRANSFORM).unwrap();
    let q = pose.rotation.as_ref().unwrap();
    assert!((q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w - 1.).abs() < 1e-4);
    Some((id, pose))
}

// State.tick is a region-wide watermark. Under a spatial bandwidth cap a car
// can retain an earlier pose; carry the tick of its own transform bytes.
#[derive(Default)]
struct Poses {
    latest: BTreeMap<u64, (u64, components::Transform)>,
    at: BTreeMap<(u64, u64), components::Transform>,
}

async fn poses_at(peer: &mut Peer, through: u64, stamps: &mut Poses) {
    use prost::Message as _;
    let transform = peer.world.types().id(core::TRANSFORM).unwrap();
    timeout(Duration::from_secs(8), async {
        while peer.world.tick() < through {
            let message = peer.session.next_message().await.unwrap().unwrap();
            let mut record = |id, tick, c: &osage_sdk::v0::Component| {
                if c.r#type == transform {
                    let pose = components::Transform::decode(c.value.as_slice()).unwrap();
                    stamps.at.insert((id, tick), pose);
                    if stamps.latest.get(&id).is_none_or(|(was, _)| *was <= tick) {
                        stamps.latest.insert(id, (tick, pose));
                    }
                }
            };
            match &message.message {
                Some(server_message::Message::State(s)) => {
                    for item in &s.values {
                        if let Some(c) = &item.component {
                            record(item.entity, s.tick, c);
                        }
                    }
                }
                Some(server_message::Message::EntityEnter(enter)) => {
                    if let Some(tick) = enter.snapshot_tick {
                        for c in &enter.components {
                            record(enter.entity, tick, c);
                        }
                    }
                }
                Some(server_message::Message::EntityLeave(leave)) => {
                    stamps.latest.remove(&leave.entity);
                }
                _ => {}
            }
            peer.world.apply(&message);
        }
    })
    .await
    .expect("regional transform delivery");
    assert_eq!(peer.world.tick(), through);
}

// An independent vertical intersection on the exact collider bytes seen by the region.
fn road_under(shape: &Value, x: f32, z: f32) -> Option<f32> {
    let positions = shape["positions"].as_array().unwrap();
    let vertex = |i: &Value| {
        let i = 3 * i.as_u64().unwrap() as usize;
        [0, 1, 2].map(|axis| positions[i + axis].as_f64().unwrap() as f32)
    };
    shape["indices"]
        .as_array()
        .unwrap()
        .as_chunks::<3>()
        .0
        .iter()
        .filter_map(|tri| {
            let [a, b, c] = tri.each_ref().map(vertex);
            let (bx, bz, cx, cz) = (b[0] - a[0], b[2] - a[2], c[0] - a[0], c[2] - a[2]);
            let det = bx * cz - bz * cx;
            if det.abs() < 1e-7 {
                return None;
            }
            let u = ((x - a[0]) * cz - (z - a[2]) * cx) / det;
            let v = (bx * (z - a[2]) - bz * (x - a[0])) / det;
            (u >= -1e-5 && v >= -1e-5 && u + v <= 1.00001).then_some(a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]))
        })
        .max_by(f32::total_cmp)
}

async fn observe(spatial: bool) {
    let fixture_dir = tempfile::tempdir().unwrap();
    let (base, augmented) =
        match (std::env::var_os("OSAGE_ROAD_CONTROL_MANIFEST"), std::env::var_os("OSAGE_ROAD_VEHICLE_MANIFEST")) {
            (Some(a), Some(b)) => (a.into(), b.into()),
            (None, None) => fixtures(fixture_dir.path()),
            _ => panic!("set both control and road vehicle manifests"),
        };
    let mut control = Trial::new();
    control.manifest = base;
    let mut trial = Trial::new();
    trial.manifest = augmented;
    let manifest: Value = serde_json::from_slice(&fs::read(&trial.manifest).unwrap()).unwrap();
    let object = |key: &str| -> Value {
        let path =
            trial.manifest.parent().unwrap().parent().unwrap().join(manifest["files"][key]["path"].as_str().unwrap());
        serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
    };
    let contact = object("contact");
    let road_shape = contact["shapes"].as_array().unwrap().iter().find(|s| s["name"] == "collider/road").unwrap();
    let course = object("roadVehicle");
    let heading = [0, 1].map(|axis| course["forward_xz"][axis].as_f64().unwrap() as f32);
    let mut above_road = Vec::new();
    let make_spatial = |cmd: &mut Command| {
        if spatial {
            cmd.arg("--visit-spatial-interest");
        }
    };
    let (_old, mut original, _) = control.start_with(None, "driver-observer", |_| {}).await;
    let (mut region, mut player, address) = trial
        .start_with(None, "driver-observer", |cmd| {
            make_spatial(cmd);
            cmd.arg("--visit-road-vehicle");
        })
        .await;
    let mut witness = Peer::connect(&mut region, address, Role::Observer, "second-reader").await;
    assert!(original.world.types().id(types::ROAD_VEHICLE).is_none());
    assert!(original.world.types().id(types::ROAD_SOUND).is_none());
    let mut last_sound_tick = 0;
    let mut peak_speed = 0_f32;
    let mut previous = None;
    let mut samples = Vec::new();
    let mut snapshots = Vec::new();
    let mut stamps = Poses::default();
    let mut control_stamps = Poses::default();
    let mut comparisons = 0;
    let mut older = 0;
    let mut oldest = 0;
    let mut moved_player = false;
    let mut initial_player = None;
    let mut initial_passers = None;
    let mut moving_passers = std::collections::BTreeSet::new();
    for tick in [103, 110, 120, 150, 180, 210, 250, 280] {
        trial.release_through(tick);
        control.release_through(tick);
        tokio::join!(poses_at(&mut player, tick, &mut stamps), poses_at(&mut original, tick, &mut control_stamps));
        // An observer without an interest anchor may only receive globals in spatial scope.
        if !spatial {
            witness.at(tick).await;
            witness.ingress_barrier().await;
        }
        tokio::join!(player.ingress_barrier(), original.ingress_barrier());
        player.check_manifest(&trial.manifest);
        original.check_manifest(&control.manifest);
        let (id, pose) = vehicle(&player).expect("the regional SDK admitted a nearby road vehicle");
        assert_eq!(previous.get_or_insert(id), &id);
        let sound = player.world.get::<proto::RoadSound>(id, types::ROAD_SOUND).expect("vehicle controls");
        assert!(sound.tick >= last_sound_tick && sound.tick > 0);
        last_sound_tick = sound.tick;
        assert!(sound.speed_m_s.is_finite() && sound.speed_m_s >= 0.);
        assert!(sound.lateral_power_w.is_finite() && sound.lateral_power_w >= 0.);
        assert_eq!(sound.wet, course["surface"] == "wet-asphalt");
        peak_speed = peak_speed.max(sound.speed_m_s);
        if !spatial {
            assert_eq!(witness.world.get::<proto::RoadSound>(id, types::ROAD_SOUND), Some(sound));
        }
        if !spatial {
            assert_eq!(vehicle(&witness).unwrap(), (id, pose));
        }
        assert!(vehicle(&original).is_none());
        let (source_tick, wire_pose) = stamps.latest.get(&id).expect("dated transform on the player socket");
        assert_eq!(wire_pose, &pose);
        if !spatial {
            assert_eq!(source_tick, &tick);
        }
        let q = pose.rotation.unwrap();
        let p = pose.translation.unwrap();
        snapshots.push(json!({"tick":source_tick,"observed_at_tick":tick,"center_m":[p.x,p.y,p.z],"rotation_xyzw":[q.x,q.y,q.z,q.w]}));
        assert!([p.x, p.y, p.z].iter().all(|n| n.is_finite()));
        let height = p.y - road_under(road_shape, p.x, p.z).expect("chassis is above the mapped road triangles");
        assert!((0.25..1.35).contains(&height), "chassis-road gap {height}");
        above_road.push(height);
        samples.push([p.x, p.y, p.z]);
        let passers = passer_poses(&player);
        if !spatial {
            assert_eq!(passers, passer_poses(&original), "existing pedestrian SDK identities/poses at {tick}");
        }
        for (id, pose) in &passers {
            let (sampled, wire) = &stamps.latest[id];
            assert_eq!(pose, wire);
            assert_eq!(
                Some(pose),
                control_stamps.at.get(&(*id, *sampled)),
                "unaltered passer {id} at original tick {sampled}"
            );
            comparisons += 1;
            older += usize::from(*sampled < tick);
            oldest = oldest.max(tick - *sampled);
        }
        let first = initial_passers.get_or_insert_with(|| passers.clone());
        moving_passers
            .extend(passers.iter().filter(|(id, pose)| first.get(id).is_some_and(|a| a != *pose)).map(|(id, _)| *id));
        let a = player.actor(&player.identity);
        let b = original.actor(&original.identity);
        let pa: components::Transform = player.world.get(a, core::TRANSFORM).unwrap();
        assert_eq!(Some(&pa), original.world.get::<components::Transform>(b, core::TRANSFORM).as_ref());
        let start = initial_player.get_or_insert(pa);
        moved_player |= *start != pa;
        if tick == 103 {
            let inputs = vec![proto::Stroll { forward: 1., ..Default::default() }; 8];
            tokio::join!(player.steps(a, 1, &inputs), original.steps(b, 1, &inputs));
        }
        if tick >= 120 {
            assert_eq!(player.pose(a).0.applied, 8);
        }
    }
    let horizontal = |a: [f32; 3], b: [f32; 3]| (a[0] - b[0]).hypot(a[2] - b[2]);
    let n = samples.len();
    let along = (samples[5][0] - samples[0][0]) * heading[0] + (samples[5][2] - samples[0][2]) * heading[1];
    assert!(along > 1., "chassis failed to advance in the authored direction: {along}");
    assert!(horizontal(samples[0], samples[5]) > 1., "road vehicle never travelled a metre");
    assert!(horizontal(samples[n - 2], samples[n - 1]) < 0.10, "braked chassis still travelling: {samples:?}");
    assert!(peak_speed > 1., "missing moving vehicle controls");
    eprintln!("road sound spatial={spatial} last step={last_sound_tick} peak={peak_speed} m/s");
    assert!(moved_player);
    if !spatial {
        assert_eq!(moving_passers.len(), initial_passers.unwrap().len());
    }
    println!(
        "{}",
        json!({"scope":if spatial{"nearby"}else{"public"},"road_vehicle_sdk_id":previous,
        "compared_passer_poses":comparisons,"older_passer_poses":older,"max_passer_lag_ticks":oldest,"samples":snapshots,"manifest_sha256":trial.manifest.file_stem().unwrap().to_str().unwrap(),"height_above_road_m":above_road,"forward_m":along,"moving_passers":moving_passers.len(),"player_steps":8,"last_tick":280})
    );
}

#[tokio::test]
async fn road_vehicle_preserves_the_existing_public_walk() {
    observe(false).await;
}

#[tokio::test]
async fn road_vehicle_has_nearby_reach_without_stealing_the_player_anchor() {
    observe(true).await;
}

#[test]
fn road_vehicle_refuses_missing_or_unsupported_admissions() {
    let fixture_dir = tempfile::tempdir().unwrap();
    let root = fixture_dir.path();
    let (base, augmented) = fixtures(root);
    let reject = |path: &Path, reason: &str| {
        let output = visit(path).args(["--visit-fixed-walk", "--visit-road-vehicle"]).output().unwrap();
        assert!(!output.status.success());
        assert!(
            String::from_utf8_lossy(&output.stderr).contains(reason),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    };
    reject(&base, "manifest missing roadVehicle");
    let mut manifest: Value = serde_json::from_slice(&fs::read(augmented).unwrap()).unwrap();
    let config = root.join(manifest["files"]["roadVehicle"]["path"].as_str().unwrap());
    let mut course: Value = serde_json::from_slice(&fs::read(config).unwrap()).unwrap();
    course["spawn_xz"] = json!([1000, 1000]);
    manifest["files"]["roadVehicle"] = put(root, "objects", &course);
    let path = root.join(put(root, "manifests", &manifest)["path"].as_str().unwrap());
    reject(&path, "support");
    let object = manifest["files"]["roadVehicle"]["path"].as_str().unwrap();
    fs::write(root.join(object), b"{}").unwrap();
    reject(&path, "bytes differ from manifest");
}

#[path = "road_crossing.rs"]
mod crossing;
