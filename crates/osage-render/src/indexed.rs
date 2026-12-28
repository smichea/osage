// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! R8 — immutable vertex and index buffers for nested procedural surfaces.
//! Each visible part contributes one vertex range. Compatible parts can
//! share local triangle patterns even when their vertex ranges differ.

use bevy::render::{
    render_phase::TrackedRenderPass,
    render_resource::{Buffer, BufferInitDescriptor, BufferUsages, IndexFormat, WgpuLimits},
    renderer::RenderDevice,
};
use bytemuck::Pod;
use osage_procedural::{IndexedBatch, IndexedDraw};
use std::{fmt, ops::Range};

/// Preflight errors detected before either device allocation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UploadError {
    InvalidVertexStride { stride: u64, limit: u32 },
    BufferTooLarge { bytes: u64, limit: u64 },
    NoVertexSlot,
}

impl fmt::Display for UploadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidVertexStride { stride, limit } => {
                write!(f, "vertex stride {stride} must be a positive multiple of four up to {limit}")
            }
            Self::BufferTooLarge { bytes, limit } => write!(f, "buffer needs {bytes} bytes, device limit is {limit}"),
            Self::NoVertexSlot => write!(f, "the device has no vertex buffer slots"),
        }
    }
}

impl std::error::Error for UploadError {}

fn check_limits(stride: u64, vertices: u64, indices: u64, limits: &WgpuLimits) -> Result<(), UploadError> {
    if limits.max_vertex_buffers == 0 {
        return Err(UploadError::NoVertexSlot);
    }
    let limit = limits.max_vertex_buffer_array_stride;
    if stride == 0 || !stride.is_multiple_of(4) || stride > u64::from(limit) {
        return Err(UploadError::InvalidVertexStride { stride, limit });
    }
    let bytes = vertices.max(indices);
    if bytes > limits.max_buffer_size {
        return Err(UploadError::BufferTooLarge { bytes, limit: limits.max_buffer_size });
    }
    Ok(())
}

#[derive(Debug)]
struct Geometry {
    vertices: Buffer,
    indices: Buffer,
    stride: u64,
}

/// One upload for all ordered selections. Descriptors remain on the CPU.
/// The source batch may be dropped after upload. The caller retains the
/// pose, material and visibility of each selection independently.
#[derive(Debug)]
pub struct GpuIndexedBatch {
    geometry: Option<Geometry>,
    draws: Box<[IndexedDraw]>,
}

impl GpuIndexedBatch {
    /// Use a triangle-list pipeline with one interleaved record of type
    /// `V` per vertex at slot zero. Its attributes must match the layout
    /// of `V`. A batch without triangles needs no device buffers.
    pub fn upload<V: Pod>(device: &RenderDevice, batch: &IndexedBatch<V>) -> Result<Self, UploadError> {
        let geometry = if batch.indices().is_empty() {
            None
        } else {
            let stride = size_of::<V>() as u64;
            let vertices = bytemuck::cast_slice(batch.vertices());
            let indices = bytemuck::cast_slice(batch.indices());
            check_limits(stride, vertices.len() as u64, indices.len() as u64, &device.limits())?;
            Some(Geometry {
                vertices: device.create_buffer_with_data(&BufferInitDescriptor {
                    label: Some("osage indexed vertices"),
                    contents: vertices,
                    usage: BufferUsages::VERTEX,
                }),
                indices: device.create_buffer_with_data(&BufferInitDescriptor {
                    label: Some("osage local indices"),
                    contents: indices,
                    usage: BufferUsages::INDEX,
                }),
                stride,
            })
        };
        Ok(Self { geometry, draws: batch.draws().into() })
    }

    /// Sum of the two wgpu buffer sizes. Excludes CPU descriptors, staging
    /// and driver overhead. Both element strides are multiples of four.
    pub fn buffer_bytes(&self) -> u64 {
        self.geometry.as_ref().map_or(0, |g| g.vertices.size() + g.indices.size())
    }

    pub fn draws(&self) -> &[IndexedDraw] {
        &self.draws
    }

