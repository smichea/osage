// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Real Paris visit processes, ordinary SDK replicas and the shared durable allocator.
use std::{
    collections::BTreeSet,
    ffi::OsStr,
    fs,
    io::Write,
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::Duration,
};

use osage_sdk::{
    World, connect_websocket, hello,
    v0::{Role, Tier},
};
use osage_world_paris::{proto, types};
use serde_json::{Map, json};
use sha2::{Digest, Sha256};
use tokio::time::{sleep, timeout};

const SERVER: &str = env!("CARGO_BIN_EXE_paris-server");

fn digest_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn fixture(root: &Path) -> PathBuf {
    // A flat, content-addressed fixture for CI. The same test accepts the cooked site bundle below.
    fs::create_dir(root.join("objects")).unwrap();
    fs::create_dir(root.join("manifests")).unwrap();
    let header =
        serde_json::to_vec(&json!({"cell":0.5,"columns":12,"rows":12,"origin":[-3,-3],"start":[0,0,0],"patrols":[]}))
            .unwrap();
    let door = serde_json::to_vec(&json!({"id":"grenelle-door","hinge":[1.,0.,1.]})).unwrap();
    let mut files = Map::new();
    for (role, ext, bytes) in [
        ("route", "json", b"{}".to_vec()),
        ("contact", "json", b"{}".to_vec()),
        ("visual", "glb", vec![]),
        ("door", "json", door),
        ("walkHeader", "json", header),
        ("walkHeights", "bin", vec![0; 12 * 12 * 4]),
    ] {
        let hash = digest_hex(&bytes);
        let path = format!("objects/{hash}.{ext}");
        fs::write(root.join(&path), &bytes).unwrap();
        files.insert(role.into(), json!({"path":path,"sha256":hash,"bytes":bytes.len()}));
    }
    let bytes = serde_json::to_vec(&json!({"version":1,"scene":"grenelle-ground","files":files})).unwrap();
    let path = root.join(format!("manifests/{}.json", digest_hex(&bytes)));
    fs::write(&path, bytes).unwrap();
    path
}

fn visit(manifest: &Path) -> Command {
    let mut cmd = Command::new(SERVER);
    cmd.arg("--visit-manifest").arg(manifest).args(["--content-url", "http://127.0.0.1/", "--webtransport", "off"]);
    cmd
}

struct Region(Child);
impl Drop for Region {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start(manifest: &Path, ledger: &Path, door: &Path, options: &[&str]) -> (Region, String) {
    let addr = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let child = visit(manifest)
        .arg("--entity-id-ledger")
        .arg(ledger)
        .arg("--visit-door-store")
        .arg(door)
        .args(options)
        .args(["--listen", &addr.to_string()])
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    (Region(child), format!("ws://{addr}"))
}

async fn observed(server: &mut Region, url: &str, manifest: &Path) -> [u64; 3] {
    let expected = Sha256::digest(fs::read(manifest).unwrap());
    timeout(Duration::from_secs(15), async {
        let mut session = loop {
            assert!(server.0.try_wait().unwrap().is_none(), "Paris region exited before its SDK join");
            if let Ok(s) = connect_websocket(url, hello("visit-id-check", "1", Role::Player, Tier::T1Minimal)).await {
                break s;
            }
            sleep(Duration::from_millis(20)).await;
        };
        assert_eq!(session.welcome().world.as_ref().unwrap().name, "osage-paris");
        let identity = session.welcome().identity.as_ref().unwrap().per_world_id.clone();
        let mut world = World::new(session.welcome());
        loop {
            world.apply(&session.next_message().await.unwrap().unwrap());
            let section = world.entities().find(|id| {
                world.get::<proto::World>(*id, types::WORLD).is_some_and(|w| w.manifest_sha256 == expected[..])
            });
            let door = world.entities().find(|id| {
                world
                    .get::<proto::DoorState>(*id, types::DOOR)
                    .is_some_and(|d| d.id == "grenelle-door" && d.revision == 0)
            });
            let avatar = world
                .controlled_by(&identity)
                .filter(|id| world.get::<proto::Walker>(*id, types::WALKER).is_some_and(|w| !w.passer_by));
            if let (Some(section), Some(door), Some(avatar)) = (section, door, avatar) {
                return [section, door, avatar];
            }
        }
    })
    .await
    .expect("manifest, shared door and owned walker on the public SDK")
}

async fn refused(manifest: &Path, ledger: &Path, log: &Path, reason: &str) {
    let mut cmd = visit(manifest);
    cmd.arg("--entity-id-ledger").arg(ledger).args(["--listen", "127.0.0.1:0"]);
    let mut child = Region(cmd.stderr(fs::File::create(log).unwrap()).stdout(Stdio::null()).spawn().unwrap());
    let status = timeout(Duration::from_secs(8), async {
        loop {
            if let Some(status) = child.0.try_wait().unwrap() {
                break status;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("invalid ID ledger must prevent the visit from serving");
    assert!(!status.success());
    let error = fs::read_to_string(log).unwrap();
    assert!(error.contains(reason), "{error}");
}

#[tokio::test]
async fn paris_visits_publish_disjoint_world_door_and_avatar_ids() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let manifest = std::env::var_os("OSAGE_ID_TEST_MANIFEST").map(PathBuf::from).unwrap_or_else(|| fixture(root));
    let ledger = root.join("paris.ids");
    let created = visit(&manifest).arg("--create-entity-id-ledger").arg(&ledger).args(["1000", "32"]).output().unwrap();
    assert!(created.status.success(), "{}", String::from_utf8_lossy(&created.stderr));
    let (mut a, first_url) = start(&manifest, &ledger, &root.join("a.door"), &[]);
    let first = observed(&mut a, &first_url, &manifest).await;
    let (mut b, second_url) =
        start(&manifest, &ledger, &root.join("b.door"), &["--visit-spatial-interest", "--visit-fixed-walk"]);
    let second = observed(&mut b, &second_url, &manifest).await;
    assert!(first.iter().all(|id| (1001..=1032).contains(id)));
    assert!(second.iter().all(|id| (1033..=1064).contains(id)));
    assert_eq!(first.into_iter().chain(second).collect::<BTreeSet<_>>().len(), 6);
    println!(
        "{} world/door/owned avatar: {first:?}, {second:?}",
        manifest.file_name().and_then(OsStr::to_str).unwrap()
    );

    let other = root.join("other.ids");
    osage_server::entity_ids::initialize(&other, "other-world", 1000, 32.try_into().unwrap()).unwrap();
    refused(&manifest, &other, &root.join("wrong.log"), "world mismatch").await;
    let missing = root.join("missing.ids");
    refused(&manifest, &missing, &root.join("missing.log"), "missing.ids").await;
    assert!(!missing.exists());
    let damaged = root.join("damaged.ids");
    fs::copy(&ledger, &damaged).unwrap();
    fs::OpenOptions::new().append(true).open(&damaged).unwrap().write_all(b"109").unwrap();
    refused(&manifest, &damaged, &root.join("damaged.log"), "incomplete entity ID reservation").await;
}
