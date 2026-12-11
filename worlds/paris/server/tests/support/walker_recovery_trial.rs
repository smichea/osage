// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Destination process loss at a frozen decision boundary, observed through ordinary SDK connections.
use super::{Peer, Region, Trial, proto};

fn kill_destination((mut process, peer): (Region, Peer)) {
    assert!(process.0.try_wait().unwrap().is_none(), "B was live immediately before the injected loss");
    process.0.kill().unwrap();
    assert!(!process.0.wait().unwrap().success());
    drop(peer);
}

#[derive(Clone, Copy, PartialEq)]
enum Loss {
    Prepared,
    Committed,
}

async fn run(loss: Loss) {
    let mut site = Trial::new();
    let ((_a, mut a), (_reference, mut reference)) =
        tokio::join!(site.start(Some("A"), "traveller"), site.start(None, "traveller"));
    site.release();
    tokio::join!(a.at(site.tick), reference.at(site.tick));
    let who = a.identity.clone();
    let actor = a.actor(&who);
    assert_eq!(reference.actor(&who), actor);

    let right = proto::Stroll { right: 1., ..Default::default() };
    let stop = proto::Stroll::default();
    let turn = proto::Stroll { forward: 1., heading: 0.75, ..Default::default() };
    let first_batch = [right, right, right, right, stop, stop, turn, turn, turn, turn, stop, stop];
    tokio::join!(a.steps(actor, 1, &first_batch), reference.steps(actor, 1, &first_batch));
    let (mut b_process, mut b) = site.start(Some("B"), "resident").await;
    let capture = site.tick + 1;
    site.run("transfer-walker", &["A", "B", &actor.to_string(), &who, &capture.to_string()]);
    for expected in [2, 4] {
        site.release();
        tokio::join!(a.at(site.tick), b.at(site.tick), reference.at(site.tick));
        assert_eq!(a.pose(actor), reference.pose(actor));
        assert_eq!(a.pose(actor).0.applied, expected);
    }
    let boundary = site.tick;
    let first = (boundary + 1).to_string();
    let ready = site.status();
    assert_eq!(ready["ack_tick"].as_u64(), Some(boundary), "{ready}");
    assert_eq!(ready["target_ready"].as_bool(), Some(true), "{ready}");
    assert_eq!(b.actor(&who), actor);
    assert_eq!(b.pose(actor), reference.pose(actor));

    match loss {
        Loss::Prepared => {
            kill_destination((b_process, b));
            let refused = site.admin("commit-walker", &[&first]);
            assert!(!refused.status.success(), "commit accepted an acknowledged image held by a dead destination");
            let status = site.status();
            assert_eq!(status["epoch"].as_u64(), Some(1), "{status}");
            assert_eq!(status["target_ready"].as_bool(), Some(false), "{status}");
            (b_process, b) = site.start(Some("B"), "resident").await;
            let recovered = site.status();
            assert_eq!(
                recovered["target_ready"].as_bool(),
                Some(true),
                "restarted B must acknowledge on the frozen boundary: {recovered}"
            );
            assert_eq!(recovered["ack_tick"].as_u64(), Some(boundary), "{recovered}");
            assert_eq!(recovered["regions"]["B"].as_u64(), Some(boundary), "{recovered}");
            assert_eq!(site.run("commit-walker", &[&first]), "2");
        }
        Loss::Committed => {
            assert_eq!(site.run("commit-walker", &[&first]), "2");
            kill_destination((b_process, b)); // No tick released since the decision.
            (b_process, b) = site.start(Some("B"), "resident").await;
        }
    }
    assert_eq!(a.world.tick(), boundary);

    // The first two values disagree with previously accepted commands 11 and 12.
    // Only the suffix belongs in the uninterrupted reference, even after another B restart.
    let overlap = [turn, turn, right, right, turn, turn];
    tokio::join!(a.steps(actor, 11, &overlap), reference.steps(actor, 13, &overlap[2..]));
    for expected in [6, 8, 10, 12, 14, 16] {
        if expected == 8 && loss == Loss::Committed {
            let saved = site.status();
            assert_eq!(saved["confirmed_tick"].as_u64(), Some(site.tick), "{saved}");
            kill_destination((b_process, b)); // A confirmed post-decision image now supersedes the prepare image.
            (b_process, b) = site.start(Some("B"), "resident").await;
            assert_eq!(a.world.tick(), boundary + 1);
        }
        if expected == 10 {
            a.steps(actor, 11, &overlap).await;
        }
        site.release();
        tokio::join!(a.at(site.tick), b.at(site.tick), reference.at(site.tick));
        b.check_manifest(&site.manifest);
        assert_eq!(a.actor(&who), actor);
        assert_eq!(b.actor(&who), actor);
        assert_ne!(b.actor(&b.identity), actor);
        let control = reference.pose(actor);
        assert_eq!(control.0.applied, expected);
        assert_eq!(a.pose(actor), control, "original player at tick {}", site.tick);
        assert_eq!(b.pose(actor), control, "restarted destination at tick {}", site.tick);
    }
    let status = site.status();
    assert_eq!(status["epoch"].as_u64(), Some(2), "{status}");
    assert_eq!(status["confirmed_tick"].as_u64(), Some(site.tick), "{status}");
    println!(
        "actor {actor}: original session {}, restored B on frozen tick {boundary}, SDK views equal control through tick {} / input 16",
        a.session.welcome().session_id,
        site.tick
    );
}

#[tokio::test]
async fn destination_restart_before_commit_reacknowledges_without_a_released_tick() {
    run(Loss::Prepared).await;
}

#[tokio::test]
async fn destination_restart_after_commit_resumes_the_latest_confirmed_pose_and_queue() {
    run(Loss::Committed).await;
}
