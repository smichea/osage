// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Real Paris visit processes, ordinary SDK replicas and the shared durable allocator.
use std::{
    collections::BTreeSet,
    ffi::OsStr,
    fs,
    io::{self, BufRead, BufReader, Write},
    net::SocketAddr,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::Duration,
};

use osage_credentials::{Level, TestIssuer};
use osage_sdk::{
    World, connect_websocket, hello,
    v0::{ActionRequest, ActionStatus, Role, Tier, client_message, server_message},
    with_identity,
};
use osage_world_paris::{proto, types};
use prost::Message;
use serde_json::{Map, json};
use sha2::{Digest, Sha256};
use tokio::time::{sleep, timeout};

const SERVER: &str = env!("CARGO_BIN_EXE_paris-server");

fn digest_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn fixture(root: &Path) -> PathBuf {
    fixture_with_grid(root, 12, 12)
}

fn fixture_with_grid(root: &Path, columns: usize, rows: usize) -> PathBuf {
    // A flat, content-addressed fixture for CI. The same test accepts the cooked site bundle below.
    fs::create_dir(root.join("objects")).unwrap();
    fs::create_dir(root.join("manifests")).unwrap();
    let header = serde_json::to_vec(
        &json!({"cell":0.5,"columns":columns,"rows":rows,"origin":[-3,-3],"start":[0,0,0],"patrols":[]}),
    )
    .unwrap();
    let door = serde_json::to_vec(&json!({"id":"grenelle-door","hinge":[1.,0.,1.]})).unwrap();
    let mut files = Map::new();
    for (role, ext, bytes) in [
        ("route", "json", b"{}".to_vec()),
        ("contact", "json", b"{}".to_vec()),
        ("visual", "glb", vec![]),
        ("door", "json", door),
        ("walkHeader", "json", header),
        ("walkHeights", "bin", vec![0; columns * rows * 4]),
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

// Let the child own its ephemeral port continuously, including throughout readiness
// detection. A temporary parent-side bind followed by spawn can hand two tests the same port.
fn start_gateway(cmd: &mut Command) -> (Region, SocketAddr) {
    let mut region = Region(
        cmd.args(["--listen", "127.0.0.1:0"])
            .env("NO_COLOR", "1")
            .env("RUST_LOG", "osage_server::gateway=info")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut stdout = BufReader::new(region.0.stdout.take().unwrap());
    let (ready, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut line = String::new();
        while stdout.read_line(&mut line).is_ok_and(|n| n > 0) {
            if let Some((_, fields)) = line.split_once("gateway listening (WebSocket)") {
                let addr = fields.split_whitespace().find_map(|f| f.strip_prefix("address="));
                let _ = ready.send(addr.and_then(|a| a.parse::<SocketAddr>().ok()));
                // Keep draining for the life of this child, including after its SDK joins.
                let _ = io::copy(&mut stdout, &mut io::sink());
                return;
            }
            line.clear();
        }
    });
    let address = receiver
        .recv_timeout(Duration::from_secs(15))
        .unwrap_or_else(|err| {
            panic!(
                "gateway did not report its bound WebSocket address ({err}, child {:?})",
                region.0.try_wait().unwrap()
            )
        })
        .expect("gateway readiness log contains a socket address");
    assert!(address.ip().is_loopback() && address.port() != 0, "unexpected WebSocket listener {address}");
    (region, address)
}

fn start(manifest: &Path, ledger: &Path, door: &Path, options: &[&str]) -> (Region, String) {
    let mut cmd = visit(manifest);
    cmd.arg("--entity-id-ledger").arg(ledger).arg("--visit-door-store").arg(door).args(options);
    let (region, addr) = start_gateway(&mut cmd);
    (region, format!("ws://{addr}"))
}

async fn observed(server: &mut Region, url: &str, manifest: &Path, revision: u64, open: bool) -> [u64; 3] {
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
                    .is_some_and(|d| d.id == "grenelle-door" && d.revision == revision && d.open == open)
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

async fn writer(url: &str, credential: &str) -> osage_sdk::Session {
    let hello = with_identity(hello("recover-check", "1", Role::Player, Tier::T1Minimal), credential);
    connect_websocket(url, hello).await.unwrap()
}

fn door_request(target: u64, sequence: u64, revision: u64, open: bool, epoch: Option<u64>) -> ActionRequest {
    let args = proto::DoorSet {
        id: "grenelle-door".into(),
        open: Some(open),
        expected_revision: Some(revision),
        expected_owner_epoch: epoch,
        incarnation: "recovery".into(),
    };
    ActionRequest {
        target,
        request_id: sequence,
        action: osage_world_paris::door::SET.into(),
        arguments: args.encode_to_vec(),
    }
}

async fn apply(session: &mut osage_sdk::Session, request: ActionRequest) -> osage_sdk::v0::ActionResult {
    let sequence = request.request_id;
    timeout(Duration::from_secs(8), session.send(client_message::Message::ActionRequest(request)))
        .await
        .expect("SDK action write")
        .unwrap();
    reply(session, sequence).await
}

async fn reply(session: &mut osage_sdk::Session, sequence: u64) -> osage_sdk::v0::ActionResult {
    timeout(Duration::from_secs(8), async {
        loop {
            if let Some(server_message::Message::ActionResult(reply)) =
                session.next_message().await.unwrap().unwrap().message
            {
                assert_eq!(reply.request_id, sequence);
                break reply;
            }
        }
    })
    .await
    .expect("durable door action response")
}

fn accepted(reply: osage_sdk::v0::ActionResult) -> proto::DoorState {
    assert_eq!(reply.status(), ActionStatus::Ok, "{}", reply.reason);
    proto::DoorState::decode(reply.result.as_slice()).unwrap()
}

async fn set_door(
    session: &mut osage_sdk::Session,
    target: u64,
    sequence: u64,
    expected: u64,
    open: bool,
) -> proto::DoorState {
    accepted(apply(session, door_request(target, sequence, expected, open, None)).await)
}

async fn refused(manifest: &Path, ledger: Option<&Path>, log: &Path, door: Option<&Path>, reason: &str) {
    let mut cmd = visit(manifest);
    cmd.args(["--listen", "127.0.0.1:0"]);
    if let Some(ledger) = ledger {
        cmd.arg("--entity-id-ledger").arg(ledger);
    }
    if let Some(door) = door {
        cmd.arg("--visit-door-store").arg(door);
    }
    let output = log.with_extension("stdout");
    cmd.env("RUST_LOG", "info").stderr(fs::File::create(log).unwrap()).stdout(fs::File::create(&output).unwrap());
    let mut child = Region(cmd.spawn().unwrap());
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
    assert!(!fs::read_to_string(output).unwrap().contains("gateway listening"));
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
    let first = observed(&mut a, &first_url, &manifest, 0, false).await;
    let (mut b, second_url) =
        start(&manifest, &ledger, &root.join("b.door"), &["--visit-spatial-interest", "--visit-fixed-walk"]);
    let second = observed(&mut b, &second_url, &manifest, 0, false).await;
    assert!(first.iter().all(|id| (1001..=1032).contains(id)));
    assert!(second.iter().all(|id| (1033..=1064).contains(id)));
    assert_eq!(first.into_iter().chain(second).collect::<BTreeSet<_>>().len(), 6);
    println!(
        "{} world/door/owned avatar: {first:?}, {second:?}",
        manifest.file_name().and_then(OsStr::to_str).unwrap()
    );

    let other = root.join("other.ids");
    osage_server::entity_ids::initialize(&other, "other-world", 1000, 32.try_into().unwrap()).unwrap();
    refused(&manifest, Some(&other), &root.join("wrong.log"), None, "world mismatch").await;
    let missing = root.join("missing.ids");
    refused(&manifest, Some(&missing), &root.join("missing.log"), None, "missing.ids").await;
    assert!(!missing.exists());
    let damaged = root.join("damaged.ids");
    fs::copy(&ledger, &damaged).unwrap();
    fs::OpenOptions::new().append(true).open(&damaged).unwrap().write_all(b"109").unwrap();
    refused(&manifest, Some(&damaged), &root.join("damaged.log"), None, "incomplete entity ID reservation").await;
}

#[tokio::test]
async fn killed_paris_restores_its_door_and_replays_the_original_target() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let manifest = std::env::var_os("OSAGE_ID_TEST_MANIFEST").map(PathBuf::from).unwrap_or_else(|| fixture(root));
    let ledger = root.join("paris.ids");
    let door = root.join("door.json");
    // Previous versions stored the state and writers, without an entity identity.
    fs::write(&door, br#"{"revision":9,"open":false,"writers":{}}"#).unwrap();
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
    let opts = ["--trust-dev-issuer", "--visit-spatial-interest", "--visit-fixed-walk"];
    let credential =
        TestIssuer::insecure_dev().issue("osage-paris", "door-writer", Level::A1, Duration::from_secs(300)).unwrap();
    let (mut a, url) = start(&manifest, &ledger, &door, &opts);
    let first = observed(&mut a, &url, &manifest, 9, false).await;
    let mut original = writer(&url, &credential).await;
    let opened = set_door(&mut original, first[1], 1, 9, true).await;
    assert_eq!((opened.revision, opened.open), (10, true));
    drop(a); // SIGKILL; the writer did not run a graceful shutdown.
    let (mut b, url) = start(&manifest, &ledger, &door, &opts);
    let recovered = observed(&mut b, &url, &manifest, 10, true).await;
    assert_eq!(first[1], recovered[1]);
    assert!(recovered[0] > 1032 && recovered[2] > 1032);
    let mut returning = writer(&url, &credential).await;
    let closed = set_door(&mut returning, first[1], 2, 10, false).await;
    assert_eq!((closed.revision, closed.open), (11, false));
    assert_eq!(set_door(&mut returning, first[1], 1, 9, true).await, opened);
    assert_eq!(observed(&mut b, &url, &manifest, 11, false).await[1], first[1]);
    println!(
        "recovered door {} at revision 10; retry returned 10 after close at 11. World/door/avatar {first:?} -> {recovered:?}",
        first[1]
    );
    drop(b);
    let other = root.join("independent.ids");
    osage_server::entity_ids::initialize(&other, "osage-paris", 10000, 32.try_into().unwrap()).unwrap();
    refused(&manifest, Some(&other), &root.join("independent.log"), Some(&door), "door journal does not belong").await;
    refused(&manifest, None, &root.join("no-ledger.log"), Some(&door), "requires its original entity ID ledger").await;
    let copy = root.join("forked-door.json");
    fs::copy(&door, &copy).unwrap();
    refused(&manifest, Some(&ledger), &root.join("forked.log"), Some(&copy), "door journal does not belong").await;
    let mut out_of_range: serde_json::Value = serde_json::from_slice(&fs::read(&door).unwrap()).unwrap();
    out_of_range["identity"]["entity"] = json!(u64::MAX);
    fs::write(&door, serde_json::to_vec(&out_of_range).unwrap()).unwrap();
    refused(&manifest, Some(&ledger), &root.join("range.log"), Some(&door), "door journal does not belong").await;
    let blocked = root.join("unwritable.json");
    fs::create_dir(root.join("unwritable.json.pending")).unwrap();
    refused(&manifest, Some(&ledger), &root.join("io.log"), Some(&blocked), "cannot publish durable visit door").await;
    assert!(!blocked.exists());
}

#[path = "support/door_transfer.rs"]
mod door_transfer;

#[path = "support/walker_handoff.rs"]
mod walker_handoff;

#[path = "support/bollard.rs"]
mod bollard;
