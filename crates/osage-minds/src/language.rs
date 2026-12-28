// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Private, directional vocabularies for finite authored claims.
//! Only the utterance belongs in channel content. The world handles
//! contact and delivery, then uses the listener's reading for admission.

use std::collections::BTreeMap;

use serde::Deserialize;

use crate::{Belief, Mind};

/// A form can stand for a whole claim. The two abilities are independent.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub actor: u64,
    pub language: u64,
    pub topic: u64,
    pub value: u64,
    pub form: u64,
    pub speak: bool,
    pub understand: bool,
    /// Author references for this competence. They confer no belief.
    pub evidence: Vec<u64>,
}

/// Audible content only. Keep the intended meaning and reasons private.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, serde::Serialize)]
pub struct Utterance {
    pub language: u64,
    pub form: u64,
}

/// Private record of how a speaker expressed one current belief.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Speech {
    pub utterance: Utterance,
    /// Speaker's active observation IDs at dispatch.
    pub support: Vec<u64>,
    /// Author references for speaking this form.
    pub evidence: Vec<u64>,
}

/// Listener's reading before applying trust or choosing to act.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Meaning {
    pub topic: u64,
    pub value: u64,
    /// Author references for interpreting this form.
    pub evidence: Vec<u64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Blocked {
    Unknown,
    Conflict,
    Inexpressible,
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Expression {
    form: u64,
    evidence: Vec<u64>,
}

/// Authority-side compilation of private entries. Empty tables grant no ability.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Book {
    expressions: BTreeMap<(u64, u64, u64, u64), Expression>,
    readings: BTreeMap<(u64, Utterance), Meaning>,
}

impl Book {
    /// The caller validates the referenced actors, languages and evidence.
    pub fn new(entries: &[Entry]) -> Result<Self, String> {
        let mut expressions = BTreeMap::new();
        let mut readings = BTreeMap::new();
        for row in entries {
            let Entry { actor, language, topic, value, form, speak, understand, .. } = *row;
            if !speak && !understand {
                return Err(format!("actor {actor} needs a direction for language {language} form {form}"));
            }
            if row.evidence.is_empty() {
                return Err(format!("actor {actor} needs evidence for language {language} form {form}"));
            }
            let mut evidence = row.evidence.clone();
            evidence.sort_unstable();
            evidence.dedup();
            if speak {
                let key = (actor, language, topic, value);
                let expression = Expression { form, evidence: evidence.clone() };
                if expressions.insert(key, expression).is_some() {
                    return Err(format!(
                        "duplicate expression for actor {actor}, language {language}, topic {topic}, value {value}"
                    ));
                }
            }
            if understand {
                let key = (actor, Utterance { language, form });
                if readings.insert(key, Meaning { topic, value, evidence }).is_some() {
                    return Err(format!("duplicate reading for actor {actor}, language {language}, form {form}"));
                }
            }
        }
        Ok(Self { expressions, readings })
    }

