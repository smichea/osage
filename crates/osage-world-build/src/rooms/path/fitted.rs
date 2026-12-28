// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Upright square in an axis-aligned doorway. The graph checks size
//! continuously. The drawing also needs whole centimetres and ticks.

use super::{DoorCourse, DoorLimit, DoorPath, DoorTurn, Size, interpolate_cm};
use crate::sight::intersects_box;

type Point = [i64; 3];

fn length(a: Point, b: Point) -> u128 {
    u128::from(a[0].abs_diff(b[0]).max(a[1].abs_diff(b[1])))
}

impl DoorPath {
    /// Fit this door to a visitor including any static load. This is a
    /// geometric query. It grants no right to enter or display the link.
    pub fn for_size(&self, size: Size) -> Self {
        self.fitted(size, true)
    }

    // Canonicalize before choosing the turns, *including* their rounded
    // heights. A half-centimetre tie always uses the same direction.
    pub(in crate::rooms) fn fitted(&self, size: Size, align: bool) -> Self {
        let backward = self.from[self.axis] > self.to[self.axis];
        let mut path = if backward { self.reverse() } else { *self };
        path.course = path.fit(size);
        if align {
            path.course = path.earlier_alignment(size);
        }
        if backward { path.reverse() } else { path }
    }

    // One extra step along the normal at each turn. If the crossing
    // spans d centimetres in m steps, g = ceil(d/m) ensures
    // (d + k*g)/(m + k) <= g, even after rounding, for k = 1 or 2.
    // The sample beside a turn stays on the same side of the jambs,
    // so the chord omitting just that turn also stays clear.
    fn earlier_alignment(&self, size: Size) -> DoorCourse {
        let i = self.axis;
        let shift = |mut p: Point, anchor: Point, g: u64| {
            if p[i].abs_diff(anchor[i]) < g {
                return None;
            }
            p[i] = if anchor[i] < self.plane { p[i].checked_sub_unsigned(g)? } else { p[i].checked_add_unsigned(g)? };
            Some(p)
        };
        match self.course {
            DoorCourse::Through { enter, exit } if enter.tick > 1 && exit.tick < self.ticks - 1 => {
                let (p, q) = (enter.position_cm, exit.position_cm);
                let g = p[i].abs_diff(q[i]).div_ceil(exit.tick - enter.tick);
                let (Some(a), Some(b)) = (shift(p, self.from, g), shift(q, self.to, g)) else { return self.course };
                DoorCourse::Through { enter: self.turn(a, enter.tick - 1), exit: self.turn(b, exit.tick + 1) }
            }
            DoorCourse::Bend { tick, position_cm: p } if self.ticks > 2 => {
                let near = p[i] < self.plane;
                let (start, end, steps, at) = if near && tick > 1 {
                    (self.from, self.to, self.ticks - tick, tick - 1)
                } else if !near && tick < self.ticks - 1 {
                    (self.to, self.from, tick, tick + 1)
                } else {
                    return self.course;
                };
                // Only extend a leg wholly inside the clear strip.
                let y = end[1 - i];
                let [lo, hi] = self.span;
                let half = size.width_cm.get() / 2;
                if y <= lo || y >= hi || y.abs_diff(lo) <= half || y.abs_diff(hi) <= half {
                    return self.course;
                }
                let g = p[i].abs_diff(end[i]).div_ceil(steps);
                let Some(v) = shift(p, start, g) else {
                    return self.course;
                };
                DoorCourse::Bend { tick: at, position_cm: self.turn(v, at).position_cm }
            }
            _ => self.course,
        }
    }

    fn fit(&self, size: Size) -> DoorCourse {
        use DoorCourse::{Direct, Withheld};
        if !size.fits(self.clearance) {
            return Withheld(DoorLimit::Clearance);
        }
        // The visual reference height is independent of the declared
        // standing height. Never put this point through a lintel either.
        let (a, b) = (self.from, self.to);
        if a[2].max(b[2]) >= self.top {
            return Withheld(DoorLimit::Lintel);
        }
        let i = self.axis;
        let j = 1 - i;
        let [lo, hi] = self.span;
        let width = size.width_cm.get();
        let inset = width / 2 + 1;
        // Room clearance guarantees these two offsets are within
        // the anchors. Width < span implies inset <= span.
        let left = self.plane.checked_sub_unsigned(inset).unwrap();
        let right = self.plane.checked_add_unsigned(inset).unwrap();
        let low = lo.checked_add_unsigned(inset).unwrap();
        let high = hi.checked_sub_unsigned(inset).unwrap();
        let inside = |p: Point| (low..=high).contains(&p[j]);
        let plane = self.plane;
        // Adjacent rounded samples deviate from the ideal chord by
        // at most 1/2 cm per axis. The endpoints of one step are exact.
        let guard = i128::from(if self.ticks == 1 { width.div_ceil(2) } else { inset });
        let clear = |p: Point, q: Point| {
            if (p[i] <= left && q[i] <= left) || (p[i] >= right && q[i] >= right) || (inside(p) && inside(q)) {
                return true;
            }
            let (p, q) = ([p[i], p[j]], [q[i], q[j]]);
            !intersects_box([plane, i64::MIN], [plane, lo], p, q, guard)
                && !intersects_box([plane, hi], [plane, i64::MAX], p, q, guard)
        };
        if clear(a, b) {
            return Direct;
        }
        if self.ticks < 2 {
            return Withheld(DoorLimit::NoInteriorTick);
        }
        if low > high {
            return Withheld(DoorLimit::NoInteriorCentimetre);
        }

        // Join the inset room edges across a clear strip. Each of the
        // three pieces lies in a rectangle, even after rounding.
        let corner = |mut p: Point, x| {
            p[i] = x;
            p[j] = p[j].clamp(low, high);
            p
        };
        let enter = corner(a, left);
        let exit = corner(b, right);
        if clear(enter, b) {
            return self.bend(enter);
        }
        if clear(a, exit) {
            return self.bend(exit);
        }
        if self.ticks == 2 {
            // With a single intermediate instant, there can still be
            // room for an oblique approach to the centre.
            let mut centre = enter;
            centre[i] = plane;
            centre[j] = lo.checked_add_unsigned(lo.abs_diff(hi) / 2).unwrap();
            return if clear(a, centre) && clear(centre, b) {
                self.bend(centre)
            } else {
                Withheld(DoorLimit::NoCorridorTick)
            };
        }

        let first = length(a, enter);
        let last = length(exit, b);
        let total = first + length(enter, exit) + last;
        let t1 = self.share(first, total).clamp(1, self.ticks - 2);
        let t2 = self.ticks - self.share(last, total).clamp(1, self.ticks - t1 - 1);
        DoorCourse::Through { enter: self.turn(enter, t1), exit: self.turn(exit, t2) }
    }

    fn turn(&self, mut position_cm: Point, tick: u64) -> DoorTurn {
        position_cm[2] = interpolate_cm(self.from, self.to, tick, self.ticks).unwrap()[2];
        DoorTurn { tick, position_cm }
    }

    fn bend(&self, p: Point) -> DoorCourse {
        let first = length(self.from, p);
        let tick = self.share(first, first + length(p, self.to)).clamp(1, self.ticks - 1);
        DoorCourse::Bend { tick, position_cm: self.turn(p, tick).position_cm }
    }

    fn share(&self, part: u128, total: u128) -> u64 {
        // Use the first and last lengths separately. A single length
        // is at most u64::MAX. Half of three such lengths fits alongside
        // the product even when the duration is also u64::MAX.
        ((part * u128::from(self.ticks) + total / 2) / total) as u64
    }
}
