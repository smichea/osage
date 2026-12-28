// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use osage_scenario::{Look, body_position};

fn walking_draft() -> Draft {
    let mut d = appointments::meeting(3, None);
    d.ticks_per_second = 7;
    d.space.anchors[2].position_cm = [1200, 0, 0];
    d.space.people[1].enters = 3;
    d.space.people[1].leaves = 5;
    d.memories.clear();
    d.cast[0].policy.trusted = vec![10];
    d.looks.push(Look {
        id: 8,
        actor: 10,
        topic: 50,
        target: 3,
        subject: None,
        search: None,
        tick: 0,
        radius_cm: 1200,
        revision: 1,
        evidence: vec![10],
    });
    d
}

fn walking(region: u32) -> ScenarioHost {
    ScenarioHost::new(Run::new(1, compile(&walking_draft()).unwrap()), region).unwrap()
}

#[test]
fn the_regional_clock_interpolates_confirmed_steps_and_keeps_arrival_discrete() {
    for region in [7, 30, 60] {
        let mut host = walking(region);
        let mut body = host.body_track(10, [0; 3]);
        let mut witness = host.body_track(20, [0; 3]);
        assert!(body.sample(&host, |_| true).is_none());
        let mut held = [0; 2];
        let mut last = [0.; 2];
        let mut max_error = 0.0_f64;
        for t in 0..=region * 11 {
            host.step(&Tick(u64::from(t) + 52)).unwrap();
            let tick = t * 7 / region;
            let position = body.sample(&host, |id| id == 1).unwrap();
            assert_eq!(body.sample(&host, |id| id == 1), Some(position));
            let exact = body_position(host.run(), 10, |_| true).unwrap();
            let raw = (120. * f64::from(t) / f64::from(region)).min(1200.);
            let delay = if region == 7 { 0. } else { 120. / 7. };
            let expected = (120. * f64::from(t) / f64::from(region) - delay).clamp(0., 1200.);
            let points = [exact[0] as f64, 100. * position[0]];
            max_error = max_error.max((points[1] - expected).abs());
            assert!(max_error <= 0.5, "region={region} t={t} expected={expected} actual={position:?}");
            assert!(points[1] <= points[0] + 1e-8 && points[1] >= last[1]);
            assert_eq!(witness.sample(&host, |_| true).is_some(), (3..5).contains(&tick));
            assert_eq!(osage_scenario::role_view(host.run(), 10).unwrap().at, (tick >= 70).then_some(3));
            if t * 7 > region * 2 && raw < 1200. {
                for i in 0..2 {
                    held[i] += usize::from(last[i] == points[i]);
                }
            }
            last = points;
        }
        eprintln!("{region} Hz: holds {held:?}, max error {max_error:.3} cm");
        assert_eq!(last, [1200.; 2]);
        assert_eq!(held[0] > 0, region > 7);
        assert_eq!(held[1], 0);
    }
}

#[test]
fn never_bridge_lost_scope_a_skipped_step_or_an_unrelated_run_with_the_same_id() {
    let mut host = walking(30);
    let mut other = walking(30);
    let mut body = host.body_track(10, [0; 3]);
    for t in 0..=23 {
        host.step(&Tick(t)).unwrap();
        other.step(&Tick(t)).unwrap();
        let now = body_position(host.run(), 10, |_| true).map(|p| p.map(|x| x as f64 / 100.));
        match t {
            7 | 17 => assert_eq!(body.sample(&host, |_| false), None),
            11 => continue,
            20 => assert_eq!(body.sample(&other, |_| true), None),
            8 | 12 | 18 | 21 => assert_eq!(body.sample(&host, |_| true), now),
            _ => assert!(body.sample(&host, |_| true).is_some()),
        }
    }
}

