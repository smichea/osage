// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Turn an earlier chronology into private decision state. Keep the
//! original inputs and admitted evidence separate from the role's view.

use super::{
    BuildError, Cause, Package, Resident, Support,
    actor_editions::Roster,
    build::invalid,
    minds::{
        language::{Book, Utterance},
        learning::Lesson,
        prelude::{EarlierProfile, Outcome, Prelude},
    },
};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Backstory {
    pub prelude: Prelude,
    pub basis: Vec<Basis>,
    /// Complete older profiles for actors whose knowledge changed before the visit.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub earlier: Vec<EarlierProfile>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Basis {
    pub event: u64,
    pub evidence: Vec<u64>,
}

/// Private author record, including forms that never became beliefs.
/// A successful interpretation is the listener's (topic, value).
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EarlierEvent {
    pub outcome: Outcome,
    pub utterance: Option<Utterance>,
    pub interpretation: Option<(u64, u64)>,
    pub assertions: Vec<u64>,
    pub lessons: Vec<u64>,
    pub speaker_support: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Prior {
    // Preserve all prior decisions for build identity, even when two
    // chronologies result in the same opening beliefs.
    chronology: Prelude,
    pub(super) events: BTreeMap<u64, EarlierEvent>,
    pub(super) supports: BTreeMap<Cause, Support>,
    pub(super) lessons: BTreeMap<u64, Lesson>,
}

impl Package {
    /// Author-only results, including missed contacts and disputes.
    pub fn prior_outcomes(&self) -> impl Iterator<Item = (&u64, &Outcome)> {
        self.opening.iter().flat_map(|prior| &prior.events).map(|(id, event)| (id, &event.outcome))
    }

    /// Earlier scenes indexed by their first sound, for private review.
    pub fn earlier_lessons(&self) -> impl Iterator<Item = (&u64, &Lesson)> {
        self.opening.iter().flat_map(|prior| &prior.lessons)
    }

    /// Keep expressions, private interpretation and evidence off role projections.
    pub fn earlier_event(&self, id: u64) -> Option<&EarlierEvent> {
        self.opening.as_ref()?.events.get(&id)
    }
}

pub(super) fn prepare(
    roster: &Roster<'_>,
    vocabulary: &Book,
    people: &mut BTreeMap<u64, Resident>,
    schedule: &mut BTreeMap<u64, Vec<u64>>,
    recipients: &mut BTreeMap<u64, u64>,
    require: &mut impl FnMut(String, &[u64]) -> Result<(), BuildError>,
) -> Result<Option<Prior>, BuildError> {
    let Some(story) = &roster.common.backstory else { return Ok(None) };
    if roster.memories().next().is_some() {
        return Err(invalid("backstory", "choose earlier events or initial memories"));
    }
    let prelude = &story.prelude;
    let mut languages: BTreeSet<_> = roster.vocabulary.iter().map(|e| e.language).collect();
    for row in roster.earlier.iter() {
        let path = format!("backstory.earlier[{}][{}]", row.actor, row.before);
        require(path.clone(), &row.evidence)?;
        for (index, entry) in row.vocabulary.iter().enumerate() {
            languages.insert(entry.language);
            require(format!("{path}.vocabulary[{index}]"), &entry.evidence)?;
        }
    }
    for e in &prelude.encounters {
        if e.language.is_some_and(|id| !languages.contains(&id)) {
            return Err(invalid(format!("backstory[{}]", e.id), "unknown language"));
        }
    }
    let mut evidence = BTreeMap::new();
    for row in &story.basis {
        let path = format!("backstory[{}]", row.event);
        require(path.clone(), &row.evidence)?;
        if evidence.insert(row.event, &row.evidence).is_some() {
            return Err(invalid(path, "duplicate evidence row"));
        }
    }
    let encounters = prelude.encounters.iter().map(|e| (e.id, e.observer));
    for (id, actor) in prelude.observations.iter().map(|o| (o.id, o.recipient)).chain(encounters) {
        if recipients.insert(id, actor).is_some() || !evidence.contains_key(&id) {
            return Err(invalid(format!("backstory[{id}]"), "duplicate ID or missing supporting assertions"));
        }
    }
    if evidence.len() != prelude.observations.len() + prelude.encounters.len() {
        return Err(invalid("backstory.basis", "support listed for an unknown earlier event"));
    }

    let policies = roster.members().map(|m| (&m.policy, m.learning.as_slice()));
    let mut opening =
        prelude.compile_for(policies, vocabulary, &roster.earlier).map_err(|why| invalid("backstory", why))?;
    let events: BTreeMap<_, _> = std::mem::take(&mut opening.outcomes)
        .into_iter()
        .map(|(id, outcome)| {
            let detail = opening.details.remove(&id).unwrap_or_default();
            let assertions =
                evidence[&id].iter().copied().chain(detail.evidence).collect::<BTreeSet<_>>().into_iter().collect();
            (
                id,
                EarlierEvent {
                    outcome,
                    utterance: detail.utterance,
                    interpretation: detail.interpretation,
                    lessons: detail.lessons,
                    speaker_support: detail.speaker_support,
                    assertions,
                },
            )
        })
        .collect();
    for (&id, person) in people.iter_mut() {
        // Copy the revision floor for expired claims as well as current beliefs.
        person.mind = opening.mind(id).ok_or_else(|| invalid("backstory", "missing role"))?.clone();
    }
    for memory in opening.memories {
        if let Some(tick) = memory.expires {
            schedule.entry(tick).or_default().push(memory.recipient);
        }
    }
    let deliveries: BTreeMap<_, _> = prelude
        .observations
        .iter()
        .map(|o| (o.id, o.delivered))
        .chain(prelude.encounters.iter().map(|e| (e.id, e.delivered)))
        .collect();
    let mut supports: BTreeMap<_, _> = opening
        .parents
        .into_iter()
        .map(|(id, causes)| {
            let tick = i128::from(deliveries[&id]) - i128::from(prelude.start);
            let parents = causes
                .into_iter()
                .map(Cause::Observation)
                .chain(events[&id].lessons.iter().copied().map(Cause::Lesson))
                .collect();
            let assertions = events[&id].assertions.clone();
            (Cause::Observation(id), Support { tick, parents, assertions })
        })
        .collect();
    let mut lessons = BTreeMap::new();
    for lesson in opening.lessons {
        let id = lesson.sounds[0];
        let tick = i128::from(deliveries[&id]) - i128::from(prelude.start);
        let rule = people[&lesson.actor].mind.learning_rule(lesson.utterance.language).expect("configured language");
        let parents = super::authority::lesson_parents(&lesson);
        supports.insert(Cause::Lesson(id), Support { tick, parents, assertions: rule.evidence.clone() });
        for &sound in &lesson.sounds {
            // The speaker's support exists even without a listener report.
            let event = &events[&sound];
            let parents = event.speaker_support.iter().copied().map(Cause::Observation).collect();
            supports.insert(Cause::Sound(sound), Support { tick, parents, assertions: event.assertions.clone() });
        }
        lessons.insert(id, lesson);
    }
    Ok(Some(Prior { chronology: prelude.clone(), events, supports, lessons }))
}
