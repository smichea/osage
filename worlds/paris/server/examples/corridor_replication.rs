// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Player and observer SDK sessions on a populated Grenelle visit. Driven by check-replication.py.
#[path = "support/observer_wire.rs"]
mod observer_wire;
#[path = "support/passer_poses.rs"]
mod passer_poses;
#[path = "support/tick_profile.rs"]
mod tick_profile;
#[expect(dead_code, reason = "this example uses the visit loader without activating mutable furniture")]
#[path = "../src/visit.rs"]
mod visit;

use anyhow::{Context, Result, ensure};
use osage_sdk::{
    Session, World, WorldEvent, connect_websocket, connect_webtransport, discover, hello, intent,
    v0::{ClientMessage, Role, Tier, client_message, server_message},
};
use osage_server::{
    Config,
    world::{
        Replicated, SpatialInterest, TypeSpec, WorldModule,
        bevy::prelude::{App, First, Last, Plugin, Query, Res, With},
    },
};
use osage_world_paris::{
    FixedParisWalk, ParisWorld, SpatialParis, TICK_HZ, WalkTick, Walkers, door::DoorStore, proto, types,
};
use prost::Message;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    path::Path,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::time::{sleep, sleep_until};

struct TickSample {
    end: Instant,
    elapsed_us: u64,
    entities: usize,
    cpu: tick_profile::Cpu,
    walk: Option<WalkTick>,
}

#[derive(Clone, Default)]
struct Samples(Arc<Mutex<Vec<TickSample>>>);

struct Measured<W> {
    world: W,
    samples: Samples,
    globals: observer_wire::Globals,
    manifest: [u8; 32],
    trace: Option<passer_poses::Trace>,
}

impl<W: WorldModule> Plugin for Measured<W> {
    fn build(&self, app: &mut App) {
        self.world.build(app);
        if let Some(trace) = &self.trace {
            trace.install(app);
        }
        if self.world.spatial_interest().is_some() {
            self.globals.install(app, self.manifest);
        }
        use osage_server::world::bevy::ecs::system::NonSendMarker;
        let start = Arc::new(Mutex::new(tick_profile::Timer::new()));
        let before = start.clone();
        let samples = self.samples.clone();
        app.add_systems(First, move |_: NonSendMarker| before.lock().unwrap().begin().expect("begin region tick"));
        app.add_systems(
            Last,
            move |_: NonSendMarker, population: Query<(), With<Replicated>>, walk: Option<Res<WalkTick>>| {
                let (end, elapsed_us, cpu) = start.lock().unwrap().end().expect("end region tick");
                samples.0.lock().unwrap().push(TickSample {
                    end,
                    elapsed_us,
                    entities: population.iter().count(),
                    walk: walk.map(|w| *w),
                    cpu,
                });
            },
        );
    }
}

impl<W: WorldModule> WorldModule for Measured<W> {
    fn actions(&self) -> &'static [&'static str] {
        self.world.actions()
    }
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.world.spatial_interest()
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        self.world.component_types()
    }
    fn descriptors(&self) -> Vec<u8> {
        self.world.descriptors()
    }
}

fn start<W: WorldModule>(
    world: W,
    samples: Samples,
    globals: observer_wire::Globals,
    manifest: [u8; 32],
    trace: Option<passer_poses::Trace>,
) {
    std::thread::Builder::new()
        .name("corridor-region".into())
        .spawn(move || {
            tick_profile::pin_server().expect("region affinity");
            let config = Config {
                tick_hz: TICK_HZ,
                world_name: "osage-paris".into(),
                absolute_region_deadlines: std::env::var_os("OSAGE_CORRIDOR_ABSOLUTE_DEADLINES").is_some(),
                ..Default::default()
            };
            let world = Measured { world, samples, globals, manifest, trace };
            if fixed_walk() {
                osage_server::cli::run_with(FixedParisWalk(world), config, [])
            } else {
                osage_server::cli::run_with(world, config, [])
            }
            .expect("gateway and region");
        })
        .expect("region thread");
}

fn fixed_walk() -> bool {
    std::env::var_os("OSAGE_CORRIDOR_FIXED_WALK").is_some()
}

