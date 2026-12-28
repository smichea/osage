// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Same public sporting action and fixed-walk inputs on a joined region and on two independent Paris regions.
use super::{Peer, Region, Trial, mapped, visit};
use osage_sdk::{
    components, types as core,
    v0::{ActionRequest, ActionResult, ActionStatus, Role, client_message, server_message},
};
use osage_server::world::bevy::math::{Vec2, Vec3, Vec3Swizzles};
use osage_world_paris::{
    proto, tag,
    walk::{EYES, RUN},
    walk_steps::DT,
};
use prost::Message;
use serde_json::{Value, json};
use std::{
    fs,
    net::{SocketAddr, TcpListener},
    process::Stdio,
    time::Duration,
};
use tokio::time::timeout;

struct TagTrial {
    a_process: Region,
    b_process: Region,
    b_address: SocketAddr,
    r_process: Region,
    a: Peer,
    b: Peer,
    b_observer: Peer,
    ra: Peer,
    rb: Peer,
    actors: [u64; 2],
    reference_actors: [u64; 2],
    axis: Vec2,
    site: Trial,
}

fn launch(site: &Trial, region: &str) -> (Region, SocketAddr) {
    launch_config(site, region, false)
}

fn launch_config(site: &Trial, region: &str, scoped: bool) -> (Region, SocketAddr) {
    launch_configured(site, region, scoped, |_| {})
}

fn launch_configured(
    site: &Trial,
    region: &str,
    scoped: bool,
    configure: impl FnOnce(&mut std::process::Command),
) -> (Region, SocketAddr) {
    let address = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let mut cmd = visit(&site.manifest);
    cmd.args(["--visit-fixed-walk", "--trust-dev-issuer", "--region-tick-file"])
        .arg(&site.clock)
        .arg("--entity-id-ledger")
        .arg(if region == "R" { &site.control_ledger } else { &site.ledger })
        .arg("--visit-tag-store")
        .arg(site.record.with_file_name(if region == "R" { "reference-score.json" } else { "score.json" }))
        .arg("--visit-tag-course")
        .arg(site.record.with_file_name("course.json"));
    if scoped {
        cmd.arg("--visit-spatial-interest");
    }
    if region != "R" {
        cmd.args([
            "--visit-tag-region",
            region,
            "--visit-tag-peer",
            if region == "A" { "B" } else { "A" },
            "--visit-tag-gate-region",
            "B",
            "--visit-tag-history",
        ])
        .arg(site.record.with_file_name("history.json"))
        .args(["--visit-walker-region", region, "--visit-walker-store"])
        .arg(&site.record);
    }
    cmd.args(["--listen", &address.to_string()]);
    if let Some(dir) = std::env::var_os("OSAGE_TAG_TIMING_DIR") {
        let log = std::path::Path::new(&dir).join(format!("{region}.log"));
        cmd.stdout(fs::File::create_new(log).expect("fresh regional timing output"))
            .env("RUST_LOG", "info,osage_action_timing=trace,osage_tag_timing=trace,osage_input_cutoff=trace");
    } else {
        cmd.stdout(Stdio::null());
    }
    #[cfg(feature = "tag-admission-trial")]
    if let Some(dir) = std::env::var_os("OSAGE_TAG_TIMING_DIR") {
        let shared = std::path::Path::new(&dir);
        let local = shared.join(region);
        cmd.env("OSAGE_TAG_PACE_DIR", if local.is_dir() { local.as_path() } else { shared })
            .env("OSAGE_TRACE_MIRROR_SOURCE", "paris.tag_gate/1")
            .env("RUST_LOG", "info,osage_action_timing=trace,osage_tag_timing=trace,osage_input_cutoff=trace,osage_tag_pace=trace,osage_mirror_queue=trace");
    }
    configure(&mut cmd);
    (Region(cmd.spawn().unwrap()), address)
}

