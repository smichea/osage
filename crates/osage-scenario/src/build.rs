// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::{reconstruction::record_support, *};
use history::{Diagnostic, Gap, WorldSlice};
use minds::{Agenda, Mind};
use mission::{Emitter, Mission};
use spatial::{Space, frames::Frames};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum BuildError {
    Invalid { path: String, reason: String },
    Unresolved(Vec<String>),
    History(Vec<Diagnostic>),
    Gaps(Vec<Gap>),
    Place(history::place::Error),
    Space(spatial::BuildError),
    Mission(String),
}

impl fmt::Display for BuildError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid { path, reason } => write!(f, "{path}: {reason}"),
            Self::Unresolved(questions) => write!(f, "brief: {}", questions.join(" / ")),
            Self::History(errors) => {
                write!(f, "history: {}", errors.iter().map(ToString::to_string).collect::<Vec<_>>().join(" / "))
            }
            Self::Gaps(keys) => write!(f, "history.required: missing {keys:?}"),
            Self::Place(error) => write!(f, "sites: {error}"),
            Self::Space(error) => write!(f, "space: {error}"),
            Self::Mission(reason) => write!(f, "objectives: {reason}"),
        }
    }
}

impl std::error::Error for BuildError {}

pub(super) fn invalid(path: impl Into<String>, reason: impl Into<String>) -> BuildError {
    BuildError::Invalid { path: path.into(), reason: reason.into() }
}

impl Brief {
    pub(super) fn check_readings(&self) -> Result<(), BuildError> {
        if self.intent.trim().is_empty() || self.readings.is_empty() {
            return Err(invalid("brief", "supply an intent and at least one reading"));
        }
        let mut ids = BTreeSet::new();
        for r in &self.readings {
            if !ids.insert(r.id) || [&r.label, &r.place, &r.period].iter().any(|s| s.trim().is_empty()) {
                return Err(invalid("brief.readings", format!("duplicate or incomplete reading {}", r.id)));
            }
        }
        Ok(())
    }

    pub fn candidate(&self, id: u64) -> Result<&Reading, BuildError> {
        self.check_readings()?;
        let selected = self
            .readings
            .iter()
            .find(|r| r.id == id)
            .ok_or_else(|| invalid("brief.choice", format!("unknown reading {}", id)))?;
        if !selected.questions.is_empty() {
            return Err(BuildError::Unresolved(selected.questions.clone()));
        }
        Ok(selected)
    }

    /// Return the author's interpretation or the questions blocking selection.
    pub fn resolve(&self) -> Result<&Reading, BuildError> {
        let Some(choice) = &self.choice else {
            return Err(BuildError::Unresolved(
                self.readings.iter().map(|r| format!("{} · {} · {} · {}", r.id, r.label, r.place, r.period)).collect(),
            ));
        };
        if choice.rationale.trim().is_empty() {
            return Err(invalid("brief.choice", "explain the selected interpretation"));
        }
        self.candidate(choice.selected)
    }
}

/// One complete event signature admitted by a world's rules.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct Producer {
    pub actor: u64,
    pub verb: u64,
    pub recipient: Option<u64>,
    pub object: Option<u64>,
}

type EmissionWindows = BTreeMap<Producer, std::ops::Range<u64>>;

/// Common immutable contract. World adapters supply different state and actions.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Program {
    pub(crate) sources: Option<library::Sources>,
    producers: std::sync::Arc<EmissionWindows>,
    intent: String,
    pub(crate) revision: String,
    pub(crate) reading: Reading,
    pub(crate) actor_editions: BTreeMap<u64, SelectedActor>,
    pub(crate) timeline: Option<Timeline>,
    pub(crate) relative: Option<relative::Resolved>,
    pub(crate) rationale: String,
    pub(crate) ticks_per_second: u32,
    pub(crate) duration: u64,
    pub(crate) slice: WorldSlice,
    pub(crate) lineage: history::lineage::Lineage,
    pub(crate) site: Option<history::place::Site>,
    pub(crate) terrain: Option<spatial::terrain::Patch>,
    pub(crate) space: std::sync::Arc<Space>,
    pub(crate) frames: Frames,
    pub(crate) door_paths: BTreeMap<u64, spatial::rooms::DoorPath>,
    pub(crate) standing: std::sync::Arc<spatial::rooms::standing::Standing>,
    pub(crate) boarding: BTreeMap<u64, BoardingCheck>,
    pub(crate) sight: spatial::sight::SightLines,
    pub(crate) objects: BTreeMap<u64, Object>,
    pub(crate) mission: Mission,
    pub(crate) objectives: BTreeMap<u64, Objective>,
    // Preserve the authority for derived facts even when the admitted
    // run-time representation no longer needs it.
    pub(crate) dependencies: BTreeMap<String, Vec<u64>>,
}