#[test]
fn the_final_moving_frame_catches_up_once_and_does_not_wrap() {
    let draft = Draft::from_json(include_str!("../../../../osage-scenario/tests/data/ferry.json")).unwrap();
    let mut host = ScenarioHost::new(Run::new(1, compile(&draft).unwrap()), 4).unwrap();
    let mut body = host.body_track(10, [0; 3]);
    for t in 0..=99 {
        host.step(&Tick(t)).unwrap();
        let x = body.sample(&host, |id| id == 5).unwrap()[0];
        if t >= 76 {
            assert_eq!(x, (490 + 25 * (t - 76)).min(590) as f64 / 100.);
        }
    }
    assert_eq!(host.run().cut(), 20);
}

#[test]
fn keep_fractional_regional_steps_on_a_diagonal_and_shift_the_origin_before_conversion() {
    // Relative coordinates in the two horizontal dimensions.
    let start = [-11617, -8799, 0];
    for end in [[-11063, -9248, 0], [-11170, -9337, 0]] {
        let mut reference = None;
        for origin in [[0; 3], [i64::MAX, i64::MIN + 10000, i64::MAX]] {
            let mut d = walking_draft();
            let shift = |p: [i64; 3]| std::array::from_fn(|i| p[i] + origin[i]);
            d.space.anchors[0].position_cm = shift(start);
            d.space.anchors[2].position_cm = shift(end);
            d.space.links[0].ticks = 42;
            let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 30).unwrap();
            let mut body = host.body_track(10, origin);
            let mut positions = Vec::new();
            for t in 0..=185 {
                host.step(&Tick(t)).unwrap();
                positions.push(Vec3::from_array(body.sample(&host, |_| true).unwrap().map(|x| x as f32)));
            }
            if let Some(first) = &reference {
                assert_eq!(&positions, first);
                continue;
            }
            let metres = |p: [i64; 3]| Vec3::from_array(p.map(|x| x as f32 / 100.));
            assert_eq!(positions[0], metres(start));
            assert_eq!(*positions.last().unwrap(), metres(end));
            let exact = metres(start).distance(metres(end));
            for round in [true, false] {
                let local = |p: Vec3| if round { (p * 100.).round() / 100. } else { p };
                let mut travelled = 0.;
                let (mut lo, mut hi) = (f32::INFINITY, f32::NEG_INFINITY);
                for pair in positions.windows(2) {
                    let delta = local(pair[1]) - local(pair[0]);
                    if delta != Vec3::ZERO {
                        travelled += delta.length();
                        let degrees = delta.y.atan2(delta.x).to_degrees();
                        lo = lo.min(degrees);
                        hi = hi.max(degrees);
                    }
                }
                let excess = (travelled - exact).abs() * 100.;
                eprintln!("{end:?} round={round} excess={excess:.3} cm span={:.3} degrees", hi - lo);
                if round {
                    assert!(excess > 3. && hi - lo > 15.);
                } else {
                    assert!(excess < 0.5 && hi - lo < 6.);
                }
            }
            reference = Some(positions);
        }
    }
}

fn room_walk(hz: u32) -> Package {
    compile(&room_draft(hz)).unwrap()
}

fn room_draft(hz: u32) -> Draft {
    use osage_scenario::spatial::rooms::{Door, Layout, Room};
    let mut d = appointments::meeting(3, Some(40));
    d.ticks_per_second = hz;
    d.space.anchors.retain(|a| a.id != 1 && a.id != 3);
    d.space.links.clear();
    // The attendant's correction reaches the copyist on tick 1.
    d.signals[0].dispatch = 0;
    let room = |id, x, walls| Room {
        id,
        min_cm: [x - 200, -100],
        max_cm: [x + 200, 400],
        position_cm: [x, 0, 160],
        walls,
        evidence: vec![10],
    };
    d.layout = Some(Layout {
        separate_travellers: false,
        standing_gap_cm: None,
        floor_cm: 0,
        ceiling_cm: 300,
        rooms: vec![room(1, -200, [1, 2, 3, 4]), room(3, 200, [2, 5, 6, 7])],
        doors: vec![Door {
            wall: 2,
            span_cm: [300, 380],
            top_cm: 210,
            fragments: [8, 9],
            links: [11, 12],
            ticks: 4,
            opens: 0,
            closes: d.duration,
            pass: None,
            passage: None,
            evidence: vec![10],
        }],
    });
    d
}

