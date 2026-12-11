// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{path::Path, sync::Arc};

use osage_sdk::{
    World,
    v0::{ActionRequest, ActionResult, ActionStatus, Role, ServerMessage, client_message, server_message},
};
use osage_server::world::{
    Harness, SessionKind,
    bevy::math::{Vec2, Vec3},
};
use osage_world_paris::{ParisWorld, TICK_HZ, Walkers, door::DoorStore, proto, types, walk::Walk};
use prost::Message;
use tokio::sync::mpsc::UnboundedReceiver;

fn paris(path: &Path) -> ParisWorld {
    let walk = Walk::new(0.5, 12, 12, Vec2::splat(-3.), vec![0.; 144], Vec3::ZERO);
    ParisWorld {
        walk: Arc::new(walk),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 1.,
        manifest_sha256: None,
        door: Some(DoorStore::open(path.to_owned()).unwrap().at_hinge([12., 45., 67.])),
    }
}

fn region(path: &Path) -> Harness {
    Harness::new(paris(path), TICK_HZ)
}

#[test]
fn scoped_visit_shares_the_door_but_only_players_see_nearby_walkers() {
    let dir = tempfile::tempdir().unwrap();
    let mut region = Harness::new(osage_world_paris::SpatialParis(paris(&dir.path().join("door.json"))), TICK_HZ);
    let (_, mut player) = region.join(SessionKind::Human, Role::Player, "walker");
    let (_, mut observer) = region.join(SessionKind::Agent, Role::Observer, "reader");
    region.run(3);
    for (feed, walkers) in [(&mut player, true), (&mut observer, false)] {
        let mut replica = World::new(&region.welcome());
        while let Ok(message) = feed.try_recv() {
            replica.apply(&message);
        }
        assert!(replica.entities().any(|e| replica.get::<proto::World>(e, types::WORLD).is_some()));
        assert!(replica.entities().any(|e| replica.get::<proto::DoorState>(e, types::DOOR).is_some()));
        assert_eq!(replica.entities().any(|e| replica.get::<proto::Walker>(e, types::WALKER).is_some()), walkers);
    }
}

fn request(target: u64, open: bool, expected: u64) -> client_message::Message {
    let args = proto::DoorSet {
        id: "grenelle-door".into(),
        open: Some(open),
        expected_revision: Some(expected),
        expected_owner_epoch: None,
        incarnation: "tab-01".into(),
    };
    client_message::Message::ActionRequest(ActionRequest {
        target,
        request_id: 41,
        action: osage_world_paris::door::SET.into(),
        arguments: args.encode_to_vec(),
    })
}

fn snapshot(h: &Harness, feed: &mut UnboundedReceiver<ServerMessage>) -> (u64, proto::DoorState) {
    let mut replica = World::new(&h.welcome());
    while let Ok(message) = feed.try_recv() {
        replica.apply(&message);
    }
    let (id, state) = replica.entities().find_map(|id| replica.get(id, types::DOOR).map(|state| (id, state))).unwrap();
    let transform = replica.get::<osage_sdk::components::Transform>(id, osage_sdk::types::TRANSFORM).unwrap();
    let position = transform.translation.unwrap();
    assert_eq!([position.x, position.y, position.z], [12., 45., 67.]);
    (id, state)
}

fn reply(feed: &mut UnboundedReceiver<ServerMessage>) -> ActionResult {
    while let Ok(message) = feed.try_recv() {
        if let Some(server_message::Message::ActionResult(result)) = message.message {
            assert_eq!(result.request_id, 41);
            return result;
        }
    }
    panic!("door action unanswered");
}

#[test]
fn lost_open_reply_cannot_reopen_a_closed_door_after_restart() {
    let folder = tempfile::tempdir().unwrap();
    let file = folder.path().join("door.json");
    let mut h = region(&file);
    let (alice, _) = h.join_with_identity(SessionKind::Human, Role::Player, "alice", true);
    let (bob, mut bob_feed) = h.join_with_identity(SessionKind::Human, Role::Player, "bob", true);
    let (agent, mut agent_feed) = h.join(SessionKind::Agent, Role::Agent, "observer");
    let (guest, mut guest_feed) = h.join(SessionKind::Human, Role::Player, "guest");
    h.run(2);
    let (door, initial) = snapshot(&h, &mut agent_feed);
    assert_eq!((initial.id.as_str(), initial.open, initial.revision), ("grenelle-door", false, 0));
    h.send(agent, request(door, true, 0));
    h.send(guest, request(door, true, 0));
    h.run(1);
    assert_eq!(reply(&mut agent_feed).status(), ActionStatus::Rejected);
    assert_eq!(reply(&mut guest_feed).status(), ActionStatus::Rejected);

    h.send(alice, request(door, true, 0));
    h.leave(alice);
    h.run(1);
    let (_, opened) = snapshot(&h, &mut bob_feed);
    assert_eq!((opened.open, opened.revision), (true, 1));
    h.send(bob, request(door, false, 1));
    h.run(1);
    assert_eq!(reply(&mut bob_feed).status(), ActionStatus::Ok);
    drop(h);

    let mut h = region(&file);
    let (alice, mut answers) = h.join_with_identity(SessionKind::Human, Role::Player, "alice", true);
    h.run(2);
    let (door, closed) = snapshot(&h, &mut answers);
    assert_eq!((closed.open, closed.revision), (false, 2));
    h.send(alice, request(door, true, 0));
    h.run(1);
    let replayed = reply(&mut answers);
    assert_eq!(replayed.status(), ActionStatus::Ok);
    assert_eq!(proto::DoorState::decode(replayed.result.as_slice()).unwrap(), opened);
    h.send(alice, request(door, false, 0));
    h.run(1);
    assert_eq!(reply(&mut answers).status(), ActionStatus::Rejected);
    let (_, mut fresh) = h.join(SessionKind::Human, Role::Observer, "returning");
    h.run(1);
    assert_eq!(snapshot(&h, &mut fresh).1, closed);
}

#[test]
fn failed_persistence_keeps_the_revision_and_the_request_key_available() {
    let folder = tempfile::tempdir().unwrap();
    let file = folder.path().join("door.json");
    let mut h = region(&file);
    assert!(DoorStore::open(file.clone()).is_err());
    let (writer, mut feed) = h.join_with_identity(SessionKind::Human, Role::Player, "writer", true);
    h.run(2);
    let (id, _) = snapshot(&h, &mut feed);
    let pending = folder.path().join("door.json.pending");
    std::fs::create_dir(&pending).unwrap();
    h.send(writer, request(id, true, 0));
    h.run(1);
    assert_eq!(reply(&mut feed).status(), ActionStatus::Failed);
    assert!(!file.exists());
    std::fs::remove_dir(pending).unwrap();
    h.send(writer, request(id, true, 0));
    h.run(1);
    let success = reply(&mut feed);
    assert_eq!(success.status(), ActionStatus::Ok);
    assert_eq!(proto::DoorState::decode(success.result.as_slice()).unwrap().revision, 1);
}
