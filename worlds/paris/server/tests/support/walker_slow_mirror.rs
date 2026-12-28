// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The original region owns the returned actor while its remote mirror is temporarily suspended.
use super::{Trial, proto};
use std::{fs, process::Command, time::Duration};
use tokio::time::{sleep, timeout};

impl super::Region {
    // Call only at a frozen clock after the peer has finished its transaction.
    pub(super) async fn stop_at_frozen_tick(&self) {
        let pid = self.0.id().to_string();
        assert!(Command::new("kill").args(["-STOP", &pid]).status().unwrap().success());
        timeout(Duration::from_secs(3), async {
            loop {
                let status = fs::read_to_string(format!("/proc/{pid}/status")).unwrap();
                if status.lines().any(|line| line.starts_with("State:") && line.split_whitespace().nth(1) == Some("T"))
                {
                    break;
                }
                sleep(Duration::from_millis(2)).await;
            }
        })
        .await
        .expect("destination process actually stopped");
    }

    pub(super) fn resume_ticks(&self) {
        let pid = self.0.id().to_string();
        assert!(Command::new("kill").args(["-CONT", &pid]).status().unwrap().success());
    }
}

#[tokio::test]
async fn a_resumed_mirror_receives_each_returned_pose_and_applies_its_resident_inputs_in_order() {
    let mut site = Trial::new();
    let ((_home, mut a), (_control, mut reference)) =
        tokio::join!(site.start(Some("A"), "traveller"), site.start(None, "traveller"));
    site.release();
    tokio::join!(a.at(101), reference.at(101));
    let who = a.identity.clone();
    let actor = a.actor(&who);
    let control_actor = reference.actor(&who);
    let id = actor.to_string();
    let session = a.session.welcome().session_id;
    let ((destination, mut b), (_local_control, mut local_reference)) =
        tokio::join!(site.start(Some("B"), "resident"), site.start(None, "resident"));
    let right = proto::Stroll { right: 1., ..Default::default() };
    let turn = proto::Stroll { forward: 1., heading: 0.75, ..Default::default() };
    let approach = [right; 12];
    tokio::join!(a.steps(actor, 1, &approach), reference.steps(control_actor, 1, &approach));
    site.run("transfer-walker", &["A", "B", &id, &who, "102", "1"]);
    site.release();
    tokio::join!(a.at(102), reference.at(102), b.at(102), local_reference.at(102));
    let resident = b.actor(&b.identity);
    let control_resident = local_reference.actor(&local_reference.identity);
    assert_ne!(resident, actor);
    let resident_approach = [turn; 10];
    tokio::join!(
        b.steps(resident, 1, &resident_approach),
        local_reference.steps(control_resident, 1, &resident_approach)
    );
    for tick in 103..=107 {
        match tick {
            104 => assert_eq!(site.run("commit-walker", &["104", "1"]), "2"),
            105 => {
                site.run("transfer-walker", &["B", "A", &id, &who, "105", "2"]);
            }
            107 => assert_eq!(site.run("commit-walker", &["107", "2"]), "3"),
            _ => {}
        }
        site.release();
        tokio::join!(a.at(tick), reference.at(tick), b.at(tick), local_reference.at(tick));
        assert_eq!(a.pose(actor), reference.pose(control_actor));
        assert_eq!(b.pose(actor), reference.pose(control_actor));
        assert_eq!(b.pose(resident), local_reference.pose(control_resident));
    }
    let returned = site.status();
    assert_eq!(returned["owner"], "A");
    assert_eq!(returned["epoch"], 3);
    assert_eq!(returned["confirmed_tick"], 107);
    let traveller_inputs = [turn, right, right, turn, turn, right, turn, turn, right, right];
    let local_inputs = [right, turn, turn, right, right, turn, right, right, turn, turn];
    tokio::join!(
        a.steps(actor, 13, &traveller_inputs),
        reference.steps(control_actor, 13, &traveller_inputs),
        b.steps(resident, 11, &local_inputs),
        local_reference.steps(control_resident, 11, &local_inputs)
    );

    // All tick-107 state is visible and both gateways have forwarded their inputs. With the
    // clock frozen no simulation thread holds the coordinator transaction during SIGSTOP.
    destination.stop_at_frozen_tick().await;
    site.release_through(112);
    let mut trajectory = Vec::new();
    for tick in 108..=112 {
        tokio::join!(reference.at(tick), local_reference.at(tick));
        let remote = reference.pose(control_actor);
        let local = local_reference.pose(control_resident);
        assert_eq!((remote.0.applied, local.0.applied), (2 * (tick - 101), 2 * (tick - 102)));
        trajectory.push((tick, remote, local));
    }
    assert!(trajectory.windows(2).any(|pair| pair[0].1.1 != pair[1].1.1));
    assert!(trajectory.windows(2).any(|pair| pair[0].2.1 != pair[1].2.1));
    a.at(108).await;
    assert_eq!(a.pose(actor), trajectory[0].1);
    timeout(Duration::from_secs(5), async {
        while site.status()["batch_tick"] != 109 {
            sleep(Duration::from_millis(4)).await;
        }
    })
    .await
    .expect("home sealed input 109 against its unconsumed confirmation");
    let held = site.status();
    assert_eq!(held["regions"]["B"], 107);
    assert_eq!(held["confirmed_tick"], 108);
    assert!(timeout(Duration::from_millis(100), a.at(109)).await.is_err(), "A overwrote the unconsumed pose");
    destination.resume_ticks();
    for (tick, remote, local) in trajectory {
        tokio::join!(a.at(tick), b.at(tick));
        assert_eq!(a.pose(actor), remote, "home tick {tick}");
        assert_eq!(b.pose(actor), remote, "mirror tick {tick}");
        assert_eq!(b.pose(resident), local, "resident tick {tick}");
    }
    let end = site.status();
    assert_eq!(end["epoch"], 3);
    assert_eq!(end["owner"], "A");
    assert_eq!(end["confirmed_tick"], 112);
    assert_eq!(end["regions"]["B"], 112);
    assert_eq!(a.session.welcome().session_id, session);
    assert_eq!(a.actor(&who), actor);
    assert_eq!(b.actor(&b.identity), resident);
    println!(
        "B held at 107 while A confirmed 108 in epoch 3; both SDKs recovered every tick 108–112 after SIGCONT. Traveller {actor} reached input 22 and resident {resident} reached 20 on their original sockets."
    );
}
