// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Reconsider an existing commitment when waiting would lose the
//! opportunity to pursue a more important destination.

use super::*;

/// The response would become too late or lose its supporting evidence.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub enum LastChance {
    Deadline,
    Evidence,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Interruption {
    pub goal: u64,
    pub proposal: Proposal,
    pub estimated_ticks: u64,
    pub reason: LastChance,
}

/// The host also wakes the person on goal openings, delivery, expiry,
/// personal checks, completed journeys and release of manual control.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct WaitReview {
    pub urgent: Option<Interruption>,
    /// First further time to check in the absence of other input.
    pub next_review: Option<u64>,
    pub forecasts: Vec<TravelForecast>,
}

impl Agenda {
    /// While committed to `held`, consider only strictly more important
    /// alternatives. Act only at the last chance for a currently supported
    /// response. This decision knows nothing of contact or route availability.
    /// A missing, completed or closed commitment has no review.
    pub fn review_wait(&self, held: u64, mind: &Mind, now: u64, rule: Option<&Corroboration>) -> Option<WaitReview> {
        let held = self.pending.get(&held)?;
        if !(held.opens..held.before).contains(&now) {
            return None;
        }
        let mut review = WaitReview::default();
        let mut best = None;
        for g in self.open(now).filter(|g| g.priority > held.priority) {
            let Appraisal { response, forecast } = g.consider(mind, now, rule);
            let duration = forecast.as_ref().map_or(g.estimated_ticks, |f| f.estimated_ticks);
            review.forecasts.extend(forecast);
            let Ok(proposal) = response else { continue };

            // A successful appraisal already proved now + duration < before.
            let last = g.before - 1 - duration;
            let expiry = proposal
                .evidence
                .iter()
                .chain(proposal.preference.iter().flat_map(|p| &p.other_reports))
                .filter_map(|id| mind.records[id].expires)
                .min();
            let reason = if last == now {
                Some(LastChance::Deadline)
            } else if expiry == Some(now + 1) {
                // Acquisition and expiry use different cuts. A remaining
                // report can still support the same destination.
                let next = DecisionTime { known_at: now, valid_at: now + 1 };
                let later = g.consider_at(mind, next, rule);
                (!later.response.is_ok_and(|p| p.target == proposal.target)).then_some(LastChance::Evidence)
            } else {
                None
            };
            if let Some(reason) = reason
                && best.is_none_or(|rank| g.rank() < rank)
            {
                best = Some(g.rank());
                review.urgent = Some(Interruption { goal: g.id, proposal, estimated_ticks: duration, reason });
            }
            // Even a refused request can leave later alternatives open.
            // At an actual expiry the host already wakes the actor.
            let next = expiry.map_or(last, |end| (end - 1).min(last));
            if now < next && next < held.before {
                review.next_review = Some(review.next_review.map_or(next, |t| t.min(next)));
            }
        }
        Some(review)
    }
}

#[cfg(test)]
mod tests;
