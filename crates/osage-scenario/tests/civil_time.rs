// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Limits, load, save},
    history::{
        Calendar, Date, Period,
        civil::{Change as Shift, Moment, Rules, Time, Utc},
    },
    library::{Catalogue, Library, ProductKeys},
    mission::{Status, Timing},
    planning::{PeriodDecisions, Request},
    run::{Run, first_difference},
    *,
};

const DATE: Date = Date { year: 2025, month: 10, day: 26 };

fn local(hour: u8, minute: u8, second: u8, offset_seconds: Option<i32>) -> Moment {
    Moment::Local { time: Time { hour, minute, second }, offset_seconds }
}

fn courtyard(offset: i32) -> Draft {
    let mut d = Draft::from_json(include_str!("data/directions.json")).unwrap();
    d.history.date = DATE.into();
    let mut timing = d.history.assertions[0].clone();
    timing.id = 12;
    timing.property = "clock".into();
    timing.value = "The courier must arrive before the second occurrence of 02:30.".into();
    timing.rationale =
        Some("Invented deadline in a local clock exercise using the Paris 2025 autumn transition.".into());
    d.history.assertions.push(timing);
    let reading = &mut d.brief.readings[0];
    reading.period = "26 October 2025, invented local errand".into();
    reading.clock = Some(CivilPlan {
        rules: Rules {
            date: DATE,
            zone: "Europe/Paris".into(),
            edition: "2026e".into(),
            initial_offset_seconds: 7200,
            changes: vec![Shift {
                at: Utc { date: DATE, time: Time { hour: 1, minute: 0, second: 0 } },
                offset_seconds: 3600,
            }],
        },
        at: local(2, 29, 35, Some(offset)),
        evidence: vec![10, 12],
        access: vec![],
        cutoffs: vec![Cutoff { objective: 100, before: local(2, 30, 0, Some(3600)), evidence: vec![12] }],
    });
    d
}

fn clock(d: &mut Draft) -> &mut CivilPlan {
    d.brief.readings[0].clock.as_mut().unwrap()
}

fn simulate(d: &Draft) -> Run<Package> {
    let mut run = Run::new(1, compile(d).unwrap());
    run.advance(Frame {
        control: vec![Control { actor: 40, manual: true }],
        orders: vec![Order::travel(40, 2)],
        ..Frame::default()
    })
    .unwrap();
    simulate_until(&mut run, d.duration).unwrap();
    run
}

#[test]
fn the_two_identically_labelled_trips_have_different_time_left_but_the_same_personal_decisions() {
    let early = courtyard(7200);
    let late = courtyard(3600);
    let a = early.review(1).unwrap();
    let b = late.review(1).unwrap();
    let edits = a.changes_to(&b).unwrap();
    assert!(edits.timeline);
    assert_eq!(edits.objectives.modified, [100].into_iter().collect());
    assert!(edits.minds.is_empty() && edits.signals.is_empty() && edits.claims.is_empty());
    assert_eq!(a.objectives[&100].end, 100);
    assert_eq!(b.objectives[&100].end, 25);
    for (r, elapsed, end) in [(&a, 3625, 100), (&b, 25, 25)] {
        let t = r.map.timeline.as_ref().unwrap();
        assert_eq!(t.deadlines[&100].elapsed, elapsed);
        assert_eq!(t.deadlines[&100].end, end);
        let stamp = t.clock.at(25).unwrap().instant;
        assert_eq!(stamp.local, Time { hour: 2, minute: 30, second: 0 });
        assert!(r.map.resolved_context().contains(&format!("effective end {end}")));
    }
    let first = simulate(&early);
    let second = simulate(&late);
    assert_eq!(first.cut(), 130);
    assert_eq!(second.cut(), 130);
    for (x, y) in first.commits().zip(second.commits()) {
        let mut copy = x.receipt.clone();
        copy.outcomes.clone_from(&y.receipt.outcomes);
        assert_eq!(copy, y.receipt);
    }
    let met = diagnose(&first, 100).unwrap();
    assert!(matches!(met.outcome.status, Status::Met { tick: 25, .. }));
    assert_eq!(met.end, 100);
    let miss = diagnose(&second, 100).unwrap();
    assert_eq!(miss.end, 25);
    assert_eq!(miss.outcome.status, Status::Expired);
    assert_eq!(miss.candidates[0].tick, 25);
    assert_eq!(miss.candidates[0].timing, Timing::Late);
    assert_eq!(second.commits().nth(24).unwrap().receipt.outcomes[0].status, Status::Expired);
    assert_eq!(explain(&first, Cause::Objective(100)).unwrap().steps[&Cause::Objective(100)].assertions, [10, 12]);
    let program = first.model().program();
    assert_eq!(program.dependencies()["clock"], [10, 12]);
    assert_eq!(program.dependencies()["clock.cutoffs[100]"], [12]);
    // The invented constraint has an assertion ID but no documentary family.
    assert!(program.impact(12).inputs.is_empty());
    let bytes = save(&first).unwrap();
    let limits = Limits { bytes: bytes.len(), ticks: 130 };
    let restored = load(compile(&early).unwrap(), &bytes, limits).unwrap();
    assert_eq!(first_difference(first.commits(), restored.commits()), None);
    assert!(matches!(load(compile(&late).unwrap(), &bytes, limits), Err(archive::Error::WrongBuild)));
}

