// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Construction needs for a mission prefix. Never expose this reachability
//! or the private event schedule as a character's own knowledge.

use crate::Space;
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Incoming {
    pub id: u64,
    /// Active anchor at which this event enters the represented area.
    pub at: u64,
    pub tick: u64,
}

/// Explicit needs, independent of travel. The caller supplies the approved
/// dependencies of the selected mission, including sources outside the graph
/// of traversable links. All locations must exist in the active anchor set.
#[derive(Clone, Debug, Default, Eq, PartialEq, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Dependencies {
    pub visible: Vec<u64>,
    pub audible: Vec<u64>,
    /// Fixed placements and places that a rule or objective references.
    pub pinned: Vec<u64>,
    pub incoming: Vec<Incoming>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Scope {
    pub before: u64,
    /// Earliest arrival by actor, then anchor. Empty for a later entrant.
    pub arrivals: BTreeMap<u64, BTreeMap<u64, u64>>,
    pub reachable: BTreeSet<u64>,
    /// All links traversable to completion by at least one requested actor.
    pub links: BTreeSet<u64>,
    /// Declared reasons survive even if the same anchor can also be reached.
    pub visible: BTreeSet<u64>,
    pub audible: BTreeSet<u64>,
    pub pinned: BTreeSet<u64>,
    pub incoming: BTreeMap<u64, Incoming>,
    /// Required anchors outside the union of the actors' reachable sets.
    pub remote: BTreeSet<u64>,
}

impl Scope {
    /// All anchor IDs needed to build detail for this prefix.
    pub fn anchors(&self) -> BTreeSet<u64> {
        &self.reachable | &self.remote
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ScopeError {
    InvalidHorizon(u64),
    UnknownActor(u64),
    UnavailableAnchor(u64),
    DuplicateIncoming(u64),
    InvalidIncomingTick { id: u64, tick: u64 },
}

impl fmt::Display for ScopeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidHorizon(t) => write!(f, "scope horizon {t} must be positive and within the build duration"),
            Self::UnknownActor(id) => write!(f, "unknown scope actor {id}"),
            Self::UnavailableAnchor(id) => write!(f, "unknown or inactive scope anchor {id}"),
            Self::DuplicateIncoming(id) => write!(f, "duplicate incoming event {id}"),
            Self::InvalidIncomingTick { id, tick } => {
                write!(f, "incoming event {id} at tick {tick} is outside the build duration")
            }
        }
    }
}

impl std::error::Error for ScopeError {}

impl Space {
    /// Expand each requested traveller from their own spawn at entry, for
    /// ticks in [0, before). No dependency creates a new route origin.
    /// Validate the complete schedule but include only events in the prefix.
    pub fn scope(&self, before: u64, actors: &[u64], dependencies: &Dependencies) -> Result<Scope, ScopeError> {
        if before == 0 || before > self.duration {
            return Err(ScopeError::InvalidHorizon(before));
        }
        let visible: BTreeSet<_> = dependencies.visible.iter().copied().collect();
        let audible: BTreeSet<_> = dependencies.audible.iter().copied().collect();
        let pinned: BTreeSet<_> = dependencies.pinned.iter().copied().collect();
        let mut remote: BTreeSet<_> = visible.iter().chain(&audible).chain(&pinned).copied().collect();
        if let Some(&id) = remote.iter().find(|id| !self.anchors.contains_key(id)) {
            return Err(ScopeError::UnavailableAnchor(id));
        }
        let mut incoming = BTreeMap::new();
        let mut events = dependencies.incoming.clone();
        events.sort_unstable();
        let mut previous = None;
        for event in events {
            if previous == Some(event.id) {
                return Err(ScopeError::DuplicateIncoming(event.id));
            }
            previous = Some(event.id);
            if !self.anchors.contains_key(&event.at) {
                return Err(ScopeError::UnavailableAnchor(event.at));
            }
            if event.tick >= self.duration {
                return Err(ScopeError::InvalidIncomingTick { id: event.id, tick: event.tick });
            }
            if event.tick < before {
                remote.insert(event.at);
                incoming.insert(event.id, event);
            }
        }

        let mut arrivals = BTreeMap::new();
        let mut reachable = BTreeSet::new();
        let mut links = BTreeSet::new();
        for actor in actors.iter().copied().collect::<BTreeSet<_>>() {
            let person = self.people.get(&actor).ok_or(ScopeError::UnknownActor(actor))?;
            let times = if person.enters < before {
                self.arrival_times(
                    person,
                    person.at,
                    person.enters..before,
                    None,
                    crate::Link::next_crossing,
                    |link, _, _| {
                        links.insert(link.id);
                    },
                )
            } else {
                BTreeMap::new()
            };
            reachable.extend(times.keys().copied());
            arrivals.insert(actor, times);
        }
        remote.retain(|id| !reachable.contains(id));
        Ok(Scope { before, arrivals, reachable, links, visible, audible, pinned, incoming, remote })
    }
}
