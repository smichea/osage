// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Context, Result, ensure};
use glam::DVec3;
use osage_kart_boundary_light::{Layout, storage::Encoding};
use serde::Deserialize;
use std::{fs, path::Path};

#[derive(Deserialize)]
struct Field {
    layout: Layout,
    encoding: Encoding,
}

// The test surface is a continuous grid, confined to a 2 cm vertical interval.
// Intersect only the grid squares crossed inside that slab. No glTF, BVH or page cache is involved.
fn first_hit(origin: DVec3, dir: DVec3, cols: u32, rows: u32, side: u32) -> Option<f64> {
    if dir.y >= 0. {
        return None;
    }
    let enter = origin + dir * ((-5.979999 - origin.y) / dir.y);
    let leave = origin + dir * ((-6.000001 - origin.y) / dir.y);
    let spacing = 16. / f64::from(side);
    let squares = |a: f64, b: f64, tiles: u32| {
        let n = i64::from(tiles) * i64::from(side);
        let lo = (a.min(b) / spacing).floor() as i64 - 1;
        let hi = (a.max(b) / spacing).floor() as i64 + 1;
        lo.max(0)..=hi.min(n - 1)
    };
    let point = |x: i64, z: i64| {
        DVec3::new(x as f64 * spacing, f64::from(super::height(x as u32, z as u32)), z as f64 * spacing)
    };
    let mut nearest = f64::INFINITY;
    for x in squares(enter.x, leave.x, cols) {
        for z in squares(enter.z, leave.z, rows) {
            let (a, b, c, d) = (point(x, z), point(x + 1, z), point(x, z + 1), point(x + 1, z + 1));
            for [p, q, r] in [[a, c, b], [b, c, d]] {
                let normal = (q - p).cross(r - p);
                let t = normal.dot(p - origin) / normal.dot(dir);
                if !(0. ..nearest).contains(&t) {
                    continue;
                }
                let h = origin + dir * t;
                if [(p, q), (q, r), (r, p)].into_iter().all(|(u, v)| (v - u).cross(h - u).dot(normal) >= -1e-15) {
                    nearest = t;
                }
            }
        }
    }
    nearest.is_finite().then_some(nearest)
}

pub fn run(root: &Path, cols: u32, rows: u32, side: u32) -> Result<()> {
    let cells: Vec<String> = if root.join("track.json").exists() {
        let track: serde_json::Value = serde_json::from_slice(&fs::read(root.join("track.json"))?)?;
        serde_json::from_value(track["cells"].clone())?
    } else {
        vec![".".into()]
    };
    let mut max_error = 0.0_f64;
    let mut rays = 0;
    let mut hits = 0;
    let mut classifications = 0;
    for cell in cells {
        let path = root.join(cell);
        let Field { layout, encoding } = serde_json::from_slice(&fs::read(path.join("field.json"))?)?;
        ensure!(layout.cell.min[1] > -5.979999, "this oracle needs cameras above the surface");
        let width = layout.width()?;
        for face in 0..6 {
            let mut bytes = Vec::new();
            encoding.append(layout, face, fs::File::open(path.join(encoding.file(face)))?, &mut bytes)?;
            for (i, rgba) in bytes.as_chunks::<16>().0.iter().enumerate() {
                let depth = f32::from_le_bytes(rgba[12..16].try_into().unwrap());
                let (p, d) = layout.ray(face, i as u32 % width, i as u32 / width);
                let expected = first_hit(p.as_dvec3(), d.as_dvec3(), cols, rows, side);
                rays += 1;
                if expected.is_some() != (depth >= 0.) {
                    if classifications < 8 {
                        eprintln!("face {face} texel {i}: ray {p} {d}, expected {expected:?}, stored {depth}");
                    }
                    classifications += 1;
                }
                if let Some(t) = expected {
                    hits += 1;
                    max_error = max_error.max((f64::from(depth) - t).abs());
                }
            }
        }
    }
    println!(
        "{rays} rays, {hits} surface hits, {classifications} hit/sky disagreements, {max_error:.8} m maximum depth error"
    );
    ensure!(classifications == 0 && max_error < 0.001, "field differs from the reference grid");
    (hits > 0).then_some(()).context("no surface in the checked fields")
}
