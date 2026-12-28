// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Levels of detail, two ways.
//!
//! - **Vertex clustering**, for solid things (a rock, a trunk): the mesh's
//!   box is cut into cells; the vertices of a cell become one, at their mean;
//!   triangles whose corners fall in fewer than three cells vanish. Coarse
//!   next to an error-driven simplification, but simple, fast and enough for
//!   what is seen from afar, where only the silhouette and the colour remain.
//! - **Thinning**, for aggregates (needles, leaves, blades: many small pieces
//!   that touch no other): keep a share of the pieces, chosen at random, and
//!   grow each kept one about its centre so that the total area stays the
//!   same — stochastic simplification of aggregate detail (Cook, Halstead,
//!   Planck and Ryu, SIGGRAPH 2007). Clustering would merge each needle into
//!   nothing and leave a bare crown; thinning keeps the crown's coverage.

use std::{borrow::Cow, collections::HashMap};

use bevy::{
    asset::RenderAssetUsages,
    mesh::{Indices, PrimitiveTopology, VertexAttributeValues},
    prelude::*,
};

/// `mesh` with its vertices merged in cells of `cell` metres. Each cell
/// averages linear RGBA vertex colours when present. Returns `None` if
/// the mesh is not a triangle list with positions, or nothing would be left.
pub fn simplify(mesh: &Mesh, cell: f32) -> Option<Mesh> {
    if mesh.primitive_topology() != PrimitiveTopology::TriangleList || cell <= 0.0 {
        return None;
    }
    let Some(VertexAttributeValues::Float32x3(positions)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else {
        return None;
    };
    let normals = match mesh.attribute(Mesh::ATTRIBUTE_NORMAL) {
        Some(VertexAttributeValues::Float32x3(normals)) => Some(normals),
        _ => None,
    };
    let uvs = match mesh.attribute(Mesh::ATTRIBUTE_UV_0) {
        Some(VertexAttributeValues::Float32x2(uvs)) => Some(uvs),
        _ => None,
    };
    let indices: Vec<u32> = match mesh.indices() {
        Some(indices) => indices.iter().map(|i| i as u32).collect(),
        None => (0..positions.len() as u32).collect(),
    };

    // Each vertex's cell; each cell's sums, to average.
    #[derive(Default)]
    struct Sum {
        position: Vec3,
        normal: Vec3,
        uv: Vec2,
        count: f32,
    }
    let mut cells: HashMap<IVec3, u32> = HashMap::new();
    let mut sums: Vec<Sum> = Vec::new();
    let mut remap = Vec::with_capacity(positions.len());
    // Cells start at the mesh's lowest corner: a mesh smaller than a cell is one cell.
    let low = positions.iter().fold(Vec3::MAX, |low, p| low.min(Vec3::from(*p)));
    for (i, p) in positions.iter().enumerate() {
        let p = Vec3::from(*p);
        let key = ((p - low) / cell).floor().as_ivec3();
        let next = sums.len() as u32;
        let slot = *cells.entry(key).or_insert(next);
        if slot == next {
            sums.push(Sum::default());
        }
        let sum = &mut sums[slot as usize];
        sum.position += p;
        if let Some(normals) = normals {
            sum.normal += Vec3::from(normals[i]);
        }
        if let Some(uvs) = uvs {
            sum.uv += Vec2::from(uvs[i]);
        }
        sum.count += 1.0;
        remap.push(slot);
    }

    let mut kept = Vec::with_capacity(indices.len());
    let mut seen = std::collections::HashSet::new();
    for triangle in indices.as_chunks::<3>().0 {
        let [a, b, c] = triangle.map(|i| remap[i as usize]);
        if a == b || b == c || a == c {
            continue;
        }
        // The same triangle twice, from both sides of a leaf, is kept once each way.
        let key = [a, b, c];
        let canonical = {
            let start = (0..3).min_by_key(|&k| key[k]).unwrap_or(0);
            [key[start], key[(start + 1) % 3], key[(start + 2) % 3]]
        };
        if seen.insert(canonical) {
            kept.extend([a, b, c]);
        }
    }
    if kept.is_empty() {
        return None;
    }

    let mut out = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default()).with_inserted_attribute(
        Mesh::ATTRIBUTE_POSITION,
        sums.iter().map(|s| (s.position / s.count).to_array()).collect::<Vec<_>>(),
    );
    if normals.is_some() {
        let normals: Vec<[f32; 3]> = sums.iter().map(|s| s.normal.normalize_or(Vec3::Y).to_array()).collect();
        out.insert_attribute(Mesh::ATTRIBUTE_NORMAL, normals);
    }
    if uvs.is_some() {
        out.insert_attribute(
            Mesh::ATTRIBUTE_UV_0,
            sums.iter().map(|s| (s.uv / s.count).to_array()).collect::<Vec<_>>(),
        );
    }
    // Reuse the remap and accumulate directly in the output buffer so
    // uncoloured meshes pay no extra storage per cell.
    if let Some(VertexAttributeValues::Float32x4(colours)) = mesh.attribute(Mesh::ATTRIBUTE_COLOR)
        && colours.len() == remap.len()
    {
        let mut means = vec![[0.0; 4]; sums.len()];
        for (&slot, &rgba) in remap.iter().zip(colours) {
            let total = &mut means[slot as usize];
            *total = (Vec4::from(*total) + Vec4::from(rgba)).to_array();
        }
        for (total, sum) in means.iter_mut().zip(&sums) {
            *total = (Vec4::from(*total) / sum.count).to_array();
        }
        out.insert_attribute(Mesh::ATTRIBUTE_COLOR, means);
    }
    out.insert_indices(Indices::U32(kept));
    // Normal maps need tangents; without UVs there are none to make.
    if mesh.attribute(Mesh::ATTRIBUTE_TANGENT).is_some() && uvs.is_some() {
        let _ = out.generate_tangents();
    }
    Some(out)
}

