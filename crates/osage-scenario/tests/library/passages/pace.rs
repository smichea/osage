// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

pub(super) fn runner_speed(d: &Draft, speed: u32) -> Draft {
    let mut json = serde_json::to_value(d).unwrap();
    json["space"]["people"][2]["door_speed_cm_s"] = speed.into();
    serde_json::from_value(json).unwrap()
}

#[test]
fn the_same_message_can_arrive_too_late_for_a_slower_runner() {
    let mut d = crossing_people(None, false);
    d.layout.as_mut().unwrap().doors[0].ticks = 4;
    assert!(!serde_json::to_string(&d).unwrap().contains("door_speed_cm_s"));
    let plain = opposite(&d);
    let status = |r: &Run<Package>| r.commits().next_back().unwrap().receipt.outcomes[0].status.clone();
    assert_eq!(status(&plain), Status::Met { event: 2, tick: 8 });
    let old = &plain.model().program().standing().courses()[&(30, 11)];
    assert_eq!(old.ticks().unwrap(), 4);
    let a = old.sample(0).unwrap().0;
    let b = old.sample(1).unwrap().0;
    assert_eq!((b[0] - a[0], b[1] - a[1]), (180, 30));
    let paced = runner_speed(&d, 90);
    let slow = opposite(&paced);
    let route = slow.model().space().route(30, 1, 2, 4).unwrap();
    assert_eq!(route.arrival, 11);
    let standing = slow.model().program().standing();
    let course = &standing.courses()[&(30, 11)];
    assert_eq!(course.ticks().unwrap(), 7);
    let reverse = &standing.courses()[&(30, 12)];
    for t in 0..=7 {
        let (p, turn) = course.sample(t).unwrap();
        assert_eq!(turn, [0, 3, 4, 6, 7].contains(&t));
        assert_eq!(reverse.sample(7 - t).unwrap().0, p);
    }
    assert!(slow.model().report().contains("Door pace · link 11 · 90 cm/s · 7 ticks · minimum 4 · actors [30]"));
    let changes = d.review(2).unwrap().changes_to(&paced.review(2).unwrap()).unwrap();
    assert_eq!(changes.people.modified, [30].into());
    assert_eq!(changes.aisles.modified, [(30, 11), (30, 12)].into());
    assert!(changes.standing.is_empty() && changes.links.is_empty());
    assert!(changes.access.iter().any(|a| (a.actor, a.anchor, a.before, a.after) == (30, 2, Some(4), Some(7))));
    assert_eq!(status(&slow), Status::Expired);
    let attempts = &slow.commits().nth(4).unwrap().receipt.attempts;
    assert_eq!(attempts[0].result.as_ref().unwrap().arrival, 8);
    assert_eq!(attempts[1].result.as_ref().unwrap().arrival, route.arrival);
    assert_eq!(attempts[1].proposal, plain.commits().nth(4).unwrap().receipt.attempts[1].proposal);
    let inputs = |r: &Run<Package>| project_perceptions(r, &[(30, 0..24)].into()).unwrap();
    assert_eq!(inputs(&plain), inputs(&slow));
    let mut invalid = serde_json::to_value(&paced).unwrap();
    invalid["space"]["people"][2]["door_speed_cm_s"] = 0.into();
    assert!(serde_json::from_value::<Draft>(invalid).is_err());
    let mut no_grid = paced;
    no_grid.layout.as_mut().unwrap().standing_gap_cm = None;
    assert!(compile(&no_grid).unwrap_err().to_string().contains("standing_gap_cm"));
}

#[test]
fn the_body_and_the_order_use_the_same_pace_after_every_restore() {
    for cap in [1, 2] {
        let mut d = crossing_people(Some(cap), true);
        d.layout.as_mut().unwrap().doors[0].ticks = 4;
        let old = compile(&d).unwrap();
        let paced = runner_speed(&d, 90);
        let reference = opposite(&paced);
        let attempt = &reference.commits().nth(4).unwrap().receipt.attempts[1];
        let step = &attempt.result.as_ref().unwrap().crossings[0];
        assert_eq!(step.arrive - step.depart, 7);
        if cap == 1 {
            assert_eq!(step.depart, 8);
            assert!(!attempt.conflicts.is_empty());
        }
        assert!(contacts(&reference).is_empty());
        let limits = archive::Limits { bytes: 1 << 20, ticks: 24 };
        let mut live = Run::new(1, reference.model().clone());
        let course = &reference.model().program().standing().courses()[&(30, 11)];
        for cut in 0..=24 {
            if cut > 0 {
                let t = cut - 1;
                live.advance(reference.commits().nth(t as usize).unwrap().input.clone()).unwrap();
                let in_transit = (step.depart..step.arrive).contains(&t);
                assert_eq!(body_sample(&live, 30, |_| false).is_none(), in_transit);
                let actual = body_sample(&live, 30, |link| link == 11).unwrap();
                assert_eq!(actual.position_cm, course.sample(t.saturating_sub(step.depart).min(7)).unwrap().0);
                assert_eq!(
                    role_view(&live, 30).unwrap().at,
                    if in_transit { None } else { Some(if t < step.depart { 1 } else { 2 }) }
                );
            }
            let bytes = archive::save(&live).unwrap();
            assert!(matches!(archive::load(old.clone(), &bytes, limits), Err(archive::Error::WrongBuild)));
            let recovered = archive::load(reference.model().clone(), &bytes, limits).unwrap();
            assert_eq!(live.state(), recovered.state());
            let mut branch = recovered.fork_writer(3, "at the same pace").unwrap();
            for entry in reference.commits().skip(cut as usize) {
                branch.advance(entry.input.clone()).unwrap();
            }
            assert_eq!(first_difference(branch.commits(), reference.commits()), None);
        }
    }
}

