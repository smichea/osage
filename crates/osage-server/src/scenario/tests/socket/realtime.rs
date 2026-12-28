// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Wall-clock control. The region and client run independently. Only
//! compare their timestamps after the simulated deadline has passed.
use super::*;
use std::time::Instant;

mod street;

#[derive(Resource, Default)]
struct Commits(Vec<Instant>);

fn stamp(host: Res<ScenarioHost>, mut times: ResMut<Commits>) {
    if times.0.len() < host.run().cut() {
        assert_eq!(times.0.len() + 1, host.run().cut());
        times.0.push(Instant::now());
    }
}

struct History {
    cue: Instant,
    admitted: Instant,
    ordered: u64,
    outcome: Status,
}

fn simulate(region: link::RegionEnd, model: Package, street: Option<street::Routes>) -> History {
    let world = Meeting(model.clone());
    // Install the same absolute region deadlines as the configured server.
    let mut app = crate::region::app(region, HZ, Schema::new(&world), world, true, EntityIds::default());
    app.init_resource::<Commits>().add_systems(Update, stamp.after(participate).before(RegionSet::Replicate));
    if let Some(routes) = street {
        street::install(&mut app, routes);
    }
    // Allow headless clients to compile shaders before joining. The
    // scenario itself starts at assignment and keeps its original clock.
    for _ in 0..(HZ * 40) {
        app.update();
        if run(&app).state().next_tick() == model.duration() {
            break;
        }
    }
    let live = run(&app);
    assert_eq!(live.state().next_tick(), model.duration());
    let index = live.commits().position(|c| !c.input.orders.is_empty()).expect("player sent an order");
    let ordered = index as u64;
    let direct = reference(&model, 3, ordered);
    assert_eq!(first_difference(live.commits(), direct.commits()), None);
    street::audit(&app);
    let times = &app.world().resource::<Commits>().0;
    History { cue: times[40], admitted: times[index], ordered, outcome: diagnose(live, 102).unwrap().outcome.status }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "wall-clock comparison of three independently paced WebSocket sessions"]
async fn live_reader_and_region_use_independent_clocks() {
    for schedule in [Schedule::EveryTick, Schedule::Sparse, Schedule::Watch] {
        trial(schedule).await;
    }
}

fn start(street: Option<street::Routes>) -> (String, tokio::task::JoinHandle<History>) {
    let mut draft = appointments::meeting(3, Some(40));
    draft.ticks_per_second = 7;
    draft.objectives.iter_mut().find(|o| o.id == 102).unwrap().end = 112;
    if let Some(routes) = &street {
        routes.populate(&mut draft);
    }
    let model = compile(&draft).unwrap();
    let (gateway, region) = link::in_process();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    listener.set_nonblocking(true).unwrap();
    let config = Config { tick_hz: HZ, absolute_region_deadlines: true, websocket_nodelay: true, ..default() };
    let server = tokio::spawn(crate::gateway::serve(listener, config, gateway));
    let simulation = tokio::task::spawn_blocking(move || simulate(region, model, street));
    let history = tokio::spawn(async move {
        let h = simulation.await.unwrap();
        // Closing the region end terminates the gateway and the client connection.
        let exit = tokio::time::timeout(TIMEOUT, server).await.unwrap().unwrap();
        assert_eq!(exit.unwrap_err().to_string(), "region link closed");
        h
    });
    (url, history)
}