/// A piece is small, and may be thinned, below this share of the mesh's size.
const SMALL: f32 = 0.1;
/// A mesh is an aggregate with at least this many small pieces.
const MANY: usize = 64;

struct Bounds {
    low: Vec3,
    high: Vec3,
    count: usize,
}

/// Label connected pieces in order of first vertex. Weld positions across
/// texture seams for connectivity alone. Keep each copy in the source.
fn pieces(positions: &[[f32; 3]], indices: &[u32]) -> Option<(Vec<u32>, Vec<Bounds>)> {
    let mut parent: Vec<u32> = {
        let mut welded = HashMap::with_capacity(positions.len());
        positions.iter().enumerate().map(|(i, p)| *welded.entry(p.map(f32::to_bits)).or_insert(i as u32)).collect()
    };
    fn root(parent: &mut [u32], mut i: u32) -> u32 {
        while parent[i as usize] != i {
            parent[i as usize] = parent[parent[i as usize] as usize];
            i = parent[i as usize];
        }
        i
    }
    for triangle in indices.as_chunks::<3>().0 {
        if triangle.iter().any(|&i| i as usize >= parent.len()) {
            return None;
        }
        let roots = triangle.map(|i| root(&mut parent, i));
        let [a, b, c] = roots;
        let first = a.min(b).min(c);
        for r in roots {
            parent[r as usize] = first;
        }
    }

    // Both welding and joining point strictly backwards except at a
    // root. Its label is already available when we visit a child, even
    // along a long chain. Reuse the parent storage for the labels.
    let mut bounds = Vec::new();
    for (i, &p) in positions.iter().enumerate() {
        let previous = parent[i] as usize;
        let label = if previous == i {
            bounds.push(Bounds { low: Vec3::MAX, high: Vec3::MIN, count: 0 });
            bounds.len() - 1
        } else {
            parent[previous] as usize
        };
        parent[i] = label as u32;
        let b = &mut bounds[label];
        b.low = b.low.min(Vec3::from(p));
        b.high = b.high.max(Vec3::from(p));
        b.count += 1;
    }
    Some((parent, bounds))
}

