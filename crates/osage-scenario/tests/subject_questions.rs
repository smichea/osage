// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    BuildError, Draft,
    archive::save,
    history::Choice,
    library::{Catalogue, Library, ProductKeys, Recipe},
    questions::{Guide, Index, Subject, SubjectRequest},
    run::Run,
    simulate_until,
};

const BATTLE: &str = include_str!("data/messenger.json");
const LAND: &str = include_str!("data/sighting.json");
const SCORE: &str = include_str!("data/score.json");
const POET: &str = include_str!("data/verse.json");
const WITNESS: &str = include_str!("data/witness.json");

fn guide() -> Guide {
    serde_json::from_str(include_str!("data/questions.json")).unwrap()
}
fn ask(index: &Index, question: &str, source: &str) -> Result<(Catalogue, Recipe), BuildError> {
    index.propose(question, Draft::from_json(source).unwrap(), "private", ProductKeys::named("study", 1))
}

fn expect_error<T>(result: Result<T, BuildError>, field: &str) {
    assert!(matches!(result,Err(BuildError::Invalid{path,..}) if path==field), "{field}");
}

#[test]
fn the_author_can_select_every_compatible_account_without_changing_execution() {
    let index = Index::new(guide()).unwrap();
    let mut total = 0;
    for (plain, phrase, source, id, subject) in [
        ("Alexandre et Darius", "à Issos", BATTLE, 1, Subject::Place(101)),
        ("Alexander the Great and Darius III", "at Gaugamela", BATTLE, 2, Subject::Place(102)),
        ("Magellan à Samar", "depuis le navire", LAND, 1, Subject::Place(101)),
        ("Lully à Versailles", "le deuxième soir", SCORE, 2, Subject::Evidence(1)),
        ("Une journée avec François Villon", "dans un atelier imaginaire", POET, 1, Subject::Evidence(10)),
        ("La crucifixion du Christ", "selon Marc", WITNESS, 1, Subject::Evidence(1)),
        ("La crucifixion du Christ", "selon Jean", WITNESS, 2, Subject::Evidence(2)),
    ] {
        let (old_catalogue, old) = ask(&index, plain, source).unwrap();
        let text = format!("{plain} {phrase}");
        let (c, p) = ask(&index, &text, source).unwrap();
        assert_eq!(c, old_catalogue);
        assert!(p.brief.choice.is_none() && old.requested_subjects.is_empty());
        assert_eq!(old.brief, p.brief);
        assert_ne!(old.reviewed, p.reviewed);
        assert!(!serde_json::to_string(&p).unwrap().contains(&text));
        assert_eq!(p.requested_subjects.explain(p.brief.candidate(id).unwrap()).unwrap(), [subject]);
        let l = Library::new(c).unwrap();
        let duration = Draft::from_json(source).unwrap().duration;
        let play = |recipe: &Recipe| {
            let chosen = l.choose(recipe, id, "An explicit selection.").unwrap();
            let mut r = Run::new(1, l.compile(&chosen).unwrap());
            simulate_until(&mut r, duration).unwrap();
            save(&r).unwrap()
        };
        assert_eq!(play(&old), play(&p));
        total += 1;
    }
    assert_eq!(total, 7);
}

#[test]
fn the_named_subjects_must_hold_on_one_reading_and_its_own_day() {
    let index = Index::new(guide()).unwrap();
    for (question, data, id) in [
        ("Alexandre et Darius à Issos", BATTLE, 2),
        ("Alexandre et Darius à Gaugamèles en 333 av. J.-C.", BATTLE, 1),
        ("Le débarquement de Magellan à Homonhon", LAND, 1),
        ("La première visite de Lully à Versailles", SCORE, 2),
        ("La crucifixion du Christ selon Marc", WITNESS, 2),
        ("Le débarquement de Magellan au large de Samar", LAND, 1),
    ] {
        let (c, p) = ask(&index, question, data).unwrap();
        let l = Library::new(c).unwrap();
        let mut r: Recipe = serde_json::from_slice(&serde_json::to_vec(&p).unwrap()).unwrap();
        let subject = "question.subjects";
        expect_error(l.choose(&r, id, "Substitute another scene."), subject);
        expect_error(l.resolve_history(&r, id), subject);
        expect_error(l.preview(&r, id), subject);
        expect_error(l.review(&r, id), subject);
        r.brief.choice = Some(Choice { selected: id, rationale: "Manual edit".into() });
        expect_error(l.compile(&r), subject);
        expect_error(l.link(&r, &[]), subject);
        r.reviewed = None;
        expect_error(l.compile(&r), subject);
    }
    let (c, p) = ask(&index, "Alexandre et Darius à Gaugamèles en 333 av. J.-C.", BATTLE).unwrap();
    expect_error(Library::new(c).unwrap().choose(&p, 2, "A different date."), "question.date");
    let (c, p) = ask(&index, "Première visite de Lully à Versailles", SCORE).unwrap();
    assert!(matches!(Library::new(c).unwrap().choose(&p, 1, "Invent an answer"), Err(BuildError::Unresolved(_))));
    for q in ["Alexandre et Darius, pas à Issos", "Alexander and Darius at Issus or Gaugamela"] {
        expect_error(ask(&index, q, BATTLE), "question.subjects");
    }
}

