// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use osage_sdk::Session;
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
    fs::create_dir(&pending).unwrap(); // Failure before atomic replacement cannot publish revision 1.
    assert_eq!(apply(&mut alice, win.clone()).await.status(), ActionStatus::Unknown);
    assert_eq!(fs::read(&file).unwrap(), initial);
    fs::remove_dir(pending).unwrap();
    alice.send(client_message::Message::ActionRequest(win.clone())).await.unwrap();
    // The writer intentionally abandons the result. Only ordinary replica observation is used as commit evidence.
    let (same, detached) = state(&mut observer, &mut w, 1).await;
    assert_eq!(same, id);
    assert_eq!(detached, proto::BollardState { detached: true, revision: 1, ..anchored });
    let committed = fs::read(&file).unwrap();
    drop(observer);
    let mut fresh = join(&mut process, &url, "bollard-return", Role::Observer).await;
    let mut w = World::new(fresh.welcome());
    assert_eq!(state(&mut fresh, &mut w, 1).await, (id, detached.clone()));
    drop(process);
    let (mut restarted, url) = start_region();
    let mut alice = join(&mut restarted, &url, "bollard-alice", Role::Player).await;
    let mut w = World::new(alice.welcome());
    assert_eq!(state(&mut alice, &mut w, 1).await, (id, detached.clone()));
    let replay = apply(&mut alice, win.clone()).await;
    assert_eq!(replay.status(), ActionStatus::Ok, "{}", replay.reason);
    assert_eq!(proto::BollardState::decode(replay.result.as_slice()).unwrap(), detached);
    assert_eq!(apply(&mut alice, request(id, 5, 0)).await.status(), ActionStatus::Rejected);
    let mut bob = join(&mut restarted, &url, "bollard-bob", Role::Player).await;
    assert_eq!(apply(&mut bob, win).await.status(), ActionStatus::Rejected);
    assert_eq!(fs::read(file).unwrap(), committed);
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
