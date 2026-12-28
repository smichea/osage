// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! CPU preparation of mipmapped, alpha-tested pictures.

use bevy::{
    asset::RenderAssetUsages,
    prelude::*,
    render::render_resource::{Extent3d, TextureDimension, TextureFormat},
};

/// Pack equal-sized tiles in row order as an sRGB image for alpha testing.
/// To prepare a single texture, pass one tile and one column. Each tile
/// contains row-major linear RGB and straight alpha in [0, 1]. Transparent
/// texels take the mean visible colour. Coverage is estimated over the
/// complete image. Lower levels can blend neighbouring tiles.
///
/// The returned image uses render-world storage. Set the desired sampler
/// before uploading. Returns `None` for an empty or incomplete grid, wrong
/// tile lengths, unrepresentable dimensions or an invalid cutoff or alpha.
pub fn cutout_atlas(tiles: &[&[Vec4]], tile_size: UVec2, columns: usize, cutoff: f32) -> Option<Image> {
    let [tw, th] = tile_size.to_array().map(|n| n as usize);
    if tw == 0 || th == 0 || columns == 0 || tiles.is_empty() || !tiles.len().is_multiple_of(columns) {
        return None;
    }
    let area = tw.checked_mul(th)?;
    if !(0.0..=1.0).contains(&cutoff) || tiles.iter().any(|tile| tile.len() != area) {
        return None;
    }
    let width = tw.checked_mul(columns)?;
    let height = th.checked_mul(tiles.len() / columns)?;
    let texels = width.checked_mul(height)?;
    if texels > isize::MAX as usize / size_of::<Vec4>() {
        return None;
    }
    let size = Extent3d { width: width.try_into().ok()?, height: height.try_into().ok()?, depth_or_array_layers: 1 };

    // Preserve atlas scan order for the floating-point sum, including
    // across tile boundaries. No full-size copy of the input is needed.
    let row = |y: usize| {
        let start = (y % th) * tw;
        let strip = &tiles[y / th * columns..][..columns];
        strip.iter().flat_map(move |tile| tile[start..start + tw].iter().copied())
    };
    let (mut sum, mut filled, mut passing) = (Vec3::ZERO, 0usize, 0usize);
    for p in (0..height).flat_map(row) {
        if !(0.0..=1.0).contains(&p.w) {
            return None;
        }
        if p.w > 0.0 {
            sum += p.truncate();
            filled += 1;
        }
        passing += usize::from(p.w >= cutoff);
    }
    let target = passing as f32 / texels as f32;
    let clear = (sum / filled.max(1) as f32).extend(0.0);
    let transparent = encode(clear);
    let levels = width.max(height).ilog2() + 1;
    let bytes = (0..levels).map(|i| (width >> i).max(1) * (height >> i).max(1) * 4).sum();
    let mut data = Vec::with_capacity(bytes);
    let (mut w, mut h) = ((width / 2).max(1), (height / 2).max(1));
    let mut level = vec![Vec4::ZERO; w * h];
    // Emit level zero and accumulate the first smaller level together.
    // Match the box filter's addition order. Ignore trailing odd samples
    // when halving, and replicate a dimension already down to one pixel.
    for y in 0..height.max(2) {
        for (x, p) in row(y.min(height - 1)).enumerate() {
            let colour = if p.w == 0.0 { clear } else { p };
            if y < height {
                data.extend_from_slice(&if p.w == 0.0 { transparent } else { encode(p) });
            }
            if x / 2 < w && y / 2 < h {
                let dst = &mut level[y / 2 * w + x / 2];
                *dst += colour;
                if width == 1 {
                    *dst += colour;
                }
            }
        }
    }

    let mut candidates = Vec::new();
    for i in 1..levels {
        if i == 1 {
            for p in &mut level {
                *p /= 4.0;
            }
        } else {
            (w, h) = halve(&mut level, w, h);
        }
        let scale = alpha_scale(&level, target, cutoff, &mut candidates);
        for p in &mut level {
            p.w = (p.w * scale).min(1.0);
            data.extend_from_slice(&if *p == clear { transparent } else { encode(*p) });
        }
    }
    debug_assert_eq!(data.len(), bytes);
    let mut image =
        Image::new_uninit(size, TextureDimension::D2, TextureFormat::Rgba8UnormSrgb, RenderAssetUsages::RENDER_WORLD);
    image.data = Some(data);
    image.texture_descriptor.mip_level_count = levels;
    Some(image)
}

