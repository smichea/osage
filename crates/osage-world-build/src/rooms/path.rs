// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Visual projection for a point or square crossing a single shared wall.
//! The two rooms are convex, static and free of other layout panels.

mod fitted;

use super::{Barrier, Door, Room, Side, Size};
use crate::frames::interpolate_cm;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DoorTurn {
    pub tick: u64,
    pub position_cm: [i64; 3],
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DoorCourse {
    Direct,
    /// Elapsed tick measured from departure in the requested direction.
    Bend {
        tick: u64,
        position_cm: [i64; 3],
    },
    /// Two turns on opposite sides of the opening, ordered by elapsed tick.
    Through {
        enter: DoorTurn,
        exit: DoorTurn,
    },
    /// No supported visual course. The logical link remains available.
    Withheld(DoorLimit),
}

/// First reason a bent course cannot be shown.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DoorLimit {
    NoInteriorTick,
    NoCorridorTick,
    Clearance,
    NoInteriorCentimetre,
    Lintel,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DoorPath {
    wall: u64,
    axis: usize,
    plane: i64,
    span: [i64; 2],
    top: i64,
    clearance: Size,
    from: [i64; 3],
    to: [i64; 3],
    ticks: u64,
    course: DoorCourse,
}

impl DoorPath {
    pub(super) fn build(side: Side, door: &Door, a: &Room, b: &Room, panels: &[Barrier]) -> Self {
        let (from, to) = (a.position_cm, b.position_cm);
        let ticks = door.ticks;
        let axis = side.axis;
        let along = 1 - axis;
        let [lo, hi] = door.span_cm;
        let clearance = Size::new(
            lo.abs_diff(hi).min(a.clear_width()).min(b.clear_width()),
            door.top_cm.abs_diff(panels[0].min_cm[2]),
        )
        .expect("checked rooms and opening");
        let path = |course| Self {
            wall: door.wall,
            axis,
            plane: side.plane,
            span: door.span_cm,
            top: door.top_cm,
            clearance,
            from,
            to,
            ticks,
            course,
        };
        // A chord between two projections in the open rectangle stays
        // inside it even when the interpolated points round to centimetres.
        let inside = |p: [i64; 3]| lo < p[along] && p[along] < hi && p[2] < door.top_cm;
        // Otherwise guard the exact chord against rounding on every
        // axis. A single tick has only the two exact endpoints.
        let guard = i128::from(ticks > 1);
        if (inside(from) && inside(to)) || !panels.iter().any(|b| b.intersects(from, to, guard)) {
            return path(DoorCourse::Direct);
        }
        if ticks < 2 {
            return path(DoorCourse::Withheld(DoorLimit::NoInteriorTick));
        }
        if lo.abs_diff(hi) < 2 {
            return path(DoorCourse::Withheld(DoorLimit::NoInteriorCentimetre));
        }
        if from[2].max(to[2]) >= door.top_cm {
            return path(DoorCourse::Withheld(DoorLimit::Lintel));
        }
        // Work from the lower-coordinate room in both directions. The
        // signed midpoint must also work across zero and at i64 limits.
        let middle = (i128::from(lo) + i128::from(lo.abs_diff(hi) / 2)) as i64;
        let length = |p: [i64; 3]| u128::from(p[axis].abs_diff(side.plane).max(p[along].abs_diff(middle)));
        let first = length(from);
        let sum = first + length(to);
        // Each leg has positive length at most u64::MAX. Half their
        // sum fits alongside the product of two such values in u128.
        let tick = (((u128::from(ticks) * first + sum / 2) / sum) as u64).clamp(1, ticks - 1);
        let height = interpolate_cm(from, to, tick, ticks).expect("interior door tick")[2];
        path(DoorCourse::Bend { tick, position_cm: side.point(middle, height) })
    }

    pub(super) fn reverse(self) -> Self {
        let course = match self.course {
            DoorCourse::Bend { tick, position_cm } => DoorCourse::Bend { tick: self.ticks - tick, position_cm },
            DoorCourse::Through { enter, exit } => DoorCourse::Through {
                enter: DoorTurn { tick: self.ticks - exit.tick, ..exit },
                exit: DoorTurn { tick: self.ticks - enter.tick, ..enter },
            },
            other => other,
        };
        Self { from: self.to, to: self.from, course, ..self }
    }

    pub fn wall(&self) -> u64 {
        self.wall
    }

    pub fn course(&self) -> DoorCourse {
        self.course
    }

    /// Preserve these samples when the drawing and simulation clocks differ.
    pub fn is_turn(&self, elapsed: u64) -> bool {
        match self.course {
            DoorCourse::Bend { tick, .. } => elapsed == tick,
            DoorCourse::Through { enter, exit } => elapsed == enter.tick || elapsed == exit.tick,
            _ => false,
        }
    }

    /// For the author only. This includes a possible future position.
    pub fn report(&self, link: u64) -> String {
        let detail = match self.course {
            DoorCourse::Direct => "direct crossing".to_owned(),
            DoorCourse::Bend { tick, position_cm } => {
                format!("turn at {position_cm:?} cm on elapsed tick {tick} of {}", self.ticks)
            }
            DoorCourse::Through { enter, exit } => format!(
                "turns at {:?} and {:?} cm on elapsed ticks {} and {} of {}",
                enter.position_cm, exit.position_cm, enter.tick, exit.tick, self.ticks
            ),
            DoorCourse::Withheld(reason) => {
                let why = match reason {
                    DoorLimit::Clearance => "the standing load does not fit",
                    DoorLimit::NoCorridorTick => "two turns need at least three ticks",
                    DoorLimit::NoInteriorTick => "a turn needs at least two ticks",
                    DoorLimit::NoInteriorCentimetre => "no interior centimetre across the opening",
                    DoorLimit::Lintel => "an anchor is at or above the lintel",
                };
                format!("visual crossing withheld because {why}")
            }
        };
        format!("Door link {link} · wall {} · {detail}", self.wall)
    }

    /// The caller checks permission for the active crossing. An
    /// unsupported path never falls through to a straight segment.
    pub fn position_cm(&self, elapsed: u64) -> Option<[i64; 3]> {
        let (tick, portal) = match self.course {
            DoorCourse::Direct => return interpolate_cm(self.from, self.to, elapsed, self.ticks),
            DoorCourse::Bend { tick, position_cm } => (tick, position_cm),
            DoorCourse::Through { enter, exit } => {
                return if elapsed <= enter.tick {
                    interpolate_cm(self.from, enter.position_cm, elapsed, enter.tick)
                } else if elapsed <= exit.tick {
                    interpolate_cm(enter.position_cm, exit.position_cm, elapsed - enter.tick, exit.tick - enter.tick)
                } else {
                    interpolate_cm(exit.position_cm, self.to, elapsed - exit.tick, self.ticks - exit.tick)
                };
            }
            DoorCourse::Withheld(_) => return None,
        };
        if elapsed == tick {
            return Some(portal);
        }
        let (mut point, room) = if elapsed < tick {
            (interpolate_cm(self.from, portal, elapsed, tick)?, self.from)
        } else {
            (interpolate_cm(portal, self.to, elapsed - tick, self.ticks - tick)?, self.to)
        };
        // A long shallow approach can round onto a closed jamb before
        // the turn. Only the portal sample may touch the wall plane.
        let i = self.axis;
        if portal[i] == self.plane && point[i] == portal[i] {
            point[i] += if room[i] < portal[i] { -1 } else { 1 };
        }
        Some(point)
    }
}
