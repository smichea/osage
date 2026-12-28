// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use osage_scenario::{
    Answer, Look,
    minds::language::{Entry, Utterance},
};

fn player(session: u64) -> Joined {
    Joined { session, kind: SessionKind::Human, role: Role::Player, controller: default() }
}

pub(super) fn with_correction() -> Package {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/score.json")).unwrap();
    d.ticks_per_second = 7;
    d.cast[0].policy.trusted.push(10);
    // The attendant sees a new place at tick 60. The listener also sees
    // an unrelated marker and fails to see a distant one.
    d.looks = vec![
        Look {
            id: 4,
            actor: 20,
            target: 2,
            search: None,
            subject: None,
            tick: 60,
            topic: 50,
            revision: 3,
            radius_cm: 2000,
            evidence: vec![10],
        },
        Look {
            id: 6,
            actor: 10,
            target: 2,
            search: None,
            subject: None,
            tick: 40,
            topic: 70,
            revision: 2,
            radius_cm: 2000,
            evidence: vec![10],
        },
        Look {
            id: 7,
            actor: 10,
            target: 3,
            search: None,
            subject: None,
            tick: 40,
            topic: 71,
            revision: 2,
            radius_cm: 1,
            evidence: vec![10],
        },
        Look {
            id: 11,
            actor: 10,
            target: 1,
            search: None,
            subject: None,
            tick: 41,
            topic: 70,
            revision: 1,
            radius_cm: 2000,
            evidence: vec![10],
        },
    ];
    let mut later = d.signals[0].clone();
    later.id = 5;
    later.dispatch = 60;
    later.revision = 3;
    d.signals.push(later);
    // Spoken versions use a private code. The listener can decode only
    // the second form, and interprets it as an answer to another question.
    for i in 0..2 {
        let mut spoken = d.signals[i].clone();
        spoken.id = 8 + i as u64;
        spoken.language = Some(7);
        d.signals.push(spoken);
    }
    let expression = Entry {
        actor: 20,
        language: 7,
        topic: 50,
        value: 3,
        form: 91,
        speak: true,
        understand: false,
        evidence: vec![10],
    };
    d.vocabulary = vec![
        expression.clone(),
        Entry { value: 2, form: 92, ..expression.clone() },
        Entry { actor: 10, topic: 80, value: 9, form: 92, speak: false, understand: true, ..expression },
    ];
    compile(&d).unwrap()
}

fn experience() -> [Perception; 5] {
    [
        Perception::Message { tick: 40, speaker: 20, admitted: Answer { topic: 50, value: 3, cited_origin: None } },
        Perception::Speech { tick: 40, speaker: 20, utterance: Utterance { language: 7, form: 91 }, admitted: None },
        Perception::Sight { tick: 40, admitted: Answer { topic: 70, value: 2, cited_origin: None } },
        Perception::Message { tick: 61, speaker: 20, admitted: Answer { topic: 50, value: 2, cited_origin: None } },
        Perception::Speech {
            tick: 61,
            speaker: 20,
            utterance: Utterance { language: 7, form: 92 },
            admitted: Some(Answer { topic: 80, value: 9, cited_origin: None }),
        },
    ]
}

#[test]
fn polling_frequency_and_retries_preserve_ephemeral_input_and_all_commits() {
    let p = with_correction();
    let mut reference = Run::new(1, p.clone());
    reference.advance(Frame { control: vec![Control { actor: 10, manual: true }], ..default() }).unwrap();
    simulate_until(&mut reference, 130).unwrap();
    for rate in [7, 30, 60] {
        for (every, count) in [(1, 1), (3, 2), (37, 9), (u64::MAX, 6), (u64::MAX, usize::MAX)] {
            let mut host = ScenarioHost::new(Run::new(2, p.clone()), rate).unwrap();
            let limit = NonZeroUsize::new(count).unwrap();
            host.assign_player(&player(11), 10).unwrap();
            assert!(host.perceptions(11, None, limit).is_none());
            let mut cursor = None;
            let mut seen = Vec::new();
            for tick in 0.. {
                host.step(&Tick(tick)).unwrap();
                let done = host.run().cut() == 130;
                if tick % every == 0 || done {
                    loop {
                        let page = host.perceptions(11, cursor.as_ref(), limit).unwrap();
                        let retry = host.perceptions(11, cursor.as_ref(), limit).unwrap();
                        assert_eq!(retry.events, page.events);
                        assert_eq!(retry.more, page.more);
                        seen.extend(page.events);
                        cursor = Some(page.next);
                        if !page.more {
                            break;
                        }
                    }
                }
                if done {
                    break;
                }
            }
            assert_eq!(seen, experience());
            assert!(host.perceptions(11, cursor.as_ref(), limit).unwrap().events.is_empty());
            assert!(host.perceptions(12, None, limit).is_none());
            let now = host.briefing(11).unwrap();
            assert!(!now.claims.iter().any(|c| c.topic == 50 && c.value == 3));
            assert_eq!(host.belief(11, 50), Some(Belief::Known(2)));
            assert_eq!(first_difference(reference.commits(), host.run().commits()), None);
            assert_eq!(reference.state(), host.run().state());
        }
    }
}

