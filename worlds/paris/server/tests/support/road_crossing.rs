// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Three real visit processes: public, budgeted spatial, and pedestrian-only public control.
use super::*;
use serde::Deserialize;
use std::io::Write;

#[derive(Deserialize)]
struct Sample {
    center_m: [f32; 3],
    rotation_xyzw: [f32; 4],
}
#[derive(Deserialize)]
struct Replay {
    states: Vec<Sample>,
    stop_tick: u64,
    manifest_sha256: String,
}

fn check_sample(p: &components::Transform, native: &Sample, tick: u64) {
    let v = p.translation.unwrap();
    let q = p.rotation.unwrap();
    assert_eq!([v.x, v.y, v.z], native.center_m, "SDK centre at native step {tick}");
    assert_eq!([q.x, q.y, q.z, q.w], native.rotation_xyzw, "SDK orientation at native step {tick}");
}

#[tokio::test]
#[ignore = "run with the measured Grenelle deck manifest and native trace"]
async fn sdk_full_deck_crossing() {
    let path = |name| PathBuf::from(std::env::var_os(name).unwrap_or_else(|| panic!("missing {name}")));
    let mut public = Trial::new();
    public.manifest = path("OSAGE_DECK_CROSSING_MANIFEST");
    let native: Replay = serde_json::from_slice(&fs::read(path("OSAGE_DECK_CROSSING_REPLAY")).unwrap()).unwrap();
    assert_eq!(public.manifest.file_stem().unwrap().to_str().unwrap(), native.manifest_sha256);
    let mut spatial = Trial::new();
    spatial.manifest = public.manifest.clone();
    let mut control = Trial::new();
    control.manifest = path("OSAGE_ROAD_CONTROL_MANIFEST");
    let (mut region, mut first, addr) = public
        .start_with(None, "deck-walker", |c| {
            c.arg("--visit-road-vehicle");
        })
        .await;
    let mut second = Peer::connect(&mut region, addr, Role::Observer, "deck-witness").await;
    let (_spatial, mut nearby, _) = spatial
        .start_with(None, "deck-walker", |c| {
            c.args(["--visit-road-vehicle", "--visit-spatial-interest"]);
        })
        .await;
    let (_control, mut pedestrian) = control.start(None, "deck-walker").await;
    let mut stamps = Poses::default();
    let mut public_stamps = Poses::default();
    let mut witness_stamps = Poses::default();
    let mut frames =
        std::env::var_os("OSAGE_DECK_SDK_FRAMES").map(|p| std::io::BufWriter::new(fs::File::create_new(p).unwrap()));
    let mut sdk_steps = Vec::new();
    let mut scoped = std::collections::BTreeSet::new();
    let mut car_id = None;
    let mut scoped_id = None;
    let mut comparisons = 0;
    let mut passer_count = None;
    let mut oldest = 0;
    let mut hold = Vec::new();
    let mut start = None;
    let mut end = None;
    let mut inputs = 0;
    let base = public.tick;
    let final_tick = base + native.stop_tick.div_ceil(2) + 100;
    let mut missing_spatial = 0;
    for tick in base + 3..=final_tick {
        public.release_through(tick);
        spatial.release_through(tick);
        control.release_through(tick);
        tokio::join!(
            poses_at(&mut first, tick, &mut public_stamps),
            poses_at(&mut second, tick, &mut witness_stamps),
            poses_at(&mut nearby, tick, &mut stamps),
            pedestrian.at(tick)
        );
        let (id, p) = vehicle(&first).expect("public player sees one vehicle");
        assert_eq!(*car_id.get_or_insert(id), id);
        assert_eq!(vehicle(&second), Some((id, p)));
        assert_eq!(public_stamps.latest.get(&id), Some(&(tick, p)));
        assert_eq!(witness_stamps.latest.get(&id), Some(&(tick, p)));
        assert!(vehicle(&pedestrian).is_none());
        let physics = (tick - base) * 2;
        if let Some(expected) = native.states.get(physics as usize) {
            check_sample(&p, expected, physics);
            sdk_steps.push(physics);
        }
        let v = p.translation.unwrap();
        let pos = [v.x, v.y, v.z];
        if physics == 120 {
            start = Some(pos);
        }
        if physics >= native.stop_tick {
            hold.push(pos);
        }
        end = Some(pos);
        if let Some((n, q)) = vehicle(&nearby) {
            assert_eq!(*scoped_id.get_or_insert(n), n);
            let (t, wire) = stamps.latest[&n];
            assert_eq!(wire, q);
            oldest = oldest.max(tick - t);
            if let Some(expected) = native.states.get(((t - base) * 2) as usize) {
                check_sample(&q, expected, (t - base) * 2);
            }
            scoped.insert(t);
        } else {
            missing_spatial += 1;
        }
        if let Some(file) = &mut frames {
            let sample = |(id, stamp, pose): (u64, u64, components::Transform)| {
                let v = pose.translation.unwrap();
                let q = pose.rotation.unwrap();
                json!({"id":id,"tick":stamp,"center_m":[v.x,v.y,v.z],"rotation_xyzw":[q.x,q.y,q.z,q.w]})
            };
            let observations = [&public_stamps, &witness_stamps].map(|book| {
                let (stamp, pose) = book.latest[&id];
                sample((id, stamp, pose))
            });
            let nearby_pose = vehicle(&nearby).map(|(id, pose)| sample((id, stamps.latest[&id].0, pose)));
            writeln!(file, "{}", json!({"tick":tick,"public":observations,"spatial":nearby_pose})).unwrap();
        }
        let bodies = passer_poses(&first);
        assert_eq!(bodies, passer_poses(&pedestrian), "passer changed at {tick}");
        assert_eq!(*passer_count.get_or_insert(bodies.len()), bodies.len());
        comparisons += bodies.len();
        if tick == base + 3 {
            for p in [&first, &second, &nearby] {
                p.check_manifest(&public.manifest);
            }
            pedestrian.check_manifest(&control.manifest);
        }
        let a = first.actor(&first.identity);
        let b = nearby.actor(&nearby.identity);
        let c = pedestrian.actor(&pedestrian.identity);
        if tick >= base + 4 {
            assert_eq!(first.pose(a), pedestrian.pose(c));
            // Nearby WalkPose and Transform can be emitted on different ticks under the spatial quota.
            if tick > base + 120 {
                assert_eq!(nearby.pose(b).0.applied, 192);
            }
        }
        // Move the ordinary player anchor toward the other end, without changing its AOI.
        if (tick - base - 3).is_multiple_of(12) && inputs < 192 {
            let steps = vec![proto::Stroll { forward: 1., heading: 0.587, run: true, ..Default::default() }; 24];
            tokio::join!(
                first.steps(a, inputs + 1, &steps),
                nearby.steps(b, inputs + 1, &steps),
                pedestrian.steps(c, inputs + 1, &steps)
            );
            inputs += 24;
        }
    }
    if let Some(mut file) = frames {
        file.flush().unwrap();
    }
    let end = end.unwrap();
    let start = start.unwrap();
    let forward = [-0.55370873, -0.83271044];
    let signed = (end[0] - start[0]) * forward[0] + (end[2] - start[2]) * forward[1];
    let drift =
        hold.iter().map(|v| v.iter().zip(hold[0]).map(|(p, q)| (p - q).powi(2)).sum::<f32>().sqrt()).fold(0., f32::max);
    assert!(signed >= 100. && hold.len() >= 91 && drift < 0.04);
    assert!(scoped.len() > 100 && scoped.iter().any(|t| (*t - base) * 2 >= native.stop_tick));
    println!(
        "{}",
        json!({"manifest":native.manifest_sha256,"public_sdk_id":car_id,"spatial_sdk_id":scoped_id,
        "public_clients":2,"first_tick":base+3,"final_tick":final_tick,"signed_distance_m":signed,
        "native_step_range":[sdk_steps[0],sdk_steps.last()],"public_native_samples_per_reader":sdk_steps.len(),
        "spatial_unique_ticks":scoped.len(),"spatial_max_pose_lag_ticks":oldest,"spatial_out_of_scope_ticks":missing_spatial,
        "parked_samples":hold.len(),"parked_max_drift_m":drift,"passers":passer_count,
        "passer_pose_comparisons":comparisons,"applied_walk_steps":inputs,"end_center_m":end})
    );
}

#[test]
fn road_vehicle_declared_drive_requires_the_attested_mesh() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let (_, short) = fixtures(root);
    let mut m: Value = serde_json::from_slice(&fs::read(&short).unwrap()).unwrap();
    let data = |key: &str| -> Value {
        serde_json::from_slice(&fs::read(root.join(m["files"][key]["path"].as_str().unwrap())).unwrap()).unwrap()
    };
    let mut road = data("roadVehicle");
    let mut contact = data("contact");
    road["drive"] = json!("grenelle-deck-100m/1");
    contact["scene_sha256"] = m["files"]["visual"]["sha256"].clone();
    m["files"]["roadVehicle"] = put(root, "objects", &road);
    m["files"]["contact"] = put(root, "objects", &contact);
    let changed = root.join(put(root, "manifests", &m)["path"].as_str().unwrap());
    assert!(
        matches!(mapped::load_with_road(&changed,true),Err(e) if e.to_string().contains("verified Grenelle road mesh"))
    );
}
