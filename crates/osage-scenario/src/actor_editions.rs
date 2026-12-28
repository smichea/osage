// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Select one complete account of each dated actor before placement.
//! The private inputs never become part of a physical preview.

use super::{
    Blueprint, BuildError, Draft, Member, Memory,
    build::invalid,
    history::WorldSlice,
    minds::{language::Entry, prelude::EarlierProfile},
    spatial::{Person, placement::Role},
};
use serde::{Deserialize, Serialize};
use std::{
    borrow::Cow,
    collections::{BTreeMap, BTreeSet},
};

/// Edition IDs are local to the stable actor ID. All selector claims must
/// be selected together. The profile has its own independent evidence.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ActorEdition {
    pub actor: u64,
    pub id: u64,
    pub evidence: Vec<u64>,
    pub state: Attendance,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Attendance {
    Present(Box<ActorProfile>),
    Absent {},
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ActorProfile {
    pub start: ActorStart,
    pub member: Member,
    #[serde(default)]
    pub vocabulary: Vec<Entry>,
    #[serde(default)]
    pub memories: Vec<Memory>,
    /// Earlier abilities specific to this edition, on the shared backstory clock.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub earlier: Vec<EarlierProfile>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ActorStart {
    Fixed(Person),
    Assigned(Role),
}

/// Author-facing record of the selected edition, including an explicit absence.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SelectedActor {
    pub edition: u64,
    pub present: bool,
    pub evidence: Vec<u64>,
}

pub(super) struct Roster<'a> {
    pub common: &'a Draft,
    members: Vec<Member>,
    memories: Vec<Memory>,
    pub vocabulary: Cow<'a, [Entry]>,
    pub earlier: Cow<'a, [EarlierProfile]>,
}

impl ActorProfile {
    // All evidence lists, including those of dormant profiles, must
    // name existing claims. Test actual admission only on the winner.
    fn check(&self, actor: u64, known: &impl Fn(&[u64]) -> bool) -> Result<(), &'static str> {
        let (id, proof) = match &self.start {
            ActorStart::Fixed(p) => (p.id, &p.evidence),
            ActorStart::Assigned(r) => (r.id, &r.evidence),
        };
        let m = &self.member;
        if id != actor
            || m.policy.actor != actor
            || self.vocabulary.iter().any(|e| e.actor != actor)
            || self.memories.iter().any(|e| e.observation.recipient != actor)
            || self.earlier.iter().any(|p| p.actor != actor || p.vocabulary.iter().any(|v| v.actor != actor))
        {
            return Err("position, role, vocabulary and opening memories must belong to this actor");
        }
        let supports = [proof, &m.evidence]
            .into_iter()
            .chain(self.memories.iter().map(|x| &x.evidence))
            .chain(self.vocabulary.iter().map(|x| &x.evidence))
            .chain(self.earlier.iter().map(|p| &p.evidence))
            .chain(self.earlier.iter().flat_map(|p| p.vocabulary.iter().map(|x| &x.evidence)))
            .chain(m.learning.iter().map(|x| &x.evidence))
            .chain(m.goals.iter().map(|x| &x.evidence))
            .chain(m.contingencies.iter().map(|x| &x.evidence))
            .chain(m.outcome_memories.iter().map(|x| &x.evidence))
            .chain(m.travel_memory.iter().map(|x| &x.evidence))
            .chain(m.reconsider_wait.iter().map(|x| &x.evidence))
            .chain(m.offer.iter().filter_map(|x| x.wait_for_recipient.as_ref()).map(|x| &x.evidence));
        for ids in supports {
            if !known(ids) {
                return Err("missing or unknown evidence in actor profile");
            }
        }
        Ok(())
    }
}

fn include(target: &mut Vec<u64>, evidence: &[u64]) {
    target.extend_from_slice(evidence);
    target.sort_unstable();
    target.dedup();
}

impl<'a> Roster<'a> {
    pub fn members(&self) -> impl Iterator<Item = &Member> {
        self.common.cast.iter().chain(&self.members)
    }

