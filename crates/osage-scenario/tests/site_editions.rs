// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Error as ArchiveError, Limits, load, save},
    history::{Date, Period, Source, lineage::Record, place},
    library::{Catalogue, Library, Recipe},
    minds::Belief,
    mission::Status,
    planning::Request,
    run::{Run, first_difference},
    spatial::sight::Visibility,
    *,
};

const LIMITS: Limits = Limits { bytes: 1 << 20, ticks: 30 };

fn month(month: u8) -> Period {
    Period { year: 1902, month: Some(month), day: None }
}

fn request() -> Request {
    let mut q: Request = serde_json::from_str(include_str!("data/request.json")).unwrap();
    q.dates = vec![month(6), month(7)];
    q
}

fn drawings() -> Catalogue {
    let mut c: Catalogue = serde_json::from_str(include_str!("data/library.json")).unwrap();
    let setting = &mut c.settings[1].data;
    let original = setting.sites.remove(0);
    for (month, id, east) in [(6, 90, 450), (7, 91, 451)] {
        let mut site = original.clone();
        site.id = id - 80;
        site.edition_assertion = Some(id);
        site.points[1].position_cm[0] = east;
        let (subject, property, value) = site.edition_fields();
        let mut plan = setting.history.assertions[0].clone();
        plan.id = id;
        plan.subject = subject;
        plan.property = property.into();
        plan.value = value;
        plan.valid_from = Date { year: 1902, month, day: 1 }.into();
        plan.valid_until = Some(Date { year: 1902, month: month + 1, day: 1 }.into());
        // The source is this synthetic drawing. It says nothing about a real landscape.
        plan.status = history::Status::Supported;
        plan.rationale = None;
        plan.source = Some(Source {
            locator: format!("test drawing {id}"),
            revision: "1".into(),
            rights: "fixture".into(),
            approved: true,
        });
        setting.history.assertions.push(plan);
        setting.lineage.push(Record { assertion: id, origin: Some(id + 100), requires: vec![], corroborated: false });
        setting.sites.push(site);
    }
    c
}

fn play(p: Package) -> Run<Package> {
    let ticks = p.duration();
    let mut run = Run::new(1, p);
    simulate_until(&mut run, ticks).unwrap();
    run
}

#[test]
fn same_name_and_road_a_centimetre_changes_the_sighting_and_the_relay() {
    let encoded = serde_json::to_string(&drawings()).unwrap();
    let library = Library::new(serde_json::from_str(&encoded).unwrap()).unwrap();
    let plan = library.plan(&request()).unwrap();
    let a = plan.candidates()[0].review.as_ref().unwrap();
    let b = plan.candidates()[1].review.as_ref().unwrap();
    let change = a.changes_to(b).unwrap();
    assert!(change.site && !change.frame && !change.grid);
    assert!(change.links.modified.is_empty() && change.access.is_empty());
    assert_eq!(change.points.modified, [1, 2].into()); // Both cite a new plan.
    assert_eq!(a.map.reading.place, b.map.reading.place);
    let mut archived: Option<Vec<u8>> = None;
    for (i, label, drawing, visible) in [(1, 90, 10, true), (2, 91, 11, false)] {
        let chosen = plan.choose(i, "Use the drawing from this month").unwrap();
        let review = library.review(&chosen, i).unwrap();
        assert_eq!(review.map.reading.evidence, [1, label]);
        assert!(review.map.resolved_context().contains(&format!("site {drawing} · edition #{label}")));
        let site = review.map.site.as_ref().unwrap();
        assert_eq!(site.identity, 1);
        assert!(site.report().contains(&format!("Site edition · assertion #{label}")));
        let package = library.compile(&chosen).unwrap();
        let p = package.program();
        assert_eq!(p.dependencies()[&format!("sites[{drawing}]")], [1, label]);
        assert_eq!(p.dependencies()["anchors[2]"], [1, 10, label]);
        let impact = p.impact(label + 100);
        for key in [format!("sites[{drawing}]"), format!("reading[{i}]"), "anchors[1]".into(), "anchors[2]".into()] {
            assert!(impact.inputs.contains(&key));
        }
        let run = play(package.clone());
        let sight = run.commits().nth(1).unwrap().receipt.sights[0].visibility;
        let status = diagnose(&run, 5).unwrap().outcome.status;
        if visible {
            assert_eq!(sight, Visibility::Clear);
            assert_eq!(run.state().belief(30, 50), Some(Belief::Known(2)));
            assert_eq!(status, Status::Met { tick: 8, event: 1 });
            let proof = explain(&run, Cause::Observation(1)).unwrap();
            assert!(proof.steps[&Cause::Observation(1)].assertions.contains(&label));
        } else {
            assert_eq!(sight, Visibility::OutsideRange);
            assert_eq!(run.state().belief(30, 50), Some(Belief::Unknown));
            assert_eq!(status, Status::Expired);
            assert!(explain(&run, Cause::Observation(1)).is_none());
        }
        // Independent, single-plan inputs keep the same explicit proof.
        let mut fixed = drawings();
        fixed.settings[1].data.sites.retain(|s| s.id == drawing);
        let single = Library::new(fixed).unwrap();
        let model = single.plan(&request()).unwrap().choose(i, "Use only one plan").unwrap();
        let expected = play(single.compile(&model).unwrap());
        assert_eq!(first_difference(expected.commits(), run.commits()), None);
        let bytes = save(&run).unwrap();
        let restored = load(package.clone(), &bytes, LIMITS).unwrap();
        assert_eq!(first_difference(restored.commits(), run.commits()), None);
        if let Some(other) = archived.take() {
            assert!(matches!(load(package, &other, LIMITS), Err(ArchiveError::WrongBuild)));
        }
        archived = Some(bytes);
    }
}

