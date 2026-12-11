// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{path::Path, sync::Arc};

use osage_sdk::{
    World,
    v0::{ActionRequest, ActionResult, ActionStatus, Role, ServerMessage, client_message, server_message},
};
use osage_server::world::{Harness, Owner, Replicated, SessionKind, Tick, bevy::prelude::*};
use osage_world_paris::{
    ParisWorld, TICK_HZ, Walkers,
    proto::{TagAttempt, TagPlayer, TagResult, tag_attempt::Point, tag_result::Decision},
    tag::{self, Gate, SportingParis, TagCourse, TagStore},
    walk::{EYES, Walk},
};
use prost::Message;
use tokio::sync::mpsc::UnboundedReceiver;

fn region(path: &Path, gates: Vec<Gate>) -> Harness {
    let walk = Walk::new(1., 240, 40, Vec2::new(-120., -20.), vec![0.; 240 * 40], Vec3::ZERO);
    let world = ParisWorld {
        door: None,
        walk: Arc::new(walk),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 0.,
        manifest_sha256: None,
    };
    let store = TagStore::open(path.to_owned(), "test-court".into()).unwrap();
    Harness::new(
        SportingParis::new(world, store, TagCourse { manifest_sha256: "test".into(), gates }).unwrap(),
        TICK_HZ,
    )
}

type Feed = UnboundedReceiver<ServerMessage>;

fn state(world: &mut World, feed: &mut Feed, actor: u64) -> TagPlayer {
    while let Ok(message) = feed.try_recv() {
        world.apply(&message);
    }
    world.get(actor, tag::PLAYER).expect("published sporting component")
}

fn place(h: &mut Harness, owner: u64, at: Vec3) -> u64 {
    let w = h.app.world_mut();
    let mut players = w.query::<(&Owner, &Replicated, &mut Transform)>();
    let (_, id, mut transform) = players.iter_mut(w).find(|(who, _, _)| who.0 == owner).unwrap();
    transform.translation = at;
    id.0
}

fn attempt(epoch: u64, seq: u64, view: u64) -> TagAttempt {
    TagAttempt {
        epoch,
        sequence: seq,
        view_tick: view,
        origin: Some(Point { x: 0., y: EYES, z: 0. }),
        direction: Some(Point { x: 1., y: 0., z: 0. }),
    }
}

fn send(h: &mut Harness, session: u64, actor: u64, request_id: u64, args: &TagAttempt) {
    h.send(
        session,
        client_message::Message::ActionRequest(ActionRequest {
            action: tag::TAG.into(),
            target: actor,
            request_id,
            arguments: args.encode_to_vec(),
        }),
    );
}

fn reply(feed: &mut Feed, id: u64) -> ActionResult {
    while let Ok(message) = feed.try_recv() {
        if let Some(server_message::Message::ActionResult(result)) = message.message
            && result.request_id == id
        {
            return result;
        }
    }
    panic!("missing reply for {id}")
}

#[test]
fn a_lost_reply_replays_on_reconnect_without_tagging_the_player_twice() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("tag.json");
    let mut h = region(&path, vec![]);
    let (alice, mut alice_feed) = h.join_with_identity(SessionKind::Human, Role::Player, "alice", true);
    let (bob, mut bob_feed) = h.join_with_identity(SessionKind::Human, Role::Player, "bob", true);
    let (_, mut observer) = h.join(SessionKind::Agent, Role::Observer, "spectator");
    h.run(3);
    let actor = place(&mut h, alice, Vec3::ZERO);
    let target = place(&mut h, bob, Vec3::new(100., 0., 0.));
    h.run(1);
    let mut replica = World::new(&h.welcome());
    let epoch = state(&mut replica, &mut observer, actor).epoch;
    assert_eq!(replica.entities().filter(|&id| replica.get::<TagPlayer>(id, tag::PLAYER).is_some()).count(), 2);
    assert_eq!(replica.get::<TagPlayer>(target, tag::PLAYER).unwrap().times_tagged, 0);
    let view = h.app.world().resource::<Tick>().0;
    let arg = attempt(epoch, 41, view);
    send(&mut h, bob, actor, 1, &arg); // An identified player cannot use another player's avatar.
    send(&mut h, alice, actor, 2, &arg);
    h.run(1);
    let commit = h.app.world().resource::<Tick>().0;
    assert_eq!(reply(&mut bob_feed, 1).status(), ActionStatus::Rejected);
    drop(alice_feed); // Original acknowledgement never reaches the originating client.
    h.leave(alice);
    h.run(1);
    let hit = state(&mut replica, &mut observer, target);
    assert_eq!((hit.times_tagged, hit.last_tag_revision), (1, 1));
    drop(h);

    let mut h = region(&path, vec![]);
    let (bob, mut bob_feed) = h.join_with_identity(SessionKind::Human, Role::Player, "bob", true);
    let (alice, new_feed) = h.join_with_identity(SessionKind::Human, Role::Player, "alice", true);
    alice_feed = new_feed;
    h.run(2);
    let new_actor = place(&mut h, alice, Vec3::ZERO);
    let new_target = place(&mut h, bob, Vec3::X * 100.);
    h.run(1);
    let mut replica = World::new(&h.welcome());
    let bob_state = state(&mut replica, &mut bob_feed, new_target);
    assert_ne!(bob_state.epoch, epoch);
    assert_eq!((bob_state.times_tagged, bob_state.last_tag_revision), (1, 1));
    assert_eq!(replica.get::<TagPlayer>(new_actor, tag::PLAYER).unwrap().last_action_revision, 1);
    send(&mut h, alice, actor, 80, &arg);
    h.run(1);
    let retried = reply(&mut alice_feed, 80);
    assert_eq!(retried.status(), ActionStatus::Ok);
    let result = TagResult::decode(retried.result.as_slice()).unwrap();
    assert_eq!(
        (result.decision(), result.target, result.revision, result.commit_tick),
        (Decision::Tagged, target, 1, commit)
    );
    let mut changed = arg;
    changed.direction.as_mut().unwrap().x = -1.;
    send(&mut h, alice, actor, 81, &changed);
    h.run(1);
    assert_eq!(reply(&mut alice_feed, 81).status(), ActionStatus::Rejected);
    send(&mut h, alice, actor, 82, &attempt(epoch, 42, view));
    h.run(1);
    assert_eq!(reply(&mut alice_feed, 82).status(), ActionStatus::Rejected);
    assert_eq!(state(&mut replica, &mut bob_feed, new_target).times_tagged, 1);
}

