// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Resolve dated authoring claims against a separate catalogue revision.
//! The returned evidence belongs to the compiler, never directly to an actor.

use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

pub mod civil;
pub mod lineage;
pub mod place;
pub mod relative;
mod transitions;
mod validity;
pub use transitions::{ImpliedPresence, ResolvedTransition, Transition};
pub use validity::{Assumption, Coverage, Presence};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Calendar {
    Julian,
    Gregorian,
}

/// Proleptic civil date with astronomical years (year zero is 1 BCE).
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Date {
    pub year: i32,
    pub month: u8,
    pub day: u8,
}

impl Calendar {
    fn days_in_month(self, year: i32, month: u8) -> Option<u8> {
        let leap = year % 4 == 0 && (self == Calendar::Julian || year % 100 != 0 || year % 400 == 0);
        Some(match month {
            2 if leap => 29,
            2 => 28,
            4 | 6 | 9 | 11 => 30,
            1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
            _ => return None,
        })
    }
}

impl Date {
    fn predecessor(self, calendar: Calendar) -> Option<Date> {
        if self.day > 1 {
            return Some(Date { day: self.day - 1, ..self });
        }
        let (year, month) = if self.month == 1 { (self.year.checked_sub(1)?, 12) } else { (self.year, self.month - 1) };
        Some(Date { year, month, day: calendar.days_in_month(year, month)? })
    }

    fn successor(self, calendar: Calendar) -> Option<Date> {
        if self.day < calendar.days_in_month(self.year, self.month)? {
            Some(Date { day: self.day + 1, ..self })
        } else if self.month < 12 {
            Some(Date { month: self.month + 1, day: 1, ..self })
        } else {
            Some(Date { year: self.year.checked_add(1)?, month: 1, day: 1 })
        }
    }

    pub fn is_valid(self, calendar: Calendar) -> bool {
        calendar.days_in_month(self.year, self.month).is_some_and(|days| (1..=days).contains(&self.day))
    }
}

/// All days of a year or month, or one exact day. A day requires a month.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Period {
    pub year: i32,
    pub month: Option<u8>,
    pub day: Option<u8>,
}

impl From<Date> for Period {
    fn from(date: Date) -> Self {
        Self { year: date.year, month: Some(date.month), day: Some(date.day) }
    }
}

impl fmt::Display for Period {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.year <= 0 {
            write!(f, "{} BCE", 1 - i64::from(self.year))?;
        } else {
            write!(f, "{}", self.year)?;
        }
        if let Some(month) = self.month {
            write!(f, " · month {month}")?;
        }
        if let Some(day) = self.day {
            write!(f, " · day {day}")?;
        }
        Ok(())
    }
}

impl Period {
    pub fn is_valid(self, calendar: Calendar) -> bool {
        self.bounds(calendar).is_ok()
    }

