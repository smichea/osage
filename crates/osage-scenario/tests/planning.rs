// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    BuildError, Frame, compare,
    history::{Calendar, Diagnostic, Period, place},
    library::{Catalogue, Library, Recipe},
    minds::Belief,
    planning::Request,
    run::{Run, RunError, first_difference},
    simulate_until,
};

fn catalogue() -> Catalogue {
    serde_json::from_str(include_str!("data/library.json")).unwrap()
}

fn question() -> Request {
    serde_json::from_str(include_str!("data/request.json")).unwrap()
}

fn year(year: i32) -> Period {
    Period { year, month: None, day: None }
}

#[test]
fn one_question_generates_the_same_four_worlds_as_the_detailed_inputs() {
    let l = Library::new(catalogue()).unwrap();
    let mut q = question();
    let plan = l.plan(&q).unwrap();
    q.dates.reverse();
    assert_eq!(l.plan(&q).unwrap(), plan);
    assert_eq!(plan.candidates().len(), 4);
    assert!(matches!(l.compile(plan.proposal()), Err(BuildError::Unresolved(_))));
    assert!(plan.choose(3, " ").is_err());
    assert!(plan.choose(5, "absent").is_err());
    let mut detailed: Recipe = serde_json::from_str(include_str!("data/channel.json")).unwrap();
    for c in plan.candidates() {
        let review = c.review.as_ref().unwrap();
        assert_eq!(review.map.slice.date, c.period);
        assert_eq!(review.map.reading.place_id, Some(q.place_id));
        assert_eq!(review.map.reading.place, "Fictional crossing");
        assert_eq!(review.playable().collect::<Vec<_>>(), [30]);
        assert_eq!(review.initial_belief(30, 50), Some(Belief::Unknown));
        assert_eq!(review.initial_belief(999, 50), None);
        assert_eq!(review.signals.len(), 2);
        assert_eq!(review.opportunities.len(), 1);
        assert_eq!(review.objectives[&5].end, 9);
        let recipe = plan.choose(c.id, "Inspect this date in isolation").unwrap();
        let exported = serde_json::to_string(&recipe).unwrap();
        let recipe: Recipe = serde_json::from_str(&exported).unwrap();
        let mut generated = Run::new(c.id, l.compile(&recipe).unwrap());
        detailed.brief.choice.as_mut().unwrap().selected = c.id;
        let mut reference = Run::new(c.id, l.compile(&detailed).unwrap());
        assert_eq!(review.map.space, *reference.model().space());
        assert_eq!(review.sources.as_ref(), reference.model().program().sources());
        assert_eq!(review.scope, reference.model().scope(Default::default()).unwrap());
        assert_eq!(review.map.terrain.as_ref(), reference.model().program().terrain());
        assert_eq!(review.map.sight, *reference.model().program().sight());
        assert_eq!(review.map.frames, *reference.model().frames());
        simulate_until(&mut generated, 24).unwrap();
        simulate_until(&mut reference, 24).unwrap();
        assert_eq!(first_difference(generated.commits(), reference.commits()), None);
        // Same history here. Distinct approved source files are still separate roots.
        assert!(matches!(compare(&generated, &reference), Err(RunError::WrongModel)));
    }
    assert!(plan.proposal().brief.choice.is_none());
}

