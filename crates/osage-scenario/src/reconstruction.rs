// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::{build::invalid, *};
use history::{WorldSlice, lineage::Lineage};
use spatial::{Space, frames::Frames};
use std::collections::{BTreeMap, BTreeSet};

/// The physical preview has no runnable policies or mission results.
/// Selecting a reading remains a separate, explicit author operation.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reconstruction {
    pub reading: Reading,
    pub actor_editions: BTreeMap<u64, SelectedActor>,
    pub timeline: Option<Timeline>,
    pub relative: Option<relative::Resolved>,
    pub slice: WorldSlice,
    pub lineage: Lineage,
    pub site: Option<history::place::Site>,
    pub terrain: Option<spatial::terrain::Patch>,
    pub space: Space,
    pub frames: Frames,
    pub door_paths: BTreeMap<u64, spatial::rooms::DoorPath>,
    pub standing: std::sync::Arc<spatial::rooms::standing::Standing>,
    pub boarding: BTreeMap<u64, BoardingCheck>,
    pub sight: spatial::sight::SightLines,
    pub dependencies: BTreeMap<String, Vec<u64>>,
}

impl Reconstruction {
    /// Author-only drawing and dimensions for the selected map.
    pub fn door_reports(&self) -> Vec<String> {
        door_reports(&self.space, &self.door_paths, &self.standing)
    }

    /// Every shared passage, including limits on hand-authored links.
    pub fn passage_reports(&self) -> Vec<String> {
        passage_reports(&self.space)
    }

    /// Actual selected claims and period, independent of author labels.
    pub fn resolved_context(&self) -> String {
        resolved_context(
            &self.slice,
            self.site.as_ref(),
            self.timeline.as_ref(),
            self.relative.as_ref(),
            &self.actor_editions,
        )
    }
}

pub(super) fn passage_reports(space: &Space) -> Vec<String> {
    let mut groups = BTreeMap::<_, Vec<_>>::new();
    if space.passages().is_empty() {
        return Vec::new();
    }
    for link in space.links().values() {
        if let Some(limit) = link.passage {
            groups.entry(limit.id).or_default().push(link.id);
        }
    }
    groups
        .into_iter()
        .map(|(id, links)| {
            let capacity = space.passages()[&id].capacity;
            format!("Passage {id} · capacity {capacity} · links {links:?} · individual trip checks exclude traffic")
        })
        .collect()
}

/// The default path groups identical sizes. A reserved plan groups the
/// feasible approaches by actor and link. Neither reads live bookings.
pub(super) fn door_reports(
    space: &Space,
    paths: &BTreeMap<u64, spatial::rooms::DoorPath>,
    standing: &spatial::rooms::standing::Standing,
) -> Vec<String> {
    let mut lines = Vec::new();
    if paths.is_empty() {
        return standing.reports();
    }
    let mut groups = BTreeMap::<_, Vec<_>>::new();
    for p in space.people().values() {
        if let Some(size) = p.size {
            groups.entry(size).or_default().push(p.id);
        }
    }
    for (size, actors) in &groups {
        lines.push(format!("Size {} × {} cm · actors {actors:?}", size.width_cm, size.height_cm));
    }
    for (&link, path) in paths {
        let reserved = !standing.rooms().is_empty();
        let mut label = if reserved { format!("Door link {link}") } else { path.report(link) };
        if let Some(size) = space.links().get(&link).and_then(|l| l.clearance) {
            label.push_str(&format!(" · opening {} × {} cm", size.width_cm, size.height_cm));
        }
        lines.push(label);
        if reserved {
            continue;
        }
        for &size in groups.keys() {
            let fitted = path.for_size(size);
            let note = if fitted.course() == spatial::rooms::DoorCourse::Withheld(spatial::rooms::DoorLimit::Clearance)
            {
                format!("Door link {link} · crossing barred by clearance")
            } else {
                fitted.report(link)
            };
            lines.push(format!("  {} × {} cm · {note}", size.width_cm, size.height_cm));
        }
    }
    lines.extend(standing.reports());
    let mut times = BTreeMap::<_, Vec<_>>::new();
    for (&(actor, link), course) in standing.courses() {
        if let Some(speed) = space.people()[&actor].door_speed_cm_s
            && let Ok(ticks) = course.ticks()
        {
            times.entry((link, speed, ticks)).or_default().push(actor);
        }
    }
    for ((link, speed, ticks), actors) in times {
        let base = space.links()[&link].ticks;
        lines.push(format!(
            "Door pace · link {link} · {speed} cm/s · {ticks} ticks · minimum {base} · actors {actors:?}"
        ));
    }
    lines
}

