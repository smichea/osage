// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Limits, load, save},
    minds::{
        Belief, Observation,
        language::Entry,
        learning::Learning,
        prelude::{Encounter, Outcome, Prelude},
    },
    mission::Status,
    run::{Run, first_difference},
    *,
};

fn errand() -> Draft {
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    d.memories.remove(0);
    d.cast[0].policy.trusted.push(10);
    d.cast[0].learning = vec![Learning {
        language: 4,
        scene_topic: 80,
        topic: 50,
        minimum: 2,
        window: 2,
        misses: 0,
        evidence: vec![10],
    }];
    d.vocabulary.push(Entry {
        actor: 20,
        language: 4,
        topic: 50,
        value: 3,
        form: 7,
        speak: true,
        understand: false,
        evidence: vec![10, 12],
    });
    d.signals[0].language = Some(4);
    d.signals[0].revision = 3;
    for (id, dispatch) in [(4, 1), (5, 3)] {
        d.signals.push(Signal { id, dispatch, revision: (id - 3), ..d.signals[0].clone() });
    }
    for (id, tick, target) in [(10, 2, 3), (11, 2, 2), (12, 4, 3), (13, 4, 1)] {
        d.looks.push(Look {
            id,
            actor: 10,
            topic: 80,
            target,
            tick,
            revision: tick,
            subject: None,
            search: None,
            radius_cm: 80_000,
            evidence: vec![10],
        });
    }
    d
}

fn play(d: &Draft) -> Run<Package> {
    let mut run = Run::new(1, compile(d).unwrap());
    simulate_until(&mut run, d.duration).unwrap();
    run
}

fn result(run: &Run<Package>) -> Status {
    diagnose(run, 102).unwrap().outcome.status
}

const DELIVERED: Status = Status::Met { tick: 110, event: 3 };

#[test]
fn the_next_hearing_reproduces_the_route_with_an_authored_reading() {
    let d = errand();
    let mut run = Run::new(1, compile(&d).unwrap());
    let mut cuts = vec![run.checkpoint()];
    for tick in 0..d.duration {
        run.advance(Frame::default()).unwrap();
        cuts.push(run.checkpoint());
        if tick < 40 {
            assert_eq!(run.state().belief(10, 50), Some(Belief::Unknown));
            assert!(heard_by(&run, 10).next().is_none());
        }
    }
    let scenes: Vec<_> = run.commits().flat_map(|c| &c.receipt.lessons).collect();
    assert_eq!(scenes.len(), 2);
    assert_eq!((scenes[0].value, scenes[1].value), (None, Some(3)));
    assert_eq!(scenes[1].retained, [4, 5]);
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(3)));
    assert_eq!(run.state().belief(30, 50), Some(Belief::Unknown));
    assert_eq!(sounds_for(&run, 10).count(), 3);
    assert_eq!(heard_by(&run, 10).count(), 1);
    assert_eq!(result(&run), DELIVERED);
    let steps = explain(&run, Cause::Objective(102)).unwrap().steps;
    assert_eq!(steps[&Cause::Observation(3)].parents, [Cause::Sound(3), Cause::Lesson(4), Cause::Lesson(5)]);
    assert_eq!(steps[&Cause::Lesson(4)].parents, [Cause::Sound(4), Cause::Observation(11), Cause::Observation(10)]);
    assert_eq!(steps[&Cause::Lesson(5)].parents, [Cause::Sound(5), Cause::Observation(13), Cause::Observation(12)]);
    assert_eq!(steps[&Cause::Lesson(5)].assertions, [10]);
    for cut in &cuts {
        let restored = run.restore(cut, run.cut()).unwrap();
        assert_eq!(restored.state(), run.state());
        assert_eq!(first_difference(run.commits(), restored.commits()), None);
    }
    let bytes = save(&run).unwrap();
    let loaded = load(run.model().clone(), &bytes, Limits { bytes: 1 << 20, ticks: 130 }).unwrap();
    assert_eq!(save(&loaded).unwrap(), bytes);
    let mut authored = d.clone();
    authored.signals.truncate(1);
    authored.cast[0].learning.clear();
    authored.vocabulary.push(Entry { actor: 10, understand: true, speak: false, ..d.vocabulary[0].clone() });
    let control = play(&authored);
    assert_eq!(first_difference(heard_by(&run, 10), heard_by(&control, 10)), None);
    for (a, b) in run.commits().zip(control.commits()) {
        assert_eq!(a.receipt.attempts, b.receipt.attempts);
        assert_eq!(a.receipt.events, b.receipt.events);
        assert_eq!(a.receipt.outcomes, b.receipt.outcomes);
    }
    println!("Learned word · {} bytes · {} cuts · {:?}", bytes.len(), cuts.len(), result(&run));
}