async fn trial(schedule: Schedule) {
    let (url, history) = start(None);
    let tier = if schedule == Schedule::EveryTick { Tier::T4Ultra } else { Tier::T1Minimal };
    let mut client = connect(&url, Role::Player, tier).await;
    let mut reader = Reader::default();
    let mut origin = None;
    let mut reads = 0;
    let (seen, destination) = loop {
        reads += 1;
        let request = if schedule == Schedule::Watch { reader.watch(reads) } else { reader.poll(reads) };
        client.send(Input::ActionRequest(request)).await.unwrap();
        let reply = answer(&mut client, reads).await;
        let view = reader.accept(reads, &reply).unwrap();
        if let [Observation { input: Perceived::Received { content, .. }, .. }] = view.observations.as_slice() {
            break (Instant::now(), content.value);
        }
        assert!(!reader.finished());
        // Drain any backlog immediately. Otherwise pace routine reads from
        // the first client receipt. A watch renews without waiting for a timer.
        if schedule != Schedule::Watch
            && let Some(s) = view.current
        {
            let (start, first) = *origin.get_or_insert_with(|| (tokio::time::Instant::now(), s.tick));
            let next = match schedule {
                Schedule::EveryTick => s.tick + 1,
                Schedule::Sparse => s.tick + 1 + (11 - s.tick % 9) % 9,
                Schedule::Watch => unreachable!(),
            };
            tokio::time::sleep_until(start + Duration::from_secs_f64((next - first) as f64 / 7.0)).await;
        }
    };
    let request = reader.choose(1000, Choice { destination, commitment: None, replace_since: None }).unwrap();
    client.send(Input::ActionRequest(request)).await.unwrap();
    let result = answer(&mut client, 1000).await;
    let confirmed = Instant::now();
    assert_eq!(result.status(), ActionStatus::Ok);
    let h = history.await.unwrap();
    assert!(h.cue <= seen && seen <= h.admitted && h.admitted <= confirmed);
    eprintln!(
        "live {schedule:?} reads={reads} cue_to_read_us={} read_to_admit_us={} admit_to_reply_us={} order_tick={} outcome={:?}",
        (seen - h.cue).as_micros(),
        (h.admitted - seen).as_micros(),
        (confirmed - h.admitted).as_micros(),
        h.ordered,
        h.outcome,
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "four paced sessions, requires the built TypeScript SDK, Node and local headless Chromium"]
async fn browser_controls_during_a_slow_draw() {
    for (mode, tier) in [("main", "T1"), ("fifo", "T1"), ("latest", "T1"), ("latest", "T4")] {
        browser_trial("sdk-ts/test/browser/run.mjs", mode, tier).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "four browser sessions with local Quaternius animation assets and the built TypeScript SDK"]
async fn browser_controls_in_a_walking_crowd() {
    for (mode, tier) in [("joints", "T1"), ("uniform", "T1"), ("compact", "T1"), ("compact", "T4")] {
        browser_trial("client-three/bench/run-walk.mjs", mode, tier).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "four paced WebGL2 sessions using local Quaternius meshes and headless Chromium with SwiftShader"]
async fn browser_controls_with_skinned_surfaces() {
    for (mode, tier) in [("individual", "T1"), ("batch", "T1"), ("individual", "T4"), ("batch", "T4")] {
        browser_trial("client-three/bench/run-walk.mjs", mode, tier).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "paced distant crowd using a local pose sheet in headless Chromium with SwiftShader"]
async fn browser_controls_with_distant_actors() {
    browser_trial("client-three/bench/run-walk.mjs", "impostor", "T1").await;
}

async fn browser_trial(harness: &str, mode: &'static str, tier: &'static str) {
    browser_scene(harness, mode, tier, None).await;
}

async fn browser_scene(harness: &str, mode: &'static str, tier: &'static str, street: Option<street::Routes>) {
    let stop = street.as_ref().map(street::Routes::stop);
    let (url, history) = start(street);
    let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages").join(harness);
    let output = tokio::task::spawn_blocking(move || {
        let mut command = std::process::Command::new("node");
        if stop.is_some() {
            command.env("OSAGE_MOVING_CROWD", "regional");
        }
        command.arg(script).args([&url, mode, tier]).output().unwrap()
    })
    .await
    .unwrap();
    assert!(output.status.success(), "{mode} {tier}: {}", String::from_utf8_lossy(&output.stderr));
    let h = history.await.unwrap();
    eprintln!(
        "browser {mode} {tier} order_tick={} outcome={:?} cue_to_admit_us={} {}",
        h.ordered,
        h.outcome,
        (h.admitted - h.cue).as_micros(),
        String::from_utf8_lossy(&output.stdout).trim(),
    );
    if let Some(expected) = stop {
        street::check(&output.stdout, expected);
    }
    if mode == "main" {
        assert!(h.ordered > 41);
        assert_eq!(h.outcome, Status::Expired);
    } else {
        assert_eq!(h.ordered, 41);
        assert!(matches!(h.outcome, Status::Met { tick: 111, .. }));
    }
}
