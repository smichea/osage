// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Shared local vertices and triangle patterns for exact nested levels (D-1272).
//! This is an opt-in contract. Ordinary generators can change topology freely.

use std::{
    collections::{BTreeMap, HashMap, hash_map::Entry},
    hash::Hash,
    mem::size_of,
};

/// An already resolved part with material frames stable across detail levels.
/// Higher numbered levels must contain every sample used by requested lower
/// levels. Implementations are trusted, deterministic and side-effect free.
pub trait NestedSurface {
    /// Inline vertex payload, including any attributes needed by a material.
    type Vertex;
    /// Equal keys promise the same ordered local indices and source vertex count
    /// across all parts in a batch. Include recipe version when it affects either.
    type Topology: Eq + Hash;

    fn vertex_count(&self, detail: u8) -> Option<usize>;

    /// Pattern key and triangle count for drawing `detail` from `source`.
    /// Decline unsupported combinations without sampling any geometry.
    fn topology(&self, source: u8, detail: u8) -> Option<(Self::Topology, usize)>;

    fn write_vertices(&self, source: u8, emit: impl FnMut(Self::Vertex));
    fn write_triangles(&self, source: u8, detail: u8, emit: impl FnMut([u32; 3]));
}

/// A view into shared arrays, in elements. Indices are local to the source
/// vertices. This is a CPU descriptor, not a GPU indirect draw command.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(C)]
pub struct IndexedDraw {
    pub base_vertex: u32,
    pub vertex_count: u32,
    pub first_index: u32,
    pub index_count: u32,
}

/// Immutable buffers for one selection of visible surfaces and revisions.
#[derive(Debug)]
pub struct IndexedBatch<V> {
    vertices: Vec<V>,
    indices: Vec<u32>,
    draws: Vec<IndexedDraw>,
    triangles: usize,
}

impl<V> IndexedBatch<V> {
    pub fn vertices(&self) -> &[V] {
        &self.vertices
    }

    pub fn indices(&self) -> &[u32] {
        &self.indices
    }

    /// One descriptor per selection, in input order. Placement and view
    /// membership stay with the caller, even for repeated draws.
    pub fn draws(&self) -> &[IndexedDraw] {
        &self.draws
    }

    /// Slice both arrays for a renderer that needs a zero vertex base.
    pub fn draw(&self, i: usize) -> Option<(&[V], &[u32])> {
        let d = self.draws.get(i)?;
        let v = d.base_vertex as usize;
        let j = d.first_index as usize;
        Some((&self.vertices[v..v + d.vertex_count as usize], &self.indices[j..j + d.index_count as usize]))
    }

    /// Logical array bytes, including descriptors. Excludes allocator overhead,
    /// scratch, any out-of-line vertex data, GPU padding and upload copies.
    pub fn resident_bytes(&self) -> usize {
        size_of_val(self.vertices()) + size_of_val(self.indices()) + size_of_val(self.draws())
    }

    /// Charge each submitted triangle even when views share their data.
    pub fn triangles(&self) -> usize {
        self.triangles
    }
}

#[derive(Default)]
struct Source {
    detail: u8,
    base: u32,
    count: u32,
}

/// Prepare exactly the requested (surface index, detail) pairs. Use a single
/// surface slot for repeated views of one immutable part. Resolve history and
/// cull invisible parts first. Only the maximum requested resolution per slot
/// is sampled. A different set of requests can release an expensive source.
///
/// Returns None on unsupported input, overflow, exhausted limits or inconsistent
/// generator output. All cost checks precede vertex evaluation. No partial
/// batch escapes on failure. This is a cooperative
/// contract for trusted assets.
pub fn indexed_levels<S: NestedSurface>(
    surfaces: &[S],
    selections: &[(usize, u8)],
    max_bytes: usize,
    max_triangles: usize,
) -> Option<IndexedBatch<S::Vertex>> {
    let mut budget = max_bytes.checked_sub(selections.len().checked_mul(size_of::<IndexedDraw>())?)?;
    // Only selected slots consume planning space. Input order determines
    // vertex offsets independently of HashMap order and view traversal.
    let mut sources = BTreeMap::<usize, Source>::new();
    for &(slot, level) in selections {
        surfaces.get(slot)?;
        let source = sources.entry(slot).or_default();
        source.detail = source.detail.max(level);
    }
    let mut vertex_count = 0u32;
    for (&slot, source) in &mut sources {
        let n = surfaces[slot].vertex_count(source.detail)?;
        budget = budget.checked_sub(n.checked_mul(size_of::<S::Vertex>())?)?;
        source.count = u32::try_from(n).ok()?;
        source.base = vertex_count;
        vertex_count = vertex_count.checked_add(source.count)?;
    }
    let mut patterns = HashMap::<S::Topology, IndexedDraw>::new();
    let mut draws = Vec::with_capacity(selections.len());
    let mut writers = Vec::new();
    let mut index_count = 0u32;
    let mut remaining = max_triangles;
    for &(slot, level) in selections {
        let source = &sources[&slot];
        let (key, triangles) = surfaces[slot].topology(source.detail, level)?;
        remaining = remaining.checked_sub(triangles)?;
        let count = u32::try_from(triangles.checked_mul(3)?).ok()?;
        let draw = match patterns.entry(key) {
            Entry::Occupied(entry) => {
                let pattern = *entry.get();
                if (pattern.vertex_count, pattern.index_count) != (source.count, count) {
                    return None;
                }
                IndexedDraw { base_vertex: source.base, ..pattern }
            }
            Entry::Vacant(entry) => {
                budget = budget.checked_sub((count as usize).checked_mul(size_of::<u32>())?)?;
                let draw = IndexedDraw {
                    base_vertex: source.base,
                    vertex_count: source.count,
                    first_index: index_count,
                    index_count: count,
                };
                index_count = index_count.checked_add(count)?;
                entry.insert(draw);
                writers.push((slot, source.detail, level, draw));
                draw
            }
        };
        draws.push(draw);
    }
    let mut indices = Vec::new();
    indices.try_reserve_exact(index_count as usize).ok()?;
    for (slot, source, level, draw) in writers {
        let end = draw.first_index as usize + draw.index_count as usize;
        let mut valid = true;
        surfaces[slot].write_triangles(source, level, |tri| {
            if indices.len() >= end || tri.iter().any(|&i| i >= draw.vertex_count) {
                valid = false;
            } else {
                indices.extend(tri);
            }
        });
        if !valid || indices.len() != end {
            return None;
        }
    }
    let mut vertices = Vec::new();
    vertices.try_reserve_exact(vertex_count as usize).ok()?;
    for (slot, source) in sources {
        let end = source.base as usize + source.count as usize;
        let mut valid = true;
        surfaces[slot].write_vertices(source.detail, |v| {
            if vertices.len() < end {
                vertices.push(v);
            } else {
                valid = false;
            }
        });
        if !valid || vertices.len() != end {
            return None;
        }
    }
    Some(IndexedBatch { vertices, indices, draws, triangles: max_triangles - remaining })
}

#[cfg(test)]
mod tests;
