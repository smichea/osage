// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! S6 input exported by worlds/ville-paris/export-s6-trees.mjs.
//! The default replay keeps the original single resolution. The optional
//! detail comparison adds one index range on those same vertices.

mod detail;

use super::{Draws, Gpu, Layout, Target};
use bevy::math::Mat4;
use osage_procedural::{NestedSurface, indexed_levels};
use osage_render::{Tier, indexed::GpuIndexedBatch};
use std::{path::Path, time::Instant};

struct Tree {
    vertices: Vec<[f32; 9]>,
    triangles: Vec<[u32; 3]>,
    reduced: Vec<[u32; 3]>,
}

impl NestedSurface for Tree {
    type Vertex = [f32; 9];
    // This control has a single source. Distinct sources need distinct
    // keys unless they share their entire topology.
    type Topology = u8;
    fn vertex_count(&self, detail: u8) -> Option<usize> {
        (detail == 1 || (detail == 0 && !self.reduced.is_empty())).then_some(self.vertices.len())
    }
    fn topology(&self, source: u8, detail: u8) -> Option<(u8, usize)> {
        match (source, detail) {
            (1, 1) => Some((1, self.triangles.len())),
            (0 | 1, 0) if !self.reduced.is_empty() => Some((0, self.reduced.len())),
            _ => None,
        }
    }
    fn write_vertices(&self, _: u8, emit: impl FnMut(Self::Vertex)) {
        self.vertices.iter().copied().for_each(emit);
    }
    fn write_triangles(&self, _: u8, detail: u8, emit: impl FnMut([u32; 3])) {
        let faces = if detail == 1 { &self.triangles } else { &self.reduced };
        faces.iter().copied().for_each(emit);
    }
}

fn words<const N: usize>(path: &Path, count: usize) -> Vec<[u32; N]> {
    let bytes = std::fs::read(path).unwrap_or_else(|e| panic!("{} {e}", path.display()));
    assert_eq!(bytes.len(), count * N * 4);
    bytes
        .chunks_exact(4 * N)
        .map(|row| {
            let columns = row.as_chunks::<4>().0;
            std::array::from_fn(|i| u32::from_le_bytes(columns[i]))
        })
        .collect()
}

const N: usize = 14;

pub fn run(gpu: &Gpu, dir: &Path, compare_detail: bool) {
    let array = |name| words::<3>(&dir.join(name), 18415);
    let p = array("positions.bin");
    let n = array("normals.bin");
    let c = array("colors.bin");
    let vertices = (0..p.len())
        .map(|i| {
            let attributes = [p[i], n[i], c[i]];
            std::array::from_fn(|j| f32::from_bits(attributes[j / 3][j % 3]))
        })
        .collect();
    let tree = Tree { vertices, triangles: words(&dir.join("indices.bin"), 20143), reduced: Vec::new() };
    let matrices = |name, count| {
        words::<16>(&dir.join(name), count)
            .into_iter()
            .map(|w| Mat4::from_cols_array(&w.map(f32::from_bits)))
            .collect::<Vec<_>>()
    };
    let models = matrices("models.bin", N);
    let cameras = matrices("cameras.bin", 58);
    let views: Vec<[[f32; 16]; N]> =
        cameras.iter().map(|view| std::array::from_fn(|i| (*view * models[i]).to_cols_array())).collect();
    if compare_detail {
        return detail::run(gpu, dir, tree, &views);
    }
    let batch = indexed_levels(&[tree], &[(0, 1); N], usize::MAX, usize::MAX).unwrap();
    assert_eq!(batch.triangles(), 20143 * N);
    let geometry = GpuIndexedBatch::upload(&gpu.device, &batch).unwrap();
    assert_eq!(geometry.buffer_bytes(), 18415 * 36 + 20143 * 12);
    drop(batch);
    eprintln!("bridge placements={N} triangles={} shared_bytes={}", 20143 * N, geometry.buffer_bytes());
    println!("width,height,round,station,first,repeated_ns,instanced_ns");
    for tier in [Tier::T2, Tier::T3] {
        let (width, height) = tier.bench_resolution();
        let target = Target::new(gpu, Layout::Tree, width, height, N);
        let mut visible = 0;
        for (station, view) in views.iter().enumerate() {
            target.draw(view, Draws::Shared(&geometry));
            let original = target.pixels();
            visible += usize::from(original.as_chunks::<4>().0.iter().any(|p| p[..3] != [0; 3]));
            target.draw(view, Draws::Instanced(&geometry));
            assert!(target.pixels() == original, "different image at {width} {station}");
        }
        assert!(visible > 0);
        eprintln!("{width}x{height} identical_views={} nonempty={visible}", views.len());
        // Both shaders and targets are warm. Each sample includes command
        // encoding, transform transfer, submission and a wait for completion.
        for round in 0..4 {
            for (i, view) in views.iter().enumerate() {
                let time = |draws| {
                    let start = Instant::now();
                    target.draw(view, draws);
                    start.elapsed().as_nanos()
                };
                let (first, a, b) = if (i + round) % 2 == 0 {
                    ("repeated", time(Draws::Shared(&geometry)), time(Draws::Instanced(&geometry)))
                } else {
                    let b = time(Draws::Instanced(&geometry));
                    ("instanced", time(Draws::Shared(&geometry)), b)
                };
                println!("{width},{height},{round},{i},{first},{a},{b}");
            }
        }
    }
}
