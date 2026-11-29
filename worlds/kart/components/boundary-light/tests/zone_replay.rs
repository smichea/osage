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
    eprintln!("{z}");
}
