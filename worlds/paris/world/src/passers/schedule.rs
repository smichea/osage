// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One sample per patrol when a cold region starts.
use super::{Patrol, WALK, Walk, roster::Arrival};
use crate::{TICK_HZ, walk::EYES};
use bevy::prelude::*;
use std::collections::HashMap;

type Cell = (i64, i64);

fn cell(p: Vec3) -> Cell {
    (p.x.floor() as i64, p.z.floor() as i64)
}

pub(super) struct Reservations {
    slots: Vec<(Vec3, f32)>,
    cells: Option<HashMap<Cell, Vec<usize>>>,
}

impl Reservations {
    pub(super) fn new(count: usize) -> Self {
        Self { slots: Vec::new(), cells: (count >= 512).then(HashMap::new) }
    }

    pub(super) fn len(&self) -> usize {
        self.slots.len()
    }

    fn occupied(&self, at: Vec3, radius: f32, own: Option<usize>) -> bool {
        let overlaps = |i: usize| {
            let (p, r) = self.slots[i];
            Some(i) != own && (p.y - at.y).abs() < EYES && p.xz().distance_squared(at.xz()) < (r + radius).powi(2)
        };
        // With both radii <= 0.5 m, an overlap requires both horizontal
        // coordinates to be less than one cell width apart.
        if let Some(cells) = &self.cells
            && radius <= 0.5
        {
            let (x, z) = cell(at);
            for a in x.saturating_sub(1)..=x.saturating_add(1) {
                for b in z.saturating_sub(1)..=z.saturating_add(1) {
                    if cells.get(&(a, b)).is_some_and(|ids| ids.iter().copied().any(overlaps)) {
                        return true;
                    }
                }
            }
            false
        } else {
            (0..self.len()).any(overlaps)
        }
    }

    pub(super) fn reserve(&mut self, at: Vec3, radius: f32) -> bool {
        if self.occupied(at, radius, None) {
            return false;
        }
        if radius > 0.5 {
            self.cells = None;
        }
        if let Some(cells) = &mut self.cells {
            cells.entry(cell(at)).or_default().push(self.slots.len());
        }
        self.slots.push((at, radius));
        true
    }

    fn relocate(&mut self, i: usize, at: Vec3) -> bool {
        let (old, radius) = self.slots[i];
        if self.occupied(at, radius, Some(i)) {
            return false;
        }
        if let Some(cells) = &mut self.cells
            && cell(old) != cell(at)
        {
            let ids = cells.get_mut(&cell(old)).unwrap();
            ids.swap_remove(ids.iter().position(|&id| id == i).unwrap());
            if ids.is_empty() {
                cells.remove(&cell(old));
            }
            cells.entry(cell(at)).or_default().push(i);
        }
        self.slots[i].0 = at;
        true
    }
}

// Scale micrometres by the tick rate to retain fractional travel per tick.
// Reduce the integer phase before interpolating, even for u64::MAX.
fn total_length(points: &[Vec3]) -> u128 {
    let length = |pair: &[Vec3]| {
        let metres = pair[0].xz().as_dvec2().distance(pair[1].xz().as_dvec2());
        (metres * 1e6).round() as u64 as u128 * u128::from(TICK_HZ)
    };
    points.windows(2).map(length).sum()
}

fn phase(steps: u128, anchor: Option<&Arrival>, leg: u128, dwell: [u32; 2]) -> u128 {
    let [home, far] = dwell.map(|ticks| 2 * u128::from(ticks));
    let period = 2 * leg + far + home;
    let offset = anchor.map_or(0, |a| {
        let endpoint = if a.far { leg } else { 2 * leg + far };
        endpoint + period - a.steps() % period
    });
    (steps + offset) % period
}

pub(super) fn shifted(patrol: &Patrol, anchor: Option<&Arrival>, actual: &Arrival) -> bool {
    let leg = (2 * total_length(&patrol.points)).div_ceil((WALK * 1e6).round() as u128);
    let at = |origin| phase(actual.steps(), origin, leg, patrol.dwell_ticks);
    at(anchor) != at(Some(actual))
}

