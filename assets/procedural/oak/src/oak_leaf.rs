// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A continuous blade sampled at nested resolutions (D-1253).

use bevy::{asset::RenderAssetUsages, mesh::Indices, prelude::*, render::render_resource::PrimitiveTopology};
use osage_procedural::{Dice, Lineage, NestedSurface};

/// An illustrative rounded oak blade, rooted at the origin, pointing along +Y.
/// Coordinates are metres, the upper side faces +Z. Use a two-sided material.
/// Keep the seed with its recipe version and organ address, independently of
/// presentation. No level of detail or traversal state enters the profile.
#[derive(Clone, Debug)]
pub struct OakLeaf {
    length: f32,
    radius: f32,
    sweep: f32,
    bend: f32,
    twist: f32,
    cup: f32,
    skew: f32,
    // Each side alternates between rounded peaks and narrow sinuses.
    widths: Vec<[f32; 2]>,
}

struct Grid {
    span: usize,
    edges: usize,
    rows: usize,
}

impl Grid {
    fn vertices(&self) -> usize {
        2 + self.rows * (self.edges + 1)
    }
}

impl OakLeaf {
    /// Finest supported mesh. The parametric blade can also be sampled directly.
    pub const MAX_DETAIL: u8 = 5;

    /// Version 1 shape, independent of how often the blade has been drawn.
    pub fn from_seed(seed: u32) -> Self {
        Self::from_lineage(Lineage::root(u64::from(seed)))
    }

    /// Retain the full inherited seed when sampling a procedural tree.
    pub fn from_lineage(lineage: Lineage) -> Self {
        let mut dice = Dice(lineage.seed());
        let length = dice.between(0.095, 0.145);
        let radius = length * dice.between(0.22, 0.31);
        let sweep = length * dice.between(-0.036, 0.036);
        let bend = dice.between(-0.22, 0.04);
        let twist = dice.between(-0.65, 0.65);
        let cup = dice.between(0.08, 0.22);
        let skew = dice.between(-0.09, 0.09);
        let pairs = dice.pick(&[4, 5, 6]);
        let intervals = 2 * (pairs + 1);
        let widths = (0..=intervals)
            .map(|i| {
                let t = i as f32 / intervals as f32;
                let envelope = 1.0 - 2.2 * (t - 0.54).powi(2);
                std::array::from_fn(|_| {
                    let fraction = if i == 0 || i == intervals {
                        0.0
                    } else if i % 2 == 0 {
                        dice.between(0.42, 0.68)
                    } else {
                        dice.between(0.83, 1.0)
                    };
                    radius * envelope * fraction
                })
            })
            .collect();
        Self { length, radius, sweep, bend, twist, cup, skew, widths }
    }

    fn half_width(&self, t: f32, right: bool) -> f32 {
        let side = usize::from(right);
        let shift = self.skew * t * (1.0 - t);
        let last = self.widths.len() - 1;
        let s = (if right { t + shift } else { t - shift }) * last as f32;
        let i = (s as usize).min(last - 1);
        let f = s - i as f32;
        let a = self.widths[i][side];
        let b = self.widths[i + 1][side];
        // Rounded base and terminal lobe, then eased interpolation that
        // spends more of each interval near the broad end.
        if i == 0 {
            return b * (f * (2.0 - f)).sqrt();
        }
        if i + 1 == last {
            return a * (1.0 - f * f).sqrt();
        }
        let u = f * f * (3.0 - 2.0 * f);
        let bias = 0.6 * u * (1.0 - u);
        a + (b - a) * if a < b { u + bias } else { u - bias }
    }

    /// Sample along the midrib from 0 to 1 and across the blade from -1
    /// (left edge) to +1 (right edge). Zero across follows the midrib.
    pub fn point(&self, along: f32, across: f32) -> Option<Vec3> {
        if !(0.0..=1.0).contains(&along) || !(-1.0..=1.0).contains(&across) {
            return None;
        }
        let [x, y, z, ..] = self.row(along)(Vec4::splat(across))[0];
        Some(Vec3::new(x, y, z))
    }

