// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

mod peer;
mod settled;

use super::*;
use crate::{
    Grid, Ids, Striding, WalkTick,
    checkpoint::{AfterWalk, BeforeWalk, WalkerRole, find_actor, set_role},
    proto,
};
use bevy::ecs::message::MessageCursor;
use osage_world_module_api::{IntentReceived, Left, Owner, Tick, Volatile};
use std::time::Duration;

#[derive(Component)]
struct Imported;

#[derive(Resource)]
struct BatchGrid(Arc<crate::walk::Walk>);

#[derive(Resource, Default)]
struct Simulating(Option<(u64, Entity)>, Option<[u64; 3]>);

pub(super) fn install(app: &mut App) {
    app.init_resource::<Simulating>()
        .add_systems(Startup, startup.after(crate::passers::spawn).in_set(WalkerAdmission))
        .add_systems(Update, before.in_set(BeforeWalk))
        .add_systems(Update, after.in_set(AfterWalk));
}

fn install_remote(world: &mut World, op: &Operation, cp: &WalkerCheckpoint, role: WalkerRole) -> io::Result<Entity> {
    op.check(cp)?;
    if let Some(old) = find_actor(world, op.actor)?
        && (world.get::<Imported>(old).is_none() || world.get::<Owner>(old).is_some())
    {
        return Err(invalid("walker import conflicts with a local actor"));
    }
    let entity = cp.install(world, op.actor, &op.principal, role)?;
    world.entity_mut(entity).insert(Imported);
    Ok(entity)
}

fn remove_remote(world: &mut World, actor: u64) -> io::Result<()> {
    if let Some(e) = find_actor(world, actor)?
        && world.get::<Imported>(e).is_some()
    {
        world.despawn(e);
    }
    Ok(())
}

fn end(op: &mut Operation, tick: u64, reason: &str) {
    if op.ended.is_none() {
        op.ended = Some(tick);
        op.reason = Some(reason.into());
    }
}

// Only the home region ever holds the player's socket and its local Owner component.
fn install_image(
    world: &mut World,
    cfg: &WalkerCoordinator,
    op: &Operation,
    cp: &WalkerCheckpoint,
    role: WalkerRole,
) -> io::Result<Entity> {
    if cfg.region != op.home {
        return install_remote(world, op, cp, role);
    }
    op.check(cp)?;
    let entity = find_actor(world, op.actor)?.ok_or_else(|| invalid("original walker is absent"))?;
    if op.home_session.is_none()
        || world.get::<Owner>(entity).map(|o| o.0) != op.home_session
        || world.get::<Imported>(entity).is_some()
    {
        return Err(invalid("original walker session changed"));
    }
    cp.install(world, op.actor, &op.principal, role)
}

fn participates(op: &Operation, region: &str) -> bool {
    op.source == region || op.target == region
}

fn latest(op: &Operation) -> Option<&Image> {
    op.confirmed.as_ref().or(op.boundary.as_ref()).or(op.captured.as_ref())
}

fn image_by_tick(op: &Operation, tick: u64) -> Option<&Image> {
    [&op.confirmed, &op.boundary, &op.captured]
        .into_iter()
        .flatten()
        .filter(|image| image.tick <= tick)
        .max_by_key(|image| image.tick)
}

fn home_alive(cfg: &WalkerCoordinator, r: &Record, op: &Operation) -> io::Result<bool> {
    Ok(r.regions.get(&op.home).is_some_and(|m| m.generation == op.home_generation) && live(&cfg.file, &op.home, None)?)
}

// Wait before replication or the next physical step. Losing the original gateway
// ends the actor even when ownership has returned to that gateway's own region.
fn wait(cfg: &WalkerCoordinator, tick: u64, ready: impl Fn(&Record, &Operation) -> bool) -> io::Result<Record> {
    wait_checked(cfg, tick, |r, op| Ok(ready(r, op)))
}

