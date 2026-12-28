// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! CPU orthographic views. Keep the source index and material order:
//! the first visible surface wins an exact depth tie.

use bevy::{
    math::Vec3A,
    mesh::{Indices, VertexAttributeValues},
    prelude::*,
};
use std::ops::Range;
use std::sync::LazyLock;

use super::{FINER, SIDE, View, axes};

const FINE: usize = SIDE * FINER;

/// Linear intensity and alpha from the same conversion as a complete texel.
static TRANSFER: LazyLock<[Vec2; 256]> = LazyLock::new(|| {
    std::array::from_fn(|i| {
        let v = i as u8;
        let c = Color::srgba_u8(v, v, v, v).to_linear();
        Vec2::new(c.red, c.alpha)
    })
});

/// A mesh and material borrowed for the duration of a variant.
pub(super) struct Surface<'a> {
    points: &'a [[f32; 3]],
    indices: Option<&'a Indices>,
    place: Transform,
    factor: Vec4,
    texture: Option<(&'a [u8], usize, usize)>,
    cutoff: f32,
    uvs: Option<&'a [[f32; 2]]>,
    colours: Option<&'a [[f32; 4]]>,
}

impl<'a> Surface<'a> {
    pub(super) fn new(
        mesh: &'a Mesh,
        place: Transform,
        factor: Vec4,
        texture: Option<(&'a [u8], usize, usize)>,
        cutoff: f32,
    ) -> Option<Self> {
        let VertexAttributeValues::Float32x3(src) = mesh.attribute(Mesh::ATTRIBUTE_POSITION)? else {
            return None;
        };
        // Validate only complete triangles. A trailing vertex cannot affect the fit.
        let indices = mesh.indices();
        let count = match indices {
            None => src.len() / 3 * 3,
            Some(Indices::U16(ix)) => usize::from(*ix.as_chunks::<3>().0.as_flattened().iter().max()?) + 1,
            Some(Indices::U32(ix)) => (*ix.as_chunks::<3>().0.as_flattened().iter().max()? as usize).checked_add(1)?,
        };
        if count == 0 {
            return None;
        }
        let points = src.get(..count)?;
        let uvs = match mesh.attribute(Mesh::ATTRIBUTE_UV_0) {
            Some(VertexAttributeValues::Float32x2(uvs)) => Some(uvs.get(..count)?),
            _ => None,
        };
        let colours = match mesh.attribute(Mesh::ATTRIBUTE_COLOR) {
            Some(VertexAttributeValues::Float32x4(colours)) => Some(colours.get(..count)?),
            _ => None,
        };
        Some(Self { points, indices, place, factor, texture, cutoff, uvs, colours })
    }

    fn faces(&self, mut visit: impl FnMut([usize; 3])) {
        match self.indices {
            None => {
                for j in 0..self.points.len() / 3 {
                    visit([3 * j, 3 * j + 1, 3 * j + 2]);
                }
            }
            Some(Indices::U16(ix)) => {
                for t in ix.as_chunks::<3>().0 {
                    visit(t.map(usize::from));
                }
            }
            Some(Indices::U32(ix)) => {
                for t in ix.as_chunks::<3>().0 {
                    visit(t.map(|j| j as usize));
                }
            }
        }
    }

    /// Nearest texel with repeat addressing, linear RGB and straight alpha.
    fn at(&self, uv: Vec2) -> Vec4 {
        let Some((data, width, height)) = self.texture else { return self.factor };
        let repeat = |a: f32| if (0.0..1.0).contains(&a) { a } else { a.rem_euclid(1.0) };
        let x = ((repeat(uv.x) * width as f32) as usize).min(width - 1);
        let y = ((repeat(uv.y) * height as f32) as usize).min(height - 1);
        let i = (y * width + x) * 4;
        let linear = &*TRANSFER;
        Vec4::new(
            linear[data[i] as usize].x,
            linear[data[i + 1] as usize].x,
            linear[data[i + 2] as usize].x,
            linear[data[i + 3] as usize].y,
        ) * self.factor
    }

    /// Keep at most one position per submitted corner. A small part
    /// of a much larger buffer is cheaper to project in face order.
    fn project(&self, from: Vec3, right: Vec3, low: &mut Vec3A, high: &mut Vec3A) -> Vec<Vec3A> {
        let project = |v: &[f32; 3]| {
            let p = self.place.transform_point(Vec3::from_array(*v));
            Vec3A::new(p.dot(right), p.y, p.dot(from))
        };
        let mut fit = |p: Vec3A| {
            *low = low.min(p);
            *high = high.max(p);
        };
        if let Some(ix) = self.indices
            && ix.len() / 3 * 3 < self.points.len()
        {
            let mut corners = Vec::with_capacity(ix.len() / 3 * 3);
            self.faces(|indices| {
                for i in indices {
                    let p = project(&self.points[i]);
                    fit(p);
                    corners.push(p);
                }
            });
            return corners;
        }
        let points: Vec<_> = self.points.iter().map(project).collect();
        self.faces(|indices| {
            for i in indices {
                fit(points[i]);
            }
        });
        points
    }

    fn raster(&self, points: &[Vec3A], colour: &mut [Vec4], depth: &mut [f32]) {
        // Sparse projection emits complete faces in order. Texture
        // coordinates and colours still use the original indices.
        let mut corners = points.as_chunks::<3>().0.iter();
        self.faces(|indices| {
            let [a, b, c] = if points.len() < self.points.len() {
                *corners.next().expect("one projected triplet per face")
            } else {
                indices.map(|i| points[i])
            };
            let area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
            if area.abs() < 1e-9 || !area.is_finite() {
                return;
            }
            let (xs, ys) = sample_bounds(a, b, c, area);
            if xs.is_empty() || ys.is_empty() {
                return;
            }
            let uvs = indices.map(|i| self.uvs.map_or(Vec2::ZERO, |uvs| Vec2::from(uvs[i])));
            let colours = self.colours.map(|values| indices.map(|i| Vec4::from(values[i])));
            for y in ys {
                for x in xs.clone() {
                    let p = Vec2::new(x as f32 + 0.5, y as f32 + 0.5);
                    let w0 = ((b.x - p.x) * (c.y - p.y) - (b.y - p.y) * (c.x - p.x)) / area;
                    let w1 = ((c.x - p.x) * (a.y - p.y) - (c.y - p.y) * (a.x - p.x)) / area;
                    let w2 = 1.0 - w0 - w1;
                    if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 {
                        continue;
                    }
                    let z = w0 * a.z + w1 * b.z + w2 * c.z;
                    let slot = y * FINE + x;
                    if z <= depth[slot] {
                        continue;
                    }
                    let uv = uvs[0] * w0 + uvs[1] * w1 + uvs[2] * w2;
                    let mut texel = self.at(uv);
                    // glTF COLOR_0 multiplies linear base RGBA before the mask test.
                    if let Some([a, b, c]) = colours {
                        texel *= a * w0 + b * w1 + c * w2;
                    }
                    if texel.w < self.cutoff {
                        continue;
                    }
                    depth[slot] = z;
                    colour[slot] = texel.with_w(1.0);
                }
            }
        });
    }
}

/// A strict pixel-centre box loses samples at nearly coincident edges.
/// See research/30-indexed-views.md for the f32 error estimate. Allow
/// 1/32 pixel on both sides when it covers the estimate. Otherwise use
/// the original outward integer bounds, especially for thin triangles.
fn sample_bounds(a: Vec3A, b: Vec3A, c: Vec3A, area: f32) -> (Range<usize>, Range<usize>) {
    const PAD: f32 = 1.0 / 32.0;
    const ROUND: f32 = 4.0 * f32::EPSILON * FINE as f32;
    let lo = a.min(b).min(c);
    let hi = a.max(b).max(c);
    let m = (hi.x - lo.x).max(hi.y - lo.y) + 0.5;
    let error = 32.0 * f32::EPSILON * m * m * m;
    let limit = FINE as f32;
    let ordinary = lo.x >= -limit && lo.y >= -limit && hi.x <= 2.0 * limit && hi.y <= 2.0 * limit;
    let inset = if ordinary && error < area.abs() * (PAD - ROUND) { 0.5 - PAD } else { 0.0 };

    // Saturation clips negative endpoints to zero. Round the end up
    // only when it has a fractional part.
    let lower = |v: f32| (v + inset) as u32 as usize;
    let upper = |v: f32| {
        let v = (v - inset).min(limit);
        let i = v as u32;
        (i + u32::from(v > i as f32)) as usize
    };
    (lower(lo.x)..upper(hi.x), lower(lo.y)..upper(hi.y))
}

/// A square orthographic picture fitted to referenced vertices only.
/// Reuse vertices in this view unless the face list itself is smaller.
pub(super) fn draw(surfaces: &[Surface], k: usize) -> View {
    if surfaces.is_empty() {
        return View { pixels: vec![Vec4::ZERO; SIDE * SIDE], right: 0.0, foot: 0.0, size: 1e-3 };
    }
    let (from, right) = axes(k);
    let (mut low, mut high) = (Vec3A::MAX, Vec3A::MIN);
    let mut projected = Vec::with_capacity(surfaces.len());
    for surface in surfaces {
        projected.push(surface.project(from, right, &mut low, &mut high));
    }
    let size = (high.x - low.x).max(high.y - low.y).max(1e-3);
    let centre = (low.x + high.x) / 2.0;
    let scale = FINE as f32 / size;
    let mut colour = vec![Vec4::ZERO; FINE * FINE];
    let mut depth = vec![f32::MIN; FINE * FINE];
    for (surface, mut points) in surfaces.iter().zip(projected) {
        for p in &mut points {
            p.x = (p.x - centre) * scale + FINE as f32 / 2.0;
            p.y = (low.y + size - p.y) * scale;
        }
        surface.raster(&points, &mut colour, &mut depth);
    }
    // Deeper inside the crown, darker: light reaches it less.
    let (near, far) = (high.z, low.z);
    for (pixel, z) in colour.iter_mut().zip(&depth) {
        if pixel.w > 0.0 {
            let inside = ((near - z) / (near - far).max(1e-3)).clamp(0.0, 1.0);
            *pixel = (pixel.truncate() * (1.0 - 0.45 * inside)).extend(1.0);
        }
    }
    // Averaged down: colour weighted by coverage, coverage as alpha.
    let mut pixels = vec![Vec4::ZERO; SIDE * SIDE];
    for y in 0..SIDE {
        for x in 0..SIDE {
            let mut sum = Vec4::ZERO;
            for dy in 0..FINER {
                for dx in 0..FINER {
                    let p = colour[(y * FINER + dy) * FINE + x * FINER + dx];
                    sum += (p.truncate() * p.w).extend(p.w);
                }
            }
            let coverage = sum.w / (FINER * FINER) as f32;
            pixels[y * SIDE + x] = if sum.w > 0.0 { (sum.truncate() / sum.w).extend(coverage) } else { Vec4::ZERO };
        }
    }
    View { pixels, right: centre, foot: low.y, size }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::{asset::RenderAssetUsages, mesh::PrimitiveTopology};

    fn mesh(points: Vec<[f32; 3]>) -> Mesh {
        Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, points)
    }

