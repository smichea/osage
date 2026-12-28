// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Private temporal index over a single visible prefix. Observations and
//! orders precede movement. Handover checks follow the arrival group.

use super::{Cause, Explanation, Package, Run, Status, Support};
use crate::{Receipt, Refusal, spatial::Route};
use std::{
    borrow::Cow,
    collections::{BTreeMap, HashMap},
};

/// The place used by the authority at a particular phase. A current
/// route is an input to this lookup even during a wait for departure.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Position {
    pub actor: u64,
    pub anchor: u64,
    /// None means the original placement. A route points to its accepted
    /// order, a completed arrival to its event.
    pub support: Option<Cause>,
    pub assertions: Vec<u64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Phase {
    BeforeTravel,
    AfterArrivals,
}

#[derive(Clone, Copy)]
struct Change<'a> {
    tick: u64,
    settled: u64,
    arrival: Option<u64>,
    route: Option<(u64, &'a Route)>,
}

/// Reuse one index for many explanations. The borrow prevents a writer
/// from changing this prefix underneath the index.
pub struct Audit<'a> {
    model: &'a Package,
    cut: usize,
    index: HashMap<Cause, Cow<'a, Support>>,
    movements: BTreeMap<u64, Vec<Change<'a>>>,
    participants: HashMap<Cause, (u64, Option<u64>)>,
}

impl<'a> Audit<'a> {
    pub fn new(run: &'a Run<Package>) -> Self {
        let model = run.model();
        let count = run.commits().map(|c| c.receipt.supports.len()).sum::<usize>();
        let mut index = HashMap::with_capacity(count + model.memories.len());
        if let Some(prior) = &model.opening {
            index.extend(prior.supports.iter().map(|(&cause, s)| (cause, Cow::Borrowed(s))));
        }
        for (&id, memory) in &model.memories {
            let support = Support { tick: 0, parents: vec![], assertions: memory.evidence.clone() };
            index.insert(Cause::Observation(id), Cow::Owned(support));
        }
        // A fixed sight is already addressed by (tick, id). Only a
        // conditional search can succeed after its scheduled opening.
        let cut = run.cut() as u64;
        let mut participants = HashMap::new();
        if !model.searches.is_empty() {
            for (_, look) in model.looks.range(..(cut, 0)).filter(|(_, l)| l.search.is_some()) {
                for cause in [Cause::Observation(look.id), Cause::Reception(look.id)] {
                    participants.insert(cause, (look.actor, look.subject));
                }
            }
        }
        for (_, signal) in model.signals.range(..(cut, 0)) {
            participants.insert(Cause::Dispatch(signal.id), (signal.source, Some(signal.recipient)));
        }
        for (_, rows) in model.inquiries.range(..cut) {
            for row in rows {
                let signal = &model.signals[&row.signal];
                participants.insert(Cause::Question(signal.id), (signal.recipient, Some(signal.source)));
            }
        }
        let mut audit = Self { model, cut: run.cut(), index, movements: BTreeMap::new(), participants };
        for entry in run.commits() {
            audit.include(entry.stamp.tick, &entry.receipt);
        }
        if let Some(last) = run.commits().next_back() {
            for outcome in &last.receipt.outcomes {
                if let Status::Met { event, tick } = outcome.status {
                    let mut parents = vec![Cause::Event(event)];
                    parents.extend(
                        model.program.objectives[&outcome.objective].after.iter().copied().map(Cause::Objective),
                    );
                    let assertions = model
                        .program
                        .relative()
                        .and_then(|t| t.deadlines.get(&outcome.objective))
                        .map(|limit| limit.assertions.clone())
                        .or_else(|| {
                            model
                                .program
                                .timeline()
                                .and_then(|t| t.deadlines.get(&outcome.objective))
                                .map(|d| d.assertions.clone())
                        })
                        .unwrap_or_default();
                    let support = Support { tick: tick.into(), parents, assertions };
                    audit.index.insert(Cause::Objective(outcome.objective), Cow::Owned(support));
                }
            }
        }
        audit
    }