#[test]
fn no_unqualified_fallback_no_partial_year_and_no_broken_inactive_reference() {
    let mut q = request();
    q.dates.extend([month(8), Period { year: 1902, month: None, day: None }]);
    let library = Library::new(drawings()).unwrap();
    let plan = library.plan(&q).unwrap();
    assert!(matches!(plan.candidates()[0].review, Err(BuildError::History(_))));
    assert!(matches!(plan.candidates()[3].review, Err(BuildError::Place(place::Error::Inactive { .. }))));
    assert_eq!(plan.proposal().brief.readings.len(), 2);
    for edit in 0..5 {
        let mut c = drawings();
        let s = &mut c.settings[1].data;
        match edit {
            0 => s.sites[1].edition_assertion = None,
            1 => s.sites[1].edition_assertion = Some(90),
            2 => s.sites[1].edition_assertion = Some(404),
            3 => s.sites[1].frame.id = "unrelated/1".into(),
            _ => s.sites[1].edition_assertion = Some(10),
        }
        let l = Library::new(c).unwrap();
        assert!(l.plan(&request()).unwrap().proposal().brief.readings.is_empty(), "edit {edit}");
    }
}

#[test]
fn selected_plan_survives_an_identity_change() {
    let mut c = drawings();
    let s = &mut c.settings[1].data;
    let july = Date { year: 1902, month: 7, day: 1 };
    let mut prior = s.history.assertions[0].clone();
    prior.id = 92;
    prior.valid_until = Some(july.into());
    s.history.assertions[0].valid_from = july.into();
    s.history.assertions.push(prior);
    // July's plan still cites June's identity. Drawing 10 has the
    // current identity but no link to the selected plan.
    s.sites[1].identity = 92;
    s.sites[0].edition_assertion = None;
    let mut q = request();
    q.dates = vec![month(7)];
    let mut recipe: Recipe = serde_json::from_str(include_str!("data/channel.json")).unwrap();
    recipe.brief.readings[2].when = Some(month(7));
    let library = Library::new(c.clone()).unwrap();
    let plan = library.plan(&q).unwrap();
    let error = plan.candidates()[0].review.as_ref().unwrap_err();
    assert!(matches!(error, BuildError::Place(place::Error::InvalidEdition { site: 10, assertion: 91 })));
    assert_eq!(error.to_string(), "sites: assertion 91 does not identify the edition and frame of site 10");
    assert!(plan.proposal().brief.readings.is_empty());
    assert_eq!(library.compile(&recipe).unwrap_err().to_string(), error.to_string());

    // Restore both links. The author sees exactly the evidence used by the package.
    let s = &mut c.settings[1].data;
    s.sites[0].identity = 92;
    s.sites[0].edition_assertion = Some(90);
    s.sites[1].identity = 1;
    let library = Library::new(c).unwrap();
    let plan = library.plan(&q).unwrap();
    assert_eq!(plan.candidates()[0].review.as_ref().unwrap().map.reading.evidence, [1, 91]);
    let package = library.compile(&recipe).unwrap();
    assert_eq!(package.program().dependencies()["sites[11]"], [1, 91]);
}

