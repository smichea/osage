// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Read the remote sporting entities from one ordinary gateway, including its interest boundaries.
use super::{Peer, Role, TagTrial, Vec3, launch, position, proto, score, tag};
use osage_sdk::v0::{Subscribe, client_message};
use osage_world_paris::types;
use std::time::Duration;
use tokio::time::timeout;

const DISPLAY: &str = "paris.tag_display/1";

fn present(peer: &Peer, id: u64) -> bool {
    peer.world.entities().any(|entity| entity == id)
}

pub(super) fn gate_id(peer: &Peer) -> u64 {
    let ids: Vec<_> =
        peer.world.entities().filter(|&id| peer.world.get::<proto::TagGate>(id, tag::GATE).is_some()).collect();
    assert_eq!(ids.len(), 1, "exactly one gate on gateway of {}", peer.identity);
    ids[0]
}

fn marker(peer: &Peer) -> Option<proto::TagDisplay> {
    let id = peer.world.entities().find(|&id| peer.world.get::<proto::World>(id, types::WORLD).is_some())?;
    peer.world.get(id, DISPLAY)
}

pub(super) fn position_at(peer: &Peer, id: u64, tick: u64) -> Vec3 {
    let frame = marker(peer).expect("sporting world frame");
    assert!(frame.complete && frame.tick == tick, "{frame:?}");
    let component = peer.world.get::<proto::TagDisplay>(id, DISPLAY).expect("timestamped display image");
    assert_eq!(component.tick, tick, "public pose belongs to the displayed world tick");
    let p = component.pose.expect("visible body's public transform").translation.unwrap();
    Vec3::new(p.x, p.y, p.z)
}

async fn read_until(peer: &mut Peer, ready: impl Fn(&Peer) -> bool) {
    timeout(Duration::from_secs(5), async {
        while !ready(peer) {
            let message = peer.session.next_message().await.unwrap().unwrap();
            peer.world.apply(&message);
        }
    })
    .await
    .expect("expected state on this SDK socket at the held clock");
}

pub(super) async fn capture_at(peer: &mut Peer, tick: u64) -> bool {
    read_until(peer, |p| marker(p).is_some_and(|m| m.tick == tick)).await;
    marker(peer).unwrap().complete
}

type Snapshot = std::collections::HashMap<u64, (proto::TagDisplay, Option<proto::TagPlayer>)>;

pub(super) fn snapshot(peer: &Peer, ids: &[u64], tick: u64) -> Snapshot {
    let scene = peer
        .world
        .entities()
        .find(|&id| peer.world.get::<proto::World>(id, types::WORLD).is_some())
        .expect("sporting scene");
    ids.iter()
        .copied()
        .chain([scene])
        .map(|id| {
            let marker = peer.world.get::<proto::TagDisplay>(id, DISPLAY).unwrap();
            assert!(marker.complete && marker.tick == tick);
            (id, (marker, peer.world.get(id, tag::PLAYER)))
        })
        .collect()
}

/// The first publication to a late spectator on the target's home gateway
/// includes the last complete frame and its scores before any newer delta.
pub(super) async fn check_late_snapshot(reader: &mut Peer, expected: &Snapshot, tick: u64) {
    use osage_sdk::v0::server_message;
    use std::collections::HashSet;
    let mut seen = HashSet::new();
    timeout(Duration::from_secs(5), async {
        while seen.len() < expected.len() {
            let message = reader.session.next_message().await.unwrap().unwrap();
            reader.world.apply(&message);
            match message.message {
                Some(server_message::Message::EntityEnter(enter)) if expected.contains_key(&enter.entity) => {
                    assert!(seen.insert(enter.entity), "duplicate entity in the late snapshot");
                    assert_eq!(enter.snapshot_tick, Some(tick));
                    let (marker, score) = expected[&enter.entity];
                    assert_eq!(reader.world.get::<proto::TagDisplay>(enter.entity, DISPLAY), Some(marker));
                    assert_eq!(reader.world.get::<proto::TagPlayer>(enter.entity, tag::PLAYER), score);
                }
                Some(server_message::Message::ComponentChanged(change)) if expected.contains_key(&change.entity) => {
                    panic!("sporting delta arrived before the initial snapshot was complete");
                }
                _ => {}
            }
        }
    })
    .await
    .expect("late reader receives the existing scored scene");
}

#[tokio::test]
async fn nearby_shadows_exit_and_reenter_the_same_cells_as_local_players() {
    check_scope_round_trip(false, false).await;
}

#[tokio::test]
async fn compact_scope_reentry_restores_the_legacy_pose() {
    check_scope_round_trip(true, false).await;
}

