// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Error as ArchiveError, Limits, load, save},
    history::{
        Calendar,
        relative::{Choice as Pin, Mark, Sequence, Span, Window},
    },
    library::{Catalogue, Library},
    minds::Belief,
    mission::Status,
    planning::{PeriodDecisions, Request},
    relative::{Access, Cutoff as Limit, Interval, Plan, Watch},
    run::{Run, first_difference},
    spatial::Opening,
    *,
};

const LIMITS: Limits = Limits { bytes: 1 << 20, ticks: 200 };

fn pin(mark: u64, seconds: i64) -> Pin {
    Pin { mark, seconds, rationale: "Test this invented timing.".into(), approved: true }
}

fn span(id: u64, from: u64, to: u64, min_seconds: i64, max_seconds: i64) -> Span {
    Span { id, from, to, min_seconds, max_seconds, evidence: vec![10] }
}

fn plan(first: (i64, i64), delay: i64) -> Plan {
    Plan {
        sequence: Sequence {
            origin: "Start of the shift".into(),
            evidence: vec![10],
            marks: vec![Mark { id: 1, label: "First bell".into() }, Mark { id: 2, label: "Relief".into() }],
            spans: vec![span(1, 0, 1, first.0, first.1), span(2, 1, 2, delay, delay)],
        },
        choices: vec![],
        cutoffs: vec![],
        access: vec![],
        watches: vec![],
    }
}

fn play(d: &Draft) -> Run<Package> {
    let mut r = Run::new(1, compile(d).unwrap());
    simulate_until(&mut r, d.duration).unwrap();
    r
}

fn score(at: i64) -> Draft {
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    let mut p = plan((85, 100), 20);
    p.choices.push(pin(1, at));
    p.cutoffs.push(Limit { objective: 102, before: 2, evidence: vec![10] });
    let mut timing = d.history.assertions.iter().find(|x| x.id == 10).unwrap().clone();
    timing.id = 90;
    timing.property = "bells".into();
    timing.value = "An invented twenty second interval between two signals.".into();
    d.history.assertions.push(timing);
    // The invented timing depends on the selected occasion. Only the
    // supported occasion carries a documentary family.
    d.lineage.push(history::lineage::Record { assertion: 1, origin: Some(81), requires: vec![], corroborated: false });
    d.lineage.push(history::lineage::Record { assertion: 90, origin: None, requires: vec![1], corroborated: false });
    p.sequence.spans[1].evidence = vec![90];
    d.brief.readings[1].relative = Some(p);
    d
}

fn edit(d: &mut Draft) -> &mut Plan {
    d.brief.readings.iter_mut().find_map(|r| r.relative.as_mut()).unwrap()
}

fn closed(d: &Draft, word: &str) {
    let choice = d.brief.choice.as_ref().unwrap().selected;
    for err in [d.preview(choice).err(), d.review(choice).err(), compile(d).err(), link(d, &[]).err()] {
        assert!(err.as_ref().is_some_and(|e| e.to_string().contains(word)), "expected {word}, got {err:?}");
    }
}

