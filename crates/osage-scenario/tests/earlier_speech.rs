// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Error as ArchiveError, Limits, load, save},
    minds::{
        Belief, Goal,
        language::{Entry, Utterance},
        prelude::{Encounter, Outcome, Prelude},
    },
    mission::Status,
    run::{Run, first_difference},
    *,
};

const LIMITS: Limits = Limits { bytes: 1 << 20, ticks: 130 };

fn errand(before: u64) -> Draft {
    let mut d = Draft::from_json(include_str!("data/score.json")).unwrap();
    // A repeat during the visit arrives at tick 50, exactly too late.
    d.signals[0].dispatch = 49;
    // The copyist can leave an offer standing until consent opens at 100.
    d.cast[0].offer.as_mut().unwrap().goal = Some(1);
    d.cast[0].goals.push(Goal {
        id: 1,
        topic: 50,
        opens: 0,
        before: 130,
        estimated_ticks: 70,
        priority: 1,
        targets: vec![],
        evidence: vec![10],
    });
    let word = Entry {
        actor: 20,
        language: 4,
        topic: 50,
        value: 3,
        form: 7,
        speak: true,
        understand: false,
        evidence: vec![10, 12],
    };
    d.vocabulary = vec![Entry { actor: 10, speak: false, understand: true, evidence: vec![10], ..word.clone() }, word];
    let account = d.memories.pop().unwrap();
    d.memories.clear();
    d.backstory = Some(Backstory {
        prelude: Prelude {
            start: 10,
            observations: vec![account.observation],
            encounters: vec![Encounter {
                id: 1,
                speaker: 20,
                observer: 10,
                topic: 50,
                language: Some(4),
                dispatch: 2,
                delivered: 5,
                revision: 1,
                expires: None,
                admitted: true,
            }],
        },
        basis: vec![Basis { event: 2, evidence: account.evidence }, Basis { event: 1, evidence: vec![10] }],
        earlier: vec![EarlierProfile { actor: 10, before, trusted: vec![20], vocabulary: vec![], evidence: vec![10] }],
    });
    d
}

fn play(d: &Draft) -> Run<Package> {
    let mut r = Run::new(1, compile(d).unwrap());
    simulate_until(&mut r, d.duration).unwrap();
    r
}

#[test]
fn the_same_word_learned_one_tick_later_changes_the_delivery() {
    let early = errand(5);
    let late = errand(6);
    let initial = early.review(2).unwrap();
    let next = late.review(2).unwrap();
    let edits = initial.changes_to(&next).unwrap();
    assert_eq!(edits.earlier.modified, [1].into());
    assert_eq!(edits.minds.modified, [10].into());
    assert!(edits.cast.is_empty() && edits.assignments.is_empty() && !edits.vocabulary);
    assert_eq!(initial.map.space, next.map.space);
    let mut first: Option<Vec<u8>> = None;
    for (d, review, expected, departure) in
        [(&early, &initial, Outcome::Admitted, 0), (&late, &next, Outcome::Unintelligible, 50)]
    {
        let package = compile(d).unwrap();
        let event = package.earlier_event(1).unwrap();
        assert_eq!(event, &review.earlier[&1]);
        assert_eq!(event.outcome, expected);
        assert_eq!(event.utterance, Some(Utterance { language: 4, form: 7 }));
        assert_eq!(event.assertions, [10, 12]);
        let understood = departure == 0;
        assert_eq!(event.interpretation, understood.then_some((50, 3)));
        let mut r = Run::new(1, package.clone());
        let claims = role_briefing(&r, 10).unwrap().claims;
        assert_eq!(claims.len(), usize::from(understood));
        assert!(role_briefing(&r, 30).unwrap().claims.is_empty());
        assert_eq!(sounds_for(&r, 10).count(), 0);
        assert_eq!(heard_by(&r, 10).count(), 0);
        let observation = Cause::Observation(1);
        let proof = explain(&r, observation);
        if understood {
            assert_eq!((claims[0].source, claims[0].topic, claims[0].value), (20, 50, 3));
            let steps = proof.unwrap().steps;
            assert_eq!(steps[&observation].tick, -5);
            assert_eq!(steps[&observation].parents, [Cause::Observation(2)]);
            assert_eq!(steps[&observation].assertions, [10, 12]);
        } else {
            assert!(proof.is_none());
        }
        let opening = r.checkpoint();
        simulate_until(&mut r, 130).unwrap();
        let status = diagnose(&r, 102).unwrap().outcome.status;
        let start = r.commits().position(|c| !c.receipt.attempts.is_empty()).unwrap();
        println!("Prior speech {expected:?} · departure {} · {status:?}", start);
        assert_eq!(start, departure);
        assert_eq!(status, if understood { Status::Met { tick: 100, event: 3 } } else { Status::Expired });
        assert_eq!(r.state().holder(77), Some(30));
        assert_eq!(
            r.commits().flat_map(|c| &c.receipt.events).last().unwrap().tick,
            if understood { 100 } else { 120 }
        );
        // Independent behavioural control. Author the shared-code conversation
        // directly, with exactly the contact that supplies the initial report.
        let mut reference = d.clone();
        let story = reference.backstory.as_mut().unwrap();
        story.earlier.clear();
        story.prelude.encounters[0].language = None;
        story.prelude.encounters[0].admitted = understood;
        let control = play(&reference);
        assert_eq!(first_difference(r.commits(), control.commits()), None);
        assert_eq!(first_difference(r.commits(), r.restore(&opening, 130).unwrap().commits()), None);
        let bytes = save(&r).unwrap();
        assert_eq!(first_difference(r.commits(), load(package.clone(), &bytes, LIMITS).unwrap().commits()), None);
        if let Some(ref previous) = first {
            assert!(matches!(load(package, previous, LIMITS), Err(ArchiveError::WrongBuild)));
        }
        first = Some(bytes);
    }
}

