// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Transient inputs for one role. The current belief belongs in a briefing.

use crate::{Cause, Package, Receipt, Reception, Sound, minds::language::Utterance, run::Run};
use std::{
    collections::{BTreeMap, BTreeSet},
    num::NonZeroUsize,
    ops::Range,
};

/// The answer interpreted by this listener. Neither the speaker's intended
/// meaning nor undisclosed sources of knowledge are included.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Answer {
    pub topic: u64,
    pub value: u64,
    pub cited_origin: Option<u64>,
}

/// Only for the authorized viewer of this role. A present-day belief
/// may have superseded the account since the indicated tick.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Perception {
    Speech {
        tick: u64,
        speaker: u64,
        utterance: Utterance,
        admitted: Option<Answer>,
    },
    Message {
        tick: u64,
        speaker: u64,
        admitted: Answer,
    },
    /// The addressed topic without an answer, the motive or a dispatch ID.
    Question {
        tick: u64,
        asker: u64,
        topic: u64,
    },
    Sight {
        tick: u64,
        admitted: Answer,
    },
}

fn speech(sound: &Sound, admitted: Option<Answer>) -> Perception {
    Perception::Speech { tick: sound.delivered, speaker: sound.source, utterance: sound.utterance, admitted }
}

/// Private continuation inside a single immutable receipt. Keep it
/// with the same commit, actor and assignment. Never forward the
/// offsets to a player, even as a continuation token.
#[derive(Clone, Copy, Default)]
pub struct PerceptionOffset {
    sounds: usize,
    heard: usize,
    questions: usize,
    sights: usize,
}

/// Bounded prefix of one role's observations at one committed instant.
/// Keep the continuation inside the authority, tied to this role and tick.
#[derive(Default)]
pub struct PerceptionHead {
    pub events: Vec<Perception>,
    pub next: Option<PerceptionOffset>,
}

impl Receipt {
    /// Project the start of one tick for many authorized listeners in
    /// one pass. Absent entries have no visible input. Resume a full
    /// prefix with [Self::append_perception_batch] and the same actor.
    pub fn perception_heads(&self, listeners: &BTreeSet<u64>, limit: NonZeroUsize) -> BTreeMap<u64, PerceptionHead> {
        let mut heads = BTreeMap::<u64, PerceptionHead>::new();
        if listeners.is_empty() {
            return heads;
        }
        let mut truncated = 0;
        self.project_from(
            PerceptionOffset::default(),
            |id| listeners.contains(&id),
            |id, event, offset| {
                let head = heads.entry(id).or_default();
                if head.events.len() < limit.get() {
                    head.events.push(event);
                } else if head.next.is_none() {
                    // Resume immediately before the first omitted item,
                    // even if other roles keep the scan going.
                    head.next = Some(offset);
                    truncated += 1;
                }
                truncated < listeners.len()
            },
        );
        heads
    }

    /// Append the inputs experienced by one role during this commit.
    /// The caller owns authorization and the allowed range of commits.
    pub fn append_perceptions(&self, actor: u64, out: &mut Vec<Perception>) {
        self.project(|id| id == actor, |_, p| out.push(p));
    }

    /// Append at most `limit` more perceptions. Start with None and
    /// retain a returned offset only after accepting the batch. None
    /// as a result means no further perceptions in this tick. Applies
    /// to the same authorized actor and receipt throughout.
    pub fn append_perception_batch(
        &self,
        actor: u64,
        offset: Option<PerceptionOffset>,
        limit: NonZeroUsize,
        out: &mut Vec<Perception>,
    ) -> Option<PerceptionOffset> {
        let mut left = limit.get();
        self.project_from(
            offset.unwrap_or_default(),
            |id| id == actor,
            |_, p, _| {
                if left == 0 {
                    return false;
                }
                left -= 1;
                out.push(p);
                true
            },
        )
    }

    fn project(&self, include: impl Fn(u64) -> bool, mut emit: impl FnMut(u64, Perception)) {
        self.project_from(PerceptionOffset::default(), include, |id, p, _| {
            emit(id, p);
            true
        });
    }

