// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! CPU control for scheduling and private state isolation. No client or
//! region transport. Timing excludes authoring, setup and trace output.

use osage_scenario::{Draft, Frame, Look, Memory, Observation, Package, compile, role_view, run::Run, simulate_until};
use std::time::Instant;

const PEOPLE: u64 = 512;
const SAMPLES: usize = 9;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Activity {
    Idle,
    Staggered,
    Burst,
    Sustained,
}

fn population(activity: Activity) -> Draft {
    // Reuse only the approved synthetic stage, actor template and claims.
    let mut d = Draft::from_json(include_str!("../tests/data/score.json")).unwrap();
    d.duration = if activity == Activity::Sustained { 32 } else { 1024 };
    d.revision = format!("population-control/{activity:?}");
    d.brief.intent = "Measure due decisions on a fixed population".into();
    d.space.required.clear();
    d.space.links.truncate(2);
    for link in &mut d.space.links {
        link.closes = d.duration;
    }
    d.space.links[1].ticks = 2;
    let mut body = d.space.people[0].clone();
    body.leaves = d.duration;
    let mut role = d.cast[0].clone();
    role.offer = None;
    role.playable = false;
    d.space.people.clear();
    d.cast.clear();
    d.objects.clear();
    d.agreements.clear();
    d.objectives.clear();
    d.signals.clear();
    d.memories.clear();
    for actor in 1..=PEOPLE {
        body.id = actor;
        role.policy.actor = actor;
        role.policy.trusted = vec![actor];
        d.space.people.push(body.clone());
        d.cast.push(role.clone());
        d.memories.push(Memory {
            observation: Observation {
                id: actor,
                source: actor,
                recipient: actor,
                topic: 99,
                value: actor,
                revision: 1,
                observed: 0,
                delivered: 0,
                expires: None,
            },
            evidence: vec![10],
        });
        let mut observe = |tick| {
            d.looks.push(Look {
                id: PEOPLE * (tick + 1) + actor,
                actor,
                target: 2,
                search: None,
                subject: None,
                tick,
                topic: 50,
                revision: tick + 1,
                radius_cm: 2000,
                evidence: vec![10],
            })
        };
        match activity {
            Activity::Idle => (),
            Activity::Staggered => observe(actor),
            Activity::Burst => observe(64),
            Activity::Sustained => (0..d.duration).for_each(observe),
        }
    }
    d
}

fn measure(model: &Package) -> (u128, usize) {
    let mut run = Run::new(1, model.clone());
    let start = Instant::now();
    for _ in 0..model.duration() {
        run.advance(Frame::default()).unwrap();
        std::hint::black_box(run.state().manual_roles().count());
    }
    let elapsed = start.elapsed().as_nanos();
    let events = run.commits().map(|c| c.receipt.events.len()).sum();
    (elapsed, events)
}

fn trace(model: Package) {
    let end = model.duration();
    let mut run = Run::new(1, model);
    let initial = run.checkpoint();
    simulate_until(&mut run, end).unwrap();
    for c in run.commits() {
        println!("{c:?}");
    }
    for actor in 1..=PEOPLE {
        println!(
            "{} {:?} {:?} {:?}",
            actor,
            role_view(&run, actor),
            run.state().belief(actor, 50),
            run.state().belief(actor, 99)
        );
    }
    println!("manual {:?} · custody {:?}", run.state().manual_roles().collect::<Vec<_>>(), run.state().holder(77));
    let replay = run.restore(&initial, run.cut()).unwrap();
    assert_eq!(replay.state(), run.state());
}

fn readers(model: Package, activity: Activity) {
    use std::{collections::BTreeMap, hint::black_box};
    let duration = model.duration();
    let mut run = Run::new(1, model);
    simulate_until(&mut run, duration).unwrap();
    for audience in [1, 4, 32, 512] {
        let spans: BTreeMap<_, _> = (1..=audience).map(|id| (id, 0..run.cut())).collect();
        let direct = || {
            spans
                .iter()
                .map(|(&id, span)| {
                    let mut out = Vec::new();
                    for c in run.commits().skip(span.start).take(span.len()) {
                        c.receipt.append_perceptions(id, &mut out);
                    }
                    (id, out)
                })
                .collect::<BTreeMap<_, _>>()
        };
        let expected = direct();
        let count = expected.values().map(Vec::len).sum::<usize>();
        let measure = |read: &dyn Fn() -> BTreeMap<_, _>| {
            let start = Instant::now();
            let result = black_box(read());
            let nanos = start.elapsed().as_nanos();
            assert_eq!(result, expected);
            nanos
        };
        let mut baseline = [0; SAMPLES];
        let together = || osage_scenario::project_perceptions(&run, &spans).unwrap();
        let mut batch = [0; SAMPLES];
        for i in 0..SAMPLES {
            if i % 2 == 0 {
                baseline[i] = measure(&direct);
                batch[i] = measure(&together);
            } else {
                batch[i] = measure(&together);
                baseline[i] = measure(&direct);
            }
        }
        println!("{activity:?} {audience} {count} direct {baseline:?}");
        println!("{activity:?} {audience} {count} batch {batch:?}");
    }
}

