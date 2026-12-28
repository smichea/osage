// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Complete earlier profiles indexed by the first end strictly after the event.

use super::{BTreeMap, Book, Mind};
use crate::language::Entry;
use std::ops::Bound::{Excluded, Included};

/// One actor's complete vocabulary and sources of trust until an exclusive
/// prelude tick. The first interval starts at zero. After the last interval
/// the actor uses the opening profile. Only inferred readings persist
/// independently of the authored profiles.
#[derive(Clone, Debug, Eq, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct EarlierProfile {
    pub actor: u64,
    pub before: u64,
    pub trusted: Vec<u64>,
    pub vocabulary: Vec<Entry>,
    pub evidence: Vec<u64>,
}

pub(super) struct Timeline<'a> {
    current: &'a Book,
    earlier: BTreeMap<(u64, u64), (&'a EarlierProfile, Book)>,
}

pub(super) struct At<'a> {
    pub book: &'a Book,
    pub trusted: Option<&'a [u64]>,
    lower: &'a [u64],
    upper: &'a [u64],
}

impl At<'_> {
    pub fn record(&self, evidence: &mut Vec<u64>) {
        evidence.extend_from_slice(self.lower);
        evidence.extend_from_slice(self.upper);
    }
    pub fn bounded(&self) -> bool {
        !self.lower.is_empty() || !self.upper.is_empty()
    }
}

impl<'a> Timeline<'a> {
    pub fn new(
        start: u64,
        minds: &BTreeMap<u64, Mind>,
        current: &'a Book,
        rows: &'a [EarlierProfile],
    ) -> Result<Self, String> {
        let mut earlier = BTreeMap::new();
        for row in rows {
            let EarlierProfile { actor, before, trusted, vocabulary, evidence } = row;
            if *before == 0 || *before > start || evidence.is_empty() {
                return Err(format!("invalid earlier boundary or missing evidence for actor {actor} before {before}"));
            }
            if !minds.contains_key(actor)
                || trusted.iter().any(|id| !minds.contains_key(id))
                || vocabulary.iter().any(|v| v.actor != *actor)
            {
                return Err(format!("unknown actor or mismatched vocabulary in earlier profile for actor {actor}"));
            }
            let book = Book::new(vocabulary)?;
            if earlier.insert((*actor, *before), (row, book)).is_some() {
                return Err(format!("duplicate earlier boundary for actor {actor} before {before}"));
            }
        }
        Ok(Self { current, earlier })
    }

    pub fn at(&self, actor: u64, tick: u64) -> At<'_> {
        // The last end also justifies when the opening profile took over.
        let lower = self
            .earlier
            .range((actor, 0)..=(actor, tick))
            .next_back()
            .map_or(&[][..], |(_, (row, _))| row.evidence.as_slice());
        let range = (Excluded((actor, tick)), Included((actor, u64::MAX)));
        match self.earlier.range(range).next() {
            Some((_, (row, book))) => At { book, trusted: Some(&row.trusted), lower, upper: &row.evidence },
            None => At { book: self.current, trusted: None, lower, upper: &[] },
        }
    }
}
