// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay the six encoded datagrams under a rate change, keeping losses on sends.
const HZ: u64 = 1_800_000;
const MS: u64 = HZ / 1000;
const TICK: u64 = HZ / 30;
const RATES: [u64; 6] = [45000, 60000, 90000, 120000, 150000, 180000];
const LOSSES: [u8; 12] = [0, 1, 2, 4, 8, 16, 32, 3, 6, 12, 24, 48];

struct Observation {
    backlog: u64,
    prior_rate: u64,
    propagation_ms: u64,
}

impl Observation {
    // Extrapolate the last busy interval. Use the current first part
    // to estimate the next pose's size. No future send is an input.
    fn repeat(&self, current: [u64; 2], percent: u64, skip_redundant: bool) -> bool {
        let rate = self.prior_rate * percent / 100;
        let deadline = (97 - self.propagation_ms) * MS;
        let work = (self.backlog + current[0] + current[1]) * HZ;
        let next_on_time = rate * TICK + current[0] * HZ <= rate * deadline;
        work <= rate * deadline.min(TICK) && !(skip_redundant && next_on_time)
    }
}

struct Service {
    prior: u64,
    change: u64,
    during: u64,
}

impl Service {
    // Cumulative byte capacity. The prior rate resumes at the next tick.
    // The change can fall inside any packet, including the queued prefix.
    fn capacity(&self, t: u64) -> u64 {
        assert!(t <= TICK);
        (t.min(self.change) * self.prior + t.saturating_sub(self.change) * self.during) / HZ
    }

    fn finish(&self, bytes: u64) -> u64 {
        let first = self.capacity(self.change);
        let tick = self.capacity(TICK);
        if bytes <= first {
            bytes * (HZ / self.prior)
        } else if bytes <= tick {
            self.change + (bytes - first) * (HZ / self.during)
        } else {
            TICK + (bytes - tick) * (HZ / self.prior)
        }
    }

    fn departures(&self, backlog: u64, lengths: [u64; 6]) -> [u64; 6] {
        let mut used = backlog;
        std::array::from_fn(|i| {
            let ready = match i / 2 {
                0 => 0,
                1 => self.capacity(TICK),
                _ => self.capacity(TICK) + self.prior / 30,
            };
            used = used.max(ready) + lengths[i];
            self.finish(used)
        })
    }
}

#[derive(Default, Debug)]
struct Score {
    cases: usize,
    copies: usize,
    misses: usize,
    gains: usize,
    regressions: usize,
    burst_regressions: usize,
    sibling_late: usize,
    following_late: usize,
    max_sibling_us: u64,
    max_next_us: u64,
}

impl Score {
    fn compare(&mut self, baseline: [u64; 6], repeated: [u64; 6], copy: bool, propagation: u64) {
        let actual = if copy { repeated } else { baseline };
        let delay = |i: usize| ((actual[i] - baseline[i]) * 1_000_000).div_ceil(HZ);
        self.max_sibling_us = self.max_sibling_us.max(delay(1));
        self.max_next_us = self.max_next_us.max(delay(2));
        for jitter in 0..=3 {
            let limit = (100 - propagation - jitter) * MS;
            for loss in LOSSES {
                let received = |i: usize| loss & (1 << i) == 0;
                let timely = |times: [u64; 6]| (0..6).step_by(2).any(|i| received(i) && times[i] <= limit);
                let before = timely(baseline);
                let after = timely(actual) || (copy && received(1) && actual[1] <= limit);
                self.cases += 1;
                self.copies += usize::from(copy);
                self.misses += usize::from(!after);
                self.gains += usize::from(after && !before);
                self.regressions += usize::from(!after && before);
                self.burst_regressions += usize::from(!after && before && loss.count_ones() == 2);
                // Keep the 100 ms age bound relative to each update's own preparation.
                for i in 1..6 {
                    let due = limit + (i as u64 / 2) * TICK;
                    if received(i) && baseline[i] <= due && actual[i] > due {
                        if i == 1 {
                            self.sibling_late += 1;
                        } else {
                            self.following_late += 1;
                        }
                    }
                }
            }
        }
    }
}

