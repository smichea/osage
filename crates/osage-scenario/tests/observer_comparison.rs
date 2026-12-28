// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    minds::language::{Entry, Utterance},
    run::{Run, first_difference},
    *,
};
use std::collections::BTreeMap;

// Re-read every role and every tick. Compare each complete prefix to the
// batched author view. The complete prefix may end before a delivery.
fn paired(d: &Draft, left: impl Fn(u64) -> Frame, right: impl Fn(u64) -> Frame) -> Comparison {
    let model = compile(d).unwrap();
    let mut a = Run::new(1, model.clone());
    let mut b = Run::new(2, model);
    for cut in 0..=d.duration {
        if cut != 0 {
            a.advance(left(cut - 1)).unwrap();
            b.advance(right(cut - 1)).unwrap();
        }
        let mut reference = BTreeMap::new();
        for actor in d.cast.iter().map(|m| m.policy.actor) {
            for (x, y) in a.commits().zip(b.commits()) {
                let mut lhs = Vec::new();
                let mut rhs = Vec::new();
                x.receipt.append_perceptions(actor, &mut lhs);
                y.receipt.append_perceptions(actor, &mut rhs);
                if let Some(difference) = first_difference(lhs, rhs) {
                    reference.insert(actor, PerceptionChange { tick: x.stamp.tick, difference });
                    break;
                }
            }
        }
        assert_eq!(compare(&a, &b).unwrap().first_perceptions, reference, "cut {cut}");
    }
    compare(&a, &b).unwrap()
}

fn score() -> Draft {
    Draft::from_json(include_str!("data/score.json")).unwrap()
}
fn adjust(tick: u64, id: u64, adjustment: Adjustment) -> Frame {
    let mut input = Frame::default();
    if tick == 39 {
        input.changes.push(Change { signal: id, adjustment });
    }
    input
}

#[test]
fn the_same_perception_can_come_from_different_author_records() {
    let mut d = score();
    let ignore = paired(&d, |t| adjust(t, 3, Adjustment::Ignore), |t| adjust(t, 3, Adjustment::Miss));
    assert!(ignore.first_heard.is_some());
    assert!(ignore.first_perceptions.is_empty());

    d.signals.push(Signal { id: 4, ..d.signals[0].clone() });
    let alt = paired(&d, |t| adjust(t, 3, Adjustment::Miss), |t| adjust(t, 4, Adjustment::Miss));
    assert!(alt.first_heard.is_some());
    assert!(alt.first_perceptions.is_empty());

    let extra = paired(&d, |_| Frame::default(), |t| adjust(t, 4, Adjustment::Miss));
    let first = &extra.first_perceptions[&10];
    assert_eq!((first.tick, first.difference.index), (40, 1));
    assert_eq!(first.difference.right, None);
    assert_eq!(
        first.difference.left,
        Some(Perception::Message {
            tick: 40,
            speaker: 20,
            admitted: Answer { topic: 50, value: 3, cited_origin: None }
        })
    );
}

#[test]
fn an_uninterpreted_sound_can_be_the_only_change_for_a_listener() {
    let mut d = score();
    d.signals[0].language = Some(7);
    d.vocabulary.push(Entry {
        actor: 20,
        language: 7,
        topic: 50,
        value: 3,
        form: 91,
        speak: true,
        understand: false,
        evidence: vec![10],
    });
    let diff = paired(&d, |t| adjust(t, 3, Adjustment::Miss), |_| Frame::default());
    assert!(diff.first_sound.is_some());
    assert!(diff.first_heard.is_none() && diff.first_event.is_none());
    assert_eq!(
        diff.first_perceptions[&10].difference.right,
        Some(Perception::Speech {
            tick: 40,
            speaker: 20,
            utterance: Utterance { language: 7, form: 91 },
            admitted: None,
        })
    );
}

#[test]
fn a_delayed_question_can_leave_the_answer_unchanged() {
    let mut d = Draft::from_json(include_str!("data/sighting.json")).unwrap();
    d.cast[1].mobile = true;
    d.cast[1].playable = true;
    d.signals[0].inquiry = Some(Inquiry {
        wait: false,
        opens: 0,
        delay: 1,
        medium: Medium::Radius { cm: 400 },
        goal: None,
        evidence: vec![10],
    });
    let diff = paired(
        &d,
        |_| Frame::default(),
        |tick| {
            if tick > 1 {
                return Frame::default();
            }
            Frame { control: vec![Control { actor: 20, manual: tick == 0 }], ..Frame::default() }
        },
    );
    assert!(diff.first_heard.is_none());
    assert_eq!(diff.first_perceptions.keys().copied().collect::<Vec<_>>(), [10]);
    let first = &diff.first_perceptions[&10];
    assert_eq!(first.tick, 1);
    assert_eq!(first.difference.left, Some(Perception::Question { tick: 1, asker: 20, topic: 50 }));
    // With no question at tick 1 the landmark is the first input
    // instead. Both versions observe it after the question phase.
    assert_eq!(
        first.difference.right,
        Some(Perception::Sight { tick: 1, admitted: Answer { topic: 50, value: 3, cited_origin: None } })
    );
}

#[test]
fn two_witnesses_see_the_same_traveller_at_different_instants() {
    let mut d = Draft::from_json(include_str!("data/directions.json")).unwrap();
    d.looks.push(Look { id: 43, actor: 20, tick: 14, ..d.looks[0].clone() });
    let leave = |tick, gate| {
        if tick != 0 {
            return Frame::default();
        }
        Frame {
            control: vec![Control { actor: 40, manual: true }],
            orders: vec![Order::travel(40, gate)],
            ..Frame::default()
        }
    };
    let diff = paired(&d, |t| leave(t, 2), |t| leave(t, 3));
    assert_eq!(diff.shared_commits, 0);
    assert_eq!(diff.first_perceptions.len(), 2);
    assert_eq!(diff.first_perceptions[&10].tick, 13);
    assert_eq!(diff.first_perceptions[&20].tick, 14);
    assert_eq!(diff.first_perceptions[&20].difference.right, None);
    let at = |value| Some(Perception::Sight { tick: 13, admitted: Answer { topic: 40, value, cited_origin: None } });
    assert_eq!(diff.first_perceptions[&10].difference.left, at(2));
    assert_eq!(diff.first_perceptions[&10].difference.right, at(3));
}
