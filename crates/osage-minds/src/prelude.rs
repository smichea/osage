// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Compile private perceptions and encounters before mission tick zero.
//! The host validates contact, author evidence and the full observation ID
//! namespace. Only the resulting individual minds belong in decision state.

use std::collections::{BTreeMap, BTreeSet};

use serde::Deserialize;

use crate::{
    Admission, Belief, Mind, Observation, Policy,
    language::{Blocked, Book, Utterance},
    learning::{Exposure, Learning, Lesson},
};

mod earlier;
#[cfg(test)]
mod speech;
pub use earlier::EarlierProfile;

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Prelude {
    /// Absolute tick corresponding to mission tick zero. All deliveries precede it.
    pub start: u64,
    /// Direct perceptions only. The recipient must admit their own source ID.
    pub observations: Vec<Observation>,
    pub encounters: Vec<Encounter>,
}

/// An opportunity to pass on a claim. Its value comes only from the speaker.
/// Revision and expiry describe the new report as visible to this observer.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Encounter {
    pub id: u64,
    pub speaker: u64,
    pub observer: u64,
    /// Omit for a directly shared code. Otherwise only an audible form travels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<u64>,
    pub topic: u64,
    pub revision: u64,
    pub dispatch: u64,
    pub delivered: u64,
    pub expires: Option<u64>,
    /// Explicit contact decision supplied by the world's population pass.
    pub admitted: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Outcome {
    Admitted,
    NoContact,
    Unknown,
    Conflict,
    Inexpressible,
    Unintelligible,
    Untrusted,
    Superseded,
}

impl Encounter {
    fn report(&self, topic: u64, value: u64) -> Observation {
        Observation {
            id: self.id,
            recipient: self.observer,
            source: self.speaker,
            topic,
            value,
            revision: self.revision,
            observed: self.dispatch,
            delivered: self.delivered,
            expires: self.expires,
        }
    }
}

/// Author-only details. An unintelligible form has no interpretation.
/// The pair is the listener's (topic, value), even for a rejected report.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Details {
    pub utterance: Option<Utterance>,
    pub interpretation: Option<(u64, u64)>,
    pub evidence: Vec<u64>,
    /// Previously completed scenes used to understand this delivery.
    pub lessons: Vec<u64>,
    /// Support at dispatch, even if the listener only heard the form.
    pub speaker_support: Vec<u64>,
}

fn accept(
    minds: &mut BTreeMap<u64, Mind>,
    parents: &mut BTreeMap<u64, Vec<u64>>,
    report: Observation,
    support: Vec<u64>,
    earlier: Option<&[u64]>,
    live: bool,
) -> Result<Outcome, String> {
    let id = report.id;
    let person = minds.get_mut(&report.recipient).unwrap();
    let result = person
        .receive(&report, report.delivered, live, None, earlier)
        .map_err(|why| format!("observation {id}: {why}"))?;
    match result {
        Admission::Admitted => {
            parents.insert(id, support);
            Ok(Outcome::Admitted)
        }
        Admission::Untrusted if report.source == report.recipient => Err(format!("untrusted direct perception {id}")),
        Admission::Untrusted => Ok(Outcome::Untrusted),
        Admission::Superseded => Ok(Outcome::Superseded),
        Admission::Duplicate => Err(format!("duplicate prelude ID {id}")),
    }
}

/// Private author diagnostics and opening snapshots. Keep ancestors and
/// failed contacts out of the observer's view.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Opening {
    /// Latest active reports, including disputed alternatives, sorted by ID.
    /// Timestamps are relative to mission start. Both past dates become zero.
    pub memories: Vec<Observation>,
    /// Each admitted report points to its speaker's support at dispatch.
    /// Direct perceptions have no parents. Retain even expired ancestors.
    pub parents: BTreeMap<u64, Vec<u64>>,
    pub outcomes: BTreeMap<u64, Outcome>,
    pub details: BTreeMap<u64, Details>,
    pub lessons: Vec<Lesson>,
    minds: BTreeMap<u64, Mind>,
}

