// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Kill the elected solver on either side of the first contact decision and rejoin through a fresh SDK.
use super::{ContactTrial, Peer, Region, launch, projection, proto};
use osage_sdk::v0::Role;
#[cfg(target_os = "linux")]
use std::time::Duration;
#[cfg(target_os = "linux")]
use tokio::time::{sleep, timeout};

#[cfg(target_os = "linux")]
fn status(c: &ContactTrial) -> serde_json::Value {
    serde_json::from_str(&c.site.run("contact-status", &[])).unwrap()
}

fn stop_solver(process: &mut Region) {
    assert!(process.0.try_wait().unwrap().is_none());
    process.0.kill().unwrap();
    assert!(!process.0.wait().unwrap().success());
}

async fn recover_solver(c: &mut ContactTrial) {
    let (mut process, address) = launch(&c.site, "A", &c.site.record, &c.site.ledger);
    let observer = Peer::connect(&mut process, address, Role::Observer, "after-restart").await;
    c.a = observer;
    c.a_process = process;
}

async fn advance_after_loss(c: &mut ContactTrial) {
    c.site.release();
    let tick = c.site.tick;
    tokio::join!(super::unresolved(&mut c.a, tick), c.b.at(tick), c.ra.at(tick), c.rb.at(tick));
}

fn assert_one_begin(state: &proto::ContactState, tick: u64, solver: &str) {
    assert_eq!(state.events.len(), 1, "{state:?}");
    let event = &state.events[0];
    assert_eq!((event.kind.as_str(), event.tick, event.substep), ("begin", tick, 2));
    assert_eq!(event.solver, solver);
    assert_eq!(event.solver_epoch, 1);
    let regions = if solver == "R" { ["R", "R"] } else { ["A", "B"] };
    assert_eq!(event.sample_regions, regions);
    assert_eq!(event.sample_generations, [1, 1]);
    assert_eq!(event.body_epochs, [1, 1]);
    assert!(!event.event_id.is_empty() && !event.episode_id.is_empty());
    assert_eq!(event.revisions, [1, 1]);
    assert_eq!(state.revisions, [1, 1]);
}

#[tokio::test]
async fn losing_the_solver_after_begin_preserves_the_receipt_on_rejoin() {
    let mut c = ContactTrial::new().await;
    c.position(0.).await;
    c.register();
    c.approach().await;
    for _ in 0..3 {
        c.advance().await;
    }
    let entry_tick = c.site.tick;
    let committed = projection(&c.a);
    assert_one_begin(&committed, entry_tick, "A");
    assert_eq!(projection(&c.b), committed);
    stop_solver(&mut c.a_process);
    recover_solver(&mut c).await;
    // A's new connection is an observer. Its former player no longer has a live body.
    for _ in 0..3 {
        advance_after_loss(&mut c).await;
    }
    let restored = projection(&c.a);
    assert_one_begin(&restored, entry_tick, "A");
    assert_eq!(restored.events, committed.events);
    assert_eq!(restored, projection(&c.b));
    assert_eq!(restored.phase, "unresolved", "{restored:?}");
    assert!(restored.inside.is_none() && !restored.reason.is_empty());
    assert_eq!(c.b.actor(&c.b.identity), c.actors[1]);
    println!(
        "After solver loss the rejoined observer and B retained contact {} at {entry_tick}/2, revisions [1,1]; missing body produced no end.",
        restored.events[0].episode_id
    );
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn solver_loss_before_commit_recovers_sealed_frames_from_its_old_incarnation() {
    use std::{fs, process::Command};
    let mut c = ContactTrial::new().await;
    c.position(0.).await;
    c.register();
    c.approach().await;
    for _ in 0..2 {
        c.advance().await;
    }
    let pid = c.b_process.0.id().to_string();
    assert!(Command::new("kill").args(["-STOP", &pid]).status().unwrap().success());
    timeout(Duration::from_secs(4), async {
        loop {
            let state = fs::read_to_string(format!("/proc/{pid}/status")).unwrap();
            if state.lines().any(|l| l.starts_with("State:") && l.split_whitespace().nth(1) == Some("T")) {
                break;
            }
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .expect("B is actually stopped before the contact sample");
    c.site.release();
    let entry_tick = c.site.tick;
    tokio::join!(c.a.at(entry_tick), c.ra.at(entry_tick), c.rb.at(entry_tick));
    let waiting = status(&c);
    assert!(waiting["events"].as_array().unwrap().is_empty(), "{waiting}");
    assert_eq!(waiting["revisions"], serde_json::json!([0, 0]));
    let proof = &waiting["observed_through"][0];
    assert_eq!(proof["actor"], c.actors[0], "{waiting}");
    assert_eq!(proof["tick"], entry_tick, "{waiting}");
    assert_eq!(proof["substep"], 2, "{waiting}");
    assert_eq!(proof["region"], "A", "{waiting}");
    assert_eq!(proof["generation"], 1, "{waiting}");
    assert_eq!(waiting["observed_through"][1]["tick"], entry_tick - 1, "{waiting}");
    assert_one_begin(&projection(&c.ra), entry_tick, "R");
    stop_solver(&mut c.a_process);
    assert!(Command::new("kill").args(["-CONT", &pid]).status().unwrap().success());
    c.b.at(entry_tick).await;
    assert!(status(&c)["events"].as_array().unwrap().is_empty(), "B cannot take the solver's decision");
    recover_solver(&mut c).await;
    timeout(Duration::from_secs(5), async {
        while status(&c)["events"].as_array().unwrap().is_empty() {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("new solver confirmed the old frames at the held clock");
    for _ in 0..3 {
        advance_after_loss(&mut c).await;
    }
    let restored = projection(&c.a);
    assert_one_begin(&restored, entry_tick, "A");
    assert_eq!(restored, projection(&c.b));
    assert!(restored.events[0].solver_generation >= 2);
    assert!(restored.inside.is_none() && !restored.reason.is_empty());
    assert_eq!(restored.phase, "unresolved");
    println!(
        "Restored A resolved the old pair at {entry_tick}/2 in solver generation {}, using the two pre-loss poses. Both SDKs retained revisions [1,1].",
        restored.events[0].solver_generation
    );
}
