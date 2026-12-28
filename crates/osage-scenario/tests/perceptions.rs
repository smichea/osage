// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{Answer, Heard, Observation, Perception, Receipt, Reception, Sound, minds::language::Utterance};

#[test]
fn merging_sounds_and_claims_preserves_each_listeners_delivery_order() {
    // Enumerate four deliveries on one tick. Build the expected stream
    // directly while the two private lists grow independently.
    for pattern in 0..8usize.pow(4) {
        let mut work = pattern;
        let mut receipt = Receipt::default();
        let mut expected = Vec::new();
        for id in 1..=4 {
            let mode = work % 8;
            work /= 8;
            let source = 20 + id;
            let recipient = if mode == 7 { 11 } else { 10 };
            let utterance = Utterance { language: 12, form: id + 60 };
            let answer = Answer { topic: 1, value: id + 100, cited_origin: None };
            let report = Observation {
                id,
                source,
                recipient,
                topic: answer.topic,
                value: answer.value,
                revision: 401,
                observed: 2,
                delivered: 5,
                expires: None,
            };
            if matches!(mode, 1..=4 | 7) {
                receipt.sounds.push(Sound { id, source, recipient, delivered: 5, utterance });
                if recipient == 10 {
                    expected.push(Perception::Speech {
                        tick: 5,
                        speaker: source,
                        utterance,
                        admitted: (mode == 2).then_some(answer),
                    });
                }
            }
            if mode == 5 {
                expected.push(Perception::Message { tick: 5, speaker: source, admitted: answer });
            }
            let reception = match mode {
                0 => {
                    receipt.missed.push(id);
                    continue;
                }
                1 => continue, // form has no reading
                2 | 5 | 7 => Reception::Admitted,
                3 => Reception::Ignored,
                4 => Reception::Untrusted,
                _ => Reception::Superseded,
            };
            receipt.heard.push(Heard { report, reception, cited_origin: None });
        }
        let mut result = vec![];
        receipt.append_perceptions(10, &mut result);
        assert_eq!(result, expected, "pattern {pattern}");
        // Every partial cut through the merged stream, including
        // unseen suffixes and a possible change in reader capacity.
        for limit in 1..=5 {
            check_batches(&receipt, &expected, limit);
        }
        receipt.append_perceptions(12, &mut result);
        assert_eq!(result, expected);
    }
}

fn check_batches(receipt: &Receipt, expected: &[Perception], first: usize) {
    use std::num::NonZeroUsize;

    let audience = [10, 11, 12].into_iter().collect();
    let mut shared = receipt.perception_heads(&audience, NonZeroUsize::new(first).unwrap());
    assert!(!shared.contains_key(&12));
    assert!(shared.keys().all(|actor| audience.contains(actor)));
    for actor in [10, 11] {
        let mut reference = Vec::new();
        receipt.append_perceptions(actor, &mut reference);
        let Some(mut page) = shared.remove(&actor) else {
            assert!(reference.is_empty());
            continue;
        };
        let end = first.min(reference.len());
        assert_eq!(page.events, reference[..end]);
        assert_eq!(page.next.is_some(), end < reference.len());
        if let Some(offset) = page.next {
            let tail = receipt.append_perception_batch(actor, Some(offset), NonZeroUsize::MAX, &mut page.events);
            assert!(tail.is_none());
        }
        assert_eq!(page.events, reference);
    }

    let mut limit = first;
    let mut offset = None;
    let mut start = 0;
    let mut all = vec![];
    loop {
        let room = NonZeroUsize::new(limit).unwrap();
        let next = receipt.append_perception_batch(10, offset, room, &mut all);
        let mut retry = vec![];
        let repeated = receipt.append_perception_batch(10, offset, room, &mut retry);
        let end = (start + limit).min(expected.len());
        assert_eq!(all.len(), end);
        assert_eq!(all[start..], expected[start..end]);
        assert_eq!(retry, expected[start..end]);
        assert_eq!(next.is_some(), end < expected.len());
        assert_eq!(repeated.is_some(), next.is_some());
        if next.is_none() {
            break;
        }
        limit = (limit % 3) + 1;
        start = end;
        offset = next;
    }
}

#[test]
fn an_unaddressed_tail_cannot_open_an_extra_batch() {
    use osage_scenario::Question;

    let mut receipt = Receipt::default();
    let mut expected = Vec::new();
    for signal in 1..=8192 {
        let (recipient, heard) = match signal % 4 {
            0 => (20, true),
            3 => (10, false),
            _ => (10, true),
        };
        receipt.questions.push(Question { signal, asker: 30, recipient, topic: signal, delivered: 1, heard });
        if recipient == 10 && heard {
            expected.push(Perception::Question { tick: 1, asker: 30, topic: signal });
        }
    }
    assert_eq!(expected.len(), 4096);
    for first in [1, 2, 8, 63, 512, 4095, 4096, usize::MAX] {
        check_batches(&receipt, &expected, first);
    }
    check_batches(&Receipt::default(), &[], usize::MAX);
}