// A deliberately unresolved question. Compare the same sequence of
// attempted views, both with a scripted rotation and chosen at runtime.
fn attention() {
    use osage_scenario::{Search, spatial::Anchor};
    for width in [1, 2, 8, 32] {
        let cases = [false, true].map(|live| {
            let mut d = population(Activity::Sustained);
            d.looks.clear();
            for index in 0..width {
                d.space.anchors.push(Anchor {
                    clearance: None,
                    id: 100 + index,
                    position_cm: [6000, index as i64, 0],
                    evidence: vec![10],
                });
            }
            for actor in 1..=PEOPLE {
                for step in 0..if live { width } else { d.duration } {
                    d.looks.push(Look {
                        id: PEOPLE * (step + 1) + actor,
                        actor,
                        target: 100 + step % width,
                        subject: None,
                        tick: if live { 0 } else { step },
                        search: live.then_some(Search { before: d.duration, goal: None }),
                        radius_cm: 1,
                        topic: 50,
                        revision: 1,
                        evidence: vec![10],
                    });
                }
            }
            let model = compile(&d).unwrap();
            let mut check = Run::new(1, model.clone());
            simulate_until(&mut check, d.duration).unwrap();
            for entry in check.commits() {
                let t = entry.stamp.tick;
                let slot = if live { t % width } else { t };
                let views = &entry.receipt.sights;
                assert_eq!(views.len(), PEOPLE as usize);
                for (i, sight) in views.iter().enumerate() {
                    assert_eq!(sight.id, PEOPLE * (slot + 1) + 1 + i as u64);
                    assert!(sight.report.is_none());
                }
            }
            model
        });
        let mut times = [[0; 2]; SAMPLES];
        for (i, pair) in times.iter_mut().enumerate() {
            for mode in [i % 2, (i + 1) % 2] {
                let (t, events) = measure(&cases[mode]);
                assert_eq!(events, 0);
                pair[mode] = t;
            }
        }
        println!("{width} scripted {:?}", times.map(|p| p[0]));
        println!("{width} search {:?}", times.map(|p| p[1]));
    }
}

// Compare repeated and shared index construction over one immutable
// prefix. Include index setup and disposal. Check the full explanations
// outside the timed section and never print private data.
fn audits() {
    use osage_scenario::{Audit, Cause, Explanation, explain};
    use std::hint::black_box;

    let model = compile(&population(Activity::Sustained)).unwrap();
    let mut run = Run::new(1, model);
    for cut in [1, 32] {
        simulate_until(&mut run, cut).unwrap();
        for queries in [1, 16] {
            let targets = (1..=queries).map(|actor| Cause::Observation(PEOPLE * cut + actor)).collect::<Vec<_>>();
            let fresh = || targets.iter().map(|&cause| explain(&run, cause).unwrap()).collect::<Vec<_>>();
            let shared = || {
                let audit = Audit::new(&run);
                targets.iter().map(|&cause| audit.explain(cause).unwrap()).collect::<Vec<_>>()
            };
            let expected = fresh();
            let measure = |read: &dyn Fn() -> Vec<Explanation>| {
                let start = Instant::now();
                let result = black_box(read());
                let elapsed = start.elapsed().as_nanos();
                assert_eq!(result, expected);
                elapsed
            };
            let mut times = [[0; 2]; SAMPLES];
            for (i, pair) in times.iter_mut().enumerate() {
                for mode in [i % 2, (i + 1) % 2] {
                    pair[mode] = if mode == 0 { measure(&fresh) } else { measure(&shared) };
                }
            }
            println!("{cut} {queries} fresh {:?}", times.map(|p| p[0]));
            println!("{cut} {queries} shared {:?}", times.map(|p| p[1]));
        }
    }
}

// Same compulsory inputs in one or two 512-person authorities. The
// terminal predicate forces a full traversal irrespective of activity.
// No live writer, fixed observation, setup and result destruction excluded.
fn planning() {
    use osage_scenario::run::{
        feasibility::{self, Choice, Limits},
        strategy,
    };
    use std::hint::black_box;

    for activity in [Activity::Idle, Activity::Staggered, Activity::Sustained] {
        let model = compile(&population(activity)).unwrap();
        let models = [model.clone(), model];
        let end = models[0].duration();
        let horizon = end as usize;
        let choice = |index| if index == 0 { Choice::Input(Frame::default()) } else { Choice::Exhaustive };
        let single = || {
            let start = Instant::now();
            let report = black_box(feasibility::search(
                &models[0],
                Limits { horizon, attempts: horizon },
                |_, _, i| choice(i),
                |_, state, _| state.next_tick() == end,
            ));
            let elapsed = start.elapsed().as_nanos();
            assert_eq!(report.attempts, horizon);
            let feasibility::Verdict::Witness(path) = report.verdict else { panic!() };
            assert_eq!(path.len(), horizon);
            elapsed
        };
        let pair = || {
            let start = Instant::now();
            let report = black_box(
                strategy::search(
                    &models,
                    Limits { horizon, attempts: 2 * horizon },
                    |_, i| choice(i),
                    |_, state, _| ((), state.next_tick() == end),
                )
                .unwrap(),
            );
            let elapsed = start.elapsed().as_nanos();
            assert_eq!(report.attempts, 2 * horizon);
            let strategy::Verdict::Witness(plan) = report.verdict else { panic!() };
            assert_eq!(plan.decisions(), horizon);
            elapsed
        };
        single();
        pair();
        let mut times = [[0; 2]; SAMPLES];
        for (i, sample) in times.iter_mut().enumerate() {
            for mode in [i % 2, (i + 1) % 2] {
                sample[mode] = if mode == 0 { single() } else { pair() };
            }
        }
        println!("{activity:?} {horizon} single {:?}", times.map(|p| p[0]));
        println!("{activity:?} {horizon} pair {:?}", times.map(|p| p[1]));
    }
}

