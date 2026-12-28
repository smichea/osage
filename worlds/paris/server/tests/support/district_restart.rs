// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Q20 recovery barrier on the four identical district fixtures.
use super::*;

const PLAYERS: usize = 32;
const RESIDENTS: usize = 128;

#[derive(Clone, Copy)]
struct Mode {
    failover: bool,
    shared: bool,
    events: bool,
}

fn flag(name: &str) -> bool {
    match std::env::var(name).as_deref() {
        Ok("1") => true,
        Ok("0") | Err(std::env::VarError::NotPresent) => false,
        _ => panic!("{name} expects 0 or 1"),
    }
}

fn transfer(path: &Path, from: &str, to: &str, epoch: u64) {
    let output =
        Command::new(SERVER).arg("transfer-door").arg(path).args([from, to, &epoch.to_string()]).output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    assert_eq!(String::from_utf8(output.stdout).unwrap().trim(), (epoch + 1).to_string());
}

fn check_owner(workers: &[District], door: u64, owner: &str, epoch: u64) {
    for worker in &workers[2..] {
        for r in &worker.readers {
            let state = r.world.get::<proto::DoorState>(door, types::DOOR).unwrap();
            assert_eq!((state.owner_region.as_deref(), state.owner_epoch), (Some(owner), Some(epoch)));
        }
    }
}

struct Reader {
    session: osage_sdk::Session,
    world: World,
    identity: String,
    actor: Option<u64>,
    sent: u64,
    origin: f32,
    pending: Option<u64>,
    receipt: Option<proto::DoorState>,
}

struct District {
    _process: Region,
    store: PathBuf,
    readers: Vec<Reader>,
}

impl District {
    async fn launch(
        root: &Path,
        manifest: &Path,
        index: usize,
        credentials: &[String],
        resume: bool,
        mode: Mode,
    ) -> Self {
        let store = root.join(format!("residents-{index}.json"));
        let shared = mode.shared && index >= 2;
        // The authority binds both members to the same canonical source file.
        let source = if shared { 2 } else { index };
        let door = if shared { 3 } else { index };
        let mut cmd = visit(manifest);
        cmd.arg("--entity-id-source")
            .arg(root.join(format!("source-{source}.json")))
            .arg(if resume { "--visit-residents" } else { "--create-visit-residents" })
            .arg(&store)
            .arg("--visit-door-store")
            .arg(root.join(format!("door-{door}.json")))
            .args([
                "--visit-resident-checkpoints",
                "--visit-fixed-walk",
                "--visit-spatial-interest",
                "--visit-websocket-nodelay",
                "--trust-dev-issuer",
                "--region-tick-file",
            ])
            .arg(root.join("clock"))
            .env("TOKIO_WORKER_THREADS", "2");
        if shared && mode.failover {
            cmd.arg("--visit-door-failover");
        }
        if shared {
            cmd.args(["--door-region", if index == 2 { "A" } else { "B" }]);
        }
        if mode.events && door == 3 {
            cmd.arg("--visit-door-events");
        }
        let (process, address) = start_gateway(&mut cmd);
        let mut joins = Vec::new();
        for credential in credentials.iter().skip(index * PLAYERS).take(PLAYERS) {
            let credential = credential.clone();
            joins.push(tokio::spawn(async move {
                let session = writer(&format!("ws://{address}"), &credential).await;
                let identity = session.welcome().identity.as_ref().unwrap().per_world_id.clone();
                let world = World::new(session.welcome());
                Reader { session, world, identity, actor: None, sent: 0, origin: 0., pending: None, receipt: None }
            }));
        }
        let mut readers = Vec::new();
        for join in joins {
            readers.push(join.await.unwrap());
        }
        assert_eq!(readers.len(), PLAYERS);
        Self { _process: process, store, readers }
    }

    fn roster(&self) -> Value {
        let mut record: Value = serde_json::from_slice(&fs::read(&self.store).unwrap()).unwrap();
        record["roster"].take()
    }

    // Only the ID namespace differs between the identical patrol layouts.
    fn checkpoint(&self, tick: u64, ids: &[u64]) -> String {
        let roster = self.roster();
        assert_eq!(roster["epoch"]["latest"], tick);
        assert_eq!(roster["residents"], json!(ids));
        let group = roster["group"].as_object().unwrap();
        assert_eq!(group.len(), RESIDENTS);
        let mut ordered = Vec::new();
        for id in ids {
            let mut state = group[&id.to_string()].clone();
            if !state["refuge"].is_null() {
                let peer = state["refuge"]["peer"].as_u64().unwrap();
                state["refuge"]["peer"] = json!(ids.iter().position(|&id| id == peer).unwrap());
            }
            ordered.push(state);
        }
        digest_hex(&serde_json::to_vec(&ordered).unwrap())
    }