#[test]
fn replacing_a_controller_inherits_the_present_but_not_the_recording() {
    let mut host = ScenarioHost::new(Run::new(1, with_correction()), 7).unwrap();
    let all = NonZeroUsize::MAX;
    let seat = player(11);
    host.assign_player(&seat, 10).unwrap();
    for tick in 0..=40 {
        host.step(&Tick(tick)).unwrap();
    }
    let old = host.perceptions(11, None, all).unwrap();
    assert_eq!(old.events, experience()[..3]);
    host.leave(&Left { session: 11 });
    assert!(host.perceptions(11, None, all).is_none());
    host.assign_player(&seat, 10).unwrap();
    assert!(host.perceptions(11, Some(&old.next), all).is_none());
    host.step(&Tick(41)).unwrap();
    assert_eq!(host.belief(11, 50), Some(Belief::Known(3)));
    assert!(host.perceptions(11, Some(&old.next), all).is_none());
    assert!(host.perceptions(11, None, all).unwrap().events.is_empty());
    for tick in 42..=61 {
        host.step(&Tick(tick)).unwrap();
    }
    assert_eq!(host.perceptions(11, None, all).unwrap().events, experience()[3..]);
}

#[test]
fn a_new_branch_cannot_reuse_a_cursor_even_at_the_same_tick() {
    let mut parent = Run::new(1, with_correction());
    let start = parent.checkpoint();
    simulate_until(&mut parent, 130).unwrap();
    let child = |id| {
        let run = parent.restore(&start, 40).unwrap().fork_writer(id, "Observe delivery").unwrap();
        let mut host = ScenarioHost::new(run, 7).unwrap();
        host.assign_player(&player(11), 10).unwrap();
        host.step(&Tick(1000)).unwrap();
        host
    };
    let (a, b) = (child(2), child(3));
    let page = a.perceptions(11, None, NonZeroUsize::MAX).unwrap();
    assert_eq!(page.events, experience()[..3]);
    assert!(b.perceptions(11, Some(&page.next), NonZeroUsize::MAX).is_none());
    assert_eq!(b.perceptions(11, None, NonZeroUsize::MAX).unwrap().events, page.events);
}

#[test]
fn shared_scans_respect_the_appointed_role_and_its_own_progress() {
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/directions.json")).unwrap();
    // Two roles each hear a different claim at the same tick.
    let mut extra = d.signals[1].clone();
    extra.recipient = 40;
    extra.id = 99;
    extra.delay = 1;
    d.signals.push(extra);
    d.cast.iter_mut().find(|m| m.policy.actor == 10).unwrap().playable = true;
    d.cast.iter_mut().find(|m| m.policy.actor == 40).unwrap().policy.trusted.push(20);
    let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 1).unwrap();
    let mut cursors = BTreeMap::from([(11, None), (12, None), (13, None)]);
    let all = NonZeroUsize::MAX;
    let two = NonZeroUsize::new(2).unwrap();
    host.assign_player(&player(11), 10).unwrap();
    host.assign_player(&player(12), 40).unwrap();
    assert!(host.perception_pages(&cursors, all).is_empty());
    for tick in 0..15 {
        host.step(&Tick(tick)).unwrap();
    }
    let mut first = host.perception_pages(&cursors, two);
    assert_eq!(first.keys().copied().collect::<Vec<_>>(), [11, 12]);
    assert_eq!(first[&11].events.len(), 4);
    assert_eq!(
        first[&12].events,
        [Perception::Message { tick: 1, speaker: 20, admitted: Answer { topic: 50, value: 3, cited_origin: None } }]
    );
    for (&id, page) in &first {
        assert_eq!(host.perceptions(id, None, two).unwrap().events, page.events);
        assert!(page.more);
    }
    let one = first.remove(&11).unwrap();
    cursors.insert(11, Some(one.next.clone()));
    let separate = host.perception_pages(&cursors, all);
    assert!(separate[&11].events.is_empty());
    assert_eq!(separate[&12].events, first[&12].events);
    assert!(!separate[&11].more);
    cursors.insert(12, Some(one.next)); // another session's cursor
    assert_eq!(host.perception_pages(&cursors, all).keys().copied().collect::<Vec<_>>(), [11]);
    host.leave(&Left { session: 11 });
    host.assign_player(&player(11), 10).unwrap();
    host.step(&Tick(15)).unwrap();
    assert!(host.perception_pages(&cursors, all).is_empty());
    cursors.clear();
    cursors.insert(11, None);
    assert!(host.perception_pages(&cursors, all)[&11].events.is_empty());
}

