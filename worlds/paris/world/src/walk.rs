// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Where a walker can stand, and how it moves (`tools/bistro/export.py`'s
//! walk grid): cells of a quarter metre over the street, each with the
//! height of its ground, or none where nobody stands — under a table, on a
//! bollard, inside a building. The server moves walkers with it, and each
//! client predicts its own walker with the same steps.
//!
//! Frame: the glTF's — x east, y up, z south; a walker's heading turns
//! about y, 0 facing -z.

#[cfg(test)]
mod bollard;
pub use osage_paris_walk_motion::{
    bollard::{BollardCollision, TriangleMesh},
    door::DoorPanel,
};
pub mod camera;
mod heights;
mod regions;
mod route;
mod street;

use bevy::math::{Vec2, Vec3, Vec3Swizzles};
use heights::Heights;
use regions::FloorRegions;
use serde::{Deserialize, Serialize};
use std::{
    ops::Range,
    sync::{
        Arc, OnceLock,
        atomic::{AtomicU8, Ordering},
    },
};

/// Walking and running speeds, m/s.
pub const WALK: f32 = 1.4;
pub const RUN: f32 = 4.0;
/// How far from a walker's centre the ground must hold it, m.
pub const RADIUS: f32 = 0.2;
/// The highest step a walker takes up or down at once, m.
pub const STEP: f32 = 0.4;
/// Where a walker's eyes are above the ground, m.
pub const EYES: f32 = 1.65;

/// A step's wish, as the `paris.stroll/1` intent carries it.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Stride {
    /// Ahead (+1) or back (-1).
    pub forward: f32,
    /// To the right (+1) or the left (-1).
    pub right: f32,
    /// Where the walker faces, radians about y; 0 faces -z.
    pub heading: f32,
    pub run: bool,
}

/// A legacy pair of endpoints or an authored body and its endpoints, in metres.
#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub(super) enum StreetPatrol {
    Ends([[f32; 2]; 2]),
    Body {
        ends: [[f32; 2]; 2],
        collision_radius_m: f32,
        /// Whole 30 Hz ticks to stay at each end after reaching it.
        #[serde(default)]
        dwell_ticks: [u32; 2],
    },
}

impl StreetPatrol {
    pub(super) fn dwell_ticks(&self) -> [u32; 2] {
        match self {
            Self::Ends(_) => [0; 2],
            Self::Body { dwell_ticks, .. } => *dwell_ticks,
        }
    }

    pub(super) fn parts(&self) -> ([[f32; 2]; 2], f32) {
        match *self {
            Self::Ends(ends) => (ends, RADIUS),
            Self::Body { ends, collision_radius_m, .. } => (ends, collision_radius_m),
        }
    }
}

#[derive(Deserialize)]
struct Header {
    #[serde(default)]
    street_barriers: Vec<street::Footprint>,
    #[serde(default)]
    raised_strips: Vec<street::RaisedStrip>,
    #[serde(default)]
    kerb_edges: Vec<street::KerbEdge>,
    height_encoding: Option<String>,
    cell: f32,
    columns: usize,
    rows: usize,
    origin: [f32; 2],
    start: [f32; 3],
    #[serde(default)]
    patrols: Option<Vec<StreetPatrol>>,
}

/// A contended release-clock decision fences both possible physical leaves.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[repr(u8)]
pub(crate) enum PanelPose {
    Closed,
    Open,
    Uncertain,
}

impl PanelPose {
    fn load(cell: &AtomicU8) -> Self {
        match cell.load(Ordering::Relaxed) {
            0 => Self::Closed,
            1 => Self::Open,
            2 => Self::Uncertain,
            _ => unreachable!("invalid physical panel pose"),
        }
    }
}