    fn include(&mut self, tick: u64, receipt: &'a Receipt) {
        self.index.extend(receipt.supports.iter().map(|(&cause, support)| (cause, Cow::Borrowed(support))));
        for attempt in &receipt.attempts {
            let actor = attempt.order.actor;
            let route = match &attempt.result {
                Ok(route) => Some((attempt.order.target, route)),
                Err(Refusal::AlreadyThere) => None,
                Err(_) => continue,
            };
            self.participants.insert(Cause::Attempt { tick, actor }, (actor, None));
            if route.is_some() || attempt.replaced.is_some() {
                let history = self.movements.entry(actor).or_default();
                let (settled, arrival) = history.last().map_or_else(
                    || (self.model.space().people()[&actor].at, None),
                    |prior| (prior.settled, prior.arrival),
                );
                history.push(Change { tick, settled, arrival, route });
            }
        }
        for event in &receipt.events {
            if let Some(other) = event.recipient {
                self.participants.insert(Cause::Event(event.id), (event.actor, Some(other)));
            } else {
                // In the reference adapter only arrivals have no recipient.
                self.movements.entry(event.actor).or_default().push(Change {
                    tick,
                    settled: event.place,
                    arrival: Some(event.id),
                    route: None,
                });
            }
        }
    }

    /// None outside the visible prefix, for an absent person or during
    /// travel between anchors. This result is private to the author.
    pub fn position(&self, actor: u64, tick: u64, phase: Phase) -> Option<Position> {
        if usize::try_from(tick).ok()? >= self.cut {
            return None;
        }
        let person = self.model.space().people().get(&actor)?;
        if !person.present(tick) {
            return None;
        }
        let recent = self.movements.get(&actor).and_then(|rows| {
            let end = rows.partition_point(|c| c.tick < tick || (phase == Phase::AfterArrivals && c.tick == tick));
            rows.get(end.checked_sub(1)?)
        });
        let (anchor, support) = match recent {
            None => (person.at, None),
            Some(change) => match change.route {
                None => (change.settled, change.arrival.map(Cause::Event)),
                Some((target, route)) => (
                    self.model.anchor_on_route(route, target, tick)?,
                    Some(Cause::Attempt { tick: change.tick, actor }),
                ),
            },
        };
        let mut assertions = person.evidence.clone();
        assertions.extend(&self.model.space().anchors()[&anchor].evidence);
        assertions.sort_unstable();
        assertions.dedup();
        Some(Position { actor, anchor, support, assertions })
    }

    /// Trace the original decision inputs and the positions that made
    /// perception and contact possible. Never read a hidden suffix.
    pub fn explain(&self, selected: Cause) -> Option<Explanation> {
        let mut steps = BTreeMap::new();
        let mut positions = BTreeMap::new();
        let mut pending = vec![selected];
        while let Some(cause) = pending.pop() {
            if steps.contains_key(&cause) {
                continue;
            }
            let support = self.index.get(&cause)?.as_ref();
            pending.extend(support.parents.iter().copied());
            let pair = self.participants.get(&cause).copied().or_else(|| {
                let (Cause::Observation(id) | Cause::Reception(id)) = cause else { return None };
                let tick = u64::try_from(support.tick).ok()?;
                self.model.looks.get(&(tick, id)).map(|l| (l.actor, l.subject))
            });
            if let Some((actor, other)) = pair {
                let tick = u64::try_from(support.tick).ok()?;
                let phase = if matches!(cause, Cause::Event(_)) { Phase::AfterArrivals } else { Phase::BeforeTravel };
                let mut places = Vec::new();
                for person in std::iter::once(actor).chain(other.filter(|&o| o != actor)) {
                    let position = self.position(person, tick, phase)?;
                    pending.extend(position.support);
                    places.push(position);
                }
                positions.insert(cause, places);
            }
            steps.insert(cause, support.clone());
        }
        Some(Explanation { selected, steps, positions })
    }
}
