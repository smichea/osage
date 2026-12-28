// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! In-memory history of one authority. A cut is the count of whole
//! transactions included, even when two transactions share a tick.
//! Checkpoints, inputs and receipts are private to the authority.

use std::{fmt, sync::Arc};

pub mod feasibility;
pub mod strategy;

/// The model contains the complete immutable package. Equality must
/// include all data, rules and versions that affect execution.
/// Transitions may use only the model, state and admitted input. In
/// particular, they must never call a live service or issue a device command.
pub trait Model: Eq {
    type State: Clone + Eq;
    type Input: Clone + Eq;
    type Receipt: Eq;
    type Error;

    fn start(&self) -> Self::State;

    /// Evaluate a simultaneous group on an owned trial. A refused world
    /// action may still be a valid receipt. An invalid group returns no state.
    fn transition(
        &self,
        state: Self::State,
        input: &Self::Input,
    ) -> Result<Transition<Self::State, Self::Receipt>, Self::Error>;

    /// Direct callers get the same atomic state change as a journal writer.
    /// A clone must isolate writes to the trial, including shared pages.
    fn apply(&self, state: &mut Self::State, input: &Self::Input) -> Result<(Stamp, Self::Receipt), Self::Error> {
        let next = self.transition(state.clone(), input)?;
        *state = next.state;
        Ok((next.stamp, next.receipt))
    }
}

/// A successful trial may be installed only after any host checks.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Transition<S, R> {
    pub state: S,
    pub stamp: Stamp,
    pub receipt: R,
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct Stamp {
    pub tick: u64,
    pub phase: u16,
}

#[derive(Debug, Eq, PartialEq)]
pub struct Commit<I, R> {
    /// One-based, also the cut immediately following this commit.
    pub sequence: usize,
    pub stamp: Stamp,
    pub input: I,
    pub receipt: R,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Branch {
    pub parent: u64,
    pub after: usize,
    pub reason: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RunError<E> {
    Rejected(E),
    TimeReversal,
    WrongModel,
    WrongPrefix,
    InvalidCut,
    InvalidBranch,
    NeedsFork(usize),
    Diverged(usize),
}

impl<E: fmt::Display> fmt::Display for RunError<E> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected(e) => write!(f, "transition rejected: {e}"),
            Self::TimeReversal => write!(f, "transition moves the authority clock backwards"),
            Self::WrongModel => write!(f, "checkpoint belongs to a different build"),
            Self::WrongPrefix => write!(f, "checkpoint history does not match the requested run"),
            Self::InvalidCut => write!(f, "cut is outside the available history"),
            Self::InvalidBranch => write!(f, "a fork needs a fresh ID and reason"),
            Self::NeedsFork(at) => write!(f, "changed input at commit {at} requires a fork"),
            Self::Diverged(at) => write!(f, "replay differs at commit {at}"),
        }
    }
}

impl<E: std::error::Error + 'static> std::error::Error for RunError<E> {}

type Entry<M> = Commit<<M as Model>::Input, <M as Model>::Receipt>;

/// Only a run can construct a checkpoint. Store the complete state and
/// an immutable prefix so a tick or a reused run label is never enough.
pub struct Checkpoint<M: Model> {
    model: Arc<M>,
    prefix: Vec<Arc<Entry<M>>>,
    state: M::State,
}

impl<M: Model> Checkpoint<M> {
    pub fn cut(&self) -> usize {
        self.prefix.len()
    }
}

pub struct Run<M: Model> {
    id: u64,
    branch: Option<Branch>,
    model: Arc<M>,
    state: M::State,
    history: Vec<Arc<Entry<M>>>,
    cursor: usize,
    replay_only: bool,
}

impl<M: Model> Run<M> {
    pub fn new(id: u64, model: M) -> Self {
        Self {
            id,
            branch: None,
            state: model.start(),
            model: Arc::new(model),
            history: vec![],
            cursor: 0,
            replay_only: false,
        }
    }

    pub fn id(&self) -> u64 {
        self.id
    }

    pub fn branch(&self) -> Option<&Branch> {
        self.branch.as_ref()
    }

    /// A replay cursor may only verify previously committed input.
    pub fn is_replay(&self) -> bool {
        self.replay_only
    }

    /// Seal an independently reconstructed run before exposing it as
    /// a historical cursor. Future extension requires a fresh branch.
    pub fn into_replay(mut self) -> Self {
        self.replay_only = true;
        self
    }

    pub fn model(&self) -> &M {
        &self.model
    }

