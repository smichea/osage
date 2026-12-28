// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Couple validity endpoints only when the author explicitly identifies
//! one change. Keep the range of feasible dates rather than picking a day.

use super::{
    Assertion, Calendar, Coverage, Date, Diagnostic, History, Period, Presence, admission_error, validity::Validity,
};
use petgraph::{
    Direction::{Incoming, Outgoing},
    algo::{kosaraju_scc, toposort},
    graph::{DiGraph, NodeIndex},
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[cfg(test)]
mod tests;

/// One change in the world's calendar. The revision range describes when
/// the catalogue makes this link. Each ID names an assertion.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Transition {
    pub id: u64,
    pub known_from: u64,
    pub known_until: Option<u64>,
    #[serde(default)]
    pub starts: Vec<u64>,
    #[serde(default)]
    pub ends: Vec<u64>,
    pub rationale: String,
    #[serde(default)]
    pub approved: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ResolvedTransition {
    /// Canonical member ordering. The original source bounds are unchanged.
    pub declaration: Transition,
    /// Feasible extrema. Intermediate dates may be impossible.
    pub earliest: Date,
    pub latest: Date,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ImpliedPresence {
    pub present: bool,
    pub valid_from: Period,
    pub valid_until: Option<Period>,
}

#[derive(Default)]
pub(super) struct Linked {
    pub coverage: BTreeMap<u64, Coverage>,
    pub transitions: BTreeMap<u64, ResolvedTransition>,
}

type Node = NodeIndex<usize>;
type Days = DiGraph<Window, (), usize>;
type Visit = (Date, Date);
type Catalogue<'a> = BTreeMap<u64, (&'a Assertion, Validity)>;

#[derive(Clone, Copy)]
struct Window {
    assertion: u64,
    early: Date,
    late: Date,
}

impl Window {
    fn new(assertion: u64, (early, late): (Date, Date)) -> Self {
        Self { assertion, early, late }
    }
    fn conflict(self) -> Diagnostic {
        Diagnostic::InconsistentChronology {
            assertion: self.assertion,
            reason: "no day satisfies the linked bounds and decisions",
        }
    }
    fn check(self) -> Result<(), Diagnostic> {
        if self.early > self.late { Err(self.conflict()) } else { Ok(()) }
    }
    fn after(&mut self, day: Date, cal: Calendar) -> Result<(), Diagnostic> {
        self.early = self.early.max(day.successor(cal).ok_or_else(|| self.conflict())?);
        self.check()
    }
    fn before(&mut self, day: Date, cal: Calendar) -> Result<(), Diagnostic> {
        self.late = self.late.min(day.predecessor(cal).ok_or_else(|| self.conflict())?);
        self.check()
    }
}

#[derive(Default)]
struct Ends {
    start: Option<Node>,
    end: Option<Node>,
}

#[derive(Default)]
struct Network {
    days: Days,
    // These edges also require the two endpoints on the same side of the visit.
    omitted: Vec<(Node, Node)>,
}

impl Network {
    /// Add private endpoints as needed. An open end is always beyond the visit.
    fn interval(&mut self, id: u64, v: &Validity, ends: Ends) -> (Node, Option<Node>) {
        let start = ends.start.unwrap_or_else(|| self.days.add_node(Window::new(id, v.start)));
        let end = v.end.map(|w| ends.end.unwrap_or_else(|| self.days.add_node(Window::new(id, w))));
        if let Some(end) = end {
            self.days.add_edge(start, end, ());
        }
        (start, end)
    }

    fn decide(
        &mut self,
        (start, end): (Node, Option<Node>),
        present: bool,
        (first, last): Visit,
        cal: Calendar,
    ) -> Result<(), Diagnostic> {
        if present {
            self.days[start].late = self.days[start].late.min(first);
            self.days[start].check()?;
            if let Some(end) = end {
                self.days[end].after(last, cal)?;
            }
        } else if let Some(end) = end {
            self.omitted.push((start, end));
        } else {
            self.days[start].after(last, cal)?;
        }
        Ok(())
    }

    /// The strict graph must be acyclic, even if an interval is absent.
    /// In a second graph an omitted interval also carries the implication
    /// "end after the first day => start after the last day".
    fn solve(&mut self, visit: Visit, cal: Calendar) -> Result<Vec<usize>, Diagnostic> {
        let order = toposort(&self.days, None).map_err(|cycle| Diagnostic::InconsistentChronology {
            assertion: self.days[cycle.node_id()].assertion,
            reason: "cycle of strict date constraints",
        })?;
        let mut implications = self.days.clone();
        for &(start, end) in &self.omitted {
            implications.add_edge(end, start, ());
        }
        let mut components = kosaraju_scc(&implications);
        let mut index = vec![0; self.days.node_count()];
        for (i, group) in components.iter_mut().enumerate() {
            for node in group.drain(..) {
                index[node.index()] = i;
            }
        }
        // Kosaraju yields reverse topological order between components.
        // Inside each component retain the original strict date order.
        for node in order {
            components[index[node.index()]].push(node);
        }
        for group in components.iter().rev() {
            self.lower(group, cal)?;
            if group.len() > 1 && group.iter().any(|&v| self.days[v].early > visit.0) {
                for &v in group {
                    self.days[v].after(visit.1, cal)?;
                }
                self.lower(group, cal)?;
            }
        }
        for group in &components {
            self.upper(group, cal)?;
            if group.len() > 1 && group.iter().any(|&v| self.days[v].late <= visit.1) {
                for &v in group {
                    self.days[v].late = self.days[v].late.min(visit.0);
                }
                self.upper(group, cal)?;
            }
        }
        Ok(index)
    }

    fn lower(&mut self, group: &[Node], cal: Calendar) -> Result<(), Diagnostic> {
        for &v in group {
            let mut w = self.days[v];
            for parent in self.days.neighbors_directed(v, Incoming) {
                w.after(self.days[parent].early, cal)?;
            }
            w.check()?;
            self.days[v] = w;
        }
        Ok(())
    }

    fn upper(&mut self, group: &[Node], cal: Calendar) -> Result<(), Diagnostic> {
        for &v in group.iter().rev() {
            let mut w = self.days[v];
            for child in self.days.neighbors_directed(v, Outgoing) {
                w.before(self.days[child].late, cal)?;
            }
            w.check()?;
            self.days[v] = w;
        }
        Ok(())
    }

    fn coverage(&self, (s, e): (Node, Option<Node>), index: &[usize], (first, last): Visit) -> Coverage {
        if e.is_some_and(|e| index[s.index()] == index[e.index()]) {
            return Coverage::Absent;
        }
        // Across components we can assign the earliest schedule to the
        // start and all its ancestors, and the latest to the rest. Hence
        // the widest feasible interval witnesses both overlap and coverage.
        let start = self.days[s];
        let end = e.map(|v| self.days[v]);
        if start.early > last || end.is_some_and(|w| w.late <= first) {
            return Coverage::Absent;
        }
        if start.late <= first && end.is_none_or(|w| w.early > last) {
            return Coverage::Certain;
        }
        let can_cover = start.early <= first && end.is_none_or(|w| w.late > last);
        let can_omit = start.late > last || end.is_some_and(|w| w.early <= first);
        if can_cover || can_omit { Coverage::Uncertain { can_cover, can_omit } } else { Coverage::Partial }
    }
}

impl Transition {
    /// Index an approved relationship only for its own revision.
    /// Check references even when this particular link is dormant.
    fn attach(
        &self,
        revision: u64,
        catalogue: &Catalogue<'_>,
        days: &mut Days,
        ends: &mut BTreeMap<u64, Ends>,
    ) -> Result<Option<Node>, Diagnostic> {
        let invalid = |reason| Diagnostic::InvalidTransition { id: self.id, reason };
        if self.known_until.is_some_and(|end| end <= self.known_from) {
            return Err(invalid("invalid revision interval"));
        }
        let current = self.known_from <= revision && self.known_until.is_none_or(|end| revision < end);
        if current && (!self.approved || self.rationale.trim().is_empty()) {
            return Err(invalid("require approval and a reason for linking the endpoints"));
        }
        let mut members = BTreeSet::new();
        let mut shared: Option<Window> = None;
        for (is_start, ids) in [(true, &self.starts), (false, &self.ends)] {
            for &id in ids {
                if !members.insert(id) {
                    return Err(invalid("a transition repeats an assertion"));
                }
                let (claim, v) = catalogue.get(&id).ok_or_else(|| invalid("unknown assertion"))?;
                let window =
                    if is_start { v.start } else { v.end.ok_or_else(|| invalid("cannot link an open end"))? };
                if !current {
                    continue;
                }
                if claim.known_from > revision || claim.known_until.is_some_and(|end| revision >= end) {
                    return Err(invalid("an assertion is unavailable at this revision"));
                }
                if let Some(reason) = admission_error(claim) {
                    return Err(Diagnostic::InvalidAssertion { id, reason });
                }
                let w = shared.get_or_insert(Window::new(id, window));
                w.early = w.early.max(window.0);
                w.late = w.late.min(window.1);
                if w.early > w.late {
                    return Err(invalid("the reported date windows do not intersect"));
                }
            }
        }
        if members.len() < 2 {
            return Err(invalid("link at least two assertions"));
        }
        let Some(window) = shared else { return Ok(None) };
        let node = days.add_node(window);
        for (is_start, ids) in [(true, &self.starts), (false, &self.ends)] {
            for &id in ids {
                let slots = ends.entry(id).or_default();
                let slot = if is_start { &mut slots.start } else { &mut slots.end };
                if slot.replace(node).is_some() {
                    return Err(invalid("an endpoint belongs to another current transition"));
                }
            }
        }
        Ok(Some(node))
    }
}

pub(super) fn resolve(
    history: &History,
    catalogue: &Catalogue<'_>,
    pending: &BTreeMap<u64, &Presence>,
    visit: Visit,
) -> Result<Linked, Diagnostic> {
    if history.transitions.is_empty() {
        return Ok(Linked::default());
    }
    let mut declarations = BTreeMap::new();
    for row in &history.transitions {
        let mut row = row.clone();
        row.starts.sort_unstable();
        row.ends.sort_unstable();
        let id = row.id;
        if declarations.insert(id, row).is_some() {
            return Err(Diagnostic::InvalidTransition { id, reason: "duplicate transition ID" });
        }
    }
    let mut graph = Network::default();
    let mut ends = BTreeMap::new();
    let mut events = Vec::new();
    for row in declarations.into_values() {
        if let Some(v) = row.attach(history.revision, catalogue, &mut graph.days, &mut ends)? {
            events.push((row, v));
        }
    }
    let mut intervals = BTreeMap::new();
    for (id, ends) in ends {
        let pair = graph.interval(id, &catalogue[&id].1, ends);
        if let Some(row) = pending.get(&id) {
            graph.decide(pair, row.present, visit, history.calendar)?;
        }
        intervals.insert(id, pair);
    }
    let index = graph.solve(visit, history.calendar)?;
    let coverage = intervals.into_iter().map(|(id, pair)| (id, graph.coverage(pair, &index, visit))).collect();
    let transitions = events
        .into_iter()
        .map(|(declaration, v)| {
            let w = graph.days[v];
            (declaration.id, ResolvedTransition { declaration, earliest: w.early, latest: w.late })
        })
        .collect();
    Ok(Linked { coverage, transitions })
}