#[test]
fn an_explicit_recipe_can_cite_the_identity_but_cannot_select_an_outdated_drawing() {
    let library = Library::new(drawings()).unwrap();
    let mut recipe: Recipe = serde_json::from_str(include_str!("data/channel.json")).unwrap();
    recipe.brief.readings[2].when = Some(month(7));
    let package = library.compile(&recipe).unwrap();
    assert_eq!(package.program().site().unwrap().edition_assertion, Some(91));
    recipe.brief.readings[2].evidence.push(90);
    assert!(library.compile(&recipe).is_err());
}

#[test]
fn the_same_day_under_two_admissible_changeovers_preserves_both_reasons() {
    use history::{Diagnostic, Presence};
    use planning::PeriodDecisions;
    let mut c = drawings();
    for a in &mut c.settings[1].data.history.assertions {
        match a.id {
            90 => a.valid_until = Some(month(7)),
            91 => a.valid_from = month(7),
            _ => {}
        }
    }
    let library = Library::new(c).unwrap();
    let mut q = request();
    let period = Period { day: Some(15), ..month(7) };
    q.dates[1] = period;
    let pending = library.plan(&q).unwrap();
    assert!(
        pending.candidates()[0]
            .review
            .as_ref()
            .unwrap()
            .map
            .resolved_context()
            .contains("#90 · certain for this period")
    );
    let Err(BuildError::History(errors)) = &pending.candidates()[1].review else {
        panic!("expected undecided July claims")
    };
    assert!(matches!(
        errors.as_slice(),
        [Diagnostic::UncertainCoverage { id: 90, .. }, Diagnostic::UncertainCoverage { id: 91, .. }]
    ));
    assert!(pending.choose(2, "Prefer this day").is_err());
    let propose = |first: bool, reason: &str| {
        let mut req = q.clone();
        let presence = [90, 91]
            .map(|assertion| Presence {
                assertion,
                period,
                present: (assertion == 90) == first,
                approved: true,
                rationale: reason.into(),
            })
            .to_vec();
        req.decisions.push(PeriodDecisions { period, choices: vec![], presence, clock: None, relative: None });
        library.plan(&req).unwrap()
    };
    let before = propose(true, "Try a later replacement");
    let after = propose(false, "Try an earlier replacement");
    let repeat = propose(true, "Independently test the first drawing");
    let a = before.candidates()[1].review.as_ref().unwrap();
    let b = after.candidates()[1].review.as_ref().unwrap();
    assert_eq!(a.map.reading.place, b.map.reading.place);
    assert_eq!(a.map.slice.date, b.map.slice.date);
    let diff = a.changes_to(b).unwrap();
    assert!(diff.site && diff.minds.is_empty() && diff.objectives.is_empty() && diff.access.is_empty());
    assert_eq!(diff.assumptions.modified, [90, 91].into());
    let reason_only = a.changes_to(repeat.candidates()[1].review.as_ref().unwrap()).unwrap();
    assert_eq!(reason_only.assumptions.modified, [90, 91].into());
    assert!(reason_only.claims.is_empty() && !reason_only.site);
    let mut saved: Option<Vec<u8>> = None;
    for (plan, active, omitted) in [(&before, 90, 91), (&after, 91, 90), (&repeat, 90, 91)] {
        let bytes = serde_json::to_vec(plan.proposal()).unwrap();
        let proposal: Recipe = serde_json::from_slice(&bytes).unwrap();
        let selected = library.choose(&proposal, 2, "Review this possible setting").unwrap();
        let mut edited = proposal.clone();
        edited.brief.readings[1].presence[0].rationale.push('!');
        assert!(
            matches!(library.choose(&edited,2,"Use edited text"),Err(BuildError::Invalid{path,..}) if path=="review")
        );
        let review = library.review(&selected, 2).unwrap();
        let context = review.map.resolved_context();
        assert!(context.contains(&format!("#{active} · assumed present")));
        assert!(context.contains(&format!("#{omitted} · assumed absent")));
        assert!(context.contains(&review.map.slice.assumptions[&omitted].decision.rationale));
        assert_eq!(review.map.slice.dated_status(active), Some(history::Status::Invented));
        assert!(!review.map.lineage.complete(active));
        assert!(!review.map.slice.contains(omitted));
        let package = library.compile(&selected).unwrap();
        let run = play(package.clone());
        let sight = run.commits().nth(1).unwrap().receipt.sights[0].visibility;
        let belief = run.state().belief(30, 50);
        let status = diagnose(&run, 5).unwrap().outcome.status;
        println!("July 15 drawing {active} · {sight:?} · {belief:?} · {status:?}");
        if active == 90 {
            assert_eq!(sight, Visibility::Clear);
            assert_eq!(belief, Some(Belief::Known(2)));
            assert_eq!(status, Status::Met { tick: 8, event: 1 });
        } else {
            assert_eq!(sight, Visibility::OutsideRange);
            assert_eq!(belief, Some(Belief::Unknown));
            assert_eq!(status, Status::Expired);
        }
        let bytes = save(&run).unwrap();
        let restored = load(package.clone(), &bytes, LIMITS).unwrap();
        assert_eq!(first_difference(restored.commits(), run.commits()), None);
        if let Some(first) = &saved {
            assert!(matches!(load(package, first, LIMITS), Err(ArchiveError::WrongBuild)));
        } else {
            saved = Some(bytes);
        }
    }
}

