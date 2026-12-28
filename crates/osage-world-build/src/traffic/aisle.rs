// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Geometric admission for keyed door courses. Compound journeys use
//! the same booking and removal operations as capacity-limited links.

mod sweep;
use super::{Booking, Crossing};
use crate::{Space, rooms::standing::Standing};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fmt,
    sync::{Arc, OnceLock},
};
use sweep::{Masks, Trace, Windows};

/// Final geometric witness for one evaluated link. Earlier probes
/// can have different blockers. Never project these into role views.
#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct Encounter {
    pub link: u64,
    pub depart: u64,
    pub until: u64,
    pub at: u64,
    pub other_link: u64,
    pub booking: Booking,
    pub conservative: bool,
    pub probes: u64,
}

#[derive(Default)]
#[cfg_attr(test, derive(Clone))]
pub(crate) struct Plan {
    traces: BTreeMap<(u64, u64), Arc<Trace>>,
    longest: u64,
    index: OnceLock<Index>,
}

#[derive(Default)]
#[cfg_attr(test, derive(Clone))]
struct Index {
    masks: Masks,
    windows: Option<Windows>,
}

// The index is derived entirely from the traces. Preparing it must
// neither change plan identity nor dump millions of offsets in a diff.
impl PartialEq for Plan {
    fn eq(&self, other: &Self) -> bool {
        self.longest == other.longest && self.traces == other.traces
    }
}

impl Eq for Plan {}

impl fmt::Debug for Plan {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Plan").field("longest", &self.longest).field("traces", &self.traces).finish_non_exhaustive()
    }
}

impl Plan {
    pub(crate) fn build(standing: &Standing, space: &Space) -> Result<Self, String> {
        let mut plan = Plan::default();
        for (&(actor, link), course) in standing.courses() {
            let width = space.people()[&actor].size.unwrap().width_cm.get();
            let trace = Trace::build(course, width, plan.traces.len()).map_err(|why| {
                format!("separate_travellers requires a drawable course for actor {actor} on link {link} ({why:?})")
            })?;
            plan.longest = plan.longest.max(trace.duration());
            plan.traces.insert((actor, link), Arc::new(trace));
        }
        Ok(plan)
    }

    pub(crate) fn prepare(&self) {
        self.index.get_or_init(|| {
            let traces = self.traces.values().map(AsRef::as_ref);
            let masks = Masks::build(traces.clone());
            let windows = if masks.row(0).is_none() { Windows::build(traces) } else { None };
            // Remember a direct sweep too, even if a work limit was reached.
            Index { masks, windows }
        });
    }

    #[cfg(test)]
    pub(crate) fn direct(&mut self) {
        self.index = OnceLock::from(Index::default());
    }

    #[cfg(test)]
    pub(crate) fn measure_index(&mut self) -> (usize, u128) {
        self.index.take();
        let start = std::time::Instant::now();
        self.prepare();
        (self.index_bytes().unwrap(), start.elapsed().as_nanos())
    }

