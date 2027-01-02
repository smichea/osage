// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Independent smaller lit packs. Keep the same view indices, alignment
//! and depth rule as the client's local triplet reducer.

use std::{fs, path::Path};

use anyhow::{Context as _, ensure};

use crate::{
    Packed, Series,
    decode::{self, Picture},
    encode::{self, Quality},
};

/// Reduce a colour, masked depth and normal triplet in lockstep.
/// Choose the nearest covered texel of each complete square.
pub fn planes(factor: usize, [w, h]: [usize; 2], [dv, dd, dn]: [&[u8]; 3]) -> Option<[Vec<u8>; 3]> {
    let len = w.checked_mul(h)?.checked_mul(4)?;
    if factor == 0 || factor > w.min(h) || [dv, dd, dn].iter().any(|plane| plane.len() != len) {
        return None;
    }
    let (sw, sh) = (w / factor, h / factor);
    let (mut v, mut d, mut n) = (vec![0u8; sw * sh * 4], vec![0u8; sw * sh * 4], vec![0u8; sw * sh * 4]);
    for y in 0..sh {
        for x in 0..sw {
            // The texel of the square nearest the camera, or its first.
            let mut best = ((y * factor) * w + x * factor) * 4;
            let mut nearest = -1i32;
            for dy in 0..factor {
                let row = ((y * factor + dy) * w + x * factor) * 4;
                for dx in 0..factor {
                    let i = row + dx * 4;
                    let near = if dd[i + 2] > 127 { dd[i] as i32 * 256 + dd[i + 1] as i32 } else { -1 };
                    if near > nearest {
                        (nearest, best) = (near, i);
                    }
                }
            }
            let o = (y * sw + x) * 4;
            v[o..o + 4].copy_from_slice(&dv[best..best + 4]);
            d[o..o + 4].copy_from_slice(&dd[best..best + 4]);
            n[o..o + 4].copy_from_slice(&dn[best..best + 4]);
        }
    }
    Some([v, d, n])
}

const LIT: [Series; 4] = [Series::Depth, Series::Mask, Series::Albedo, Series::Normal];

fn dimensions(source: &Packed, factor: usize) -> anyhow::Result<[u32; 2]> {
    ensure!(matches!(factor, 2 | 4 | 8), "expected factor 2, 4 or 8");
    let size = source.size.map(|side| side / factor as u32);
    ensure!(
        source.size.iter().all(|&side| side <= 4096) && size.iter().all(|&side| side >= 64),
        "unsupported frame size"
    );
    let tile = source.tiling;
    let group = u64::from(tile.rows) * u64::from(tile.columns);
    ensure!(
        (1..=12).contains(&group) && group * u64::from(source.size[0]) * u64::from(source.size[1]) * 12 <= 512 << 20,
        "unsupported offline group"
    );
    ensure!(LIT.iter().all(|s| source.series.contains(s)), "need all four lit series");
    for axis in source.grid.as_chunks::<3>().0 {
        let [lo, hi, step] = *axis;
        ensure!(
            lo >= -180. && hi <= 180. && step.is_finite() && step > 0. && (0.0..=512.).contains(&((hi - lo) / step)),
            "invalid capture grid"
        );
    }
    Ok(size)
}

