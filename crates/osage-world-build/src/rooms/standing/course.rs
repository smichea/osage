// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Shortcuts through an ordered list of safe aisle corners.

mod pace;

use super::{Grid, Point};
use crate::{
    frames::interpolate_cm,
    rooms::{Door, DoorTurn, Side},
    sight::intersects_box,
};
use std::num::NonZeroU32;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Omission {
    Lintel,
    NoInteriorCentimetre,
    NeedsTicks(u64),
    DurationOverflow,
}

/// Opposing directions share the same timed knots and rounding.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Course {
    knots: Result<Arc<[DoorTurn]>, Omission>,
    reverse: bool,
}

impl Course {
    pub fn legs(&self) -> Result<usize, Omission> {
        self.knots.as_ref().map(|v| v.len() - 1).map_err(|why| *why)
    }

    /// Actual duration, including any extra time needed for this person's pace.
    pub fn ticks(&self) -> Result<u64, Omission> {
        self.knots.as_ref().map(|v| v.last().unwrap().tick).map_err(|why| *why)
    }

    pub(crate) fn turn_ticks(&self) -> Result<Vec<u64>, Omission> {
        let knots = self.knots.as_ref().map_err(|why| *why)?;
        let duration = knots.last().unwrap().tick;
        Ok(if self.reverse {
            knots.iter().rev().map(|k| duration - k.tick).collect()
        } else {
            knots.iter().map(|k| k.tick).collect()
        })
    }

    /// Return position and whether a regional track must preserve this
    /// turn. Departure may join two successive journeys at the same tick.
    pub fn sample(&self, elapsed: u64) -> Option<(Point, bool)> {
        let v = self.knots.as_ref().ok()?;
        let duration = v.last()?.tick;
        let t = if self.reverse { duration.checked_sub(elapsed)? } else { elapsed };
        let i = v.partition_point(|p| p.tick < t);
        let b = v.get(i)?;
        if b.tick == t {
            return Some((b.position_cm, true));
        }
        let a = v[i - 1];
        Some((interpolate_cm(a.position_cm, b.position_cm, t - a.tick, b.tick - a.tick)?, false))
    }

    pub(super) fn reverse(&self) -> Self {
        Self { knots: self.knots.clone(), reverse: !self.reverse }
    }

    pub(super) fn build(
        door: &Door,
        side: Side,
        a: &Grid,
        b: &Grid,
        actor: u64,
        pace: Option<(NonZeroU32, u32)>,
    ) -> Self {
        let route = Route { actor, door, side, a, b };
        Self { knots: route.fit(pace), reverse: false }
    }
}

struct Route<'a> {
    actor: u64,
    door: &'a Door,
    side: Side,
    a: &'a Grid,
    b: &'a Grid,
}

impl Route<'_> {
    fn fit(&self, pace: Option<(NonZeroU32, u32)>) -> Result<Arc<[DoorTurn]>, Omission> {
        let (a, b) = (self.a.places[&self.actor], self.b.places[&self.actor]);
        if a.position_cm[2].max(b.position_cm[2]) >= self.door.top_cm {
            return Err(Omission::Lintel);
        }
        let [lo, hi] = self.door.span_cm;
        let half = lo.abs_diff(hi) / 2;
        if half <= a.width_cm / 2 {
            return Err(Omission::NoInteriorCentimetre);
        }
        let mid = lo.checked_add_unsigned(half).unwrap();
        let mut points = self.a.approach(self.actor, self.side.axis, true, mid);
        points.extend(self.b.approach(self.actor, self.side.axis, false, mid).into_iter().rev());
        let points = smooth(&points, |p, q| self.clear(p, q, a.width_cm));
        timed(&points, self.door.ticks, pace)
    }

    // Only the shared wall is internal to the convex rectangle. The
    // normal clearance of both perimeter lanes protects every other side.
    fn clear(&self, p: Point, q: Point, width: u64) -> bool {
        let i = self.side.axis;
        let j = 1 - i;
        let plane = self.side.plane;
        let [lo, hi] = self.door.span_cm;
        let (a, b) = ([p[i], p[j]], [q[i], q[j]]);
        // Axis-aligned legs stay on the segment after rounding. For a
        // diagonal reserve another half centimetre per axis, rounding up.
        let guard = i128::from(a[0] != b[0] && a[1] != b[1]);
        let pad = i128::from(width) / 2 + guard;
        if intersects_box([plane, i64::MIN], [plane, lo], a, b, pad)
            || intersects_box([plane, hi], [plane, i64::MAX], a, b, pad)
        {
            return false;
        }
        let (min_x, max_x) = (a[0].min(b[0]), a[0].max(b[0]));
        let (min_y, max_y) = (a[1].min(b[1]), a[1].max(b[1]));
        self.a.places.iter().chain(&self.b.places).all(|(&id, other)| {
            if id == self.actor {
                return true;
            }
            let x = other.position_cm[i];
            let y = other.position_cm[j];
            let pad = (i128::from(width) + i128::from(other.width_cm)) / 2 + guard;
            if i128::from(x.abs_diff(x.clamp(min_x, max_x))) > pad
                || i128::from(y.abs_diff(y.clamp(min_y, max_y))) > pad
            {
                return true;
            }
            !intersects_box([x, y], [x, y], a, b, pad)
        })
    }
}

