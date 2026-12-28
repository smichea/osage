// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Consequences on independent builds. There is no common simulated prefix.

use super::{BTreeMap, BTreeSet, BuildError, Review, invalid, spatial};

/// Keys are local to the same declared namespace and product type.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Edits<K> {
    pub added: BTreeSet<K>,
    pub removed: BTreeSet<K>,
    pub modified: BTreeSet<K>,
}

impl<K> Default for Edits<K> {
    fn default() -> Self {
        Self { added: BTreeSet::new(), removed: BTreeSet::new(), modified: BTreeSet::new() }
    }
}

impl<K: Ord + Clone> Edits<K> {
    pub fn is_empty(&self) -> bool {
        self.added.is_empty() && self.removed.is_empty() && self.modified.is_empty()
    }

    fn between<T: PartialEq>(a: &BTreeMap<K, T>, b: &BTreeMap<K, T>) -> Self {
        Self {
            added: b.keys().filter(|id| !a.contains_key(id)).cloned().collect(),
            removed: a.keys().filter(|id| !b.contains_key(id)).cloned().collect(),
            modified: a.iter().filter_map(|(id, v)| b.get(id).filter(|w| *w != v).map(|_| id.clone())).collect(),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Access {
    pub actor: u64,
    pub anchor: u64,
    /// Earliest feasible arrivals from spawn. None means unreachable
    /// inside the horizon, or an absent actor or anchor in that reading.
    pub before: Option<u64>,
    pub after: Option<u64>,
}

/// Fields identify changes worth inspecting. No equality of source,
/// authority or future outcomes follows from an empty product difference.
#[derive(Clone, Debug, Eq, PartialEq, Default)]
pub struct Changes {
    pub claims: Edits<u64>,
    pub assumptions: Edits<u64>,
    pub transitions: Edits<u64>,
    pub implied: Edits<u64>,
    pub timeline: bool,
    pub lineage: bool,
    pub frame: bool,
    pub site: bool,
    pub points: Edits<u64>,
    pub grid: bool,
    pub cells: Edits<[u32; 2]>,
    pub anchors: Edits<u64>,
    pub links: Edits<u64>,
    pub door_paths: Edits<u64>,
    pub separate_travellers: bool,
    pub standing: Edits<u64>,
    pub aisles: Edits<(u64, u64)>,
    pub barriers: Edits<u64>,
    pub motion: Edits<u64>,
    pub boarding: Edits<u64>,
    pub people: Edits<u64>,
    pub actor_editions: Edits<u64>,
    pub assignments: Edits<u64>,
    pub routes: Edits<spatial::Trip>,
    pub access: Vec<Access>,
    pub cast: Edits<u64>,
    pub minds: Edits<u64>,
    pub earlier: Edits<u64>,
    pub earlier_lessons: Edits<u64>,
    pub vocabulary: bool,
    pub objects: Edits<u64>,
    pub opportunities: Edits<u64>,
    pub signals: Edits<u64>,
    pub agreements: Edits<(u64, u64, u64)>,
    pub objectives: Edits<u64>,
    pub objective_order: bool,
    pub dependencies: Edits<String>,
}

fn index<'a, K: Ord, T: 'a>(rows: impl IntoIterator<Item = &'a T>, key: impl Fn(&T) -> K) -> BTreeMap<K, &'a T> {
    rows.into_iter().map(|row| (key(row), row)).collect()
}

fn arrivals(r: &Review) -> BTreeMap<(u64, u64), u64> {
    r.scope.arrivals.iter().flat_map(|(&actor, times)| times.iter().map(move |(&id, &t)| ((actor, id), t))).collect()
}

fn access(a: &Review, b: &Review) -> Vec<Access> {
    let (a, b) = (arrivals(a), arrivals(b));
    let entries: BTreeSet<_> = a.keys().chain(b.keys()).copied().collect();
    entries
        .into_iter()
        .filter_map(|(actor, anchor)| {
            let before = a.get(&(actor, anchor)).copied();
            let after = b.get(&(actor, anchor)).copied();
            (before != after).then_some(Access { actor, anchor, before, after })
        })
        .collect()
}

impl Review {
    fn minds(&self) -> BTreeMap<u64, &crate::minds::Mind> {
        self.cast.keys().filter_map(|id| self.people.get(id).map(|p| (*id, &p.mind))).collect()
    }

    /// The author must establish shared IDs for two stand-alone drafts.
    /// Library reviews carry their own namespace and clock.
    pub fn changes_to(&self, next: &Self) -> Result<Changes, BuildError> {
        if self.ticks_per_second != next.ticks_per_second
            || self.duration != next.duration
            || self.sources.as_ref().map(|s| &s.contract) != next.sources.as_ref().map(|s| &s.contract)
        {
            return Err(invalid("comparison", "use matching namespaces, clocks and durations"));
        }
        let (a, b) = (&self.map, &next.map);
        let (l, r) = (&a.space, &b.space);
        let site = |s: &crate::history::place::Site| (s.place, s.id, s.identity, s.edition_assertion);
        let grid = |p: &spatial::terrain::Patch| {
            (p.origin_cm, p.size, p.cell_cm, p.eye_cm, p.max_step_cm, p.anchor_base, p.link_base, p.barrier_base)
        };
        Ok(Changes {
            claims: Edits::between(&a.slice.selected, &b.slice.selected),
            actor_editions: Edits::between(&a.actor_editions, &b.actor_editions),
            assumptions: Edits::between(&a.slice.assumptions, &b.slice.assumptions),
            transitions: Edits::between(&a.slice.transitions, &b.slice.transitions),
            implied: Edits::between(&a.slice.implied, &b.slice.implied),
            timeline: a.timeline != b.timeline || a.relative != b.relative,
            lineage: a.lineage != b.lineage,
            frame: l.frame() != r.frame() || a.site.as_ref().map(|s| &s.frame) != b.site.as_ref().map(|s| &s.frame),
            site: a.site.as_ref().map(site) != b.site.as_ref().map(site),
            points: Edits::between(
                &index(a.site.iter().flat_map(|s| &s.points), |p| p.id),
                &index(b.site.iter().flat_map(|s| &s.points), |p| p.id),
            ),
            grid: a.terrain.as_ref().map(grid) != b.terrain.as_ref().map(grid),
            cells: Edits::between(
                &index(a.terrain.iter().flat_map(|p| &p.cells), |c| c.at),
                &index(b.terrain.iter().flat_map(|p| &p.cells), |c| c.at),
            ),
            anchors: Edits::between(l.anchors(), r.anchors()),
            links: Edits::between(l.links(), r.links()),
            door_paths: Edits::between(&a.door_paths, &b.door_paths),
            separate_travellers: a.standing.separates_travellers() != b.standing.separates_travellers(),
            standing: Edits::between(a.standing.rooms(), b.standing.rooms()),
            aisles: Edits::between(a.standing.courses(), b.standing.courses()),
            barriers: Edits::between(&index(a.sight.barriers(), |v| v.id), &index(b.sight.barriers(), |v| v.id)),
            motion: Edits::between(&self.motion, &next.motion),
            boarding: Edits::between(&a.boarding, &b.boarding),
            people: Edits::between(l.people(), r.people()),
            assignments: Edits::between(l.assigned(), r.assigned()),
            routes: Edits::between(l.witnesses(), r.witnesses()),
            access: access(self, next),
            cast: Edits::between(&self.cast, &next.cast),
            minds: Edits::between(&self.minds(), &next.minds()),
            earlier: Edits::between(&self.earlier, &next.earlier),
            earlier_lessons: Edits::between(&self.earlier_lessons, &next.earlier_lessons),
            vocabulary: self.vocabulary != next.vocabulary,
            objects: Edits::between(&self.objects, &next.objects),
            opportunities: Edits::between(
                &index(self.opportunities.values(), |v| v.id),
                &index(next.opportunities.values(), |v| v.id),
            ),
            signals: Edits::between(&index(self.signals.values(), |s| s.id), &index(next.signals.values(), |s| s.id)),
            agreements: Edits::between(&self.agreements, &next.agreements),
            objectives: Edits::between(&self.objectives, &next.objectives),
            objective_order: self.objective_order != next.objective_order,
            dependencies: Edits::between(&a.dependencies, &b.dependencies),
        })
    }
}
