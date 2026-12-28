// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One original player socket, an independently started destination and a single-region SDK control.
use super::{Region, SERVER, fixture, start_gateway, visit};
use osage_credentials::{Level, TestIssuer};
use osage_sdk::{
    Session, World, components, connect_websocket, hello, intent, types as core,
    v0::{ActionRequest, ActionStatus, Role, Tier, client_message, server_message},
    with_identity,
};
use osage_world_paris::{proto, types};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};
use tokio::time::{sleep, timeout};

#[allow(dead_code, reason = "the SDK trials use the production bundle loader to verify the walk grid")]
#[path = "../../src/visit.rs"]
mod mapped;

/// Write a content-addressed JSON object or manifest in the local visit fixture.
fn put(root: &Path, folder: &str, value: &serde_json::Value) -> serde_json::Value {
    let bytes = serde_json::to_vec(value).unwrap();
    let hash = super::digest_hex(&bytes);
    let path = format!("{folder}/{hash}.json");
    fs::write(root.join(&path), &bytes).unwrap();
    serde_json::json!({"path":path,"bytes":bytes.len(),"sha256":hash})
}

struct Trial {
    _directory: tempfile::TempDir,
    manifest: PathBuf,
    ledger: PathBuf,
    control_ledger: PathBuf,
    record: PathBuf,
    clock: PathBuf,
    tick: u64,
}

impl Trial {
    fn new() -> Self {
        Self::with_fixture(fixture)
    }

    fn with_fixture(fixture: impl FnOnce(&Path) -> PathBuf) -> Self {
        Self::with_manifest(|root| {
            std::env::var_os("OSAGE_ID_TEST_MANIFEST").map(PathBuf::from).unwrap_or_else(|| fixture(root))
        })
    }

    fn with_manifest(fixture: impl FnOnce(&Path) -> PathBuf) -> Self {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let manifest = fixture(root);
        let ledger = root.join("world.ids");
        let control_ledger = root.join("control.ids");
        for path in [&ledger, &control_ledger] {
            osage_server::entity_ids::initialize(path, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
        }
        let record = root.join("walker.json");
        let clock = root.join("tick");
        fs::write(&clock, b"100\n").unwrap();
        Self { _directory: directory, manifest, ledger, control_ledger, clock, record, tick: 100 }
    }

    async fn start(&self, name: Option<&str>, principal: &str) -> (Region, Peer) {
        let (region, peer, _) = self.start_with(name, principal, |_| {}).await;
        (region, peer)
    }

    async fn start_with(
        &self,
        name: Option<&str>,
        principal: &str,
        configure: impl FnOnce(&mut Command),
    ) -> (Region, Peer, std::net::SocketAddr) {
        let mut cmd = visit(&self.manifest);
        cmd.args(["--visit-fixed-walk", "--trust-dev-issuer", "--region-tick-file"])
            .arg(&self.clock)
            .arg("--entity-id-ledger")
            .arg(if name.is_some() { &self.ledger } else { &self.control_ledger });
        if let Some(region) = name {
            cmd.args(["--visit-walker-region", region, "--visit-walker-store"]).arg(&self.record);
        }
        configure(&mut cmd);
        let (mut process, address) = start_gateway(&mut cmd);
        let peer = Peer::connect(&mut process, address, Role::Player, principal).await;
        (process, peer, address)
    }

    fn release(&mut self) {
        self.release_through(self.tick + 1);
    }

    fn release_through(&mut self, tick: u64) {
        assert!(tick > self.tick);
        let staged = self.clock.with_extension("next");
        fs::write(&staged, tick.to_string()).unwrap();
        fs::rename(staged, &self.clock).unwrap();
        self.tick = tick;
    }

    fn admin(&self, command: &str, args: &[&str]) -> std::process::Output {
        Command::new(SERVER).arg(command).arg(&self.record).args(args).output().unwrap()
    }

    fn run(&self, command: &str, args: &[&str]) -> String {
        let output = self.admin(command, args);
        assert!(output.status.success(), "{command}: {}", String::from_utf8_lossy(&output.stderr));
        String::from_utf8(output.stdout).unwrap().trim().to_owned()
    }

    fn status(&self) -> serde_json::Value {
        serde_json::from_str(&self.run("walker-transfer-status", &[])).unwrap()
    }
}

struct Peer {
    session: Session,
    world: World,
    identity: String,
}

impl Peer {
    async fn connect(process: &mut Region, address: std::net::SocketAddr, role: Role, principal: &str) -> Self {
        Self::connect_with_suffix(process, address, role, principal, false).await
    }

