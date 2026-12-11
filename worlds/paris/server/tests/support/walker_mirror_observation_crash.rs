// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Lose a settled independent mirror between its public observation and its journal confirmation.
use super::{Trial, proto};
use serde_json::Value;
use std::{
    fs,
    os::unix::fs::{MetadataExt, symlink},
    path::Path,
    process::Command,
    time::Duration,
};
use tokio::time::{sleep, timeout};

fn journal(site: &Trial) -> Value {
    serde_json::from_slice(&fs::read(&site.record).unwrap()).unwrap()
}

async fn wait_for(description: &str, done: impl Fn() -> bool) {
    timeout(Duration::from_secs(8), async {
        while !done() {
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("waiting for {description}"));
}

fn owns_write_lock(pid: u32, lock: &Path) -> bool {
    let expected = lock.metadata().unwrap();
    fs::read_dir(format!("/proc/{pid}/fd")).unwrap().flatten().any(|entry| {
        entry.path().metadata().is_ok_and(|fd| fd.dev() == expected.dev() && fd.ino() == expected.ino())
            && fs::read_to_string(Path::new(&format!("/proc/{pid}/fdinfo")).join(entry.file_name())).is_ok_and(|info| {
                info.lines().any(|line| line.starts_with("lock:") && line.contains("FLOCK") && line.contains("WRITE"))
            })
    })
}

fn signal(pid: u32, which: &str) {
    assert!(Command::new("kill").args([which, &pid.to_string()]).status().unwrap().success());
}

#[tokio::test]
async fn lost_after_observation_before_durable_confirmation_recovers_the_same_walker() {
    let mut site = Trial::new();
    let ((_home_region, mut home), (_control_region, mut control)) =
        tokio::join!(site.start(Some("A"), "traveller"), site.start(None, "traveller"));
    site.release();
    tokio::join!(home.at(101), control.at(101));
    let principal = home.identity.clone();
    let session = home.session.welcome().session_id;
    let actor = home.actor(&principal);
    assert_eq!(control.actor(&principal), actor);
    let right = proto::Stroll { right: 1., ..Default::default() };
    let turn = proto::Stroll { heading: 0.75, forward: 1., ..Default::default() };
    let inputs = [right, turn].repeat(8);
    tokio::join!(home.steps(actor, 1, &inputs), control.steps(actor, 1, &inputs));

    let dir = site.record.parent().unwrap();
    let hook = dir.join("park-mirror.so");
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/experiments/stop-walker-flock.c");
    assert!(
        Command::new("cc")
            .args(["-Wall", "-Wextra", "-Werror", "-O2", "-fPIC", "-shared"])
            .arg(fixture)
            .args(["-ldl", "-o"])
            .arg(&hook)
            .status()
            .unwrap()
            .success()
    );
    let (mut mirror_region, mut mirror, _) = site
        .start_with(Some("B"), "resident", |cmd| {
            cmd.arg("--visit-walker-independent-peer")
                .env("LD_PRELOAD", &hook)
                .env("OSAGE_STOP_WALKER_LOCK_DIR", dir)
                .env("OSAGE_PARK_WALKER_WRITER", "1");
        })
        .await;
    let id = actor.to_string();
    for tick in 102..=107 {
        match tick {
            102 => {
                site.run("transfer-walker", &["A", "B", &id, &principal, "102", "1"]);
            }
            104 => assert_eq!(site.run("commit-walker", &["104", "1"]), "2"),
            105 => {
                site.run("transfer-walker", &["B", "A", &id, &principal, "105", "2"]);
            }
            107 => assert_eq!(site.run("commit-walker", &["107", "2"]), "3"),
            _ => {}
        }
        site.release();
        tokio::join!(home.at(tick), mirror.at(tick), control.at(tick));
        assert_eq!(home.pose(actor), control.pose(actor));
        assert_eq!(mirror.pose(actor), control.pose(actor));
    }
    wait_for("settled peer at 107", || journal(&site)["regions"]["B"]["finished"] == 107).await;
    let prior = journal(&site);
    let old_generation = prior["regions"]["B"]["generation"].as_u64().unwrap();
    assert_eq!(prior["regions"]["B"]["started"], 107);
    assert_eq!(prior["operation"]["home_session"], session);
    let resident = mirror.actor(&mirror.identity);
    let pid = mirror_region.0.id();
    signal(pid, "-STOP");
    wait_for("peer actually stopped", || {
        fs::read_to_string(format!("/proc/{pid}/status"))
            .unwrap()
            .lines()
            .any(|l| l.starts_with("State:") && l.split_whitespace().nth(1) == Some("T"))
    })
    .await;

    // Home can commit 108 because the old mirror acknowledged 107. Keep the
    // file clock at 108 until the SDK on B actually *receives* that pose.
    site.release();
    tokio::join!(home.at(108), control.at(108));
    let expected = control.pose(actor);
    assert_eq!(expected.0.applied, 14);
    assert_eq!(home.pose(actor), expected);
    let lock = site.record.with_extension("json.transaction.lock");
    let arm = site.record.with_file_name(format!("arm-{pid}"));
    symlink(&lock, &arm).unwrap();
    signal(pid, "-CONT");
    mirror.at(108).await;
    assert_eq!(mirror.pose(actor), expected);
    wait_for("mirror writer parked while owning the armed transaction inode", || !arm.exists()).await;
    assert!(owns_write_lock(pid, &lock), "the old B process owns the specific kernel write lock");
    let busy: Value = serde_json::from_str(&site.run("walker-transfer-status", &["--try"])).unwrap();
    assert_eq!(busy["transaction"], "busy");
    let bytes = fs::read(&site.record).unwrap();
    let observed: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(observed["operation"]["confirmed"]["tick"], 108);
    assert_eq!(observed["regions"]["A"]["finished"], 108);
    assert_eq!(observed["regions"]["B"], prior["regions"]["B"], "B's durable marks/generation are still those of 107");

    mirror_region.0.kill().unwrap();
    assert!(!mirror_region.0.wait().unwrap().success());
    drop(mirror);
    assert_eq!(fs::read(&site.record).unwrap(), bytes);
    // Release 109 with the peer dead. Home seals the two remaining buffered
    // inputs, but cannot overwrite 108 before its mirror acknowledges it.
    site.release();
    control.at(109).await;
    wait_for("next home batch sealed while B is dead", || journal(&site)["operation"]["batch"]["tick"] == 109).await;
    assert!(
        timeout(Duration::from_millis(150), home.at(109)).await.is_err(),
        "home published 109 while its mirror was dead"
    );
    let waiting = journal(&site);
    assert_eq!(waiting["operation"]["confirmed"], observed["operation"]["confirmed"]);
    assert_eq!(waiting["regions"]["A"]["finished"], 108);
    assert_eq!(waiting["regions"]["B"], prior["regions"]["B"]);
    let (_replacement, mut restarted, _) = site
        .start_with(Some("B"), "resident", |cmd| {
            cmd.arg("--visit-walker-independent-peer");
        })
        .await;
    home.at(109).await;
    assert_eq!(home.pose(actor), control.pose(actor));
    assert_eq!(home.pose(actor).0.applied, 16);
    wait_for("new mirror finishes 109 without releasing 110", || journal(&site)["regions"]["B"]["finished"] == 109)
        .await;
    let recovered = journal(&site);
    assert_eq!(recovered["regions"]["B"]["generation"], old_generation + 1);
    assert_eq!(recovered["regions"]["B"]["finished"], 109);
    assert_eq!(recovered["regions"]["A"]["finished"], 109);
    assert_eq!(recovered["operation"]["confirmed"]["tick"], 109);
    assert_eq!(recovered["operation"]["home_session"], prior["operation"]["home_session"]);
    assert_eq!(recovered["operation"]["home_generation"], prior["operation"]["home_generation"]);
    let owner: Value = serde_json::from_str(&site.run("walker-owner-at", &[&id, "108"])).unwrap();
    assert_eq!(owner["owner"], "A");
    assert_eq!(owner["epoch"], 3);
    // Deliberately replay old inputs 15/16 before two new inputs, on the same home session.
    let overlap = [turn, right, right, turn];
    tokio::join!(home.steps(actor, 15, &overlap), control.steps(actor, 17, &overlap[2..]));
    site.release();
    tokio::join!(home.at(110), restarted.at(110), control.at(110));
    assert_eq!(home.session.welcome().session_id, session);
    assert_eq!(home.actor(&principal), actor);
    assert_eq!(restarted.actor(&principal), actor);
    assert_ne!(restarted.actor(&restarted.identity), resident);
    assert_eq!(control.pose(actor).0.applied, 18);
    assert_eq!(home.pose(actor), control.pose(actor));
    assert_eq!(restarted.pose(actor), control.pose(actor));
    println!(
        "Actor {actor}, home session {session}, B published 108 at input 14 while durably at 107. Replacement generation {} recovered 109 without another clock release. Both SDK views match the control at 110/input 18.",
        recovered["regions"]["B"]["generation"]
    );
}
