// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Drain a strictly bounded backlog after the original gateway resumes, while a
//! second player walks in the peer and observes the same public traveller ID.
use super::{Trial, proto};
use std::{
    fs,
    os::unix::fs::symlink,
    path::Path,
    process::Command,
    time::{Duration, Instant},
};
use tokio::time::{sleep, timeout};

#[derive(PartialEq, Eq, Copy, Clone)]
enum TrialMode {
    Independent,
    Folded,
    LostOffer,
    SleepingHome,
    SleepingHomeOrdinary,
}

#[tokio::test]
async fn independent_peer_drains_a_stopped_homes_64_ticks_without_retagging_a_pose() {
    drain(TrialMode::Independent, 107, 64).await;
}

#[tokio::test]
async fn folded_peer_drains_a_stopped_homes_64_ticks_without_retagging_a_pose() {
    drain(TrialMode::Folded, 107, 64).await;
}

#[tokio::test]
async fn dead_peers_offered_receipt_cannot_advance_home_until_replacement() {
    drain(TrialMode::LostOffer, 107, 64).await;
}

#[tokio::test]
async fn living_peer_falls_back_when_home_sleeps_after_publishing_its_image() {
    drain(TrialMode::SleepingHome, 107, 64).await;
}

#[tokio::test]
async fn ordinary_peer_saves_its_checkpoint_while_home_sleeps() {
    drain(TrialMode::SleepingHomeOrdinary, 107, 64).await;
}

#[tokio::test]
#[ignore = "run-walker-fold.sh supplies the selected suspension, backlog and confirmation mode"]
async fn selected_backlog_and_suspension() {
    let mode = match std::env::var("OSAGE_FOLD_TRIAL_MODE").unwrap().as_str() {
        "ordinary" => TrialMode::Independent,
        "folded" => TrialMode::Folded,
        other => panic!("unknown confirmation mode {other}"),
    };
    let stop = std::env::var("OSAGE_FOLD_STOP_TICK").unwrap().parse().unwrap();
    let backlog = std::env::var("OSAGE_FOLD_BACKLOG").unwrap().parse().unwrap();
    // Stop after the return to A while the traveller still has moving inputs.
    // B needs twelve released ticks to apply the resident's 24 local inputs.
    assert!((107..=112).contains(&stop) && (12..=128).contains(&backlog));
    drain(mode, stop, backlog).await;
}

fn proc_stopped(pid: u32) -> bool {
    fs::read_to_string(format!("/proc/{pid}/status"))
        .unwrap()
        .lines()
        .any(|l| l.starts_with("State:") && l.split_whitespace().nth(1) == Some("T"))
}

