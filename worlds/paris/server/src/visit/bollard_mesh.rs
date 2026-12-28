// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Context, Result, ensure};
use osage_world_paris::walk::TriangleMesh;

/// The single authored model declares the indexed visual primitive as its collision mesh.
pub(super) fn read(bytes: &[u8]) -> Result<TriangleMesh> {
    let file = gltf::Gltf::from_slice(bytes)?;
    let blob = file.blob.as_deref().context("bollard needs an embedded GLB buffer")?;
    let mut nodes = file.nodes();
    let node = nodes.next().context("missing bollard node")?;
    ensure!(
        nodes.next().is_none()
            && node.name() == Some("bollard")
            && node.transform().decomposed() == ([0.; 3], [0., 0., 0., 1.], [1.; 3]),
        "unexpected bollard node or transform"
    );
    let mesh = node.mesh().context("missing bollard mesh")?;
    let extras: serde_json::Value =
        serde_json::from_str(node.extras().as_ref().context("missing bollard collision declaration")?.get())?;
    let shapes = extras["osage"]["collision"].as_array().context("missing bollard collision surfaces")?;
    ensure!(
        shapes.len() == 1
            && shapes[0]["mesh"].as_u64() == Some(mesh.index() as u64)
            && shapes[0]["material"] == "cast_iron",
        "unsupported bollard collision surface"
    );
    let mut primitives = mesh.primitives();
    let primitive = primitives.next().context("missing bollard primitive")?;
    ensure!(primitives.next().is_none() && primitive.mode() == gltf::mesh::Mode::Triangles, "invalid bollard topology");
    let read = primitive.reader(|buf| matches!(buf.source(), gltf::buffer::Source::Bin).then_some(blob));
    let points = read.read_positions().context("no embedded bollard positions")?.collect();
    let indices: Vec<_> = read.read_indices().context("no embedded bollard indices")?.into_u32().collect();
    let (triangles, extra) = indices.as_chunks::<3>();
    ensure!(extra.is_empty(), "incomplete bollard triangle");
    Ok((points, triangles.to_vec()))
}