#[tokio::test]
async fn projected_scope_reentry_restores_the_absolute_pose() {
    check_scope_round_trip(false, true).await;
}
async fn check_scope_round_trip(compact: bool, project: bool) {
    let mut t = TagTrial::configured_reader_options(true, compact, project).await;
    let [_, target] = t.actors;
    let reference_target = t.reference_actors[1];
    let gate = gate_id(&t.b);
    // An incomplete marker is terminal for its held tick. Under load a live
    // peer can miss the display deadline, so release a new tick only after
    // both regions explicitly report the status of the previous capture.
    let limit = t.site.tick + 3;
    loop {
        let tick = t.site.tick;
        let (a, _) = tokio::join!(capture_at(&mut t.a, tick), capture_at(&mut t.b, tick));
        if a {
            break;
        }
        assert!(tick < limit, "shooter's scoped view remains incomplete through tick {tick}");
        t.advance(1).await;
    }
    read_until(&mut t.a, |p| present(p, gate) && present(p, target)).await;
    assert_eq!(gate_id(&t.a), gate);
    assert!(present(&t.ra, reference_target));
    assert!(!present(&t.b_observer, target), "an unanchored scoped observer sees the gate");
    t.walk_100m().await;
    read_until(&mut t.a, |p| !present(p, target)).await;
    assert!(!present(&t.ra, reference_target));
    assert_eq!(gate_id(&t.a), gate);
    t.a.session
        .send(client_message::Message::Subscribe(Subscribe { subscription_id: 31, query: format!("entity/{target}") }))
        .await
        .unwrap();
    t.a.ingress_barrier().await;
    t.advance(1).await;
    assert!(!present(&t.a, target), "subscription respects spatial visibility");
    // First draw after spatial re-entry also needs an orientation a fresh mesh can use.
    let heading = 0.79f32;
    let (sin, cos) = heading.sin_cos();
    let back = proto::Stroll {
        forward: (-t.axis).dot(super::Vec2::new(-sin, -cos)),
        right: (-t.axis).dot(super::Vec2::new(cos, -sin)),
        run: true,
        heading,
    };
    let mut first = t.b.pose(target).0.applied + 1;
    let moves = [back; 24];
    let mut crossed = false;
    for _ in 0..66 {
        tokio::join!(t.b.steps(target, first, &moves), t.rb.steps(reference_target, first, &moves));
        first += 24;
        t.advance(12).await;
        assert_eq!(present(&t.a, target), present(&t.ra, reference_target), "ordinary scope at {}", t.site.tick);
        if present(&t.a, target) {
            assert_eq!(score(&t.a, target), score(&t.b, target));
            assert_eq!(gate_id(&t.a), gate);
            crossed = true;
            break;
        }
    }
    assert!(crossed, "same ID re-enters the shooter's neighbourhood");
    let rotation = t.rb.pose(reference_target).1.rotation.unwrap();
    assert!(rotation.y.abs() > 0.2);
    let first = t.site.tick;
    let mut prior = None;
    for _ in 0..8 {
        let tick = t.site.tick;
        if capture_at(&mut t.a, tick).await {
            read_until(&mut t.a, |p| p.world.get::<proto::TagDisplay>(target, DISPLAY).is_some_and(|v| v.tick == tick))
                .await;
            let pose = t.a.world.get::<proto::TagDisplay>(target, DISPLAY).unwrap().pose.unwrap();
            assert_eq!(pose.rotation, Some(rotation), "re-entered body retains the exact reference orientation");
            if prior == tick.checked_sub(1) {
                return;
            }
            prior = Some(tick);
        }
        t.advance(1).await;
    }
    panic!("no adjacent complete poses following re-entry at {first}");
}

