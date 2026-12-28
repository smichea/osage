// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Error as ArchiveError, Limits, load, save},
    history::{Date, Period},
    library::{Library, ProductKeys},
    minds::Belief,
    run::{Run, first_difference},
    spatial::{
        Anchor,
        frames::{Key, Track},
        sight::Visibility,
    },
    *,
};

fn date(day: u8) -> Date {
    Date { year: 1900, month: 1, day }
}

fn line(v: i64) -> Vec<Key> {
    vec![Key { tick: 0, offset_cm: [0; 3] }, Key { tick: 8, offset_cm: [8 * v, 0, 0] }]
}

fn selected(day: u8, edition: u64) -> Draft {
    // Reuse only the invented drawing and roles, not the historical claims.
    let mut d = Draft::from_json(include_str!("data/sighting.json")).unwrap();
    d.history.assertions.retain(|a| matches!(a.id, 10 | 11));
    d.history.required.clear();
    d.history.original_expression = None;
    d.history.date = date(1).into();
    d.history.revision = edition;
    for a in &mut d.history.assertions {
        a.valid_from = date(1).into();
        a.valid_until = None;
        a.value = format!("Synthetic vessel test #{}", a.id);
        a.rationale = Some("Two fictional voyages and one revised drawing".into());
    }
    for (id, day, revision, until) in [(90, 1, 1, None), (91, 2, 1, Some(2)), (92, 2, 2, None)] {
        let a = history::Assertion {
            id,
            subject: 1,
            property: "trajectory".into(),
            value: format!("Path {id}"),
            valid_from: date(day).into(),
            valid_until: Some(date(day + 1).into()),
            known_from: revision,
            known_until: until,
            ..d.history.assertions[0].clone()
        };
        d.history.assertions.push(a);
    }
    d.brief.intent = "Can an observer aboard a changing vessel see the marker?".into();
    d.brief.readings = (1..=3)
        .map(|day| Reading {
            id: day.into(),
            label: format!("Day {day}"),
            place: "Synthetic vessel".into(),
            period: format!("Day {day}"),
            when: Some(Period::from(date(day))),
            evidence: vec![10, 11],
            ..d.brief.readings[0].clone()
        })
        .collect();
    let choice = d.brief.choice.as_mut().unwrap();
    choice.selected = day.into();
    choice.rationale = "Check one synthetic day".into();
    d.motion[0].evidence = vec![90];
    d.motion_alternatives = vec![
        MotionAlternative::Translation { track: 1, keys: line(-100), evidence: vec![91] },
        MotionAlternative::Translation { track: 1, keys: line(0), evidence: vec![92] },
    ];
    d.looks[0].evidence = vec![10];
    d.looks[0].radius_cm = 1_000_438;
    d
}

fn play(package: Package, delayed: bool) -> Run<Package> {
    let mut r = Run::new(1, package);
    simulate_until(&mut r, 2).unwrap();
    if delayed {
        r.advance(Frame {
            changes: vec![Change { signal: 2, adjustment: Adjustment::Delay { extra: 3 } }],
            ..Default::default()
        })
        .unwrap();
    }
    simulate_until(&mut r, 9).unwrap();
    r
}

