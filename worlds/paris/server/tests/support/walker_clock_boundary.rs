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

#[cfg(target_os = "linux")]
#[tokio::test]
async fn the_new_walker_owner_applies_the_door_revision_at_its_original_tick() {
    use super::{fixture, put};
    use osage_sdk::v0::client_message;
    use osage_world_paris::types;
    use serde_json::{Value, json};

    let mut site = Trial::with_manifest(|root| {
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
    });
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
    let (_target, mut b, _) = site.start_with(Some("B"), "resident", |cmd| configure(cmd, "B")).await;
    site.release();
    tokio::join!(a.at(102), b.at(102));
    site.run("transfer-walker", &["A", "B", &actor.to_string(), &who, "103"]);
    site.release_through(106);
    for tick in [103, 104] {
        tokio::join!(a.at(tick), b.at(tick));
    }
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