impl Program {
    /// Approved person records for the author, including explicit absences.
    pub fn actor_editions(&self) -> &BTreeMap<u64, SelectedActor> {
        &self.actor_editions
    }

    pub fn sources(&self) -> Option<&library::Sources> {
        self.sources.as_ref()
    }

    pub fn intent(&self) -> &str {
        &self.intent
    }
    pub fn revision(&self) -> &str {
        &self.revision
    }
    pub fn reading(&self) -> &Reading {
        &self.reading
    }
    pub fn relative(&self) -> Option<&relative::Resolved> {
        self.relative.as_ref()
    }
    pub fn timeline(&self) -> Option<&Timeline> {
        self.timeline.as_ref()
    }
    pub fn ticks_per_second(&self) -> u32 {
        self.ticks_per_second
    }
    pub fn duration(&self) -> u64 {
        self.duration
    }
    pub fn slice(&self) -> &WorldSlice {
        &self.slice
    }
    pub fn lineage(&self) -> &history::lineage::Lineage {
        &self.lineage
    }
    pub fn space(&self) -> &Space {
        &self.space
    }
    /// One empty calendar per run. A custom authority chooses admission order.
    pub fn traffic(&self) -> Option<spatial::traffic::Traffic> {
        (!self.space.passages().is_empty() || self.standing.separates_travellers())
            .then(|| spatial::traffic::Traffic::with_standing(self.space.clone(), &self.standing))
    }
    pub fn boarding(&self) -> &BTreeMap<u64, BoardingCheck> {
        &self.boarding
    }
    pub fn frames(&self) -> &Frames {
        &self.frames
    }
    /// Private author geometry for reserved places and aisle crossings.
    pub fn standing(&self) -> &spatial::rooms::standing::Standing {
        &self.standing
    }
    /// Anchor geometry for door links. Reserved standing courses take precedence.
    pub fn door_paths(&self) -> &BTreeMap<u64, spatial::rooms::DoorPath> {
        &self.door_paths
    }
    pub fn dependencies(&self) -> &BTreeMap<String, Vec<u64>> {
        &self.dependencies
    }

    pub fn objects(&self) -> &BTreeMap<u64, Object> {
        &self.objects
    }
    pub fn sight(&self) -> &spatial::sight::SightLines {
        &self.sight
    }
    pub fn progress(&self) -> ProgramProgress {
        ProgramProgress { inner: self.mission.progress(), producers: self.producers.clone() }
    }

    /// Audit output for the author. Contains private assumptions.
    pub fn report(&self) -> String {
        let mut lines = vec![
            format!("{} · {}", self.revision, self.reading.label),
            format!("Author labels · {} · {}", self.reading.place, self.reading.period),
            reconstruction::resolved_context(
                &self.slice,
                self.site(),
                self.timeline(),
                self.relative(),
                &self.actor_editions,
            ),
            self.intent.clone(),
            format!("Chosen because {}", self.rationale),
            format!("Catalogue {} · {} ticks at {} Hz", self.slice.revision, self.duration, self.ticks_per_second),
        ];
        if let Some(sources) = self.sources() {
            let s = &sources.selection;
            lines.push(format!(
                "Library {} · setting {} @ {} · population {} @ {} · mission {} @ {}",
                sources.contract.namespace,
                s.setting.name,
                s.setting.revision,
                s.population.name,
                s.population.revision,
                s.mission.name,
                s.mission.revision
            ));
        }
        if let Some(site) = self.site() {
            lines.push(site.report());
        }
        if let Some(patch) = self.terrain() {
            lines.push(patch.report());
        }
        lines.extend(self.frames.tracks().values().map(spatial::frames::Track::report));
        lines.extend(reconstruction::door_reports(&self.space, &self.door_paths, &self.standing));
        lines.extend(reconstruction::passage_reports(&self.space));
        lines.extend(self.boarding.values().map(|b| b.report(&self.space)));
        for (id, a) in &self.slice.selected {
            let source = a
                .source
                .as_ref()
                .map(|s| format!("{} @ {} ({})", s.locator, s.revision, s.rights))
                .unwrap_or_else(|| "author".to_string());
            lines.push(format!(
                "#{id} {:?} · {}.{} = {} · {source} · {}",
                a.status,
                a.subject,
                a.property,
                a.value,
                a.rationale.as_deref().unwrap_or("direct support")
            ));
            if let Some(choice) = self.slice.choices.get(id) {
                lines.push(format!("  Chosen over {:?} because {}", self.slice.alternatives[id], choice.rationale));
            }
            if self.lineage.complete(*id) || self.lineage.requires(*id).is_some_and(|p| !p.is_empty()) {
                lines.push(format!(
                    "  Documentary families {:?} · complete {} · corroboration checked {}",
                    self.lineage.roots(*id).unwrap(),
                    self.lineage.complete(*id),
                    self.lineage.corroborated(*id)
                ));
            }
        }
        for (entity, ids) in &self.dependencies {
            lines.push(format!("{entity} uses {ids:?}"));
        }
        for (entity, ids) in self.space.excluded() {
            lines.push(format!("Excluded {entity:?} for inactive assertions {ids:?}"));
        }
        for (&actor, slot) in self.space.assigned() {
            lines.push(format!("Placed actor {actor} at {} using slot {slot}", self.space.people()[&actor].at));
        }
        for (trip, route) in self.space.witnesses() {
            lines.push(format!("{trip:?} via {:?} arrives at {}", route.crossings, route.arrival));
        }
        lines.join("\n")
    }
}

