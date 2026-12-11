// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Exercise a failed sporting region on either side of a real action and an absent neighbour view.
use super::{Peer, Region, TagTrial, launch, score};
use bevy::math::Vec3;
use osage_sdk::{
    components, types as core,
    v0::{ActionRequest, ActionResult, ActionStatus, Role, client_message, server_message},
};
use osage_world_paris::{proto, tag, walk};
use prost::Message;
use std::time::Duration;
use tokio::time::timeout;

fn feet(peer: &Peer, actor: u64) -> Vec3 {
    let t = peer.world.get::<components::Transform>(actor, core::TRANSFORM).unwrap().translation.unwrap();
    Vec3::new(t.x, t.y, t.z)
}

fn attempt(t: &TagTrial, sequence: u64) -> proto::TagAttempt {
    let [actor, target] = t.actors;
    let eyes = feet(&t.a, actor) + Vec3::Y * walk::EYES;
    let centre = feet(&t.b, target) + Vec3::Y * (walk::EYES * 0.5);
    assert!(eyes.distance(centre) < 100.);
    let point = |v: Vec3| Some(proto::tag_attempt::Point { x: v.x, y: v.y, z: v.z });
    proto::TagAttempt {
        epoch: score(&t.a, actor).epoch,
        sequence,
        view_tick: t.site.tick,
        origin: point(eyes),
        direction: point((centre - eyes).normalize()),
    }
}

async fn queue(peer: &mut Peer, actor: u64, id: u64, shot: &proto::TagAttempt) {
    peer.session
        .send(client_message::Message::ActionRequest(ActionRequest {
            target: actor,
            request_id: id,
            action: tag::TAG.into(),
            arguments: shot.encode_to_vec(),
        }))
        .await
        .unwrap();
    peer.ingress_barrier().await;
}

async fn answer(peer: &mut Peer, id: u64) -> ActionResult {
    timeout(Duration::from_secs(8), async {
        loop {
            let packet = peer.session.next_message().await.unwrap().unwrap();
            peer.world.apply(&packet);
            if let Some(server_message::Message::ActionResult(r)) = packet.message {
                assert_eq!(r.request_id, id);
                break r;
            }
        }
    })
    .await
    .expect("action answered on its own SDK connection")
}

fn stop(region: &mut Region) {
    assert!(region.0.try_wait().unwrap().is_none());
    region.0.kill().unwrap();
    assert!(!region.0.wait().unwrap().success());
}

async fn replace_shooter(t: &mut TagTrial) {
    let (mut region, address) = launch(&t.site, "A");
    let peer = Peer::connect(&mut region, address, Role::Player, "left").await;
    assert_eq!(peer.identity, t.a.identity);
    t.a_process = region;
    t.a = peer;
}

#[tokio::test]
async fn losing_the_shooter_before_the_action_tick_leaves_the_target_score_untouched() {
    let mut t = TagTrial::new().await;
    let [actor, target] = t.actors;
    let shot = attempt(&t, 1);
    queue(&mut t.a, actor, 201, &shot).await;
    stop(&mut t.a_process);
    replace_shooter(&mut t).await;
    t.site.release();
    tokio::join!(t.a.at(t.site.tick), t.b.at(t.site.tick));
    assert_ne!(t.a.actor(&t.a.identity), actor);
    queue(&mut t.a, actor, 202, &shot).await;
    t.site.release();
    let (r, ()) = tokio::join!(answer(&mut t.a, 202), t.b.at(t.site.tick));
    assert_eq!(r.status(), ActionStatus::Rejected, "{r:?}");
    let state = score(&t.b, target);
    assert_eq!((state.times_tagged, state.last_tag_revision), (0, 0));
}

#[tokio::test]
async fn a_tag_committed_before_shooter_loss_replays_on_the_new_connection() {
    let mut t = TagTrial::new().await;
    let [actor, target] = t.actors;
    let shot = attempt(&t, 1);
    queue(&mut t.a, actor, 301, &shot).await;
    t.site.release();
    let commit_tick = t.site.tick;
    // Leave A's first reply unread. B's public score independently proves the transaction committed.
    for _ in 0..4 {
        t.b.at(t.site.tick).await;
        if score(&t.b, target).times_tagged == 1 {
            break;
        }
        t.site.release();
    }
    let committed = score(&t.b, target);
    assert_eq!((committed.times_tagged, committed.last_tag_revision), (1, 1));
    stop(&mut t.a_process);
    replace_shooter(&mut t).await;
    t.site.release();
    tokio::join!(t.a.at(t.site.tick), t.b.at(t.site.tick));
    assert_ne!(t.a.actor(&t.a.identity), actor);
    queue(&mut t.a, actor, 302, &shot).await;
    t.site.release();
    let (r, ()) = tokio::join!(answer(&mut t.a, 302), t.b.at(t.site.tick));
    assert_eq!(r.status(), ActionStatus::Ok, "{r:?}");
    let outcome = proto::TagResult::decode(r.result.as_slice()).unwrap();
    assert_eq!(outcome.decision(), proto::tag_result::Decision::Tagged);
    assert_eq!((outcome.target, outcome.revision, outcome.commit_tick), (target, 1, commit_tick));
    assert_eq!(score(&t.b, target), committed);
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn an_unavailable_neighbour_frame_cannot_become_a_successful_retry() {
    use std::{fs, process::Command};
    use tokio::time::sleep;
    let mut t = TagTrial::new().await;
    let [actor, target] = t.actors;
    let pid = t.b_process.0.id().to_string();
    assert!(Command::new("kill").args(["-STOP", &pid]).status().unwrap().success());
    timeout(Duration::from_secs(4), async {
        loop {
            let state = fs::read_to_string(format!("/proc/{pid}/status")).unwrap();
            if state.lines().any(|s| s.starts_with("State:") && s.split_whitespace().nth(1) == Some("T")) {
                break;
            }
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .expect("neighbour suspended");
    t.site.release();
    t.a.at(t.site.tick).await;
    let shot = attempt(&t, 1);
    queue(&mut t.a, actor, 401, &shot).await;
    t.site.release();
    let unavailable = answer(&mut t.a, 401).await;
    assert_eq!(unavailable.status(), ActionStatus::Rejected, "{unavailable:?}");
    assert!(unavailable.reason.contains("unavailable"), "{unavailable:?}");
    assert!(Command::new("kill").args(["-CONT", &pid]).status().unwrap().success());
    t.b.at(t.site.tick).await;
    queue(&mut t.a, actor, 402, &shot).await;
    t.site.release();
    let (retry, ()) = tokio::join!(answer(&mut t.a, 402), t.b.at(t.site.tick));
    assert_eq!(retry.status(), unavailable.status());
    assert_eq!(retry.reason, unavailable.reason);
    assert_eq!(score(&t.b, target).times_tagged, 0);
}
