// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Evaluate authored objectives against a prefix of accepted events.
//! The caller owns authorization, action arbitration, journal completeness and scoring.

use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::sync::Arc;

mod diagnosis;
pub use diagnosis::{Diagnosis, Miss, Timing};

/// A committed fact. The ID records journal order, including at the same tick.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Event {
    pub id: u64,
    /// Absent on the first event of a group. Further members name
    /// that first ID and share its tick. A single event is its own group.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub simultaneous_with: Option<u64>,
    pub tick: u64,
    pub verb: u64,
    pub actor: u64,
    pub recipient: Option<u64>,
    pub object: Option<u64>,
    pub place: u64,
}

impl Event {
    /// Prerequisites must precede the whole group.
    pub fn first_id(&self) -> u64 {
        self.simultaneous_with.unwrap_or(self.id)
    }

    fn check_group(&self, previous: Option<&Self>) -> Result<(), String> {
        if let Some(first) = self.simultaneous_with
            && previous.is_none_or(|p| p.tick != self.tick || p.first_id() != first)
        {
            return Err(format!("event {} cannot continue simultaneous group {first}", self.id));
        }
        Ok(())
    }
}

/// A capability declared by the world for the current build.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Emitter {
    pub verb: u64,
    pub actor: u64,
}

/// Match one event in [start, end) after all prerequisites. Absent filters are wildcards.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Objective {
    pub id: u64,
    pub start: u64,
    pub end: u64,
    #[serde(default)]
    pub after: Vec<u64>,
    pub verb: u64,
    pub actor: Option<u64>,
    pub recipient: Option<u64>,
    pub object: Option<u64>,
    pub place: Option<u64>,
}

impl Objective {
    /// An authoring check for producers with a fixed set of fields. This
    /// does not establish that the producer can reach the place or time.
    pub fn accepts_fields(&self, verb: u64, actor: u64, recipient: Option<u64>, object: Option<u64>) -> bool {
        self.verb == verb
            && self.actor.is_none_or(|v| v == actor)
            && self.recipient.is_none_or(|v| Some(v) == recipient)
            && self.object.is_none_or(|v| Some(v) == object)
    }

    // Compilation guarantees a nonempty interval. Sealing the last
    // admissible tick leaves no opportunity for a future witness.
    fn closed_through(&self, now: u64) -> bool {
        now >= self.end - 1
    }

    fn matches(&self, event: &Event) -> bool {
        (self.start..self.end).contains(&event.tick) && self.accepts_event_fields(event)
    }

    fn accepts_event_fields(&self, event: &Event) -> bool {
        self.accepts_fields(event.verb, event.actor, event.recipient, event.object)
            && self.place.is_none_or(|v| v == event.place)
    }
}

