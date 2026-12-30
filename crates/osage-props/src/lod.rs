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
//!
//! Thinning comes in steps ([`thin`]), or little by little ([`Crown`],
//! [`Thinning`]): each piece has a rank, by which it shrinks away as the
//! model draws off, the others growing as much, so that nothing jumps where
//! one mesh gives way to a coarser one. That takes a material that knows the
//! ranks ([`LeafMaterial`](crate::LeafMaterial)).

use std::borrow::Cow;

use bevy::{
    asset::RenderAssetUsages,
    mesh::{Indices, MeshVertexAttribute, PrimitiveTopology, VertexAttributeValues},
    platform::collections::HashMap,
    prelude::*,
    render::render_resource::VertexFormat,
};

use crate::sides::for_each;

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
/// Little by little it thins to as much as this many of them hold at least:
/// a bush of 138 sprigs would else end as five, each up to a third of it long.
const FEW: f32 = 24.0;

struct Bounds {
    low: Vec3,
    high: Vec3,
    count: usize,
}

/// For each vertex, the first one at the same place: positions welded across
/// texture seams, for connectivity alone. Each copy stays in the source.
fn weld(positions: &[[f32; 3]]) -> Vec<u32> {
    let mut welded: HashMap<[u32; 3], u32> = HashMap::with_capacity_and_hasher(positions.len(), default());
    positions.iter().enumerate().map(|(i, p)| *welded.entry(p.map(f32::to_bits)).or_insert(i as u32)).collect()
}

/// Label connected pieces in order of first vertex.
fn pieces(positions: &[[f32; 3]], indices: &[u32]) -> Option<(Vec<u32>, Vec<Bounds>)> {
    label(weld(positions), positions, indices)
}

/// The same from the [`weld`], whose storage the labels take.
fn label(mut parent: Vec<u32>, positions: &[[f32; 3]], indices: &[u32]) -> Option<(Vec<u32>, Vec<Bounds>)> {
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
        let (positions, indices) = triangles(mesh)?;
        if positions.len() < 3 * MANY || u32::try_from(positions.len()).is_err() {
            return None;
        }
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

/// Of the edges of an aggregate's small pieces, the share that must border
/// one triangle only for them to be sheets. A closed solid has none and a
/// twig, a tube open at its ends, a few in a hundred; the leaves of the
/// library's trees have a third or more.
const OPEN: f32 = 0.2;
/// As many triangles tell that share as well as all of them.
const TELLING: f32 = 100_000.0;

/// Whether a mesh is leaves, needles or blades: many small pieces that
/// touch no other, and that are sheets, open at their edges — not twigs,
/// which are many and small too but closed round.
pub fn sheets(mesh: &Mesh) -> bool {
    Crown::of(mesh).is_some_and(|crown| crown.sheets)
}

/// Whether a mesh is whole: as many of each attribute as of positions, and no
/// corner beyond them; and still here, not given away to the graphics card.
/// Of others nothing is made, and they are drawn as they are.
pub(crate) fn sound(mesh: &Mesh) -> bool {
    if !mesh.asset_usage.contains(RenderAssetUsages::MAIN_WORLD) {
        return false;
    }
    let vertices = mesh.attribute(Mesh::ATTRIBUTE_POSITION).map_or(0, VertexAttributeValues::len);
    let within = mesh.indices().is_none_or(|indices| indices.iter().all(|i| i < vertices));
    within && mesh.attributes().all(|(_, values)| values.len() == vertices)
}

/// Whether every vertex of a mesh is somewhere, told as three numbers: no box
/// holds one that is not, and compressed positions are not read.
pub(crate) fn placed(mesh: &Mesh) -> bool {
    let positions = mesh.attribute(Mesh::ATTRIBUTE_POSITION).and_then(VertexAttributeValues::as_float3);
    positions.is_some_and(|positions| positions.as_flattened().iter().all(|v| v.is_finite()))
}

/// Positions, and the corners of triangles among them.
type Triangles<'a> = (&'a [[f32; 3]], Cow<'a, [u32]>);

/// Those of a mesh made of triangles.
fn triangles(mesh: &Mesh) -> Option<Triangles<'_>> {
    if mesh.primitive_topology() != PrimitiveTopology::TriangleList {
        return None;
    }
    let Some(VertexAttributeValues::Float32x3(positions)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else {
        return None;
    };
    let indices = match mesh.indices() {
        Some(Indices::U32(indices)) => Cow::Borrowed(indices.as_slice()),
        Some(Indices::U16(indices)) => Cow::Owned(indices.iter().copied().map(u32::from).collect()),
        None => Cow::Owned((0..positions.len() as u32).collect()),
    };
    Some((positions, indices))
}

/// The share of the edges of some triangles that border one of them only.
fn open_edges<'a>(corner: &[u32], triangles: impl Iterator<Item = &'a [u32; 3]>) -> f32 {
    // A sheet may be made with a back of its own: two triangles in one place
    // are one.
    let mut faces: Vec<[u32; 3]> = triangles
        .map(|t| {
            let mut face = t.map(|i| corner[i as usize]);
            face.sort_unstable();
            face
        })
        .filter(|[a, b, c]| a != b && b != c)
        .collect();
    faces.sort_unstable();
    faces.dedup();
    // Each edge once per triangle it borders, its corners in order.
    let mut edges: Vec<[u32; 2]> = faces.iter().flat_map(|&[a, b, c]| [[a, b], [b, c], [a, c]]).collect();
    edges.sort_unstable();
    let (mut all, mut open) = (0usize, 0usize);
    for same in edges.chunk_by(|a, b| a == b) {
        all += 1;
        open += usize::from(same.len() == 1);
    }
    open as f32 / all.max(1) as f32
}

