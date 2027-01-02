// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Bounded, pure trace from a player input to the first presented frame
//! that it visibly affected.
//!
//! Timestamps are nanoseconds on one monotonic producer clock. Record an
//! event after those it depends on; presentation feedback may arrive in
//! any frame order. Submission is never presentation. A trace that refused
//! a record no longer attributes inputs.

use std::mem::discriminant;
use std::time::Instant;

/// Largest number of events in one trace.
pub const MAX_EVENTS: usize = 4096;

/// What a trace measures: a run and its executable, asset and scenario
/// digests. Every field must be non-zero.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Identity {
    pub run: u64,
    pub executable: [u8; 32],
    pub assets: [u8; 32],
    pub scenario: [u8; 32],
}

/// Fate of a frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Presentation {
    /// Reached the display at the event time.
    Shown,
    /// Never reaches the display.
    Dropped,
    /// The platform cannot say.
    Unknown,
}

/// One observation. Input and frame identifiers only increase.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event {
    /// A player input arrived; identifiers start at one.
    Input { input: u64 },
    /// A tick committed, consuming inputs up to `through` (zero for none).
    Commit { tick: u64, through: u64 },
    /// Scene preparation of a frame drawing a committed tick.
    Prepare { frame: u64, tick: u64 },
    /// The frame's pose was sampled.
    Pose { frame: u64 },
    /// Resident bytes and pending resources seen by a frame.
    Residency { frame: u64, resident_bytes: u64, pending: u32 },
    /// The producer established that an input visibly changes a frame.
    Affected { frame: u64, input: u64 },
    /// GPU work was submitted.
    Submit { frame: u64 },
    /// The outcome of a frame became known.
    Present { frame: u64, outcome: Presentation },
}

/// Why a record was refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// Another identity.
    Identity,
    /// No capacity left.
    Full,
    /// Already recorded.
    Duplicate,
    /// A required identifier or earlier event is absent.
    Missing,
    /// Time or identifier order is reversed.
    Reversed,
}

/// Why an input has no attribution.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gap {
    /// A record was refused.
    Incomplete,
    /// The input was not recorded.
    NoInput,
    /// No tick has consumed the input.
    NotCommitted,
    /// No frame was marked as affected.
    NoEffect,
    /// Every affected frame so far was dropped.
    Dropped { frames: u32 },
    /// The first affected frame without usable presentation data.
    Unavailable { frame: u64 },
}

/// Path from an input to the first shown frame that it affected.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Attribution {
    pub frame: u64,
    pub tick: u64,
    pub input_ns: u64,
    pub commit_ns: u64,
    pub prepare_ns: u64,
    pub submit_ns: u64,
    pub present_ns: u64,
    /// Pose age at presentation, if a pose was recorded.
    pub pose_age_ns: Option<u64>,
    /// Resident bytes and pending count, if recorded.
    pub residency: Option<(u64, u32)>,
    /// Affected frames dropped before this one.
    pub dropped_before: u32,
}

/// Opt-in monotonic capture clock. Clones share one origin, so their
/// times are comparable. Separately created clocks are not.
///
/// Take the `Instant` when the event is observed, before any writer lock.
/// A time says nothing about presentation unless the observation does.
#[derive(Clone, Debug)]
pub struct RunClock {
    origin: Instant,
}

impl RunClock {
    /// Starts a clock at the current instant.
    pub fn new() -> Self {
        Self { origin: Instant::now() }
    }

    /// Nanoseconds from the origin to `at`. `None` if `at` precedes the
    /// origin or the result does not fit in `u64`.
    pub fn elapsed_ns(&self, at: Instant) -> Option<u64> {
        let elapsed = at.checked_duration_since(self.origin).filter(|_| at >= self.origin)?;
        u64::try_from(elapsed.as_nanos()).ok()
    }
}

impl Default for RunClock {
    fn default() -> Self {
        Self::new()
    }
}

/// A bounded trace for one identity.
#[derive(Debug)]
pub struct FrameTrace {
    identity: Identity,
    capacity: usize,
    events: Vec<(u64, Event)>,
    refused: bool,
}

// Frame of a pipeline stage.
fn stage_frame(event: Event) -> Option<u64> {
    match event {
        Event::Prepare { frame, .. }
        | Event::Pose { frame }
        | Event::Residency { frame, .. }
        | Event::Submit { frame } => Some(frame),
        _ => None,
    }
}

