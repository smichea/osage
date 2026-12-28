// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use osage_scenario::{
    archive::{Limits, load, save},
    minds::{Attribution, Belief, Requirement, WaitReason},
    run::{Run, first_difference},
    spatial::sight::{Barrier, Visibility},
    *,
};

fn ship() -> Draft {
    let mut d = Draft::from_json(include_str!("data/sighting.json")).unwrap();
    let lookout = &mut d.looks[0];
    lookout.tick = 0;
    lookout.search = Some(Search { before: 9, goal: None });
    lookout.radius_cm = 1_000_000;
    d.signals[0].dispatch = 0;
    d.signals[0].before = Some(7);
    d
}

fn play(d: &Draft, through: usize, input: impl Fn(usize) -> Frame) -> Run<Package> {
    let mut r = Run::new(1, compile(d).unwrap());
    for tick in 0..through {
        r.advance(input(tick)).unwrap();
    }
    r
}

fn search_log(r: &Run<Package>) -> Vec<(u64, u64, WaitReason)> {
    r.commits()
        .flat_map(|c| c.receipt.sights.iter().filter_map(move |s| s.inquiry.map(|why| (c.stamp.tick, s.id, why))))
        .collect()
}

fn press(actor: u64, manual: bool) -> Frame {
    Frame { control: vec![Control { actor, manual }], ..Frame::default() }
}

#[test]
fn first_clear_view_from_a_moving_deck_matches_the_exhaustive_scan() {
    for speed in [-50, 0, 50, 100, 200] {
        for range in [999_500, 999_900, 1_000_000, 1_000_439, 1_000_500] {
            for before in [1, 4, 7, 9] {
                let mut d = ship();
                d.motion[0].keys[1].offset_cm[0] = 8 * speed;
                d.looks[0].radius_cm = range;
                d.looks[0].search.as_mut().unwrap().before = before;
                let visible = (0..before).find(|&tick| {
                    let dx = 1_000_000 - (tick as i64) * speed;
                    dx * dx + 29_600_i64.pow(2) <= (range * range) as i64
                });
                let sent = visible.filter(|&t| t < 7);
                let mut r = Run::new(1, compile(&d).unwrap());
                let mut cuts = vec![r.checkpoint()];
                for t in 0..9 {
                    let entry = r.advance(Frame::default()).unwrap();
                    let sight = &entry.receipt.sights;
                    assert_eq!(sight.len(), usize::from(t < before && visible.is_none_or(|v| t <= v)));
                    if let Some(first) = sight.first() {
                        assert_eq!(first.inquiry, Some(WaitReason::Unknown));
                        assert_eq!(first.report.is_some(), Some(t) == visible);
                    }
                    assert_eq!(entry.receipt.dispatches.contains(&Dispatch::Sent(2)), Some(t) == sent);
                    let aware = sent.is_some_and(|v| t >= v + 2);
                    assert_eq!(r.state().belief(20, 50), Some(if aware { Belief::Known(3) } else { Belief::Unknown }));
                    cuts.push(r.checkpoint());
                }
                for checkpoint in cuts {
                    let replay = r.restore(&checkpoint, r.cut()).unwrap();
                    assert_eq!(first_difference(r.commits(), replay.commits()), None);
                    assert_eq!(r.state(), replay.state());
                }
            }
        }
    }
}

#[test]
fn actual_observation_time_reaches_the_listener_without_leaking_empty_searches() {
    let r = play(&ship(), 9, |_| Frame::default());
    let pages = project_perceptions(&r, &[(10, 0..9), (20, 0..9)].into()).unwrap();
    let admitted = Answer { topic: 50, value: 3, cited_origin: None };
    assert_eq!(pages[&10], [Perception::Sight { tick: 5, admitted }]);
    assert_eq!(pages[&20], [Perception::Message { tick: 7, speaker: 10, admitted }]);
    let proof = explain(&r, Cause::Observation(2)).unwrap();
    assert_eq!(proof.steps[&Cause::Observation(1)].tick, 5);
    assert_eq!(proof.steps[&Cause::Dispatch(2)].tick, 5);
    assert_eq!(proof.steps[&Cause::Observation(2)].tick, 7);

    for blocked in [false, true] {
        let mut d = ship();
        if blocked {
            d.barriers.push(Barrier { id: 8, min_cm: [1000, -100, 0], max_cm: [1000, 100, 30000], evidence: vec![10] });
        } else {
            d.sites[0].points[2].uncertainty_cm = 1000;
        }
        let r = play(&d, 9, |_| Frame::default());
        let expected = if blocked { Visibility::Blocked(8) } else { Visibility::Uncertain };
        for c in r.commits() {
            let outside = blocked && c.stamp.tick < 5;
            assert_eq!(c.receipt.sights[0].visibility, if outside { Visibility::OutsideRange } else { expected });
        }
        assert!(project_perceptions(&r, &[(10, 0..9), (20, 0..9)].into()).unwrap().values().all(Vec::is_empty));
        assert_eq!(r.state().belief(10, 50), Some(Belief::Unknown));
    }
}