#[test]
fn independent_windows_match_the_reference_for_both_roles_and_every_visible_cut() {
    let mut run = Run::new(1, with_correction());
    let saved = run.checkpoint();
    run.advance(Frame { control: vec![Control { actor: 10, manual: true }], ..default() }).unwrap();
    simulate_until(&mut run, 130).unwrap();
    let cuts = [0, 39, 40, 41, 60, 61, 62, 90, 130];
    let ranges: Vec<_> = cuts
        .iter()
        .flat_map(|&start| cuts.iter().copied().filter(move |&end| end >= start).map(move |end| start..end))
        .collect();
    for a in &ranges {
        for b in &ranges {
            let windows = BTreeMap::from([(10, a.clone()), (20, b.clone())]);
            let found = osage_scenario::project_perceptions(&run, &windows).unwrap();
            for (&actor, span) in &windows {
                let mut expected = Vec::new();
                for c in run.commits().skip(span.start).take(span.len()) {
                    c.receipt.append_perceptions(actor, &mut expected);
                }
                assert_eq!(found[&actor], expected);
            }
        }
    }
    for cut in 0..=130 {
        let replay = run.restore(&saved, cut).unwrap();
        let windows = BTreeMap::from([(10, 0..cut)]);
        let page = osage_scenario::project_perceptions(&replay, &windows).unwrap();
        let expected = experience()
            .into_iter()
            .take(if cut <= 40 {
                0
            } else if cut <= 61 {
                3
            } else {
                5
            })
            .collect::<Vec<_>>();
        assert_eq!(page[&10], expected);
        for span in [0..cut + 1, cut + 1..cut] {
            assert!(osage_scenario::project_perceptions(&replay, &[(10, span)].into()).is_none());
        }
    }
}

#[test]
fn addressed_questions_follow_the_current_seat_and_control_release() {
    use osage_scenario::{Inquiry, Medium};
    let mut d = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/sighting.json")).unwrap();
    d.cast[0].playable = true;
    d.cast[0].mobile = true;
    let reply = &mut d.signals[0];
    reply.dispatch = 1;
    reply.before = Some(7);
    reply.inquiry = Some(Inquiry {
        opens: 0,
        delay: 1,
        medium: Medium::Radius { cm: 400 },
        goal: None,
        wait: false,
        evidence: vec![10],
    });
    let p = compile(&d).unwrap();
    for rate in [1, 10, 30] {
        let mut host = ScenarioHost::new(Run::new(1, p.clone()), rate).unwrap();
        let hz = u64::from(rate);
        host.assign_player(&player(11), 10).unwrap();
        for t in 0..=hz {
            host.step(&Tick(t)).unwrap();
        }
        let first = host.perceptions(11, None, NonZeroUsize::MAX).unwrap();
        assert_eq!(
            first.events,
            [
                Perception::Question { tick: 1, asker: 20, topic: 50 },
                Perception::Sight { tick: 1, admitted: Answer { topic: 50, value: 3, cited_origin: None } }
            ]
        );
        host.leave(&Left { session: 11 });
        host.assign_player(&player(12), 10).unwrap();
        for t in hz + 1..=2 * hz {
            host.step(&Tick(t)).unwrap();
        }
        assert!(host.perceptions(12, Some(&first.next), NonZeroUsize::MAX).is_none());
        assert!(host.perceptions(12, None, NonZeroUsize::MAX).unwrap().events.is_empty());
        assert_eq!(host.belief(12, 50), Some(Belief::Known(3)));
        host.leave(&Left { session: 12 });
        for t in 2 * hz + 1..=5 * hz {
            host.step(&Tick(t)).unwrap();
            let belief = if t < 5 * hz { Belief::Unknown } else { Belief::Known(3) };
            assert_eq!(host.run().state().belief(20, 50), Some(belief));
        }
    }
}