#[test]
fn utc_and_local_representations_select_the_same_evidence_and_events() {
    for (offset, hour) in [(7200, 0), (3600, 1)] {
        let d = courtyard(offset);
        let mut alternative = d.clone();
        clock(&mut alternative).at = Moment::Utc { date: DATE, time: Time { hour, minute: 29, second: 35 } };
        clock(&mut alternative).cutoffs[0].before =
            Moment::Utc { date: DATE, time: Time { hour: 1, minute: 30, second: 0 } };
        let other = Draft::from_json(&serde_json::to_string(&alternative).unwrap()).unwrap();
        let a = d.review(1).unwrap();
        let b = other.review(1).unwrap();
        assert_eq!(a.map.slice, b.map.slice);
        assert_eq!(a.map.timeline, b.map.timeline);
        assert_eq!(a.changes_to(&b).unwrap(), planning::Changes::default());
        let x = simulate(&d);
        let y = simulate(&other);
        assert_eq!(first_difference(x.commits(), y.commits()), None);
        let (c, r) = d.clone().into_library("clock", ProductKeys::named("two gates", 1)).unwrap();
        let library = Library::new(c).unwrap();
        assert_eq!(library.review(&r, 1).unwrap().map.timeline, a.map.timeline);
        assert_eq!(library.compile(&r).unwrap().program().timeline(), x.model().program().timeline());
    }
}

#[test]
fn neither_a_lost_hour_nor_imprecise_history_can_supply_a_deadline() {
    for case in 0..15 {
        let mut d = courtyard(3600);
        match case {
            0 => clock(&mut d).at = local(2, 29, 35, None),
            1 => clock(&mut d).cutoffs[0].before = local(2, 30, 0, None),
            2 => {
                let day = Date { year: 2025, month: 3, day: 30 };
                d.history.date = day.into();
                let t = clock(&mut d);
                t.rules.date = day;
                t.rules.changes[0].at.date = day;
                t.rules.initial_offset_seconds = 3600;
                t.rules.changes[0].offset_seconds = 7200;
            }
            3 => d.history.date.day = None,
            4 => d.history.calendar = Calendar::Julian,
            5 => clock(&mut d).rules.date.day = 25,
            6 => clock(&mut d).evidence.clear(),
            7 => clock(&mut d).cutoffs[0].evidence = vec![999],
            8 => clock(&mut d).cutoffs[0].objective = 99,
            9 => {
                let row = clock(&mut d).cutoffs[0].clone();
                clock(&mut d).cutoffs.push(row)
            }
            10 => clock(&mut d).cutoffs[0].before = local(2, 29, 35, Some(3600)),
            11 => clock(&mut d).cutoffs[0].before = local(2, 30, 0, Some(7200)),
            12 => d.objectives[0].end = 131,
            13 => d.objectives[0].start = 25,
            _ => clock(&mut d).at = local(23, 59, 50, None),
        }
        let err = d.review(1).unwrap_err();
        assert!(matches!(&err,BuildError::Invalid{path,..} if path.starts_with("clock")), "case {case}: {err}");
        if case < 2 {
            assert!(err.to_string().contains("[7200, 3600]"));
        }
        if case == 2 {
            assert!(err.to_string().contains("nonexistent"));
        }
        assert!(compile(&d).is_err());
    }
}

