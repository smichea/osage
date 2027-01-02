// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Choose a self-contained rectangular group of directions before opening its bodies.

use anyhow::{Context as _, ensure};
use bevy::prelude::{Vec3, Vec3Swizzles};
use osage_hologram_stream::{Block, Packed, Tiling};

use crate::{Framing, Grid};

/// A bound on the decoded RGBA payload of one job, independent of the
/// residency allowance. Decoder scratch and GPU staging are separate.
pub(super) const DECODED: usize = 360 << 20;
pub(super) const MAX_EDGE: u32 = 4096;

pub(super) struct Index {
    pub frame: Framing,
    pub packed: Option<Packed>,
    tile: Tiling,
    shape: [u16; 2],
}

impl Index {
    pub fn new(frame: Framing, packed: Option<Packed>) -> anyhow::Result<Self> {
        let axis = |first: f32, last: f32, step: f32, limit: f32| -> anyhow::Result<u16> {
            ensure!(first >= -limit && last <= limit && first <= last && step > 0. && step.is_finite(), "invalid axis");
            let steps = (last - first) / step;
            ensure!(steps <= 512. && (steps - steps.round()).abs() < 1e-3, "irregular grid");
            Ok(steps.round() as u16 + 1)
        };
        let [a, b, da, e, f, de] = frame.grid;
        let shape = [axis(a, b, da, 180.)?, axis(e, f, de, 89.99)?];
        let tile = packed.as_ref().map_or(Tiling { rows: 2, columns: 4 }, |p| p.tiling);
        ensure!(
            (1..=12).contains(&tile.rows) && (1..=12).contains(&tile.columns) && tile.rows * tile.columns <= 12,
            "unsupported block size"
        );
        let t = frame.transform();
        ensure!(
            frame.radius.is_finite()
                && frame.radius > 0.
                && frame.radius < 100_000.
                && frame.aspect.is_finite()
                && (0.01..=8.).contains(&frame.aspect)
                && Vec3::from(frame.centre).is_finite()
                && t.translation.is_finite()
                && t.rotation.is_normalized(),
            "invalid framing"
        );
        Ok(Self { frame, packed, tile, shape })
    }

    /// Framing is in the baked object's space. Only use an edge sample
    /// within half a step, capped at three degrees. A larger miss needs
    /// a new capture, even when the existing block would fit in memory.
    pub fn select(&self, eye: Vec3) -> Option<Block> {
        let t = self.frame.transform();
        let delta = t.rotation.inverse() * (eye - t.translation) - Vec3::from(self.frame.centre);
        let radius = self.frame.radius;
        if !delta.is_finite()
            || (delta.x.abs() <= radius && delta.z.abs() <= 0.7 * radius && delta.y.abs() <= radius * self.frame.aspect)
        {
            return None;
        }
        let [a, b, da, e, f, de] = self.frame.grid;
        let [w, h] = self.shape;
        let nearest = |angle: f32, first: f32, last: f32, step: f32, count: u16| {
            let margin = (0.5 * step).min(3.);
            (first - margin..=last + margin)
                .contains(&angle)
                .then(|| (((angle - first) / step).round() as u16).min(count - 1))
        };
        let col = nearest(delta.x.atan2(delta.z).to_degrees(), a, b, da, w)?;
        let row = nearest(delta.y.atan2(delta.xz().length()).to_degrees(), e, f, de, h)?;
        Some(self.tile.block_of(row, col))
    }

    /// Eligibility is checked every frame, without allocating a new grid.
    /// A smaller, clipped edge block can fit when a full one cannot.
    pub fn admit(&self, eye: Vec3, allowance: usize) -> Option<Block> {
        Some(self.cost(eye, allowance)?.0)
    }

    /// Include the local reduction a transfer would require. A disk
    /// directory carries no image dimensions and spends no network bytes.
    pub fn cost(&self, eye: Vec3, allowance: usize) -> Option<(Block, usize)> {
        let block = self.select(eye)?;
        let factor = if let Some(pack) = &self.packed {
            let cols = self.tile.columns.min(self.shape[0] - self.tile.columns * block.column);
            let rows = self.tile.rows.min(self.shape[1] - self.tile.rows * block.row);
            factor_for(usize::from(cols * rows), pack.size, allowance).ok()?
        } else {
            1
        };
        Some((block, factor))
    }

    pub fn page(&self, block: Block) -> anyhow::Result<Window> {
        let [w, h] = self.shape;
        ensure!(block.row < h.div_ceil(self.tile.rows) && block.column < w.div_ceil(self.tile.columns), "outside grid");
        let r = block.row * self.tile.rows;
        let c = block.column * self.tile.columns;
        let rows = self.tile.rows.min(h - r);
        let cols = self.tile.columns.min(w - c);
        let [a, _, da, e, _, de] = self.frame.grid;
        let order = self.tile.views(block, h, w);
        let grid = Grid {
            azimuths: (c..c + cols).map(|j| a + j as f32 * da).collect(),
            elevations: (r..r + rows).map(|i| e + i as f32 * de).collect(),
        };
        Ok(Window { block, grid, order })
    }
}

pub(super) struct Window {
    pub block: Block,
    pub grid: Grid,
    // Video order alternates at each row. The texture arrays are row-major.
    pub order: Vec<(u16, u16)>,
}

impl Window {
    pub fn factor(&self, size: [u32; 2], allowance: usize) -> anyhow::Result<usize> {
        factor_for(self.order.len(), size, allowance)
    }
}

fn factor_for(count: usize, [width, height]: [u32; 2], allowance: usize) -> anyhow::Result<usize> {
    ensure!((1..=MAX_EDGE).contains(&width) && (1..=MAX_EDGE).contains(&height), "image dimensions");
    let full = count.checked_mul(width as usize * height as usize * 12).context("page size")?;
    ensure!(full <= DECODED, "page exceeds decode budget");
    let factor = crate::reduction(full, allowance);
    ensure!(
        width as usize >= factor && height as usize >= factor && full / (factor * factor) <= allowance,
        "page exceeds resident budget"
    );
    Ok(factor)
}