#[test]
fn homonyms_stay_open_and_an_episode_can_fail_for_a_missing_site() {
    let index = Index::new(guide()).unwrap();
    let island = "Magellan à Homonhon";
    let hint = index.suggest(island).pop().unwrap();
    assert!(hint.missing.is_empty());
    assert_eq!(hint.matched["island"], hint.matched["Homonhon shore"]);
    let text = "Magellan à terre à Homonhon";
    let hit = index.suggest(text).pop().unwrap();
    assert_eq!(hit.matched["landing"], hit.matched["meeting ashore"]);
    let span = &hit.matched["landing"][0];
    assert_eq!(&text[span.start..span.end], "à terre");
    let (c, p) = ask(&index, text, LAND).unwrap();
    let l = Library::new(c).unwrap();
    for id in [2, 3] {
        let row = p.brief.candidate(id).unwrap();
        assert_eq!(p.requested_subjects.explain(row).unwrap(), [Subject::Evidence(id), Subject::Place(102)]);
        assert!(l.resolve_history(&p, id).unwrap().contains(id));
        assert!(matches!(l.choose(&p, id, "Inspect the site."), Err(BuildError::Place(_))));
    }
    let (_, specific) = ask(&index, "Magellan rencontre à terre à Homonhon", LAND).unwrap();
    expect_error(l.resolve_history(&specific, 2), "question.subjects");
    assert!(l.resolve_history(&specific, 3).is_ok());
    let (_, combined) = ask(&index, "Magellan à terre à Homonhon le 17 mars 1521", LAND).unwrap();
    assert!(l.resolve_history(&combined, 2).is_ok());
    expect_error(l.resolve_history(&combined, 3), "question.date");
    // A phrase repeated with a different spelling remains the same request.
    let (_, alias) = ask(&index, "Magallanes ashore at Homonhon", LAND).unwrap();
    assert_eq!(alias, p);
}

#[test]
fn the_review_binds_the_original_restriction_even_if_the_selected_reading_still_matches() {
    let index = Index::new(guide()).unwrap();
    let (c, p) = ask(&index, "Alexandre et Darius à Issos en 333 av. J.-C.", BATTLE).unwrap();
    let l = Library::new(c).unwrap();
    let chosen = l.choose(&p, 1, "Constrain this draft to Issus.").unwrap();
    assert!(l.compile(&chosen).is_ok());
    let mut recipe = serde_json::to_value(&p).unwrap();
    recipe.as_object_mut().unwrap().remove("requested_subjects");
    let mut reopened: Recipe = serde_json::from_value(recipe).unwrap();
    assert!(reopened.requested_subjects.is_empty());
    let (_, twice) = ask(&index, "Alexandre et Darius à Issos (Issus) en 333 av. J.-C.", BATTLE).unwrap();
    assert!(l.choose(&twice, 1, "Repeat the name.").is_ok());
    for subjects in [SubjectRequest::default(), twice.requested_subjects] {
        reopened.requested_subjects = subjects;
        expect_error(l.choose(&reopened, 1, "Change the request."), "review");
        expect_error(l.resolve_history(&reopened, 1), "review");
        let mut edited = chosen.clone();
        edited.requested_subjects = reopened.requested_subjects.clone();
        expect_error(l.compile(&edited), "review");
    }
}