#[test]
fn the_learning_event_depends_on_actual_contact_attention_and_simultaneity() {
    let d = errand();
    let mut base = Run::new(1, compile(&d).unwrap());
    simulate_until(&mut base, 3).unwrap();
    for (id, adjustment) in [(2, Adjustment::Miss), (3, Adjustment::Ignore), (4, Adjustment::Delay { extra: 1 })] {
        let f = Frame { changes: vec![Change { signal: 5, adjustment }], ..Frame::default() };
        let mut branch = base.fork(id, "lose the second scene", f).unwrap();
        simulate_until(&mut branch, d.duration).unwrap();
        assert_eq!(result(&branch), Status::Expired);
        assert_eq!(branch.state().belief(10, 50), Some(Belief::Unknown));
        assert!(explain(&branch, Cause::Lesson(5)).is_none());
        assert_eq!(sounds_for(&branch, 10).count(), if adjustment == Adjustment::Miss { 2 } else { 3 });
        assert!(branch.commits().all(|c| c.receipt.attempts.is_empty()));
    }
    simulate_until(&mut base, d.duration).unwrap();
    assert_eq!(result(&base), DELIVERED);
    let mut hidden = d.clone();
    hidden.looks[2].radius_cm = 10;
    assert_eq!(result(&play(&hidden)), Status::Expired);
    let mut repeat = d.clone();
    repeat.signals.push(Signal { id: 6, ..repeat.signals[2].clone() });
    repeat.signals.reverse();
    repeat.looks.reverse();
    let replay = play(&repeat);
    assert_eq!(heard_by(&replay, 10).count(), 1);
    let lesson = replay.commits().flat_map(|c| &c.receipt.lessons).last().unwrap();
    assert_eq!(lesson.sounds, [5, 6]);
    assert_eq!(lesson.retained, [4, 5]);
    assert_eq!(result(&replay), DELIVERED);
}

#[test]
fn the_wrong_and_ambiguous_scenes_do_not_borrow_the_speakers_answer() {
    let mut d = errand();
    d.looks[2].target = 2;
    let wrong = play(&d);
    assert_eq!(wrong.state().belief(20, 50), Some(Belief::Known(3)));
    assert_eq!(wrong.state().belief(10, 50), Some(Belief::Known(2)));
    assert_eq!(wrong.commits().flat_map(|c| &c.receipt.attempts).next().unwrap().order.target, 2);
    assert_eq!(body_position(&wrong, 10, |_| true), Some([0, 1500, 0]));
    assert_eq!(result(&wrong), Status::Expired);
    d.looks[3].target = 3;
    let unclear = play(&d);
    assert_eq!(unclear.state().belief(10, 50), Some(Belief::Unknown));
    assert_eq!(body_position(&unclear, 10, |_| true), Some([0, 0, 0]));
    let mut control = d.clone();
    control.cast[0].learning.clear();
    let windows = [10, 20, 30].map(|actor| (actor, 0..130)).into();
    assert_eq!(
        project_perceptions(&unclear, &windows).unwrap(),
        project_perceptions(&play(&control), &windows).unwrap()
    );
}

fn earlier(count: usize) -> Draft {
    let mut d = errand();
    let account = d.memories.pop().unwrap();
    let mut prelude = Prelude { start: 10, observations: vec![account.observation], encounters: vec![] };
    for signal in d.signals.drain(1..=count) {
        prelude.encounters.push(Encounter {
            id: signal.id,
            speaker: 20,
            observer: 10,
            topic: 50,
            dispatch: signal.dispatch + 3,
            delivered: signal.dispatch + 4,
            revision: signal.revision,
            expires: None,
            admitted: true,
            language: signal.language,
        });
    }
    for look in d.looks.drain(..count * 2) {
        prelude.observations.push(Observation {
            id: look.id,
            recipient: 10,
            source: 10,
            topic: 80,
            value: look.target,
            revision: look.revision,
            observed: look.tick + 3,
            delivered: look.tick + 3,
            expires: Some(10),
        });
    }
    let basis = prelude.ids().map(|event| Basis { event, evidence: vec![10] }).collect();
    d.backstory = Some(Backstory { prelude, basis, earlier: vec![] });
    d
}