fn gates() -> Draft {
    let mut d = Draft::from_json(include_str!("data/directions.json")).unwrap();
    d.signals.clear();
    d.cast[0].playable = true;
    d.cast[0].goals[0].opens = 0;
    for v in &mut d.looks {
        v.tick = 0;
        v.topic = 50;
        v.search = Some(Search { before: 24, goal: Some(7) });
    }
    d
}

fn moving_traveller(destination: u64, tick: usize) -> Frame {
    if tick == 0 { Frame { orders: vec![Order::travel(40, destination)], ..press(40, true) } } else { Frame::default() }
}

#[test]
fn two_alternatives_use_one_slot_even_when_only_the_other_is_visible() {
    for (gate, arrival, found, event) in [(2, 8, 8, 16), (3, 12, 13, 25)] {
        let mut d = gates();
        let package = compile(&d).unwrap();
        let mut r = Run::new(1, package.clone());
        let mut cuts = vec![r.checkpoint()];
        for tick in 0..30 {
            let frame = moving_traveller(gate, tick);
            r.advance(frame).unwrap();
            cuts.push(r.checkpoint());
        }
        let log = search_log(&r);
        assert_eq!(log, (0..=found).map(|t| (t, 41 + t % 2, WaitReason::Unknown)).collect::<Vec<_>>());
        let sight = &r.commits().nth(found as usize).unwrap().receipt.sights[0];
        let report = sight.report.as_ref().unwrap();
        assert_eq!((report.observed, report.delivered, report.value), (found, found, gate));
        let proof = explain(&r, Cause::Attempt { tick: found, actor: 10 }).unwrap();
        assert_eq!(proof.steps[&Cause::Observation(sight.id)].tick, found.into());
        assert_eq!(r.commits().flat_map(|c| &c.receipt.events).map(|e| e.tick).collect::<Vec<_>>(), [arrival, event]);
        for cut in cuts {
            let replay = r.restore(&cut, r.cut()).unwrap();
            assert_eq!(first_difference(r.commits(), replay.commits()), None);
            assert_eq!(replay.state(), r.state());
        }
        let restored = load(package, &save(&r).unwrap(), Limits { bytes: 1 << 20, ticks: 130 }).unwrap();
        assert_eq!(restored.state(), r.state());

        d.looks.reverse();
        let reversed = play(&d, 30, |t| moving_traveller(gate, t));
        assert_eq!(first_difference(r.commits(), reversed.commits()), None);
    }
}

#[test]
fn the_question_can_expire_resume_or_be_answered_before_sampling() {
    // A prior account expires in the middle of the watch.
    let mut d = ship();
    d.memories.push(Memory {
        observation: Observation {
            id: 8,
            recipient: 10,
            source: 10,
            topic: 50,
            value: 3,
            revision: 0,
            observed: 0,
            delivered: 0,
            expires: Some(3),
        },
        evidence: vec![10],
    });
    let r = play(&d, 9, |_| Frame::default());
    let unknown = WaitReason::Unknown;
    assert_eq!(search_log(&r), [(3, 1, unknown), (4, 1, unknown), (5, 1, unknown)]);
    // The old answer could already be relayed before expiry.
    assert_eq!(heard_by(&r, 20).next().unwrap().report.observed, 0);

    // A same-tick fixed observation is considered first, even with a
    // larger ID. Clearing it must not grant an extra search on a retry.
    let mut d = gates();
    d.space.people[3].at = 3;
    d.looks.push(Look { id: 60, search: None, ..d.looks[1].clone() });
    let r = play(&d, 30, |_| Frame::default());
    assert!(search_log(&r).is_empty());
    assert_eq!(r.commits().next().unwrap().receipt.attempts[0].proposal.as_ref().unwrap().evidence, [60]);

    // An attributed report delivered in the same tick counts too.
    let original = Draft::from_json(include_str!("data/directions.json")).unwrap();
    let mut d = gates();
    d.signals.push(original.signals[1].clone());
    let r = play(&d, 24, |_| Frame::default());
    assert_eq!(search_log(&r), [(0, 41, unknown)]);
    d.signals.push(original.signals[3].clone());
    d.space.people[3].at = 3;
    let r = play(&d, 3, |_| Frame::default());
    assert_eq!(search_log(&r), [(0, 41, unknown), (1, 42, WaitReason::Conflict), (2, 41, WaitReason::Conflict)]);
    assert_eq!(r.state().belief(10, 50), Some(Belief::Conflict));
    assert!(r.commits().all(|c| c.receipt.attempts.is_empty()));
}