#[tokio::test]
async fn loss_of_a_region_withdraws_its_display_entities_on_the_surviving_gateway() {
    let mut t = TagTrial::new().await;
    let target = t.actors[1];
    let old_gate = gate_id(&t.b);
    // The first tick produced by each newly admitted region primes its lease's history.
    // A can wait for the peer at the next tick once both have completed the first.
    t.advance(1).await;
    read_until(&mut t.a, |p| present(p, target) && present(p, old_gate)).await;
    t.b_process.0.kill().unwrap();
    t.b_process.0.wait().unwrap();
    t.site.release();
    let withdrawn_at = t.site.tick;
    read_until(&mut t.a, |p| {
        !present(p, target) && !present(p, old_gate) && marker(p).is_some_and(|m| m.tick == withdrawn_at && !m.complete)
    })
    .await;
    let old_ids_stay_absent = |p: &Peer| {
        assert!(
            !present(p, target) && !present(p, old_gate),
            "retired display reappeared at SDK tick {}",
            p.world.tick()
        );
    };
    let (mut new_region, address) = launch(&t.site, "B");
    let mut visitor = Peer::connect(&mut new_region, address, Role::Player, "right").await;
    t.site.release();
    let first = t.site.tick;
    // The first B frame has no T-1 from this generation. A may have retired this
    // tick as incomplete before B captured it. Synchronize on both first frames.
    tokio::join!(
        read_until(&mut t.a, |p| {
            old_ids_stay_absent(p);
            p.world.tick() == first
        }),
        visitor.at(first)
    );
    let replacement = visitor.actor(&visitor.identity);
    let new_gate = gate_id(&visitor);
    assert_ne!(target, replacement);
    assert_ne!(old_gate, new_gate);
    // Follow the complete frame and two further ticks, checking every message
    // on the shooter's socket for even a transient re-entry under an old ID.
    for _ in 0..3 {
        t.site.release();
        let tick = t.site.tick;
        tokio::join!(
            read_until(&mut t.a, |p| {
                old_ids_stay_absent(p);
                [replacement, new_gate].iter().all(|&id| {
                    p.world.get::<proto::TagDisplay>(id, DISPLAY).is_some_and(|m| m.complete && m.tick == tick)
                }) && marker(p).is_some_and(|m| m.complete && m.tick == tick)
                    && p.world.tick() == tick
            }),
            visitor.at(tick)
        );
        assert_eq!(gate_id(&t.a), new_gate);
        assert_eq!(position_at(&t.a, replacement, tick), position(&visitor, replacement));
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn a_held_neighbour_cannot_hold_each_new_walking_tick() {
    use std::{fs, process::Command, time::Instant};
    let mut t = TagTrial::new().await;
    let [shooter, target] = t.actors;
    let gate = gate_id(&t.b);
    let destination = t.site.tick + 96;
    let start = position(&t.a, shooter);
    let strides = [proto::Stroll { forward: -t.axis.y, right: t.axis.x, run: true, heading: 0. }; 24];
    tokio::join!(t.a.steps(shooter, 1, &strides), t.ra.steps(t.reference_actors[0], 1, &strides));
    let pid = t.b_process.0.id().to_string();
    assert!(Command::new("kill").args(["-STOP", &pid]).status().unwrap().success());
    timeout(Duration::from_secs(4), async {
        loop {
            let status = fs::read_to_string(format!("/proc/{pid}/status")).unwrap();
            if status.lines().any(|s| s.starts_with("State:") && s.split_whitespace().nth(1) == Some("T")) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .expect("neighbour stopped before clock release");
    let from = Instant::now();
    t.site.release_through(destination);
    // Repeating the permitted 2-tick rendezvous 96 times would require at least 6.4 seconds.
    timeout(Duration::from_secs(5), async {
        tokio::join!(t.a.at(destination), t.ra.at(destination));
    })
    .await
    .expect("the live shooter and its one-region control advanced while B was stopped");
    let duration = from.elapsed();
    assert_eq!(t.a.pose(shooter), t.ra.pose(t.reference_actors[0]));
    assert_eq!(t.a.pose(shooter).0.applied, 24);
    assert!(position(&t.a, shooter).distance(start) > 0.8);
    assert!(!present(&t.a, target) && !present(&t.a, gate));
    let incomplete = marker(&t.a).unwrap();
    assert_eq!((incomplete.tick, incomplete.complete), (destination, false));
    assert!(Command::new("kill").args(["-CONT", &pid]).status().unwrap().success());
    t.b.at(destination).await;
    t.advance(1).await;
    read_until(&mut t.a, |p| {
        marker(p).is_some_and(|m| m.complete && m.tick == destination + 1) && present(p, target) && present(p, gate)
    })
    .await;
    assert_eq!(position_at(&t.a, target, destination + 1), position(&t.b, target));
    eprintln!(
        "The live region advanced 96 ticks in {duration:?} with B stopped and restored the same target and gate at {}.",
        destination + 1
    );
}

/// A reader's first image has no previous quaternion to reuse. Check it against
/// the sending region's absolute pose, including after the walker changes owner.
#[tokio::test]
async fn a_new_reader_gets_the_absolute_turn_of_a_held_walker_on_each_owner() {
    check_late_owner_rotation(false, false).await;
}

#[tokio::test]
async fn compact_reader_gets_the_absolute_turn_on_both_owners() {
    check_late_owner_rotation(true, false).await;
}

#[tokio::test]
async fn projected_reader_gets_the_absolute_turn_on_both_owners() {
    check_late_owner_rotation(false, true).await;
}
async fn check_late_owner_rotation(compact: bool, project: bool) {
    let mut t = TagTrial::new().await;
    let actor = t.actors[0];
    let mut received = Vec::new();
    let mut authoritative = Vec::new();
    for (index, heading) in [0.93f32, -0.47].into_iter().enumerate() {
        if index == 1 {
            let capture = t.site.tick + 1;
            t.site.run("transfer-walker", &["A", "B", &actor.to_string(), &t.a.identity, &capture.to_string(), "1"]);
            t.advance(1).await;
            t.advance(1).await;
            t.site.run("commit-walker", &[&(capture + 2).to_string(), "1"]);
            t.advance(1).await;
            assert_eq!(t.site.status()["owner"], "B");
        }
        let first = 2 * index as u64 + 1;
        let turn = [proto::Stroll { heading, ..Default::default() }; 2];
        tokio::join!(t.a.steps(actor, first, &turn), t.ra.steps(t.reference_actors[0], first, &turn));
        for _ in 0..4 {
            t.advance(1).await;
        }
        let (walk, transform) = t.ra.pose(t.reference_actors[0]);
        assert_eq!(walk.applied, first + 1);
        let rotation = transform.rotation.unwrap();
        assert!(rotation.y.abs() > 0.2, "the late socket needs an authored nonidentity orientation");

        let tick = t.site.tick;
        assert!(capture_at(&mut t.b, tick).await);
        let mut late = Peer::connect_reader(
            &mut t.b_process,
            t.b_address,
            Role::Observer,
            &format!("late-turn-{index}"),
            compact,
            project,
        )
        .await;
        t.advance(1).await;
        let actual = timeout(Duration::from_secs(5), async {
            loop {
                let message = late.session.next_message().await.unwrap().unwrap();
                late.world.apply(&message);
                if let Some(osage_sdk::v0::server_message::Message::EntityEnter(enter)) = message.message
                    && enter.entity == actor
                {
                    assert_eq!(enter.snapshot_tick, Some(tick));
                    let stamp = late.world.get::<proto::TagDisplay>(actor, DISPLAY).unwrap();
                    assert!(stamp.complete && stamp.tick == tick);
                    return stamp.pose.unwrap().rotation;
                }
            }
        })
        .await
        .expect("late SDK receives the existing pose in its first snapshot");
        eprintln!("late SDK snapshot tick={tick} heading={heading} received={actual:?} authoritative={rotation:?}");
        received.push(actual);
        authoritative.push(Some(rotation));
    }
    assert_eq!(received, authoritative, "first snapshots before and after handoff need absolute quaternions");
}

/// Frozen or ordinary legacy SDK and opted-in TS SDK on the same actual gateway.
#[tokio::test]
#[ignore = "requires built packages/sdk-ts/dist and Node with WebSocket"]
async fn mixed_typescript_readers_reconnect_on_the_same_gate() {
    typescript_readers("suffix-readers.mjs").await;
}

#[tokio::test]
#[ignore = "requires built packages/sdk-ts/dist and Node with WebSocket"]
async fn projected_typescript_reader_reconnects_on_the_same_gate() {
    typescript_readers("projected-readers.mjs").await;
}

async fn typescript_readers(experiment: &str) {
    let mut t = TagTrial::new().await;
    let directory = tempfile::tempdir().unwrap();
    let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/experiments").join(experiment);
    let mut child = super::super::Region(
        std::process::Command::new("node")
            .arg(script)
            .arg(format!("ws://{}", t.b_address))
            .arg(directory.path())
            .arg(t.actors[0].to_string())
            .spawn()
            .unwrap(),
    );
    for stage in 1..=2 {
        let ready = directory.path().join(format!("ready-{stage}"));
        timeout(Duration::from_secs(10), async {
            while !ready.exists() {
                assert!(child.0.try_wait().unwrap().is_none(), "Node SDK reader exited before handshake");
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        let actor = t.actors[0];
        let first = 2 * stage - 1;
        let heading = if stage == 1 { 0.93 } else { -0.47 };
        let turn = [proto::Stroll { heading, ..Default::default() }; 2];
        tokio::join!(t.a.steps(actor, first, &turn), t.ra.steps(t.reference_actors[0], first, &turn));
        if experiment == "projected-readers.mjs" && stage == 2 {
            // The reconnect must observe an actual pre-transfer mirror, before
            // the walker checkpoint installs its non-projectable shadow.
            t.advance(1).await;
            t.advance(1).await;
        }
        if stage == 2 {
            let capture = t.site.tick + 1;
            t.site.run("transfer-walker", &["A", "B", &actor.to_string(), &t.a.identity, &capture.to_string(), "1"]);
            t.advance(1).await;
            t.advance(1).await;
            t.site.run("commit-walker", &[&(capture + 2).to_string(), "1"]);
            t.advance(1).await;
            assert_eq!(t.site.status()["owner"], "B");
        }
        for _ in 0..7 {
            t.advance(1).await;
        }
    }
    let status = timeout(Duration::from_secs(10), async {
        loop {
            if let Some(status) = child.0.try_wait().unwrap() {
                return status;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert!(status.success());
}
