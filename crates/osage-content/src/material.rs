// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{
    num::NonZeroUsize,
    path::{Path, PathBuf},
};

use bevy::{
    asset::RenderAssetUsages,
    image::{ImageAddressMode, ImageFilterMode, ImageSampler, ImageSamplerDescriptor},
    math::Affine2,
    prelude::*,
    render::render_resource::{Extent3d, TextureDimension, TextureFormat},
};
use zune_jpeg::JpegDecoder;

/// The three maps of a surface: colour, normal, and occlusion-roughness-metal.
#[derive(Clone)]
pub struct Surface {
    colour: Handle<Image>,
    normal: Handle<Image>,
    arm: Handle<Image>,
}

/// Resolutions a Poly Haven texture set is looked for in, best first.
const RESOLUTIONS: [&str; 2] = ["2k", "1k"];

/// The file of map `map` of Poly Haven texture set `id`, at the best
/// resolution there is.
fn map_file(root: &Path, id: &str, map: &str) -> PathBuf {
    let at = |resolution: &str| root.join("polyhaven").join(id).join(format!("{id}_{map}_{resolution}.jpg"));
    RESOLUTIONS.iter().map(|r| at(r)).find(|path| path.exists()).unwrap_or_else(|| at(RESOLUTIONS[0]))
}

impl Surface {
    /// Loads Poly Haven texture set `id` at the best resolution there is;
    /// `grade` adjusts each colour pixel (sRGB bytes) as it is loaded.
    /// `None` if the set is not there.
    pub fn load(root: &Path, id: &str, images: &mut Assets<Image>, grade: impl Fn([u8; 3]) -> [u8; 3]) -> Option<Self> {
        Self::load_with_limit(root, id, images, grade, NonZeroUsize::MAX)
    }

    /// Like [`Self::load`], retaining only mip levels whose longest edge
    /// fits `max_edge` pixels on each of the three maps.
    pub fn load_with_limit(
        root: &Path,
        id: &str,
        images: &mut Assets<Image>,
        grade: impl Fn([u8; 3]) -> [u8; 3],
        max_edge: NonZeroUsize,
    ) -> Option<Self> {
        Self::from_maps(root, id, images, Kind::Colour, grade, max_edge)
    }

    /// Loads Poly Haven texture set `id` as a grain: its light and dark
    /// without its colour, so that whatever is painted under it (a
    /// material's colour, a mesh's vertex colours) shows through with the
    /// surface's texture.
    pub fn load_grain(root: &Path, id: &str, images: &mut Assets<Image>) -> Option<Self> {
        Self::load_grain_with_limit(root, id, images, NonZeroUsize::MAX)
    }

    /// Like [`Self::load_grain`], computing grain at full resolution
    /// before limiting the longest retained edge of each map.
    pub fn load_grain_with_limit(
        root: &Path,
        id: &str,
        images: &mut Assets<Image>,
        max_edge: NonZeroUsize,
    ) -> Option<Self> {
        Self::from_maps(root, id, images, Kind::Grain, |p| p, max_edge)
    }

    fn from_maps(
        root: &Path,
        id: &str,
        images: &mut Assets<Image>,
        kind: Kind,
        grade: impl Fn([u8; 3]) -> [u8; 3],
        max_edge: NonZeroUsize,
    ) -> Option<Self> {
        let file = |map: &str| map_file(root, id, map);
        Some(Self {
            colour: images.add(texture(&file("diff"), kind, grade, max_edge)?),
            normal: images.add(texture(&file("nor_gl"), Kind::Normal, |p| p, max_edge)?),
            arm: images.add(texture(&file("arm"), Kind::Data, |p| p, max_edge)?),
        })
    }

    /// Its colour map (or grain).
    pub fn colour(&self) -> Handle<Image> {
        self.colour.clone()
    }

