// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Schedule visual pose evaluation independently of simulation and animation events.

use std::num::NonZeroU64;

/// One scheduler per visual rig. Advance simulation, inputs, clip time and
/// contact events independently, even on frames that reuse the previous pose.
/// The caller chooses visibility and the evaluation interval.
#[derive(Clone, Debug)]
pub struct VisualCadence {
    lane: u64,
    previous: Option<(u64, NonZeroU64)>,
}

impl VisualCadence {
    /// Spread work across the interval by assigning consecutive stable lanes.
    /// Keep a rig's lane independent of the order in which it is visited.
    pub const fn new(lane: u64) -> Self {
        Self { lane, previous: None }
    }

    /// Request a fresh pose on the next visible observation, for example after
    /// a clip change, teleport or loss of the cached pose.
    pub fn invalidate(&mut self) {
        self.previous = None;
    }

    /// Returns the current absolute simulation tick when a new pose is due.
    /// Use the animation state at that tick, even after skipped frames.
    /// Otherwise retain the cached visual pose. Pass an interval of one for
    /// every simulation tick, or None when hidden. Showing the rig again,
    /// changing the interval or rewinding the clock forces an immediate refresh.
    /// Call once per rig across views, with the most demanding visible interval.
    pub fn sample(&mut self, tick: u64, interval: Option<NonZeroU64>) -> Option<u64> {
        let Some(interval) = interval else {
            self.invalidate();
            return None;
        };
        let Some((previous, old_interval)) = self.previous.replace((tick, interval)) else {
            return Some(tick);
        };
        if interval != old_interval || tick < previous {
            return Some(tick);
        }

        // Has (previous, tick] crossed a scheduled lane? Compare elapsed time
        // with the age of the last boundary without adding to a near-max tick.
        let period = interval.get();
        let phase = self.lane % period;
        let offset = tick % period;
        let age = if offset >= phase { offset - phase } else { period - (phase - offset) };
        (tick - previous > age).then_some(tick)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stable_lanes_reduce_peak_work_without_moving_the_simulation_clock() {
        let counts = |period, stagger| {
            let mut rigs: Vec<_> = (0..96).map(|id| VisualCadence::new(if stagger { id } else { 0 })).collect();
            let interval = NonZeroU64::new(period);
            let mut counts = Vec::new();
            for tick in 0..=60 {
                let mut count = 0;
                for rig in &mut rigs {
                    if let Some(at) = rig.sample(tick, interval) {
                        assert_eq!(at, tick);
                        count += 1;
                    }
                    assert_eq!(rig.sample(tick, interval), None);
                }
                if tick == 0 {
                    assert_eq!(count, 96);
                } else {
                    counts.push(count);
                }
            }
            counts
        };
        assert_eq!(counts(1, true), vec![96; 60]);
        let aligned = counts(3, false);
        assert_eq!(aligned.iter().max(), Some(&96));
        assert_eq!(aligned.iter().sum::<usize>(), 1920);
        assert_eq!(counts(3, true), vec![32; 60]);
    }

    #[test]
    fn sparse_observations_match_an_exhaustive_reference_in_any_actor_order() {
        let ticks = [0, 0, 1, 3, 5, 6, 12, 12, 48, 73, 91, 93];
        for period in 1..=16 {
            let interval = NonZeroU64::new(period);
            let run = |reverse| {
                let mut rigs: Vec<_> = (0..32).map(VisualCadence::new).collect();
                let mut history = vec![vec![]; rigs.len()];
                let mut previous = None;
                for tick in ticks {
                    for i in 0..rigs.len() {
                        let j = if reverse { rigs.len() - 1 - i } else { i };
                        let due =
                            previous.is_none_or(|last| (last + 1..=tick).any(|t| t % period == j as u64 % period));
                        let sample = rigs[j].sample(tick, interval);
                        assert_eq!(sample, due.then_some(tick));
                        history[j].push(sample);
                    }
                    previous = Some(tick);
                }
                history
            };
            assert_eq!(run(false), run(true));
        }
    }

    #[test]
    fn returning_or_changing_state_refreshes_immediately_then_rejoins_the_lane() {
        let mut rig = VisualCadence::new(1);
        let slow = NonZeroU64::new(6);
        assert_eq!(rig.sample(2, slow), Some(2));
        assert_eq!(rig.sample(3, slow), None);
        assert_eq!(rig.sample(4, None), None);
        assert_eq!(rig.sample(5, slow), Some(5));
        assert_eq!(rig.sample(6, slow), None);
        assert_eq!(rig.sample(7, slow), Some(7));
        assert_eq!(rig.sample(8, NonZeroU64::new(1)), Some(8));
        assert_eq!(rig.sample(9, slow), Some(9));
        rig.invalidate();
        assert_eq!(rig.sample(9, slow), Some(9));
        assert_eq!(rig.sample(2, slow), Some(2));
    }

    #[test]
    fn long_gaps_cost_one_current_sample_even_at_the_tick_limit() {
        let mut rig = VisualCadence::new(u64::MAX - 1);
        let period = NonZeroU64::new(u64::MAX);
        assert_eq!(rig.sample(0, period), Some(0));
        assert_eq!(rig.sample(u64::MAX - 2, period), None);
        assert_eq!(rig.sample(u64::MAX, period), Some(u64::MAX));
        assert_eq!(rig.sample(u64::MAX, period), None);
        assert_eq!(rig.sample(0, NonZeroU64::new(1)), Some(0));
        assert_eq!(rig.sample(u64::MAX, NonZeroU64::new(1)), Some(u64::MAX));
    }
}