fn measured_walk(ticks: &[&TickSample], players: usize, movement: bool) -> Result<Option<Value>> {
    if !fixed_walk() {
        return Ok(None);
    }
    let mut total = WalkTick::default();
    for tick in ticks {
        let step = tick.walk.context("fixed walk did not run")?;
        ensure!(
            step.substeps == 2 && (step.simulated_seconds - 1. / f64::from(TICK_HZ)).abs() < 1e-8,
            "wrong number or duration of physical substeps"
        );
        ensure!(step.player_steps == 2 * players && step.passer_steps == 2 * 32, "missing walker substep");
        total.substeps += step.substeps;
        total.player_steps += step.player_steps;
        total.passer_steps += step.passer_steps;
        total.simulated_seconds += step.simulated_seconds;
        total.player_distance_m += step.player_distance_m;
        total.passer_distance_m += step.passer_distance_m;
    }
    ensure!(total.passer_distance_m > 0. && (!movement || total.player_distance_m > 0.), "missing motion");
    Ok(Some(json!({"model":"height-grid kinematics and crowd avoidance","step_hz":2*TICK_HZ,
        "substeps":total.substeps,"simulated_seconds":total.simulated_seconds,
        "player_steps":total.player_steps,"passer_steps":total.passer_steps,
        "player_distance_m":total.player_distance_m,"passer_distance_m":total.passer_distance_m})))
}

fn position(world: &World, entity: Option<u64>) -> Option<[f32; 2]> {
    let at = world.get::<osage_sdk::components::Transform>(entity?, osage_sdk::types::TRANSFORM)?.translation?;
    Some([at.x, at.z])
}

#[derive(Default)]
struct Passer {
    since: Option<Instant>,
    visible: Duration,
    last_tick: Option<u64>,
    updates: u64,
}

impl Passer {
    fn leave(&mut self, at: Instant) {
        if let Some(since) = self.since.take() {
            self.visible += at.saturating_duration_since(since);
        }
    }
}

fn is_passer(world: &World, entity: u64) -> bool {
    world.get::<proto::Walker>(entity, types::WALKER).is_some_and(|walker| walker.passer_by)
}

fn cadence(passers: BTreeMap<u64, Passer>, end: Instant) -> Value {
    let mut rows = Vec::new();
    let mut updates = 0u64;
    let mut seconds = 0.;
    for (entity, mut passer) in passers {
        passer.leave(end);
        let visible = passer.visible.as_secs_f64();
        seconds += visible;
        updates += passer.updates;
        rows.push(json!({"entity":entity,"visible_s":visible,"updates":passer.updates}));
    }
    json!({"passer_seconds":seconds,"applied_transforms":updates,"per_visible_passer_hz":
        (seconds>0.).then(||updates as f64/seconds), "passers":rows})
}