    fn check_door(&self, id: u64, revision: u64, open: bool) {
        for r in &self.readers {
            let state = r.world.get::<proto::DoorState>(id, types::DOOR).unwrap();
            assert_eq!(state.id, "grenelle-door");
            assert_eq!((state.revision, state.open), (revision, open));
        }
    }

    async fn edit(&mut self, request: ActionRequest) {
        let r = &mut self.readers[0];
        assert!(r.pending.replace(request.request_id).is_none());
        r.receipt = None;
        r.session.send(client_message::Message::ActionRequest(request)).await.unwrap();
    }

    async fn walk(&mut self) {
        for r in &mut self.readers {
            let id = r.actor.unwrap();
            let motion = r.world.types().id(types::WALK_STEPS).unwrap();
            let first = r.sent + 1;
            r.origin = r
                .world
                .get::<osage_sdk::components::Transform>(id, osage_sdk::types::TRANSFORM)
                .unwrap()
                .translation
                .unwrap()
                .x;
            let steps = vec![proto::Stroll { right: 0.8, ..Default::default() }; 8];
            r.sent += steps.len() as u64;
            r.session.send(intent(r.sent, id, motion, &proto::WalkSteps { first, steps })).await.unwrap();
        }
    }
}

async fn release(root: &Path, districts: &mut [District], tick: u64) {
    let next = root.join("next");
    fs::write(&next, tick.to_string()).unwrap();
    fs::rename(next, root.join("clock")).unwrap();
    for d in districts {
        for r in &mut d.readers {
            while r.world.tick() < tick || r.pending.is_some() {
                let message = r.session.next_message().await.unwrap().unwrap();
                r.world.apply(&message);
                if let Some(server_message::Message::ActionResult(reply)) = message.message {
                    assert_eq!(r.pending.take(), Some(reply.request_id));
                    r.receipt = Some(accepted(reply));
                }
            }
            assert_eq!(r.world.tick(), tick);
            let id = r.world.controlled_by(&r.identity).unwrap();
            assert_eq!(*r.actor.get_or_insert(id), id);
            if r.sent > 0 {
                let pose = r.world.get::<proto::WalkPose>(id, types::WALK_POSE).unwrap();
                assert_eq!(pose.applied, r.sent, "tick {tick} actor {id}");
                assert!((pose.x - r.origin).abs() > 0.01, "stationary actor {id}");
            }
        }
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 3)]
#[ignore = "four loopback districts, an ID service and 128 SDK players"]
async fn four_worker_restart() {
    timeout(Duration::from_secs(120), trial()).await.expect("district barrier timed out");
}

