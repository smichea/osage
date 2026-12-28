// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{self, Limits},
    library::{Catalogue, Library, ProductKeys, Recipe},
    run::{Run, first_difference},
    *,
};

const EXERCISES: [&str; 5] = [
    include_str!("data/sighting.json"),
    include_str!("data/score.json"),
    include_str!("data/verse.json"),
    include_str!("data/witness.json"),
    include_str!("data/messenger.json"),
];

fn extract(d: &Draft) -> (Catalogue, Recipe) {
    let mut keys = ProductKeys::named("the place", 7);
    keys.population.name = "the people".into();
    keys.mission.name = "the errand".into();
    keys.mission.revision = 8;
    let (c, r) = d.clone().into_library("exercise", keys).unwrap();
    let catalogue: Catalogue = serde_json::from_slice(&serde_json::to_vec_pretty(&c).unwrap()).unwrap();
    let recipe: Recipe = serde_json::from_slice(&serde_json::to_vec_pretty(&r).unwrap()).unwrap();
    assert_eq!((&c, &r), (&catalogue, &recipe));
    assert_eq!(r.brief, d.brief);
    assert_eq!(c.licence, d.licence);
    assert_eq!(r.copyright, d.copyright);
    assert_eq!(c.missions[0].key.revision, 8);
    assert_eq!(c.populations[0].data.memories, d.memories);
    assert_eq!(r.selections.len(), d.brief.readings.len());
    (catalogue, recipe)
}

#[test]
fn all_five_exercises_retain_every_reading_and_commit_but_have_independent_provenance() {
    let mut total = (0, 0, 0);
    for text in EXERCISES {
        let d = Draft::from_json(text).unwrap();
        let (c, r) = extract(&d);
        let l = Library::new(c).unwrap();
        for row in &d.brief.readings {
            let id = row.id;
            assert_eq!(l.resolve_history(&r, id), d.resolve_history(id));
            assert_eq!(l.preview(&r, id), d.preview(id));
            let review = l.review(&r, id).map(|mut review| {
                let sources = review.sources.take().unwrap();
                assert_eq!(sources.selection.reading, id);
                assert_eq!(sources.contract.namespace, "exercise");
                review
            });
            assert_eq!(review, d.review(id));
            total.0 += 1;
            if let Err(why) = review {
                println!("{} reading {id} · {why}", d.revision);
                total.1 += 1;
            }
        }
        let mut a = Run::new(1, compile(&d).unwrap());
        let mut b = Run::new(1, l.compile(&r).unwrap());
        simulate_until(&mut a, d.duration).unwrap();
        simulate_until(&mut b, d.duration).unwrap();
        assert_eq!(first_difference(a.commits(), b.commits()), None);
        assert_eq!(a.cut(), d.duration as usize);
        total.2 += a.cut();
        let saved = archive::save(&a).unwrap();
        let limits = Limits { bytes: saved.len(), ticks: a.cut() };
        assert!(matches!(archive::load(b.model().clone(), &saved, limits), Err(archive::Error::WrongBuild)));
    }
    println!(
        "{} readings, {} blocked, {} identical commits over the five selected readings",
        total.0, total.1, total.2
    );
    assert_eq!(total, (10, 3, 164));
}

#[test]
fn an_open_question_survives_and_reusing_an_edition_label_does_not_authorize_edits() {
    let mut d = Draft::from_json(EXERCISES[1]).unwrap();
    d.brief.choice = None;
    let (c, mut r) = extract(&d);
    let l = Library::new(c.clone()).unwrap();
    assert!(matches!(l.compile(&r), Err(BuildError::Unresolved(_))));
    assert!(matches!(l.review(&r, 1), Err(BuildError::Unresolved(_))));
    r.brief.readings[0].questions.clear();
    assert!(matches!(l.review(&r, 1), Err(BuildError::Invalid { path, .. }) if path == "review"));
    let (_, mut r) = extract(&d);
    r.brief.choice = Some(history::Choice { selected: 2, rationale: "Select the fictional assignment.".into() });
    l.compile(&r).unwrap();
    for field in 0..3 {
        let mut edited = c.clone();
        match field {
            0 => edited.settings[0].data.frame.push_str("/changed"),
            1 => edited.populations[0].data.cast[0].role.push_str(" (visitor)"),
            _ => edited.missions[0].data.objectives[0].end += 1,
        }
        let library = Library::new(edited).unwrap();
        assert!(matches!(library.compile(&r), Err(BuildError::Invalid { path, .. }) if path == "review"));
        assert_eq!(library.resolve_history(&r, 2).is_ok(), field != 0);
    }
}

#[test]
fn malformed_products_are_rejected_without_selecting_a_reading() {
    for case in 0..8 {
        let mut d = Draft::from_json(EXERCISES[1]).unwrap();
        let mut keys = ProductKeys::named("source", 1);
        let mut namespace = "source";
        match case {
            0 => keys.setting.name.clear(),
            1 => keys.mission.name.clear(),
            2 => keys.population.name.clear(),
            3 => namespace = " ",
            4 => d.duration = 0,
            5 => d.ticks_per_second = 0,
            6 => d.brief.readings[1].id = d.brief.readings[0].id,
            _ => d.version = 2,
        }
        assert!(d.into_library(namespace, keys).is_err());
    }
}