/// For the piece a vertex is of: where its centre stands in the mesh's box
/// (x, y, z) and its rank (w), each of 0..1 on 16 bits. Of two pieces, the
/// one of higher rank goes first as the model draws away; one of rank 1
/// (a trunk) stays, as it is, until a picture of the model takes over.
pub const ATTRIBUTE_PIECE: MeshVertexAttribute =
    MeshVertexAttribute::new("Osage_Piece", 0x6f73_6167_655f_0001, VertexFormat::Unorm16x4);

/// An aggregate, to be thinned little by little: each of its pieces with
/// its centre and its rank ([`ranks`]), the share of the area that goes
/// after it.
pub struct Crown {
    /// The box the centres are told in: its lowest corner, its size.
    pub low: Vec3,
    pub size: Vec3,
    /// Whether the pieces are sheets — leaves, needles, blades — and not
    /// twigs.
    pub sheets: bool,
    /// The least [`Thinning::least`] it may have: the share of the area that
    /// [`FEW`] of its small pieces hold.
    pub least: f32,
    /// [`ATTRIBUTE_PIECE`] of each vertex.
    piece: Vec<[u16; 4]>,
}

impl Crown {
    /// `None` for a mesh that is no aggregate, or that has a vertex nowhere:
    /// no box holds it, for the centres of the pieces to be told in. Ten large
    /// leaves among a hundred crumbs are ten: small pieces count as the equal
    /// ones that they amount to, the square of the area of all over the sum of
    /// the squares of their areas.
    pub fn of(mesh: &Mesh) -> Option<Self> {
        let (positions, indices) = triangles(mesh)?;
        if !placed(mesh) {
            return None;
        }
        let corner = weld(positions);
        let (of, boxes) = label(corner.clone(), positions, &indices)?;
        let (low, high) =
            boxes.iter().fold((Vec3::MAX, Vec3::MIN), |(low, high), piece| (low.min(piece.low), high.max(piece.high)));
        let size = (high - low).max(Vec3::splat(1e-6));
        let largest = size.max_element() * SMALL;
        // The small pieces: their centres in the box, and the share left
        // when each is grown to the size of the largest, in 2⁻³².
        let mut small: Vec<(usize, Vec3, u32)> = Vec::new();
        let centre = |piece: &Bounds| ((piece.low + piece.high) / 2.0 - low) / size;
        for (n, piece) in boxes.iter().enumerate() {
            let side = (piece.high - piece.low).max_element();
            if piece.count >= 3 && side > 0.0 && side < largest {
                small.push((n, centre(piece), ((side / largest).powi(2) * 2f32.powi(32)) as u32));
            }
        }
        if small.len() < MANY {
            return None;
        }
        // In a cube, for pieces near one another along the curve to be so.
        small.sort_by_key(|(_, centre, _)| morton(*centre * size / size.max_element()));
        let indices = indices.as_chunks::<3>().0;
        let mut area = vec![0.0; boxes.len()];
        for t in indices {
            let [a, b, c] = t.map(|i| Vec3::from(positions[i as usize]));
            area[of[t[0] as usize] as usize] += (b - a).cross(c - a).length();
        }
        let sum = |of: fn(f32) -> f32| small.iter().map(|&(n, ..)| f64::from(of(area[n]))).sum::<f64>();
        // None if they have no area.
        let equal = (sum(|area| area).powi(2) / sum(|area| area * area)).round() as usize;
        if equal < MANY {
            return None;
        }
        // Pieces kept whole have the rank no small one is given; what shows
        // nothing, vertices of no triangle among them, goes first.
        const FIRST: u16 = u16::MAX - 1;
        let on_16 = |v: f32| (v * f32::from(u16::MAX)).round() as u16;
        let mut told: Vec<[u16; 4]> = boxes
            .iter()
            .map(|piece| {
                let [x, y, z] = centre(piece).to_array().map(on_16);
                [x, y, z, if (piece.high - piece.low).max_element() < largest { FIRST } else { u16::MAX }]
            })
            .collect();
        let ranks = ranks(&small.iter().map(|&(n, _, long)| (area[n], long)).collect::<Vec<_>>());
        for ((n, ..), rank) in small.into_iter().zip(ranks) {
            told[n][3] = on_16(rank).min(FIRST);
        }
        let piece: Vec<[u16; 4]> = of.into_iter().map(|n| told[n as usize]).collect();
        // Those that hold a quarter of the area tell what they are; or fewer,
        // if they are many.
        let share = 0.25f32.min(TELLING / indices.len() as f32);
        let some = indices.iter().filter(|t| f32::from(piece[t[0] as usize][3]) < f32::from(u16::MAX) * share);
        let sheets = open_edges(&corner, some) >= OPEN;
        Some(Self { low, size, sheets, least: FEW / equal as f32, piece })
    }