impl Opening {
    /// Clone this snapshot to run the mission. Replaying only the flattened
    /// memories loses superseded revisions and the distinction from new mail.
    pub fn mind(&self, actor: u64) -> Option<&Mind> {
        self.minds.get(&actor)
    }
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(super) struct Prior {
    pub(super) ids: BTreeSet<u64>,
    pub(super) latest: BTreeMap<(u64, u64), u64>,
}

impl Mind {
    fn rebase(&mut self, start: u64) {
        // Keep the windows but start a new clock for subsequent scenes.
        if let Some(learner) = self.learning.as_mut() {
            std::sync::Arc::make_mut(learner).last = None;
        }
        let mut prior = Prior::default();
        for r in self.records.values() {
            let revision = prior.latest.entry((r.topic, r.source)).or_default();
            *revision = (*revision).max(r.revision);
        }
        self.records.retain(|&id, r| {
            if r.revision != prior.latest[&(r.topic, r.source)] || r.expires.is_some_and(|end| end <= start) {
                return false;
            }
            r.observed = 0;
            r.delivered = 0;
            r.expires = r.expires.map(|end| end - start);
            prior.ids.insert(id);
            true
        });
        if !prior.latest.is_empty() {
            self.prior = Some(Box::new(prior));
        }
    }
}

enum Event<'a> {
    Receive(Observation, Vec<u64>),
    Speak(&'a Encounter),
    Hear(&'a Encounter, Utterance, Vec<u64>),
}

impl Prelude {
    /// Reserve these against all mission observation IDs, including contacts
    /// that never produce a report in this version of the prelude.
    pub fn ids(&self) -> impl Iterator<Item = u64> + '_ {
        self.observations.iter().map(|o| o.id).chain(self.encounters.iter().map(|e| e.id))
    }

    pub fn compile(&self, policies: &[Policy]) -> Result<Opening, String> {
        if self.encounters.iter().any(|e| e.language.is_some()) {
            return Err("spoken encounters require compile_with and a vocabulary".into());
        }
        self.compile_with(policies, &Book::default(), &[])
    }

    /// The host checks evidence and language identifiers. The mission book
    /// applies after the actor's final earlier interval, including at the cut.
    pub fn compile_with(
        &self,
        policies: &[Policy],
        vocabulary: &Book,
        earlier: &[EarlierProfile],
    ) -> Result<Opening, String> {
        self.compile_for(policies.iter().map(|p| (p, &[][..])), vocabulary, earlier)
    }

    /// Keep a person's listening rules throughout their history. Explicit
    /// knowledge and trust are those in effect at the time of each hearing.
    pub fn compile_for<'a>(
        &self,
        people: impl IntoIterator<Item = (&'a Policy, &'a [Learning])>,
        vocabulary: &Book,
        earlier: &[EarlierProfile],
    ) -> Result<Opening, String> {
        let mut minds = BTreeMap::new();
        for (p, rules) in people {
            if minds.insert(p.actor, Mind::new(p.clone()).with_learning(rules)?).is_some() {
                return Err(format!("duplicate actor {}", p.actor));
            }
        }
        let timeline = earlier::Timeline::new(self.start, &minds, vocabulary, earlier)?;
        let mut ids = BTreeSet::new();
        for id in self.ids() {
            if !ids.insert(id) {
                return Err(format!("duplicate prelude ID {id}"));
            }
        }

        // All deliveries precede all dispatches at a tick, regardless of IDs.
        let mut queue = BTreeMap::new();
        for o in &self.observations {
            if o.source != o.recipient || !minds.contains_key(&o.recipient) || o.delivered >= self.start {
                return Err(format!("observation {} requires a known self-observer before start", o.id));
            }
            queue.insert((o.delivered, false, o.id), Event::Receive(o.clone(), vec![]));
        }
        for e in &self.encounters {
            if e.speaker == e.observer || !minds.contains_key(&e.speaker) || !minds.contains_key(&e.observer) {
                return Err(format!("encounter {} requires two distinct known actors", e.id));
            }
            if e.dispatch >= e.delivered || e.delivered >= self.start || e.expires.is_some_and(|end| end <= e.delivered)
            {
                return Err(format!("invalid dates for encounter {}", e.id));
            }
            queue.insert((e.dispatch, true, e.id), Event::Speak(e));
        }

        let mut parents = BTreeMap::new();
        let mut outcomes = BTreeMap::new();
        let mut details = BTreeMap::<u64, Details>::new();
        let mut batch = BTreeMap::<u64, (Vec<Exposure>, Vec<u64>)>::new();
        let mut lessons = Vec::new();
        while let Some(((now, _, id), event)) = queue.pop_first() {
            let outcome = match event {
                Event::Speak(e) if !e.admitted => Outcome::NoContact,
                Event::Speak(e) => {
                    let speaker = &minds[&e.speaker];
                    if let Some(language) = e.language {
                        let at = timeline.at(e.speaker, now);
                        let note = details.entry(id).or_default();
                        at.record(&mut note.evidence);
                        match at.book.encode(speaker, e.topic, language, now) {
                            Err(Blocked::Unknown) => Outcome::Unknown,
                            Err(Blocked::Conflict) => Outcome::Conflict,
                            Err(Blocked::Inexpressible) => Outcome::Inexpressible,
                            Ok(speech) => {
                                note.evidence.extend(speech.evidence);
                                note.utterance = Some(speech.utterance);
                                let event = Event::Hear(e, speech.utterance, speech.support);
                                queue.insert((e.delivered, false, id), event);
                                continue;
                            }
                        }
                    } else {
                        let (belief, support) = speaker.resolve(e.topic, now);
                        match belief {
                            Belief::Unknown => Outcome::Unknown,
                            Belief::Conflict => Outcome::Conflict,
                            Belief::Known(value) => {
                                let report = e.report(e.topic, value);
                                let evidence = support.iter().map(|r| r.id).collect();
                                queue.insert((e.delivered, false, id), Event::Receive(report, evidence));
                                continue;
                            }
                        }
                    }
                }
                Event::Hear(e, utterance, support) => {
                    let at = timeline.at(e.observer, now);
                    let note = details.entry(id).or_default();
                    at.record(&mut note.evidence);
                    let listener = &minds[&e.observer];
                    if listener.learning_rule(utterance.language).is_some() {
                        batch.entry(e.observer).or_default().0.push(Exposure { id, source: e.speaker, utterance });
                        note.speaker_support = support.clone();
                    }
                    if let Some(reading) = listener.interpret(at.book, utterance) {
                        note.lessons = reading.lessons;
                        let meaning = reading.meaning;
                        note.interpretation = Some((meaning.topic, meaning.value));
                        note.evidence.extend(meaning.evidence);
                        let report = e.report(meaning.topic, meaning.value);
                        accept(&mut minds, &mut parents, report, support, at.trusted, true)?
                    } else {
                        Outcome::Unintelligible
                    }
                }
                Event::Receive(report, support) => {
                    let at = timeline.at(report.recipient, now);
                    if report.source == report.recipient && minds[&report.recipient].learning.is_some() {
                        batch.entry(report.recipient).or_default().1.push(id);
                    }
                    if at.bounded() {
                        at.record(&mut details.entry(id).or_default().evidence);
                    }
                    accept(&mut minds, &mut parents, report, support, at.trusted, false)?
                }
            };
            outcomes.insert(id, outcome);
            // Interpret the entire delivery group before updating a word.
            // Neither declaration order nor ID order chooses who learns first.
            if !batch.is_empty() && !queue.first_key_value().is_some_and(|(&(t, dispatch, _), _)| t == now && !dispatch)
            {
                for (actor, (sounds, sights)) in std::mem::take(&mut batch) {
                    if sounds.is_empty() || sights.is_empty() {
                        continue;
                    }
                    let at = timeline.at(actor, now);
                    lessons
                        .extend(minds.get_mut(&actor).unwrap().learn_with(at.book, now, &sounds, &sights, at.trusted)?);
                }
            }
        }
        for detail in details.values_mut() {
            detail.evidence.sort_unstable();
            detail.evidence.dedup();
        }
        let mut memories = Vec::new();
        for mind in minds.values_mut() {
            mind.rebase(self.start);
            memories.extend(mind.records.values().cloned());
        }
        memories.sort_unstable_by_key(|r| r.id);
        Ok(Opening { memories, parents, outcomes, details, lessons, minds })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Reason;

    pub(super) fn cast() -> Vec<Policy> {
        (1..=4).map(|actor| Policy { actor, trusted: vec![1, 2, 3], topic: 7, verb: 60 }).collect()
    }

    pub(super) fn saw(id: u64, actor: u64, value: u64, tick: u64) -> Observation {
        Observation {
            id,
            recipient: actor,
            source: actor,
            topic: 7,
            value,
            revision: 1,
            observed: tick,
            delivered: tick,
            expires: None,
        }
    }

    pub(super) fn tell(id: u64, speaker: u64, observer: u64, dispatch: u64) -> Encounter {
        Encounter {
            id,
            speaker,
            observer,
            language: None,
            topic: 7,
            revision: 1,
            dispatch,
            delivered: dispatch + 1,
            expires: None,
            admitted: true,
        }
    }

    #[test]
    fn only_a_delivered_belief_can_travel_and_its_value_is_frozen_at_dispatch() {
        let mut p = Prelude {
            start: 8,
            observations: vec![saw(90, 1, 42, 2), Observation { revision: 2, ..saw(91, 1, 17, 3) }],
            encounters: vec![
                tell(1, 1, 2, 1), // before perception
                Encounter { delivered: 4, ..tell(2, 1, 2, 2) },
                tell(3, 2, 3, 2), // no instantaneous relay
                tell(4, 2, 3, 4),
                Encounter { admitted: false, ..tell(5, 3, 4, 5) },
            ],
        };
        let mut policies = cast();
        let opening = p.compile(&policies).unwrap();
        assert_eq!(opening.outcomes[&1], Outcome::Unknown);
        assert_eq!(opening.outcomes[&3], Outcome::Unknown);
        assert_eq!(opening.outcomes[&5], Outcome::NoContact);
        assert_eq!(opening.parents[&4], [2]);
        assert_eq!(opening.parents[&2], [90]);
        assert!(opening.parents[&90].is_empty());
        assert_eq!(opening.memories.iter().map(|r| r.id).collect::<Vec<_>>(), [2, 4, 91]);
        assert_eq!(opening.mind(1).unwrap().belief(7, 0), Belief::Known(17));
        assert_eq!(opening.mind(3).unwrap().belief(7, 0), Belief::Known(42));
        assert_eq!(opening.mind(3).unwrap().support(7, 0), [4]);
        assert_eq!(opening.mind(4).unwrap().belief(7, 0), Belief::Unknown);
        p.observations.reverse();
        p.encounters.reverse();
        policies.reverse();
        assert_eq!(p.compile(&policies).unwrap(), opening);
    }

    #[test]
    fn disagreement_blocks_a_relay_and_recipient_trust_is_local() {
        let mut policies = cast();
        policies[3].trusted = vec![3];
        let p = Prelude {
            start: 5,
            observations: vec![saw(10, 1, 5, 0), saw(11, 2, 6, 0)],
            encounters: vec![
                tell(2, 1, 3, 0),
                Encounter { expires: Some(6), ..tell(3, 2, 3, 0) },
                tell(1, 3, 4, 1),
                tell(4, 1, 4, 2),
            ],
        };
        let opening = p.compile(&policies).unwrap();
        assert_eq!(opening.outcomes[&1], Outcome::Conflict);
        assert_eq!(opening.outcomes[&4], Outcome::Untrusted);
        assert!(!opening.parents.contains_key(&4));
        assert_eq!(opening.mind(4).unwrap().belief(7, 0), Belief::Unknown);
        let listener = opening.mind(3).unwrap();
        assert_eq!(listener.belief(7, 0), Belief::Conflict);
        assert_eq!(listener.support(7, 1), [2]);
        let mut agreement = p;
        agreement.observations[1].value = 5;
        let opening = agreement.compile(&policies).unwrap();
        assert_eq!(opening.parents[&1], [2, 3]);
        assert_eq!(opening.mind(4).unwrap().support(7, 0), [1]);
    }

    #[test]
    fn opening_matches_continuous_time_even_after_expiry_and_stale_mail() {
        let policies = cast();
        let reports = [
            saw(1, 1, 42, 0),
            Observation { revision: 3, expires: Some(4), ..saw(2, 1, 5, 2) },
            Observation { topic: 8, expires: Some(7), ..saw(3, 1, 6, 3) },
        ];
        let mut continuous = Mind::new(policies[0].clone());
        for r in &reports {
            continuous.observe(r, r.delivered).unwrap();
        }
        let p = Prelude { start: 4, observations: reports.to_vec(), encounters: vec![] };
        let opening = p.compile(&policies).unwrap();
        assert_eq!(opening.memories, [Observation { topic: 8, expires: Some(3), ..saw(3, 1, 6, 0) }]);
        let mut live = opening.mind(1).unwrap().clone();
        for tick in 0..6 {
            if tick == 1 || tick == 4 {
                for (mind, t) in [(&mut live, tick), (&mut continuous, tick + p.start)] {
                    let r = Observation { revision: tick + 1, ..saw(20 + tick, 1, 7, t) };
                    mind.observe(&r, t).unwrap();
                }
            }
            for topic in [7, 8] {
                assert_eq!(live.belief(topic, tick), continuous.belief(topic, tick + p.start));
                assert_eq!(live.support(topic, tick), continuous.support(topic, tick + p.start));
            }
            assert_eq!(live.propose(tick), continuous.propose(tick + p.start));
        }
    }

    #[test]
    fn old_support_is_memory_even_when_fresh_reports_arrive_at_the_cut() {
        let p = Prelude { start: u64::MAX, observations: vec![saw(1, 1, 8, 1)], encounters: vec![] };
        let mut live = p.compile(&cast()).unwrap().mind(1).unwrap().clone();
        assert_eq!(live.propose(0).unwrap().reason, Reason::Memory);
        live.observe(&Observation { source: 2, ..saw(2, 1, 8, 0) }, 0).unwrap();
        assert_eq!(live.propose(0).unwrap().reason, Reason::Observation);
        assert_eq!(live.support(7, 0), [1, 2]);
    }

    #[test]
    fn invalid_encounters_and_fabricated_initial_hearsay_fail_closed() {
        let e = tell(2, 1, 2, 0);
        let mut p = Prelude { start: 3, observations: vec![saw(1, 1, 3, 0)], encounters: vec![] };
        for bad in [
            Encounter { id: 1, admitted: false, ..e.clone() },
            Encounter { observer: 1, ..e.clone() },
            Encounter { speaker: 9, ..e.clone() },
            Encounter { observer: 9, ..e.clone() },
            Encounter { delivered: 0, ..e.clone() },
            Encounter { delivered: 3, ..e.clone() },
            Encounter { expires: Some(1), ..e.clone() },
        ] {
            p.encounters = vec![bad];
            assert!(p.compile(&cast()).is_err());
        }
        p.encounters = vec![e.clone(), Encounter { admitted: false, ..e }];
        assert!(p.compile(&cast()).is_err());
        p.encounters.clear();
        let mut policies = cast();
        policies.push(policies[0].clone());
        assert!(p.compile(&policies).is_err());
        for bad in [saw(1, 4, 3, 0), saw(1, 1, 3, 3), Observation { source: 2, ..saw(1, 1, 3, 0) }] {
            p.observations = vec![bad];
            assert!(p.compile(&cast()).is_err());
        }
    }
}
