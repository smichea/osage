// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Error as ArchiveError, Limits, load, save},
    minds::{
        Belief,
        language::Entry,
        prelude::{Encounter, Prelude},
    },
    run::{Run, first_difference},
    *,
};

fn score() -> Draft {
    Draft::from_json(include_str!("data/score.json")).unwrap()
}

fn sight(id: u64, tick: u64, target: u64) -> Look {
    Look {
        id,
        actor: 20,
        target,
        search: None,
        subject: None,
        tick,
        topic: 50,
        revision: tick + 2,
        radius_cm: 8000,
        evidence: vec![10],
    }
}

fn correction() -> Draft {
    let mut d = score();
    let first = &mut d.signals[0];
    first.dispatch = 0;
    first.delay = 9;
    first.revision_basis = RevisionBasis::Dispatch;
    let mut update = first.clone();
    update.id = 5;
    update.dispatch = 4;
    update.delay = 1;
    d.looks.push(sight(4, 4, 2));
    d.signals.push(update);
    d
}

fn intervene(signal: u64, adjustment: Adjustment) -> Frame {
    Frame { changes: vec![Change { signal, adjustment }], ..Default::default() }
}

#[test]
fn the_earlier_statement_can_arrive_last_and_cannot_undo_a_correction() {
    let d = correction();
    let package = compile(&d).unwrap();
    let mut r = Run::new(1, package.clone());
    let mut cuts = vec![r.checkpoint()];
    for _ in 0..4 {
        r.advance(Frame::default()).unwrap();
        cuts.push(r.checkpoint());
    }
    let mut missed =
        r.fork(2, "The corrected location never reaches the copyist", intervene(5, Adjustment::Miss)).unwrap();
    for _ in 4..130 {
        r.advance(Frame::default()).unwrap();
        cuts.push(r.checkpoint());
    }
    simulate_until(&mut missed, 130).unwrap();
    let accounts = |r: &Run<Package>| {
        heard_by(r, 10)
            .map(|h| (h.report.id, h.report.value, h.report.revision, h.report.delivered, h.reception))
            .collect::<Vec<_>>()
    };
    assert_eq!(accounts(&r), [(5, 2, 6, 5, Reception::Admitted), (3, 3, 2, 9, Reception::Superseded)]);
    assert_eq!(accounts(&missed), [(3, 3, 2, 9, Reception::Admitted)]);
    assert_eq!(r.state().belief(10, 50), Some(Belief::Known(2)));
    assert_eq!(missed.state().belief(10, 50), Some(Belief::Known(3)));
    let first_target = |r: &Run<Package>| r.commits().flat_map(|c| &c.receipt.attempts).next().unwrap().order.target;
    assert_eq!((first_target(&r), first_target(&missed)), (2, 3));
    let attempt = Cause::Attempt { tick: 5, actor: 10 };
    let proof = explain(&r, attempt).unwrap();
    assert_eq!(proof.steps[&attempt].parents, [Cause::Observation(5)]);
    assert_eq!(proof.steps[&Cause::Dispatch(5)].parents, [Cause::Observation(4)]);
    assert!(explain(&r, Cause::Observation(3)).is_none());
    assert!(explain(&r, Cause::Reception(3)).is_some());
    for checkpoint in cuts {
        let replay = r.restore(&checkpoint, r.cut()).unwrap();
        assert_eq!(first_difference(r.commits(), replay.commits()), None);
        assert_eq!(r.state(), replay.state());
    }
    let bytes = save(&r).unwrap();
    let limits = Limits { bytes: 1 << 20, ticks: 130 };
    let restored = load(package, &bytes, limits).unwrap();
    assert_eq!(first_difference(r.commits(), restored.commits()), None);
    let mut fixed = d.clone();
    for s in &mut fixed.signals {
        s.revision_basis = RevisionBasis::Fixed;
    }
    let old = compile(&fixed).unwrap();
    assert!(matches!(load(old.clone(), &bytes, limits), Err(ArchiveError::WrongBuild)));
    let mut original = Run::new(1, old);
    simulate_until(&mut original, 11).unwrap();
    assert_eq!(original.state().belief(10, 50), Some(Belief::Conflict));
}

#[test]
fn all_three_report_delays_match_the_latest_delivered_statement_at_each_tick() {
    let mut d = correction();
    d.looks = vec![sight(7, 1, 2), sight(8, 2, 1)];
    d.signals[1].dispatch = 1;
    let mut third = d.signals[1].clone();
    third.id = 6;
    third.dispatch = 2;
    d.signals.push(third);
    let mut histories = 0;
    for a in 1..=5 {
        for b in 1..=5 {
            for c in 1..=5 {
                let delays = [a, b, c];
                for (s, delay) in d.signals.iter_mut().zip(delays) {
                    s.delay = delay;
                }
                let mut run = Run::new(1, compile(&d).unwrap());
                run.advance(Frame { control: vec![Control { actor: 10, manual: true }], ..Default::default() })
                    .unwrap();
                for tick in 1..=7 {
                    simulate_until(&mut run, tick + 1).unwrap();
                    let expected = (0..=2).rev().find(|&send| send as u64 + delays[send] <= tick);
                    let value = expected.map_or(2, |index| [3, 2, 1][index]);
                    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(value)), "{delays:?} at {tick}");
                }
                assert_eq!(heard_by(&run, 10).count(), 3);
                histories += 1;
            }
        }
    }
    assert_eq!(histories, 125);
}

