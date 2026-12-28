// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Author-only queries. Scope describes possible travel, a trial
//! asks which objective commitments actually occur in a fixed menu.

use super::{
    Frame, Medium, Package,
    mission::Status,
    run::feasibility::{Choice, Limits, Report, search},
    spatial::scope::{Dependencies, Scope, ScopeError},
};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

/// A finite experiment. Unlisted ticks have exactly one empty frame.
/// Changing the menu changes the question without changing the model.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Trial {
    pub objectives: Vec<u64>,
    pub attempts: usize,
    #[serde(default)]
    pub choices: Vec<Alternatives>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Alternatives {
    pub tick: u64,
    /// Each option is one complete group, including simultaneous inputs.
    pub frames: Vec<Frame>,
}

impl Package {
    /// Construction needs for the whole mission. Additional dependencies
    /// can pin incoming events. They do not create an observation or route.
    pub fn scope(&self, mut extra: Dependencies) -> Result<Scope, ScopeError> {
        let mut actors = Vec::new();
        for (&actor, member) in &self.cast {
            if member.mobile {
                actors.push(actor);
            } else {
                extra.pinned.push(self.space().people()[&actor].at);
            }
            extra.pinned.extend(member.goals.iter().flat_map(|g| g.targets.iter().map(|t| t.target)));
        }
        extra.pinned.extend(self.space().witnesses().keys().map(|trip| trip.to));
        extra.pinned.extend(self.program.objectives.values().filter_map(|o| o.place));
        extra.visible.extend(self.looks.values().map(|look| look.target));
        for signal in self.signals.values() {
            let question = signal.inquiry.as_ref().map(|q| q.medium);
            for channel in std::iter::once(signal.medium).chain(question) {
                if let Medium::Directed { from, to } = channel {
                    extra.audible.extend([from, to]);
                }
            }
        }
        self.space().scope(self.duration(), &actors, &extra)
    }

    /// A contradiction is confined to the declared alternatives and this
    /// package's duration. A witness is a private prefix of actual inputs.
    pub fn assess(&self, trial: &Trial) -> Result<Report<Frame>, String> {
        let horizon = usize::try_from(self.duration()).map_err(|_| "trial duration exceeds this host")?;
        let goals: BTreeSet<_> = trial.objectives.iter().copied().collect();
        if goals.is_empty()
            || goals.len() != trial.objectives.len()
            || goals.iter().any(|id| !self.program.objectives.contains_key(id))
        {
            return Err("select one or more distinct objectives from the package".into());
        }
        let mut menu = BTreeMap::new();
        for row in &trial.choices {
            if row.tick >= self.duration() || row.frames.is_empty() || menu.insert(row.tick, &row.frames).is_some() {
                return Err(format!("invalid or repeated choice at tick {}", row.tick));
            }
        }
        Ok(search(
            self,
            Limits { horizon, attempts: trial.attempts },
            |_, state, index| match menu.get(&state.next_tick()) {
                Some(frames) => frames.get(index).cloned().map_or(Choice::Exhaustive, Choice::Input),
                None if index == 0 => Choice::Input(Frame::default()),
                None => Choice::Exhaustive,
            },
            |_, _, receipt| {
                receipt.is_some_and(|r| {
                    r.outcomes
                        .iter()
                        .filter(|o| goals.contains(&o.objective) && matches!(o.status, Status::Met { .. }))
                        .count()
                        == goals.len()
                })
            },
        ))
    }
}
