// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
#![cfg(feature = "bake")]

use serde_json::{Value, json};
use std::{fs, path::Path, process::Command};

/// A closed, flat-shaded box. Each test authors its own geometry and material.
fn box_model(dir: &Path, name: &str, half: [f32; 3], colour: [f32; 4]) {
    let mut bytes = Vec::new();
    for i in 0..8 {
        for (axis, extent) in half.into_iter().enumerate() {
            let coord = if i & (1 << axis) == 0 { -extent } else { extent };
            bytes.extend(coord.to_le_bytes());
        }
    }
    for i in
        [0u16, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3]
    {
        bytes.extend(i.to_le_bytes());
    }
    fs::write(dir.join(format!("{name}.bin")), &bytes).unwrap();
    let model = json!({
        "asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],
        "buffers":[{"byteLength":bytes.len(),"uri":format!("{name}.bin")}],
        "bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":96},{"buffer":0,"byteOffset":96,"byteLength":72}],
        "accessors":[{"bufferView":0,"componentType":5126,"count":8,"type":"VEC3","min":half.map(|x|-x),"max":half},{"bufferView":1,"componentType":5123,"count":36,"type":"SCALAR"}],
        "meshes":[{"primitives":[{"attributes":{"POSITION":0},"indices":1,"material":0}]}],
        "materials":[{"pbrMetallicRoughness":{"baseColorFactor":colour}}]
    });
    fs::write(dir.join(format!("{name}.gltf")), model.to_string()).unwrap();
}

#[test]
fn standing_occluder_refresh_matches_every_texel_including_indirect_light() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    box_model(root, "floor", [18., 0.1, 18.], [0.65, 0.65, 0.65, 1.]);
    box_model(root, "spectator", [0.65, 0.75, 0.4], [0.8, 0.15, 0.1, 1.]);
    let pose = |x: f32, y: f32, z: f32| [x, y, z, 0., 0., 0., 1., 1.];
    fs::create_dir(root.join("chunk")).unwrap();
    let chunk = json!({"at":[0,0,0,0,0,0,1],"models":[{"path":"floor.gltf","variants":false,"places":[pose(0.,-2.,0.),pose(40.,-2.,0.),pose(80.,-2.,0.)]}]});
    fs::write(root.join("chunk/scene.json"), chunk.to_string()).unwrap();
    fs::write(root.join("chunks.txt"), "chunk 3 0\n").unwrap();
    let zone =
        json!({"model":"spectator.gltf","min":[-1,-2,-6],"max":[1,2,-4],"poses":[pose(0.,-1.,-5.),pose(0.,0.6,-5.)]});
    fs::write(root.join("zone.json"), zone.to_string()).unwrap();
    let run = |out: &str, budget: &str, extra: &[&str]| {
        let output = Command::new(env!("CARGO_BIN_EXE_kart-light-bake"))
            .current_dir(root)
            .args([".", ".", out, "-1,-1,-1", "2", "3", "24", budget, "0,-0.2,-1"])
            .args(extra)
            .output()
            .unwrap();
        assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
        serde_json::from_slice::<Value>(&fs::read(root.join(out).join("field.json")).unwrap()).unwrap()
    };
    let base = run("static", "12", &[]);
    assert_eq!(base["partition_hit_mismatches"], 0);
    assert!(base["reference_settled_turn"].as_u64().unwrap() > 0);
    assert_eq!(base["partition_max_linear_rgb_distance"], 0.0);
    assert_eq!(base["turn_linear_rgb_rmse"][7], 0.0);
    let fragmented = run("fragmented", "3", &[]);
    assert_eq!(fragmented["forest"]["max_job_triangles"], 3);
    assert_eq!(fragmented["forest"]["instances"], 3);
    assert!(fragmented["forest"]["placed_fragments"].as_u64().unwrap() > 3);
    assert_eq!(fragmented["partition_hit_mismatches"], 0);
    for face in 0..6 {
        let name = format!("face-{face}.mask-rgba32f");
        assert_eq!(
            fs::read(root.join("static").join(&name)).unwrap(),
            fs::read(root.join("fragmented").join(name)).unwrap()
        );
    }
    let report = run("updated", "12", &["--zone-replay", "zone.json"]);
    assert_eq!(report["partition_hit_mismatches"], 0);
    let z = &report["zone_replay"];
    assert_eq!(z["full_pose_mismatches"], 0);
    assert!(z["colour_changes_at_unchanged_depth"].as_u64().unwrap() > 0);
    assert!(z["changed_samples"].as_u64().unwrap() > z["colour_changes_at_unchanged_depth"].as_u64().unwrap());
    assert!(z["affected_samples"].as_u64().unwrap() < z["total_samples"].as_u64().unwrap() / 2);
    let mut reverse = zone.clone();
    reverse["poses"].as_array_mut().unwrap().reverse();
    fs::write(root.join("reverse.json"), reverse.to_string()).unwrap();
    run("first", "12", &["--zone-replay", "reverse.json"]);
    let layout: osage_kart_boundary_light::Layout = serde_json::from_value(report["layout"].clone()).unwrap();
    let encoding = osage_kart_boundary_light::storage::Encoding::SkyMask;
    let decode = |name: &str| {
        let mut bytes = Vec::new();
        for face in 0..6 {
            let file = fs::File::open(root.join(name).join(encoding.file(face))).unwrap();
            encoding.append(layout, face, file, &mut bytes).unwrap();
        }
        bytes
    };
    let mut patched = decode("updated");
    let patch = fs::File::open(root.join("updated/pose.delta")).unwrap();
    assert_eq!(
        osage_kart_boundary_light::storage::apply_pose_patch(patch, &mut patched).unwrap() as u64,
        z["changed_samples"].as_u64().unwrap()
    );
    assert!(patched == decode("first"), "the patch restores every decoded texel of the other pose");
    eprintln!("{z}");
}