fn clips_panel(points: &[[f64; 3]]) -> bool {
    points.windows(2).any(|p| {
        let [a, b] = [p[0], p[1]];
        if a[0] > 0. || b[0] < 0. || a[0] == b[0] {
            return false;
        }
        let y = a[1] - a[0] * (b[1] - a[1]) / (b[0] - a[0]);
        y <= 3. || y >= 3.8
    })
}

#[test]
fn the_nearest_regional_sample_keeps_the_door_turn_at_fractional_rates() {
    // At local tick 3 the person is at the threshold. On a faster
    // clock that point plays back at tick 4 because of the one-tick delay.
    let mut cases = 0;
    let mut clips = 0;
    let mut missed = 0;
    let mut ties = 0;
    for local in 2..=13 {
        let package = room_walk(local);
        let mut original = Run::new(1, package.clone());
        simulate_until(&mut original, 7).unwrap();
        let hz = u64::from(local);
        for region in local..=60 {
            let mut host = ScenarioHost::new(Run::new(1, package.clone()), region).unwrap();
            let rate = u64::from(region);
            let mut track = host.body_track(10, [0; 3]);
            let (mut actual, mut linear) = (Vec::new(), Vec::new());
            let mut last = [-200, 0, 160];
            let mut prior = last;
            let turn = if hz == rate { 3 * rate } else { 4 * rate };
            let nearest = (turn + (hz - 1) / 2) / hz;
            ties += usize::from(2 * (turn % hz) == hz);
            for t in 0..=(6 * rate).div_ceil(hz) {
                host.step(&Tick(t + 100)).unwrap();
                let p = track.sample(&host, |id| id == 11).unwrap();
                assert_eq!(track.sample(&host, |id| id == 11), Some(p));
                if t == nearest {
                    assert_eq!(p, [0., 3.4, 1.6], "{hz} to {rate} Hz, step {t}");
                }
                let tick = t * hz / rate;
                let anchor = role_view(host.run(), 10).unwrap().at;
                assert_eq!(
                    anchor,
                    match tick {
                        0 => Some(1),
                        1..=4 => None,
                        _ => Some(3),
                    }
                );
                actual.push(p);

                let current = body_position(host.run(), 10, |_| true).unwrap();
                if t == 0 || tick > (t - 1) * hz / rate {
                    prior = last;
                    last = current;
                }
                let phase = if hz == rate { rate } else { t * hz % rate };
                linear.push(std::array::from_fn(|i| {
                    let cm = prior[i] * (rate - phase) as i64 + last[i] * phase as i64;
                    cm as f64 / (100 * rate) as f64
                }));
            }
            assert_eq!(first_difference(original.commits(), host.run().commits()), None);
            assert!(!clips_panel(&actual), "{hz} to {rate} Hz");
            assert_eq!(actual.last(), Some(&[2., 0., 1.6]));
            missed += usize::from(!linear.contains(&[0., 3.4, 1.6]));
            clips += usize::from(clips_panel(&linear));
            cases += 1;
        }
    }
    eprintln!("{cases} rate pairs, {ties} exact ties, linear missed {missed} turns and hit {clips} panels");
    assert!(clips > 0 && ties > 0);
}

#[test]
fn a_turn_cannot_bridge_a_revoked_or_missed_read() {
    let mut host = ScenarioHost::new(Run::new(1, room_walk(7)), 30).unwrap();
    let mut denied = host.body_track(10, [0; 3]);
    let mut skipped = host.body_track(10, [0; 3]);
    for t in 0..=18 {
        host.step(&Tick(t)).unwrap();
        if t == 17 {
            assert_eq!(denied.sample(&host, |_| false), None);
            continue;
        }
        let a = denied.sample(&host, |_| true).unwrap();
        let b = skipped.sample(&host, |_| true).unwrap();
        assert_eq!(a, b);
        if t == 18 {
            // The previous turn was at the nearest step to 120/7.
            // Neither track may restore it after a gap.
            assert_eq!(a, [1., 1.7, 1.6]);
        }
    }
}