#[test]
fn a_retry_uses_the_actual_send_tick_and_a_later_transport_delay_cannot_change_it() {
    let mut d = correction();
    d.signals.truncate(1);
    d.signals[0].before = Some(6);
    d.space.people[0].enters = 4;
    let mut run = Run::new(1, compile(&d).unwrap());
    run.advance(intervene(3, Adjustment::Delay { extra: 7 })).unwrap();
    simulate_until(&mut run, 21).unwrap();
    let r = &heard_by(&run, 10).next().unwrap().report;
    assert_eq!((r.value, r.observed, r.delivered, r.revision), (2, 4, 20, 6));
    let proof = explain(&run, Cause::Dispatch(3)).unwrap();
    assert_eq!(proof.steps[&Cause::Dispatch(3)].parents, [Cause::Observation(4)]);
}

#[test]
fn the_earliest_time_must_correct_even_an_expired_opening_account() {
    let mut d = correction();
    d.memories[0].observation.revision = 2;
    assert!(compile(&d).unwrap_err().to_string().contains("opening revision 2"));
    let speaker = d.memories.pop().unwrap().observation;
    d.memories.clear();
    d.backstory = Some(Backstory {
        earlier: vec![],
        prelude: Prelude {
            start: 4,
            observations: vec![speaker],
            encounters: vec![Encounter {
                language: None,
                id: 1,
                speaker: 20,
                observer: 10,
                topic: 50,
                revision: 6,
                dispatch: 1,
                delivered: 2,
                expires: Some(4),
                admitted: true,
            }],
        },
        basis: vec![Basis { event: 1, evidence: vec![10] }, Basis { event: 2, evidence: vec![10, 12] }],
    });
    assert!(compile(&d).unwrap_err().to_string().contains("opening revision 6"));
    for s in &mut d.signals {
        s.revision = 7;
    }
    let mut run = Run::new(1, compile(&d).unwrap());
    assert_eq!(run.state().belief(10, 50), Some(Belief::Unknown));
    simulate_until(&mut run, 6).unwrap();
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(2)));
    assert_eq!(heard_by(&run, 10).next().unwrap().report.revision, 11);
}

fn spoken() -> Draft {
    let mut d = correction();
    d.signals[0].delay = 2;
    d.signals[1].dispatch = 0;
    d.signals[1].delay = 2;
    d.signals[1].topic = 60;
    d.signals[1].language = Some(7);
    let mut m = d.memories[1].clone();
    m.observation.id = 6;
    m.observation.topic = 60;
    d.memories.push(m);
    let expression = Entry {
        actor: 20,
        language: 7,
        topic: 60,
        value: 3,
        form: 91,
        speak: true,
        understand: false,
        evidence: vec![10],
    };
    d.vocabulary.push(expression.clone());
    d.vocabulary.push(Entry { actor: 10, topic: 50, value: 2, speak: false, understand: true, ..expression });
    d
}

#[test]
fn two_meanings_for_one_listener_share_a_clock_and_simultaneous_versions_can_disagree() {
    let mut d = spoken();
    for _ in 0..2 {
        let mut run = Run::new(1, compile(&d).unwrap());
        simulate_until(&mut run, 3).unwrap();
        assert_eq!(run.state().belief(10, 50), Some(Belief::Conflict));
        assert_eq!(run.state().belief(10, 60), Some(Belief::Unknown));
        assert_eq!(
            heard_by(&run, 10).map(|h| (h.report.topic, h.report.revision)).collect::<Vec<_>>(),
            [(50, 2), (50, 2)]
        );
        d.signals.reverse();
    }
    d.signals[1].revision_basis = RevisionBasis::Fixed;
    assert!(compile(&d).unwrap_err().to_string().contains("listener topic 50"));
    d.signals[1].revision_basis = RevisionBasis::Dispatch;
    d.signals[1].revision = 3;
    assert!(compile(&d).unwrap_err().to_string().contains("listener topic 50"));
    d.vocabulary[1].topic = 70;
    assert!(compile(&d).is_ok());
    // An additional possible reading matters even when the opening mind
    // would not express that value. Unknown forms have no revision stream.
    d.vocabulary.push(Entry { value: u64::MAX, form: 92, ..d.vocabulary[0].clone() });
    assert!(compile(&d).is_ok());
    d.vocabulary.push(Entry { topic: 50, form: 92, ..d.vocabulary[1].clone() });
    assert!(compile(&d).unwrap_err().to_string().contains("listener topic 50"));
}

#[test]
fn the_dispatch_clock_checks_the_last_possible_send_and_preserves_fixed_json() {
    let raw = serde_json::to_string(&score()).unwrap();
    assert!(!raw.contains("revision_basis"));
    let mut d = correction();
    d.signals.remove(0);
    d.signals[0].revision = u64::MAX - 5;
    d.signals[0].before = Some(6);
    let s = &d.signals[0];
    assert_eq!(s.revision_at(3), None);
    assert_eq!(s.revision_at(4), Some(u64::MAX - 1));
    assert_eq!(s.revision_at(5), Some(u64::MAX));
    assert_eq!(s.revision_at(6), None);
    let text = serde_json::to_string(&d).unwrap();
    assert!(text.contains(r#""revision_basis":"dispatch""#));
    assert_eq!(compile(&d).unwrap(), compile(&Draft::from_json(&text).unwrap()).unwrap());
    assert!(
        Draft::from_json(&text.replace(r#""revision_basis":"dispatch""#, r#""revision_basis":"delivery""#)).is_err()
    );
    d.signals[0].before = Some(7);
    assert!(compile(&d).unwrap_err().to_string().contains("overflows"));
    d.signals[0].revision_basis = RevisionBasis::Fixed;
    d.signals[0].revision = u64::MAX;
    assert!(compile(&d).is_ok());
}
