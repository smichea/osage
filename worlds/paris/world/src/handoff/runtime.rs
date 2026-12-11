// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use crate::{
    Ids, WalkTick,
    checkpoint::{AfterWalk, BeforeWalk, WalkerRole, find_actor, set_role},
    proto,
};
use bevy::ecs::message::MessageCursor;
use osage_world_module_api::{IntentReceived, Left, Owner, Tick};
use std::time::{Duration, Instant};

#[derive(Component)]
struct Imported;

#[derive(Resource, Default)]
struct Simulating(Option<(u64, Entity)>);

pub(super) fn install(app: &mut App) {
    app.init_resource::<Simulating>()
        .add_systems(Startup, startup.after(crate::passers::spawn))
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

fn startup(world: &mut World) {
    let cfg = world.resource::<WalkerCoordinator>().clone();
    assert!(world.contains_resource::<WalkTick>(), "walker handoff requires fixed Paris walking");
    let tick = world.resource::<Tick>().0;
    cfg.update(|r| {
        let mark = r.regions.get_mut(&cfg.region).unwrap();
        if mark.started > tick || mark.finished > tick {
            return Err(invalid("common walker clock went backwards on restart"));
        }
        mark.started = tick;
        mark.finished = tick;
        let Some(op) = &mut r.operation else { return Ok(()) };
        if op.source == cfg.region && op.source_generation != cfg.generation {
            end(op, tick, "original source session was lost on region restart");
        }
        if op.target == cfg.region && op.ended.is_none() {
            let best = op.confirmed.as_ref().or(op.boundary.as_ref()).or(op.captured.as_ref());
            if let Some(img) = best {
                install_remote(world, op, &img.decode()?, WalkerRole::Proxy)?;
            }
            if let Some(img) = &op.boundary {
                cfg.acknowledge(img)?;
                op.ack_generation = Some(cfg.generation);
            }
        }
        Ok(())
    })
    .expect("cannot resume walker coordinator");
}

fn before(
    world: &mut World,
    mut intent_cursor: Local<MessageCursor<IntentReceived>>,
    mut leave_cursor: Local<MessageCursor<Left>>,
) {
    let cfg = world.resource::<WalkerCoordinator>().clone();
    let tick = world.resource::<Tick>().0;
    let walk_type = world.resource::<Ids>().walk_steps;
    let record = read(&cfg.file).expect("walker journal before update");
    let source = record.operation.as_ref().filter(|op| op.source == cfg.region && op.ended.is_none());
    let entity = source.and_then(|op| find_actor(world, op.actor).expect("unique source walker"));
    let session = entity.and_then(|ent| world.get::<Owner>(ent)).map(|o| o.0);
    // Read every tick, including the tick immediately before a transfer. Old
    // buffered messages must not reappear as newly accepted network packets.
    let packets: Vec<_> = intent_cursor
        .read(world.resource::<Messages<IntentReceived>>())
        .filter(|i| Some(i.entity) == entity && Some(i.session) == session && i.type_id == walk_type)
        .filter_map(|i| proto::WalkSteps::decode(i.value.as_slice()).ok().map(|p| (p, i.sequence)))
        .collect();
    let lost = leave_cursor.read(world.resource::<Messages<Left>>()).any(|l| Some(l.session) == session);
    let mut await_batch = false;
    cfg.update(|r| {
        let mark = r.regions.get_mut(&cfg.region).unwrap();
        if mark.finished.checked_add(1) != Some(tick) {
            return Err(invalid("walker coordinator missed or repeated a world tick"));
        }
        mark.started = tick;
        let Some(op) = &mut r.operation else { return Ok(()) };
        if op.source == cfg.region {
            if op.ended.is_none() && op.source_session.is_some() && (op.source_session != session || lost) {
                end(op, tick, "original player left the source region");
            }
            if op.ended.is_none() && tick >= op.capture_tick && lost {
                end(op, tick, "player left during handoff");
            }
            if op.ended.is_none()
                && tick > op.boundary_tick()
                && let Some(boundary) = &op.boundary
            {
                let src = entity.ok_or_else(|| invalid("missing source proxy"))?;
                set_role(world, src, WalkerRole::Proxy)?;
                let img = op.confirmed.as_ref().unwrap_or(boundary);
                let base = img.decode()?;
                let mut proposal = base.clone();
                replay_inputs(&mut proposal, &op.buffered)?;
                for (packet, last) in packets {
                    proposal.accept(packet, last);
                }
                op.buffered = added_inputs(&base, &proposal)?;
                if let Some(first) = op.first_target_tick
                    && tick >= first
                {
                    let expected = op.confirmed.as_ref().and_then(|p| p.tick.checked_add(1)).unwrap_or(first);
                    if expected == tick {
                        op.batch = Some(Batch {
                            tick,
                            base_tick: img.tick,
                            base_applied: base.applied,
                            inputs: std::mem::take(&mut op.buffered),
                        });
                    } else {
                        op.reason.get_or_insert_with(|| format!("awaiting confirmed target tick {expected}"));
                    }
                }
            }
        } else if op.target == cfg.region {
            if op.ended.is_none() && op.captured.is_some() && !live(&cfg.file, &op.source, None)? {
                end(op, tick, "source region and original session unavailable");
            }
            if op.ended.is_some() {
                remove_remote(world, op.actor)?;
            } else {
                if let Some(e) = find_actor(world, op.actor)?
                    && world.get::<Imported>(e).is_some()
                {
                    set_role(world, e, WalkerRole::Proxy)?;
                }
                await_batch = op.first_target_tick.is_some_and(|first| tick >= first);
            }
        }
        Ok(())
    })
    .expect("cannot begin walker transfer tick");
    world.resource_mut::<Simulating>().0 = None;
    if await_batch {
        let rec = wait(&cfg, |op| op.batch.as_ref().is_some_and(|b| b.tick == tick), Side::Source)
            .expect("reading walker input lot");
        let op = rec.operation.as_ref().unwrap();
        if op.ended.is_some() {
            remove_remote(world, op.actor).expect("remove departed walker");
            return;
        }
        let Some(batch) = op.batch.as_ref().filter(|b| b.tick == tick) else { return };
        let base = op.confirmed.as_ref().or(op.boundary.as_ref()).unwrap();
        let mut cp = base.decode().expect("verified walker checkpoint");
        assert_eq!((base.tick, cp.applied), (batch.base_tick, batch.base_applied), "input lot has wrong base");
        replay_inputs(&mut cp, &batch.inputs).expect("invalid relayed walker FIFO");
        let e = install_remote(world, op, &cp, WalkerRole::Simulator).expect("cannot activate destination walker");
        world.resource_mut::<Simulating>().0 = Some((tick, e));
    }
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

enum Side {
    Source,
    Target,
}

fn wait(cfg: &WalkerCoordinator, ready: impl Fn(&Operation) -> bool, side: Side) -> io::Result<Record> {
    // Local pilot wall-clock bound. Other actors continue on a missing peer;
    // the transferred actor can never skip a missing numbered tick.
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        let rec = read(&cfg.file)?;
        let op = rec.operation.as_ref().ok_or_else(|| invalid("missing active walker transfer"))?;
        let peer = match side {
            Side::Source => &op.source,
            Side::Target => &op.target,
        };
        if ready(op) || op.ended.is_some() || Instant::now() >= deadline || !live(&cfg.file, peer, None)? {
            return Ok(rec);
        }
        std::thread::sleep(Duration::from_millis(2));
    }
}

fn after(world: &mut World) {
    let cfg = world.resource::<WalkerCoordinator>().clone();
    let tick = world.resource::<Tick>().0;
    let state = read(&cfg.file).expect("reading walker handoff");
    if let Some(op) = state.operation.as_ref().filter(|op| op.ended.is_none()) {
        if cfg.region == op.target {
            let initial = tick == op.capture_tick && op.boundary.is_none();
            let boundary = tick >= op.boundary_tick()
                && op.first_target_tick.is_none()
                && op.ack_generation != Some(cfg.generation);
            if initial || boundary {
                let rec =
                    wait(&cfg, |p| if initial { p.captured.is_some() } else { p.boundary.is_some() }, Side::Source)
                        .expect("read source walker checkpoint");
                let op = rec.operation.as_ref().unwrap();
                if op.ended.is_none() {
                    let img = if initial { op.captured.as_ref() } else { op.boundary.as_ref() };
                    if let Some(img) = img {
                        install_remote(world, op, &img.decode().expect("walker checkpoint"), WalkerRole::Proxy)
                            .expect("prepare walker shadow");
                        if boundary {
                            cfg.update(|r| {
                                let op = r.operation.as_mut().unwrap();
                                if op.ended.is_none() && op.boundary.as_ref() == Some(img) {
                                    cfg.acknowledge(img)?;
                                    op.ack_generation = Some(cfg.generation);
                                }
                                Ok(())
                            })
                            .expect("acknowledge final walker snapshot");
                        }
                    }
                }
            }
        } else if cfg.region == op.source && op.first_target_tick.is_some_and(|first| tick >= first) {
            let state = wait(&cfg, |p| p.confirmed.as_ref().is_some_and(|cp| cp.tick == tick), Side::Target)
                .expect("read confirmed walker pose");
            let live_op = state.operation.as_ref().unwrap();
            if let Some(img) = live_op.confirmed.as_ref().filter(|img| img.tick == tick)
                && live_op.ended.is_none()
            {
                let cp = img.decode().expect("confirmed walker image");
                live_op.check(&cp).expect("stable walker identity");
                let e = find_actor(world, op.actor).expect("unique source proxy").expect("source proxy");
                assert_eq!(world.get::<Owner>(e).map(|v| v.0), op.source_session);
                cp.install(world, op.actor, &op.principal, WalkerRole::Proxy)
                    .expect("publish remote walker pose on the source");
            }
        }
    }
    cfg.update(|r| {
        r.regions.get_mut(&cfg.region).unwrap().finished = tick;
        let Some(op) = r.operation.as_mut() else { return Ok(()) };
        if op.ended.is_some() {
            if cfg.region == op.target {
                remove_remote(world, op.actor)?;
            }
            return Ok(());
        }
        if cfg.region == op.source && (tick == op.capture_tick || tick == op.boundary_tick()) {
            let Some(e) = find_actor(world, op.actor)? else {
                end(op, tick, "requested source actor is absent");
                return Ok(());
            };
            let Some(session) = world.get::<Owner>(e).map(|v| v.0) else {
                end(op, tick, "source actor has no admitted session");
                return Ok(());
            };
            let cp = match WalkerCheckpoint::capture(world, e, tick).and_then(|cp| {
                op.check(&cp)?;
                Ok(cp)
            }) {
                Ok(cp) => cp,
                Err(err) => {
                    end(op, tick, &err.to_string());
                    return Ok(());
                }
            };
            if tick == op.capture_tick {
                op.captured = Some(Image::from(&cp));
                op.source_session = Some(session);
            } else if op.captured.is_some() && op.source_session == Some(session) {
                op.boundary = Some(Image::from(&cp));
                set_role(world, e, WalkerRole::Proxy)?;
            } else {
                end(op, tick, "transfer lost its source walker before the boundary");
            }
        }
        if cfg.region == op.target
            && let Some((t, e)) = world.resource::<Simulating>().0
        {
            if t != tick || op.batch.as_ref().is_none_or(|b| b.tick != tick) {
                return Err(invalid("no durable input lot for simulated tick"));
            }
            let cp = WalkerCheckpoint::capture(world, e, tick)?;
            op.check(&cp)?;
            op.confirmed = Some(Image::from(&cp));
            op.batch = None;
            op.reason = None;
        }
        Ok(())
    })
    .expect("cannot commit completed walker tick");
}