    /// [`ATTRIBUTE_PIECE`]'s values for the mesh.
    pub fn told(&self) -> VertexAttributeValues {
        VertexAttributeValues::Unorm16x4(self.piece.clone())
    }

    /// The [`Thinning::growth`] with which the pieces left hide as much of
    /// the sky as all of them do, whatever their number: found for a tenth
    /// of them, or for the least that stay if they are more. Pieces kept
    /// whole are left out.
    pub fn growth(&self, mesh: &Mesh, thinning: Thinning) -> f32 {
        let Some((positions, indices)) = triangles(mesh) else { return thinning.growth };
        let share = thinning.least.max(0.1);
        let indices = indices.as_chunks::<3>().0;
        let left: Vec<[u32; 3]> = indices.iter().copied().filter(|t| self.rank(t[0]) < share).collect();
        let whole = self.hidden::<384>(positions, indices, |_| 1.0);
        let more = |growth: f32| {
            let others = Thinning { growth, ..thinning }.others(share);
            self.hidden::<384>(positions, &left, |rank| thinning.shrunk(rank, share) * others) / whole.max(1e-6) - 1.0
        };
        // The secant through two powers near the one sought: what is hidden
        // changes steadily between them.
        let (mut before, mut growth) = (1.0, 0.85);
        let mut off = more(before);
        for _ in 0..3 {
            let now = more(growth);
            if (now - off).abs() < 1e-5 {
                break;
            }
            let next = growth - now * (growth - before) / (now - off);
            (before, off, growth) = (growth, now, next.clamp(0.0, 1.5));
        }
        growth
    }

    /// A vertex's piece's rank.
    fn rank(&self, vertex: u32) -> f32 {
        unorm(self.piece[vertex as usize][3])
    }

    /// Where a vertex's piece's centre stands.
    fn centre(&self, vertex: u32) -> Vec3 {
        let [x, y, z, _] = self.piece[vertex as usize].map(unorm);
        self.low + Vec3::new(x, y, z) * self.size
    }

    /// Of `RAYS`² rays through the box along each of its axes, the share
    /// that the small pieces of `triangles` stop, each grown by its rank.
    fn hidden<const RAYS: usize>(
        &self,
        positions: &[[f32; 3]],
        triangles: &[[u32; 3]],
        grown: impl Fn(f32) -> f32 + Sync,
    ) -> f32 {
        // The box with room for pieces that grow past it.
        let cells = RAYS as f32 / (self.size * 1.2);
        let low = self.low - self.size * 0.1;
        let along = |axis: usize| {
            let mut stopped = vec![false; RAYS * RAYS];
            for t in triangles {
                let rank = self.rank(t[0]);
                if rank >= 1.0 {
                    continue;
                }
                let (centre, by) = (self.centre(t[0]), grown(rank));
                let corners = t.map(|i| {
                    let p = (centre + (Vec3::from(positions[i as usize]) - centre) * by - low) * cells;
                    [p.yz(), p.xz(), p.xy()][axis]
                });
                stop::<RAYS>(corners, &mut stopped);
            }
            stopped.into_iter().filter(|s| *s).count()
        };
        for_each(3, along).iter().sum::<usize>() as f32 / (3 * RAYS * RAYS) as f32
    }