/// A satisfied objective keeps its first witness after the deadline.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub enum Status {
    Pending,
    Met { event: u64, tick: u64 },
    Expired,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Outcome {
    pub objective: u64,
    pub status: Status,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mission(Arc<Plan>);

#[derive(Debug, Eq, PartialEq)]
struct Plan {
    start: u64,
    end: u64,
    actors: BTreeSet<u64>,
    objects: BTreeSet<u64>,
    places: BTreeSet<u64>,
    emitters: BTreeSet<(u64, u64)>,
    objectives: Vec<Objective>,
    prerequisites: Vec<Vec<usize>>,
}

impl Mission {
    /// Resolve objective references and check necessary temporal constraints.
    /// The caller checks reachability. An empty objective list permits open observation.
    pub fn compile(
        start: u64,
        end: u64,
        objectives: &[Objective],
        actors: &[u64],
        objects: &[u64],
        places: &[u64],
        emitters: &[Emitter],
    ) -> Result<Self, String> {
        if start >= end {
            return Err("empty mission interval".into());
        }
        let mut mission = Plan {
            start,
            end,
            actors: actors.iter().copied().collect(),
            objects: objects.iter().copied().collect(),
            places: places.iter().copied().collect(),
            emitters: BTreeSet::new(),
            objectives: objectives.to_vec(),
            prerequisites: vec![Vec::new(); objectives.len()],
        };
        for emitter in emitters {
            if !mission.actors.contains(&emitter.actor) {
                return Err(format!("unknown emitter actor {}", emitter.actor));
            }
            mission.emitters.insert((emitter.verb, emitter.actor));
        }
        let mut by_id = BTreeMap::new();
        for (i, o) in objectives.iter().enumerate() {
            if by_id.insert(o.id, i).is_some() {
                return Err(format!("duplicate objective {}", o.id));
            }
            if o.start < start || o.end > end || o.start >= o.end {
                return Err(format!("invalid interval for objective {}", o.id));
            }
            mission
                .validate(o.verb, o.actor, o.recipient, o.object, o.place)
                .map_err(|why| format!("objective {}: {why}", o.id))?;
        }

        // Propagate the earliest possible tick. Distinct commits may share a tick.
        let mut successors = vec![Vec::new(); objectives.len()];
        let mut remaining = Vec::new();
        let mut earliest = Vec::new();
        let mut ready = VecDeque::new();
        for (i, o) in objectives.iter().enumerate() {
            let mut seen = BTreeSet::new();
            for id in &o.after {
                let &p = by_id.get(id).ok_or_else(|| format!("objective {}: unknown prerequisite {id}", o.id))?;
                if !seen.insert(p) {
                    return Err(format!("objective {}: duplicate prerequisite {id}", o.id));
                }
                mission.prerequisites[i].push(p);
                successors[p].push(i);
            }
            remaining.push(o.after.len());
            earliest.push(o.start);
            if o.after.is_empty() {
                ready.push_back(i);
            }
        }
        while let Some(i) = ready.pop_front() {
            for &next in &successors[i] {
                earliest[next] = earliest[next].max(earliest[i]);
                if earliest[next] >= objectives[next].end {
                    return Err(format!("unreachable deadline for objective {}", objectives[next].id));
                }
                remaining[next] -= 1;
                if remaining[next] == 0 {
                    ready.push_back(next);
                }
            }
        }
        if remaining.iter().any(|&count| count != 0) {
            return Err("cyclic objective dependencies".into());
        }
        Ok(Self(Arc::new(mission)))
    }

    /// Start an independent cursor over this immutable mission.
    pub fn progress(&self) -> Progress {
        Progress {
            mission: self.clone(),
            through: None,
            last_id: None,
            outcomes: self.0.objectives.iter().map(|o| Outcome { objective: o.id, status: Status::Pending }).collect(),
        }
    }

    /// Evaluate an ordered prefix through `now` inclusive. Preserve author order.
    /// IDs can have gaps. Independent objectives may share a witness.
    pub fn evaluate(&self, events: &[Event], now: u64) -> Result<Vec<Outcome>, String> {
        self.0.evaluate(events, now)
    }
}

impl Plan {
    fn validate(
        &self,
        verb: u64,
        actor: Option<u64>,
        recipient: Option<u64>,
        object: Option<u64>,
        place: Option<u64>,
    ) -> Result<(), String> {
        for (name, id, catalog) in [
            ("actor", actor, &self.actors),
            ("recipient", recipient, &self.actors),
            ("object", object, &self.objects),
            ("place", place, &self.places),
        ] {
            if let Some(id) = id
                && !catalog.contains(&id)
            {
                return Err(format!("unknown {name} {id}"));
            }
        }
        let can_emit = match actor {
            Some(id) => self.emitters.contains(&(verb, id)),
            None => self.emitters.range((verb, 0)..=(verb, u64::MAX)).next().is_some(),
        };
        if !can_emit {
            return Err(format!("missing emitter for verb {verb}"));
        }
        Ok(())
    }

    fn evaluate(&self, events: &[Event], now: u64) -> Result<Vec<Outcome>, String> {
        let mut evidence = vec![None; self.objectives.len()];
        let mut previous: Option<&Event> = None;
        for event in events {
            if previous.is_some_and(|p| event.id <= p.id || event.tick < p.tick) {
                return Err(format!("unordered event {}", event.id));
            }
            if !(self.start..self.end).contains(&event.tick) || event.tick > now {
                return Err(format!("event {} outside evaluation interval", event.id));
            }
            self.validate(event.verb, Some(event.actor), event.recipient, event.object, Some(event.place))
                .map_err(|why| format!("event {}: {why}", event.id))?;
            event.check_group(previous)?;
            previous = Some(event);
            for (i, objective) in self.objectives.iter().enumerate() {
                if evidence[i].is_none()
                    && objective.matches(event)
                    && self.prerequisites[i].iter().all(|&p| evidence[p].is_some_and(|(id, _)| id < event.first_id()))
                {
                    evidence[i] = Some((event.id, event.tick));
                }
            }
        }
        Ok(self
            .objectives
            .iter()
            .zip(evidence)
            .map(|(o, proof)| Outcome {
                objective: o.id,
                status: match proof {
                    Some((event, tick)) => Status::Met { event, tick },
                    None if o.closed_through(now) => Status::Expired,
                    None => Status::Pending,
                },
            })
            .collect())
    }
}

/// An independently clonable cursor. Clones share only the immutable mission.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Progress {
    mission: Mission,
    through: Option<u64>,
    last_id: Option<u64>,
    outcomes: Vec<Outcome>,
}

impl Progress {
    /// Seal all ticks through `now` inclusive. Supply only new events, ordered by
    /// increasing ID and nondecreasing tick. A single batch can cover several ticks.
    /// Empty batches advance deadlines. A rejected batch leaves this cursor unchanged.
    pub fn advance(&mut self, events: &[Event], now: u64) -> Result<Vec<Outcome>, String> {
        if self.through.is_some_and(|tick| now <= tick) {
            return Err(format!("tick {now} already sealed"));
        }
        let plan = &self.mission.0;
        // Validate the entire batch before recording even its first witness.
        let mut last_id = self.last_id;
        let mut earliest = plan.start;
        let mut previous = None;
        for event in events {
            if last_id.is_some_and(|id| event.id <= id) || event.tick < earliest {
                return Err(format!("unordered event {}", event.id));
            }
            if self.through.is_some_and(|tick| event.tick <= tick) || event.tick > now || event.tick >= plan.end {
                return Err(format!("event {} outside new interval", event.id));
            }
            plan.validate(event.verb, Some(event.actor), event.recipient, event.object, Some(event.place))
                .map_err(|why| format!("event {}: {why}", event.id))?;
            event.check_group(previous)?;
            previous = Some(event);
            last_id = Some(event.id);
            earliest = event.tick;
        }

        for event in events {
            for (i, objective) in plan.objectives.iter().enumerate() {
                if self.outcomes[i].status == Status::Pending
                    && objective.matches(event)
                    && plan.prerequisites[i].iter().all(
                        |&p| matches!(self.outcomes[p].status, Status::Met { event: id, .. } if id < event.first_id()),
                    )
                {
                    self.outcomes[i].status = Status::Met { event: event.id, tick: event.tick };
                }
            }
        }
        // A batch may cross a deadline and contain a witness just before it.
        for (objective, outcome) in plan.objectives.iter().zip(&mut self.outcomes) {
            if outcome.status == Status::Pending && objective.closed_through(now) {
                outcome.status = Status::Expired;
            }
        }
        self.through = Some(now);
        self.last_id = last_id;
        Ok(self.outcomes.clone())
    }
}

#[cfg(test)]
mod tests;