impl FrameTrace {
    /// `None` for a zero identity field or a capacity outside `1..=MAX_EVENTS`.
    pub fn new(identity: Identity, capacity: usize) -> Option<Self> {
        let named = identity.run != 0
            && identity.executable != [0; 32]
            && identity.assets != [0; 32]
            && identity.scenario != [0; 32];
        (named && (1..=MAX_EVENTS).contains(&capacity)).then(|| Self {
            identity,
            capacity,
            events: Vec::with_capacity(capacity),
            refused: false,
        })
    }

    /// Appends an event. A refusal stores nothing and marks the trace incomplete.
    pub fn record(&mut self, identity: &Identity, at_ns: u64, event: Event) -> Result<(), Refusal> {
        let verdict = if *identity != self.identity {
            Err(Refusal::Identity)
        } else if self.events.len() == self.capacity {
            Err(Refusal::Full)
        } else {
            self.check(at_ns, event)
        };
        match verdict {
            Ok(()) => self.events.push((at_ns, event)),
            Err(_) => self.refused = true,
        }
        verdict
    }

    fn time(&self, want: impl Fn(&Event) -> bool) -> Option<u64> {
        self.events.iter().find(|r| want(&r.1)).map(|r| r.0)
    }

    fn seen(&self, event: Event) -> Option<u64> {
        self.time(|e| *e == event)
    }

    fn last(&self, want: impl Fn(&Event) -> bool) -> Option<(u64, Event)> {
        self.events.iter().rev().find(|r| want(&r.1)).copied()
    }

    fn prepared(&self, frame: u64) -> Option<(u64, u64)> {
        self.events.iter().find_map(|r| match r.1 {
            Event::Prepare { frame: f, tick } if f == frame => Some((r.0, tick)),
            _ => None,
        })
    }

    fn commit_for(&self, input: u64) -> Option<(u64, u64)> {
        self.events.iter().find_map(|r| match r.1 {
            Event::Commit { tick, through } if through >= input => Some((r.0, tick)),
            _ => None,
        })
    }

    fn outcome(&self, frame: u64) -> Option<(u64, Presentation)> {
        self.events.iter().find_map(|r| match r.1 {
            Event::Present { frame: f, outcome } if f == frame => Some((r.0, outcome)),
            _ => None,
        })
    }

    // Latest time among the pipeline stages of a frame.
    fn floor(&self, frame: u64) -> Option<u64> {
        let stages = self.events.iter().filter(|r| stage_frame(r.1) == Some(frame));
        stages.map(|r| r.0).max()
    }

    fn check(&self, at: u64, event: Event) -> Result<(), Refusal> {
        let not_before = |earlier: u64| {
            if at < earlier { Err(Refusal::Reversed) } else { Ok(()) }
        };
        match event {
            Event::Input { input } => {
                if input == 0 {
                    return Err(Refusal::Missing);
                }
                let previous = self.last(|e| matches!(e, Event::Input { .. }));
                if let Some((t, Event::Input { input: p })) = previous {
                    if input == p {
                        return Err(Refusal::Duplicate);
                    }
                    if input < p {
                        return Err(Refusal::Reversed);
                    }
                    not_before(t)?;
                }
            }
            Event::Commit { tick, through } => {
                let previous = self.last(|e| matches!(e, Event::Commit { .. }));
                if let Some((t, Event::Commit { tick: a, through: b })) = previous {
                    if tick == a {
                        return Err(Refusal::Duplicate);
                    }
                    if tick < a || through < b {
                        return Err(Refusal::Reversed);
                    }
                    not_before(t)?;
                }
                if through > 0 {
                    let input = Event::Input { input: through };
                    not_before(self.seen(input).ok_or(Refusal::Missing)?)?;
                }
            }
            Event::Prepare { frame, tick } => {
                let previous = self.last(|e| matches!(e, Event::Prepare { .. }));
                if let Some((t, Event::Prepare { frame: f, tick: k })) = previous {
                    if frame == f {
                        return Err(Refusal::Duplicate);
                    }
                    if frame < f || tick < k {
                        return Err(Refusal::Reversed);
                    }
                    not_before(t)?;
                }
                let committed = self.time(|e| matches!(e, Event::Commit { tick: k, .. } if *k == tick));
                not_before(committed.ok_or(Refusal::Missing)?)?;
            }
            Event::Pose { frame } | Event::Residency { frame, .. } | Event::Submit { frame } => {
                let (prepared, _) = self.prepared(frame).ok_or(Refusal::Missing)?;
                let kind = discriminant(&event);
                let same = |r: &(u64, Event)| discriminant(&r.1) == kind && stage_frame(r.1) == Some(frame);
                if self.events.iter().any(same) {
                    return Err(Refusal::Duplicate);
                }
                if self.seen(Event::Submit { frame }).is_some() || self.outcome(frame).is_some() {
                    return Err(Refusal::Reversed);
                }
                // Pose and residency may arrive in either order.
                if matches!(event, Event::Submit { .. }) {
                    not_before(self.floor(frame).ok_or(Refusal::Missing)?)?;
                } else {
                    not_before(prepared)?;
                }
            }
            Event::Affected { frame, input } => {
                let (prepared, tick) = self.prepared(frame).ok_or(Refusal::Missing)?;
                self.seen(Event::Input { input }).ok_or(Refusal::Missing)?;
                let (_, consumed) = self.commit_for(input).ok_or(Refusal::Missing)?;
                if self.seen(event).is_some() {
                    return Err(Refusal::Duplicate);
                }
                if tick < consumed {
                    return Err(Refusal::Reversed);
                }
                not_before(prepared)?;
            }
            Event::Present { frame, outcome } => {
                if self.outcome(frame).is_some() {
                    return Err(Refusal::Duplicate);
                }
                let floor = self.floor(frame).ok_or(Refusal::Missing)?;
                // A frame can be dropped before it is ever submitted.
                let submitted = self.seen(Event::Submit { frame }).is_some();
                if !submitted && outcome != Presentation::Dropped {
                    return Err(Refusal::Missing);
                }
                not_before(floor)?;
                // Feedback can be late. Only display times that contradict
                // frame order are reversed.
                let contradicts = |&(t, e): &(u64, Event)| {
                    matches!(e, Event::Present { frame: f, outcome: Presentation::Shown }
                        if (frame < f && at > t) || (frame > f && at < t))
                };
                if outcome == Presentation::Shown && self.events.iter().any(contradicts) {
                    return Err(Refusal::Reversed);
                }
            }
        }
        Ok(())
    }

