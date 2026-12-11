// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Let one participant outrun the bounded observation journal while the other process is stopped.
use super::{ContactTrial, projection};
use serde_json::Value;
use std::{
    fs,
    process::Command,
    time::{Duration, Instant},
};
use tokio::time::{sleep, timeout};

fn status(c: &ContactTrial) -> Value {
    serde_json::from_str(&c.site.run("contact-status", &[])).unwrap()
}

#[tokio::test]
async fn a_slow_contact_peer_can_outlive_the_bounded_observation_window() {
    let mut c = ContactTrial::new().await;
    c.register();
    c.advance().await;
    let starting = c.site.tick;
    let idle = projection(&c.a);
    assert_eq!(idle.inside, Some(false));
    let pid = c.b_process.0.id().to_string();
    assert!(Command::new("kill").args(["-STOP", &pid]).status().unwrap().success());
    timeout(Duration::from_secs(4), async {
        loop {
            let s = fs::read_to_string(format!("/proc/{pid}/status")).unwrap();
            if s.lines().any(|line| line.starts_with("State:") && line.split_whitespace().nth(1) == Some("T")) {
                break;
            }
            sleep(Duration::from_millis(4)).await;
        }
    })
    .await
    .expect("B stopped before the next contact observation");
    let horizon = starting + 72;
    let start = Instant::now();
    c.site.release_through(horizon);
    timeout(Duration::from_secs(15), async {
        loop {
            assert!(
                c.a_process.0.try_wait().unwrap().is_none(),
                "surviving contact server exited when the window filled"
            );
            let record = status(&c);
            let progress = &record["observed_through"][0];
            if progress["tick"] == horizon && progress["substep"] == 2 {
                break;
            }
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("A advances through 144 unmatched physical steps");
    let write_time = start.elapsed();
    let paused = status(&c);
    assert_eq!(paused["through_tick"], starting);
    assert_eq!(paused["observed_through"][1]["tick"], starting);
    c.a.ingress_barrier().await;
    assert!(Command::new("kill").args(["-CONT", &pid]).status().unwrap().success());
    timeout(Duration::from_secs(15), async {
        loop {
            assert!(c.b_process.0.try_wait().unwrap().is_none());
            let s = status(&c);
            if s["through_tick"] == horizon && s["through_substep"] == 2 {
                assert_eq!(s["phase"], "unresolved", "{s}");
                assert!(s["reason"].as_str().is_some_and(|reason| !reason.is_empty()));
                assert!(s["events"].as_array().unwrap().is_empty());
                break;
            }
            sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("chronological drain reports the retention gap");
    let catchup_time = start.elapsed() - write_time;
    c.site.release();
    let current = c.site.tick;
    timeout(Duration::from_secs(5), async {
        while status(&c)["through_tick"] != current {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("both regions continue observing after the gap");
    let recovered = status(&c);
    assert_eq!(recovered["phase"], "resolved");
    assert_eq!(recovered["inside"], false);
    assert_eq!(recovered["revisions"], serde_json::json!([0, 0]));
    println!(
        "144 substeps published by A while B was stopped in {write_time:?}; B drained the backlog in {catchup_time:?}. Both regions resolved the next tick after the explicit gap."
    );
}