/// A repeatable number in 0..1 for a piece.
fn chance(piece: usize, seed: u32) -> f32 {
    let mut h = (piece as u32).wrapping_mul(0x9E37_79B1) ^ seed.wrapping_mul(0x85EB_CA77);
    h = (h ^ (h >> 15)).wrapping_mul(0x2C1B_3C6D);
    h = (h ^ (h >> 12)).wrapping_mul(0x297A_2D39);
    ((h ^ (h >> 15)) & 0xff_ffff) as f32 / 16_777_216.0
}

/// The values of an attribute for the vertices `pick`, in that order.
fn gather(values: &VertexAttributeValues, pick: &[u32]) -> Option<VertexAttributeValues> {
    use VertexAttributeValues as V;
    fn take<T: Copy>(from: &[T], pick: &[u32]) -> Vec<T> {
        pick.iter().map(|&i| from[i as usize]).collect()
    }
    Some(match values {
        V::Float32(v) => V::Float32(take(v, pick)),
        V::Float32x2(v) => V::Float32x2(take(v, pick)),
        V::Float32x3(v) => V::Float32x3(take(v, pick)),
        V::Float32x4(v) => V::Float32x4(take(v, pick)),
        V::Uint16x4(v) => V::Uint16x4(take(v, pick)),
        V::Unorm16x4(v) => V::Unorm16x4(take(v, pick)),
        V::Unorm8x4(v) => V::Unorm8x4(take(v, pick)),
        V::Uint32(v) => V::Uint32(take(v, pick)),
        _ => return None,
    })
}

/// `mesh` with `keep` of its small pieces, chosen at random by `seed`, each
/// grown about its centre by `1/√keep` to preserve area in expectation.
/// Large pieces (a trunk) stay whole. Returns `None` for an unsuitable
/// mesh or if no small triangle survives the selection.
pub fn thin(mesh: &Mesh, keep: f32, seed: u32) -> Option<Mesh> {
    if !(0.0 < keep && keep < 1.0) {
        return None;
    }
    Aggregate::new(mesh, seed)?.thin(keep)
}

/// One seed for both levels keeps the coarser pieces among the finer
/// ones. An empty crown reuses the previous mesh. Only a non-aggregate
/// goes through the solid-mesh simplifier.
pub(super) fn foliage_levels(mesh: &Mesh) -> Option<[Option<Mesh>; 2]> {
    let source = Aggregate::new(mesh, 0x05a6e)?;
    let mut levels = [None, None];
    for (level, keep) in levels.iter_mut().zip(super::KEPT) {
        *level = source.thin(keep);
        if level.is_none() {
            break;
        }
    }
    Some(levels)
}

enum Piece {
    Large(Vec3),
    Small { centre: Vec3, rank: f32 },
    Unused,
}

/// Shared by all the requested densities of a primitive, then dropped.
/// Each level samples the original vertices, avoiding compounded growth.
struct Aggregate<'a> {
    mesh: &'a Mesh,
    positions: &'a [[f32; 3]],
    indices: Cow<'a, [u32]>,
    labels: Vec<u32>,
    pieces: Vec<Piece>,
}

