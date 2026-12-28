// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Project local geometry into a view and draw a selection of resident
//! ranges without changing instance order (D-1275).

use crate::indexed::GpuIndexedBatch;
use bevy::{
    math::{DVec3, DVec4, Mat4, UVec2, Vec3},
    render::render_phase::TrackedRenderPass,
};
use osage_procedural::{IndexedDraw, detail::Choice};
use std::ops::Range;

/// Local box enclosing all alternatives, including any displacement.
#[derive(Clone, Copy, Debug)]
pub struct DetailBox {
    min: DVec3,
    max: DVec3,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Projection {
    /// Strictly outside one clip plane. Other passes may still need it.
    Outside,
    /// Conservative demand for a possible contributor. A box crossing
    /// the eye plane has infinite density.
    Visible { pixels_per_unit: f64 },
}

impl DetailBox {
    pub fn new(min: Vec3, max: Vec3) -> Option<Self> {
        (min.is_finite() && max.is_finite() && min.cmple(max).all())
            .then(|| Self { min: min.as_dvec3(), max: max.as_dvec3() })
    }

    /// Use the same matrix as the vertex shader and the actual viewport
    /// size in drawing-buffer pixels. WebGPU depth must lie in 0..=w,
    /// including reverse Z. Invalid input is distinct from culling.
    pub fn project(self, clip_from_local: Mat4, viewport: UVec2) -> Option<Projection> {
        if viewport.min_element() == 0 || !clip_from_local.is_finite() {
            return None;
        }
        let m = clip_from_local.as_dmat4();
        let [x, y, z, w] = std::array::from_fn(|i| m.row(i));
        let center = ((self.min + self.max) * 0.5).extend(1.);
        let half = ((self.max - self.min) * 0.5).extend(0.);
        // Bound the precision lost to the shader's f32 multiply-adds,
        // including cancellation of large translation terms.
        let bound = center.abs() + half;
        let magnitude = [x, y, z, w].into_iter().map(|row| row.abs().dot(bound)).fold(0., f64::max);
        if magnitude > f64::from(f32::MAX) {
            return None;
        }
        let guard = 8. * (f64::from(f32::EPSILON) * magnitude + f64::from(f32::MIN_POSITIVE));
        let outside = |plane: DVec4| plane.dot(center) + plane.abs().dot(half) < -guard;
        if [w + x, w - x, w + y, w - y, z, w - z].into_iter().any(outside) {
            return Some(Projection::Outside);
        }
        let min_w = w.dot(center) - w.abs().dot(half);
        if min_w <= guard {
            return Some(Projection::Visible { pixels_per_unit: f64::INFINITY });
        }

        // With positive w, projected interior points lie in the convex
        // hull of the projected corners. The numerator of the projection
        // derivative is affine in NDC. Its norm is therefore bounded by
        // the largest corner norm. Bound the denominator independently.
        let scale = viewport.as_dvec2() * 0.5;
        let (a, b, q) = (x.truncate(), y.truncate(), w.truncate());
        let mut max_squared = 0_f64;
        for i in 0..8 {
            let point = DVec3::new(
                if i & 1 == 0 { self.min.x } else { self.max.x },
                if i & 2 == 0 { self.min.y } else { self.max.y },
                if i & 4 == 0 { self.min.z } else { self.max.z },
            );
            let p = m * point.extend(1.);
            let dx = (a - q * (p.x / p.w)) * scale.x;
            let dy = (b - q * (p.y / p.w)) * scale.y;
            // Largest eigenvalue of the two-row matrix times its transpose.
            let (xx, yy, xy) = (dx.length_squared(), dy.length_squared(), dx.dot(dy));
            let d = xx - yy;
            max_squared = max_squared.max((xx + yy + (d * d + 4. * xy * xy).sqrt()) * 0.5);
        }
        Some(Projection::Visible { pixels_per_unit: max_squared.sqrt() / min_w })
    }
}

/// What the shader sees as its built-in vertex index.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum VertexOrigin {
    /// Requires BASE_VERTEX support for nonzero bases.
    Batch,
    /// Bind each source at offset zero, including on downlevel adapters.
    Source,
}

impl GpuIndexedBatch {
    /// Draw one material and instance layout. Instance records must match
    /// the order of the choices, starting at first_instance. Use the same
    /// batch as when building the resident levels. Only adjacent identical
    /// ranges are joined. Return the number of GPU draws, or None for an
    /// invalid range, key or triangle charge before submission.
    pub fn draw_choices<'a>(
        &'a self,
        pass: &mut TrackedRenderPass<'a>,
        choices: &[Choice],
        first_instance: u32,
        origin: VertexOrigin,
    ) -> Option<usize> {
        submit(self.draws(), choices, first_instance, origin, |key, instances| match origin {
            VertexOrigin::Batch => self.draw(pass, key, instances),
            VertexOrigin::Source => self.draw_local(pass, key, instances),
        })
    }
}

fn submit(
    draws: &[IndexedDraw],
    choices: &[Choice],
    first_instance: u32,
    origin: VertexOrigin,
    mut issue: impl FnMut(usize, Range<u32>) -> bool,
) -> Option<usize> {
    first_instance.checked_add(u32::try_from(choices.len()).ok()?)?;
    for choice in choices {
        let draw = draws.get(choice.key)?;
        if draw.index_count == 0
            || choice.triangles.checked_mul(3)? != draw.index_count as usize
            || (origin == VertexOrigin::Batch && draw.base_vertex > i32::MAX as u32)
        {
            return None;
        }
    }
    let mut first = first_instance;
    let mut count = 0;
    for run in choices.chunk_by(|a, b| draws[a.key] == draws[b.key]) {
        let end = first + run.len() as u32;
        if !issue(run[0].key, first..end) {
            return None;
        }
        first = end;
        count += 1;
    }
    Some(count)
}

#[cfg(test)]
mod tests;
