// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

#[path = "passages/pace.rs"]
mod pace;
#[path = "passages/preparation.rs"]
mod preparation;

use super::*;
use osage_scenario::{
    Control, Frame, Order, archive, body_sample, project_perceptions, role_briefing, role_view,
    spatial::traffic::Booking,
};

fn crossing_draft(capacity: Option<u32>) -> Draft {
    let mut d = direct();
    let mut visitor = d.space.people[2].clone();
    visitor.id = 15;
    visitor.at = 2;
    d.space.people.push(visitor);
    let mut visitor = d.cast[2].clone();
    visitor.role = "visitor".into();
    visitor.policy.actor = 15;
    d.cast.push(visitor);
    let mut v = serde_json::to_value(d).unwrap();
    if let Some(capacity) = capacity {
        v["layout"]["doors"][0]["passage"] = serde_json::json!({"id":8,"capacity":capacity});
    }
    serde_json::from_value(v).unwrap()
}

fn opposite(d: &Draft) -> Run<Package> {
    let mut r = Run::new(1, compile(d).unwrap());
    simulate_until(&mut r, 4).unwrap();
    r.advance(Frame {
        control: vec![Control { actor: 15, manual: true }],
        orders: vec![Order::travel(15, 1)],
        ..Default::default()
    })
    .unwrap();
    simulate_until(&mut r, 24).unwrap();
    r
}

