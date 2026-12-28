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

#[test]
fn private_opening_follows_the_first_admitted_batch_only_for_the_controller() {
    use osage_server::world::{EntityIds, Owner, Replicated};
    use osage_world_paris::{FixedParisWalk, SpatialParis, walk::DoorPanel};
    let dir = tempfile::tempdir().unwrap();
    let ledger = dir.path().join("ledger");
    std::fs::write(&ledger, b"fixture").unwrap();
    let mut world = paris(&dir.path().join("unused.json"));
    world.door = Some(
        DoorStore::open_region(dir.path().join("shared.json"), "A".into(), [1; 32], ledger)
            .unwrap()
            .with_panel_clock(None)
            .unwrap(),
    );
    world.walk =
        Arc::new((*world.walk).clone().with_door(DoorPanel::new([2., 0., 2.], [1., 2., 0.1], 0., 90.).unwrap()));
    let mut h = Harness::new(FixedParisWalk(SpatialParis(world)).with_walk_advisories(true, true), TICK_HZ);
    h.app.insert_resource(EntityIds::with_shared_reservations([8; 16], || Ok(101..=200), |_, _| Ok(())).unwrap());
    let (session, mut player) = h.join_with_identity(SessionKind::Human, Role::Player, "alice", true);
    let (successor, mut nearby) = h.join(SessionKind::Human, Role::Player, "bob");
    let (_, mut observer) = h.join(SessionKind::Agent, Role::Observer, "reader");
    h.run(2);
    let mut replica = World::new(&h.welcome());
    while let Ok(m) = player.try_recv() {
        replica.apply(&m);
    }
    let actor = replica.controlled_by("alice").unwrap();
    let door = replica.entities().find(|&id| replica.get::<proto::DoorState>(id, types::DOOR).is_some()).unwrap();
    let input = h.schema().id(types::WALK_STEPS).unwrap();
    let private = h.schema().id(types::PRIVATE_OPENING).unwrap();
    let batch = |first, n| {
        osage_sdk::intent(
            first + n - 1,
            actor,
            input,
            &proto::WalkSteps { first, steps: vec![proto::Stroll { forward: 1., ..Default::default() }; n as usize] },
        )
    };
    let collect = |rx: &mut UnboundedReceiver<ServerMessage>| {
        std::iter::from_fn(|| rx.try_recv().ok())
            .filter_map(|m| match m.message? {
                server_message::Message::EntityEnter(e) => {
                    assert!(e.components.iter().all(|c| c.r#type != private));
                    None
                }
                server_message::Message::ComponentChanged(c) if c.component.as_ref().unwrap().r#type == private => {
                    Some(c)
                }
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    h.send(session, batch(1, 2));
    h.run(1);
    assert!(collect(&mut player).is_empty());
    let set = |revision, open| {
        let client_message::Message::ActionRequest(mut req) = request(door, open, revision) else { unreachable!() };
        let mut args = proto::DoorSet::decode(req.arguments.as_slice()).unwrap();
        args.expected_owner_epoch = Some(1);
        req.arguments = args.encode_to_vec();
        req.request_id += revision;
        client_message::Message::ActionRequest(req)
    };
    for revision in 0..3 {
        h.send(session, set(revision, revision != 1));
        h.run(1);
    }
    h.send(session, batch(3, 6));
    h.send(session, batch(9, 2));
    h.run(1);
    let changes = collect(&mut player);
    assert_eq!(changes.len(), 1);
    let c = &changes[0];
    assert_ne!(c.entity, actor);
    assert!(!c.removed);
    let packet = proto::PrivateOpening::decode(c.component.as_ref().unwrap().value.as_slice()).unwrap();
    assert_eq!(packet.actor, actor);
    let n = packet.notice.unwrap();
    assert_eq!((n.session, n.door, n.owner_epoch, n.open_revision, n.restart, n.tail), (session, door, 1, 3, 3, 8));
    assert!(n.admitted_us > 0);
    println!(
        "private-opening {}",
        serde_json::json!({"change":c.encode_to_vec(),"actor":actor,"session":session,
        "door":door,"type":private,"admitted":n.admitted_us})
    );
    h.send(session, batch(3, 6));
    h.run(1);
    assert!(collect(&mut player).is_empty());
    h.send(session, set(3, false));
    h.run(1);
    let removed = collect(&mut player);
    assert_eq!(removed.len(), 1);
    assert!(removed[0].removed);
    assert!(collect(&mut nearby).is_empty());
    assert!(collect(&mut observer).is_empty());

    // A replacement session may still see the public actor. It needs a
    // fresh admission with no reliable value copied from the old session.
    h.send(session, set(4, true));
    h.run(1);
    h.send(session, batch(11, 2));
    h.run(1);
    assert_eq!(collect(&mut player).len(), 1);
    let ecs = h.app.world_mut();
    let mut owners = ecs.query::<(&Replicated, &mut Owner)>();
    let (_, mut owner) = owners.iter_mut(ecs).find(|(id, _)| id.0 == actor).unwrap();
    *owner = Owner(successor);
    h.run(1);
    assert!(std::iter::from_fn(|| player.try_recv().ok()).any(|m| matches!(
        m.message, Some(server_message::Message::EntityLeave(e)) if e.entity == c.entity)));
    assert!(collect(&mut nearby).is_empty());
    h.send(successor, batch(13, 4));
    h.run(1);
    let new_changes = collect(&mut nearby);
    assert_eq!(new_changes.len(), 1);
    assert_ne!(new_changes[0].entity, c.entity);
    let next = proto::PrivateOpening::decode(new_changes[0].component.as_ref().unwrap().value.as_slice()).unwrap();
    assert_eq!(next.actor, actor);
    assert_eq!(next.notice.unwrap().session, successor);
    assert!(collect(&mut player).is_empty());
    assert!(collect(&mut observer).is_empty());
}

#[test]
#[should_panic(expected = "private opening requires spatial replication")]
fn an_unscoped_world_cannot_publish_private_openings() {
    let dir = tempfile::tempdir().unwrap();
    let _ = osage_world_paris::FixedParisWalk(paris(&dir.path().join("door.json"))).with_walk_advisories(true, true);
}

#[test]
fn scoped_translation_is_certified_only_for_a_current_remote_state() {
    use osage_server::world::{Replicated, Volatile};
    use osage_world_paris::{FixedParisWalk, SpatialParis};
    let dir = tempfile::tempdir().unwrap();
    let world = FixedParisWalk(SpatialParis(paris(&dir.path().join("door.json"))));
    let mut h = Harness::new(world.with_walk_publication(false, false, true), TICK_HZ);
    let (session, mut owner) = h.join(SessionKind::Human, Role::Player, "alice");
    let (_, mut remote) = h.join(SessionKind::Human, Role::Player, "bob");
    h.run(2);
    let mut replica = World::new(&h.welcome());
    while let Ok(m) = owner.try_recv() {
        replica.apply(&m);
    }
    let actor = replica.controlled_by("alice").unwrap();
    let pose = h.schema().id(types::WALK_POSE).unwrap();
    let input = h.schema().id(types::WALK_STEPS).unwrap();
    let read = |feed: &mut UnboundedReceiver<ServerMessage>| {
        std::iter::from_fn(|| feed.try_recv().ok())
            .filter_map(|m| {
                let server_message::Message::State(s) = m.message? else { return None };
                s.values.into_iter().find_map(|value| {
                    let part = value.component?;
                    (value.entity == actor && part.r#type == pose)
                        .then(|| (s.tick, proto::WalkPose::decode(part.value.as_slice()).unwrap()))
                })
            })
            .collect::<Vec<_>>()
    };
    h.send(
        session,
        osage_sdk::intent(
            2,
            actor,
            input,
            &proto::WalkSteps { first: 1, steps: vec![proto::Stroll { forward: 1., ..Default::default() }; 2] },
        ),
    );
    h.run(28);
    let local = read(&mut owner);
    let peers = read(&mut remote);
    // The numbered movement system borrows Volatile mutably even on idle steps.
    assert!(local.iter().map(|(tick, _)| *tick).eq(3..=30));
    assert_eq!(peers.len(), local.len());
    for ((tick, original), (other, mut projected)) in local.into_iter().zip(peers) {
        assert_eq!(tick, other);
        assert_eq!(original.applied, 2);
        assert!(!original.current_translation && projected.current_translation);
        assert_eq!(projected.encoded_len(), original.encoded_len() + 2);
        projected.current_translation = false;
        assert_eq!(projected, original);
    }
    // A cached acknowledgement no longer agrees with the support height.
    let world = h.app.world_mut();
    let mut walkers = world.query::<(&Replicated, &mut Volatile)>();
    let (_, mut values) = walkers.iter_mut(world).find(|(id, _)| id.0 == actor).unwrap();
    let mut old = values.get::<proto::WalkPose>(pose).unwrap();
    assert!(!old.current_translation);
    old.y += 0.125;
    values.set(pose, &old);
    h.run(30);
    let stale: Vec<_> = (31..=60).map(|tick| (tick, old)).collect();
    assert_eq!(read(&mut remote), stale);
    assert_eq!(read(&mut owner), stale);
}