#[test]
fn gaps_stay_visible_and_do_not_change_the_precision_of_valid_periods() {
    let l = Library::new(catalogue()).unwrap();
    let mut q = question();
    let day = Period { year: 1902, month: Some(2), day: Some(1) };
    let bad = Period { day: Some(29), ..day };
    q.dates = vec![year(1899), day, bad, year(1904)];
    let plan = l.plan(&q).unwrap();
    assert_eq!(plan.candidates().len(), 4);
    assert_eq!(plan.proposal().brief.readings.len(), 1);
    let list = plan.candidates();
    assert!(matches!(&list[0].review, Err(BuildError::Place(place::Error::Inactive { .. }))));
    assert_eq!(list[1].review.as_ref().unwrap().map.slice.date, day);
    assert!(
        matches!(&list[2].review,Err(BuildError::History(v)) if v.contains(&Diagnostic::InvalidDate(history_date(bad))))
    );
    assert!(matches!(&list[3].review,Err(BuildError::Invalid{path,..}) if path=="terrain"));
    for id in [1, 3, 4] {
        assert!(plan.choose(id, "No gap may be passed over").is_err());
    }
    let approved = plan.choose(2, "Use the supported day").unwrap();
    let mut run = Run::new(1, l.compile(&approved).unwrap());
    assert_eq!(run.model().slice().date, day);
    run.advance(Frame::default()).unwrap();
    q.dates = vec![year(1902), year(1902)];
    assert!(l.plan(&q).is_err());
    q.dates.clear();
    assert!(l.plan(&q).is_err());
}

fn history_date(p: Period) -> osage_scenario::history::Date {
    osage_scenario::history::Date { year: p.year, month: p.month.unwrap(), day: p.day.unwrap() }
}

#[test]
fn resolve_each_setting_before_assuming_a_population_and_task_can_be_linked() {
    for case in 0..7 {
        let mut c = catalogue();
        let mut q = question();
        match case {
            0 => q.calendar = Calendar::Julian,
            1 => q.place_id = 999,
            2 => q.mission.revision += 1,
            3 => c.populations[0].data.cast[1].policy.actor = 404,
            4 => c.missions[0].data.objectives[0].verb = 71,
            5 => q.setting.revision += 1,
            _ => q.population.name.clear(),
        }
        let plan = Library::new(c).unwrap().plan(&q).unwrap();
        assert_eq!(plan.candidates().len(), 4);
        assert!(plan.candidates().iter().all(|c| c.review.is_err()));
        assert!(plan.proposal().brief.readings.is_empty());
        assert!(plan.choose(1, "Do not interpret a failed row").is_err());
    }
    let mut c = catalogue();
    let claims = &mut c.settings[1].data.history.assertions;
    let mut source = claims.iter().find(|r| r.id == 13).unwrap().clone();
    source.value = "Incompatible hypothesis".into();
    source.id = 91;
    claims.push(source);
    let plan = Library::new(c).unwrap().plan(&question()).unwrap();
    assert!(
        matches!(&plan.candidates()[2].review,Err(BuildError::History(v)) if v.iter().any(|d|matches!(d,Diagnostic::Conflict {..})))
    );
    assert_eq!(plan.proposal().brief.readings.len(), 3);
}

#[test]
fn report_travel_effects_and_changed_obstacles_without_predicting_choices() {
    use osage_scenario::planning::{Access, Changes};
    let plan = Library::new(catalogue()).unwrap().plan(&question()).unwrap();
    let review = |index: usize| plan.candidates()[index].review.as_ref().unwrap();
    let (water, rough, road, ridge) = (review(0), review(1), review(2), review(3));
    for left in [water, rough, road, ridge] {
        assert_eq!(left.changes_to(left).unwrap(), Changes::default());
        for right in [water, rough, road, ridge] {
            let f = left.changes_to(right).unwrap();
            let b = right.changes_to(left).unwrap();
            assert_eq!(f.claims.added, b.claims.removed);
            assert_eq!(f.links.removed, b.links.added);
            assert_eq!(f.links.modified, b.links.modified);
            assert_eq!(f.access.len(), b.access.len());
            for (p, q) in f.access.iter().zip(&b.access) {
                assert_eq!((p.actor, p.anchor, p.before, p.after), (q.actor, q.anchor, q.after, q.before));
            }
            assert!(f.minds.is_empty() && f.cast.is_empty() && f.people.is_empty());
            assert!(f.objectives.is_empty() && f.signals.is_empty() && f.opportunities.is_empty());
        }
    }
    let faster = rough.changes_to(road).unwrap();
    assert_eq!(faster.cells.modified, [[1, 0]].into());
    assert_eq!(faster.links.modified, [200, 204, 206, 210].into());
    assert_eq!(faster.claims.added, [13].into());
    assert_eq!(faster.claims.removed, [12].into());
    assert!(faster.access.contains(&Access { actor: 30, anchor: 2, before: Some(7), after: Some(4) }));
    assert_eq!(rough.map.frames.position(1, 0), road.map.frames.position(1, 0));
    assert_eq!(rough.map.frames.position(2, 0), road.map.frames.position(2, 0));
    let blocked = water.changes_to(ridge).unwrap();
    assert_eq!(blocked.barriers.modified, [301].into());
    assert!(blocked.access.is_empty());
    assert!(blocked.anchors.is_empty() && blocked.links.is_empty());
    let opened = water.changes_to(road).unwrap();
    assert!(opened.access.contains(&Access { actor: 30, anchor: 2, before: None, after: Some(4) }));
    assert_eq!(opened.anchors.added, [101].into());
}