pub(super) fn resolved_context(
    slice: &WorldSlice,
    site: Option<&history::place::Site>,
    timeline: Option<&Timeline>,
    relative: Option<&relative::Resolved>,
    actor_editions: &BTreeMap<u64, SelectedActor>,
) -> String {
    let identity = match site {
        Some(s) => {
            let name = slice.selected.get(&s.identity).map_or("missing identity", |a| a.value.as_str());
            let mut binding = format!("{name} · place {} · assertion #{}", s.place, s.identity);
            if let Some(id) = s.edition_assertion {
                binding.push_str(&format!(" · site {} · edition #{id}", s.id));
            }
            binding
        }
        None => "no site binding".to_owned(),
    };
    let mut context = format!("Resolved · {:?} {} · {identity}", slice.calendar, slice.date);
    let bounds = |from: history::Period, until: Option<history::Period>| {
        let until = until.map_or_else(|| "open".to_owned(), |d| d.to_string());
        format!("[{from}, {until})")
    };
    for (id, event) in &slice.transitions {
        let row = &event.declaration;
        let earliest = history::Period::from(event.earliest);
        let latest = history::Period::from(event.latest);
        context.push_str(&format!(
            "\n  Transition {id} · ends {:?} · starts {:?} · earliest {earliest} · latest {latest} · {}",
            row.ends, row.starts, row.rationale
        ));
    }
    for (&id, a) in &slice.selected {
        if !slice.assumptions.contains_key(&id)
            && !slice.implied.contains_key(&id)
            && (a.valid_from.day.is_none() || a.valid_until.is_some_and(|p| p.day.is_none()))
        {
            context.push_str(&format!("\n  #{id} · certain for this period · {}", bounds(a.valid_from, a.valid_until)));
        }
    }
    for (id, a) in &slice.implied {
        let state = if a.present { "present" } else { "absent" };
        context.push_str(&format!("\n  #{id} · implied {state} · {}", bounds(a.valid_from, a.valid_until)));
    }
    for (id, a) in &slice.assumptions {
        let state = if a.decision.present { "present" } else { "absent" };
        let interval = bounds(a.valid_from, a.valid_until);
        context.push_str(&format!("\n  #{id} · assumed {state} · {interval} · {}", a.decision.rationale));
    }
    for (actor, selection) in actor_editions {
        let state = if selection.present { "present" } else { "absent" };
        context.push_str(&format!(
            "\n  Actor {actor} · edition {} · {state} · support {:?}",
            selection.edition, selection.evidence
        ));
    }
    if let Some(timeline) = timeline {
        context.push('\n');
        context.push_str(&timeline.report());
    }
    if let Some(t) = relative {
        context.push('\n');
        context.push_str(&t.report());
    }
    context
}

/// Author-side impact on the current reading. These inputs directly
/// cite one or more affected claims. Derived products still need rebuilding.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Impact {
    pub assertions: BTreeSet<u64>,
    pub inputs: BTreeSet<String>,
}

impl Program {
    pub fn impact(&self, origin: u64) -> Impact {
        let assertions = self.lineage.affected(origin);
        let inputs = self
            .dependencies()
            .iter()
            .filter(|(_, ids)| ids.iter().any(|id| assertions.contains(id)))
            .map(|(input, _)| input.clone())
            .collect();
        Impact { assertions, inputs }
    }
}

fn check_support(slice: &WorldSlice, path: &str, ids: &[u64]) -> Result<(), BuildError> {
    if ids.is_empty() {
        return Err(invalid(path, "supply supporting assertions"));
    }
    for &id in ids {
        if !slice.contains(id) {
            return Err(invalid(path, format!("assertion {id} is not selected for this reading")));
        }
    }
    Ok(())
}

