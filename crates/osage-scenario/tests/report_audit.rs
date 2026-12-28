// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    minds::{
        Belief, Goal, WaitReason,
        language::Entry,
        prelude::{Encounter, Prelude},
    },
    run::{Run, first_difference},
    *,
};

fn score() -> Draft {
    Draft::from_json(include_str!("data/score.json")).unwrap()
}

fn run_to_delivery(draft: &Draft) -> Run<Package> {
    let mut run = Run::new(1, compile(draft).unwrap());
    let saved = run.checkpoint();
    simulate_until(&mut run, 41).unwrap();
    let replay = run.restore(&saved, run.cut()).unwrap();
    assert_eq!(first_difference(run.commits(), replay.commits()), None);
    assert_eq!(run.state(), replay.state());
    run
}

fn rejected(run: &Run<Package>, reason: Reception, parent: Cause) {
    let heard = heard_by(run, 10).next().unwrap();
    assert_eq!(heard.reception, reason);
    assert_eq!(heard.report.id, 3);
    assert!(explain(run, Cause::Observation(3)).is_none());
    let key = Cause::Reception(3);
    let proof = explain(run, key).unwrap();
    assert_eq!(proof.steps[&key].parents, [parent]);
    assert_eq!(proof.steps[&key].tick, 40);
    assert_eq!(proof.steps[&Cause::Dispatch(3)].parents, [Cause::Observation(2)]);
    assert!(run.commits().next_back().unwrap().receipt.attempts.is_empty());
}

#[test]
fn ignoring_a_report_on_a_branch_preserves_the_original_decision_and_its_audit() {
    let mut run = Run::new(1, compile(&score()).unwrap());
    simulate_until(&mut run, 39).unwrap();
    let cut = run.checkpoint();
    let mut ignored = run
        .fork(
            2,
            "Ignore the revised meeting place",
            Frame { changes: vec![Change { signal: 3, adjustment: Adjustment::Ignore }], ..Default::default() },
        )
        .unwrap();
    assert!(explain(&ignored, Cause::Reception(3)).is_none());
    simulate_until(&mut ignored, 41).unwrap();
    rejected(&ignored, Reception::Ignored, Cause::Dispatch(3));
    assert_eq!(ignored.state().belief(10, 50), Some(Belief::Known(2)));
    let replay = ignored.restore(&cut, ignored.cut()).unwrap();
    assert_eq!(explain(&replay, Cause::Reception(3)), explain(&ignored, Cause::Reception(3)));

    simulate_until(&mut run, 41).unwrap();
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(3)));
    assert!(explain(&run, Cause::Reception(3)).is_none());
    let attempt = Cause::Attempt { tick: 40, actor: 10 };
    let proof = explain(&run, attempt).unwrap();
    assert_eq!(proof.steps[&attempt].parents, [Cause::Observation(3)]);
    assert_eq!(proof.steps[&Cause::Observation(3)].parents, [Cause::Dispatch(3)]);
}

#[test]
fn decoding_an_untrusted_claim_is_distinct_from_only_hearing_a_sound() {
    let mut draft = score();
    draft.memories.remove(0);
    draft.cast[0].policy.trusted.clear();
    draft.signals[0].language = Some(7);
    let speaker = Entry {
        actor: 20,
        language: 7,
        topic: 50,
        value: 3,
        form: 91,
        speak: true,
        understand: false,
        evidence: vec![10],
    };
    draft.vocabulary.push(speaker.clone());
    let unknown = run_to_delivery(&draft);
    assert!(explain(&unknown, Cause::Sound(3)).is_some());
    assert!(explain(&unknown, Cause::Reception(3)).is_none());
    assert!(explain(&unknown, Cause::Observation(3)).is_none());
    assert!(heard_by(&unknown, 10).next().is_none());

    draft.vocabulary.push(Entry { actor: 10, speak: false, understand: true, value: 2, ..speaker });
    let untrusted = run_to_delivery(&draft);
    rejected(&untrusted, Reception::Untrusted, Cause::Sound(3));
    assert_eq!(heard_by(&untrusted, 10).next().unwrap().report.value, 2);
    assert_eq!(untrusted.state().belief(10, 50), Some(Belief::Unknown));
}

#[test]
fn stale_mail_never_retries_an_agenda_but_equal_revision_disagreement_is_admitted() {
    let mut draft = score();
    draft.space.links.retain(|link| link.to != 2);
    draft.memories[0].observation.revision = 3;
    draft.cast[0].goals.push(Goal {
        id: 1,
        topic: 50,
        opens: 0,
        before: 120,
        estimated_ticks: 1,
        priority: 1,
        targets: vec![],
        evidence: vec![10],
    });
    let stale = run_to_delivery(&draft);
    assert_eq!(stale.commits().next().unwrap().receipt.attempts[0].result, Err(Refusal::NoPath));
    rejected(&stale, Reception::Superseded, Cause::Dispatch(3));
    assert_eq!(stale.state().belief(10, 50), Some(Belief::Known(2)));

    draft.signals[0].revision = 3;
    let disputed = run_to_delivery(&draft);
    assert_eq!(heard_by(&disputed, 10).next().unwrap().reception, Reception::Admitted);
    assert!(explain(&disputed, Cause::Observation(3)).is_some());
    assert_eq!(disputed.state().belief(10, 50), Some(Belief::Conflict));
    assert_eq!(disputed.commits().next_back().unwrap().receipt.waiting, [(10, 1, WaitReason::Conflict)]);
}

#[test]
fn an_expired_pre_mission_account_still_prevents_stale_mail() {
    let mut draft = score();
    let speaker = draft.memories.pop().unwrap().observation;
    draft.memories.clear();
    draft.backstory = Some(Backstory {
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
                revision: 3,
                dispatch: 1,
                delivered: 2,
                expires: Some(4),
                admitted: true,
            }],
        },
        basis: vec![Basis { event: 1, evidence: vec![10] }, Basis { event: 2, evidence: vec![10, 12] }],
    });
    let stale = run_to_delivery(&draft);
    rejected(&stale, Reception::Superseded, Cause::Dispatch(3));
    assert_eq!(stale.state().belief(10, 50), Some(Belief::Unknown));
}

#[test]
fn a_clear_but_older_sighting_cannot_replace_a_newer_perception() {
    let mut draft = score();
    draft.looks.push(Look {
        id: 4,
        actor: 20,
        target: 2,
        search: None,
        subject: None,
        tick: 39,
        topic: 50,
        revision: 1,
        radius_cm: 2000,
        evidence: vec![10],
    });
    let run = run_to_delivery(&draft);
    assert_eq!(run.commits().nth(39).unwrap().receipt.sights[0].report.as_ref().unwrap().value, 2);
    assert!(explain(&run, Cause::Observation(4)).is_none());
    assert!(explain(&run, Cause::Reception(4)).is_some());
    let proof = explain(&run, Cause::Observation(3)).unwrap();
    assert_eq!(proof.steps[&Cause::Dispatch(3)].parents, [Cause::Observation(2)]);
    assert_eq!(run.state().belief(10, 50), Some(Belief::Known(3)));
}