fn wait_checked(
    cfg: &WalkerCoordinator,
    tick: u64,
    ready: impl Fn(&Record, &Operation) -> io::Result<bool>,
) -> io::Result<Record> {
    loop {
        cfg.check_running()?;
        let rec = read(&cfg.file)?;
        let op = rec.operation.as_ref().ok_or_else(|| invalid("missing active walker transfer"))?;
        if op.ended.is_some() {
            return Ok(rec);
        }
        if cfg.region != op.home && !home_alive(cfg, &rec, op)? {
            cfg.update(|r| {
                if let Some(op) = &r.operation
                    && !home_alive(cfg, r, op)?
                {
                    end(r.operation.as_mut().unwrap(), tick, "source region and original session unavailable");
                }
                Ok(())
            })?;
            continue;
        }
        if ready(&rec, op)? {
            return Ok(rec);
        }
        std::thread::sleep(Duration::from_millis(2));
    }
}

fn decision(cfg: &WalkerCoordinator, tick: u64) -> io::Result<Record> {
    wait(cfg, tick, |_, op| tick <= op.boundary_tick() || op.first_target_tick.is_some())
}

fn startup(world: &mut World) {
    assert!(world.contains_resource::<WalkTick>(), "walker handoff requires fixed Paris walking");
    let cfg = world.resource::<WalkerCoordinator>().clone();
    let tick = world.resource::<Tick>().0;
    cfg.update(|r| {
        let mark = &r.regions[&cfg.region];
        if mark.started > tick || mark.finished > tick {
            return Err(invalid("common walker clock went backwards on restart"));
        }
        if let Some(op) = &mut r.operation
            && op.home == cfg.region
            && op.home_generation != cfg.generation
        {
            end(op, tick, "original source session was lost on region restart");
        }
        Ok(())
    })
    .expect("cannot resume walker coordinator");
    resume(world, &cfg, tick).expect("cannot recover destination walker");
    cfg.update(|r| {
        let m = r.regions.get_mut(&cfg.region).unwrap();
        m.started = tick;
        m.finished = tick;
        Ok(())
    })
    .expect("cannot finish walker startup");
    if cfg.independent_peer
        && let Some(op) = read(&cfg.file).unwrap().operation
    {
        peer::start_if_ready(world, &cfg, &op, tick).expect("initialize independent walker peer");
    }
}

fn resume(world: &mut World, cfg: &WalkerCoordinator, tick: u64) -> io::Result<()> {
    let r = read(&cfg.file)?;
    let Some(op) =
        r.operation.as_ref().filter(|op| op.ended.is_none() && op.home != cfg.region && participates(op, &cfg.region))
    else {
        return Ok(());
    };
    if op.source_epoch == 1 && tick < op.capture_tick {
        return Ok(());
    }
    let r = wait(cfg, tick, |_, op| latest(op).is_some())?;
    let op = r.operation.as_ref().unwrap();
    if op.ended.is_some() {
        return Ok(());
    }
    let img = image_by_tick(op, tick).ok_or_else(|| invalid("walker checkpoint ahead of shared clock"))?;
    install_image(world, cfg, op, &img.decode()?, WalkerRole::Proxy)?;
    // The peer may already be waiting for this exact replica before it can
    // replace the last confirmation. Publish durable progress before waiting.
    cfg.update(|r| {
        let op = r.operation.as_mut().unwrap();
        if op.source == cfg.region && op.first_target_tick.is_none() && latest(op) == Some(img) {
            // A restarted non-home source has recovered the exact pending image.
            op.source_generation = cfg.generation;
        }
        Ok(())
    })?;
    finish_peer(cfg, img.tick)?;
    let mut last = img.tick;
    while last < tick {
        let next = last + 1;
        let r = decision(cfg, next)?;
        let op = r.operation.as_ref().unwrap();
        if op.ended.is_some() {
            return remove_remote(world, op.actor);
        }
        advance_remote(world, cfg, op, next)?;
        last = next;
    }
    Ok(())
}

/// Advance exactly one confirmed or input-sealed remote tick. Startup recovery and the
/// independent peer run the same two physical substeps and the same fenced confirmation.
fn advance_remote(world: &mut World, cfg: &WalkerCoordinator, op: &Operation, next: u64) -> io::Result<()> {
    advance_observed(world, cfg, op, next, |_| {})
}