pub(super) fn record_support(
    slice: &WorldSlice,
    dependencies: &mut BTreeMap<String, Vec<u64>>,
    path: String,
    ids: &[u64],
) -> Result<(), BuildError> {
    check_support(slice, &path, ids)?;
    let mut ids = ids.to_vec();
    ids.sort_unstable();
    ids.dedup();
    dependencies.insert(path, ids);
    Ok(())
}

pub(super) fn resolve_candidate(
    input: &History,
    lineage: &[history::lineage::Record],
    reading: &Reading,
) -> Result<history::place::Resolver, BuildError> {
    let mut history = std::borrow::Cow::Borrowed(input);
    if let Some(period) = reading.when
        && period != input.date
    {
        history.to_mut().date = period;
        history.to_mut().original_expression = None;
    }
    if !reading.evidence_choices.is_empty() {
        history.to_mut().choices.extend_from_slice(&reading.evidence_choices);
    }
    let resolver = resolve_records(&history, lineage, &reading.presence)?;
    check_support(resolver.slice(), &format!("reading[{}]", reading.id), &reading.evidence)?;
    Ok(resolver)
}

pub(super) fn resolve_records(
    history: &History,
    lineage: &[history::lineage::Record],
    presence: &[history::Presence],
) -> Result<history::place::Resolver, BuildError> {
    let slice = history::resolve_with(history, presence).map_err(BuildError::History)?;
    if !slice.gaps.is_empty() {
        return Err(BuildError::Gaps(slice.gaps));
    }

    let catalogue: BTreeSet<_> = history.assertions.iter().map(|a| a.id).collect();
    let mut seen = BTreeSet::new();
    let mut records = Vec::new();
    for r in lineage {
        if !seen.insert(r.assertion)
            || !catalogue.contains(&r.assertion)
            || !r.requires.iter().all(|id| catalogue.contains(id))
        {
            return Err(invalid(format!("lineage[{}]", r.assertion), "duplicate or unknown assertion"));
        }
        if slice.contains(r.assertion) {
            records.push(r.clone());
        }
    }
    history::place::Resolver::new(slice, &records).map_err(|why| invalid("lineage", why))
}

/// Evidence for omitting one manual barrier. Exactly one of the barrier's
/// support and its absence support must be fully selected in each reading.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct BarrierAbsence {
    pub barrier: u64,
    pub evidence: Vec<u64>,
}

impl Draft {
    /// Resolve just the period and evidence. A valid historical reading
    /// can still lack the physical inputs needed for a reconstruction.
    pub fn resolve_history(&self, id: u64) -> Result<WorldSlice, BuildError> {
        resolve_candidate(&self.history, &self.lineage, self.brief.candidate(id)?).map(|r| r.into_parts().0)
    }

    /// Preview one candidate by ID without changing or approving the brief.
    pub fn preview(&self, id: u64) -> Result<Reconstruction, BuildError> {
        self.reconstruct(self.brief.candidate(id)?).map(|(map, _)| map)
    }

