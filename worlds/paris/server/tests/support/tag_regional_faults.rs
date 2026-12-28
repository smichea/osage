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
async fn suspend_neighbour(region: &Region) -> String {
    use std::{fs, process::Command};
    use tokio::time::sleep;

    let pid = region.0.id().to_string();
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
    pid
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn retained_view_with_unconfirmed_presence_replays_the_durable_rejection() {
    use super::{arm_peer, decoded, timing_view};
    use serde_json::{Value, json};
    use std::{fs, path::PathBuf, process::Command};

    let (mut t, view) = timing_view().await;
    let [actor, target] = t.actors;
    let before = [score(&t.a, actor), score(&t.b, target)];
    t.advance(5).await;
    // Both requests must enter the same update. Only the first may look up geometry.
    t.arm(&view, 1, 411).await;
    arm_peer(&mut t.a, actor, &view, 1, 412).await;
    let pid = suspend_neighbour(&t.b_process).await;
    t.site.release();
    let tick = t.site.tick;
    assert_eq!(tick, view.tick + 6);
    let (unavailable, control) = t.replies(411).await;
    let control = decoded(&control);
    assert_eq!(control.decision(), proto::tag_result::Decision::Tagged);
    assert_eq!((control.target, control.commit_tick), (t.reference_actors[1], tick));
    assert_eq!(unavailable.status(), ActionStatus::Rejected);
    assert_eq!(unavailable.reason, "view tick unavailable");
    assert!(unavailable.result.is_empty());
    let retry = reply(&mut t.a, 412).await;
    assert_eq!(retry, osage_sdk::v0::ActionResult { request_id: 412, ..unavailable.clone() });
    t.a.at(tick).await;
    assert_eq!(score(&t.a, actor), before[0]);
    assert_eq!(t.b.world.tick(), tick - 1);

    let path = t.site.record.with_file_name("score.json");
    let bytes = fs::read(&path).unwrap();
    let journal: Value = serde_json::from_slice(&bytes).unwrap();
    let state = &journal["score"];
    assert_eq!(state["revision"], 0);
    for player in state["players"].as_object().unwrap().values() {
        assert_eq!(player["times_tagged"], 0);
        assert_eq!(player["last_tag"], 0);
        assert_eq!(player["last_action"], 0);
    }
    let sender = &state["players"][&t.a.identity];
    assert_eq!(sender["sequences"][actor.to_string()], 1);
    assert!(sender["last_played_tick"].is_null());
    let rows = sender["outcomes"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    let args: Vec<u8> = serde_json::from_value(rows[0]["arguments"].clone()).unwrap();
    let saved = proto::TagAttempt::decode(args.as_slice()).unwrap();
    assert_eq!((saved.epoch, saved.sequence, saved.view_tick), (before[0].epoch, 1, view.tick));
    assert_eq!(rows[0]["actor"], actor);
    assert_eq!(rows[0]["rejection"], unavailable.reason);
    assert_eq!(rows[0]["result"], json!([]));

    assert!(Command::new("kill").args(["-CONT", &pid]).status().unwrap().success());
    t.observe().await;
    assert_eq!(score(&t.b, target), before[1]);
    arm_peer(&mut t.a, actor, &view, 1, 413).await;
    t.site.release();
    let recovered = reply(&mut t.a, 413).await;
    assert_eq!(recovered, osage_sdk::v0::ActionResult { request_id: 413, ..unavailable.clone() });
    t.observe().await;
    assert_eq!([score(&t.a, actor), score(&t.b, target)], before);
    assert_eq!(fs::read(&path).unwrap(), bytes);

    // A rejection must not start the three-tick cooldown. Use the first complete view after recovery.
    let now = t.site.tick;
    let (a, b) = tokio::join!(super::display::capture_at(&mut t.a, now), super::display::capture_at(&mut t.b, now));
    assert!(a && b);
    let fresh = t.view();
    arm_peer(&mut t.a, actor, &fresh, 2, 414).await;
    t.site.release();
    let hit = decoded(&reply(&mut t.a, 414).await);
    assert_eq!(hit.decision(), proto::tag_result::Decision::Tagged);
    assert_eq!((hit.target, hit.revision, hit.commit_tick), (target, 1, tick + 2));
    t.observe().await;
    let committed = fs::read(&path).unwrap();
    // Hold a periodic reader open through the retry on both gateways. A
    // read-only replay cannot exclude B's refresh on this final tick.
    let reader = fs::File::open(path.with_file_name("score.json.transaction.lock")).unwrap();
    reader.try_lock_shared().unwrap();
    arm_peer(&mut t.a, actor, &view, 1, 415).await;
    t.site.release();
    let late = reply(&mut t.a, 415).await;
    assert_eq!(late, osage_sdk::v0::ActionResult { request_id: 415, ..unavailable });
    t.observe().await;
    drop(reader);
    assert_eq!(fs::read(path).unwrap(), committed);
    assert_eq!(score(&t.a, actor).last_action_revision, 1);
    let recipient = score(&t.b, target);
    assert_eq!((recipient.times_tagged, recipient.last_tag_revision), (1, 1));
    if let Some(dir) = std::env::var_os("OSAGE_TAG_TIMING_DIR") {
        let dir = PathBuf::from(dir);
        fs::write(dir.join("rejected.json"), bytes).unwrap();
        fs::write(dir.join("score.json"), committed).unwrap();
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn an_unavailable_neighbour_frame_cannot_become_a_successful_retry() {
    use std::process::Command;
    let mut t = TagTrial::new().await;
    let [actor, target] = t.actors;
    let pid = suspend_neighbour(&t.b_process).await;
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
    let reference_shot = proto::TagAttempt { epoch: score(&t.ra, reference_actor).epoch, ..shot };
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
