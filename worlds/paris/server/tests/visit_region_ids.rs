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
    fixture_with_patrols(root, columns, rows, json!([]))
}

fn fixture_with_patrols(root: &Path, columns: usize, rows: usize, patrols: serde_json::Value) -> PathBuf {
    // A flat, content-addressed fixture for CI. The same test accepts the cooked site bundle below.
    fs::create_dir(root.join("objects")).unwrap();
    fs::create_dir(root.join("manifests")).unwrap();
    let header = serde_json::to_vec(
        &json!({"cell":0.5,"columns":columns,"rows":rows,"origin":[-3,-3],"start":[0,0,0],"patrols":patrols}),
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
    let (region, address, _) = start_with_links(cmd);
    (region, address)
}

fn start_with_links(cmd: &mut Command) -> (Region, SocketAddr, Option<SocketAddr>) {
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
        let mut link = None;
        while stdout.read_line(&mut line).is_ok_and(|n| n > 0) {
            if let Some(address) = line.strip_prefix("bollard listening ") {
                link = Some(address.trim().parse::<SocketAddr>().unwrap());
            }
            if let Some((_, fields)) = line.split_once("gateway listening (WebSocket)") {
                let addr = fields.split_whitespace().find_map(|f| f.strip_prefix("address="));
                let _ = ready.send(addr.and_then(|a| a.parse::<SocketAddr>().ok()).map(|addr| (addr, link)));
                // Keep draining for the life of this child, including after its SDK joins.
                let _ = io::copy(&mut stdout, &mut io::sink());
                return;
            }
            line.clear();
        }
    });
    let (address, link) = receiver
        .recv_timeout(Duration::from_secs(15))
        .unwrap_or_else(|err| {
            panic!(
                "gateway did not report its bound WebSocket address ({err}, child {:?})",
                region.0.try_wait().unwrap()
            )
        })
        .expect("gateway readiness log contains a socket address");
    assert!(address.ip().is_loopback() && address.port() != 0, "unexpected WebSocket listener {address}");
    (region, address, link)
}

fn start(manifest: &Path, ledger: &Path, door: &Path, options: &[&str]) -> (Region, String) {
    let mut cmd = visit(manifest);
    cmd.arg("--entity-id-ledger").arg(ledger).arg("--visit-door-store").arg(door).args(options);
    let (region, addr) = start_gateway(&mut cmd);
    (region, format!("ws://{addr}"))
}

