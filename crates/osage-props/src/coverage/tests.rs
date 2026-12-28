// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use bevy::image::ImageSampler;

fn image(w: usize, h: usize, n: usize, alpha: impl Fn(usize, usize, usize) -> f32) -> Image {
    let grid: Vec<Vec<Vec4>> = (0..n)
        .map(|t| {
            (0..w * h)
                .map(|i| {
                    let (x, y) = (i % w, i / w);
                    Vec4::new(x as f32 / w as f32, 0.2, y as f32 / h as f32, alpha(t, x, y))
                })
                .collect()
        })
        .collect();
    let tiles: Vec<_> = grid.iter().map(Vec::as_slice).collect();
    crate::cutout_atlas(&tiles, UVec2::new(w as u32, h as u32), n, 0.5).unwrap()
}

fn alpha(bytes: &[u8], w: usize, u: f64, v: f64) -> f64 {
    // Tile-local query positions are expressed in atlas texels. Clamp
    // at the image boundary and use linear interpolation independently.
    let h = bytes.len() / 4 / w;
    let (x, y) = ((u - 0.5).clamp(0., (w - 1) as f64), (v - 0.5).clamp(0., (h - 1) as f64));
    let (a, b) = (x.fract(), y.fract());
    let texel = |i: usize, j: usize| f64::from(bytes[4 * (j.min(h - 1) * w + i.min(w - 1)) + 3]);
    let (i, j) = (x as usize, y as usize);
    (1. - b) * ((1. - a) * texel(i, j) + a * texel(i + 1, j))
        + b * ((1. - a) * texel(i, j + 1) + a * texel(i + 1, j + 1))
}

#[test]
fn the_histogram_reads_the_actual_neighbours_in_both_axes() {
    let grid = Grid { w: 12, h: 10, tw: 4, th: 5 };
    let bytes: Vec<_> = (0..grid.w * grid.h).flat_map(|i| [0, 0, 0, ((i * 961 + 17 * i * i) % 256) as u8]).collect();
    for tile in grid.tiles() {
        let mut got = Vec::new();
        tile.samples(&bytes, |s| got.push(s));
        let mut expected = Vec::new();
        for j in 0..grid.th * 2 {
            for i in 0..grid.tw * 2 {
                let u = tile.x as f64 + (i as f64 + 0.5) * 0.5;
                let v = tile.y as f64 + (j as f64 + 0.5) * 0.5;
                expected.push((alpha(&bytes, grid.w, u, v) * 16.) as usize);
            }
        }
        got.sort_unstable();
        expected.sort_unstable();
        assert_eq!(got, expected);
    }
}

#[test]
fn lines_recover_horizontal_vertical_and_diagonal_cuts() {
    assert_eq!(coverage(0., 0., 0., 0.), 1.);
    assert_eq!(coverage(-1., -1., -1., -1.), 0.);
    assert_eq!(coverage(3., -1., 3., -1.), 0.75);
    assert_eq!(coverage(3., 3., -1., -1.), 0.75);
    assert_eq!(coverage(1., 0., 0., -1.), 0.5);
    assert_eq!(coverage(1., -1., -1., 1.), 0.5);
    let tile = Grid { w: 8, h: 4, tw: 4, th: 4 }.tiles().next().unwrap();
    // Beyond the tile edge, the next black texel remains unchanged.
    let bytes: Vec<_> = (0..32).flat_map(|i| [0, 0, 0, if i % 8 < 4 { 128 } else { 0 }]).collect();
    let a = tile.filtered_area(&bytes, &scale(1.));
    let b = tile.filtered_area(&bytes, &scale(2.));
    assert_eq!(a, (3.5 + 0.5 / 128.) / 4.);
    assert_eq!(b, 1.);
}

