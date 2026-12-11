// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Six incoming light fields, indexed by the position and direction where the eye ray leaves the cell.
//! Directions point from the camera towards the source; light travels in the opposite direction.
pub mod groups;
pub mod storage;
use anyhow::{Result, ensure};
use glam::{Vec2, Vec3};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Cell {
    pub min: [f32; 3],
    pub side: f32,
}

impl Cell {
    pub fn contains(self, p: Vec3) -> bool {
        let lo = Vec3::from(self.min);
        p.cmpge(lo).all() && p.cmplt(lo + self.side).all()
    }

    pub fn overlaps(self, other: Self) -> bool {
        let a = Vec3::from(self.min);
        let b = Vec3::from(other.min);
        a.cmplt(b + other.side).all() && b.cmplt(a + self.side).all()
    }

    pub fn valid(self) -> bool {
        let lo = Vec3::from(self.min);
        let hi = lo + self.side;
        lo.is_finite() && hi.is_finite() && hi.cmpgt(lo).all()
    }

    /// Face order is -X,+X,-Y,+Y,-Z,+Z. Ties (edges/corners) choose the first axis.
    pub fn exit(self, eye: Vec3, dir: Vec3) -> Option<(usize, Vec2, f32)> {
        if !self.contains(eye) || !dir.is_finite() || dir == Vec3::ZERO {
            return None;
        }
        let origin = eye - Vec3::from(self.min);
        let mut distance = f32::INFINITY;
        let mut face = 0;
        for axis in 0..3 {
            if dir[axis] == 0. {
                continue;
            }
            let positive = dir[axis] > 0.;
            let plane = if positive { self.side } else { 0. };
            let t = (plane - origin[axis]) / dir[axis];
            if t < distance {
                distance = t;
                face = axis * 2 + usize::from(positive);
            }
        }
        let local = (origin + dir * distance) / self.side;
        let axis = face / 2;
        Some((face, Vec2::new(local[(axis + 1) % 3], local[(axis + 2) % 3]).clamp(Vec2::ZERO, Vec2::ONE), distance))
    }

    pub fn face_point(self, face: usize, uv: Vec2) -> Vec3 {
        let axis = face / 2;
        let mut p = Vec3::ZERO;
        p[axis] = (face % 2) as f32;
        p[(axis + 1) % 3] = uv.x;
        p[(axis + 2) % 3] = uv.y;
        Vec3::from(self.min) + p * self.side
    }
}

