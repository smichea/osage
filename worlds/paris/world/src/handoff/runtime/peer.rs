// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The peer has no socket or local input for the transferred actor. Its single-actor
//! world follows the durable numbered input stream while the main world serves residents.
use super::*;
use crate::{Light, checkpoint::ImportedLedger};
use osage_world_module_api::{Discrete, EntityIds, Replicated};
use std::{
    sync::{
        Condvar, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread::JoinHandle,
};

#[derive(Resource)]
pub(super) struct Peer {
    actor: u64,
    principal: String,
    shared: Arc<Shared>,
    worker: Option<JoinHandle<()>>,
}

struct Shared {
    progress: Mutex<Progress>,
    wake: Condvar,
    stop: Arc<AtomicBool>,
}

struct Progress {
    released: u64,
    finished: u64,
    /// Only the latest completed image is eligible for publication, at exactly its own tick.
    image: Option<WalkerCheckpoint>,
    fault: Option<String>,
}

impl Peer {
    pub(super) fn release(&self, tick: u64) {
        let mut p = self.shared.progress.lock().unwrap();
        p.released = p.released.max(tick);
        self.shared.wake.notify_all();
    }
}

impl Drop for Peer {
    fn drop(&mut self) {
        {
            let _p = self.shared.progress.lock().unwrap();
            self.shared.stop.store(true, Ordering::Release);
            self.shared.wake.notify_all();
        }
        if let Some(thread) = self.worker.take() {
            let _ = thread.join();
        }
    }
}

pub(super) fn start_if_ready(world: &mut World, cfg: &WalkerCoordinator, op: &Operation, tick: u64) -> io::Result<()> {
    if !cfg.independent_peer || cfg.region == op.home || op.ended.is_some() {
        return Ok(());
    }
    let Some(entity) = find_actor(world, op.actor)? else { return Ok(()) };
    if world.get::<Imported>(entity).is_none() || world.get::<Owner>(entity).is_some() {
        return Err(invalid("only an imported peer walker can be isolated"));
    }
    let seed = WalkerCheckpoint::capture(world, entity, tick)?;
    op.check(&seed)?;
    let mut worker_world = World::new();
    let (namespace, _) =
        world.resource::<EntityIds>().recovery_namespace().ok_or_else(|| invalid("missing walker namespace"))?;
    worker_world.insert_resource(ImportedLedger(namespace));
    worker_world.insert_resource(*world.resource::<Light>());
    worker_world.insert_resource(*world.resource::<Ids>());
    worker_world.insert_resource(Grid(world.resource::<Grid>().0.clone()));
    worker_world.init_resource::<WalkTick>();
    worker_world.spawn((
        Imported,
        Replicated(op.actor),
        world.get::<Discrete>(entity).unwrap().clone(),
        Striding::default(),
    ));
    install_remote(&mut worker_world, op, &seed, WalkerRole::Proxy)?;

    let shared = Arc::new(Shared {
        progress: Mutex::new(Progress { released: tick, finished: tick, image: Some(seed), fault: None }),
        wake: Condvar::new(),
        stop: Arc::new(AtomicBool::new(false)),
    });
    let mut cfg = cfg.clone();
    cfg.cancel = Some(shared.stop.clone());
    let worker_shared = shared.clone();
    let actor = op.actor;
    let worker = std::thread::Builder::new().name("paris-walker-peer".into()).spawn(move || {
        // Notify the main world on any terminal failure; ordinary lock contention is recoverable.
        let result =
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(worker_world, &cfg, &worker_shared, actor)));
        if !worker_shared.stop.load(Ordering::Acquire) {
            let why = match result {
                Ok(Err(error)) => error.to_string(),
                _ => "walker peer worker stopped".into(),
            };
            worker_shared.progress.lock().unwrap().fault = Some(why);
            worker_shared.wake.notify_all();
        }
    })?;
    world.insert_resource(Peer { actor, principal: op.principal.clone(), shared, worker: Some(worker) });
    Ok(())
}

fn run(mut world: World, cfg: &WalkerCoordinator, shared: &Shared, actor: u64) -> io::Result<()> {
    loop {
        let tick = {
            let p = shared.progress.lock().unwrap();
            let p = shared
                .wake
                .wait_while(p, |p| p.finished >= p.released && !shared.stop.load(Ordering::Acquire))
                .unwrap();
            cfg.check_running()?;
            p.finished.checked_add(1).ok_or_else(|| invalid("walker tick overflow"))?
        };
        let r = decision(cfg, tick)?;
        let op = r.operation.as_ref().unwrap();
        if op.actor != actor || op.home == cfg.region {
            return Err(invalid("independent peer identity changed"));
        }
        cfg.update(|r| {
            let m = r.regions.get_mut(&cfg.region).unwrap();
            if m.finished.checked_add(1) != Some(tick) {
                return Err(invalid("independent peer missed a walker tick"));
            }
            m.started = tick;
            Ok(())
        })?;
        if op.ended.is_some() {
            remove_remote(&mut world, actor)?;
            finish_peer(cfg, tick)?;
        } else {
            advance_remote(&mut world, cfg, op, tick)?;
        }
        let image = find_actor(&mut world, actor)?.map(|e| WalkerCheckpoint::capture(&world, e, tick)).transpose()?;
        let mut p = shared.progress.lock().unwrap();
        p.finished = tick;
        p.image = image;
        shared.wake.notify_all();
    }
}

pub(super) fn project(world: &mut World) -> io::Result<()> {
    let tick = world.resource::<Tick>().0;
    let peer = world.resource::<Peer>();
    let p = peer.shared.progress.lock().unwrap();
    // Give an unblocked peer a fraction of one 30 Hz tick to publish the matching
    // image. A stalled writer must never hold admissions or unrelated substeps.
    let (p, _) = peer
        .shared
        .wake
        .wait_timeout_while(p, Duration::from_millis(10), |p| p.finished < tick && p.fault.is_none())
        .unwrap();
    if let Some(fault) = &p.fault {
        return Err(io::Error::other(fault.clone()));
    }
    let image = p.image.as_ref().filter(|cp| cp.tick == tick).cloned();
    let (actor, principal) = (peer.actor, peer.principal.clone());
    drop(p);
    if let Some(cp) = image {
        if let Some(e) = find_actor(world, actor)?
            && (world.get::<Imported>(e).is_none() || world.get::<Owner>(e).is_some())
        {
            return Err(invalid("peer projection would replace a local actor"));
        }
        let entity = cp.install(world, actor, &principal, WalkerRole::Proxy)?;
        world.entity_mut(entity).insert(Imported);
    } else {
        remove_remote(world, actor)?;
    }
    Ok(())
}
