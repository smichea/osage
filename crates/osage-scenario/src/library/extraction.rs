// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Extract independent editions without resolving, importing or dropping
//! any interpretation. A source binding records inputs, never consent.

use super::*;

/// Names and revisions are local to the type of product. An author may
/// use different revision numbers for all three.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProductKeys {
    pub setting: Key,
    pub population: Key,
    pub mission: Key,
}

impl ProductKeys {
    pub fn named(name: &str, revision: u64) -> Self {
        let key = Key { name: name.into(), revision };
        Self { setting: key.clone(), population: key.clone(), mission: key }
    }
}

impl Draft {
    /// Preserve the source and choice exactly, including any unresolved
    /// questions. This structural operation grants no permission to run.
    pub fn into_library(self, namespace: &str, keys: ProductKeys) -> Result<(Catalogue, Recipe), BuildError> {
        self.extract(namespace, keys, None, Default::default())
    }

    pub(crate) fn extract(
        self,
        namespace: &str,
        keys: ProductKeys,
        requested_date: Option<questions::DateConstraint>,
        requested_subjects: questions::SubjectRequest,
    ) -> Result<(Catalogue, Recipe), BuildError> {
        let Draft {
            copyright,
            licence,
            version,
            revision,
            brief,
            ticks_per_second,
            duration,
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
        } = self;
        if version != 1 || revision.trim().is_empty() {
            return Err(invalid("version", "use format 1 and name the build revision"));
        }
        brief.check_readings()?;
        let contract = Contract { namespace: namespace.into(), ticks_per_second, duration };
        let Blueprint { frame, anchors, links, people, placement: Placement { slots, roles }, required } = space;
        let setting = Edition {
            key: keys.setting,
            contract: contract.clone(),
            data: Setting {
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
            },
        };
        let population = Edition {
            key: keys.population,
            contract: contract.clone(),
            data: Population {
                people,
                roles,
                cast,
                actor_editions,
                vocabulary,
                objects,
                memories,
                backstory,
                cohorts: vec![],
            },
        };
        let mission = Edition {
            key: keys.mission,
            contract,
            data: MissionPlan { required, looks, signals, agreements, objectives },
        };
        setting.check("settings")?;
        population.check("populations")?;
        mission.check("missions")?;

        let mut recipe = Recipe {
            copyright: copyright.clone(),
            licence: licence.clone(),
            version,
            revision,
            brief,
            selections: vec![],
            requested_date,
            requested_subjects,
            reviewed: None,
        };
        let participants_and_task = archive::review_key(&(&population, &mission))?;
        let mut pins = BTreeMap::new();
        for row in &recipe.brief.readings {
            recipe.selections.push(Selection {
                reading: row.id,
                setting: setting.key.clone(),
                population: population.key.clone(),
                mission: mission.key.clone(),
            });
            pins.insert(
                row.id,
                Reviewed {
                    setting: recipe.setting_key(row, &setting)?,
                    participants_and_task: participants_and_task.clone(),
                },
            );
        }
        recipe.reviewed = Some(pins);
        let catalogue = Catalogue {
            copyright,
            licence,
            version: 1,
            settings: vec![setting],
            populations: vec![population],
            missions: vec![mission],
        };
        Ok((catalogue, recipe))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reassembly_is_a_left_inverse_even_for_blocked_readings() {
        for text in [
            include_str!("../../tests/data/sighting.json"),
            include_str!("../../tests/data/score.json"),
            include_str!("../../tests/data/verse.json"),
            include_str!("../../tests/data/witness.json"),
            include_str!("../../tests/data/messenger.json"),
            include_str!("../../tests/data/connection.json"),
        ] {
            let d = Draft::from_json(text).unwrap();
            let (catalogue, recipe) = d.clone().into_library("typed", ProductKeys::named("source", 1)).unwrap();
            let l = Library::new(serde_json::from_slice(&serde_json::to_vec(&catalogue).unwrap()).unwrap()).unwrap();
            let r: Recipe = serde_json::from_slice(&serde_json::to_vec(&recipe).unwrap()).unwrap();
            for row in &r.brief.readings {
                assert_eq!(l.expand(&r, row).unwrap().0, d);
            }
        }
    }
}
