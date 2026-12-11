// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{
    collections::BTreeMap,
    fs::{self, File, TryLockError},
    io,
    process::Command,
    time::Duration,
};

use osage_sdk::v0::client_message;
use prost::Message;
use tokio::time::{sleep, timeout};

use super::{Visit, accepted, apply, both, committed, door_request, identity, refused, writer};
use crate::{Region, reply};

struct Stopped(u32);

impl Drop for Stopped {
    fn drop(&mut self) {
        let _ = Command::new("kill").args(["-CONT", &self.0.to_string()]).status();
    }
}

async fn stop_outside_transaction(process: &Region, visit: &Visit) -> Stopped {
    let mut path = visit.door.as_os_str().to_owned();
    path.push(".transaction.lock");
    let journal = File::options().read(true).write(true).open(path).unwrap();
    timeout(Duration::from_secs(4), async {
        loop {
            match journal.try_lock() {
                Ok(()) => break,
                Err(TryLockError::WouldBlock) => sleep(Duration::from_millis(5)).await,
                Err(TryLockError::Error(error)) => panic!("cannot lock the transaction: {error}"),
            }
        }
    })
    .await
    .expect("available shared journal transaction");
    let pid = process.0.id();
    assert!(Command::new("kill").args(["-STOP", &pid.to_string()]).status().unwrap().success());
    let guard = Stopped(pid);
    // Wait for every thread before releasing the transaction lock to the coordinator.
    timeout(Duration::from_secs(4), async {
        loop {
            let threads = fs::read_dir(format!("/proc/{pid}/task")).unwrap();
            let mut stopped = true;
            for thread in threads {
                match fs::read_to_string(thread.unwrap().path().join("status")) {
                    Ok(status) => {
                        stopped &=
                            status.lines().any(|l| l.starts_with("State:") && l.split_whitespace().nth(1) == Some("T"))
                    }
                    Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                    Err(e) => panic!("cannot inspect stopped thread: {e}"),
                }
            }
            if stopped {
                break;
            }
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("all source threads stopped");
    guard
}

// The process hosts one loopback WS endpoint. Its accepted socket for the
// identified SDK connection has a unique peer port, including while stopped.
fn receive_queues(url: &str) -> BTreeMap<String, usize> {
    let port = url.rsplit_once(':').unwrap().1.parse::<u16>().unwrap();
    fs::read_to_string("/proc/net/tcp")
        .unwrap()
        .lines()
        .skip(1)
        .filter_map(|line| {
            let mut fields = line.split_whitespace().skip(1);
            let local = fields.next()?;
            let peer = fields.next()?;
            let state = fields.next()?;
            let (_, rx) = fields.next()?.split_once(':')?;
            let (_, local_port) = local.split_once(':')?;
            (state == "01" && u16::from_str_radix(local_port, 16) == Ok(port))
                .then(|| (peer.to_owned(), usize::from_str_radix(rx, 16).unwrap()))
        })
        .collect()
}

#[tokio::test]
async fn already_sent_sdk_packet_is_fenced_when_source_resumes() {
    let visit = Visit::new();
    let (a, a_url, mut a_reader) = visit.region("A").await;
    let id = a_reader.door("A", 1, 0, false).await;
    let (_b, b_url, mut b_reader) = visit.region("B").await;
    assert_eq!(b_reader.door("A", 1, 0, false).await, id);
    let credential = identity("in-flight-writer");
    let before = receive_queues(&a_url);
    let mut sender = writer(&a_url, &credential).await;
    let mut dest = writer(&b_url, &credential).await;
    let new_peers: Vec<_> = receive_queues(&a_url).into_keys().filter(|peer| !before.contains_key(peer)).collect();
    let [peer] = new_peers.as_slice() else { panic!("expected the new SDK peer: {new_peers:?}") };

    let paused = stop_outside_transaction(&a, &visit).await;
    let prior = receive_queues(&a_url)[peer];
    let intent = door_request(id, 1, 0, true, Some(1));
    let payload_bytes = intent.encoded_len();
    sender.send(client_message::Message::ActionRequest(intent)).await.unwrap();
    let queued = timeout(Duration::from_secs(4), async {
        loop {
            let bytes = receive_queues(&a_url)[peer] - prior;
            if bytes >= payload_bytes {
                break bytes;
            }
            sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("framed SDK action present in the stopped source's TCP receive queue");

    let mut command = visit.transfer("A", "B", 1).spawn().unwrap();
    let transferred = timeout(Duration::from_secs(5), async {
        while command.try_wait().unwrap().is_none() {
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await;
    if transferred.is_err() {
        let _ = command.kill();
        let _ = command.wait();
        panic!("coordinator failed to progress with the source stopped outside its transaction");
    }
    committed(&command.wait_with_output().unwrap(), 2);
    drop(paused);
    refused(reply(&mut sender, 1).await);
    both((&mut a_reader, &mut b_reader), "B", 2, 0, false, id).await;
    let committed = accepted(apply(&mut dest, door_request(id, 1, 0, true, Some(2))).await);
    assert_eq!((committed.open, committed.revision), (true, 1));
    both((&mut a_reader, &mut b_reader), "B", 2, 1, true, id).await;
    println!(
        "{queued} bytes queued on source TCP peer {peer} before transfer. Resumed A rejected the stale write; both readers saw B@2 revision 1 on door {id}."
    );
}