fn advance_observed(
    world: &mut World,
    cfg: &WalkerCoordinator,
    op: &Operation,
    next: u64,
    after_save: impl FnMut(&Record),
) -> io::Result<()> {
    if op.owner() == cfg.region && op.epoch() > 1 {
        let Some(entity) = activate(world, cfg, next)? else { return finish_peer(cfg, next) };
        let grid = world
            .get::<Striding>(entity)
            .and_then(|s| s.batch_grid.clone())
            .unwrap_or_else(|| world.resource::<Grid>().0.clone());
        let pose = world.resource::<Ids>().walk_pose;
        let mut q = world.query::<(&mut Striding, &mut Transform, &mut Volatile)>();
        let (mut state, mut transform, mut volatile) = q.get_mut(world, entity).map_err(io::Error::other)?;
        for _ in 0..2 {
            let dt = crate::walk_steps::DT;
            let from = transform.translation;
            crate::move_numbered(
                &mut state.steps,
                &grid,
                &mut transform,
                &mut volatile,
                pose,
                dt,
                crate::NumberedMode::Fixed { hint: false, evidence: false, crossing: None },
            );
            state.velocity = (transform.translation - from) / dt;
        }
        finish_owner(world, cfg, next, entity, Some(&op.home), after_save)?;
    } else {
        mirror(world, cfg, next)?;
    }
    Ok(())
}

pub(super) fn seal(
    op: &mut Operation,
    tick: u64,
    packets: Vec<(proto::WalkSteps, u64)>,
    panel: Option<crate::walk::PanelPose>,
) -> io::Result<()> {
    let img = latest(op).ok_or_else(|| invalid("missing walker input base"))?;
    if img.tick.checked_add(1) != Some(tick) || op.batch.is_some() {
        return Err(invalid("walker input lot does not immediately follow its confirmed base"));
    }
    let base = img.decode()?;
    let mut proposal = base.clone();
    for (packet, last) in packets {
        proposal.accept(packet, last);
    }
    op.batch = Some(Batch {
        epoch: op.epoch(),
        tick,
        base_tick: img.tick,
        base_applied: base.applied,
        inputs: added_inputs(&base, &proposal)?,
        panel,
    });
    Ok(())
}

fn activate(world: &mut World, cfg: &WalkerCoordinator, tick: u64) -> io::Result<Option<Entity>> {
    let r = wait(cfg, tick, |_, op| op.batch.as_ref().is_some_and(|b| b.tick == tick))?;
    let op = r.operation.as_ref().unwrap();
    if op.ended.is_some() {
        remove_remote(world, op.actor)?;
        return Ok(None);
    }
    let b = op.batch.as_ref().unwrap();
    let img = latest(op).ok_or_else(|| invalid("missing walker base"))?;
    let mut cp = img.decode()?;
    if op.owner() != cfg.region
        || b.epoch != op.epoch()
        || b.base_tick.checked_add(1) != Some(tick)
        || (img.tick, cp.applied) != (b.base_tick, b.base_applied)
    {
        return Err(invalid("walker input lot has wrong owner, epoch or base"));
    }
    replay_inputs(&mut cp, &b.inputs)?;
    let entity = install_image(world, cfg, op, &cp, WalkerRole::Simulator)?;
    if b.panel.is_some() != world.resource::<Grid>().0.panel_pose().is_some() {
        return Err(invalid("sealed walker input and physical door binding disagree"));
    }
    if let Some(panel) = b.panel {
        // One transferred walker per journal. Reuse its private physical view
        // across batches; applying an older sealed tick cannot disturb residents.
        if !world.contains_resource::<BatchGrid>() {
            let grid = world.resource::<Grid>().0.independent_door();
            world.insert_resource(BatchGrid(Arc::new(grid)));
        }
        let grid = world.resource::<BatchGrid>().0.clone();
        grid.set_panel_pose(panel);
        world.get_mut::<Striding>(entity).unwrap().batch_grid = Some(grid);
    }
    Ok(Some(entity))
}