#[test]
fn a_shared_bell_changes_the_verdict_without_moving_the_handover() {
    let early = score(90);
    let late = score(91);
    let a = early.review(2).unwrap();
    let b = late.review(2).unwrap();
    let changes = a.changes_to(&b).unwrap();
    assert!(changes.timeline && changes.signals.is_empty() && changes.claims.is_empty());
    assert_eq!(changes.objectives.modified, [102].into());
    let t = a.map.relative.as_ref().unwrap();
    let mark = &t.schedule.marks()[&2];
    assert_eq!(mark.source, Window { earliest: 105, latest: 120 });
    assert_eq!(mark.remaining.exact(), Some(110));
    assert_eq!(a.objectives[&102].end, 110);
    assert_eq!(b.objectives[&102].end, 111);
    assert_eq!(t.deadlines[&102].assertions, [10, 90]);
    let (a, b) = (play(&early), play(&late));
    assert_eq!(diagnose(&a, 102).unwrap().outcome.status, Status::Expired);
    assert_eq!(diagnose(&b, 102).unwrap().outcome.status, Status::Met { tick: 110, event: 3 });
    assert!(a.commits().flat_map(|c| &c.receipt.events).eq(b.commits().flat_map(|c| &c.receipt.events)));
    let objective = Cause::Objective(102);
    assert_eq!(explain(&b, objective).unwrap().steps[&objective].assertions, [10, 90]);
    let saved = save(&b).unwrap();
    let restored = load(compile(&late).unwrap(), &saved, LIMITS).unwrap();
    assert!(first_difference(b.commits(), restored.commits()).is_none());
    assert_eq!(saved, save(&restored).unwrap());
    assert!(matches!(load(compile(&early).unwrap(), &saved, LIMITS), Err(ArchiveError::WrongBuild)));
    let mut reason = late;
    edit(&mut reason).choices[0].rationale = "A separate assumption with the same timing".into();
    assert!(matches!(load(compile(&reason).unwrap(), &saved, LIMITS), Err(ArchiveError::WrongBuild)));
}

fn ship(at: i64) -> Draft {
    let mut d = Draft::from_json(include_str!("data/sighting.json")).unwrap();
    let look = &mut d.looks[0];
    look.tick = 0;
    look.search = Some(Search { before: 9, goal: None });
    look.radius_cm = 1_000_000;
    d.signals[0].dispatch = 0;
    d.signals[0].before = Some(7);
    let mut p = plan((4, 7), 2);
    p.sequence.marks[0].label = "First light in this exercise".into();
    p.choices.push(pin(1, at));
    p.watches.push(Watch { look: 1, interval: Interval { opens: 1, closes: 2 }, evidence: vec![10] });
    let mut shift = d.history.assertions.iter().find(|a| a.id == 10).unwrap().clone();
    shift.id = 19;
    shift.property = "watch".into();
    shift.value = "First light within an invented four-second range".into();
    d.history.assertions.push(shift);
    p.sequence.spans[0].evidence = vec![19];
    d.brief.readings[0].relative = Some(p);
    d
}

#[test]
fn a_julian_watch_affects_only_actual_opportunities_to_learn() {
    for at in 4..=7 {
        let d = ship(at);
        let review = d.review(1).unwrap();
        assert_eq!(review.map.slice.calendar, Calendar::Julian);
        assert!(review.map.timeline.is_none() && !review.map.resolved_context().contains("UTC"));
        let start = at as u64;
        assert_eq!(review.opportunities[&(start, 1)].search.unwrap().before, start + 2);
        let seen = start.max(5);
        let expected = Answer { topic: 50, value: 3, cited_origin: None };
        let r = play(&d);
        let pages = project_perceptions(&r, &[(10, 0..9), (20, 0..9)].into()).unwrap();
        assert_eq!(pages[&10], [Perception::Sight { tick: seen, admitted: expected }]);
        let proof = explain(&r, Cause::Observation(1)).unwrap();
        assert!(proof.steps[&Cause::Observation(1)].assertions.contains(&19));
        if seen < 7 {
            assert_eq!(pages[&20], [Perception::Message { tick: seen + 2, speaker: 10, admitted: expected }]);
        } else {
            assert!(pages[&20].is_empty());
            assert_eq!(r.state().belief(20, 50), Some(Belief::Unknown));
        }
        let mut plain = d.clone();
        plain.brief.readings[0].relative = None;
        plain.looks[0].tick = start;
        plain.looks[0].search.as_mut().unwrap().before = start + 2;
        plain.looks[0].evidence.push(19);
        let direct = play(&plain);
        assert!(first_difference(r.commits(), direct.commits()).is_none());
        let mut live = Run::new(1, compile(&d).unwrap());
        for tick in 0..=9 {
            simulate_until(&mut live, tick).unwrap();
            let saved = save(&live).unwrap();
            let replay = load(compile(&d).unwrap(), &saved, LIMITS).unwrap();
            assert!(replay.commits().eq(live.commits()));
            let mut resumed = replay.fork_writer(2 + tick, "Continue this watch.").unwrap();
            simulate_until(&mut resumed, d.duration).unwrap();
            assert!(first_difference(r.commits(), resumed.commits()).is_none());
        }
    }
}

