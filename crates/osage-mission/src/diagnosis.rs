// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Author-side inspection of one objective in an accepted prefix.

use crate::{Event, Mission, Outcome, Status};

/// Relation of an accepted event to the objective's half-open interval.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub enum Timing {
    Early,
    InWindow,
    Late,
}

/// An event matching all field filters but failing time or prerequisite checks.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Miss {
    pub event: u64,
    pub tick: u64,
    pub timing: Timing,
    /// Direct prerequisites without a strictly earlier witness, in author order.
    pub missing: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Diagnosis {
    pub outcome: Outcome,
    pub start: u64,
    pub end: u64,
    /// Direct prerequisites still unmet through the supplied cut.
    pub unmet: Vec<u64>,
    /// All matching misses in commit order before the first success, if any.
    pub candidates: Vec<Miss>,
}

impl Mission {
    /// Inspect accepted events through `now` inclusive without changing a cursor.
    /// An empty candidate list gives no evidence about uncommitted actions.
    /// The caller controls access to the private event IDs and checks completeness.
    pub fn diagnose(&self, objective: u64, events: &[Event], now: u64) -> Result<Diagnosis, String> {
        let index = self
            .0
            .objectives
            .iter()
            .position(|o| o.id == objective)
            .ok_or_else(|| format!("unknown objective {objective}"))?;
        let goal = &self.0.objectives[index];
        let outcomes = self.evaluate(events, now)?;
        let outcome = outcomes[index].clone();
        // A first witness never changes. Its ID suffices to inspect the state
        // before a candidate's entire group, even at the same tick.
        let missing = |before: Option<u64>| {
            self.0.prerequisites[index]
                .iter()
                .filter_map(|&p| {
                    let prior = &outcomes[p];
                    match prior.status {
                        Status::Met { event, .. } if before.is_none_or(|id| event < id) => None,
                        _ => Some(prior.objective),
                    }
                })
                .collect()
        };
        let mut candidates = Vec::new();
        for candidate in events {
            if matches!(outcome.status, Status::Met { event, .. } if event == candidate.id) {
                break;
            }
            if !goal.accepts_event_fields(candidate) {
                continue;
            }
            let timing = if candidate.tick < goal.start {
                Timing::Early
            } else if candidate.tick >= goal.end {
                Timing::Late
            } else {
                Timing::InWindow
            };
            candidates.push(Miss {
                event: candidate.id,
                tick: candidate.tick,
                timing,
                missing: missing(Some(candidate.first_id())),
            });
        }
        Ok(Diagnosis { outcome, start: goal.start, end: goal.end, unmet: missing(None), candidates })
    }
}
