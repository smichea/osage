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
    Sealed,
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
    let initial = if loss == Loss::Sealed { &first_batch[..5] } else { &first_batch };
    tokio::join!(a.steps(actor, 1, initial), reference.steps(actor, 1, initial));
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
        Loss::Sealed => {
            assert_eq!(site.run("commit-walker", &[&first]), "2");
        }
    }
    assert_eq!(a.world.tick(), boundary);

    // A conflicting prefix precedes the suffix accepted on A. In the mid-tick case,
    // step 5 was already accepted, and step 6 can only come from the just-sealed lot.
    let overlap = [turn, turn, right, right, turn, turn];
    let sealed = [right, turn, right, right, turn, turn, stop, stop, right, right, turn, turn];
    let (number, commands, repeated): (u64, &[proto::Stroll], usize) =
        if loss == Loss::Sealed { (5, &sealed, 1) } else { (11, &overlap, 2) };
    tokio::join!(
        a.steps(actor, number, commands),
        reference.steps(actor, number + repeated as u64, &commands[repeated..])
    );
    for expected in [6, 8, 10, 12, 14, 16] {
        if expected == 8 && loss == Loss::Committed {
            let saved = site.status();
            assert_eq!(saved["confirmed_tick"].as_u64(), Some(site.tick), "{saved}");
            kill_destination((b_process, b)); // A confirmed post-decision image now supersedes the prepare image.
            (b_process, b) = site.start(Some("B"), "resident").await;
            assert_eq!(a.world.tick(), boundary + 1);
        }
        #[cfg(target_os = "linux")]
        if expected == 6 && loss == Loss::Sealed {
            // No region transaction is in progress while this operator clock is frozen.
            assert!(
                std::process::Command::new("kill")
                    .args(["-STOP", &b_process.0.id().to_string()])
                    .status()
                    .unwrap()
                    .success()
            );
            site.release();
            reference.at(site.tick).await;
            let control = reference.pose(actor);
            assert_eq!(control.0.applied, 6);
            tokio::time::timeout(std::time::Duration::from_secs(4), async {
                loop {
                    let status = site.status();
                    if status["batch_tick"].as_u64() == Some(site.tick) {
                        assert_ne!(status["confirmed_tick"].as_u64(), Some(site.tick), "{status}");
                        break;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
                }
            })
            .await
            .expect("A sealed its inputs for T while B was stopped");
            kill_destination((b_process, b));
            (b_process, b) = site.start(Some("B"), "resident").await;
            a.at(site.tick).await;
            assert_eq!(a.actor(&who), actor);
            assert_eq!(a.pose(actor), control, "source published a stale pose at sealed tick {}", site.tick);
            let restored = site.status();
            assert_eq!(restored["confirmed_tick"].as_u64(), Some(site.tick), "{restored}");
            println!(
                "original socket received recovered sealed tick {} / input 6 before releasing another tick",
                site.tick
            );
            // B welcomed its new public client while paused at T. Its world-side join runs at T+1.
            continue;
        }
        if expected == 10 && loss != Loss::Sealed {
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

#[cfg(target_os = "linux")]
#[tokio::test]
async fn destination_restart_after_inputs_are_sealed_confirms_the_unfinished_tick_before_release() {
    run(Loss::Sealed).await;
}