    /// Of `mesh`, the pieces whose rank is below `share`, each grown `grow`
    /// times about its centre, with [`ATTRIBUTE_PIECE`]. As in steps, it has
    /// no attribute that [`gather`] does not know. `None` if no small piece is
    /// left.
    pub fn level(&self, mesh: &Mesh, share: f32, grow: f32) -> Option<Mesh> {
        let (_, indices) = triangles(mesh)?;
        let mut left = false;
        let mut renumber = vec![u32::MAX; self.piece.len()];
        let mut pick = Vec::new();
        for i in 0..self.piece.len() as u32 {
            let rank = self.rank(i);
            if rank < share || rank >= 1.0 {
                left |= rank < share;
                renumber[i as usize] = pick.len() as u32;
                pick.push(i);
            }
        }
        if !left {
            return None;
        }
        let mut out = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default());
        for (attribute, values) in mesh.attributes().filter(|(a, _)| a.id != ATTRIBUTE_PIECE.id) {
            let Some(mut taken) = gather(values, &pick) else { continue };
            if attribute.id == Mesh::ATTRIBUTE_POSITION.id
                && let VertexAttributeValues::Float32x3(positions) = &mut taken
            {
                for (p, &i) in positions.iter_mut().zip(&pick) {
                    if self.rank(i) < 1.0 {
                        let centre = self.centre(i);
                        *p = (centre + (Vec3::from(*p) - centre) * grow).to_array();
                    }
                }
            }
            out.insert_attribute(*attribute, taken);
        }
        out.insert_attribute(ATTRIBUTE_PIECE, gather(&self.told(), &pick)?);
        let kept = indices.as_chunks::<3>().0.iter().map(|t| t.map(|i| renumber[i as usize]));
        out.insert_indices(Indices::U32(kept.filter(|t| t.iter().all(|&i| i != u32::MAX)).flatten().collect()));
        Some(out)
    }
}

/// About how many pieces in a row, along the curve that fills a crown, thin
/// for themselves: enough for the long among them to go first, few enough
/// to stand close together.
const RUN: usize = 64;

/// The rank of each small piece of a crown, in the order of a curve that
/// fills it (Morton's): the share of all their area that goes after it. A
/// piece is told by its area, and by the share left when it has grown to
/// the longest a small piece may be, in 2⁻³².
///
/// The curve is cut in runs, and each keeps the same share of its area at
/// any time: no part of the crown thins before another, whatever its
/// pieces, where a draw by lot would leave a branch bare here and there. In
/// a run the longest go first, for grown as the others are they would stick
/// out of the crown; then by the van der Corput sequence, for those left to
/// be spread along it.
fn ranks(pieces: &[(f32, u32)]) -> Vec<f32> {
    let spread = |i: usize| (i as u32).reverse_bits();
    let runs = (pieces.len() / RUN).max(1);
    let run = |i: usize| i * runs / pieces.len();
    // The last to go come first.
    let mut order: Vec<usize> = (0..pieces.len()).collect();
    order.sort_unstable_by_key(|&i| (run(i), spread(i).max(pieces[i].1), spread(i)));
    // The share of its run that goes after each piece. The last piece of
    // one run goes after that of another, not all at once.
    let mut later = vec![0.0; pieces.len()];
    for (n, run) in order.chunk_by(|&a, &b| run(a) == run(b)).enumerate() {
        let all = run.iter().map(|&i| pieces[i].0).sum::<f32>().max(1e-12);
        let mut after = 0.0;
        for &i in run {
            later[i] = (after + pieces[i].0 * spread(n) as f32 / 2f32.powi(32)) / all;
            after += pieces[i].0;
        }
    }
    order.sort_unstable_by(|&a, &b| later[a].total_cmp(&later[b]).then(spread(a).cmp(&spread(b))));
    let all = pieces.iter().map(|(area, _)| area).sum::<f32>().max(1e-12);
    let (mut ranks, mut after) = (vec![0.0; pieces.len()], 0.0);
    for i in order {
        ranks[i] = after / all;
        after += pieces[i].0;
    }
    ranks
}

/// Stops the rays, one in the middle of each cell of a square grid, that a
/// triangle is in the way of.
fn stop<const RAYS: usize>([a, b, c]: [Vec2; 3], stopped: &mut [bool]) {
    let (low, high) = (a.min(b).min(c), a.max(b).max(c));
    // How many cells have their middle before a place.
    let before = |v: f32| ((v + 0.5).max(0.0) as usize).min(RAYS);
    for y in before(low.y)..before(high.y) {
        for x in before(low.x)..before(high.x) {
            let p = Vec2::new(x as f32, y as f32) + 0.5;
            let sides = [(b - a).perp_dot(p - a), (c - b).perp_dot(p - b), (a - c).perp_dot(p - c)];
            if sides.iter().all(|s| *s >= 0.0) || sides.iter().all(|s| *s <= 0.0) {
                stopped[y * RAYS + x] = true;
            }
        }
    }
}

fn unorm(v: u16) -> f32 {
    f32::from(v) / f32::from(u16::MAX)
}

/// Where a point of the unit cube falls on Morton's curve: the bits of its
/// coordinates taken in turn.
fn morton(p: Vec3) -> u32 {
    let spread = |v: f32| {
        let mut x = (v.clamp(0.0, 1.0) * 1023.0) as u32;
        x = (x | (x << 16)) & 0x0300_00ff;
        x = (x | (x << 8)) & 0x0300_f00f;
        x = (x | (x << 4)) & 0x030c_30c3;
        (x | (x << 2)) & 0x0924_9249
    };
    spread(p.x) | (spread(p.y) << 1) | (spread(p.z) << 2)
}

