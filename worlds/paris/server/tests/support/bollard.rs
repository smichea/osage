// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use osage_sdk::Session;
use osage_world_paris::bollard::outbox::{Detachment, Stream};
use osage_world_paris::bollard::{DETACH, ID, TYPE};
use serde_json::Value;

fn add_object(root: &Path, extension: &str, bytes: &[u8]) -> Value {
    let hash = digest_hex(bytes);
    let relative = format!("objects/{hash}.{extension}");
    fs::write(root.join(&relative), bytes).unwrap();
    json!({"path":relative,"sha256":hash,"bytes":bytes.len()})
}

pub(super) fn with_bollard(root: &Path, anchor: [f32; 3]) -> PathBuf {
    let mut m: Value = serde_json::from_slice(&fs::read(fixture_with_grid(root, 168, 32)).unwrap()).unwrap();
    let model = add_object(root, "glb", include_bytes!("../../../../ville-paris/fixtures/furniture/bollard.glb"));
    let contact = json!({"scene_sha256":m["files"]["visual"]["sha256"],"shapes":[{"name":"collider/road",
        "positions":[-12,0,-12,-12,0,12,12,0,12,12,0,-12],"indices":[0,1,2,0,2,3]}]});
    m["files"]["contact"] = add_object(root, "json", &serde_json::to_vec(&contact).unwrap());
    let recipe = json!({"version":1,"id":ID,"anchor_m":anchor,"model_sha256":model["sha256"],
        "collider":"collider/road","contact_sha256":m["files"]["contact"]["sha256"],"support_triangle":0,
        "detached_pivot_m":[anchor[0],anchor[1]+0.05,anchor[2]],"detached_rotation_xyzw":[0,0,-std::f32::consts::FRAC_1_SQRT_2,std::f32::consts::FRAC_1_SQRT_2]});
    m["files"]["bollardModel"] = model;
    m["files"]["bollard"] = add_object(root, "json", &serde_json::to_vec(&recipe).unwrap());
    let bytes = serde_json::to_vec(&m).unwrap();
    let path = root.join("manifests").join(format!("{}.json", digest_hex(&bytes)));
    fs::write(&path, bytes).unwrap();
    path
}

