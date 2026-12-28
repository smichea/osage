// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Inclusive proximity at the same integer tick. Coordinates are those
//! of the two rounded trajectories, including their end samples.

use super::{Frames, Key, Track, interpolate, within_radius};
use crate::Opening;
use std::fmt;

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Contact {
    /// Sorted, disjoint, maximal half-open ranges of ticks in reach.
    pub intervals: Vec<Opening>,
    /// Number of time spans tested, including individual ticks.
    pub examined: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ContactError {
    UnknownAnchor(u64),
    Limit(u64),
}

impl fmt::Display for ContactError {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownAnchor(id) => write!(out, "no position for anchor {id}"),
            Self::Limit(max) => write!(out, "proximity unresolved after {max} span tests"),
        }
    }
}

impl std::error::Error for ContactError {}

impl Contact {
    fn include(&mut self, first: u64, last: u64) {
        if let Some(previous) = self.intervals.last_mut()
            && previous.closes == first
        {
            previous.closes = last + 1;
            return;
        }
        self.intervals.push(Opening { opens: first, closes: last + 1 });
    }
}

struct Leg<'a> {
    base: [i64; 3],
    pair: Option<(&'a Key, &'a Key)>,
}

impl<'a> Leg<'a> {
    fn new(base: [i64; 3], track: Option<&'a Track>, first: u64) -> Self {
        let Some(track) = track else { return Self { base, pair: None } };
        let i = track.keys.partition_point(|k| k.tick <= first);
        let start = &track.keys[i - 1];
        if let Some(end) = track.keys.get(i) {
            Self { base, pair: Some((start, end)) }
        } else {
            // The final tick, possibly on a single-key track.
            Self { base: std::array::from_fn(|j| base[j] + start.offset_cm[j]), pair: None }
        }
    }

    fn at(&self, t: u64) -> [i64; 3] {
        let Some((a, b)) = self.pair else { return self.base };
        let delta = interpolate(a, b, t);
        std::array::from_fn(|i| self.base[i] + delta[i])
    }

    fn shared(&self, other: &Self) -> [bool; 3] {
        match (self.pair, other.pair) {
            (Some((a, b)), Some((c, d))) if a.tick == c.tick && b.tick == d.tick => {
                std::array::from_fn(|i| a.offset_cm[i] == c.offset_cm[i] && b.offset_cm[i] == d.offset_cm[i])
            }
            _ => [false; 3],
        }
    }
}

struct Axis {
    base: i64,
    whole: i128,
    part: u64,
    denominator: u64,
    step: i128,
    carry: u64,
}

impl Axis {
    fn new(leg: &Leg<'_>, axis: usize, tick: u64) -> Self {
        let base = leg.base[axis];
        let Some((a, b)) = leg.pair else { return Self { base, whole: 0, part: 0, denominator: 1, step: 0, carry: 0 } };
        let denominator = b.tick - a.tick;
        let span = i128::from(denominator);
        let (x, y) = (i128::from(a.offset_cm[axis]), i128::from(b.offset_cm[axis]));
        let numerator = i128::from(b.tick - tick) * x + i128::from(tick - a.tick) * y;
        Self {
            base,
            whole: numerator.div_euclid(span),
            part: numerator.rem_euclid(span) as u64,
            denominator,
            step: (y - x).div_euclid(span),
            carry: (y - x).rem_euclid(span) as u64,
        }
    }

    fn sample(&mut self) -> i64 {
        // The signed offset is floor + part/denominator. Resolve exact
        // halves away from zero before adding the stationary base.
        let other = self.denominator - self.part;
        let round = self.part > other || (self.part == other && self.whole >= 0);
        let result = i128::from(self.base) + self.whole + i128::from(round);
        self.whole += self.step;
        if self.carry >= other {
            self.whole += 1;
            self.part = self.carry - other;
        } else {
            self.part += self.carry;
        }
        result as i64
    }
}

struct Search {
    radius: u64,
    limit: u64,
    result: Contact,
}

