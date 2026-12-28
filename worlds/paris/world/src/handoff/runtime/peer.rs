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
    observed: u64,
    timed_out_at: Option<u64>,
    /// Only the latest completed image is eligible for publication, at exactly its own tick.
    image: Option<WalkerCheckpoint>,
    fault: Option<String>,
}

impl Progress {
    fn wait_budget(&self, tick: u64) -> Duration {
        // A healthy home must seal inputs and fsync its authoritative pose. Allow three
        // 30 Hz intervals while close to live time. After a miss, serve subsequent ticks
        // immediately until the worker makes progress and is close enough to rendezvous.
        if self.timed_out_at == Some(self.observed) || tick.saturating_sub(self.observed) > 3 {
            Duration::ZERO
        } else {
            Duration::from_millis(100)
        }
    }
}

impl Shared {
    fn observe(&self, tick: u64, image: Option<WalkerCheckpoint>) {
        let mut p = self.progress.lock().unwrap();
        p.observed = tick;
        p.image = image;
        self.wake.notify_all();
    }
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
        progress: Mutex::new(Progress {
            released: tick,
            finished: tick,
            observed: tick,
            timed_out_at: None,
            image: Some(seed),
            fault: None,
        }),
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
        let started =
            tracing::enabled!(target: "osage_walker_recovery", tracing::Level::DEBUG).then(std::time::Instant::now);
        let r = decision(cfg, tick)?;
        let op = r.operation.as_ref().unwrap();
        if op.actor != actor || op.home == cfg.region {
            return Err(invalid("independent peer identity changed"));
        }
        // A settled mirror receives an immutable pose from the home authority. It can
        // atomically record both regional marks after validating the exact successor.
        // The preparation and simulation paths still persist their start before doing work.
        let settled_mirror = op.ended.is_none() && op.first_target_tick.is_some() && op.owner() == op.home;
        if !settled_mirror {
            cfg.update(|r| {
                let m = r.regions.get_mut(&cfg.region).unwrap();
                if m.finished.checked_add(1) != Some(tick) {
                    return Err(invalid("independent peer missed a walker tick"));
                }
                m.started = tick;
                Ok(())
            })?;
        }
        if op.ended.is_some() {
            remove_remote(&mut world, actor)?;
            shared.observe(tick, None);
            finish_peer(cfg, tick)?;
        } else if op.owner() == cfg.region {
            advance_remote(&mut world, cfg, op, tick)?;
            let image =
                find_actor(&mut world, actor)?.map(|e| WalkerCheckpoint::capture(&world, e, tick)).transpose()?;
            shared.observe(tick, image);
        } else {
            // The source has already committed this pose. Its replica's own journal
            // acknowledgement may wait for the transaction without withholding the pose.
            let waiting = started.map(|_| std::time::Instant::now());
            let record = wait_for_mirror(cfg, tick)?;
            let ready = started.map(|_| std::time::Instant::now());
            let image = receive_mirror(&mut world, cfg, tick, record)?;
            let offer = if cfg.fold_confirmations && settled_mirror && shared.progress.lock().unwrap().released > tick {
                image.as_ref().map(Image::from)
            } else {
                None
            };
            shared.observe(tick, image);
            if settled_mirror {
                let visible = started.map(|_| std::time::Instant::now());
                settled::confirm_mirror(cfg, op, tick, offer.as_ref())?;
                if let (Some(start), Some(wait), Some(home), Some(shown)) = (started, waiting, ready, visible) {
                    let end = std::time::Instant::now();
                    tracing::debug!(target: "osage_walker_recovery", actor, tick, offered=offer.is_some(),
                        decision_ns=(wait-start).as_nanos() as u64, home_ns=(home-wait).as_nanos() as u64,
                        observe_ns=(shown-home).as_nanos() as u64, confirm_ns=(end-shown).as_nanos() as u64,
                        total_ns=(end-start).as_nanos() as u64, "settled mirror phases");
                }
            } else {
                finish_peer(cfg, tick)?;
            }
        }
        let mut p = shared.progress.lock().unwrap();
        tracing::debug!(target: "osage_walker_peer", worker_tick=tick, released_tick=p.released, actor, present=p.image.is_some(), "walker checkpoint finished");
        p.finished = tick;
        shared.wake.notify_all();
    }
}

pub(super) fn project(world: &mut World) -> io::Result<()> {
    let tick = world.resource::<Tick>().0;
    let start = std::time::Instant::now();
    let peer = world.resource::<Peer>();
    let p = peer.shared.progress.lock().unwrap();
    let budget = p.wait_budget(tick);
    let (mut p, _) =
        peer.shared.wake.wait_timeout_while(p, budget, |p| p.observed < tick && p.fault.is_none()).unwrap();
    if p.observed < tick {
        p.timed_out_at = Some(p.observed);
    }
    if let Some(fault) = &p.fault {
        return Err(io::Error::other(fault.clone()));
    }
    let image = p.image.as_ref().filter(|cp| cp.tick == tick).cloned();
    tracing::debug!(target:"osage_walker_peer",world_tick=tick, worker_tick=p.finished, observed_tick=p.observed, budget_ms=budget.as_millis() as u64, image_tick=p.image.as_ref().map(|cp| cp.tick), wait_us=start.elapsed().as_micros() as u64, present=image.is_some(), actor=peer.actor,"walker projection");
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_once_for_a_late_sample_then_resumes_only_near_live_time() {
        let mut p = Progress { released: 41, finished: 40, observed: 40, timed_out_at: None, image: None, fault: None };
        assert_eq!(p.wait_budget(41), Duration::from_millis(100));
        p.timed_out_at = Some(40);
        assert_eq!(p.wait_budget(42), Duration::ZERO);
        p.observed = 41;
        assert_eq!(p.wait_budget(61), Duration::ZERO);
        p.observed = 60;
        assert_eq!(p.wait_budget(61), Duration::from_millis(100));
    }
}