    // Both sides of the contour and the midrib frame are constant along a row.
    // Evaluate four neighbouring transverse positions in parallel, one per lane.
    fn row(&self, t: f32) -> impl Fn(Vec4) -> [[f32; 12]; 4] + '_ {
        let left = self.half_width(t, false);
        let right = self.half_width(t, true);
        let sweep = self.sweep * 4.0 * t * (1.0 - t);
        let roll = self.twist * (t - 0.5);
        let arch = 0.12 * t * (1.0 - t) + self.bend * t * t;
        let slope = 0.12 * (1.0 - 2.0 * t) + 2.0 * self.bend * t;
        move |across| {
            let width = Vec4::select(across.cmpgt(Vec4::ZERO), Vec4::splat(right), Vec4::splat(left));
            let x = across * width;
            let z = Vec4::splat(self.length * arch) + x * (Vec4::splat(roll) + self.cup * x / self.radius);
            // Differentiate in (physical lateral offset, longitudinal fraction).
            // The contour only trims this surface. The normal is defined even
            // at the two tips where the width vanishes.
            let dx = Vec4::splat(roll) + 2.0 * self.cup * x / self.radius;
            let dy = Vec4::splat(slope) + (self.twist * x - dx * self.sweep * 4.0 * (1.0 - 2.0 * t)) / self.length;
            // Each lane is a separate sample. Match Vec3::normalize for
            // (-dx, -dy, 1) and (1, 0, dx), including the addition order.
            let nz = (dx * dx + dy * dy + Vec4::ONE).sqrt().recip();
            let nx = -dx * nz;
            let ny = -dy * nz;
            let tx = (Vec4::ONE + dx * dx).sqrt().recip();
            let tz = dx * tx;
            let u = Vec4::splat(0.5) + 0.5 * x / self.radius;
            let px = Vec4::splat(sweep) + x;
            std::array::from_fn(|i| {
                [px[i], self.length * t, z[i], nx[i], ny[i], nz[i], u[i], t, tx[i], 0.0, tz[i], 1.0]
            })
        }
    }

    fn grid(&self, detail: u8) -> Option<Grid> {
        if detail > Self::MAX_DETAIL {
            return None;
        }
        let scale = 1 << detail.saturating_sub(1);
        let span = (self.widths.len() - 1) * scale;
        let rows = if detail == 0 { span / 2 } else { span - 1 };
        Some(Grid { span, edges: 2 * scale, rows })
    }

    /// Exact cost before allocating the mesh. Invalid levels are rejected.
    pub fn triangles(&self, detail: u8) -> Option<usize> {
        let grid = self.grid(detail)?;
        Some(2 * grid.edges * grid.rows)
    }

    /// Level zero samples just the broad lobes. Level one adds the sinuses.
    /// Each subsequent level doubles both sampling rates. Adjacent rows
    /// share vertices. Each tip has a single vertex and a triangle fan.
    pub fn mesh(&self, detail: u8) -> Option<Mesh> {
        let triangles = self.triangles(detail)?;
        let vertices = self.vertex_count(detail)?;
        let mut positions = Vec::with_capacity(vertices);
        let mut normals = Vec::with_capacity(vertices);
        let mut uvs = Vec::with_capacity(vertices);
        let mut tangents = Vec::with_capacity(vertices);
        let mut indices = Vec::with_capacity(3 * triangles);
        self.write_vertices(detail, |[x, y, z, nx, ny, nz, u, v, tx, ty, tz, tw]| {
            positions.push([x, y, z]);
            normals.push([nx, ny, nz]);
            uvs.push([u, v]);
            tangents.push([tx, ty, tz, tw]);
        });
        self.write_triangles(detail, detail, |face| indices.extend(face));
        debug_assert_eq!(positions.len(), vertices);
        debug_assert_eq!(indices.len(), 3 * triangles);
        let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default());
        mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, positions);
        mesh.insert_attribute(Mesh::ATTRIBUTE_NORMAL, normals);
        mesh.insert_attribute(Mesh::ATTRIBUTE_UV_0, uvs);
        mesh.insert_attribute(Mesh::ATTRIBUTE_TANGENT, tangents);
        mesh.insert_indices(Indices::U32(indices));
        Some(mesh)
    }
}

