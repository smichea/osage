// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Classify the possible nonempty civil intervals of one source.
//! A month or year at a boundary denotes one unknown day in that period.

use super::{Assertion, Calendar, Date, Diagnostic, Period};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Coverage {
    /// Every possible interval covers the entire request.
    Certain,
    /// Every possible interval is disjoint from the request.
    Absent,
    /// Every possible interval intersects only part of the request.
    Partial,
    /// The possible intervals disagree. Each flag requires a single
    /// witness interval for the entire request, not one per day.
    Uncertain { can_cover: bool, can_omit: bool },
}

/// An explicit scenario assumption, separate from a documentary choice.
/// It never assigns an exact day to an imprecisely dated event.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Presence {
    pub assertion: u64,
    pub period: Period,
    pub present: bool,
    pub rationale: String,
    #[serde(default)]
    pub approved: bool,
}

/// Includes exclusions, so author review can explain a missing feature.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Assumption {
    pub decision: Presence,
    pub valid_from: Period,
    pub valid_until: Option<Period>,
}

impl Assertion {
    /// Calendar validity alone. The catalogue revision, rights, choices
    /// and required properties are applied by the history resolver.
    pub fn coverage(&self, calendar: Calendar, period: Period) -> Result<Coverage, Diagnostic> {
        let request = period.bounds(calendar)?;
        Ok(self.validity(calendar)?.classify(request))
    }

    pub(super) fn validity(&self, calendar: Calendar) -> Result<Validity, Diagnostic> {
        let invalid = || Diagnostic::InvalidAssertion { id: self.id, reason: "invalid date or interval" };
        let start = self.valid_from.bounds(calendar).map_err(|_| invalid())?;
        let end = self.valid_until.map(|e| e.bounds(calendar)).transpose().map_err(|_| invalid())?;
        // At least the widest interval must be nonempty. The other
        // endpoints are allowed to overlap when the source is imprecise.
        if end.is_some_and(|(_, last)| last <= start.0) {
            return Err(invalid());
        }
        Ok(Validity { calendar, start, end })
    }
}

pub(super) struct Validity {
    calendar: Calendar,
    pub(super) start: (Date, Date),
    pub(super) end: Option<(Date, Date)>,
}

impl Validity {
    // A later start must leave one civil day before the exclusive end.
    fn can_start_after(&self, day: Date) -> bool {
        self.start.1 > day
            && self.end.is_none_or(|(_, last)| day.successor(self.calendar).is_some_and(|next| next < last))
    }

    fn can_end_by(&self, day: Date) -> bool {
        self.start.0 < day && self.end.is_some_and(|(first, _)| first <= day)
    }

    pub(super) fn classify(&self, (first, last): (Date, Date)) -> Coverage {
        let extends_past = |date| self.end.is_none_or(|(_, end)| end > date);
        if self.start.0 > last || !extends_past(first) {
            return Coverage::Absent;
        }
        let can_cover = self.start.0 <= first && extends_past(last);
        if can_cover && !self.can_start_after(first) && !self.can_end_by(last) {
            return Coverage::Certain;
        }
        let can_omit = self.can_start_after(last) || self.can_end_by(first);
        if can_cover || can_omit { Coverage::Uncertain { can_cover, can_omit } } else { Coverage::Partial }
    }
}
