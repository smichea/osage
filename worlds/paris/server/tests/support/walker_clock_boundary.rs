// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! An operator releases several ticks at once while the final source image still needs a decision.
use super::{Trial, proto};
use std::time::Duration;
use tokio::time::timeout;

#[tokio::test]
async fn an_ahead_clock_holds_both_regions_at_the_acknowledged_boundary() {
    let mut site = Trial::new();
    let ((_source, mut a), (_control, mut reference)) =
        tokio::join!(site.start(Some("A"), "traveller"), site.start(None, "traveller"));
    site.release();
    tokio::join!(a.at(101), reference.at(101));
    let who = a.identity.clone();
    let actor = a.actor(&who);
    assert_eq!(actor, reference.actor(&who));

    let right = proto::Stroll { right: 1., ..Default::default() };
    let turn = proto::Stroll { forward: 1., heading: 0.75, ..Default::default() };
    let stop = proto::Stroll::default();
    let commands = [right, right, turn, turn, stop, stop, right, right, turn, turn, right, right];
    tokio::join!(a.steps(actor, 1, &commands), reference.steps(actor, 1, &commands));
    let (_target, mut b) = site.start(Some("B"), "resident").await;
    site.release();
    tokio::join!(a.at(102), b.at(102), reference.at(102));
    assert_eq!(a.pose(actor), reference.pose(actor));
    let resident = b.actor(&b.identity);
    assert_ne!(resident, actor);
    site.run("transfer-walker", &["A", "B", &actor.to_string(), &who, "103"]);

    site.release_through(106);
    for tick in [103, 104] {
        tokio::join!(a.at(tick), b.at(tick), reference.at(tick));
        assert_eq!(a.pose(actor), reference.pose(actor), "home before ownership decision at {tick}");
    }
    assert_eq!(b.actor(&who), actor);
    assert_eq!(b.pose(actor), reference.pose(actor));
    assert_eq!(a.pose(actor).0.applied, 6);

    // The independent region actually consumes the two released ticks. Keep both SDK control poses for replay.
    reference.at(105).await;
    let first = reference.pose(actor);
    reference.at(106).await;
    let second = reference.pose(actor);
    assert_eq!((first.0.applied, second.0.applied), (8, 10));
    let hold = Duration::from_millis(150);
    let (source, destination) = tokio::join!(timeout(hold, a.at(105)), timeout(hold, b.at(105)));
    assert!(source.is_err() && destination.is_err(), "a regional socket published tick 105 before commit");

    let prepared = site.status();
    assert_eq!(prepared["ack_tick"].as_u64(), Some(104), "{prepared}");
    assert_eq!(prepared["target_ready"].as_bool(), Some(true), "{prepared}");
    assert_eq!(prepared["regions"]["A"].as_u64(), Some(104), "{prepared}");
    assert_eq!(prepared["regions"]["B"].as_u64(), Some(104), "{prepared}");
    assert!(!site.admin("commit-walker", &["106"]).status.success(), "decision skipped tick 105");
    let rejected = site.status();
    assert_eq!(rejected["epoch"].as_u64(), Some(1), "{rejected}");
    assert!(rejected["first_target_tick"].is_null(), "{rejected}");
    assert_eq!(site.run("commit-walker", &["105"]), "2");

    for (tick, control) in [(105, first), (106, second)] {
        tokio::join!(a.at(tick), b.at(tick));
        assert_eq!(a.actor(&who), actor);
        assert_eq!(b.actor(&who), actor);
        assert_eq!(a.pose(actor), control, "home after ownership decision at {tick}");
        assert_eq!(b.pose(actor), control, "destination after ownership decision at {tick}");
    }
    site.release();
    tokio::join!(a.at(107), b.at(107), reference.at(107));
    assert_eq!(b.actor(&b.identity), resident);
    assert_eq!(a.pose(actor), reference.pose(actor));
    assert_eq!(b.pose(actor), reference.pose(actor));
    assert_eq!(reference.pose(actor).0.applied, 12);
    let final_state = site.status();
    assert_eq!(final_state["first_target_tick"].as_u64(), Some(105), "{final_state}");
    assert_eq!(final_state["confirmed_tick"].as_u64(), Some(107), "{final_state}");
    println!(
        "clock released through 106, both regions held at ACK 104, refused 106, committed 105, both SDK views matched through 107 / input 12"
    );
}
