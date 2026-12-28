// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Calibrate a binary alpha test under linear texture filtering.
//! See research/31-filtered-masks.md for comparisons and limitations.

use bevy::{
    image::{ImageAddressMode, ImageFilterMode},
    prelude::*,
    render::render_resource::{TextureDimension, TextureFormat},
};

/// Opt into filtered coverage at a fixed half-opacity test. Attach to
/// [`crate::Woods`] before planting to use [`Self::apply_overlapping`].
/// Use [`Self::apply`] on a texture with independent masks.
///
/// This can keep a small silhouette visible at more distances. It may
/// also increase variation in the pixel count as the silhouette moves.
/// It does not isolate a tile from its neighbours.
#[derive(Component, Clone, Copy, Debug, Default)]
pub struct FilteredCutout;

impl FilteredCutout {
    /// Rebuild lower alpha levels from the original base of a tightly
    /// packed 2D RGBA8 image whose view includes every stored mip.
    /// Use the full image size for a single mask.
    /// The material must test alpha at 0.5 without further modulation.
    /// All RGB bytes, the base level and the existing anisotropy limit
    /// on an explicit sampler stay intact. Select linear filtering and
    /// clamp at the outer edges, overriding any inherited sampler.
    ///
    /// Stop at the last available level with integral tiles at least
    /// four texels on both axes, up to twelve reductions. Smaller
    /// levels remain stored and unused.
    /// Return false without changes on incompatible inputs, including
    /// missing bytes, an incomplete grid or no such reduced level.
    pub fn apply(self, image: &mut Image, tile_size: UVec2) -> bool {
        Self::prepare(image, tile_size, false)
    }

    /// The same format, sampling and validation as [`Self::apply`],
    /// for overlapping masks such as crossed cards. After calibration,
    /// raise lower-level alpha by one eighth with saturation. This can
    /// reduce gaps through many layers and overfill an isolated mask.
    pub fn apply_overlapping(self, image: &mut Image, tile_size: UVec2) -> bool {
        Self::prepare(image, tile_size, true)
    }

    fn prepare(image: &mut Image, tile_size: UVec2, overlapping: bool) -> bool {
        let desc = &image.texture_descriptor;
        let [tw, th] = tile_size.to_array().map(|n| n as usize);
        let (w, h) = (desc.size.width as usize, desc.size.height as usize);
        let levels = desc.mip_level_count;
        if desc.dimension != TextureDimension::D2
            || desc.size.depth_or_array_layers != 1
            || desc.sample_count != 1
            || !matches!(desc.format, TextureFormat::Rgba8UnormSrgb | TextureFormat::Rgba8Unorm)
            || w == 0
            || h == 0
            || tw == 0
            || th == 0
            || !w.is_multiple_of(tw)
            || !h.is_multiple_of(th)
            || levels < 2
            || levels > w.max(h).ilog2() + 1
            || image
                .texture_view_descriptor
                .as_ref()
                .is_some_and(|v| v.base_mip_level != 0 || v.mip_level_count.is_some_and(|n| n != levels))
        {
            return false;
        }
        let Some(data) = image.data.as_mut() else { return false };
        let expected = (0..levels).try_fold(0usize, |sum, k| {
            let count = (w >> k).max(1).checked_mul((h >> k).max(1))?;
            sum.checked_add(count.checked_mul(4)?)
        });
        if expected != Some(data.len()) {
            return false;
        }
        let grid = Grid { w, h, tw, th };
        let last = grid.last(levels);
        if last == 0 {
            return false;
        }
        grid.rebuild(data, last, overlapping);

        let sampler = image.sampler.get_or_init_descriptor();
        sampler.min_filter = ImageFilterMode::Linear;
        sampler.mag_filter = ImageFilterMode::Linear;
        sampler.mipmap_filter = ImageFilterMode::Linear;
        sampler.address_mode_u = ImageAddressMode::ClampToEdge;
        sampler.address_mode_v = ImageAddressMode::ClampToEdge;
        sampler.lod_min_clamp = 0.0;
        sampler.lod_max_clamp = last as f32;
        true
    }
}

// One count per numerator in a 2×2 subgrid with weights (9,3,3,1)/16.
const HALF: usize = 255 * 8;
const BINS: usize = 255 * 16 + 1;
type Scale = [u8; 256];

#[derive(Clone, Copy)]
struct Grid {
    w: usize,
    h: usize,
    tw: usize,
    th: usize,
}

