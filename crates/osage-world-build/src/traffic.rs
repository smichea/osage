// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Whole-journey admission across shared, capacity-limited passages.
//! The caller decides which requests to consider and in which order.

pub(crate) mod aisle;
use crate::{Crossing, Link, Route, Space, rooms::standing::Standing};
use aisle::Aisles;
pub use aisle::Encounter;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::num::NonZeroU32;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PassageLimit {
    pub id: u64,
    pub capacity: NonZeroU32,
}

/// The authority's request that secured a crossing.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Serialize)]
pub struct Booking {
    pub tick: u64,
    pub actor: u64,
}

/// Private evidence from one edge evaluation. The edge can lose to
/// a different route. Occupants are those at the last full tick.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct Conflict {
    pub link: u64,
    pub passage: u64,
    pub depart: u64,
    pub full_from: u64,
    pub until: u64,
    pub occupants_at_end: Vec<Booking>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Admission {
    pub route: Option<Arc<Route>>,
    pub conflicts: Vec<Conflict>,
    pub encounters: Vec<Encounter>,
}

// Each boundary holds the occupants up to the next boundary.
// Maximal full ranges can span many different sets of occupants.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
struct Calendar {
    occupants: BTreeMap<u64, BTreeSet<Booking>>,
    full: BTreeMap<u64, u64>,
}

impl Calendar {
    fn split(&mut self, time: u64) {
        if !self.occupants.contains_key(&time) {
            let at = self.occupants.range(..time).next_back().map(|(_, v)| v.clone()).unwrap_or_default();
            self.occupants.insert(time, at);
        }
    }

    fn coalesce(&mut self, time: u64) {
        let here = &self.occupants[&time];
        if self.occupants.range(..time).next_back().map_or_else(|| here.is_empty(), |(_, v)| v == here) {
            self.occupants.remove(&time);
        }
    }

    fn fill(&mut self, mut start: u64, mut end: u64) {
        if let Some((&left, &right)) = self.full.range(..start).next_back()
            && right == start
        {
            self.full.remove(&left);
            start = left;
        }
        if let Some(right) = self.full.remove(&end) {
            end = right;
        }
        self.full.insert(start, end);
    }

    fn free(&mut self, start: u64, end: u64) {
        let (&left, &right) = self.full.range(..=start).next_back().expect("freeing a saturated span");
        debug_assert!(right >= end);
        self.full.remove(&left);
        if left < start {
            self.full.insert(left, start);
        }
        if right > end {
            self.full.insert(end, right);
        }
    }

    fn change(&mut self, step: &Crossing, booking: Booking, capacity: NonZeroU32, add: bool) {
        self.split(step.depart);
        self.split(step.arrive);
        let mut start = step.depart;
        while start < step.arrive {
            let end = *self
                .occupants
                .range((std::ops::Bound::Excluded(start), std::ops::Bound::Unbounded))
                .next()
                .expect("arrival boundary")
                .0;
            let at = self.occupants.get_mut(&start).unwrap();
            let limit = capacity.get() as usize;
            if add {
                assert!(at.len() < limit && at.insert(booking));
                if at.len() == limit {
                    self.fill(start, end);
                }
            } else {
                assert!(at.remove(&booking));
                if at.len() + 1 == limit {
                    self.free(start, end);
                }
            }
            start = end;
        }
        self.coalesce(step.depart);
        self.coalesce(step.arrive);
    }

    fn next(
        &self,
        link: &Link,
        id: u64,
        mut step: Crossing,
        before: u64,
        conflicts: &mut Vec<Conflict>,
    ) -> Option<Crossing> {
        while step.arrive < before {
            // The last full span starting before arrival suffices. If
            // it overlaps, no earlier departure from this candidate up
            // to its end can work. Check the opening again after the jump.
            let Some((&start, &end)) = self.full.range(..step.arrive).next_back() else { return Some(step) };
            if end <= step.depart {
                return Some(step);
            }
            conflicts.push(Conflict {
                link: link.id,
                passage: id,
                depart: step.depart,
                full_from: start,
                until: end,
                occupants_at_end: self.occupants.range(..end).next_back().unwrap().1.iter().copied().collect(),
            });
            step = link.next_crossing(end, step.arrive - step.depart)?;
        }
        None
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Journey {
    booking: Booking,
    route: Arc<Route>,
}

/// Private to one run on one immutable graph. Clone for a branch.
/// The world supplies requests in nondecreasing tick order and
/// retires each journey on arrival.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Traffic {
    space: Arc<Space>,
    journeys: BTreeMap<u64, Journey>,
    calendars: BTreeMap<u64, Arc<Calendar>>,
    aisles: Option<Aisles>,
}

impl Traffic {
    pub fn new(space: Arc<Space>) -> Self {
        Self { space, journeys: BTreeMap::new(), calendars: BTreeMap::new(), aisles: None }
    }