fn start_id_service(manifest: &Path, ledger: &Path, address: &str) -> (Region, serde_json::Value) {
    let mut child = Region(
        visit(manifest)
            .arg("--serve-entity-id-ledger")
            .arg(ledger)
            .arg(address)
            .env("RUST_LOG", "error")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut stdout = BufReader::new(child.0.stdout.take().unwrap());
    let mut line = String::new();
    stdout.read_line(&mut line).unwrap();
    let source = serde_json::from_str(line.strip_prefix("entity ID source ").expect("ledger service ready")).unwrap();
    (child, source)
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
        let descriptor = session.welcome().world.as_ref().unwrap();
        assert_eq!(descriptor.name, "osage-paris");
        assert_eq!(descriptor.content_base_url, "http://127.0.0.1/");
        assert!(descriptor.earth_frame.is_none());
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
async fn visit_rejects_rehashed_frame_disagreements() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let path = fixture(root);
    let mut m: serde_json::Value = serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
    let route = br#"{"height_controls":{"vertical_datum_m":36.78}}"#;
    let hash = digest_hex(route);
    let file = format!("objects/{hash}.json");
    fs::write(root.join(&file), route).unwrap();
    m["files"]["route"] = json!({"path":file,"sha256":hash,"bytes":route.len()});
    let frame = json!({"horizontal":"WGS84-local-tangent","latitude_deg":48.8557191467,
        "longitude_deg":2.28755943222,"axes":["east","up","south"],"units":"m",
        "vertical":"NGF-IGN69","origin_height_m":36.78});
    for (field, wrong) in [
        ("axes", json!(["east", "north", "up"])),
        ("origin_height_m", json!(37.78)),
        ("vertical", json!("ellipsoid")),
        ("latitude_deg", json!(48.85)),
    ] {
        m["frame"] = frame.clone();
        m["frame"][field] = wrong;
        let bytes = serde_json::to_vec(&m).unwrap();
        let path = root.join(format!("manifests/{}.json", digest_hex(&bytes)));
        fs::write(&path, bytes).unwrap();
        refused(&path, None, &root.join("frame.log"), None, "incompatible Grenelle frame").await;
    }
}

#[tokio::test]
async fn visit_admission_at_a_remote_id_block_boundary() {
    for (stall_ms, ahead) in [(0, true), (0, false), (120, false), (120, true)] {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let manifest = fixture(root);
        let ledger = root.join("authority.ids");
        osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 8.try_into().unwrap()).unwrap();
        let (_authority, source) = start_id_service(&manifest, &ledger, "127.0.0.1:0");
        let descriptor = root.join("source.json");
        fs::write(&descriptor, serde_json::to_vec(&source).unwrap()).unwrap();
        let mut cmd = visit(&manifest);
        cmd.arg("--entity-id-source").arg(&descriptor).arg("--visit-door-store").arg(root.join("door.json"));
        if ahead {
            cmd.arg("--entity-id-prefetch");
        }
        let (mut region, addr) = start_gateway(&mut cmd);
        let url = format!("ws://{addr}");
        let mut avatar = 0;
        let mut fixed = None;
        for boundary in [1008, 1016, 1024] {
            while avatar < boundary {
                let [world, door, next] = observed(&mut region, &url, &manifest, 0, false).await;
                assert_eq!(*(fixed.get_or_insert((world, door))), (world, door));
                assert!(next > avatar && next <= boundary);
                avatar = next;
            }
            // Give the control and contention cases the same quiet window.
            sleep(Duration::from_millis(100)).await;
            let file = fs::OpenOptions::new().read(true).write(true).open(&ledger).unwrap();
            file.lock().unwrap();
            let ceiling: u64 = fs::read_to_string(&ledger).unwrap().lines().last().unwrap().parse().unwrap();
            assert_eq!(ceiling, if ahead { boundary + 8 } else { boundary });
            let release = (stall_ms > 0).then(|| {
                tokio::spawn(async move {
                    sleep(Duration::from_millis(stall_ms)).await;
                    drop(file);
                })
            });
            let now = std::time::Instant::now();
            let [world, door, next] = observed(&mut region, &url, &manifest, 0, false).await;
            let elapsed = now.elapsed();
            if let Some(task) = release {
                task.await.unwrap();
            }
            assert_eq!(fixed, Some((world, door)));
            assert_eq!(next, boundary + 1);
            avatar = next;
            println!("Paris lookahead={ahead} stall_ms={stall_ms} avatar={avatar} SDK admission={elapsed:?}");
        }
        assert_eq!(fs::read_to_string(&ledger).unwrap().lines().last(), Some("1032"));
    }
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
    let through = || fs::read_to_string(&ledger).unwrap().lines().last().unwrap().parse::<u64>().unwrap();
    let first = observed(&mut a, &first_url, &manifest, 0, false).await;
    let first_end = through();
    let (mut b, second_url) =
        start(&manifest, &ledger, &root.join("b.door"), &["--visit-spatial-interest", "--visit-fixed-walk"]);
    let second = observed(&mut b, &second_url, &manifest, 0, false).await;
    let second_end = through();
    if std::env::var_os("OSAGE_ID_TEST_MANIFEST").is_none() {
        assert_eq!((first_end, second_end), (1032, 1064));
    }
    for (start, end, ids) in [(1000, first_end, first), (first_end, second_end, second)] {
        assert!(end > start && (end - start).is_multiple_of(32));
        assert!(ids.iter().all(|&id| start < id && id <= end));
        // The player is admitted after the world, door and all admitted patrols.
        assert!(ids[2] > end - 32);
    }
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

#[path = "support/district_load.rs"]
mod district_load;

#[tokio::test]
async fn cold_patrol_resumes_on_the_return_leg() {
    use osage_sdk::{components, types as core};

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let manifest = fixture_with_patrols(root, 68, 12, json!([[[0, -2], [28, -2]]]));
    // Thirty seconds at 1.4 m/s puts the walker halfway back.
    let (_region, address) = start_gateway(visit(&manifest).args(["--visit-patrol-tick", "900"]));
    let url = format!("ws://{address}");
    timeout(Duration::from_secs(10), async {
        let mut session =
            connect_websocket(&url, hello("cold-walk", "1", Role::Player, Tier::T1Minimal)).await.unwrap();
        let mut world = World::new(session.welcome());
        let mut first = None;
        loop {
            world.apply(&session.next_message().await.unwrap().unwrap());
            for id in world.entities() {
                if world.get::<proto::Walker>(id, types::WALKER).is_some_and(|w| w.passer_by)
                    && let Some(at) =
                        world.get::<components::Transform>(id, core::TRANSFORM).and_then(|t| t.translation)
                {
                    let x = *first.get_or_insert(at.x);
                    assert!((11.0..=14.01).contains(&x), "unexpected cold start {x}");
                    if at.x < x - 0.1 {
                        return;
                    }
                }
            }
        }
    })
    .await
    .expect("SDK observes return motion");
}

#[tokio::test]
async fn resident_roster_preserves_authored_slots_across_a_kill() {
    use osage_sdk::{components, types as core};

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    // The middle resident is off the grid. The third must never inherit its ID.
    let manifest =
        fixture_with_patrols(root, 68, 12, json!([[[0, -2], [28, -2]], [[90, 0], [100, 0]], [[0, 2], [28, 2]]]));
    let ledger = root.join("visit.ids");
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 2.try_into().unwrap()).unwrap();
    let store = root.join("residents.json");
    let mut previous = None;
    for (flag, tick, expected) in [("--create-visit-residents", "0", 0.), ("--visit-residents", "900", 14.)] {
        let mut cmd = visit(&manifest);
        cmd.arg("--entity-id-ledger").arg(&ledger).arg(flag).arg(&store).args(["--visit-patrol-tick", tick]);
        let (_region, address) = start_gateway(&mut cmd);
        let ids = timeout(Duration::from_secs(10), async {
            let mut session =
                connect_websocket(&format!("ws://{address}"), hello("resident", "1", Role::Player, Tier::T1Minimal))
                    .await
                    .unwrap();
            let mut world = World::new(session.welcome());
            loop {
                world.apply(&session.next_message().await.unwrap().unwrap());
                let mut slots = [0; 2];
                for id in world.entities() {
                    if let Some(walker) = world.get::<proto::Walker>(id, types::WALKER).filter(|w| w.passer_by)
                        && let Some(at) =
                            world.get::<components::Transform>(id, core::TRANSFORM).and_then(|t| t.translation)
                    {
                        assert_eq!(walker.look, id);
                        assert!((at.x - expected).abs() < 3., "unexpected x {}", at.x);
                        slots[usize::from(at.z > 0.)] = id;
                    }
                }
                if !slots.contains(&0) {
                    return slots;
                }
            }
        })
        .await
        .expect("both reachable residents");
        let bytes = fs::read(&store).unwrap();
        let data: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        let saved = data["roster"]["residents"].as_array().unwrap();
        assert_eq!(saved.len(), 3);
        assert_eq!(saved[0], ids[0]);
        assert_eq!(saved[2], ids[1]);
        assert!(ids[1] > ids[0] + 1);
        let current = (ids, bytes);
        if let Some(old) = &previous {
            assert_eq!(old, &current);
        }
        previous = Some(current);
    }
}