/// A mission cursor pinned to the signatures and actor windows of its program.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProgramProgress {
    producers: std::sync::Arc<EmissionWindows>,
    inner: mission::Progress,
}

impl ProgramProgress {
    pub fn advance(&mut self, events: &[mission::Event], now: u64) -> Result<Vec<mission::Outcome>, String> {
        check_producers(&self.producers, events)?;
        self.inner.advance(events, now)
    }
}

impl Program {
    /// A custom authority supplies its complete accepted prefix through now.
    pub fn diagnose(&self, objective: u64, events: &[mission::Event], now: u64) -> Result<mission::Diagnosis, String> {
        if now > self.duration {
            return Err("diagnosis outside the program duration".into());
        }
        check_producers(&self.producers, events)?;
        self.mission.diagnose(objective, events, now)
    }
}

fn check_producers(producers: &EmissionWindows, events: &[mission::Event]) -> Result<(), String> {
    let mut absent = None;
    for e in events {
        let signature = Producer { actor: e.actor, verb: e.verb, recipient: e.recipient, object: e.object };
        let Some(window) = producers.get(&signature) else {
            return Err(format!("undeclared signature for event {}", e.id));
        };
        // Keep undeclared signatures first across the entire batch.
        if absent.is_none() && !window.contains(&e.tick) {
            absent = Some(e);
        }
    }
    if let Some(e) = absent {
        return Err(format!("event {}: actor {} absent at tick {}", e.id, e.actor, e.tick));
    }
    Ok(())
}

/// The reference world adds private role policies and arbitration to a program.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Package {
    pub(crate) binding: [u8; 32],
    pub(crate) program: Program,
    pub(crate) vocabulary: minds::language::Book,
    pub(crate) opening: Option<population::Prior>,
    pub(crate) looks: BTreeMap<(u64, u64), Look>,
    pub(crate) searches: BTreeMap<u64, Vec<authority::search::Window>>,
    pub(crate) memories: BTreeMap<u64, Memory>,
    pub(crate) cast: BTreeMap<u64, Member>,
    pub(crate) corroboration: BTreeMap<u64, minds::Corroboration>,
    pub(crate) signals: BTreeMap<(u64, u64), Signal>,
    pub(crate) checks: authority::assessment::Checks,
    pub(crate) inquiries: authority::inquiry::Calendar,
    pub(crate) consultations: authority::inquiry::Consultations,
    pub(crate) agreements: BTreeMap<(u64, u64, u64), Agreement>,
    pub(crate) people: Residents,
    pub(crate) schedule: BTreeMap<u64, Vec<u64>>,
    pub(crate) goal_deadlines: BTreeMap<u64, Vec<(u64, u64)>>,
    pub(crate) goal_reviews: BTreeMap<u64, Vec<(u64, u64)>>,
    pub(crate) has_outcome_memories: bool,
}

