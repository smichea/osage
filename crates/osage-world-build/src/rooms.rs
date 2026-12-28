// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Single-storey rooms with closed wall panels and explicit static openings.
//! All coordinates are absolute centimetres in the blueprint's frame, Z up.

mod path;
pub mod standing;
pub use path::{DoorCourse, DoorLimit, DoorPath, DoorTurn};

use crate::{Anchor, Link, Size, sight::Barrier};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Layout {
    /// Include swept door courses in authoritative travel admission.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub separate_travellers: bool,
    /// Opt in to stable standing places with clear aisles. Affects only
    /// the drawn courses. Reachable residents need declared sizes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub standing_gap_cm: Option<std::num::NonZeroU64>,
    pub floor_cm: i64,
    pub ceiling_cm: i64,
    pub rooms: Vec<Room>,
    #[serde(default)]
    pub doors: Vec<Door>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Room {
    /// Also the interior anchor ID.
    pub id: u64,
    pub min_cm: [i64; 2],
    pub max_cm: [i64; 2],
    pub position_cm: [i64; 3],
    /// Barrier IDs at x min, x max, y min and y max. Neighbours share an ID.
    pub walls: [u64; 4],
    /// Supports the anchor and a closed wall on every side.
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Door {
    /// Both directions consume this same capacity for the entire crossing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passage: Option<crate::PassageLimit>,
    /// One shared wall per opening, at most one opening per wall.
    pub wall: u64,
    /// Absolute coordinates along Y for a constant-X wall, otherwise X.
    pub span_cm: [i64; 2],
    pub top_cm: i64,
    /// Barrier IDs for the high-coordinate side and lintel.
    /// The low-coordinate side keeps the wall ID.
    pub fragments: [u64; 2],
    /// Directed link IDs, first toward increasing X or Y, then reverse.
    pub links: [u64; 2],
    pub ticks: u64,
    pub opens: u64,
    pub closes: u64,
    pub pass: Option<u64>,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Construction {
    pub anchors: Vec<Anchor>,
    pub links: Vec<Link>,
    pub barriers: Vec<Barrier>,
    /// Visible point paths keyed by directed link ID, including withheld paths.
    pub door_paths: BTreeMap<u64, DoorPath>,
}

#[derive(Clone, Copy, Eq, PartialEq)]
struct Side {
    axis: usize,
    plane: i64,
    span: [i64; 2],
}

impl Side {
    fn point(self, along: i64, z: i64) -> [i64; 3] {
        if self.axis == 0 { [self.plane, along, z] } else { [along, self.plane, z] }
    }
}

struct Wall<'a> {
    side: Side,
    // Owners on the lower and higher coordinate sides, respectively.
    owners: [Option<&'a Room>; 2],
}

fn active(evidence: &[u64], selected: &BTreeSet<u64>) -> bool {
    evidence.iter().all(|id| selected.contains(id))
}

fn canonical(mut evidence: Vec<u64>) -> Vec<u64> {
    evidence.sort_unstable();
    evidence.dedup();
    evidence
}

impl Room {
    fn clear_width(&self) -> u64 {
        // The smaller distance to opposite walls is at most
        // floor(u64::MAX / 2), even at extreme coordinates.
        let margin =
            |i: usize| self.position_cm[i].abs_diff(self.min_cm[i]).min(self.position_cm[i].abs_diff(self.max_cm[i]));
        2 * margin(0).min(margin(1))
    }
}

impl Layout {
    /// Check the entire layout, then emit the admitted geometry in ID order.
    /// The caller checks all evidence IDs against the complete catalogue.
    /// Append the results to a blueprint and barrier list before authority
    /// validation. Keep room anchors fixed for the lifetime of the layout.
    pub fn construct(&self, active_ids: &BTreeSet<u64>) -> Result<Construction, String> {
        let walls = self.walls()?;
        let doors = self.openings(&walls)?;
        let mut result = Construction::default();
        for room in &self.rooms {
            if active(&room.evidence, active_ids) {
                result.anchors.push(Anchor {
                    clearance: Size::new(room.clear_width(), self.ceiling_cm.abs_diff(self.floor_cm)),
                    id: room.id,
                    position_cm: room.position_cm,
                    evidence: canonical(room.evidence.clone()),
                });
            }
        }
        for (id, wall) in walls {
            let owners = wall.owners.map(|r| r.filter(|r| active(&r.evidence, active_ids)));
            let mut evidence: Vec<_> = owners.iter().flatten().flat_map(|r| r.evidence.iter().copied()).collect();
            if evidence.is_empty() {
                continue;
            }
            let [start, end] = wall.side.span;
            let door = doors.get(&id).filter(|d| active(&d.evidence, active_ids));
            let (Some(door), [Some(a), Some(b)]) = (door, owners) else {
                result.barriers.push(Barrier {
                    id,
                    min_cm: wall.side.point(start, self.floor_cm),
                    max_cm: wall.side.point(end, self.ceiling_cm),
                    evidence: canonical(evidence),
                });
                continue;
            };
            evidence.extend(&door.evidence);
            let evidence = canonical(evidence);
            let [lo, hi] = door.span_cm;
            let start_panel = result.barriers.len();
            for (part, from, to, base) in [
                (id, start, lo, self.floor_cm),
                (door.fragments[0], hi, end, self.floor_cm),
                (door.fragments[1], lo, hi, door.top_cm),
            ] {
                result.barriers.push(Barrier {
                    id: part,
                    min_cm: wall.side.point(from, base),
                    max_cm: wall.side.point(to, self.ceiling_cm),
                    evidence: evidence.clone(),
                });
            }
            let path = DoorPath::build(wall.side, door, a, b, &result.barriers[start_panel..]);
            result.door_paths.insert(door.links[0], path);
            result.door_paths.insert(door.links[1], path.reverse());
            for (link, from, to) in [(door.links[0], a.id, b.id), (door.links[1], b.id, a.id)] {
                result.links.push(Link {
                    clearance: Size::new(hi.abs_diff(lo), door.top_cm.abs_diff(self.floor_cm)),
                    id: link,
                    from,
                    to,
                    ticks: door.ticks,
                    opens: door.opens,
                    closes: door.closes,
                    openings: None,
                    passage: door.passage,
                    pass: door.pass,
                    evidence: evidence.clone(),
                });
            }
        }
        result.anchors.sort_unstable_by_key(|a| a.id);
        result.links.sort_unstable_by_key(|l| l.id);
        result.barriers.sort_unstable_by_key(|b| b.id);
        Ok(result)
    }

    fn walls(&self) -> Result<BTreeMap<u64, Wall<'_>>, String> {
        if self.rooms.is_empty() || self.floor_cm >= self.ceiling_cm {
            return Err("a layout requires rooms and a floor below its ceiling".into());
        }
        let mut rooms = BTreeMap::new();
        for room in &self.rooms {
            if rooms.insert(room.id, room).is_some() {
                return Err(format!("duplicate room {}", room.id));
            }
        }
        let mut walls = BTreeMap::new();
        for (&id, &room) in &rooms {
            if room.evidence.is_empty() {
                return Err(format!("room {id} needs evidence"));
            }
            if !(self.floor_cm < room.position_cm[2] && room.position_cm[2] < self.ceiling_cm)
                || (0..2).any(|i| room.position_cm[i] <= room.min_cm[i] || room.position_cm[i] >= room.max_cm[i])
            {
                return Err(format!("room {id} needs an anchor strictly inside its bounds"));
            }
            for other in rooms.range(..id).map(|(_, r)| *r) {
                if (0..2).all(|i| other.min_cm[i] < room.max_cm[i] && room.min_cm[i] < other.max_cm[i]) {
                    return Err(format!("rooms {} and {id} overlap", other.id));
                }
            }
            for (index, &wall_id) in room.walls.iter().enumerate() {
                let axis = index / 2;
                let tangent = 1 - axis;
                let lower = index % 2 == 0;
                let side = Side {
                    axis,
                    plane: if lower { room.min_cm[axis] } else { room.max_cm[axis] },
                    span: [room.min_cm[tangent], room.max_cm[tangent]],
                };
                let wall = walls.entry(wall_id).or_insert(Wall { side, owners: [None, None] });
                if wall.side != side || wall.owners[usize::from(lower)].replace(room).is_some() {
                    return Err(format!("wall {wall_id} has incompatible sides"));
                }
            }
        }
        // Different IDs may meet at a corner, never along a positive length.
        for (&id, wall) in &walls {
            let a = wall.side;
            for (&other, prior) in walls.range(..id) {
                let b = prior.side;
                if a.axis == b.axis && a.plane == b.plane && a.span[0] < b.span[1] && b.span[0] < a.span[1] {
                    return Err(format!("walls {other} and {id} overlap, use a single full shared side"));
                }
            }
        }
        Ok(walls)
    }

    fn openings(&self, walls: &BTreeMap<u64, Wall<'_>>) -> Result<BTreeMap<u64, &Door>, String> {
        let mut doors = BTreeMap::new();
        let mut barrier_ids: BTreeSet<_> = walls.keys().copied().collect();
        let mut link_ids = BTreeSet::new();
        for door in &self.doors {
            let id = door.wall;
            if doors.insert(id, door).is_some() {
                return Err(format!("multiple openings on wall {id}"));
            }
            let wall = walls.get(&id).ok_or_else(|| format!("unknown wall {id}"))?;
            if wall.owners.contains(&None) || door.evidence.is_empty() {
                return Err(format!("door on wall {id} requires two rooms and evidence"));
            }
            let [lo, hi] = door.span_cm;
            if !(wall.side.span[0] < lo
                && lo < hi
                && hi < wall.side.span[1]
                && self.floor_cm < door.top_cm
                && door.top_cm < self.ceiling_cm)
            {
                return Err(format!("opening must fit strictly inside wall {id}"));
            }
            if door.ticks == 0 || door.opens.checked_add(door.ticks).is_none_or(|t| t > door.closes) {
                return Err(format!("no complete crossing fits the schedule on wall {id}"));
            }
            for fragment in door.fragments {
                if !barrier_ids.insert(fragment) {
                    return Err(format!("duplicate barrier {fragment}"));
                }
            }
            for link in door.links {
                if !link_ids.insert(link) {
                    return Err(format!("duplicate link {link}"));
                }
            }
        }

        Ok(doors)
    }
}

#[cfg(test)]
mod tests;
