// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    library::{Catalogue, Library, ProductKeys, Recipe},
    minds::Belief,
    run::Run,
    spatial::sight::{Barrier, Visibility},
    *,
};

fn panel() -> Barrier {
    Barrier { id: 700, min_cm: [150, 0, 0], max_cm: [150, 100, 400], evidence: vec![10, 90] }
}

fn absence() -> BarrierAbsence {
    BarrierAbsence { barrier: 700, evidence: vec![91, 10] }
}

fn channel() -> Catalogue {
    let mut c: Catalogue = serde_json::from_str(include_str!("data/library.json")).unwrap();
    let setting = &mut c.settings[1].data;
    // Two invented intervals leave an intentional gap in 1901.
    for (period, id, value) in [(11, 90, "Panel installed"), (13, 91, "Panel removed")] {
        let claims = &mut setting.history.assertions;
        let mut a = claims.iter().find(|a| a.id == period).unwrap().clone();
        a.id = id;
        a.subject = 700;
        a.property = "panel".into();
        a.value = value.into();
        a.rationale = Some("Invent a dated panel to test exposure to the same signal.".into());
        claims.push(a);
    }
    setting.barriers.push(panel());
    setting.barrier_absences.push(absence());
    c
}

fn recipe(id: u64) -> Recipe {
    let mut recipe: Recipe = serde_json::from_str(include_str!("data/channel.json")).unwrap();
    recipe.brief.choice.as_mut().unwrap().selected = id;
    recipe
}

fn play(package: Package) -> Run<Package> {
    let end = package.duration();
    let mut run = Run::new(1, package);
    simulate_until(&mut run, end).unwrap();
    run
}

#[test]
fn dated_panel_matches_separate_fixed_drawings_and_explains_the_edit() {
    let library = Library::new(channel()).unwrap();
    let r = recipe(3);
    let old = library.review(&r, 1).unwrap();
    let new = library.review(&r, 3).unwrap();
    let diff = old.changes_to(&new).unwrap();
    assert!(diff.barriers.removed.contains(&700));
    assert!(diff.dependencies.removed.contains("barriers[700]"));
    assert!(diff.dependencies.added.contains("barrier_absences[700]"));
    assert_eq!(new.map.dependencies["barrier_absences[700]"], [10, 91]);
    assert!(!new.map.dependencies.contains_key("barriers[700]"));
    for (id, sight, belief) in
        [(1, Visibility::Blocked(700), Belief::Unknown), (3, Visibility::Clear, Belief::Known(2))]
    {
        let r = recipe(id);
        let mut fixed = channel();
        fixed.settings[1].data.barrier_absences.clear();
        if id == 3 {
            fixed.settings[1].data.barriers.clear();
        }
        let expected = play(Library::new(fixed).unwrap().compile(&r).unwrap());
        let actual = play(library.compile(&r).unwrap());
        assert_eq!(actual.model().program().visibility(1, 2, 1, 500), sight);
        assert_eq!(actual.state().belief(30, 50), Some(belief));
        assert!(actual.commits().eq(expected.commits()));
    }
}

#[test]
fn default_missing_and_conflicting_evidence_cannot_open_a_view() {
    let rejected = |c, id| Library::new(c).unwrap().compile(&recipe(id)).unwrap_err().to_string();
    let mut strict = channel();
    strict.settings[1].data.barrier_absences.clear();
    assert!(rejected(strict, 3).contains("barriers[700]"));
    assert!(rejected(channel(), 2).contains("no evidence covering"));
    let mut conflicting = channel();
    conflicting.settings[1].data.barrier_absences[0].evidence = vec![10];
    assert!(rejected(conflicting, 1).contains("conflicting"));
    let mut unapproved = channel();
    unapproved.settings[1].data.history.assertions.iter_mut().find(|a| a.id == 91).unwrap().approved = false;
    assert!(rejected(unapproved, 3).contains("unapproved invention"));
}

#[test]
fn inactive_panels_still_reserve_ids_and_require_sound_geometry() {
    for (edit, why) in [
        "duplicate barrier",
        "duplicate absence",
        "expected a manual",
        "reserved",
        "reversed bounds",
        "needs evidence",
        "supply evidence",
        "unknown assertion",
        "unknown assertion",
    ]
    .iter()
    .enumerate()
    {
        let mut c = channel();
        let s = &mut c.settings[1].data;
        match edit {
            0 => s.barriers.push(panel()),
            1 => s.barrier_absences.push(absence()),
            2 => s.barrier_absences[0].barrier = 301, // generated column
            3 => {
                s.barrier_absences[0].barrier = 301;
                s.barriers[0].id = 301;
            }
            4 => s.barriers[0].max_cm[0] = 0,
            5 => s.barriers[0].evidence.clear(),
            6 => s.barrier_absences[0].evidence.clear(),
            7 => s.barriers[0].evidence.push(404),
            _ => s.barrier_absences[0].evidence.push(404),
        }
        let id = if edit == 8 { 1 } else { 3 };
        let err = Library::new(c).unwrap().preview(&recipe(id), id).unwrap_err().to_string();
        assert!(err.contains(why), "{edit}: {err}");
    }
}

#[test]
fn catalogue_revision_and_extraction_preserve_motion_requirements() {
    let mut d = Draft::from_json(include_str!("data/sighting.json")).unwrap();
    assert!(serde_json::to_value(&d).unwrap().get("barrier_absences").is_none());
    let mut first = d.history.assertions.iter().find(|a| a.id == 10).unwrap().clone();
    first.id = 90;
    first.property = "panel".into();
    first.value = "Panel installed".into();
    first.known_until = Some(d.history.revision + 1);
    let next = history::Assertion {
        id: 91,
        known_from: d.history.revision + 1,
        known_until: None,
        value: "Panel removed".into(),
        ..first.clone()
    };
    d.history.assertions.extend([first, next]);
    d.barriers.push(Barrier { min_cm: [200, -20, 0], max_cm: [200, 20, 500], ..panel() });
    d.barrier_absences.push(absence());
    assert_eq!(compile(&d).unwrap().program().visibility(1, 3, 1, 1001000), Visibility::Blocked(700));
    d.history.revision += 1;
    let (catalogue, r) = d.clone().into_library("deck", ProductKeys::named("panel", 1)).unwrap();
    let library = Library::new(serde_json::from_slice(&serde_json::to_vec(&catalogue).unwrap()).unwrap()).unwrap();
    let compiled = library.compile(&r).unwrap();
    assert_eq!(compiled.dependencies()["barrier_absences[700]"], [10, 91]);
    assert_eq!(compiled.program().visibility(1, 3, 1, 1001000), Visibility::Clear);
    d.motion[0].evidence.push(90);
    assert!(matches!(compile(&d),Err(BuildError::Invalid{path,..}) if path=="motion[1]"));
}