    /// Follows an input to the first shown frame marked as affected by it.
    pub fn trace_input(&self, input: u64) -> Result<Attribution, Gap> {
        if self.refused {
            return Err(Gap::Incomplete);
        }
        let input_ns = self.seen(Event::Input { input }).ok_or(Gap::NoInput)?;
        let (commit_ns, tick) = self.commit_for(input).ok_or(Gap::NotCommitted)?;
        let affected = self.events.iter().filter_map(|r| match r.1 {
            Event::Affected { frame, input: i } if i == input => Some(frame),
            _ => None,
        });
        let mut frames: Vec<u64> = affected.collect();
        frames.sort_unstable();
        if frames.is_empty() {
            return Err(Gap::NoEffect);
        }
        let mut dropped = 0;
        for frame in frames {
            let present_ns = match self.outcome(frame) {
                Some((at, Presentation::Shown)) => at,
                Some((_, Presentation::Dropped)) => {
                    dropped += 1;
                    continue;
                }
                _ => return Err(Gap::Unavailable { frame }),
            };
            let (prepare_ns, _) = self.prepared(frame).ok_or(Gap::Incomplete)?;
            let submit_ns = self.seen(Event::Submit { frame }).ok_or(Gap::Incomplete)?;
            let posed = self.seen(Event::Pose { frame });
            let residency = self.events.iter().find_map(|r| match r.1 {
                Event::Residency { frame: f, resident_bytes, pending } if f == frame => Some((resident_bytes, pending)),
                _ => None,
            });
            return Ok(Attribution {
                frame,
                tick,
                input_ns,
                commit_ns,
                prepare_ns,
                submit_ns,
                present_ns,
                pose_age_ns: posed.and_then(|at| present_ns.checked_sub(at)),
                residency,
                dropped_before: dropped,
            });
        }
        Err(Gap::Dropped { frames: dropped })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn clones_share_one_origin_whatever_the_reading_order() {
        let clock = RunClock::new();
        let clone = clock.clone();
        let first = clock.origin + Duration::from_nanos(5);
        let second = clock.origin + Duration::from_nanos(9);
        assert_eq!(clone.elapsed_ns(second), Some(9));
        assert_eq!(clock.elapsed_ns(first), Some(5));
        assert_eq!(clone.elapsed_ns(first), Some(5));
        assert_eq!(clock.elapsed_ns(clock.origin), Some(0));
        let default = RunClock::default();
        assert_eq!(default.elapsed_ns(default.origin), Some(0));
    }

    #[test]
    fn an_observation_before_the_origin_has_no_time() {
        let base = Instant::now();
        let clock = RunClock { origin: base + Duration::from_nanos(10) };
        assert_eq!(clock.elapsed_ns(base), None);
        assert_eq!(clock.elapsed_ns(base + Duration::from_nanos(9)), None);
        assert_eq!(clock.elapsed_ns(base + Duration::from_nanos(10)), Some(0));
    }

    #[test]
    fn nanoseconds_that_overflow_have_no_time() {
        let clock = RunClock::new();
        let last = clock.origin + Duration::from_nanos(u64::MAX);
        assert_eq!(clock.elapsed_ns(last), Some(u64::MAX));
        assert_eq!(clock.elapsed_ns(last + Duration::from_nanos(1)), None);
    }

    #[test]
    fn clock_times_keep_causal_order_in_a_trace() {
        let clock = RunClock::new();
        let at = |ns| clock.elapsed_ns(clock.origin + Duration::from_nanos(ns)).unwrap();
        let mut t = FrameTrace::new(id(), 4).unwrap();
        let input = Event::Input { input: 1 };
        let commit = Event::Commit { tick: 1, through: 1 };
        assert_eq!(t.record(&id(), at(20), input), Ok(()));
        assert_eq!(t.record(&id(), at(10), commit), Err(Refusal::Reversed));
    }

    fn id() -> Identity {
        Identity { run: 1, executable: [2; 32], assets: [3; 32], scenario: [4; 32] }
    }

    fn put(t: &mut FrameTrace, at: u64, event: Event) {
        assert_eq!(t.record(&id(), at, event), Ok(()), "{event:?}");
    }

    fn committed() -> FrameTrace {
        let mut t = FrameTrace::new(id(), 64).unwrap();
        put(&mut t, 10, Event::Input { input: 1 });
        put(&mut t, 20, Event::Commit { tick: 5, through: 1 });
        t
    }

    fn submitted(t: &mut FrameTrace, frame: u64, at: u64) {
        put(t, at, Event::Prepare { frame, tick: 5 });
        put(t, at + 1, Event::Affected { frame, input: 1 });
        put(t, at + 2, Event::Submit { frame });
    }

    // Two affected frames, submitted but not yet reported.
    fn pair() -> FrameTrace {
        let mut t = committed();
        submitted(&mut t, 1, 30);
        submitted(&mut t, 2, 40);
        t
    }

    fn present(t: &mut FrameTrace, frame: u64, at: u64, outcome: Presentation) {
        put(t, at, Event::Present { frame, outcome });
    }

    fn shown(frame: u64) -> Event {
        Event::Present { frame, outcome: Presentation::Shown }
    }

    #[test]
    fn matched_control_attributes_every_stage() {
        let mut t = committed();
        put(&mut t, 30, Event::Prepare { frame: 7, tick: 5 });
        put(&mut t, 35, Event::Pose { frame: 7 });
        put(&mut t, 34, Event::Residency { frame: 7, resident_bytes: 1024, pending: 2 });
        put(&mut t, 37, Event::Affected { frame: 7, input: 1 });
        put(&mut t, 40, Event::Submit { frame: 7 });
        assert_eq!(t.trace_input(1), Err(Gap::Unavailable { frame: 7 }));
        put(&mut t, 60, shown(7));
        let a = t.trace_input(1).unwrap();
        assert_eq!((a.frame, a.tick, a.dropped_before), (7, 5, 0));
        assert_eq!((a.input_ns, a.commit_ns, a.prepare_ns), (10, 20, 30));
        assert_eq!((a.submit_ns, a.present_ns), (40, 60));
        assert_eq!(a.pose_age_ns, Some(25));
        assert_eq!(a.residency, Some((1024, 2)));
    }

    #[test]
    fn every_identity_substitution_is_refused() {
        let substitutions = [
            Identity { run: 9, ..id() },
            Identity { executable: [9; 32], ..id() },
            Identity { assets: [9; 32], ..id() },
            Identity { scenario: [9; 32], ..id() },
        ];
        for other in substitutions {
            let mut t = committed();
            let event = Event::Input { input: 2 };
            assert_eq!(t.record(&other, 30, event), Err(Refusal::Identity));
            assert_eq!(t.trace_input(1), Err(Gap::Incomplete));
        }
        let blanks = [
            Identity { run: 0, ..id() },
            Identity { executable: [0; 32], ..id() },
            Identity { assets: [0; 32], ..id() },
            Identity { scenario: [0; 32], ..id() },
        ];
        for blank in blanks {
            assert!(FrameTrace::new(blank, 8).is_none());
        }
        assert!(FrameTrace::new(id(), 0).is_none());
        assert!(FrameTrace::new(id(), MAX_EVENTS + 1).is_none());
    }

    #[test]
    fn reversed_duplicate_and_missing_events_are_refused() {
        let mut t = committed();
        let mut refuse = |at, event, why| {
            assert_eq!(t.record(&id(), at, event), Err(why), "{event:?}");
        };
        refuse(30, Event::Input { input: 1 }, Refusal::Duplicate);
        refuse(30, Event::Input { input: 0 }, Refusal::Missing);
        refuse(19, Event::Commit { tick: 6, through: 1 }, Refusal::Reversed);
        refuse(30, Event::Commit { tick: 4, through: 1 }, Refusal::Reversed);
        refuse(30, Event::Commit { tick: 6, through: 2 }, Refusal::Missing);
        refuse(19, Event::Prepare { frame: 1, tick: 5 }, Refusal::Reversed);
        refuse(30, Event::Submit { frame: 1 }, Refusal::Missing);

        let mut t = pair();
        put(&mut t, 50, shown(2));
        assert_eq!(t.record(&id(), 60, shown(1)), Err(Refusal::Reversed));
        let pose = Event::Pose { frame: 1 };
        assert_eq!(t.record(&id(), 60, pose), Err(Refusal::Reversed));
    }

    #[test]
    fn late_feedback_for_an_earlier_presentation_is_accepted() {
        let mut t = pair();
        // Displayed: frame 1 at 45, frame 2 at 50. Reported: 2, then 1.
        put(&mut t, 50, shown(2));
        assert_eq!(t.trace_input(1), Err(Gap::Unavailable { frame: 1 }));
        put(&mut t, 45, shown(1));
        let a = t.trace_input(1).unwrap();
        assert_eq!((a.frame, a.present_ns, a.dropped_before), (1, 45, 0));
    }

    #[test]
    fn a_later_frame_cannot_be_shown_before_an_earlier_one() {
        let mut t = pair();
        put(&mut t, 50, shown(1));
        assert_eq!(t.record(&id(), 45, shown(2)), Err(Refusal::Reversed));
        assert_eq!(t.trace_input(1), Err(Gap::Incomplete));
    }

    #[test]
    fn an_older_tick_cannot_show_a_newer_input() {
        let mut t = FrameTrace::new(id(), 16).unwrap();
        put(&mut t, 10, Event::Input { input: 1 });
        put(&mut t, 11, Event::Commit { tick: 1, through: 0 });
        put(&mut t, 12, Event::Commit { tick: 2, through: 1 });
        put(&mut t, 13, Event::Prepare { frame: 1, tick: 1 });
        let event = Event::Affected { frame: 1, input: 1 };
        assert_eq!(t.record(&id(), 14, event), Err(Refusal::Reversed));
    }

    #[test]
    fn dropped_unknown_and_absent_outcomes_stay_distinct() {
        let mut t = committed();
        submitted(&mut t, 1, 30);
        present(&mut t, 1, 35, Presentation::Dropped);
        assert_eq!(t.trace_input(1), Err(Gap::Dropped { frames: 1 }));
        submitted(&mut t, 2, 40);
        put(&mut t, 50, shown(2));
        assert_eq!(t.trace_input(1).map(|a| a.dropped_before), Ok(1));

        let mut t = pair();
        put(&mut t, 50, shown(2));
        assert_eq!(t.trace_input(1), Err(Gap::Unavailable { frame: 1 }));
        present(&mut t, 1, 45, Presentation::Unknown);
        assert_eq!(t.trace_input(1), Err(Gap::Unavailable { frame: 1 }));
    }

    #[test]
    fn absent_links_and_overflow_are_explicit() {
        let mut t = FrameTrace::new(id(), 2).unwrap();
        assert_eq!(t.trace_input(1), Err(Gap::NoInput));
        put(&mut t, 10, Event::Input { input: 1 });
        assert_eq!(t.trace_input(1), Err(Gap::NotCommitted));
        put(&mut t, 20, Event::Commit { tick: 5, through: 1 });
        assert_eq!(t.trace_input(1), Err(Gap::NoEffect));
        let event = Event::Input { input: 2 };
        assert_eq!(t.record(&id(), 30, event), Err(Refusal::Full));
        assert_eq!(t.trace_input(1), Err(Gap::Incomplete));
    }
}
