// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Inspect the actual public Paris replica for a hash-addressed Grenelle visit.
//! A sole observer adds no player bodies. No generated positions or actor models enter this probe.
#[expect(dead_code, reason = "this example uses the visit loader without activating mutable furniture")]
#[path = "../src/visit.rs"]
mod visit;

use anyhow::{Context, Result, bail, ensure};
use osage_sdk::{
    World, WorldEvent, components, connect_websocket, hello, types as core,
    v0::{Role, Tier, TimeSync, client_message, server_message::Message},
};
use osage_server::Config;
use osage_world_paris::{FixedParisWalk, ParisWorld, TICK_HZ, Walkers, door::DoorStore, proto, types};
use serde_json::{Value, json};
use std::{collections::BTreeMap, net::TcpListener, path::Path, sync::Arc, time::Duration};

struct Motion {
    first: (u64, [f32; 3]),
    last: u64,
    max_displacement_m: f32,
}

async fn observe(path: &Path, trace: Option<(usize, u64)>) -> Result<Value> {
    let visit = visit::load(path)?;
    let manifest: Value = serde_json::from_slice(&std::fs::read(path)?)?;
    let header_path = manifest["files"]["walkHeader"]["path"].as_str().context("walk header")?;
    let root = path.parent().and_then(Path::parent).context("bundle root")?;
    let header: Value = serde_json::from_slice(&std::fs::read(root.join(header_path))?)?;
    let patrols = header["patrols"].as_array().context("requires explicit Grenelle patrols")?;
    let trace_start: Option<[f32; 2]> = trace
        .map(|(index, _)| -> Result<_> {
            let patrol = patrols.get(index).context("trace patrol index out of range")?;
            Ok(serde_json::from_value(patrol["ends"][0].clone())?)
        })
        .transpose()?;
    let mut tracked = None;
    let mut samples = Vec::new();
    let dir = tempfile::tempdir()?;
    let world = ParisWorld {
        walk: Arc::new(visit.walk),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 0.,
        door: Some(DoorStore::open(dir.path().join("door.json"))?.at_hinge(visit.hinge)),
        manifest_sha256: Some(visit.digest),
    };
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let url = format!("ws://{}", listener.local_addr()?);
    std::thread::spawn(move || {
        let cfg = Config { tick_hz: TICK_HZ, ..Config::default() };
        osage_server::serve(listener, cfg, FixedParisWalk(world)).expect("Paris region");
    });
    let session = connect_websocket(&url, hello("district-population", "1", Role::Observer, Tier::T0Headless)).await?;
    let (welcome, mut tx, mut rx) = session.split();
    let mut replica = World::new(&welcome);
    let mut motion = BTreeMap::<u64, Motion>::new();
    // The echoed marker is ordered after admissions. Keep consuming motion during the observation.
    let finished = tokio::time::sleep(Duration::from_secs(trace.map_or(3, |(_, seconds)| seconds)));
    tokio::pin!(finished);
    let mut marker_sent = false;
    loop {
        let frame = tokio::select! {
            biased;
            _ = &mut finished, if !marker_sent => {
                tx.send(client_message::Message::TimeSync(TimeSync {client_time_us:1, ..Default::default()})).await?;
                marker_sent = true;
                continue;
            }
            frame = rx.next_message() => frame.context("observer disconnected")??,
        };
        let tick = match frame.message.as_ref() {
            Some(Message::TimeSync(sync)) if marker_sent && sync.client_time_us == 1 => break,
            Some(Message::State(state)) => Some(state.tick),
            Some(Message::Goodbye(reason)) => bail!("observer rejected: {reason:?}"),
            _ => None,
        };
        for event in replica.apply(&frame) {
            if let (Some(tick), WorldEvent::Changed { entity, type_name }) = (tick, event)
                && type_name == core::TRANSFORM
                && replica.get::<proto::Walker>(entity, types::WALKER).is_some_and(|w| w.passer_by)
            {
                let p = replica
                    .get::<components::Transform>(entity, core::TRANSFORM)
                    .and_then(|pose| pose.translation)
                    .context("walker feet")?;
                let xyz = [p.x, p.y, p.z];
                ensure!(xyz.iter().all(|v| v.is_finite()), "nonfinite position");
                let m =
                    motion.entry(entity).or_insert(Motion { first: (tick, xyz), last: tick, max_displacement_m: 0. });
                if let Some([x, z]) = trace_start {
                    if m.first.0 == tick && (xyz[0] - x).hypot(xyz[2] - z) < 0.5 {
                        ensure!(tracked.is_none_or(|old| old == entity), "ambiguous patrol at trace start");
                        tracked = Some(entity);
                    }
                    if tracked == Some(entity) {
                        match samples.last() {
                            Some((old, pose)) if *old == tick => ensure!(*pose == xyz, "conflicting poses at {tick}"),
                            _ => samples.push((tick, xyz)),
                        }
                    }
                }
                m.last = tick;
                m.max_displacement_m = m.max_displacement_m.max((xyz[0] - m.first.1[0]).hypot(xyz[2] - m.first.1[2]));
            }
        }
    }
    let mut rows = Vec::new();
    let (mut worlds, mut doors) = (0, 0);
    for id in replica.entities() {
        if let Some(w) = replica.get::<proto::World>(id, types::WORLD) {
            ensure!(w.manifest_sha256 == visit.digest, "wrong visit at observer");
            worlds += 1;
        } else if let Some(d) = replica.get::<proto::DoorState>(id, types::DOOR) {
            ensure!(d.id == "grenelle-door", "unexpected door");
            doors += 1;
        } else if let Some(w) = replica.get::<proto::Walker>(id, types::WALKER) {
            ensure!(w.passer_by, "unexpected player in observer-only visit");
            let geometry =
                replica.get::<components::ContentRef>(id, core::CONTENT_REF).context("walker content ref")?;
            let m = motion.remove(&id).context("walker missing a motion sample")?;
            ensure!(m.last > m.first.0 && m.max_displacement_m > 0., "walker {id} never moved");
            rows.push(json!({"actor":id,"look":w.look,"radius_m":w.collision_radius_m.unwrap_or(0.2),
               "content_uri":geometry.uri,"content_kind":geometry.kind,"content_sha256":visit::hex(&geometry.sha256),
               "first_tick":m.first.0,"last_tick":m.last,"first_xyz":m.first.1,"max_horizontal_displacement_m":m.max_displacement_m}));
        } else {
            bail!(
                "unclassified replicated entity {id}: {:?}",
                replica.components(id).map(|(n, _)| n).collect::<Vec<_>>()
            );
        }
    }
    ensure!(
        (worlds, doors) == (1, 1) && rows.len() == patrols.len() && motion.is_empty(),
        "public population mismatch: {worlds} worlds, {doors} doors, {} walkers for {} declared patrols",
        rows.len(),
        patrols.len()
    );
    let mut report = json!({"manifest_sha256":visit::hex(&visit.digest),"declared_patrols":patrols.len(),"public_entities":replica.entities().count(),
       "role":"observer","moving_pedestrians":rows,"vehicle_actors":0,"animal_actors":0});
    if let Some((index, _)) = trace {
        report["patrol_trace"] =
            json!({"patrol_index":index,"actor":tracked.context("never sampled trace start")?,"samples":samples});
    }
    Ok(report)
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let (path, trace) = match args.as_slice() {
        [path] => (path, None),
        [path, flag, index, duration] if flag == "--track-patrol" => {
            let seconds = duration.parse()?;
            ensure!((1..=300).contains(&seconds), "observation must last 1..300 seconds");
            (path, Some((index.parse()?, seconds)))
        }
        _ => bail!("expected manifests/<digest>.json [--track-patrol INDEX SECONDS]"),
    };
    let timeout = Duration::from_secs(60 + trace.map_or(0, |(_, seconds)| seconds));
    let report = tokio::time::timeout(timeout, observe(Path::new(path), trace)).await??;
    println!("{}", serde_json::to_string_pretty(&report)?);
    Ok(())
}