#[test]
fn two_tiles_with_one_resident_slot_match_a_resident_scene() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    fs::create_dir(root.join("chunk")).unwrap();
    fs::write(root.join("chunks.txt"), "chunk\n").unwrap();
    let pose = |x: f32| [x, -2., 0., 0., 0., 0., 1., 1.];
    let mut resident = Vec::new();
    let mut tile_paths = Vec::new();
    for (name, x, colour) in [("red", -4., [1., 0., 0., 1.]), ("green", 4., [0., 1., 0., 1.])] {
        box_model(root, name, [3.5, 0.1, 8.], colour);
        let file = format!("{name}.gltf");
        resident.push(json!({"path":file,"variants":false,"places":[pose(x)]}));
        let mut gltf: Value = serde_json::from_slice(&fs::read(root.join(&file)).unwrap()).unwrap();
        gltf["nodes"][0]["translation"] = json!([x, -2., 0.]);
        let tile = format!("{name}-tile.gltf");
        fs::write(root.join(&tile), serde_json::to_vec(&gltf).unwrap()).unwrap();
        tile_paths.push(tile);
    }
    fs::write(root.join("track.tiles.json"), json!({"version":1,"variants":[tile_paths]}).to_string()).unwrap();
    let bake = |out: &str, models: Value| {
        fs::write(root.join("chunk/scene.json"), json!({"at":[0,0,0,0,0,0,1],"models":models}).to_string()).unwrap();
        Command::new(env!("CARGO_BIN_EXE_kart-light-bake"))
            .current_dir(root)
            .args([
                ".",
                ".",
                out,
                "-1,-1,-1",
                "2",
                "2",
                "8",
                "24",
                "0,-0.2,-1",
                "--atlas-only",
                "--cache-triangles",
                "12",
            ])
            .output()
            .unwrap()
    };
    let baseline = bake("resident", json!(resident));
    assert!(baseline.status.success(), "{}", String::from_utf8_lossy(&baseline.stderr));
    let mut packed = Vec::new();
    for (name, x) in [("red", -4.), ("green", 4.)] {
        let dir = format!("packed-{name}");
        let result = Command::new(env!("CARGO_BIN_EXE_kart-light-bake"))
            .current_dir(root)
            .args(["--tile-model", &format!("{name}.gltf"), &dir, "3"])
            .output()
            .unwrap();
        assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
        let desc: Value = serde_json::from_slice(&fs::read(root.join(&dir).join("model.tiles.json")).unwrap()).unwrap();
        assert!(desc["variants"][0].as_array().unwrap().len() >= 4);
        packed.push(json!({"path":format!("{dir}/model.tiles.json"),"variants":false,"places":[pose(x)]}));
    }
    let converted = bake("converted", packed.into());
    assert!(converted.status.success(), "{}", String::from_utf8_lossy(&converted.stderr));
    let models = json!([{"path":"track.tiles.json","variants":false,"places":[[0,0,0,0,0,0,1,1]]}]);
    let result = bake("paged", models.clone());
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    for face in 0..6 {
        let path = format!("face-{face}.mask-rgba32f");
        assert!(
            fs::read(root.join("converted").join(&path)).unwrap()
                == fs::read(root.join("resident").join(&path)).unwrap(),
            "converted face {face}"
        );
        assert_eq!(
            fs::read(root.join("paged").join(&path)).unwrap(),
            fs::read(root.join("resident").join(&path)).unwrap()
        );
    }
    let report: Value = serde_json::from_slice(&fs::read(root.join("paged/field.json")).unwrap()).unwrap();
    assert_eq!(report["geometry_cache"]["peak_resident_triangles"], 12);
    assert!(report["geometry_cache"]["evictions"].as_u64().unwrap() > 0);
    fs::remove_file(root.join("red.bin")).unwrap();
    let failed = bake("incomplete", models);
    assert!(!failed.status.success());
    assert!(String::from_utf8_lossy(&failed.stderr).contains("red-tile.gltf"));
    assert!(!root.join("incomplete").exists());
}