impl Package {
    pub fn program(&self) -> &Program {
        &self.program
    }
    pub fn intent(&self) -> &str {
        self.program.intent()
    }
    pub fn revision(&self) -> &str {
        self.program.revision()
    }
    pub fn reading(&self) -> &Reading {
        self.program.reading()
    }
    pub fn ticks_per_second(&self) -> u32 {
        self.program.ticks_per_second()
    }
    pub fn duration(&self) -> u64 {
        self.program.duration()
    }
    pub fn slice(&self) -> &WorldSlice {
        self.program.slice()
    }
    pub fn space(&self) -> &Space {
        self.program.space()
    }
    pub fn frames(&self) -> &Frames {
        self.program.frames()
    }
    pub fn dependencies(&self) -> &BTreeMap<String, Vec<u64>> {
        self.program.dependencies()
    }
    pub fn role(&self, actor: u64) -> Option<&str> {
        self.cast.get(&actor).map(|p| p.role.as_str())
    }
    pub fn playable(&self, actor: u64, tick: u64) -> bool {
        self.cast.get(&actor).is_some_and(|member| member.playable) && self.space().people()[&actor].present(tick)
    }

    pub fn report(&self) -> String {
        let mut lines = vec![self.program.report()];
        for (actor, role) in &self.cast {
            let person = &self.space().people()[actor];
            lines.push(format!(
                "Role {actor} · {} · anchor {} · present [{}, {})",
                role.role, person.at, person.enters, person.leaves
            ));
            if let Some(memory) = &role.travel_memory {
                lines.push(format!(
                    "Role {actor} · estimate travel from the last {} completed journeys",
                    memory.journeys
                ));
            }
        }
        for (&id, event) in self.opening.iter().flat_map(|prior| &prior.events) {
            let outcome = event.outcome;
            let mut line = format!("Earlier event {id} · {outcome:?}");
            if let Some(word) = event.utterance {
                line.push_str(&format!(" · language {} · form {}", word.language, word.form));
                if let Some((topic, value)) = event.interpretation {
                    line.push_str(&format!(" · listener topic {topic} value {value}"));
                }
                line.push_str(&format!(" · assertions {:?}", event.assertions));
            }
            lines.push(line);
        }
        for (id, lesson) in self.earlier_lessons() {
            lines.push(format!(
                "Earlier lesson {id} · actor {} · language {} · form {} · sights {:?} · reading {:?}",
                lesson.actor, lesson.utterance.language, lesson.utterance.form, lesson.sights, lesson.value
            ));
        }
        lines.join("\n")
    }
}

/// Bind an approved physical reconstruction to a world's possible event types.
/// A custom world owns its own policies and the producer of these events.
/// Reference-specific fields (cast, signals, etc.) are not executed here.
pub fn link(draft: &Draft, producers: &[Producer]) -> Result<Program, BuildError> {
    let program = link_reading(draft, draft.brief.resolve()?, producers)?;
    program.standing.prepare_traffic();
    Ok(program)
}

pub(super) fn link_reading(draft: &Draft, candidate: &Reading, producers: &[Producer]) -> Result<Program, BuildError> {
    let (map, _) = draft.reconstruct(candidate)?;
    link_map(draft, candidate, producers, map)
}

