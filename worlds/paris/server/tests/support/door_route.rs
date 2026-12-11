// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{collections::BTreeMap, time::Duration};

use osage_sdk::{
    Session, World, components, intent, types as core,
    v0::{ActionRequest, ActionResult, ActionStatus, ServerMessage, TimeSync, client_message, server_message},
};
use osage_world_paris::{proto, types};
use tokio::time::timeout;

use super::{Reader, Region, Visit, accepted, committed, door_request, identity, start, writer};

// Attach both observers before any player joins. Check each message they consume,
// including intervening enters and leaves, then drain to an ordered TimeSync echo.
struct Watch {
    reader: Reader,
    region: &'static str,
    players: BTreeMap<String, u64>,
    messages: usize,
}

impl Watch {
    fn new(reader: Reader, region: &'static str) -> Self {
        Self { reader, region, players: BTreeMap::new(), messages: 0 }
    }

    fn inspect(&mut self) {
        let world = &self.reader.world;
        let mut seen = BTreeMap::new();
        for id in world.entities() {
            if !world.get::<proto::Walker>(id, types::WALKER).is_some_and(|w| !w.passer_by) {
                continue;
            }
            let who = world
                .get::<components::Controller>(id, core::CONTROLLER)
                .expect("player walker has a controller")
                .per_world_id;
            assert_eq!(self.region, "A", "an action created a player {who} on the remote region, entity {id}");
            assert!(seen.insert(who.clone(), id).is_none(), "duplicate avatar for {who}");
        }
        for (who, id) in &self.players {
            assert_eq!(seen.get(who), Some(id), "lost or replaced the existing walker for {who}");
        }
        self.players = seen;
    }

    async fn next(&mut self) -> ServerMessage {
        let message = self.reader.session.next_message().await.expect("same SDK socket remains open").unwrap();
        self.reader.world.apply(&message);
        self.messages += 1;
        self.inspect();
        message
    }

    async fn door(&mut self, id: u64, owner: &str, epoch: u64, revision: u64, open: bool) {
        timeout(Duration::from_secs(10), async {
            loop {
                if self.reader.world.get::<proto::DoorState>(id, types::DOOR).is_some_and(|s| {
                    s.id == "grenelle-door"
                        && s.owner_region.as_deref() == Some(owner)
                        && s.owner_epoch == Some(epoch)
                        && s.revision == revision
                        && s.open == open
                }) {
                    break;
                }
                assert!(
                    !matches!(self.next().await.message, Some(server_message::Message::ActionResult(_))),
                    "unexpected action receipt"
                );
            }
        })
        .await
        .unwrap_or_else(|_| panic!("{} missing {owner}@{epoch} revision {revision}", self.region));
    }

    async fn barrier(&mut self, nonce: u64) {
        self.reader
            .session
            .send(client_message::Message::TimeSync(TimeSync { client_time_us: nonce, server_time_us: 0 }))
            .await
            .unwrap();
        timeout(Duration::from_secs(8), async {
            loop {
                match self.next().await.message {
                    Some(server_message::Message::TimeSync(t)) if t.client_time_us == nonce => break,
                    Some(server_message::Message::ActionResult(r)) => {
                        panic!("extra or misdelivered action receipt: {r:?}")
                    }
                    _ => (),
                }
            }
        })
        .await
        .expect("TimeSync echo from the same connection");
    }

    async fn action(&mut self, request: ActionRequest) -> ActionResult {
        let sequence = request.request_id;
        self.reader.session.send(client_message::Message::ActionRequest(request)).await.unwrap();
        timeout(Duration::from_secs(8), async {
            loop {
                if let Some(server_message::Message::ActionResult(result)) = self.next().await.message {
                    assert_eq!(result.request_id, sequence);
                    break result;
                }
            }
        })
        .await
        .expect("routed action receipt")
    }

    fn player(session: Session) -> Self {
        let world = World::new(session.welcome());
        Self::new(Reader { session, world }, "A")
    }

    async fn avatar(&mut self) -> (String, u64) {
        let who = self.reader.session.welcome().identity.as_ref().unwrap().per_world_id.clone();
        let id = timeout(Duration::from_secs(8), async {
            loop {
                if let Some(id) = self.players.get(&who) {
                    break *id;
                }
                self.next().await;
            }
        })
        .await
        .expect("identified player has a walker");
        (who, id)
    }

    async fn walk(&mut self, id: u64, first: u64, right: f32) -> f32 {
        let feet = self.reader.world.get::<components::Transform>(id, core::TRANSFORM).unwrap().translation.unwrap();
        let key = self.reader.world.types().id(types::WALK_STEPS).unwrap();
        let batch = proto::WalkSteps { first, steps: vec![proto::Stroll { right, ..Default::default() }; 6] };
        let last = first + batch.steps.len() as u64 - 1;
        self.reader.session.send(intent(last, id, key, &batch)).await.unwrap();
        timeout(Duration::from_secs(8), async {
            loop {
                let packet = self.next().await;
                assert!(
                    !matches!(packet.message, Some(server_message::Message::ActionResult(_))),
                    "extra action receipt during walk"
                );
                if let Some(pose) = self.reader.world.get::<proto::WalkPose>(id, types::WALK_POSE)
                    && pose.applied == last
                {
                    let moved = (pose.x - feet.x).hypot(pose.z - feet.z);
                    assert!(moved > 0.05, "walk inputs {first}–{last} advanced only {moved} metres");
                    break moved;
                }
            }
        })
        .await
        .expect("same walker acknowledges the next contiguous walk sequence")
    }
}