async fn trial() {
    let mode = Mode {
        failover: flag("OSAGE_Q20_DOOR_FAILOVER"),
        events: flag("OSAGE_Q20_DOOR_EVENTS"),
        shared: flag("OSAGE_Q20_SHARED_DOOR"),
    };
    let Mode { events, shared, failover } = mode;
    assert!(!failover || shared, "OSAGE_Q20_DOOR_FAILOVER requires OSAGE_Q20_SHARED_DOOR=1");
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    let manifest = resident_fixture(root);
    let ledger = root.join("ledger");
    osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
    let (_authority, source) = start_id_service(&manifest, &ledger, "127.0.0.1:0");
    fs::write(root.join("clock"), "0").unwrap();
    let issuer = TestIssuer::insecure_dev();
    let credentials: Vec<_> = (0..4 * PLAYERS)
        .map(|i| issuer.issue("osage-paris", &format!("restart-{i}"), Level::A1, Duration::from_secs(180)).unwrap())
        .collect();
    let mut workers = Vec::new();
    for i in 0..4 {
        fs::write(root.join(format!("source-{i}.json")), serde_json::to_vec(&source).unwrap()).unwrap();
        workers.push(District::launch(root, &manifest, i, &credentials, false, mode).await);
    }
    release(root, &mut workers, 6).await;
    let mut seen = BTreeSet::new();
    let mut identities = BTreeSet::new();
    let mut ids = Vec::new();
    for w in &mut workers {
        let residents: Vec<u64> = serde_json::from_value(w.roster()["residents"].take()).unwrap();
        assert_eq!(residents.len(), RESIDENTS);
        assert!(residents.iter().all(|&id| seen.insert(id)));
        ids.push(residents);
        for r in &w.readers {
            assert!(seen.insert(r.actor.unwrap()) && identities.insert(r.identity.clone()));
        }
        w.walk().await;
    }
    release(root, &mut workers, 30).await;
    release(root, &mut workers, 60).await;
    let mut doors = Vec::new();
    for w in &workers {
        let world = &w.readers[0].world;
        let door = world.entities().find(|&id| world.get::<proto::DoorState>(id, types::DOOR).is_some()).unwrap();
        if shared && doors.len() == 3 {
            assert_eq!(doors[2], door);
        } else {
            assert!(seen.insert(door));
        }
        w.check_door(door, 0, false);
        doors.push(door);
    }
    let journal = root.join("door-3.json");
    if shared {
        check_owner(&workers, doors[3], "A", 1);
        transfer(&journal, "A", "B", 1);
        release(root, &mut workers, 61).await;
        check_owner(&workers, doors[3], "B", 2);
    }
    let open = door_request(doors[3], 1, 0, true, shared.then_some(2));
    workers[3].edit(open.clone()).await;
    release(root, &mut workers, 67).await;
    workers[3].check_door(doors[3], 1, true);
    let opened = workers[3].readers[0].receipt.clone().unwrap();
    assert_eq!((opened.revision, opened.open), (1, true));
    let before = workers[0].checkpoint(60, &ids[0]);
    for (w, group) in workers.iter().zip(&ids) {
        assert_eq!(w.checkpoint(60, group), before);
    }
    let lost = workers.pop().unwrap();
    let returning: Vec<_> = lost.readers.iter().map(|r| r.identity.clone()).collect();
    drop(lost);
    for w in &mut workers {
        w.walk().await;
    }
    let released = Instant::now();
    release(root, &mut workers, 90).await;
    let takeover_us = failover.then(|| {
        workers[2].check_door(doors[3], 1, true);
        check_owner(&workers, doors[3], "A", 3);
        released.elapsed().as_micros() as u64
    });
    let control = workers[0].checkpoint(90, &ids[0]);
    assert_ne!(before, control);
    if shared && !failover {
        workers[2].check_door(doors[3], 1, true);
        check_owner(&workers, doors[3], "B", 2);
        // A has acknowledged the opening. B is still offline.
        transfer(&journal, "B", "A", 2);
    }
    let start = Instant::now();
    workers.push(District::launch(root, &manifest, 3, &credentials, true, mode).await);
    release(root, &mut workers, 96).await;
    workers[3].check_door(doors[3], 1, true);
    if shared {
        workers[2].check_door(doors[3], 1, true);
        check_owner(&workers, doors[3], "A", 3);
        transfer(&journal, "A", "B", 3);
        release(root, &mut workers, 97).await;
        check_owner(&workers, doors[3], "B", 4);
    }
    workers[3].edit(door_request(doors[3], 2, 1, false, shared.then_some(4))).await;
    for (r, identity) in workers[3].readers.iter().zip(returning) {
        assert_eq!(r.identity, identity);
        assert!(seen.insert(r.actor.unwrap()));
    }
    for w in &mut workers {
        w.walk().await;
    }
    release(root, &mut workers, 108).await;
    let elapsed = start.elapsed();
    workers[3].check_door(doors[3], 2, false);
    let closed = workers[3].readers[0].receipt.as_ref().unwrap();
    assert_eq!((closed.revision, closed.open), (2, false));
    for (w, group) in workers.iter().zip(&ids) {
        assert_eq!(w.checkpoint(90, group), control);
    }
    if shared {
        for (reply, epoch) in [(&opened, 2), (closed, 4)] {
            assert_eq!((reply.owner_region.as_deref(), reply.owner_epoch), (Some("B"), Some(epoch)));
        }
    }
    // A replay must not append a third outcome or change the current door.
    let committed = fs::read(&journal).unwrap();
    let record: Value = serde_json::from_slice(&committed).unwrap();
    let operations = if events {
        let (base, inputs) = if shared {
            let history = &record["shared_history"];
            let checkpoint = &history["checkpoint"];
            assert_eq!(checkpoint["owner"], "A");
            assert_eq!(checkpoint["epoch"], 1);
            assert_eq!(checkpoint["position"], 0);
            let changes = history["changes"].as_array().unwrap();
            assert_eq!(changes.len(), 5);
            for (i, from, to, epoch, tick) in [(0, "A", "B", 1, 60), (2, "B", "A", 2, 90), (3, "A", "B", 3, 96)] {
                assert_eq!(changes[i], json!({"Transfer": {"from":from,"to":to,"epoch":epoch,"tick":tick}}));
            }
            let edits = [(1, 2), (4, 4)].map(|(i, epoch)| {
                let edit = &changes[i]["Edit"];
                assert_eq!(edit["owner"], "B");
                assert_eq!(edit["epoch"], epoch);
                &edit["event"]
            });
            (&checkpoint["door"], edits)
        } else {
            let history = &record["history"];
            let inputs = history["events"].as_array().unwrap();
            assert_eq!(inputs.len(), 2);
            (&history["checkpoint"], [&inputs[0], &inputs[1]])
        };
        assert_eq!(base["identity"]["entity"], doors[3]);
        assert_eq!(base["revision"], 0);
        assert_eq!(base["open"], false);
        assert_eq!(base["writers"], json!({}));

        assert_eq!(inputs[0]["principal"], inputs[1]["principal"]);
        let mut outcomes = Vec::new();
        for ((input, reply), ticks) in inputs.iter().zip([&opened, closed]).zip([61..=67, 97..=108]) {
            assert!(ticks.contains(&input["tick"].as_u64().unwrap()), "{input}");
            assert_eq!(input["incarnation"], "recovery");
            assert_eq!(input["desired"], reply.open);
            outcomes.push(json!({"sequence":input["sequence"], "desired":input["desired"],
                "expected":input["expected"], "revision":reply.revision, "accepted":true}));
        }
        Value::Array(outcomes)
    } else {
        let record = if shared {
            assert_eq!(record["owner"], "B");
            assert_eq!(record["epoch"], 4);
            assert_eq!(record["position"], 5);
            &record["door"]
        } else {
            &record
        };
        assert_eq!(record["identity"]["entity"], doors[3]);
        assert_eq!(record["revision"], 2);
        assert_eq!(record["open"], false);
        let writers = record["writers"].as_object().unwrap();
        assert_eq!(writers.len(), 1);
        let mut outcomes = writers.values().next().unwrap()["recovery"].clone();
        if shared {
            let entries = outcomes.as_array_mut().unwrap();
            assert_eq!(entries.len(), 2);
            for (entry, epoch) in entries.iter_mut().zip([2, 4]) {
                let fields = entry.as_object_mut().unwrap();
                assert_eq!(fields.remove("owner_epoch"), Some(json!(epoch)));
                assert_eq!(fields.remove("owner_region"), Some(json!("B")));
            }
        }
        outcomes
    };
    assert_eq!(
        operations,
        json!([
            {"sequence":1,"desired":true,"expected":0,"revision":1,"accepted":true},
            {"sequence":2,"desired":false,"expected":1,"revision":2,"accepted":true}
        ])
    );
    workers[3].edit(open).await;
    release(root, &mut workers, 120).await;
    assert_eq!(workers[3].readers[0].receipt.as_ref(), Some(&opened));
    assert_eq!(fs::read(&journal).unwrap(), committed);
    if shared {
        check_owner(&workers, doors[3], "B", 4);
    }
    for (i, w) in workers.iter().enumerate() {
        w.check_door(doors[i], if doors[i] == doors[3] { 2 } else { 0 }, false);
    }
    let final_state = workers[0].checkpoint(120, &ids[0]);
    assert_ne!(control, final_state);
    for (w, group) in workers.iter().zip(&ids) {
        assert_eq!(w.checkpoint(120, group), final_state);
    }
    let projection_bytes = shared.then(|| {
        use osage_world_paris::door::outbox::{Projection, Stream};
        let ledger = fs::read_to_string(&ledger).unwrap();
        let stream = Stream {
            namespace: serde_json::from_str(ledger.lines().find_map(|l| l.strip_prefix("namespace ")).unwrap())
                .unwrap(),
            manifest: Sha256::digest(fs::read(&manifest).unwrap()).into(),
            entity: doors[3],
        };
        let latest = Projection::read(&journal, &stream).unwrap();
        let state = latest.state(&stream).unwrap();
        for worker in &workers[2..] {
            for r in &worker.readers {
                assert_eq!(r.world.get::<proto::DoorState>(doors[3], types::DOOR).unwrap(), state);
            }
        }
        let target = root.join("projection.json");
        assert!(latest.apply(&stream, &target).unwrap());
        assert!(!latest.apply(&stream, &target).unwrap());
        assert_eq!(fs::read(&journal).unwrap(), committed);
        fs::metadata(target).unwrap().len()
    });
    let report = json!({
        "manifest_sha256": manifest.file_stem().unwrap().to_str().unwrap(),
        "workers": workers.len(), "players": identities.len(), "residents": ids.iter().map(Vec::len).sum::<usize>(),
        "replaced_worker": 3, "kill_tick": 67, "restart_tick": 90, "ack_tick": 108,
        "projection_bytes":projection_bytes, "door_failover":failover, "takeover_us":takeover_us,
        "door_events": events, "shared_door":shared, "door_bytes": committed.len(),
        "replacement_us": elapsed.as_micros() as u64,
        "group_sha256": {"60": before, "90": control, "120": final_state},
        "door_outcomes_sha256": digest_hex(&serde_json::to_vec(&operations).unwrap()),
    });
    eprintln!("Q20 restart {report}");
}