    /// Private author check over possible meanings. No belief, ability
    /// or observation follows from enumerating these interpretations.
    pub fn listener_topics(
        &self,
        speaker: u64,
        listener: u64,
        topic: u64,
        language: u64,
    ) -> impl Iterator<Item = u64> + '_ {
        self.possible_topics(speaker, listener, topic, language, None)
    }

    /// An unknown form may later acquire the configured listening topic.
    /// Explicit readings never use that fallback.
    pub fn possible_topics(
        &self,
        speaker: u64,
        listener: u64,
        topic: u64,
        language: u64,
        learned: Option<u64>,
    ) -> impl Iterator<Item = u64> + '_ {
        let key = |value| (speaker, language, topic, value);
        self.expressions.range(key(0)..=key(u64::MAX)).filter_map(move |(_, expression)| {
            let utterance = Utterance { language, form: expression.form };
            self.readings.get(&(listener, utterance)).map(|meaning| meaning.topic).or(learned)
        })
    }

    /// Resolve belief and support together at dispatch. Never infer the
    /// speaker from the requested language or the recipient's vocabulary.
    pub fn encode(&self, mind: &Mind, topic: u64, language: u64, now: u64) -> Result<Speech, Blocked> {
        let (belief, reports) = mind.resolve(topic, now);
        let value = match belief {
            Belief::Known(value) => value,
            Belief::Unknown => return Err(Blocked::Unknown),
            Belief::Conflict => return Err(Blocked::Conflict),
        };
        let (utterance, evidence) =
            self.express(mind.policy.actor, topic, language, value).ok_or(Blocked::Inexpressible)?;
        Ok(Speech { utterance, support: reports.into_iter().map(|r| r.id).collect(), evidence })
    }

    /// Look up the form of a chosen meaning. The caller must authorize
    /// that choice separately. Vocabulary alone confers no belief.
    pub fn express(&self, actor: u64, topic: u64, language: u64, value: u64) -> Option<(Utterance, Vec<u64>)> {
        let row = self.expressions.get(&(actor, language, topic, value))?;
        Some((Utterance { language, form: row.form }, row.evidence.clone()))
    }

    /// Look up the authored reading after hearing. Call Mind::interpret
    /// to include the listener's learned vocabulary as a fallback.
    /// For a reading, put its topic and value into a new addressed report
    /// from the immediate speaker and apply the listener's normal policy.
    pub fn decode(&self, actor: u64, utterance: Utterance) -> Option<Meaning> {
        self.readings.get(&(actor, utterance)).cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Observation, Policy};

    fn person(actor: u64, trusted: &[u64]) -> Mind {
        Mind::new(Policy { actor, trusted: trusted.to_vec(), topic: 1, verb: 10 })
    }

    fn report(id: u64, source: u64, recipient: u64, topic: u64, value: u64, delivered: u64) -> Observation {
        Observation { id, source, recipient, topic, value, revision: 1, observed: 0, delivered, expires: None }
    }

    fn entry(actor: u64, language: u64, topic: u64, value: u64, form: u64) -> Entry {
        Entry { actor, language, topic, value, form, speak: true, understand: true, evidence: vec![100 + actor] }
    }

    #[test]
    fn expression_depends_on_live_agreement_not_knowledge_of_the_form() {
        let mut speaker = person(1, &[1, 2, 3]);
        let book = Book::new(&[Entry { evidence: vec![50, 40, 50], ..entry(1, 1, 1, 2, 3) }]).unwrap();
        for r in [
            report(20, 1, 1, 1, 2, 1),
            report(10, 2, 1, 1, 2, 1),
            Observation { expires: Some(3), ..report(30, 3, 1, 1, 3, 2) },
        ] {
            speaker.observe(&r, r.delivered).unwrap();
        }
        assert_eq!(book.encode(&speaker, 1, 1, 0), Err(Blocked::Unknown));
        assert_eq!(book.encode(&speaker, 1, 1, 2), Err(Blocked::Conflict));
        let speech = book.encode(&speaker, 1, 1, 3).unwrap();
        assert_eq!(speech.support, [10, 20]);
        assert_eq!(speech.evidence, [40, 50]);
        assert_eq!(speech.utterance, Utterance { language: 1, form: 3 });
    }

    #[test]
    fn a_relay_can_repeat_only_its_own_admitted_interpretation() {
        let book = Book::new(&[
            Entry { speak: true, understand: false, ..entry(1, 1, 1, 2, 8) },
            Entry { speak: false, ..entry(2, 1, 3, 4, 8) },
            Entry { understand: false, ..entry(2, 2, 3, 4, 9) },
            Entry { speak: false, ..entry(3, 2, 3, 4, 9) },
        ])
        .unwrap();
        let mut speaker = person(1, &[1]);
        speaker.observe(&report(11, 1, 1, 1, 2, 0), 0).unwrap();
        let first = book.encode(&speaker, 1, 1, 0).unwrap().utterance;
        assert!(book.decode(1, first).is_none());
        assert!(book.decode(3, first).is_none());
        let reading = book.decode(2, first).unwrap();
        assert_eq!((reading.topic, reading.value), (3, 4));
        let incoming = report(12, 1, 2, reading.topic, reading.value, 1);
        let mut skeptical = person(2, &[]);
        assert!(!skeptical.observe(&incoming, 1).unwrap());
        assert_eq!(book.encode(&skeptical, 3, 2, 1), Err(Blocked::Unknown));

        let mut relay = person(2, &[1]);
        assert!(relay.observe(&incoming, 1).unwrap());
        assert_eq!(book.encode(&relay, 3, 2, 0), Err(Blocked::Unknown));
        assert_eq!(book.encode(&relay, 1, 2, 1), Err(Blocked::Unknown));
        assert_eq!(book.encode(&relay, 3, 1, 1), Err(Blocked::Inexpressible));
        let second = book.encode(&relay, 3, 2, 1).unwrap();
        assert_eq!(second.support, [12]);
        let final_reading = book.decode(3, second.utterance).unwrap();
        let mut listener = person(3, &[2]);
        let translated = report(13, 2, 3, final_reading.topic, final_reading.value, 2);
        let mut direct = listener.clone();
        direct.observe(&report(13, 2, 3, 3, 4, 2), 2).unwrap();
        listener.observe(&translated, 2).unwrap();
        assert_eq!(listener, direct);
        assert_eq!(listener.belief(1, 2), Belief::Unknown);
        assert_eq!(listener.support(3, 2), [13]);
    }

    #[test]
    fn every_row_order_matches_direct_search() {
        let rows = [
            entry(1, 1, 1, 1, 2),
            Entry { understand: false, ..entry(1, 2, 1, 1, 3) },
            Entry { speak: false, ..entry(2, 1, 2, 3, 2) },
            entry(2, 2, 2, 3, 2),
        ];
        let canonical = Book::new(&rows).unwrap();
        let mut checks = (0, 0);
        for a in 0..4 {
            for b in 0..4 {
                for c in 0..4 {
                    if a == b || b == c || c == a {
                        continue;
                    }
                    let permuted = [a, b, c, 6 - a - b - c].map(|i| rows[i].clone());
                    let book = Book::new(&permuted).unwrap();
                    assert_eq!(book, canonical);
                    for actor in 1..=3 {
                        for language in 1..=2 {
                            for form in 1..=3 {
                                let expected = rows.iter().find(|r| {
                                    r.understand && r.actor == actor && r.language == language && r.form == form
                                });
                                let actual = book.decode(actor, Utterance { language, form });
                                assert_eq!(
                                    actual,
                                    expected.map(|r| Meaning {
                                        topic: r.topic,
                                        value: r.value,
                                        evidence: r.evidence.clone()
                                    })
                                );
                                checks.0 += 1;
                            }
                            for topic in 1..=2 {
                                for value in 1..=3 {
                                    let mut mind = person(actor, &[actor]);
                                    mind.observe(&report(1, actor, actor, topic, value, 0), 0).unwrap();
                                    let expected = rows.iter().find(|r| {
                                        r.speak
                                            && r.actor == actor
                                            && r.language == language
                                            && r.topic == topic
                                            && r.value == value
                                    });
                                    assert_eq!(
                                        book.encode(&mind, topic, language, 0).map(|s| s.utterance.form),
                                        expected.map(|r| r.form).ok_or(Blocked::Inexpressible)
                                    );
                                    checks.1 += 1;
                                }
                            }
                        }
                    }
                }
            }
        }
        assert_eq!(checks, (432, 864));
    }

    #[test]
    fn reject_ambiguous_directional_keys_and_missing_authority() {
        let row = entry(1, 1, 1, 1, 1);
        for other in [row.clone(), Entry { form: 2, ..row.clone() }, Entry { value: 2, ..row.clone() }] {
            assert!(Book::new(&[row.clone(), other]).is_err());
        }
        assert!(Book::new(&[Entry { speak: false, understand: false, ..row.clone() }]).is_err());
        assert!(Book::new(&[Entry { evidence: vec![], ..row.clone() }]).is_err());
        let split = [Entry { speak: false, ..row.clone() }, Entry { understand: false, ..row.clone() }];
        assert_eq!(Book::new(&split), Book::new(&[row]));
    }
}