    // Stop immediately *before* the first visible item that does not
    // fit. This checks the rest of the tick for a real continuation.
    // Unrelated or suppressed inputs must not create an extra page.
    fn project_from(
        &self,
        mut pos: PerceptionOffset,
        include: impl Fn(u64) -> bool,
        mut emit: impl FnMut(u64, Perception, PerceptionOffset) -> bool,
    ) -> Option<PerceptionOffset> {
        // Both lists are in signal ID order. Keep a sound and its
        // possible interpretation together as a single input.
        for heard in self.heard.iter().skip(pos.heard) {
            let r = &heard.report;
            while let Some(s) = self.sounds.get(pos.sounds).filter(|s| s.id < r.id) {
                if include(s.recipient) && !emit(s.recipient, speech(s, None), pos) {
                    return Some(pos);
                }
                pos.sounds += 1;
            }
            let answer = (heard.reception == Reception::Admitted).then_some(Answer {
                topic: r.topic,
                value: r.value,
                cited_origin: heard.cited_origin,
            });
            if let Some(s) = self.sounds.get(pos.sounds).filter(|s| s.id == r.id && s.recipient == r.recipient) {
                if include(s.recipient) && !emit(s.recipient, speech(s, answer), pos) {
                    return Some(pos);
                }
                pos.sounds += 1;
            } else if let Some(admitted) = answer
                && include(r.recipient)
                && !emit(r.recipient, Perception::Message { tick: r.delivered, speaker: r.source, admitted }, pos)
            {
                return Some(pos);
            }
            pos.heard += 1;
        }
        for sound in self.sounds.iter().skip(pos.sounds) {
            if include(sound.recipient) && !emit(sound.recipient, speech(sound, None), pos) {
                return Some(pos);
            }
            pos.sounds += 1;
        }
        for q in self.questions.iter().skip(pos.questions) {
            if q.heard
                && include(q.recipient)
                && !emit(q.recipient, Perception::Question { tick: q.delivered, asker: q.asker, topic: q.topic }, pos)
            {
                return Some(pos);
            }
            pos.questions += 1;
        }
        for sight in self.sights.iter().skip(pos.sights) {
            if let Some(r) = &sight.report
                && include(r.recipient)
                && self.supports.contains_key(&Cause::Observation(r.id))
                && !emit(
                    r.recipient,
                    Perception::Sight {
                        tick: r.delivered,
                        admitted: Answer { topic: r.topic, value: r.value, cited_origin: None },
                    },
                    pos,
                )
            {
                return Some(pos);
            }
            pos.sights += 1;
        }
        None
    }
}

fn spans(mut windows: Vec<Range<usize>>) -> Vec<Range<usize>> {
    windows.sort_unstable_by_key(|r| r.start);
    let mut ranges: Vec<Range<usize>> = Vec::new();
    for r in windows {
        if let Some(previous) = ranges.last_mut()
            && previous.end >= r.start
        {
            previous.end = previous.end.max(r.end);
        } else {
            ranges.push(r);
        }
    }
    ranges
}

/// Authority-side projection. Each role has its own included range of
/// zero-based commit offsets. The host checks who can read each role and
/// separates replies. Reject reversed ranges and requests beyond the cut.
pub fn project_perceptions(
    run: &Run<Package>,
    windows: &BTreeMap<u64, Range<usize>>,
) -> Option<BTreeMap<u64, Vec<Perception>>> {
    if windows.values().any(|r| r.start > r.end || r.end > run.cut()) {
        return None;
    }
    if windows.len() == 1 {
        let (&id, range) = windows.first_key_value()?;
        let mut events = Vec::new();
        for entry in run.commits().skip(range.start).take(range.len()) {
            entry.receipt.append_perceptions(id, &mut events);
        }
        return Some(BTreeMap::from([(id, events)]));
    }
    let mut output: BTreeMap<_, _> = windows.keys().map(|&id| (id, Vec::new())).collect();
    let groups = spans(windows.values().filter(|r| !r.is_empty()).cloned().collect());
    for range in groups {
        for entry in run.commits().skip(range.start).take(range.len()) {
            let offset = entry.sequence - 1;
            entry.receipt.project(
                |id| windows.get(&id).is_some_and(|r| r.contains(&offset)),
                |id, p| output.get_mut(&id).expect("a requested role").push(p),
            );
        }
    }
    Some(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn three_window_union_never_reads_a_tick_twice_or_bridges_a_gap() {
        let intervals: Vec<_> = (0..=6).flat_map(|start| (start + 1..=7).map(move |end| start..end)).collect();
        for a in &intervals {
            for b in &intervals {
                for c in &intervals {
                    let requests = vec![a.clone(), b.clone(), c.clone()];
                    let ticks: BTreeSet<_> = requests.iter().cloned().flatten().collect();
                    let actual = spans(requests);
                    assert!(actual.windows(2).all(|p| p[0].end < p[1].start));
                    assert!(actual.into_iter().flatten().eq(ticks));
                }
            }
        }
        let max = usize::MAX;
        assert_eq!(spans(vec![max - 2..max, 3..max - 2, 0..1]), [0..1, 3..max]);
    }
}

/// First local difference for one observer. The index is zero-based
/// within this person's inputs at this tick, before any choice of action.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PerceptionChange {
    pub tick: u64,
    pub difference: crate::run::Difference<Perception>,
}

/// Private author comparison. Both runs already have the same model
/// and cut. Keep paired projections for only the current tick.
pub(crate) fn first_changes(
    left: &Run<Package>,
    right: &Run<Package>,
    shared: usize,
) -> BTreeMap<u64, PerceptionChange> {
    let mut changed = BTreeMap::new();
    for (a, b) in left.commits().zip(right.commits()).skip(shared) {
        if changed.len() == left.model().cast.len() {
            break;
        }
        let mut rows = BTreeMap::<u64, [Vec<Perception>; 2]>::new();
        for (i, step) in [a, b].into_iter().enumerate() {
            step.receipt.project(|id| !changed.contains_key(&id), |id, item| rows.entry(id).or_default()[i].push(item));
        }
        for (actor, [lhs, rhs]) in rows {
            if let Some(difference) = crate::run::first_difference(lhs, rhs) {
                changed.insert(actor, PerceptionChange { tick: a.stamp.tick, difference });
            }
        }
    }
    changed
}