fn length(a: Point, b: Point) -> u64 {
    a[0].abs_diff(b[0]).max(a[1].abs_diff(b[1]))
}

// At most ten vertices. The original axis-aligned edges always exist.
// Break ties by accumulated Chebyshev length then earlier predecessor.
fn smooth(points: &[Point], clear: impl Fn(Point, Point) -> bool) -> Vec<Point> {
    let mut best = vec![(0u64, 0u128, 0usize)];
    for (j, &q) in points.iter().enumerate().skip(1) {
        let edge = (0..j)
            .filter_map(|i| {
                let p = points[i];
                let distance = length(p, q);
                if distance == 0 || !clear(p, q) {
                    return None;
                }
                Some((best[i].0 + 1, best[i].1 + u128::from(distance), i))
            })
            .min()
            .expect("unobstructed perimeter and aisles");
        best.push(edge);
    }
    let mut path = Vec::new();
    let mut i = points.len() - 1;
    while i != 0 {
        path.push(points[i]);
        i = best[i].2;
    }
    path.push(points[0]);
    path.reverse();
    path
}

// Reserve each leg's minimum. Apportion the rest by largest remainder.
// A single length fits u64, the sum of up to nine lengths fits u128.
fn timed(path: &[Point], base: u64, pace: Option<(NonZeroU32, u32)>) -> Result<Arc<[DoorTurn]>, Omission> {
    let lengths: Vec<_> = path.windows(2).map(|p| u128::from(length(p[0], p[1]))).collect();
    let total = lengths.iter().sum::<u128>();
    let mut spans = vec![1; lengths.len()];
    let legs = spans.len() as u64;
    let ticks = if let Some((speed, hz)) = pace {
        let mut required = 0u64;
        for (pair, span) in path.windows(2).zip(&mut spans) {
            *span = pace::minimum(pair[0], pair[1], speed, hz).ok_or(Omission::DurationOverflow)?;
            required = required.checked_add(*span).ok_or(Omission::DurationOverflow)?;
        }
        base.max(required)
    } else if base < legs {
        return Err(Omission::NeedsTicks(legs));
    } else {
        base
    };
    let spare = u128::from(ticks - spans.iter().sum::<u64>());
    for (span, l) in spans.iter_mut().zip(&lengths) {
        *span += (spare * l / total) as u64;
    }
    let mut order: Vec<_> = (0..spans.len()).collect();
    order.sort_by_key(|&i| std::cmp::Reverse(spare * lengths[i] % total));
    for i in order.into_iter().take((ticks - spans.iter().sum::<u64>()) as usize) {
        spans[i] += 1;
    }
    let mut knots = vec![DoorTurn { tick: 0, position_cm: path[0] }];
    let mut tick = 0;
    for (&span, &point) in spans.iter().zip(&path[1..]) {
        tick += span;
        let mut position_cm = point;
        position_cm[2] = interpolate_cm(path[0], *path.last().unwrap(), tick, ticks).unwrap()[2];
        knots.push(DoorTurn { tick, position_cm });
    }
    Ok(knots.into())
}