#[test]
fn a_person_can_look_for_a_second_source_without_assuming_independence() {
    let mut d = gates();
    let original = Draft::from_json(include_str!("data/directions.json")).unwrap();
    d.signals.push(original.signals[1].clone());
    d.space.people[3].at = 3;
    d.cast[0].requirements = vec![Requirement { goal: 7, minimum: 2 }];
    d.cast[0].attributions =
        vec![Attribution { observation: 21, stated_origin: 101 }, Attribution { observation: 42, stated_origin: 102 }];
    let why = WaitReason::Uncorroborated { known: 1, required: 2 };
    let r = play(&d, 15, |_| Frame::default());
    assert_eq!(search_log(&r), [(0, 41, WaitReason::Unknown), (1, 42, why)]);
    let row = r.commits().nth(1).unwrap();
    assert_eq!(row.receipt.attempts[0].proposal.as_ref().unwrap().evidence, [21, 42]);
    d.cast[0].attributions[1].stated_origin = 101;
    let same = play(&d, 15, |_| Frame::default());
    assert_eq!(search_log(&same)[..2], search_log(&r));
    assert_eq!(search_log(&same).iter().filter(|row| row.1 == 42).count(), 1);
    assert!(same.commits().all(|c| c.receipt.attempts.is_empty()));
}

#[test]
fn no_search_for_a_closed_or_too_late_goal_or_a_role_under_control() {
    let mut d = gates();
    let g = &mut d.cast[0].goals[0];
    g.opens = 2;
    g.before = 10;
    g.estimated_ticks = 3;
    let run = play(&d, 30, |t| match t {
        3 => press(10, true),
        5 => press(10, false),
        _ => Frame::default(),
    });
    let unknown = WaitReason::Unknown;
    assert_eq!(search_log(&run), [(2, 41, unknown), (5, 42, unknown), (6, 41, unknown)]);
    // Manual control suspends only discretionary attention.
    d.looks.push(Look { id: 50, tick: 4, topic: 88, target: 1, subject: None, search: None, ..d.looks[0].clone() });
    let run = play(&d, 10, |t| if t == 0 { press(10, true) } else { Frame::default() });
    assert!(search_log(&run).is_empty());
    assert_eq!(run.state().belief(10, 88), Some(Belief::Known(1)));

    // A person walking between anchors cannot inspect a view.
    let run = play(&gates(), 15, |t| match t {
        0 => Frame { orders: vec![Order::travel(10, 2)], ..press(10, true) },
        1 => press(10, false),
        _ => Frame::default(),
    });
    assert_eq!(search_log(&run)[0], (8, 41, unknown));
}

#[test]
fn windows_choose_fairly_and_rejected_frames_do_not_consume_an_attempt() {
    let mut d = gates();
    d.looks[1].search.as_mut().unwrap().before = 4;
    d.looks.push(Look { id: 60, tick: 2, ..d.looks[0].clone() });
    let mut r = Run::new(1, compile(&d).unwrap());
    r.advance(Frame::default()).unwrap();
    let saved = r.state().clone();
    assert!(r.advance(Frame { orders: vec![Order::travel(10, 3)], ..Default::default() }).is_err());
    assert_eq!(r.state(), &saved);
    simulate_until(&mut r, 7).unwrap();
    let ids = search_log(&r).into_iter().map(|(_, id, _)| id).collect::<Vec<_>>();
    assert_eq!(ids, [42, 41, 60, 42, 41, 60, 41]);
}

#[test]
fn invalid_window_question_or_forecast_cannot_acquire_a_private_view() {
    for case in 0..6 {
        let mut d = gates();
        let view = &mut d.looks[0];
        let search = view.search.as_mut().unwrap();
        match case {
            0 => search.before = 0,
            1 => search.before = d.duration + 1,
            2 => search.goal = Some(999),
            3 => view.topic = 77,
            4 => view.actor = 20,
            _ => {
                d = Draft::from_json(include_str!("data/directions.json")).unwrap();
                d.looks[1].search = Some(Search { before: 20, goal: None });
            }
        }
        let Err(BuildError::Invalid { path, reason }) = compile(&d) else { panic!("case {case}") };
        if case < 5 {
            assert_eq!(path, "looks[41]");
        } else {
            assert!(path.ends_with(".check") && reason.contains("fixed"));
        }
    }
}

// A tiny exact planner. A single stationary traveller is at one
// of two gates. One clear look ends the search. An unsuccessful
// attempt has one successor information set. Charge one unit per
// live case per tick, with one final penalty for an unresolved case.
fn optimum(weights: [u32; 2], ticks: u8) -> u32 {
    let mass = weights.iter().sum::<u32>();
    if ticks == 0 {
        return mass;
    }
    let following = [[0, weights[1]], [weights[0], 0]];
    mass + following.into_iter().map(|next| optimum(next, ticks - 1)).min().unwrap()
}