    /// A material of this surface, repeated every `tile` metres on meshes
    /// whose texture coordinates are in metres.
    pub fn material(&self, tile: f32) -> StandardMaterial {
        StandardMaterial {
            base_color_texture: Some(self.colour.clone()),
            normal_map_texture: Some(self.normal.clone()),
            // Occlusion in red, roughness in green, metal in blue: one map for both.
            metallic_roughness_texture: Some(self.arm.clone()),
            occlusion_texture: Some(self.arm.clone()),
            perceptual_roughness: 1.0,
            metallic: 0.0,
            uv_transform: Affine2::from_scale(Vec2::splat(1.0 / tile)),
            ..default()
        }
    }
}

/// A grain is stored at this mean, in linear light: what it covers is
/// painted `1 / GRAIN` times brighter to come out as meant.
pub const GRAIN: f32 = 0.5;

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    /// sRGB colour: mipmaps are averaged in linear light.
    Colour,
    /// sRGB colour reduced to its brightness, around a mean of [`GRAIN`].
    Grain,
    /// Unit vectors: mipmaps are renormalised.
    Normal,
    /// Linear data.
    Data,
}

/// A JPEG as a repeating texture with its mipmaps; `grade` adjusts each
/// pixel (sRGB bytes) first.
fn texture(path: &Path, kind: Kind, grade: impl Fn([u8; 3]) -> [u8; 3], max_edge: NonZeroUsize) -> Option<Image> {
    let bytes = std::fs::read(path).ok()?;
    let mut decoder = JpegDecoder::new(&bytes);
    let rgb = decoder.decode().inspect_err(|error| warn!("{}: {error}", path.display())).ok()?;
    let (width, height) = decoder.dimensions()?;
    let coloured = matches!(kind, Kind::Colour | Kind::Grain);
    let mut pixels: Vec<[f32; 3]> = rgb
        .as_chunks::<3>()
        .0
        .iter()
        .map(|p| grade(*p).map(|c| if coloured { to_linear(c) } else { f32::from(c) / 255.0 }))
        .collect();
    if kind == Kind::Grain {
        let brightness = |p: &[f32; 3]| 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
        let mean = pixels.iter().map(brightness).sum::<f32>() / pixels.len().max(1) as f32;
        for pixel in &mut pixels {
            // Half of its contrast is kept: a texture, not a pattern.
            *pixel = [(GRAIN * (0.5 + 0.5 * brightness(pixel) / mean.max(1e-4))).min(1.0); 3];
        }
    }
    Some(tiled_with_limit(pixels, width, height, kind, max_edge))
}

// A destination interval on an odd axis of 2m+1 pixels spans
// [2x+x/m, 2x+2+(x+1)/m]. Scale overlaps by m to keep integer weights.
fn coverage(size: usize, x: usize) -> [usize; 3] {
    match size {
        1 => [1, 0, 0],
        n if n.is_multiple_of(2) => [1, 1, 0],
        n => [n / 2 - x, n / 2, x + 1],
    }
}

fn area_mean(level: &[[f32; 3]], w: usize, h: usize, x: usize, y: usize) -> [f32; 3] {
    let at = 2 * y * w + 2 * x;
    if (w == 1 || w.is_multiple_of(2)) && (h == 1 || h.is_multiple_of(2)) {
        // Preserve the original four-tap order on even and singleton axes.
        let dx = usize::from(w > 1);
        let dy = if h > 1 { w } else { 0 };
        let mut sum = [0.0; 3];
        for i in [at, at + dx, at + dy, at + dy + dx] {
            let source = level[i];
            sum = [sum[0] + source[0], sum[1] + source[1], sum[2] + source[2]];
        }
        return sum.map(|c| c * 0.25);
    }
    let mut sum = [0.0; 3];
    let mut total = 0;
    let columns = coverage(w, x);
    for (dy, rows) in coverage(h, y).into_iter().enumerate() {
        for (dx, cols) in columns.into_iter().enumerate() {
            let weight = rows * cols;
            if weight != 0 {
                let pixel = level[at + dy * w + dx];
                for channel in 0..3 {
                    sum[channel] += pixel[channel] * weight as f32;
                }
                total += weight;
            }
        }
    }
    sum.map(|c| c / total as f32)
}