    #[cfg(test)]
    pub(crate) fn index_bytes(&self) -> Option<usize> {
        let index = self.index.get()?;
        let size = index.masks.row(0).map_or(0, |r| r.len() * r.len() * 8);
        Some(size + index.windows.as_ref().map_or(0, Windows::bytes))
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Hold {
    booking: Booking,
    crossing: Crossing,
    trace: Arc<Trace>,
}

impl Hold {
    fn key(&self) -> (u64, Booking, u64) {
        (self.crossing.depart, self.booking, self.crossing.link)
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Aisles {
    plan: Arc<Plan>,
    held: Vec<Hold>,
}

impl Aisles {
    pub fn new(plan: Arc<Plan>) -> Self {
        plan.prepare();
        Self { plan, held: Vec::new() }
    }

    pub fn empty(&self) -> Self {
        Self::new(self.plan.clone())
    }

    pub fn change(&mut self, booking: Booking, step: &Crossing, add: bool) {
        let Some(trace) = self.plan.traces.get(&(booking.actor, step.link)) else { return };
        let key = (step.depart, booking, step.link);
        let index = self.held.binary_search_by_key(&key, Hold::key);
        if add {
            self.held.insert(index.unwrap_err(), Hold { booking, crossing: step.clone(), trace: trace.clone() });
        } else {
            self.held.remove(index.unwrap());
        }
    }

    pub fn search(&self, actor: u64, link: u64) -> Option<Search<'_>> {
        let trace = self.plan.traces.get(&(actor, link))?;
        let prepared = self.plan.index.get().expect("prepared when opening the calendar");
        Some(Search {
            trace,
            row: prepared.masks.row(trace.id),
            window: prepared.windows.as_ref().map(|index| Buffer { index, first: 0, skips: Vec::new() }),
            held: &self.held,
            longest: self.plan.longest,
            seen: 0,
            probes: 0,
            last: None,
        })
    }
}

/// A search only moves forward in departure time. Discard holds
/// already past and extend the frontier as new conflicts delay a trip.
pub(super) struct Search<'a> {
    trace: &'a Trace,
    row: Option<&'a [u64]>,
    window: Option<Buffer<'a>>,
    last: Option<(u64, Option<&'a Hold>)>,
    held: &'a [Hold],
    longest: u64,
    seen: usize,
    probes: u64,
}

impl Search<'_> {
    pub fn blocked_until(&mut self, step: &Crossing, through: u64) -> Option<u64> {
        if let Some(window) = &mut self.window {
            window.fill(self.trace.id, step.depart, self.held, self.longest)?;
            let mut d = step.depart;
            let mut last = d;
            while d <= through {
                let Some(&jump) = window.skips.get((d - window.first) as usize) else { break };
                if jump == 0 {
                    break;
                }
                self.probes += 1;
                last = d;
                d += u64::from(jump);
            }
            if d == step.depart {
                return None;
            }
            self.last = Some((last, None));
            return Some(d);
        }
        while self.seen < self.held.len() && self.held[self.seen].crossing.depart < step.arrive {
            self.seen += 1;
        }
        for prior in self.held[..self.seen].iter().rev() {
            let old = &prior.crossing;
            if step.depart.saturating_sub(old.depart) >= self.longest {
                break;
            }
            if old.arrive <= step.depart {
                continue;
            }
            let until = if let Some(row) = self.row {
                let bit = (i128::from(step.depart) - i128::from(old.depart) + 31) as u32;
                if row[prior.trace.id] & (1 << bit) == 0 {
                    continue;
                }
                step.depart + 1
            } else {
                let Some(hit) = self.trace.hit(step.depart, &prior.trace, old.depart) else { continue };
                hit.until
            };
            self.last = Some((step.depart, Some(prior)));
            self.probes += 1;
            return Some(until);
        }
        None
    }

    pub fn witness(self, link: u64) -> Option<Encounter> {
        let (depart, prior) = self.last?;
        let prior = prior.unwrap_or_else(|| {
            let index = self.window.as_ref().unwrap().index;
            let arrival = depart + self.trace.duration();
            self.held
                .iter()
                .rev()
                .find(|hold| {
                    let old = &hold.crossing;
                    if old.arrive <= depart || old.depart >= arrival {
                        return false;
                    }
                    let mut out = [0u8];
                    index.overlay(self.trace.id, hold.trace.id, offset(old.depart, depart), &mut out);
                    out[0] > 0
                })
                .expect("indexed exclusion")
        });
        let old = &prior.crossing;
        let hit = self.trace.hit(depart, &prior.trace, old.depart).expect("excluded departure");
        Some(Encounter {
            link,
            depart,
            until: hit.until,
            at: hit.at,
            other_link: old.link,
            booking: prior.booking,
            conservative: hit.conservative,
            probes: self.probes,
        })
    }
}

// Relative starts inside one bounded window, including traces
// reaching that window from either side. Both clocks can be near MAX.
fn offset(start: u64, origin: u64) -> i32 {
    (i128::from(start) - i128::from(origin)) as i32
}

struct Buffer<'a> {
    index: &'a Windows,
    first: u64,
    skips: Vec<u8>,
}

impl Buffer<'_> {
    fn fill(&mut self, id: usize, depart: u64, held: &[Hold], longest: u64) -> Option<()> {
        const WIDTH: u64 = 8192;
        if depart - self.first >= self.skips.len() as u64 {
            let latest = held.last()?.crossing.depart.saturating_add(longest);
            if latest <= depart {
                return None;
            }
            self.first = depart;
            let len = WIDTH.min(latest - depart);
            self.skips.clear();
            self.skips.resize(len as usize, 0);
            let begin = held.partition_point(|h| h.crossing.depart.saturating_add(longest) <= depart);
            let end = (depart + len).saturating_add(longest);
            for h in &held[begin..] {
                if h.crossing.depart >= end {
                    break;
                }
                if h.crossing.arrive > depart {
                    self.index.overlay(id, h.trace.id, offset(h.crossing.depart, depart), &mut self.skips);
                }
            }
        }
        Some(())
    }
}