    /// Both endpoints are included, even on the last representable day.
    pub fn bounds(self, calendar: Calendar) -> Result<(Date, Date), Diagnostic> {
        let year = self.year;
        match (self.month, self.day) {
            (None, None) => Ok((Date { year, month: 1, day: 1 }, Date { year, month: 12, day: 31 })),
            (Some(month), None) => {
                let day = calendar.days_in_month(year, month).ok_or(Diagnostic::InvalidPeriod(self))?;
                Ok((Date { year, month, day: 1 }, Date { year, month, day }))
            }
            (Some(month), Some(day)) => {
                let date = Date { year, month, day };
                date.is_valid(calendar).then_some((date, date)).ok_or(Diagnostic::InvalidDate(date))
            }
            (None, Some(_)) => Err(Diagnostic::InvalidPeriod(self)),
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub locator: String,
    pub revision: String,
    pub rights: String,
    pub approved: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Status {
    Supported,
    Inferred,
    Invented,
}

/// Both ranges are half-open. An absent upper bound means open-ended.
/// A coarse validity boundary identifies one unknown day in its period.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Assertion {
    pub id: u64,
    pub subject: u64,
    pub property: String,
    pub value: String,
    pub valid_from: Period,
    pub valid_until: Option<Period>,
    pub known_from: u64,
    pub known_until: Option<u64>,
    pub status: Status,
    pub source: Option<Source>,
    pub rationale: Option<String>,
    #[serde(default)]
    pub approved: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    pub selected: u64,
    pub rationale: String,
}

/// A property to check for coverage. Missing values are never synthesized.
#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Gap {
    pub subject: u64,
    pub property: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct History {
    pub calendar: Calendar,
    pub date: Period,
    pub original_expression: Option<String>,
    pub revision: u64,
    pub assertions: Vec<Assertion>,
    /// Approved links between changes in this catalogue, with their own revisions.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub transitions: Vec<Transition>,
    #[serde(default)]
    pub choices: Vec<Choice>,
    #[serde(default)]
    pub required: Vec<Gap>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WorldSlice {
    pub calendar: Calendar,
    pub date: Period,
    pub original_expression: Option<String>,
    pub revision: u64,
    pub selected: BTreeMap<u64, Assertion>,
    pub gaps: Vec<Gap>,
    /// Both maps use the winning assertion ID. Alternatives exclude that winner.
    pub alternatives: BTreeMap<u64, Vec<u64>>,
    pub choices: BTreeMap<u64, Choice>,
    /// Effective presence and absence decisions, including excluded claims.
    pub assumptions: BTreeMap<u64, Assumption>,
    /// Shared event bounds after all decisions and strict interval constraints.
    pub transitions: BTreeMap<u64, ResolvedTransition>,
    /// Consequences of links, separate from the author's direct decisions.
    pub implied: BTreeMap<u64, ImpliedPresence>,
}

impl WorldSlice {
    /// Keep a source's documentary status while qualifying its use in this reading.
    pub fn dated_status(&self, id: u64) -> Option<Status> {
        let claim = self.selected.get(&id)?;
        Some(if self.assumptions.contains_key(&id) || self.implied.contains_key(&id) {
            Status::Invented
        } else {
            claim.status
        })
    }

    pub fn contains(&self, id: u64) -> bool {
        self.selected.contains_key(&id)
    }
}

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Diagnostic {
    InvalidDate(Date),
    InvalidPeriod(Period),
    PartialCoverage {
        id: u64,
        period: Period,
        valid_from: Period,
        valid_until: Option<Period>,
    },
    UncertainCoverage {
        id: u64,
        period: Period,
        valid_from: Period,
        valid_until: Option<Period>,
        can_cover: bool,
        can_omit: bool,
    },
    InvalidTransition {
        id: u64,
        reason: &'static str,
    },
    InconsistentChronology {
        assertion: u64,
        reason: &'static str,
    },
    InvalidPresence {
        id: u64,
        reason: &'static str,
    },
    InvalidAssertion {
        id: u64,
        reason: &'static str,
    },
    DuplicateId(u64),
    InvalidRequirement(u64),
    InvalidChoice {
        id: u64,
        reason: &'static str,
    },
    Conflict {
        subject: u64,
        property: String,
        candidates: Vec<u64>,
    },
}

impl fmt::Display for Diagnostic {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidDate(date) => write!(f, "invalid target date {date:?}"),
            Self::InvalidPeriod(period) => write!(f, "invalid target period {period:?}"),
            Self::PartialCoverage { id, period, .. } => {
                write!(f, "assertion {id} covers only part of {period:?}. Specify a narrower period.")
            }
            Self::UncertainCoverage { id, period, valid_from, valid_until, can_cover, can_omit } => {
                let end = valid_until.map_or_else(|| "open".into(), |e| e.to_string());
                let options = match (can_cover, can_omit) {
                    (true, true) => "presence or absence",
                    (true, false) => "presence only",
                    (false, true) => "absence only",
                    _ => "neither",
                };
                write!(
                    f,
                    "assertion {id} has uncertain coverage for {period} (start {valid_from}, exclusive end {end}). Possible assumptions include {options}."
                )
            }
            Self::InvalidTransition { id, reason } => write!(f, "invalid transition {id} ({reason})"),
            Self::InconsistentChronology { assertion, reason } => {
                write!(f, "no common calendar at assertion {assertion} ({reason})")
            }
            Self::InvalidPresence { id, reason } => {
                write!(f, "invalid presence assumption for assertion {id} ({reason})")
            }
            Self::InvalidAssertion { id, reason } => write!(f, "assertion {id}: {reason}"),
            Self::DuplicateId(id) => write!(f, "duplicate assertion {id}"),
            Self::InvalidRequirement(subject) => write!(f, "empty required property for subject {subject}"),
            Self::InvalidChoice { id, reason } => write!(f, "choice {id}: {reason}"),
            Self::Conflict { subject, property, candidates } => {
                write!(f, "subject {subject}, property {property}: select one of {candidates:?}")
            }
        }
    }
}

fn admission_error(a: &Assertion) -> Option<&'static str> {
    match &a.source {
        None if a.status != Status::Invented => return Some("missing source"),
        Some(s) if !s.approved || [&s.locator, &s.revision, &s.rights].iter().any(|v| v.trim().is_empty()) => {
            return Some("source or rights incomplete or unapproved");
        }
        _ => {}
    }
    if a.status == Status::Invented && !a.approved {
        return Some("unapproved invention");
    }
    if a.status != Status::Supported && a.rationale.as_ref().is_none_or(|s| s.trim().is_empty()) {
        return Some("missing assertion rationale");
    }
    None
}

