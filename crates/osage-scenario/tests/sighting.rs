// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{history::Calendar, minds::Belief, run::Run, *};

fn draft() -> Draft {
    Draft::from_json(include_str!("data/sighting.json")).unwrap()
}

#[test]
fn the_sighting_cannot_borrow_the_landing_or_encounter() {
    let mut d = draft();
    let package = compile(&d).unwrap();
    assert_eq!(package.reading().id, 1);
    assert_eq!(package.slice().calendar, Calendar::Julian);
    assert_eq!(package.slice().date.day, Some(16));
    assert_eq!(package.dependencies()["looks[1]"], [1, 10]);
    for later in [2, 3] {
        assert!(!package.slice().contains(later));
        d.brief.choice.as_mut().unwrap().selected = later;
        assert!(d.resolve_history(later).unwrap().contains(later));
        // No physical layout is supplied for the other days.
        assert!(matches!(compile(&d), Err(BuildError::Place(history::place::Error::Missing(102)))));
    }
}

#[test]
fn only_the_delivered_report_informs_the_listener() {
    let package = compile(&draft()).unwrap();
    let frames = package.frames();
    for tick in 0..9 {
        let east = tick as i64 * 100;
        assert_eq!(frames.position(1, tick), Some([east, 0, 400]));
        assert_eq!(frames.position(2, tick), Some([east, 0, 0]));
        assert_eq!(frames.position(3, tick), Some([1_000_000, 0, 30_000]));
    }
    let mut base = Run::new(1, package);
    assert_eq!(base.state().belief(10, 50), Some(Belief::Unknown));
    for _ in 0..2 {
        base.advance(Frame::default()).unwrap();
        assert_eq!(base.state().belief(20, 50), Some(Belief::Unknown));
    }
    let delay = Change { signal: 2, adjustment: Adjustment::Delay { extra: 3 } };
    let mut late = base.fork(2, "slower relay", Frame { changes: vec![delay], ..Default::default() }).unwrap();
    base.advance(Frame::default()).unwrap();
    for (run, delivery) in [(&mut base, 4), (&mut late, 7)] {
        assert_eq!(run.commits().nth(2).unwrap().receipt.dispatches, [Dispatch::Sent(2)]);
        assert_eq!(run.state().belief(20, 50), Some(Belief::Unknown));
        for tick in 3..9 {
            assert_eq!(run.state().belief(10, 50), Some(Belief::Known(3)));
            run.advance(Frame::default()).unwrap();
            let expected = if tick < delivery { Belief::Unknown } else { Belief::Known(3) };
            assert_eq!(run.state().belief(20, 50), Some(expected));
            assert_eq!(heard_by(run, 20).count(), usize::from(tick >= delivery));
        }
        let heard = heard_by(run, 20).next().unwrap();
        assert_eq!(heard.reception, Reception::Admitted);
        assert_eq!((heard.report.observed, heard.report.delivered), (2, delivery));
        assert!(run.commits().all(|c| c.receipt.outcomes.is_empty() && c.receipt.events.is_empty()));
    }
}

#[test]
fn leaving_the_listener_at_the_origin_breaks_contact_by_dispatch() {
    let mut d = draft();
    d.motion[0].anchors = vec![1];
    let mut run = Run::new(1, compile(&d).unwrap());
    assert!(run.model().frames().within(1, 2, 0, 400));
    for _ in 0..d.duration {
        run.advance(Frame::default()).unwrap();
    }
    assert_eq!(run.commits().nth(2).unwrap().receipt.dispatches, [Dispatch::NoContact(2)]);
    assert_eq!(heard_by(&run, 20).count(), 0);
    assert_eq!(run.state().belief(20, 50), Some(Belief::Unknown));
}

#[test]
fn the_speaker_has_to_see_land_before_reporting_it() {
    use spatial::sight::{Barrier, Visibility};
    let mut d = draft();
    let mut clear = Run::new(1, compile(&d).unwrap());
    simulate_until(&mut clear, 4).unwrap();
    assert!(explain(&clear, Cause::Observation(2)).is_none());
    simulate_until(&mut clear, 5).unwrap();
    let trace = explain(&clear, Cause::Observation(2)).unwrap();
    assert_eq!(trace.steps.len(), 3);
    assert_eq!(trace.steps[&Cause::Observation(2)].parents, [Cause::Dispatch(2)]);
    assert_eq!(trace.steps[&Cause::Dispatch(2)].parents, [Cause::Observation(1)]);
    assert_eq!(trace.steps[&Cause::Observation(1)].tick, 1);
    assert_eq!(trace.steps[&Cause::Observation(1)].assertions, [1, 10, 11]);
    d.barriers.push(Barrier { id: 4, min_cm: [200, -20, 0], max_cm: [200, 20, 500], evidence: vec![10] });
    for expected in [Visibility::Blocked(4), Visibility::OutsideRange] {
        let mut hidden = Run::new(2, compile(&d).unwrap());
        simulate_until(&mut hidden, 9).unwrap();
        let sight = &hidden.commits().nth(1).unwrap().receipt.sights[0];
        assert_eq!(sight.visibility, expected);
        assert!(sight.report.is_none());
        assert_eq!(hidden.commits().nth(2).unwrap().receipt.dispatches, [Dispatch::UnknownOrDisputed(2)]);
        assert_eq!(hidden.state().belief(10, 50), Some(Belief::Unknown));
        assert_eq!(hidden.state().belief(20, 50), Some(Belief::Unknown));
        assert!(explain(&hidden, Cause::Observation(1)).is_none());
        assert_eq!(heard_by(&hidden, 20).count(), 0);
        d.looks[0].radius_cm = 999_999;
    }
}