#[tokio::test]
async fn resident_index_restores_the_same_512_patrols_as_uninterrupted_walking() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    // Parallel routes, with enough separation to keep the checkpoint cadence fixed.
    let patrols: Vec<_> = (0..512)
        .map(|i| {
            let x = 4 + 8 * (i % 16);
            let z = 4 + 2 * (i / 16);
            [[x, z], [x + 6, z]]
        })
        .collect();
    let manifest = fixture_with_patrols(root, 272, 148, json!(patrols));
    let clock = root.join("tick");
    let mut baseline = None;
    for restart in [0_u64, 30, 60] {
        let ledger = root.join(format!("ids-{restart}"));
        let store = root.join(format!("roster-{restart}"));
        osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 1024.try_into().unwrap()).unwrap();
        // Stop at the first saved group. Recover either immediately or at
        // the inclusive end of the replay window. Release one more tick
        // after replay to observe the new process through the SDK.
        for start in std::iter::once(0).chain((restart != 0).then_some(restart)) {
            let saved = if restart != 0 && start == 0 { 30 } else { 60 };
            let end = saved.max(start + 1);
            fs::write(&clock, start.to_string()).unwrap();
            let flag = if start == 0 { "--create-visit-residents" } else { "--visit-residents" };
            let mut cmd = visit(&manifest);
            cmd.arg("--entity-id-ledger")
                .arg(&ledger)
                .arg(flag)
                .arg(&store)
                .args(["--visit-fixed-walk", "--visit-resident-checkpoints", "--region-tick-file"])
                .arg(&clock);
            let launched = std::time::Instant::now();
            let (_region, address) = start_gateway(&mut cmd);
            timeout(Duration::from_secs(30), async {
                let mut session =
                    connect_websocket(&format!("ws://{address}"), hello("group", "1", Role::Observer, Tier::T1Minimal))
                        .await
                        .unwrap();
                let mut world = World::new(session.welcome());
                let roster: serde_json::Value = serde_json::from_slice(&fs::read(&store).unwrap()).unwrap();
                let first = roster["roster"]["residents"][0].as_u64().unwrap();
                let staged = root.join("next");
                fs::write(&staged, end.to_string()).unwrap();
                fs::rename(staged, &clock).unwrap();
                while world.tick() < end {
                    world.apply(&session.next_message().await.unwrap().unwrap());
                }
                assert!(world.get::<proto::Walker>(first, types::WALKER).is_some_and(|w| w.passer_by));
                if start != 0 {
                    eprintln!("restarted at {start}, SDK tick {end} after {:?}", launched.elapsed());
                }
            })
            .await
            .expect("group release");
            let record: serde_json::Value = serde_json::from_slice(&fs::read(&store).unwrap()).unwrap();
            assert_eq!(record["roster"]["epoch"]["latest"], saved);
            let group = &record["roster"]["group"];
            assert_eq!(group.as_object().unwrap().len(), 512);
            if saved == 60 {
                let digest = digest_hex(&serde_json::to_vec(group).unwrap());
                eprintln!("restart={restart} group at tick {saved} sha256={digest}");
                assert_eq!(baseline.get_or_insert_with(|| digest.clone()), &digest);
            }
        }
    }
}

