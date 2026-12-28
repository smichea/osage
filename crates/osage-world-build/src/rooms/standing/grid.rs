// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Uniform reserved rows. Endpoints are always one step from an empty
//! aisle, and an empty perimeter connects each aisle to every door.

use super::{Point, Room};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Place {
    pub position_cm: Point,
    pub width_cm: u64,
    aisle_cm: i64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Grid {
    along: usize,
    first: [i64; 2],
    last: [i64; 2],
    pub(super) pitch: u64,
    pub(super) capacity: u128,
    pub(super) places: BTreeMap<u64, Place>,
}

impl Grid {
    pub fn places(&self) -> &BTreeMap<u64, Place> {
        &self.places
    }

    pub fn capacity(&self) -> u128 {
        self.capacity
    }

    pub fn pitch_cm(&self) -> u64 {
        self.pitch
    }

    pub(super) fn build(room: &Room, widths: &BTreeMap<u64, u64>, gap: u64) -> Result<Self, String> {
        let widest = widths.values().copied().max().expect("nonempty population");
        let pitch = widest.checked_add(gap).ok_or_else(|| format!("room {} standing pitch overflows", room.id))?;
        let inset = widest / 2 + 1;
        let extent = [0, 1].map(|i| room.min_cm[i].abs_diff(room.max_cm[i]));
        // Count centres, not centimetres. Pitch is at least two. Never
        // allocate the unused cells, even when coordinates span i64.
        let counts =
            extent.map(|span| span.checked_sub(inset).and_then(|v| v.checked_sub(inset)).map_or(0, |v| v / pitch + 1));
        let interior = counts.map(|n| n.saturating_sub(2));
        let rows = interior.map(|n| n - n / 3);
        let capacity = |i: usize| u128::from(interior[i]) * u128::from(rows[1 - i]);
        let along = usize::from(capacity(1) > capacity(0));
        let capacity = capacity(along);
        if capacity < widths.len() as u128 {
            return Err(format!(
                "room {} fits {capacity} standing places with aisles at {pitch} cm pitch, needs {}",
                room.id,
                widths.len()
            ));
        }
        let across = 1 - along;
        let first =
            [0, 1].map(|i| room.min_cm[i].checked_add_unsigned((extent[i] - (counts[i] - 1) * pitch) / 2).unwrap());
        let last = [0, 1].map(|i| first[i].checked_add_unsigned((counts[i] - 1) * pitch).unwrap());
        let columns = interior[along];
        let count = widths.len() as u64;
        let row_start = (rows[across] - count.div_ceil(columns)) / 2;
        let mut places = BTreeMap::new();
        for (index, (&actor, &width_cm)) in widths.iter().enumerate() {
            let i = index as u64;
            let remaining = count - i / columns * columns;
            let column = 1 + (columns - remaining.min(columns)) / 2 + i % columns;
            let line = row_start + i / columns;
            // Put rows in pairs, with an empty lane at 0, 3, 6, ...
            let row = 1 + line + line / 2;
            let aisle = if line.is_multiple_of(2) { row - 1 } else { row + 1 };
            let mut p = room.position_cm;
            p[along] = first[along].checked_add_unsigned(column * pitch).unwrap();
            p[across] = first[across].checked_add_unsigned(row * pitch).unwrap();
            let aisle_cm = first[across].checked_add_unsigned(aisle * pitch).unwrap();
            places.insert(actor, Place { position_cm: p, width_cm, aisle_cm });
        }
        Ok(Self { along, first, last, pitch, capacity, places })
    }

    // Follow the local row to a clear perimeter, then to the opening.
    // The chosen edge is the shorter of the two when either can work.
    pub(in crate::rooms) fn approach(&self, actor: u64, axis: usize, high: bool, middle: i64) -> Vec<Point> {
        let place = self.places[&actor];
        let mut p = place.position_cm;
        let mut points = vec![p];
        let along = self.along;
        p[1 - along] = place.aisle_cm;
        points.push(p);
        let lane = if high { self.last[axis] } else { self.first[axis] };
        if axis != along {
            let distance = |x: i64| u128::from(x.abs_diff(p[along])) + u128::from(x.abs_diff(middle));
            p[along] = if distance(self.first[along]) <= distance(self.last[along]) {
                self.first[along]
            } else {
                self.last[along]
            };
            points.push(p);
        }
        p[axis] = lane;
        points.push(p);
        p[1 - axis] = middle;
        points.push(p);
        points.dedup();
        points
    }
}