// The mapped course uses the same bridge direction and moving box as check-tag-wire.py --bridge-100m.
// The flat CI bundle exercises the same 100 m ray and timings on a wider support grid.
fn course(site: &Trial) -> Vec2 {
    let visit = mapped::load(&site.manifest).unwrap();
    let manifest: Value = serde_json::from_slice(&fs::read(&site.manifest).unwrap()).unwrap();
    let root = site.manifest.parent().unwrap().parent().unwrap();
    let route: Value =
        serde_json::from_slice(&fs::read(root.join(manifest["files"]["route"]["path"].as_str().unwrap())).unwrap())
            .unwrap();
    let axis = match route.get("bridge_direction_xz") {
        Some(raw) => -Vec2::from(serde_json::from_value::<[f32; 2]>(raw.clone()).unwrap()).normalize(),
        None => {
            assert_eq!(route, json!({}), "mapped course requires its bridge direction");
            Vec2::X
        }
    };
    let origin = visit.walk.start.xz();
    for i in 0..=400 {
        assert!(visit.walk.ground(origin + axis * (i as f32 / 4.)).is_some(), "unsupported bridge at sample {i}");
    }
    let mid = origin + axis * 50.;
    let gate = json!({"centre":[mid.x,visit.walk.ground(mid).unwrap()+EYES,mid.y],
                    "half_extents":[1.6,1.,1.6],"travel":[6.*axis.y,0.,-6.*axis.x],"period_ticks":48});
    fs::write(
        site.record.with_file_name("course.json"),
        serde_json::to_vec(&json!({
            "manifest_sha256":site.manifest.file_stem().unwrap().to_str().unwrap(),"gates":[gate]
        }))
        .unwrap(),
    )
    .unwrap();
    axis
}

fn position(peer: &Peer, id: u64) -> Vec3 {
    let p = peer.world.get::<components::Transform>(id, core::TRANSFORM).unwrap().translation.unwrap();
    Vec3::new(p.x, p.y, p.z)
}

fn score(peer: &Peer, id: u64) -> proto::TagPlayer {
    peer.world.get(id, tag::PLAYER).expect("public sporting player state")
}

fn point(v: Vec3) -> proto::tag_attempt::Point {
    proto::tag_attempt::Point { x: v.x, y: v.y, z: v.z }
}

fn gate(peer: &Peer) -> (Vec3, Vec3) {
    let all: Vec<_> = peer
        .world
        .entities()
        .filter_map(|id| {
            let half = peer.world.get::<proto::TagGate>(id, tag::GATE)?.half_extents.unwrap();
            Some((position(peer, id), Vec3::new(half.x, half.y, half.z)))
        })
        .collect();
    assert_eq!(all.len(), 1, "one moving gate in its authority");
    all[0]
}

// Intersect the segment with the public axis-aligned gate using clipped [0,1] parameters.
fn blocked(from: Vec3, to: Vec3, centre: Vec3, half: Vec3) -> bool {
    let delta = to - from;
    let (mut begin, mut end) = (0f32, 1f32);
    for i in 0..3 {
        let lo = centre[i] - half[i] - from[i];
        let hi = centre[i] + half[i] - from[i];
        if delta[i].abs() < 1e-7 {
            if lo > 0. || hi < 0. {
                return false;
            }
        } else {
            let a = lo / delta[i];
            let b = hi / delta[i];
            begin = begin.max(a.min(b));
            end = end.min(a.max(b));
        }
    }
    begin <= end
}

#[derive(Clone, Copy)]
struct View {
    tick: u64,
    origin: Vec3,
    direction: Vec3,
    blocked: bool,
}

async fn arm_peer(peer: &mut Peer, actor: u64, view: &View, sequence: u64, request: u64) {
    send_attempt(peer, actor, view, sequence, request).await;
    peer.ingress_barrier().await;
}

async fn send_attempt(peer: &mut Peer, actor: u64, view: &View, sequence: u64, request: u64) {
    let attempt = proto::TagAttempt {
        epoch: score(peer, actor).epoch,
        sequence,
        view_tick: view.tick,
        origin: Some(point(view.origin)),
        direction: Some(point(view.direction)),
    };
    peer.session
        .send(client_message::Message::ActionRequest(ActionRequest {
            request_id: request,
            action: tag::TAG.into(),
            target: actor,
            arguments: attempt.encode_to_vec(),
        }))
        .await
        .unwrap();
}