fn sample(points: &[Vec3], tick: u64, dwell: [u32; 2], anchor: Option<&Arrival>) -> Option<(Vec2, usize, bool, u64)> {
    let total = total_length(points);
    if total == 0 {
        return None;
    }
    let speed = (WALK * 1e6).round() as u128;
    let (distance, forward, remaining) = if dwell == [0; 2] {
        let phase = u128::from(tick) * speed % (2 * total);
        (phase.min(2 * total - phase), phase < total, 0)
    } else {
        // Count half ticks so an arrival between releases can start a full wait.
        let leg = (2 * total).div_ceil(speed);
        let [home, far] = dwell.map(|ticks| 2 * u128::from(ticks));
        let returning = leg + far;
        let period = returning + leg + home;
        let phase = phase(2 * u128::from(tick), anchor, leg, dwell);
        if phase < leg {
            (phase * speed / 2, true, 0)
        } else if phase < returning {
            (total, false, returning - phase)
        } else if phase < returning + leg {
            (total - (phase - returning) * speed / 2, false, 0)
        } else {
            (0, true, period - phase)
        }
    };
    let mut begin = 0;
    for (i, pair) in points.windows(2).enumerate() {
        let end = begin + total_length(pair);
        // At a corner take the outgoing edge in the direction of travel.
        if end > begin && (distance < end || (!forward && distance == end)) {
            let t = (distance - begin) as f64 / (end - begin) as f64;
            let at = pair[0].xz().as_dvec2().lerp(pair[1].xz().as_dvec2(), t);
            return Some((at.as_vec2(), i + usize::from(forward), forward, remaining as u64));
        }
        begin = end;
    }
    None
}

