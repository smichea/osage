// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Optional local clock for one reading. Access windows affect the
//! topology before placement. Cutoffs restrict objective windows.
//! Neither rule supplies an actor's knowledge.

use crate::{
    BuildError, Draft, Objective,
    build::invalid,
    history::{Calendar, WorldSlice, civil},
    spatial::{Construction, Opening},
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CivilPlan {
    pub rules: civil::Rules,
    pub at: civil::Moment,
    pub evidence: Vec<u64>,
    #[serde(default)]
    pub cutoffs: Vec<Cutoff>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub access: Vec<AccessHours>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Cutoff {
    pub objective: u64,
    pub before: civil::Moment,
    pub evidence: Vec<u64>,
}

/// All the allowed local hours of a single directed crossing.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct AccessHours {
    pub link: u64,
    pub intervals: Vec<CivilInterval>,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CivilInterval {
    pub opens: civil::Moment,
    pub closes: civil::Moment,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ResolvedInterval {
    pub opens: civil::Instant,
    pub closes: civil::Instant,
}

/// The author's clocks and the compiled openings of a directed link.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Passage {
    pub intervals: Vec<ResolvedInterval>,
    pub openings: Vec<Opening>,
    pub assertions: Vec<u64>,
}

/// Exclusive civil bound and elapsed budget, retained for author review.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deadline {
    pub before: civil::Instant,
    pub elapsed: u64,
    pub budget_end: u64,
    pub end: u64,
    pub assertions: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Timeline {
    pub clock: civil::Clock,
    pub deadlines: BTreeMap<u64, Deadline>,
    pub access: BTreeMap<u64, Passage>,
}

impl CivilPlan {
    pub(super) fn resolve(
        &self,
        draft: &Draft,
        slice: &WorldSlice,
        construction: &mut Construction<'_>,
        mut require: impl FnMut(String, &[u64]) -> Result<(), BuildError>,
    ) -> Result<Timeline, BuildError> {
        if slice.calendar != Calendar::Gregorian || slice.date != self.rules.date.into() {
            return Err(invalid("clock.rules.date", "bind an exact Gregorian reading on the same local day"));
        }
        require("clock".into(), &self.evidence)?;
        let day = civil::Day::new(&self.rules).map_err(|why| invalid("clock.rules", why.to_string()))?;
        let clock = civil::Clock::new(day, self.at, draft.ticks_per_second, draft.duration)
            .map_err(|why| invalid("clock.at", why.to_string()))?;
        let objectives: BTreeMap<_, _> = draft.objectives.iter().map(|o| (o.id, o)).collect();
        let mut deadlines = BTreeMap::new();
        for row in &self.cutoffs {
            let path = format!("clock.cutoffs[{}]", row.objective);
            require(path.clone(), &row.evidence)?;
            let objective = objectives.get(&row.objective).ok_or_else(|| invalid(&path, "unknown objective"))?;
            if objective.end > draft.duration || objective.start >= objective.end {
                return Err(invalid(&path, "invalid original mission window"));
            }
            let elapsed = clock.tick_of(row.before).map_err(|why| invalid(&path, why.to_string()))?;
            let end = elapsed.min(objective.end);
            if end <= objective.start {
                return Err(invalid(path, "no eligible tick before the civil deadline"));
            }
            let before = clock.day().resolve(row.before).map_err(|why| invalid(&path, why.to_string()))?;
            let assertions =
                self.evidence.iter().chain(&row.evidence).copied().collect::<BTreeSet<_>>().into_iter().collect();
            let limit = Deadline { before, elapsed, budget_end: objective.end, end, assertions };
            if deadlines.insert(row.objective, limit).is_some() {
                return Err(invalid(path, "duplicate civil deadline"));
            }
        }
        let mut access = BTreeMap::new();
        for row in &self.access {
            let path = format!("clock.access[{}]", row.link);
            if access.contains_key(&row.link) {
                return Err(invalid(path, "duplicate rule for one link"));
            }
            require(path.clone(), &row.evidence)?;
            let mut intervals = Vec::new();
            let mut hours = Vec::new();
            for (i, interval) in row.intervals.iter().enumerate() {
                let bad = |why: civil::Error| invalid(format!("{path}.intervals[{i}]"), why.to_string());
                let start = clock.tick_offset(interval.opens).map_err(bad)?;
                let end = clock.tick_offset(interval.closes).map_err(bad)?;
                if end <= start {
                    return Err(invalid(
                        format!("{path}.intervals[{i}]"),
                        "closing must follow opening in elapsed time",
                    ));
                }
                intervals.push(ResolvedInterval {
                    opens: clock.day().resolve(interval.opens).map_err(bad)?,
                    closes: clock.day().resolve(interval.closes).map_err(bad)?,
                });
                let opens = start.max(0) as u64;
                let closes = (end.max(0) as u64).min(clock.duration());
                if opens < closes {
                    hours.push(Opening { opens, closes });
                }
            }
            let support = self.evidence.iter().chain(&row.evidence).copied().collect::<Vec<_>>();
            let link =
                construction.restrict(row.link, &hours, &support).map_err(|why| invalid(&path, why.to_string()))?;
            let openings = link.openings.clone().expect("a restricted link always has an explicit schedule");
            access.insert(link.id, Passage { intervals, openings, assertions: link.evidence.clone() });
        }
        Ok(Timeline { clock, deadlines, access })
    }
}

impl Timeline {
    pub(super) fn apply(&self, objectives: &mut [Objective]) {
        for o in objectives {
            if let Some(deadline) = self.deadlines.get(&o.id) {
                o.end = deadline.end;
            }
        }
    }

    pub fn report(&self) -> String {
        let start = self.clock.at(0).expect("positive clock duration").instant;
        let mut lines =
            vec![format!("Clock · {} @ {} · tick 0 = {}", self.clock.day().zone(), self.clock.day().edition(), start)];
        for (id, limit) in &self.deadlines {
            lines.push(format!(
                "Objective {id} · before {} · tick {} · budget {} · effective end {} · assertions {:?}",
                limit.before, limit.elapsed, limit.budget_end, limit.end, limit.assertions
            ));
        }
        for (id, passage) in &self.access {
            lines.push(format!("Link {id} · civil access · assertions {:?}", passage.assertions));
            for span in &passage.intervals {
                lines.push(format!("  {} to {}", span.opens, span.closes));
            }
            let hours =
                passage.openings.iter().map(|span| format!("[{}, {})", span.opens, span.closes)).collect::<Vec<_>>();
            let effective = if hours.is_empty() { "closed".to_owned() } else { hours.join(", ") };
            lines.push(format!("  Effective ticks · {effective}"));
        }
        lines.join("\n")
    }
}
