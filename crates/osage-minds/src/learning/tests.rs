// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::{Admission, Belief, Observation, Policy, language::Entry};

fn rule() -> Learning {
    Learning { language: 4, scene_topic: 80, topic: 50, minimum: 2, window: 2, misses: 0, evidence: vec![10] }
}

fn candidates(mask: u8) -> Arc<[u64]> {
    (1..=3).filter(|v| mask & (1 << (v - 1)) != 0).collect()
}

fn unique(mask: u8) -> Option<u64> {
    (mask.count_ones() == 1).then(|| u64::from(mask.trailing_zeros()) + 1)
}

#[test]
fn every_five_scene_history_matches_explicitly_dropping_zero_or_one_scene() {
    // All nonempty subsets of three referents, in all orders with repetition.
    let rule = Learning { minimum: 3, window: 4, misses: 1, ..rule() };
    let mut scores = [[0; 3]; 3];
    for mut key in 0..7u32.pow(5) {
        let scenes: [u8; 5] = std::array::from_fn(|_| {
            let mask = (key % 7 + 1) as u8;
            key /= 7;
            mask
        });
        let mut word = Window::default();
        for (i, &mask) in scenes.iter().enumerate() {
            word.push(&rule, i as u64, candidates(mask));
            let active = &scenes[i.saturating_sub(3)..=i];
            let mut possible = 0;
            if active.len() >= 3 {
                for skip in 0..=active.len() {
                    let mut common = 7;
                    for (j, m) in active.iter().enumerate() {
                        if j != skip {
                            common &= m;
                        }
                    }
                    possible |= common;
                }
            }
            assert_eq!(word.reading, unique(possible), "history {active:?}");
            // Compare each four-scene sequence once. In the noisy subset
            // referent 1 is in view exactly three times, by construction.
            if i != 3 || scenes[4] != 1 || active.iter().filter(|&&m| m & 1 != 0).count() != 3 {
                continue;
            }
            let intersection = active.iter().fold(7, |x, y| x & y);
            let counts = [1, 2, 4].map(|v| active.iter().filter(|&&m| m & v != 0).count());
            let peak = counts.iter().max().unwrap();
            let winners = (0..3).filter(|&j| counts[j] == *peak).fold(0, |mask, j| mask | (1 << j));
            for (row, answer) in scores.iter_mut().zip([unique(intersection), unique(winners), word.reading]) {
                row[match answer {
                    Some(1) => 0,
                    Some(_) => 1,
                    None => 2,
                }] += 1;
            }
        }
    }
    println!(
        "16,807 histories x 5 prefixes · noisy correct/wrong/undecided · intersection, frequency, bounded {scores:?}"
    );
    assert_eq!(scores, [[0, 120, 648], [288, 120, 360], [288, 0, 480]]);
}

#[test]
fn eviction_can_retract_then_replace_a_word_even_at_the_maximum_window() {
    let mut word = Window::default();
    let rule = Learning { minimum: 255, window: 255, ..rule() };
    for id in 1..=256 {
        word.push(&rule, id, candidates(1));
    }
    assert_eq!(word.reading, Some(1));
    word.push(&rule, 257, candidates(2));
    assert_eq!(word.reading, None);
    for id in 258..=511 {
        word.push(&rule, id, candidates(2));
    }
    assert_eq!(word.reading, Some(2));
    assert_eq!(word.counts, [(2, 255)].into());
    assert_eq!(word.supports(), (257..=511).collect::<Vec<_>>());
}

const WORD: Utterance = Utterance { language: 4, form: 7 };
fn person(actor: u64) -> Mind {
    Mind::new(Policy { actor, trusted: vec![actor, 999], topic: 50, verb: 1 })
}
fn sound(id: u64) -> Exposure {
    Exposure { id, source: 999, utterance: WORD }
}
fn sight(actor: u64, tick: u64, id: u64, value: u64) -> Observation {
    Observation {
        id,
        recipient: actor,
        source: actor,
        topic: 80,
        value,
        revision: tick,
        observed: tick,
        delivered: tick,
        expires: None,
    }
}

