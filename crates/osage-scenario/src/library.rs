// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Local, versioned authoring inputs. Resolving a reading never looks
//! up a file, changes the catalogue or substitutes an available edition.

use super::{
    build::invalid,
    spatial::placement::{Placement, Role, Slot},
    *,
};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex, Weak};

mod cohorts;
mod extraction;
pub use cohorts::{Cohort, Disclosures};
pub use extraction::ProductKeys;

/// One ID namespace across places, claims, actors, verbs and other
/// typed domains. All durations in these products use the same clock.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Contract {
    pub namespace: String,
    pub ticks_per_second: u32,
    pub duration: u64,
}

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Key {
    pub name: String,
    pub revision: u64,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Edition<T> {
    pub key: Key,
    pub contract: Contract,
    pub data: T,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Setting {
    pub history: History,
    #[serde(default)]
    pub lineage: Vec<history::lineage::Record>,
    #[serde(default)]
    pub sites: Vec<history::place::Site>,
    pub frame: String,
    pub layout: Option<spatial::rooms::Layout>,
    pub terrain: Option<spatial::terrain::Patch>,
    #[serde(default)]
    pub anchors: Vec<spatial::Anchor>,
    #[serde(default)]
    pub links: Vec<spatial::Link>,
    #[serde(default)]
    pub slots: Vec<Slot>,
    #[serde(default)]
    pub barriers: Vec<spatial::sight::Barrier>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub barrier_absences: Vec<BarrierAbsence>,
    #[serde(default)]
    pub motion: Vec<spatial::frames::Track>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub motion_alternatives: Vec<MotionAlternative>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub boarding: Vec<Boarding>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct Population {
    pub people: Vec<spatial::Person>,
    pub roles: Vec<Role>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub cohorts: Vec<Cohort>,
    pub cast: Vec<Member>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub actor_editions: Vec<ActorEdition>,
    pub vocabulary: Vec<minds::language::Entry>,
    pub objects: Vec<Object>,
    pub memories: Vec<Memory>,
    pub backstory: Option<Backstory>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct MissionPlan {
    pub required: Vec<spatial::Trip>,
    pub looks: Vec<Look>,
    pub signals: Vec<Signal>,
    pub agreements: Vec<Agreement>,
    pub objectives: Vec<Objective>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    pub reading: u64,
    pub setting: Key,
    pub population: Key,
    pub mission: Key,
}

/// The library contains products, while this request belongs to one author.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Recipe {
    #[serde(rename = "SPDX-FileCopyrightText")]
    pub copyright: Option<String>,
    #[serde(rename = "SPDX-License-Identifier")]
    pub licence: Option<String>,
    pub version: u32,
    pub revision: String,
    pub brief: Brief,
    pub selections: Vec<Selection>,
    /// An author's requested window is separate from the source's dates.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requested_date: Option<questions::DateConstraint>,
    /// Alternative interpretations of the named places and episodes.
    #[serde(default, skip_serializing_if = "questions::SubjectRequest::is_empty")]
    pub requested_subjects: questions::SubjectRequest,
    /// Generated recipes bind every accepted row to the reviewed inputs.
    /// A hand-authored recipe has no prior review to compare against.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewed: Option<BTreeMap<u64, Reviewed>>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Reviewed {
    setting: String,
    participants_and_task: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Catalogue {
    #[serde(rename = "SPDX-FileCopyrightText")]
    pub copyright: Option<String>,
    #[serde(rename = "SPDX-License-Identifier")]
    pub licence: Option<String>,
    pub version: u32,
    pub settings: Vec<Edition<Setting>>,
    pub populations: Vec<Edition<Population>>,
    pub missions: Vec<Edition<MissionPlan>>,
}

/// Trace of the resolved components. The program also holds the actual
/// compiled products. Names and version labels alone never prove equality.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Sources {
    pub contract: Contract,
    pub selection: Selection,
}

type Index<T> = BTreeMap<Key, Edition<T>>;

#[derive(Clone, Debug)]
pub struct Library {
    settings: Index<Setting>,
    populations: Index<Population>,
    missions: Index<MissionPlan>,
    // At most the most recent selected plan. Retain no population
    // or conflict table after its last owner releases it.
    last_standing: Arc<Mutex<Weak<spatial::rooms::standing::Standing>>>,
}

impl<T> Edition<T> {
    fn check(&self, path: &str) -> Result<(), BuildError> {
        let c = &self.contract;
        if self.key.name.trim().is_empty()
            || c.namespace.trim().is_empty()
            || c.ticks_per_second == 0
            || c.duration == 0
        {
            return Err(invalid(path, format!("invalid name or contract for {:?}", self.key)));
        }
        Ok(())
    }
}

fn index<T>(path: &str, entries: Vec<Edition<T>>) -> Result<Index<T>, BuildError> {
    let mut result = BTreeMap::new();
    for entry in entries {
        entry.check(path)?;
        let key = entry.key.clone();
        if result.insert(key.clone(), entry).is_some() {
            return Err(invalid(path, format!("duplicate edition {key:?}")));
        }
    }
    Ok(result)
}

fn get<'a, T>(index: &'a Index<T>, path: &str, key: &Key) -> Result<&'a Edition<T>, BuildError> {
    index.get(key).ok_or_else(|| invalid(path, format!("no edition {key:?}")))
}

impl Recipe {
    pub(super) fn with_choice(&self, id: u64, rationale: &str) -> Result<Self, BuildError> {
        let mut recipe = self.clone();
        recipe.brief.choice = Some(history::Choice { selected: id, rationale: rationale.into() });
        recipe.brief.resolve()?;
        Ok(recipe)
    }

    fn review_at(&self, id: u64) -> Result<Option<&Reviewed>, BuildError> {
        self.reviewed
            .as_ref()
            .map(|pins| pins.get(&id).ok_or_else(|| invalid("review", format!("missing review for reading {id}"))))
            .transpose()
    }

    fn setting_key(&self, reading: &Reading, place: &Edition<Setting>) -> Result<String, BuildError> {
        let inputs = (&self.copyright, &self.licence, self.version, &self.revision, &self.brief.intent, reading, place);
        // Preserve both previous bindings when no qualifier was matched.
        if !self.requested_subjects.is_empty() {
            return archive::review_key(&(inputs, self.requested_date, &self.requested_subjects));
        }
        match self.requested_date {
            Some(request) => archive::review_key(&(inputs, request)),
            None => archive::review_key(&inputs),
        }
    }

    fn check_request(&self, reading: &Reading, history: &History) -> Result<(), BuildError> {
        if let Some(request) = self.requested_date {
            request.check(history.calendar, reading.id, reading.when.unwrap_or(history.date))?;
        }
        self.requested_subjects.explain(reading)?;
        Ok(())
    }

    fn select(&self, id: u64) -> Result<&Selection, BuildError> {
        let readings: BTreeSet<_> = self.brief.readings.iter().map(|r| r.id).collect();
        let mut seen = BTreeSet::new();
        for row in &self.selections {
            if !readings.contains(&row.reading) || !seen.insert(row.reading) {
                return Err(invalid("selections", format!("duplicate or unknown reading {}", row.reading)));
            }
        }
        self.selections
            .iter()
            .find(|row| row.reading == id)
            .ok_or_else(|| invalid("selections", format!("missing products for reading {id}")))
    }
}

impl Library {
    pub fn new(catalogue: Catalogue) -> Result<Self, BuildError> {
        if catalogue.version != 1 {
            return Err(invalid("catalogue.version", "use library format 1"));
        }
        Ok(Self {
            settings: index("settings", catalogue.settings)?,
            populations: index("populations", catalogue.populations)?,
            missions: index("missions", catalogue.missions)?,
            last_standing: Default::default(),
        })
    }

    pub(super) fn reviewed_inputs(&self, recipe: &Recipe, reading: &Reading) -> Result<Reviewed, BuildError> {
        let row = recipe.select(reading.id)?;
        let place = get(&self.settings, "setting", &row.setting)?;
        let people = get(&self.populations, "population", &row.population)?;
        let plan = get(&self.missions, "mission", &row.mission)?;
        Ok(Reviewed {
            setting: recipe.setting_key(reading, place)?,
            participants_and_task: archive::review_key(&(people, plan))?,
        })
    }

    /// Keep the expanded draft private. A different reading must always
    /// be resolved against its own product names and revisions.
    pub(super) fn expand(&self, recipe: &Recipe, reading: &Reading) -> Result<(Draft, Sources), BuildError> {
        let s = recipe.select(reading.id)?;
        let place = get(&self.settings, "setting", &s.setting)?;
        let people = get(&self.populations, "population", &s.population)?;
        let plan = get(&self.missions, "mission", &s.mission)?;
        if let Some(expected) = recipe.review_at(reading.id)?
            && expected != &self.reviewed_inputs(recipe, reading)?
        {
            return Err(invalid("review", "inputs changed since planning, review the reading again"));
        }
        recipe.check_request(reading, &place.data.history)?;
        if place.contract != people.contract || place.contract != plan.contract {
            return Err(invalid("selections", "ID namespace, clock rate and duration must agree"));
        }
        let sources = Sources { contract: place.contract.clone(), selection: s.clone() };
        let Setting {
            history,
            lineage,
            sites,
            frame,
            layout,
            terrain,
            anchors,
            links,
            slots,
            barriers,
            barrier_absences,
            motion,
            motion_alternatives,
            boarding,
        } = place.data.clone();
        let Population { people, roles, cast, actor_editions, vocabulary, objects, memories, backstory, cohorts: _ } =
            people.data.clone().expand_cohorts(&slots, sources.contract.duration)?;
        let MissionPlan { required, looks, signals, agreements, objectives } = plan.data.clone();
        let space = Blueprint { frame, anchors, links, people, placement: Placement { slots, roles }, required };
        let draft = Draft {
            copyright: recipe.copyright.clone(),
            licence: recipe.licence.clone(),
            version: recipe.version,
            revision: recipe.revision.clone(),
            brief: recipe.brief.clone(),
            ticks_per_second: sources.contract.ticks_per_second,
            duration: sources.contract.duration,
            history,
            lineage,
            sites,
            space,
            layout,
            terrain,
            motion,
            motion_alternatives,
            boarding,
            barriers,
            barrier_absences,
            looks,
            cast,
            actor_editions,
            vocabulary,
            objects,
            memories,
            backstory,
            signals,
            agreements,
            objectives,
        };
        Ok((draft, sources))
    }

    pub(super) fn setting(&self, key: &Key) -> Result<&Setting, BuildError> {
        Ok(&get(&self.settings, "setting", key)?.data)
    }

    /// Ask about the historical setting even while the population or
    /// mission products are still missing.
    pub fn resolve_history(&self, recipe: &Recipe, id: u64) -> Result<history::WorldSlice, BuildError> {
        let reading = recipe.brief.candidate(id)?;
        let edition = get(&self.settings, "setting", &recipe.select(id)?.setting)?;
        if let Some(expected) = recipe.review_at(id)?
            && expected.setting != recipe.setting_key(reading, edition)?
        {
            return Err(invalid("review", "the reviewed setting or reading changed"));
        }
        let place = &edition.data;
        recipe.check_request(reading, &place.history)?;
        reconstruction::resolve_candidate(&place.history, &place.lineage, reading).map(|r| r.into_parts().0)
    }

    /// Inspect one setting with its placement and travel requirements.
    /// No choice is made and no world rules are executed.
    pub fn preview(&self, recipe: &Recipe, id: u64) -> Result<Reconstruction, BuildError> {
        let (draft, _) = self.expand(recipe, recipe.brief.candidate(id)?)?;
        draft.preview(id)
    }

    // All validation and source binding have already succeeded. Two
    // selected readings may agree on every place and trajectory even
    // when the mission or a person's beliefs differ.
    fn prepare_traffic(&self, program: &mut Program) {
        let standing = &mut program.standing;
        if !standing.separates_travellers() {
            return;
        }
        {
            let mut last = self.last_standing.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Some(previous) = last.upgrade().filter(|prior| prior == standing) {
                *standing = previous;
            } else {
                *last = Arc::downgrade(standing);
            }
        }
        // Equivalent concurrent builds meet in the plan's OnceLock.
        // An unrelated build never waits here for our geometry work.
        standing.prepare_traffic();
    }

    pub fn compile(&self, recipe: &Recipe) -> Result<Package, BuildError> {
        let (draft, sources) = self.expand(recipe, recipe.brief.resolve()?)?;
        let mut package = build::checked(&draft, draft.brief.resolve()?)?;
        package.binding = archive::bind_sources(&package.binding, &sources)?;
        package.program.sources = Some(sources);
        self.prepare_traffic(&mut package.program);
        Ok(package)
    }

    /// Bind the common program to a different world's action signatures.
    pub fn link(&self, recipe: &Recipe, producers: &[Producer]) -> Result<Program, BuildError> {
        let (draft, sources) = self.expand(recipe, recipe.brief.resolve()?)?;
        let mut program = build::link_reading(&draft, draft.brief.resolve()?, producers)?;
        program.sources = Some(sources);
        self.prepare_traffic(&mut program);
        Ok(program)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_hours_still_apply_and_the_library_releases_the_last_plan() {
        let mut c: Catalogue = serde_json::from_str(include_str!("../tests/data/library.json")).unwrap();
        let original: Recipe = serde_json::from_str(include_str!("../tests/data/recipe.json")).unwrap();
        let layout = c.settings[0].data.layout.as_mut().unwrap();
        layout.standing_gap_cm = 6.try_into().ok();
        layout.separate_travellers = true;
        layout.doors[0].ticks = 8;
        for person in &mut c.populations[0].data.people {
            person.size = spatial::Size::new(54, 185);
        }
        let mut setting = c.settings[0].clone();
        setting.key.revision += 1;
        setting.data.layout.as_mut().unwrap().doors[0].opens = 3;
        let mut later = original.clone();
        later.selections.iter_mut().find(|r| r.reading == 2).unwrap().setting = setting.key.clone();
        c.settings.push(setting);
        let library = Library::new(c).unwrap();
        let last = || library.last_standing.lock().unwrap().upgrade();
        let inspected = library.review(&original, 2).unwrap();
        assert!(last().is_none());
        let a = library.compile(&original).unwrap();
        let b = library.compile(&later).unwrap();
        assert_eq!(a.program.standing, inspected.map.standing);
        assert!(Arc::ptr_eq(&a.program.standing, &b.program.standing));
        let leave =
            |p: &Package| p.program.traffic().unwrap().request(30, 1, 2, 0, None).route.unwrap().crossings[0].depart;
        assert_eq!((leave(&a), leave(&b)), (0, 3));
        drop(a);
        assert!(last().is_some());
        drop(b);
        assert!(last().is_none());
        assert_eq!(library.compile(&original).unwrap().program.standing, inspected.map.standing);
    }
}