async fn reply(peer: &mut Peer, request: u64) -> ActionResult {
    timeout(Duration::from_secs(10), async {
        loop {
            let message = peer.session.next_message().await.unwrap().unwrap();
            peer.world.apply(&message);
            if let Some(server_message::Message::ActionResult(r)) = message.message {
                assert_eq!(r.request_id, request);
                return r;
            }
        }
    })
    .await
    .expect("SDK action result")
}

impl TagTrial {
    async fn new() -> Self {
        Self::configured(false).await
    }

    async fn configured(scoped: bool) -> Self {
        Self::configured_reader(scoped, false).await
    }

    async fn configured_reader(scoped: bool, compact: bool) -> Self {
        Self::configured_reader_options(scoped, compact, false).await
    }

    async fn configured_reader_options(scoped: bool, compact: bool, project: bool) -> Self {
        let site = Trial::with_fixture(|root| super::super::fixture_with_grid(root, 224, 20));
        let axis = course(&site);
        let (mut a_process, address_a) = launch_config(&site, "A", scoped);
        let (mut r_process, address_r) = launch_config(&site, "R", scoped);
        let (a, ra) = tokio::join!(
            Peer::connect_reader(&mut a_process, address_a, Role::Player, "left", compact, project),
            Peer::connect(&mut r_process, address_r, Role::Player, "left")
        );
        let (mut b_process, address_b) = launch_config(&site, "B", scoped);
        let b_observer = Peer::connect(&mut b_process, address_b, Role::Observer, "watch").await;
        let (b, rb) = tokio::join!(
            Peer::connect_reader(&mut b_process, address_b, Role::Player, "right", false, project),
            Peer::connect(&mut r_process, address_r, Role::Player, "right")
        );
        let mut t = Self {
            site,
            axis,
            a_process,
            b_process,
            b_address: address_b,
            r_process,
            a,
            b,
            b_observer,
            ra,
            rb,
            actors: [0; 2],
            reference_actors: [0; 2],
        };
        if scoped {
            // New scoped snapshots establish per-entity floors but may have no
            // ordinary clock datagram. Read each region's reliable first marker
            // before releasing the tick which can rendezvous with that capture.
            t.site.release();
            let tick = t.site.tick;
            tokio::join!(display::capture_at(&mut t.a, tick), display::capture_at(&mut t.b, tick));
        }
        t.advance(1).await;
        assert!(t.b_address.ip().is_loopback());
        for process in [&mut t.a_process, &mut t.b_process, &mut t.r_process] {
            assert!(process.0.try_wait().unwrap().is_none());
        }
        t.actors = [t.a.actor(&t.a.identity), t.b.actor(&t.b.identity)];
        t.reference_actors = [t.ra.actor(&t.ra.identity), t.rb.actor(&t.rb.identity)];
        for (i, peer) in [&t.a, &t.b].into_iter().enumerate() {
            peer.check_manifest(&t.site.manifest);
            assert_eq!(position(peer, t.actors[i]), position(&t.ra, t.reference_actors[i]));
        }
        t
    }

    async fn observe(&mut self) {
        let t = self.site.tick;
        tokio::join!(self.a.at(t), self.b.at(t), self.ra.at(t), self.rb.at(t), self.b_observer.at(t));
    }
    async fn advance(&mut self, ticks: u64) {
        self.site.release_through(self.site.tick + ticks);
        self.observe().await;
    }
    async fn walk_100m(&mut self) {
        let stride = |v: Vec2| proto::Stroll { forward: -v.y, right: v.x, heading: 0., run: true };
        let start = position(&self.a, self.actors[0]);
        let left = [stride(self.axis); 2];
        tokio::join!(self.a.steps(self.actors[0], 1, &left), self.ra.steps(self.reference_actors[0], 1, &left));
        self.advance(1).await;
        let shooter = position(&self.a, self.actors[0]);
        assert!(shooter.distance(start) > 0.05);
        assert_eq!(shooter, position(&self.ra, self.reference_actors[0]));
        let goal = shooter.xz() + 100. * self.axis;
        let mut first = 1;
        for _ in 0..120 {
            let remaining = goal - position(&self.b, self.actors[1]).xz();
            if remaining.length() < 0.002 {
                break;
            }
            let count = ((remaining.length() / (RUN * DT)).ceil() as usize).clamp(1, 24);
            let moves: Vec<_> = (0..count)
                .map(|i| stride(remaining.normalize() * (remaining.length() / (RUN * DT) - i as f32).clamp(0., 1.)))
                .collect();
            tokio::join!(
                self.b.steps(self.actors[1], first, &moves),
                self.rb.steps(self.reference_actors[1], first, &moves)
            );
            self.advance(count.div_ceil(2) as u64).await;
            first += count as u64;
            let control = self.rb.pose(self.reference_actors[1]);
            assert_eq!(self.b.pose(self.actors[1]), control);
            assert_eq!(control.0.applied, first - 1, "every step confirmed by both servers");
        }
        let distance = (position(&self.b, self.actors[1]).xz() - shooter.xz()).length();
        assert!((distance - 100.).abs() < 0.01, "walked separation {distance:.4} m; target={goal:?}");
        eprintln!("S4 movement tick={} horizontal_m={distance:.4} target_steps={}", self.site.tick, first - 1);
    }