fn before(
    world: &mut World,
    mut intents: Local<MessageCursor<IntentReceived>>,
    mut leaves: Local<MessageCursor<Left>>,
) {
    if let Some(peer) = world.get_resource::<peer::Peer>() {
        peer.release(world.resource::<Tick>().0);
        return;
    }
    let cfg = world.resource::<WalkerCoordinator>().clone();
    let tick = world.resource::<Tick>().0;
    let walk_type = world.resource::<Ids>().walk_steps;
    let r = read(&cfg.file).expect("walker journal before update");
    let home = r.operation.as_ref().filter(|op| op.home == cfg.region && op.ended.is_none());
    let entity = home.and_then(|op| find_actor(world, op.actor).expect("unique home walker"));
    let session = entity.and_then(|e| world.get::<Owner>(e)).map(|o| o.0);
    let packets = intents
        .read(world.resource::<Messages<IntentReceived>>())
        .filter(|i| Some(i.entity) == entity && Some(i.session) == session && i.type_id == walk_type)
        .filter_map(|i| proto::WalkSteps::decode(i.value.as_slice()).ok().map(|p| (p, i.sequence)))
        .collect();
    let lost = leaves.read(world.resource::<Messages<Left>>()).any(|l| Some(l.session) == session);
    let departed = home.is_some_and(|op| (op.home_session.is_some() && op.home_session != session) || lost);
    if r.operation.as_ref().is_some_and(|op| participates(op, &cfg.region)) && !departed {
        decision(&cfg, tick).expect("walker ownership decision at the boundary");
    }
    let trace = cfg.fold_confirmations && tracing::enabled!(target:"osage_walker_recovery",tracing::Level::DEBUG);
    let begin = trace.then(settled::wall_ns);
    let simulate = cfg
        .update(|r| {
            let mark = r.regions.get_mut(&cfg.region).unwrap();
            if mark.finished.checked_add(1) != Some(tick) {
                return Err(invalid("walker coordinator missed or repeated a world tick"));
            }
            mark.started = tick;
            let Some(op) = r.operation.as_mut().filter(|op| participates(op, &cfg.region)) else { return Ok(false) };
            if departed {
                end(op, tick, "original player left the source region");
            }
            if op.ended.is_some() {
                remove_remote(world, op.actor)?;
                return Ok(false);
            }
            if op.epoch() == 1 {
                return Ok(false);
            }
            if cfg.region == op.home {
                seal(op, tick, packets, world.resource::<Grid>().0.panel_pose())?;
            }
            if let Some(e) = find_actor(world, op.actor)? {
                set_role(world, e, WalkerRole::Proxy)?;
            }
            Ok(op.owner() == cfg.region)
        })
        .expect("cannot begin walker transfer tick");
    let persisted = begin.map(|_| settled::wall_ns());
    world.resource_mut::<Simulating>().0 = if simulate {
        activate(world, &cfg, tick).expect("cannot activate walker owner").map(|e| (tick, e))
    } else {
        None
    };
    world.resource_mut::<Simulating>().1 = begin.zip(persisted).map(|(a, b)| [a, b, settled::wall_ns()]);
}

fn replay_inputs(cp: &mut WalkerCheckpoint, inputs: &[Input]) -> io::Result<()> {
    for input in inputs {
        let next = cp.applied.checked_add(cp.pending.len() as u64).and_then(|n| n.checked_add(1));
        if next != Some(input.sequence)
            || !cp.accept(
                proto::WalkSteps {
                    first: input.sequence,
                    steps: vec![proto::Stroll::decode(input.stroll.as_slice())?],
                },
                input.sequence,
            )
        {
            return Err(invalid("nonconsecutive relayed walker input"));
        }
    }
    Ok(())
}

fn added_inputs(base: &WalkerCheckpoint, combined: &WalkerCheckpoint) -> io::Result<Vec<Input>> {
    combined
        .pending
        .iter()
        .enumerate()
        .skip(base.pending.len())
        .map(|(offset, step)| {
            let sequence =
                base.applied.checked_add(offset as u64 + 1).ok_or_else(|| invalid("walker input exhausted"))?;
            Ok(Input { sequence, stroll: step.encode_to_vec() })
        })
        .collect()
}

