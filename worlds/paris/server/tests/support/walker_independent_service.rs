// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A separate Linux driver proves the suspended PID actually holds the walker transaction.
use super::{Peer, Trial, proto, types};
use crate::{accepted, door_request};
use osage_sdk::v0::{ActionRequest, ActionResult, Role, client_message, server_message};
use serde_json::{Value, json};
use std::{
    fs,
    path::Path,
    time::{Duration, Instant},
};
use tokio::time::{sleep, timeout};

fn publish(path: &Path, name: &str, record: Value) {
    let tmp = path.join(format!("{name}.tmp"));
    fs::write(&tmp, record.to_string()).unwrap();
    fs::rename(tmp, path.join(name)).unwrap();
}

async fn signal(path: &Path, name: &str) {
    timeout(Duration::from_secs(15), async {
        while !path.join(name).exists() {
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("controller did not signal {name}"));
}

async fn send(peer: &mut Peer, request: &ActionRequest) {
    peer.session.send(client_message::Message::ActionRequest(request.clone())).await.unwrap();
}

async fn receipt(peer: &mut Peer, sequence: u64) -> ActionResult {
    timeout(Duration::from_secs(6), async {
        loop {
            let packet = peer.session.next_message().await.unwrap().unwrap();
            peer.world.apply(&packet);
            if let Some(server_message::Message::ActionResult(reply)) = packet.message {
                assert_eq!(reply.request_id, sequence);
                return reply;
            }
        }
    })
    .await
    .expect("durable same-session door receipt")
}

fn check(reply: &ActionResult, revision: u64, open: bool) {
    let state = accepted(reply.clone());
    assert_eq!(state.id, "grenelle-door");
    assert_eq!(
        (state.revision, state.open, state.owner_region.as_deref(), state.owner_epoch),
        (revision, open, Some("B"), Some(1))
    );
}

fn door(peer: &Peer, id: u64) -> proto::DoorState {
    peer.world.get(id, types::DOOR).expect("door on the SDK replica")
}

#[tokio::test]
#[ignore = "run experiments/check-independent-walker-service.py for the kernel-verified Linux fault"]
async fn resident_service_during_a_suspended_walker_transaction() {
    let out = std::env::var_os("OSAGE_STOP_WALKER_LOCK_DIR").expect("external kernel observer");
    let out = Path::new(&out);
    let mut site = Trial::new();
    let ((home, mut a), (_single, mut reference)) =
        tokio::join!(site.start(Some("A"), "traveller"), site.start(None, "traveller"));
    site.release();
    tokio::join!(a.at(101), reference.at(101));
    let who = a.identity.clone();
    let actor = a.actor(&who);
    let id = actor.to_string();
    let control_actor = reference.actor(&who);
    let path = site.record.with_file_name("door.json");
    let ((mut destination, mut b, address), (_local, mut local_reference)) = tokio::join!(
        site.start_with(Some("B"), "resident", |cmd| {
            cmd.arg("--visit-door-store").arg(&path).args(["--door-region", "B", "--visit-route-door-actions"]);
        }),
        site.start(None, "resident")
    );
    let mut visitor = Peer::connect(&mut destination, address, Role::Player, "visitor-two").await;
    let mut observer = Peer::connect(&mut destination, address, Role::Observer, "witness").await;
    let right = proto::Stroll { right: 1., ..Default::default() };
    let turn = proto::Stroll { forward: 1., heading: 0.7, ..Default::default() };
    let approach = [right; 12];
    tokio::join!(a.steps(actor, 1, &approach), reference.steps(control_actor, 1, &approach));
    site.run("transfer-walker", &["A", "B", &id, &who, "102", "1"]);
    site.release();
    tokio::join!(a.at(102), reference.at(102), b.at(102), visitor.at(102), observer.at(102), local_reference.at(102));
    let resident = b.actor(&b.identity);
    let other = visitor.actor(&visitor.identity);
    assert_ne!(other, resident);
    assert_ne!(other, actor);
    let control_resident = local_reference.actor(&local_reference.identity);
    let door_id = b.world.entities().find(|id| b.world.get::<proto::DoorState>(*id, types::DOOR).is_some()).unwrap();
    let initial = door(&b, door_id);
    assert_eq!((initial.open, initial.revision, initial.owner_region.as_deref()), (false, 0, Some("B")));
    // Earlier successful action on the same socket also exercises the synchronous baseline path.
    send(&mut visitor, &door_request(door_id, 51, 0, true, Some(1))).await;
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
        tokio::join!(a.at(tick), reference.at(tick), b.at(tick), local_reference.at(tick), observer.at(tick));
        assert_eq!(a.pose(actor), reference.pose(control_actor));
        assert_eq!(observer.pose(resident), local_reference.pose(control_resident));
    }
    check(&receipt(&mut visitor, 51).await, 1, true);
    visitor.at(107).await;
    assert_eq!(door(&observer, door_id).revision, 1);
    let before = a.pose(actor);
    assert_eq!(before, observer.pose(actor));
    assert_eq!((before.0.applied, b.pose(resident).0.applied), (12, 10));
    let next = [
        turn, right, right, turn, right, turn, right, turn, right, turn, right, turn, right, turn, right, turn, right,
        turn, right, turn,
    ];
    let entering = [right; 2];
    tokio::join!(
        a.steps(actor, 13, &next),
        reference.steps(control_actor, 13, &next),
        b.steps(resident, 11, &entering),
        local_reference.steps(control_resident, 11, &entering)
    );
    let sessions =
        (a.session.welcome().session_id, b.session.welcome().session_id, visitor.session.welcome().session_id);
    assert_ne!(sessions.1, sessions.2);
    publish(
        out,
        "ready.json",
        json!({"A":home.0.id(),"B":destination.0.id(),"journal":site.record,"actor":actor,
        "resident":resident,"visitor":other,"resident_principal":b.identity,"visitor_principal":visitor.identity,"sessions":sessions,"door":door_id,"before_revision":1,
        "walker_applied":before.0.applied,"region_status":site.status()}),
    );
    signal(out, "release").await;
    site.release();
    tokio::join!(reference.at(108), local_reference.at(108));
    signal(out, "holder-proven").await;

    // Carry fresh resident input and two identical durable requests over the resident's original socket.
    b.queue_steps(resident, 13, &next).await;
    local_reference.steps(control_resident, 13, &next).await;
    let close = door_request(door_id, 52, 1, false, Some(1));
    let open = door_request(door_id, 52, 2, true, Some(1));
    let started = Instant::now();
    send(&mut b, &close).await;
    send(&mut b, &close).await;
    let first = timeout(Duration::from_millis(1200), receipt(&mut b, 52)).await.ok();
    let mut durations = Vec::new();
    if let Some(reply) = &first {
        durations.push(started.elapsed().as_micros());
        check(reply, 2, false);
        let retry = receipt(&mut b, 52).await;
        assert_eq!(&retry, reply);
        durations.push(started.elapsed().as_micros());
        send(&mut visitor, &open).await;
        check(&receipt(&mut visitor, 52).await, 3, true);
        durations.push(started.elapsed().as_micros());
    }
    // Inspect all incoming packets, including component updates before a tick fence.
    let observation = Duration::from_millis(1400).saturating_sub(started.elapsed());
    let premature = timeout(observation.max(Duration::from_millis(150)), async {
        loop {
            let packet = observer.session.next_message().await.unwrap().unwrap();
            observer.world.apply(&packet);
            if observer.pose(actor) != before || observer.world.tick() > 107 {
                break;
            }
        }
    })
    .await;
    assert!(premature.is_err(), "the contested walker or the completed tick advanced while its owner was stopped");
    publish(
        out,
        "during.json",
        json!({"served":first.is_some(),"observation_us":started.elapsed().as_micros(),
        "cumulative_receipt_us":durations,"timeout_ms":1200,"frozen_world_tick":observer.world.tick(),
        "walker_applied":observer.pose(actor).0.applied,"door_visible_revision":door(&observer,door_id).revision}),
    );
    signal(out, "resumed").await;
    let mut seen = Vec::new();
    for tick in 108..=117 {
        if tick == 112 && first.is_none() {
            let got = receipt(&mut b, 52).await;
            check(&got, 2, false);
            assert_eq!(receipt(&mut b, 52).await, got);
            send(&mut visitor, &open).await;
        }
        if tick == 115 {
            if first.is_none() {
                check(&receipt(&mut visitor, 52).await, 3, true);
            }
            send(&mut visitor, &door_request(door_id, 53, 3, false, Some(1))).await;
        }
        if tick > 108 {
            site.release();
        }
        tokio::join!(a.at(tick), observer.at(tick), reference.at(tick), local_reference.at(tick));
        let moved = reference.pose(control_actor);
        let local = local_reference.pose(control_resident);
        assert_eq!(a.pose(actor), moved);
        assert_eq!(observer.pose(actor), moved);
        assert_eq!(observer.pose(resident), local);
        assert_eq!((moved.0.applied, local.0.applied), (2 * (tick - 101), 2 * (tick - 102)));
        seen.push((tick, moved.0.applied, local.0.applied));
    }
    check(&receipt(&mut visitor, 53).await, 4, false);
    b.at(117).await;
    visitor.at(117).await;
    for peer in [&b, &visitor, &observer] {
        assert_eq!((door(peer, door_id).revision, door(peer, door_id).open), (4, false));
    }
    assert_eq!((a.actor(&who), b.actor(&b.identity), visitor.actor(&visitor.identity)), (actor, resident, other));
    assert_eq!(
        (a.session.welcome().session_id, b.session.welcome().session_id, visitor.session.welcome().session_id),
        sessions
    );
    let status = site.status();
    assert_eq!(
        (status["owner"].as_str(), status["epoch"].as_u64(), status["confirmed_tick"].as_u64()),
        (Some("A"), Some(3), Some(117))
    );
    publish(out, "after.json", json!({"ticks_and_applied":seen,"door_revision":4,"sessions":sessions,"status":status}));
    signal(out, "finish").await;
}