// A synthetic single-tick burst for one reader. Compare paging the
// existing whole output, rebuilding it for each request and resuming
// the receipt. Peak vector capacity excludes the immutable input.
fn batches() {
    use osage_scenario::{Perception, Question, Receipt};
    use std::{hint::black_box, num::NonZeroUsize};

    let mut receipt = Receipt::default();
    for signal in 1..=8192 {
        receipt.questions.push(Question {
            signal,
            asker: signal + 2,
            recipient: 1 + signal % 2,
            topic: signal,
            delivered: 1,
            heard: true,
        });
    }
    let mut expected = Vec::new();
    receipt.append_perceptions(1, &mut expected);
    assert_eq!(expected.len(), 4096);
    for size in [8, 64, 4096] {
        let limit = NonZeroUsize::new(size).unwrap();
        let sample = |mode: usize, check: bool| {
            let start = Instant::now();
            let mut peak = 0;
            let mut count = 0;
            let mut deliver = |items: &[Perception]| {
                if check {
                    assert_eq!(items, &expected[count..count + items.len()]);
                }
                count += black_box(items).len();
            };
            match mode {
                0 => {
                    let mut full = Vec::new();
                    receipt.append_perceptions(1, &mut full);
                    peak = full.capacity();
                    for page in full.chunks(size) {
                        deliver(page);
                    }
                }
                1 => {
                    let mut begin = 0;
                    loop {
                        let mut full = Vec::new();
                        receipt.append_perceptions(1, &mut full);
                        peak = peak.max(full.capacity());
                        let end = (begin + size).min(full.len());
                        deliver(&full[begin..end]);
                        if end == full.len() {
                            break;
                        }
                        begin = end;
                    }
                }
                _ => {
                    let mut offset = None;
                    loop {
                        let mut page = Vec::new();
                        offset = receipt.append_perception_batch(1, offset, limit, &mut page);
                        peak = peak.max(page.capacity());
                        deliver(&page);
                        if offset.is_none() {
                            break;
                        }
                    }
                }
            }
            let ns = start.elapsed().as_nanos();
            assert_eq!(count, expected.len());
            (ns, peak * size_of::<Perception>())
        };
        let capacities = [0, 1, 2].map(|mode| sample(mode, true).1);
        let mut times = [[0; 3]; SAMPLES];
        for (i, row) in times.iter_mut().enumerate() {
            for j in 0..3 {
                let mode = (i + j) % 3;
                row[mode] = sample(mode, false).0;
            }
        }
        for (i, label) in ["full", "rebuild", "resume"].iter().enumerate() {
            println!("{size} {label} {} {:?}", capacities[i], times.map(|row| row[i]));
        }
    }
}

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--batches") {
        return batches();
    }
    if std::env::args().nth(1).as_deref() == Some("--planning") {
        return planning();
    }
    if std::env::args().nth(1).as_deref() == Some("--audit") {
        return audits();
    }
    if std::env::args().nth(1).as_deref() == Some("--attention") {
        return attention();
    }
    let verbose = std::env::args().nth(1).as_deref() == Some("--trace");
    for activity in [Activity::Idle, Activity::Staggered, Activity::Burst, Activity::Sustained] {
        let model = compile(&population(activity)).unwrap();
        if std::env::args().nth(1).as_deref() == Some("--perceptions") {
            readers(model, activity);
            continue;
        }
        if verbose {
            println!("{activity:?}");
            trace(model);
            continue;
        }
        let expected = if activity == Activity::Idle { 0 } else { PEOPLE as usize };
        assert_eq!(measure(&model).1, expected);
        let mut times = [0; SAMPLES];
        for elapsed in &mut times {
            let (nanos, events) = measure(&model);
            assert_eq!(events, expected);
            *elapsed = nanos;
        }
        times.sort_unstable();
        println!(
            "{activity:?} · {PEOPLE} actors, {} ticks, {expected} arrivals · median {} ns · samples {times:?}",
            model.duration(),
            times[SAMPLES / 2]
        );
    }
}