#[test]
fn the_date_specific_schedule_is_pinned_before_selecting_a_proposal() {
    let c: Catalogue = serde_json::from_str(include_str!("data/library.json")).unwrap();
    let l = Library::new(c).unwrap();
    let mut q: Request = serde_json::from_str(include_str!("data/request.json")).unwrap();
    let date = Date { year: 1902, month: 7, day: 1 };
    q.dates[2] = Period::from(date);
    q.decisions.push(PeriodDecisions {
        presence: vec![],
        period: date.into(),
        choices: vec![],
        relative: None,
        clock: Some(CivilPlan {
            rules: Rules {
                zone: "Fictional local clock".into(),
                edition: "exercise/1".into(),
                date,
                initial_offset_seconds: 0,
                changes: vec![],
            },
            at: local(12, 0, 0, None),
            evidence: vec![10],
            access: vec![],
            cutoffs: vec![Cutoff { objective: 5, before: local(12, 0, 8, None), evidence: vec![10] }],
        }),
    });
    let plan = l.plan(&q).unwrap();
    for row in plan.candidates() {
        let review = row.review.as_ref().unwrap();
        assert_eq!(review.map.timeline.is_some(), row.id == 3);
        assert_eq!(review.objectives[&5].end, if row.id == 3 { 8 } else { 9 });
    }
    let approved = l.choose(plan.proposal(), 3, "Try the short window").unwrap();
    let mut r = Run::new(1, l.compile(&approved).unwrap());
    simulate_until(&mut r, 24).unwrap();
    let diagnosis = diagnose(&r, 5).unwrap();
    assert_eq!(diagnosis.outcome.status, Status::Expired);
    assert_eq!(diagnosis.candidates[0].tick, 8);
    let mut edited = plan.proposal().clone();
    let rules = edited.brief.readings[2].clock.as_mut().unwrap();
    rules.rules.edition = "exercise/2".into();
    assert!(l.choose(&edited, 3, "Stale review").is_err());
    let mut edited = approved;
    edited.brief.readings[2].clock.as_mut().unwrap().cutoffs[0].before = local(12, 0, 9, None);
    assert!(l.compile(&edited).is_err());
    q.decisions[0].clock.as_mut().unwrap().evidence.clear();
    let bad = l.plan(&q).unwrap();
    assert_eq!(bad.candidates().iter().filter(|r| r.review.is_err()).map(|r| r.id).collect::<Vec<_>>(), [3]);
    assert!(bad.choose(3, "Missing evidence").is_err());
    assert!(bad.choose(4, "A different date").is_ok());
}

#[test]
fn the_effective_window_constrains_producers_and_predecessors() {
    let mut d = courtyard(3600);
    d.space.people[0].enters = 25;
    assert!(matches!(compile(&d),Err(BuildError::Mission(msg)) if msg.contains("no matching producer present")));
    let mut d = courtyard(3600);
    let mut predecessor = d.objectives[0].clone();
    predecessor.id = 99;
    predecessor.start = 25;
    d.objectives[0].after = vec![99];
    d.objectives.push(predecessor);
    assert!(matches!(compile(&d),Err(BuildError::Mission(msg)) if msg.contains("unreachable deadline")));
    let mut scaled = courtyard(3600);
    scaled.ticks_per_second = 3;
    let review = scaled.review(1).unwrap();
    assert_eq!(review.objectives[&100].end, 75);
    assert_eq!(review.map.timeline.unwrap().clock.at(74).unwrap().sub_tick, 2);
}