async fn session_run(
    session: Session,
    role: Role,
    start: Instant,
    phase: Duration,
    route: &[[f32; 2]],
    globals: Option<observer_wire::Globals>,
    trace: Option<passer_poses::Trace>,
) -> Result<Value> {
    let mut audit = globals.map(|globals| (globals, observer_wire::Audit::default()));
    let (welcome, mut tx, mut rx) = session.split();
    let who = &welcome.identity.as_ref().context("identity")?.per_world_id;
    let mut world = World::new(&welcome);
    let stroll = world.types().id(types::STROLL).context("stroll type")?;
    let mut sequence = 0;
    let mut target = 1;
    let mut rows = vec![];
    let mut controlled = None;
    let mut now = tokio::time::interval(Duration::from_millis(100));
    now.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    for (name, end) in [("warmup", start), ("plateau", start + phase), ("movement", start + phase * 2)] {
        let mut bytes_down = 0;
        let mut bytes_up = 0;
        let mut enters = 0;
        let mut leaves = 0;
        let mut states = 0;
        let mut volatile_windows = vec![0usize; phase.as_secs() as usize];
        let mut control_bytes = 0;
        let phase_begin = end - phase;
        let mut passers: BTreeMap<_, _> = world
            .entities()
            .filter(|&id| is_passer(&world, id))
            .map(|id| (id, Passer { since: Some(phase_begin), ..Default::default() }))
            .collect();
        let mut min_entities = world.entities().count();
        let mut max_entities = min_entities;
        let datagrams = rx.datagrams();
        let origin = position(&world, controlled);
        let deadline = sleep_until(end.into());
        tokio::pin!(deadline);
        loop {
            tokio::select! {
                biased;
                _ = &mut deadline => break,
                _ = now.tick(), if name == "movement" && role == Role::Player => {
                    let entity = controlled.context("missing controlled walker")?;
                    let [x,z] = position(&world,Some(entity)).context("walker position")?;
                    let [mut dx,mut dz] = [route[target][0]-x, route[target][1]-z];
                    if dx.hypot(dz) < 1.0 && target + 1 < route.len() {
                        target += 1;
                        [dx,dz]=[route[target][0]-x, route[target][1]-z];
                    }
                    sequence += 1;
                    let command = proto::Stroll { forward: 1., heading: (-dx).atan2(-dz), run: true, ..Default::default() };
                    let action = intent(sequence, entity, stroll, &command);
                    bytes_up+=ClientMessage {message:Some(action.clone())}.encoded_len();
                    tx.send(action).await?;
                }
                frame = rx.next_message() => {
                    let frame=frame.context("session closed")??;
                    if let Some((_, audit)) = &mut audit {audit.receive(&frame);}
                    let size = frame.encoded_len();
                    bytes_down += size;
                    if matches!(frame.message, Some(server_message::Message::State(_))) {
                        let second = Instant::now().saturating_duration_since(phase_begin).as_secs() as usize;
                        if let Some(window) = volatile_windows.get_mut(second) { *window += size; }
                    } else {
                        control_bytes += size;
                    }
                    match frame.message {
                        Some(server_message::Message::EntityEnter(_)) => enters+=1,
                        Some(server_message::Message::EntityLeave(_)) => leaves+=1,
                        Some(server_message::Message::State(_)) => states+=1,
                        Some(server_message::Message::Goodbye(ref e))=>anyhow::bail!("gateway closed {e:?}"),
                        _=>{}
                    }
                    let at = Instant::now().min(end);
                    let tick = match &frame.message {
                        Some(server_message::Message::State(state)) => Some(state.tick),
                        _ => None,
                    };
                    let events = world.apply(&frame);
                    if let Some(trace) = &trace {trace.received(name, &frame, &events, &world);}
                    for event in events {
                        match event {
                            WorldEvent::Entered(id) if is_passer(&world, id) => {
                                passers.entry(id).or_default().since.get_or_insert(at);
                            }
                            WorldEvent::Left(id) => {
                                if let Some(passer) = passers.get_mut(&id) { passer.leave(at); }
                            }
                            WorldEvent::Changed { entity, type_name } if type_name == osage_sdk::types::TRANSFORM => {
                                if let (Some(passer), Some(tick)) = (passers.get_mut(&entity), tick)
                                    && passer.since.is_some() && passer.last_tick != Some(tick) {
                                    passer.updates += 1;
                                    passer.last_tick = Some(tick);
                                }
                            }
                            _ => {}
                        }
                    }
                    min_entities=min_entities.min(world.entities().count());
                    max_entities=max_entities.max(world.entities().count());
                    if controlled.is_none() && role==Role::Player {
                        controlled=world.controlled_by(who);
                    }
                }
            }
        }
        if name == "warmup" {
            ensure!(controlled.is_some() == (role == Role::Player) && world.entities().count() >= 2, "unready peer");
            continue;
        }
        let at = position(&world, controlled);
        let displacement = origin.zip(at).map(|(a, b)| (a[0] - b[0]).hypot(a[1] - b[1]));
        if name == "movement" && role == Role::Player {
            ensure!(
                displacement.unwrap_or(0.) > phase.as_secs_f32().min(3.),
                "walker did not move: {origin:?} -> {at:?}"
            );
        }
        let mut ranked = volatile_windows.clone();
        ranked.sort_unstable();
        let volatile_p95 = ranked[(95 * ranked.len()).div_ceil(100) - 1];
        rows.push(json!({"phase":name,"down_bytes":bytes_down,"up_bytes":bytes_up,"cadence":cadence(passers,end),
            "state_bytes_by_second":volatile_windows,"state_p95_Bps":volatile_p95,"control_bytes":control_bytes,
            "down_Bps":bytes_down as f64/phase.as_secs_f64(),"up_Bps":bytes_up as f64/phase.as_secs_f64(),
            "min_entities":min_entities,"max_entities":max_entities,"end_entities":world.entities().count(),
            "passers_at_end":world.entities().filter(|&e|world.get::<proto::Walker>(e,types::WALKER).is_some_and(|w|w.passer_by)).count(),
            "enters":enters,"leaves":leaves,"states":states,"datagrams":rx.datagrams()-datagrams,
            "from_xz":origin,"to_xz":at,"displacement_m":displacement, "last_waypoint_reached":controlled.map(|_| target-1)}));
    }
    tx.send(client_message::Message::Goodbye(Default::default())).await?;
    let drain = Duration::from_millis(400);
    let wire = if let Some((globals, mut audit)) = audit {
        let _ = tokio::time::timeout(drain, async {
            while let Some(Ok(frame)) = rx.next_message().await {
                audit.receive(&frame);
            }
        })
        .await;
        Some(audit.report(&globals)?)
    } else {
        sleep(drain).await;
        None
    };
    Ok(
        json!({"session":welcome.session_id,"role":format!("{role:?}"),"controlled_entity":controlled,"observer_wire":wire,"phases":rows}),
    )
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    ensure!((5..=6).contains(&args.len()), "MANIFEST ROUTE_XZ_JSON public|spatial ws|wt SECONDS [PLAYERS]");
    ensure!(
        std::env::var_os("OSAGE_CORRIDOR_ABSOLUTE_DEADLINES").is_none() || fixed_walk(),
        "absolute deadlines require OSAGE_CORRIDOR_FIXED_WALK"
    );
    let players: usize = args.get(5).map(|s| s.parse()).transpose()?.unwrap_or(2);
    ensure!(players > 0, "at least one player is required");
    let scope = args[2].as_str();
    let transport = args[3].as_str();
    ensure!(["public", "spatial"].contains(&scope) && ["ws", "wt"].contains(&transport), "invalid policy or transport");
    let phase = Duration::from_secs(args[4].parse()?);
    ensure!(phase >= Duration::from_secs(2), "phase too short");
    let route: Vec<[f32; 2]> = serde_json::from_slice(&std::fs::read(&args[1])?)?;
    ensure!(route.len() >= 2, "route endpoints");
    let visit = visit::load(Path::new(&args[0]))?;
    let dir = tempfile::tempdir()?;
    let world = ParisWorld {
        walk: Arc::new(visit.walk),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 0.,
        door: Some(DoorStore::open(dir.path().join("door.json"))?.at_hinge(visit.hinge)),
        manifest_sha256: Some(visit.digest),
    };
    let trace_path = std::env::var_os("OSAGE_PASSER_TRACE");
    let trace = trace_path.as_ref().map(|_| passer_poses::Trace::default());
    let samples = Samples::default();
    let globals = observer_wire::Globals::default();
    if scope == "spatial" {
        start(SpatialParis(world), samples.clone(), globals.clone(), visit.digest, trace.clone());
    } else {
        start(world, samples.clone(), globals.clone(), visit.digest, trace.clone());
    }
    let url = "ws://127.0.0.1:7878";
    let endpoint = tokio::time::timeout(Duration::from_secs(60), async {
        loop {
            if let Ok(Some(e)) = discover(url).await {
                break e;
            }
            sleep(Duration::from_millis(100)).await;
        }
    })
    .await?;
    let state_identity_defaults = std::env::var_os("OSAGE_CORRIDOR_IDENTITY_DEFAULTS").is_some();
    let connect = |role| {
        let endpoint = &endpoint;
        async move {
            let mut h = hello("corridor", "1", role, Tier::T0Headless);
            h.capabilities.as_mut().unwrap().state_identity_defaults = state_identity_defaults;
            if transport == "ws" { connect_websocket(url, h).await } else { connect_webtransport(endpoint, h).await }
        }
    };
    let mut peers = Vec::new();
    for role in std::iter::repeat_n(Role::Player, players).chain([Role::Observer]) {
        peers.push((connect(role).await?, role));
    }
    if let Some(ready) = std::env::var_os("OSAGE_CORRIDOR_AUDIT_READY") {
        std::fs::write(ready, b"ready")?;
    }
    let start = Instant::now() + Duration::from_secs(3);
    let route = Arc::new(route);
    let mut readers = tokio::task::JoinSet::new();
    for (index, (peer, role)) in peers.into_iter().enumerate() {
        let poses = if index == 0 { trace.clone() } else { None };
        let route = Arc::clone(&route);
        let observed = (scope == "spatial" && role == Role::Observer).then(|| globals.clone());
        readers.spawn(async move { session_run(peer, role, start, phase, &route, observed, poses).await });
    }
    let mut sessions = Vec::new();
    while let Some(result) = readers.join_next().await {
        sessions.push(result??);
    }
    if let (Some(trace), Some(path)) = (trace, trace_path) {
        trace.write(path.into())?;
    }
    sessions.sort_by_key(|s| s["session"].as_u64());
    let samples = samples.0.lock().unwrap();
    let mut timing = vec![];
    for (i, name) in ["plateau", "movement"].iter().enumerate() {
        let begin = start + phase * i as u32;
        let measured: Vec<_> = samples.iter().filter(|tick| tick.end >= begin && tick.end < begin + phase).collect();
        ensure!(!measured.is_empty(), "no region ticks");
        let mut micros: Vec<_> = measured.iter().map(|tick| tick.elapsed_us).collect();
        micros.sort_unstable();
        let pct = |p: usize| micros[(p * micros.len()).div_ceil(100) - 1];
        let population = measured.iter().map(|tick| tick.entities).collect::<std::collections::BTreeSet<_>>();
        ensure!(population.iter().copied().eq([32 + 2 + players]), "wrong replicated population: {population:?}");
        timing.push(json!({"phase":name,"ticks":micros.len(),"scheduler":tick_profile::summarise(&measured,phase.as_secs_f64()),"p50_us":pct(50),"p95_us":pct(95),"p99_us":pct(99),
          "max_us":micros.last(),"walk_physics":measured_walk(&measured,players,i==1)?,"replicated_entities":population}));
    }
    println!(
        "CORRIDOR {}",
        json!({"policy":scope,"transport":transport,"phase_s":phase.as_secs(),"timing":timing,"players":players,"sessions":sessions,
               "state_identity_defaults":state_identity_defaults,
               "absolute_region_deadlines":std::env::var_os("OSAGE_CORRIDOR_ABSOLUTE_DEADLINES").is_some()})
    );
    Ok(())
}