impl NestedSurface for OakLeaf {
    /// Position, normal, UV and tangent, in blade-local space.
    type Vertex = [f32; 12];
    /// Interval count and the two levels determine the complete local index stream.
    type Topology = (usize, u8, u8);

    fn vertex_count(&self, detail: u8) -> Option<usize> {
        Some(self.grid(detail)?.vertices())
    }

    fn topology(&self, source: u8, detail: u8) -> Option<(Self::Topology, usize)> {
        if source > Self::MAX_DETAIL || detail > source {
            return None;
        }
        Some(((self.widths.len() - 1, source, detail), self.triangles(detail)?))
    }

    fn write_vertices(&self, source: u8, mut emit: impl FnMut(Self::Vertex)) {
        let Some(grid) = self.grid(source) else { return };
        emit(self.row(0.0)(Vec4::ZERO)[0]);
        let stride = if source == 0 { 2 } else { 1 };
        // Columns are dyadic, so shifting a group by four steps is exact.
        // Levels 0 and 1 have three columns. Finer grids end at a single +1.
        let step = 2.0 / grid.edges as f32;
        let first = Vec4::new(0.0, 1.0, 2.0, 3.0) * step - Vec4::ONE;
        for i in (1..grid.span).step_by(stride) {
            let row = self.row(i as f32 / grid.span as f32);
            if grid.edges == 2 {
                let [left, middle, right, _] = row(Vec4::new(-1.0, 0.0, 1.0, 1.0));
                emit(left);
                emit(middle);
                emit(right);
                continue;
            }
            for j in 0..grid.edges / 4 {
                let [a, b, c, d] = row(first + Vec4::splat((4 * j) as f32 * step));
                emit(a);
                emit(b);
                emit(c);
                emit(d);
            }
            emit(row(Vec4::ONE)[0]);
        }
        emit(self.row(1.0)(Vec4::ZERO)[0]);
    }

