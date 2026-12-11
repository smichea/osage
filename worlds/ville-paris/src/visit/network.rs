// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{Door, window};
use anyhow::{Context, Result, bail, ensure};
use crossbeam_channel::Sender;
use osage_sdk::{
    World, connect, hello,
    v0::{Role, Tier, server_message},
};
use osage_world_paris::proto;
use serde::Deserialize;
use serde_json::json;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

pub(super) enum Update {
    Scene { visual: String, door: Door, route: window::Route },
    State(serde_json::Value),
    Offline(String),
}

#[derive(Deserialize)]
struct FileEntry {
    path: String,
    bytes: u64,
    sha256: String,
}

#[derive(Deserialize)]
struct Manifest {
    version: u32,
    scene: String,
    files: HashMap<String, FileEntry>,
}

fn get(agent: &ureq::Agent, url: &str, limit: u64) -> Result<Vec<u8>> {
    Ok(agent.get(url).call()?.body_mut().with_config().limit(limit).read_to_vec()?)
}

fn load(base: &str, digest: &str, dir: &Path) -> Result<Update> {
    let base = base.trim_end_matches('/');
    ensure!(base.starts_with("http://") || base.starts_with("https://"), "missing HTTP content root");
    let http: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(20))).build().into();
    let raw = get(&http, &format!("{base}/manifests/{digest}.json"), 128 * 1024)?;
    ensure!(crate::bench::sha(&raw) == digest, "visit manifest hash mismatch");
    let manifest: Manifest = serde_json::from_slice(&raw)?;
    ensure!(manifest.version == 1 && manifest.scene == "grenelle-ground", "unsupported visit");
    let fetch = |role: &str| -> Result<Vec<u8>> {
        let entry = manifest.files.get(role).context("missing visit file")?;
        ensure!(
            entry.path.split('/').all(|s| !s.is_empty()
                && s != "."
                && s != ".."
                && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))),
            "invalid visit file path"
        );
        ensure!(entry.bytes <= 128 * 1024 * 1024, "visit file exceeds native pilot budget");
        let bytes = get(&http, &format!("{base}/{}", entry.path), entry.bytes)?;
        ensure!(
            bytes.len() as u64 == entry.bytes && crate::bench::sha(&bytes) == entry.sha256,
            "{role} hash or size mismatch"
        );
        Ok(bytes)
    };
    let visual = fetch("visual")?;
    #[derive(Deserialize)]
    struct RouteFile {
        scene_sha256: String,
        route: Vec<window::Waypoint>,
    }
    let path: RouteFile = serde_json::from_slice(&fetch("route")?)?;
    let contact: serde_json::Value = serde_json::from_slice(&fetch("contact")?)?;
    let expected = &manifest.files["visual"].sha256;
    ensure!(
        &path.scene_sha256 == expected && contact["scene_sha256"].as_str() == Some(expected),
        "mismatched visit scene"
    );
    let route = window::Route::new(path.route)?;
    let door: Door = serde_json::from_slice(&fetch("door")?)?;
    ensure!(door.id == "grenelle-door", "unexpected visit object");
    let file = format!("{digest}.glb");
    fs::write(dir.join(&file), visual)?;
    Ok(Update::Scene { visual: file, door, route })
}

async fn observe(url: &str, dir: &Path, tx: &Sender<Update>) -> Result<()> {
    let mut session =
        connect(url, hello("ville-paris-visit", env!("CARGO_PKG_VERSION"), Role::Observer, Tier::T2Standard)).await?;
    let transport = format!("{:?}", session.transport());
    let welcome = session.welcome();
    let base = welcome.world.as_ref().context("missing world descriptor")?.content_base_url.clone();
    let mut world = World::new(welcome);
    ensure!(world.types().id("paris.door/1").is_some(), "world has no shared door");
    let mut manifest = Vec::new();
    let mut last = None;
    while let Some(message) = session.next_message().await {
        let message = message?;
        if matches!(message.message, Some(server_message::Message::Goodbye(_))) {
            break;
        }
        if world.apply(&message).is_empty() {
            continue;
        }
        let Some(about) = world.entities().find_map(|id| world.get::<proto::World>(id, "paris.world/1")) else {
            continue;
        };
        ensure!(about.manifest_sha256.len() == 32, "world has no Grenelle manifest");
        if manifest != about.manifest_sha256 {
            manifest = about.manifest_sha256;
            let hash = crate::bench::hex(&manifest);
            let root = base.clone();
            let path = dir.to_owned();
            let scene = tokio::task::spawn_blocking(move || load(&root, &hash, &path)).await??;
            tx.send(scene)?;
            last = None;
        }
        if let Some((entity, state)) = world.entities().find_map(|id| {
            let state = world.get::<proto::DoorState>(id, "paris.door/1")?;
            (state.id == "grenelle-door").then_some((id, state))
        }) {
            let current = (entity, state.open, state.revision);
            if last != Some(current) {
                tx.send(Update::State(json!({"connected":true,"entity":entity.to_string(),"id":state.id,"open":state.open,
                    "revision":state.revision.to_string(),"manifest_sha256":crate::bench::hex(&manifest),"transport":transport})))?;
                last = Some(current);
            }
        } else if last.take().is_some() {
            tx.send(Update::Offline("door left scope".into()))?;
        }
    }
    bail!("gateway disconnected")
}

pub(crate) fn start(url: &str, watch: bool) -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path: PathBuf = dir.path().into();
    let endpoint = url.to_owned();
    let (tx, rx) = crossbeam_channel::bounded(16);
    std::thread::Builder::new().name("visit-observer".into()).spawn(move || {
        let runtime = tokio::runtime::Runtime::new()?;
        loop {
            let result = runtime.block_on(observe(&endpoint, &path, &tx));
            let reason = result.err().map_or_else(|| "disconnected".into(), |e| format!("{e:#}"));
            if tx.send(Update::Offline(reason)).is_err() {
                break;
            }
            std::thread::sleep(Duration::from_secs(1));
        }
        Ok::<_, anyhow::Error>(())
    })?;
    if watch {
        for update in rx {
            match update {
                Update::Scene { .. } => {}
                Update::State(value) => println!("{value}"),
                Update::Offline(reason) => println!("{}", json!({"connected":false,"reason":reason})),
            }
        }
        Ok(())
    } else {
        window::run(dir.path(), rx)
    }
}