pub(super) fn place(
    patrol: &mut Patrol,
    walk: &Walk,
    starts: &mut Reservations,
    index: usize,
    tick: u64,
    anchor: Option<&Arrival>,
) -> Vec3 {
    if (tick != 0 || anchor.is_some())
        && let Some((p, next, forward, remaining)) = sample(&patrol.points, tick, patrol.dwell_ticks, anchor)
        && walk.holds(p)
        && let Some(y) = walk.ground(p)
    {
        let at = Vec3::new(p.x, y, p.y);
        if starts.relocate(index, at) {
            patrol.next = next;
            patrol.forward = forward;
            patrol.dwell_steps = remaining as f64;
        }
    }
    starts.slots[index].0
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn both_turns_and_large_epochs() {
        let ordinary =
            |p: &[Vec3], tick| sample(p, tick, [0; 2], None).map(|(at, next, forward, _)| (at, next, forward));
        let points = [Vec3::ZERO, Vec3::X * 1.4, Vec3::new(1.4, 0., 2.8)];
        assert_eq!(ordinary(&points, 30), Some((Vec2::new(1.4, 0.), 2, true)));
        assert_eq!(ordinary(&points, 90), Some((Vec2::new(1.4, 2.8), 1, false)));
        assert_eq!(ordinary(&points, 150), Some((Vec2::new(1.4, 0.), 0, false)));
        assert_eq!(ordinary(&points, 180), Some((Vec2::ZERO, 1, true)));
        for t in (u64::MAX - 179)..=u64::MAX {
            assert_eq!(ordinary(&points, t), ordinary(&points, t % 180));
        }
        assert_eq!(ordinary(&[Vec3::ZERO; 2], 1), None);
    }

    #[test]
    fn asymmetric_stops_and_half_tick_arrival() {
        let points = [Vec3::ZERO, Vec3::X * 1.4];
        let at = |tick| sample(&points, tick, [12, 24], None).unwrap();
        assert_eq!(at(30), (Vec2::X * 1.4, 0, false, 48));
        assert_eq!(at(53).3, 2);
        assert_eq!(at(54), (Vec2::X * 1.4, 0, false, 0));
        assert_eq!(at(84), (Vec2::ZERO, 1, true, 24));
        assert_eq!(at(96), at(0));
        assert_eq!(at(u64::MAX), at(u64::MAX % 96));
        // A metre takes 43 substeps. One of the 48 waiting steps has elapsed.
        assert_eq!(sample(&[Vec3::ZERO, Vec3::X], 22, [0, 24], None).unwrap().3, 47);
    }

    #[test]
    fn one_delayed_half_step_moves_both_stops_without_another_correction() {
        let points = vec![Vec3::ZERO, Vec3::X * 1.4];
        let mut patrol = Patrol::new(points, [Vec2::ZERO, Vec2::X * 1.4]);
        patrol.dwell_ticks = [12, 24];
        let at = |elapsed, first_half, far| Arrival { elapsed, first_half, far };
        assert!(!shifted(&patrol, None, &at(30, false, true)));
        let late = at(31, true, true);
        assert!(shifted(&patrol, None, &late));
        let sample_at = |tick| sample(&patrol.points, tick, patrol.dwell_ticks, Some(&late)).unwrap();
        assert_eq!(sample_at(31).3, 47);
        assert_eq!(sample_at(54).3, 1);
        assert!((sample_at(55).0.x - (1.4 - 1.4 / 60.)).abs() < 1e-5);
        assert!(!shifted(&patrol, Some(&late), &at(85, true, false)));
        assert!(shifted(&patrol, Some(&late), &at(85, false, false)));
        assert_eq!(sample_at(85).3, 23);
        assert_eq!(sample_at(85 + 96), sample_at(85));
    }

    #[test]
    fn pending_starts_and_already_placed_walkers_remain_clear() {
        let walk = Walk::new(1., 12, 12, Vec2::splat(-6.), vec![0.; 144], Vec3::ZERO);
        let mut starts = Reservations::new(2);
        assert!(starts.reserve(Vec3::ZERO, walk.radius));
        assert!(starts.reserve(Vec3::X * 1.4, walk.radius));
        let mut a = Patrol::new(vec![Vec3::ZERO, Vec3::X * 4.2], [Vec2::ZERO, Vec2::X * 4.2]);
        let mut b = Patrol::new(vec![starts.slots[1].0, Vec3::X * 4.2], [Vec2::X * 1.4, Vec2::X * 4.2]);
        assert_eq!(place(&mut a, &walk, &mut starts, 0, 30, None), Vec3::ZERO);
        assert_eq!(place(&mut a, &walk, &mut starts, 0, 120, None), Vec3::X * 2.8);
        assert!(!a.forward);
        assert_eq!(a.next, 0);
        assert_eq!(place(&mut b, &walk, &mut starts, 1, 30, None), Vec3::X * 1.4);
        assert!(b.forward);
    }

    #[test]
    fn reservation_boundaries_and_fallback() {
        let mut r = Reservations::new(512);
        assert!(r.reserve(Vec3::new(-0.25, 0., -0.25), 0.5));
        assert!(!r.reserve(Vec3::new(0.25, 0., 0.25), 0.5));
        assert!(r.reserve(Vec3::new(0.75, 0., -0.25), 0.5));
        assert!(r.reserve(Vec3::new(-0.25, EYES, -0.25), 0.5));
        assert!(!r.relocate(0, Vec3::new(-0.25, 0.01, -0.25)));
        assert!(r.relocate(0, Vec3::new(-3., 0., -3.)));
        assert!(r.reserve(Vec3::new(-0.25, 0., -0.25), 0.5));
        assert!(!r.reserve(Vec3::new(-5., 0., -3.), 2.));
        assert!(r.cells.is_some());
        assert!(r.reserve(Vec3::new(10., 0., 0.), 2.));
        assert!(r.cells.is_none());
        assert!(!r.relocate(0, Vec3::new(12., 0., 0.)));
    }

    fn workload(n: usize, indexed: bool) -> (Vec<bool>, Vec<(Vec3, f32)>) {
        let mut r = Reservations::new(if indexed { n.max(512) } else { 0 });
        let mut decisions = Vec::new();
        for i in 0..n {
            let at = Vec3::new((i % 64) as f32 - 31.5, 0., (i / 64) as f32 - 31.5);
            decisions.push(r.reserve(at, [0.2, 0.35, 0.5][i % 3]));
        }
        for i in 0..n {
            let at = r.slots[i].0;
            let target = match i % 4 {
                0 => at + Vec3::X,
                1 => at + Vec3::Z * 0.125,
                2 => at - Vec3::X * 65.,
                _ => at + Vec3::Y * EYES,
            };
            decisions.push(r.relocate(i, target));
        }
        (decisions, r.slots)
    }

    #[test]
    fn indexed_and_linear_reservations_agree() {
        assert_eq!(workload(1024, true), workload(1024, false));
        // Compare with a separately updated copy of the pre-index scan.
        let mut positions = Vec::<(Vec3, f32)>::new();
        let mut r = Reservations::new(512);
        let mut seed = 41_u32;
        let mut coord = || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 24) as f32 / 16. - 8.
        };
        for step in 0..4096 {
            let at = Vec3::new(coord(), coord(), coord());
            let own = (step >= 512).then(|| step % positions.len());
            let radius = own.map_or([0.125, 0.25, 0.5][step % 3], |i| positions[i].1);
            let free = !positions.iter().enumerate().any(|(i, &(p, other))| {
                Some(i) != own
                    && (p.y - at.y).abs() < EYES
                    && p.xz().distance_squared(at.xz()) < (radius + other).powi(2)
            });
            if let Some(i) = own {
                assert_eq!(r.relocate(i, at), free);
                if free {
                    positions[i].0 = at;
                }
            } else {
                assert_eq!(r.reserve(at, radius), free);
                if free {
                    positions.push((at, radius));
                }
            }
        }
        assert_eq!(r.slots, positions);
    }

    #[test]
    #[ignore = "release timing comparison"]
    fn reservation_cost() {
        for n in [128, 256, 512, 4096] {
            assert_eq!(workload(n, false), workload(n, true));
            let mut times = [Vec::new(), Vec::new()];
            for trial in 0..11 {
                for indexed in [trial % 2 == 0, trial % 2 != 0] {
                    let start = std::time::Instant::now();
                    std::hint::black_box(workload(n, indexed));
                    times[indexed as usize].push(start.elapsed().as_micros());
                }
            }
            for samples in &mut times {
                samples.sort_unstable();
            }
            eprintln!("{n} residents, scan and forced index in microseconds {times:?}");
        }
    }
}