fn encode(p: Vec4) -> [u8; 4] {
    Color::linear_rgba(p.x, p.y, p.z, p.w).to_srgba().to_u8_array()
}

// Destination indices never overtake the first unread source texel.
fn halve(level: &mut Vec<Vec4>, w: usize, h: usize) -> (usize, usize) {
    let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
    for y in 0..nh {
        for x in 0..nw {
            let mut sum = Vec4::ZERO;
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                sum += level[(2 * y + dy).min(h - 1) * w + (2 * x + dx).min(w - 1)];
            }
            level[y * nw + x] = sum / 4.0;
        }
    }
    level.truncate(nw * nh);
    (nw, nh)
}

fn alpha_scale(level: &[Vec4], target: f32, cutoff: f32, candidates: &mut Vec<f32>) -> f32 {
    // Find the least passing count using the same rounded division as
    // the coverage test. Multiplying the target and rounding up can add
    // one at an exact boundary.
    let n = level.len();
    let (mut lo, mut hi) = (0, n);
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if (mid as f32) / (n as f32) < target { lo = mid + 1 } else { hi = mid }
    }
    let needed = lo;
    let mut passing = 0;
    candidates.clear();
    for p in level {
        if p.w >= cutoff {
            passing += 1;
        } else if p.w * 4.0 >= cutoff {
            candidates.push(p.w);
        }
    }
    // A positive scale preserves alpha order. Only the last sample
    // needed to reach the target can change the answer to any trial.
    let pivot = if needed <= passing {
        cutoff
    } else if needed - passing > candidates.len() {
        0.0
    } else {
        *candidates.select_nth_unstable_by(needed - passing - 1, |a, b| b.total_cmp(a)).1
    };
    let (mut low, mut high) = (1.0, 4.0);
    for _ in 0..16 {
        let mid = (low + high) / 2.0;
        if pivot * mid < cutoff { low = mid } else { high = mid }
    }
    high
}

#[cfg(test)]
mod tests {
    use super::*;

    fn coverage(level: &[Vec4], cutoff: f32, scale: f32) -> f32 {
        level.iter().filter(|p| p.w * scale >= cutoff).count() as f32 / level.len() as f32
    }

    fn reference_scale(level: &[Vec4], target: f32, cutoff: f32) -> f32 {
        let (mut lo, mut hi) = (1.0, 4.0);
        for _ in 0..16 {
            let mid = (lo + hi) / 2.0;
            if coverage(level, cutoff, mid) < target { lo = mid } else { hi = mid }
        }
        hi
    }

    // Independent full levels and direct coverage counts, including
    // clamped edges, ties and the previous level's corrected alpha.
    fn reference(mut level: Vec<Vec4>, mut w: usize, mut h: usize, cutoff: f32) -> Vec<u8> {
        let filled: Vec<_> = level.iter().filter(|p| p.w > 0.0).collect();
        let mean = filled.iter().map(|p| p.truncate()).sum::<Vec3>() / filled.len().max(1) as f32;
        for p in &mut level {
            if p.w == 0.0 {
                *p = mean.extend(0.0);
            }
        }
        let target = coverage(&level, cutoff, 1.0);
        let mut data = Vec::new();
        loop {
            for p in &level {
                data.extend(Color::linear_rgba(p.x, p.y, p.z, p.w.clamp(0.0, 1.0)).to_srgba().to_u8_array());
            }
            if (w, h) == (1, 1) {
                return data;
            }
            let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
            let pixel = |x: usize, y: usize| level[y.min(h - 1) * w + x.min(w - 1)];
            let mut next = Vec::new();
            for y in 0..nh {
                for x in 0..nw {
                    let (i, j) = (x * 2, y * 2);
                    next.push((pixel(i, j) + pixel(i + 1, j) + pixel(i, j + 1) + pixel(i + 1, j + 1)) / 4.0);
                }
            }
            let scale = reference_scale(&next, target, cutoff);
            for p in &mut next {
                p.w = (p.w * scale).min(1.0);
            }
            (level, w, h) = (next, nw, nh);
        }
    }