/// A repeating texture with its mipmaps, from `width` by `height` pixels in
/// linear values.
pub fn tiled(level: Vec<[f32; 3]>, width: usize, height: usize, kind: Kind) -> Image {
    tiled_with_limit(level, width, height, kind, NonZeroUsize::MAX)
}

/// Return the largest complete suffix of [`tiled`] whose width and height
/// fit `max_edge` pixels. Filtering uses the original linear pixels, but
/// larger levels are never encoded or added to the image's upload data.
pub fn tiled_with_limit(
    mut level: Vec<[f32; 3]>,
    width: usize,
    height: usize,
    kind: Kind,
    max_edge: NonZeroUsize,
) -> Image {
    assert!(width > 0 && height > 0 && width.checked_mul(height) == Some(level.len()));
    let coloured = matches!(kind, Kind::Colour | Kind::Grain);
    let (mut w, mut h) = (width, height);
    let (mut width, mut height) = (width, height);
    while width.max(height) > max_edge.get() {
        (width, height) = ((width / 2).max(1), (height / 2).max(1));
    }
    let levels = width.max(height).ilog2() + 1;
    let texels: usize = (0..levels).map(|i| (width >> i).max(1) * (height >> i).max(1)).sum();
    let mut data = Vec::with_capacity(texels * 4);
    loop {
        if w.max(h) <= max_edge.get() {
            for pixel in &level {
                let pixel = pixel.map(|c| if coloured { to_srgb(c) } else { (c * 255.0 + 0.5) as u8 });
                data.extend_from_slice(&[pixel[0], pixel[1], pixel[2], 255]);
            }
        }
        if w == 1 && h == 1 {
            break;
        }
        let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
        // Row-major output precedes every future input footprint, even
        // when neighbouring destination pixels share a source column.
        for y in 0..nh {
            for x in 0..nw {
                let mut mean = area_mean(&level, w, h, x, y);
                if kind == Kind::Normal {
                    let n = Vec3::from(mean.map(|c| c * 2.0 - 1.0)).normalize_or(Vec3::Z);
                    mean = n.to_array().map(|c| c * 0.5 + 0.5);
                }
                level[y * nw + x] = mean;
            }
        }
        level.truncate(nw * nh);
        (w, h) = (nw, nh);
    }

    let format = if coloured { TextureFormat::Rgba8UnormSrgb } else { TextureFormat::Rgba8Unorm };
    let size = Extent3d { width: width as u32, height: height as u32, depth_or_array_layers: 1 };
    let mut image = Image::new_uninit(size, TextureDimension::D2, format, RenderAssetUsages::RENDER_WORLD);
    image.data = Some(data);
    image.texture_descriptor.mip_level_count = levels;
    image.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
        address_mode_u: ImageAddressMode::Repeat,
        address_mode_v: ImageAddressMode::Repeat,
        mag_filter: ImageFilterMode::Linear,
        min_filter: ImageFilterMode::Linear,
        mipmap_filter: ImageFilterMode::Linear,
        anisotropy_clamp: 8,
        ..default()
    });
    image
}

fn to_linear(c: u8) -> f32 {
    let c = f32::from(c) / 255.0;
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}