    // Both eye positions and the moving gate come from the shooter's own SDK.
    // The independent control and the target's authority verify the displayed samples.
    fn view(&self) -> View {
        let tick = self.site.tick;
        let from = display::position_at(&self.a, self.actors[0], tick) + Vec3::Y * EYES;
        let to = display::position_at(&self.a, self.actors[1], tick) + Vec3::Y * EYES;
        assert_eq!(to, position(&self.b, self.actors[1]) + Vec3::Y * EYES);
        assert_eq!(from, position(&self.ra, self.reference_actors[0]) + Vec3::Y * EYES);
        assert_eq!(to, position(&self.ra, self.reference_actors[1]) + Vec3::Y * EYES);
        let gate_id = display::gate_id(&self.a);
        assert_eq!(gate_id, display::gate_id(&self.b));
        let (centre, half) = gate(&self.a);
        assert_eq!(display::position_at(&self.a, gate_id, tick), centre);
        assert_eq!((centre, half), gate(&self.ra), "same published moving gate");
        View {
            tick: self.site.tick,
            origin: from,
            direction: (to - from).normalize(),
            blocked: blocked(from, to, centre, half),
        }
    }

    // Sample an actual change of the SDK gate image, then shoot the immediately preceding view.
    async fn next_view(&mut self, obstruction: bool) -> View {
        let mut previous: Option<View> = None;
        let first = self.site.tick;
        let mut incomplete = Vec::new();
        // Two periods allow one missed transition. Never bridge a gap or score an
        // image the socket could not display. An action still uses the first of
        // two adjacent, exact ticks, checked against the single-region control.
        for offset in 0..=2 * 48 {
            if offset > 0 {
                self.advance(1).await;
            }
            let tick = self.site.tick;
            let (a, b) = tokio::join!(display::capture_at(&mut self.a, tick), display::capture_at(&mut self.b, tick));
            assert_eq!((self.ra.world.tick(), self.rb.world.tick()), (tick, tick));
            if !a || !b {
                incomplete.push((tick, a, b));
                eprintln!("S4 skipped incomplete display at tick={tick} A={a} B={b}");
                previous = None;
                continue;
            }
            let current = self.view();
            if let Some(last) = previous {
                assert_eq!(last.tick + 1, current.tick);
                if last.blocked == obstruction && current.blocked != obstruction {
                    return last;
                }
            }
            previous = Some(current);
        }
        panic!(
            "no complete adjacent gate transition from {obstruction} in {first}..={}, incomplete A/B={incomplete:?}",
            self.site.tick
        )
    }

