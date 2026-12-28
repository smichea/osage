// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! A traveller's own elapsed time between asking to leave and arriving.
//! No route, queue, timetable, or information about other people.

use super::{Mind, Proposal};
use std::{collections::VecDeque, num::NonZeroU8, sync::Arc};

/// Confirmed by the host at arrival. A replacement has its own start.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub struct CompletedTrip {
    pub actor: u64,
    pub from: u64,
    pub to: u64,
    pub began: u64,
    pub arrived: u64,
}

/// Private basis of a duration estimate. Samples are in arrival order.
/// Report IDs identify the evidence for the proposed destination.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct TravelForecast {
    pub actor: u64,
    pub goal: u64,
    pub floor: u64,
    pub estimated_ticks: u64,
    pub samples: Vec<CompletedTrip>,
    pub reports: Vec<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference: Option<Box<super::Preference>>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Trips {
    limit: NonZeroU8,
    entries: VecDeque<CompletedTrip>,
}

impl Mind {
    /// Append to a chronological history. A query at an earlier cut
    /// sees at most the last `limit` journeys completed by then.
    pub fn remember_trip(&mut self, trip: CompletedTrip, now: u64, limit: NonZeroU8) -> bool {
        self.record_trip(trip, now, limit, false)
    }

    /// Keep only the live window. Restore a checkpoint for a query
    /// before this arrival. The limit is fixed on the first arrival.
    pub fn remember_trip_live(&mut self, trip: CompletedTrip, now: u64, limit: NonZeroU8) -> bool {
        self.record_trip(trip, now, limit, true)
    }

    fn record_trip(&mut self, trip: CompletedTrip, now: u64, limit: NonZeroU8, live: bool) -> bool {
        if trip.actor != self.policy.actor
            || trip.arrived != now
            || trip.began >= trip.arrived
            || trip.from == trip.to
            || self.trips.as_ref().is_some_and(|trips| {
                trips.limit != limit
                    || trips.entries.back().is_some_and(|last| last.to != trip.from || last.arrived > trip.began)
            })
        {
            return false;
        }
        let trips = self.trips.get_or_insert_with(|| Arc::new(Trips { limit, entries: VecDeque::new() }));
        let entries = &mut Arc::make_mut(trips).entries;
        if live {
            let keep = usize::from(limit.get()) - 1;
            entries.drain(..entries.len().saturating_sub(keep));
        }
        entries.push_back(trip);
        true
    }

    pub(super) fn travel_forecast(
        &self,
        goal: u64,
        floor: u64,
        proposal: &Proposal,
        known_at: u64,
    ) -> Option<TravelForecast> {
        let trips = self.trips.as_ref()?;
        let n = trips.entries.partition_point(|trip| trip.arrived <= known_at);
        let from = trips.entries.get(n.checked_sub(1)?)?.to;
        let start = n.saturating_sub(usize::from(trips.limit.get()));
        let samples: Vec<_> =
            trips.entries.range(start..n).filter(|t| t.from == from && t.to == proposal.target).copied().collect();
        if samples.is_empty() {
            return None;
        }
        let mut durations: Vec<_> = samples.iter().map(|t| t.arrived - t.began).collect();
        let (_, median, _) = durations.select_nth_unstable(samples.len() / 2);
        Some(TravelForecast {
            actor: self.policy.actor,
            goal,
            floor,
            estimated_ticks: floor.max(*median),
            samples,
            reports: proposal.evidence.clone(),
            preference: proposal.preference.clone(),
        })
    }
}

#[cfg(test)]
mod tests;