fn finish_owner(
    world: &mut World,
    cfg: &WalkerCoordinator,
    tick: u64,
    entity: Entity,
    batch_home: Option<&str>,
    after_save: impl FnMut(&Record),
) -> io::Result<()> {
    // Home follows the original session across transfers. Only reuse that
    // identity. Read the current peer while waiting and validate the batch
    // and owner again in the writer transaction.
    let batched = batch_home.is_some();
    let mut confirm = |r: &mut Record| {
        let mark = r.regions.get_mut(&cfg.region).unwrap();
        mark.started = tick;
        mark.finished = tick;
        let op = r.operation.as_mut().unwrap();
        if op.ended.is_some() {
            remove_remote(world, op.actor)?;
            return Ok(());
        }
        if op.owner() != cfg.region {
            return Err(invalid("walker confirmation from non-owner"));
        }
        let image = WalkerCheckpoint::capture(world, entity, tick).and_then(|cp| {
            op.check(&cp)?;
            Ok(Image::from(&cp))
        });
        let img = match image {
            Ok(img) => img,
            Err(err) if !batched => {
                end(op, tick, &err.to_string());
                return Ok(());
            }
            Err(err) => return Err(err),
        };
        if batched {
            if op.batch.as_ref().is_none_or(|b| b.tick != tick || b.epoch != op.epoch()) {
                return Err(invalid("wrong walker simulation epoch or tick"));
            }
            op.confirmed = Some(img.clone());
            op.batch = None;
            op.reason = None;
        }
        if op.source == cfg.region && op.first_target_tick.is_none() {
            if tick == op.capture_tick {
                if op.home_session.is_none() {
                    let Some(session) = world.get::<Owner>(entity) else {
                        end(op, tick, "source actor has no admitted session");
                        return Ok(());
                    };
                    op.bind_home_session(session.0)?;
                }
                op.captured = Some(img);
            } else if tick == op.boundary_tick() && op.captured.is_some() {
                op.boundary = Some(img);
            }
        }
        // The local player keeps its Owner, but only the next validated lot can resume its integration.
        if batched || op.boundary.is_some() {
            set_role(world, entity, WalkerRole::Proxy)?;
        }
        Ok(())
    };
    if batch_home == Some(cfg.region.as_str()) {
        if cfg.fold_confirmations {
            return settled::finish_home(cfg, tick, confirm, after_save);
        }
        wait(cfg, tick, |r, op| r.regions[settled::peer_name(op)].finished >= tick - 1)?;
    }
    cfg.update_observed(|r| Ok((confirm(r)?, true)), after_save)
}

pub(super) fn finish_peer(cfg: &WalkerCoordinator, tick: u64) -> io::Result<()> {
    cfg.update(|r| record_peer_confirmation(cfg, r, tick))
}

fn record_peer_confirmation(cfg: &WalkerCoordinator, r: &mut Record, tick: u64) -> io::Result<()> {
    let op = r.operation.as_mut().unwrap();
    if op.ended.is_none()
        && op.target == cfg.region
        && let Some(boundary) = &op.boundary
        && boundary.tick <= tick
        && op.ack_generation != Some(cfg.generation)
    {
        cfg.acknowledge(op.source_epoch, boundary)?;
        op.ack_generation = Some(cfg.generation);
    }
    let m = r.regions.get_mut(&cfg.region).unwrap();
    m.started = m.started.max(tick);
    m.finished = m.finished.max(tick);
    Ok(())
}

fn wait_for_mirror(cfg: &WalkerCoordinator, tick: u64) -> io::Result<Record> {
    wait(cfg, tick, |_, op| latest(op).is_some_and(|im| im.tick >= tick))
}

fn receive_mirror(
    world: &mut World,
    cfg: &WalkerCoordinator,
    tick: u64,
    r: Record,
) -> io::Result<Option<WalkerCheckpoint>> {
    let op = r.operation.as_ref().unwrap();
    if op.ended.is_some() {
        remove_remote(world, op.actor)?;
        return Ok(None);
    }
    let image = image_by_tick(op, tick)
        .filter(|im| im.tick == tick)
        .ok_or_else(|| invalid("walker mirror missed a numbered pose"))?;
    let cp = image.decode()?;
    install_image(world, cfg, op, &cp, WalkerRole::Proxy)?;
    Ok(Some(cp))
}

fn mirror(world: &mut World, cfg: &WalkerCoordinator, tick: u64) -> io::Result<()> {
    receive_mirror(world, cfg, tick, wait_for_mirror(cfg, tick)?)?;
    finish_peer(cfg, tick)
}

