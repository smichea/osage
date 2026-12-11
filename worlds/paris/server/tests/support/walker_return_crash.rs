// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The non-home region can disappear when it owns a returning actor and again after the return.
use super::{Peer, Region, Trial, proto};

fn stop(mut process: Region, peer: Peer) {
    assert!(process.0.try_wait().unwrap().is_none());
    process.0.kill().unwrap();
    assert!(!process.0.wait().unwrap().success());
    drop(peer);
}

#[tokio::test]
async fn restart_the_outgoing_owner_before_return_and_its_mirror_after_return() {
    let mut site = Trial::new();
    let ((_home_process, mut home), (_control, mut control)) =
        tokio::join!(site.start(Some("A"), "traveller"), site.start(None, "traveller"));
    site.release();
    tokio::join!(home.at(101), control.at(101));
    let principal = home.identity.clone();
    let session = home.session.welcome().session_id;
    let actor = home.actor(&principal);
    assert_eq!(actor, control.actor(&principal));
    let id = actor.to_string();

    let right = proto::Stroll { right: 1., ..Default::default() };
    let turn = proto::Stroll { forward: 1., heading: 0.8, ..Default::default() };
    let stop_moving = proto::Stroll::default();
    let commands = [right, turn, turn, right, turn, stop_moving, right, right, stop_moving, turn, turn, right];
    tokio::join!(home.steps(actor, 1, &commands), control.steps(actor, 1, &commands));
    let (mut b_process, mut b) = site.start(Some("B"), "resident").await;
    site.run("transfer-walker", &["A", "B", &id, &principal, "102", "1"]);
    for tick in [102, 103, 104, 105, 106] {
        if tick == 104 {
            assert_eq!(site.run("commit-walker", &["104", "1"]), "2");
        }
        if tick == 105 {
            site.run("transfer-walker", &["B", "A", &id, &principal, "105", "2"]);
        }
        site.release();
        tokio::join!(home.at(tick), b.at(tick), control.at(tick));
        assert_eq!(home.pose(actor), control.pose(actor));
        assert_eq!(b.pose(actor), control.pose(actor));
    }
    let status = site.status();
    assert_eq!(status["owner"], "B", "{status}");
    assert_eq!(status["ack_tick"], 106, "{status}");
    assert_eq!(status["target_ready"], true, "{status}");
    stop(b_process, b);
    assert!(!site.admin("commit-walker", &["107", "2"]).status.success());
    let offline = site.status();
    assert_eq!(offline["owner"], "B");
    assert_eq!(offline["epoch"], 2);
    assert!(offline["ended_tick"].is_null());
    (b_process, b) = site.start(Some("B"), "resident").await;
    assert_eq!(site.run("commit-walker", &["107", "2"]), "3");
    assert!(!site.admin("walker-owner-at", &[&id, "107"]).status.success(), "decision precedes execution");

    site.release();
    tokio::join!(home.at(107), b.at(107), control.at(107));
    assert_eq!(home.pose(actor), control.pose(actor));
    assert_eq!(b.pose(actor), control.pose(actor));
    assert_eq!(home.pose(actor).0.applied, 12);
    assert_eq!(b.actor(&principal), actor);
    assert_ne!(b.actor(&b.identity), actor);

    // Delayed first-transfer retries reach the journal after a further process incarnation of B.
    stop(b_process, b);
    let (_mirror, mut mirror) = site.start(Some("B"), "resident").await;
    let returned = site.status();
    assert_eq!(returned["owner"], "A", "{returned}");
    assert_eq!(returned["home"], "A");
    assert_eq!(returned["epoch"], 3);
    assert_eq!(returned["confirmed_tick"], 107);
    site.run("transfer-walker", &["A", "B", &id, &principal, "102", "1"]);
    assert_eq!(site.run("commit-walker", &["104", "1"]), "2");
    assert!(!site.admin("transfer-walker", &["A", "B", &id, &principal, "110", "1"]).status.success());
    assert_eq!(site.status(), returned, "an old receipt or stale request changed the current transfer");

    let overlap = [stop_moving, stop_moving, turn, right, turn, right];
    tokio::join!(home.steps(actor, 11, &overlap), control.steps(actor, 13, &overlap[2..]));
    for tick in [108, 109] {
        site.release();
        tokio::join!(home.at(tick), mirror.at(tick), control.at(tick));
        assert_eq!(home.session.welcome().session_id, session);
        assert_eq!(home.actor(&principal), actor);
        assert_eq!(mirror.actor(&principal), actor);
        assert_ne!(mirror.actor(&mirror.identity), actor);
        assert_eq!(home.pose(actor), control.pose(actor));
        assert_eq!(mirror.pose(actor), control.pose(actor));
        assert_eq!(home.pose(actor).0.applied, 2 * (tick - 101));
    }
    // Validate the writer of both physical substeps at each tick, including the old term on B.
    for (tick, region, epoch) in
        [(102, "A", 1), (103, "A", 1), (104, "B", 2), (106, "B", 2), (107, "A", 3), (109, "A", 3)]
    {
        let answer: serde_json::Value =
            serde_json::from_str(&site.run("walker-owner-at", &[&id, &tick.to_string()])).unwrap();
        assert_eq!(answer["tick"], tick);
        assert_eq!(answer["owner"], region);
        assert_eq!(answer["epoch"], epoch);
    }
    assert!(!site.admin("walker-owner-at", &[&id, "101"]).status.success());
    assert!(!site.admin("walker-owner-at", &[&id, "110"]).status.success());
    assert!(!site.admin("walker-owner-at", &[&mirror.actor(&mirror.identity).to_string(), "109"]).status.success());
    println!(
        "Walker {actor} returned after B died at the prepared return tick 106. B restarted again at 107. Original A session {session} and B matched the one-region control through tick 109, input 16."
    );
}