fn link_map(
    draft: &Draft,
    candidate: &Reading,
    producers: &[Producer],
    map: Reconstruction,
) -> Result<Program, BuildError> {
    let Reconstruction {
        reading,
        actor_editions,
        timeline,
        relative,
        slice,
        lineage,
        site,
        terrain,
        space,
        frames,
        door_paths,
        standing,
        boarding,
        sight,
        mut dependencies,
    } = map;
    let mut require = |path, ids: &[u64]| record_support(&slice, &mut dependencies, path, ids);
    let actor = |path: &str, id| space.people().get(&id).ok_or_else(|| invalid(path, format!("unknown actor {id}")));
    let mut objects = BTreeMap::new();
    for object in &draft.objects {
        let path = format!("objects[{}]", object.id);
        require(path.clone(), &object.evidence)?;
        actor(&path, object.held_by)?;
        if objects.insert(object.id, object.clone()).is_some() {
            return Err(invalid(path, "duplicate object"));
        }
    }

    let mut windows = EmissionWindows::new();
    for p in producers {
        let person = actor("producers", p.actor)?;
        windows.insert(*p, person.enters..person.leaves);
        if let Some(id) = p.recipient {
            actor("producers", id)?;
        }
        if let Some(id) = p.object
            && !objects.contains_key(&id)
        {
            return Err(invalid("producers", format!("unknown object {id}")));
        }
    }
    let mut objectives = draft.objectives.clone();
    if let Some(timeline) = &timeline {
        timeline.apply(&mut objectives);
    }
    if let Some(relative) = &relative {
        relative.apply(&mut objectives);
    }
    for objective in &objectives {
        if !producers.iter().any(|p| objective.accepts_fields(p.verb, p.actor, p.recipient, p.object)) {
            return Err(BuildError::Mission(format!("no matching event producer for objective {}", objective.id)));
        }
    }
    let emitters: Vec<_> = producers.iter().map(|p| Emitter { actor: p.actor, verb: p.verb }).collect();
    let mission = Mission::compile(
        0,
        draft.duration,
        &objectives,
        &space.people().keys().copied().collect::<Vec<_>>(),
        &objects.keys().copied().collect::<Vec<_>>(),
        &space.anchors().keys().copied().collect::<Vec<_>>(),
        &emitters,
    )
    .map_err(BuildError::Mission)?;
    // Test each possible emitter independently. A wildcard does not fill
    // gaps between shifts. The world owns travel and recipient semantics.
    for objective in &objectives {
        if !windows.iter().any(|(p, window)| {
            window.start < objective.end
                && objective.start < window.end
                && objective.accepts_fields(p.verb, p.actor, p.recipient, p.object)
        }) {
            return Err(BuildError::Mission(format!(
                "no matching producer present during objective {} [{}, {})",
                objective.id, objective.start, objective.end
            )));
        }
    }
    Ok(Program {
        sources: None,
        producers: std::sync::Arc::new(windows),
        intent: draft.brief.intent.clone(),
        revision: draft.revision.clone(),
        reading,
        actor_editions,
        timeline,
        relative,
        rationale: draft
            .brief
            .choice
            .as_ref()
            .filter(|c| c.selected == candidate.id)
            .map(|c| c.rationale.clone())
            .unwrap_or_default(),
        ticks_per_second: draft.ticks_per_second,
        duration: draft.duration,
        slice,
        lineage,
        site,
        terrain,
        space: space.into(),
        frames,
        door_paths,
        standing,
        boarding,
        sight,
        objects,
        mission,
        objectives: objectives.into_iter().map(|o| (o.id, o)).collect(),
        dependencies,
    })
}

pub fn compile(draft: &Draft) -> Result<Package, BuildError> {
    let package = checked(draft, draft.brief.resolve()?)?;
    package.program.standing.prepare_traffic();
    Ok(package)
}

