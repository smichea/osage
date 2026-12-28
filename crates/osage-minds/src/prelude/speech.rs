// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::tests::{cast, saw, tell};
use super::*;
use crate::{Reason, language::Entry};

fn word(actor: u64, form: u64, topic: u64, value: u64, speak: bool) -> Entry {
    Entry { actor, language: 1, form, topic, value, speak, understand: !speak, evidence: vec![1000 + actor] }
}

fn period(actor: u64, before: u64, trusted: &[u64], vocabulary: Vec<Entry>) -> EarlierProfile {
    EarlierProfile { actor, before, trusted: trusted.to_vec(), vocabulary, evidence: vec![100 + actor] }
}

fn conversation(send: u64, arrival: u64) -> Prelude {
    Prelude {
        start: 8,
        observations: vec![saw(90, 1, 3, 0)],
        encounters: vec![Encounter { language: Some(1), delivered: arrival, ..tell(8, 1, 2, send) }],
    }
}

// Independent forward run with a linear schedule scan, no profile index,
// prelude queue, rebase or frozen snapshot from the system under test.
fn live(p: &Prelude, cast: &[Policy], words: &[Entry], rows: &[EarlierProfile]) -> (Mind, Outcome, Option<Utterance>) {
    let e = &p.encounters[0];
    let mut observer = Mind::new(cast[1].clone());
    let mut speaker = Mind::new(cast[0].clone());
    speaker.observe_live(&p.observations[0], 0).unwrap();
    let at = |actor, tick| rows.iter().filter(|r| r.actor == actor && tick < r.before).min_by_key(|r| r.before);
    let send = at(1, e.dispatch).map_or(words, |r| r.vocabulary.as_slice());
    let book = Book::new(send).unwrap();
    let Ok(speech) = book.encode(&speaker, 7, 1, e.dispatch) else { return (observer, Outcome::Inexpressible, None) };
    let hear = at(2, e.delivered);
    let book = Book::new(hear.map_or(words, |r| r.vocabulary.as_slice())).unwrap();
    let sound = Some(speech.utterance);
    let Some(meaning) = book.decode(2, speech.utterance) else { return (observer, Outcome::Unintelligible, sound) };
    if let Some(row) = hear {
        observer.policy.trusted.clone_from(&row.trusted);
    }
    let report = Observation {
        id: 8,
        source: 1,
        recipient: 2,
        revision: e.revision,
        observed: e.dispatch,
        delivered: e.delivered,
        expires: e.expires,
        topic: meaning.topic,
        value: meaning.value,
    };
    let status = match observer.observe_live(&report, e.delivered).unwrap() {
        Admission::Admitted => Outcome::Admitted,
        Admission::Untrusted => Outcome::Untrusted,
        other => panic!("unexpected {other:?}"),
    };
    observer.policy.trusted.clone_from(&cast[1].trusted);
    (observer, status, sound)
}

#[test]
fn every_learning_and_delivery_boundary_matches_uninterrupted_speech() {
    let mut total = 0;
    let mut direct_errors = 0;
    let mut constant_errors = 0;
    for speaker_switch in 2..=8 {
        for listener_switch in 1..=8 {
            for mask in 0..8 {
                let sense = if mask & 4 == 0 { 3 } else { 5 };
                let words = [word(1, 20, 7, 3, true), word(2, 20, 7, sense, false), word(2, 10, 7, 5, false)];
                let book = Book::new(&words).unwrap();
                let mut people = cast();
                if mask & 1 == 0 {
                    people[1].trusted.clear();
                }
                let rows = [
                    period(1, speaker_switch, &[1], vec![word(1, 10, 7, 3, true)]),
                    period(2, listener_switch, if mask & 2 == 0 { &[] } else { &[1] }, vec![word(2, 10, 9, 4, false)]),
                    period(1, 1, &[1], vec![]),
                ];
                for send in 0..7 {
                    for delivered in send + 1..8 {
                        let p = conversation(send, delivered);
                        let (mut oracle, status, sound) = live(&p, &people, &words, &rows);
                        let built = p.compile_with(&people, &book, &rows).unwrap();
                        let mut actual = built.mind(2).unwrap().clone();
                        assert_eq!(built.outcomes[&8], status);
                        assert_eq!(built.details[&8].utterance, sound);
                        assert_eq!(built.parents.contains_key(&8), status == Outcome::Admitted);
                        let compare = |x: &Mind, t| [x.belief(7, t), x.belief(9, t)];
                        let expected = compare(&oracle, 8);
                        assert_eq!(compare(&actual, 0), expected);
                        assert_eq!(actual.propose(0), oracle.propose(8));
                        let (baseline, _, _) = live(&p, &people, &words, &[]);
                        constant_errors += usize::from(compare(&baseline, 8) != expected);
                        let mut direct = p.clone();
                        direct.encounters[0].language = None;
                        let old = direct.compile(&people).unwrap();
                        direct_errors += usize::from(compare(old.mind(2).unwrap(), 0) != expected);
                        for topic in [7, 9] {
                            assert_eq!(actual.support(topic, 0), oracle.support(topic, 8));
                            assert_eq!(actual.latest_revision(1, topic, 0), oracle.latest_revision(1, topic, 8));
                        }
                        // Trust is back to the opening policy, even for an
                        // account admitted under a different relationship.
                        let new = Observation { source: 1, revision: 2, ..saw(91, 2, 6, 0) };
                        let later = Observation { observed: 8, delivered: 8, ..new.clone() };
                        assert_eq!(actual.observe_live(&new, 0), oracle.observe_live(&later, 8));
                        assert_eq!(actual.propose(0), oracle.propose(8));
                        total += 1;
                    }
                }
            }
        }
    }
    println!(
        "{total} histories · direct differences {direct_errors} · opening-only differences {constant_errors} · indexed differences 0"
    );
    assert_eq!(total, 12544);
    assert!(direct_errors > 0 && constant_errors > 0);
}