#[test]
#[ignore = "release measurement of 512 opposing requests at four walking speeds"]
fn compare_door_paces() {
    use std::time::Instant;
    let (mut d, mut frame) = hall(0, true);
    d.duration = 512 * 1024;
    d.layout.as_mut().unwrap().doors[0].closes = d.duration;
    let speed = |id: u64| [90u32, 120, 150, 180][(id / 2 % 4) as usize];
    for person in &mut d.space.people {
        person.leaves = d.duration;
    }
    let packages = [false, true].map(|paced| {
        if paced {
            for p in &mut d.space.people {
                p.door_speed_cm_s = speed(p.id).try_into().ok();
            }
        }
        let start = Instant::now();
        let package = compile(&d).unwrap();
        eprintln!("pace build {paced} {:?}", start.elapsed());
        package
    });
    let mut previous = [None, None];
    for round in 0..4 {
        for i in [round % 2, 1 - round % 2] {
            let model = &packages[i];
            let mut r = Run::new(1, model.clone());
            let f = frame.clone();
            let start = Instant::now();
            let attempts = &r.advance(f).unwrap().receipt.attempts;
            eprintln!("pace admit {round} {i} {}", start.elapsed().as_nanos());
            if let Some(first) = &previous[i] {
                assert_eq!(first, attempts);
                continue;
            }
            previous[i] = Some(attempts.clone());
            assert_eq!(attempts.len(), 512);
            let mut moving = vec![vec![]; d.duration as usize];
            let mut durations = vec![];
            let (mut last, mut waits, mut excluded, mut conservative) = (0, 0, 0, 0);
            let (mut violations, mut legs, mut short, mut over) = (0, 0, 0, 0);
            for attempt in attempts {
                let actor = attempt.order.actor;
                let step = &attempt.result.as_ref().unwrap().crossings[0];
                assert_eq!(step.link, 11 + actor % 2);
                let path = &model.program().standing().courses()[&(actor, step.link)];
                let duration = step.arrive - step.depart;
                assert_eq!(duration, path.ticks().unwrap());
                durations.push(duration);
                last = last.max(step.arrive);
                waits += step.depart;
                excluded += attempt.encounters.iter().map(|e| e.probes).sum::<u64>();
                conservative += attempt.encounters.iter().filter(|e| e.conservative).count();
                let (mut a, mut begin) = (path.sample(0).unwrap().0, 0);
                let mut p = a;
                let mut total = 0.0;
                let mut per_leg = 0;
                for k in 0..duration {
                    let others = &mut moving[(step.depart + k) as usize];
                    let (q, turn) = path.sample(k + 1).unwrap();
                    for &(c, b) in others.iter() {
                        assert!(clear_segment([p, c], [q, b], 108));
                    }
                    others.push((p, q));
                    p = q;
                    if turn {
                        let length = ((q[0] - a[0]) as f64).hypot((q[1] - a[1]) as f64);
                        let exact = length * f64::from(d.ticks_per_second) / f64::from(speed(actor));
                        total += exact;
                        per_leg += exact.ceil() as u64;
                        violations += usize::from((k + 1 - begin) < exact.ceil() as u64);
                        legs += 1;
                        begin = k + 1;
                        a = q;
                    }
                }
                let once = total.ceil() as u64;
                short += usize::from(once < per_leg);
                over += per_leg - once;
                if i == 1 {
                    assert_eq!(duration, per_leg.max(10));
                }
            }
            let peak = moving.iter().map(Vec::len).max().unwrap();
            durations.sort_unstable();
            eprintln!(
                "pace case {i} duration {}..{} peak {peak} last {last} waits {waits} excluded {excluded} conservative {conservative} violations {violations}/{legs} insufficient {short} extra {over}",
                durations[0], durations[511]
            );
            assert_eq!(violations == 0, i == 1);
            assert!(short > 0 && peak > 1);
        }
        frame.orders.reverse();
    }
}