async fn routed(site: &Visit, name: &'static str) -> (Region, String, Reader) {
    let (mut server, url) = start(
        &site.manifest,
        &site.ledger,
        &site.door,
        &["--trust-dev-issuer", "--door-region", name, "--visit-route-door-actions", "--visit-fixed-walk"],
    );
    let reader = Reader::connect(&mut server, &url, &site.manifest).await;
    (server, url, reader)
}

async fn converge(a: &mut Watch, b: &mut Watch, id: u64, owner: &str, epoch: u64, rev: u64, open: bool) {
    tokio::join!(a.door(id, owner, epoch, rev, open), b.door(id, owner, epoch, rev, open));
}

#[tokio::test]
async fn one_gateway_socket_routes_door_actions_and_keeps_each_original_walker() {
    let site = Visit::new();
    let (_a, url, mut home) = routed(&site, "A").await;
    let id = home.door("A", 1, 0, false).await;
    let (_b, _, mut remote) = routed(&site, "B").await;
    assert_eq!(remote.door("A", 1, 0, false).await, id);
    let mut home = Watch::new(home, "A");
    let mut remote = Watch::new(remote, "B");
    home.inspect();
    remote.inspect();

    // Both genuine players enter through A exactly once. There is no player connection to B.
    let mut alice = Watch::player(writer(&url, &identity("route-alice")).await);
    let mut bob = Watch::player(writer(&url, &identity("route-bob")).await);
    let ((alice_id, walker), (bob_id, other)) = tokio::join!(alice.avatar(), bob.avatar());
    assert_ne!(alice_id, bob_id);
    assert_ne!(walker, other);
    let expected = BTreeMap::from([(alice_id, walker), (bob_id, other)]);
    let outward = alice.walk(walker, 1, 1.).await;
    let initial = door_request(id, 40, 0, true, Some(1));
    let opened = accepted(alice.action(initial.clone()).await);
    assert_eq!(
        (opened.owner_region.as_deref(), opened.owner_epoch, opened.revision, opened.open),
        (Some("A"), Some(1), 1, true)
    );
    converge(&mut home, &mut remote, id, "A", 1, 1, true).await;
    assert_eq!(home.players, expected);

    committed(&site.transfer("A", "B", 1).output().unwrap(), 2);
    converge(&mut home, &mut remote, id, "B", 2, 1, true).await;
    tokio::join!(alice.door(id, "B", 2, 1, true), bob.door(id, "B", 2, 1, true));
    // Same request number and incarnation from two principals, distinct expected outcomes.
    let close = door_request(id, 41, 1, false, Some(2));
    let (ok, bad) = tokio::join!(alice.action(close.clone()), bob.action(door_request(id, 41, 900, true, Some(2))));
    let closed = accepted(ok);
    assert_eq!(
        (closed.owner_region.as_deref(), closed.owner_epoch, closed.revision, closed.open),
        (Some("B"), Some(2), 2, false)
    );
    assert_eq!(bad.status(), ActionStatus::Rejected, "{}", bad.reason);
    assert!(bad.reason.contains("stale door revision"), "{}", bad.reason);
    assert_eq!(accepted(alice.action(initial).await), opened);
    converge(&mut home, &mut remote, id, "B", 2, 2, false).await;
    let returning = alice.walk(walker, 7, -1.).await;

    committed(&site.transfer("B", "A", 2).output().unwrap(), 3);
    converge(&mut home, &mut remote, id, "A", 3, 2, false).await;
    assert_eq!(accepted(alice.action(close).await), closed);
    let reopened = accepted(alice.action(door_request(id, 42, 2, true, Some(3))).await);
    assert_eq!(
        (reopened.owner_region.as_deref(), reopened.owner_epoch, reopened.revision, reopened.open),
        (Some("A"), Some(3), 3, true)
    );
    let after = alice.walk(walker, 13, 1.).await;
    converge(&mut home, &mut remote, id, "A", 3, 3, true).await;
    tokio::join!(home.barrier(801), remote.barrier(802), alice.barrier(803), bob.barrier(804));
    assert_eq!(home.players, expected);
    assert!(remote.players.is_empty());
    println!(
        "Door {id}: A@1 -> B@2 -> A@3, revision 3. Player walkers {walker}/{other} stayed on A. Walk distances {outward:.3}/{returning:.3}/{after:.3} m, last input 18. Observers audited {} and {} packets.",
        home.messages, remote.messages
    );
}