#[test]
fn invalid_saved_spans_fail_even_off_a_valid_path() {
    let draft = Draft::from_json(BATTLE).unwrap();
    let row = &draft.brief.readings[0];
    for graph in [
        r#"[[]]"#,
        r#"[[{"end":0,"target":{"place":101}}]]"#,
        r#"[[{"end":1,"target":{"place":101}},{"end":2,"target":{"place":102}}]]"#,
        r#"[[{"end":1,"target":{"place":101}}],[]]"#,
        r#"[[{"end":2,"target":{"place":101}}],[{"end":1,"target":{"place":102}}]]"#,
    ] {
        let q = serde_json::from_str::<SubjectRequest>(graph).unwrap();
        expect_error(q.explain(row), "question.subjects");
    }
}

#[test]
fn optional_names_never_supply_missing_cues_or_repair_a_stale_guide() {
    let index = Index::new(guide()).unwrap();
    let suggestion = index.suggest("Issos").pop().unwrap();
    assert_eq!(suggestion.missing.len(), 2);
    assert_eq!(suggestion.matched.len(), 1);
    expect_error(ask(&index, "Issos", BATTLE), "question");
    let text = "Alexandre et Darius à Issos";
    expect_error(ask(&index, text, LAND), "question");
    let mut g = guide();
    g.topics.reverse();
    for t in &mut g.topics {
        t.qualifiers.reverse();
        for q in &mut t.qualifiers {
            q.aliases.reverse();
            q.aliases.push(q.aliases[0].to_uppercase());
        }
    }
    let reordered = Index::new(g).unwrap();
    assert_eq!(reordered.suggest(text), index.suggest(text));
    assert_eq!(ask(&reordered, text, BATTLE).unwrap(), ask(&index, text, BATTLE).unwrap());
    for target in [Subject::Place(999), Subject::Reading(999), Subject::Evidence(999)] {
        let mut g = guide();
        let topic = g.topics.iter_mut().find(|t| t.revision == suggestion.revision).unwrap();
        topic.qualifiers.iter_mut().find(|q| q.name == "Issus").unwrap().target = target;
        let stale = Index::new(g).unwrap();
        expect_error(ask(&stale, text, BATTLE), "question.subjects");
        assert!(ask(&stale, "Alexandre et Darius à Gaugamèles", BATTLE).is_ok());
    }
    let mut g = guide();
    let t = &mut g.topics[0];
    t.qualifiers[0].name = t.cues[0].name.clone();
    expect_error(Index::new(g), "qualifiers");
    let mut g = guide();
    let t = &mut g.topics[0];
    t.qualifiers.push(t.qualifiers[0].clone());
    expect_error(Index::new(g), "qualifiers");
    let mut g = guide();
    g.topics[0].qualifiers[0].aliases.clear();
    expect_error(Index::new(g), "qualifiers");
    let mut g = guide();
    g.topics[0].qualifiers[0].aliases = vec!["…".into()];
    expect_error(Index::new(g), "aliases");
}

#[test]
fn evidence_must_be_both_cited_by_the_reading_and_admitted_by_history() {
    let index = Index::new(guide()).unwrap();
    let text = "Lully à Versailles le deuxième soir";
    let (c, p) = ask(&index, text, SCORE).unwrap();
    let active = Library::new(c).unwrap().resolve_history(&p, 2).unwrap();
    assert!(active.contains(12));
    let mut g = guide();
    let t = g.topics.iter_mut().find(|t| t.revision == p.revision).unwrap();
    let evening = t.qualifiers.iter_mut().find(|q| q.name == "second evening").unwrap();
    evening.target = Subject::Evidence(12);
    expect_error(ask(&Index::new(g).unwrap(), text, SCORE), "question.subjects");

    let mut source: serde_json::Value = serde_json::from_str(WITNESS).unwrap();
    source["history"]["assertions"][0]["approved"] = false.into();
    let (c, p) = ask(&index, "Crucifixion du Christ selon Marc", &source.to_string()).unwrap();
    assert!(p.requested_subjects.explain(p.brief.candidate(1).unwrap()).is_ok());
    let l = Library::new(c).unwrap();
    assert!(matches!(l.resolve_history(&p, 1), Err(BuildError::History(_))));
    assert!(matches!(l.choose(&p, 1, "Try to use an unapproved assertion."), Err(BuildError::History(_))));
}