    pub fn memories(&self) -> impl Iterator<Item = &Memory> {
        self.common.memories.iter().chain(&self.memories)
    }

    fn add(&mut self, profile: &ActorProfile, evidence: &[u64], space: &mut Blueprint) {
        let ActorProfile { start, mut member, mut vocabulary, mut memories, mut earlier } = profile.clone();
        match start {
            ActorStart::Fixed(mut p) => {
                include(&mut p.evidence, evidence);
                space.people.push(p);
            }
            ActorStart::Assigned(mut r) => {
                include(&mut r.evidence, evidence);
                space.placement.roles.push(r);
            }
        }
        include(&mut member.evidence, evidence);
        self.members.push(member);
        for m in &mut memories {
            include(&mut m.evidence, evidence);
        }
        self.memories.extend(memories);
        if !earlier.is_empty() {
            for row in &mut earlier {
                include(&mut row.evidence, evidence);
            }
            self.earlier.to_mut().extend(earlier);
        }
        if !vocabulary.is_empty() {
            for row in &mut vocabulary {
                include(&mut row.evidence, evidence);
            }
            self.vocabulary.to_mut().extend(vocabulary);
        }
    }

    pub fn select(
        draft: &'a Draft,
        space: &mut Cow<'_, Blueprint>,
        catalogue: &BTreeSet<u64>,
        slice: &WorldSlice,
    ) -> Result<(Self, BTreeMap<u64, SelectedActor>), BuildError> {
        let earlier = draft.backstory.as_ref().map_or(&[][..], |b| b.earlier.as_slice());
        let mut roster = Self {
            common: draft,
            members: vec![],
            memories: vec![],
            vocabulary: Cow::Borrowed(&draft.vocabulary),
            earlier: Cow::Borrowed(earlier),
        };
        let mut selected = BTreeMap::new();
        if draft.actor_editions.is_empty() {
            return Ok((roster, selected));
        }
        let common: BTreeSet<_> = space
            .people
            .iter()
            .map(|p| p.id)
            .chain(space.placement.roles.iter().map(|r| r.id))
            .chain(draft.cast.iter().map(|m| m.policy.actor))
            .collect();
        let shared_profiles: BTreeSet<_> = earlier.iter().map(|x| x.actor).collect();
        let mut rows = BTreeMap::<u64, BTreeMap<u64, &ActorEdition>>::new();
        for row in &draft.actor_editions {
            if rows.entry(row.actor).or_default().insert(row.id, row).is_some() {
                return Err(invalid(format!("actor_editions[{}]", row.actor), "duplicate edition ID"));
            }
        }
        for (actor, editions) in rows {
            let path = format!("actor_editions[{actor}]");
            if common.contains(&actor) {
                return Err(invalid(path, "a dated actor already has a common position or role"));
            }
            let mut active = Vec::new();
            for (&id, row) in &editions {
                let key = format!("{path}[{id}]");
                let known = |ids: &[u64]| !ids.is_empty() && ids.iter().all(|i| catalogue.contains(i));
                if !known(&row.evidence) {
                    return Err(invalid(&key, "missing or unknown selector evidence"));
                }
                if let Attendance::Present(profile) = &row.state {
                    profile.check(actor, &known).map_err(|why| invalid(&key, why))?;
                }
                if row.evidence.iter().all(|i| slice.contains(*i)) {
                    active.push(id);
                }
            }
            let [id] = active.as_slice() else {
                return Err(invalid(path, format!("expected one supported edition, found {active:?}")));
            };
            let row = editions[id];
            let mut evidence = row.evidence.clone();
            evidence.sort_unstable();
            evidence.dedup();
            let present = if let Attendance::Present(profile) = &row.state {
                if !profile.earlier.is_empty() && (draft.backstory.is_none() || shared_profiles.contains(&actor)) {
                    return Err(invalid(path, "earlier profiles need a backstory and one timeline per actor"));
                }
                roster.add(profile, &evidence, space.to_mut());
                true
            } else {
                false
            };
            selected.insert(actor, SelectedActor { edition: *id, present, evidence });
        }
        Ok((roster, selected))
    }
}
