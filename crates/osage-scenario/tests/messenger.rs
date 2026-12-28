// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Transfer checks from research/18-mission-replay.md. Only the historical
//! contexts are sourced. These runs exercise message timing without combat.

use osage_scenario::{
    minds::Belief,
    mission::Status,
    run::{Run, RunError},
    *,
};

fn draft() -> Draft {
    Draft::from_json(include_str!("data/messenger.json")).unwrap()
}

#[test]
fn changing_battle_requires_a_new_root_even_with_identical_rules_and_revision() {
    let mut d = draft();
    let saved = d.clone();
    let preview = d.preview(1).unwrap();
    assert_eq!(preview.slice.date.year, -332);
    assert_eq!(preview.slice.date.month, None);
    assert_eq!(d.preview(2).unwrap().slice.date.year, -330);
    assert_eq!(d, saved);
    let gaugamela = Run::new(1, compile(&d).unwrap());
    d.brief.choice = Some(history::Choice { selected: 1, rationale: "Check isolation against Issus.".into() });
    let mut incoherent = d.clone();
    incoherent.brief.readings[0].when = None;
    assert!(matches!(compile(&incoherent), Err(BuildError::Invalid { path, .. }) if path == "reading[1]"));
    let issus = Run::new(1, compile(&d).unwrap());
    assert_eq!(issus.model().slice(), &preview.slice);
    assert!(matches!(gaugamela.restore(&issus.checkpoint(), 0), Err(RunError::WrongModel)));
}

#[test]
fn delayed_report_changes_the_runner_but_not_the_patrol() {
    let d = draft();
    let mut base = Run::new(1, compile(&d).unwrap());
    base.advance(Frame {
        control: vec![Control { actor: 30, manual: true }],
        orders: vec![Order::travel(30, 4)],
        ..Default::default()
    })
    .unwrap();
    let mut late = base
        .fork(
            2,
            "delay the report",
            Frame {
                changes: vec![Change { signal: 2, adjustment: Adjustment::Delay { extra: 2 } }],
                ..Default::default()
            },
        )
        .unwrap();
    base.advance(Frame::default()).unwrap();
    for tick in 1..d.duration {
        if tick > 1 {
            base.advance(Frame::default()).unwrap();
            late.advance(Frame::default()).unwrap();
        }
        let patrol = role_view(&base, 30).unwrap();
        assert_eq!(patrol.at, (tick >= 4).then_some(4));
        assert_eq!(role_view(&late, 30), Some(patrol));
        for (run, delivery) in [(&base, 2), (&late, 4)] {
            assert_eq!(run.state().belief(30, 5), Some(Belief::Unknown));
            let expected = if tick < delivery { Belief::Unknown } else { Belief::Known(2) };
            assert_eq!(run.state().belief(20, 5), Some(expected));
        }
    }
    for (run, delivery, status) in [(&base, 2, Status::Met { event: 2, tick: 5 }), (&late, 4, Status::Expired)] {
        assert!(heard_by(run, 30).next().is_none());
        assert!(heard_by(run, 20).map(|h| h.report.delivered).eq([delivery]));
        let arrivals = run.commits().flat_map(|c| &c.receipt.events).map(|e| (e.actor, e.place, e.tick));
        assert!(arrivals.eq([(30, 4, 4), (20, 2, delivery + 3)]));
        assert_eq!(run.commits().next_back().unwrap().receipt.outcomes[0].status, status);
    }
}

#[test]
fn the_drawing_is_selected_by_identity_and_date_and_only_that_edition_affects_play() {
    let mut d = draft();
    let a = d.preview(1).unwrap();
    let b = d.preview(2).unwrap();
    assert_eq!(a.site.unwrap().place, 101);
    assert_eq!(b.site.unwrap().place, 102);
    assert_eq!(a.space.anchors()[&1].position_cm, [1_000, 0, 0]);
    assert_eq!(b.space.anchors()[&1].position_cm, [0, 0, 0]);
    assert_eq!(a.dependencies["anchors[1]"], [1, 3]);
    assert_eq!(b.dependencies["anchors[1]"], [2, 3]);

    let model = compile(&d).unwrap();
    let mut run = Run::new(1, model.clone());
    simulate_until(&mut run, 9).unwrap();
    let tape = archive::save(&run).unwrap();
    let limits = archive::Limits { bytes: tape.len(), ticks: 9 };
    d.sites[0].points[1].position_cm[1] += 5;
    d.sites[1].points.reverse();
    d.sites.reverse();
    assert_eq!(compile(&d).unwrap(), model);
    let restored = archive::load(compile(&d).unwrap(), &tape, limits).unwrap();
    assert_eq!(restored.state(), run.state());
    d.sites[0].points[1].locator.push_str("-edited");
    assert!(matches!(archive::load(compile(&d).unwrap(), &tape, limits), Err(archive::Error::WrongBuild)));
}

#[test]
fn a_site_cannot_be_silently_substituted_or_promoted_to_a_survey() {
    use history::place::{Error, Kind};
    let mut d = draft();
    d.brief.readings[1].place_id = None;
    assert!(matches!(d.preview(2), Err(BuildError::Invalid{path,..}) if path == "sites"));
    d.brief.readings[1].place_id = Some(101);
    assert!(matches!(d.preview(2), Err(BuildError::Place(Error::Inactive { place: 101, .. }))));
    d.brief.readings[1].place_id = Some(102);
    d.sites[1].points[0].kind = Kind::Surveyed;
    assert!(matches!(d.preview(2), Err(BuildError::Place(Error::UnsupportedKind { point: 1, .. }))));
    d.sites[1].points[0].kind = Kind::Synthetic;
    let mut other = d.sites[1].clone();
    other.id = 4;
    d.sites.push(other);
    assert!(matches!(d.preview(2), Err(BuildError::Place(Error::Ambiguous { place: 102, .. }))));
    d.sites.pop();
    d.brief.readings[1].evidence = vec![3];
    assert!(matches!(d.preview(2), Err(BuildError::Invalid{path,..}) if path == "sites"));
}

#[test]
fn references_and_reserved_ids_are_checked_even_in_the_unused_drawing() {
    let mut d = draft();
    d.sites[0].points[0].evidence.push(404);
    assert!(matches!(d.preview(2), Err(BuildError::Invalid{path,..}) if path == "sites[1]"));
    d.sites[0].points[0].evidence.pop();
    d.sites[0].frame.origin.push_str("-edited");
    assert!(matches!(d.preview(2), Err(BuildError::Invalid{path,..}) if path == "sites"));
    d.sites[0].frame.id = "separate".to_string();
    d.preview(2).unwrap();
    assert!(matches!(d.preview(1), Err(BuildError::Invalid{path,..}) if path == "sites"));
    d.sites[0].points[0].id = 90;
    d.space.anchors.push(spatial::Anchor { clearance: None, id: 90, position_cm: [0; 3], evidence: vec![3] });
    assert!(matches!(d.preview(2), Err(BuildError::Invalid{path,..}) if path == "sites[1]"));
}