// Unselected candidates may only be consumed by the private review pass.
pub(super) fn checked(draft: &Draft, candidate: &Reading) -> Result<Package, BuildError> {
    let (map, roster) = draft.reconstruct(candidate)?;
    let mut producers = Vec::new();
    for role in roster.members() {
        let actor = role.policy.actor;
        if role.mobile {
            producers.push(Producer { actor, verb: role.policy.verb, recipient: None, object: None });
        }
        if let Some(o) = &role.offer {
            producers.push(Producer { actor, verb: o.verb, recipient: Some(o.recipient), object: Some(o.object) });
        }
    }
    for rule in &draft.agreements {
        producers.push(Producer {
            actor: rule.recipient,
            verb: rule.verb,
            recipient: Some(rule.from),
            object: Some(rule.object),
        });
    }
    let mut program = link_map(draft, candidate, &producers, map)?;
    let mut require = |path, ids: &[u64]| record_support(&program.slice, &mut program.dependencies, path, ids);
    let space = &program.space;
    let actor = |path: &str, id| space.people().get(&id).ok_or_else(|| invalid(path, format!("unknown actor {id}")));
    let mut cast = BTreeMap::new();
    let mut people = BTreeMap::new();
    let mut schedule = BTreeMap::<u64, Vec<u64>>::new();
    let mut goal_deadlines = BTreeMap::<u64, Vec<(u64, u64)>>::new();
    let mut goal_reviews = BTreeMap::<u64, Vec<(u64, u64)>>::new();

    let mut recipients = BTreeMap::new();
    let languages: BTreeSet<_> = roster.vocabulary.iter().map(|row| row.language).collect();
    for member in roster.members() {
        let id = member.policy.actor;
        let path = format!("cast[{id}]");
        let body = actor(&path, id)?;
        require(path.clone(), &member.evidence)?;
        if member.role.trim().is_empty() || cast.insert(id, member.clone()).is_some() {
            return Err(invalid(path, "duplicate actor or missing role"));
        }
        for &source in &member.policy.trusted {
            actor(&path, source)?;
        }
        if let Some(memory) = &member.travel_memory {
            if !member.mobile || member.goals.is_empty() {
                return Err(invalid(path, "travel_memory requires a mobile actor with personal goals"));
            }
            require(format!("{path}.travel_memory"), &memory.evidence)?;
        }
        if let Some(policy) = &member.reconsider_wait {
            if !member.mobile {
                return Err(invalid(path, "reconsideration requires a mobile actor"));
            }
            require(format!("{path}.reconsider_wait"), &policy.evidence)?;
        }
        if !member.mobile && (!member.goals.is_empty() || member.offer.is_some() || member.playable) {
            return Err(invalid(path, "travel plans, offers and player orders require a mobile actor"));
        }
        if let Some(offer) = &member.offer {
            actor(&path, offer.recipient)?;
            if let Some(goal) = offer.goal
                && !member.goals.iter().any(|g| g.id == goal)
            {
                return Err(invalid(path, "an offer requires the sender's named goal"));
            }
            if let Some(policy) = &offer.wait_for_recipient {
                let key = format!("{path}.offer.wait_for_recipient");
                if offer.goal.is_none() {
                    return Err(invalid(key, "waiting for a recipient requires a handover goal"));
                }
                require(key, &policy.evidence)?;
            }
            if !program.objects.contains_key(&offer.object) || offer.recipient == id || offer.verb == member.policy.verb
            {
                return Err(invalid(path, "offer needs an object, another person and a distinct verb"));
            }
        }
        for goal in &member.goals {
            require(format!("{path}.goals[{}]", goal.id), &goal.evidence)?;
            if goal.opens < body.enters || goal.before > body.leaves {
                return Err(invalid(path, "goal extends outside the actor's presence"));
            }
            if goal.targets.iter().any(|row| !space.anchors().contains_key(&row.target)) {
                return Err(invalid(path, format!("goal {} refers to an unavailable anchor", goal.id)));
            }
        }
        for condition in &member.contingencies {
            require(format!("{path}.contingencies[{}]", condition.goal), &condition.evidence)?;
        }
        let mut tracked = BTreeSet::new();
        for rule in &member.outcome_memories {
            let key = format!("{path}.outcome_memories[{}]", rule.id);
            require(key.clone(), &rule.evidence)?;
            if !member.policy.trusted.contains(&id) {
                return Err(invalid(key, "personal feedback requires trust in one's own perception"));
            }
            if recipients.insert(rule.id, id).is_some() {
                return Err(invalid(key, "duplicate observation ID"));
            }
            if !tracked.insert(rule.goal) {
                return Err(invalid(key, "duplicate memory for one personal goal"));
            }
        }
        let agenda = if member.goals.is_empty() && member.contingencies.is_empty() && tracked.is_empty() {
            None
        } else {
            let agenda = Agenda::with_tracked_goals(&member.goals, &member.contingencies, tracked)
                .map_err(|why| invalid(&path, why))?;
            for goal in &member.goals {
                let late = goal.before.checked_sub(goal.estimated_ticks);
                if agenda.tracks(goal.id) {
                    goal_deadlines.entry(goal.before - 1).or_default().push((id, goal.id));
                    // A dormant branch cannot wake an unrelated obligation.
                    for tick in std::iter::once(goal.opens).chain(late.filter(|t| *t > goal.opens)) {
                        goal_reviews.entry(tick).or_default().push((id, goal.id));
                    }
                } else {
                    schedule.entry(goal.opens).or_default().push(id);
                    if let Some(tick) = late {
                        schedule.entry(tick).or_default().push(id);
                    }
                }
            }
            Some(agenda)
        };
        for rule in &member.learning {
            let path = format!("cast[{id}].learning[{}]", rule.language);
            require(path.clone(), &rule.evidence)?;
            if !languages.contains(&rule.language)
                && !roster.earlier.iter().flat_map(|p| &p.vocabulary).any(|e| e.language == rule.language)
            {
                return Err(invalid(path, "missing language in the population's vocabulary"));
            }
        }
        let mind = Mind::new(member.policy.clone())
            .with_learning(&member.learning)
            .map_err(|why| invalid(format!("cast[{id}].learning"), why))?;
        people.insert(id, Resident::new(body.at, mind, agenda));
    }
    for id in space.people().keys() {
        if !cast.contains_key(id) {
            return Err(invalid("cast", format!("no role for person {id}")));
        }
    }

    for (index, row) in roster.vocabulary.iter().enumerate() {
        let path = format!("vocabulary[{index}]");
        actor(&path, row.actor)?;
        require(path, &row.evidence)?;
    }
    let vocabulary = minds::language::Book::new(&roster.vocabulary).map_err(|why| invalid("vocabulary", why))?;
    let opening = population::prepare(&roster, &vocabulary, &mut people, &mut schedule, &mut recipients, &mut require)?;
    let mut looks = BTreeMap::new();
    for look in &draft.looks {
        let path = format!("looks[{}]", look.id);
        require(path.clone(), &look.evidence)?;
        actor(&path, look.actor)?;
        if let Some(subject) = look.subject {
            actor(&path, subject)?;
            if subject == look.actor {
                return Err(invalid(path, "a person sighting requires another actor"));
            }
        }
        if recipients.insert(look.id, look.actor).is_some() {
            return Err(invalid(path, "duplicate observation ID"));
        }
        if !space.anchors().contains_key(&look.target) || look.tick >= draft.duration {
            return Err(invalid(path, "sight needs an active target and a tick in this run"));
        }
        if !cast[&look.actor].policy.trusted.contains(&look.actor) {
            return Err(invalid(path, "the observer's policy must admit direct perception"));
        }
        if let Some(search) = look.search {
            if search.before <= look.tick || search.before > draft.duration {
                return Err(invalid(path, "search requires a nonempty window within the run"));
            }
            if let Some(id) = search.goal
                && !cast[&look.actor].goals.iter().any(|g| g.id == id && g.topic == look.topic)
            {
                return Err(invalid(path, "search needs this observer's goal on the same topic"));
            }
        }
        let mut compiled = look.clone();
        if let Some(relative) = &program.relative {
            relative.restrict(&mut compiled);
        }
        looks.insert((compiled.tick, compiled.id), compiled);
    }
    let mut memories = BTreeMap::new();
    for memory in roster.memories() {
        let o = &memory.observation;
        let path = format!("memories[{}]", o.id);
        require(path.clone(), &memory.evidence)?;
        actor(&path, o.source)?;
        actor(&path, o.recipient)?;
        if recipients.insert(o.id, o.recipient).is_some() {
            return Err(invalid(path, "duplicate observation ID"));
        }
        let person = people.get_mut(&o.recipient).unwrap();
        if let Some(tick) = o.expires {
            schedule.entry(tick).or_default().push(o.recipient);
        }
        let accepted = person.mind.observe(o, 0).map_err(|why| invalid(&path, why.to_string()))?;
        if !accepted {
            return Err(invalid(path, "initial evidence is not trusted by the named role"));
        }
        memories.insert(o.id, memory.clone());
    }
    let mut signals = BTreeMap::new();
    let mut inquiries = authority::inquiry::Calendar::new();
    let mut cited = BTreeSet::new();
    let mut translations = BTreeMap::new();
    for signal in &draft.signals {
        let path = format!("signals[{}]", signal.id);
        require(path.clone(), &signal.evidence)?;
        if let Some(rule) = &signal.citation {
            let path = format!("{path}.citation");
            require(path.clone(), &rule.evidence)?;
            let mut origins = BTreeSet::new();
            if rule.names.is_empty() || rule.names.iter().any(|name| !origins.insert(name.origin)) {
                return Err(invalid(path, "give a nonempty preference list with each origin named once"));
            }
            // The same disclosed origin may recur in a later message.
            // One speaker cannot turn that origin into two corroborating
            // names for this listener simply by choosing another channel.
            for name in &rule.names {
                let key = (signal.source, signal.recipient, name.origin);
                if translations.insert(key, name.cited_as).is_some_and(|prior| prior != name.cited_as) {
                    return Err(invalid(path, "inconsistent listener names for the same cited origin"));
                }
            }
            cited.insert(signal.id);
        }
        if let Some(rule) = &signal.confirmation {
            let path = format!("{path}.confirmation");
            require(path.clone(), &rule.evidence)?;
            if rule.minimum == 0 {
                return Err(invalid(path, "a report needs a positive minimum of stated origins"));
            }
            if !rule.consult.is_empty() && signal.inquiry.is_none() {
                return Err(invalid(path, "consultation needs a question addressed to this speaker"));
            }
        }
        if let Some(rule) = &signal.alternative {
            let path = format!("{path}.alternative");
            require(path.clone(), &rule.evidence)?;
            if rule.believed == rule.said {
                return Err(invalid(path, "an alternative must differ from the speaker's belief"));
            }
            if rule.motive.is_some_and(|m| m.topic == signal.topic) {
                return Err(invalid(path, "a motive requires a separate private topic"));
            }
        }
        if signal.language.is_some_and(|id| !languages.contains(&id)) {
            return Err(invalid(path, "missing language in the population's vocabulary"));
        }
        if signal.source == signal.recipient {
            return Err(invalid(path, "communication requires two distinct roles"));
        }
        actor(&path, signal.source)?;
        actor(&path, signal.recipient)?;
        if recipients.insert(signal.id, signal.recipient).is_some() {
            return Err(invalid(path, "duplicate observation ID"));
        }
        if signal.delay == 0 || signal.last_delivery().is_none_or(|t| t >= draft.duration) {
            return Err(invalid(
                path,
                "give a nonempty dispatch window and a positive delay with every delivery before the end",
            ));
        }
        if let Some(q) = &signal.inquiry {
            let path = format!("{path}.inquiry");
            require(path.clone(), &q.evidence)?;
            if let Medium::Directed { from, to } = q.medium
                && (!space.anchors().contains_key(&from) || !space.anchors().contains_key(&to))
            {
                return Err(invalid(path, "question channel endpoint is missing"));
            }
            authority::inquiry::schedule(signal, q, &cast[&signal.recipient], &mut inquiries, &path)?;
        }
        if let Medium::Directed { from, to } = signal.medium
            && (!space.anchors().contains_key(&from) || !space.anchors().contains_key(&to))
        {
            return Err(invalid(path, "channel endpoint is missing"));
        }
        signals.insert((signal.dispatch, signal.id), signal.clone());
    }

    let consultations = authority::inquiry::consultations(&signals, &mut inquiries)?;
    revisions::validate(&draft.signals, &people, &vocabulary)?;
    let checks = authority::assessment::schedule(draft, &cast, &mut require)?;
    let mut corroboration = BTreeMap::new();
    for (&actor, member) in &cast {
        if member.requirements.is_empty() && member.attributions.is_empty() {
            continue;
        }
        let path = format!("cast[{actor}].corroboration");
        for a in &member.attributions {
            if cited.contains(&a.observation) {
                return Err(invalid(path, format!("observation {} has both fixed and live origins", a.observation)));
            }
            if recipients.get(&a.observation) != Some(&actor) {
                return Err(invalid(path, format!("observation {} does not belong to this listener", a.observation)));
            }
        }
        let rule = minds::Corroboration::new(&member.goals, &member.requirements, &member.attributions)
            .map_err(|why| invalid(&path, why))?;
        corroboration.insert(actor, rule);
    }
    let mut agreements = BTreeMap::new();
    for rule in &draft.agreements {
        let key = (rule.recipient, rule.from, rule.object);
        let path = format!("agreements[{key:?}]");
        require(path.clone(), &rule.evidence)?;
        let receiver = actor(&path, rule.recipient)?;
        actor(&path, rule.from)?;
        if rule.start < receiver.enters || rule.start >= rule.end || rule.end > receiver.leaves {
            return Err(invalid(path, "invalid acceptance window"));
        }
        if !cast[&rule.from].offer.as_ref().is_some_and(|o| o.object == rule.object && o.recipient == rule.recipient) {
            return Err(invalid(path, "no corresponding offer"));
        }
        if cast[&rule.recipient]
            .offer
            .as_ref()
            .is_some_and(|o| o.recipient == rule.from && o.object == rule.object && o.verb == rule.verb)
        {
            return Err(invalid(path, "a return offer and acceptance require distinct verbs"));
        }
        if agreements.insert(key, rule.clone()).is_some() {
            return Err(invalid(path, "duplicate acceptance rule"));
        }
    }
    for actors in schedule.values_mut() {
        actors.sort_unstable();
        actors.dedup();
    }
    for due in goal_deadlines.values_mut().chain(goal_reviews.values_mut()) {
        due.sort_unstable();
    }
    let people = Residents::new(people);
    let binding = archive::binding(draft, &program)?;
    Ok(Package {
        binding,
        program,
        vocabulary,
        opening,
        searches: authority::search::group(&looks),
        looks,
        memories,
        cast,
        corroboration,
        checks,
        inquiries,
        consultations,
        signals,
        agreements,
        people,
        schedule,
        goal_deadlines,
        goal_reviews,
        has_outcome_memories: roster.members().any(|m| !m.outcome_memories.is_empty()),
    })
}