/// The walk grid.
#[derive(Clone, Debug)]
pub struct Walk {
    street: street::Street,
    #[cfg(feature = "road-animation")]
    pub(crate) footsteps: Option<Arc<crate::road_vehicle::impact::animation::replica::footfalls::Ground>>,
    bollard: Option<(BollardCollision, f32)>,
    door: Option<(DoorPanel, Arc<AtomicU8>, f32)>,
    cell: f32,
    columns: usize,
    rows: usize,
    /// The corner of the first cell: x and z.
    origin: Vec2,
    /// Row by row from the smallest z; NaN where nobody stands.
    heights: Arc<Heights>,
    pub(super) radius: f32,
    /// One bit per centre cell whose entire 3×3 neighbourhood supports a disc.
    clear_cells: Arc<[u64]>,
    /// Built on a large search or before a finer search. Movement and direct paths need no index.
    regions: OnceLock<FloorRegions>,
    /// Where walkers arrive: on the ground under the scene's camera.
    pub start: Vec3,
    pub(super) patrols: Option<Vec<StreetPatrol>>,
    pub(super) patrol_tick: u64,
    pub(crate) residents: Option<Arc<crate::passers::roster::Store>>,
}

/// An allowance for rounding the world-space edges of a cell to and from grid coordinates.
fn grid_rounding(cell: f32, columns: usize, rows: usize, origin: Vec2) -> f32 {
    let span = Vec2::new(columns as f32, rows as f32) * cell;
    8. * f32::EPSILON * (origin.abs() + span).max_element()
}

impl Walk {
    /// From `walk.json` and `walk.bin`.
    pub fn parse(header: &str, heights: &[u8]) -> Result<Self, String> {
        let h: Header = serde_json::from_str(header).map_err(|e| format!("walk.json: {e}"))?;
        let cells = h.columns.checked_mul(h.rows).ok_or("walk.json: grid size overflow")?;
        let heights = Heights::parse(cells, h.height_encoding.as_deref(), heights)?;
        if h.patrols.iter().flatten().any(|p| {
            let (_, r) = p.parts();
            !r.is_finite() || r <= 0.
        }) {
            return Err("walk.json: collision_radius_m must be finite and positive".into());
        }
        let mut walk =
            Self::from_heights(h.cell, h.columns, h.rows, Vec2::from(h.origin), heights, Vec3::from(h.start));
        walk.street = street::Street::parse(h.street_barriers, h.raised_strips, h.kerb_edges)?;
        walk.patrols = h.patrols;
        Ok(walk)
    }

    pub fn new(cell: f32, columns: usize, rows: usize, origin: Vec2, heights: Vec<f32>, start: Vec3) -> Self {
        assert_eq!(heights.len(), columns * rows, "a height a cell");
        Self::from_heights(cell, columns, rows, origin, Heights::dense(heights), start)
    }

    fn from_heights(cell: f32, columns: usize, rows: usize, origin: Vec2, heights: Heights, start: Vec3) -> Self {
        let mut clear_cells = vec![0; heights.len().div_ceil(64)];
        // Three cells across must contain the disc even after subtracting the
        // origin, scaling to a grid index, and rounding a world-space edge.
        // Use the largest coordinate on either axis to bound those operations.
        let rounding = grid_rounding(cell, columns, rows, origin);
        if cell - RADIUS > rounding {
            for r in 1..rows.saturating_sub(1) {
                for c in 1..columns.saturating_sub(1) {
                    let id = r * columns + c;
                    if !heights[id].is_finite() {
                        continue;
                    }
                    let mut low = heights[id];
                    let mut high = low;
                    for row in r - 1..=r + 1 {
                        for x in c - 1..=c + 1 {
                            let h = heights[row * columns + x];
                            if !h.is_finite() {
                                high = f32::INFINITY;
                            }
                            low = low.min(h);
                            high = high.max(h);
                        }
                    }
                    if high - low <= STEP {
                        clear_cells[id / 64] |= 1 << (id % 64);
                    }
                }
            }
        }
        Self {
            cell,
            columns,
            rows,
            origin,
            #[cfg(feature = "road-animation")]
            footsteps: None,
            street: street::Street::default(),
            bollard: None,
            door: None,
            heights: heights.into(),
            radius: RADIUS,
            start,
            clear_cells: clear_cells.into(),
            regions: OnceLock::new(),
            patrols: None,
            patrol_tick: 0,
            residents: None,
        }
    }

    /// Elapsed regional ticks since the street patrols left their first stops.
    pub fn with_patrol_tick(mut self, tick: u64) -> Self {
        self.patrol_tick = tick;
        self
    }

