// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Recorded immediate supports for an author's private audit.
//! An edge is an input used by this decision. It does not imply that
//! changing the input would necessarily change the final outcome.

mod audit;
pub use audit::{Audit, Phase, Position};

use super::{
    Package, Receipt,
    mission::{self, Status},
    run::Run,
};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, Debug, Eq, Hash, Ord, PartialEq, PartialOrd, serde::Serialize)]
pub enum Cause {
    Observation(u64),
    /// A report reached the listener or observer but did not enter memory.
    Reception(u64),
    Sound(u64),
    /// A listening scene keyed by its lowest supporting sound ID.
    Lesson(u64),
    /// A player's private decision to ask. Contact is a separate event.
    Ask {
        tick: u64,
        actor: u64,
    },
    Question(u64),
    QuestionHeard(u64),
    Dispatch(u64),
    /// A named origin and its translation. The parent identifies the supporting account.
    Citation {
        signal: u64,
        origin: u64,
        cited_as: u64,
    },
    /// The author can inspect each decision to withhold a known account.
    Withheld {
        signal: u64,
        tick: u64,
    },
    /// An actual dispatch with a chosen meaning different from that held.
    Contradiction {
        signal: u64,
        believed: u64,
        said: u64,
    },
    /// A player's speech attempt based on a belief held at both cuts.
    Statement {
        tick: u64,
        actor: u64,
    },
    /// Comparison of a delivered statement with personal evidence.
    Assessment(u64),
    /// A time budget inferred from past completed journeys.
    TravelEstimate {
        tick: u64,
        actor: u64,
        goal: u64,
    },
    /// Commitment to stay for someone absent on the first attempt.
    WaitForRecipient {
        tick: u64,
        actor: u64,
    },
    Attempt {
        tick: u64,
        actor: u64,
    },
    Event(u64),
    Objective(u64),
    /// A personal outcome, resolved once in this person's agenda.
    GoalResult {
        actor: u64,
        goal: u64,
    },
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Support {
    /// Negative ticks are earlier than the mission's opening.
    pub tick: i128,
    pub parents: Vec<Cause>,
    pub assertions: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Explanation {
    pub selected: Cause,
    pub steps: BTreeMap<Cause, Support>,
    /// Private spatial supports, separate from the recorded inputs to
    /// decisions. Their own causes are included in the steps above.
    pub positions: BTreeMap<Cause, Vec<Position>>,
}

impl Receipt {
    pub(crate) fn record(&mut self, cause: Cause, tick: u64, parents: Vec<Cause>, basis: &[u64]) {
        let assertions = basis.iter().copied().collect::<BTreeSet<_>>().into_iter().collect();
        self.supports.insert(cause, Support { tick: tick.into(), parents, assertions });
    }
}

/// Inspect the accepted prefix of an authority run. Empty histories
/// have no sealed tick to diagnose. The result belongs to the author.
pub fn diagnose(run: &Run<Package>, objective: u64) -> Result<mission::Diagnosis, String> {
    let now = run.commits().next_back().ok_or("no committed tick")?.stamp.tick;
    let events: Vec<_> = run.commits().flat_map(|c| c.receipt.events.iter().cloned()).collect();
    run.model().program().diagnose(objective, &events, now)
}

/// Follow only the selected evidence in the included prefix. Return
/// nothing for an unseen observation, a pending or failed objective,
/// or a broken chain. No future entry is examined.
pub fn explain(run: &Run<Package>, selected: Cause) -> Option<Explanation> {
    Audit::new(run).explain(selected)
}
