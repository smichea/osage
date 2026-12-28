// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Assign distinct starting slots to people with authored access,
//! spatial and temporal constraints. The actor ID never changes.

use crate::{Blueprint, BuildError, Entity, Person, Size, Space};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

#[derive(Clone, Debug, Default, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Placement {
    pub slots: Vec<Slot>,
    pub roles: Vec<Role>,
}

/// One reserved starting position. A world can declare several slots
/// at the same anchor. Each slot is assigned at most once in a build.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Slot {
    pub id: u64,
    pub at: u64,
    pub opens: u64,
    pub closes: u64,
    #[serde(default)]
    pub tags: BTreeSet<String>,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Role {
    /// Maximum horizontal speed along each straight leg of a generated
    /// door course. Requires a standing plan and its scenario clock.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub door_speed_cm_s: Option<std::num::NonZeroU32>,
    /// Optional square footprint and standing height, including the load.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<Size>,
    pub id: u64,
    pub enters: u64,
    pub leaves: u64,
    #[serde(default)]
    pub passes: Vec<u64>,
    #[serde(default)]
    pub needs: BTreeSet<String>,
    pub evidence: Vec<u64>,
}

impl Role {
    fn at(&self, slot: &Slot) -> Person {
        let mut evidence = self.evidence.clone();
        evidence.extend(&slot.evidence);
        evidence.sort_unstable();
        evidence.dedup();
        Person {
            door_speed_cm_s: self.door_speed_cm_s,
            size: self.size,
            id: self.id,
            at: slot.at,
            enters: self.enters,
            leaves: self.leaves,
            passes: self.passes.clone(),
            evidence,
        }
    }
}

/// A checkable shortage. The listed people's entire set of eligible
/// slots is smaller than the number of people.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Shortage {
    pub people: Vec<u64>,
    pub slots: Vec<u64>,
}

/// Build a complete matching, allowing earlier choices to move to
/// other slots. Ordered IDs break ties independently of file order.
pub fn assign(eligible: &BTreeMap<u64, BTreeSet<u64>>) -> Result<BTreeMap<u64, u64>, Shortage> {
    let mut assignment = BTreeMap::new();
    let mut owner = BTreeMap::new();
    for &start in eligible.keys() {
        let mut reached = BTreeSet::from([start]);
        let mut frontier = VecDeque::from([start]);
        let mut parent = BTreeMap::new();
        let mut free = 'search: loop {
            let Some(actor) = frontier.pop_front() else {
                return Err(Shortage { people: reached.into_iter().collect(), slots: parent.into_keys().collect() });
            };
            for &slot in &eligible[&actor] {
                if parent.contains_key(&slot) {
                    continue;
                }
                parent.insert(slot, actor);
                let Some(&next) = owner.get(&slot) else { break 'search slot };
                if reached.insert(next) {
                    frontier.push_back(next);
                }
            }
        };
        loop {
            let actor = parent[&free];
            owner.insert(free, actor);
            let Some(previous) = assignment.insert(actor, free) else { break };
            free = previous;
        }
    }
    Ok(assignment)
}

// None means that a pair needs individual checks. Returning a shortage
// is conclusive only when every role has exactly the same neighbours.
fn interchangeable(
    space: &Space,
    plan: &Blueprint,
    active: &BTreeMap<u64, &Slot>,
) -> Option<Result<BTreeMap<u64, u64>, Shortage>> {
    let roles = &plan.placement.roles;
    let first = roles.first()?;
    if !plan.required.is_empty() || roles.iter().any(|r| r.needs != first.needs || r.size != first.size) {
        return None;
    }
    let (mut first_entry, mut last_entry) = (first.enters, first.enters);
    let (mut first_exit, mut last_exit) = (first.leaves, first.leaves);
    for role in roles {
        first_entry = first_entry.min(role.enters);
        last_entry = last_entry.max(role.enters);
        first_exit = first_exit.min(role.leaves);
        last_exit = last_exit.max(role.leaves);
    }
    let mut slots = Vec::new();
    for (&id, slot) in active {
        if slot.opens > last_entry
            || slot.closes < first_exit
            || !first.needs.is_subset(&slot.tags)
            || !space.fits_at(first.size, slot.at)
        {
            continue;
        }
        if slot.opens > first_entry || slot.closes < last_exit {
            return None;
        }
        slots.push(id);
    }
    let mut people: Vec<_> = roles.iter().map(|r| r.id).collect();
    people.sort_unstable();
    if people.len() > slots.len() {
        // The first actor with no free slot reaches every previous owner.
        people.truncate(slots.len() + 1);
        return Some(Err(Shortage { people, slots }));
    }
    Some(Ok(people.into_iter().zip(slots).collect()))
}

