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

fn panel_site() -> Trial {
    use super::{fixture, put};
    use serde_json::{Value, json};
    Trial::with_manifest(|root| {
        let mut manifest: Value = serde_json::from_slice(&std::fs::read(fixture(root)).unwrap()).unwrap();
        let hinge = [-2.5, 0., 0.2];
        let id = "grenelle-door";
        let door = json!({"id":id,"hinge":hinge,"size":[4.,2.7,0.045],"frame_yaw_deg":0.,"angle_deg":-90.});
        let leaf = put(root, "objects", &door);
        let physical = json!({"version":1,"door_id":id,"door_sha256":leaf["sha256"],
            "source_contact_sha256":manifest["files"]["contact"]["sha256"],"hinge_m":hinge,
            "closed_yaw_deg":0.,"open_angle_deg":-90.});
        manifest["files"]["door"] = leaf;
        manifest["files"]["doorAcoustics"] = put(root, "objects", &physical);
        root.join(put(root, "manifests", &manifest)["path"].as_str().unwrap())
    })
}

#[tokio::test]
async fn physical_door_restart_preserves_the_next_collision_release() {
    use osage_sdk::v0::client_message;
    use osage_world_paris::types;
    let mut reference = None;
    for events in [false, true] {
        let mut site = panel_site();
        let path = site.clock.with_file_name("panel.json");
        let mut door = None;
        let mut samples = Vec::new();
        for revision in 0..=2 {
            let (process, mut peer, _) = site
                .start_with(None, "visitor", |cmd| {
                    cmd.arg("--visit-door-store").arg(&path);
                    if events {
                        cmd.arg("--visit-door-events");
                    }
                })
                .await;
            site.release();
            peer.at(site.tick).await;
            let target = peer
                .world
                .entities()
                .find(|&id| peer.world.get::<proto::DoorState>(id, types::DOOR).is_some())
                .unwrap();
            assert_eq!(*door.get_or_insert(target), target);
            let state = peer.world.get::<proto::DoorState>(target, types::DOOR).unwrap();
            assert_eq!((state.revision, state.open), (revision, revision == 1));
            let actor = peer.actor(&peer.identity);
            let commands = [proto::Stroll { forward: 1., ..Default::default() }; 12];
            for step in 1..=18 {
                if (step - 1) % 6 == 0 {
                    peer.steps(actor, (step - 1) * 2 + 1, &commands).await;
                }
                site.release();
                peer.at(site.tick).await;
                let pose = peer.pose(actor).0;
                assert_eq!(pose.applied, step * 2);
                samples.push(pose.z);
            }
            if revision < 2 {
                let request = super::super::door_request(target, revision + 1, revision, revision == 0, None);
                peer.session.send(client_message::Message::ActionRequest(request)).await.unwrap();
                peer.ingress_barrier().await;
                site.release();
                let ack = super::super::accepted(super::super::reply(&mut peer.session, revision + 1).await);
                assert_eq!((ack.revision, ack.open), (revision + 1, revision == 0));
                if events {
                    let file: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
                    let entry = &file["history"]["events"][revision as usize];
                    assert_eq!(entry["tick"], site.tick);
                    assert_eq!(entry["panel_tick"], site.tick + 1);
                }
            }
            // Kill with the clock still held at the decision, before its effective release.
            drop(process);
        }
        eprintln!("events={events} closed={} open={} closed={}", samples[17], samples[35], samples[53]);
        assert!((samples[17] - 0.5225).abs() < 0.001);
        assert!(samples[35] < -0.2, "walker must clear the entire leaf");
        assert_eq!(&samples[..18], &samples[36..]);
        assert_eq!(reference.get_or_insert_with(|| samples.clone()), &samples);
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn the_new_walker_owner_applies_the_door_revision_at_its_original_tick() {
    use osage_sdk::v0::client_message;
    use osage_world_paris::types;

    let mut site = panel_site();
    let journal = site.clock.with_file_name("door.json");
    let configure = |cmd: &mut std::process::Command, region: &str| {
        cmd.arg("--visit-door-store").arg(&journal).args([
            "--door-region",
            region,
            "--visit-route-door-actions",
            "--visit-walker-independent-peer",
        ]);
    };
    let (_home, mut a, _) = site.start_with(Some("A"), "traveller", |cmd| configure(cmd, "A")).await;
    site.release();
    a.at(101).await;
    let who = a.identity.clone();
    let actor = a.actor(&who);
    let door =
        a.world.entities().find(|&entity| a.world.get::<proto::DoorState>(entity, types::DOOR).is_some()).unwrap();
    let initial = a
        .world
        .get::<osage_sdk::components::Transform>(actor, osage_sdk::types::TRANSFORM)
        .unwrap()
        .translation
        .unwrap();
    let commands = [proto::Stroll { forward: 1., ..Default::default() }; 14];
    a.steps(actor, 1, &commands).await;
    let (target, mut b, _) = site.start_with(Some("B"), "resident", |cmd| configure(cmd, "B")).await;
    site.release();
    tokio::join!(a.at(102), b.at(102));
    site.run("transfer-walker", &["A", "B", &actor.to_string(), &who, "103"]);
    site.release_through(104);
    for tick in [103, 104] {
        tokio::join!(a.at(tick), b.at(tick));
    }
    // The independent worker publishes the pose before finishing the durable
    // acknowledgement. Wait for both before stopping the destination.
    timeout(Duration::from_secs(8), async {
        loop {
            let status = site.status();
            if status["target_ready"] == true && status["regions"]["B"] == 104 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("destination acknowledged the tick-104 checkpoint");
    target.stop_at_frozen_tick().await;
    site.release_through(106);
    // Keep decision latency outside B's 100 ms public pose budget.
    tokio::time::sleep(Duration::from_millis(250)).await;
    let closed = a.pose(actor).0;
    assert_eq!(closed.applied, 6);
    assert!(
        (closed.z - 0.5225).abs() < 0.001 && initial.z > closed.z,
        "closed face, start {initial:?}, contact {closed:?}"
    );
    // Both regions are held at 104, although the operator clock permits 106.
    // An action on the real home socket commits the open pose for tick 107.
    let request = super::super::door_request(door, 41, 0, true, Some(1));
    a.session.send(client_message::Message::ActionRequest(request)).await.unwrap();
    let ack = super::super::accepted(super::super::reply(&mut a.session, 41).await);
    assert!(ack.open && ack.revision == 1);
    assert_eq!(site.run("commit-walker", &["105"]), "2");
    target.resume_ticks();
    for tick in [105, 106] {
        tokio::join!(a.at(tick), b.at(tick));
        assert_eq!(a.pose(actor), b.pose(actor));
        let p = b.pose(actor).0;
        assert_eq!((p.applied, p.z), ((tick - 101) * 2, closed.z), "historical contact at tick {tick}");
    }
    site.release();
    tokio::join!(a.at(107), b.at(107));
    let opened = b.pose(actor).0;
    assert_eq!(a.pose(actor), b.pose(actor));
    assert_eq!(opened.applied, 12);
    assert!((closed.z - opened.z - 2. * osage_world_paris::walk::WALK / 60.).abs() < 0.001);
    println!(
        "post-transfer ticks 105,106 stayed closed at z={:.6}; tick 107 used both open substeps to z={:.6}",
        closed.z, opened.z
    );
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn shared_door_events_restore_the_transferred_owner_before_contact() {
    use super::super::{accepted, apply, door_request};
    use osage_world_paris::types;
    use std::{fs, process::Command};

    let mut site = panel_site();
    let path = site.clock.with_file_name("shared-events.json");
    let configure = |cmd: &mut Command, name: &str| {
        cmd.arg("--visit-door-store").arg(&path).args([
            "--door-region",
            name,
            "--visit-door-events",
            "--visit-route-door-actions",
            "--visit-walker-independent-peer",
        ]);
    };
    let (a_process, mut a, _) = site.start_with(Some("A"), "traveller", |cmd| configure(cmd, "A")).await;
    site.release();
    a.at(101).await;
    let id = a.world.entities().find(|&id| a.world.get::<proto::DoorState>(id, types::DOOR).is_some()).unwrap();
    let open = door_request(id, 1, 0, true, Some(1));
    let opened = accepted(apply(&mut a.session, open.clone()).await);
    assert_eq!((opened.open, opened.revision), (true, 1));
    // B joins at 101 with the collision still pending. Its lease acknowledges
    // both the original identity and the last accepted edit.
    let (b_process, _b, _) = site.start_with(Some("B"), "other", |cmd| configure(cmd, "B")).await;
    let transfer =
        || Command::new(super::SERVER).arg("transfer-door").arg(&path).args(["A", "B", "1"]).output().unwrap();
    let result = transfer();
    assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
    let committed = fs::read(&path).unwrap();
    drop(b_process);
    drop(a_process);
    assert!(transfer().status.success(), "repeat the committed decision without either lease");
    let (_owner, mut b, _) = site.start_with(Some("B"), "other", |cmd| configure(cmd, "B")).await;
    let (_shadow, mut a, _) = site.start_with(Some("A"), "traveller", |cmd| configure(cmd, "A")).await;
    site.release();
    tokio::join!(a.at(102), b.at(102));
    for peer in [&a, &b] {
        let state = peer.world.get::<proto::DoorState>(id, types::DOOR).unwrap();
        assert_eq!(
            (state.owner_region.as_deref(), state.owner_epoch, state.open, state.revision),
            (Some("B"), Some(2), true, 1)
        );
    }
    assert_eq!(accepted(apply(&mut a.session, open).await), opened);
    assert_eq!(fs::read(&path).unwrap(), committed);
    let actor = b.actor(&b.identity);
    let strides = [proto::Stroll { forward: 1., ..Default::default() }; 12];
    for tick in 103..=120 {
        if (tick - 103) % 6 == 0 {
            b.steps(actor, (tick - 103) * 2 + 1, &strides).await;
        }
        site.release();
        tokio::join!(a.at(tick), b.at(tick));
    }
    let pose = b.pose(actor).0;
    assert_eq!(pose.applied, 36);
    assert!(pose.z < -0.2, "replayed panel blocked the new owner at {pose:?}");
    let closed = accepted(apply(&mut a.session, door_request(id, 2, 1, false, Some(2))).await);
    assert_eq!((closed.open, closed.revision, closed.owner_region.as_deref()), (false, 2, Some("B")));
    let record: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let changes = record["shared_history"]["changes"].as_array().unwrap();
    assert_eq!(changes.len(), 3);
    assert_eq!(changes[0]["Edit"]["event"]["panel_tick"], 102);
    assert_eq!(changes[1]["Transfer"]["tick"], 101);
    assert_eq!(changes[2]["Edit"]["event"]["panel_tick"], 121);
    eprintln!("shared owner B epoch 2, passage z={}, file={} bytes", pose.z, fs::metadata(&path).unwrap().len());
}