async fn wait_for(description: &str, condition: impl Fn() -> bool) {
    timeout(Duration::from_secs(10), async {
        while !condition() {
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("waiting for {description}"));
}

fn signal(pid: u32, which: &str) {
    assert!(Command::new("kill").args([which, &pid.to_string()]).status().unwrap().success());
}

async fn drain(mode: TrialMode, stop_tick: u64, backlog: u64) {
    let ceiling = stop_tick + backlog;
    let mut site = Trial::new();
    let dir = site.record.parent().unwrap().to_owned();
    let hook = dir.join("receipt-stop.so");
    let member = site.record.with_extension("json.member-B");
    let armed = matches!(mode, TrialMode::LostOffer | TrialMode::SleepingHome);
    let baseline_stop = mode == TrialMode::SleepingHomeOrdinary;
    let fold = !matches!(mode, TrialMode::Independent | TrialMode::SleepingHomeOrdinary);
    if armed || baseline_stop {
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
    }
    let ((home, mut a, _), (_ctrl, mut control)) = tokio::join!(
        site.start_with(Some("A"), "traveller", |cmd| {
            if fold {
                cmd.arg("--visit-walker-fold-confirmations");
            }
            if armed {
                cmd.env("LD_PRELOAD", &hook)
                    .env("OSAGE_STOP_WALKER_LOCK_DIR", &dir)
                    .env("OSAGE_STOP_WITH_WALKER_OFFER", &member);
            }
        }),
        site.start(None, "traveller")
    );
    site.release();
    tokio::join!(a.at(101), control.at(101));
    let name = a.identity.clone();
    let id = a.actor(&name);
    let text = id.to_string();
    let (mut region, mut b, _) = site
        .start_with(Some("B"), "observer", |cmd| {
            cmd.arg("--visit-walker-independent-peer");
            if fold {
                cmd.arg("--visit-walker-fold-confirmations");
            }
            if armed {
                cmd.env("LD_PRELOAD", &hook).env("OSAGE_STOP_ON_WALKER_OFFER", "1");
            } else if baseline_stop {
                cmd.env("LD_PRELOAD", &hook)
                    .env("OSAGE_STOP_WALKER_LOCK_DIR", &dir)
                    .env("OSAGE_STOP_BEFORE_WALKER_LOCK", "1");
            }
        })
        .await;
    let forward = proto::Stroll { forward: 1., ..Default::default() };
    let turn = proto::Stroll { right: 1., heading: 0.75, ..Default::default() };
    let steps = [forward, turn].repeat(12);
    tokio::join!(a.steps(id, 1, &steps), control.steps(id, 1, &steps));
    let mut saw_traveller = false;
    for t in 102..=stop_tick {
        match t {
            102 => {
                site.run("transfer-walker", &["A", "B", &text, &name, "102", "1"]);
            }
            104 => assert_eq!(site.run("commit-walker", &["104", "1"]), "2"),
            105 => {
                site.run("transfer-walker", &["B", "A", &text, &name, "105", "2"]);
            }
            107 => assert_eq!(site.run("commit-walker", &["107", "2"]), "3"),
            _ => {}
        }
        site.release();
        tokio::join!(a.at(t), b.at(t), control.at(t));
        assert_eq!(a.pose(id), control.pose(id));
        // The independent worker may miss this setup tick under load; an
        // absent image is valid. Any published one must be exact.
        if b.world.entities().any(|entity| entity == id) {
            assert_eq!(b.pose(id), control.pose(id));
            saw_traveller = true;
        }
    }
    assert!(saw_traveller, "observer never saw the pre-outage traveller");
    let resident = b.actor(&b.identity);
    let resident_position =
        b.world.get::<osage_sdk::components::Transform>(resident, osage_sdk::types::TRANSFORM).unwrap();
    let sessions = (a.session.welcome().session_id, b.session.welcome().session_id);
    let first = a.pose(id).0.applied;
    let pid = home.0.id();
    let file = site.record.clone();
    let journal = || serde_json::from_slice::<serde_json::Value>(&fs::read(&file).unwrap()).unwrap();
    wait_for("B at the last pre-stop tick", || journal()["regions"]["B"]["finished"] == stop_tick).await;
    if let Some(path) = std::env::var_os("OSAGE_FOLD_STOP_SNAPSHOT") {
        use super::super::digest_hex;
        use osage_world_paris::checkpoint::WalkerCheckpoint;
        use prost::Message as _;

        let record = journal();
        let image = &record["operation"]["confirmed"];
        let bytes: Vec<u8> = serde_json::from_value(image["data"].clone()).unwrap();
        let mut checkpoint = WalkerCheckpoint::decode(bytes.as_slice()).unwrap();
        assert_eq!((checkpoint.tick, checkpoint.actor, checkpoint.applied), (stop_tick, id, first));
        assert_eq!(checkpoint.pending.len() as u64, 24 - first);
        assert_eq!(checkpoint.namespace.len(), 16);
        fs::write(path, &bytes).unwrap();
        // The fresh ledger intentionally has its own namespace in each isolated run.
        checkpoint.namespace.clear();
        println!(
            "stop_snapshot_sha256={} same_state_sha256={}",
            digest_hex(&bytes),
            digest_hex(&checkpoint.encode_to_vec())
        );
    }
    signal(pid, "-STOP");
    wait_for("stopped home", || proc_stopped(pid)).await;
    b.steps(resident, 1, &steps).await;
    let original = a.pose(id);
    site.release_through(ceiling);
    b.at(ceiling).await;
    assert!(!b.world.entities().any(|e| e == id), "peer relabelled a stale image");
    assert_eq!(b.pose(resident).0.applied, 24);
    assert_ne!(b.pose(resident).1, resident_position);
    if armed {
        symlink(site.record.with_extension("json.transaction.lock"), dir.join(format!("arm-{pid}"))).unwrap();
    } else if baseline_stop {
        symlink(site.record.with_extension("json.transaction.lock"), dir.join(format!("arm-{}", region.0.id())))
            .unwrap();
    }
    let start = Instant::now();
    signal(pid, "-CONT");
    if baseline_stop {
        let peer_pid = region.0.id();
        wait_for("peer about to save 108, home finished sealing 109", || {
            proc_stopped(peer_pid) && journal()["operation"]["batch"]["tick"] == 109
        })
        .await;
        signal(pid, "-STOP");
        wait_for("home paused before publication", || proc_stopped(pid)).await;
        assert_eq!(journal()["regions"]["B"]["finished"], 107);
        let start = Instant::now();
        signal(peer_pid, "-CONT");
        wait_for("ordinary B alone saved 108", || journal()["regions"]["B"]["finished"] == 108).await;
        println!("stopped_home_ordinary_us={}", start.elapsed().as_micros());
        assert_eq!(journal()["operation"]["confirmed"]["tick"], 108);
        signal(pid, "-CONT");
    } else if armed {
        let peer_pid = region.0.id();
        wait_for("both processes stopped with the live offer", || proc_stopped(peer_pid) && proc_stopped(pid)).await;
        let before = journal();
        let generation = before["regions"]["B"]["generation"].as_u64().unwrap();
        assert_eq!(before["regions"]["B"]["finished"], 107);
        let pending = &before["operation"]["confirmed"];
        assert_eq!(pending["tick"], 108);
        let mut expected = b"osage-walker-observed/1\0".to_vec();
        for word in [id, 3, before["operation"]["home_generation"].as_u64().unwrap(), generation, 108] {
            expected.extend_from_slice(&word.to_le_bytes());
        }
        expected.extend(pending["data"].as_array().unwrap().iter().map(|x| u8::try_from(x.as_u64().unwrap()).unwrap()));
        assert_eq!(fs::read(&member).unwrap(), expected);
        if mode == TrialMode::LostOffer {
            region.0.kill().unwrap();
            assert!(!region.0.wait().unwrap().success());
            assert_eq!(fs::read(&member).unwrap(), expected);
            signal(pid, "-CONT");
            wait_for("home sealing 109", || journal()["operation"]["batch"]["tick"] == 109).await;
            sleep(Duration::from_millis(150)).await;
            let waiting = journal();
            assert_eq!(waiting["operation"]["confirmed"], *pending);
            assert_eq!(waiting["regions"]["B"], before["regions"]["B"]);
            let (new_region, new_b, _) = site
                .start_with(Some("B"), "observer", |cmd| {
                    cmd.args(["--visit-walker-independent-peer", "--visit-walker-fold-confirmations"]);
                })
                .await;
            region = new_region;
            b = new_b;
            assert_eq!(journal()["regions"]["B"]["generation"], generation + 1);
        } else {
            let fallback_start = Instant::now();
            signal(peer_pid, "-CONT");
            wait_for("B alone durably acknowledged the offer", || journal()["regions"]["B"]["finished"] == 108).await;
            let elapsed = fallback_start.elapsed();
            assert!(proc_stopped(pid));
            assert_eq!(journal()["operation"]["confirmed"], *pending);
            println!("stopped_home_fallback_us={}", elapsed.as_micros());
            signal(pid, "-CONT");
            // The one-shot stop hook is disarmed after the first receipt.
        }
    }
    for tick in stop_tick + 1..=ceiling {
        tokio::join!(a.at(tick), control.at(tick));
        assert_eq!(a.pose(id), control.pose(id), "authoritative pose at {tick}");
    }
    let file = site.record.clone();
    timeout(Duration::from_secs(12), async {
        loop {
            let r: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
            if r["regions"]["B"]["finished"] == ceiling {
                assert_eq!(r["operation"]["confirmed"]["tick"], ceiling);
                break;
            }
            sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .unwrap();
    let drain = start.elapsed();
    site.release();
    tokio::join!(a.at(ceiling + 1), b.at(ceiling + 1), control.at(ceiling + 1));
    assert_eq!(a.pose(id), control.pose(id));
    assert_eq!(b.pose(id), control.pose(id));
    assert_eq!(b.pose(id).0.applied, 24);
    assert_ne!(original.1, b.pose(id).1);
    assert_eq!(a.session.welcome().session_id, sessions.0);
    if mode == TrialMode::LostOffer {
        assert_ne!(b.actor(&b.identity), resident);
    } else {
        assert_eq!(b.actor(&b.identity), resident);
        assert_eq!(b.session.welcome().session_id, sessions.1);
    }
    println!(
        "drained_{backlog}_us={} from_input={first} to_input=24 home_pid={pid} peer_pid={} stopped_at={stop_tick}",
        drain.as_micros(),
        region.0.id()
    );
}