#[test]
fn only_fresh_personal_sights_and_distinct_trusted_encounters_count() {
    let book = Book::default();
    let mut m = person(10).with_learning(&[rule()]).unwrap();
    for report in [
        sight(10, 0, 1, 1),
        Observation { source: 999, ..sight(10, 1, 2, 1) },
        Observation { observed: 0, ..sight(10, 1, 3, 1) },
        Observation { revision: 0, ..sight(10, 1, 4, 1) },
        sight(10, 1, 5, 3),
        sight(10, 1, 6, 3),
        sight(10, 2, 7, 3),
    ] {
        assert!(m.observe(&report, report.delivered).unwrap());
    }
    assert!(!m.observe(&sight(11, 1, 8, 1), 1).unwrap());
    let sounds =
        [sound(12), Exposure { source: 10, ..sound(13) }, sound(11), sound(11), Exposure { source: 22, ..sound(14) }];
    let sights = [8, 6, 5, 1, 2, 5, 3, 4, 7];
    let mut reversed = m.clone();
    let update = m.learn(&book, 1, &sounds, &sights).unwrap();
    assert_eq!(update, reversed.learn(&book, 1, &[sound(11), sound(12)], &[5, 6]).unwrap());
    assert_eq!(update[0].sights, [5, 6]);
    assert_eq!(update[0].sounds, [11, 12]);
    assert_eq!(update[0].value, None);
    assert!(m.learn(&book, 1, &[sound(15)], &[5]).is_err());
    assert_eq!(m, reversed);
    let next = m.learn(&book, 2, &[sound(16)], &[7]).unwrap();
    assert_eq!(next[0].value, Some(3));
    assert_eq!(m.interpret(&book, WORD).unwrap().lessons, [11, 16]);
    assert_eq!(m.belief(50, 2), Belief::Unknown);
    assert_eq!(reversed.interpret(&book, WORD), None);
    let explicit = Book::new(&[Entry {
        actor: 10,
        language: 4,
        form: 7,
        topic: 9,
        value: 2,
        speak: false,
        understand: true,
        evidence: vec![20],
    }])
    .unwrap();
    let read = m.interpret(&explicit, WORD).unwrap();
    assert_eq!((read.meaning.topic, read.meaning.value), (9, 2));
    assert!(read.lessons.is_empty());
    assert!(book.express(10, 50, 4, 3).is_none());
    assert_eq!(m.interpret(&book, Utterance { language: 5, form: 7 }), None);
}

#[test]
fn reject_unsupported_or_incoherent_rules() {
    for invalid in [
        Learning { minimum: 1, ..rule() },
        Learning { misses: 1, ..rule() },
        Learning { window: 1, ..rule() },
        Learning { evidence: vec![], ..rule() },
    ] {
        assert!(person(10).with_learning(&[invalid]).is_err());
    }
    assert!(person(10).with_learning(&[rule(), rule()]).is_err());
}

#[test]
fn five_hundred_and_twelve_listeners_keep_independent_scenes_across_a_fork() {
    let book = Book::default();
    let batch = |enabled| {
        let rules = if enabled { vec![rule()] } else { vec![] };
        let mut minds: Vec<_> = (1..=512).map(|id| person(id).with_learning(&rules).unwrap()).collect();
        let start = std::time::Instant::now();
        for tick in 1..=3 {
            for mind in &mut minds {
                let actor = mind.policy.actor;
                let id = 10 * actor + tick * 2;
                let seen = sight(actor, tick, id, actor);
                assert_eq!(mind.observe_live(&seen, tick).unwrap(), Admission::Admitted);
                std::hint::black_box(mind.interpret(&book, WORD));
                if enabled {
                    std::hint::black_box(mind.learn(&book, tick, &[sound(id + 1)], &[id]).unwrap());
                }
            }
        }
        (minds, start.elapsed().as_micros())
    };
    let (minds, _) = batch(true);
    let mut branch = minds.clone();
    let person = &mut branch[0];
    person.observe_live(&sight(1, 4, 18, 42), 4).unwrap();
    person.learn(&book, 4, &[sound(19)], &[18]).unwrap();
    assert_eq!(person.interpret(&book, WORD), None);
    assert_eq!(branch[1..], minds[1..]);
    for m in &minds {
        assert_eq!(m.interpret(&book, WORD).unwrap().meaning.value, m.policy.actor);
    }
    if !cfg!(debug_assertions) {
        let mut timings = [vec![], vec![]];
        for i in 0..21 {
            for enabled in [i % 2 == 0, i % 2 != 0] {
                timings[usize::from(enabled)].push(batch(enabled).1);
            }
        }
        for (i, mut samples) in timings.into_iter().enumerate() {
            samples.sort_unstable();
            println!(
                "learning {i} · 512 listeners x 3 scenes · 21 samples µs min/median/max {}/{}/{}",
                samples[0], samples[10], samples[20]
            );
        }
    }
}