#[test]
fn opening_and_deadline_have_different_endpoint_semantics() {
    // At two ticks per second the passage can finish on the closing
    // boundary. Acceptance at the same tick is outside a strict deadline.
    let mut d = score(90);
    d.ticks_per_second = 2;
    let mut p = plan((-3, -3), 58);
    p.cutoffs.push(Limit { objective: 102, before: 2, evidence: vec![10] });
    p.access.push(Access { link: 1, intervals: vec![Interval { opens: 1, closes: 2 }], evidence: vec![10] });
    d.brief.readings[1].relative = Some(p);
    let r = d.review(2).unwrap();
    assert_eq!(r.map.relative.unwrap().access[&1].openings, [Opening { opens: 0, closes: 110 }]);
    assert_eq!(r.objectives[&102].end, 110);
    let run = play(&d);
    assert_eq!(diagnose(&run, 102).unwrap().outcome.status, Status::Expired);
    assert_eq!(run.state().holder(77), Some(30));
    edit(&mut d).sequence.spans[1] = span(2, 1, 2, 57, 57);
    closed(&d, "no eligible route");
    edit(&mut d).sequence.spans[1] = span(2, 1, 2, 2, 2);
    closed(&d, "no eligible tick before");
    edit(&mut d).cutoffs.clear();
    closed(&d, "no eligible route");
    edit(&mut d).sequence.spans[1] = span(2, 1, 2, i64::MAX, i64::MAX);
    assert_eq!(d.preview(2).unwrap().relative.unwrap().access[&1].openings, [Opening { opens: 0, closes: 130 }]);
}

#[test]
fn the_two_clocks_can_only_restrict_the_same_trip_and_objective() {
    use history::{
        Date,
        civil::{Moment, Rules, Time},
    };
    let mut d = score(97);
    // Artificial civil table for this composition check only.
    let local = |s: u8| Moment::Local { time: Time { hour: 14, minute: s / 60, second: s % 60 }, offset_seconds: None };
    d.brief.readings[1].clock = Some(CivilPlan {
        rules: Rules {
            zone: "Invented study".into(),
            edition: "test".into(),
            date: Date { year: 1664, month: 5, day: 8 },
            initial_offset_seconds: 0,
            changes: vec![],
        },
        at: local(0),
        evidence: vec![10],
        cutoffs: vec![Cutoff { objective: 102, before: local(115), evidence: vec![12] }],
        access: vec![AccessHours {
            link: 1,
            intervals: vec![CivilInterval { opens: local(25), closes: local(124) }],
            evidence: vec![12],
        }],
    });
    let relative = edit(&mut d);
    relative.access.push(Access { link: 1, intervals: vec![Interval { opens: 0, closes: 2 }], evidence: vec![10] });
    for (bell, end, closes) in [(97, 115, 117), (94, 114, 114)] {
        edit(&mut d).choices[0] = pin(1, bell);
        let b = compile(&d).unwrap();
        let p = b.program();
        let civil = p.timeline().unwrap();
        let relative = p.relative().unwrap();
        let window = [Opening { opens: 25, closes }];
        assert_eq!(civil.access[&1].openings, window);
        assert_eq!(relative.access[&1].openings, window);
        assert_eq!(p.space().links()[&1].openings.as_deref(), Some(window.as_slice()));
        assert_eq!(relative.deadlines[&102].end, end);
        assert_eq!(civil.deadlines[&102].end, end);
        assert_eq!(civil.deadlines[&102].elapsed, 115);
        assert!(p.impact(81).inputs.contains("relative.spans[2]"));
        assert_eq!(p.dependencies()["relative.spans[2]"], [90]);
        let objective = Cause::Objective(102);
        assert_eq!(explain(&play(&d), objective).unwrap().steps[&objective].assertions, [10, 12, 90]);
    }
}