#[test]
fn a_revised_source_of_an_invented_cutoff_is_listed_for_review() {
    let c: Catalogue = serde_json::from_str(include_str!("data/library.json")).unwrap();
    let mut recipe: library::Recipe = serde_json::from_str(include_str!("data/recipe.json")).unwrap();
    let date = Date { year: 1901, month: 7, day: 1 };
    let reading = &mut recipe.brief.readings[1];
    reading.when = Some(date.into());
    reading.clock = Some(CivilPlan {
        rules: Rules {
            zone: "Exercise local clock".into(),
            edition: "1".into(),
            date,
            initial_offset_seconds: 0,
            changes: vec![],
        },
        at: local(12, 0, 0, None),
        evidence: vec![10],
        // The extra constraint depends on the opening in the plan.
        access: vec![],
        cutoffs: vec![Cutoff { objective: 5, before: local(12, 0, 8, None), evidence: vec![10, 12] }],
    });
    let package = Library::new(c).unwrap().compile(&recipe).unwrap();
    let impact = package.program().impact(80);
    assert!(impact.inputs.contains("clock.cutoffs[5]"));
    assert!(!impact.inputs.contains("clock"));
}

fn timed_gate(offset: i32) -> Draft {
    let mut d = courtyard(offset);
    let duty = d.history.assertions.last_mut().unwrap();
    duty.value = "Courier gate timetable for the two readings of half past two".into();
    duty.rationale = Some("Invented passage and shifts for a clock exercise".into());
    let t = clock(&mut d);
    t.evidence = vec![10];
    t.cutoffs.clear();
    t.access = vec![AccessHours {
        link: 1,
        evidence: vec![12],
        intervals: vec![
            CivilInterval { opens: local(2, 29, 20, Some(7200)), closes: local(2, 30, 0, Some(7200)) },
            CivilInterval { opens: local(2, 29, 30, Some(3600)), closes: local(2, 29, 59, Some(3600)) },
            CivilInterval { opens: local(2, 30, 5, Some(3600)), closes: local(2, 30, 17, Some(3600)) },
        ],
    }];
    d
}

#[test]
fn the_same_decision_at_the_same_clock_label_meets_different_gate_hours() {
    use spatial::Opening;
    let a = timed_gate(7200);
    let b = timed_gate(3600);
    let changes = a.review(1).unwrap().changes_to(&b.review(1).unwrap()).unwrap();
    assert!(changes.timeline);
    assert_eq!(changes.links.modified, [1].into_iter().collect());
    assert!(changes.objectives.is_empty() && changes.minds.is_empty() && changes.signals.is_empty());
    let early = simulate(&a);
    let late = simulate(&b);
    let (a, b) = (early.commits().nth(13).unwrap(), late.commits().nth(13).unwrap());
    assert_eq!(a.receipt.attempts[0].proposal, b.receipt.attempts[0].proposal);
    assert_eq!(a.receipt.attempts[0].order, b.receipt.attempts[0].order);
    for (run, depart, arrive, spans) in [
        (&early, 13, 25, vec![Opening { opens: 0, closes: 25 }]),
        (&late, 30, 42, vec![Opening { opens: 0, closes: 24 }, Opening { opens: 30, closes: 42 }]),
    ] {
        let p = run.model().program();
        let timeline = p.timeline().unwrap();
        assert_eq!(timeline.access[&1].openings, spans);
        assert_eq!(p.dependencies()["clock.access[1]"], [12]);
        assert_eq!(p.dependencies()["links[1]"], [10, 12]);
        assert_eq!(p.dependencies()["links[2]"], [10]);
        let commit = run.commits().nth(13).unwrap();
        let route = commit.receipt.attempts[0].result.as_ref().unwrap();
        assert_eq!(route.crossings, [spatial::Crossing { link: 1, depart, arrive }]);
        let cause = Cause::Attempt { actor: 10, tick: 13 };
        assert_eq!(explain(run, cause).unwrap().steps[&cause].assertions, [10, 12]);
        assert!(matches!(diagnose(run, 100).unwrap().outcome.status, Status::Met { tick, .. } if tick == arrive));
        assert!(timeline.report().contains(&format!(", {arrive})")));
    }
}