/// How an aggregate thins as it draws away: at distance `d` the pieces left
/// have a share `(start / d)²` of the area, about as many to a pixel at any
/// distance, and never less than `least`. A piece does not vanish at once:
/// it shrinks to nothing over the last `fade` of the share that keeps it.
/// The others grow, so that the crown goes on hiding as much of the sky.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Thinning {
    /// Metres from the eye to where the mesh stands, by which Bevy measures
    /// its range too, where the first piece is gone. It began to shrink at
    /// `√(1 − fade)` of that.
    pub start: f32,
    pub least: f32,
    pub fade: f32,
    /// The pieces left grow by the area lost to this power. 1 keeps their
    /// area, as Cook et al. do; but fewer, larger pieces overlap less and
    /// hide more. [`Crown::growth`] finds the power that hides as much.
    pub growth: f32,
}

impl Thinning {
    /// Every piece, whatever the distance: the first would go at a thousand
    /// kilometres. None may go farther, for the share at the eye, the square of
    /// a thousand times that, to be a number of 32 bits.
    pub const NONE: Self = Self { start: 1e6, least: 1.0, fade: 0.25, growth: 1.0 };

    /// The share left at a distance; above 1 near the eye. Of a share of
    /// `1 / (1 − fade)` or more, no piece has begun to shrink.
    pub fn share(&self, distance: f32) -> f32 {
        let away = self.start / distance.max(1e-3);
        (away * away).max(self.least)
    }

    /// Where a share is left.
    pub fn distance(&self, share: f32) -> f32 {
        self.start / share.sqrt()
    }

    /// How large the piece of a rank is, by the length of its sides, where a
    /// share is left (as `thinned` in leaf_thinning.wesl).
    pub fn grown(&self, rank: f32, share: f32) -> f32 {
        self.shrunk(rank, share) * self.others(share)
    }

    /// The same before any grows: 1 down to 0 as the share comes to the rank.
    fn shrunk(&self, rank: f32, share: f32) -> f32 {
        ((share - rank) / (share * self.fade)).clamp(0.0, 1.0).sqrt()
    }

    /// How much longer the sides of the pieces are that do not shrink.
    pub fn others(&self, share: f32) -> f32 {
        self.mean(share).powf(-0.5 * self.growth)
    }

    /// The area left of a piece on average, before any grows.
    pub fn mean(&self, share: f32) -> f32 {
        let fade = share * self.fade;
        let whole = (share - fade).min(1.0);
        let some = share.min(1.0);
        // `(share − whole)² − (share − some)²` as a product, as in the shader.
        whole + (some - whole) * (2.0 * share - whole - some) / (2.0 * fade)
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
    fn only_a_whole_mesh_that_is_still_here_is_worked_on() {
        let mesh = |usage, corner| {
            Mesh::new(PrimitiveTopology::TriangleList, usage)
                .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, vec![[0.0; 3]; 3])
                .with_inserted_indices(Indices::U32(vec![0, 1, corner]))
        };
        assert!(sound(&mesh(RenderAssetUsages::default(), 2)));
        assert!(!sound(&mesh(RenderAssetUsages::default(), 3)), "a corner without a vertex");
        assert!(!sound(&mesh(RenderAssetUsages::RENDER_WORLD, 2)), "one that the graphics card takes away");
    }

    #[test]
    fn leaves_are_sheets_and_wood_is_not() {
        assert!(sheets(&needles(100, 0.05)), "a crown of blades");
        assert!(!sheets(&needles(20, 0.05)), "a few cards are no crown");
        assert!(!sheets(&needles(1, 4.0)));
        assert!(!sheets(&Sphere::new(1.0).mesh().uv(96, 48)), "a solid");
        let mut backed = needles(100, 0.05);
        backed.merge(&needles(100, 0.05).with_inverted_winding().unwrap()).unwrap();
        assert!(sheets(&backed), "blades made with a back of their own");
        // Twigs: as many and as small as leaves, but closed round.
        let mut twigs = Mesh::from(Cuboid::new(0.02, 0.2, 0.02));
        for n in 1..100 {
            let at = Vec3::new((n % 10) as f32, 0.0, (n / 10) as f32);
            twigs.merge(&Mesh::from(Cuboid::new(0.02, 0.2, 0.02)).translated_by(at)).unwrap();
        }
        assert!(thin(&twigs, 0.5, 1).is_some(), "an aggregate");
        assert!(!sheets(&twigs), "of solids");
    }

    const LITTLE_BY_LITTLE: Thinning = Thinning { start: 10.0, least: 0.03, fade: 0.25, growth: 1.0 };

    fn ranks(crown: &Crown) -> Vec<f32> {
        crown.piece.chunks(4).map(|p| unorm(p[0][3])).collect()
    }