#[tokio::test]
async fn resident_clock_recovers_from_the_first_release_across_two_kills() {
    check_cold_clock("--visit-resident-clock").await;
}

#[tokio::test]
async fn resident_checkpoints_expire_into_the_cold_timetable() {
    check_cold_clock("--visit-resident-checkpoints").await;
}

async fn check_cold_clock(timing: &str) {
    use osage_sdk::{components, types as core};

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let manifest = fixture_with_patrols(root, 68, 12, json!([[[0, -2], [28, -2]]]));
    let ledger = root.join("visit.ids");
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 8.try_into().unwrap()).unwrap();
    let clock = root.join("tick");
    let store = root.join("roster");
    let mut resident = None;
    for (start, x, direction) in [(100_u64, 0., 1.), (1000, 14., -1.), (1300, 0., 1.)] {
        fs::write(&clock, start.to_string()).unwrap();
        let flag = if resident.is_none() { "--create-visit-residents" } else { "--visit-residents" };
        let mut cmd = visit(&manifest);
        cmd.arg("--entity-id-ledger")
            .arg(&ledger)
            .arg(flag)
            .arg(&store)
            .args(["--visit-fixed-walk", timing, "--region-tick-file"])
            .arg(&clock);
        let (_region, address) = start_gateway(&mut cmd);
        timeout(Duration::from_secs(10), async {
            let mut session =
                connect_websocket(&format!("ws://{address}"), hello("timed", "1", Role::Player, Tier::T1Minimal))
                    .await
                    .unwrap();
            let mut world = World::new(session.welcome());
            for steps in [6, 12] {
                let staged = root.join("next");
                fs::write(&staged, (start + steps).to_string()).unwrap();
                fs::rename(staged, &clock).unwrap();
                while world.tick() < start + steps {
                    world.apply(&session.next_message().await.unwrap().unwrap());
                }
                let id = world
                    .entities()
                    .find(|&id| world.get::<proto::Walker>(id, types::WALKER).is_some_and(|w| w.passer_by))
                    .unwrap();
                assert_eq!(*resident.get_or_insert(id), id);
                let at = world.get::<components::Transform>(id, core::TRANSFORM).unwrap().translation.unwrap();
                let expected = x + direction * 1.4 * steps as f32 / 30.;
                assert!(
                    (at.x - expected).abs() < 0.001,
                    "release {start} + {steps}, got {}, expected {expected}",
                    at.x
                );
            }
        })
        .await
        .expect("resident after shared release");
        let record: serde_json::Value = serde_json::from_slice(&fs::read(&store).unwrap()).unwrap();
        assert_eq!(record["roster"]["epoch"]["origin"], 100);
        assert_eq!(record["roster"]["epoch"]["latest"], start);
    }
}