#[test]
fn a_second_diffuse_reflection_adds_red_light_to_a_neutral_floor() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    box_model(root, "floor", [8., 0.125, 8.], [0.7, 0.7, 0.7, 1.]);
    box_model(root, "wall", [0.125, 8., 8.], [1., 0., 0., 1.]);
    let placed = |file: &str, x: f32, y: f32| json!({"path":file,"variants":false,"places":[[x,y,0,0,0,0,1,1]]});
    fs::create_dir(root.join("chunk")).unwrap();
    fs::write(root.join("chunks.txt"), "chunk\n").unwrap();
    fs::write(
        root.join("chunk/scene.json"),
        json!({"at":[0,0,0,0,0,0,1],
        "models":[placed("wall.gltf",-3.,0.),placed("floor.gltf",0.,-2.)]})
        .to_string(),
    )
    .unwrap();
    for (out, flags) in
        [("static", vec![]), ("one", vec!["--exchange-bounces", "1"]), ("two", vec!["--exchange-bounces", "2"])]
    {
        let result = Command::new(env!("CARGO_BIN_EXE_kart-light-bake"))
            .current_dir(root)
            .args([".", ".", out, "-1,-1,-1", "2", "2", "8", "12", "0,-0.2,-1", "--atlas-only"])
            .args(flags)
            .output()
            .unwrap();
        assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    }
    let mut brighter_floor_samples = 0;
    for face in 0..6 {
        let name = format!("face-{face}.mask-rgba32f");
        let direct = fs::read(root.join("static").join(&name)).unwrap();
        let one = fs::read(root.join("one").join(&name)).unwrap();
        assert!(direct == one, "first bounce at face {face}");
        let two = fs::read(root.join("two").join(name)).unwrap();
        let mask_len = 32; // 16 by 16 texels on each face.
        assert_eq!(&one[..mask_len], &two[..mask_len]);
        for (a, b) in one[mask_len..].as_chunks::<16>().0.iter().zip(two[mask_len..].as_chunks::<16>().0) {
            let rgba = |v: &[u8; 16]| -> [f32; 4] {
                std::array::from_fn(|i| f32::from_le_bytes(v[4 * i..4 * i + 4].try_into().unwrap()))
            };
            let (a, b) = (rgba(a), rgba(b));
            assert_eq!(a[3], b[3]);
            if a[1] > 0. && b[0] > a[0] {
                assert_eq!(a[1..3], b[1..3]);
                brighter_floor_samples += 1;
            }
        }
    }
    assert!(brighter_floor_samples > 0);
    eprintln!("{brighter_floor_samples} floor samples receive red indirect light");
}
