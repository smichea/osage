// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Share an ordered set of vertex samples across imported or generated
//! triangle lists. See research/36-vertex-prefixes.md.

use crate::NestedSurface;
use std::{
    collections::HashMap,
    hash::{Hash, Hasher},
    ptr,
};

#[derive(Debug)]
struct Level {
    count: u32,
    indices: Vec<u32>,
}

/// The sample numbers and local indices of a single immutable surface.
/// Compile this table once per topology revision. Level zero is coarsest.
#[derive(Debug)]
pub struct VertexPrefixes {
    order: Box<[u32]>,
    levels: Box<[Level]>,
}

impl VertexPrefixes {
    /// Consume one to 256 triangle lists in order from coarse to fine.
    /// Each index must be below `vertices`. This address count and each
    /// individual index count must fit in a u32. Empty draws are valid.
    ///
    /// The prefix for a level includes the union of all samples up to
    /// that level. For nested lists this is exactly the set needed by
    /// the level itself. Preserve triangle order, winding and raw identity.
    /// A caller with successive reductions can reverse the order and
    /// append the original list before calling this method.
    pub fn new(vertices: usize, lists: Vec<Vec<u32>>) -> Option<Self> {
        if lists.is_empty() || lists.len() > usize::from(u8::MAX) + 1 {
            return None;
        }
        let limit = u32::try_from(vertices).ok()?;
        let references = lists.iter().try_fold(0usize, |n, ids| {
            if !ids.len().is_multiple_of(3) || ids.len() > u32::MAX as usize {
                return None;
            }
            n.checked_add(ids.len())
        })?;
        // Never allocate a dense table for a sparse address space.
        let mut dense = (vertices <= references).then(|| vec![u32::MAX; vertices]);
        let mut sparse = HashMap::new();
        let mut order = Vec::with_capacity(vertices.min(references));
        let mut levels = Vec::with_capacity(lists.len());
        for mut indices in lists {
            for id in &mut indices {
                if *id >= limit {
                    return None;
                }
                let slot = match &mut dense {
                    Some(map) => &mut map[*id as usize],
                    None => sparse.entry(*id).or_insert(u32::MAX),
                };
                if *slot == u32::MAX {
                    *slot = order.len() as u32;
                    order.push(*id);
                }
                *id = *slot;
            }
            levels.push(Level { count: order.len() as u32, indices });
        }
        Some(Self { order: order.into_boxed_slice(), levels: levels.into_boxed_slice() })
    }

    /// Original sample identifiers in the order expected by the local indices.
    pub fn samples(&self, detail: u8) -> Option<&[u32]> {
        let count = self.levels.get(usize::from(detail))?.count;
        Some(&self.order[..count as usize])
    }

    /// Local triangle list. It works with this prefix and every finer one.
    pub fn indices(&self, detail: u8) -> Option<&[u32]> {
        Some(&self.levels.get(usize::from(detail))?.indices)
    }

    /// Bind a stable function of the original sample number. Different
    /// sources may share this plan while returning different payloads.
    /// [`crate::indexed_levels`] checks its budgets before invoking the
    /// function, and requests only the largest selected prefix per slot.
    pub fn bind<V, F: Fn(u32) -> V>(&self, sample: F) -> PrefixSurface<'_, F> {
        PrefixSurface { plan: self, sample }
    }
}

/// A borrowed plan and its sampling function for [`crate::indexed_levels`].
pub struct PrefixSurface<'a, F> {
    plan: &'a VertexPrefixes,
    sample: F,
}

/// Local identity of an index list and the number of source vertices.
/// Reuse one plan to share index storage. Equal contents in separately
/// compiled plans do not imply shared storage.
pub struct PrefixPattern<'a> {
    count: u32,
    list: &'a Level,
}

impl PartialEq for PrefixPattern<'_> {
    fn eq(&self, other: &Self) -> bool {
        self.count == other.count && ptr::eq(self.list, other.list)
    }
}

impl Eq for PrefixPattern<'_> {}

impl Hash for PrefixPattern<'_> {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.count.hash(state);
        ptr::hash(self.list, state);
    }
}

impl<'a, V, F: Fn(u32) -> V> NestedSurface for PrefixSurface<'a, F> {
    type Vertex = V;
    type Topology = PrefixPattern<'a>;

    fn vertex_count(&self, detail: u8) -> Option<usize> {
        Some(self.plan.samples(detail)?.len())
    }

    fn topology(&self, source: u8, detail: u8) -> Option<(Self::Topology, usize)> {
        if source < detail {
            return None;
        }
        let count = self.plan.levels.get(usize::from(source))?.count;
        let list = &self.plan.levels[usize::from(detail)];
        Some((PrefixPattern { count, list }, list.indices.len() / 3))
    }

    fn write_vertices(&self, source: u8, mut emit: impl FnMut(V)) {
        if let Some(ids) = self.plan.samples(source) {
            for &id in ids {
                emit((self.sample)(id));
            }
        }
    }

    fn write_triangles(&self, source: u8, detail: u8, mut emit: impl FnMut([u32; 3])) {
        if let Some((pattern, _)) = self.topology(source, detail) {
            for &tri in pattern.list.indices.as_chunks::<3>().0 {
                emit(tri);
            }
        }
    }
}

#[cfg(test)]
mod tests;
