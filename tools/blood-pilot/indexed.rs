// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Production CPU paths with identical prebuilt OakLeaf profiles.
//! Compare independently with a frozen reference.sh dump before timing.
//! Mesh construction includes Bevy metadata and separate attribute arrays.
//! The indexed path produces draw descriptors and interleaved shared storage.
//! Neither measurement includes renderer preparation, upload or destruction.

use bevy::mesh::{Indices, Mesh, VertexAttributeValues};
use osage_asset_oak::OakLeaf;
use osage_procedural::indexed_levels;
use std::{env, error::Error, fs, hint::black_box, mem::size_of_val, num::NonZeroUsize, path::Path, time::Instant};

type Selection = (usize, u8);

struct Case {
    name: &'static str,
    selections: Vec<Selection>,
    // Maximum payloads from the matched batch/compact.py pilot.
    target: usize,
}

fn cases() -> [Case; 3] {
    [("one", 5_234_448), ("sparse", 11_933_488), ("all", 20_566_224)].map(|(name, target)| {
        let mut selections = Vec::new();
        for i in 0..66 {
            let mask: u8 = match name {
                "one" => 1 << (i % 6),
                "sparse" => 1 + (i % 63) as u8,
                _ => 63,
            };
            for level in 0..6 {
                if mask & (1 << level) != 0 {
                    selections.push((i, level));
                }
            }
        }
        Case { name, selections, target }
    })
}

// Decode the original little-endian corpus once. Require the current standalone
// mesh to agree on every word and index before it can serve as a timing control.
struct Frozen {
    vertices: Vec<[u32; 12]>,
    indices: Vec<u32>,
}

fn read_corpus(dir: &Path, seeds: &[u32], leaves: &[OakLeaf]) -> std::io::Result<Vec<Frozen>> {
    use VertexAttributeValues::{Float32x2, Float32x3, Float32x4};
    let mut manifest = String::from("seed\tlevel\tvertices\tindices\tbytes\n");
    let mut corpus = Vec::new();
    for (&seed, leaf) in seeds.iter().zip(leaves) {
        for level in 0..6 {
            let mesh = leaf.mesh(level).unwrap();
            let (
                Some(Float32x3(p)),
                Some(Float32x3(n)),
                Some(Float32x2(uv)),
                Some(Float32x4(t)),
                Some(Indices::U32(ids)),
            ) = (
                mesh.attribute(Mesh::ATTRIBUTE_POSITION),
                mesh.attribute(Mesh::ATTRIBUTE_NORMAL),
                mesh.attribute(Mesh::ATTRIBUTE_UV_0),
                mesh.attribute(Mesh::ATTRIBUTE_TANGENT),
                mesh.indices(),
            )
            else {
                panic!("unexpected oak mesh layout");
            };
            let (nv, ni) = (p.len(), ids.len());
            assert_eq!([n.len(), uv.len(), t.len()], [nv; 3]);
            assert!(nv > 0 && ni > 0 && ni % 3 == 0);
            let data = fs::read(dir.join(format!("{seed}-{level}.bin")))?;
            let bytes = 48 * nv + 4 * ni;
            assert_eq!(data.len(), bytes, "seed {seed} level {level}");
            manifest.push_str(&format!("{seed}\t{level}\t{nv}\t{ni}\t{bytes}\n"));
            let mut words = data.chunks_exact(4).map(|w| u32::from_le_bytes(w.try_into().unwrap()));
            let mut vertices = Vec::with_capacity(nv);
            for i in 0..nv {
                let v: [u32; 12] = std::array::from_fn(|_| words.next().unwrap());
                let live = p[i].iter().chain(&n[i]).chain(&uv[i]).chain(&t[i]).map(|x| x.to_bits());
                assert!(live.eq(v), "standalone seed {seed} level {level} vertex {i}");
                vertices.push(v);
            }
            let indices: Vec<_> = words.collect();
            assert!(indices == *ids, "standalone seed {seed} level {level} indices");
            corpus.push(Frozen { vertices, indices });
        }
    }
    assert_eq!(fs::read_to_string(dir.join("manifest.tsv"))?, manifest);
    Ok(corpus)
}