#[test]
fn adjacent_changes_of_direction_hold_the_full_load_clear_on_both_clocks() {
    // At 30 cm either side of the jamb plane the full 60 cm load
    // must already be in the opening. The wall is at x = 0.
    let mut cases = 0;
    for local in 2..=13 {
        let mut d = room_draft(local);
        d.layout.as_mut().unwrap().doors[0].ticks = 3;
        let mut baseline = Run::new(1, compile(&d).unwrap());
        simulate_until(&mut baseline, 6).unwrap();
        d.space.people.iter_mut().find(|p| p.id == 10).unwrap().size = osage_scenario::spatial::Size::new(60, 185);
        let package = compile(&d).unwrap();
        for region in local..=60 {
            let mut host = ScenarioHost::new(Run::new(1, package.clone()), region).unwrap();
            let mut track = host.body_track(10, [0; 3]);
            let (hz, rate) = (u64::from(local), u64::from(region));
            let (mut prev, mut count) = ([-2., 0., 1.6], 0);
            for t in 0..=(5 * rate).div_ceil(hz) {
                host.step(&Tick(t)).unwrap();
                let p = track.sample(&host, |id| id == 11).unwrap();
                assert!(p[0] >= prev[0]);
                for (tick, x) in [(2, -0.31), (3, 0.31)] {
                    let display = (tick + u64::from(hz < rate)) * rate;
                    if t == (display + (hz - 1) / 2) / hz {
                        assert_eq!(p, [x, 3.31, 1.6]);
                        count += 1;
                    }
                }
                // Independent sweep. With these adjacent turns, every
                // segment overlapping the wall slab lies in the strip.
                if p[0] >= -0.30 && prev[0] <= 0.30 {
                    assert!(prev[1] > 3.30 && prev[1] < 3.50 && p[1] > 3.30 && p[1] < 3.50, "{prev:?} {p:?}");
                }
                prev = p;
            }
            assert_eq!(count, 2);
            assert_eq!(prev, [2., 0., 1.6]);
            assert_eq!(first_difference(baseline.commits(), host.run().commits()), None);
            cases += 1;
        }
    }
    assert_eq!(cases, 642);
    eprintln!("{cases} rate pairs with both turns, unchanged commits and zero load contacts");
}

#[test]
#[ignore = "requires Node and the built TypeScript SDK"]
fn the_client_interpolates_a_loaded_doorway_with_missing_turn_samples() {
    use std::{
        path::Path,
        process::{Command, Stdio},
    };
    let mut tracks = Vec::new();
    for width in [40, 60, 70, 76, 79] {
        let mut d = room_draft(7);
        d.layout.as_mut().unwrap().doors[0].ticks = 46;
        d.space.people.iter_mut().find(|p| p.id == 10).unwrap().size = osage_scenario::spatial::Size::new(width, 185);
        let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), 30).unwrap();
        let mut track = host.body_track(10, [0; 3]);
        let mut positions = Vec::new();
        for t in 0..=210 {
            host.step(&Tick(t)).unwrap();
            positions.push(track.sample(&host, |id| id == 11).unwrap());
        }
        tracks.push((width, positions));
    }
    let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/sdk-ts/bench/doorway.mjs");
    let mut child = Command::new("node").arg(script).stdin(Stdio::piped()).spawn().unwrap();
    serde_json::to_writer(child.stdin.take().unwrap(), &tracks).unwrap();
    assert!(child.wait().unwrap().success());
}