    pub fn with_bollard(mut self, collision: BollardCollision) -> Self {
        self.bollard = Some((collision, osage_paris_walk_motion::bollard::PLAYER_RADIUS));
        self
    }

    pub fn with_door(mut self, panel: DoorPanel) -> Self {
        self.door = Some((
            panel,
            Arc::new(AtomicU8::new(PanelPose::Closed as u8)),
            osage_paris_walk_motion::bollard::PLAYER_RADIUS,
        ));
        self
    }

    pub(crate) fn set_door_open(&self, open: bool) {
        self.set_panel_pose(if open { PanelPose::Open } else { PanelPose::Closed });
    }

    pub(crate) fn panel_pose(&self) -> Option<PanelPose> {
        self.door.as_ref().map(|(_, cell, _)| PanelPose::load(cell))
    }

    pub(crate) fn set_panel_pose(&self, pose: PanelPose) {
        if let Some((_, state, _)) = &self.door {
            state.store(pose as u8, Ordering::Relaxed);
        }
    }

    /// A background peer can replay an older tick while the main world serves residents.
    pub(crate) fn independent_door(&self) -> Self {
        let mut walk = self.clone();
        if let Some((_, open, _)) = &mut walk.door {
            *open = Arc::new(AtomicU8::new(open.load(Ordering::Relaxed)));
        }
        walk
    }

    /// Share the immutable terrain while keeping the connectivity index specific to this radius.
    pub(super) fn for_radius(&self, radius: f32) -> Self {
        let fits = self.cell - radius > grid_rounding(self.cell, self.columns, self.rows, self.origin);
        Self {
            street: self.street.for_radius(radius),
            radius,
            cell: self.cell,
            columns: self.columns,
            rows: self.rows,
            origin: self.origin,
            start: self.start,
            door: self.door.as_ref().map(|(panel, open, _)| (*panel, open.clone(), radius)),
            bollard: self.bollard.as_ref().map(|(collision, _)| (collision.clone(), radius)),
            heights: self.heights.clone(),
            #[cfg(feature = "road-animation")]
            footsteps: self.footsteps.clone(),
            patrols: None,
            patrol_tick: 0,
            residents: None,
            regions: OnceLock::new(),
            clear_cells: if fits { self.clear_cells.clone() } else { Arc::default() },
        }
    }

    /// The cell `p` (x, z) is in, if on the grid.
    fn index(&self, p: Vec2) -> Option<(usize, usize)> {
        let g = (p - self.origin) / self.cell;
        if g.x < 0.0 || g.y < 0.0 {
            return None;
        }
        let (c, r) = (g.x as usize, g.y as usize);
        (c < self.columns && r < self.rows).then_some((c, r))
    }

    pub(super) fn same_cell(&self, a: Vec2, b: Vec2) -> bool {
        self.index(a) == self.index(b)
    }

    fn clear_cell(&self, (c, r): (usize, usize)) -> bool {
        let id = r * self.columns + c;
        self.clear_cells.get(id / 64).is_some_and(|bits| bits & (1 << (id % 64)) != 0)
    }

    fn at(&self, c: usize, r: usize) -> Option<f32> {
        Some(self.heights[r * self.columns + c]).filter(|h| !h.is_nan())
    }

    /// The ground of the cell `p` (x, z) is in; none where nobody stands.
    pub fn height(&self, p: Vec2) -> Option<f32> {
        let (c, r) = self.index(p)?;
        self.at(c, r)
    }

    /// The ground under `p`, smooth from cell to cell: between the centres
    /// of the cells around it that hold a walker, nearer ones weighing more.
    pub fn ground(&self, p: Vec2) -> Option<f32> {
        let own = self.height(p)?;
        let g = (p - self.origin) / self.cell - 0.5;
        let (c0, r0) = (g.x.floor() as isize, g.y.floor() as isize);
        let (tx, ty) = (g.x - c0 as f32, g.y - r0 as f32);
        let (mut sum, mut weight) = (0.0, 0.0);
        for (dc, dr, w) in
            [(0, 0, (1.0 - tx) * (1.0 - ty)), (1, 0, tx * (1.0 - ty)), (0, 1, (1.0 - tx) * ty), (1, 1, tx * ty)]
        {
            let (c, r) = (c0 + dc, r0 + dr);
            if c < 0 || r < 0 || c as usize >= self.columns || r as usize >= self.rows {
                continue;
            }
            if let Some(h) = self.at(c as usize, r as usize).filter(|h| (h - own).abs() <= STEP) {
                sum += w * h;
                weight += w;
            }
        }
        let floor = if weight > 0.0 { sum / weight } else { own };
        Some(self.street.support(p, floor))
    }