#[test]
fn overlapping_masks_adjust_only_the_calibrated_alpha_bytes() {
    // Contrast between neighbours makes a premature adjustment of
    // the first picture visible to the calibration of the next one.
    let mut separate = image(64, 32, 3, |t, x, y| ((t * 29 + x * 3 + y * x * 7) % 256) as f32 / 255.);
    let mut stacked = separate.clone();
    let size = UVec2::new(64, 32);
    assert!(FilteredCutout.apply(&mut separate, size));
    assert!(FilteredCutout.apply_overlapping(&mut stacked, size));
    assert_eq!(stacked.sampler.get_or_init_descriptor().lod_max_clamp, 3.);
    let mut expected = separate.data.unwrap();
    let mut offset = 64 * 32 * 3 * 4;
    let mut changed = 0;
    for k in 1..=3 {
        let end = offset + ((64 * 32 * 3 * 4) >> (2 * k));
        for pixel in expected[offset..end].as_chunks_mut::<4>().0 {
            let lifted = (f32::from(pixel[3]) * 1.125).round() as u8;
            changed += usize::from(lifted != pixel[3]);
            pixel[3] = lifted;
        }
        offset = end;
    }
    assert!(changed > 0 && offset < expected.len());
    assert_eq!(stacked.data.as_ref().unwrap(), &expected);
    assert!(FilteredCutout.apply_overlapping(&mut stacked, size));
    assert!(!FilteredCutout.apply_overlapping(&mut stacked, UVec2::splat(7)));
    assert_eq!(stacked.data.as_ref().unwrap(), &expected);
    assert_eq!(stacked.sampler.get_or_init_descriptor().lod_max_clamp, 3.);
}

#[test]
fn limits_the_sampler_to_integral_tiles_and_preserves_every_other_channel() {
    for (w, h, last) in [(16, 8, 1), (32, 48, 3), (30, 32, 1), (256, 256, 6)] {
        let mut img = image(w, h, 3, |t, x, y| ((t * 97 + x * 5 + y * x * 3) % 256) as f32 / 255.);
        img.sampler.get_or_init_descriptor().anisotropy_clamp = 4;
        let old = img.data.clone().unwrap();
        let size = UVec2::new(w as u32, h as u32);
        assert!(FilteredCutout.apply(&mut img, size));
        let desc = img.sampler.get_or_init_descriptor();
        assert_eq!(desc.anisotropy_clamp, 4);
        assert_eq!(desc.lod_max_clamp, last as f32);
        assert_eq!(desc.lod_min_clamp, 0.);
        assert!(matches!(desc.mipmap_filter, ImageFilterMode::Linear));
        assert!(matches!(desc.address_mode_u, ImageAddressMode::ClampToEdge));
        let actual = img.data.as_ref().unwrap();
        let base = 3 * w * h * 4;
        assert_eq!(old.len(), actual.len());
        assert_eq!(&old[..base], &actual[..base]);
        assert!(old.iter().zip(actual).enumerate().all(|(i, (a, b))| i % 4 == 3 || a == b));
        let end: usize = (0..=last).map(|k| base >> (2 * k)).sum();
        assert_eq!(&old[end..], &actual[end..]);
        let once = actual.clone();
        assert!(FilteredCutout.apply(&mut img, size));
        assert_eq!(img.data.as_ref().unwrap(), &once);
    }
}

#[test]
fn empty_and_solid_masks_remain_constant() {
    for v in [0., 1.] {
        let mut img = image(64, 64, 2, |_, _, _| v);
        let old = img.data.clone();
        assert!(FilteredCutout.apply(&mut img, UVec2::splat(64)));
        assert_eq!(img.data, old);
    }
}