#[test]
fn changing_only_a_mission_does_not_change_the_map() {
    let l = Library::new(catalogue()).unwrap();
    let r: Recipe = serde_json::from_str(include_str!("data/recipe.json")).unwrap();
    let (closed, opened, watch) = (l.review(&r, 1).unwrap(), l.review(&r, 2).unwrap(), l.review(&r, 3).unwrap());
    let change = closed.changes_to(&opened).unwrap();
    assert_eq!(change.links.added, [11, 12].into());
    assert_eq!(change.barriers.added, [8, 9].into());
    assert_eq!(change.access[0].actor, 30);
    assert_eq!(change.access[0].anchor, 2);
    assert_eq!(change.access[0].after, Some(4));
    let task = opened.changes_to(&watch).unwrap();
    assert_eq!(task.objectives.removed, [5].into());
    assert_eq!(task.signals.removed, [2, 3].into());
    assert!(task.links.is_empty() && task.anchors.is_empty() && task.barriers.is_empty() && task.minds.is_empty());

    let mut c = catalogue();
    c.settings[0].contract.namespace = "distinct".into();
    c.populations[0].contract.namespace = "distinct".into();
    c.missions[0].contract.namespace = "distinct".into();
    let other = Library::new(c).unwrap().review(&r, 2).unwrap();
    assert!(opened.changes_to(&other).is_err());
}

#[test]
fn the_author_sees_changed_starting_beliefs_and_deadlines_separately() {
    use osage_scenario::{Draft, minds::Belief};
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    let id = d.brief.choice.take().unwrap().selected;
    let a = d.review(id).unwrap();
    assert_eq!(a.initial_belief(10, 50), Some(Belief::Known(2)));
    d.memories[0].observation.value = 3;
    let b = d.review(id).unwrap();
    assert_eq!(b.initial_belief(10, 50), Some(Belief::Known(3)));
    let change = a.changes_to(&b).unwrap();
    assert_eq!(change.minds.modified, [10].into());
    assert!(change.objectives.is_empty());
    d.objectives[2].end = 121;
    let c = d.review(id).unwrap();
    let change = b.changes_to(&c).unwrap();
    assert_eq!(change.objectives.modified, [102].into());
    assert!(change.minds.is_empty() && change.links.is_empty());
    assert!(osage_scenario::compile(&d).is_err());
}

