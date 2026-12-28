// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::{Attribution, Observation, Policy, Requirement};

fn person() -> Mind {
    Mind::new(Policy { actor: 8, trusted: vec![1, 2, 3], topic: 4, verb: 60 })
}

fn goal(id: u64, priority: u64, before: u64, estimated_ticks: u64) -> Goal {
    Goal { id, topic: id, priority, opens: 0, before, estimated_ticks, targets: vec![], evidence: vec![1] }
}

fn claim(id: u64, source: u64, topic: u64, tick: u64, expires: Option<u64>) -> Observation {
    Observation {
        id,
        recipient: 8,
        source,
        topic,
        value: 10 + topic,
        revision: 1,
        observed: tick,
        delivered: tick,
        expires,
    }
}

#[test]
fn one_remaining_source_can_preserve_a_destination_but_not_two_independent_accounts() {
    let goals = [goal(1, 2, 20, 2), goal(2, 5, 17, 3)];
    let agenda = Agenda::new(&goals).unwrap();
    let mut mind = person();
    for report in [claim(11, 1, 2, 0, Some(7)), claim(12, 2, 2, 0, None)] {
        assert!(mind.observe(&report, 0).unwrap());
    }
    let rule = Corroboration::new(
        &goals,
        &[Requirement { goal: 2, minimum: 2 }],
        &[Attribution { observation: 11, stated_origin: 51 }, Attribution { observation: 12, stated_origin: 52 }],
    )
    .unwrap();
    assert_eq!(agenda.review_wait(1, &mind, 4, Some(&rule)).unwrap().next_review, Some(6));
    assert!(agenda.review_wait(1, &mind, 6, None).unwrap().urgent.is_none());
    let last = agenda.review_wait(1, &mind, 6, Some(&rule)).unwrap().urgent.unwrap();
    assert_eq!(last.proposal.evidence, [11, 12]);
    assert_eq!(last.reason, LastChance::Evidence);
    assert!(agenda.review_wait(1, &mind, 7, Some(&rule)).unwrap().urgent.is_none());
    assert_eq!(agenda.review_wait(1, &mind, 7, None).unwrap().next_review, Some(13));
}

#[test]
fn only_urgent_goals_compete_then_priority_deadline_and_identity_break_ties() {
    let mut goals = [
        goal(1, 1, 80, 2),
        goal(2, 9, 70, 5),
        goal(3, 5, 23, 3),
        goal(4, 6, 24, 4),
        goal(5, 6, 23, 3),
        goal(6, 6, 23, 3),
    ];
    let mut mind = person();
    for id in 2..=6 {
        assert!(mind.observe(&claim(id, 1, id, 0, None), 0).unwrap());
    }
    for _ in 0..2 {
        let mut agenda = Agenda::new(&goals).unwrap();
        assert_eq!(agenda.decide(&mind, 19).chosen.unwrap().0, 2);
        for id in [5, 6, 4, 3] {
            let review = agenda.review_wait(1, &mind, 19, None).unwrap();
            assert_eq!(review.urgent.unwrap().goal, id);
            assert_eq!(review.next_review, Some(64));
            assert!(agenda.complete(id));
        }
        assert!(agenda.review_wait(1, &mind, 19, None).unwrap().urgent.is_none());
        assert!(agenda.complete(1));
        assert!(agenda.review_wait(1, &mind, 19, None).is_none());
        goals.reverse();
    }
}

#[test]
fn the_exclusive_clock_limit_neither_underflows_nor_wraps() {
    let mut mind = person();
    assert!(mind.observe(&claim(7, 1, 2, 0, Some(u64::MAX)), 0).unwrap());
    for duration in [0, 1, 20, u64::MAX - 1, u64::MAX] {
        let agenda = Agenda::new(&[goal(1, 1, u64::MAX, 1), goal(2, 2, u64::MAX, duration)]).unwrap();
        assert!(agenda.review_wait(1, &mind, u64::MAX, None).is_none());
        if let Some(last) = (u64::MAX - 1).checked_sub(duration) {
            assert_eq!(agenda.review_wait(1, &mind, last, None).unwrap().urgent.unwrap().reason, LastChance::Deadline);
            if last > 0 {
                assert_eq!(agenda.review_wait(1, &mind, 0, None).unwrap().next_review, Some(last));
            }
        } else {
            assert!(agenda.review_wait(1, &mind, 0, None).unwrap().urgent.is_none());
        }
    }
}

#[test]
fn scheduled_reviews_match_a_fresh_information_prefix_on_every_tick() {
    let mut count = 0;
    let mut alarms = 0;
    for before in 7..=18 {
        for expiry in 3..=14 {
            for renewal in 2..=16 {
                let goals = [goal(1, 3, 19, 0), goal(2, 5, before, 2), goal(3, 4, 16, 5)];
                let agenda = Agenda::new(&goals).unwrap();
                let mut all = person();
                let mut reports =
                    [claim(1, 1, 2, 0, Some(expiry)), claim(2, 2, 2, renewal, None), claim(3, 3, 3, 2, Some(10))];
                if renewal % 2 == 0 {
                    reports[1].value = 31;
                }
                for report in &reports {
                    assert!(all.observe(report, report.delivered).unwrap());
                }
                let mut prefix = person();
                let mut due = None;
                for now in 0..19 {
                    let mut wake = now == 0 || due == Some(now);
                    for report in &reports {
                        if report.delivered == now {
                            assert!(prefix.observe(report, now).unwrap());
                            wake = true;
                        }
                        wake |= report.expires == Some(now);
                    }
                    // Ordinary choices from the same prefix at two ticks.
                    // No future receipt is present in this reference mind.
                    let expected = goals[1..].iter().find_map(|g| {
                        let proposal = agenda.response(g.id, &prefix, now, None)?;
                        let later = agenda.response(g.id, &prefix, now + 1, None);
                        later.is_none_or(|p| p.target != proposal.target).then_some((g.id, proposal.target))
                    });
                    let chosen = if wake {
                        let review = agenda.review_wait(1, &all, now, None).unwrap();
                        assert_eq!(review, agenda.review_wait(1, &prefix, now, None).unwrap());
                        due = review.next_review;
                        alarms += 1;
                        review.urgent.map(|u| (u.goal, u.proposal.target))
                    } else {
                        None
                    };
                    assert_eq!(chosen, expected, "now {now}, end {before}, expiry {expiry}, renewal {renewal}");
                    count += 1;
                }
            }
        }
    }
    eprintln!("{alarms} scheduled decisions, {count} full decisions");
    assert!(alarms < count / 2);
}
