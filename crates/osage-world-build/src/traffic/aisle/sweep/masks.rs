// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Compile the incompatible starting offsets of short directed courses.
//! Limited to eight MiB of masks and 12,288 movement occurrences.

use super::{Point, Trace, touches};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(in crate::traffic) struct Masks {
    size: usize,
    bits: Vec<u64>,
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
struct Movement {
    a: Point,
    b: Point,
    width: u64,
}

impl Movement {
    fn min(&self, i: usize) -> i128 {
        2 * i128::from(self.a[i].min(self.b[i])) - i128::from(self.width)
    }
    fn max(&self, i: usize) -> i128 {
        2 * i128::from(self.a[i].max(self.b[i])) + i128::from(self.width)
    }
}

impl Masks {
    pub fn build<'a>(traces: impl ExactSizeIterator<Item = &'a Trace>) -> Self {
        let n = traces.len();
        if n > 1024 {
            return Self::default();
        }
        let mut groups = BTreeMap::<_, Vec<_>>::new();
        let mut count = 0;
        for t in traces {
            count += t.spans.len();
            if t.duration() > 32 || count > 12288 {
                return Self::default();
            }
            for span in &t.spans {
                let key = Movement { a: span.a, b: span.b, width: t.width };
                groups.entry(key).or_default().push((t.id, span.start));
            }
        }
        let mut intervals: Vec<_> = groups.into_iter().collect();
        intervals.sort_unstable_by_key(|(m, _)| m.min(0));
        let mut bits = vec![0; n * n];
        for (i, (a, first)) in intervals.iter().enumerate() {
            for (b, second) in &intervals[i..] {
                if b.min(0) > a.max(0) {
                    break;
                }
                if b.min(1) > a.max(1) || a.min(1) > b.max(1) {
                    continue;
                }
                if !touches(a.a, a.b, b.a, b.b, i128::from(a.width) + i128::from(b.width)) {
                    continue;
                }
                // Departures u and v coincide at these movements iff
                // u + x = v + y. In either direction the difference
                // belongs to [-31,31] for overlapping short courses.
                for &(s, x) in first {
                    for &(t, y) in second {
                        bits[s * n + t] |= 1 << (31 + y - x);
                        bits[t * n + s] |= 1 << (31 + x - y);
                    }
                }
            }
        }
        Self { size: n, bits }
    }

    pub fn row(&self, id: usize) -> Option<&[u64]> {
        (self.size != 0).then(|| &self.bits[id * self.size..(id + 1) * self.size])
    }
}