#[test]
fn the_same_cut_still_requires_each_grant_and_forgets_each_denial() {
    for rate in [7, 8, 30, 60] {
        let mut d = room_draft(7);
        d.space.people[0].size = osage_scenario::spatial::Size::new(60, 185);
        let mut host = ScenarioHost::new(Run::new(1, compile(&d).unwrap()), rate).unwrap();
        let mut actual = host.body_track(10, [0; 3]);
        let mut control = host.body_track(10, [0; 3]);
        let mut count = 0;
        for t in 0..=u64::from(rate) {
            host.step(&Tick(t)).unwrap();
            if t == u64::from(rate) / 2 {
                continue;
            }
            let active = (2..=5).contains(&host.run().cut());
            for allow in [true, true, false, true, false] {
                let (mut calls, mut reference) = (vec![], vec![]);
                let p = actual.sample(&host, |id| {
                    calls.push(id);
                    allow
                });
                let q = control.project::<false>(&host, |id| {
                    reference.push(id);
                    allow
                });
                assert_eq!(calls, reference);
                assert_eq!(calls.as_slice(), if active { &[11][..] } else { &[] });
                assert_eq!(p.is_some(), allow || !active);
                assert_eq!(p, q);
                count += calls.len();
            }
        }
        assert!(count > 0);
    }
}

#[test]
#[ignore = "CPU comparison of regional endpoint lookups on 512 private tracks"]
fn compare_loaded_body_reads() {
    use std::{hint::black_box, time::Instant};
    let mut d = room_draft(7);
    d.layout.as_mut().unwrap().doors[0].ticks = 46;
    let (person, member) = (d.space.people[0].clone(), d.cast[0].clone());
    d.cast.clear();
    d.space.people.clear();
    d.objects.clear();
    d.signals.clear();
    d.memories.clear();
    d.agreements.clear();
    d.objectives.clear();
    let mut frame = Frame::default();
    let actors = 100..612;
    for id in actors.clone() {
        let mut p = person.clone();
        p.id = id;
        p.size = osage_scenario::spatial::Size::new([40, 60, 70, 76, 79][id as usize % 5], 185);
        d.space.people.push(p);
        let mut m = member.clone();
        m.policy.actor = id;
        m.policy.trusted = vec![id];
        m.offer = None;
        d.cast.push(m);
        frame.control.push(Control { actor: id, manual: true });
        frame.orders.push(Order::travel(id, 3));
    }
    let package = compile(&d).unwrap();
    let sample = |host: &ScenarioHost, tracks: &mut [BodyTrack], output: &mut [[f64; 3]], reuse: bool| {
        let mut calls = 0;
        let begin = Instant::now();
        for (track, v) in tracks.iter_mut().zip(output) {
            let visible = |id| {
                calls += 1;
                black_box(id) == 11
            };
            *v = if reuse { track.sample(host, visible) } else { track.project::<false>(host, visible) }.unwrap();
        }
        (begin.elapsed().as_nanos(), calls)
    };
    for rate in [7, 30, 60] {
        let mut run = Run::new(1, package.clone());
        assert_eq!(run.advance(frame.clone()).unwrap().receipt.attempts.len(), 512);
        let mut host = ScenarioHost::new(run, rate).unwrap();
        let mut tracks =
            [false, true].map(|_| actors.clone().map(|id| host.body_track(id, [0; 3])).collect::<Vec<_>>());
        let mut points = [false, true].map(|_| vec![[0.; 3]; 512]);
        let mut times = [Vec::new(), Vec::new()];
        let mut grants = [0; 2];
        let mut commits = 0;
        for t in 0..7 * u64::from(rate) {
            let before = host.run().cut();
            host.step(&Tick(t)).unwrap();
            commits += usize::from(host.run().cut() > before);
            // Alternate which method gets warm data.
            for i in [t as usize % 2, 1 - (t as usize % 2)] {
                let (ns, checks) = sample(&host, &mut tracks[i], &mut points[i], i == 1);
                times[i].push(ns);
                grants[i] += checks;
            }
            assert_eq!(points[0], points[1]);
        }
        assert_eq!(grants[0], grants[1]);
        assert!(grants[0] >= 45 * 512);
        assert!(points[0].iter().all(|v| *v == [2., 0., 1.6]));
        let count = times[0].len();
        let costs = times.map(|mut ns| {
            ns.sort_unstable();
            [ns.iter().sum::<u128>() / count as u128, ns[count / 2], ns[(count * 95).div_ceil(100) - 1], ns[count - 1]]
        });
        eprintln!(
            "{rate} Hz, 512 tracks of {} bytes, {commits} commits / {count} reads, {} grants per method, ns mean/median/p95/max {costs:?}",
            std::mem::size_of::<BodyTrack>(),
            grants[0]
        );
    }
}