#[test]
fn historic_gate_miss_cooldown_and_expiry_have_correlated_answers() {
    let tmp = tempfile::tempdir().unwrap();
    let gate = Gate { centre: [50., 1., 0.], half_extents: [0.5, 2., 1.], travel: [0., 0., 0.], period_ticks: 0 };
    let mut h = region(&tmp.path().join("court.json"), vec![gate]);
    let (alice, mut a) = h.join_with_identity(SessionKind::Human, Role::Player, "alice", true);
    let (bob, _) = h.join_with_identity(SessionKind::Human, Role::Player, "bob", true);
    let (observer, mut o) = h.join_with_identity(SessionKind::Human, Role::Observer, "viewer", true);
    h.run(2);
    let id = place(&mut h, alice, Vec3::ZERO);
    let target = place(&mut h, bob, Vec3::X * 100.);
    h.run(1);
    let mut replica = World::new(&h.welcome());
    let epoch = state(&mut replica, &mut o, id).epoch;
    let view = h.app.world().resource::<Tick>().0;
    let arg = attempt(epoch, 1, view);
    send(&mut h, observer, id, 1, &arg);
    send(&mut h, alice, id, 1, &arg);
    send(&mut h, alice, id, 2, &attempt(epoch, 2, view));
    h.run(1);
    assert_eq!(reply(&mut o, 1).status(), ActionStatus::Rejected);
    let blocked = reply(&mut a, 1);
    assert_eq!(TagResult::decode(blocked.result.as_slice()).unwrap().decision(), Decision::Blocked);
    assert_eq!(reply(&mut a, 2).reason, "tag cooldown");
    h.run(6);
    send(&mut h, alice, id, 3, &attempt(epoch, 3, view));
    h.run(1);
    assert_eq!(reply(&mut a, 3).reason, "view tick expired");
    let mut miss = attempt(epoch, 4, h.app.world().resource::<Tick>().0);
    miss.direction.as_mut().unwrap().x = -1.;
    send(&mut h, alice, id, 4, &miss);
    h.run(1);
    let result = TagResult::decode(reply(&mut a, 4).result.as_slice()).unwrap();
    assert_eq!((result.decision(), result.revision), (Decision::Miss, 2));
    assert_eq!(state(&mut replica, &mut o, target).times_tagged, 0);
}

#[test]
fn a_failed_write_leaves_the_score_and_sequence_available_for_a_safe_retry() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("court.json");
    let mut h = region(&path, vec![]);
    assert!(TagStore::open(path.clone(), "test-court".into()).is_err());
    let (alice, mut a) = h.join_with_identity(SessionKind::Human, Role::Player, "alice", true);
    let (bob, mut b) = h.join_with_identity(SessionKind::Human, Role::Player, "bob", true);
    h.run(2);
    let id = place(&mut h, alice, Vec3::ZERO);
    let target = place(&mut h, bob, Vec3::X * 100.);
    h.run(1);
    let mut replica = World::new(&h.welcome());
    let epoch = state(&mut replica, &mut b, id).epoch;
    let arg = attempt(epoch, 50, h.app.world().resource::<Tick>().0);
    let obstruction = tmp.path().join("court.json.pending");
    std::fs::create_dir(&obstruction).unwrap();
    send(&mut h, alice, id, 1, &arg);
    h.run(1);
    assert_eq!(reply(&mut a, 1).status(), ActionStatus::Failed);
    assert_eq!(state(&mut replica, &mut b, target).times_tagged, 0);
    std::fs::remove_dir(&obstruction).unwrap();
    send(&mut h, alice, id, 2, &arg);
    h.run(1);
    assert_eq!(reply(&mut a, 2).status(), ActionStatus::Ok);
    assert_eq!(state(&mut replica, &mut b, target).times_tagged, 1);
    drop(h);
    assert!(TagStore::open(path, "another-court".into()).is_err());
}