fn after(world: &mut World) {
    if world.contains_resource::<peer::Peer>() {
        peer::project(world).expect("independent walker peer projection");
        return;
    }
    let cfg = world.resource::<WalkerCoordinator>().clone();
    let tick = world.resource::<Tick>().0;
    let timing = world.resource::<Simulating>().1.map(|times| (times, settled::wall_ns()));
    let r = read(&cfg.file).expect("read walker handoff");
    if let Some(op) = r.operation.as_ref().filter(|op| op.ended.is_none() && participates(op, &cfg.region)) {
        if let Some((t, e)) = world.resource::<Simulating>().0 {
            assert_eq!(t, tick);
            finish_owner(world, &cfg, tick, e, Some(&op.home), |_| {}).expect("cannot confirm walker owner");
            if let Some(([batch_ns, persisted_ns, active_ns], simulated_ns)) = timing {
                tracing::debug!(target:"osage_walker_recovery",tick,batch_ns,persisted_ns,active_ns,simulated_ns,
                    "simulated home batch");
            }
            return;
        } else if op.epoch() == 1 && cfg.region == op.source && (tick == op.capture_tick || tick == op.boundary_tick())
        {
            if let Some(e) = find_actor(world, op.actor).expect("unique local walker") {
                finish_owner(world, &cfg, tick, e, None, |_| {}).expect("cannot capture walker");
                return;
            } else {
                cfg.update(|r| {
                    end(r.operation.as_mut().unwrap(), tick, "requested source actor is absent");
                    Ok(())
                })
                .expect("retire absent walker");
            }
        } else if cfg.region != op.owner() && (op.epoch() > 1 || tick == op.capture_tick || tick == op.boundary_tick())
        {
            mirror(world, &cfg, tick).expect("cannot mirror walker pose");
            peer::start_if_ready(world, &cfg, op, tick).expect("initialize independent walker peer");
            return;
        }
    }
    cfg.update(|r| {
        let m = r.regions.get_mut(&cfg.region).unwrap();
        m.finished = tick;
        if let Some(op) = &r.operation
            && op.ended.is_some()
        {
            remove_remote(world, op.actor)?;
        }
        Ok(())
    })
    .expect("cannot finish walker tick");
}

#[cfg(test)]
pub(super) fn replay_departure(cfg: WalkerCoordinator, tick: u64, actor: u64, owner: u64, left: u64) {
    // Exercise the real session checks without starting either movement worker.
    let mut app = App::new();
    app.insert_resource(cfg)
        .insert_resource(Tick(tick))
        .insert_resource(Ids { stroll: 1, walk_steps: 2, walk_pose: 3, walker: 4, content_ref: 5, controller: 6 })
        .init_resource::<Simulating>()
        .add_message::<IntentReceived>()
        .add_message::<Left>()
        .add_systems(Update, before);
    app.world_mut().spawn((osage_world_module_api::Replicated(actor), Owner(owner)));
    app.world_mut().write_message(Left { session: left });
    app.update();
}

#[cfg(all(test, unix))]
pub(super) fn replay_home_step(
    world: &mut World,
    home: &WalkerCoordinator,
    peer: &WalkerCoordinator,
    tick: u64,
    packet: proto::WalkSteps,
    after_save: impl FnMut(&Record),
) -> io::Result<()> {
    let last = packet.first + packet.steps.len() as u64 - 1;
    home.update(|r| seal(r.operation.as_mut().unwrap(), tick, vec![(packet, last)], None))?;
    replay_sealed_step(world, home, peer, tick, after_save)
}

#[cfg(all(test, unix))]
pub(super) fn replay_sealed_step(
    world: &mut World,
    home: &WalkerCoordinator,
    peer: &WalkerCoordinator,
    tick: u64,
    after_save: impl FnMut(&Record),
) -> io::Result<()> {
    // The full region increments this clock before the world schedule.
    world.resource_mut::<Tick>().0 = tick;
    let r = read(&home.file)?;
    let op = r.operation.as_ref().unwrap();
    let previous = op.confirmed.as_ref().unwrap();
    assert_eq!(previous.tick + 1, tick);
    if r.regions[&peer.region].finished != previous.tick {
        assert_eq!(r.regions[&peer.region].finished, tick - 2);
        if home.fold_confirmations {
            peer.write_lease(&settled::receipt(op, peer.generation, previous))?;
        } else {
            finish_peer(peer, tick - 1)?;
        }
    }
    advance_observed(world, home, op, tick, after_save)
}