    /// The centre of every cell a walker can stand in, on its ground.
    pub fn places(&self) -> impl Iterator<Item = Vec3> + '_ {
        self.places_in(0..self.columns, 0..self.rows)
    }

    /// Cell centres inside a horizontal disc. Visit only the rows and columns it touches.
    pub(super) fn places_near(&self, centre: Vec2, radius: f32) -> impl Iterator<Item = Vec3> + '_ {
        let lo = ((centre - radius - self.origin) / self.cell).floor();
        let hi = ((centre + radius - self.origin) / self.cell).floor();
        let span = |a: f32, b: f32, count: usize| (a as usize).min(count)..((b + 1.) as usize).min(count);
        self.places_in(span(lo.x, hi.x, self.columns), span(lo.y, hi.y, self.rows))
            .filter(move |p| p.xz().distance_squared(centre) <= radius * radius)
    }

    fn places_in(&self, columns: Range<usize>, rows: Range<usize>) -> impl Iterator<Item = Vec3> + '_ {
        rows.flat_map(move |r| {
            columns.clone().filter_map(move |c| {
                let h = self.at(c, r)?;
                let p = self.origin + (Vec2::new(c as f32, r as f32) + 0.5) * self.cell;
                self.street.free(p).then_some(Vec3::new(p.x, h, p.y))
            })
        })
    }

    /// Whether a walker can stand at `p`: the ground holds it all round.
    pub fn holds(&self, p: Vec2) -> bool {
        p.is_finite()
            && self.street.free(p)
            && self.index(p).is_some_and(|cell| {
                self.clear_cell(cell) || self.at(cell.0, cell.1).is_some_and(|h| self.supports_sweep(p, p, cell, h))
            })
    }

    /// A walker's next place, `dt` seconds on: as far as its stride takes it,
    /// sliding along what stops it; where it is when nothing lets it go.
    pub fn step(&self, at: Vec3, stride: &Stride, dt: f32) -> Vec3 {
        self.slide(at, Self::movement(stride, dt))
    }

    pub(super) fn movement(stride: &Stride, dt: f32) -> Vec2 {
        let ahead = Vec2::new(-stride.heading.sin(), -stride.heading.cos());
        let right = Vec2::new(-ahead.y, ahead.x);
        let wish = (ahead * stride.forward + right * stride.right).clamp_length_max(1.0);
        let speed = if stride.run { RUN } else { WALK };
        wish * speed * dt
    }

    pub(super) fn slide(&self, at: Vec3, movement: Vec2) -> Vec3 {
        let from = Vec2::new(at.x, at.z);
        let here = self.ground(from).unwrap_or(at.y);
        let slide = self.street.slide(from, from + movement);
        let fallback = [Vec2::new(movement.x, 0.), Vec2::new(0., movement.y)]
            .into_iter()
            .map(|d| self.street.clip(from, from + d));
        for to in std::iter::once(slide).chain(fallback) {
            if to != from
                && self.supported_segment(from, to)
                && let Some(h) = self.ground(to).filter(|h| (h - here).abs() <= STEP)
            {
                let point = Vec3::new(to.x, h, to.y);
                return self.furniture_step(at, point);
            }
        }
        let point = Vec3::new(from.x, here, from.y);
        self.furniture_step(at, point)
    }
    #[cfg(feature = "road-impact")]
    pub(super) fn recovery_path(&self, from: Vec3, to: Vec3) -> bool {
        // Keep the entire transfer away from both possible bollard poses.
        self.holds(to.xz())
            && self.clear_segment(from.xz(), to.xz())
            && self.clear_of_door(to)
            && self.bollard.as_ref().is_none_or(|(post, radius)| !post.nearby(from.to_array(), to.to_array(), *radius))
    }

    pub(super) fn clear_of_door(&self, at: Vec3) -> bool {
        self.door.as_ref().is_none_or(|(panel, cell, radius)| {
            let clear = |open| panel.allows_arrival(open, at.to_array(), *radius, 1.74);
            match PanelPose::load(cell) {
                PanelPose::Open => clear(true),
                PanelPose::Closed => clear(false),
                PanelPose::Uncertain => clear(false) && clear(true),
            }
        })
    }

    fn furniture_step(&self, from: Vec3, candidate: Vec3) -> Vec3 {
        let supported = self.bollard_step(from, candidate);
        if let Some((panel, cell, radius)) = &self.door {
            let sweep = |open, end: Vec3| {
                Vec3::from_array(panel.constrain(open, from.to_array(), end.to_array(), *radius, 1.74))
            };
            return match PanelPose::load(cell) {
                PanelPose::Open => sweep(true, supported),
                PanelPose::Closed => sweep(false, supported),
                // Both constraints shorten the same supported segment. This cannot
                // eject an occupant or invent lateral motion during a stalled write.
                PanelPose::Uncertain => sweep(true, sweep(false, supported)),
            };
        }
        supported
    }

    fn bollard_step(&self, from: Vec3, candidate: Vec3) -> Vec3 {
        let Some((collision, radius)) = &self.bollard else { return candidate };
        let out = Vec3::from_array(collision.movement(from.to_array(), candidate.to_array(), *radius));
        if out.xz() != candidate.xz() && (from.xz() == candidate.xz() || !self.clear_segment(from.xz(), out.xz())) {
            // Furniture sliding can introduce a lateral component. Only the grid may
            // authorize a new ground segment, even when the static road mesh extends further.
            return from;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A street 4 m wide along x, a kerb of 0.15 m on its north side, a wall
    /// beyond, a bollard in the middle.
    fn street() -> Walk {
        let (columns, rows) = (80, 40);
        let mut heights = vec![f32::NAN; columns * rows];
        for r in 4..30 {
            for c in 0..columns {
                let z = r as f32 * 0.25;
                heights[r * columns + c] = if z < 2.0 { 0.15 } else { 0.0 };
            }
        }
        // The bollard.
        for r in 18..20 {
            for c in 40..42 {
                heights[r * columns + c] = f32::NAN;
            }
        }
        Walk::new(0.25, columns, rows, Vec2::ZERO, heights, Vec3::new(5.0, 0.0, 5.0))
    }

    #[test]
    fn radius_profiles_share_heights_and_keep_their_own_clearance() {
        let base = street();
        let small = base.for_radius(0.10);
        let wide = base.for_radius(0.50);
        assert!(Arc::ptr_eq(&base.heights, &wide.heights));
        assert!(Arc::ptr_eq(&base.clear_cells, &small.clear_cells));
        // The bollard starts at x=10. The large disc already reaches it here.
        let centre = Vec2::new(9.65, 4.75);
        assert!(small.holds(centre) && base.holds(centre));
        assert!(!wide.holds(centre));
        assert!(!wide.clear_segment(Vec2::new(9., 4.75), centre));
        for radius in [0., -0.2] {
            let header = serde_json::json!({"cell":0.25, "columns":1, "rows":1,
                "origin":[0,0], "start":[0,0,0],
                "patrols":[{"ends":[[0,0],[1,1]], "collision_radius_m":radius}]});
            assert!(Walk::parse(&header.to_string(), &[0; 4]).is_err());
        }
    }

    #[test]
    fn neighbourhood_bits_preserve_the_full_swept_footprint_test() {
        let cached = street();
        assert!(cached.clear_cells.iter().any(|word| *word != 0));
        let mut uncached = cached.clone();
        Arc::make_mut(&mut uncached.clear_cells).fill(0);
        let mut positions = 0;
        for cell in cached.places() {
            let start = cell.xz() + Vec2::new(0.04, -0.11);
            assert_eq!(cached.holds(start), uncached.holds(start));
            for delta in [
                Vec2::new(0.04, 0.03),
                Vec2::new(-0.13, 0.05),
                Vec2::new(0.24, -0.28),
                Vec2::new(-0.67, -0.53),
                Vec2::new(4., 0.),
                Vec2::new(-3.5, 3.5),
            ] {
                assert_eq!(cached.clear_segment(start, start + delta), uncached.clear_segment(start, start + delta));
            }
            positions += 1;
        }
        assert!(positions > 1000);
    }

    #[test]
    fn a_rounded_grid_crossing_still_checks_the_whole_disc() {
        let mut heights = vec![0.; 24 * 48];
        heights[36 * 24 + 12] = f32::NAN;
        let walk = Walk::new(RADIUS, 24, 48, Vec2::ZERO, heights, Vec3::ZERO);
        // The edge of the missing floor is (12 * cell + cell) in world space.
        // At x=2.8 rounding puts the footprint just inside that edge.
        let end = Vec2::new(3.4, 7.9999976);
        for (x, clear) in [(2.8, false), (2.8001, true)] {
            let start = Vec2::new(x, 7.3999977);
            assert_eq!(walk.holds(start), clear);
            assert_eq!(walk.clear_segment(start, start + Vec2::splat(0.01)), clear);
            assert_eq!(walk.clear_segment(start, end), clear);
            assert_eq!(walk.clear_segment(end, start), clear);
        }
    }

    #[test]
    fn a_walker_goes_where_it_faces_at_its_pace() {
        let walk = street();
        let east = Stride { forward: 1.0, heading: -std::f32::consts::FRAC_PI_2, ..Stride::default() };
        let at = walk.step(Vec3::new(2.0, 0.0, 5.0), &east, 1.0);
        assert!((at.x - (2.0 + WALK)).abs() < 1e-4 && (at.z - 5.0).abs() < 1e-4, "{at}");
        let running = walk.step(Vec3::new(2.0, 0.0, 5.0), &Stride { run: true, ..east }, 0.5);
        assert!((running.x - (2.0 + RUN * 0.5)).abs() < 1e-4);
    }

    #[test]
    fn walls_and_bollards_stop_it_and_it_slides_along_them() {
        let walk = street();
        // North into the wall (z < 1): it stays on the pavement.
        let north = Stride { forward: 1.0, heading: 0.0, ..Stride::default() };
        let mut at = Vec3::new(5.0, 0.15, 1.6);
        for _ in 0..50 {
            at = walk.step(at, &north, 0.05);
        }
        assert!(at.z >= 1.0 + RADIUS - 1e-3, "{at}");
        // North-east against the wall: it slides east.
        let along = Stride { forward: 1.0, right: 1.0, heading: 0.0, ..Stride::default() };
        let slid = walk.step(at, &along, 0.2);
        assert!(slid.x > at.x, "{slid} from {at}");
        // Into the bollard (x 10..10.5, z 4.5..5).
        let east = Stride { forward: 1.0, heading: -std::f32::consts::FRAC_PI_2, ..Stride::default() };
        let mut at = Vec3::new(8.0, 0.0, 4.75);
        for _ in 0..100 {
            at = walk.step(at, &east, 0.05);
        }
        assert!(at.x < 10.0 - RADIUS + 0.26, "through the bollard: {at}");
    }

    #[test]
    fn the_ground_is_smooth_and_the_kerb_is_a_step() {
        let walk = street();
        let up = walk.ground(Vec2::new(5.0, 1.9)).unwrap();
        let down = walk.ground(Vec2::new(5.0, 2.1)).unwrap();
        assert!(up > down && up <= 0.15 + 1e-4 && down >= -1e-4, "{up} {down}");
        assert!(walk.ground(Vec2::new(5.0, 0.5)).is_none(), "nobody stands in the wall");
    }

    #[test]
    fn a_grid_round_trips_through_its_files() {
        let walk = street();
        let bytes: Vec<u8> = walk.heights.iter().flat_map(|h| h.to_le_bytes()).collect();
        let header = r#"{"cell": 0.25, "columns": 80, "rows": 40, "origin": [0, 0], "start": [5, 0, 5]}"#;
        let back = Walk::parse(header, &bytes).unwrap();
        assert_eq!(back.height(Vec2::new(5.0, 5.0)), Some(0.0));
        assert!(Walk::parse(header, &bytes[4..]).is_err());
    }
}
