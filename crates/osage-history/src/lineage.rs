// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Declared documentary origins and dependencies within one resolved slice.

use crate::{Status, WorldSlice, admission_error};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet};

/// A documentary family can have several editions, copies or locators.
/// The author assigns its stable ID. A derived claim inherits its families.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Record {
    pub assertion: u64,
    pub origin: Option<u64>,
    #[serde(default)]
    pub requires: Vec<u64>,
    /// Require at least two completely traced, pairwise disjoint branches.
    #[serde(default)]
    pub corroborated: bool,
}

pub(crate) fn weakest(a: Status, b: Status) -> Status {
    match (a, b) {
        (Status::Invented, _) | (_, Status::Invented) => Status::Invented,
        (Status::Inferred, _) | (_, Status::Inferred) => Status::Inferred,
        _ => Status::Supported,
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Node {
    origin: Option<u64>,
    requires: BTreeSet<u64>,
    users: BTreeSet<u64>,
    corroborated: bool,
    complete: bool,
    weakest: Status,
}

impl Node {
    fn new(status: Status) -> Self {
        Self {
            origin: None,
            requires: BTreeSet::new(),
            users: BTreeSet::new(),
            corroborated: false,
            complete: false,
            weakest: status,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Lineage {
    nodes: BTreeMap<u64, Node>,
    families: BTreeMap<u64, BTreeSet<u64>>,
}

impl Lineage {
    /// Pass records for the selected claims only. Never filter their requirements.
    /// A selected claim without a record has no declared ancestry.
    pub fn build(slice: &WorldSlice, records: &[Record]) -> Result<Self, String> {
        let nodes =
            slice.selected.keys().map(|&id| (id, Node::new(slice.dated_status(id).expect("selected")))).collect();
        let mut graph = Self { nodes, families: BTreeMap::new() };
        let mut indexed = BTreeMap::new();
        for r in records {
            if indexed.insert(r.assertion, r).is_some() {
                return Err(format!("duplicate lineage for assertion {}", r.assertion));
            }
        }
        for (id, r) in indexed {
            let claim = slice.selected.get(&id).ok_or_else(|| format!("lineage assertion {id} is not selected"))?;
            let parents: BTreeSet<_> = r.requires.iter().copied().collect();
            if parents.len() != r.requires.len() {
                return Err(format!("assertion {id} repeats a requirement"));
            }
            if let Some(origin) = r.origin {
                if !parents.is_empty() || claim.status != Status::Supported || admission_error(claim).is_some() {
                    return Err(format!("assertion {id} needs an approved supported leaf to declare origin {origin}"));
                }
                graph.families.entry(origin).or_default().insert(id);
            }
            for parent in &parents {
                let prior = graph
                    .nodes
                    .get_mut(parent)
                    .ok_or_else(|| format!("assertion {id} requires unselected assertion {parent}"))?;
                prior.users.insert(id);
            }
            let node = graph.nodes.get_mut(&id).unwrap();
            node.requires = parents;
            node.origin = r.origin;
            node.corroborated = r.corroborated;
        }
        graph.validate()?;
        Ok(graph)
    }

    fn validate(&mut self) -> Result<(), String> {
        let mut remaining: BTreeMap<_, _> = self.nodes.iter().map(|(&id, n)| (id, n.requires.len())).collect();
        let mut ready: BTreeSet<_> = remaining.iter().filter_map(|(&id, &count)| (count == 0).then_some(id)).collect();
        while let Some(id) = ready.pop_first() {
            remaining.remove(&id);
            let node = &self.nodes[&id];
            // Every parent has already incorporated its own prerequisites.
            let mut status = node.weakest;
            let mut complete = status != Status::Invented && (node.origin.is_some() || !node.requires.is_empty());
            for id in &node.requires {
                let parent = &self.nodes[id];
                status = weakest(status, parent.weakest);
                complete &= parent.complete;
            }
            if node.corroborated {
                if !complete || node.requires.len() < 2 {
                    return Err(format!("assertion {id} needs at least two fully traced branches"));
                }
                let mut seen = BTreeSet::new();
                for &parent in &node.requires {
                    for root in self.roots(parent).unwrap() {
                        if !seen.insert(root) {
                            return Err(format!("assertion {id} cites origin {root} through multiple branches"));
                        }
                    }
                }
            }
            for user in &node.users {
                let count = remaining.get_mut(user).unwrap();
                *count -= 1;
                if *count == 0 {
                    ready.insert(*user);
                }
            }
            let node = self.nodes.get_mut(&id).unwrap();
            node.complete = complete;
            node.weakest = status;
        }
        if let Some((id, _)) = remaining.first_key_value() {
            return Err(format!("a lineage cycle blocks assertion {id}"));
        }
        Ok(())
    }

    /// Declared documentary families, possibly partial. See [Self::complete].
    pub fn roots(&self, assertion: u64) -> Option<BTreeSet<u64>> {
        self.nodes.get(&assertion)?;
        let ancestors = self.reachable([assertion], |node| &node.requires);
        Some(ancestors.into_iter().filter_map(|id| self.nodes[&id].origin).collect())
    }

    /// Every path reaches a declared supported source without an invention.
    /// This does not certify truth or the author's genealogy.
    pub fn complete(&self, assertion: u64) -> bool {
        self.nodes.get(&assertion).is_some_and(|node| node.complete)
    }

    /// Weakest dated status among the claim and all of its prerequisites.
    /// A supported leaf may lack a documentary family and remain supported.
    pub fn weakest_status(&self, assertion: u64) -> Option<Status> {
        self.nodes.get(&assertion).map(|node| node.weakest)
    }

    /// Whether this claim explicitly requested and passed the independent-branches check.
    pub fn corroborated(&self, assertion: u64) -> bool {
        self.nodes.get(&assertion).is_some_and(|node| node.corroborated)
    }

    pub fn requires(&self, assertion: u64) -> Option<&BTreeSet<u64>> {
        self.nodes.get(&assertion).map(|node| &node.requires)
    }

    /// Claims to review on a family revision, including the direct citations.
    pub fn affected(&self, origin: u64) -> BTreeSet<u64> {
        self.reachable(self.families.get(&origin).into_iter().flatten().copied(), |node| &node.users)
    }

    fn reachable(&self, start: impl IntoIterator<Item = u64>, links: fn(&Node) -> &BTreeSet<u64>) -> BTreeSet<u64> {
        let mut reached: BTreeSet<_> = start.into_iter().collect();
        let mut todo: Vec<_> = reached.iter().copied().collect();
        while let Some(id) = todo.pop() {
            for &next in links(&self.nodes[&id]) {
                if reached.insert(next) {
                    todo.push(next);
                }
            }
        }
        reached
    }
}
