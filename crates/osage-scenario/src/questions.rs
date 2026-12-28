// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Suggest declared sources for an author's words. Matching a label
//! neither establishes a fact nor selects a reading. The query stays
//! outside the compiled model and never names a file to open.

use super::{
    BuildError, Deserialize, Draft,
    build::invalid,
    library::{Catalogue, Library, ProductKeys, Recipe},
};
use std::collections::{BTreeMap, BTreeSet};

mod dates;
mod subjects;
pub use dates::{DateConstraint, Fit, Window, parse_date};
pub use subjects::{Qualifier, Subject, SubjectRequest};

#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Guide {
    #[serde(rename = "SPDX-FileCopyrightText")]
    pub copyright: Option<String>,
    #[serde(rename = "SPDX-License-Identifier")]
    pub licence: Option<String>,
    pub version: u32,
    pub topics: Vec<Topic>,
}

/// A cue is a required subject with one or more declared spellings.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Topic {
    pub revision: String,
    pub cues: Vec<Cue>,
    /// Optional phrases constrain a reading once the source cues match.
    #[serde(default)]
    pub qualifiers: Vec<Qualifier>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cue {
    pub name: String,
    pub aliases: Vec<String>,
}

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct Span {
    /// Half-open UTF-8 byte range in the original query.
    pub start: usize,
    pub end: usize,
}

/// One source with at least one match. A match can support multiple
/// topics. Neither the order nor the number of matches is confidence.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Suggestion {
    pub revision: String,
    /// Original spans by cue or qualifier name. Only cues can be missing.
    pub matched: BTreeMap<String, Vec<Span>>,
    pub missing: BTreeSet<String>,
}

#[derive(Default)]
struct Node {
    children: BTreeMap<String, usize>,
    matches: BTreeMap<String, Labels>,
}

#[derive(Default)]
struct Labels {
    cue: Option<String>,
    qualifiers: BTreeSet<String>,
}

/// A flat trie keeps even a long alias off the call stack.
pub struct Index {
    nodes: Vec<Node>,
    required: BTreeMap<String, BTreeSet<String>>,
    qualifiers: BTreeMap<String, BTreeMap<String, Subject>>,
}

fn negation_or_alternative(word: &str) -> bool {
    matches!(word, "pas" | "non" | "ni" | "sauf" | "sans" | "except" | "not" | "never" | "no" | "ou" | "or")
}

fn words(text: &str) -> Vec<(String, Span)> {
    let mut result = Vec::new();
    let mut start = None;
    for (i, c) in text.char_indices().chain([(text.len(), ' ')]) {
        if c.is_alphanumeric() {
            start.get_or_insert(i);
        } else if let Some(from) = start.take() {
            result.push((text[from..i].to_lowercase(), Span { start: from, end: i }));
        }
    }
    result
}

impl Index {
    pub fn new(guide: Guide) -> Result<Self, BuildError> {
        if guide.version != 1 {
            return Err(invalid("guide.version", "use guide format 1"));
        }
        let mut index = Self { nodes: vec![Node::default()], required: BTreeMap::new(), qualifiers: BTreeMap::new() };
        for Topic { revision, cues, qualifiers } in guide.topics {
            if revision.trim().is_empty() || cues.is_empty() || index.required.contains_key(&revision) {
                return Err(invalid("topics", "use unique named revisions and at least one cue per topic"));
            }
            let mut required = BTreeSet::new();
            for Cue { name, aliases } in cues {
                if name.trim().is_empty() || aliases.is_empty() || !required.insert(name.clone()) {
                    return Err(invalid("cues", format!("empty or repeated cue in {revision}")));
                }
                for alias in aliases {
                    let matched = index.terminal(&revision, &name, &alias)?;
                    let first = matched.cue.get_or_insert_with(|| name.clone());
                    if first != &name {
                        return Err(invalid(
                            "aliases",
                            format!("{alias:?} names both {first} and {name} in {revision}"),
                        ));
                    }
                }
            }
            let mut targets = BTreeMap::new();
            for Qualifier { name, aliases, target } in qualifiers {
                if name.trim().is_empty()
                    || aliases.is_empty()
                    || required.contains(&name)
                    || targets.insert(name.clone(), target).is_some()
                {
                    return Err(invalid("qualifiers", format!("empty or repeated qualifier in {revision}")));
                }
                for alias in aliases {
                    index.terminal(&revision, &name, &alias)?.qualifiers.insert(name.clone());
                }
            }
            index.qualifiers.insert(revision.clone(), targets);
            index.required.insert(revision, required);
        }
        Ok(index)
    }