    fn plain(mesh: &Mesh) -> Option<Surface<'_>> {
        Surface::new(mesh, Transform::IDENTITY, Vec4::ONE, None, 0.0)
    }

    #[test]
    fn only_referenced_corners_of_complete_faces_affect_the_picture() {
        let [a, b, c, d] = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [1., 1., 0.]];
        let far = [1e6, -1e6, 1e6];
        let flat = mesh(vec![a, b, c, b, d, c, far]);
        let base = mesh(vec![far, b, d, a, far, c, far]);
        let short = base.clone().with_inserted_indices(Indices::U16(vec![3, 1, 5, 1, 2, 5, 0, u16::MAX]));
        let wide = base.with_inserted_indices(Indices::U32(vec![3, 1, 5, 1, 2, 5, u32::MAX]));
        let place = Transform::from_xyz(3., -4., 2.)
            .with_rotation(Quat::from_rotation_y(0.7))
            .with_scale(Vec3::new(-1., 2., 3.));
        let view = |m: &Mesh, k| draw(&[Surface::new(m, place, Vec4::ONE, None, 0.).unwrap()], k);
        for k in 0..super::super::VIEWS {
            let reference = view(&flat, k);
            assert_eq!(reference.foot, -4.0);
            assert!(reference.pixels.iter().any(|p| p.w > 0.0));
            for m in [&short, &wide] {
                let v = view(m, k);
                assert_eq!((v.right, v.foot, v.size), (reference.right, reference.foot, reference.size));
                assert_eq!(v.pixels, reference.pixels);
            }
        }
    }

    #[test]
    fn a_sparse_piece_projects_only_its_corners_and_keeps_source_colours() {
        let ids = [0usize, 4095, 7, 7, 4095, 4096];
        let mut points = vec![[100.; 3]; 4097];
        let mut colours = vec![[0.; 4]; 4097];
        for (i, p, c) in [
            (0, [0., 0., 0.], [1., 0., 0., 1.]),
            (4095, [1., 0., 0.], [0., 1., 0., 1.]),
            (7, [0., 1., 0.], [0., 0., 1., 1.]),
            (4096, [1., 1., 0.], [1., 1., 0., 1.]),
        ] {
            points[i] = p;
            colours[i] = c;
        }
        let dense = mesh(ids.map(|i| points[i]).to_vec())
            .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, ids.map(|i| colours[i]).to_vec());
        let sparse = mesh(points)
            .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, colours)
            .with_inserted_indices(Indices::U32(vec![0, 4095, 7, 7, 4095, 4096, u32::MAX]));
        let piece = plain(&sparse).unwrap();
        let (mut low, mut high) = (Vec3A::MAX, Vec3A::MIN);
        let projected = piece.project(Vec3::Z, Vec3::X, &mut low, &mut high);
        assert_eq!(projected.len(), 6);
        assert_eq!(low, Vec3A::ZERO);
        assert_eq!(high, Vec3A::new(1., 1., 0.));
        assert_eq!(draw(&[piece], 0).pixels, draw(&[plain(&dense).unwrap()], 0).pixels);
    }

    #[test]
    fn missing_faces_and_bad_attribute_references_are_skipped() {
        assert!(plain(&mesh(vec![[0.; 3]; 2])).is_none());
        let points = mesh(vec![[0.; 3]; 3]);
        assert!(plain(&points.clone().with_inserted_indices(Indices::U32(vec![0, 1, u32::MAX]))).is_none());
        assert!(plain(&points.clone().with_inserted_indices(Indices::U16(vec![0, 1]))).is_none());
        assert!(plain(&points.clone().with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, vec![[1.; 2]; 2])).is_none());
        assert!(plain(&points.clone().with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, vec![[1.; 4]; 2])).is_none());
        let blank = draw(&[], 0);
        let degenerate = draw(&[plain(&points).unwrap()], 0);
        for v in [blank, degenerate] {
            assert_eq!((v.foot, v.right, v.size), (0.0, 0.0, 1e-3));
            assert!(v.pixels.iter().all(|p| *p == Vec4::ZERO));
        }
    }

    #[test]
    fn repeat_and_all_byte_channels_follow_the_material_transfer() {
        let m = mesh(vec![[0.; 3]; 3]);
        let rgba = |v: u8| [v, 255 - v, v.wrapping_mul(17), v.wrapping_add(53)];
        let data: Vec<_> = (0..=255).flat_map(rgba).collect();
        let s = Surface::new(&m, Transform::IDENTITY, Vec4::ONE, Some((&data, 16, 16)), 0.0).unwrap();
        for v in 0..=255u8 {
            let [r, g, b, a] = rgba(v);
            let want = Vec4::from_array(Color::srgba_u8(r, g, b, a).to_linear().to_f32_array());
            let uv = Vec2::new(f32::from(v % 16), f32::from(v / 16)) / 16.;
            for offset in [Vec2::ZERO, Vec2::new(2., -3.), Vec2::new(-3., 1.)] {
                assert_eq!(s.at(uv + offset), want);
            }
        }
    }

    #[test]
    fn a_depth_tie_keeps_the_first_surviving_material() {
        let m = mesh(vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]]);
        let layer = |factor| Surface::new(&m, Transform::IDENTITY, factor, None, 0.5).unwrap();
        let red = Vec4::new(1.0, 0., 0., 1.);
        let blue = Vec4::new(0., 0., 1., 1.);
        let v = draw(&[layer(Vec4::ZERO), layer(red), layer(blue)], 0);
        let at = (SIDE - 1) * SIDE;
        assert_eq!(v.pixels[at], red);
        assert_eq!(draw(&[layer(blue), layer(red)], 0).pixels[at], blue);
    }

    /// The reference arithmetic can include a sample slightly outside
    /// the exact rectangle. Exercise each winding and vertex order.
    #[test]
    fn sample_bounds_keep_rounded_edge_hits() {
        let pa = Vec3A::new(29.500002, 248.34189, 0.);
        let pb = Vec3A::new(29.500008, 442.8199, 0.);
        let pc = Vec3A::new(390.49646, 409.05875, 0.);
        let pass = |a: Vec3A, b: Vec3A, c: Vec3A, x: usize, y: usize| {
            let area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
            if area.abs() < 1e-9 {
                return false;
            }
            let (u, v) = (x as f32 + 0.5, y as f32 + 0.5);
            let w0 = ((b.x - u) * (c.y - v) - (b.y - v) * (c.x - u)) / area;
            let w1 = ((c.x - u) * (a.y - v) - (c.y - v) * (a.x - u)) / area;
            if w0 < 0. || w1 < 0. || 1. - w0 - w1 < 0. {
                return false;
            }
            let (xs, ys) = sample_bounds(a, b, c, area);
            assert!(xs.contains(&x) && ys.contains(&y), "{a:?} {b:?} {c:?} at {x},{y}");
            true
        };
        assert!(pa.x > 29.5 && pass(pa, pb, pc, 29, 304));
        // A wide range of triangle areas and aspect ratios through pixel centres.
        for x in [0, 2, 127, 255, 511] {
            for y in [0, 1, 206, 511] {
                let p = Vec3A::new(x as f32 + 0.5, y as f32 + 0.5, 0.);
                for span in [0.002, 0.12, 1., 19., 225., 500.] {
                    for offset in [-0.03125, -0.00001, 0., 0.00001, 0.03125] {
                        let a = p + Vec3A::new(offset, -span, 0.);
                        let b = p + Vec3A::new(offset, span, 0.);
                        let c = p + Vec3A::new(span * 0.1, span, 0.);
                        for mut tri in [[a, b, c], [b, a, c]] {
                            for _ in 0..3 {
                                let [u, v, w] = tri;
                                pass(u, v, w, x, y);
                                let swap = |v: Vec3A| Vec3A::new(v.y, v.x, 0.);
                                pass(swap(u), swap(v), swap(w), y, x);
                                tri.rotate_left(1);
                            }
                        }
                    }
                }
            }
        }
        let a = Vec3A::new(2., 2., 0.);
        let b = Vec3A::new(2.2, 2., 0.);
        let c = Vec3A::new(2., 2.2, 0.);
        let (xs, ys) = sample_bounds(a, b, c, 0.04);
        assert!(xs.is_empty() && ys.is_empty());
    }
}