impl Grid {
    fn last(self, levels: u32) -> u32 {
        // At most 4^12 bytes in a sum, including for a 16K source.
        let mut last = (levels - 1).min(12).min(self.tw.trailing_zeros()).min(self.th.trailing_zeros());
        while last > 0 && self.tw.min(self.th) >> last < 4 {
            last -= 1;
        }
        last
    }

    fn half(self) -> Self {
        Self { w: self.w / 2, h: self.h / 2, tw: self.tw / 2, th: self.th / 2 }
    }

    fn tiles(self) -> impl Iterator<Item = Tile> {
        (0..self.h)
            .step_by(self.th)
            .flat_map(move |y| (0..self.w).step_by(self.tw).map(move |x| Tile { grid: self, x, y }))
    }

    fn rebuild(mut self, data: &mut [u8], last: u32, overlapping: bool) {
        let (base, mut tail) = data.split_at_mut(self.w * self.h * 4);
        let targets: Vec<_> = self
            .tiles()
            .map(|tile| {
                let mut covered = 0usize;
                tile.samples(base, |s| covered += usize::from(s >= HALF));
                tile.fraction(covered)
            })
            .collect();

        // Accumulate bytes, keeping the uncorrected pyramid independent
        // of each level's scale. Reduction can overwrite the used prefix.
        let mut sums = vec![0u32; self.w * self.h / 4];
        let mut counts = [0usize; BINS];
        for k in 1..=last {
            self = self.half();
            let (level, next) = tail.split_at_mut(self.w * self.h * 4);
            tail = next;
            let block = 1u32 << (2 * k);
            for (i, pixel) in level.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                // Top left of (x, y)'s 2×2 block at twice this stride.
                let (x, y) = (i % self.w, i / self.w);
                let a = 4 * y * self.w + 2 * x;
                let b = a + 2 * self.w;
                let sum = if k == 1 {
                    let alpha = |j: usize| u32::from(base[j * 4 + 3]);
                    alpha(a) + alpha(a + 1) + alpha(b) + alpha(b + 1)
                } else {
                    sums[a] + sums[a + 1] + sums[b] + sums[b + 1]
                };
                sums[i] = sum;
                pixel[3] = ((sum + block / 2) / block) as u8;
            }
            for (tile, &goal) in self.tiles().zip(&targets) {
                let lut = if self.tw.min(self.th) >= 32 {
                    tile.histogram_scale(level, goal, &mut counts)
                } else {
                    tile.line_scale(level, goal)
                };
                for y in tile.y..tile.y + self.th {
                    let start = 4 * (y * self.w + tile.x);
                    for pixel in level[start..start + 4 * self.tw].as_chunks_mut::<4>().0 {
                        pixel[3] = lut[pixel[3] as usize];
                    }
                }
            }
            // The next tile reads its neighbours. Wait for the whole
            // level, then adjust the sampled bytes without feeding
            // the result into this or any later calibration.
            if overlapping {
                for pixel in level.as_chunks_mut::<4>().0 {
                    pixel[3] = ((9 * u16::from(pixel[3]) + 4) / 8).min(255) as u8;
                }
            }
        }
    }
}

#[derive(Clone, Copy)]
struct Tile {
    grid: Grid,
    x: usize,
    y: usize,
}

fn scale(factor: f64) -> Scale {
    std::array::from_fn(|i| (i as f64 * factor).round() as u8)
}

impl Tile {
    fn fraction(self, passing: usize) -> f64 {
        passing as f64 / (4 * self.grid.tw * self.grid.th) as f64
    }

    /// The four subpixel centres at ±1/4 texel. Clamp only at the
    /// image boundary, as the sampler can read across internal seams.
    fn samples(self, level: &[u8], mut visit: impl FnMut(usize)) {
        let Grid { w, h, tw, th } = self.grid;
        let row = |y: usize| &level[4 * y * w..][..4 * w];
        for y in self.y..self.y + th {
            let up = row(y.saturating_sub(1));
            let mid = row(y);
            let down = row((y + 1).min(h - 1));
            for x in self.x..self.x + tw {
                let center = 4 * x + 3;
                let here = 9 * usize::from(mid[center]);
                let top = here + 3 * usize::from(up[center]);
                let bottom = here + 3 * usize::from(down[center]);
                for i in [x.saturating_sub(1), (x + 1).min(w - 1)] {
                    let j = 4 * i + 3;
                    let side = 3 * usize::from(mid[j]);
                    visit(top + side + usize::from(up[j]));
                    visit(bottom + side + usize::from(down[j]));
                }
            }
        }
    }

