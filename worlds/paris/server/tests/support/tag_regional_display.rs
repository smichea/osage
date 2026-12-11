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

#[tokio::test]
async fn nearby_shadows_exit_and_reenter_the_same_cells_as_local_players() {
    let mut t = TagTrial::configured(true).await;
    let [_, target] = t.actors;
    let reference_target = t.reference_actors[1];
    let gate = gate_id(&t.b);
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
    let back = proto::Stroll { forward: t.axis.y, right: -t.axis.x, run: true, heading: 0. };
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
}

#[tokio::test]
async fn loss_of_a_region_withdraws_its_display_entities_on_the_surviving_gateway() {
    let mut t = TagTrial::new().await;
    let target = t.actors[1];
    let old_gate = gate_id(&t.b);
    read_until(&mut t.a, |p| present(p, target) && present(p, old_gate)).await;
    t.b_process.0.kill().unwrap();
    t.b_process.0.wait().unwrap();
    t.site.release();
    read_until(&mut t.a, |p| !present(p, target) && !present(p, old_gate) && marker(p).is_some_and(|m| !m.complete))
        .await;
    let (mut new_region, address) = launch(&t.site, "B");
    let mut visitor = Peer::connect(&mut new_region, address, Role::Player, "right").await;
    t.site.release();
    tokio::join!(t.a.at(t.site.tick), visitor.at(t.site.tick));
    let replacement = visitor.actor(&visitor.identity);
    let new_gate = gate_id(&visitor);
    assert_ne!(target, replacement);
    assert_ne!(old_gate, new_gate);
    read_until(&mut t.a, |p| present(p, replacement) && present(p, new_gate)).await;
    assert!(!present(&t.a, target) && !present(&t.a, old_gate));
    assert_eq!(position(&t.a, replacement), position(&visitor, replacement));
}
