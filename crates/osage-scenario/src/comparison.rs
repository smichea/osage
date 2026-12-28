// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Privileged comparison for the author. A different reading needs a
//! rebuild. Only histories of the same compiled package are comparable.

use crate::{
    Feedback, Frame, Heard, Package, Sound,
    run::{Difference, Run, RunError, first_difference},
};
use osage_mission::{Event, Outcome, Status};
use std::{collections::HashSet, fmt};

/// Policy for ticks strictly after the replacement frame.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum Continuation {
    /// Only idle input frames, with no active manual roles.
    #[default]
    Autonomous,
    /// Assume the same later commands, subject to fresh authority checks.
    Resubmit,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum BranchError {
    NoRecordedTick { tick: u64, end: u64 },
    ManualControl { tick: u64, actor: u64 },
    LaterInput { tick: u64 },
    InvalidRun(RunError<String>),
    Rejected { tick: u64, error: RunError<String> },
}

impl fmt::Display for BranchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoRecordedTick { tick, end } => write!(f, "no frame to replace at tick {tick} in [0, {end})"),
            Self::ManualControl { tick, actor } => write!(f, "actor {actor} still needs manual control at tick {tick}"),
            Self::LaterInput { tick } => write!(f, "autonomous continuation would discard input at tick {tick}"),
            Self::InvalidRun(error) => error.fmt(f),
            Self::Rejected { tick, error } => write!(f, "branch failed at tick {tick}: {error}"),
        }
    }
}

impl std::error::Error for BranchError {}

/// Replace the entire simultaneous input group at a recorded tick. Rebuild
/// through the reference's visible cut, even on a partial replay. The caller
/// allocates a globally fresh ID. On failure no partial child is returned.
pub fn branch_at(
    reference: &Run<Package>,
    tick: u64,
    id: u64,
    reason: &str,
    replacement: Frame,
    continuation: Continuation,
) -> Result<Run<Package>, BranchError> {
    // Package commits exactly one frame per tick from zero. A replay cursor
    // may retain later journal entries that restore alone would admit.
    let end = reference.state().next_tick();
    let cut =
        usize::try_from(tick).ok().filter(|&n| n < reference.cut()).ok_or(BranchError::NoRecordedTick { tick, end })?;
    if reference.branch().is_some_and(|parent| parent.parent == id) {
        return Err(BranchError::InvalidRun(RunError::InvalidBranch));
    }
    let start = Run::new(reference.id(), reference.model().clone()).checkpoint();
    let prefix = reference.restore(&start, cut).map_err(BranchError::InvalidRun)?;
    let mut child = prefix.fork_writer(id, reason).map_err(BranchError::InvalidRun)?;
    child.advance(replacement).map_err(|error| BranchError::Rejected { tick, error })?;
    for entry in reference.commits().skip(cut + 1) {
        let tick = entry.stamp.tick;
        if continuation == Continuation::Autonomous {
            if entry.input != Frame::default() {
                return Err(BranchError::LaterInput { tick });
            }
            if let Some(actor) = child.state().manual_roles().find(|&actor| child.model().playable(actor, tick)) {
                return Err(BranchError::ManualControl { tick, actor });
            }
        }
        child.advance(entry.input.clone()).map_err(|error| BranchError::Rejected { tick, error })?;
    }
    Ok(child)
}