    #[test]
    fn crumbs_do_not_count_as_leaves() {
        let strewn = |mut leaves: Mesh| {
            leaves.merge(&needles(225, 0.03).translated_by(Vec3::new(0.05, 0.5, 0.05))).unwrap();
            leaves
        };
        for crown in [needles(100, 0.9), strewn(needles(100, 0.9))] {
            let crown = Crown::of(&crown).expect("an aggregate");
            let left = ranks(&crown)[..100].iter().filter(|rank| **rank < crown.least).count();
            assert!((23..26).contains(&left), "{left} leaves left at the least");
        }
        assert!(Crown::of(&strewn(needles(49, 0.9))).is_none(), "few leaves, whatever lies among them");
    }

    #[test]
    fn the_area_stays_the_same_as_the_crown_draws_away() {
        let crown = Crown::of(&needles(2500, 0.05)).expect("an aggregate");
        let ranks = ranks(&crown);
        for distance in [1.0, 8.0, 9.0, 10.0, 10.5, 12.0, 20.0, 33.0, 57.0, 400.0] {
            let share = LITTLE_BY_LITTLE.share(distance);
            let area = ranks.iter().map(|&r| LITTLE_BY_LITTLE.grown(r, share).powi(2)).sum::<f32>() / 2500.0;
            // To within three of the pieces left.
            assert!((area - 1.0).abs() * 2500.0 * share.min(1.0) < 3.0, "at {distance} m, {share} left: {area}");
        }
        assert_eq!(LITTLE_BY_LITTLE.share(400.0), 0.03, "no fewer than the least");
        assert!(ranks.iter().all(|&r| LITTLE_BY_LITTLE.grown(r, LITTLE_BY_LITTLE.share(5.0)) == 1.0), "whole near by");
        for distance in [0.0, 0.1, 5e4] {
            let share = Thinning::NONE.share(distance);
            assert!(ranks.iter().all(|&r| Thinning::NONE.grown(r, share) == 1.0), "or everywhere: {distance} m");
        }
    }

    #[test]
    fn no_piece_jumps_as_the_crown_draws_away() {
        // By a hundredth of the distance, no piece changes by more than a
        // tenth of the size the others have.
        for rank in (0..100).map(|r| r as f32 / 100.0) {
            let sizes: Vec<f32> = (0..400)
                .map(|step| LITTLE_BY_LITTLE.share(5.0 * 1.01f32.powi(step)))
                .map(|share| LITTLE_BY_LITTLE.grown(rank, share).powi(2) * LITTLE_BY_LITTLE.mean(share))
                .collect();
            let jump = sizes.windows(2).map(|s| (s[1] - s[0]).abs()).fold(0.0, f32::max);
            assert!(jump < 0.1, "of rank {rank}: {jump}");
        }
    }