#[test]
fn same_deck_different_course_and_a_later_revision_match_single_path_controls() {
    for (day, revision, claim, v) in [(1, 1, 90, 100), (1, 2, 90, 100), (2, 1, 91, -100), (2, 2, 92, 0)] {
        let d = selected(day, revision);
        let mut single = d.clone();
        single.motion[0].keys = line(v);
        single.motion[0].evidence = vec![claim];
        single.motion_alternatives.clear();
        let package = compile(&d).unwrap();
        let report = package.report();
        assert!(report.contains(&format!("Track 1 · anchors [1, 2] · assertions [{claim}]")));
        assert!(report.contains(&format!("tick 8 [{}, 0, 0]", 8 * v)));
        let f = package.frames();
        assert_eq!(f.tracks()[&1], single.motion[0]);
        assert_eq!(f.track_for(1), f.track_for(2));
        assert!(f.track_for(3).is_none());
        assert_eq!(package.dependencies()["motion[1]"], [claim]);
        let direct = compile(&single).unwrap();
        for tick in 0..9 {
            for id in 1..=3 {
                assert_eq!(f.position(id, tick), direct.frames().position(id, tick));
            }
            assert_eq!(f.position(1, tick), Some([tick as i64 * v, 0, 400]));
            assert_eq!(f.position(2, tick), Some([tick as i64 * v, 0, 0]));
            assert!(f.within(1, 2, tick, 400));
        }
        let visible = v >= 0;
        for delayed in [false, true] {
            let run = play(package.clone(), delayed);
            let fixed = play(direct.clone(), delayed);
            assert_eq!(first_difference(run.commits(), fixed.commits()), None);
            let receipt = &run.commits().nth(1).unwrap().receipt;
            let expectation = if visible { Visibility::Clear } else { Visibility::OutsideRange };
            assert_eq!(receipt.sights[0].visibility, expectation);
            let expected = if visible { Belief::Known(3) } else { Belief::Unknown };
            assert_eq!(run.state().belief(20, 50), Some(expected));
            if visible {
                let proof = explain(&run, Cause::Observation(2)).unwrap();
                assert_eq!(proof.steps[&Cause::Observation(2)].tick, if delayed { 7 } else { 4 });
                for key in [Cause::Observation(1), Cause::Dispatch(2)] {
                    assert_eq!(proof.steps[&key].assertions, [10, 11, claim]);
                }
            } else {
                assert!(explain(&run, Cause::Observation(1)).is_none());
                assert!(heard_by(&run, 20).next().is_none());
            }
        }
    }
}

#[test]
fn review_selects_one_curve_extraction_keeps_all_and_a_saved_run_keeps_its_course() {
    let d = selected(2, 1);
    let earlier = d.review(1).unwrap();
    let later = d.review(2).unwrap();
    assert_eq!(earlier.motion[&1].evidence, [90]);
    assert_eq!(later.motion[&1].evidence, [91]);
    let changes = earlier.changes_to(&later).unwrap();
    assert_eq!(changes.motion.modified, [1].into());
    assert!(changes.dependencies.modified.contains("motion[1]"));
    assert!(changes.anchors.modified.is_empty());
    assert!(matches!(d.review(3),Err(BuildError::Invalid{path,..}) if path=="motion[1]"));
    let (catalogue, recipe) = d.clone().into_library("deck", ProductKeys::named("voyage", 1)).unwrap();
    assert_eq!(catalogue.settings[0].data.motion_alternatives, d.motion_alternatives);
    let library = Library::new(serde_json::from_slice(&serde_json::to_vec(&catalogue).unwrap()).unwrap()).unwrap();
    let p = library.compile(&recipe).unwrap();
    let r = play(p.clone(), true);
    let bytes = save(&r).unwrap();
    let limits = Limits { bytes: 1 << 18, ticks: 9 };
    let restored = load(p, &bytes, limits).unwrap();
    assert_eq!(first_difference(r.commits(), restored.commits()), None);
    let mut edited = d;
    edited.history.revision = 2;
    let (other, recipe) = edited.into_library("deck", ProductKeys::named("voyage", 1)).unwrap();
    let changed = Library::new(other).unwrap().compile(&recipe).unwrap();
    assert!(matches!(load(changed, &bytes, limits), Err(ArchiveError::WrongBuild)));
}

fn removable(day: u8) -> Draft {
    let mut d = selected(day, 1);
    d.space.anchors.push(Anchor { clearance: None, id: 4, position_cm: [200, 0, 0], evidence: vec![90] });
    d.motion.push(Track { id: 2, anchors: vec![4], keys: line(1), evidence: vec![90] });
    d.motion_alternatives.push(MotionAlternative::Absent { track: 2, evidence: vec![91] });
    d
}

