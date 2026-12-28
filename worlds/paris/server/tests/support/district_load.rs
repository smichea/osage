// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Q20 local load diagnostic. Connections move between gateways by rejoining.
//! The four region processes and this SDK load generator share one machine.
use super::*;
use osage_sdk::intent;
use serde_json::Value;
use tokio::time::{Instant, sleep_until, timeout_at};

#[path = "district_restart.rs"]
mod restart;

const CLIENTS: usize = 64;
const HZ: usize = 30;
const SECONDS: usize = 23; // Keep connections alive through the final measured release.
const CYCLE: usize = 45;

fn worker(
    root: &Path,
    manifest: &Path,
    descriptor: &[u8],
    index: usize,
    cpus: Option<&str>,
    resident_mode: Option<&str>,
    (nodelay, certify): (bool, bool),
) -> (Region, String, PathBuf) {
    let dir = root.join(format!("region-{index}"));
    fs::create_dir(&dir).unwrap();
    let source = dir.join("source.json");
    fs::write(&source, descriptor).unwrap();
    let log = dir.join("steps.log");
    let mut cmd = visit(manifest);
    if certify {
        cmd.arg("--visit-certified-translations");
    }
    if nodelay {
        cmd.arg("--visit-websocket-nodelay");
    }
    if let Some(mode) = resident_mode {
        let flag = match mode {
            "clock" => "--visit-resident-clock",
            "checkpoints" => "--visit-resident-checkpoints",
            "async" => "--visit-resident-async",
            _ => panic!("OSAGE_Q20_RESIDENTS expects clock, checkpoints or async"),
        };
        cmd.arg("--create-visit-residents").arg(dir.join("residents.json")).arg(flag);
    }
    if let Some(cpus) = cpus {
        let mut pinned = Command::new("taskset");
        pinned.args(["--cpu-list", cpus]).arg(cmd.get_program()).args(cmd.get_args());
        cmd = pinned;
    }
    if let Ok(mode) = std::env::var("OSAGE_Q20_HEAP") {
        assert!(matches!(mode.as_str(), "observe" | "trim" | "adaptive" | "adaptive-empty"));
        cmd.env("OSAGE_REGION_HEAP", mode).env("OSAGE_REGION_TRIM_TICK", "480");
    }
    let mut process = Region(
        cmd.arg("--entity-id-source")
            .arg(source)
            .arg("--visit-door-store")
            .arg(dir.join("door.json"))
            .arg("--region-tick-file")
            .arg(root.join("clock"))
            .args([
                "--entity-id-prefetch",
                "--visit-fixed-walk",
                "--visit-spatial-interest",
                "--trust-dev-issuer",
                "--listen",
                "127.0.0.1:0",
            ])
            .env("NO_COLOR", "1")
            .env("TOKIO_WORKER_THREADS", "2")
            .env("RUST_LOG", "osage_server::gateway=info,osage_server::shared_tick=debug,osage_residents=debug,osage_membership=debug,osage_websocket=debug")
            .stdout(fs::File::create(&log).unwrap())
            .spawn()
            .unwrap(),
    );
    let start = Instant::now();
    loop {
        let text = fs::read_to_string(&log).unwrap();
        if let Some(addr) = text
            .lines()
            .find(|line| line.contains("gateway listening (WebSocket)"))
            .and_then(|line| line.split_whitespace().find_map(|s| s.strip_prefix("address=")))
            .and_then(|s| s.parse::<SocketAddr>().ok())
        {
            assert!(addr.ip().is_loopback() && addr.port() != 0);
            return (process, format!("ws://{addr}"), log);
        }
        assert!(start.elapsed() < Duration::from_secs(15) && process.0.try_wait().unwrap().is_none(), "{text}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

// Separate the player entrance from an 8 by 8 array of D-528 detours.
// Stagger return trips while keeping every worker on identical routes.
fn resident_fixture(root: &Path) -> PathBuf {
    let mut routes = Vec::new();
    for row in 0..8 {
        for col in 0..8 {
            let x = 8. + 7. * f64::from(col);
            let z = 6. + 5. * f64::from(row);
            routes.push(json!({"ends":[[x+2.8,z-1.4],[x+2.8,z]],"collision_radius_m":0.2,"dwell_ticks":[0,300]}));
            routes.push(json!({"ends":[[x,z],[x+5.6,z]],"collision_radius_m":0.2,"dwell_ticks":[0,90+row*8+col]}));
        }
    }
    fixture_with_patrols(root, 136, 96, json!(routes))
}

fn commits(path: &Path) -> Vec<Value> {
    let text = fs::read_to_string(path).unwrap();
    text.lines()
        .filter(|s| s.contains("resident commit"))
        .filter_map(|line| {
            let value =
                |key| line.split_whitespace().find_map(|v| v.strip_prefix(key)).unwrap().parse::<u64>().unwrap();
            let tick = value("tick=");
            (tick > 0).then(|| {
                json!({
                    "tick":tick, "ns":value("duration_ns="), "residents":value("residents="),
                    "active":value("active="), "saved":value("saved="),
                    "corrected":value("corrected="), "anchors":value("anchors=")
                })
            })
        })
        .collect()
}

fn writer_trace(path: &Path) -> Value {
    let text = fs::read_to_string(path).unwrap();
    let mut fences = Vec::new();
    let mut durable = Vec::new();
    for line in text.lines() {
        let value = |key| line.split_whitespace().find_map(|v| v.strip_prefix(key)).unwrap().parse::<u64>().unwrap();
        if line.contains("resident fence") {
            fences.push(json!([value("tick="), value("durable="), value("fence_ns=")]));
        } else if line.contains("resident durable") {
            durable.push(json!([value("tick="), value("completion_ns=")]));
        }
    }
    json!({"fences":fences,"durable":durable})
}

// Arrival relative to the run, tick, server timestamp and root positions.
// Keep the original grouping so the offline player can lose a whole State.
type PackedPose = (u64, u64, [f32; 3]);
type PackedFrame = (u64, u64, u64, Vec<(u64, [f32; 3])>);

#[derive(Default, serde::Serialize)]
struct Player {
    #[serde(skip)]
    identity: Option<String>,
    actors: Vec<u64>,
    hub_entries: Vec<(u64, u64, u64, [f32; 3])>,
    pose_certificates: Vec<bool>,
    warm_frames: Vec<PackedFrame>,
    warm_poses: Vec<Vec<PackedPose>>,
    packed_frames: Vec<PackedFrame>,
    packed_poses: Vec<Vec<PackedPose>>,
    remote_poses: Vec<(u64, u64)>,
    transforms: Vec<(u64, u64)>, // SDK arrival in microseconds, entity
    state: Vec<u64>,
    reliable: Vec<u64>,
    steps: Vec<u64>,
}

impl Player {
    async fn visit(&mut self, url: &str, credential: &str, epoch: Instant, until: usize, lane: usize) {
        let detailed = self.state.len() == SECONDS;
        let mut hello = with_identity(hello("district-load", "1", Role::Player, Tier::T1Minimal), credential);
        hello.capabilities.as_mut().unwrap().state_identity_defaults = true;
        let mut session = connect_websocket(url, hello).await.unwrap();
        let identity = session.welcome().identity.as_ref().unwrap().per_world_id.clone();
        assert_eq!(self.identity.get_or_insert(identity.clone()), &identity);
        let mut world = World::new(session.welcome());
        let motion = world.types().id(types::WALK_STEPS).unwrap();
        let pose = world.types().id(types::WALK_POSE).unwrap();
        let transform = world.types().id(osage_sdk::types::TRANSFORM).unwrap();
        let controller = world.types().id(osage_sdk::types::CONTROLLER).unwrap();
        let mut actor = None;
        let (mut sent, mut applied) = (0u64, 0u64);
        let deadline = epoch + Duration::from_secs(until as u64);
        let mut extent = (f32::INFINITY, f32::NEG_INFINITY);
        while let Ok(message) = timeout_at(deadline, session.next_message_with_size()).await {
            let (message, bytes) = message.expect("unexpected disconnect").unwrap();
            let elapsed = epoch.elapsed();
            let second = elapsed.as_secs() as usize;
            if second >= until {
                break;
            }
            if let Some(server_message::Message::State(state)) = &message.message {
                self.state[second] += bytes as u64;
                if detailed && (190..=359).contains(&state.tick) {
                    let (frames, poses) = if state.tick < 211 {
                        (&mut self.warm_frames, &mut self.warm_poses)
                    } else {
                        (&mut self.packed_frames, &mut self.packed_poses)
                    };
                    let roots = state
                        .values
                        .iter()
                        .filter_map(|change| {
                            let part = change.component.as_ref().filter(|c| c.r#type == transform)?;
                            let p = osage_sdk::components::Transform::decode(part.value.as_slice())
                                .unwrap()
                                .translation
                                .unwrap();
                            Some((change.entity, [p.x, p.y, p.z]))
                        })
                        .collect();
                    poses.push(
                        state
                            .values
                            .iter()
                            .filter_map(|change| {
                                if Some(change.entity) == actor {
                                    return None;
                                }
                                let part = change.component.as_ref().filter(|c| c.r#type == pose)?;
                                let p = proto::WalkPose::decode(part.value.as_slice()).unwrap();
                                self.pose_certificates.push(p.current_translation);
                                Some((change.entity, p.applied, [p.x, p.y, p.z]))
                            })
                            .collect(),
                    );
                    frames.push((elapsed.as_micros() as u64, state.tick, state.server_time_us, roots));
                }
                for change in &state.values {
                    if detailed
                        && Some(change.entity) != actor
                        && change.component.as_ref().is_some_and(|c| c.r#type == transform)
                    {
                        self.transforms.push((elapsed.as_micros() as u64, change.entity));
                    }
                    if detailed
                        && Some(change.entity) != actor
                        && change.component.as_ref().is_some_and(|c| c.r#type == pose)
                    {
                        self.remote_poses.push((elapsed.as_micros() as u64, change.entity));
                    }
                    if Some(change.entity) == actor
                        && let Some(part) = &change.component
                        && part.r#type == pose
                    {
                        let p = proto::WalkPose::decode(part.value.as_slice()).unwrap();
                        assert!(!p.current_translation, "projected anchor acknowledgement");
                        assert!(p.applied >= applied && p.applied <= sent);
                        self.steps[second] += p.applied - applied;
                        applied = p.applied;
                        extent = (extent.0.min(p.x), extent.1.max(p.x));
                    }
                }
            } else {
                self.reliable[second] += bytes as u64;
                if detailed
                    && (lane.is_multiple_of(4) || until == 12)
                    && let Some(server_message::Message::EntityEnter(entry)) = &message.message
                    && entry.components.iter().any(|c| c.r#type == controller)
                    && let Some(part) = entry.components.iter().find(|c| c.r#type == transform)
                {
                    let p =
                        osage_sdk::components::Transform::decode(part.value.as_slice()).unwrap().translation.unwrap();
                    self.hub_entries.push((
                        elapsed.as_micros() as u64,
                        entry.entity,
                        entry.snapshot_tick.expect("hub entry needs a snapshot tick"),
                        [p.x, p.y, p.z],
                    ));
                }
                if actor.is_none() {
                    world.apply(&message);
                    actor = world.controlled_by(&identity);
                    if let Some(id) = actor {
                        self.actors.push(id);
                    }
                }
            }
            if let Some(id) = actor
                && sent - applied <= 12
            {
                let first = sent + 1;
                let count = if sent == 0 { 24 } else { 12 };
                sent += count;
                let steps = (first..=sent)
                    .map(|k| {
                        let right = if ((k - 1 + lane as u64) / 60).is_multiple_of(2) { 0.8 } else { -0.8 };
                        proto::Stroll { right, ..Default::default() }
                    })
                    .collect();
                session.send(intent(sent, id, motion, &proto::WalkSteps { first, steps })).await.unwrap();
            }
        }
        assert!(applied > 0 && extent.1 - extent.0 > 0.3, "missing movement {lane} {applied} {extent:?}");
    }
}

#[derive(Clone, Copy, serde::Serialize)]
struct Step {
    tick: u64,
    begin_us: u64,
    ns: u64,
    members: usize,
    lag: u64,
    membership_ns: u64,
    entries: u64,
    cached: u64,
}

fn trace(path: &Path) -> Vec<Step> {
    let lines = BufReader::new(fs::File::open(path).unwrap()).lines().map(Result::unwrap);
    let mut steps = Vec::new();
    let mut membership = None;
    for line in lines.filter(|s| s.contains("shared region update") || s.contains("spatial membership")) {
        let value = |key| line.split_whitespace().find_map(|v| v.strip_prefix(key)).unwrap().parse::<u64>().unwrap();
        let tick = value("tick=");
        if line.contains("spatial membership") {
            assert!(membership.replace((tick, value("membership_ns="), value("entries="), value("cached="))).is_none());
            continue;
        }
        let (observed, membership_ns, entries, cached) = membership.take().expect("unmeasured membership");
        assert_eq!(tick, observed);
        assert_eq!(tick, steps.len() as u64 + 1);
        steps.push(Step {
            tick,
            begin_us: value("begin_us="),
            ns: value("update_ns="),
            membership_ns,
            entries,
            cached,
            members: value("members=") as usize,
            lag: value("released=").checked_sub(tick).expect("tick exceeds release"),
        });
    }
    steps
}

fn rank(mut data: Vec<u64>, percentile: usize) -> u64 {
    data.sort_unstable();
    data[(data.len() * percentile).div_ceil(100) - 1]
}

fn interval(trace: &[Step], epoch_us: u64, start: usize, end: usize) -> &[Step] {
    let edge = |second: usize| trace.partition_point(|s| s.begin_us < epoch_us + second as u64 * 1_000_000);
    &trace[edge(start)..edge(end)]
}

fn delivery(
    players: &[Player],
    visit: usize,
    start: usize,
    end: usize,
    samples: fn(&Player) -> &[(u64, u64)],
) -> Value {
    let (begin, finish) = (start as u64 * 1_000_000, end as u64 * 1_000_000);
    let mut maxima = Vec::new();
    let mut silent = 0;
    for (i, player) in players.iter().enumerate() {
        let mut peers = std::collections::BTreeMap::new();
        for (j, peer) in players.iter().enumerate() {
            if i != j && (visit == 1 || i % 4 == j % 4) {
                let actor = peer.actors[if j % 4 == 0 { 0 } else { visit }];
                peers.insert(actor, (begin, 0u64, false));
            }
        }
        for &(at, id) in samples(player) {
            if (begin..finish).contains(&at)
                && let Some((last, longest, seen)) = peers.get_mut(&id)
            {
                *longest = (*longest).max(at - *last);
                *last = at;
                *seen = true;
            }
        }
        for (last, longest, seen) in peers.into_values() {
            silent += usize::from(!seen);
            maxima.push(longest.max(finish - last));
        }
    }
    json!({"pairs":maxima.len(), "silent":silent, "worst_us":maxima.iter().max().copied(),
        "p95_max_gap_us":rank(maxima.clone(),95)})
}

fn report(workers: &[Vec<Step>], players: &[Player], epoch_us: u64) -> Value {
    for trace in workers {
        assert!(trace.windows(2).all(|w| w[0].begin_us <= w[1].begin_us));
    }
    let mut phases = Vec::new();
    for (name, start, end, counts, limit) in [
        ("balanced", 2, 6, Some([16; 4]), 25_000_000),
        ("converging", 6, 8, None, 33_300_000),
        ("packed", 8, 12, Some([64, 0, 0, 0]), 33_300_000),
        ("dispersing", 12, 14, None, 33_300_000),
        ("returned", 14, 22, Some([16; 4]), 25_000_000),
    ] {
        let mut regions = Vec::new();
        for (index, trace) in workers.iter().enumerate() {
            let slice = interval(trace, epoch_us, start, end);
            assert!(!slice.is_empty());
            let p99 = rank(slice.iter().map(|s| s.ns).collect(), 99);
            if let Some(expected) = counts {
                assert!(slice.iter().all(|s| s.members == expected[index]), "wrong population {name} worker {index}");
            }
            regions.push(json!({"samples":slice.len(),"p99_us":p99 as f64/1000., "within_step_budget":p99<=limit,
                "max_lag_ticks":slice.iter().map(|s|s.lag).max(),
                "members_min":slice.iter().map(|s|s.members).min(),"members_max":slice.iter().map(|s|s.members).max()}));
        }
        let rates =
            players.iter().map(|p| rank(p.state[start..end].iter().map(|n| n * 8).collect(), 95)).collect::<Vec<_>>();
        let reliable = players.iter().map(|p| rank(p.reliable[start..end].iter().map(|n| n * 8).collect(), 95)).max();
        let minimum = players.iter().map(|p| p.steps[start..end].iter().sum::<u64>()).min().unwrap();
        if counts.is_some() {
            assert!(minimum > 0);
        }
        let positions = counts.map(|_| delivery(players, phases.len() / 2, start, end, |p| &p.transforms));
        let poses = counts.map(|_| delivery(players, phases.len() / 2, start, end, |p| &p.remote_poses));
        phases.push(json!({"delivery":positions,"remote_poses":poses,"phase":name,"start_s":start,"end_s":end,"workers":regions,
            "worst_client_p95_state_bps":rates.iter().max(),"clients_over_128kbps":rates.iter().filter(|n|**n>128000).count(),
            "worst_client_p95_reliable_bps":reliable,"min_applied_steps":minimum}));
    }
    let recovery = (12..22)
        .find(|&at| {
            workers.iter().all(|trace| {
                let slice = interval(trace, epoch_us, at, at + 1);
                slice.len() >= HZ
                    && slice.iter().all(|s| s.members == 16 && s.lag == 0)
                    && rank(slice.iter().map(|s| s.ns).collect(), 99) <= 25_000_000
            })
        })
        .map(|at| at + 1 - 12);
    json!({"phases":phases,"recovery_window_end_s":recovery})
}

fn heap_trace(path: &Path) -> Vec<Value> {
    BufReader::new(fs::File::open(path).unwrap())
        .lines()
        .map(Result::unwrap)
        .filter(|line| line.contains("region heap sample") || line.contains("region heap trim"))
        .map(|line| {
            let value =
                |key| line.split_whitespace().find_map(|s| s.strip_prefix(key)).unwrap().parse::<u64>().unwrap();
            let tick = value("tick=");
            if line.contains("region heap trim") {
                json!({"tick":tick,"trim_ns":value("trim_ns="),"released":value("released_pages=")})
            } else {
                json!({"tick":tick,"allocated":value("allocated="),"free":value("free="),"mapped":value("mapped="),
                       "views":value("views="),"stale":value("stale="),"subscriptions":value("subscriptions=")})
            }
        })
        .collect()
}

// Cumulative execution and runqueue time on the four test workers only.
fn scheduler_sample(pid: u32) -> Value {
    let mut tasks = serde_json::Map::new();
    for entry in fs::read_dir(format!("/proc/{pid}/task")).unwrap() {
        let entry = entry.unwrap();
        let data = match fs::read_to_string(entry.path().join("schedstat")) {
            Ok(data) => data,
            Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
            Err(e) => panic!("worker schedstat: {e}"),
        };
        let mut counters = data.split_whitespace().map(|word| word.parse::<u64>().unwrap());
        tasks.insert(
            entry.file_name().into_string().unwrap(),
            json!([counters.next().unwrap(), counters.next().unwrap()]),
        );
    }
    assert!(tasks.contains_key(&pid.to_string()));
    Value::Object(tasks)
}

// Read only the four child processes. Sampling runs off the release and SDK threads.
fn memory_trace(epoch: Instant, pids: Vec<u32>, seconds: usize, scheduler: bool) -> Value {
    let mut samples = Vec::new();
    for second in 0..seconds - 1 {
        let due = epoch + Duration::from_millis(second as u64 * 1000 + 500);
        std::thread::sleep(due.saturating_duration_since(Instant::now()));
        let mut row = Vec::new();
        for pid in &pids {
            let begin_us = epoch.elapsed().as_micros() as u64;
            let rollup = fs::read_to_string(format!("/proc/{pid}/smaps_rollup")).unwrap();
            let scheduling = scheduler.then(|| {
                let start = epoch.elapsed();
                let tasks = scheduler_sample(*pid);
                json!({"tasks":tasks,"cost_us":(epoch.elapsed()-start).as_micros() as u64})
            });
            let end_us = epoch.elapsed().as_micros() as u64;
            let bytes = |key: &str| {
                let field = rollup.lines().find_map(|line| line.strip_prefix(key)).unwrap();
                field.trim().strip_suffix(" kB").unwrap().parse::<u64>().unwrap() * 1024
            };
            let mut item = json!({
                "begin_us":begin_us, "end_us":end_us, "pid":pid,
                "rss":bytes("Rss:"), "pss":bytes("Pss:"), "anonymous":bytes("Anonymous:"),
            });
            if let Some(sample) = scheduling {
                item["scheduler"] = sample;
            }
            row.push(item);
        }
        samples.push(row);
    }
    json!(samples)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
#[ignore = "four local region processes and 64 active SDK sessions for 22 seconds"]
async fn four_worker_convergence() {
    assert_ne!(std::env::var("OSAGE_Q20_HEAP").as_deref(), Ok("adaptive-empty"), "use four_worker_endurance");
    district_trial(None).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
#[ignore = "continuous local district memory trial, up to two hours"]
async fn four_worker_endurance() {
    let cycles = std::env::var("OSAGE_Q20_CYCLES").unwrap().parse::<usize>().unwrap();
    assert!((2..=160).contains(&cycles));
    assert!(matches!(std::env::var("OSAGE_Q20_HEAP").as_deref(), Ok("adaptive" | "adaptive-empty")));
    for (key, value) in [("MEMORY", "1"), ("CERTIFY", "1"), ("NODELAY", "1"), ("RESIDENTS", "async")] {
        assert_eq!(std::env::var(format!("OSAGE_Q20_{key}")).unwrap(), value);
    }
    assert!(!Path::new(&std::env::var_os("OSAGE_Q20_RECEIPT").unwrap()).exists());
    district_trial(Some(cycles)).await;
}

async fn district_trial(repetitions: Option<usize>) {
    let cycles = repetitions.unwrap_or(1);
    let seconds = repetitions.map_or(SECONDS, |n| n * CYCLE + 1);
    let ticks = (seconds - 1) * HZ;
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let certify = match std::env::var("OSAGE_Q20_CERTIFY").as_deref() {
        Ok("1") => true,
        Ok("0") | Err(std::env::VarError::NotPresent) => false,
        _ => panic!("OSAGE_Q20_CERTIFY expects 0 or 1"),
    };
    let nodelay = match std::env::var("OSAGE_Q20_NODELAY").as_deref() {
        Ok("0") | Err(std::env::VarError::NotPresent) => false,
        Ok("1") => true,
        _ => panic!("OSAGE_Q20_NODELAY expects 0 or 1"),
    };
    let resident_mode = std::env::var("OSAGE_Q20_RESIDENTS").ok();
    let manifest = match (resident_mode.as_deref(), std::env::var_os("OSAGE_Q20_MANIFEST")) {
        (Some(_), Some(_)) => panic!("choose the resident fixture or a visit manifest"),
        (Some(_), None) => resident_fixture(root),
        (None, Some(path)) => PathBuf::from(path),
        (None, None) => fixture_with_grid(root, 32, 32),
    };
    let ledger = root.join("ledger");
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
    let (_authority, source) = start_id_service(&manifest, &ledger, "127.0.0.1:0");
    let clock = root.join("clock");
    fs::write(&clock, "0").unwrap();
    let sets = std::env::var("OSAGE_Q20_CPUSETS").ok();
    let cpus = sets.as_deref().map(|s| s.split(';').collect::<Vec<_>>());
    if let Some(list) = &cpus {
        assert_eq!(list.len(), 4);
    }
    let descriptor = serde_json::to_vec(&source).unwrap();
    let workers = (0..4)
        .map(|i| {
            worker(
                root,
                &manifest,
                &descriptor,
                i,
                cpus.as_ref().map(|v| v[i]),
                resident_mode.as_deref(),
                (nodelay, certify),
            )
        })
        .collect::<Vec<_>>();
    let issue = |i| {
        TestIssuer::insecure_dev()
            .issue("osage-paris", &format!("district-{i}"), Level::A1, Duration::from_secs(180))
            .unwrap()
    };
    let credentials = (0..CLIENTS).map(issue).collect::<Vec<_>>();
    let epoch = Instant::now() + Duration::from_millis(200);
    let epoch_us = (std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap()
        + epoch.duration_since(Instant::now()))
    .as_micros() as u64;
    let scheduler = match std::env::var("OSAGE_Q20_SCHEDSTAT").as_deref() {
        Ok("1") => {
            assert!(repetitions.is_some(), "scheduler sampling needs four_worker_endurance");
            true
        }
        Ok("0") | Err(std::env::VarError::NotPresent) => false,
        _ => panic!("OSAGE_Q20_SCHEDSTAT expects 0 or 1"),
    };
    let memory = match std::env::var("OSAGE_Q20_MEMORY").as_deref() {
        Ok("1") => {
            assert!(Path::new("/proc/self/smaps_rollup").is_file(), "worker sampling needs Linux procfs");
            let pids = workers.iter().map(|(region, _, _)| region.0.id()).collect();
            Some(std::thread::spawn(move || memory_trace(epoch, pids, seconds, scheduler)))
        }
        Ok("0") | Err(std::env::VarError::NotPresent) => None,
        _ => panic!("OSAGE_Q20_MEMORY expects 0 or 1"),
    };
    let mut tasks = Vec::new();
    for (index, mut credential) in credentials.into_iter().enumerate() {
        let home = workers[index % 4].1.clone();
        let hub = workers[0].1.clone();
        tasks.push(tokio::spawn(async move {
            sleep_until(epoch).await;
            let mut player = Player {
                state: vec![0; seconds],
                reliable: vec![0; seconds],
                steps: vec![0; seconds],
                ..Default::default()
            };
            if home != hub {
                for cycle in 0..cycles {
                    // Renew before the next admission, preserving the per-world identity.
                    if cycle > 0 && cycle.is_multiple_of(3) {
                        credential = issue(index);
                    }
                    player.visit(&home, &credential, epoch, cycle * CYCLE + 6, index).await;
                    player.visit(&hub, &credential, epoch, cycle * CYCLE + 12, index).await;
                }
            }
            player.visit(&home, &credential, epoch, seconds, index).await;
            player
        }));
    }
    let staged = root.join("next");
    for tick in 1..=ticks {
        sleep_until(epoch + Duration::from_secs_f64(tick as f64 / HZ as f64)).await;
        fs::write(&staged, tick.to_string()).unwrap();
        fs::rename(&staged, &clock).unwrap();
    }
    let mut players = Vec::new();
    for task in tasks {
        players.push(task.await.unwrap());
    }
    assert_eq!(players.iter().map(|p| p.identity.as_ref().unwrap()).collect::<BTreeSet<_>>().len(), CLIENTS);
    assert_eq!(players.iter().flat_map(|p| p.actors.iter()).collect::<BTreeSet<_>>().len(), CLIENTS + 96 * cycles);
    let mut traces = Vec::new();
    for (_, _, path) in &workers {
        let steps = timeout(Duration::from_secs(5), async {
            loop {
                let data = trace(path);
                if data.len() == ticks {
                    break data;
                }
                sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .expect("missing worker trace");
        traces.push(steps);
    }
    if repetitions.is_some() {
        let heap: Vec<_> = workers.iter().map(|(_, _, path)| heap_trace(path)).collect();
        let memory = memory.unwrap().join().unwrap();
        let path = std::env::var_os("OSAGE_Q20_RECEIPT").unwrap();
        let mut file = io::BufWriter::new(fs::File::create_new(path).unwrap());
        // Stream the large arrays without constructing a JSON tree of every update.
        let mut header = json!({"format":"osage.district-endurance/1","cycles":cycles,"epoch_us":epoch_us,
            "release":!cfg!(debug_assertions),"manifest":digest_hex(&fs::read(&manifest).unwrap()),
            "heap_mode":std::env::var("OSAGE_Q20_HEAP").unwrap(),
            "glibc_tunables":std::env::var("GLIBC_TUNABLES").ok()});
        if scheduler {
            header["scheduler"] = json!("schedstat/1");
        }
        serde_json::to_writer(&mut file, &(&header, &players, &memory, &heap, &traces)).unwrap();
        file.flush().unwrap();
        return;
    }
    let mut receipt = report(&traces, &players, epoch_us);
    receipt["manifest"] = json!(digest_hex(&fs::read(&manifest).unwrap()));
    receipt["cpu_sets"] = json!(cpus);
    if let Some(thread) = memory {
        receipt["worker_memory"] = thread.join().unwrap();
    }
    if let Ok(mode) = std::env::var("OSAGE_Q20_HEAP") {
        let heap: Vec<_> = workers.iter().map(|(_, _, path)| heap_trace(path)).collect();
        assert!(
            heap.iter().all(|samples| samples.iter().filter(|s| s.get("allocated").is_some()).count() == 22),
            "expected region-heap-probe on GNU/Linux"
        );
        receipt["heap_mode"] = json!(mode);
        receipt["worker_heap"] = json!(heap);
    }
    let sockets: Vec<Vec<bool>> = workers
        .iter()
        .map(|(_, _, path)| {
            fs::read_to_string(path)
                .unwrap()
                .lines()
                .filter(|s| s.contains("accepted WebSocket socket"))
                .map(|s| s.split_whitespace().find_map(|v| v.strip_prefix("nodelay=")).unwrap().parse().unwrap())
                .collect()
        })
        .collect();
    for (observed, count) in sockets.iter().zip([64, 32, 32, 32]) {
        assert_eq!(observed.as_slice(), vec![nodelay; count]);
    }
    receipt["certified_translations"] = json!(certify);
    receipt["websocket_nodelay"] = json!(nodelay);
    receipt["accepted_sockets"] = json!(sockets);
    receipt["membership_timing"] = json!(true);
    receipt["hub_entries"] = json!(true);
    receipt["warm_history"] = json!(true);
    receipt["packed_poses"] = json!(true);
    receipt["state_identity_defaults"] = json!(true);
    receipt["clients"] = json!(CLIENTS);
    if let Some(mode) = resident_mode {
        let records = workers.iter().map(|(_, _, path)| commits(path)).collect::<Vec<_>>();
        assert!(records.iter().all(|worker| !worker.is_empty()), "missing resident commit trace");
        if mode == "async" {
            receipt["resident_writers"] =
                json!(workers.iter().map(|(_, _, path)| writer_trace(path)).collect::<Vec<_>>());
        }
        receipt["resident_mode"] = json!(mode);
        receipt["resident_commits"] = json!(records);
    }
    receipt["profile"] = json!(if cfg!(debug_assertions) { "debug" } else { "release" });
    if let Some(path) = std::env::var_os("OSAGE_Q20_RECEIPT") {
        let mut file = io::BufWriter::new(fs::File::create_new(path).unwrap());
        serde_json::to_writer(
            &mut file,
            &json!({
                "version":3,"epoch_us":epoch_us,"report":receipt,"workers":traces,"players":players,
            }),
        )
        .unwrap();
        file.flush().unwrap();
    }
    println!("district_load {receipt}");
}

#[tokio::test]
async fn identity_defaults_are_per_reader_and_expand_before_sdk_delivery() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let ledger = root.join("ledger");
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
    let (_region, url) = start(&fixture(root), &ledger, &root.join("door.json"), &["--visit-spatial-interest"]);
    let read = async |compact| {
        let mut offer = hello("state-defaults", "1", Role::Player, Tier::T1Minimal);
        offer.capabilities.as_mut().unwrap().state_identity_defaults = compact;
        let mut session = connect_websocket(&url, offer).await.unwrap();
        let kind = World::new(session.welcome()).types().id(osage_sdk::types::TRANSFORM).unwrap();
        loop {
            let mut original = None;
            let (packet, size) = session
                .next_message_observed(|message, _| {
                    if let Some(server_message::Message::State(state)) = &message.message {
                        original = state
                            .values
                            .iter()
                            .filter_map(|v| v.component.as_ref())
                            .find(|c| c.r#type == kind)
                            .map(|c| c.value.clone());
                    }
                })
                .await
                .unwrap()
                .unwrap();
            let Some(bytes) = original else { continue };
            let raw = osage_sdk::components::Transform::decode(bytes.as_slice()).unwrap();
            assert_eq!(raw.scale.is_none(), compact);
            assert_eq!(packet.encoded_len() > size, compact);
            let Some(server_message::Message::State(state)) = packet.message else { unreachable!() };
            let value = state.values.into_iter().filter_map(|v| v.component).find(|c| c.r#type == kind).unwrap();
            let pose = osage_sdk::components::Transform::decode(value.value.as_slice()).unwrap();
            assert_eq!(pose.translation, raw.translation);
            assert!(pose.rotation.is_some());
            assert_eq!(pose.scale, Some(osage_sdk::math::Vec3 { x: 1., y: 1., z: 1. }));
            break;
        }
    };
    timeout(Duration::from_secs(8), async { tokio::join!(read(false), read(true)) }).await.unwrap();
}