    #[test]
    fn the_longest_pieces_go_first_and_the_area_with_them() {
        // One leaf in ten six times as long as the others: 8% of the crown.
        let mesh = {
            let Some(VertexAttributeValues::Float32x3(mut p)) =
                needles(2500, 0.13).remove_attribute(Mesh::ATTRIBUTE_POSITION)
            else {
                panic!()
            };
            for leaf in p.as_chunks_mut::<4>().0.iter_mut().step_by(10) {
                let foot = leaf[0];
                for corner in leaf {
                    corner[0] = foot[0] + (corner[0] - foot[0]) * 6.0;
                    corner[1] = 0.01;
                }
            }
            needles(2500, 0.13).with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, p)
        };
        let crown = Crown::of(&mesh).expect("an aggregate");
        let (positions, indices) = super::triangles(&mesh).expect("triangles");
        let areas: Vec<f32> = (indices.as_chunks::<6>().0.iter())
            .map(|leaf| {
                let [a, b, _, _, _, d] = leaf.map(|i| Vec3::from(positions[i as usize]));
                (b - a).cross(d - a).length()
            })
            .collect();
        let (ranks, all) = (ranks(&crown), areas.iter().sum::<f32>());
        for share in [1.0, 0.7, 0.4, 0.16, 0.064] {
            let grown = |n: usize| LITTLE_BY_LITTLE.grown(ranks[n], share);
            let area = (0..2500).map(|n| areas[n] * grown(n).powi(2)).sum::<f32>() / all;
            assert!((area - 1.0).abs() < 0.05, "{share} left: {area}");
            let longest = (0..2500).map(|n| grown(n) * if n % 10 == 0 { 0.78 } else { 0.13 }).fold(0.0, f32::max);
            assert!(longest < 1.4, "{share} left: one of {longest} m in ten");
        }
    }

    #[test]
    fn a_coarser_mesh_takes_over_unseen() {
        let mesh = needles(2500, 0.05);
        let crown = Crown::of(&mesh).expect("an aggregate");
        // Every piece left, where the shader draws it (leaf_thinning.wesl).
        let drawn = |mesh: &Mesh, grown: f32, share: f32| -> Vec<Vec3> {
            let Some(VertexAttributeValues::Float32x3(p)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else { panic!() };
            let Some(VertexAttributeValues::Unorm16x4(told)) = mesh.attribute(ATTRIBUTE_PIECE) else { panic!() };
            let mut drawn = Vec::new();
            for (p, told) in p.iter().zip(told) {
                let by = LITTLE_BY_LITTLE.grown(unorm(told[3]), share) / grown;
                let centre = crown.low + Vec3::new(unorm(told[0]), unorm(told[1]), unorm(told[2])) * crown.size;
                if by > 0.0 {
                    drawn.push(centre + (Vec3::from(*p) - centre) * by);
                }
            }
            drawn
        };
        let mut finer = (mesh.clone().with_inserted_attribute(ATTRIBUTE_PIECE, crown.told()), 1.0);
        for share in [0.5, 0.25, 0.1, 0.03] {
            let grown = LITTLE_BY_LITTLE.others(share);
            let coarser = crown.level(&mesh, share, grown).expect("some pieces left");
            assert!(triangles(&coarser) < triangles(&finer.0));
            let (before, after) = (drawn(&finer.0, finer.1, share), drawn(&coarser, grown, share));
            assert_eq!(before.len(), after.len(), "the same pieces at {share}");
            let off = before.iter().zip(&after).map(|(a, b)| a.distance(*b)).fold(0.0, f32::max);
            assert!(off < 1e-4, "in the same places at {share}: {off} m");
            // Alone, without the shader, the coarser mesh has the area too.
            let ratio = area(&coarser) / area(&mesh);
            assert!((ratio - 1.0).abs() < 0.2, "{ratio}");
            finer = (coarser, grown);
        }
        assert!(crown.level(&mesh, 0.0, 1.0).is_none(), "no piece left");
    }

    #[test]
    fn an_attribute_in_an_odd_format_is_left_out_and_stops_nothing() {
        let odd = MeshVertexAttribute::new("Odd", 0x6f64_6400_0001, VertexFormat::Sint8x4);
        let mesh = needles(400, 0.05);
        let values = VertexAttributeValues::Sint8x4(vec![[1; 4]; mesh.count_vertices()]);
        let mesh = mesh.with_inserted_attribute(odd, values);
        let little = Crown::of(&mesh).and_then(|crown| crown.level(&mesh, 0.1, 3.0));
        for left in [little, thin(&mesh, 0.1, 7)] {
            let left = left.expect("some pieces left");
            assert!(!left.contains_attribute(odd) && left.count_vertices() < mesh.count_vertices());
        }
    }

    /// `mesh` with some more vertices, of no triangle.
    fn with_strays(mut mesh: Mesh, strays: &[[f32; 3]]) -> Mesh {
        let Some(VertexAttributeValues::Float32x3(p)) = mesh.attribute_mut(Mesh::ATTRIBUTE_POSITION) else { panic!() };
        p.extend(strays);
        mesh
    }

    #[test]
    fn vertices_of_no_triangle_go_with_the_first_pieces() {
        let strays: Vec<_> = (0..90).map(|n| [n as f32 * 0.1, 1.0, 5.0]).collect();
        let mesh = with_strays(needles(400, 0.05), &strays);
        let crown = Crown::of(&mesh).expect("an aggregate");
        let least = (1600..1690).map(|vertex| crown.rank(vertex)).fold(1.0, f32::min);
        assert!((0.9999..1.0).contains(&least), "as the first to go, and not as a trunk: {least}");
        let left = crown.level(&mesh, 0.99, 1.0).expect("some pieces left");
        assert_eq!(left.count_vertices(), triangles(&left) * 2, "four for a leaf of two triangles, and no other");
    }

    #[test]
    fn a_mesh_with_a_vertex_nowhere_is_no_crown() {
        assert!(Crown::of(&needles(400, 0.05)).is_some());
        for nowhere in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            // Of no triangle, so that nothing else tells it apart.
            let mesh = with_strays(needles(400, 0.05), &[[0.0, nowhere, 0.0]]);
            assert!(Crown::of(&mesh).is_none() && !sheets(&mesh), "{nowhere}");
        }
    }

    /// Leaves in tufts, as twigs bear them: `count` balls of 20 cm in one of
    /// 2 m, each of 60 squares of 5 cm turned every way.
    fn tufts(count: usize) -> Mesh {
        let by_lot = |n: usize, seed: u32| {
            let on = |k| chance(n, seed + k) * 2.0 - 1.0;
            Vec3::new(on(0), on(1), on(2))
        };
        // Drawn again until it falls in the ball.
        let in_ball = |n: usize, seed: u32| {
            (0..).map(|again| by_lot(n, seed + 3 * again)).find(|p| p.length() < 1.0).unwrap_or_default()
        };
        let (mut positions, mut indices) = (Vec::new(), Vec::new());
        for n in 0..count * 60 {
            let at = in_ball(n / 60, 1000) + in_ball(n, 2000) * 0.1;
            let (across, up) = by_lot(n, 1).normalize_or(Vec3::Y).any_orthonormal_pair();
            let base = positions.len() as u32;
            for corner in [Vec3::ZERO, across, across + up, up] {
                positions.push((at + corner * 0.05).to_array());
            }
            indices.extend([base, base + 1, base + 2, base, base + 2, base + 3]);
        }
        Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
            .with_inserted_indices(Indices::U32(indices))
    }

    #[test]
    fn a_thinned_crown_goes_on_hiding_the_sky() {
        let crown = tufts(100);
        let told = Crown::of(&crown).expect("an aggregate");
        let same_sky = Thinning { growth: told.growth(&crown, LITTLE_BY_LITTLE), ..LITTLE_BY_LITTLE };
        let (positions, indices) = super::triangles(&crown).expect("triangles");
        // Finer than the calibration, which this checks.
        let hidden = |law: Thinning, share: f32| {
            told.hidden::<512>(positions, indices.as_chunks::<3>().0, |rank| law.grown(rank, share))
        };
        let all = hidden(LITTLE_BY_LITTLE, 2.0);
        assert!((0.2..0.6).contains(&all), "neither bare nor solid: {all}");
        for share in [0.5, 0.25, 0.1, 0.05] {
            let sky = hidden(same_sky, share) / all;
            assert!((sky - 1.0).abs() < 0.03, "{share} left hide ×{sky}");
        }
        // At the same area they would hide a third more.
        assert!(hidden(LITTLE_BY_LITTLE, 0.05) / all > 1.2);
    }

    #[test]
    fn the_pieces_left_are_spread_as_all_are() {
        // The crown cut in 25 parts of a hundred pieces each: a quarter left.
        let spread = |left: &dyn Fn(usize) -> bool| -> f32 {
            let mut parts = [0.0f32; 25];
            for n in (0..2500).filter(|&n| left(n)) {
                parts[n % 50 / 10 + n / 50 / 10 * 5] += 1.0;
            }
            (parts.iter().map(|p| (p - 25.0).powi(2)).sum::<f32>() / 25.0).sqrt()
        };
        let by_lot = spread(&|n| chance(n, 0x05a6e) < 0.25);
        // Short leaves, then leaves so long that all of them ought to go.
        for side in [0.05, 0.55] {
            let ranks = ranks(&Crown::of(&needles(2500, side)).expect("an aggregate"));
            let even = spread(&|n| ranks[n] < 0.25);
            assert!(even * 2.0 < by_lot, "{side} m: off by {even} pieces a part, by lot {by_lot}");
        }
    }

    #[test]
    fn no_part_of_a_crown_thins_before_the_others() {
        // Along the curve a thousand leaves, then a thousand six times as
        // long: ranked by length alone, that half would be bare at a third.
        let side = |n: usize| if n < 1024 { 0.15 } else { 0.9f32 };
        let pieces: Vec<_> = (0..2048).map(|n| (side(n), (side(n).powi(2) * 2f32.powi(32)) as u32)).collect();
        let ranks = super::ranks(&pieces);
        for share in [0.7, 0.4, 0.16, 0.064] {
            for row in ranks.chunks(128) {
                let left = row.iter().map(|&rank| LITTLE_BY_LITTLE.shrunk(rank, share).powi(2)).sum::<f32>();
                let off = (left - 128.0 * LITTLE_BY_LITTLE.mean(share)).abs();
                assert!(off < 2.0, "{share} left: in a row of 128 leaves, {off} more or fewer");
            }
        }
    }

    #[test]
    fn a_trunk_has_no_rank_and_twigs_are_no_sheets() {
        // The trunk apart from the leaves: what touches is one piece.
        let mut tree = needles(1, 4.0);
        tree.translate_by(Vec3::NEG_Y);
        tree.merge(&needles(400, 0.05)).expect("same attributes");
        let crown = Crown::of(&tree).expect("an aggregate");
        assert!(crown.piece[..4].iter().all(|p| p[3] == u16::MAX), "the trunk stays");
        assert!(crown.piece[4..].iter().all(|p| p[3] < u16::MAX), "the leaves go");
        let far = crown.level(&tree, 0.1, 3.0).expect("some leaves left");
        let Some(VertexAttributeValues::Float32x3(p)) = far.attribute(Mesh::ATTRIBUTE_POSITION) else { panic!() };
        assert!(p.contains(&[4.0, -1.0, 4.0]), "not grown");
        assert!(Crown::of(&needles(20, 0.05)).is_none(), "too few pieces");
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