#[test]
fn the_fold_is_resolved_before_clipping_and_utc_is_equivalent() {
    let mut d = timed_gate(3600);
    let origin = local(2, 59, 57, Some(7200));
    let t = clock(&mut d);
    t.at = origin;
    t.access[0].intervals =
        vec![CivilInterval { opens: local(2, 59, 55, Some(7200)), closes: local(2, 0, 12, Some(3600)) }];
    d.ticks_per_second = 3;
    let local_map = d.preview(1).unwrap();
    assert_eq!(local_map.space.links()[&1].openings, Some(vec![spatial::Opening { opens: 0, closes: 45 }]));
    let mut utc = d.clone();
    clock(&mut utc).access[0].intervals = vec![CivilInterval {
        opens: Moment::Utc { date: DATE, time: Time { hour: 0, minute: 59, second: 55 } },
        closes: Moment::Utc { date: DATE, time: Time { hour: 1, minute: 0, second: 12 } },
    }];
    let utc_map = utc.preview(1).unwrap();
    assert_eq!(local_map.timeline, utc_map.timeline);
    let from_clock = simulate(&d);
    let from_utc = simulate(&utc);
    assert_eq!(first_difference(from_clock.commits(), from_utc.commits()), None);
    let mut manual = d.clone();
    manual.brief.readings[0].clock = None;
    manual.space.links[0].openings = Some(vec![spatial::Opening { opens: 0, closes: 45 }]);
    manual.space.links[0].evidence.push(12);
    assert_eq!(first_difference(from_clock.commits(), simulate(&manual).commits()), None);
    let archive = save(&from_clock).unwrap();
    let limits = Limits { bytes: archive.len(), ticks: 130 };
    let restored = load(compile(&d).unwrap(), &archive, limits).unwrap();
    assert_eq!(first_difference(from_clock.commits(), restored.commits()), None);
    clock(&mut d).access[0].intervals.clear();
    assert!(matches!(load(compile(&d).unwrap(), &archive, limits), Err(archive::Error::WrongBuild)));
}

#[test]
fn unselected_or_malformed_access_is_never_an_all_day_opening() {
    for case in 0..11 {
        let mut d = timed_gate(3600);
        match case {
            0 => clock(&mut d).access[0].link = 999,
            1 => clock(&mut d).access[0].evidence.clear(),
            2 => clock(&mut d).access[0].evidence.push(999),
            3 => {
                let row = clock(&mut d).access[0].clone();
                clock(&mut d).access.push(row);
            }
            4 => clock(&mut d).access[0].intervals[0].opens = local(2, 29, 59, None),
            5 => clock(&mut d).access[0].intervals[0].opens = local(2, 29, 50, Some(3600)),
            6 => clock(&mut d).access[0].intervals[0].opens = local(2, 30, 0, Some(7200)),
            7 => d.space.links[0].evidence.clear(),
            8 => d.space.links[0].openings = Some(vec![spatial::Opening { opens: 8, closes: 7 }]),
            9 => {
                d.history.assertions.last_mut().unwrap().valid_from.year = 2026;
                d.space.links[0].evidence = vec![12];
                clock(&mut d).access[0].evidence = vec![10];
            }
            _ => {
                let day = Date { year: 2025, month: 3, day: 30 };
                d.history.date = day.into();
                let t = clock(&mut d);
                t.rules.date = day;
                t.rules.changes[0].at.date = day;
                t.rules.initial_offset_seconds = 3600;
                t.rules.changes[0].offset_seconds = 7200;
                t.at = local(1, 59, 59, None);
            }
        }
        let err = d.preview(1).unwrap_err();
        assert!(
            matches!(&err,BuildError::Invalid{path,..} if path.starts_with("clock.access"))
                || matches!(&err, BuildError::Space(_)),
            "case {case}: {err}"
        );
        if case == 10 {
            assert!(err.to_string().contains("nonexistent"));
        }
    }
}

