// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Offscreen indexed drawing control. Pass the exported S6 tree directory
//! to include a native geometry replay of the 58 recorded views.
//! Run prepare.py on the directory and append --detail to compare
//! per-placement detail at fixed drawing-buffer sizes.

mod bridge;
mod pass;

use bevy::math::{Mat4, Vec3};
use osage_asset_oak::OakLeaf;
use osage_procedural::indexed_levels;
use osage_render::indexed::GpuIndexedBatch;
use pass::{Draws, Gpu, Layout, Target};

// Compare each tile at the same scale in all three binding modes.
fn atlas(gpu: &Gpu, parts: &[OakLeaf], selections: &[(usize, u8)], columns: usize, side: usize) {
    let rows = selections.len().div_ceil(columns);
    let width = columns * side;
    let height = rows * side;
    let upload = |views: &[(usize, u8)]| {
        let batch = indexed_levels(parts, views, usize::MAX, usize::MAX).unwrap();
        let geometry = GpuIndexedBatch::upload(&gpu.device, &batch).unwrap();
        assert_eq!(geometry.draws(), batch.draws());
        assert_eq!(geometry.buffer_bytes() as usize, batch.resident_bytes() - size_of_val(batch.draws()));
        geometry
    };
    assert_eq!(upload(&[]).buffer_bytes(), 0);
    let separate: Vec<_> = selections.iter().map(|&s| upload(&[s])).collect();
    let shared = upload(selections);
    let bytes = separate.iter().map(GpuIndexedBatch::buffer_bytes).sum::<u64>();
    assert!(shared.buffer_bytes() < bytes);
    let mvp: Vec<_> = (0..selections.len())
        .map(|i| {
            let x = -1.0 + (2 * (i % columns) + 1) as f32 / columns as f32;
            let y = 1.0 - (2.0 * (i / columns) as f32 + 1.84) / rows as f32;
            (Mat4::from_translation(Vec3::new(x, y, 0.5))
                * Mat4::from_scale(Vec3::new(18.0 / columns as f32, 11.4 / rows as f32, 1.)))
            .to_cols_array()
        })
        .collect();
    let target = Target::new(gpu, Layout::Oak, width as u32, height as u32, selections.len());
    target.draw(&mvp, Draws::Separate(&separate));
    let reference = target.pixels();
    let mut coverage = vec![0; rows * columns];
    for (i, pixel) in reference.as_chunks::<4>().0.iter().enumerate() {
        if pixel[..3] != [0; 3] {
            coverage[i % width / side + i / width / side * columns] += 1;
        }
    }
    let (used, unused) = coverage.split_at(selections.len());
    assert!(used.iter().all(|&n| n > 0), "blank tile {coverage:?}");
    assert!(unused.iter().all(|&n| n == 0), "spill into empty tile");
    for draws in [Draws::Shared(&shared), Draws::Local(&shared)] {
        target.draw(&mvp, draws);
        assert!(target.pixels() == reference, "shared draw differs from standalone geometry");
    }
    eprintln!(
        "oak draws={} separate_bytes={bytes} shared_bytes={} identical_pixels={} min_covered={}",
        selections.len(),
        shared.buffer_bytes(),
        reference.len() / 4,
        used.iter().min().unwrap()
    );
}

fn main() {
    let gpu = Gpu::open();
    let leaves: Vec<_> = (0..64).chain([1253, u32::MAX]).map(OakLeaf::from_seed).collect();
    // Exercise repeated requests and non-monotone source order separately.
    atlas(&gpu, &leaves, &[(1, 0), (0, 3), (1, 5), (1, 0), (2, 2), (0, 1), (64, 5), (64, 0)], 4, 192);
    // Reuse the selection masks of tools/blood-pilot/indexed.rs.
    for mode in ["one", "sparse", "all"] {
        let mut selections = Vec::new();
        for i in 0..leaves.len() {
            let mask = match mode {
                "one" => 1 << (i % 6),
                "sparse" => 1 + (i % 63),
                _ => 63,
            };
            for level in 0..=OakLeaf::MAX_DETAIL {
                if mask & (1 << level) != 0 {
                    selections.push((i, level));
                }
            }
        }
        atlas(&gpu, &leaves, &selections, 20, 64);
    }
    if let Some(directory) = std::env::args_os().nth(1) {
        bridge::run(&gpu, directory.as_ref(), std::env::args_os().nth(2).is_some_and(|s| s == "--detail"));
    }
}