impl<'a> Aggregate<'a> {
    fn new(mesh: &'a Mesh, seed: u32) -> Option<Self> {
        if mesh.primitive_topology() != PrimitiveTopology::TriangleList {
            return None;
        }
        let VertexAttributeValues::Float32x3(positions) = mesh.attribute(Mesh::ATTRIBUTE_POSITION)? else {
            return None;
        };
        let count = u32::try_from(positions.len()).ok()?;
        if positions.len() < 3 * MANY {
            return None;
        }
        let indices = match mesh.indices() {
            Some(Indices::U32(v)) => Cow::Borrowed(v.as_slice()),
            Some(Indices::U16(v)) => Cow::Owned(v.iter().copied().map(u32::from).collect()),
            None => Cow::Owned((0..count).collect()),
        };
        let (labels, bounds) = pieces(positions, &indices)?;
        let threshold = extent(mesh) * SMALL;
        let mut small = 0;
        let pieces = bounds
            .into_iter()
            .enumerate()
            .map(|(n, Bounds { low, high, count })| {
                if (high - low).max_element() >= threshold {
                    Piece::Large(low)
                } else if count >= 3 && low != high {
                    // Only a triangle can join different positions into a piece.
                    small += 1;
                    Piece::Small { centre: (low + high) / 2.0, rank: chance(n, seed) }
                } else {
                    Piece::Unused
                }
            })
            .collect();
        (small >= MANY).then_some(Self { mesh, positions, indices, labels, pieces })
    }

    fn thin(&self, keep: f32) -> Option<Mesh> {
        let grow = 1.0 / keep.sqrt();
        let mut renumber = vec![u32::MAX; self.positions.len()];
        let mut pick = Vec::new();
        let mut grown = Vec::new();
        for (i, &label) in self.labels.iter().enumerate() {
            let (centre, factor) = match self.pieces[label as usize] {
                Piece::Large(low) => (low, 1.0),
                Piece::Small { centre, rank } if rank < keep => (centre, grow),
                _ => continue,
            };
            renumber[i] = pick.len() as u32;
            pick.push(i as u32);
            grown.push((centre + (Vec3::from(self.positions[i]) - centre) * factor).to_array());
        }
        let mut kept = Vec::new();
        let mut has_leaf = false;
        for triangle in self.indices.as_chunks::<3>().0 {
            // All three vertices belong to the same connected piece.
            let first = triangle[0] as usize;
            if renumber[first] != u32::MAX {
                has_leaf |= matches!(self.pieces[self.labels[first] as usize], Piece::Small { .. });
                kept.extend(triangle.map(|i| renumber[i as usize]));
            }
        }
        if !has_leaf {
            return None;
        }
        let mut out = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, grown)
            .with_inserted_indices(Indices::U32(kept));
        for (attribute, values) in self.mesh.attributes() {
            if attribute.id != Mesh::ATTRIBUTE_POSITION.id
                && let Some(values) = gather(values, &pick)
            {
                out.insert_attribute(*attribute, values);
            }
        }
        Some(out)
    }
}

