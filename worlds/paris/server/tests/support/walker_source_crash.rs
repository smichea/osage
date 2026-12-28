// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Source process loss with a prepared proxy or a confirmed destination-owned walker.
use super::{Trial, proto, server_message, types};
use std::time::Duration;
use tokio::time::timeout;

#[derive(Clone, Copy, PartialEq)]
enum SourceLoss {
    AfterAcknowledgment,
    AfterConfirmation,
}

async fn cut_source(loss: SourceLoss) {
    let mut site = Trial::new();
    let (mut source, mut a) = site.start(Some("A"), "traveller").await;
    site.release();
    a.at(site.tick).await;
    let who = a.identity.clone();
    let actor = a.actor(&who);
    let straight = proto::Stroll { right: 1., ..Default::default() };
    a.steps(actor, 1, &[straight; 20]).await;

    let (_destination, mut b) = site.start(Some("B"), "resident").await;
    let capture = site.tick + 1;
    site.run("transfer-walker", &["A", "B", &actor.to_string(), &who, &capture.to_string()]);
    site.release();
    tokio::join!(a.at(site.tick), b.at(site.tick));
    let resident = b.actor(&b.identity);
    assert_ne!(resident, actor);
    let forward = proto::Stroll { forward: 1., ..Default::default() };
    b.steps(resident, 1, &[forward; 20]).await;
    site.release();
    tokio::join!(a.at(site.tick), b.at(site.tick));
    let prepared = site.status();
    assert_eq!(prepared["phase"], "prepared", "{prepared}");
    assert_eq!(prepared["ack_tick"], site.tick, "{prepared}");
    assert_eq!(prepared["target_ready"], true, "{prepared}");
    assert_eq!(b.actor(&who), actor);
    assert_eq!(b.pose(actor), a.pose(actor));
    assert_eq!(b.pose(actor).0.applied, 4);

    let first = site.tick + 1;
    let (epoch, confirmed) = match loss {
        SourceLoss::AfterAcknowledgment => (1, None),
        SourceLoss::AfterConfirmation => {
            assert_eq!(site.run("commit-walker", &[&first.to_string()]), "2");
            site.release();
            tokio::join!(a.at(site.tick), b.at(site.tick));
            assert_eq!(site.status()["confirmed_tick"], first);
            assert_eq!(b.pose(actor), a.pose(actor));
            assert_eq!(b.pose(actor).0.applied, 6);
            (2, Some(first))
        }
    };
    let frozen = b.pose(actor);
    let last_source_tick = site.tick;
    assert!(source.0.try_wait().unwrap().is_none());
    source.0.kill().unwrap();
    assert!(!source.0.wait().unwrap().success());
    timeout(Duration::from_secs(5), async { while let Some(Ok(_)) = a.session.next_message().await {} })
        .await
        .expect("hard loss of A closes the original player socket");
    if loss == SourceLoss::AfterAcknowledgment {
        let refused = site.admin("commit-walker", &[&first.to_string()]);
        assert!(!refused.status.success(), "acknowledged destination cannot commit after A exits");
        assert!(String::from_utf8_lossy(&refused.stderr).contains("source is unavailable"));
        assert!(site.status()["first_target_tick"].is_null());
    }

    let mut leaves = 0;
    let mut last_resident_pose = b.pose(resident);
    for _ in 0..4 {
        site.release();
        timeout(Duration::from_secs(8), async {
            while b.world.tick() < site.tick {
                let msg = b.session.next_message().await.unwrap().unwrap();
                if matches!(&msg.message, Some(server_message::Message::EntityLeave(l)) if l.entity == actor) {
                    leaves += 1;
                }
                b.world.apply(&msg);
                if b.world.get::<proto::WalkPose>(actor, types::WALK_POSE).is_some() {
                    assert_eq!(leaves, 0, "the lost walker was reintroduced to B");
                    assert_eq!(b.pose(actor), frozen, "B advanced inputs after losing their source");
                }
            }
        })
        .await
        .expect("resident continues to receive world ticks after source process loss");
        assert_eq!(b.world.tick(), site.tick);
        assert_eq!(leaves, 1, "B must publish exactly one EntityLeave");
        assert!(!b.world.entities().any(|id| id == actor));
        assert_eq!(b.world.controlled_by(&who), None);
        assert_eq!(b.actor(&b.identity), resident);
        let now = b.pose(resident);
        assert_eq!(now.0.applied, last_resident_pose.0.applied + 2);
        assert_ne!(now.1, last_resident_pose.1, "resident input must move its own body");
        last_resident_pose = now;
        let status = site.status();
        assert_eq!(status["phase"], "ended", "{status}");
        assert_eq!(status["ended_tick"], last_source_tick + 1, "{status}");
        assert_eq!(status["epoch"], epoch, "{status}");
        assert_eq!(status["confirmed_tick"].as_u64(), confirmed, "{status}");
        assert_eq!(status["regions"]["A"], last_source_tick, "{status}");
        assert_eq!(status["regions"]["B"], site.tick, "{status}");
    }
    println!(
        "source A killed at {last_source_tick} in epoch {epoch}; B removed {actor} at {} and resident {resident} walked through tick {}",
        last_source_tick + 1,
        site.tick
    );
}

#[tokio::test]
async fn source_crash_after_acknowledgment_refuses_commit_and_removes_the_proxy() {
    cut_source(SourceLoss::AfterAcknowledgment).await;
}

#[tokio::test]
async fn source_crash_after_confirmation_retires_the_owner_and_keeps_the_resident_moving() {
    cut_source(SourceLoss::AfterConfirmation).await;
}