#[test]
fn one_refit_selects_the_drawing_and_panel_together() {
    use history::{Presence, Transition};
    use planning::PeriodDecisions;
    use spatial::sight::Barrier;

    let mut c = drawings();
    let setting = &mut c.settings[1].data;
    // Keep both targets within range. Only the panel can block the report.
    setting.sites[1].points[1].position_cm[0] = 449;
    let h = &mut setting.history;
    for a in &mut h.assertions {
        match a.id {
            90 => a.valid_until = Some(month(7)),
            91 => a.valid_from = month(7),
            _ => {}
        }
    }
    for (id, plan, value) in [(92, 90, "in place"), (93, 91, "removed")] {
        let dates = h.assertions.iter().find(|a| a.id == plan).unwrap();
        h.assertions.push(history::Assertion {
            id,
            subject: 700,
            property: "panel".into(),
            value: value.into(),
            valid_from: dates.valid_from,
            valid_until: dates.valid_until,
            rationale: Some("Fictional panel in one version of the refit".into()),
            ..h.assertions[0].clone()
        });
    }
    setting.barriers.push(Barrier { id: 700, min_cm: [150, 0, 0], max_cm: [150, 100, 400], evidence: vec![10, 92] });
    setting.barrier_absences.push(BarrierAbsence { barrier: 700, evidence: vec![10, 93] });
    let independent = Library::new(c.clone()).unwrap();
    c.settings[1].data.history.transitions.push(Transition {
        id: 71,
        starts: vec![93, 91],
        ends: vec![92, 90],
        known_from: 1,
        known_until: None,
        approved: true,
        rationale: "Both changes belong to one fictional refit".into(),
    });
    let encoded = serde_json::to_vec(&c).unwrap();
    let linked = Library::new(serde_json::from_slice(&encoded).unwrap()).unwrap();
    let period = Period { day: Some(15), ..month(7) };
    let ask = |rows: &[(u64, bool)]| {
        let mut q = request();
        q.dates[1] = period;
        let presence = rows
            .iter()
            .map(|&(assertion, present)| Presence {
                assertion,
                present,
                period,
                rationale: "Test the refit on either side of the visit".into(),
                approved: true,
            })
            .collect();
        q.decisions.push(PeriodDecisions { period, choices: vec![], presence, clock: None, relative: None });
        q
    };
    let mixed = ask(&[(90, true), (91, false), (92, false), (93, true)]);
    assert!(independent.plan(&mixed).unwrap().choose(2, "Independent records").is_ok());
    let refused = linked.plan(&mixed).unwrap();
    assert!(refused.candidates()[0].review.is_ok());
    assert!(matches!(refused.choose(2,"Mix accounts"),Err(BuildError::History(errors))
        if matches!(errors.as_slice(),[history::Diagnostic::InconsistentChronology{..}])));

    let mut previous: Option<(planning::Review, Vec<u8>)> = None;
    for old in [true, false] {
        let one = ask(&[(90, old)]);
        assert!(independent.plan(&one).unwrap().choose(2, "Missing decisions").is_err());
        let plan = linked.plan(&one).unwrap();
        let original: Recipe = serde_json::from_slice(&serde_json::to_vec(plan.proposal()).unwrap()).unwrap();
        let chosen = linked.choose(&original, 2, "Visit in July").unwrap();
        let review = linked.review(&chosen, 2).unwrap();
        let context = review.map.resolved_context();
        assert!(context.contains("Transition 71 · ends [90, 92] · starts [91, 93]"));
        assert!(context.contains("one fictional refit"));
        assert!(context.contains(if old { "#92 · implied present" } else { "#92 · implied absent" }));
        assert!(!context.contains("#92 · certain"));
        let slice = linked.resolve_history(&chosen, 2).unwrap();
        assert_eq!(slice, review.map.slice);
        assert_eq!(slice.assumptions.len(), 1);
        assert_eq!(slice.implied.len(), 3);
        assert_eq!(slice.implied[&91].present, !old);
        assert_eq!(slice.implied[&92].present, old);
        assert_eq!(slice.implied[&93].present, !old);
        let package = linked.compile(&chosen).unwrap();
        let run = play(package.clone());
        let check = ask(&[(90, old), (91, !old), (92, old), (93, !old)]);
        let manual = independent.plan(&check).unwrap().choose(2, "Visit in July").unwrap();
        let manual = independent.compile(&manual).unwrap();
        let fixed = play(manual.clone());
        assert_eq!(first_difference(fixed.commits(), run.commits()), None);
        let sight = run.commits().nth(1).unwrap().receipt.sights[0].visibility;
        let belief = run.state().belief(30, 50);
        let status = diagnose(&run, 5).unwrap().outcome.status;
        println!("July 15 · one decision, three implications · {sight:?} · {belief:?} · {status:?}");
        if old {
            assert_eq!(sight, Visibility::Blocked(700));
            assert_eq!(belief, Some(Belief::Unknown));
            assert_eq!(status, Status::Expired);
        } else {
            assert_eq!(sight, Visibility::Clear);
            assert_eq!(belief, Some(Belief::Known(2)));
            assert_eq!(status, Status::Met { tick: 8, event: 1 });
        }
        let bytes = save(&run).unwrap();
        assert!(matches!(load(manual, &bytes, LIMITS), Err(ArchiveError::WrongBuild)));
        let restored = load(package.clone(), &bytes, LIMITS).unwrap();
        assert_eq!(first_difference(restored.commits(), run.commits()), None);
        if let Some((prior, archived)) = previous.take() {
            let diff = prior.changes_to(&review).unwrap();
            assert!(diff.site && diff.minds.is_empty() && diff.objectives.is_empty() && diff.access.is_empty());
            assert_eq!(diff.barriers.removed, [700].into());
            assert_eq!(diff.transitions.modified, [71].into());
            assert_eq!(diff.assumptions.modified, [90].into());
            assert_eq!(diff.implied.modified, [91, 92, 93].into());
            assert!(matches!(load(package, &archived, LIMITS), Err(ArchiveError::WrongBuild)));
        }
        previous = Some((review, bytes));
        let mut edited = c.clone();
        edited.settings[1].data.history.transitions[0].rationale.push('!');
        let revised = Library::new(edited).unwrap();
        assert!(matches!(revised.choose(&original,2,"After edit"),Err(BuildError::Invalid{path,..}) if path=="review"));
        assert!(revised.resolve_history(&chosen, 2).is_err());
    }
}