    pub(super) fn reconstruct(
        &self,
        candidate: &Reading,
    ) -> Result<(Reconstruction, actor_editions::Roster<'_>), BuildError> {
        let draft = self;
        if draft.version != 1 || draft.revision.trim().is_empty() {
            return Err(invalid("version", "use format 1 and name the build revision"));
        }
        if draft.ticks_per_second == 0 {
            return Err(invalid("ticks_per_second", "supply a positive clock frequency"));
        }

        let reading = candidate.clone();
        let resolver = resolve_candidate(&self.history, &self.lineage, candidate)?;
        let catalogue = draft.history.assertions.iter().map(|a| a.id).collect();
        let site = draft.bind_site(&reading, &resolver, &catalogue)?;
        let (slice, lineage) = resolver.into_parts();
        let active = slice.selected.keys().copied().collect();
        let mut blueprint = std::borrow::Cow::Borrowed(&draft.space);
        let (roster, actor_editions) = actor_editions::Roster::select(draft, &mut blueprint, &catalogue, &slice)?;
        if let Some(selected) = &site {
            blueprint.to_mut().anchors.extend(selected.points.iter().map(|p| spatial::Anchor {
                clearance: None,
                id: p.id,
                position_cm: p.position_cm,
                evidence: p.evidence.clone(),
            }));
        }
        let mut barriers = std::borrow::Cow::Borrowed(&draft.barriers);
        let terrain = if let Some(patch) = &draft.terrain {
            draft.check_terrain(patch, &catalogue)?;
            let built =
                patch.construct(&blueprint.frame, &active, draft.duration).map_err(|why| invalid("terrain", why))?;
            blueprint.to_mut().anchors.extend(built.anchors);
            blueprint.to_mut().links.extend(built.links);
            barriers.to_mut().extend(built.barriers);
            Some(spatial::terrain::Patch { cells: built.cells, ..patch.clone() })
        } else {
            None
        };
        let mut door_paths = BTreeMap::new();
        if let Some(layout) = &draft.layout {
            self.check_layout(layout, &catalogue)?;
            let built = layout.construct(&active).map_err(|why| invalid("layout", why))?;
            door_paths = built.door_paths;
            blueprint.to_mut().anchors.extend(built.anchors);
            blueprint.to_mut().links.extend(built.links);
            barriers.to_mut().extend(built.barriers);
        }
        let mut construction =
            spatial::prepare(&blueprint, draft.duration, &catalogue, &active).map_err(BuildError::Space)?;
        let mut dependencies = BTreeMap::new();
        let mut require = |path, ids: &[u64]| record_support(&slice, &mut dependencies, path, ids);
        require(format!("reading[{}]", reading.id), &reading.evidence)?;
        for (&actor, choice) in &actor_editions {
            require(format!("actor_editions[{actor}][{}]", choice.edition), &choice.evidence)?;
        }
        let tracks = draft.select_motion(&catalogue, &slice, construction.topology(), &mut require)?;
        for track in tracks.iter() {
            require(format!("motion[{}]", track.id), &track.evidence)?;
        }
        let frames =
            Frames::build(construction.topology(), draft.duration, &tracks).map_err(|why| invalid("motion", why))?;
        let boarding = draft.restrict_boarding(site.as_ref(), &frames, &mut construction, &mut require)?;
        let mut timeline = reading
            .clock
            .as_ref()
            .map(|plan| plan.resolve(draft, &slice, &mut construction, &mut require))
            .transpose()?;
        let relative = reading
            .relative
            .as_ref()
            .map(|plan| plan.resolve(draft, &mut construction, timeline.as_mut(), &mut require))
            .transpose()?;
        let (space, standing) = match &draft.layout {
            Some(layout) => {
                construction.populate_rooms(layout, draft.ticks_per_second).map_err(|error| match error {
                    spatial::BuildError::Standing(why) => {
                        let path = if layout.separate_travellers {
                            "layout.separate_travellers"
                        } else {
                            "layout.standing_gap_cm"
                        };
                        invalid(path, why)
                    }
                    other => BuildError::Space(other),
                })?
            }
            None => (construction.populate().map_err(BuildError::Space)?, Default::default()),
        };
        if let Some(site) = &site {
            require(format!("sites[{}]", site.id), &site.binding_evidence().collect::<Vec<_>>())?;
        }
        if let Some(patch) = &terrain {
            require("terrain".into(), &patch.evidence)?;
            for cell in &patch.cells {
                let [x, y] = cell.at;
                require(format!("terrain[{x},{y}]"), &cell.evidence)?;
            }
        }
        for anchor in space.anchors().values() {
            require(format!("anchors[{}]", anchor.id), &anchor.evidence)?;
        }
        for link in space.links().values() {
            require(format!("links[{}]", link.id), &link.evidence)?;
        }
        for person in space.people().values() {
            require(format!("people[{}]", person.id), &person.evidence)?;
        }
        if !draft.barrier_absences.is_empty() {
            let omitted = draft.omitted_barriers(&catalogue, &slice)?;
            for (&id, evidence) in &omitted {
                require(format!("barrier_absences[{id}]"), evidence)?;
            }
            if !omitted.is_empty() {
                barriers.to_mut().retain(|b| !omitted.contains_key(&b.id));
            }
        }
        for barrier in barriers.iter() {
            require(format!("barriers[{}]", barrier.id), &barrier.evidence)?;
        }
        let sight = spatial::sight::SightLines::new(&barriers).map_err(|why| invalid("barriers", why))?;
        Ok((
            Reconstruction {
                actor_editions,
                standing: standing.into(),
                reading,
                timeline,
                relative,
                slice,
                lineage,
                site,
                terrain,
                space,
                frames,
                door_paths,
                boarding,
                sight,
                dependencies,
            },
            roster,
        ))
    }