/// Sparse, equal-sized camera cells. Only nearby candidates are checked for overlap or containment.
pub struct CameraCells {
    cells: Vec<Cell>,
    buckets: HashMap<[i32; 3], Vec<usize>>,
    side: f32,
}
impl CameraCells {
    pub fn new(cells: impl IntoIterator<Item = Cell>) -> Result<Self> {
        let mut result = Self { cells: Vec::new(), buckets: HashMap::new(), side: 0. };
        for cell in cells {
            ensure!(cell.valid(), "invalid camera cell");
            if result.cells.is_empty() {
                result.side = cell.side;
            }
            ensure!(result.side == cell.side, "expected the same camera cube size along the route");
            let lo = Vec3::from(cell.min);
            let min = result.key(lo);
            let max = result.key(lo + cell.side);
            let id = result.cells.len();
            // Include the upper bucket and let the half-open containment check resolve exact boundaries.
            for x in min[0]..=max[0] {
                for y in min[1]..=max[1] {
                    for z in min[2]..=max[2] {
                        let entries = result.buckets.entry([x, y, z]).or_default();
                        ensure!(!entries.iter().any(|&i| result.cells[i].overlaps(cell)), "overlapping camera cells");
                        entries.push(id);
                    }
                }
            }
            result.cells.push(cell);
        }
        ensure!(!result.cells.is_empty(), "empty camera route");
        Ok(result)
    }
    fn key(&self, p: Vec3) -> [i32; 3] {
        p.to_array().map(|v| (f64::from(v) / f64::from(self.side)).floor() as i32)
    }
    /// Keep a test camera's entire movement inside the connected part of the baked corridor.
    pub fn confine(&self, previous: Option<Vec3>, wanted: Vec3) -> Vec3 {
        let inside = |cell: Cell, p: Vec3| {
            let lo = Vec3::from(cell.min);
            let hi = Vec3::from_array((lo + cell.side).to_array().map(f32::next_down));
            p.clamp(lo, hi)
        };
        let previous = previous.filter(|p| self.locate(*p).is_some());
        if !wanted.is_finite() {
            return previous.unwrap_or(self.cells[0].min.into());
        }
        let Some(start) = previous else {
            if self.locate(wanted).is_some() {
                return wanted;
            }
            return self
                .cells
                .iter()
                .map(|&cell| inside(cell, wanted))
                .min_by(|a, b| {
                    a.as_dvec3()
                        .distance_squared(wanted.as_dvec3())
                        .total_cmp(&b.as_dvec3().distance_squared(wanted.as_dvec3()))
                })
                .unwrap();
        };
        let owner = self.locate(start).unwrap();
        if self.cells[owner].contains(wanted) {
            return wanted;
        }
        let from = start.as_dvec3();
        let delta = wanted.as_dvec3() - from;
        let mut spans = Vec::new();
        for (id, &cell) in self.cells.iter().enumerate() {
            let min = Vec3::from(cell.min);
            let max = (min + cell.side).as_dvec3();
            let min = min.as_dvec3();
            let (mut lo, mut hi) = (0.0_f64, 1.0_f64);
            for axis in 0..3 {
                if delta[axis] == 0. {
                    if from[axis] < min[axis] || from[axis] >= max[axis] {
                        hi = -1.;
                        break;
                    }
                } else {
                    let a = (min[axis] - from[axis]) / delta[axis];
                    let b = (max[axis] - from[axis]) / delta[axis];
                    lo = lo.max(a.min(b));
                    hi = hi.min(a.max(b));
                }
            }
            if hi >= lo {
                spans.push((lo, hi, id));
            }
        }
        spans.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
        let (mut reach, mut last) = (0., owner);
        for (lo, hi, id) in spans {
            if lo > reach {
                break;
            }
            if hi > reach {
                if lo == reach && reach > 0. && self.locate((from + delta * reach).as_vec3()).is_none() {
                    break;
                }
                reach = hi;
                last = id;
            }
        }
        if reach == 1. && self.locate(wanted).is_some() {
            return wanted;
        }
        inside(self.cells[last], (from + delta * reach).as_vec3())
    }
    pub fn locate(&self, eye: Vec3) -> Option<usize> {
        self.buckets.get(&self.key(eye))?.iter().copied().find(|&i| self.cells[i].contains(eye))
    }
}

/// Rotated octahedral coordinates cover the whole outward hemisphere, including grazing rays.
pub fn direction(face: usize, uv: Vec2) -> Vec3 {
    let p = uv * 2. - Vec2::ONE;
    let a = (p.x + p.y) * 0.5;
    let b = (p.x - p.y) * 0.5;
    let axis = face / 2;
    let mut d = Vec3::ZERO;
    d[axis] = (1. - a.abs() - b.abs()).max(0.) * if face % 2 == 1 { 1. } else { -1. };
    d[(axis + 1) % 3] = a;
    d[(axis + 2) % 3] = b;
    d.normalize()
}

pub fn direction_uv(face: usize, d: Vec3) -> Vec2 {
    let axis = face / 2;
    let m = d / d.abs().element_sum();
    let (a, b) = (m[(axis + 1) % 3], m[(axis + 2) % 3]);
    Vec2::new(a + b, a - b) * 0.5 + Vec2::splat(0.5)
}

/// Each face is a grid of spatial tiles. Each tile is a square image of angular samples.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Layout {
    pub cell: Cell,
    pub positions: u32,
    pub directions: u32,
}

impl Layout {
    pub fn width(self) -> Result<u32> {
        ensure!(
            self.cell.valid() && self.positions >= 2 && self.directions >= 2,
            "invalid camera cell or sample counts"
        );
        let side = self.positions.checked_mul(self.directions).filter(|&n| n <= 4096);
        side.ok_or_else(|| anyhow::anyhow!("face exceeds 4096 texels per side"))
    }