#[test]
fn the_same_report_misses_its_deadline_only_with_a_full_opposing_passage() {
    let independent = opposite(&crossing_draft(None));
    let orders = &independent.commits().nth(4).unwrap().receipt.attempts;
    assert_eq!(orders.len(), 2);
    assert!(orders.iter().all(|a| a.result.as_ref().unwrap().arrival == 8));

    let d = crossing_draft(Some(1));
    let shared = opposite(&d);
    let two = opposite(&crossing_draft(Some(2)));
    assert_eq!(first_difference(independent.commits(), two.commits()), None);
    let west = Cause::Attempt { tick: 4, actor: 15 };
    let east = Cause::Attempt { tick: 4, actor: 30 };
    let trace = explain(&shared, east).unwrap();
    assert!(trace.steps[&east].parents.contains(&west));
    assert!(trace.steps[&east].parents.contains(&Cause::Observation(3)));
    assert!(!explain(&independent, east).unwrap().steps.contains_key(&west));
    let attempts = &shared.commits().nth(4).unwrap().receipt.attempts;
    assert_eq!(attempts[0].result.as_ref().unwrap().arrival, 8);
    let runner = &attempts[1];
    let route = runner.result.as_ref().unwrap();
    assert_eq!(route.arrival, 12);
    assert_eq!(route.crossings[0].depart, 8);
    assert_eq!(runner.proposal, orders[1].proposal);
    assert_eq!(runner.conflicts.len(), 1);
    let conflict = &runner.conflicts[0];
    assert_eq!(
        (conflict.link, conflict.passage, conflict.depart, conflict.full_from, conflict.until),
        (11, 8, 4, 4, 8)
    );
    assert_eq!(conflict.occupants_at_end, [Booking { actor: 15, tick: 4 }]);

    let inputs = |r: &Run<Package>| project_perceptions(r, &[(30, 0..24)].into()).unwrap();
    assert_eq!(inputs(&independent), inputs(&shared));
    assert_eq!(role_briefing(&independent, 30), role_briefing(&shared, 30));
    assert_eq!(shared.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Expired);
    assert_eq!(
        independent.commits().next_back().unwrap().receipt.outcomes[0].status,
        Status::Met { event: 2, tick: 8 }
    );
    assert_eq!(shared.state().belief(30, 50), Some(Belief::Known(2)));

    let change = crossing_draft(None).review(2).unwrap().changes_to(&d.review(2).unwrap()).unwrap();
    assert_eq!(change.links.modified, [11, 12].into());
    assert!(change.access.is_empty());
    assert!(d.preview(1).unwrap().space.passages().is_empty());
    let lines = d.preview(2).unwrap().passage_reports();
    assert_eq!(lines.len(), 1);
    assert!(lines[0].contains("Passage 8 · capacity 1 · links [11, 12]"));
    assert!(shared.model().report().contains(&lines[0]));
    assert!(serde_json::from_str::<osage_scenario::spatial::PassageLimit>(r#"{"id":7,"capacity":0}"#).is_err());
    assert!(!serde_json::to_string(&crossing_draft(None)).unwrap().contains("\"passage\""));
}

#[test]
fn the_queue_replays_at_every_cut_and_body_grants_start_only_at_departure() {
    let end = opposite(&crossing_draft(Some(1)));
    let wrong = compile(&crossing_draft(Some(2))).unwrap();
    let mut live = Run::new(1, end.model().clone());
    let limits = archive::Limits { bytes: 1 << 20, ticks: 24 };
    for cut in 0..=24 {
        if cut > 0 {
            live.advance(end.commits().nth(cut - 1).unwrap().input.clone()).unwrap();
        }
        let bytes = archive::save(&live).unwrap();
        let recovered = archive::load(end.model().clone(), &bytes, limits).unwrap();
        assert_eq!(live.state(), recovered.state());
        assert!(matches!(archive::load(wrong.clone(), &bytes, limits), Err(archive::Error::WrongBuild)));
        let mut branch = recovered.fork_writer(2, "same orders after restore").unwrap();
        for entry in end.commits().skip(cut) {
            branch.advance(entry.input.clone()).unwrap();
        }
        assert_eq!(first_difference(branch.commits(), end.commits()), None);
        assert_eq!(branch.state(), end.state());
        if cut == 0 {
            continue;
        }
        let t = cut - 1;
        let mut links = Vec::new();
        for actor in [15, 30] {
            body_sample(&recovered, actor, |link| {
                links.push(link);
                true
            })
            .unwrap();
        }
        match t {
            4..8 => {
                assert_eq!(links, [12]);
                let state = role_view(&recovered, 30).unwrap();
                assert_eq!((state.at, state.waiting_since), (Some(1), Some(4)));
                assert_eq!(body_sample(&recovered, 30, |_| false).unwrap().position_cm, [100, 200, 160]);
            }
            8..12 => {
                assert_eq!(links, [11]);
                assert_eq!(role_view(&recovered, 15).unwrap().at, Some(1));
                assert_eq!(body_sample(&recovered, 30, |_| false), None);
            }
            _ => assert!(links.is_empty()),
        }
    }
}

#[test]
fn taking_a_longer_way_beats_waiting_and_keeps_the_blocked_link_in_the_audit() {
    let mut d = crossing_draft(Some(1));
    add_rooms(&mut d);
    let doors = &mut d.layout.as_mut().unwrap().doors;
    for door in &mut doors[1..] {
        door.passage = None;
    }
    doors[0].ticks = 7;
    d.space.people[2].size = osage_scenario::spatial::Size::new(60, 185);
    d.objectives[0].end = 17;
    let r = opposite(&d);
    let runner = &r.commits().nth(4).unwrap().receipt.attempts[1];
    let route = runner.result.as_ref().unwrap();
    assert_eq!(route.crossings.iter().map(|s| s.link).collect::<Vec<_>>(), [13, 15, 18]);
    assert_eq!(route.arrival, 16);
    assert_eq!(runner.conflicts[0].link, 11);
    assert_eq!(runner.conflicts[0].until, 11);
    let why = explain(&r, Cause::Objective(5)).unwrap();
    assert!(why.steps.contains_key(&Cause::Attempt { actor: 15, tick: 4 }));
    assert_eq!(r.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Met { event: 2, tick: 16 });
    d.layout.as_mut().unwrap().doors.truncate(1);
    let waiting = opposite(&d);
    let delayed = &waiting.commits().nth(4).unwrap().receipt.attempts[1];
    assert_eq!(delayed.result.as_ref().unwrap().arrival, 18);
    assert_eq!(waiting.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Expired);
}

fn crowd_draft(capacity: u32, ticks: u64) -> (Draft, Frame) {
    let mut d = crossing_draft((capacity != 0).then_some(capacity));
    let end = 512 * ticks + 1;
    d.layout.as_mut().unwrap().doors[0].ticks = ticks;
    d.ticks_per_second = 7;
    d.duration = end;
    d.layout.as_mut().unwrap().doors[0].closes = end;
    let (person, member) = (d.space.people[2].clone(), d.cast[2].clone());
    d.space.people.clear();
    d.cast.clear();
    d.vocabulary.clear();
    d.signals.clear();
    d.looks.clear();
    d.objectives.clear();
    let mut f = Frame::default();
    for actor in 100..612 {
        let mut p = person.clone();
        p.id = actor;
        p.at = 1 + actor % 2;
        p.leaves = end;
        d.space.people.push(p);
        let mut m = member.clone();
        m.policy.actor = actor;
        m.policy.trusted = vec![actor];
        d.cast.push(m);
        f.control.push(Control { actor, manual: true });
        f.orders.push(Order::travel(actor, 2 - actor % 2));
    }
    (d, f)
}

fn crowd(capacity: u32) -> (Package, Frame) {
    let (d, f) = crowd_draft(capacity, 4);
    (compile(&d).unwrap(), f)
}

#[test]
#[ignore = "512 authoritative reservations and every intervening tick"]
fn compare_passage_traffic() {
    use std::time::Instant;
    let cases = [0, 1, 4, 512].map(crowd);
    for repeat in 0..8 {
        for i in 0..cases.len() {
            let index = (repeat + i) % cases.len();
            let cap = [0, 1, 4, 512][index];
            let (model, frame) = &cases[index];
            let mut r = Run::new(1, model.clone());
            let mut f = frame.clone();
            if repeat % 2 == 1 {
                f.orders.reverse();
            }
            let t = Instant::now();
            let order = r.advance(f).unwrap();
            let initial = t.elapsed().as_nanos();
            assert_eq!(order.receipt.attempts.len(), 512);
            let mut slots = vec![0; 2049];
            let mut conflicts = 0;
            let group = if cap == 0 { 512 } else { cap };
            for (i, trip) in order.receipt.attempts.iter().enumerate() {
                let actor = i as u64 + 100;
                let path = trip.result.as_ref().unwrap();
                assert_eq!(trip.order.actor, actor);
                assert_eq!(path.arrival, 4 * (1 + i as u64 / group));
                assert_eq!(path.crossings.len(), 1);
                let step = &path.crossings[0];
                assert_eq!(step.link, 11 + actor % 2);
                for k in step.depart..step.arrive {
                    slots[k as usize] += 1;
                }
                conflicts += trip.conflicts.len();
            }
            assert_eq!(conflicts as u64, 512 - group);
            let peak = slots.into_iter().max().unwrap();
            assert_eq!(peak, group);
            let mut seen = Vec::new();
            let mut due = Vec::new();
            let mut cost = 0;
            for step in 1..2049 {
                let begin = Instant::now();
                let c = r.advance(Frame::default()).unwrap();
                let dt = begin.elapsed().as_nanos();
                cost += dt;
                if !c.receipt.events.is_empty() {
                    due.push(dt);
                }
                for e in &c.receipt.events {
                    assert_eq!(e.tick, step);
                    assert_eq!(step, 4 * (1 + (e.actor - 100) / group));
                    seen.push(e.actor);
                }
            }
            assert_eq!(seen, (100..612).collect::<Vec<_>>());
            due.sort_unstable();
            let active = due.iter().sum::<u128>();
            let p95 = due[(due.len() * 95).div_ceil(100) - 1];
            let worst = due.last().unwrap();
            eprintln!(
                "passage cap {cap} round {repeat} peak {peak} conflicts {conflicts} ns {initial} {cost} {active} {p95} {worst}"
            );
        }
    }
}

#[test]
fn waiting_places_do_not_move_when_a_passage_is_booked() {
    use std::collections::BTreeSet;
    let mut d = crossing_draft(Some(1));
    d.layout.as_mut().unwrap().doors[0].ticks = 8;
    for p in &mut d.space.people {
        p.size = osage_scenario::spatial::Size::new(54, 185);
    }
    let plain = opposite(&d);
    let at = |r: &Run<Package>, actor| body_sample(r, actor, |_| true).unwrap().position_cm;
    let mut source = serde_json::to_value(&d).unwrap();
    assert!(source["layout"].get("standing_gap_cm").is_none());
    source["layout"]["standing_gap_cm"] = 0.into();
    assert!(serde_json::from_value::<Draft>(source.clone()).is_err());
    source["layout"]["standing_gap_cm"] = 6.into();
    let spread: Draft = serde_json::from_value(source).unwrap();
    let review = spread.review(2).unwrap();
    let changes = d.review(2).unwrap().changes_to(&review).unwrap();
    assert_eq!(changes.standing.added, [1, 2].into());
    assert_eq!(changes.aisles.added, [(15, 11), (15, 12), (30, 11), (30, 12)].into());
    assert!(changes.access.is_empty());
    assert_eq!(spread.preview(1).unwrap().standing.rooms()[&2].places().len(), 1);
    assert_eq!(review.map.standing.rooms()[&2].places().len(), 2);
    let occupied = opposite(&spread);
    assert_eq!(occupied.model().program().standing(), review.map.standing.as_ref());
    for line in review.map.standing.reports() {
        assert!(occupied.model().report().contains(&line));
    }
    assert_eq!(first_difference(plain.commits(), occupied.commits()), None);
    let mut r = Run::new(1, occupied.model().clone());
    let mut waiting = None;
    for entry in occupied.commits() {
        r.advance(entry.input.clone()).unwrap();
        let limits = archive::Limits { bytes: 1 << 20, ticks: 24 };
        let saved = archive::save(&r).unwrap();
        let recovered = archive::load(occupied.model().clone(), &saved, limits).unwrap();
        assert!(matches!(archive::load(plain.model().clone(), &saved, limits), Err(archive::Error::WrongBuild)));
        let points = [10, 15, 20, 30].map(|actor| {
            assert_eq!(at(&r, actor), at(&recovered, actor));
            let crossing = match actor {
                15 => (4..12).contains(&entry.stamp.tick),
                30 => (12..20).contains(&entry.stamp.tick),
                _ => false,
            };
            assert_eq!(body_sample(&recovered, actor, |_| false).is_none(), crossing);
            at(&r, actor)
        });
        assert_eq!(points.into_iter().collect::<BTreeSet<_>>().len(), 4);
        if entry.stamp.tick <= 12 {
            assert_eq!(points[3], *waiting.get_or_insert(points[3]));
        }
    }
}

fn hall(capacity: u32, separate: bool) -> (Draft, Frame) {
    let (mut d, mut frame) = crowd_draft(capacity, 10);
    let layout = d.layout.as_mut().unwrap();
    for (i, r) in layout.rooms.iter_mut().enumerate() {
        let start = 3000 * i as i64;
        r.min_cm = [start, 0];
        r.max_cm = [start + 3000, 3000];
        r.position_cm = [start + 1500, 1500, 160];
    }
    for p in &mut d.space.people {
        p.size = osage_scenario::spatial::Size::new(54, 185);
    }
    layout.standing_gap_cm = 6.try_into().ok();
    layout.separate_travellers = separate;
    frame.orders.reverse();
    (d, frame)
}

#[test]
#[ignore = "512 consecutive crossings, project the entire cast at every commit"]
fn compare_standing_places() {
    use std::{collections::BTreeSet, time::Instant};
    let (mut d, frame) = hall(1, false);
    let mut baseline = None;
    for gap in [None, 6.try_into().ok()] {
        d.layout.as_mut().unwrap().standing_gap_cm = gap;
        let start = Instant::now();
        let package = compile(&d).unwrap();
        let build = start.elapsed();
        let mut r = Run::new(1, package);
        let mut costs = vec![];
        let mut positions = vec![[0; 3]; 512];
        let mut previous = positions.clone();
        let mut travelled = 0.0;
        let mut moving = 0;
        let mut first = Some(frame.clone());
        for tick in 0..d.duration {
            r.advance(first.take().unwrap_or_default()).unwrap();
            let start = Instant::now();
            let mut active = None;
            for (i, p) in positions.iter_mut().enumerate() {
                *p = body_sample(&r, 100 + i as u64, |_| {
                    assert!(active.replace(i).is_none());
                    true
                })
                .unwrap()
                .position_cm;
            }
            costs.push(start.elapsed().as_nanos());
            if let Some(i) = active {
                assert_eq!(i as u64, tick / 10);
                moving += 1;
            }
            if tick == 0 || tick + 1 == d.duration {
                assert_eq!(positions.iter().collect::<BTreeSet<_>>().len(), if gap.is_some() { 512 } else { 2 });
            }
            if tick > 0 {
                let traveller = ((tick - 1) / 10) as usize;
                let [x, y, _] = previous[traveller];
                let [u, v, _] = positions[traveller];
                travelled += ((u - x) as f64).hypot((v - y) as f64);
                if gap.is_none() {
                    previous.copy_from_slice(&positions);
                    continue;
                }
                for (i, &[px, py, _]) in positions.iter().enumerate() {
                    if i == traveller {
                        continue;
                    }
                    assert_eq!(previous[i], positions[i]);
                    // Independent separating axes for a segment against
                    // the other square expanded by our own half-width.
                    let (dx, dy) = (u - x, v - y);
                    assert!(
                        x.min(u) > px + 54
                            || x.max(u) < px - 54
                            || y.min(v) > py + 54
                            || y.max(v) < py - 54
                            || ((px - x) * dy - (py - y) * dx).abs() > 54 * (dx.abs() + dy.abs())
                    );
                }
            }
            previous.copy_from_slice(&positions);
        }
        assert_eq!(moving, 5120);
        costs.sort_unstable();
        let n = costs.len();
        eprintln!(
            "standing {gap:?} build {build:?} for {n} batches of 512, ns median/p95/max {:?}, mean route {:.1} cm",
            [costs[n / 2], costs[(95 * n).div_ceil(100) - 1], costs[n - 1]],
            travelled / 512.
        );
        if let Some(other) = &baseline {
            let other: &Run<Package> = other;
            assert_eq!(first_difference(r.commits(), other.commits()), None);
        } else {
            baseline = Some(r);
        }
    }
}

fn crossing_people(limit: Option<u32>, separate: bool) -> Draft {
    let mut d = crossing_draft(limit);
    let l = d.layout.as_mut().unwrap();
    l.standing_gap_cm = 6.try_into().ok();
    l.separate_travellers = separate;
    l.doors[0].ticks = 8;
    for p in &mut d.space.people {
        p.size = osage_scenario::spatial::Size::new(54, 185);
    }
    d
}

// Independent continuous test on the relative displacement of two
// centres. Coordinates here are small enough for doubled products.
fn clear_segment(from: [[i64; 3]; 2], to: [[i64; 3]; 2], widths: i64) -> bool {
    let delta = |p: [[i64; 3]; 2]| (p[0][0] - p[1][0], p[0][1] - p[1][1]);
    let ((x, y), (u, v)) = (delta(from), delta(to));
    let (a, b) = (u - x, v - y);
    2 * x.min(u) > widths
        || 2 * x.max(u) < -widths
        || 2 * y.min(v) > widths
        || 2 * y.max(v) < -widths
        || 2 * (x * b - y * a).abs() > widths * (a.abs() + b.abs())
}

fn contacts(r: &Run<Package>) -> Vec<u64> {
    let mut live = Run::new(1, r.model().clone());
    let mut old = None;
    let mut hits = vec![];
    for entry in r.commits() {
        live.advance(entry.input.clone()).unwrap();
        let positions = [15, 30].map(|actor| body_sample(&live, actor, |_| true).unwrap().position_cm);
        if !clear_segment(old.unwrap_or(positions), positions, 108) {
            hits.push(entry.stamp.tick)
        }
        old = Some(positions);
    }
    hits
}

#[test]
fn separate_travellers_meeting_between_rooms_keep_their_earlier_decisions() {
    let independent = opposite(&crossing_people(None, false));
    let serial = opposite(&crossing_people(Some(1), false));
    let guarded = opposite(&crossing_people(None, true));
    let arrivals = |r: &Run<Package>| {
        [0, 1].map(|i| r.commits().nth(4).unwrap().receipt.attempts[i].result.as_ref().unwrap().arrival)
    };
    assert_eq!(arrivals(&independent), [12, 12]);
    assert_eq!(arrivals(&serial), [12, 20]);
    eprintln!(
        "independent hits {:?}, guarded {:?} hits {:?}",
        contacts(&independent),
        arrivals(&guarded),
        contacts(&guarded)
    );
    assert!(!contacts(&independent).is_empty());
    assert!(contacts(&guarded).is_empty());
    assert_eq!(arrivals(&guarded), [12, 14]);
    assert_eq!(
        guarded.commits().nth(4).unwrap().receipt.attempts[1].proposal,
        independent.commits().nth(4).unwrap().receipt.attempts[1].proposal
    );
}

// The timing ends when the authority has admitted or refused the batch.
// Recheck the resulting continuous movements outside the timed section.
#[test]
#[ignore = "compare 512 simultaneous requests with three admission rules"]
fn compare_concurrent_crossings() {
    use std::time::Instant;
    let controls = [(0, false), (1, false), (0, true)];
    let cases = controls.map(|(limit, separate)| {
        let (d, frame) = hall(limit, separate);
        let start = Instant::now();
        let package = compile(&d).unwrap();
        eprintln!("build {limit} {separate} {:?}", start.elapsed());
        (package, frame)
    });
    let mut saved = [None, None, None];
    for round in 0..6 {
        for j in 0..3 {
            let i = (j + round) % 3;
            let (package, frame) = &cases[i];
            let mut r = Run::new(1, package.clone());
            let mut f = frame.clone();
            if round % 2 == 1 {
                f.orders.reverse()
            }
            let start = Instant::now();
            let attempts = &r.advance(f).unwrap().receipt.attempts;
            let cost = start.elapsed().as_nanos();
            assert_eq!(attempts.len(), 512);
            eprintln!("admit {i} {round} {cost}");
            if let Some(first) = &saved[i] {
                assert_eq!(first, attempts);
                continue;
            }
            saved[i] = Some(attempts.clone());
            let mut in_flight = vec![vec![]; 5120];
            let (mut last, mut total, mut contacts, mut probes) = (0, 0, 0, 0);
            for (index, attempt) in attempts.iter().enumerate() {
                let actor = 100 + index as u64;
                assert_eq!(actor, attempt.order.actor);
                let step = &attempt.result.as_ref().unwrap().crossings[0];
                assert_eq!(step.link, 11 + actor % 2);
                last = last.max(step.arrive);
                total += step.depart;
                probes += attempt.encounters.iter().map(|e| e.probes).sum::<u64>();
                let path = &package.program().standing().courses()[&(actor, step.link)];
                let point = |t| path.sample(t).unwrap().0;
                for t in 0..10 {
                    let others = &mut in_flight[(step.depart + t) as usize];
                    let (p, q) = (point(t), point(t + 1));
                    for &(a, b) in others.iter() {
                        contacts += usize::from(!clear_segment([p, a], [q, b], 108));
                    }
                    others.push((p, q));
                }
            }
            let peak = in_flight.iter().map(Vec::len).max().unwrap();
            eprintln!("case {i} peak {peak} last {last} wait {total} contacts {contacts} exclusions {probes}");
            match i {
                0 => assert!(contacts > 0 && peak == 512 && last == 10),
                1 => assert!(contacts == 0 && peak == 1 && last == 5120),
                _ => assert!(contacts == 0 && peak > 1 && last < 5120 && total < 511 * 512 * 5),
            }
        }
    }
}

#[test]
fn separate_travellers_is_a_private_admission_rule_with_restorable_waits() {
    let plain = crossing_people(Some(2), false);
    assert!(!serde_json::to_string(&plain).unwrap().contains("separate_travellers"));
    let d = crossing_people(Some(2), true);
    let end = opposite(&d);
    let unguarded = opposite(&plain);
    assert_eq!(
        project_perceptions(&end, &[(30, 0..24)].into()).unwrap(),
        project_perceptions(&unguarded, &[(30, 0..24)].into()).unwrap()
    );
    assert_eq!(end.commits().nth(4).unwrap().receipt.attempts[1].result.as_ref().unwrap().arrival, 14);
    let diff = plain.review(2).unwrap().changes_to(&d.review(2).unwrap()).unwrap();
    assert!(diff.separate_travellers && diff.aisles.is_empty() && diff.access.is_empty());
    assert!(end.model().report().contains("Separate travellers"));
    let denied = &end.commits().nth(4).unwrap().receipt.attempts[1];
    let hit = &denied.encounters[0];
    assert!(denied.conflicts.is_empty() && !hit.conservative);
    assert_eq!((hit.link, hit.other_link, hit.depart, hit.until, hit.probes), (11, 12, 5, 6, 2));
    assert_eq!(hit.booking, Booking { actor: 15, tick: 4 });
    let why = Cause::Attempt { tick: 4, actor: 30 };
    assert!(explain(&end, why).unwrap().steps[&why].parents.contains(&Cause::Attempt { tick: 4, actor: 15 }));
    let limits = archive::Limits { bytes: 1 << 20, ticks: 24 };
    let mut live = Run::new(1, end.model().clone());
    for cut in 0..=24 {
        if cut > 0 {
            live.advance(end.commits().nth(cut - 1).unwrap().input.clone()).unwrap();
        }
        let bytes = archive::save(&live).unwrap();
        let recovered = archive::load(end.model().clone(), &bytes, limits).unwrap();
        assert_eq!(live.state(), recovered.state());
        assert!(matches!(archive::load(unguarded.model().clone(), &bytes, limits), Err(archive::Error::WrongBuild)));
        let mut branch = recovered.fork_writer(2, "same passage").unwrap();
        for entry in end.commits().skip(cut) {
            branch.advance(entry.input.clone()).unwrap();
        }
        assert_eq!(first_difference(branch.commits(), end.commits()), None);
        if cut == 5 {
            for target in [1, 99] {
                let mut alternate = recovered.fork_writer(3, "stay or fail").unwrap();
                let result = alternate
                    .advance(Frame {
                        control: vec![Control { actor: 30, manual: true }],
                        orders: vec![Order::travel(30, target).instead_of_wait(4)],
                        ..Default::default()
                    })
                    .unwrap();
                assert_eq!(result.receipt.attempts[0].replaced, (target == 1).then_some(4));
                simulate_until(&mut alternate, 24).unwrap();
                assert_eq!(role_view(&alternate, 30).unwrap().at, Some(if target == 1 { 1 } else { 2 }));
                assert!(contacts(&alternate).is_empty());
                let saved = archive::save(&alternate).unwrap();
                let again = archive::load(end.model().clone(), &saved, limits).unwrap();
                assert_eq!(again.state(), alternate.state());
            }
        }
    }
    let mut missing = d.clone();
    missing.layout.as_mut().unwrap().standing_gap_cm = None;
    assert!(compile(&missing).unwrap_err().to_string().contains("standing_gap_cm"));
    missing = d;
    missing.layout.as_mut().unwrap().doors[0].ticks = 1;
    assert!(compile(&missing).unwrap_err().to_string().contains("drawable course"));
}

#[test]
fn separate_travellers_checks_different_doors_and_retires_the_same_bookings() {
    let mut d = crossing_people(None, true);
    add_rooms(&mut d);
    let mut changes = Vec::new();
    for origin in 1..=4 {
        d.space.people.iter_mut().find(|p| p.id == 15).unwrap().at = origin;
        let p = compile(&d).unwrap();
        let initial = p.program().traffic().unwrap();
        for goal in 1..=4 {
            if origin == goal {
                continue;
            }
            for start in 0..8 {
                let mut live = initial.clone();
                let Some(route) = live.request(15, origin, goal, 0, None).route else { continue };
                let second = live.request(30, 1, 2, start, None);
                if let Some(hit) = second.encounters.iter().find(|h| h.link == 11 && h.other_link > 12) {
                    changes.push((origin, goal, start, hit.other_link, route.arrival));
                }
                let mut all = live.clone();
                let mut sorted = vec![(route.arrival, 15)];
                if let Some(trip) = &second.route {
                    sorted.push((trip.arrival, 30));
                }
                sorted.sort_unstable();
                for group in sorted.chunk_by(|a, b| a.0 == b.0) {
                    let tick = group[0].0;
                    assert_eq!(all, live.pending_from(tick));
                    for &(_, actor) in group {
                        assert!(all.finish(actor, tick));
                    }
                    assert_eq!(all, live.pending_from(tick + 1));
                }
                assert_eq!(all, initial);
            }
        }
    }
    eprintln!("different doors {changes:?}");
    assert!(!changes.is_empty());
}
