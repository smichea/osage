// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Sample each completed physical step locally, fence its provenance, then publish the pair's durable result.
use super::{Assignment, ContactStore, ContactView};
use crate::{
    Grid, Striding, WalkTick,
    checkpoint::{AfterWalk, BeforeWalk, WalkerProxy},
    handoff::{WalkerAdmission, WalkerCoordinator},
    proto, types,
};
use bevy::prelude::*;
use osage_world_module_api::{Discrete, EntityIds, Left, Owner, RegionSet, Replicated, Schema, Tick};
use std::{
    io,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
        mpsc::{self, RecvTimeoutError, SyncSender},
    },
    thread,
    time::{Duration, Instant},
};

const CHECK: Duration = Duration::from_millis(4);
const RENDEZVOUS: Duration = Duration::from_millis(180);

/// A slow participant can seal evidence after the solver's ECS tick has already returned.
/// Continue that same solve even while the operator clock is paused.
#[derive(Resource)]
struct Solver {
    horizon: Arc<AtomicU64>,
    wake: Option<SyncSender<()>>,
    error: Arc<Mutex<Option<String>>>,
    worker: Option<thread::JoinHandle<()>>,
}
impl Solver {
    fn new(store: ContactStore) -> Self {
        let horizon = Arc::new(AtomicU64::new(0));
        let wanted = horizon.clone();
        let error = Arc::new(Mutex::new(None));
        let failure = error.clone();
        let (wake, queue) = mpsc::sync_channel(1);
        let worker = thread::Builder::new()
            .name("paris-contact-solver".into())
            .spawn(move || {
                while queue.recv().is_ok() {
                    let mut retry = CHECK;
                    loop {
                        match store.resolve(wanted.load(Ordering::Acquire)) {
                            Ok(()) => break,
                            Err(err) if err.kind() == io::ErrorKind::PermissionDenied => break,
                            Err(err) if err.kind() == io::ErrorKind::WouldBlock => {
                                if queue.recv_timeout(retry) == Err(RecvTimeoutError::Disconnected) {
                                    return;
                                }
                                retry = (2 * retry).min(Duration::from_millis(32));
                            }
                            Err(err) => {
                                *failure.lock().expect("contact solver error") = Some(err.to_string());
                                return;
                            }
                        }
                    }
                }
            })
            .expect("start contact solver");
        Self { horizon, wake: Some(wake), error, worker: Some(worker) }
    }
    fn request(&self, tick: u64) {
        self.horizon.fetch_max(tick, Ordering::Release);
        let _ = self.wake.as_ref().unwrap().try_send(());
    }
    fn healthy(&self) {
        if let Some(err) = &*self.error.lock().expect("contact solver error") {
            panic!("contact solver failed: {err}");
        }
    }
}
impl Drop for Solver {
    fn drop(&mut self) {
        self.wake.take();
        if let Some(worker) = self.worker.take() {
            let _ = worker.join();
        }
    }
}

