// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::{
    collections::BTreeSet,
    fs::{self, OpenOptions},
    io::Write,
    net::{SocketAddr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Barrier},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use osage_sdk::{
    connect_websocket, hello,
    v0::{Role, Tier, server_message::Message},
};
use osage_server::{Config, entity_ids, link::network, world::EntityIds};

struct Ledger(PathBuf);

impl Ledger {
    fn new(label: &str) -> Self {
        let ns = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        Self(std::env::temp_dir().join(format!("osage-entity-ids-{label}-{}-{ns}", std::process::id())))
    }

    fn open(&self) -> std::io::Result<EntityIds> {
        entity_ids::allocator(self.0.clone(), "q16".to_owned())
    }
}

impl Drop for Ledger {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[test]
fn independent_allocators_refill_disjoint_blocks_concurrently() {
    let file = Ledger::new("parallel");
    entity_ids::initialize(&file.0, "q16", 100, 3.try_into().unwrap()).unwrap();
    let barrier = Arc::new(Barrier::new(4));
    let streams = thread::scope(|scope| {
        let mut workers = Vec::new();
        for _ in 0..4 {
            let file = &file;
            let barrier = barrier.clone();
            workers.push(scope.spawn(move || {
                barrier.wait();
                let mut ids = file.open().unwrap();
                (0..10).map(|_| ids.try_next_id().unwrap().0).collect::<Vec<_>>()
            }));
        }
        workers.into_iter().map(|w| w.join().unwrap()).collect::<Vec<_>>()
    });
    assert!(streams.iter().all(|s| s.windows(2).all(|p| p[0] < p[1])));
    let all: BTreeSet<_> = streams.into_iter().flatten().collect();
    assert_eq!(all.len(), 40);
    assert_eq!(all.first(), Some(&101));
    // Each instance reserved four complete blocks of three and used ten IDs.
    assert_eq!(file.open().unwrap().next_id().0, 149);
}

#[test]
fn final_short_block_and_damaged_ledger_fail_closed() {
    let file = Ledger::new("last");
    assert!(file.open().is_err());
    entity_ids::initialize(&file.0, "q16", u64::MAX - 3, 2.try_into().unwrap()).unwrap();
    assert!(entity_ids::initialize(&file.0, "q16", 0, 2.try_into().unwrap()).is_err());
    assert!(entity_ids::allocator(file.0.clone(), "elsewhere".into()).is_err());
    let mut a = file.open().unwrap();
    assert_eq!(a.next_id().0, u64::MAX - 2);
    let mut b = file.open().unwrap();
    assert_eq!(b.next_id().0, u64::MAX);
    assert!(b.try_next_id().is_err());
    assert_eq!(a.next_id().0, u64::MAX - 1);
    assert!(a.try_next_id().is_err());
    assert!(file.open().is_err());

    let torn = Ledger::new("torn");
    entity_ids::initialize(&torn.0, "q16", 9, 2.try_into().unwrap()).unwrap();
    let mut ids = torn.open().unwrap();
    assert_eq!(ids.next_id().0, 10);
    OpenOptions::new().append(true).open(&torn.0).unwrap().write_all(b"13").unwrap();
    assert_eq!(ids.next_id().0, 11);
    assert!(ids.try_next_id().is_err());
    assert!(torn.open().is_err());
}

#[test]
fn an_old_ledger_keeps_its_history_and_one_identity_across_refills() {
    let ledger = Ledger::new("legacy");
    fs::write(&ledger.0, "[\"osage-entity-ids/1\",\"q16\",100,2]\n102\n104\n").unwrap();
    let mut first = ledger.open().unwrap();
    let (namespace, through) = first.recovery_namespace().unwrap();
    assert_eq!(through, 104);
    for expected in 105..=107 {
        assert_eq!(first.next_id().0, expected);
    }
    assert_eq!(first.recovery_namespace(), Some((namespace, 104)));
    assert_eq!(ledger.open().unwrap().recovery_namespace(), Some((namespace, 108)));
    let records = fs::read_to_string(&ledger.0).unwrap();
    assert_eq!(records.lines().filter(|s| s.starts_with("namespace ")).count(), 1);
    // Replacing the file with a separately initialized ledger of the same world
    // must not let a live allocator refill from another namespace.
    let other = Ledger::new("replacement");
    entity_ids::initialize(&other.0, "q16", 1000, 2.try_into().unwrap()).unwrap();
    other.open().unwrap();
    fs::copy(&other.0, &ledger.0).unwrap();
    assert_eq!(first.next_id().0, 108);
    assert!(first.try_next_id().is_err());
}

#[test]
fn live_regions_validate_other_reservations_without_spending_ids() {
    let file = Ledger::new("adoption");
    entity_ids::initialize(&file.0, "q16", 100, 2.try_into().unwrap()).unwrap();
    let mut first = file.open().unwrap();
    let (ns, _) = first.recovery_namespace().unwrap();
    let mut second = file.open().unwrap();
    let remote = second.next_id().0;
    let before = fs::read(&file.0).unwrap();
    first.validate_shared_id(ns, remote).unwrap();
    let mut wrong_namespace = ns;
    wrong_namespace[0] ^= 1;
    assert!(first.validate_shared_id(wrong_namespace, remote).is_err());
    for invalid in [0, 100, 101, 102, 105] {
        assert!(first.validate_shared_id(ns, invalid).is_err());
    }
    assert_eq!(fs::read(&file.0).unwrap(), before);
    assert_eq!(first.next_id().0, 101);
    assert_eq!(first.next_id().0, 102);
    assert_eq!(first.next_id().0, 105);
    // Keep rejecting the entire local reservation history after it leaves the hot block.
    for local in [101, 102, 105, 106] {
        assert!(first.validate_shared_id(ns, local).is_err());
        second.validate_shared_id(ns, local).unwrap();
    }
    first.validate_shared_id(ns, remote).unwrap();
    assert!(EntityIds::default().validate_shared_id(ns, remote).is_err());
    OpenOptions::new().append(true).open(&file.0).unwrap().write_all(b"108").unwrap();
    assert!(first.validate_shared_id(ns, remote).is_err());
    // A valid earlier prefix can still contain the requested ID and lose the
    // latest local reservation. Fail closed on that detectable rollback.
    fs::write(&file.0, before).unwrap();
    assert!(first.validate_shared_id(ns, remote).is_err());
}

#[test]
fn validating_a_remote_final_id_succeeds_after_ledger_exhaustion() {
    let file = Ledger::new("final-adoption");
    entity_ids::initialize(&file.0, "q16", u64::MAX - 3, 2.try_into().unwrap()).unwrap();
    let first = file.open().unwrap();
    let mut last = file.open().unwrap();
    let (ns, _) = first.recovery_namespace().unwrap();
    assert_eq!(last.next_id().0, u64::MAX);
    assert!(last.try_next_id().is_err());
    first.validate_shared_id(ns, u64::MAX).unwrap();
    last.validate_shared_id(ns, u64::MAX - 1).unwrap();
}

#[test]
fn a_byte_identical_replacement_cannot_extend_a_live_allocator() {
    let file = Ledger::new("original");
    let clone = Ledger::new("clone");
    entity_ids::initialize(&file.0, "q16", 0, 1.try_into().unwrap()).unwrap();
    let mut first = file.open().unwrap();
    let other = file.open().unwrap();
    let (ns, _) = other.recovery_namespace().unwrap();
    assert_eq!(first.next_id().0, 1);
    first.validate_shared_id(ns, 2).unwrap();
    fs::copy(&file.0, &clone.0).unwrap();
    fs::rename(&clone.0, &file.0).unwrap();
    assert!(first.validate_shared_id(ns, 2).is_err());
    assert!(first.try_next_id().is_err());
}

struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn start(path: &Path, mode: &str) -> (Process, SocketAddr) {
    let addr = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let proc = Command::new(env!("CARGO_BIN_EXE_osage-server"))
        .args(["--world", "q16", "--webtransport", "off", "--entity-id-ledger"])
        .arg(path)
        .arg(mode)
        .arg(addr.to_string())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    (Process(proc), addr)
}

async fn entities(url: &str) -> BTreeSet<u64> {
    tokio::time::timeout(Duration::from_secs(15), async {
        let session = loop {
            match connect_websocket(url, hello("range-test", "1", Role::Player, Tier::T0Headless)).await {
                Ok(s) => break s,
                Err(_) => tokio::time::sleep(Duration::from_millis(20)).await,
            }
        };
        let (_, _sender, mut rx) = session.split();
        let mut seen = BTreeSet::new();
        while seen.len() < 2 {
            if let Some(Message::EntityEnter(e)) = rx.next_message().await.unwrap().unwrap().message {
                seen.insert(e.entity);
            }
        }
        seen
    })
    .await
    .expect("two replicated entities through the public gateway")
}

#[tokio::test]
async fn two_region_processes_and_a_restart_publish_distinct_ids() {
    let file = Ledger::new("live");
    let init = Command::new(env!("CARGO_BIN_EXE_osage-server"))
        .args(["--world", "q16", "--create-entity-id-ledger"])
        .arg(&file.0)
        .args(["1000", "4"])
        .status()
        .unwrap();
    assert!(init.success());

    let (first, a) = start(&file.0, "--listen");
    assert_eq!(entities(&format!("ws://{a}")).await, BTreeSet::from([1001, 1002]));
    let (_second, b) = start(&file.0, "--region-only");
    let stream = tokio::time::timeout(Duration::from_secs(15), async {
        loop {
            if let Ok(s) = TcpStream::connect(b) {
                break s;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let _gateway = osage_server::spawn_gateway(
        listener,
        Config { world_name: "q16".into(), ..Config::default() },
        network::gateway_end(stream).unwrap(),
    )
    .unwrap();
    assert_eq!(entities(&url).await, BTreeSet::from([1005, 1006]));

    // Force-kill the first process with two unused IDs in its durable block.
    drop(first);
    let (_restarted, c) = start(&file.0, "--listen");
    assert_eq!(entities(&format!("ws://{c}")).await, BTreeSet::from([1009, 1010]));
}
