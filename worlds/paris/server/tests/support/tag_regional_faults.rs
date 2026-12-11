// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Exercise a failed sporting region on either side of a real action and an absent neighbour view.
use super::{Peer, Region, TagTrial, Vec3, launch, point, position, reply, score};
use osage_sdk::v0::{ActionRequest, ActionStatus, Role, client_message};
use osage_world_paris::{proto, tag, walk};
use prost::Message;
use {std::time::Duration, tokio::time::timeout};

fn attempt(t: &TagTrial, sequence: u64) -> proto::TagAttempt {
    let [actor, target] = t.actors;
    let eyes = position(&t.a, actor) + Vec3::Y * walk::EYES;
    let centre = position(&t.b, target) + Vec3::Y * (walk::EYES * 0.5);
    assert!(eyes.distance(centre) < 100.);
    proto::TagAttempt {
        epoch: score(&t.a, actor).epoch,
        sequence,
        view_tick: t.site.tick,
        origin: Some(point(eyes)),
        direction: Some(point((centre - eyes).normalize())),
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
    let (r, ()) = tokio::join!(reply(&mut t.a, 202), t.b.at(t.site.tick));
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
    // Retrieve the original decision on the surviving gateway while A is still down.
    let mut alternate = Peer::connect(&mut t.b_process, t.b_address, Role::Player, "left").await;
    assert_eq!(alternate.identity, t.a.identity);
    queue(&mut alternate, actor, 303, &shot).await;
    t.site.release();
    let alternate_receipt = reply(&mut alternate, 303).await;
    assert_eq!(alternate_receipt.status(), ActionStatus::Ok, "{alternate_receipt:?}");
    replace_shooter(&mut t).await;
    t.site.release();
    tokio::join!(t.a.at(t.site.tick), t.b.at(t.site.tick));
    assert_ne!(t.a.actor(&t.a.identity), actor);
    queue(&mut t.a, actor, 302, &shot).await;
    t.site.release();
    let (r, ()) = tokio::join!(reply(&mut t.a, 302), t.b.at(t.site.tick));
    assert_eq!(r.status(), ActionStatus::Ok, "{r:?}");
    assert_eq!(r.result, alternate_receipt.result, "receipt bytes must survive a change of gateway and process");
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
    let unavailable = reply(&mut t.a, 401).await;
    assert_eq!(unavailable.status(), ActionStatus::Rejected, "{unavailable:?}");
    assert!(unavailable.reason.contains("unavailable"), "{unavailable:?}");
    assert!(Command::new("kill").args(["-CONT", &pid]).status().unwrap().success());
    t.b.at(t.site.tick).await;
    queue(&mut t.a, actor, 402, &shot).await;
    t.site.release();
    let (retry, ()) = tokio::join!(reply(&mut t.a, 402), t.b.at(t.site.tick));
    assert_eq!(retry.status(), unavailable.status());
    assert_eq!(retry.reason, unavailable.reason);
    assert_eq!(score(&t.b, target).times_tagged, 0);
}

async fn leave(peer: &mut Peer) {
    peer.session.send(client_message::Message::Goodbye(Default::default())).await.unwrap();
    timeout(Duration::from_secs(5), async { while let Some(Ok(_)) = peer.session.next_message().await {} })
        .await
        .expect("gateway accepted the departure before releasing the clock");
}

#[tokio::test]
async fn a_departed_historical_target_cannot_credit_a_new_avatar_of_the_same_player() {
    let mut t = TagTrial::new().await;
    let [actor, target] = t.actors;
    let reference_actor = t.reference_actors[0];
    let shot = attempt(&t, 1);
    let reference_shot = proto::TagAttempt { epoch: score(&t.ra, reference_actor).epoch, ..shot.clone() };
    let original_identity = t.b.identity.clone();
    tokio::join!(leave(&mut t.b), leave(&mut t.rb));
    t.site.release();
    tokio::join!(t.a.at(t.site.tick), t.ra.at(t.site.tick), t.b_observer.at(t.site.tick));
    assert!(!t.b_observer.world.entities().any(|id| id == target));
    assert!(!t.ra.world.entities().any(|id| id == t.reference_actors[1]));
    let mut replacement = Peer::connect(&mut t.b_process, t.b_address, Role::Player, "right").await;
    assert_eq!(replacement.identity, original_identity);
    tokio::join!(queue(&mut t.a, actor, 501, &shot), queue(&mut t.ra, reference_actor, 501, &reference_shot));
    t.site.release();
    let (regional, control, ()) =
        tokio::join!(reply(&mut t.a, 501), reply(&mut t.ra, 501), replacement.at(t.site.tick));
    assert_eq!(control.status(), ActionStatus::Rejected, "{control:?}");
    assert_eq!(control.reason, "tag target has left");
    assert_eq!(regional.status(), control.status(), "{regional:?}");
    assert_eq!(regional.reason, control.reason);
    let new_id = replacement.actor(&replacement.identity);
    assert_ne!(new_id, target);
    t.site.release();
    replacement.at(t.site.tick).await;
    let state = score(&replacement, new_id);
    assert_eq!((state.times_tagged, state.last_tag_revision), (0, 0));
}