#[test]
fn a_translation_can_preserve_a_misunderstanding_after_both_words_are_forgotten() {
    let mut p = conversation(2, 3);
    p.encounters.push(Encounter { language: Some(1), topic: 9, ..tell(4, 2, 3, 3) });
    p.observations.push(Observation { revision: 2, ..saw(91, 1, 7, 3) });
    let rows = [
        period(1, 3, &[1], vec![word(1, 70, 7, 3, true)]),
        period(2, 4, &[1], vec![word(2, 70, 9, 55, false), word(2, 80, 9, 55, true)]),
        period(3, 5, &[2], vec![word(3, 80, 7, 6, false)]),
    ];
    let mut people = cast();
    people[2].trusted.clear();
    let empty = Book::default();
    let built = p.compile_with(&people, &empty, &rows).unwrap();
    assert_eq!(built.parents[&4], [8]);
    assert_eq!(built.parents[&8], [90]);
    assert_eq!(built.details[&8].evidence, [101, 102, 1001, 1002]);
    assert_eq!(built.details[&4].interpretation, Some((7, 6)));
    assert_eq!(built.mind(1).unwrap().belief(7, 0), Belief::Known(7));
    assert_eq!(built.mind(2).unwrap().belief(9, 0), Belief::Known(55));
    let last = built.mind(3).unwrap();
    let proposal = last.propose(0).unwrap();
    assert_eq!((proposal.target, proposal.reason, proposal.evidence), (6, Reason::Memory, vec![4]));
    assert_eq!(empty.encode(last, 7, 1, 0), Err(Blocked::Inexpressible));
    p.encounters.reverse();
    p.observations.reverse();
    let mut reversed = rows.clone();
    reversed.reverse();
    assert_eq!(built, p.compile_with(&people, &empty, &reversed).unwrap());
    p.encounters[1].admitted = false;
    let blocked = p.compile_with(&people, &empty, &rows).unwrap();
    assert_eq!(blocked.outcomes[&8], Outcome::NoContact);
    assert!(!blocked.details.contains_key(&8));
    assert_eq!(blocked.outcomes[&4], Outcome::Unknown);
    assert!(blocked.mind(3).unwrap().propose(0).is_none());
}

#[test]
fn an_expired_correction_blocks_a_late_translation_only_on_the_topic_understood() {
    let book = Book::new(&[word(1, 11, 7, 3, true), word(2, 11, 9, 4, false)]).unwrap();
    let mut p = conversation(1, 7);
    p.encounters.push(Encounter { language: Some(1), revision: 5, expires: Some(5), ..tell(3, 1, 2, 2) });
    let r = p.compile_with(&cast(), &book, &[]).unwrap();
    assert_eq!(r.outcomes[&3], Outcome::Admitted);
    assert_eq!(r.outcomes[&8], Outcome::Superseded);
    assert_eq!(r.details[&8].interpretation, Some((9, 4)));
    assert!(!r.parents.contains_key(&8));
    let mut m = r.mind(2).unwrap().clone();
    assert_eq!(m.belief(9, 0), Belief::Unknown);
    assert_eq!(m.latest_revision(1, 9, 0), Some(5));
    assert_eq!(m.latest_revision(1, 7, 0), None);
    let stale = Observation { source: 1, topic: 9, ..saw(12, 2, 7, 0) };
    assert_eq!(m.observe_live(&stale, 0), Ok(Admission::Superseded));
    assert_eq!(m.observe_live(&Observation { topic: 7, id: 13, ..stale }, 0), Ok(Admission::Admitted));
    let earlier = period(2, 5, &[1], vec![]);
    let held = p.compile_with(&cast(), &book, &[earlier]).unwrap();
    assert_eq!(held.outcomes[&3], Outcome::Unintelligible);
    assert_eq!(held.outcomes[&8], Outcome::Admitted);
    assert_eq!(held.mind(2).unwrap().belief(9, 0), Belief::Known(4));
}