fn to_srgb(c: f32) -> u8 {
    let c = if c <= 0.003_130_8 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 };
    (c.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

#[cfg(test)]
mod tests {
    use super::*;

    fn levels(image: &Image) -> Vec<&[u8]> {
        let size = image.texture_descriptor.size;
        let (mut w, mut h, mut at) = (size.width as usize, size.height as usize, 0);
        let data = image.data.as_ref().unwrap();
        let mut levels = Vec::new();
        for _ in 0..image.texture_descriptor.mip_level_count {
            levels.push(&data[at..at + w * h * 4]);
            at += w * h * 4;
            (w, h) = ((w / 2).max(1), (h / 2).max(1));
        }
        assert_eq!(at, data.len(), "the levels fill the data exactly");
        levels
    }

    #[test]
    fn a_texture_has_every_level_down_to_one_pixel() {
        let image = tiled(vec![[0.5; 3]; 8 * 2], 8, 2, Kind::Data);
        assert_eq!(image.texture_descriptor.mip_level_count, 4, "8×2, 4×1, 2×1, 1×1");
        assert_eq!(levels(&image).last().unwrap().len(), 4);
    }

    fn check_suffix(full: &Image, limited: &Image, limit: usize) {
        let mut size = full.texture_descriptor.size;
        let mut first = 0;
        while size.width.max(size.height) as usize > limit {
            size.width = (size.width / 2).max(1);
            size.height = (size.height / 2).max(1);
            first += 1;
        }
        assert_eq!(limited.texture_descriptor.size, size);
        assert_eq!(limited.texture_descriptor.format, full.texture_descriptor.format);
        assert_eq!(levels(limited), levels(full)[first..]);
        let payload = limited.data.as_ref().unwrap();
        assert_eq!(payload.capacity(), payload.len());
    }

    #[test]
    fn limited_textures_keep_exact_mip_bytes() {
        for (w, h) in [(16, 8), (9, 17), (1, 19), (27, 1), (1, 1)] {
            let pixels: Vec<_> = (0..w * h).map(|i| [(i % 17) as f32 / 16., (i % 9) as f32 / 8., 0.75]).collect();
            for kind in [Kind::Data, Kind::Colour, Kind::Grain, Kind::Normal] {
                let full = tiled(pixels.clone(), w, h, kind);
                for edge in [1, 2, 3, 7, 8, 9, 16, 17, 32] {
                    let limited = tiled_with_limit(pixels.clone(), w, h, kind, NonZeroUsize::new(edge).unwrap());
                    check_suffix(&full, &limited, edge);
                }
            }
        }
    }

    #[test]
    #[ignore = "requires OSAGE_ASSETS with the 2k asphalt_02 maps"]
    fn capped_surface_upload_bytes() {
        let root = PathBuf::from(std::env::var_os("OSAGE_ASSETS").unwrap());
        let mut images = Assets::default();
        let limit = NonZeroUsize::new(512).unwrap();
        let grade = |[r, g, b]: [u8; 3]| [r / 2, g, b];
        let full = Surface::load(&root, "asphalt_02", &mut images, grade).unwrap();
        let capped = Surface::load_with_limit(&root, "asphalt_02", &mut images, grade, limit).unwrap();
        let mut before = 0;
        let mut after = 0;
        for (source, target) in [(full.colour, capped.colour), (full.normal, capped.normal), (full.arm, capped.arm)] {
            let full = images.get(&source).unwrap();
            let capped = images.get(&target).unwrap();
            check_suffix(full, capped, limit.get());
            before += full.data.as_ref().unwrap().len();
            after += capped.data.as_ref().unwrap().len();
        }
        println!("Three RGBA maps, full {before} bytes, capped {after} bytes");
        assert!(after * 10 < before);
    }

    #[test]
    fn odd_edges_contribute_by_covered_area() {
        let mut pixels = vec![[0.0; 3]; 5 * 3];
        pixels[14][0] = 1.0;
        pixels[2][1] = 1.0;
        let image = tiled(pixels, 5, 3, Kind::Data);
        let chain = levels(&image);
        assert_eq!(chain[1], &[0, 17, 0, 255, 34, 17, 0, 255]);
        assert_eq!(chain[2], &[17, 17, 0, 255]);
    }

    #[test]
    fn rectangular_mips_preserve_the_linear_mean() {
        for h in 1..=17 {
            for w in 1..=17 {
                let pixels: Vec<_> = (0..w * h).map(|i| [((i * 37 + 7) % 101) as f32 / 100.0; 3]).collect();
                let mean = pixels.iter().map(|p| f64::from(p[0])).sum::<f64>() / pixels.len() as f64;
                let image = tiled(pixels, w, h, Kind::Data);
                let actual = levels(&image).last().unwrap()[0];
                assert!((f64::from(actual) - 255.0 * mean).abs() <= 0.501, "{w}x{h}");
            }
        }
    }

    #[test]
    fn each_reduction_matches_fractional_pixel_intersections() {
        let overlap = |i: usize, j: usize, scale: f64| {
            ((i as f64 + 1.0).min((j + 1) as f64 * scale) - (i as f64).max(j as f64 * scale)).max(0.0)
        };
        for (w, h) in [(1, 7), (9, 1), (5, 6), (8, 3), (7, 9), (8, 8)] {
            let pixels: Vec<_> = (0..w * h).map(|i| [((i * 37 + 7) % 101) as f32 / 100.0; 3]).collect();
            let (nw, nh) = ((w / 2).max(1), (h / 2).max(1));
            let (sx, sy) = (w as f64 / nw as f64, h as f64 / nh as f64);
            for y in 0..nh {
                for x in 0..nw {
                    let mut reference = 0.0;
                    for (i, pixel) in pixels.iter().enumerate() {
                        reference += f64::from(pixel[0]) * overlap(i % w, x, sx) * overlap(i / w, y, sy);
                    }
                    let actual = area_mean(&pixels, w, h, x, y)[0];
                    assert!((f64::from(actual) - reference / (sx * sy)).abs() < 1e-6);
                }
            }
        }
    }

    #[test]
    fn odd_normals_include_the_last_vector_before_normalizing() {
        let image = tiled(vec![[1., 0.5, 0.5], [0., 0.5, 0.5], [0.5, 1., 0.5]], 1, 3, Kind::Normal);
        assert_eq!(levels(&image)[1], &[128, 255, 128, 255]);
    }

    #[test]
    fn colours_are_averaged_in_linear_light() {
        // Black and white: their mean is half the light, which sRGB stores near 188, not 128.
        let image = tiled(vec![[0.0; 3], [1.0; 3], [1.0; 3], [0.0; 3]], 2, 2, Kind::Colour);
        let mean = levels(&image)[1][0];
        assert!((186..=189).contains(&mean), "{mean}");
        assert_eq!(image.texture_descriptor.format, TextureFormat::Rgba8UnormSrgb);
    }

    #[test]
    fn normals_stay_unit_vectors_down_the_levels() {
        // Two normals leaning opposite ways average to straight up, not to a short vector.
        let lean = |x: f32| [x * 0.5 + 0.5, 0.5, (1.0 - x * x).sqrt() * 0.5 + 0.5];
        let image = tiled(vec![lean(0.8), lean(-0.8), lean(0.8), lean(-0.8)], 2, 2, Kind::Normal);
        let n = levels(&image)[1];
        let v = Vec3::new(n[0] as f32, n[1] as f32, n[2] as f32) / 255.0 * 2.0 - 1.0;
        assert!((v.length() - 1.0).abs() < 0.02, "length {}", v.length());
        assert!(v.z > 0.99, "straight up: {v}");
    }

    #[test]
    fn srgb_bytes_survive_the_trip_through_linear_light() {
        for byte in 0..=255u8 {
            assert_eq!(to_srgb(to_linear(byte)), byte);
        }
    }

    #[test]
    fn the_best_resolution_there_is_is_chosen() {
        let root = std::env::temp_dir().join(format!("osage-content-test-{}", std::process::id()));
        let set = root.join("polyhaven").join("road");
        std::fs::create_dir_all(&set).unwrap();
        std::fs::write(set.join("road_diff_1k.jpg"), b"").unwrap();
        assert!(map_file(&root, "road", "diff").ends_with("road_diff_1k.jpg"));
        std::fs::write(set.join("road_diff_2k.jpg"), b"").unwrap();
        assert!(map_file(&root, "road", "diff").ends_with("road_diff_2k.jpg"));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
