// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Author constraints over complete civil periods. The question cannot
//! assign a finer date to a source or silently switch calendars.

use super::{BuildError, Span, invalid, words};
use crate::history::{Calendar, Date, Period};
use serde::{Deserialize, Serialize};
use std::fmt;

mod grammar;

/// An explicit restriction on the source readings offered for review.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct DateConstraint {
    pub calendar: Calendar,
    pub window: Window,
}

/// Both periods at the ends of a range are included in full.
/// Before and after exclude the entire boundary period.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Window {
    During { period: Period },
    Between { start: Period, end: Period },
    Before { period: Period },
    After { period: Period },
}

impl fmt::Display for DateConstraint {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(out, "{:?} · ", self.calendar)?;
        match self.window {
            Window::During { period } => write!(out, "during {period}"),
            Window::Between { start, end } => write!(out, "from {start} through {end}"),
            Window::Before { period } => write!(out, "before {period}"),
            Window::After { period } => write!(out, "after {period}"),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Fit {
    Within,
    Partial,
    Outside,
}

/// Locate a supported date expression and keep its original UTF-8 byte
/// range for review. Only the normalized restriction goes into a recipe.
pub fn parse_date(text: &str, calendar: Calendar) -> Result<Option<(DateConstraint, Span)>, BuildError> {
    from_tokens(text, &words(text), calendar)
}

pub(super) fn from_tokens(
    text: &str,
    tokens: &[(String, Span)],
    calendar: Calendar,
) -> Result<Option<(DateConstraint, Span)>, BuildError> {
    let Some((window, span)) = grammar::parse(text, tokens)? else { return Ok(None) };
    let constraint = DateConstraint { calendar, window };
    constraint.limits()?;
    Ok(Some((constraint, span)))
}

fn error(message: impl Into<String>) -> BuildError {
    invalid("question.date", message)
}

enum Limits {
    Before(Date),
    After(Date),
    Inclusive(Date, Date),
}

impl DateConstraint {
    fn bounds(self, period: Period) -> Result<(Date, Date), BuildError> {
        period.bounds(self.calendar).map_err(|why| error(format!("{:?} · {why}", self.calendar)))
    }

    fn limits(self) -> Result<Limits, BuildError> {
        match self.window {
            Window::Before { period } => Ok(Limits::Before(self.bounds(period)?.0)),
            Window::After { period } => Ok(Limits::After(self.bounds(period)?.1)),
            Window::During { period } => {
                let (lo, hi) = self.bounds(period)?;
                Ok(Limits::Inclusive(lo, hi))
            }
            Window::Between { start, end } => {
                let lo = self.bounds(start)?.0;
                let hi = self.bounds(end)?.1;
                if lo > hi {
                    return Err(error(format!("reversed range from {start} to {end}")));
                }
                Ok(Limits::Inclusive(lo, hi))
            }
        }
    }

    /// Compare all possible days. No successor calculation is needed,
    /// even for an open interval at either limit of the year type.
    pub fn classify(self, period: Period) -> Result<Fit, BuildError> {
        let (first, last) = self.bounds(period)?;
        let (inside, outside) = match self.limits()? {
            Limits::Before(limit) => (last < limit, first >= limit),
            Limits::After(limit) => (first > limit, last <= limit),
            Limits::Inclusive(lo, hi) => (lo <= first && last <= hi, last < lo || first > hi),
        };
        Ok(if inside {
            Fit::Within
        } else if outside {
            Fit::Outside
        } else {
            Fit::Partial
        })
    }

    pub(crate) fn check(self, calendar: Calendar, id: u64, period: Period) -> Result<(), BuildError> {
        if self.calendar != calendar {
            return Err(error(format!("reading {id} uses {calendar:?}, requested {:?}", self.calendar)));
        }
        let issue = match self.classify(period)? {
            Fit::Within => return Ok(()),
            Fit::Partial => "only partly overlaps the request. Review a more precise source or widen the request",
            Fit::Outside => "falls outside the request",
        };
        Err(error(format!("reading {id} ({period}) {issue} · {self}")))
    }
}