#[derive(Clone, Copy)]
struct Body {
    feet: [f32; 3],
    velocity: [f32; 3],
    radius: f32,
}
#[derive(Resource, Default)]
struct Frame {
    assignment: Option<Assignment>,
    slots: [[Option<Result<Body, &'static str>>; 2]; 2],
    departed: Vec<u64>,
}

pub(crate) fn install(app: &mut App, store: ContactStore) {
    app.insert_resource(Solver::new(store.clone()))
        .insert_resource(store)
        .init_resource::<Frame>()
        .add_systems(Startup, startup.after(crate::passers::spawn).after(WalkerAdmission))
        .add_systems(Update, begin.in_set(BeforeWalk))
        .add_systems(Update, finish.after(AfterWalk).in_set(RegionSet::World));
    WalkTick::after_substep(app, sample);
}

fn startup(world: &mut World) {
    assert!(world.contains_resource::<WalkTick>(), "contact region requires fixed walking");
    let tick = world.resource::<Tick>().0;
    let store = world.resource::<ContactStore>();
    if let Some(walker) = world.get_resource::<WalkerCoordinator>()
        && let Some(pair) = store.assignment(tick).expect("contact pair on restart")
    {
        for actor in pair.actors {
            // A peer may have finished a transfer while this contact region was down.
            // Establish its authority before sealing holes for the slots actually lost.
            if let Err(err) = store.certify(walker, actor, tick)
                && err.kind() != io::ErrorKind::NotFound
            {
                panic!("certifying contact actor on restart: {err}");
            }
        }
    }
    store.resume(tick).expect("resume contact observations");
    let pair = store.assignment(tick).expect("read contact pair");
    publish(world, tick, pair.as_ref());
}

fn begin(tick: Res<Tick>, store: Res<ContactStore>, mut frame: ResMut<Frame>, mut left: MessageReader<Left>) {
    frame.assignment = store.assignment(tick.0).expect("read contact assignment");
    frame.slots = [[None; 2]; 2];
    frame.departed.clear();
    frame.departed.extend(left.read().map(|event| event.session));
}

type SampleWalker<'w> = (&'w Replicated, &'w Transform, &'w Striding, Option<&'w WalkerProxy>, Option<&'w Owner>);

fn sample(clock: Res<WalkTick>, grid: Res<Grid>, mut frame: ResMut<Frame>, walkers: Query<SampleWalker>) {
    let Some(assignment) = &frame.assignment else { return };
    let ids = assignment.actors;
    let substep = clock.substeps as usize;
    for (id, transform, body, proxy, owner) in &walkers {
        let Some(index) = ids.iter().position(|actor| *actor == id.0) else { continue };
        let observed = if proxy.is_some() {
            Err("walker is a proxy on its assigned contact region")
        } else if owner.is_some_and(|o| frame.departed.contains(&o.0)) {
            Err("contact walker left its source session")
        } else {
            Ok(Body {
                feet: transform.translation.to_array(),
                velocity: body.velocity.to_array(),
                radius: grid.0.radius,
            })
        };
        assert!(frame.slots[substep][index].replace(observed).is_none(), "duplicate replicated contact actor");
    }
}

fn finish(world: &mut World) {
    let tick = world.resource::<Tick>().0;
    let frame = world.resource::<Frame>();
    let Some(pair) = &frame.assignment else { return };
    let store = world.resource::<ContactStore>();
    let ns = world.resource::<EntityIds>().recovery_namespace().expect("contact entity namespace").0;
    let walker = world.get_resource::<WalkerCoordinator>();
    for (i, actor) in pair.actors.iter().copied().enumerate() {
        let result = walker.map(|walker| store.certify(walker, actor, tick)).transpose();
        let (proof, unavailable) = match result {
            Ok(Some(Some(proof))) if proof.region == store.region => (Some(proof), None),
            Ok(Some(Some(_))) => continue,
            Ok(_) if pair.local[i] => (None, None),
            Ok(_) => continue,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                let assigned = store.assignment(tick).expect("contact ownership after walker departure");
                if !assigned.is_some_and(|a| a.local[i]) {
                    continue;
                }
                (None, Some("no confirmed walker ownership at contact tick"))
            }
            Err(err) => panic!("reading contact walker ownership: {err}"),
        };
        for (step, slots) in frame.slots.iter().enumerate() {
            let substep = step as u8 + 1;
            let sample = match unavailable {
                Some(reason) => Err(reason),
                None => slots[i].unwrap_or(Err("assigned contact walker is absent")),
            };
            match (&proof, sample) {
                (Some(p), Ok(b)) => store.observe_at(p, substep, ns, b.feet, b.velocity, b.radius),
                (Some(p), Err(reason)) => store.missing_at(p, substep, reason),
                (None, Ok(b)) => store.observe(actor, tick, substep, ns, 1, b.feet, b.velocity, b.radius),
                (None, Err(reason)) => store.missing(actor, tick, substep, reason),
            }
            .expect("seal contact body substep");
        }
    }
    let pair = store.assignment(tick).expect("contact solve authority after certification");
    publish(world, tick, pair.as_ref());
}

fn projection(view: ContactView) -> proto::ContactState {
    proto::ContactState {
        actors: view.actors.to_vec(),
        revisions: view.revisions.to_vec(),
        phase: view.phase,
        reason: view.reason,
        inside: view.inside,
        episode_id: view.episode_id.unwrap_or_default(),
        through_tick: view.through_tick,
        through_substep: u32::from(view.through_substep),
        events: view
            .events
            .into_iter()
            .map(|e| proto::ContactEvent {
                event_id: e.event_id,
                episode_id: e.episode_id,
                kind: e.kind,
                tick: e.tick,
                substep: u32::from(e.substep),
                revisions: e.revisions.to_vec(),
                solver: e.solver,
                solver_generation: e.solver_generation,
                solver_epoch: e.solver_epoch,
                sample_regions: e.owners.to_vec(),
                sample_generations: e.generations.to_vec(),
                body_epochs: e.body_epochs.to_vec(),
            })
            .collect(),
    }
}

fn publish(world: &mut World, tick: u64, pair: Option<&Assignment>) {
    let store = world.resource::<ContactStore>();
    let solver = world.resource::<Solver>();
    if pair.is_some_and(|p| p.solver && tick >= p.first_tick) {
        solver.request(tick);
    }
    let deadline = Instant::now() + RENDEZVOUS;
    let state = loop {
        solver.healthy();
        let Some(v) = store.view().expect("read durable contact projection") else {
            break proto::ContactState { phase: "idle".into(), ..Default::default() };
        };
        let ready = (v.through_tick, v.through_substep) >= (tick, 2);
        if pair.is_none() || ready {
            break projection(v);
        }
        // One bounded rendezvous suffices on a held peer. Continue sampling later
        // ticks while the solver drains or records the explicit retention gap.
        let lagging = pair.is_some_and(|p| tick.saturating_sub(v.through_tick.max(p.first_tick - 1)) > 1);
        if lagging || Instant::now() >= deadline {
            let mut state = projection(v);
            state.phase = "waiting".into();
            state.reason = "awaiting both authoritative contact observations".into();
            break state;
        }
        thread::sleep(CHECK);
    };
    let schema = world.resource::<Schema>();
    let id = schema.id(types::CONTACT).unwrap();
    let world_type = schema.id(types::WORLD).unwrap();
    let mut q = world.query::<&mut Discrete>();
    let mut world_entity = q.iter_mut(world).filter(|d| d.0.contains_key(&world_type));
    let mut values = world_entity.next().expect("Paris world contact projection");
    assert!(world_entity.next().is_none(), "duplicate Paris world entity");
    if values.get::<proto::ContactState>(id).as_ref() != Some(&state) {
        values.set(id, &state);
    }
}