    async fn connect_with_suffix(
        process: &mut Region,
        address: std::net::SocketAddr,
        role: Role,
        principal: &str,
        compact: bool,
    ) -> Self {
        Self::connect_reader(process, address, role, principal, compact, false).await
    }

    async fn connect_reader(
        process: &mut Region,
        address: std::net::SocketAddr,
        role: Role,
        principal: &str,
        compact: bool,
        project: bool,
    ) -> Self {
        let credential =
            TestIssuer::insecure_dev().issue("osage-paris", principal, Level::A1, Duration::from_secs(300)).unwrap();
        let mut greeting = with_identity(hello("walker-handoff", "1", role, Tier::T1Minimal), &credential);
        if project {
            greeting.capabilities.as_mut().unwrap().projected_transform_source = "paris.tag_display/1".into();
        }
        if compact {
            greeting.capabilities.as_mut().unwrap().suffix_components = vec!["paris.tag_display/1".into()];
        }
        let session = timeout(Duration::from_secs(15), async {
            loop {
                assert!(process.0.try_wait().unwrap().is_none(), "Paris region exited before SDK join");
                if let Ok(session) = connect_websocket(&format!("ws://{address}"), greeting.clone()).await {
                    break session;
                }
                sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("gateway accepts the SDK while the shared tick is paused");
        let identity = session.welcome().identity.as_ref().unwrap().per_world_id.clone();
        let world = World::new(session.welcome());
        assert_eq!(
            session.welcome().projected_transform_source,
            if project && !compact { world.types().id("paris.tag_display/1").unwrap() } else { 0 }
        );
        if compact {
            assert_eq!(session.welcome().suffix_components, [world.types().id("paris.tag_display/1").unwrap()]);
        } else {
            assert!(session.welcome().suffix_components.is_empty());
        }
        let mut peer = Peer { session, world, identity };
        peer.ingress_barrier().await;
        peer
    }

    // The gateway processes this A1 refusal after forwarding all earlier messages on the same socket.
    // This lets the operator release a tick without depending on sleep or network timing.
    async fn ingress_barrier(&mut self) {
        const ID: u64 = 90_001;
        self.session
            .send(client_message::Message::ActionRequest(ActionRequest {
                request_id: ID,
                action: osage_sdk::DELEGATE_AGENT.into(),
                ..Default::default()
            }))
            .await
            .unwrap();
        timeout(Duration::from_secs(8), async {
            loop {
                let packet = self.session.next_message().await.unwrap().unwrap();
                self.world.apply(&packet);
                if let Some(server_message::Message::ActionResult(r)) = packet.message {
                    assert_eq!((r.request_id, r.status()), (ID, ActionStatus::Rejected));
                    return;
                }
            }
        })
        .await
        .expect("gateway forwarded preceding inputs while world clock was held");
    }

    async fn at(&mut self, tick: u64) {
        timeout(Duration::from_secs(8), async {
            while self.world.tick() < tick {
                let packet = self.session.next_message().await.unwrap().unwrap();
                self.world.apply(&packet);
            }
        })
        .await
        .unwrap_or_else(|_| panic!("{} is at {}, waiting for {tick}", self.identity, self.world.tick()));
        assert_eq!(self.world.tick(), tick, "region skipped the observed tick");
    }

    async fn queue_steps(&mut self, id: u64, first: u64, inputs: &[proto::Stroll]) {
        let key = self.world.types().id(types::WALK_STEPS).unwrap();
        let batch = proto::WalkSteps { first, steps: inputs.to_vec() };
        self.session.send(intent(first + inputs.len() as u64 - 1, id, key, &batch)).await.unwrap();
    }

    async fn steps(&mut self, id: u64, first: u64, inputs: &[proto::Stroll]) {
        self.queue_steps(id, first, inputs).await;
        self.ingress_barrier().await;
    }

    fn actor(&self, who: &str) -> u64 {
        let ids: Vec<_> = self
            .world
            .entities()
            .filter(|&id| {
                self.world.get::<components::Controller>(id, core::CONTROLLER).is_some_and(|c| c.per_world_id == who)
            })
            .collect();
        assert_eq!(ids.len(), 1, "one replica of {who}: {ids:?}");
        ids[0]
    }

    fn pose(&self, id: u64) -> (proto::WalkPose, components::Transform) {
        (self.world.get(id, types::WALK_POSE).unwrap(), self.world.get(id, core::TRANSFORM).unwrap())
    }

    fn check_manifest(&self, path: &Path) {
        use sha2::{Digest, Sha256};
        let ids: Vec<_> =
            self.world.entities().filter_map(|id| self.world.get::<proto::World>(id, types::WORLD)).collect();
        assert_eq!(ids.len(), 1);
        assert_eq!(ids[0].manifest_sha256.as_slice(), Sha256::digest(fs::read(path).unwrap()).as_slice());
    }
}

#[tokio::test]
async fn a_live_walker_crosses_at_one_world_tick_on_the_same_sdk_socket() {
    let mut site = Trial::new();
    let ((_a, mut a), (_reference, mut reference)) =
        tokio::join!(site.start(Some("A"), "traveller"), site.start(None, "traveller"));
    site.release();
    tokio::join!(a.at(site.tick), reference.at(site.tick));
    a.check_manifest(&site.manifest);
    reference.check_manifest(&site.manifest);
    let who = a.identity.clone();
    let actor = a.actor(&who);
    assert_eq!(reference.actor(&who), actor);
    let right = proto::Stroll { right: 1., ..Default::default() };
    let turn = proto::Stroll { forward: 1., heading: 0.75, ..Default::default() };
    let stop = proto::Stroll::default();
    let inputs = [right, right, right, right, right, right, stop, stop, turn, turn, turn, turn];
    tokio::join!(a.steps(actor, 1, &inputs), reference.steps(actor, 1, &inputs));
    for expected in [2, 4] {
        site.release();
        tokio::join!(a.at(site.tick), reference.at(site.tick));
        assert_eq!(a.pose(actor), reference.pose(actor));
        assert_eq!(a.pose(actor).0.applied, expected);
    }
    let (_target_process, mut b) = site.start(Some("B"), "resident").await;
    assert_eq!(a.session.welcome().session_id, b.session.welcome().session_id, "exercise coincident local session IDs");
    let capture = site.tick + 1;
    site.run("transfer-walker", &["A", "B", &actor.to_string(), &who, &capture.to_string()]);
    assert!(
        !site.admin("commit-walker", &[&(capture + 2).to_string()]).status.success(),
        "destination has not prepared"
    );
    site.release();
    tokio::join!(a.at(site.tick), b.at(site.tick), reference.at(site.tick));
    b.check_manifest(&site.manifest);
    let resident = b.actor(&b.identity);
    assert_ne!(resident, actor);
    assert_eq!(a.pose(actor), reference.pose(actor));
    assert_eq!(a.pose(actor).0.applied, 6);
    b.steps(resident, 1, &[turn; 20]).await;
    site.release();
    tokio::join!(a.at(site.tick), b.at(site.tick), reference.at(site.tick));
    assert_eq!(a.pose(actor), reference.pose(actor));
    assert_eq!(a.pose(actor).0.applied, 8, "A must still execute its last two steps");
    let current = site.status();
    assert_eq!(current["ack_tick"].as_u64(), Some(site.tick), "{current}");
    assert_eq!(b.pose(resident).0.applied, 2);
    let first = site.tick + 1;
    assert_eq!(site.run("commit-walker", &[&first.to_string()]), "2");
    let overlap = [stop, stop, right, right, turn, turn];
    tokio::join!(a.steps(actor, 11, &overlap), reference.steps(actor, 13, &overlap[2..]));
    let stopped = [stop; 4];
    let rightward = [right; 4];
    for expected in [10, 12, 14, 16, 18, 20] {
        if expected == 12 {
            // A local player on B shares the traveller's numeric session ID, but cannot move the imported actor.
            tokio::join!(a.steps(actor, 11, &overlap), b.steps(actor, 17, &stopped));
        }
        if expected == 16 {
            tokio::join!(a.steps(actor, 17, &rightward), reference.steps(actor, 17, &rightward));
        }
        #[cfg(target_os = "linux")]
        if expected == 10 {
            assert!(
                Command::new("kill").args(["-STOP", &_target_process.0.id().to_string()]).status().unwrap().success()
            );
        }
        site.release();
        #[cfg(target_os = "linux")]
        if expected == 10 {
            reference.at(site.tick).await;
            timeout(Duration::from_secs(3), async {
                while site.status()["batch_tick"].as_u64() != Some(site.tick) {
                    sleep(Duration::from_millis(5)).await;
                }
            })
            .await
            .expect("home sealed the tick's input while B was stopped");
            // The control has spent two physical steps; A has submitted the work but cannot confirm it.
            assert_eq!(reference.pose(actor).0.applied, 10);
            assert_ne!(site.status()["confirmed_tick"].as_u64(), Some(site.tick));
            let premature = timeout(Duration::from_millis(2250), async {
                loop {
                    let packet = a.session.next_message().await.unwrap().unwrap();
                    a.world.apply(&packet);
                    if a.pose(actor).0.applied > 8 {
                        break;
                    }
                }
            })
            .await;
            assert!(
                Command::new("kill").args(["-CONT", &_target_process.0.id().to_string()]).status().unwrap().success()
            );
            assert!(premature.is_err(), "home simulated the walker while the sole owner was stopped");
        }
        tokio::join!(a.at(site.tick), b.at(site.tick), reference.at(site.tick));
        assert_eq!(a.actor(&who), actor);
        assert_eq!(b.actor(&who), actor);
        let control = reference.pose(actor);
        assert_eq!(control.0.applied, expected, "control input at {}", site.tick);
        assert_eq!(a.pose(actor), control, "home socket at {}", site.tick);
        assert_eq!(b.pose(actor), control, "new owner at {}", site.tick);
        assert_eq!(b.actor(&b.identity), resident);
        assert_eq!(b.pose(resident).0.applied, 2 * (site.tick - capture));
    }
    let status = site.status();
    assert_eq!(status["epoch"].as_u64(), Some(2));
    assert_eq!(status["confirmed_tick"].as_u64(), Some(site.tick), "{status}");
    println!(
        "Walker {actor}, original gateway session {}, captured at {capture}, final A tick {}, first B tick {first}. Both SDK views matched the single-region pose through tick {} / input 20. B resident {resident} continued to input {}.",
        a.session.welcome().session_id,
        first - 1,
        site.tick,
        b.pose(resident).0.applied
    );
    a.session.send(client_message::Message::Goodbye(osage_sdk::v0::Goodbye::default())).await.unwrap();
    timeout(Duration::from_secs(5), async { while let Some(Ok(_)) = a.session.next_message().await {} })
        .await
        .expect("home gateway closes the player's original socket");
    for _ in 0..3 {
        site.release();
        b.at(site.tick).await;
        if b.world.controlled_by(&who).is_none() {
            break;
        }
    }
    assert_eq!(b.world.controlled_by(&who), None, "destination removes the departed traveller");
    assert_eq!(b.actor(&b.identity), resident, "a numerically identical local session survives departure");
}

#[path = "walker_return_crash.rs"]
mod return_crash;

#[cfg(all(target_os = "linux", target_env = "gnu"))]
#[path = "walker_mirror_observation_crash.rs"]
mod mirror_observation_crash;

#[path = "walker_recovery_trial.rs"]
mod recovery_trial;

#[path = "walker_source_crash.rs"]
mod source_crash;

#[path = "walker_clock_boundary.rs"]
mod clock_boundary;

#[path = "walker_round_trips.rs"]
mod round_trips;

#[cfg(target_os = "linux")]
#[path = "walker_slow_mirror.rs"]
mod slow_mirror;

#[path = "contact_trial.rs"]
mod contact_trial;

#[path = "tag_regional.rs"]
mod regional_tag;

#[cfg(target_os = "linux")]
#[path = "walker_independent_service.rs"]
mod independent_service;

#[path = "road_vehicle_visit.rs"]
mod road_vehicle_visit;

#[path = "bollard_scope.rs"]
mod bollard_scope;

#[cfg(target_os = "linux")]
#[path = "walker_backlog.rs"]
mod backlog;