    async fn arm(&mut self, view: &View, sequence: u64, request: u64) {
        tokio::join!(
            arm_peer(&mut self.a, self.actors[0], view, sequence, request),
            arm_peer(&mut self.ra, self.reference_actors[0], view, sequence, request)
        );
    }
    async fn replies(&mut self, request: u64) -> (ActionResult, ActionResult) {
        tokio::join!(reply(&mut self.a, request), reply(&mut self.ra, request))
    }
    async fn shoot(&mut self, view: &View, seq: u64, id: u64) -> (ActionResult, ActionResult) {
        self.arm(view, seq, id).await;
        self.site.release();
        let results = self.replies(id).await;
        self.observe().await;
        results
    }
    async fn shoot_past_moving_target(
        &mut self,
        view: &View,
        lateral: Vec2,
        sequence: u64,
        request: u64,
    ) -> (ActionResult, ActionResult, f32) {
        let original_target = position(&self.b, self.actors[1]);
        let moves = [proto::Stroll { forward: -lateral.y, right: lateral.x, run: true, heading: 0. }; 6];
        let first = self.b.pose(self.actors[1]).0.applied + 1;
        tokio::join!(
            self.b.steps(self.actors[1], first, &moves),
            self.rb.steps(self.reference_actors[1], first, &moves)
        );
        self.advance(2).await;
        let (hit, reference) = self.shoot(view, sequence, request).await;
        let actual_target = position(&self.b, self.actors[1]);
        assert_eq!(actual_target, position(&self.rb, self.reference_actors[1]));
        let offset = (actual_target - original_target).xz().dot(lateral);
        assert!(
            offset > osage_world_paris::walk::RADIUS * 2f32.sqrt(),
            "current target must have left the historical ray: {offset}"
        );
        assert_eq!(self.b.pose(self.actors[1]).0.applied, first + 5);
        assert!(self.view().blocked, "moving gate now cuts the line");
        (hit, reference, offset)
    }

    fn check_score(&self, n: u64, revision: u64) {
        for (peer, id) in
            [(&self.b, self.actors[1]), (&self.b_observer, self.actors[1]), (&self.rb, self.reference_actors[1])]
        {
            let state = score(peer, id);
            assert_eq!(
                (state.times_tagged, state.last_tag_revision),
                (n, revision),
                "target scoreboard at tick {}",
                self.site.tick
            );
        }
    }
}

fn decoded(result: &ActionResult) -> proto::TagResult {
    assert_eq!(result.status(), ActionStatus::Ok, "{result:?}");
    proto::TagResult::decode(result.result.as_slice()).unwrap()
}

async fn timing_view() -> (TagTrial, View) {
    let mut t = TagTrial::new().await;
    let away = [proto::Stroll { forward: -t.axis.y, right: t.axis.x, run: true, ..Default::default() }; 12];
    tokio::join!(t.b.steps(t.actors[1], 1, &away), t.rb.steps(t.reference_actors[1], 1, &away));
    t.advance(6).await;
    // The nearby target is on the shooter's side of the gate; no gate crossing is required.
    let first = t.site.tick;
    let view = loop {
        let tick = t.site.tick;
        let (a, b) = tokio::join!(display::capture_at(&mut t.a, tick), display::capture_at(&mut t.b, tick));
        if a && b {
            break t.view();
        }
        assert!(tick - first < 6, "no common display tick for timing trial");
        t.advance(1).await;
    };
    assert!(!view.blocked);
    (t, view)
}