    /// Authority-only state, including pending work and private memory.
    pub fn state(&self) -> &M::State {
        &self.state
    }

    pub fn cut(&self) -> usize {
        self.cursor
    }

    /// Only the included prefix is visible on a restored run.
    pub fn commits(&self) -> impl DoubleEndedIterator<Item = &Entry<M>> + ExactSizeIterator {
        self.history[..self.cursor].iter().map(Arc::as_ref)
    }

    /// At a historical cut, replay requires the exact recorded input.
    /// Changed input is admissible on a new branch only.
    pub fn advance(&mut self, input: M::Input) -> Result<&Entry<M>, RunError<M::Error>> {
        let sequence = self.cursor + 1;
        let recorded = self.history.get(self.cursor);
        if recorded.map_or(self.replay_only, |entry| entry.input != input) {
            return Err(RunError::NeedsFork(sequence));
        }
        let Transition { state, stamp, receipt } =
            self.model.transition(self.state.clone(), &input).map_err(RunError::Rejected)?;
        if self.commits().next_back().is_some_and(|prior| stamp < prior.stamp) {
            return Err(RunError::TimeReversal);
        }
        let entry = Commit { sequence, stamp, input, receipt };
        if let Some(expected) = recorded {
            if **expected != entry {
                return Err(RunError::Diverged(sequence));
            }
        } else {
            self.history.push(Arc::new(entry));
        }
        self.state = state;
        self.cursor = sequence;
        Ok(&self.history[sequence - 1])
    }

    pub fn checkpoint(&self) -> Checkpoint<M> {
        Checkpoint {
            model: self.model.clone(),
            prefix: self.history[..self.cursor].to_vec(),
            state: self.state.clone(),
        }
    }

    /// Replay recorded causes from a compatible checkpoint up to the requested
    /// cut. Old receipts are comparisons, never replacement outcomes.
    /// A replay cursor must fork before extending beyond the recorded end.
    pub fn restore(&self, saved: &Checkpoint<M>, through: usize) -> Result<Self, RunError<M::Error>> {
        if saved.model != self.model {
            return Err(RunError::WrongModel);
        }
        if through > self.history.len() || saved.cut() > through {
            return Err(RunError::InvalidCut);
        }
        if self.history[..saved.cut()] != saved.prefix {
            return Err(RunError::WrongPrefix);
        }
        let mut result = Self {
            id: self.id,
            branch: self.branch.clone(),
            model: self.model.clone(),
            state: saved.state.clone(),
            history: self.history.clone(),
            cursor: saved.cut(),
            replay_only: true,
        };
        for entry in &self.history[saved.cut()..through] {
            result.advance(entry.input.clone())?;
        }
        if through == self.cursor && result.state != self.state {
            return Err(RunError::Diverged(through));
        }
        Ok(result)
    }

    /// Open a new live history at this cut. No tick is consumed. A region
    /// can admit a new controller before it supplies the first input.
    /// The host assigns globally fresh IDs.
    pub fn fork_writer(&self, id: u64, reason: &str) -> Result<Self, RunError<M::Error>> {
        if id == self.id || reason.trim().is_empty() {
            return Err(RunError::InvalidBranch);
        }
        Ok(Self {
            id,
            branch: Some(Branch { parent: self.id, after: self.cursor, reason: reason.into() }),
            model: self.model.clone(),
            state: self.state.clone(),
            history: self.history[..self.cursor].to_vec(),
            cursor: self.cursor,
            replay_only: false,
        })
    }

    /// Preserve the prefix, discard the entire suffix, and commit exactly
    /// the specified intervention.
    pub fn fork(&self, id: u64, reason: &str, intervention: M::Input) -> Result<Self, RunError<M::Error>> {
        let mut child = self.fork_writer(id, reason)?;
        child.advance(intervention)?;
        Ok(child)
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Difference<T> {
    /// Zero-based index in the compared projections.
    pub index: usize,
    pub left: Option<T>,
    pub right: Option<T>,
}

/// Compare ordered projections (commits, observations, outcomes, etc.).
/// An absent suffix is itself a difference.
pub fn first_difference<T: PartialEq>(
    left: impl IntoIterator<Item = T>,
    right: impl IntoIterator<Item = T>,
) -> Option<Difference<T>> {
    let (mut a, mut b) = (left.into_iter(), right.into_iter());
    for index in 0.. {
        let (left, right) = (a.next(), b.next());
        if left != right {
            return Some(Difference { index, left, right });
        }
        left.as_ref()?;
    }
    None
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod retention;