#[test]
fn a_subtexel_checker_cannot_retain_partial_coverage() {
    let mut img = image(16, 16, 1, |_, x, y| ((x + y) % 2) as f32);
    img.texture_descriptor.format = TextureFormat::Rgba8Unorm;
    let levels = img.texture_descriptor.mip_level_count;
    img.texture_view_descriptor.get_or_insert_default().mip_level_count = Some(levels);
    assert!(FilteredCutout.apply(&mut img, UVec2::splat(16)));
    // Every 2×2 block has the same mean. Scaling cannot recover
    // the lost edges or manufacture an alternating pattern.
    for k in 1..=2 {
        let fraction = visible(&img, k, 0);
        assert!(fraction == 0. || fraction == 1.);
    }
}

#[test]
fn rejects_incompatible_images_before_any_write() {
    let original = image(16, 16, 1, |_, x, y| ((x + y) % 11) as f32 / 10.);
    let unchanged = |mut img: Image, size: UVec2| {
        let old = img.data.clone();
        assert!(!FilteredCutout.apply(&mut img, size));
        assert_eq!(img.data, old);
        assert!(matches!(img.sampler, ImageSampler::Default));
    };
    for tile in [UVec2::ZERO, UVec2::splat(1), UVec2::splat(4), UVec2::splat(11), UVec2::new(8, 0)] {
        unchanged(original.clone(), tile);
    }
    for case in 0..11 {
        let mut img = original.clone();
        match case {
            0 => img.texture_descriptor.dimension = TextureDimension::D3,
            1 => img.texture_descriptor.size.depth_or_array_layers = 2,
            2 => img.texture_descriptor.format = TextureFormat::Bgra8UnormSrgb,
            3 => img.texture_descriptor.sample_count = 4,
            4 => img.texture_descriptor.mip_level_count = 1,
            5 => img.texture_descriptor.mip_level_count = 33,
            6 => img.data = None,
            7 => {
                img.data.as_mut().unwrap().pop();
            }
            8 => img.texture_view_descriptor.get_or_insert_default().base_mip_level = 1,
            9 => img.texture_view_descriptor.get_or_insert_default().mip_level_count = Some(1),
            _ => img.data.as_mut().unwrap().push(0),
        }
        unchanged(img, UVec2::splat(16));
    }
}

// Independently sample a whole tile at a regular grid of UVs.
fn visible(img: &Image, k: usize, tile: usize) -> f64 {
    let base = img.width() as usize * img.height() as usize;
    let start: usize = (0..k).map(|i| (base >> (2 * i)) * 4).sum();
    let w = (img.width() as usize) >> k;
    let side = (img.height() as usize) >> k;
    let bytes = &img.data.as_ref().unwrap()[start..start + 4 * w * side];
    let mut hits = 0;
    for y in 0..129 {
        for x in 0..129 {
            let u = tile as f64 + (x as f64 + 0.5) / 129.;
            let v = (y as f64 + 0.5) / 129.;
            hits += usize::from(alpha(bytes, w, u * side as f64, v * side as f64) >= 127.5);
        }
    }
    hits as f64 / (129. * 129.)
}

#[test]
fn a_thin_mark_and_a_hollow_shape_keep_their_own_passing_area() {
    let source = image(64, 64, 3, |i, x, y| {
        let d = x.abs_diff(32).pow(2) + y.abs_diff(32).pow(2);
        let hit = match i {
            0 => (28..36).contains(&x) && (4..60).contains(&y),
            1 => (12 * 12..27 * 27).contains(&d),
            _ => x % 13 < 3 && (3..60).contains(&y),
        };
        if hit { 1. } else { 0. }
    });
    let mut filtered = source.clone();
    assert!(FilteredCutout.apply(&mut filtered, UVec2::splat(64)));
    let (mut original_error, mut filtered_error) = (0., 0.);
    for t in 0..3 {
        let goal = visible(&source, 0, t);
        for k in 1..=4 {
            original_error += (visible(&source, k, t) - goal).abs();
            let area = visible(&filtered, k, t);
            assert!(area > 0.0, "tile {t}, level {k}");
            filtered_error += (area - goal).abs();
        }
    }
    assert!(filtered_error < original_error, "{filtered_error} vs {original_error}");
}
