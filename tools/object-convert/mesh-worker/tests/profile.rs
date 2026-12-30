// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Round-trip a generated visual level through the engine's object reader.
use osage_objects::{ObjectProfile, VisualLod};
use std::process::Command;

#[test]
fn converter_keeps_the_primary_and_the_nonvisual_bindings() {
    let output = Command::new("python3")
        .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."))
        .env("OSAGE_MESH_WORKER", env!("CARGO_BIN_EXE_osage-mesh-worker"))
        .args([
            "-c",
            r#"
import sys, tempfile
from pathlib import Path
from convert import convert
from test_mesh import grid
from test_convert import BOUNDS
with tempfile.TemporaryDirectory() as tmp:
    source = Path(tmp) / 'panel.ydr.xml'
    source.write_text('<Drawable><DrawableModelsHigh><Item><Geometries>' + grid()
                      + '</Geometries></Item></DrawableModelsHigh></Drawable>')
    data, report = convert(object_id='panel', drawable=source, bounds=BOUNDS,
                           acoustic_proxy=True, auto_lod=True)
    assert report['meshValidation']['action'] == 'generated'
    sys.stdout.buffer.write(data)
"#,
        ])
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    let glb = gltf::Gltf::from_slice(&output.stdout).unwrap();
    let profile = ObjectProfile::read(&glb.document).unwrap().unwrap();
    let node = &profile.nodes[0];
    let primary = node.visual.unwrap();
    let low = node.visual_at(VisualLod::Low).unwrap();
    assert_ne!(primary, low);
    assert_eq!(node.visual_at(VisualLod::Medium), Some(primary));
    assert!(node.geometry.visual_lods[0].max_deviation_m.unwrap() <= 0.001);
    let indices = |i| glb.document.meshes().nth(i).unwrap().primitives().next().unwrap().indices().unwrap().count();
    assert_eq!(indices(primary), 3 * 128);
    assert!(indices(low) < indices(primary));
    assert!(!node.geometry.collision.is_empty());
    assert_eq!(node.geometry.collision[0].mesh, node.geometry.acoustic[0].mesh);
    assert_ne!(node.geometry.collision[0].mesh, low);
}
