// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Horizontal square against square. A single tick is a closed continuous
//! segment in relative space, even when both endpoint snapshots are clear.

mod masks;
mod windows;
use crate::rooms::standing::{Course, Omission};
pub(super) use masks::Masks;
pub(super) use windows::Windows;

type Point = [i64; 2];

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Trace {
    pub id: usize,
    width: u64,
    spans: Vec<Span>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Span {
    start: u64,
    end: u64,
    a: Point,
    b: Point,
}

/// A candidate starting at 'depart' is blocked through 'until - 1'.
#[derive(Debug)]
pub(super) struct Hit {
    pub at: u64,
    pub until: u64,
    pub conservative: bool,
}

impl Trace {
    pub fn build(course: &Course, width: u64, id: usize) -> Result<Self, Omission> {
        let ticks = course.turn_ticks()?;
        let point = |t| {
            let [x, y, _] = course.sample(t).expect("tick inside leg").0;
            [x, y]
        };
        let mut spans = Vec::new();
        let mut a = point(0);
        let mut start = 0;
        for stop in ticks.into_iter().skip(1) {
            // Fixed rule across tiers. Endpoints bound every rounded point
            // in a straight leg because each component is monotone.
            let duration = stop - start;
            let n = duration.min(64);
            for k in 0..n {
                let end = start + duration / n + u64::from(k < duration % n);
                let b = point(end);
                spans.push(Span { start, end, a, b });
                a = b;
                start = end;
            }
        }
        Ok(Self { id, width, spans })
    }

    pub fn duration(&self) -> u64 {
        self.spans.last().unwrap().end
    }

    /// Merge the two time partitions. An overlap of [d+i,d+j)
    /// with [s,e) lasts until d=e-i. For a pair of unit spans the
    /// only conflicting integer departure for that pair is d itself.
    pub fn hit(&self, depart: u64, other: &Self, held: u64) -> Option<Hit> {
        let width = i128::from(self.width) + i128::from(other.width);
        let mut left = self.spans.partition_point(|a| depart + a.end <= held);
        let mut right = other.spans.partition_point(|b| held + b.end <= depart);
        while let (Some(a), Some(b)) = (self.spans.get(left), other.spans.get(right)) {
            let end_a = depart + a.end;
            let end_b = held + b.end;
            let conservative = a.end - a.start > 1 || b.end - b.start > 1;
            let contact = if conservative {
                (0..2).all(|axis| {
                    let min = a.a[axis].min(a.b[axis]).max(b.a[axis].min(b.b[axis]));
                    let max = a.a[axis].max(a.b[axis]).min(b.a[axis].max(b.b[axis]));
                    2 * (i128::from(min) - i128::from(max)) <= width
                })
            } else {
                touches(a.a, a.b, b.a, b.b, width)
            };
            if contact {
                return Some(Hit { at: (depart + a.start).max(held + b.start), until: end_b - a.start, conservative });
            }
            left += usize::from(end_a <= end_b);
            right += usize::from(end_b <= end_a);
        }
        None
    }
}

// Double the relative coordinates to retain odd half-widths. Time
// numerators and denominators can then take up to 66 bits each.
fn touches(a: Point, b: Point, c: Point, d: Point, width: i128) -> bool {
    let slab = |i: usize| {
        let mut x = 2 * (i128::from(a[i]) - i128::from(c[i]));
        let mut y = 2 * (i128::from(b[i]) - i128::from(d[i]));
        if x > y {
            (x, y) = (-x, -y);
        }
        if x > width || y < -width {
            return None;
        }
        if x == y {
            return Some((0, 1, 1));
        }
        Some(((-width - x).max(0) as u128, (width.min(y) - x) as u128, (y - x) as u128))
    };
    let Some((a, b, n)) = slab(0) else { return false };
    let Some((c, d, m)) = slab(1) else { return false };
    le(a, n, d, m) && le(c, m, b, n)
}

fn le(mut a: u128, mut b: u128, mut c: u128, mut d: u128) -> bool {
    if let (Some(x), Some(y)) = (a.checked_mul(d), c.checked_mul(b)) {
        return x <= y;
    }
    // Compare integer parts. If both fractions have a remainder,
    // take reciprocals and swap sides to preserve the inequality.
    loop {
        if a / b != c / d {
            return a / b < c / d;
        }
        let (r, s) = (a % b, c % d);
        if r == 0 || s == 0 {
            return r == 0;
        }
        (a, b, c, d) = (d, s, b, r);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_even_for_a_grazing_crossing_of_the_full_coordinate_range() {
        let (lo, hi) = (i64::MIN, i64::MAX);
        assert!(touches([lo, lo], [hi, hi], [hi, hi], [lo, lo], 2));
        // At the closest approach to these offset diagonals, the
        // separation on both axes is half the signed offset.
        for offset in 0..=7 {
            let a = [lo, lo];
            let b = [hi - offset, hi - offset];
            let c = [hi - offset, hi];
            let d = [lo, lo + offset];
            for width in 2..=6 {
                assert_eq!(touches(a, b, c, d, width), i128::from(offset) <= width);
                assert_eq!(touches(d, c, b, a, width), i128::from(offset) <= width);
            }
        }
        let m = 1_u128 << 66;
        assert!(le(m - 2, m - 1, m - 1, m));
        assert!(!le(m - 1, m, m - 2, m - 1));
        assert!(le(m - 2, m, (m - 2) / 2, m / 2));
    }

    #[test]
    fn every_offset_matches_the_direct_sweep_including_duplicate_movements() {
        let mut cases = Vec::new();
        for n in [1, 2, 5, 12, 31, 32] {
            for y in [-7, -2, 0, 9] {
                let mut a = [y, 1];
                let spans = (0..n)
                    .map(|k| {
                        let b = if k % 2 == 0 { [3, -7] } else { [y + 2, 9] };
                        let span = Span { start: k, end: k + 1, a, b };
                        a = b;
                        span
                    })
                    .collect();
                cases.push(Trace { id: cases.len(), spans, width: 1 + n % 5 });
            }
        }
        let masks = Masks::build(cases.iter());
        for a in &cases {
            for b in &cases {
                for bit in 0..63 {
                    let actual = masks.row(a.id).unwrap()[b.id] & (1 << bit) != 0;
                    let paired = a.hit(bit, b, 31).is_some();
                    assert_eq!(actual, paired);
                }
            }
        }
        let large = Trace { id: 0, spans: vec![Span { start: 0, end: u64::MAX, a: [0, 0], b: [2, 2] }], width: 1 };
        assert!(Masks::build([&large].into_iter()).row(0).is_none());
        let overlap = large.hit(0, &large, 0).unwrap();
        assert!(overlap.conservative);
        assert_eq!(overlap.until, u64::MAX);
    }
}