    pub fn ray(self, face: usize, x: u32, y: u32) -> (Vec3, Vec3) {
        let d = self.directions;
        let uv = Vec2::new((x / d) as f32, (y / d) as f32) / (self.positions - 1) as f32;
        let angular = (Vec2::new((x % d) as f32, (y % d) as f32) + Vec2::splat(0.5)) / d as f32;
        (self.cell.face_point(face, uv), direction(face, angular))
    }
}

/// Interpolate independent spatial and angular coordinates in linear light.
pub fn sample(layout: Layout, eye: Vec3, dir: Vec3, read: impl Fn(usize, u32, u32) -> Vec3) -> Option<Vec3> {
    let (face, uv, _) = layout.cell.exit(eye, dir)?;
    let p = uv * (layout.positions - 1) as f32;
    let a = (direction_uv(face, dir) * layout.directions as f32 - Vec2::splat(0.5))
        .clamp(Vec2::ZERO, Vec2::splat((layout.directions - 1) as f32));
    let neighbour = |v: f32, n: u32| {
        let i = v.floor() as u32;
        [(i, 1. - v.fract()), ((i + 1).min(n - 1), v.fract())]
    };
    let mut sum = Vec3::ZERO;
    for (py, wy) in neighbour(p.y, layout.positions) {
        for (px, wx) in neighbour(p.x, layout.positions) {
            for (ay, sy) in neighbour(a.y, layout.directions) {
                for (ax, sx) in neighbour(a.x, layout.directions) {
                    sum += read(face, px * layout.directions + ax, py * layout.directions + ay) * (wx * wy * sx * sy);
                }
            }
        }
    }
    Some(sum)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn confined_camera_crosses_adjacent_faces_and_stops_before_a_gap() {
        let grid = CameraCells::new([0., 9., 27.].map(|x| Cell { min: [x, 0., 0.], side: 9. })).unwrap();
        let at = |x| Vec3::new(x, 2., 4.);
        assert_eq!(grid.confine(Some(at(8.)), at(14.)), at(14.));
        assert_eq!(grid.confine(Some(at(8.)), at(30.)), at(18_f32.next_down()));
        assert_eq!(grid.confine(None, at(-10.)), at(0.));
        assert_eq!(grid.confine(Some(at(28.)), at(-1.)), at(27.));
        let corner = CameraCells::new([[0., 9., 0.], [9., 0., 0.]].map(|min| Cell { min, side: 9. })).unwrap();
        assert_eq!(
            corner.confine(Some(Vec3::new(8., 10., 1.)), Vec3::new(10., 8., 1.)),
            Vec3::new(9_f32.next_down(), 9., 1.)
        );
    }
    #[test]
    fn route_owns_shared_faces_once_and_rejects_overlaps() {
        let first = Cell { min: [-4.5, -1., -4.5], side: 9. };
        let second = Cell { min: [-4.5, -1., 4.5], ..first };
        let grid = CameraCells::new([first, second]).unwrap();
        for step in 0..180 {
            let eye = Vec3::new(0., 2., -4.5 + step as f32 * 0.1);
            assert_eq!(grid.locate(eye), Some(usize::from(step >= 90)));
        }
        assert_eq!(grid.locate(Vec3::new(0., 2., 13.5)), None);
        assert!(CameraCells::new([first, first]).is_err());
    }
    #[test]
    fn faces_round_trip_oblique_directions_from_a_moving_eye() {
        let layout = Layout { cell: Cell { min: [-18., 0., 9.], side: 9. }, positions: 5, directions: 16 };
        for f in 0..6 {
            let (p, d) = layout.ray(f, 36, 41);
            let eye = p - d * 0.1;
            let (face, uv, t) = layout.cell.exit(eye, d).unwrap();
            assert_eq!(face, f);
            assert!(layout.cell.face_point(face, uv).distance(eye + d * t) < 0.00001);
            let result = sample(layout, eye, d, |face, x, y| layout.ray(face, x, y).1).unwrap();
            assert!(result.distance(d) < 0.00001);
        }
        assert!(layout.cell.exit(Vec3::ZERO, Vec3::X).is_none());
    }
}
