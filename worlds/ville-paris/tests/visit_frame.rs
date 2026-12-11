// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Context, Result, ensure};
use bevy::math::{DQuat, DVec3};
use serde::Deserialize;
use std::{fs, path::PathBuf};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Controls {
    feature: String,
    expected_local: Vec<[f64; 3]>,
    local_to_enu_xyzw: [f64; 4],
    enu_basis_images: [[f64; 3]; 3],
}

/// Run against the same bundle as visit/route/check-frame.mjs.
#[test]
#[ignore = "needs a cooked route GLB at OSAGE_VISIT_GLB"]
fn native_reads_the_control_vertices_in_the_cooked_ground_frame() -> Result<()> {
    let controls: Controls = serde_json::from_str(include_str!("../visit/reference/frame-controls.json"))?;
    let quaternion = DQuat::from_array(controls.local_to_enu_xyzw);
    for (basis, expected) in [DVec3::X, DVec3::Y, DVec3::Z].into_iter().zip(controls.enu_basis_images) {
        ensure!((quaternion * basis).distance(expected.into()) < 1e-12, "local/ENU axis mismatch");
    }
    let path = PathBuf::from(std::env::var_os("OSAGE_VISIT_GLB").context("set OSAGE_VISIT_GLB")?);
    let bytes = fs::read(path)?;
    let model = gltf::Gltf::from_slice(&bytes)?;
    let blob = model.blob.as_deref().context("expected embedded GLB")?;
    let name = format!("collider/{}", controls.feature);
    let scene = model.default_scene().context("expected default scene")?;
    // The cooker writes this node at scene root. Fail if an edit moves it under a parent.
    let node = scene.nodes().find(|node| node.name() == Some(&name)).context("mapped building")?;
    let transform = bevy::math::Mat4::from_cols_array_2d(&node.transform().matrix());
    let mesh = node.mesh().context("building mesh")?;
    let mut vertices = Vec::new();
    for primitive in mesh.primitives() {
        let reader = primitive.reader(|_| Some(blob));
        for position in reader.read_positions().context("positions")? {
            vertices.push(transform.transform_point3(position.into()).as_dvec3());
        }
    }
    for expected in controls.expected_local {
        let expected = DVec3::from_array(expected);
        let error = vertices.iter().map(|p| p.distance(expected)).fold(f64::INFINITY, f64::min);
        println!("building control {expected} error {error:.9} m");
        ensure!(error < 1e-4, "GLB landmark deviates from the tangent-plane control");
    }
    Ok(())
}
