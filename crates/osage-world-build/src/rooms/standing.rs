// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Precomputed standing places and aisle routes for a selected plan.

mod course;
mod grid;

use super::{Layout, Room, active};
use crate::{Link, Space, traffic::aisle::Plan};
pub use course::{Course, Omission};
pub use grid::{Grid, Place};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

type Point = [i64; 3];

/// Author-side geometry for a fixed population. Includes possible future
/// arrivals. Never publish this inventory as an actor's observations.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Standing {
    pub(crate) motion: Option<Arc<Plan>>,
    rooms: BTreeMap<u64, Grid>,
    courses: BTreeMap<(u64, u64), Course>,
}

impl Standing {
    /// True when swept door movements also constrain travel times.
    pub fn separates_travellers(&self) -> bool {
        self.motion.is_some()
    }

    /// Prepare shared conflict tables before opening the first traffic
    /// calendar. Safe to repeat on the same plan or a clone. Inspecting
    /// individual routes and validating a candidate need no tables.
    pub fn prepare_traffic(&self) {
        if let Some(plan) = &self.motion {
            plan.prepare();
        }
    }

    pub fn rooms(&self) -> &BTreeMap<u64, Grid> {
        &self.rooms
    }

    /// Indexed by actor and directed door link, including omissions.
    pub fn courses(&self) -> &BTreeMap<(u64, u64), Course> {
        &self.courses
    }

    pub fn place(&self, actor: u64, room: u64) -> Option<Point> {
        Some(self.rooms.get(&room)?.places.get(&actor)?.position_cm)
    }

    pub fn reports(&self) -> Vec<String> {
        let mut lines = Vec::new();
        if self.separates_travellers() {
            lines.push("Separate travellers · check all admitted door courses for simultaneous movement".into());
        }
        for (room, grid) in &self.rooms {
            lines.push(format!(
                "Room {room} · standing {}/{} · pitch {} cm with aisles",
                grid.places.len(),
                grid.capacity,
                grid.pitch
            ));
        }
        let mut groups = BTreeMap::<_, Vec<_>>::new();
        for (&(actor, link), course) in &self.courses {
            groups.entry((link, course.legs())).or_default().push(actor);
        }
        for ((link, kind), actors) in groups {
            let note = match kind {
                Ok(n) => format!("{n} legs"),
                Err(Omission::Lintel) => "withheld at lintel".into(),
                Err(Omission::NoInteriorCentimetre) => "withheld without an interior centimetre".into(),
                Err(Omission::NeedsTicks(n)) => format!("withheld, needs {n} ticks"),
                Err(Omission::DurationOverflow) => "withheld, duration exceeds clock".into(),
            };
            lines.push(format!("Aisle link {link} · {note} · actors {actors:?}"));
        }
        lines
    }
}

impl Layout {
    /// Use the same evidence as construct and the populated, scheduled
    /// space. Reachability ignores competition for bookings. Waiting can
    /// never enable an edge that the earliest arrival could not use.
    pub fn standing(&self, active_ids: &BTreeSet<u64>, space: &Space) -> Result<Standing, String> {
        if space.people().values().any(|p| p.door_speed_cm_s.is_some()) {
            return Err("keep the standing plan returned by populate_rooms for door_speed_cm_s".into());
        }
        self.reserve(active_ids, space, &BTreeMap::new(), 0)
    }

    pub(crate) fn paced(
        &self,
        ids: &BTreeSet<u64>,
        space: &mut Space,
        starts: &BTreeMap<u64, BTreeSet<u64>>,
        hz: u32,
    ) -> Result<Standing, String> {
        if self.standing_gap_cm.is_none() || hz == 0 {
            return Err("door_speed_cm_s requires standing_gap_cm and positive ticks_per_second".into());
        }
        let plan = self.reserve(ids, space, starts, hz)?;
        space.paced_doors.extend(self.doors.iter().flat_map(|door| door.links));
        for (&(actor, link), course) in plan.courses() {
            if space.people()[&actor].door_speed_cm_s.is_some() {
                let ticks = course.ticks().map_err(|why| {
                    format!("door_speed_cm_s requires a drawable course for actor {actor} on link {link} ({why:?})")
                })?;
                space.door_ticks.insert((actor, link), ticks);
            }
        }
        Ok(plan)
    }

    fn reserve(
        &self,
        active_ids: &BTreeSet<u64>,
        space: &Space,
        starts: &BTreeMap<u64, BTreeSet<u64>>,
        hz: u32,
    ) -> Result<Standing, String> {
        let mut plan = Standing::default();
        let Some(gap) = self.standing_gap_cm else {
            if self.separate_travellers {
                return Err("separate_travellers requires standing_gap_cm".into());
            }
            return Ok(plan);
        };
        let walls = self.walls()?;
        let doors = self.openings(&walls)?;
        let mut occupants: BTreeMap<_, _> = self
            .rooms
            .iter()
            .filter(|r| active(&r.evidence, active_ids))
            .map(|r| (r.id, (r, BTreeMap::new())))
            .collect();
        let mut feasible = BTreeSet::new();
        for (&actor, person) in space.people() {
            let others = starts.get(&actor).into_iter().flatten().copied().filter(|&at| at != person.at);
            for start in std::iter::once(person.at).chain(others) {
                let arrivals = space.arrival_times(
                    person,
                    start,
                    person.enters..person.leaves,
                    None,
                    Link::next_crossing,
                    |link, _, _| {
                        feasible.insert((link.id, actor));
                    },
                );
                for at in arrivals.keys() {
                    if let Some((_, widths)) = occupants.get_mut(at) {
                        let size = person
                            .size
                            .ok_or_else(|| format!("actor {actor} can reach room {at} and needs a standing size"))?;
                        widths.insert(actor, size.width_cm.get());
                    }
                }
            }
        }
        for (id, (room, widths)) in occupants {
            if !widths.is_empty() {
                plan.rooms.insert(id, Grid::build(room, &widths, gap.get())?);
            }
        }
        for (wall_id, door) in doors {
            let wall = &walls[&wall_id];
            let [Some(a), Some(b)] = wall.owners else { unreachable!("validated opening") };
            let (Some(left), Some(right)) = (plan.rooms.get(&a.id), plan.rooms.get(&b.id)) else { continue };
            if !active(&door.evidence, active_ids) {
                continue;
            }
            let [forward, back] = door.links;
            for &actor in left.places.keys() {
                let show = feasible.contains(&(forward, actor));
                let reverse = feasible.contains(&(back, actor));
                if !show && !reverse {
                    continue;
                }
                if !right.places.contains_key(&actor) {
                    return Err(format!("inconsistent standing plan at wall {wall_id}"));
                }
                let pace = space.people()[&actor].door_speed_cm_s.map(|speed| (speed, hz));
                let course = Course::build(door, wall.side, left, right, actor, pace);
                if reverse {
                    plan.courses.insert((actor, back), course.reverse());
                }
                if show {
                    plan.courses.insert((actor, forward), course);
                }
            }
        }
        if self.separate_travellers {
            plan.motion = Some(Arc::new(Plan::build(&plan, space)?));
        }
        Ok(plan)
    }
}