#[test]
fn two_way_reservations_survive_wait_changes_and_regional_clocks() {
    check_reservations(4, false);
}

#[test]
fn standing_places_clear_both_wait_outcomes_on_fractional_clocks() {
    check_reservations(9, true);
}

fn four_people(duration: u64, spread: bool) -> Draft {
    let mut d = room_draft(7);
    d.layout.as_mut().unwrap().doors[0].passage =
        Some(osage_scenario::spatial::PassageLimit { id: 8, capacity: 1.try_into().unwrap() });
    let mut fourth = d.space.people[2].clone();
    fourth.id = 40;
    d.space.people.push(fourth);
    let mut role = d.cast[2].clone();
    role.policy.actor = 40;
    d.cast.push(role);
    for member in &mut d.cast {
        member.playable = true;
        member.mobile = true;
        member.offer = None;
    }
    d.agreements.clear();
    d.objectives.clear();
    let layout = d.layout.as_mut().unwrap();
    layout.doors[0].ticks = duration;
    if spread {
        layout.standing_gap_cm = 6.try_into().ok();
        for p in &mut d.space.people {
            p.size = osage_scenario::spatial::Size::new(54, 185);
        }
    }
    d
}

fn check_reservations(duration: u64, spread: bool) {
    let p = compile(&four_people(duration, spread)).unwrap();
    // Seat order, packet order and physical priority all differ.
    let action = |session, request_id| {
        let mut a = role_request();
        a.session = session;
        a.request.request_id = request_id;
        a
    };
    for (target, change_result, admitted) in [(1, Ok(()), 2 * duration), (99, Err(Refusal::NoPath), 4 * duration)] {
        let mut reference = None;
        for region in [7, 8, 11, 30, 60] {
            let mut host = ScenarioHost::new(Run::new(1, p.clone()), region).unwrap();
            let mut tracks = [10, 20, 30, 40].map(|actor| host.body_track(actor, [0; 3]));
            let mut prev = None;
            for (session, actor) in [(14, 10), (12, 20), (11, 30), (13, 40)] {
                host.assign_player(
                    &Joined { session, kind: SessionKind::Human, role: Role::Player, controller: default() },
                    actor,
                )
                .unwrap();
            }
            for (session, to) in [(12, 3), (11, 1), (14, 3)] {
                assert_eq!(host.order(&action(session, 1), to), Ok(Admission::Queued));
            }
            let mut results = Vec::new();
            for t in 0..=((4 * duration + 1) * u64::from(region)).div_ceil(7) {
                results.extend(host.step(&Tick(t)).unwrap());
                if spread {
                    let points = tracks.each_mut().map(|b| b.sample(&host, |id| matches!(id, 11 | 12)).unwrap());
                    check_spread(prev.unwrap_or(points), points);
                    prev = Some(points);
                }
                if t == 0 {
                    assert_eq!(results.len(), 3);
                    assert!(results.iter().all(|r| r.result == Ok(())));
                    assert_eq!(host.view(14).unwrap().at, None);
                    assert_eq!(host.view(12).unwrap().waiting_since, Some(0));
                    assert_eq!(host.view(11).unwrap().waiting_since, Some(0));
                    assert!(host.view(90).is_none());
                    assert_eq!(host.order(&action(13, 1), 1), Ok(Admission::Queued));
                    assert_eq!(host.change_wait(&action(12, 2), 0, target, None), Ok(Admission::Queued));
                }
            }
            assert_eq!(results.len(), 5);
            assert_eq!(results[3].result, change_result);
            assert_eq!(results[4].result, Ok(()));
            assert_eq!(host.change_wait(&action(12, 2), 0, target, None), Ok(Admission::Resolved(results[3])));
            let arrivals = host
                .run()
                .commits()
                .flat_map(|c| &c.receipt.events)
                .map(|e| (e.actor, e.tick))
                .collect::<BTreeMap<_, _>>();
            assert_eq!((arrivals[&10], arrivals[&30], arrivals[&40]), (duration, 3 * duration, admitted));
            assert_eq!(arrivals.get(&20).copied(), change_result.is_err().then_some(2 * duration));
            assert_eq!(host.view(13).unwrap().at, Some(1));
            if let Some(original) = &reference {
                let r: &Run<Package> = original;
                assert_eq!(first_difference(r.commits(), host.run().commits()), None);
            } else {
                reference = Some(host.run);
            }
        }
    }
}