#[test]
fn a_year_only_request_retains_its_own_choices_in_a_separate_review() {
    let c: Catalogue = serde_json::from_str(include_str!("data/library.json")).unwrap();
    let l = Library::new(c).unwrap();
    let mut q: Request = serde_json::from_str(include_str!("data/request.json")).unwrap();
    let mut p = plan((5, 8), 2);
    p.choices.push(pin(1, 6));
    p.cutoffs.push(Limit { objective: 5, before: 2, evidence: vec![10] });
    q.decisions.push(PeriodDecisions {
        period: q.dates[2],
        choices: vec![],
        presence: vec![],
        clock: None,
        relative: Some(p),
    });
    let options = l.plan(&q).unwrap();
    for row in options.candidates() {
        let r = row.review.as_ref().unwrap();
        assert_eq!(r.map.relative.is_some(), row.id == 3);
        assert_eq!(r.objectives[&5].end, if row.id == 3 { 8 } else { 9 });
        assert_eq!(r.map.slice.date, q.dates[(row.id - 1) as usize]);
    }
    let raw = serde_json::to_string(options.proposal()).unwrap();
    let mut reopened: library::Recipe = serde_json::from_str(&raw).unwrap();
    let selection = l.choose(&reopened, 3, "Test a shorter deadline").unwrap();
    let mut r = Run::new(1, l.compile(&selection).unwrap());
    simulate_until(&mut r, 24).unwrap();
    assert_eq!(diagnose(&r, 5).unwrap().outcome.status, Status::Expired);
    reopened.brief.readings[2].relative.as_mut().unwrap().choices[0].seconds = 7;
    assert!(matches!(l.choose(&reopened,3,"Changed"),Err(BuildError::Invalid{path,..}) if path=="review"));
    assert!(l.resolve_history(&reopened, 3).is_err());
    let mut selection = selection;
    selection.brief.readings[2].relative = None;
    assert!(l.compile(&selection).is_err());
    q.decisions[0].relative.as_mut().unwrap().choices.clear();
    let other = l.plan(&q).unwrap();
    assert_eq!(other.candidates().iter().filter(|row| row.review.is_err()).map(|row| row.id).collect::<Vec<_>>(), [3]);
    assert!(other.choose(3, "Missing choice").is_err());
    assert!(other.choose(2, "Independent day").is_ok());
}

#[test]
fn no_substitute_for_an_ambiguous_window_or_an_unavailable_mark() {
    let mut d = score(90);
    edit(&mut d).choices.clear();
    closed(&d, "between 105 and 120");
    edit(&mut d).choices = vec![pin(1, 90), pin(2, 112)];
    closed(&d, "inconsistent choices");
    edit(&mut d).choices.pop();
    edit(&mut d).sequence.spans[1].evidence = vec![3];
    closed(&d, "not selected");
    let mut d = score(90);
    edit(&mut d).cutoffs[0].before = 999;
    closed(&d, "unknown mark 999");
    let mut d = score(90);
    edit(&mut d).access.push(Access { link: 1, intervals: vec![Interval { opens: 2, closes: 1 }], evidence: vec![10] });
    closed(&d, "closing must follow");
    let mut d = ship(5);
    d.looks[0].search = None;
    closed(&d, "deliberate search");
    d.looks[0].search = Some(Search { before: 5, goal: None });
    closed(&d, "no eligible tick for the watch");
    let mut d = ship(5);
    edit(&mut d).watches[0].evidence = vec![2];
    closed(&d, "not selected");
    let mut d = ship(5);
    let watch = edit(&mut d).watches[0].clone();
    edit(&mut d).watches.push(watch);
    closed(&d, "duplicate watch");
}