#[tokio::test]
async fn same_tick_queue_preserves_the_sporting_history_boundary() {
    let (mut t, _) = timing_view().await;
    let mut receipts = Vec::new();
    let mut next = 1;
    let now = || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_micros();
    for depth in [1, 4, 4, 1] {
        // Use adjacent complete SDK views. Expired requests do real work
        // without arming the sporting cooldown for the last request.
        let mut previous = None;
        let first = t.site.tick;
        let (old, fresh) = loop {
            t.advance(1).await;
            let tick = t.site.tick;
            assert!(tick - first <= 12, "no adjacent complete views");
            let (a, b) = tokio::join!(display::capture_at(&mut t.a, tick), display::capture_at(&mut t.b, tick));
            if a && b {
                let current = t.view();
                if let Some(last) = previous.take() {
                    break (last, current);
                }
                previous = Some(current);
            } else {
                previous = None;
            }
        };
        assert_eq!(old.tick + 1, fresh.tick);
        t.advance(5).await;
        for seq in next..=next + depth {
            t.arm(if seq == next + depth { &fresh } else { &old }, seq, 600 + seq).await;
        }
        let release_us = now();
        t.site.release();
        let mut observed = Vec::new();
        for seq in next..=next + depth {
            let response = reply(&mut t.a, 600 + seq).await;
            observed.push((seq, response, now()));
        }
        for (seq, response, received) in observed {
            let reference = reply(&mut t.ra, 600 + seq).await;
            assert_eq!(response.status(), reference.status());
            if seq == next + depth {
                let (actual, single) = (decoded(&response), decoded(&reference));
                assert_eq!(actual.decision(), proto::tag_result::Decision::Tagged);
                assert_eq!(actual.target, t.actors[1]);
                assert_eq!(actual.commit_tick, fresh.tick + 6);
                assert_eq!((actual.commit_tick, actual.revision), (single.commit_tick, single.revision));
            } else {
                assert_eq!(response.status(), ActionStatus::Rejected);
                assert_eq!(response.reason, "view tick expired");
                assert_eq!(response.reason, reference.reason);
            }
            receipts.push(json!({"request":response.request_id,"sequence":seq,"tick":t.site.tick,
                "view_tick": if seq==next+depth {fresh.tick} else {old.tick}, "ahead":seq-next,
                "release_us":release_us,"received_us":received,"result":response.result,"reason":response.reason}));
        }
        next += depth + 1;
        t.observe().await;
    }
    if let Some(dir) = std::env::var_os("OSAGE_TAG_TIMING_DIR") {
        let dir = std::path::Path::new(&dir);
        fs::copy(t.site.record.with_file_name("score.json"), dir.join("score.json")).unwrap();
        let receipt = json!({"session":t.a.session.welcome().session_id,"principal":t.a.identity,
            "actor":t.actors[0],"batches":receipts});
        fs::write(dir.join("sdk.json"), serde_json::to_vec_pretty(&receipt).unwrap()).unwrap();
    }
}