// Check every point of each relative segment, including the handover
// from one traveller to another between consecutive regional reads.
fn check_spread(from: [[f64; 3]; 4], to: [[f64; 3]; 4]) {
    for i in 0..4 {
        let [x, y, _] = from[i];
        let [u, v, _] = to[i];
        let (a, b, c, d) = if x <= u { (x, y, u, v) } else { (u, v, x, y) };
        if a <= 0.27 && c >= -0.27 {
            let open = |p: f64| p > 3.27 && p < 3.53;
            if a == c {
                assert!(open(b) && open(d));
            } else {
                for edge in [a.max(-0.27), c.min(0.27)] {
                    assert!(open(b + (edge - a) * (d - b) / (c - a)));
                }
            }
        }
        for j in 0..i {
            let (x, y) = (x - from[j][0], y - from[j][1]);
            let (u, v) = (u - to[j][0], v - to[j][1]);
            let (dx, dy) = (u - x, v - y);
            assert!(
                x.min(u) > 0.54
                    || x.max(u) < -0.54
                    || y.min(v) > 0.54
                    || y.max(v) < -0.54
                    || (x * dy - y * dx).abs() > 0.54 * (dx.abs() + dy.abs()),
                "{i} with {j} from {from:?} to {to:?}"
            );
        }
    }
}

#[test]
fn concurrent_door_courses_are_clear_between_every_pair_of_regional_samples() {
    let mut cases = 0;
    for duration in [9, 10, 12, 17] {
        let mut d = four_people(duration, true);
        let layout = d.layout.as_mut().unwrap();
        layout.separate_travellers = true;
        layout.doors[0].passage = None;
        let p = compile(&d).unwrap();
        let mut reference = None;
        for region in 7..=60 {
            let mut host = ScenarioHost::new(Run::new(1, p.clone()), region).unwrap();
            let ids = [10, 20, 30, 40];
            let mut tracks = ids.map(|actor| host.body_track(actor, [0; 3]));
            for actor in ids.into_iter().rev() {
                let mut action = role_request();
                action.session = actor;
                host.assign_player(
                    &Joined { session: actor, kind: SessionKind::Human, role: Role::Player, controller: default() },
                    actor,
                )
                .unwrap();
                assert_eq!(host.order(&action, if actor <= 20 { 3 } else { 1 }), Ok(Admission::Queued));
            }
            let mut prev = None;
            let mut peak = 0;
            for t in 0..=((4 * duration + 1) * u64::from(region)).div_ceil(7) {
                host.step(&Tick(t)).unwrap();
                let mut count = 0;
                let points = tracks.each_mut().map(|b| {
                    b.sample(&host, |id| {
                        count += 1;
                        matches!(id, 11 | 12)
                    })
                    .unwrap()
                });
                peak = peak.max(count);
                check_spread(prev.unwrap_or(points), points);
                prev = Some(points);
            }
            assert!(peak > 1, "duration {duration}");
            let arrivals =
                host.run().commits().flat_map(|c| &c.receipt.events).map(|e| (e.tick, e.actor)).collect::<Vec<_>>();
            assert_eq!(arrivals.len(), 4);
            assert!(arrivals[3].0 < 4 * duration);
            assert_eq!(arrivals, *reference.get_or_insert_with(|| arrivals.clone()));
            cases += 1;
        }
    }
    eprintln!("{cases} concurrent regional sweeps");
}