#[test]
fn a_decision_on_one_disputed_day_does_not_change_the_other_dates() {
    let mut c = catalogue();
    let claims = &mut c.settings[1].data.history.assertions;
    let mut another = claims.iter().find(|r| r.id == 13).unwrap().clone();
    another.value = "Another interpretation of the road".into();
    another.id = 91;
    claims.push(another);
    let mut request: serde_json::Value = serde_json::from_str(include_str!("data/request.json")).unwrap();
    request["decisions"] = serde_json::json!([{"period":{"year":1902},"choices":[{"selected":13,"rationale":"Keep the first surface estimate."}]}]);
    let q: Request = serde_json::from_value(request).unwrap();
    let library = Library::new(c).unwrap();
    let plan = library.plan(&q).unwrap();
    assert!(plan.candidates().iter().all(|c| c.review.is_ok()));
    for candidate in plan.candidates() {
        let recipe = plan.choose(candidate.id, "Check one candidate at a time.").unwrap();
        let recipe: Recipe = serde_json::from_slice(&serde_json::to_vec(&recipe).unwrap()).unwrap();
        let package = library.compile(&recipe).unwrap();
        if candidate.id == 3 {
            assert_eq!(package.slice().choices[&13].rationale, "Keep the first surface estimate.");
            assert_eq!(package.slice().alternatives[&13], [91]);
        } else {
            assert!(package.slice().choices.is_empty());
        }
        assert_eq!(package.reading().evidence_choices.len(), usize::from(candidate.id == 3));
        assert_eq!(package.slice().contains(13), candidate.id == 3);
        assert!(!package.slice().contains(91));
    }
}

#[test]
fn a_common_decision_is_an_assertion_about_every_requested_period() {
    let mut c = catalogue();
    let h = &mut c.settings[1].data.history;
    let mut alternative = h.assertions.iter().find(|r| r.id == 13).unwrap().clone();
    alternative.id = 91;
    alternative.value = "Competing road".into();
    h.assertions.push(alternative);
    h.choices.push(osage_scenario::history::Choice { selected: 13, rationale: "One edition for all dates.".into() });
    let plan = Library::new(c).unwrap().plan(&question()).unwrap();
    let success: Vec<_> = plan.candidates().iter().filter(|row| row.review.is_ok()).map(|r| r.id).collect();
    assert_eq!(success, [3]);
    for row in plan.candidates().iter().filter(|row| row.id != 3) {
        assert!(
            matches!(&row.review,Err(BuildError::History(v)) if v.iter().any(|d|matches!(d,Diagnostic::InvalidChoice {..})))
        );
    }
}

#[test]
fn period_decisions_preserve_bad_rows_without_changing_unrelated_questions() {
    use osage_scenario::{history::Choice, planning::PeriodDecisions};
    let mut q = question();
    let l = Library::new(catalogue()).unwrap();
    let period = Period { year: 1902, month: None, day: None };
    q.decisions.push(PeriodDecisions {
        presence: vec![],
        period,
        clock: None,
        relative: None,
        choices: vec![Choice { selected: 777, rationale: "No such assertion".into() }],
    });
    let p = l.plan(&q).unwrap();
    assert!(p.candidates()[2].review.is_err());
    assert_eq!(p.proposal().brief.readings.len(), 3);
    q.decisions.push(q.decisions[0].clone());
    assert!(l.plan(&q).is_err());
    q.decisions.pop();
    q.decisions[0].period.month = Some(1);
    assert!(l.plan(&q).is_err());
}

#[test]
fn a_caption_cannot_change_the_selected_site_or_become_a_source_expression() {
    let mut c = catalogue();
    let h = &mut c.settings[1].data.history;
    h.date = year(1902);
    h.original_expression = Some("The year of the fictional road".into());
    let l = Library::new(c).unwrap();
    let mut r: Recipe = serde_json::from_str(include_str!("data/channel.json")).unwrap();
    r.brief.readings[2].place = "Bastille".into();
    r.brief.readings[2].period = "1789".into();
    for when in [Some(year(1902)), None] {
        r.brief.readings[2].when = when;
        let map = l.review(&r, 3).unwrap().map;
        let model = l.compile(&r).unwrap();
        assert_eq!(model.slice(), &map.slice);
        assert_eq!(model.slice().original_expression.as_deref(), Some("The year of the fictional road"));
        assert_eq!(model.slice().date, year(1902));
        let report = model.report();
        assert!(report.contains("Author labels · Bastille · 1789"));
        assert!(report.contains("Resolved · Gregorian 1902 · Fictional crossing"));
        assert!(report.contains(&map.resolved_context()));
    }
    assert_eq!(l.review(&r, 2).unwrap().map.slice.original_expression, None);
}