#[test]
fn intersection_with_drawn_hours_can_close_the_passage_for_every_traveller() {
    let mut d = timed_gate(3600);
    d.space.links[0].openings = Some(vec![spatial::Opening { opens: 24, closes: 36 }]);
    let map = d.preview(1).unwrap();
    assert_eq!(map.space.links()[&1].openings, Some(vec![]));
    assert!(map.resolved_context().contains("Effective ticks · closed"));
    assert!(!map.space.scope(130, &[10], &Default::default()).unwrap().links.contains(&1));
    let run = simulate(&d);
    assert_eq!(run.commits().nth(13).unwrap().receipt.attempts[0].result, Err(Refusal::NoPath));
    assert_eq!(diagnose(&run, 100).unwrap().outcome.status, Status::Expired);
    d.space.required.push(spatial::Trip { actor: 10, to: 3, depart: 13, before: 43 });
    assert!(matches!(compile(&d), Err(BuildError::Space(spatial::BuildError::ImpossibleTrip(_)))));
    d.space.links[0].openings = None;
    let p = compile(&d).unwrap();
    assert_eq!(p.program().space().witnesses()[&d.space.required[0]].arrival, 42);
    clock(&mut d).access[0].intervals.clear();
    assert!(matches!(compile(&d), Err(BuildError::Space(spatial::BuildError::ImpossibleTrip(_)))));
}

#[test]
fn an_access_rule_applies_to_one_direction_of_a_generated_door_before_review() {
    let c: Catalogue = serde_json::from_str(include_str!("data/library.json")).unwrap();
    let mut recipe: library::Recipe = serde_json::from_str(include_str!("data/recipe.json")).unwrap();
    let l = Library::new(c).unwrap();
    let date = Date { year: 1901, month: 7, day: 1 };
    recipe.brief.readings[1].when = Some(date.into());
    let original = l.review(&recipe, 2).unwrap();
    recipe.brief.readings[1].clock = Some(CivilPlan {
        rules: Rules {
            zone: "Exercise local clock".into(),
            edition: "1".into(),
            date,
            initial_offset_seconds: 0,
            changes: vec![],
        },
        at: local(12, 0, 0, None),
        evidence: vec![10],
        cutoffs: vec![],
        access: vec![AccessHours {
            link: 11,
            intervals: vec![CivilInterval { opens: local(12, 0, 7, None), closes: local(12, 0, 11, None) }],
            evidence: vec![12],
        }],
    });
    let revised = l.review(&recipe, 2).unwrap();
    let diff = original.changes_to(&revised).unwrap();
    assert_eq!(diff.links.modified, [11].into_iter().collect());
    assert_eq!(original.map.sight, revised.map.sight);
    let p = l.compile(&recipe).unwrap();
    let space = p.program().space();
    assert_eq!(space.route(30, 1, 2, 0).unwrap().arrival, 11);
    assert_eq!(space.route(30, 2, 1, 0).unwrap().arrival, 4);
    assert!(space.route(20, 1, 2, 0).is_none());
    let impact = p.program().impact(80);
    assert!(impact.inputs.contains("clock.access[11]"));
    assert!(impact.inputs.contains("links[11]"));
    let mut run = Run::new(1, p);
    simulate_until(&mut run, 24).unwrap();
    let diag = diagnose(&run, 5).unwrap();
    assert_eq!(diag.outcome.status, Status::Expired);
    assert_eq!(diag.candidates[0].tick, 11);
}