    fn histogram_scale(self, level: &[u8], goal: f64, counts: &mut [usize; BINS]) -> Scale {
        counts.fill(0);
        self.samples(level, |s| counts[s] += 1);
        let mut passing = 0;
        let mut best = (f64::MAX, usize::MAX);
        let mut pivot = HALF;
        for i in (1..BINS).rev() {
            passing += counts[i];
            let rank = ((self.fraction(passing) - goal).abs(), i.abs_diff(HALF));
            if rank < best {
                best = rank;
                pivot = i;
            }
        }
        // Centre the cut between successive integer numerators.
        if pivot == HALF {
            return scale(1.0);
        }
        scale((HALF as f64 / (pivot as f64 - 0.5)).min(4.0))
    }

    fn line_scale(self, level: &[u8], goal: f64) -> Scale {
        let (mut low, mut high, mut factor) = (0.0, 4.0, 1.0);
        let mut keep = scale(1.0);
        let mut best = (f64::MAX, f64::MAX);
        for _ in 0..10 {
            let lut = scale(factor);
            let area = self.filtered_area(level, &lut);
            let rank = ((area - goal).abs(), (factor - 1.0).abs());
            if rank < best {
                best = rank;
                keep = lut;
            }
            if area == goal {
                break;
            }
            if area < goal {
                low = factor;
            } else {
                high = factor;
            }
            factor = (low + high) * 0.5;
        }
        keep
    }

    /// Test the actual rounded bytes. Each corner belongs to exactly
    /// one tile. Already corrected neighbours keep their current values.
    fn filtered_area(self, level: &[u8], lut: &Scale) -> f64 {
        let Grid { w, h, tw, th } = self.grid;
        let signed = |x: usize, y: usize| {
            let i = (self.x + x).saturating_sub(1).min(w - 1);
            let j = (self.y + y).saturating_sub(1).min(h - 1);
            let a = level[(j * w + i) * 4 + 3];
            let value =
                if i >= self.x && i < self.x + tw && j >= self.y && j < self.y + th { lut[a as usize] } else { a };
            f64::from(value) - 127.5
        };
        let mut passing = 0.0;
        for y in 0..=th {
            let (mut top, mut bottom) = (signed(0, y), signed(0, y + 1));
            for x in 0..=tw {
                let (mut a, mut c) = (top, bottom);
                (top, bottom) = (signed(x + 1, y), signed(x + 1, y + 1));
                let (mut b, mut d) = (top, bottom);
                // Only half of each border cell falls inside this tile.
                let mut weight = 1.0;
                if x == 0 {
                    a = (a + b) * 0.5;
                    c = (c + d) * 0.5;
                    weight *= 0.5;
                } else if x == tw {
                    b = (a + b) * 0.5;
                    d = (c + d) * 0.5;
                    weight *= 0.5;
                }
                if y == 0 {
                    a = (a + c) * 0.5;
                    b = (b + d) * 0.5;
                    weight *= 0.5;
                } else if y == th {
                    c = (a + c) * 0.5;
                    d = (b + d) * 0.5;
                    weight *= 0.5;
                }
                passing += weight * coverage(a, b, c, d);
            }
        }
        passing / (tw * th) as f64
    }
}

/// Four parallel lines along the larger gradient of a bilinear cell.
/// Interpolate across each line to find its exact passing length.
fn coverage(a: f64, mut b: f64, mut c: f64, d: f64) -> f64 {
    if a.min(b).min(c).min(d) >= 0.0 {
        return 1.0;
    }
    if a.max(b).max(c).max(d) < 0.0 {
        return 0.0;
    }
    if (a - c).abs() + (b - d).abs() > (a - b).abs() + (c - d).abs() {
        std::mem::swap(&mut b, &mut c);
    }
    let mut total = 0.0;
    for t in [0.125, 0.375, 0.625, 0.875] {
        let left = a + (c - a) * t;
        let right = b + (d - b) * t;
        let hi = left.max(right);
        let lo = left.min(right);
        total += if lo >= 0.0 {
            1.0
        } else if hi < 0.0 {
            0.0
        } else {
            hi / (hi - lo)
        };
    }
    total * 0.25
}

#[cfg(test)]
mod tests;
