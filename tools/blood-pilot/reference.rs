// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! The asset itself is the reference. Only the buffer layout belongs to this pilot.

#[cfg(blood_host)]
mod bridge;

use bevy::mesh::{Indices, Mesh, VertexAttributeValues};
use osage_asset_oak::OakLeaf;
use std::{env, error::Error, fs, hint::black_box, path::Path, time::Instant};

fn cases() -> impl Iterator<Item = (u32, u8)> {
    (0..64).chain([1253, u32::MAX]).flat_map(|seed| (0..=OakLeaf::MAX_DETAIL).map(move |level| (seed, level)))
}

fn mesh(seed: u32, level: u8) -> Mesh {
    OakLeaf::from_seed(seed).mesh(level).expect("supported oak detail")
}

// Original vertex order, twelve little-endian floats per vertex, then the
// original u32 triangle list. Preserve float bits including signed zeros.
fn pack(mesh: &Mesh) -> Vec<u8> {
    use VertexAttributeValues::{Float32x2, Float32x3, Float32x4};
    let (Some(Float32x3(p)), Some(Float32x3(n)), Some(Float32x2(uv)), Some(Float32x4(t)), Some(Indices::U32(ids))) = (
        mesh.attribute(Mesh::ATTRIBUTE_POSITION),
        mesh.attribute(Mesh::ATTRIBUTE_NORMAL),
        mesh.attribute(Mesh::ATTRIBUTE_UV_0),
        mesh.attribute(Mesh::ATTRIBUTE_TANGENT),
        mesh.indices(),
    ) else {
        panic!("oak mesh layout changed");
    };
    assert_eq!([n.len(), uv.len(), t.len()], [p.len(); 3]);
    let mut bytes = Vec::with_capacity(48 * p.len() + 4 * ids.len());
    for i in 0..p.len() {
        for value in p[i].iter().chain(&n[i]).chain(&uv[i]).chain(&t[i]) {
            bytes.extend_from_slice(&value.to_le_bytes());
        }
    }
    for index in ids {
        bytes.extend_from_slice(&index.to_le_bytes());
    }
    bytes
}

fn dump(dir: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let mut manifest = String::from("seed\tlevel\tvertices\tindices\tbytes\n");
    for (seed, level) in cases() {
        let leaf = mesh(seed, level);
        let vertices = leaf.count_vertices();
        let indices = leaf.indices().unwrap().len();
        let bytes = pack(&leaf);
        assert_eq!(bytes.len(), vertices * 48 + indices * 4);
        fs::write(dir.join(format!("{seed}-{level}.bin")), &bytes)?;
        manifest.push_str(&format!("{seed}\t{level}\t{vertices}\t{indices}\t{}\n", bytes.len()));
    }
    fs::write(dir.join("manifest.tsv"), manifest)
}

fn bench(runs: usize) {
    // Keep an independent corpus for timing the encoder without regeneration.
    let corpus: Vec<_> = cases().map(|(seed, level)| mesh(seed, level)).collect();
    let vertices: usize = corpus.iter().map(Mesh::count_vertices).sum();
    let indices: usize = corpus.iter().map(|m| m.indices().unwrap().len()).sum();
    let bytes = vertices * 48 + indices * 4;
    println!("run\tmesh_ns\tpack_ns\tmeshes\tvertices\tindices\tbytes");
    for run in 0..=runs {
        let start = Instant::now();
        for (seed, level) in cases() {
            drop(black_box(mesh(black_box(seed), black_box(level))));
        }
        let mesh_ns = start.elapsed().as_nanos();
        let start = Instant::now();
        for leaf in &corpus {
            drop(black_box(pack(black_box(leaf))));
        }
        let pack_ns = start.elapsed().as_nanos();
        if run != 0 {
            println!("{run}\t{mesh_ns}\t{pack_ns}\t{}\t{vertices}\t{indices}\t{bytes}", corpus.len());
        }
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    match args.as_slice() {
        #[cfg(blood_host)]
        [cmd, count] if cmd == "compare" => {
            bridge::compare(count.to_str().ok_or("invalid run count")?.parse::<std::num::NonZeroUsize>()?.get());
        }
        [cmd, dir] if cmd == "dump" => dump(Path::new(dir))?,
        [cmd, count] if cmd == "bench" => {
            let runs = count.to_str().ok_or("invalid run count")?.parse::<std::num::NonZeroUsize>()?;
            bench(runs.get());
        }
        _ => return Err("usage: reference dump DIR | bench POSITIVE_RUN_COUNT".into()),
    }
    Ok(())
}