impl Frames {
    /// All in-range ticks, or an error with no partial result. The work
    /// limit counts tested spans and is independent of CPU speed.
    pub fn contact(&self, a: u64, b: u64, radius_cm: u64, max_tests: u64) -> Result<Contact, ContactError> {
        for id in [a, b] {
            if !self.anchors.contains_key(&id) {
                return Err(ContactError::UnknownAnchor(id));
            }
        }
        if max_tests == 0 {
            return Err(ContactError::Limit(0));
        }
        let left = self.track_for(a);
        let right = self.track_for(b);
        if left.map(|t| t.id) == right.map(|t| t.id) {
            let mut answer = Contact { examined: 1, ..Contact::default() };
            if self.within(a, b, 0, radius_cm) {
                answer.include(0, self.duration - 1);
            }
            return Ok(answer);
        }
        let mut search = Search { radius: radius_cm, limit: max_tests, result: Contact::default() };
        let mut first = 0;
        while first < self.duration {
            let a = Leg::new(self.anchors[&a].0, left, first);
            let b = Leg::new(self.anchors[&b].0, right, first);
            let end = |leg: &Leg<'_>| leg.pair.map_or(self.duration - 1, |(_, k)| k.tick);
            let last = end(&a).min(end(&b));
            search.visit(&a, &b, a.shared(&b), first, last)?;
            first = last + 1;
        }
        Ok(search.result)
    }
}

impl Search {
    fn charge(&mut self, n: u64) -> Result<(), ContactError> {
        if self.limit - self.result.examined < n {
            return Err(ContactError::Limit(self.limit));
        }
        self.result.examined += n;
        Ok(())
    }

    fn scan(&mut self, a: &Leg<'_>, b: &Leg<'_>, first: u64, last: u64) -> Result<(), ContactError> {
        self.charge(last - first + 1)?;
        let mut left: [Axis; 3] = std::array::from_fn(|i| Axis::new(a, i, first));
        let mut right: [Axis; 3] = std::array::from_fn(|i| Axis::new(b, i, first));
        for tick in first..=last {
            let delta = std::array::from_fn(|i| left[i].sample().abs_diff(right[i].sample()));
            if within_radius(delta, self.radius) {
                self.result.include(tick, tick);
            }
        }
        Ok(())
    }

    fn visit(
        &mut self,
        a: &Leg<'_>,
        b: &Leg<'_>,
        shared: [bool; 3],
        first: u64,
        last: u64,
    ) -> Result<(), ContactError> {
        if first == last {
            return self.scan(a, b, first, last);
        }
        self.charge(1)?;
        let (a0, a1) = (a.at(first), a.at(last));
        let (b0, b1) = (b.at(first), b.at(last));
        let mut near = [0; 3];
        let mut far = [0; 3];
        for i in 0..3 {
            if shared[i] {
                near[i] = a0[i].abs_diff(b0[i]);
                far[i] = near[i];
            } else {
                (near[i], far[i]) = axis_bounds(a0[i], a1[i], b0[i], b1[i]);
            }
        }
        if within_radius(far, self.radius) {
            self.result.include(first, last);
        } else if within_radius(near, self.radius) {
            if last - first < 64 {
                return self.scan(a, b, first, last);
            }
            let mid = first + (last - first) / 2;
            self.visit(a, b, shared, first, mid)?;
            self.visit(a, b, shared, mid + 1, last)?;
        }
        Ok(())
    }
}

fn axis_bounds(a0: i64, a1: i64, b0: i64, b1: i64) -> (u64, u64) {
    // Within a pair of key segments, each rounded coordinate is monotone.
    // The true relative displacement is linear, within one centimetre
    // of the rounded difference. Interpolating rounded endpoint differences
    // costs at most one more centimetre. Intersect both enclosures.
    let (a0, a1, b0, b1) = (i128::from(a0), i128::from(a1), i128::from(b0), i128::from(b1));
    let (d0, d1) = (a0 - b0, a1 - b1);
    let lo = (a0.min(a1) - b0.max(b1)).max(d0.min(d1) - 2);
    let hi = (a0.max(a1) - b0.min(b1)).min(d0.max(d1) + 2);
    let near = lo.max(-hi).max(0);
    let far = hi.max(-lo);
    // Both are bounded by a difference of two i64 coordinates.
    (near as u64, far as u64)
}

#[cfg(test)]
mod tests;