#[test]
fn invalid_histories_and_implicit_translation_fail_closed() {
    let mut p = conversation(1, 3);
    let book = Book::default();
    let valid = period(2, 8, &[1], vec![word(2, 11, 7, 3, false)]);
    assert!(p.compile(&cast()).is_err());
    for edit in 0..9 {
        let mut row = valid.clone();
        let mut rows = vec![];
        match edit {
            0 => row.actor = 5,
            1 => row.vocabulary[0].actor = 1,
            2 => row.evidence.clear(),
            3 => row.trusted.push(9),
            4 => row.before = 0,
            5 => row.before = 9,
            6 => row.vocabulary.push(row.vocabulary[0].clone()),
            7 => row.vocabulary[0].evidence.clear(),
            _ => rows.push(valid.clone()),
        }
        rows.push(row);
        assert!(p.compile_with(&cast(), &book, &rows).is_err(), "edit {edit}");
    }
    p.encounters[0].language = None;
    let r = p.compile_with(&cast(), &book, &[period(2, 4, &[], vec![])]).unwrap();
    assert_eq!(r.outcomes[&8], Outcome::Untrusted);
    let r = p.compile_with(&cast(), &book, &[period(2, 3, &[], vec![])]).unwrap();
    assert_eq!(r.outcomes[&8], Outcome::Admitted);
    assert!(p.compile_with(&cast(), &book, &[period(1, 1, &[], vec![])]).is_err());
}

#[test]
fn five_hundred_and_twelve_people_across_a_sparse_prelude() {
    let mut p = Prelude { start: u64::MAX, observations: vec![saw(1, 1, 3, 0)], encounters: vec![] };
    let mut people = vec![];
    let mut words = vec![];
    let mut rows = vec![];
    for actor in 1..=512 {
        let entry = word(actor, 40, 7, 3, actor == 1);
        people.push(Policy { actor, trusted: vec![1], topic: 7, verb: 60 });
        words.push(entry.clone());
        rows.push(period(actor, u64::MAX, &[1], vec![entry]));
        rows.push(period(actor, 1, &[1], vec![]));
        if actor != 1 {
            p.encounters.push(Encounter { language: Some(1), delivered: u64::MAX - 1, ..tell(actor, 1, actor, 1) });
        }
    }
    let book = Book::new(&words).unwrap();
    let check = |profiles: &[EarlierProfile]| p.compile_with(&people, &book, profiles).unwrap();
    let reference = check(&[]);
    let indexed = check(&rows);
    assert_eq!(reference.minds, indexed.minds);
    assert_eq!(reference.outcomes, indexed.outcomes);
    assert_eq!(reference.parents, indexed.parents);
    assert_eq!(reference.memories.len(), 512);
    assert_eq!(indexed.details[&512].interpretation, Some((7, 3)));

    // Diagnostic only. No timing threshold and no repetition in debug CI.
    if !cfg!(debug_assertions) {
        use std::{hint::black_box, time::Instant};
        let mut samples = [Vec::new(), Vec::new()];
        for i in 0..21 {
            for j in [i % 2, 1 - i % 2] {
                let input = if j == 0 { &[][..] } else { rows.as_slice() };
                let start = Instant::now();
                for _ in 0..5 {
                    black_box(check(black_box(input)));
                }
                samples[j].push(start.elapsed().as_nanos() / 5);
            }
        }
        for (i, v) in samples.iter_mut().enumerate() {
            v.sort_unstable();
            println!("{} profiles · prelude ns min {} median {} max {}", i * rows.len(), v[0], v[10], v[20]);
        }
    }

    rows.iter_mut().find(|row| row.actor == 300 && row.before == u64::MAX).unwrap().vocabulary.clear();
    let missing = check(&rows);
    let changed: Vec<_> = (1..=512).filter(|&id| missing.mind(id) != reference.mind(id)).collect();
    assert_eq!(changed, [300]);
    assert_eq!(missing.outcomes[&300], Outcome::Unintelligible);
    assert_eq!(missing.memories.len(), 511);
}