#[test]
fn lessons_survive_expired_sights_and_a_clock_reset_without_teaching_an_opening_fact() {
    for count in [1, 2] {
        let d = earlier(count);
        let review = d.review(2).unwrap();
        let package = compile(&d).unwrap();
        assert_eq!(package.earlier_lessons().count(), count);
        assert!(package.earlier_lessons().eq(review.earlier_lessons.iter()));
        let mut run = Run::new(1, package);
        assert!(role_briefing(&run, 10).unwrap().claims.is_empty());
        assert_eq!(sounds_for(&run, 10).count(), 0);
        assert!(explain(&run, Cause::Observation(4)).is_none());
        assert_eq!(review.earlier[&4].outcome, Outcome::Unintelligible);
        simulate_until(&mut run, d.duration).unwrap();
        assert_eq!(result(&run), DELIVERED);
        let proof = explain(&run, Cause::Objective(102)).unwrap();
        assert_eq!(proof.steps[&Cause::Lesson(4)].tick, -5);
        assert_eq!(proof.steps[&Cause::Sound(4)].parents, [Cause::Observation(2)]);
        assert_eq!(proof.steps[&Cause::Lesson(5)].tick, if count == 1 { 4 } else { -3 });
        assert_eq!(proof.steps[&Cause::Observation(3)].parents, [Cause::Sound(3), Cause::Lesson(4), Cause::Lesson(5)]);
        let mut lost = d.clone();
        lost.backstory.as_mut().unwrap().prelude.encounters[0].admitted = false;
        let delta = review.changes_to(&lost.review(2).unwrap()).unwrap();
        assert!(delta.earlier_lessons.removed.contains(&4));
        assert_eq!(delta.minds.modified, [10].into());
        assert_eq!(result(&play(&lost)), Status::Expired);
        let mut skeptical = d.clone();
        skeptical.backstory.as_mut().unwrap().earlier.push(EarlierProfile {
            actor: 10,
            before: 6,
            trusted: vec![10],
            vocabulary: vec![],
            evidence: vec![10],
        });
        let excluded = play(&skeptical);
        assert!(explain(&excluded, Cause::Lesson(4)).is_none());
        assert_eq!(result(&excluded), Status::Expired);
    }
}

#[test]
fn the_third_encounter_can_already_supply_evidence_before_the_cut() {
    let mut d = earlier(2);
    let b = d.backstory.as_mut().unwrap();
    b.prelude.encounters.push(Encounter {
        id: 6,
        dispatch: 8,
        delivered: 9,
        revision: 3,
        ..b.prelude.encounters[0].clone()
    });
    b.basis.push(Basis { event: 6, evidence: vec![10] });
    let run = Run::new(1, compile(&d).unwrap());
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(3)));
    assert_eq!(run.model().earlier_event(6).unwrap().lessons, [4, 5]);
    let proof = explain(&run, Cause::Observation(6)).unwrap();
    assert_eq!(
        proof.steps[&Cause::Observation(6)].parents,
        [Cause::Observation(2), Cause::Lesson(4), Cause::Lesson(5)]
    );
    assert_eq!(proof.steps[&Cause::Observation(6)].tick, -1);
    assert_eq!(role_briefing(&run, 10).unwrap().claims.len(), 1);
    assert!(role_briefing(&run, 30).unwrap().claims.is_empty());
}

#[test]
fn validation_includes_the_listener_topic_even_before_a_reading_exists() {
    let mut d = errand();
    d.signals[0].revision_basis = RevisionBasis::Dispatch;
    d.signals[1].language = None;
    d.signals[2].language = None;
    assert!(compile(&d).unwrap_err().to_string().contains("listener topic 50"));
    d.vocabulary.push(Entry { actor: 10, topic: 51, speak: false, understand: true, ..d.vocabulary[0].clone() });
    compile(&d).unwrap();
    let mut bad = d.clone();
    bad.cast[0].learning[0].evidence = vec![11];
    assert!(compile(&bad).unwrap_err().to_string().contains("learning"));
    d.cast[0].learning[0].language = 5;
    assert!(compile(&d).unwrap_err().to_string().contains("missing language"));
}
