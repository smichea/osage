// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Dated local terrain for small, completely specified outdoor patches.
//! Coordinates increase east, north and up. Rows run from south to north.

use crate::{Anchor, Link, sight::Barrier};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::ops::RangeInclusive;

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Patch {
    pub frame: String,
    /// Southwest corner of cell [0, 0] in the named frame.
    pub origin_cm: [i64; 2],
    /// Columns and rows.
    pub size: [u32; 2],
    pub cell_cm: u64,
    pub eye_cm: u64,
    pub max_step_cm: u64,
    pub anchor_base: u64,
    pub link_base: u64,
    pub barrier_base: u64,
    /// Support for the grid, movement model and observation height.
    pub evidence: Vec<u64>,
    /// Multiple dated alternatives may share a cell address.
    pub cells: Vec<Cell>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Cell {
    pub at: [u32; 2],
    /// Absolute elevation of the closed column top.
    pub height_cm: i64,
    pub surface: Surface,
    pub evidence: Vec<u64>,
}

/// Each walkable cell charges its own cost on entry from any neighbour.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Surface {
    Land { ticks: u64 },
    Road { ticks: u64 },
    Water {},
    Rock {},
}

impl Surface {
    fn ticks(self) -> Option<u64> {
        match self {
            Self::Land { ticks } | Self::Road { ticks } => Some(ticks),
            Self::Water {} | Self::Rock {} => None,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reserved {
    pub anchors: RangeInclusive<u64>,
    pub links: RangeInclusive<u64>,
    pub barriers: RangeInclusive<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Construction {
    /// Selected cells in row order, including inaccessible terrain.
    pub cells: Vec<Cell>,
    pub anchors: Vec<Anchor>,
    pub links: Vec<Link>,
    pub barriers: Vec<Barrier>,
}

impl Patch {
    /// Small local drawings are intended for direct author inspection.
    pub fn report(&self) -> String {
        let [w, h] = self.size;
        let mut lines = vec![format!(
            "Terrain {w} × {h} · {} cm per cell · southwest {:?} · {}",
            self.cell_cm, self.origin_cm, self.frame
        )];
        for cell in &self.cells {
            lines.push(format!(
                "  Cell {:?} · {:?} at {} cm · assertions {:?}",
                cell.at, cell.surface, cell.height_cm, cell.evidence
            ));
        }
        lines.join("\n")
    }

    /// Check every reference against the complete catalogue before activation.
    pub fn references(&self) -> impl Iterator<Item = u64> + '_ {
        self.evidence.iter().chain(self.cells.iter().flat_map(|c| &c.evidence)).copied()
    }

    /// Slots remain reserved even for water and unavailable links. For cell
    /// i = y * width + x, use base + i for anchors and barriers. Links use
    /// link_base + 4*i + direction in east, north, west, south order.
    pub fn reserved(&self) -> Result<Reserved, String> {
        let count = u64::from(self.size[0]) * u64::from(self.size[1]);
        if count == 0 {
            return Err("terrain requires positive dimensions".into());
        }
        let range = |base: u64, len: u64| {
            base.checked_add(len - 1).map(|end| base..=end).ok_or_else(|| "terrain ID range overflow".to_string())
        };
        Ok(Reserved {
            anchors: range(self.anchor_base, count)?,
            barriers: range(self.barrier_base, count)?,
            links: range(self.link_base, count.checked_mul(4).ok_or("terrain link count overflow")?)?,
        })
    }

    /// Reject incomplete alternatives before allocating any geometry.
    fn select(&self, active: &BTreeSet<u64>) -> Result<Vec<Cell>, String> {
        let count = u64::from(self.size[0]) * u64::from(self.size[1]);
        if count > self.cells.len() as u64 {
            return Err("insufficient terrain samples for the declared extent".into());
        }
        if self.evidence.is_empty() || self.evidence.iter().any(|id| !active.contains(id)) {
            return Err("terrain requires active grid evidence".into());
        }
        let mut selected = BTreeMap::new();
        for cell in &self.cells {
            let at = cell.at;
            if at[0] >= self.size[0] || at[1] >= self.size[1] || cell.evidence.is_empty() {
                return Err(format!("invalid terrain address or missing evidence at {at:?}"));
            }
            if let Some(ticks) = cell.surface.ticks()
                && (ticks == 0 || cell.height_cm.checked_add_unsigned(self.eye_cm).is_none())
            {
                return Err(format!("invalid terrain cost or eye height at {at:?}"));
            }
            if cell.evidence.iter().all(|id| active.contains(id)) && selected.insert([at[1], at[0]], cell).is_some() {
                return Err(format!("ambiguous terrain at {at:?}"));
            }
        }
        if selected.len() as u64 != count {
            return Err("missing active terrain coverage".into());
        }
        Ok(selected
            .into_values()
            .map(|cell| {
                let mut cell = cell.clone();
                cell.evidence.extend(&self.evidence);
                cell.evidence.sort_unstable();
                cell.evidence.dedup();
                cell
            })
            .collect())
    }

    /// Build relief and four-way travel from the same selected cells.
    /// The caller reserves all ID ranges and keeps terrain anchors static.
    pub fn construct(&self, frame: &str, active: &BTreeSet<u64>, duration: u64) -> Result<Construction, String> {
        self.reserved()?;
        if self.frame.trim().is_empty() || frame != self.frame {
            return Err("terrain requires the blueprint frame".into());
        }
        if duration == 0 || self.eye_cm == 0 || self.cell_cm == 0 || !self.cell_cm.is_multiple_of(2) {
            return Err("terrain requires a positive horizon, eye height and even cell width".into());
        }
        for axis in 0..2 {
            let span = self.cell_cm.checked_mul(u64::from(self.size[axis])).ok_or("terrain extent overflow")?;
            self.origin_cm[axis].checked_add_unsigned(span).ok_or("terrain corner overflow")?;
        }
        let cells = self.select(active)?;
        let mut anchors = Vec::new();
        let mut barriers = Vec::new();
        let mut links = Vec::new();
        for (index, cell) in cells.iter().enumerate() {
            let i = index as u64;
            // Checked extent and positive step make all corners representable.
            let [x, y] = std::array::from_fn(|k| {
                self.origin_cm[k].checked_add_unsigned(u64::from(cell.at[k]) * self.cell_cm).unwrap()
            });
            let east = x.checked_add_unsigned(self.cell_cm).unwrap();
            let north = y.checked_add_unsigned(self.cell_cm).unwrap();
            barriers.push(Barrier {
                id: self.barrier_base + i,
                min_cm: [x, y, i64::MIN],
                max_cm: [east, north, cell.height_cm],
                evidence: cell.evidence.clone(),
            });
            if cell.surface.ticks().is_none() {
                continue;
            }
            let half = (self.cell_cm / 2) as i64;
            let anchor = self.anchor_base + i;
            anchors.push(Anchor {
                clearance: None,
                id: anchor,
                position_cm: [x + half, y + half, cell.height_cm.checked_add_unsigned(self.eye_cm).unwrap()],
                evidence: cell.evidence.clone(),
            });
            let [col, row] = cell.at;
            let width = u64::from(self.size[0]);
            let adjacent = [
                (col + 1 < self.size[0]).then_some(i + 1),
                (row + 1 < self.size[1]).then_some(i + width),
                i.checked_sub(1).filter(|_| col > 0),
                i.checked_sub(width),
            ];
            for (direction, to) in adjacent.into_iter().enumerate() {
                let Some(to) = to else { continue };
                let other = &cells[to as usize];
                let Some(ticks) = other.surface.ticks() else { continue };
                if cell.height_cm.abs_diff(other.height_cm) > self.max_step_cm {
                    continue;
                }
                let mut evidence = cell.evidence.clone();
                evidence.extend(&other.evidence);
                evidence.sort_unstable();
                evidence.dedup();
                links.push(Link {
                    clearance: None,
                    id: self.link_base + 4 * i + direction as u64,
                    from: anchor,
                    to: self.anchor_base + to,
                    ticks,
                    opens: 0,
                    closes: duration,
                    openings: None,
                    pass: None,
                    passage: None,
                    evidence,
                });
            }
        }
        Ok(Construction { cells, anchors, links, barriers })
    }
}

#[cfg(test)]
mod tests;
