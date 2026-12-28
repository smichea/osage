// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Cross-situational comprehension from a listener's own simultaneous
//! perceptions. No speaker meaning, location or objective enters the learner.

use crate::{
    Mind,
    language::{Book, Meaning, Utterance},
};
use std::{
    collections::{BTreeMap, BTreeSet, VecDeque},
    sync::Arc,
};

/// One listening policy per language. Topics identify which direct
/// perceptions to attend to and which question a later word can answer.
#[derive(Clone, Debug, Eq, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Learning {
    pub language: u64,
    pub scene_topic: u64,
    pub topic: u64,
    pub minimum: u8,
    pub window: u8,
    /// Number of scenes in which the referent may have been out of view.
    pub misses: u8,
    pub evidence: Vec<u64>,
}

/// Only actual, attended hearings. The host reserves all observation IDs.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Exposure {
    pub id: u64,
    pub source: u64,
    pub utterance: Utterance,
}

/// Private record of one update. The first sound identifies this scene.
/// The new hypothesis applies to subsequent encounters.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Lesson {
    pub actor: u64,
    pub utterance: Utterance,
    pub sounds: Vec<u64>,
    pub sights: Vec<u64>,
    pub retained: Vec<u64>,
    pub value: Option<u64>,
}

/// A private interpretation before trust and revision checks. The scene
/// references are empty for explicitly authored words.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reading {
    pub meaning: Meaning,
    pub lessons: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Learner {
    rules: BTreeMap<u64, Learning>,
    words: BTreeMap<Utterance, Arc<Window>>,
    pub(super) last: Option<u64>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
struct Window {
    scenes: VecDeque<(u64, Arc<[u64]>)>,
    counts: BTreeMap<u64, u8>,
    reading: Option<u64>,
}

impl Window {
    fn supports(&self) -> Vec<u64> {
        self.scenes.iter().map(|(id, _)| *id).collect()
    }

    fn push(&mut self, rule: &Learning, id: u64, values: Arc<[u64]>) {
        if self.scenes.len() == usize::from(rule.window) {
            let (_, expired) = self.scenes.pop_front().unwrap();
            for value in expired.iter() {
                let count = self.counts.get_mut(value).unwrap();
                *count -= 1;
                if *count == 0 {
                    self.counts.remove(value);
                }
            }
        }
        // Each candidate occurs at most once in a scene. Evict first
        // so that no count can exceed the u8 window, even at 255.
        for value in values.iter() {
            *self.counts.entry(*value).or_default() += 1;
        }
        self.scenes.push_back((id, values));
        self.reading = None;
        if self.scenes.len() >= usize::from(rule.minimum) {
            let needed = self.scenes.len() - usize::from(rule.misses);
            let mut possible = self.counts.iter().filter(|(_, count)| usize::from(**count) >= needed);
            if let Some((&value, _)) = possible.next()
                && possible.next().is_none()
            {
                self.reading = Some(value);
            }
        }
    }
}

impl Mind {
    /// Configure when constructing a mind. Preserve it in checkpoints.
    pub fn with_learning(mut self, policies: &[Learning]) -> Result<Self, String> {
        if self.learning.is_some() {
            return Err("learning already configured".into());
        }
        if policies.is_empty() {
            return Ok(self);
        }
        let mut rules = BTreeMap::new();
        for row in policies {
            if row.minimum < 2
                || row.minimum > row.window
                || u16::from(row.misses) * 2 >= u16::from(row.minimum)
                || row.evidence.is_empty()
            {
                return Err(
                    "learning needs evidence, at least two scenes, a sufficient window and a strict majority".into()
                );
            }
            let mut rule = row.clone();
            rule.evidence.sort_unstable();
            rule.evidence.dedup();
            if rules.insert(row.language, rule).is_some() {
                return Err(format!("duplicate learning policy for language {}", row.language));
            }
        }
        self.learning = Some(Arc::new(Learner { rules, words: BTreeMap::new(), last: None }));
        Ok(self)
    }

    pub fn learning_rule(&self, language: u64) -> Option<&Learning> {
        self.learning.as_ref()?.rules.get(&language)
    }

    /// The authored lexicon wins. Only understanding can be inferred.
    pub fn interpret(&self, book: &Book, utterance: Utterance) -> Option<Reading> {
        if let Some(meaning) = book.decode(self.policy.actor, utterance) {
            return Some(Reading { meaning, lessons: vec![] });
        }
        let rule = self.learning_rule(utterance.language)?;
        let word = self.learning.as_ref()?.words.get(&utterance)?;
        let meaning = Meaning { topic: rule.topic, value: word.reading?, evidence: rule.evidence.clone() };
        Some(Reading { meaning, lessons: word.supports() })
    }

    /// Call once after all hearings and sightings of this tick. Supply
    /// IDs of direct observations only. Never include unattended sounds.
    /// A clone preserves the current reading. Restore a checkpoint for
    /// earlier queries, even if the observation history is uncompacted.
    pub fn learn(&mut self, book: &Book, now: u64, sounds: &[Exposure], sights: &[u64]) -> Result<Vec<Lesson>, String> {
        self.learn_with(book, now, sounds, sights, None)
    }

    pub(super) fn learn_with(
        &mut self,
        book: &Book,
        now: u64,
        sounds: &[Exposure],
        sights: &[u64],
        trusted: Option<&[u64]>,
    ) -> Result<Vec<Lesson>, String> {
        let Some(learner) = self.learning.as_ref() else { return Ok(vec![]) };
        if learner.last.is_some_and(|last| last >= now) {
            return Err("learning requires a new tick".into());
        }
        let trusted = trusted.unwrap_or(&self.policy.trusted);
        let actor = self.policy.actor;
        let mut heard = BTreeMap::<Utterance, BTreeSet<u64>>::new();
        for &Exposure { id, source, utterance } in sounds {
            if source != actor
                && trusted.contains(&source)
                && learner.rules.contains_key(&utterance.language)
                && book.decode(actor, utterance).is_none()
            {
                heard.entry(utterance).or_default().insert(id);
            }
        }
        if heard.is_empty() {
            return Ok(vec![]);
        }
        let latest = self.latest_revisions(now);
        let mut visible = BTreeMap::<u64, BTreeMap<u64, BTreeSet<u64>>>::new();
        for id in sights {
            let Some(r) = self.records.get(id) else { continue };
            if r.source != actor
                || r.observed != now
                || r.delivered != now
                || self.prior.as_ref().is_some_and(|p| p.ids.contains(id))
            {
                continue;
            }
            if latest.get(&(r.topic, actor)) == Some(&r.revision) {
                visible.entry(r.topic).or_default().entry(r.value).or_default().insert(*id);
            }
        }
        let mut result = vec![];
        let mut scenes = BTreeMap::<u64, Arc<[u64]>>::new();
        for (utterance, ids) in heard {
            let topic = self.learning_rule(utterance.language).unwrap().scene_topic;
            let Some(scene) = visible.get(&topic) else { continue };
            let values = scenes.entry(topic).or_insert_with(|| scene.keys().copied().collect());
            let learner = Arc::make_mut(self.learning.as_mut().unwrap());
            learner.last = Some(now);
            let word = Arc::make_mut(learner.words.entry(utterance).or_default());
            word.push(&learner.rules[&utterance.language], *ids.first().unwrap(), values.clone());
            result.push(Lesson {
                actor,
                utterance,
                sounds: ids.into_iter().collect(),
                sights: scene.values().flatten().copied().collect(),
                retained: word.supports(),
                value: word.reading,
            });
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests;