#[test]
fn batches_stop_inside_an_instant_only_for_visible_events_and_resume_after_new_commits() {
    let model = with_correction();
    let mut reference = Run::new(1, model.clone());
    reference.advance(Frame { control: vec![Control { actor: 10, manual: true }], ..default() }).unwrap();
    simulate_until(&mut reference, 130).unwrap();
    for rate in [7, 30, 60] {
        let mut host = ScenarioHost::new(Run::new(2, model.clone()), rate).unwrap();
        host.assign_player(&player(11), 10).unwrap();
        assert!(host.perception_batch(11, None, NonZeroUsize::MAX, NonZeroUsize::MIN).is_none());
        let mut tick = 0;
        while host.run().cut() < 41 {
            host.step(&Tick(tick)).unwrap();
            tick += 1;
        }
        let first = host.perception_batch(11, None, NonZeroUsize::MAX, NonZeroUsize::MIN).unwrap();
        assert!(first.more && first.partial_tick());
        assert_eq!(first.events, experience()[..1]);
        let finish = host.perception_batch(11, Some(&first.next), NonZeroUsize::MIN, NonZeroUsize::MAX).unwrap();
        assert_eq!(finish.events, experience()[1..3]);
        assert!(!finish.more && !finish.partial_tick());
        while host.run().cut() < 130 {
            host.step(&Tick(tick)).unwrap();
            tick += 1;
        }
        let retry = host.perception_batch(11, Some(&first.next), NonZeroUsize::MIN, NonZeroUsize::MAX).unwrap();
        assert_eq!(retry.events, finish.events);
        assert!(retry.more && !retry.partial_tick());
        for ticks in [1, 2, 20, 40, 41, 61, 62, usize::MAX] {
            for events in [1, 2, 3, 4, 5, usize::MAX] {
                let read = |cursor: Option<&PerceptionBatchCursor>| {
                    host.perception_batch(
                        11,
                        cursor,
                        NonZeroUsize::new(ticks).unwrap(),
                        NonZeroUsize::new(events).unwrap(),
                    )
                    .unwrap()
                };
                let mut cursor = None;
                let mut seen = Vec::new();
                let mut partial = Vec::new();
                for _ in 0..=135 {
                    let page = read(cursor.as_ref());
                    let again = read(cursor.as_ref());
                    assert!(page.events.len() <= events);
                    assert_eq!(page.events, again.events);
                    assert_eq!(page.more, again.more);
                    assert_eq!(page.partial_tick(), again.partial_tick());
                    if page.partial_tick() {
                        assert!(page.more);
                        assert_eq!(page.events.len(), events);
                        partial.push(seen.len() + events);
                    }
                    seen.extend(page.events);
                    cursor = Some(page.next);
                    if !page.more {
                        break;
                    }
                }
                assert_eq!(seen, experience());
                assert!(partial.iter().all(|i| [1, 2, 4].contains(i)));
                if events == 1 {
                    assert_eq!(partial, [1, 2, 4]);
                }
                let end = read(cursor.as_ref());
                assert!(end.events.is_empty() && !end.more && !end.partial_tick());
            }
        }
        assert!(host.run().commits().eq(reference.commits()));
    }
}

#[test]
fn a_partial_tick_is_private_to_one_continuous_assignment() {
    let all = NonZeroUsize::MAX;
    let one = NonZeroUsize::MIN;
    let turn = |id| {
        let mut h = ScenarioHost::new(Run::new(id, with_correction()), 7).unwrap();
        h.assign_player(&player(11), 10).unwrap();
        for tick in 0..=40 {
            h.step(&Tick(tick)).unwrap();
        }
        h
    };
    let mut host = turn(1);
    let cursor = host.perception_batch(11, None, all, one).unwrap().next;
    assert!(turn(2).perception_batch(11, Some(&cursor), all, all).is_none());
    assert!(host.perception_batch(12, Some(&cursor), all, all).is_none());
    host.leave(&Left { session: 11 });
    assert!(host.perception_batch(11, Some(&cursor), all, all).is_none());
    host.assign_player(&player(11), 10).unwrap();
    host.step(&Tick(41)).unwrap();
    assert!(host.perception_batch(11, Some(&cursor), all, all).is_none());
    let fresh = host.perception_batch(11, None, all, all).unwrap();
    assert!(fresh.events.is_empty() && !fresh.partial_tick() && !fresh.more);
}