impl Space {
    pub(super) fn place(
        &mut self,
        plan: &Blueprint,
        duration: u64,
        mut check: impl FnMut(Entity, &[u64]) -> Result<Vec<u64>, BuildError>,
        starts: Option<&mut BTreeMap<u64, BTreeSet<u64>>>,
    ) -> Result<(), BuildError> {
        let mut active = BTreeMap::new();
        for slot in &plan.placement.slots {
            let entity = Entity::Slot(slot.id);
            let mut missing = check(entity, &slot.evidence)?;
            if slot.opens >= slot.closes {
                return Err(BuildError::InvalidWindow(entity));
            }
            if let Some(inactive) = self.excluded.get(&Entity::Anchor(slot.at)) {
                missing.extend(inactive);
                missing.sort_unstable();
                missing.dedup();
            } else if !self.anchors.contains_key(&slot.at) {
                return Err(BuildError::InvalidAnchor(entity, slot.at));
            }
            if missing.is_empty() {
                active.insert(slot.id, slot);
            } else {
                self.excluded.insert(entity, missing);
            }
        }
        for role in &plan.placement.roles {
            let entity = Entity::Person(role.id);
            let missing = check(entity, &role.evidence)?;
            if !missing.is_empty() {
                return Err(BuildError::AbsentPerson(role.id, missing));
            }
            if role.enters >= role.leaves || role.leaves > duration {
                return Err(BuildError::InvalidWindow(entity));
            }
        }
        self.assigned = interchangeable(self, plan, &active)
            .unwrap_or_else(|| {
                let eligible = self.eligible_slots(plan, &active);
                if let Some(starts) = starts {
                    for (&actor, slots) in &eligible {
                        starts.insert(actor, slots.iter().map(|id| active[id].at).collect());
                    }
                }
                assign(&eligible)
            })
            .map_err(BuildError::InsufficientSlots)?;
        for role in &plan.placement.roles {
            let slot = active[&self.assigned[&role.id]];
            self.people.insert(role.id, role.at(slot));
        }
        Ok(())
    }

    fn eligible_slots(&self, plan: &Blueprint, active: &BTreeMap<u64, &Slot>) -> BTreeMap<u64, BTreeSet<u64>> {
        let mut eligible = BTreeMap::new();
        for role in &plan.placement.roles {
            let trips: Vec<_> = plan.required.iter().filter(|trip| trip.actor == role.id).collect();
            let mut options = BTreeSet::new();
            for (&id, slot) in active {
                if slot.opens > role.enters
                    || slot.closes < role.leaves
                    || !role.needs.is_subset(&slot.tags)
                    || !self.fits_at(role.size, slot.at)
                {
                    continue;
                }
                if trips.is_empty() {
                    options.insert(id);
                    continue;
                }
                let person = role.at(slot);
                let fits = trips.iter().all(|trip| {
                    self.route_for(&person, slot.at, trip.to, trip.depart, crate::Link::next_crossing)
                        .is_some_and(|route| route.arrival < trip.before)
                });
                if fits {
                    options.insert(id);
                }
            }
            eligible.insert(role.id, options);
        }
        eligible
    }
}