#[tokio::test]
async fn tag_age_uses_the_frame_clock_across_a_controlled_gateway_wait() {
    let (mut t, view) = timing_view().await;
    t.arm(&view, 1, 501).await;
    // The authenticated socket's ingress barrier proves the shot reached its gateway.
    // Leave the operator clock stationary while wall time passes the 200 ms limit.
    tokio::time::sleep(Duration::from_millis(250)).await;
    t.site.release();
    let (fresh, reference) = t.replies(501).await;
    t.observe().await;
    let result = decoded(&fresh);
    assert_eq!(result.decision(), proto::tag_result::Decision::Tagged);
    assert_eq!(result.target, t.actors[1]);
    assert_eq!(decoded(&reference).commit_tick, result.commit_tick);
    t.advance(8).await;
    let (expired, old_ref) = t.shoot(&view, 2, 502).await;
    for response in [&expired, &old_ref] {
        assert_eq!(response.status(), ActionStatus::Rejected);
        assert_eq!(response.reason, "view tick expired");
    }
    let path = t.site.record.with_file_name("score.json");
    let journal: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let principal = &t.a.identity;
    let rows = journal["score"]["players"][principal]["outcomes"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    for (n, row) in rows.iter().enumerate() {
        let bytes: Vec<u8> = serde_json::from_value(row["arguments"].clone()).unwrap();
        let shot = proto::TagAttempt::decode(bytes.as_slice()).unwrap();
        assert_eq!((shot.sequence, shot.view_tick), (n as u64 + 1, view.tick));
        assert_eq!(row["actor"], t.actors[0]);
    }
    assert_eq!(rows[0]["result"], json!(fresh.result));
    assert_eq!(rows[1]["rejection"], expired.reason);
    if let Some(dir) = std::env::var_os("OSAGE_TAG_TIMING_DIR") {
        let dir = std::path::Path::new(&dir);
        fs::copy(path, dir.join("score.json")).unwrap();
        let receipt = json!({"session":t.a.session.welcome().session_id,"principal":principal,"actor":t.actors[0],
            "view_tick":view.tick,"target":result.target,"requests":[fresh.request_id,expired.request_id],
            "accepted_tick":result.commit_tick,"rejected_tick":t.site.tick,
            "accepted_result":fresh.result,"rejection":expired.reason});
        fs::write(dir.join("sdk.json"), serde_json::to_vec_pretty(&receipt).unwrap()).unwrap();
    }
}

#[tokio::test]
async fn remote_tag_rewinds_the_gate_and_scores_the_same_100m_walk_as_one_region() {
    check_sporting_walk(false).await;
}

#[tokio::test]
async fn projected_mirrors_match_the_same_100m_moving_target_and_gate_after_transfer() {
    check_sporting_walk(true).await;
}

async fn check_sporting_walk(project: bool) {
    use proto::tag_result::Decision;
    let mut t = TagTrial::configured_reader_options(false, false, project).await;
    t.walk_100m().await;
    t.check_score(0, 0);
    let clear = t.next_view(false).await;
    let lateral = Vec2::new(-t.axis.y, t.axis.x);
    let (hit, reference, offset) = t.shoot_past_moving_target(&clear, lateral, 1, 201).await;
    let (a, r) = (decoded(&hit), decoded(&reference));
    assert_eq!((a.decision(), a.target), (Decision::Tagged, t.actors[1]));
    assert_eq!((r.decision(), r.target), (Decision::Tagged, t.reference_actors[1]));
    assert_eq!((a.revision, a.commit_tick), (r.revision, r.commit_tick));
    assert_eq!(a.commit_tick, clear.tick + 4);
    eprintln!(
        "S4 clear view={} commit={} target={} revision={} moved_laterally_m={offset:.3}",
        clear.tick, a.commit_tick, a.target, a.revision
    );
    t.advance(1).await;
    t.check_score(1, a.revision);

    let obstructed = t.next_view(true).await;
    let (blocked, reference_blocked) = t.shoot(&obstructed, 2, 202).await;
    let (b, rb) = (decoded(&blocked), decoded(&reference_blocked));
    assert_eq!(b, rb);
    assert_eq!((b.decision(), b.target, b.commit_tick), (Decision::Blocked, 0, obstructed.tick + 2));
    assert!(b.revision > a.revision);
    eprintln!("S4 blocked view={} commit={} revision={}", obstructed.tick, b.commit_tick, b.revision);
    t.advance(1).await;
    t.check_score(1, a.revision);

    let (again, again_r) = t.shoot(&clear, 1, 203).await;
    assert_eq!(decoded(&again), a);
    assert_eq!(again.result, hit.result);
    assert_eq!(decoded(&again_r), r);
    assert_eq!(again_r.result, reference.result);
    t.check_score(1, a.revision);
    eprintln!("S4 duplicate view={} original_commit={} target_score=1", clear.tick, a.commit_tick);

    t.advance(8).await;
    let (old, old_r) = t.shoot(&obstructed, 3, 204).await;
    for answer in [&old, &old_r] {
        assert_eq!(answer.status(), ActionStatus::Rejected, "{answer:?}");
        assert!(answer.reason.contains("expired"), "{answer:?}");
    }
    t.advance(1).await;
    t.check_score(1, a.revision);
    eprintln!("S4 expired view={} adjudication={} target_score=1", obstructed.tick, t.site.tick - 1);

    let target = t.actors[1];
    let capture = t.site.tick + 1;
    t.site.run("transfer-walker", &["B", "A", &target.to_string(), &t.b.identity, &capture.to_string(), "1"]);
    for _ in 0..2 {
        t.advance(1).await;
    }
    let first = capture + 2;
    assert_eq!(t.site.run("commit-walker", &[&first.to_string(), "1"]), "2");
    t.advance(1).await;
    assert_eq!(t.site.status()["owner"], "A");
    let check_import = |t: &TagTrial, count, revision| {
        t.check_score(count, revision);
        let imported = score(&t.a, target);
        assert_eq!((imported.times_tagged, imported.last_tag_revision), (count, revision));
        let reference_pose = t.rb.pose(t.reference_actors[1]);
        for peer in [&t.a, &t.b, &t.b_observer] {
            assert_eq!(peer.actor(&t.b.identity), target);
            assert_eq!(peer.pose(target), reference_pose);
        }
    };
    check_import(&t, 1, a.revision);
    let clear_again = t.next_view(false).await;
    let initial_tick = t.site.tick;
    let mut late = Peer::connect(&mut t.b_process, t.b_address, Role::Observer, "late-spectator").await;
    // Joining is processed at the next released tick. Hold the established reader on its initial frame.
    let ids = [t.actors[0], target, display::gate_id(&t.b)];
    let initial = display::snapshot(&t.b, &ids, initial_tick);
    let (next_hit, next_reference, offset) = t.shoot_past_moving_target(&clear_again, -lateral, 4, 205).await;
    let (next, control) = (decoded(&next_hit), decoded(&next_reference));
    assert_eq!((next.decision(), next.target), (Decision::Tagged, target));
    assert_eq!((control.decision(), control.target), (Decision::Tagged, t.reference_actors[1]));
    assert_eq!((next.revision, next.commit_tick), (control.revision, control.commit_tick));
    assert!(next.revision > b.revision);
    assert_eq!(next.commit_tick, clear_again.tick + 4);
    t.advance(1).await;
    check_import(&t, 2, next.revision);
    display::check_late_snapshot(&mut late, &initial, initial_tick).await;
    late.at(t.site.tick).await;
    assert_eq!(score(&late, target), score(&t.b, target));
    assert_eq!(late.pose(target), t.rb.pose(t.reference_actors[1]));
    eprintln!(
        "S4 late reader entered with the scored transferred target {target} at {initial_tick}, then observed revision {}",
        next.revision
    );
    let (old_hit, old_reference) = t.shoot(&clear, 1, 206).await;
    assert_eq!(old_hit.status(), ActionStatus::Ok);
    assert_eq!(old_hit.result, hit.result);
    assert_eq!(old_reference.result, reference.result);
    check_import(&t, 2, next.revision);
    eprintln!(
        "S4 target={} moved B->A at {first}; view={} commit={} lateral_m={offset:.3} revision={} target_score=2 original_commit={}",
        target, clear_again.tick, next.commit_tick, next.revision, a.commit_tick
    );
}

#[path = "tag_regional_faults.rs"]
mod faults;

#[tokio::test]
async fn the_original_sporting_socket_uses_the_shooters_confirmed_pose_after_handoff() {
    let mut t = TagTrial::new().await;
    let actor = t.actors[0];
    let initial = position(&t.a, actor);
    let capture = t.site.tick + 1;
    t.site.run("transfer-walker", &["A", "B", &actor.to_string(), &t.a.identity, &capture.to_string(), "1"]);
    let strides = [proto::Stroll { forward: -t.axis.y, right: t.axis.x, run: true, heading: 0. }; 10];
    tokio::join!(t.a.steps(actor, 1, &strides), t.ra.steps(t.reference_actors[0], 1, &strides));
    for _ in 0..2 {
        t.advance(1).await;
    }
    let first = capture + 2;
    assert_eq!(t.site.run("commit-walker", &[&first.to_string(), "1"]), "2");
    for _ in 0..3 {
        t.advance(1).await;
    }
    assert_eq!(t.site.status()["owner"], "B");
    assert_eq!(t.b.actor(&t.a.identity), actor);
    assert_eq!(t.b.actor(&t.b.identity), t.actors[1]);
    let confirmed = t.b.pose(actor);
    assert_eq!(confirmed.0.applied, 10);
    assert_eq!(confirmed, t.a.pose(actor));
    assert_eq!(confirmed, t.ra.pose(t.reference_actors[0]));
    assert!(initial.distance(position(&t.b, actor)) > 0.5);
    let view = t.view();
    assert!(!view.blocked);
    let (regional, reference) = t.shoot(&view, 1, 220).await;
    let (split, control) = (decoded(&regional), decoded(&reference));
    assert_eq!((split.decision(), split.target), (proto::tag_result::Decision::Tagged, t.actors[1]));
    assert_eq!((control.decision(), control.target), (split.decision(), t.reference_actors[1]));
    assert_eq!((split.revision, split.commit_tick), (control.revision, control.commit_tick));
    t.advance(1).await;
    t.check_score(1, split.revision);
    let (retried, _) = t.shoot(&view, 1, 221).await;
    assert_eq!(retried.result, regional.result);
    t.check_score(1, split.revision);
    eprintln!(
        "S4 migrated shooter={} owner=B pose={} commit={} target={} score=1",
        actor, confirmed.0.applied, split.commit_tick, split.target
    );
}

#[path = "tag_regional_display.rs"]
mod display;

#[path = "tag_regional_load.rs"]
mod load;

#[path = "tag_live_age.rs"]
mod live_age;