    fn terminal(&mut self, revision: &str, name: &str, alias: &str) -> Result<&mut Labels, BuildError> {
        let tokens = words(alias);
        if tokens.is_empty() {
            return Err(invalid("aliases", format!("missing words for {name}")));
        }
        let mut at = 0;
        for (token, _) in tokens {
            let next = self.nodes.len();
            at = *self.nodes[at].children.entry(token).or_insert(next);
            if at == next {
                self.nodes.push(Node::default());
            }
        }
        Ok(self.nodes[at].matches.entry(revision.to_owned()).or_default())
    }

    pub fn suggest(&self, text: &str) -> Vec<Suggestion> {
        self.match_cues(&words(text))
    }

    fn match_cues(&self, tokens: &[(String, Span)]) -> Vec<Suggestion> {
        let mut results = BTreeMap::new();
        for (i, (_, start)) in tokens.iter().enumerate() {
            let mut at = 0;
            for (token, end) in &tokens[i..] {
                let Some(&next) = self.nodes[at].children.get(token) else { break };
                at = next;
                for (revision, labels) in &self.nodes[at].matches {
                    let suggestion = results.entry(revision).or_insert_with(|| Suggestion {
                        revision: revision.clone(),
                        matched: BTreeMap::new(),
                        missing: self.required[revision].clone(),
                    });
                    if let Some(cue) = &labels.cue {
                        suggestion.missing.remove(cue);
                    }
                    for name in labels.cue.iter().chain(&labels.qualifiers) {
                        suggestion
                            .matched
                            .entry(name.clone())
                            .or_default()
                            .push(Span { start: start.start, end: end.end });
                    }
                }
            }
        }
        results.into_values().collect()
    }

    /// The caller supplies a draft explicitly. Even an already selected
    /// source opens with no reading selected. Documentary decisions
    /// stay with the evidence. A new reading needs its own reason.
    pub fn propose(
        &self,
        text: &str,
        mut draft: Draft,
        namespace: &str,
        keys: ProductKeys,
    ) -> Result<(Catalogue, Recipe), BuildError> {
        let tokens = words(text);
        let candidate = self
            .match_cues(&tokens)
            .into_iter()
            .find(|s| s.revision == draft.revision)
            .ok_or_else(|| invalid("question", "no declared cue for the supplied draft"))?;
        if !candidate.missing.is_empty() {
            return Err(invalid("question", format!("missing cues {:?}", candidate.missing)));
        }
        draft.brief.choice = None;
        let requested_date = dates::from_tokens(text, &tokens, draft.history.calendar)?.map(|(date, _)| date);
        let requested_subjects =
            SubjectRequest::collect(&tokens, &draft, &candidate, &self.qualifiers[&draft.revision])?;
        draft.extract(namespace, keys, requested_date, requested_subjects)
    }
}

impl Library {
    /// Approve one statically reviewed reading of a bound proposal.
    /// No history advances here. A manual recipe can use its own
    /// explicit choice or be bound through draft extraction first.
    pub fn choose(&self, proposal: &Recipe, id: u64, reason: &str) -> Result<Recipe, BuildError> {
        if proposal.brief.choice.is_some() || proposal.reviewed.is_none() {
            return Err(invalid("proposal", "supply an unselected proposal with input bindings"));
        }
        self.review(proposal, id)?;
        proposal.with_choice(id, reason)
    }
}