#[test]
fn a_rim_of_unresolved_range_or_occlusion_is_never_an_observation() {
    use history::place::Range;
    use spatial::sight::{Barrier, Visibility};
    let mut d = draft();
    d.sites[0].points[2].uncertainty_cm = 2_000;
    let model = compile(&d).unwrap();
    let program = model.program();
    assert_eq!(program.range(1, 3, 1, 1_001_000), Some(Range::Uncertain));
    assert_eq!(program.range(3, 3, 1, 0), Some(Range::Within));
    assert_eq!(program.range(3, 3, 9, 0), None);
    assert_eq!(program.range(1, 9, 0, u64::MAX), None);
    assert_eq!(program.visibility(1, 3, 1, 1_001_000), Visibility::Uncertain);
    assert_eq!(program.visibility(1, 3, 1, 1_003_000), Visibility::Clear);
    assert_eq!(program.visibility(1, 3, 1, 990_000), Visibility::OutsideRange);
    assert_eq!(program.visibility(1, 3, 9, u64::MAX), Visibility::Unavailable);
    let mut near_wall = d.clone();
    near_wall.sites[0].points[2].uncertainty_cm = 1;
    near_wall.barriers.push(Barrier { id: 8, min_cm: [200, 1, 0], max_cm: [300, 10, 500], evidence: vec![10] });
    for model in [model, compile(&near_wall).unwrap()] {
        let mut run = Run::new(1, model);
        simulate_until(&mut run, 9).unwrap();
        let sight = &run.commits().nth(1).unwrap().receipt.sights[0];
        assert_eq!(sight.visibility, Visibility::Uncertain);
        assert!(sight.report.is_none());
        assert_eq!(run.commits().nth(2).unwrap().receipt.dispatches, [Dispatch::UnknownOrDisputed(2)]);
        assert_eq!(run.state().belief(10, 50), Some(Belief::Unknown));
        assert_eq!(run.state().belief(20, 50), Some(Belief::Unknown));
        assert!(explain(&run, Cause::Observation(1)).is_none());
    }
}

#[test]
fn a_one_centimetre_error_at_four_metres_survives_translation_and_replay() {
    use history::place::Range;
    let mut d = draft();
    d.sites[0].points[1].uncertainty_cm = 1;
    let model = compile(&d).unwrap();
    assert_eq!(model.dependencies()["anchors[2]"], [10, 11]);
    assert_eq!(model.dependencies()["sites[1]"], [11]);
    for t in 0..9 {
        for (limit, expected) in
            [(398, Range::Outside), (399, Range::Uncertain), (400, Range::Uncertain), (401, Range::Within)]
        {
            assert_eq!(model.program().range(1, 2, t, limit), Some(expected));
        }
    }
    let mut run = Run::new(1, model.clone());
    simulate_until(&mut run, 9).unwrap();
    let tape = archive::save(&run).unwrap();
    let copy = archive::load(model, &tape, archive::Limits { bytes: tape.len(), ticks: 9 }).unwrap();
    for r in [&run, &copy] {
        assert_eq!(r.commits().nth(2).unwrap().receipt.dispatches, [Dispatch::UncertainRange(2)]);
        assert_eq!(r.state().belief(10, 50), Some(Belief::Known(3)));
        assert_eq!(r.state().belief(20, 50), Some(Belief::Unknown));
        assert_eq!(heard_by(r, 20).count(), 0);
    }
    d.signals[0].medium = Medium::Radius { cm: 401 };
    let mut heard = Run::new(2, compile(&d).unwrap());
    simulate_until(&mut heard, 9).unwrap();
    let proof = explain(&heard, Cause::Observation(2)).unwrap();
    assert_eq!(proof.steps[&Cause::Dispatch(2)].assertions, [10, 11]);
}