/// The mesh's size: the longest side of its box.
pub fn extent(mesh: &Mesh) -> f32 {
    let Some(VertexAttributeValues::Float32x3(positions)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else {
        return 0.0;
    };
    let (low, high) = positions
        .iter()
        .fold((Vec3::MAX, Vec3::MIN), |(low, high), p| (low.min(Vec3::from(*p)), high.max(Vec3::from(*p))));
    (high - low).max_element().max(0.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn triangles(mesh: &Mesh) -> usize {
        mesh.indices().map_or(0, |i| i.len() / 3)
    }

    #[test]
    fn clustering_averages_linear_rgba_once_per_vertex_in_the_cell() {
        // The interior vertex shares the first corner's cell. It occurs
        // three times in the index list, the corner only twice.
        let mesh = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(
                Mesh::ATTRIBUTE_POSITION,
                vec![[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.25, 0.25, 0.0]],
            )
            .with_inserted_attribute(
                Mesh::ATTRIBUTE_COLOR,
                vec![[1.0, 0.0, 0.25, 0.0], [0.25; 4], [1.0; 4], [0.0, 0.5, 0.75, 1.0]],
            )
            .with_inserted_indices(Indices::U32(vec![0, 1, 3, 1, 2, 3, 2, 0, 3]));
        let coarse = simplify(&mesh, 0.5).expect("one triangle survives");
        assert_eq!(triangles(&coarse), 1);
        let Some(VertexAttributeValues::Float32x4(colours)) = coarse.attribute(Mesh::ATTRIBUTE_COLOR) else {
            panic!("missing linear vertex colours");
        };
        assert_eq!(colours.as_slice(), &[[0.5, 0.25, 0.5, 0.5], [0.25; 4], [1.0; 4]]);
    }

    #[test]
    fn clustering_an_uncoloured_mesh_adds_no_colour_buffer() {
        let coarse = simplify(&needles(1, 1.0), 0.5).expect("the square survives");
        assert!(coarse.attribute(Mesh::ATTRIBUTE_COLOR).is_none());
    }

    #[test]
    fn a_dense_mesh_keeps_its_shape_with_fewer_triangles() {
        let sphere: Mesh = Sphere::new(1.0).mesh().uv(96, 48);
        let coarse = simplify(&sphere, 0.2).expect("something is left");
        assert!(triangles(&coarse) * 8 < triangles(&sphere), "{} from {}", triangles(&coarse), triangles(&sphere));
        assert!((extent(&coarse) - extent(&sphere)).abs() < 0.3, "about the same size: {}", extent(&coarse));
        if let Some(VertexAttributeValues::Float32x3(normals)) = coarse.attribute(Mesh::ATTRIBUTE_NORMAL) {
            assert!(normals.iter().all(|n| (Vec3::from(*n).length() - 1.0).abs() < 1e-3), "unit normals");
        }
    }

    #[test]
    fn no_triangle_collapses_to_a_line_or_a_point() {
        let sphere: Mesh = Sphere::new(1.0).mesh().ico(3).expect("an icosphere");
        let coarse = simplify(&sphere, 0.4).expect("something is left");
        let indices: Vec<u32> = coarse.indices().unwrap().iter().map(|i| i as u32).collect();
        for t in indices.as_chunks::<3>().0 {
            assert!(t[0] != t[1] && t[1] != t[2] && t[0] != t[2], "{t:?}");
        }
    }

    /// `count` small separate squares of `side` metres, on a grid in a box of 10 m.
    fn needles(count: usize, side: f32) -> Mesh {
        let (mut positions, mut indices) = (Vec::new(), Vec::new());
        let row = (count as f32).sqrt().ceil() as usize;
        for n in 0..count {
            let at = Vec3::new((n % row) as f32, 0.0, (n / row) as f32) * (10.0 / row as f32);
            let base = positions.len() as u32;
            for corner in [Vec3::ZERO, Vec3::X, Vec3::new(1.0, 0.0, 1.0), Vec3::Z] {
                positions.push((at + corner * side).to_array());
            }
            indices.extend([base, base + 1, base + 2, base, base + 2, base + 3]);
        }
        Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
            .with_inserted_indices(Indices::U32(indices))
    }

    fn area(mesh: &Mesh) -> f32 {
        let Some(VertexAttributeValues::Float32x3(p)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else { return 0.0 };
        let indices: Vec<u32> = mesh.indices().unwrap().iter().map(|i| i as u32).collect();
        indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| {
                let [a, b, c] = t.map(|i| Vec3::from(p[i as usize]));
                (b - a).cross(c - a).length() / 2.0
            })
            .sum()
    }

    #[test]
    fn labels_follow_source_order_across_seams_corner_contacts_and_backwards_chains() {
        let mut p: Vec<_> = (0..12).map(|i| [i as f32, 0.0, 0.0]).collect();
        p[1][0] = -0.0; // distinct from the unused +0.0
        p[9] = p[2]; // a seam between two triangles
        p[10] = p[2]; // an unused copy
        let mut faces = [[8, 7, 6], [9, 5, 4], [6, 5, 3], [2, 1, 2]];
        for _ in 0..2 {
            let (labels, bounds) = pieces(&p, faces.as_flattened()).unwrap();
            assert_eq!(labels, [0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2]);
            assert_eq!(bounds.len(), 3);
            assert_eq!(bounds[1].count, 10);
            assert_eq!((bounds[1].low, bounds[1].high), (Vec3::ZERO, Vec3::X * 8.0));
            faces.reverse();
        }
        assert!(pieces(&p, &[0, 1, 12]).is_none());
    }

    #[test]
    fn every_level_keeps_seam_attributes_and_grows_from_the_source() {
        // Two triangles per square, with different UVs on the seam.
        let mut positions = Vec::new();
        for n in 0..256 {
            for [x, z] in [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] {
                positions.push([(2 * n + x) as f32, 0.0, z as f32]);
            }
        }
        let uv: Vec<_> = (0..positions.len()).map(|i| [i as f32, 0.25]).collect();
        let source = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions.clone())
            .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, uv.clone());
        let short = source.clone().with_inserted_indices(Indices::U16((0..positions.len() as u16).collect()));
        for mesh in [&source, &short] {
            let levels = foliage_levels(mesh).unwrap();
            for (level, keep) in levels.into_iter().zip(crate::KEPT) {
                let result = level.unwrap();
                let mut expected = Vec::new();
                let mut expected_uv = Vec::new();
                for n in 0..256 {
                    if chance(n, 0x05a6e) < keep {
                        let c = Vec3::new(2.0 * n as f32 + 0.5, 0.0, 0.5);
                        for i in 6 * n..6 * n + 6 {
                            expected.push((c + (Vec3::from(positions[i]) - c) * (1.0 / keep.sqrt())).to_array());
                            expected_uv.push(uv[i]);
                        }
                    }
                }
                let Some(Indices::U32(ids)) = result.indices() else { panic!("32-bit indices") };
                assert!(ids.iter().copied().eq(0..expected.len() as u32));
                for (attribute, values) in [
                    (Mesh::ATTRIBUTE_POSITION, VertexAttributeValues::Float32x3(expected)),
                    (Mesh::ATTRIBUTE_UV_0, VertexAttributeValues::Float32x2(expected_uv)),
                ] {
                    assert_eq!(result.attribute(attribute).unwrap().get_bytes(), values.get_bytes());
                }
            }
        }
    }

    #[test]
    fn thinning_keeps_a_share_of_the_pieces_and_their_area() {
        let crown = needles(2500, 0.05);
        let thinned = thin(&crown, 0.2, 7).expect("an aggregate");
        let share = triangles(&thinned) as f32 / triangles(&crown) as f32;
        assert!((share - 0.2).abs() < 0.03, "about a fifth of the pieces: {share}");
        let ratio = area(&thinned) / area(&crown);
        assert!((ratio - 1.0).abs() < 0.15, "the same area: {ratio}");
        assert!((extent(&thinned) - extent(&crown)).abs() < 0.2, "the same size");
        assert_eq!(thin(&crown, 0.2, 7).map(|m| triangles(&m)), Some(triangles(&thinned)), "repeatable");
    }

    #[test]
    fn an_empty_distant_crown_reuses_the_finer_mesh_with_or_without_a_trunk() {
        for trunk in [false, true] {
            let mut tree = needles(64, 0.05);
            if trunk {
                let mut wood = needles(1, 4.0);
                wood.translate_by(Vec3::NEG_Y);
                wood.merge(&tree).unwrap();
                tree = wood;
            }
            let made = foliage_levels(&tree).expect("an aggregate");
            let first = made[0].as_ref().expect("seven leaves");
            assert_eq!(triangles(first), if trunk { 16 } else { 14 });
            assert!(made[1].is_none());
            let mut meshes = Assets::<Mesh>::default();
            let full = meshes.add(tree);
            let levels =
                crate::Levels { meshes: made.map(|m| m.map(|mesh| meshes.add(mesh))), ends: crate::THINNED_ENDS };
            let [near, far] = levels.resolve(&full);
            assert_ne!(near, full);
            assert_eq!(far, near);
            assert_eq!(meshes.len(), 2);
        }
    }

    #[test]
    fn valid_foliage_levels_still_use_the_seeded_subsets() {
        let tree = needles(2500, 0.05);
        let made = foliage_levels(&tree).expect("an aggregate");
        for (mesh, keep) in made.into_iter().zip(crate::KEPT) {
            let expected = (0..2500).filter(|&i| chance(i, 0x05a6e) < keep).count();
            assert_eq!(triangles(&mesh.unwrap()), 2 * expected);
        }
    }

    #[test]
    fn unused_coincident_vertices_cannot_turn_a_solid_into_foliage() {
        let mut mesh = needles(1, 4.0);
        let Some(VertexAttributeValues::Float32x3(p)) = mesh.attribute_mut(Mesh::ATTRIBUTE_POSITION) else {
            panic!("test mesh positions");
        };
        for i in 0..64 {
            p.extend([[1.0, 0.1, i as f32 * 0.01]; 3]);
        }
        assert!(foliage_levels(&mesh).is_none());
    }

    #[test]
    fn no_small_triangles_at_the_first_level_keeps_the_source_at_both() {
        let mut tree = needles(100, 0.05);
        let Some(VertexAttributeValues::Float32x3(p)) = tree.attribute_mut(Mesh::ATTRIBUTE_POSITION) else {
            panic!("test mesh positions");
        };
        // Make every selected square a large piece without changing
        // the order of the pieces or joining any of their corners.
        for (i, square) in p.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            if chance(i, 0x05a6e) < crate::KEPT[0] {
                square[2][1] = 2.0;
                square[3][1] = 2.0;
            }
        }
        let made = foliage_levels(&tree).expect("still an aggregate");
        let mut meshes = Assets::<Mesh>::default();
        let full = meshes.add(tree);
        let levels = crate::Levels { meshes: made.map(|m| m.map(|mesh| meshes.add(mesh))), ends: crate::THINNED_ENDS };
        assert_eq!(levels.resolve(&full), [full.clone(), full]);
        assert_eq!(meshes.len(), 1);
    }

    #[test]
    fn a_solid_mesh_is_not_thinned() {
        let sphere: Mesh = Sphere::new(1.0).mesh().uv(96, 48);
        assert!(thin(&sphere, 0.2, 1).is_none(), "one piece: for clustering");
        assert!(thin(&needles(20, 0.05), 0.2, 1).is_none(), "too few pieces");
    }

    #[test]
    fn a_large_piece_is_kept_whole() {
        // A trunk (one large square) among needles: the trunk stays as it is.
        let crown = needles(400, 0.05);
        let mut with_trunk = needles(1, 4.0);
        with_trunk.merge(&crown).expect("same attributes");
        let thinned = thin(&with_trunk, 0.1, 3).expect("an aggregate");
        let trunk = 16.0;
        assert!(area(&thinned) > trunk, "the trunk is there: {}", area(&thinned));
        let Some(VertexAttributeValues::Float32x3(p)) = thinned.attribute(Mesh::ATTRIBUTE_POSITION) else { panic!() };
        assert!(p.contains(&[4.0, 0.0, 4.0]), "not grown");
    }

    #[test]
    fn a_cell_larger_than_the_mesh_leaves_nothing() {
        let cube: Mesh = Cuboid::new(1.0, 1.0, 1.0).mesh().build();
        assert!(simplify(&cube, 10.0).is_none());
        assert!(simplify(&cube, 0.0).is_none(), "a cell must have a size");
        // A cell smaller than the details changes nothing that matters.
        let fine = simplify(&cube, 0.01).expect("the cube");
        assert_eq!(triangles(&fine), triangles(&cube));
    }
}
