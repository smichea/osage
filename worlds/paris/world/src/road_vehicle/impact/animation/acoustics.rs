// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Finite room paths for the Grenelle visit's measured door.
use super::DVec3;
use super::replica::{Passage, passage::Cell};
use serde::Deserialize;
#[path = "acoustics/routes.rs"]
mod routes;
pub use routes::{PassageGraph, SoundRoute};

#[derive(Deserialize)]
struct Recipe {
    version: u32,
    door_id: String,
    rooms: [Room; 2],
    portal: Portal,
    exit: Option<Exit>,
    panel_corners_m: Panels,
    material: Material,
}
#[derive(Deserialize)]
struct Exit {
    room: Room,
    portal: Portal,
}
#[derive(Deserialize)]
struct Room {
    id: String,
    origin_m: [f64; 3],
    yaw_deg: f64,
    bounds_m: [[f64; 3]; 2],
}
type Corners = [[f64; 3]; 4];
#[derive(Deserialize)]
struct Portal {
    rooms: [String; 2],
    corners_m: Corners,
}
#[derive(Deserialize)]
struct Panels {
    closed: Corners,
    open: Corners,
}
#[derive(Deserialize)]
struct Material {
    bands_hz: [u32; 3],
    transmission: [f64; 3],
}

impl From<Room> for Cell {
    fn from(room: Room) -> Self {
        Self { origin_m: room.origin_m.into(), yaw_deg: room.yaw_deg, bounds_m: room.bounds_m.as_flattened().to_vec() }
    }
}

impl Passage {
    /// The visit loader checks the object hashes and door pose before admission.
    pub fn from_recipe(bytes: &[u8]) -> Result<Self, String> {
        let r: Recipe = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
        if r.version != 1
            || r.material.bands_hz != [250, 1000, 4000]
            || r.rooms[0].id == r.rooms[1].id
            || !r.rooms.iter().map(|room| &room.id).eq(r.portal.rooms.iter())
        {
            return Err("unmatched passage cells or bands".into());
        }
        let exit = if let Some(exit) = r.exit {
            if r.rooms.iter().any(|room| room.id == exit.room.id)
                || exit.portal.rooms[0] != r.rooms[1].id
                || exit.portal.rooms[1] != exit.room.id
            {
                return Err("unmatched passage exit".into());
            }
            Some(super::replica::passage::Exit {
                room: Some(exit.room.into()),
                aperture_m: exit.portal.corners_m.as_flattened().to_vec(),
            })
        } else {
            None
        };
        let p = Self {
            exit,
            door_id: r.door_id,
            cells: r.rooms.map(Cell::from).into(),
            aperture_m: r.portal.corners_m.as_flattened().to_vec(),
            closed_m: r.panel_corners_m.closed.as_flattened().to_vec(),
            open_m: r.panel_corners_m.open.as_flattened().to_vec(),
            transmission: r.material.transmission.into(),
        };
        PassageGraph::default().replace(0, &p, false).ok_or("invalid acoustic passage geometry")?;
        Ok(p)
    }
}

#[derive(Clone, PartialEq)]
struct Volume {
    origin: DVec3,
    min: DVec3,
    max: DVec3,
    sin: f64,
    cos: f64,
}

impl Volume {
    fn new(cell: &Cell) -> Option<Self> {
        if cell.origin_m.len() != 3 || cell.bounds_m.len() != 6 || !cell.yaw_deg.is_finite() {
            return None;
        }
        let origin = DVec3::from_slice(&cell.origin_m);
        let min = DVec3::from_slice(&cell.bounds_m);
        let max = DVec3::from_slice(&cell.bounds_m[3..]);
        let (sin, cos) = cell.yaw_deg.to_radians().sin_cos();
        (origin.is_finite() && min.is_finite() && max.is_finite() && min.cmplt(max).all()).then_some(Self {
            origin,
            min,
            max,
            sin,
            cos,
        })
    }

    fn local(&self, p: DVec3) -> DVec3 {
        let d = p - self.origin;
        DVec3::new(self.cos * d.x - self.sin * d.z, d.y, self.sin * d.x + self.cos * d.z)
    }

    fn contains(&self, p: DVec3) -> bool {
        let local = self.local(p);
        local.cmpge(self.min - 1e-8).all() && local.cmple(self.max + 1e-8).all()
    }
}

struct Face {
    a: DVec3,
    u: DVec3,
    v: DVec3,
    normal: DVec3,
}

impl Face {
    fn new(points: &[f64]) -> Option<Self> {
        if points.len() != 12 || !points.iter().all(|v| v.is_finite()) {
            return None;
        }
        let [a, b, c, d] = [0, 3, 6, 9].map(|i| DVec3::from_slice(&points[i..]));
        let (u, v) = (b - a, d - a);
        let normal = u.cross(v);
        if !normal.is_finite()
            || u.length_squared() < 1e-8
            || v.length_squared() < 1e-8
            || u.dot(v).abs() > 1e-5 * u.length() * v.length()
            || (c - a - u - v).abs().max_element() > 1e-4
        {
            return None;
        }
        Some(Self { a, u, v, normal })
    }

    fn crossing(&self, from: DVec3, to: DVec3) -> Option<f64> {
        let delta = to - from;
        let denom = delta.dot(self.normal);
        if denom.abs() < 1e-10 {
            return None;
        }
        let t = (self.a - from).dot(self.normal) / denom;
        let p = from + delta * t - self.a;
        ((-1e-10..=1. + 1e-10).contains(&t)
            && [self.u, self.v]
                .iter()
                .all(|&axis| (-1e-7..=1. + 1e-7).contains(&(p.dot(axis) / axis.length_squared()))))
        .then_some(t.clamp(0., 1.))
    }

    fn crosses(&self, from: DVec3, to: DVec3) -> bool {
        self.crossing(from, to).is_some()
    }
}

pub struct DoorPath {
    cells: [Volume; 2],
    aperture: Face,
    panels: [Face; 2],
    transmission: [f64; 3],
}

impl DoorPath {
    pub fn new(p: &Passage) -> Option<Self> {
        if p.door_id.is_empty() || p.cells.len() != 2 || !p.transmission.iter().all(|x| (0. ..=1.).contains(x)) {
            return None;
        }
        Some(Self {
            cells: [Volume::new(&p.cells[0])?, Volume::new(&p.cells[1])?],
            aperture: Face::new(&p.aperture_m)?,
            panels: [Face::new(&p.closed_m)?, Face::new(&p.open_m)?],
            transmission: p.transmission.as_slice().try_into().ok()?,
        })
    }

    pub fn energy(&self, source: [f64; 3], eye: [f64; 3], open: bool) -> [f64; 3] {
        let (from, to) = (DVec3::from_array(source), DVec3::from_array(eye));
        let room = |p| self.cells.iter().position(|v| v.contains(p));
        if let (Some(a), Some(b)) = (room(from), room(to))
            && a != b
            && self.aperture.crosses(from, to)
            && self.panels[usize::from(open)].crosses(from, to)
        {
            self.transmission
        } else {
            [1.; 3]
        }
    }
}