pub(super) fn sweep(lengths: [u64; 6], cost: u64) {
    let mut copied = lengths;
    copied[1] += cost;
    let current = [copied[0], copied[1]];
    let full = lengths[0] + lengths[1];
    for propagation_ms in [40, 80] {
        let mut scores: [Score; 5] = Default::default();
        for backlog in 0..=full {
            for prior_rate in RATES {
                let obs = Observation { backlog, prior_rate, propagation_ms };
                let choices = [
                    false,
                    true,
                    obs.repeat(current, 100, false),
                    obs.repeat(current, 100, true),
                    obs.repeat(current, 75, true),
                ];
                for change in [0, 10 * MS] {
                    for during in RATES {
                        let service = Service { prior: prior_rate, change, during };
                        let baseline = service.departures(backlog, lengths);
                        let repeated = service.departures(backlog, copied);
                        assert_eq!(baseline[0], repeated[0]);
                        for (score, copy) in scores.iter_mut().zip(choices) {
                            score.compare(baseline, repeated, copy, propagation_ms);
                        }
                    }
                }
            }
        }
        for (arm, score) in ["paired", "always", "fits", "prior", "reserve"].into_iter().zip(&scores) {
            assert_eq!(score.cases, (full as usize + 1) * 6 * 2 * 6 * 48);
            assert_eq!(score.misses + score.gains, scores[0].misses + score.regressions);
            assert!(score.gains <= scores[1].gains && score.regressions <= scores[1].regressions);
            println!("FIFO propagation={propagation_ms} arm={arm} {score:?}");
        }
    }
}

#[test]
fn rate_changes_mid_packet_and_idle_capacity_expires() {
    for rate in RATES {
        assert_eq!(HZ % rate, 0);
        assert_eq!(rate % 3000, 0);
    }
    let s = Service { prior: 120000, change: 10 * MS, during: 60000 };
    assert_eq!(s.finish(1200), 10 * MS);
    assert_eq!(s.finish(1800), 20 * MS);
    assert_eq!(s.finish(2600), TICK);
    assert_eq!(s.finish(2720), TICK + MS);
    assert_eq!(
        s.departures(600, [1200, 600, 120, 120, 120, 120]),
        [20 * MS, 30 * MS, TICK + MS, TICK + 2 * MS, 2 * TICK + MS, 2 * TICK + 2 * MS]
    );
    assert_eq!(s.departures(1800, [1200, 600, 120, 120, 120, 120])[2], s.finish(3720));
}

#[test]
fn enqueue_uses_the_backlog_and_last_busy_rate_only() {
    let mut obs = Observation { prior_rate: 120000, backlog: 106, propagation_ms: 80 };
    assert!(obs.repeat([1331, 603], 100, true));
    assert!(!obs.repeat([1331, 603], 75, true));
    obs.backlog += 1;
    assert!(!obs.repeat([1331, 603], 100, true));
    obs.propagation_ms = 40;
    assert!(obs.repeat([1331, 603], 100, false));
    assert!(!obs.repeat([1331, 603], 100, true));
}

#[test]
fn an_unobserved_slowdown_can_make_even_the_reserved_copy_late_by_one_byte() {
    // At 80 ms propagation and 3 ms jitter the path can serve 2040 bytes.
    // The first part alone arrives even after the rate drops.
    let path = Service { prior: 180000, change: 0, during: 120000 };
    for backlog in [106, 107] {
        let obs = Observation { backlog, prior_rate: path.prior, propagation_ms: 80 };
        assert!(obs.repeat([1331, 603], 75, true));
        let base = path.departures(backlog, [1331, 574, 1331, 574, 1331, 574]);
        let copy = path.departures(backlog, [1331, 603, 1331, 574, 1331, 574]);
        assert!(base[1] <= 17 * MS);
        assert_eq!(copy[1], 17 * MS + (backlog - 106) * (HZ / path.during));
        let mut score = Score::default();
        score.compare(base, copy, true, obs.propagation_ms);
        // Nine of the twelve masks deliver the sibling. Only isolated
        // loss of the first part can be recovered by the copy.
        let expected = if backlog == 106 { (4, 0) } else { (3, 9) };
        assert_eq!((score.gains, score.sibling_late), expected);
        assert_eq!((score.regressions, score.following_late), (0, 0));
    }
}
