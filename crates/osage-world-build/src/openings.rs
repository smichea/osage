// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Discontinuous access to one directed crossing. A person may wait
//! at either endpoint, never inside a closed crossing.

use crate::{BuildError, Crossing, Entity, Link};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Opening {
    pub opens: u64,
    pub closes: u64,
}

impl Opening {
    fn intersect(self, other: Self) -> Option<Self> {
        let opens = self.opens.max(other.opens);
        let closes = self.closes.min(other.closes);
        (opens < closes).then_some(Self { opens, closes })
    }

    fn fits(self, ticks: u64) -> bool {
        self.closes - self.opens >= ticks
    }
}

impl Link {
    fn normalize(&self, hours: &[Opening]) -> Result<Vec<Opening>, BuildError> {
        let envelope = Opening { opens: self.opens, closes: self.closes };
        let mut spans = Vec::with_capacity(hours.len());
        for &hour in hours {
            if hour.opens >= hour.closes {
                return Err(BuildError::InvalidWindow(Entity::Link(self.id)));
            }
            if let Some(span) = envelope.intersect(hour) {
                spans.push(span);
            }
        }
        spans.sort_unstable();
        // Merge before checking duration. Many small adjacent slices
        // can together admit a crossing that fits none individually.
        spans.dedup_by(|next, prev| {
            if next.opens <= prev.closes {
                prev.closes = prev.closes.max(next.closes);
                true
            } else {
                false
            }
        });
        spans.retain(|span| span.fits(self.ticks));
        Ok(spans)
    }

    pub(super) fn validated_openings(&self) -> Result<Option<Vec<Opening>>, BuildError> {
        if self.ticks == 0 {
            return Err(BuildError::ZeroDuration(self.id));
        }
        if self.opens >= self.closes {
            return Err(BuildError::InvalidWindow(Entity::Link(self.id)));
        }
        self.openings.as_deref().map(|hours| self.normalize(hours)).transpose()
    }

    /// Intersect the existing schedule with another union of openings.
    /// No restriction can reopen an unavailable tick. An invalid input
    /// leaves the original link untouched.
    pub fn restrict_openings(&mut self, hours: &[Opening]) -> Result<(), BuildError> {
        let current = self.validated_openings()?;
        let restriction = self.normalize(hours)?;
        let Some(current) = current else {
            self.openings = Some(restriction);
            return Ok(());
        };
        let mut result = Vec::new();
        let (mut i, mut j) = (0, 0);
        while let (Some(a), Some(b)) = (current.get(i), restriction.get(j)) {
            if let Some(span) = a.intersect(*b).filter(|span| span.fits(self.ticks)) {
                result.push(span);
            }
            if a.closes <= b.closes {
                i += 1;
            }
            if b.closes <= a.closes {
                j += 1;
            }
        }
        self.openings = Some(result);
        Ok(())
    }

    // Compiled hours fit at least the base duration. A candidate
    // needs both a late enough end and a long enough interval.
    pub(super) fn next_crossing(&self, time: u64, ticks: u64) -> Option<Crossing> {
        let depart = match &self.openings {
            None => time.max(self.opens),
            Some(hours) => {
                let earliest = time.checked_add(ticks)?;
                let k = hours.partition_point(|span| span.closes < earliest);
                // Normalization discarded intervals too short for the
                // base link. A slower resident can need a later opening.
                let hour = hours[k..].iter().find(|h| h.fits(ticks))?;
                time.max(hour.opens)
            }
        };
        let arrive = depart.checked_add(ticks)?;
        (arrive <= self.closes).then_some(Crossing { link: self.id, depart, arrive })
    }
}