fn check(case: &Case, leaves: &[OakLeaf], seeds: &[u32], corpus: &[Frozen]) {
    let batch = indexed_levels(leaves, &case.selections, usize::MAX, usize::MAX).unwrap();
    let draws = batch.draws();
    assert_eq!(draws.len(), case.selections.len());
    assert_eq!(size_of_val(draws), 16 * draws.len());
    let bytes = size_of_val(batch.vertices()) + size_of_val(batch.indices()) + size_of_val(draws);
    assert_eq!(batch.resident_bytes(), bytes);
    let (mut vertices, mut indices) = (0, 0);
    for (i, &(surface, level)) in case.selections.iter().enumerate() {
        let seed = seeds[surface];
        let reference = &corpus[6 * surface + usize::from(level)];
        let (bank, pattern) = batch.draw(i).unwrap();
        let d = &draws[i];
        let base = d.base_vertex as usize;
        let first = d.first_index as usize;
        assert!(std::ptr::eq(bank, &batch.vertices()[base..base + d.vertex_count as usize]));
        assert!(std::ptr::eq(pattern, &batch.indices()[first..first + d.index_count as usize]));
        assert_eq!(pattern.len(), reference.indices.len(), "seed {seed} level {level}");
        for (corner, (&local, &original)) in pattern.iter().zip(&reference.indices).enumerate() {
            assert_eq!(
                bank[local as usize].map(f32::to_bits),
                reference.vertices[original as usize],
                "seed {seed} level {level} triangle {} corner {}",
                corner / 3,
                corner % 3
            );
        }
        vertices += reference.vertices.len();
        indices += reference.indices.len();
    }
    assert_eq!(batch.triangles(), indices / 3);
    let logical = 48 * vertices + 4 * indices;
    eprintln!(
        "{} draws={} triangles={} standalone_vertices={vertices} standalone_indices={indices} standalone_payload={logical} indexed_vertices={} indexed_indices={} descriptors={} indexed_payload={bytes}",
        case.name,
        draws.len(),
        indices / 3,
        batch.vertices().len(),
        batch.indices().len(),
        size_of_val(draws)
    );
    assert!(bytes <= case.target && bytes < logical, "{} payload exceeds the pilot target", case.name);
}

// Keep the entire output alive across the end timestamp on both paths.
// Release it before the other path runs. No frozen arrays remain in memory.
fn elapsed<T>(build: impl FnOnce() -> T) -> u128 {
    let start = Instant::now();
    let output = black_box(build());
    let ns = start.elapsed().as_nanos();
    drop(output);
    ns
}

fn bench(case: &Case, leaves: &[OakLeaf], runs: usize) {
    let selections = case.selections.as_slice();
    let meshes = || {
        elapsed(|| {
            let leaves = black_box(leaves);
            black_box(selections).iter().map(|&(i, level)| leaves[i].mesh(level).unwrap()).collect::<Vec<Mesh>>()
        })
    };
    let indexed =
        || elapsed(|| indexed_levels(black_box(leaves), black_box(selections), usize::MAX, usize::MAX).unwrap());
    let mut ratios = Vec::with_capacity(runs);
    // Warm up both execution orders twice, then alternate within pairs.
    for i in 0..runs + 4 {
        let (mesh_ns, indexed_ns, first) = if i % 2 == 0 {
            (meshes(), indexed(), "mesh")
        } else {
            let ns = indexed();
            (meshes(), ns, "indexed")
        };
        if i >= 4 {
            let ratio = indexed_ns as f64 / mesh_ns as f64;
            ratios.push(ratio);
            println!("{}\t{}\t{first}\t{mesh_ns}\t{indexed_ns}\t{ratio:.9}", case.name, i - 3);
        }
    }
    ratios.sort_unstable_by(f64::total_cmp);
    let quantile = |q: f64| {
        let pos = (runs - 1) as f64 * q;
        let lo = ratios[pos.floor() as usize];
        lo + (ratios[pos.ceil() as usize] - lo) * pos.fract()
    };
    eprintln!(
        "{} pairs={runs} indexed/mesh median={:.6} q1={:.6} q3={:.6}",
        case.name,
        quantile(0.5),
        quantile(0.25),
        quantile(0.75)
    );
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let (dir, runs) = match args.as_slice() {
        [cmd, dir] if cmd == "check" => (dir, 0),
        [cmd, dir, count] if cmd == "bench" => {
            (dir, count.to_str().ok_or("invalid run count")?.parse::<NonZeroUsize>()?.get())
        }
        _ => return Err("usage: indexed check FROZEN_DIR | bench FROZEN_DIR POSITIVE_RUN_COUNT".into()),
    };
    let seeds: Vec<_> = (0..64).chain([1253, u32::MAX]).collect();
    let leaves: Vec<_> = seeds.iter().copied().map(OakLeaf::from_seed).collect();
    let cases = cases();
    let corpus = read_corpus(Path::new(dir), &seeds, &leaves)?;
    for case in &cases {
        check(case, &leaves, &seeds, &corpus);
    }
    drop(corpus);
    if runs > 0 {
        eprintln!(
            "CPU build only, retained Bevy meshes vs shared indexed buffers. Excludes profile generation, destruction and renderer preparation."
        );
        println!("case\trun\tfirst\tmesh_ns\tindexed_ns\tindexed_over_mesh");
        for case in &cases {
            bench(case, &leaves, runs);
        }
    }
    Ok(())
}