    fn omitted_barriers(
        &self,
        catalogue: &BTreeSet<u64>,
        slice: &WorldSlice,
    ) -> Result<BTreeMap<u64, &[u64]>, BuildError> {
        // Check the whole manual drawing before removal, including malformed
        // bounds and duplicate IDs. Layout and terrain already reserved IDs.
        let manual = spatial::sight::SightLines::new(&self.barriers).map_err(|why| invalid("barriers", why))?;
        let mut rules = BTreeMap::new();
        for rule in &self.barrier_absences {
            if rules.insert(rule.barrier, rule.evidence.as_slice()).is_some() {
                return Err(invalid(format!("barrier_absences[{}]", rule.barrier), "duplicate absence rule"));
            }
        }
        let mut omitted = BTreeMap::new();
        for (id, absent) in rules {
            let path = format!("barrier_absences[{id}]");
            let index = manual
                .barriers()
                .binary_search_by_key(&id, |b| b.id)
                .map_err(|_| invalid(&path, "expected a manual barrier"))?;
            let present = &manual.barriers()[index].evidence;
            if absent.is_empty() {
                return Err(invalid(path, "supply evidence for the absence"));
            }
            if let Some(unknown) = present.iter().chain(absent).find(|a| !catalogue.contains(a)) {
                return Err(invalid(path, format!("unknown assertion {unknown}")));
            }
            let selected = |ids: &[u64]| ids.iter().all(|&a| slice.contains(a));
            match (selected(present), selected(absent)) {
                (true, false) => {}
                (false, true) => {
                    omitted.insert(id, absent);
                }
                (false, false) => return Err(invalid(path, "no evidence covering presence or absence")),
                (true, true) => return Err(invalid(path, "conflicting evidence for presence and absence")),
            }
        }
        Ok(omitted)
    }

    fn check_layout(&self, layout: &spatial::rooms::Layout, catalogue: &BTreeSet<u64>) -> Result<(), BuildError> {
        // Check reserved namespaces before filtering by the selected period.
        // Switching periods must never redirect a reference to another feature.
        let rooms: BTreeSet<_> = layout.rooms.iter().map(|r| r.id).collect();
        let walls: BTreeSet<_> =
            layout.rooms.iter().flat_map(|r| r.walls).chain(layout.doors.iter().flat_map(|d| d.fragments)).collect();
        let links: BTreeSet<_> = layout.doors.iter().flat_map(|d| d.links).collect();
        if self.space.anchors.iter().any(|a| rooms.contains(&a.id))
            || self.space.links.iter().any(|l| links.contains(&l.id))
            || self.barriers.iter().any(|b| walls.contains(&b.id))
        {
            return Err(invalid("layout", "a manual element reuses a reserved construction ID"));
        }
        if self.motion.iter().flat_map(|t| &t.anchors).any(|a| rooms.contains(a)) {
            return Err(invalid("motion", "room anchors must stay fixed with their walls"));
        }
        if self.space.links.iter().any(|l| rooms.contains(&l.from) && rooms.contains(&l.to)) {
            return Err(invalid("layout", "internal room links must be generated from doorways"));
        }
        for id in layout.rooms.iter().flat_map(|r| &r.evidence).chain(layout.doors.iter().flat_map(|d| &d.evidence)) {
            if !catalogue.contains(id) {
                return Err(invalid("layout", format!("unknown assertion {id}")));
            }
        }
        Ok(())
    }
}