#[test]
fn the_attention_budget_has_a_measurable_cost_against_finite_horizon_search() {
    let mut costs = [0; 2];
    for (i, cost) in costs.iter_mut().enumerate() {
        let mut d = gates();
        d.space.people[3].at = 2 + i as u64;
        let r = play(&d, 2, |_| Frame::default());
        *cost = search_log(&r).len() as u32 + u32::from(r.state().belief(10, 50) == Some(Belief::Unknown));
    }
    assert_eq!(costs, [1, 2]);
    for a in 0..=8 {
        for b in 0..=8 {
            let strategy = a * costs[0] + b * costs[1];
            let best = optimum([a, b], 2);
            assert_eq!(best, a + b + a.min(b));
            assert_eq!(strategy - best, b.saturating_sub(a));
        }
    }
}

#[test]
fn an_unseen_subject_cannot_steer_the_choice_even_when_the_author_knows_why() {
    let mut d = gates();
    d.looks.iter_mut().for_each(|l| l.radius_cm = 1);
    let controls = [1, 2, 3].map(|gate| {
        d.space.people[3].at = gate;
        play(&d, 24, |_| Frame::default())
    });
    let logs = controls.each_ref().map(search_log);
    assert_eq!(logs[0], logs[1]);
    assert_eq!(logs[0], logs[2]);
    assert_eq!(logs[0].len(), 24);
    let views = controls.each_ref().map(|r| r.commits().next().unwrap().receipt.sights[0].visibility);
    assert_eq!(views, [Visibility::Unavailable, Visibility::OutsideRange, Visibility::Unavailable]);
    for r in &controls {
        let projections = project_perceptions(r, &[(10, 0..24)].into()).unwrap();
        assert!(projections[&10].is_empty());
        assert_eq!(r.state().belief(10, 50), Some(Belief::Unknown));
        assert!(r.commits().all(|c| c.receipt.attempts.is_empty()));
    }
}

// Literal per-view scan. No window queues or compiled group membership.
// A visited gate is visible only at the traveller's actual location.
#[test]
fn shared_windows_match_independent_selection_with_crossing_intervals() {
    use std::collections::{BTreeMap, BTreeSet};
    for seed in 0..96 {
        let mut d = gates();
        let actors = [10, 20, 30];
        d.cast[0].goals.clear();
        d.looks.clear();
        d.space.people[3].at = 2 + seed % 2;
        d.memories.push(Memory {
            observation: Observation {
                id: 500,
                recipient: 20,
                source: 20,
                topic: 61,
                value: 2,
                revision: 0,
                observed: 0,
                delivered: 0,
                expires: Some(4),
            },
            evidence: vec![10],
        });
        for i in 0..60 {
            let group = i / 4;
            let tick = (seed * 3 + group * 7) % 6;
            let before = tick + 1 + (seed * 11 + group * 5) % 10;
            let actor = actors[(group as usize) % actors.len()];
            let topic = 60 + (group / 3 + seed) % 3;
            d.looks.push(Look {
                id: 1 + (i * 17 + seed) % 60,
                actor,
                target: 2 + (i / 2) % 2,
                subject: Some(40),
                tick,
                search: Some(Search { before, goal: None }),
                radius_cm: if (i * 7 + seed) % 11 < 3 { 1500 } else { 1 },
                topic,
                revision: 1,
                evidence: vec![10],
            });
        }
        let mut last = BTreeMap::new();
        let mut known = BTreeSet::new();
        let mut r = Run::new(1, compile(&d).unwrap());
        for tick in 0..16 {
            let mut expected = Vec::new();
            for actor in actors {
                if actor == 10 && (2..5).contains(&tick) {
                    continue;
                }
                let chosen = d
                    .looks
                    .iter()
                    .filter(|v| {
                        v.actor == actor
                            && v.tick <= tick
                            && tick < v.search.unwrap().before
                            && !known.contains(&(actor, v.topic))
                            && !(actor == 20 && v.topic == 61 && tick < 4)
                    })
                    .min_by_key(|v| (last.get(&v.id).copied(), v.search.unwrap().before, v.id));
                if let Some(v) = chosen {
                    let seen = v.target == d.space.people[3].at && v.radius_cm > 1;
                    expected.push((v.id, seen));
                    if seen {
                        known.insert((actor, v.topic));
                    } else {
                        last.insert(v.id, tick);
                    }
                }
            }
            let frame = match tick {
                2 => press(10, true),
                5 => press(10, false),
                _ => Frame::default(),
            };
            let step = r.advance(frame).unwrap();
            let actual = step.receipt.sights.iter().map(|s| (s.id, s.report.is_some())).collect::<Vec<_>>();
            assert_eq!(actual, expected, "seed {seed}, tick {tick}");
        }
    }
}