#[test]
fn an_early_arrival_without_a_standing_offer_is_not_acceptance() {
    let mut d = errand(5);
    d.cast[0].offer.as_mut().unwrap().goal = None;
    let r = play(&d);
    assert_eq!(r.state().belief(10, 50), Some(Belief::Known(3)));
    assert_eq!(diagnose(&r, 100).unwrap().outcome.status, Status::Met { tick: 70, event: 1 });
    assert_eq!(diagnose(&r, 102).unwrap().outcome.status, Status::Expired);
    assert_eq!(r.state().holder(77), Some(10));
}

#[test]
fn the_author_sees_why_two_identical_decisions_lack_a_past_report() {
    let mut unknown = errand(6);
    unknown.signals[0].language = Some(4);
    let mut skeptical = unknown.clone();
    let earlier = &mut skeptical.backstory.as_mut().unwrap().earlier[0];
    earlier.trusted.clear();
    earlier.vocabulary.push(Entry { value: 2, ..skeptical.vocabulary[0].clone() });
    let a = unknown.review(2).unwrap();
    let b = skeptical.review(2).unwrap();
    let diff = a.changes_to(&b).unwrap();
    assert_eq!(diff.earlier.modified, [1].into());
    assert!(diff.minds.is_empty());
    assert_eq!(a.earlier[&1].outcome, Outcome::Unintelligible);
    assert_eq!(b.earlier[&1].outcome, Outcome::Untrusted);
    assert_eq!(b.earlier[&1].interpretation, Some((50, 2)));
    let left = play(&unknown);
    let right = play(&skeptical);
    assert_eq!(first_difference(left.commits(), right.commits()), None);
    let windows = [10, 20, 30].map(|actor| (actor, 0..130)).into();
    assert_eq!(project_perceptions(&left, &windows).unwrap(), project_perceptions(&right, &windows).unwrap());
    for r in [&left, &right] {
        assert!(explain(r, Cause::Observation(1)).is_none());
        assert_eq!(r.state().belief(10, 50), Some(Belief::Known(3)));
        assert_eq!(heard_by(r, 10).next().unwrap().report.id, 3);
        assert_eq!(sounds_for(r, 10).count(), 1);
    }
    let bytes = save(&left).unwrap();
    assert!(matches!(load(right.model().clone(), &bytes, LIMITS), Err(ArchiveError::WrongBuild)));
}

#[test]
fn opening_and_live_revisions_follow_the_interpreted_topic_after_expiry() {
    let mut d = errand(6);
    let b = d.backstory.as_mut().unwrap();
    let e = &mut b.prelude.encounters[0];
    e.revision = 90;
    e.expires = Some(10);
    e.topic = 55;
    b.prelude.observations[0].topic = 55;
    d.vocabulary[1].topic = 55;
    b.earlier[0].vocabulary.push(d.vocabulary[0].clone());
    d.signals[0].revision_basis = RevisionBasis::Dispatch;
    assert!(compile(&d).unwrap_err().to_string().contains("opening revision 90"));
    d.signals[0].revision = 42;
    let r = play(&d);
    assert_eq!(r.model().earlier_event(1).unwrap().interpretation, Some((50, 3)));
    assert_eq!(r.model().earlier_event(1).unwrap().outcome, Outcome::Admitted);
    assert_eq!(d.review(2).unwrap().initial_belief(10, 50), Some(Belief::Unknown));
    assert_eq!(d.review(2).unwrap().initial_belief(10, 55), Some(Belief::Unknown));
}

#[test]
fn require_admitted_basis_for_the_earlier_schedule_and_each_word() {
    for change in 0..5 {
        let mut d = errand(6);
        let b = d.backstory.as_mut().unwrap();
        match change {
            0 => b.earlier[0].evidence = vec![11],
            1 => b.earlier[0].vocabulary.push(Entry { evidence: vec![11], ..d.vocabulary[0].clone() }),
            2 => b.prelude.encounters[0].language = Some(987),
            3 => {
                b.prelude.encounters[0].id = 3;
                b.basis[1].event = 3;
            }
            _ => b.earlier[0].actor = 77,
        }
        assert!(compile(&d).is_err(), "case {change}");
    }
}