    /// Include the standing plan built for this exact space. Calls
    /// [Standing::prepare_traffic] implicitly if needed. As for request,
    /// the caller supplies each actor's actual location.
    pub fn with_standing(space: Arc<Space>, plan: &Standing) -> Self {
        Self { aisles: plan.motion.clone().map(Aisles::new), ..Self::new(space) }
    }

    fn change(&mut self, journey: &Journey, add: bool) {
        for step in &journey.route.crossings {
            if let Some(aisles) = &mut self.aisles {
                aisles.change(journey.booking, step, add);
            }
            let Some(p) = self.space.links[&step.link].passage else { continue };
            let calendar = Arc::make_mut(self.calendars.entry(p.id).or_default());
            calendar.change(step, journey.booking, p.capacity, add);
            if calendar.occupants.is_empty() {
                self.calendars.remove(&p.id);
            }
        }
    }

    /// Number of journeys still held, including those awaiting retirement.
    pub fn booked(&self) -> usize {
        self.journeys.len()
    }

    /// Keep arrivals at or after this tick. Reproduce the exact holds
    /// on the surviving routes, without repeating a routing decision.
    pub fn pending_from(&self, tick: u64) -> Self {
        let mut next = Self::new(self.space.clone());
        next.aisles = self.aisles.as_ref().map(Aisles::empty);
        for (&actor, journey) in &self.journeys {
            if journey.route.arrival >= tick {
                next.change(journey, true);
                next.journeys.insert(actor, journey.clone());
            }
        }
        next
    }

    /// Retire the actor's current booking only at or after arrival.
    pub fn finish(&mut self, actor: u64, now: u64) -> bool {
        if self.journeys.get(&actor).is_none_or(|j| j.route.arrival > now) {
            return false;
        }
        let journey = self.journeys.remove(&actor).unwrap();
        self.change(&journey, false);
        true
    }

    /// Reserve the whole earliest trip. With an earlier request tick,
    /// replace exactly that unstarted journey, or keep it intact on
    /// failure. A successful request to stay releases a pending trip.
    /// The caller validates control, position and intent.
    pub fn request(&mut self, actor: u64, from: u64, to: u64, now: u64, replace: Option<u64>) -> Admission {
        let mut result = Admission::default();
        let Some(person) = self.space.people.get(&actor) else { return result };
        let before = person.leaves;
        let old = match (self.journeys.get(&actor), replace) {
            (None, None) => None,
            (Some(j), Some(tick))
                if j.booking.tick == tick
                    && tick < now
                    && j.route.crossings[0].depart > now
                    && self.space.links[&j.route.crossings[0].link].from == from =>
            {
                let old = self.journeys.remove(&actor).unwrap();
                self.change(&old, false);
                Some(old)
            }
            _ => return result,
        };
        let route = self.space.route_for(&self.space.people[&actor], from, to, now, |link, time, ticks| {
            let mut step = link.next_crossing(time, ticks)?;
            let mut search = self.aisles.as_ref().and_then(|a| a.search(actor, link.id));
            let capacity = link.passage.and_then(|p| self.calendars.get(&p.id).map(|calendar| (p.id, calendar)));
            let next = loop {
                if let Some((id, calendar)) = capacity {
                    let Some(open) = calendar.next(link, id, step, before, &mut result.conflicts) else { break None };
                    step = open;
                }
                if step.arrive >= before {
                    break None;
                }
                // Without intervening access or occupancy changes we
                // can consume consecutive exclusions in the same window.
                let through = if capacity.is_none() && link.openings.is_none() {
                    link.closes.min(before - 1) - ticks
                } else {
                    step.depart
                };
                let Some(until) = search.as_mut().and_then(|s| s.blocked_until(&step, through)) else {
                    break Some(step);
                };
                let Some(open) = link.next_crossing(until, ticks) else { break None };
                step = open;
            };
            if let Some(last) = search.and_then(|s| s.witness(link.id)) {
                result.encounters.push(last)
            }
            next
        });
        result.route = route.map(Arc::new);
        let accepted = match &result.route {
            Some(r) if r.crossings.is_empty() => None,
            Some(r) => Some(Journey { booking: Booking { actor, tick: now }, route: r.clone() }),
            None => old,
        };
        if let Some(journey) = accepted {
            self.change(&journey, true);
            self.journeys.insert(actor, journey);
        }
        result
    }
}