/// Derive a separate lit pack from trusted offline inputs. Never touch
/// the source. Publish the new index last, after a complete decode check.
/// This is an offline conversion with an additional generation of loss.
/// Depth quality zero preserves the selected decoded 12-bit depths. It
/// cannot restore information missing from the input.
pub fn pack(input: &Path, out: &Path, factor: usize, quality: Quality) -> anyhow::Result<Packed> {
    let manifest = input.join(Packed::FILE);
    ensure!(fs::metadata(&manifest)?.len() <= 256 << 10, "oversized directory");
    let source: Packed = serde_json::from_slice(&fs::read(manifest)?)?;
    let size = dimensions(&source, factor)?;
    let [width, height] = size;
    let grid = source.grid();
    let (rows, cols) = (grid.elevations.len() as u16, grid.azimuths.len() as u16);
    let mut smaller = Packed { size, series: LIT.to_vec(), bytes: Default::default(), ..source.clone() };
    fs::create_dir(out).context("level output must be a new directory")?;
    for block in source.tiling.blocks(rows, cols) {
        let count = source.tiling.views(block, rows, cols).len();
        let read = |kind| {
            let name = block.file(kind);
            let declared = *source.bytes.get(&name).with_context(|| format!("missing {name}"))?;
            let file = input.join(&name);
            ensure!(
                (1..=32 << 20).contains(&declared) && fs::metadata(&file)?.len() == declared,
                "invalid source length for {name}"
            );
            let body = fs::read(file)?;
            ensure!(body.len() as u64 == declared, "source changed");
            decode::checked_block(&body, kind, source.size, count)
        };
        let depth = decode::masked(read(Series::Depth)?, read(Series::Mask)?)?;
        let colour = read(Series::Albedo)?;
        let normals = read(Series::Normal)?;
        let mut frames = [const { Vec::new() }; 3];
        for ((v, d), n) in colour.into_iter().zip(depth).zip(normals) {
            let triplet = planes(factor, source.size.map(|s| s as usize), [&v.rgba, &d.rgba, &n.rgba])
                .context("mismatched planes")?;
            for (dest, rgba) in frames.iter_mut().zip(triplet) {
                dest.push(Picture { width, height, rgba });
            }
        }
        let mut decoded_depth = None;
        for (kind, plane) in LIT.into_iter().zip([1, 1, 0, 2]) {
            let name = block.file(kind);
            let encoded = encode::block(kind, &frames[plane], quality)?;
            let decoded =
                decode::checked_block(&encoded, kind, size, count).with_context(|| format!("validating {name}"))?;
            if quality.depth == 0 {
                match kind {
                    Series::Depth => decoded_depth = Some(decoded),
                    Series::Mask => {
                        let depth = decoded_depth.take().context("depth must precede mask")?;
                        let paired = decode::masked(depth, decoded)?;
                        encode::verify_depth(&frames[plane], &paired).with_context(|| format!("checking {name}"))?;
                    }
                    _ => {}
                }
            }
            fs::write(out.join(&name), &encoded)?;
            smaller.bytes.insert(name, encoded.len() as u64);
        }
    }
    fs::write(out.join(Packed::FILE), serde_json::to_vec(&smaller)?)?;
    Ok(smaller)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_covered_texel_selects_the_same_colour_and_normal_and_excludes_the_ground() {
        let (a, b) = ([1, 2, 3, 4], [5, 6, 7, 8]);
        let albedo = [a, b, a, a].concat();
        let normal = [b, a, b, b].concat();
        let depth = [[255, 255, 0, 0], [13, 0, 255, 255], [12, 255, 255, 255], [42, 4, 0, 255]].concat();
        let [v, d, n] = planes(2, [2, 2], [&albedo, &depth, &normal]).unwrap();
        assert_eq!(v, b);
        assert_eq!(d, [13, 0, 255, 255]);
        assert_eq!(n, a);
        assert_eq!(
            planes(1, [2, 2], [&albedo, &depth, &normal]).unwrap(),
            [albedo.clone(), depth.clone(), normal.clone()]
        );
        for (factor, shape) in [(0, [2, 2]), (3, [2, 2]), (1, [usize::MAX, 4]), (2, [2, 3])] {
            assert!(planes(factor, shape, [&albedo, &depth, &normal]).is_none());
        }
    }

    #[test]
    fn level_generation_requires_complete_lighting_and_bounded_sizes() {
        let mut p = Packed {
            centre: [0.; 3],
            radius: 3.,
            aspect: 0.7,
            at: [0., 0., 0., 0., 0., 0., 1.],
            grid: [-3., 3., 3., 0., 3., 3.],
            tiling: Default::default(),
            size: [2048, 1160],
            series: LIT.to_vec(),
            bytes: Default::default(),
        };
        assert_eq!(dimensions(&p, 4).unwrap(), [512, 290]);
        assert!(dimensions(&p, 0).is_err());
        p.grid[2] = 0.;
        assert!(dimensions(&p, 4).is_err());
        p.grid[2] = 3.;
        p.series.pop();
        assert!(dimensions(&p, 4).is_err());
    }
}