    /// Issue one draw using the full buffers. Requires `BASE_VERTEX` support
    /// for nonzero offsets. The shader sees the global vertex index. Returns
    /// false for an absent selection, empty draw or unrepresentable signed
    /// base. Use [Self::draw_local] when nonzero bases are unavailable.
    pub fn draw<'a>(&'a self, pass: &mut TrackedRenderPass<'a>, selection: usize, instances: Range<u32>) -> bool {
        self.issue(pass, selection, instances, false)
    }

    /// Bind the source range at vertex base zero. The shader sees local
    /// vertex indices. The same index buffer and instance range are used.
    pub fn draw_local<'a>(&'a self, pass: &mut TrackedRenderPass<'a>, selection: usize, instances: Range<u32>) -> bool {
        self.issue(pass, selection, instances, true)
    }

    fn issue<'a>(
        &'a self,
        pass: &mut TrackedRenderPass<'a>,
        selection: usize,
        instances: Range<u32>,
        local: bool,
    ) -> bool {
        let (Some(g), Some(&draw)) = (&self.geometry, self.draws.get(selection)) else {
            return false;
        };
        if instances.is_empty() {
            return false;
        }
        // IndexedBatch guarantees the ranges fit the arrays and every index
        // is local to this source. Bevy tracks offset and size as well as ID.
        let Some((vertices, base)) = vertex_binding(draw, g.stride, g.vertices.size(), local) else {
            return false;
        };
        pass.set_vertex_buffer(0, g.vertices.slice(vertices));
        pass.set_index_buffer(g.indices.slice(..), IndexFormat::Uint32);
        pass.draw_indexed(draw.first_index..draw.first_index + draw.index_count, base, instances);
        true
    }
}

fn vertex_binding(draw: IndexedDraw, stride: u64, bytes: u64, local: bool) -> Option<(Range<u64>, i32)> {
    if draw.index_count == 0 {
        return None;
    }
    if local {
        let start = u64::from(draw.base_vertex) * stride;
        Some((start..start + u64::from(draw.vertex_count) * stride, 0))
    } else {
        Some((0..bytes, i32::try_from(draw.base_vertex).ok()?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upload_checks_both_buffer_limits_and_the_pipeline_stride() {
        let limits = WgpuLimits { max_buffer_size: 192, max_vertex_buffer_array_stride: 48, ..Default::default() };
        // The size limit applies separately to the two buffers.
        assert_eq!(check_limits(48, 192, 192, &limits), Ok(()));
        for (v, i) in [(240, 12), (192, 204)] {
            assert_eq!(
                check_limits(48, v, i, &limits),
                Err(UploadError::BufferTooLarge { bytes: v.max(i), limit: 192 })
            );
        }
        for stride in [0, 3, 10, 52] {
            assert_eq!(
                check_limits(stride, 192, 12, &limits),
                Err(UploadError::InvalidVertexStride { stride, limit: 48 })
            );
        }
        let no_slot = WgpuLimits { max_vertex_buffers: 0, ..limits };
        assert_eq!(check_limits(48, 192, 12, &no_slot), Err(UploadError::NoVertexSlot));
    }

    #[test]
    fn repeated_local_indices_resolve_the_same_vertices_in_both_modes() {
        let a = IndexedDraw { base_vertex: 0, vertex_count: 3, first_index: 6, index_count: 3 };
        let b = IndexedDraw { base_vertex: 4, ..a };
        let c = IndexedDraw { base_vertex: 7, vertex_count: 4, first_index: 0, index_count: 6 };
        let indices = [0, 1, 2, 0, 2, 3, 1, 2, 0];
        let stride = 48;
        let bytes = 11 * stride;
        let mut offsets = Vec::new();
        for draw in [b, a, c, b] {
            let (full, base) = vertex_binding(draw, stride, bytes, false).unwrap();
            let (part, zero) = vertex_binding(draw, stride, bytes, true).unwrap();
            assert_eq!(full, 0..bytes);
            assert_eq!(zero, 0);
            assert_eq!(part.end - part.start, u64::from(draw.vertex_count) * stride);
            let start = draw.first_index as usize;
            for &i in &indices[start..start + draw.index_count as usize] {
                assert!(part.contains(&(part.start + i * stride)));
                assert_eq!(part.start + i * stride, (base as u64 + i) * stride);
                offsets.push(part.start / stride + i);
            }
        }
        assert_eq!(offsets, [5, 6, 4, 1, 2, 0, 7, 8, 9, 7, 9, 10, 5, 6, 4]);
    }

    #[test]
    fn empty_draws_skip_binding_and_a_large_offset_never_wraps_negative() {
        let empty = IndexedDraw { base_vertex: 0, vertex_count: 0, first_index: 0, index_count: 0 };
        for local in [false, true] {
            assert_eq!(vertex_binding(empty, 4, 0, local), None);
        }
        let high = IndexedDraw { base_vertex: 1 << 31, vertex_count: 3, first_index: 0, index_count: 3 };
        let start = 1u64 << 33;
        assert_eq!(vertex_binding(high, 4, start + 12, false), None);
        assert_eq!(vertex_binding(high, 4, start + 12, true), Some((start..start + 12, 0)));
    }
}