#[test]
fn only_an_absent_group_can_lose_its_trajectory() {
    let d = removable(2);
    let early = d.review(1).unwrap();
    let late = d.review(2).unwrap();
    assert_eq!(early.map.frames.position(4, 8), Some([208, 0, 0]));
    assert_eq!(late.map.frames.position(4, 8), None);
    assert_eq!(late.map.dependencies["motion_absences[2]"], [91]);
    assert!(!late.map.dependencies.contains_key("motion[2]"));
    assert_eq!(early.changes_to(&late).unwrap().motion.removed, [2].into());
    let mut present = d.clone();
    present.space.anchors[0].evidence = vec![10];
    assert!(compile(&present).unwrap_err().to_string().contains("active member 4"));
    let mut partial = d.clone();
    partial.motion[1].anchors.push(3);
    assert!(compile(&partial).unwrap_err().to_string().contains("active member 3"));
    let mut gap = d;
    gap.motion_alternatives.pop();
    assert!(compile(&gap).unwrap_err().to_string().contains("motion[2]"));
}

#[test]
fn inactive_paths_still_need_valid_members_keys_and_evidence() {
    for (edit, why) in [
        "unknown track",
        "unknown assertion",
        "strictly increasing",
        "strictly increasing",
        "repeated track member",
        "repeated track member",
        "a track needs",
        "duplicate track",
        "needs evidence",
        "conflicting motion",
        "unknown assertion",
        "unknown or repeated",
        "strictly increasing",
        "conflicting motion",
    ]
    .iter()
    .enumerate()
    {
        let mut d = removable(2);
        let MotionAlternative::Translation { track, keys, evidence } = &mut d.motion_alternatives[1] else {
            unreachable!()
        };
        match edit {
            0 => *track = 404,
            1 => evidence.push(404),
            2 => keys[0].tick = 1,
            3 => keys[1].tick = 7,
            4 => d.motion[1].anchors.push(4),
            5 => d.motion[1].anchors.push(1),
            6 => d.motion[1].anchors.clear(),
            7 => d.motion.push(d.motion[1].clone()),
            8 => evidence.clear(),
            9 => *evidence = vec![10],
            10 => d.motion[0].evidence.push(404),
            11 => d.motion[1].anchors[0] = 404,
            12 => d.motion[0].keys.reverse(),
            _ => d.motion_alternatives.push(MotionAlternative::Absent { track: 2, evidence: vec![10] }),
        }
        let error = compile(&d).unwrap_err().to_string();
        assert!(error.contains(why), "edit {edit}: {error}");
    }
}

#[test]
fn admission_and_coordinate_bounds_apply_to_the_chosen_path() {
    let mut d = selected(1, 1);
    let MotionAlternative::Translation { keys, .. } = &mut d.motion_alternatives[0] else { unreachable!() };
    keys[1].offset_cm[2] = i64::MAX;
    assert!(d.review(1).is_ok());
    assert!(d.review(2).unwrap_err().to_string().contains("overflows anchor"));
    d.history.assertions.iter_mut().find(|a| a.id == 91).unwrap().approved = false;
    assert!(d.review(1).is_ok());
    assert!(d.review(2).unwrap_err().to_string().contains("unapproved invention"));
}

#[test]
fn changing_the_order_of_options_cannot_change_motion_or_testimony() {
    let mut d = selected(1, 1);
    let expected = play(compile(&d).unwrap(), true);
    d.motion_alternatives.reverse();
    let actual = play(compile(&d).unwrap(), true);
    assert_eq!(actual.model().frames(), expected.model().frames());
    assert_eq!(first_difference(expected.commits(), actual.commits()), None);
    let text = serde_json::to_string(&d).unwrap();
    let invalid = text.replace(r#""kind":"translation""#, r#""kind":"absent""#);
    assert!(Draft::from_json(&invalid).is_err());
    let original = Draft::from_json(include_str!("data/sighting.json")).unwrap();
    assert!(serde_json::to_value(original).unwrap().get("motion_alternatives").is_none());
}