/// Claims at this revision must cover the whole period or be disjoint.
/// Every active (subject, property) group contributes one assertion.
/// A contested group requires exactly one explicit, justified choice.
/// Check admission of selected claims and every source used for a shared
/// transition. No partial slice is returned on error.
pub fn resolve(history: &History) -> Result<WorldSlice, Vec<Diagnostic>> {
    resolve_with(history, &[])
}

/// Apply only reviewed, feasible assumptions about ambiguous membership
/// for this precise request. Source selection and permissions remain independent.
pub fn resolve_with(history: &History, presence: &[Presence]) -> Result<WorldSlice, Vec<Diagnostic>> {
    use Diagnostic::*;
    let mut errors = BTreeSet::new();
    let bounds = match history.date.bounds(history.calendar) {
        Ok(bounds) => Some(bounds),
        Err(error) => {
            errors.insert(error);
            None
        }
    };
    let mut pending = BTreeMap::new();
    let mut assumptions = BTreeMap::new();
    for row in presence {
        let id = row.assertion;
        if pending.insert(id, row).is_some() {
            errors.insert(InvalidPresence { id, reason: "duplicate decision" });
        }
        if !row.approved || row.rationale.trim().is_empty() || row.period != history.date {
            errors.insert(InvalidPresence { id, reason: "require approval and a rationale for this exact period" });
        }
    }
    let mut catalogue = BTreeMap::new();
    for a in &history.assertions {
        let id = a.id;
        if a.property.trim().is_empty() || a.property.trim() != a.property || a.value.trim().is_empty() {
            errors.insert(InvalidAssertion { id, reason: "empty value or invalid property" });
        }
        let validity = match a.validity(history.calendar) {
            Ok(validity) => validity,
            Err(error) => {
                errors.insert(error);
                continue;
            }
        };
        if a.known_until.is_some_and(|end| end <= a.known_from) {
            errors.insert(InvalidAssertion { id, reason: "invalid date or interval" });
            continue;
        }
        if catalogue.insert(id, (a, validity)).is_some() {
            errors.insert(DuplicateId(id));
        }
    }
    if !errors.is_empty() {
        return Err(errors.into_iter().collect());
    }
    let request = bounds.expect("invalid period reported above");
    let active =
        |a: &Assertion| a.known_from <= history.revision && a.known_until.is_none_or(|end| history.revision < end);
    // A row still needs to be a genuine and feasible choice on its own
    // assertion. The shared calendar below checks their joint feasibility.
    for (&id, row) in &pending {
        let Some((a, validity)) = catalogue.get(&id).filter(|(a, _)| active(a)) else {
            errors.insert(InvalidPresence { id, reason: "decision outside an active uncertain interval" });
            continue;
        };
        let Coverage::Uncertain { can_cover, can_omit } = validity.classify(request) else {
            errors.insert(InvalidPresence { id, reason: "decision outside an active uncertain interval" });
            continue;
        };
        let feasible = if row.present { can_cover } else { can_omit };
        if !feasible {
            errors.insert(InvalidPresence {
                id,
                reason: "no admissible interval supports this assumption for the whole period",
            });
        }
        if let Some(reason) = admission_error(a) {
            errors.insert(InvalidAssertion { id, reason });
        }
    }
    if !errors.is_empty() {
        return Err(errors.into_iter().collect());
    }
    let linked = transitions::resolve(history, &catalogue, &pending, request).map_err(|why| vec![why])?;
    let mut implied = BTreeMap::new();
    let mut groups = BTreeMap::<_, BTreeMap<u64, &Assertion>>::new();
    for (id, (a, validity)) in catalogue {
        if !active(a) {
            continue;
        }
        let period = history.date;
        let valid_from = a.valid_from;
        let valid_until = a.valid_until;
        let independent = validity.classify(request);
        let mut coverage = linked.coverage.get(&id).copied().unwrap_or(independent);
        if let Some(&row) = pending.get(&id) {
            assumptions.insert(id, Assumption { decision: row.clone(), valid_from, valid_until });
            coverage = if row.present { Coverage::Certain } else { Coverage::Absent };
        } else if matches!(independent, Coverage::Uncertain { .. })
            && matches!(coverage, Coverage::Certain | Coverage::Absent)
        {
            implied.insert(id, ImpliedPresence { present: coverage == Coverage::Certain, valid_from, valid_until });
        }
        match coverage {
            Coverage::Absent => continue,
            Coverage::Certain => {}
            Coverage::Partial => {
                errors.insert(PartialCoverage { id, period, valid_from, valid_until });
                continue;
            }
            Coverage::Uncertain { can_cover, can_omit } => {
                errors.insert(UncertainCoverage { id, period, valid_from, valid_until, can_cover, can_omit });
                continue;
            }
        }
        groups.entry((a.subject, a.property.as_str())).or_default().insert(id, a);
    }
    let mut choices = BTreeMap::new();
    for choice in &history.choices {
        let id = choice.selected;
        if choices.insert(id, choice).is_some() {
            errors.insert(InvalidChoice { id, reason: "duplicate selection" });
        }
        if choice.rationale.trim().is_empty() {
            errors.insert(InvalidChoice { id, reason: "missing choice rationale" });
        }
    }
    let mut gaps = BTreeSet::new();
    for key in &history.required {
        if key.property.trim().is_empty() || key.property.trim() != key.property {
            errors.insert(InvalidRequirement(key.subject));
        } else if !groups.contains_key(&(key.subject, key.property.as_str())) {
            gaps.insert(key.clone());
        }
    }
    if !errors.is_empty() {
        return Err(errors.into_iter().collect());
    }

    let mut selected = BTreeMap::new();
    let mut alternatives = BTreeMap::new();
    let mut decisions = BTreeMap::new();
    for ((subject, property), group) in groups {
        let id = if group.len() == 1 {
            *group.first_key_value().unwrap().0
        } else {
            let winners: Vec<_> = group.keys().filter_map(|id| choices.remove(id)).collect();
            let [choice] = winners.as_slice() else {
                errors.insert(Conflict {
                    subject,
                    property: property.to_owned(),
                    candidates: group.keys().copied().collect(),
                });
                continue;
            };
            let id = choice.selected;
            alternatives.insert(id, group.keys().copied().filter(|other| *other != id).collect());
            decisions.insert(id, (*choice).clone());
            id
        };
        if let Some(reason) = admission_error(group[&id]) {
            errors.insert(InvalidAssertion { id, reason });
        } else {
            selected.insert(id, group[&id].clone());
        }
    }
    for id in choices.into_keys() {
        errors.insert(InvalidChoice { id, reason: "selection outside an active conflict" });
    }
    if !errors.is_empty() {
        return Err(errors.into_iter().collect());
    }
    Ok(WorldSlice {
        calendar: history.calendar,
        date: history.date,
        original_expression: history.original_expression.clone(),
        revision: history.revision,
        selected,
        gaps: gaps.into_iter().collect(),
        alternatives,
        choices: decisions,
        assumptions,
        implied,
        transitions: linked.transitions,
    })
}

#[cfg(test)]
mod tests;