    #[test]
    fn one_rank_matches_sixteen_full_coverage_counts() {
        let mut scratch = Vec::new();
        let mut state = 0x1979_1105u32;
        for n in [1, 2, 3, 5, 7, 11, 23, 31, 47, 127, 513] {
            let random: Vec<_> = (0..n)
                .map(|_| {
                    state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    Vec4::splat(state as f32 / u32::MAX as f32)
                })
                .collect();
            let tied: Vec<_> = (0..n).map(|i| Vec4::splat((i % 9) as f32 * 0.125)).collect();
            for level in [&random, &tied] {
                for cutoff in [0.0, 0.125, 0.37, 0.5, 1.0] {
                    for count in 0..=n {
                        let target = count as f32 / n as f32;
                        let scale = alpha_scale(level, target, cutoff, &mut scratch);
                        assert_eq!(scale, reference_scale(level, target, cutoff));
                    }
                }
            }
        }
    }

    #[test]
    fn packed_tiles_match_a_single_flat_texture_at_every_level() {
        for (tw, th, columns, rows) in [
            (1, 1, 1, 1),
            (1, 7, 1, 3),
            (9, 1, 3, 1),
            (1, 1, 5, 3),
            (3, 5, 2, 3),
            (16, 8, 3, 2),
            (7, 3, 3, 3),
            (2, 1, 1, 8),
        ] {
            let (w, h) = (tw * columns, th * rows);
            let mut tiles = vec![vec![Vec4::ZERO; tw * th]; columns * rows];
            let mut flat = Vec::new();
            for y in 0..h {
                for x in 0..w {
                    let p = Vec4::new(
                        x as f32 / w as f32,
                        y as f32 / h as f32,
                        ((7 * y + x) % 17) as f32 / 16.0,
                        ((x + 2 * y) % 5) as f32 / 4.0,
                    );
                    tiles[y / th * columns + x / tw][y % th * tw + x % tw] = p;
                    flat.push(p);
                }
            }
            let tiles: Vec<_> = tiles.iter().map(Vec::as_slice).collect();
            for cutoff in [0.0, 0.31, 0.5, 1.0] {
                let image = cutout_atlas(&tiles, UVec2::new(tw as u32, th as u32), columns, cutoff).unwrap();
                assert_eq!((image.width(), image.height()), (w as u32, h as u32));
                assert_eq!(image.texture_descriptor.format, TextureFormat::Rgba8UnormSrgb);
                assert_eq!(image.texture_descriptor.mip_level_count, w.max(h).ilog2() + 1);
                assert_eq!(image.data.unwrap(), reference(flat.clone(), w, h, cutoff));
            }
        }
    }

    #[test]
    fn empty_and_full_masks_keep_their_coverage() {
        for p in [Vec4::ZERO, Vec4::ONE] {
            let pixels = [p; 15];
            let atlas = cutout_atlas(&[&pixels], UVec2::new(5, 3), 1, 0.5).unwrap();
            assert!(atlas.data.unwrap().as_chunks::<4>().0.iter().all(|&c| c == encode(p)));
        }
    }

    #[test]
    fn invalid_layouts_and_cutoffs_do_not_produce_an_image() {
        let pixel = [Vec4::ONE];
        assert!(cutout_atlas(&[], UVec2::ONE, 1, 0.5).is_none());
        assert!(cutout_atlas(&[&pixel], UVec2::ONE, 0, 0.5).is_none());
        assert!(cutout_atlas(&[&pixel], UVec2::ONE, 2, 0.5).is_none());
        assert!(cutout_atlas(&[&pixel], UVec2::ZERO, 1, 0.5).is_none());
        assert!(cutout_atlas(&[&pixel], UVec2::new(1, 2), 1, 0.5).is_none());
        assert!(cutout_atlas(&[&pixel], UVec2::splat(u32::MAX), 1, 0.5).is_none());
        for v in [-0.1, 1.1, f32::NAN, f32::INFINITY] {
            assert!(cutout_atlas(&[&pixel], UVec2::ONE, 1, v).is_none());
            assert!(cutout_atlas(&[&[Vec4::splat(v)]], UVec2::ONE, 1, 0.5).is_none());
        }
    }
}
