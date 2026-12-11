// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{
    fs,
    net::{SocketAddr, TcpListener},
    process::Stdio,
    time::Duration,
};

use tokio::time::{sleep, timeout};

use super::{Reader, Region, Visit, accepted, apply, both, committed, door_request, identity, writer};
use crate::visit;

fn local_address() -> SocketAddr {
    TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap()
}

#[tokio::test]
async fn region_waiting_for_its_gateway_adopts_a_later_reservation() {
    let site = Visit::new();
    let link = local_address();
    let child = visit(&site.manifest)
        .args(["--region-only", &link.to_string(), "--door-region", "A"])
        .arg("--entity-id-ledger")
        .arg(&site.ledger)
        .arg("--visit-door-store")
        .arg(&site.door)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let mut remote = Region(child);
    // A region-only process reserves after binding its TCP link and before
    // accepting a gateway. Nobody has connected to this link yet.
    timeout(Duration::from_secs(15), async {
        loop {
            assert!(remote.0.try_wait().unwrap().is_none(), "waiting region exited");
            if fs::read(&site.ledger).unwrap().ends_with(b"\n1032\n") {
                break;
            }
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("A has durably reserved IDs 1001 through 1032");
    assert!(!site.door.exists());

    let (_b, _, mut b_reader) = site.region("B").await;
    let id = b_reader.door("B", 1, 0, false).await;
    assert!((1033..=1064).contains(&id), "door {id} must be in B's later reservation");
    let early = site.transfer("B", "A", 1).output().unwrap();
    assert!(!early.status.success());
    assert!(String::from_utf8_lossy(&early.stderr).contains("not ready"));

    let address = local_address();
    let gateway = visit(&site.manifest)
        .args(["--region-at", &link.to_string(), "--listen", &address.to_string(), "--trust-dev-issuer"])
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let mut gateway = Region(gateway);
    let url = format!("ws://{address}");
    let mut a_reader = Reader::connect(&mut gateway, &url, &site.manifest).await;
    assert_eq!(a_reader.door("B", 1, 0, false).await, id);

    committed(&site.transfer("B", "A", 1).output().unwrap(), 2);
    both((&mut a_reader, &mut b_reader), "A", 2, 0, false, id).await;
    let mut player = writer(&url, &identity("late-gateway-player")).await;
    let opened = accepted(apply(&mut player, door_request(id, 1, 0, true, Some(2))).await);
    assert_eq!(opened.revision, 1);
    both((&mut a_reader, &mut b_reader), "A", 2, 1, true, id).await;
    println!(
        "A reserved through 1032 before linking; both SDK replicas saw B's door {id} and its edit on A at epoch 2"
    );
}