#[tokio::test]
async fn resident_stops_keep_the_same_departures_after_a_kill_at_each_end() {
    use osage_sdk::{components, types as core};

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let manifest = fixture_with_patrols(
        root,
        68,
        12,
        json!([
            {"ends":[[0,-2],[1.4,-2]],"collision_radius_m":0.2,"dwell_ticks":[12,24]},
            [[0,2],[28,2]]
        ]),
    );
    let mut baseline = std::collections::BTreeMap::<u64, f32>::new();
    for restart in [false, true] {
        let ledger = root.join(format!("visit-{restart}.ids"));
        osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 8.try_into().unwrap()).unwrap();
        let clock = root.join("tick");
        let store = root.join(format!("roster-{restart}"));
        let mut identity = None;
        let starts: &[u64] = if restart { &[0, 42, 90] } else { &[0] };
        for &start in starts {
            fs::write(&clock, start.to_string()).unwrap();
            let flag = if start == 0 { "--create-visit-residents" } else { "--visit-residents" };
            let mut cmd = visit(&manifest);
            cmd.arg("--entity-id-ledger")
                .arg(&ledger)
                .arg(flag)
                .arg(&store)
                .args(["--visit-fixed-walk", "--visit-resident-clock", "--region-tick-file"])
                .arg(&clock);
            let (_region, address) = start_gateway(&mut cmd);
            timeout(Duration::from_secs(12), async {
                let mut session =
                    connect_websocket(&format!("ws://{address}"), hello("dwell", "1", Role::Player, Tier::T1Minimal))
                        .await
                        .unwrap();
                let mut world = World::new(session.welcome());
                let end = starts.iter().copied().find(|&t| t > start).unwrap_or(108);
                for t in [30_u64, 36, 48, 54, 55, 60, 84, 87, 94, 96, 97, 108] {
                    if t <= start || t >= end && end != 108 {
                        continue;
                    }
                    let staged = root.join("next");
                    fs::write(&staged, t.to_string()).unwrap();
                    fs::rename(staged, &clock).unwrap();
                    while world.tick() < t {
                        world.apply(&session.next_message().await.unwrap().unwrap());
                    }
                    let mut poses = [None; 2];
                    for id in world.entities() {
                        if world.get::<proto::Walker>(id, types::WALKER).is_some_and(|w| w.passer_by) {
                            let at =
                                world.get::<components::Transform>(id, core::TRANSFORM).unwrap().translation.unwrap();
                            poses[usize::from(at.z > 0.)] = Some((id, at.x));
                        }
                    }
                    let [(id, x), (_, other)] = poses.map(Option::unwrap);
                    assert_eq!(*identity.get_or_insert(id), id);
                    let walking = match t {
                        ..=54 => 30,
                        55..=84 => 84 - t,
                        85..=96 => 0,
                        _ => t - 96,
                    };
                    let expected = 1.4 * walking as f32 / 30.;
                    assert!((x - expected).abs() < 0.001, "restart {restart}, tick {t}, x {x}, expected {expected}");
                    assert!((other - 1.4 * t as f32 / 30.).abs() < 0.001);
                    if restart {
                        assert!((x - baseline[&t]).abs() < 0.001);
                    } else {
                        baseline.insert(t, x);
                    }
                }
            })
            .await
            .expect("timed departures");
        }
    }
}

