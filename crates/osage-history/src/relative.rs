// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! A dated reading can order observations, deadlines and access relative
//! to an event at tick zero, without assigning that event a UTC instant.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

mod bounds;
use bounds::{Graph, Limits};

/// Mark zero is the origin. Every other mark has a name of its own.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Sequence {
    pub origin: String,
    pub evidence: Vec<u64>,
    pub marks: Vec<Mark>,
    pub spans: Vec<Span>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Mark {
    pub id: u64,
    pub label: String,
}

/// Inclusive bounds on time(to) - time(from) in whole elapsed seconds.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Span {
    pub id: u64,
    pub from: u64,
    pub to: u64,
    pub min_seconds: i64,
    pub max_seconds: i64,
    pub evidence: Vec<u64>,
}

/// An author can pin one or more events without editing any source.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    pub mark: u64,
    pub seconds: i64,
    pub rationale: String,
    pub approved: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Window {
    pub earliest: i64,
    pub latest: i64,
}

impl Window {
    pub fn exact(self) -> Option<i64> {
        (self.earliest == self.latest).then_some(self.earliest)
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Resolved {
    pub label: String,
    pub source: Window,
    pub remaining: Window,
    pub choice: Option<Choice>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Error {
    InvalidOrigin,
    InvalidMark(u64),
    InvalidSpan(u64),
    InvalidChoice(u64),
    Unanchored(u64),
    Conflict { mark: u64, with_choices: bool },
    OutOfRange(u64),
}

impl fmt::Display for Error {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidOrigin => write!(out, "supply an evidenced origin and at least one named mark"),
            Self::InvalidMark(id) => write!(out, "mark {id} needs a unique positive ID and a label"),
            Self::InvalidSpan(id) => write!(
                out,
                "span {id} needs a unique positive ID, two distinct known marks, ordered bounds and evidence"
            ),
            Self::InvalidChoice(id) => write!(
                out,
                "mark {id} needs a single approved choice with a reason for a known event other than the origin"
            ),
            Self::Unanchored(id) => write!(out, "no source interval connects mark {id} to the origin"),
            Self::Conflict { mark, with_choices } => {
                let what = if *with_choices { "choices and spans" } else { "source spans" };
                write!(out, "inconsistent {what} affecting mark {mark}")
            }
            Self::OutOfRange(id) => write!(out, "bounds for mark {id} exceed signed 64-bit seconds"),
        }
    }
}
impl std::error::Error for Error {}

/// References actually used to justify the bounds. There can be several
/// equally tight paths. Keep one stable witness in each direction.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Support {
    pub spans: BTreeSet<u64>,
    pub choices: BTreeSet<u64>,
    pub assertions: BTreeSet<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Schedule {
    marks: BTreeMap<u64, Resolved>,
    indices: BTreeMap<u64, usize>,
    origin_evidence: BTreeSet<u64>,
    spans: BTreeMap<u64, Span>,
    original: Limits,
    narrowed: Option<Limits>,
}

impl Schedule {
    /// Includes mark zero. Bounds for different marks are correlated.
    pub fn marks(&self) -> &BTreeMap<u64, Resolved> {
        &self.marks
    }

    pub fn support(&self, mark: u64) -> Option<Support> {
        let &i = self.indices.get(&mark)?;
        let mut support = Support { assertions: self.origin_evidence.clone(), ..Default::default() };
        if let Some(selected) = &self.narrowed {
            selected.trace(i, &mut support);
            // A pin can be a shortcut around the evidence that permitted it.
            for id in support.choices.clone() {
                self.original.trace(self.indices[&id], &mut support);
            }
        }
        self.original.trace(i, &mut support);
        for id in &support.spans {
            support.assertions.extend(&self.spans[id].evidence);
        }
        Some(support)
    }
}

impl Sequence {
    /// Solve the source alone first. A choice cannot rescue a disconnected
    /// sequence. The caller must check all evidence in the selected world.
    pub fn resolve(&self, choices: &[Choice]) -> Result<Schedule, Error> {
        if self.origin.trim().is_empty() || self.evidence.is_empty() || self.marks.is_empty() {
            return Err(Error::InvalidOrigin);
        }
        let mut names = BTreeMap::from([(0, &self.origin)]);
        for mark in &self.marks {
            if mark.label.trim().is_empty() || names.insert(mark.id, &mark.label).is_some() {
                return Err(Error::InvalidMark(mark.id));
            }
        }
        let indices: BTreeMap<_, _> = names.keys().enumerate().map(|(i, &id)| (id, i)).collect();
        let mut spans = BTreeMap::new();
        for s in &self.spans {
            if s.id == 0
                || s.min_seconds > s.max_seconds
                || s.from == s.to
                || s.evidence.is_empty()
                || !names.contains_key(&s.from)
                || !names.contains_key(&s.to)
                || spans.insert(s.id, s.clone()).is_some()
            {
                return Err(Error::InvalidSpan(s.id));
            }
        }
        let mut graph = Graph::new(&indices, spans.values());
        let original = graph.solve(false)?;
        let mut pins = BTreeMap::new();
        for c in choices {
            if c.mark == 0
                || !names.contains_key(&c.mark)
                || c.rationale.trim().is_empty()
                || !c.approved
                || pins.insert(c.mark, c).is_some()
            {
                return Err(Error::InvalidChoice(c.mark));
            }
        }
        let narrowed = if pins.is_empty() {
            None
        } else {
            for (&id, c) in &pins {
                graph.choose(indices[&id], id, c.seconds);
            }
            Some(graph.solve(true)?)
        };
        let mut marks = BTreeMap::new();
        for (id, name) in names {
            let i = indices[&id];
            marks.insert(
                id,
                Resolved {
                    label: name.clone(),
                    source: original.windows[i],
                    remaining: narrowed.as_ref().unwrap_or(&original).windows[i],
                    choice: pins.get(&id).copied().cloned(),
                },
            );
        }
        Ok(Schedule {
            marks,
            indices,
            origin_evidence: self.evidence.iter().copied().collect(),
            spans,
            original,
            narrowed,
        })
    }
}

#[cfg(test)]
mod tests;
