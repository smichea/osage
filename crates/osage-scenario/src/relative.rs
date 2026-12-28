// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Elapsed time from a named origin, independent of civil calendars.
//! All choices and explanations belong to the author.

use crate::{
    BuildError, Draft, Look, Objective, Timeline,
    build::invalid,
    history::relative::{Choice, Schedule, Sequence},
    spatial::{Construction, Opening},
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    pub sequence: Sequence,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub choices: Vec<Choice>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cutoffs: Vec<Cutoff>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub access: Vec<Access>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub watches: Vec<Watch>,
}

/// Objective must be completed strictly before this mark.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Cutoff {
    pub objective: u64,
    pub before: u64,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Access {
    pub link: u64,
    pub intervals: Vec<Interval>,
    pub evidence: Vec<u64>,
}

/// Limit an existing deliberate search. Do not prescribe a sighting.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Watch {
    pub look: u64,
    pub interval: Interval,
    pub evidence: Vec<u64>,
}

/// Both endpoints are mark IDs. Mark zero is the origin.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Interval {
    pub opens: u64,
    pub closes: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deadline {
    pub before: u64,
    pub budget_end: u64,
    pub end: u64,
    pub assertions: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Passage {
    pub intervals: Vec<Interval>,
    pub openings: Vec<Opening>,
    pub assertions: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ObservationWindow {
    pub interval: Interval,
    pub opens: u64,
    pub closes: u64,
    pub assertions: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Resolved {
    pub schedule: Schedule,
    pub deadlines: BTreeMap<u64, Deadline>,
    pub access: BTreeMap<u64, Passage>,
    pub watches: BTreeMap<u64, ObservationWindow>,
}

struct Clock<'a> {
    schedule: &'a Schedule,
    hz: u32,
    duration: u64,
}

impl Clock<'_> {
    fn tick(&self, path: &str, id: u64, support: &mut BTreeSet<u64>) -> Result<i128, BuildError> {
        let mark = self.schedule.marks().get(&id).ok_or_else(|| invalid(path, format!("unknown mark {id}")))?;
        let range = mark.remaining;
        let seconds = range.exact().ok_or_else(|| {
            invalid(
                path,
                format!(
                    "mark {id} ({}) remains between {} and {} seconds, review a choice",
                    mark.label, range.earliest, range.latest
                ),
            )
        })?;
        support.extend(self.schedule.support(id).expect("known mark").assertions);
        Ok(i128::from(seconds) * i128::from(self.hz))
    }

    fn clip(&self, tick: i128) -> u64 {
        tick.clamp(0, i128::from(self.duration)) as u64
    }

    fn opening(
        &self,
        path: &str,
        interval: Interval,
        support: &mut BTreeSet<u64>,
    ) -> Result<Option<Opening>, BuildError> {
        let start = self.tick(path, interval.opens, support)?;
        let end = self.tick(path, interval.closes, support)?;
        if end <= start {
            return Err(invalid(path, "closing must follow opening"));
        }
        let (opens, closes) = (self.clip(start), self.clip(end));
        Ok((opens < closes).then_some(Opening { opens, closes }))
    }
}

impl Plan {
    /// Apply relative hours after the plan, boarding and civil restrictions,
    /// before the first placement or route. Check even unused constraints.
    pub(super) fn resolve(
        &self,
        draft: &Draft,
        construction: &mut Construction<'_>,
        mut civil: Option<&mut Timeline>,
        mut require: impl FnMut(String, &[u64]) -> Result<(), BuildError>,
    ) -> Result<Resolved, BuildError> {
        require("relative.origin".into(), &self.sequence.evidence)?;
        for span in &self.sequence.spans {
            require(format!("relative.spans[{}]", span.id), &span.evidence)?;
        }
        let schedule = self.sequence.resolve(&self.choices).map_err(|why| invalid("relative", why.to_string()))?;
        let clock = Clock { schedule: &schedule, hz: draft.ticks_per_second, duration: draft.duration };
        let objectives: BTreeMap<_, _> = draft.objectives.iter().map(|o| (o.id, o)).collect();
        let mut deadlines = BTreeMap::new();
        for row in &self.cutoffs {
            let path = format!("relative.cutoffs[{}]", row.objective);
            require(path.clone(), &row.evidence)?;
            let objective = objectives.get(&row.objective).ok_or_else(|| invalid(&path, "unknown objective"))?;
            if objective.end > draft.duration || objective.start >= objective.end {
                return Err(invalid(path, "invalid original mission window"));
            }
            let mut proof: BTreeSet<_> = row.evidence.iter().copied().collect();
            let elapsed = clock.tick(&path, row.before, &mut proof)?;
            let mut end = objective.end.min(clock.clip(elapsed));
            if let Some(limit) = civil.as_deref_mut().and_then(|t| t.deadlines.get_mut(&row.objective)) {
                end = end.min(limit.end);
                proof.extend(&limit.assertions);
                limit.end = end;
                limit.assertions = proof.iter().copied().collect();
            }
            if end <= objective.start {
                return Err(invalid(path, "no eligible tick before the relative deadline"));
            }
            let limit = Deadline {
                before: row.before,
                budget_end: objective.end,
                end,
                assertions: proof.into_iter().collect(),
            };
            if deadlines.insert(row.objective, limit).is_some() {
                return Err(invalid(path, "duplicate relative deadline"));
            }
        }
        let mut access = BTreeMap::new();
        for row in &self.access {
            let path = format!("relative.access[{}]", row.link);
            if access.contains_key(&row.link) {
                return Err(invalid(path, "duplicate access rule for one link"));
            }
            require(path.clone(), &row.evidence)?;
            let mut proof: BTreeSet<_> = row.evidence.iter().copied().collect();
            let mut hours = vec![];
            for (i, &interval) in row.intervals.iter().enumerate() {
                if let Some(window) = clock.opening(&format!("{path}.intervals[{i}]"), interval, &mut proof)? {
                    hours.push(window);
                }
            }
            let evidence = proof.into_iter().collect::<Vec<_>>();
            let link =
                construction.restrict(row.link, &hours, &evidence).map_err(|why| invalid(&path, why.to_string()))?;
            let openings = link.openings.clone().expect("restricted opening hours");
            if let Some(rule) = civil.as_deref_mut().and_then(|t| t.access.get_mut(&row.link)) {
                rule.openings.clone_from(&openings);
                rule.assertions.clone_from(&link.evidence);
            }
            access.insert(
                link.id,
                Passage { intervals: row.intervals.clone(), openings, assertions: link.evidence.clone() },
            );
        }
        let watches = self.windows(draft, &clock, require)?;
        Ok(Resolved { schedule, deadlines, access, watches })
    }

    fn windows(
        &self,
        draft: &Draft,
        clock: &Clock<'_>,
        mut require: impl FnMut(String, &[u64]) -> Result<(), BuildError>,
    ) -> Result<BTreeMap<u64, ObservationWindow>, BuildError> {
        let mut watches = BTreeMap::new();
        if self.watches.is_empty() {
            return Ok(watches);
        }
        let looks: BTreeMap<_, _> = draft.looks.iter().map(|l| (l.id, l)).collect();
        for row in &self.watches {
            let path = format!("relative.watches[{}]", row.look);
            require(path.clone(), &row.evidence)?;
            let look = looks.get(&row.look).ok_or_else(|| invalid(&path, "unknown look"))?;
            let search = look.search.ok_or_else(|| invalid(&path, "a watch requires a deliberate search"))?;
            if search.before <= look.tick || search.before > draft.duration {
                return Err(invalid(&path, "invalid original search window"));
            }
            let mut proof: BTreeSet<_> = row.evidence.iter().copied().collect();
            let empty = || invalid(&path, "no eligible tick for the watch");
            let window = clock.opening(&path, row.interval, &mut proof)?.ok_or_else(empty)?;
            let opens = window.opens.max(look.tick);
            let closes = window.closes.min(search.before);
            if opens >= closes {
                return Err(empty());
            }
            proof.extend(&look.evidence);
            let limit =
                ObservationWindow { interval: row.interval, opens, closes, assertions: proof.into_iter().collect() };
            if watches.insert(row.look, limit).is_some() {
                return Err(invalid(path, "duplicate watch for one search"));
            }
        }
        Ok(watches)
    }
}

impl Resolved {
    pub(super) fn apply(&self, objectives: &mut [Objective]) {
        for o in objectives {
            if let Some(d) = self.deadlines.get(&o.id) {
                o.end = o.end.min(d.end);
            }
        }
    }

    pub(super) fn restrict(&self, look: &mut Look) {
        if let Some(w) = self.watches.get(&look.id) {
            look.tick = w.opens;
            look.search.as_mut().expect("watch on a deliberate search").before = w.closes;
            look.evidence.clone_from(&w.assertions);
        }
    }

    pub fn report(&self) -> String {
        let mut lines = vec!["Relative events · elapsed seconds from tick zero".to_string()];
        for (id, m) in self.schedule.marks() {
            let v = m.source;
            let r = m.remaining;
            let note = m.choice.as_ref().map(|c| format!(" · chosen because {}", c.rationale)).unwrap_or_default();
            let proof = self.schedule.support(*id).expect("known mark");
            lines.push(format!(
                "  Mark {id} · {} · source [{}, {}] s · remaining [{}, {}] s{note} · spans {:?} · choices {:?} · assertions {:?}",
                m.label, v.earliest,v.latest,r.earliest,r.latest,proof.spans,proof.choices,proof.assertions));
        }
        for (id, d) in &self.deadlines {
            lines.push(format!(
                "Objective {id} · before mark {} · budget {} · effective end {} · assertions {:?}",
                d.before, d.budget_end, d.end, d.assertions
            ));
        }
        for (id, p) in &self.access {
            let spans = p.openings.iter().map(|o| format!("[{}, {})", o.opens, o.closes)).collect::<Vec<_>>();
            let hours = if spans.is_empty() { "closed".to_owned() } else { spans.join(", ") };
            lines
                .push(format!("Link {id} · relative access · effective ticks {hours} · assertions {:?}", p.assertions));
        }
        for (id, w) in &self.watches {
            lines.push(format!(
                "Look {id} · watch from mark {} to {} · effective ticks [{}, {}) · assertions {:?}",
                w.interval.opens, w.interval.closes, w.opens, w.closes, w.assertions
            ));
        }
        lines.join("\n")
    }
}