#[tokio::test]
async fn resident_detour_preserves_the_delayed_departure() {
    use osage_sdk::{components, types as core};

    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    // The first walker stops on the second walker's straight line for ten seconds.
    let manifest = fixture_with_patrols(
        root,
        24,
        12,
        json!([
            {"ends":[[2.8,-1.4],[2.8,0]],"collision_radius_m":0.2,"dwell_ticks":[0,300]},
            {"ends":[[0,0],[5.6,0]],"collision_radius_m":0.2,"dwell_ticks":[0,90]}
        ]),
    );
    let mut baseline = std::collections::BTreeMap::<u64, (f32, f32)>::new();
    for (mode, starts) in
        [("continuous", &[0_u64][..]), ("stop", &[0, 160]), ("detour", &[0, 67, 160]), ("async", &[0, 67, 160])]
    {
        let checkpointed = matches!(mode, "detour" | "async");
        let timing = match mode {
            "async" => "--visit-resident-async",
            "detour" => "--visit-resident-checkpoints",
            _ => "--visit-resident-clock",
        };
        let ledger = root.join(format!("visit-{mode}.ids"));
        osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 8.try_into().unwrap()).unwrap();
        let clock = root.join("tick");
        let store = root.join(format!("roster-{mode}"));
        let mut departure = None;
        let mut actor = None;
        for start in starts {
            let end = starts.iter().copied().find(|t| t > start).unwrap_or(230);
            fs::write(&clock, start.to_string()).unwrap();
            let flag = if *start == 0 { "--create-visit-residents" } else { "--visit-residents" };
            let mut cmd = visit(&manifest);
            cmd.arg("--entity-id-ledger")
                .arg(&ledger)
                .arg(flag)
                .arg(&store)
                .args(["--visit-fixed-walk", timing, "--region-tick-file"])
                .arg(&clock);
            let (_region, address) = start_gateway(&mut cmd);
            timeout(Duration::from_secs(15), async {
                let mut session =
                    connect_websocket(&format!("ws://{address}"), hello("delay", "1", Role::Observer, Tier::T1Minimal))
                        .await
                        .unwrap();
                let mut world = World::new(session.welcome());
                let read = || {
                    serde_json::from_slice::<serde_json::Value>(&fs::read(&store).unwrap()).unwrap()["roster"].clone()
                };
                let id = read()["residents"][1].as_u64().unwrap();
                assert_eq!(*actor.get_or_insert(id), id);
                if checkpointed {
                    assert_eq!(read()["epoch"]["latest"], *start);
                }
                for t in
                    [40_u64, 60, 67, 68, 70, 90, 120, 160, 210, 211, 212, 213, 214, 215, 216, 217, 218, 219, 220, 230]
                {
                    if t <= *start || t > end {
                        continue;
                    }
                    let staged = root.join("next");
                    fs::write(&staged, t.to_string()).unwrap();
                    fs::rename(staged, &clock).unwrap();
                    while world.tick() < t {
                        world.apply(&session.next_message().await.unwrap().unwrap());
                    }
                    if t == 40 {
                        assert!(read().get("arrivals").is_none(), "on-time stop changed the roster");
                        continue;
                    }
                    let at = world.get::<components::Transform>(id, core::TRANSFORM).unwrap().translation.unwrap();
                    let x = at.x;
                    if mode == "continuous" {
                        baseline.insert(t, (x, at.z));
                    } else {
                        let (bx, bz) = baseline[&t];
                        assert!(
                            (x - bx).hypot(at.z - bz) < 0.001,
                            "mode {mode} tick {t} got {at:?} expected {bx} {bz}"
                        );
                    }
                    if t == 67 && checkpointed {
                        let saved = read();
                        assert_eq!(saved["epoch"]["latest"], 60);
                        assert_eq!(saved["group"].as_object().unwrap().len(), 2);
                        assert!(at.z.abs() > 0.3, "kill during avoidance {at:?}");
                    }
                    if t < 160 {
                        continue;
                    }
                    if t == 160 {
                        let data = read();
                        let anchors = data["arrivals"].as_object().expect("detour changed arrival time");
                        assert_eq!(anchors.len(), 1);
                        let anchor = &anchors[&id.to_string()];
                        let steps = 2 * anchor["elapsed"].as_u64().unwrap()
                            - u64::from(anchor["first_half"].as_bool().unwrap());
                        assert!(steps > 240 && steps < 280 && anchor["far"] == true, "{anchor}");
                        departure = Some(steps + 180);
                        println!("mode={mode} arrival={steps} departure={} half ticks", steps + 180);
                    }
                    let expected = 5.6 - (2 * t).saturating_sub(departure.unwrap()) as f32 * 1.4 / 60.;
                    assert!((x - expected).abs() < 0.001, "tick {t} got {x} expected {expected}");
                }
            })
            .await
            .expect("resident delayed by the stopped walker");
        }
    }
}