/// Advance an idle world to the cut just before `next_tick`. For a live
/// session the host must admit the actual inputs one group at a time.
pub fn simulate_until(run: &mut Run<Package>, next_tick: u64) -> Result<(), RunError<String>> {
    if next_tick < run.state().next_tick() || next_tick > run.model().duration() {
        return Err(RunError::InvalidCut);
    }
    while run.state().next_tick() < next_tick {
        run.advance(Frame::default())?;
    }
    Ok(())
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Comparison {
    pub shared_commits: usize,
    /// Differences in role inputs only. The map as a whole is private to the author.
    pub first_perceptions: std::collections::BTreeMap<u64, crate::PerceptionChange>,
    pub first_sound: Option<Difference<Sound>>,
    pub first_heard: Option<Difference<Heard>>,
    /// Personal feedback in the author record, including superseded attempts.
    pub first_feedback: Option<Difference<Feedback>>,
    pub first_event: Option<Difference<Event>>,
    /// Compares the proving facts. Original outcomes can be identical
    /// when the same local ID denotes different events in the two runs.
    pub first_outcome_difference: Option<Difference<Outcome>>,
    /// Only changes between pending, met and expired, in objective ID order.
    pub changed_objectives: Vec<u64>,
}

// Package commits once per tick. Run::commits maps a slice, so nth
// jumps directly to the receipt. Event IDs are contiguous within it.
fn witness(run: &Run<Package>, tick: u64, id: u64) -> Option<&Event> {
    let receipt = &run.commits().nth(usize::try_from(tick).ok()?)?.receipt;
    let offset = id.checked_sub(receipt.events.first()?.id)?;
    receipt.events.get(usize::try_from(offset).ok()?).filter(|e| e.id == id && e.tick == tick)
}

fn same_proof(left: &Run<Package>, a: &Status, right: &Run<Package>, b: &Status) -> bool {
    let (Status::Met { event: x, tick: t }, Status::Met { event: y, tick: u }) = (a, b) else {
        return a == b;
    };
    t == u
        && witness(left, *t, *x).zip(witness(right, *u, *y)).is_some_and(|(x, y)| {
            x.actor == y.actor
                && x.place == y.place
                && x.verb == y.verb
                && x.recipient == y.recipient
                && x.object == y.object
        })
}

/// Report the common prefix independently of the first difference in each
/// projection. Comparison does not treat the absence of an event as a receipt.
pub fn compare(left: &Run<Package>, right: &Run<Package>) -> Result<Comparison, RunError<String>> {
    if left.model() != right.model() {
        return Err(RunError::WrongModel);
    }
    if left.cut() != right.cut() {
        return Err(RunError::InvalidCut);
    }
    let shared_commits = left.commits().zip(right.commits()).take_while(|(a, b)| a == b).count();
    fn heard(run: &Run<Package>) -> impl Iterator<Item = &Heard> {
        run.commits().flat_map(|c| &c.receipt.heard)
    }
    fn sounds(run: &Run<Package>) -> impl Iterator<Item = &Sound> {
        run.commits().flat_map(|c| &c.receipt.sounds)
    }
    fn feedback(run: &Run<Package>) -> impl Iterator<Item = &Feedback> {
        run.commits().flat_map(|c| &c.receipt.feedback)
    }
    fn facts(run: &Run<Package>) -> impl Iterator<Item = &Event> {
        run.commits().flat_map(|c| &c.receipt.events)
    }
    fn outcomes(run: &Run<Package>) -> impl Iterator<Item = &Outcome> {
        run.commits().next_back().into_iter().flat_map(|c| &c.receipt.outcomes)
    }
    fn owned<T: Clone>(d: Difference<&T>) -> Difference<T> {
        Difference { index: d.index, left: d.left.cloned(), right: d.right.cloned() }
    }
    // Equal models and cuts give two empty projections or two complete
    // outcome lists in the same authored order. Only membership uses hashing.
    let mut changed = HashSet::new();
    let mut first_outcome_difference = None;
    for (index, (a, b)) in outcomes(left).zip(outcomes(right)).enumerate() {
        debug_assert_eq!(a.objective, b.objective);
        if std::mem::discriminant(&a.status) != std::mem::discriminant(&b.status) {
            changed.insert(a.objective);
        }
        if first_outcome_difference.is_none() && !same_proof(left, &a.status, right, &b.status) {
            first_outcome_difference = Some(Difference { index, left: Some(a.clone()), right: Some(b.clone()) });
        }
    }
    let changed_objectives =
        left.model().program.objectives.keys().copied().filter(|id| changed.contains(id)).collect();
    Ok(Comparison {
        shared_commits,
        first_perceptions: crate::perceptions::first_changes(left, right, shared_commits),
        first_sound: first_difference(sounds(left), sounds(right)).map(owned),
        first_heard: first_difference(heard(left), heard(right)).map(owned),
        first_feedback: if left.model().has_outcome_memories && shared_commits < left.cut() {
            first_difference(feedback(left), feedback(right)).map(owned)
        } else {
            None
        },
        first_event: first_difference(facts(left), facts(right)).map(owned),
        first_outcome_difference,
        changed_objectives,
    })
}
