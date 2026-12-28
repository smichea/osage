// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! A reading must explain all words covered by optional guide phrases.
//! Keep the alternatives private to the editor and its review.

use super::{BTreeMap, BTreeSet, BuildError, Deserialize, Draft, Span, Suggestion, invalid};
use crate::Reading;
use serde::Serialize;

/// A catalogue identifier, interpreted within the explicitly supplied draft.
/// Evidence must be cited by the reading itself. A separate history check
/// establishes whether the assertion is actually available on that date.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, Serialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Subject {
    Place(u64),
    Evidence(u64),
    Reading(u64),
}

/// An optional property of the desired reading. Several qualifiers can use
/// the same phrase. Their targets remain alternatives on the same span.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Qualifier {
    pub name: String,
    pub aliases: Vec<String>,
    pub target: Subject,
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Mention {
    end: usize,
    target: Subject,
}

/// Outgoing alternatives at the boundaries of matched phrases. Neither
/// the original question nor word counts within a phrase are required.
#[derive(Clone, Debug, Default, Eq, PartialEq, Deserialize, Serialize)]
#[serde(transparent)]
pub struct SubjectRequest(Vec<BTreeSet<Mention>>);

fn error(reason: impl Into<String>) -> BuildError {
    invalid("question.subjects", reason)
}

fn known(draft: &Draft, target: Subject) -> bool {
    let rows = &draft.brief.readings;
    match target {
        Subject::Place(id) => rows.iter().any(|r| r.place_id == Some(id)),
        Subject::Reading(id) => rows.iter().any(|r| r.id == id),
        Subject::Evidence(id) => {
            draft.history.assertions.iter().any(|a| a.id == id) && rows.iter().any(|r| r.evidence.contains(&id))
        }
    }
}

impl SubjectRequest {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub(super) fn collect(
        tokens: &[(String, Span)],
        draft: &Draft,
        hit: &Suggestion,
        qualifiers: &BTreeMap<String, Subject>,
    ) -> Result<Self, BuildError> {
        let mut edges = Vec::new();
        for (name, spans) in &hit.matched {
            let Some(&target) = qualifiers.get(name) else { continue };
            if !known(draft, target) {
                return Err(error(format!("unknown target {target:?} for {name} in {}", hit.revision)));
            }
            // The trie reports original byte ranges on whole token boundaries.
            for span in spans {
                let start = tokens.binary_search_by_key(&span.start, |(_, w)| w.start).expect("matched first token");
                let end = tokens.binary_search_by_key(&span.end, |(_, w)| w.end).expect("matched last token") + 1;
                edges.push((start, end, target));
            }
        }
        if edges.is_empty() {
            return Ok(Self::default());
        }
        if tokens.iter().any(|(word, _)| super::negation_or_alternative(word)) {
            return Err(error("use a separate positive question for each alternative"));
        }

        // Split the union of the matches only at their endpoints. Mark a
        // start by its furthest end and an end by its own position. Skip
        // gaps and the interiors of unbroken phrases, so e.g. 'ashore'
        // and 'à terre' give the same graph with the same alternatives.
        let mut rank = vec![0; tokens.len() + 1];
        for &(start, end, _) in &edges {
            rank[start] = rank[start].max(end);
            rank[end] = rank[end].max(end);
        }
        let (mut count, mut through) = (0, 0);
        for (i, p) in rank.iter_mut().enumerate() {
            let boundary = *p != 0;
            through = through.max(*p);
            *p = count;
            count += usize::from(boundary && i < through);
        }
        let mut request = Self(vec![BTreeSet::new(); count]);
        for (start, end, target) in edges {
            request.0[rank[start]].insert(Mention { end: rank[end], target });
        }
        Ok(request)
    }

    /// Return one deterministic witness, without ranking compatible readings.
    /// This checks the references on the reading. Construction must still
    /// validate the date, evidence, site and all mission inputs.
    pub fn explain(&self, reading: &Reading) -> Result<Vec<Subject>, BuildError> {
        if self.is_empty() {
            return Ok(vec![]);
        }
        let evidence: BTreeSet<_> = reading.evidence.iter().copied().collect();
        let mut previous = vec![None; self.0.len() + 1];
        for (i, options) in self.0.iter().enumerate() {
            for &Mention { end, target } in options {
                if end <= i || end > self.0.len() {
                    return Err(error("invalid subject span in the recipe"));
                }
                if (i != 0 && previous[i].is_none()) || previous[end].is_some() {
                    continue;
                }
                let compatible = match target {
                    Subject::Reading(id) => reading.id == id,
                    Subject::Place(id) => reading.place_id == Some(id),
                    Subject::Evidence(id) => evidence.contains(&id),
                };
                if compatible {
                    previous[end] = Some((i, target));
                }
            }
        }
        let mut end = self.0.len();
        if previous[end].is_none() {
            let targets: BTreeSet<_> = self.0.iter().flatten().map(|m| m.target).collect();
            return Err(error(format!(
                "reading {} cannot cover the requested subjects together · {targets:?}",
                reading.id
            )));
        }
        let mut result = vec![];
        while let Some((start, target)) = previous[end] {
            result.push(target);
            end = start;
        }
        result.reverse();
        Ok(result)
    }
}

#[cfg(test)]
mod tests;
