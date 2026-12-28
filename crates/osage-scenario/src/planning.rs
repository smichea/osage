// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Local authoring. A private review has no world transition or writer.
//! The caller decides which proposed reading to justify and compile.

use super::{
    build::{checked, invalid},
    history::{Calendar, Period},
    library::{Key, Library, Recipe, Selection, Sources},
    spatial::scope::Scope,
    *,
};
use std::collections::{BTreeMap, BTreeSet};

mod changes;
pub use changes::{Access, Changes, Edits};

/// One finite question over named editions. No label matching or date conversion.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    #[serde(rename = "SPDX-FileCopyrightText")]
    pub copyright: Option<String>,
    #[serde(rename = "SPDX-License-Identifier")]
    pub licence: Option<String>,
    pub version: u32,
    pub revision: String,
    pub intent: String,
    pub place_id: u64,
    pub calendar: Calendar,
    pub dates: Vec<Period>,
    /// Applied only to the matching period, including its precision.
    #[serde(default)]
    pub decisions: Vec<PeriodDecisions>,
    pub setting: Key,
    pub population: Key,
    pub mission: Key,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PeriodDecisions {
    pub period: Period,
    #[serde(default)]
    pub choices: Vec<history::Choice>,
    #[serde(default)]
    pub presence: Vec<history::Presence>,
    #[serde(default)]
    pub clock: Option<CivilPlan>,
    #[serde(default)]
    pub relative: Option<relative::Plan>,
}

/// Review of a single candidate after all static checks. Scope records
/// possible movement, independent of anyone's actual decisions.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Review {
    pub sources: Option<Sources>,
    pub map: Reconstruction,
    pub duration: u64,
    pub ticks_per_second: u32,
    pub scope: Scope,
    pub cast: BTreeMap<u64, Member>,
    /// Private prelude outcomes, including failed exchanges, indexed by event ID.
    pub earlier: BTreeMap<u64, EarlierEvent>,
    pub earlier_lessons: BTreeMap<u64, minds::learning::Lesson>,
    pub objects: BTreeMap<u64, Object>,
    pub objectives: BTreeMap<u64, Objective>,
    /// Presentation order of outcomes in the journal.
    pub objective_order: Vec<u64>,
    pub opportunities: BTreeMap<(u64, u64), Look>,
    pub signals: BTreeMap<(u64, u64), Signal>,
    pub agreements: BTreeMap<(u64, u64, u64), Agreement>,
    pub motion: BTreeMap<u64, spatial::frames::Track>,
    vocabulary: minds::language::Book,
    people: Residents,
}

impl Review {
    pub fn playable(&self) -> impl Iterator<Item = u64> + '_ {
        self.cast.iter().filter_map(|(&id, m)| m.playable.then_some(id))
    }

    /// The approved prelude or memories, before any tick-zero report.
    pub fn initial_belief(&self, actor: u64, topic: u64) -> Option<minds::Belief> {
        self.people.get(&actor).map(|p| p.mind.belief(topic, 0))
    }
}

impl Draft {
    pub fn review(&self, id: u64) -> Result<Review, BuildError> {
        let checked = checked(self, self.brief.candidate(id)?)?;
        let scope = checked.scope(Default::default()).map_err(|why| invalid("scope", why.to_string()))?;
        let p = checked.program;
        let (earlier, earlier_lessons) = checked.opening.map(|prior| (prior.events, prior.lessons)).unwrap_or_default();
        Ok(Review {
            sources: None,
            duration: p.duration,
            ticks_per_second: p.ticks_per_second,
            motion: p.frames.tracks().clone(),
            map: Reconstruction {
                reading: p.reading,
                actor_editions: p.actor_editions,
                timeline: p.timeline,
                relative: p.relative,
                slice: p.slice,
                lineage: p.lineage,
                site: p.site,
                terrain: p.terrain,
                space: std::sync::Arc::unwrap_or_clone(p.space),
                frames: p.frames,
                door_paths: p.door_paths,
                standing: p.standing,
                boarding: p.boarding,
                sight: p.sight,
                dependencies: p.dependencies,
            },
            scope,
            vocabulary: checked.vocabulary,
            people: checked.people,
            cast: checked.cast,
            earlier,
            earlier_lessons,
            objects: p.objects,
            objectives: p.objectives,
            objective_order: self.objectives.iter().map(|o| o.id).collect(),
            opportunities: checked.looks,
            signals: checked.signals,
            agreements: checked.agreements,
        })
    }
}

/// A failed date remains in the list and cannot be selected.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Candidate {
    pub id: u64,
    pub period: Period,
    pub review: Result<Review, BuildError>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    recipe: Recipe,
    candidates: Vec<Candidate>,
}