async fn join(process: &mut Region, url: &str, name: &str, role: Role) -> Session {
    timeout(Duration::from_secs(10), async {
        let credential =
            TestIssuer::insecure_dev().issue("osage-paris", name, Level::A1, Duration::from_secs(120)).unwrap();
        loop {
            assert!(process.0.try_wait().unwrap().is_none(), "bollard region exited during admission");
            let hello = with_identity(hello("bollard-test", "1", role, Tier::T1Minimal), &credential);
            if let Ok(session) = connect_websocket(url, hello).await {
                return session;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap()
}

async fn state(s: &mut Session, w: &mut World, rev: u64) -> (u64, proto::BollardState) {
    timeout(Duration::from_secs(8), async {
        loop {
            if let Some(row) = w.entities().find_map(|id| {
                w.get::<proto::BollardState>(id, TYPE).filter(|b| b.id == ID && b.revision == rev).map(|b| (id, b))
            }) {
                return row;
            }
            w.apply(&s.next_message().await.unwrap().unwrap());
        }
    })
    .await
    .expect("SDK must receive bollard revision")
}

pub(super) fn request(target: u64, seq: u64, expected: u64) -> ActionRequest {
    ActionRequest {
        target,
        request_id: seq,
        action: DETACH.into(),
        arguments: proto::DetachBollard {
            id: ID.into(),
            expected_revision: Some(expected),
            incarnation: "browser-1".into(),
        }
        .encode_to_vec(),
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn durable_bollard_detaches_once_survives_reentry_and_replays_after_kill() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let manifest = std::env::var_os("OSAGE_BOLLARD_TEST_MANIFEST")
        .map(PathBuf::from)
        .unwrap_or_else(|| with_bollard(root, [1., 0., 1.]));
    let file = root.join("bollard.json");
    let ledger = root.join("ledger");
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
    let start_region = || {
        start(
            &manifest,
            &ledger,
            &root.join("door.json"),
            &["--trust-dev-issuer", "--visit-bollard-store", file.to_str().unwrap()],
        )
    };
    let (mut process, url) = start_region();
    let mut alice = join(&mut process, &url, "bollard-alice", Role::Player).await;
    let mut observer = join(&mut process, &url, "bollard-observer", Role::Observer).await;
    let mut w = World::new(observer.welcome());
    let (id, anchored) = state(&mut observer, &mut w, 0).await;
    assert!(!anchored.detached);
    assert_eq!(anchored.model_sha256.len(), 32);
    assert_eq!(apply(&mut observer, request(id, 1, 0)).await.status(), ActionStatus::Rejected);
    assert_eq!(apply(&mut alice, request(id, 2, 9)).await.status(), ActionStatus::Rejected);
    assert_eq!(apply(&mut alice, request(id + 1000, 3, 0)).await.status(), ActionStatus::Rejected);
    let win = request(id, 4, 0);
    let pending = root.join("bollard.json.pending");
    let initial = fs::read(&file).unwrap();
    let ledger_text = fs::read_to_string(&ledger).unwrap();
    let namespace = ledger_text.lines().find_map(|line| line.strip_prefix("namespace ")).unwrap();
    let expected = Stream {
        namespace: serde_json::from_str(namespace).unwrap(),
        manifest: Sha256::digest(fs::read(&manifest).unwrap()).into(),
        entity: id,
        model: anchored.model_sha256.as_slice().try_into().unwrap(),
    };
    let export = || Detachment::read(&file, &expected);
    assert_eq!(export().unwrap(), None);
    fs::create_dir(&pending).unwrap(); // Failure before atomic replacement cannot publish revision 1.
    assert_eq!(apply(&mut alice, win.clone()).await.status(), ActionStatus::Unknown);
    assert_eq!(fs::read(&file).unwrap(), initial);
    assert_eq!(export().unwrap(), None);
    fs::remove_dir(pending).unwrap();
    alice.send(client_message::Message::ActionRequest(win.clone())).await.unwrap();
    // The writer intentionally abandons the result. Only ordinary replica observation is used as commit evidence.
    let (same, detached) = state(&mut observer, &mut w, 1).await;
    assert_eq!(same, id);
    assert_eq!(detached, proto::BollardState { detached: true, revision: 1, ..anchored });
    let committed = fs::read(&file).unwrap();
    let event = export().unwrap().unwrap();
    assert!(event.tick > 0);
    assert_eq!(event.state(), detached);
    let gateway = root.join("gateway");
    let neighbour = root.join("neighbour");
    let blocked = root.join("neighbour.pending");
    assert!(event.apply(&expected, &gateway).unwrap());
    let projection = fs::read(&gateway).unwrap();
    let public: Value = serde_json::from_slice(&projection).unwrap();
    assert_eq!(public.as_object().unwrap().len(), 4);
    assert_eq!(public["stream"], serde_json::to_value(&expected).unwrap());
    assert_eq!(public["tick"], event.tick);
    assert_eq!(public["revision"], 1);
    assert!(public["checksum"].is_array());
    let wrong = Stream { entity: id + 1, ..expected.clone() };
    assert!(event.apply(&wrong, &neighbour).is_err());
    let mut damaged = event.clone();
    damaged.tick += 1;
    assert!(damaged.apply(&expected, &neighbour).is_err());
    assert!(!neighbour.exists());
    let conflict = root.join("conflict");
    let bytes = serde_json::to_vec(&damaged).unwrap();
    fs::write(&conflict, &bytes).unwrap();
    assert!(event.apply(&expected, &conflict).is_err());
    assert_eq!(fs::read(conflict).unwrap(), bytes);
    fs::create_dir(&blocked).unwrap();
    assert!(event.apply(&expected, &neighbour).is_err());
    assert!(!neighbour.exists());
    drop(observer);
    let mut fresh = join(&mut process, &url, "bollard-return", Role::Observer).await;
    let mut w = World::new(fresh.welcome());
    assert_eq!(state(&mut fresh, &mut w, 1).await, (id, detached.clone()));
    drop(process);
    let (mut restarted, url) = start_region();
    let mut alice = join(&mut restarted, &url, "bollard-alice", Role::Player).await;
    let mut w = World::new(alice.welcome());
    assert_eq!(state(&mut alice, &mut w, 1).await, (id, detached.clone()));
    fs::remove_dir(blocked).unwrap();
    let recovered = export().unwrap().unwrap();
    assert_eq!(recovered, event);
    assert!(!recovered.apply(&expected, &gateway).unwrap());
    assert!(recovered.apply(&expected, &neighbour).unwrap());
    assert!(!recovered.apply(&expected, &neighbour).unwrap());
    assert_eq!(fs::read(&neighbour).unwrap(), projection);
    assert_eq!(fs::read(&gateway).unwrap(), projection);
    println!("owner {} -> {} bytes, projection {} bytes", initial.len(), committed.len(), projection.len());
    let replay = apply(&mut alice, win.clone()).await;
    assert_eq!(replay.status(), ActionStatus::Ok, "{}", replay.reason);
    assert_eq!(proto::BollardState::decode(replay.result.as_slice()).unwrap(), detached);
    assert_eq!(apply(&mut alice, request(id, 5, 0)).await.status(), ActionStatus::Rejected);
    let mut bob = join(&mut restarted, &url, "bollard-bob", Role::Player).await;
    assert_eq!(apply(&mut bob, win).await.status(), ActionStatus::Rejected);
    assert_eq!(fs::read(&file).unwrap(), committed);
    drop(restarted);
    let mut record: Value = serde_json::from_slice(&committed).unwrap();
    record["event"]["tick"] = json!(event.tick + 1);
    fs::write(&file, record.to_string()).unwrap();
    assert_eq!(export().unwrap_err().kind(), io::ErrorKind::InvalidData);
    record.as_object_mut().unwrap().remove("event");
    fs::write(&file, record.to_string()).unwrap();
    assert_eq!(export().unwrap_err().kind(), io::ErrorKind::InvalidData);
    record["version"] = json!(1);
    fs::write(&file, record.to_string()).unwrap();
    assert_eq!(export().unwrap_err().kind(), io::ErrorKind::Unsupported);
    let (mut legacy, url) = start_region();
    let mut reader = join(&mut legacy, &url, "legacy-reader", Role::Observer).await;
    let mut w = World::new(reader.welcome());
    assert_eq!(state(&mut reader, &mut w, 1).await, (id, detached));
    println!("public bollard {id} revision 0 -> 1: rejoin, restart, same authenticated receipt");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn distant_identified_player_cannot_detach_a_bollard() {
    let t = tempfile::tempdir().unwrap();
    let root = t.path();
    let m = with_bollard(root, [-2.2, 0., -2.2]);
    let ledger = root.join("ledger");
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
    let (mut process, url) = start(
        &m,
        &ledger,
        &root.join("door"),
        &["--trust-dev-issuer", "--visit-bollard-store", root.join("post").to_str().unwrap()],
    );
    let mut session = join(&mut process, &url, "far", Role::Player).await;
    let mut world = World::new(session.welcome());
    let (id, _) = state(&mut session, &mut world, 0).await;
    let answer = apply(&mut session, request(id, 1, 0)).await;
    assert_eq!(answer.status(), ActionStatus::Rejected);
    assert!(answer.reason.contains("three metres"));
}

#[path = "bollard_walk.rs"]
mod walk;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bollard_relay_live_and_after_owner_crash() {
    for interrupt in [false, true] {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let manifest = with_bollard(root, [0., 0., 1.]);
        let ledger = root.join("ledger");
        osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
        let private = root.join("owner");
        let public = root.join("public");
        let local = root.join("local");
        let owner = || {
            start(
                &manifest,
                &ledger,
                &root.join("door-a"),
                &[
                    "--trust-dev-issuer",
                    "--visit-bollard-store",
                    private.to_str().unwrap(),
                    "--visit-bollard-publish",
                    public.to_str().unwrap(),
                ],
            )
        };
        let follow = || {
            start(
                &manifest,
                &ledger,
                &root.join("door-b"),
                &[
                    "--visit-fixed-walk",
                    "--trust-dev-issuer",
                    "--visit-bollard-follow",
                    public.to_str().unwrap(),
                    local.to_str().unwrap(),
                ],
            )
        };
        let (mut a, url) = owner();
        let mut writer = join(&mut a, &url, "owner-player", Role::Player).await;
        let mut aw = World::new(writer.welcome());
        let (id, initial) = state(&mut writer, &mut aw, 0).await;
        let (mut b, url) = follow();
        let mut reader = join(&mut b, &url, "neighbour-player", Role::Player).await;
        let mut bw = World::new(reader.welcome());
        assert_eq!(state(&mut reader, &mut bw, 0).await, (id, initial.clone()));
        assert_eq!(apply(&mut reader, request(id, 1, 0)).await.status(), ActionStatus::Rejected);
        let anchored = walk::relay_crossing(&mut b, &url, "anchored").await;
        assert!(anchored < -0.20);
        let before = fs::read(&public).unwrap();
        let blocked = root.join("public.pending");
        let delayed = root.join("local.pending");
        fs::create_dir(&blocked).unwrap();
        fs::create_dir(&delayed).unwrap();
        assert_eq!(apply(&mut writer, request(id, 1, 0)).await.status(), ActionStatus::Ok);
        sleep(Duration::from_millis(220)).await;
        assert_eq!(fs::read(&public).unwrap(), before);
        assert!(!local.exists());
        if interrupt {
            drop(a);
        } else {
            assert!(a.0.try_wait().unwrap().is_none());
        }
        let start = std::time::Instant::now();
        fs::remove_dir(blocked).unwrap();
        let _restart = interrupt.then(owner);
        timeout(Duration::from_secs(5), async {
            while fs::read(&public).unwrap() == before {
                sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        sleep(Duration::from_millis(220)).await;
        assert!(!local.exists());
        let mut probe = join(&mut b, &url, "probe", Role::Observer).await;
        let mut w = World::new(probe.welcome());
        assert_eq!(state(&mut probe, &mut w, 0).await, (id, initial));
        fs::remove_dir(delayed).unwrap();
        let (same, detached) = state(&mut reader, &mut bw, 1).await;
        assert_eq!(same, id);
        let elapsed = start.elapsed();
        assert!(elapsed < Duration::from_secs(5));
        let bytes = fs::read(&local).unwrap();
        let event: Detachment = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(event.state(), detached);
        assert_eq!(Detachment::read(&private, &event.stream).unwrap(), Some(event.clone()));
        assert_eq!(
            serde_json::from_slice::<Value>(&fs::read(&public).unwrap()).unwrap(),
            json!({"stream": event.stream, "event": event})
        );
        let fallen = walk::relay_crossing(&mut b, &url, "fallen").await;
        assert!(fallen > 0.8);
        drop(b);
        let start = std::time::Instant::now();
        let (mut b, url) = follow();
        let mut final_reader = join(&mut b, &url, "return", Role::Observer).await;
        let mut bw = World::new(final_reader.welcome());
        assert_eq!(state(&mut final_reader, &mut bw, 1).await, (id, detached));
        assert_eq!(fs::read(&local).unwrap(), bytes);
        let recovery = start.elapsed();
        assert!(recovery < Duration::from_secs(5));
        let restored = walk::relay_crossing(&mut b, &url, "restored").await;
        assert!((fallen - restored).abs() < 0.04);
        println!("neighbour crossings {anchored:.3} {fallen:.3} {restored:.3} m");
        println!(
            "interrupted={interrupt} tick={} convergence={elapsed:?} neighbour_restart={recovery:?} event_sha256={}",
            event.tick,
            digest_hex(&bytes)
        );
    }
}

async fn public_frame(link: SocketAddr) -> (Value, usize) {
    use tokio::io::AsyncReadExt;
    timeout(Duration::from_secs(3), async {
        let mut socket = tokio::net::TcpStream::connect(link).await.unwrap();
        let size = socket.read_u32().await.unwrap() as usize;
        assert!((1..=2048).contains(&size));
        let mut bytes = vec![0; size];
        socket.read_exact(&mut bytes).await.unwrap();
        (serde_json::from_slice(&bytes).unwrap(), size + 4)
    })
    .await
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bollard_tcp_push_and_reconnect_without_publication_file() {
    for (offline, remote) in [(false, false), (true, false), (true, true)] {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let manifest = with_bollard(root, [0., 0., 1.]);
        let ledger = root.join("ledger");
        osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
        let owner_root = root.join("worker-a");
        let neighbour_root = root.join("worker-b");
        fs::create_dir(&owner_root).unwrap();
        fs::create_dir(&neighbour_root).unwrap();
        let mut authority = None;
        let (option, owner_ids, neighbour_ids) = if remote {
            let (service, source) = start_id_service(&manifest, &ledger, "127.0.0.1:0");
            let a = owner_root.join("source.json");
            let b = neighbour_root.join("source.json");
            for path in [&a, &b] {
                fs::write(path, serde_json::to_vec(&source).unwrap()).unwrap();
            }
            authority = Some((service, source));
            ("--entity-id-source", a, b)
        } else {
            ("--entity-id-ledger", ledger.clone(), ledger.clone())
        };
        let private = owner_root.join("owner");
        let receipt = neighbour_root.join("neighbour");
        let launch = |addr: Option<SocketAddr>| {
            let mut cmd = visit(&manifest);
            cmd.arg("--trust-dev-issuer")
                .arg(option)
                .arg(&owner_ids)
                .arg("--visit-door-store")
                .arg(owner_root.join("door-a"))
                .arg("--visit-bollard-store")
                .arg(&private);
            if let Some(addr) = addr {
                cmd.arg("--visit-bollard-listen").arg(addr.to_string());
            }
            let (region, ws, link) = start_with_links(&mut cmd);
            (region, format!("ws://{ws}"), link)
        };
        let (mut owner, mut url, link) = launch(Some("127.0.0.1:0".parse().unwrap()));
        let link = link.unwrap();
        assert!(link.ip().is_loopback() && link.port() != 0);
        let mut writer = join(&mut owner, &url, "owner-player", Role::Player).await;
        let mut world = World::new(writer.welcome());
        let (id, initial) = state(&mut writer, &mut world, 0).await;
        let (first, initial_bytes) = public_frame(link).await;
        let follow = || {
            let mut cmd = visit(&manifest);
            cmd.arg(option)
                .arg(&neighbour_ids)
                .arg("--visit-door-store")
                .arg(neighbour_root.join("door-b"))
                .args(["--visit-fixed-walk", "--trust-dev-issuer", "--visit-bollard-subscribe"])
                .arg(link.to_string())
                .arg(&receipt);
            let (region, address) = start_gateway(&mut cmd);
            (region, format!("ws://{address}"))
        };
        let (mut b, ws) = follow();
        let mut reader = join(&mut b, &ws, "neighbour", Role::Player).await;
        let mut bw = World::new(reader.welcome());
        assert_eq!(state(&mut reader, &mut bw, 0).await, (id, initial));
        assert_eq!(apply(&mut reader, request(id, 1, 0)).await.status(), ActionStatus::Rejected);
        let anchored = walk::relay_crossing(&mut b, &ws, "before").await;
        assert!(anchored < -0.20);
        if offline {
            drop(owner);
            if let Some((service, source)) = authority.take() {
                drop(service);
                let (restarted, same) = start_id_service(&manifest, &ledger, source["address"].as_str().unwrap());
                assert_eq!(source, same);
                authority = Some((restarted, same));
            }
            (owner, url, _) = launch(None);
            writer = join(&mut owner, &url, "owner-player", Role::Player).await;
        }
        let pending = neighbour_root.join("neighbour.pending");
        fs::create_dir(&pending).unwrap();
        let start = std::time::Instant::now();
        let result = apply(&mut writer, request(id, 1, 0)).await;
        assert_eq!(result.status(), ActionStatus::Ok);
        let detached = proto::BollardState::decode(result.result.as_slice()).unwrap();
        if offline {
            drop(owner);
            (owner, _, _) = launch(Some(link));
        }
        sleep(Duration::from_millis(350)).await;
        assert!(!receipt.exists());
        // A live receiver must finish its local retry even if the source disappears.
        drop(owner);
        fs::remove_dir(pending).unwrap();
        assert_eq!(state(&mut reader, &mut bw, 1).await, (id, detached.clone()));
        let elapsed = start.elapsed();
        assert!(elapsed < Duration::from_secs(5));
        let bytes = fs::read(&receipt).unwrap();
        let event: Detachment = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(event.state(), detached);
        assert_eq!(Detachment::read(&private, &event.stream).unwrap(), Some(event.clone()));
        let fallen = walk::relay_crossing(&mut b, &ws, "after").await;
        assert!(fallen > 0.75);
        drop(b);
        let start = std::time::Instant::now();
        let (_owner, _, _) = launch(Some(link));
        let (mut b, ws) = follow();
        let mut reader = join(&mut b, &ws, "restored", Role::Observer).await;
        let mut bw = World::new(reader.welcome());
        assert_eq!(state(&mut reader, &mut bw, 1).await, (id, detached));
        let restart = start.elapsed();
        assert!(restart < Duration::from_secs(5));
        assert_eq!(fs::read(&receipt).unwrap(), bytes);
        let restored = walk::relay_crossing(&mut b, &ws, "restored-walk").await;
        assert!((fallen - restored).abs() < 0.04);
        let (last, frame_bytes) = public_frame(link).await;
        if let Some((_service, source)) = authority {
            assert_eq!(source["namespace"], last["stream"]["namespace"]);
            let record: Value = serde_json::from_slice(&fs::read(&private).unwrap()).unwrap();
            assert_eq!(record["ledger"], json!(owner_ids.canonicalize().unwrap()));
            assert_eq!(fs::read(&owner_ids).unwrap(), fs::read(&neighbour_ids).unwrap());
            // Owner, neighbour, standalone owner, reconnected owner and both replacements.
            assert_eq!(fs::read_to_string(&ledger).unwrap().lines().last(), Some("1192"));
        }
        assert_eq!(first, json!({"stream": event.stream, "event": null}));
        assert_eq!(last, json!({"stream": event.stream, "event": event}));
        println!(
            "TCP remote_ids={remote} offline={offline} frames={initial_bytes}/{frame_bytes} tick={} convergence={elapsed:?} restart={restart:?} crossing={anchored:.3}/{fallen:.3}/{restored:.3} event_sha256={}",
            event.tick,
            digest_hex(&bytes)
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn clean_bollard_replay_recovers_interaction_and_the_private_retry() {
    use osage_world_paris::bollard::BollardStore;
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let manifest = with_bollard(root, [1., 0., 1.]);
    let owner = root.join("owner.json");
    let base = root.join("anchor.json");
    let delta = root.join("private.json");
    let door = root.join("door.json");
    let ledger = root.join("ledger");
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
    let start_owner = |digest: Option<&str>| {
        let mut options = vec!["--trust-dev-issuer", "--visit-bollard-store", owner.to_str().unwrap()];
        if let Some(pin) = digest {
            options.extend(["--visit-bollard-replay", base.to_str().unwrap(), delta.to_str().unwrap(), pin]);
        }
        start(&manifest, &ledger, &door, &options)
    };
    let export = || Command::new(SERVER).arg("export-bollard-change").arg(&owner).arg(&delta).output().unwrap();
    let (mut process, url) = start_owner(None);
    let [_, door_id, _] = observed(&mut process, &url, &manifest, 0, false).await;
    let mut alice = join(&mut process, &url, "recovery-alice", Role::Player).await;
    let mut world = World::new(alice.welcome());
    let (id, anchored) = state(&mut alice, &mut world, 0).await;
    let snapshot = fs::read(&owner).unwrap();
    fs::write(&base, &snapshot).unwrap();
    let win = request(id, 1, 0);
    let result = apply(&mut alice, win.clone()).await;
    assert_eq!(result.status(), ActionStatus::Ok);
    let detached = proto::BollardState::decode(result.result.as_slice()).unwrap();
    assert!(detached.detached && detached.revision == 1);
    let committed = fs::read(&owner).unwrap();
    let pin = digest_hex(&committed);
    assert!(!export().status.success(), "a live owner excludes offline export");
    assert!(!delta.exists());
    drop(process);
    let backup = export();
    assert!(backup.status.success(), "{}", String::from_utf8_lossy(&backup.stderr));
    assert_eq!(String::from_utf8(backup.stdout).unwrap().trim(), pin);
    let change = fs::read(&delta).unwrap();
    assert!(!export().status.success(), "backup must not replace an earlier change");
    assert_eq!(fs::read(&delta).unwrap(), change);
    let parsed: Value = serde_json::from_slice(&change).unwrap();
    assert_eq!(parsed.as_object().unwrap().len(), 2);
    let tick = parsed["event"]["tick"].as_u64().unwrap();
    let model = anchored.model_sha256.as_slice().try_into().unwrap();
    let manifest_digest = Sha256::digest(fs::read(&manifest).unwrap()).into();
    let fresh = || BollardStore::open(owner.clone(), ledger.clone(), manifest_digest, model, [1., 0., 1.]).unwrap();
    assert!(fresh().with_replay(&snapshot, &change, &digest_hex(&snapshot)).is_err());
    assert!(fresh().with_replay(&snapshot, &serde_json::to_vec(&parsed["event"]).unwrap(), &pin).is_err());
    // Change only one key, retaining canonical field order. A forged winner fails the pin.
    let other_key = |bytes: &[u8]| {
        let changed = std::str::from_utf8(bytes).unwrap().replace(r#""request":1"#, r#""request":2"#).into_bytes();
        assert_ne!(changed, bytes);
        changed
    };
    let other_delta = other_key(&change);
    assert!(fresh().with_replay(&snapshot, &other_delta, &pin).is_err());
    // Even a consistent second archive cannot replace a different committed owner.
    let other_pin = digest_hex(&other_key(&committed));
    assert!(fresh().with_replay(&snapshot, &other_delta, &other_pin).is_err());
    assert_eq!(fs::read(&owner).unwrap(), committed);
    let relocated =
        BollardStore::open(root.join("other"), ledger.clone(), manifest_digest, model, [1., 0., 1.]).unwrap();
    assert!(relocated.with_replay(&snapshot, &change, &pin).is_err());
    assert!(!root.join("other").exists());

    let (mut live, url) = start_owner(None);
    let mut client = join(&mut live, &url, "recovery-alice", Role::Player).await;
    let mut world = World::new(client.welcome());
    assert_eq!(state(&mut client, &mut world, 1).await, (id, detached.clone()));
    let start = std::time::Instant::now();
    drop(live);
    fs::rename(&owner, root.join("lost-owner.json")).unwrap();
    let (mut recovered, url) = start_owner(Some(&pin));
    let mut alice = join(&mut recovered, &url, "recovery-alice", Role::Player).await;
    let mut world = World::new(alice.welcome());
    assert_eq!(state(&mut alice, &mut world, 1).await, (id, detached.clone()));
    let retry = apply(&mut alice, win.clone()).await;
    assert_eq!(retry.status(), ActionStatus::Ok);
    assert_eq!(retry.result, result.result);
    let opened = set_door(&mut alice, door_id, 2, 0, true).await;
    assert!(opened.open && opened.revision == 1);
    let elapsed = start.elapsed();
    assert_eq!(fs::read(&owner).unwrap(), committed);
    let mut bob = join(&mut recovered, &url, "recovery-bob", Role::Player).await;
    assert_eq!(apply(&mut bob, win).await.status(), ActionStatus::Rejected);
    drop(recovered);
    // The same change can also advance an intact revision-zero store.
    fs::write(&owner, &snapshot).unwrap();
    let (mut advanced, url) = start_owner(Some(&pin));
    let mut observer = join(&mut advanced, &url, "base-reader", Role::Observer).await;
    let mut world = World::new(observer.welcome());
    assert_eq!(state(&mut observer, &mut world, 1).await, (id, detached.clone()));
    assert_eq!(fs::read(&owner).unwrap(), committed);
    drop(advanced);
    // A matching replay must not depend on being able to stage another write.
    fs::create_dir(root.join("owner.json.pending")).unwrap();
    let (mut repeated, url) = start_owner(Some(&pin));
    let mut client = join(&mut repeated, &url, "reader", Role::Observer).await;
    let mut world = World::new(client.welcome());
    assert_eq!(state(&mut client, &mut world, 1).await, (id, detached));
    assert_eq!(fs::read(&owner).unwrap(), committed);
    println!(
        "bollard_restore {}",
        json!({"entity":id,"tick":tick,"revision":1,"kill_to_door_us":elapsed.as_micros(),
        "snapshot_sha256":digest_hex(&snapshot),"change_sha256":digest_hex(&change),"state_sha256":pin})
    );
    if std::env::var_os("OSAGE_Q20_REQUIRE_RECOVERY").is_some() {
        assert!(elapsed <= Duration::from_secs(5), "slow recovery {elapsed:?}");
    }
}