    fn write_triangles(&self, source: u8, detail: u8, mut emit: impl FnMut([u32; 3])) {
        if detail > source {
            return;
        }
        let (Some(fine), Some(draw)) = (self.grid(source), self.grid(detail)) else { return };
        let step = (fine.edges / draw.edges) as u32;
        let width = fine.edges as u32 + 1;
        // A level-zero source already stores only the odd rows. In any
        // finer source, select the odd rows of the rescaled grid explicitly.
        let stride = width * step * if detail == 0 && source > 0 { 2 } else { 1 };
        let mut row = 1 + (step - 1) * width;
        let edges = draw.edges as u32;
        for j in 0..edges {
            let a = row + j * step;
            emit([0, a + step, a]);
        }
        for _ in 1..draw.rows {
            for j in 0..edges {
                let a = row + j * step;
                let b = a + stride;
                emit([a, a + step, b]);
                emit([b, a + step, b + step]);
            }
            row += stride;
        }
        let tip = fine.vertices() as u32 - 1;
        for j in 0..edges {
            let a = row + j * step;
            emit([a, a + step, tip]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::mesh::VertexAttributeValues;
    use std::collections::HashSet;

    fn vertices(mesh: &Mesh) -> Vec<[u32; 12]> {
        let Some(VertexAttributeValues::Float32x3(p)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else { panic!() };
        let Some(VertexAttributeValues::Float32x3(n)) = mesh.attribute(Mesh::ATTRIBUTE_NORMAL) else { panic!() };
        let Some(VertexAttributeValues::Float32x2(u)) = mesh.attribute(Mesh::ATTRIBUTE_UV_0) else { panic!() };
        let Some(VertexAttributeValues::Float32x4(t)) = mesh.attribute(Mesh::ATTRIBUTE_TANGENT) else { panic!() };
        assert_eq!([p.len(); 3], [n.len(), u.len(), t.len()]);
        let indices: Vec<_> = mesh.indices().unwrap().iter().collect();
        for tri in indices.as_chunks::<3>().0 {
            let [a, b, c] = [tri[0], tri[1], tri[2]].map(|i| Vec3::from_array(p[i]));
            assert!((b - a).cross(c - a).z > 0.0, "folded or degenerate blade");
        }
        (0..p.len())
            .map(|i| {
                let [x, y, z] = p[i];
                let [a, b, c] = n[i];
                let [s, v] = u[i];
                let [d, e, f, w] = t[i];
                let normal = Vec3::from_array(n[i]);
                let tangent = Vec3::new(d, e, f);
                assert!(normal.is_normalized() && tangent.is_normalized() && normal.z > 0.0);
                assert!(normal.dot(tangent).abs() < 1e-6 && w == 1.0);
                assert!((0.0..=1.0).contains(&s) && (0.0..=1.0).contains(&v));
                [x, y, z, a, b, c, s, v, d, e, f, w].map(f32::to_bits)
            })
            .collect()
    }

    #[test]
    fn all_shared_positions_and_material_frames_are_bit_identical() {
        for seed in [0, 1, 1253, 37, 103, u32::MAX] {
            let leaf = OakLeaf::from_seed(seed);
            let mut last = Vec::new();
            for level in 0..=OakLeaf::MAX_DETAIL {
                let mesh = leaf.mesh(level).unwrap();
                assert_eq!(mesh.indices().unwrap().len(), leaf.triangles(level).unwrap() * 3);
                let next = vertices(&mesh);
                let set: HashSet<_> = next.iter().copied().collect();
                assert_eq!(set.len(), next.len());
                assert!(last.iter().all(|v| set.contains(v)));
                last = next;
            }
            let again = OakLeaf::from_seed(seed).mesh(0).unwrap();
            assert_eq!(vertices(&again), vertices(&leaf.mesh(0).unwrap()));
        }
    }

    // Independent v1 scalar equations, including the original column division.
    // The standalone and indexed builders share a writer, so comparing only
    // those builders cannot catch a change to both.
    #[test]
    fn four_lane_sampler_matches_scalar_words_in_grid_order() {
        for seed in [0, 1, 2, 1253, u32::MAX] {
            let leaf = OakLeaf::from_seed(seed);
            for level in 0..=OakLeaf::MAX_DETAIL {
                let grid = leaf.grid(level).unwrap();
                let mut vertices = Vec::new();
                leaf.write_vertices(level, |v| vertices.push(v.map(f32::to_bits)));
                let mut samples = vertices.into_iter();
                let mut check = |t: f32, across: f32| {
                    let x = across * leaf.half_width(t, across > 0.0);
                    let sweep = leaf.sweep * 4.0 * t * (1.0 - t);
                    let roll = leaf.twist * (t - 0.5);
                    let arch = 0.12 * t * (1.0 - t) + leaf.bend * t * t;
                    let slope = 0.12 * (1.0 - 2.0 * t) + 2.0 * leaf.bend * t;
                    let z = leaf.length * arch + x * (roll + leaf.cup * x / leaf.radius);
                    let dx = roll + 2.0 * leaf.cup * x / leaf.radius;
                    let dy = slope + (leaf.twist * x - dx * leaf.sweep * 4.0 * (1.0 - 2.0 * t)) / leaf.length;
                    let [nx, ny, nz] = Vec3::new(-dx, -dy, 1.0).normalize().to_array();
                    let [tx, ty, tz] = Vec3::new(1.0, 0.0, dx).normalize().to_array();
                    let u = 0.5 + 0.5 * x / leaf.radius;
                    let expected = [sweep + x, leaf.length * t, z, nx, ny, nz, u, t, tx, ty, tz, 1.0];
                    assert_eq!(samples.next(), Some(expected.map(f32::to_bits)), "{seed} {level} {t} {across}");
                };
                check(0.0, 0.0);
                for i in 1..grid.span {
                    if level == 0 && i % 2 == 0 {
                        continue;
                    }
                    for j in 0..=grid.edges {
                        check(i as f32 / grid.span as f32, 2.0 * j as f32 / grid.edges as f32 - 1.0);
                    }
                }
                check(1.0, 0.0);
                assert_eq!(samples.next(), None);
            }
        }
    }

    #[test]
    fn every_nested_draw_preserves_the_ordered_triangle_attributes() {
        let mut keys = HashSet::new();
        // The three possible interval counts of version 1.
        for seed in [0, 1, 2] {
            let leaf = OakLeaf::from_seed(seed);
            for source in 0..=OakLeaf::MAX_DETAIL {
                let mut bank = Vec::new();
                leaf.write_vertices(source, |v| bank.push(v.map(f32::to_bits)));
                assert_eq!(leaf.vertex_count(source), Some(bank.len()));
                for detail in 0..=source {
                    let (key, triangles) = leaf.topology(source, detail).unwrap();
                    assert!(keys.insert(key));
                    let mesh = leaf.mesh(detail).unwrap();
                    let standalone = vertices(&mesh);
                    let indices = mesh.indices().unwrap();
                    assert_eq!(indices.len(), triangles * 3);
                    let mut expected = indices.iter();
                    leaf.write_triangles(source, detail, |face| {
                        for index in face {
                            assert_eq!(bank[index as usize], standalone[expected.next().unwrap()]);
                        }
                    });
                    assert_eq!(expected.next(), None);
                }
            }
        }
    }

    #[test]
    fn invalid_precision_and_surface_coordinates_are_declined() {
        let leaf = OakLeaf::from_seed(1);
        assert!(leaf.mesh(6).is_none());
        assert!(leaf.triangles(u8::MAX).is_none());
        assert!(leaf.vertex_count(6).is_none());
        assert!(leaf.topology(6, 0).is_none());
        assert!(leaf.topology(0, 1).is_none());
        for v in [f32::NAN, f32::INFINITY, 1.1, -2.0] {
            assert!(leaf.point(0.0, v).is_none() && leaf.point(v, 0.0).is_none());
        }
        assert_eq!(leaf.point(0.0, -1.0), Some(Vec3::ZERO));
        assert_eq!(leaf.point(1.0, -1.0), leaf.point(1.0, 1.0));
    }

    /// Intersect the actual mesh outline with 1024 transverse sections
    /// and compare with the continuous boundary of the same organ.
    fn contour_error(leaf: &OakLeaf, detail: u8) -> f64 {
        let mesh = leaf.mesh(detail).unwrap();
        let Some(VertexAttributeValues::Float32x3(p)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else { panic!() };
        let mut rows = Vec::new();
        for group in p.chunk_by(|a, b| a[1] == b[1]) {
            rows.push([Vec3::from(group[0]), Vec3::from(*group.last().unwrap())]);
        }
        let mut sum = 0.0;
        for i in 0..1024 {
            let t = (i as f32 + 0.5) / 1024.0;
            let y = leaf.length * t;
            let k = rows.partition_point(|r| r[0].y < y);
            for (side, q) in [-1.0, 1.0].into_iter().enumerate() {
                let a = rows[k - 1][side];
                let b = rows[k][side];
                let approx = a.lerp(b, (y - a.y) / (b.y - a.y));
                sum += f64::from(approx.distance(leaf.point(t, q).unwrap()));
            }
        }
        sum / 2048.0
    }

    #[test]
    fn finer_blades_resolve_the_same_lobes_instead_of_resampling_randomness() {
        const SEEDS: u32 = 64;
        let mut mean = [0.0; 6];
        for seed in 0..SEEDS {
            let leaf = OakLeaf::from_seed(seed);
            let errors = std::array::from_fn::<_, 6, _>(|i| contour_error(&leaf, i as u8));
            assert!(errors[4] < errors[0] * 0.1, "seed {seed}: {errors:?}");
            for (m, e) in mean.iter_mut().zip(errors) {
                *m += e * 1000.0 / f64::from(SEEDS);
            }
        }
        println!("mean outline error over {SEEDS} seeds in mm {mean:.5?}");
        assert!(mean.windows(2).all(|w| w[1] < w[0]));
    }
}