impl Plan {
    pub fn candidates(&self) -> &[Candidate] {
        &self.candidates
    }

    /// Only statically valid alternatives. This recipe has no author choice.
    pub fn proposal(&self) -> &Recipe {
        &self.recipe
    }

    /// Return a separate selected recipe. Never mutate the alternatives.
    pub fn choose(&self, id: u64, rationale: &str) -> Result<Recipe, BuildError> {
        let c = self.candidates.iter().find(|c| c.id == id).ok_or_else(|| invalid("choice", "unknown proposal"))?;
        if let Err(why) = &c.review {
            return Err(why.clone());
        }
        self.recipe.with_choice(id, rationale)
    }
}

impl Library {
    pub fn review(&self, recipe: &Recipe, id: u64) -> Result<Review, BuildError> {
        let (draft, sources) = self.expand(recipe, recipe.brief.candidate(id)?)?;
        let mut review = draft.review(id)?;
        review.sources = Some(sources);
        Ok(review)
    }

    fn reading_for(
        &self,
        q: &Request,
        id: u64,
        period: Period,
        decision: Option<&PeriodDecisions>,
    ) -> Result<Reading, BuildError> {
        let presence = decision.map(|row| row.presence.as_slice()).unwrap_or_default();
        let choices = decision.map(|row| row.choices.as_slice()).unwrap_or_default();
        let setting = self.setting(&q.setting)?;
        if q.calendar != setting.history.calendar {
            return Err(invalid("calendar", "use the setting's calendar or supply a documented conversion"));
        }
        let mut history = setting.history.clone();
        history.date = period;
        history.choices.extend_from_slice(choices);
        let resolver = reconstruction::resolve_records(&history, &setting.lineage, presence)?;
        let site = resolver.resolve(q.place_id, &setting.sites).map_err(BuildError::Place)?;
        let place = resolver.slice().selected[&site.identity].value.clone();
        Ok(Reading {
            id,
            label: format!("{place} · {period}"),
            place,
            place_id: Some(q.place_id),
            period: period.to_string(),
            when: Some(period),
            clock: decision.and_then(|row| row.clock.clone()),
            relative: decision.and_then(|row| row.relative.clone()),
            evidence_choices: choices.to_vec(),
            presence: presence.to_vec(),
            questions: vec![],
            evidence: site.binding_evidence().collect(),
        })
    }

    /// Compare the requested dates in calendar order. Each validation
    /// runs on its own products so a broken day cannot hide a valid one.
    pub fn plan(&self, q: &Request) -> Result<Plan, BuildError> {
        if q.version != 1 || q.revision.trim().is_empty() || q.intent.trim().is_empty() {
            return Err(invalid("request", "use version 1 and supply a revision and intent"));
        }
        let periods: BTreeSet<_> = q.dates.iter().copied().collect();
        if periods.is_empty() || periods.len() != q.dates.len() {
            return Err(invalid("dates", "supply one or more distinct periods"));
        }
        let mut decisions = BTreeMap::new();
        for row in &q.decisions {
            if !periods.contains(&row.period) || decisions.insert(row.period, row).is_some() {
                return Err(invalid("decisions", "give at most one decision list per requested period"));
            }
        }
        let blank = Recipe {
            copyright: q.copyright.clone(),
            licence: q.licence.clone(),
            version: q.version,
            revision: q.revision.clone(),
            brief: Brief { intent: q.intent.clone(), readings: vec![], choice: None },
            selections: vec![],
            requested_date: None,
            requested_subjects: Default::default(),
            reviewed: None,
        };
        let mut recipe = blank.clone();
        let mut reviewed = BTreeMap::new();
        let mut candidates = Vec::with_capacity(periods.len());
        for (index, period) in periods.into_iter().enumerate() {
            let id = index as u64 + 1;
            let decision = decisions.get(&period).copied();
            let review = self.reading_for(q, id, period, decision).and_then(|reading| {
                let selection = Selection {
                    reading: id,
                    setting: q.setting.clone(),
                    population: q.population.clone(),
                    mission: q.mission.clone(),
                };
                // Validate one row in isolation. Expanding the accumulating
                // proposal for every date would copy all earlier rows.
                let mut row = Recipe {
                    brief: Brief { intent: q.intent.clone(), readings: vec![reading], choice: None },
                    selections: vec![selection],
                    ..blank.clone()
                };
                let checked = self.review(&row, id)?;
                reviewed.insert(id, self.reviewed_inputs(&row, &row.brief.readings[0])?);
                recipe.brief.readings.append(&mut row.brief.readings);
                recipe.selections.append(&mut row.selections);
                Ok(checked)
            });
            candidates.push(Candidate { id, period, review });
        }
        recipe.reviewed = Some(reviewed);
        Ok(Plan { recipe, candidates })
    }
}
