// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::{
    collections::BTreeSet,
    fs::{self, OpenOptions},
    io::Write,
    net::{SocketAddr, TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Barrier,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::Duration,
};

use osage_sdk::{
    connect_websocket, hello,
    v0::{Role, Tier, server_message::Message},
};
use osage_server::{Config, entity_ids, link::network, world::EntityIds};

struct Ledger(PathBuf);

impl Ledger {
    fn new(label: &str) -> Self {
        // Several workers can request "source" at the same clock reading.
        // Reserve the directory, leaving the ledger itself absent.
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let root = std::env::temp_dir();
        loop {
            let n = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir = root.join(format!("osage-entity-ids-{label}-{}-{n}", std::process::id()));
            match fs::create_dir(&dir) {
                Ok(()) => return Self(dir.join("data")),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => panic!("cannot reserve {}: {error}", dir.display()),
            }
        }
    }

    fn open(&self) -> std::io::Result<EntityIds> {
        entity_ids::allocator(self.0.clone(), "q16".to_owned())
    }
}

impl Drop for Ledger {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
        let _ = fs::remove_dir(self.0.parent().unwrap());
    }
}

#[test]
fn parallel_descriptors_have_independent_contents_and_lifetimes() {
    let gate = Barrier::new(4);
    let descriptors = thread::scope(|scope| {
        let workers: Vec<_> = (0..4)
            .map(|worker| {
                let gate = &gate;
                scope.spawn(move || {
                    gate.wait();
                    (0..16)
                        .map(|i| {
                            let data = serde_json::json!([worker, i]);
                            (descriptor(&data), data)
                        })
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        workers.into_iter().flat_map(|w| w.join().unwrap()).collect::<Vec<_>>()
    });
    let paths: BTreeSet<_> = descriptors.iter().map(|(file, _)| file.0.clone()).collect();
    assert_eq!(paths.len(), 64);
    for (file, data) in descriptors {
        assert_eq!(fs::read(&file.0).unwrap(), serde_json::to_vec(&data).unwrap());
    }
    assert!(paths.iter().all(|p| !p.parent().unwrap().exists()));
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

fn serve_ledger(file: &Ledger, address: &str) -> (Process, serde_json::Value) {
    use std::io::{BufRead, BufReader};
    let mut process = Process(
        Command::new(env!("CARGO_BIN_EXE_osage-server"))
            .args(["--world", "q16", "--serve-entity-id-ledger"])
            .arg(&file.0)
            .arg(address)
            .env("RUST_LOG", "error")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut stdout = BufReader::new(process.0.stdout.take().unwrap());
    let mut line = String::new();
    stdout.read_line(&mut line).unwrap();
    let source = serde_json::from_str(line.strip_prefix("entity ID source ").expect("service ready")).unwrap();
    (process, source)
}

fn descriptor(source: &serde_json::Value) -> Ledger {
    let path = Ledger::new("source");
    fs::write(&path.0, serde_json::to_vec(source).unwrap()).unwrap();
    path
}

fn remote(source: &Ledger) -> std::io::Result<EntityIds> {
    entity_ids::service::allocator(&source.0, "q16")
}

#[test]
fn remote_workers_refill_disjoint_blocks_and_burn_an_abandoned_reply() {
    use std::io::Read;
    let file = Ledger::new("authority");
    entity_ids::initialize(&file.0, "q16", 100, 3.try_into().unwrap()).unwrap();
    let (_server, source) = serve_ledger(&file, "127.0.0.1:0");
    let gate = Barrier::new(4);
    let streams = thread::scope(|scope| {
        let workers: Vec<_> = (0..4)
            .map(|_| {
                scope.spawn(|| {
                    let client = descriptor(&source);
                    gate.wait();
                    let mut ids = remote(&client).unwrap();
                    (0..10).map(|_| ids.try_next_id().unwrap().0).collect::<Vec<_>>()
                })
            })
            .collect();
        workers.into_iter().map(|w| w.join().unwrap()).collect::<Vec<_>>()
    });
    assert!(streams.iter().all(|s| s.windows(2).all(|p| p[0] < p[1])));
    let all: BTreeSet<_> = streams.into_iter().flatten().collect();
    assert_eq!(all.len(), 40);
    assert_eq!(all.first(), Some(&101));
    let before = fs::read_to_string(&file.0).unwrap();
    assert_eq!(before.lines().count(), 18); // Header, namespace and sixteen blocks.
    assert_eq!(before.lines().last(), Some("148"));

    // Consume only one byte of the reply, proving that the server reached its send.
    let mut socket = TcpStream::connect(source["address"].as_str().unwrap()).unwrap();
    socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
    let bytes =
        serde_json::to_vec(&serde_json::json!({"source":source,"operation":"Reserve","nonce":vec![0u8;16]})).unwrap();
    socket.write_all(&(bytes.len() as u32).to_be_bytes()).unwrap();
    socket.write_all(&bytes).unwrap();
    socket.read_exact(&mut [0]).unwrap();
    drop(socket);
    assert_eq!(remote(&descriptor(&source)).unwrap().next_id().0, 152);
    assert_eq!(file.open().unwrap().next_id().0, 155);
}

#[test]
fn remote_outage_restart_namespace_and_validation_are_fail_closed() {
    let file = Ledger::new("restart");
    entity_ids::initialize(&file.0, "q16", 500, 2.try_into().unwrap()).unwrap();
    let (server, source) = serve_ledger(&file, "127.0.0.1:0");
    let client = descriptor(&source);
    let addr = source["address"].as_str().unwrap();
    let mut a = remote(&client).unwrap();
    let mut b = remote(&client).unwrap();
    let (ns, previous) = a.recovery_namespace().unwrap();
    assert_eq!(previous, 500);
    assert_eq!(a.next_id().0, 501);
    assert_eq!(b.next_id().0, 503);
    assert!(a.validate_shared_id(ns, 501).is_err());
    assert!(a.validate_shared_id(ns, 500).is_err());
    assert!(a.validate_shared_id(ns, 505).is_err());
    a.validate_shared_id(ns, 503).unwrap();
    assert!(entity_ids::service::allocator(&client.0, "other").is_err());
    assert!(client.open().is_err());
    drop(server);
    assert_eq!(a.next_id().0, 502);
    assert!(a.try_next_id().is_err());
    assert!(a.validate_shared_id(ns, 503).is_err());
    let other = Ledger::new("wrong-authority");
    entity_ids::initialize(&other.0, "q16", 600, 2.try_into().unwrap()).unwrap();
    let (substitute, different) = serve_ledger(&other, addr);
    assert_ne!(source["namespace"], different["namespace"]);
    assert!(a.try_next_id().is_err());
    assert!(remote(&client).is_err());
    assert_eq!(fs::read_to_string(&other.0).unwrap().lines().count(), 2);
    drop(substitute);
    let (_restarted, same) = serve_ledger(&file, addr);
    assert_eq!(same, source);
    assert_eq!(a.try_next_id().unwrap().0, 505);
    a.validate_shared_id(ns, 503).unwrap();
    assert_eq!(remote(&client).unwrap().next_id().0, 507);
}

#[test]
fn remote_short_final_block_remains_valid_after_service_restart() {
    let file = Ledger::new("remote-limit");
    entity_ids::initialize(&file.0, "q16", u64::MAX - 3, 2.try_into().unwrap()).unwrap();
    let (server, source) = serve_ledger(&file, "127.0.0.1:0");
    let client = descriptor(&source);
    let a = remote(&client).unwrap();
    let (ns, _) = a.recovery_namespace().unwrap();
    let mut b = remote(&client).unwrap();
    assert_eq!(b.try_next_id().unwrap().0, u64::MAX);
    assert!(b.try_next_id().is_err());
    drop(server);
    let (_restarted, same) = serve_ledger(&file, source["address"].as_str().unwrap());
    assert_eq!(same, source);
    assert!(remote(&client).is_err());
    a.validate_shared_id(ns, u64::MAX).unwrap();
}

#[test]
fn remote_client_rejects_stale_response_and_off_host_source() {
    use std::io::Read;
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut source = serde_json::json!({
        "version":1,"world":"q16","namespace":vec![1u8;16],"address":listener.local_addr().unwrap()
    });
    let client = descriptor(&source);
    let peer = thread::spawn(move || {
        let (mut socket, _) = listener.accept().unwrap();
        socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut header = [0; 4];
        socket.read_exact(&mut header).unwrap();
        let mut data = vec![0; u32::from_be_bytes(header) as usize];
        socket.read_exact(&mut data).unwrap();
        let mut request: serde_json::Value = serde_json::from_slice(&data).unwrap();
        let first = request["nonce"][0].as_u64().unwrap();
        request["nonce"][0] = serde_json::json!(first ^ 1);
        let reply = serde_json::to_vec(&serde_json::json!([request,{"Reserved":{"first":1,"through":5}}])).unwrap();
        socket.write_all(&(reply.len() as u32).to_be_bytes()).unwrap();
        socket.write_all(&reply).unwrap();
    });
    assert!(remote(&client).is_err());
    peer.join().unwrap();
    source["address"] = serde_json::json!("0.0.0.0:7855");
    assert_eq!(remote(&descriptor(&source)).err().unwrap().kind(), std::io::ErrorKind::InvalidData);
}

fn prefetch(path: &Ledger) -> EntityIds {
    entity_ids::service::prefetching_allocator(&path.0, "q16").unwrap()
}

fn ceiling(file: &Ledger) -> u64 {
    fs::read_to_string(&file.0).unwrap().lines().last().unwrap().parse().unwrap()
}

#[test]
fn ready_grant_crosses_five_rollovers_while_the_ledger_is_locked() {
    use std::{sync::mpsc, time::Instant};

    for ahead in [false, true] {
        let file = Ledger::new("stall");
        entity_ids::initialize(&file.0, "q16", 0, 8.try_into().unwrap()).unwrap();
        let (_server, source) = serve_ledger(&file, "127.0.0.1:0");
        let client = descriptor(&source);
        let mut ids = if ahead { prefetch(&client) } else { remote(&client).unwrap() };
        let (ns, previous) = ids.recovery_namespace().unwrap();
        assert_eq!(previous, 0);
        let mut timings = Vec::new();
        let mut issued = 0;
        for last in [8, 16, 24, 32, 40] {
            while issued < last - 2 {
                issued += 1;
                assert_eq!(ids.next_id().0, issued);
            }
            assert_eq!(ceiling(&file), last, "no early reservation during the prefix");
            assert!(ids.validate_shared_id(ns, last).is_err(), "unexposed suffix is already local");
            assert_eq!(ids.next_id().0, last - 1);
            // Validation is queued behind any preparation. The next ID is either
            // unreserved or already ours, never available as another region's ID.
            assert!(ids.validate_shared_id(ns, last + 1).is_err());
            assert_eq!(ceiling(&file), if ahead { last + 8 } else { last });
            assert_eq!(ids.next_id().0, last);
            let lock = OpenOptions::new().read(true).write(true).open(&file.0).unwrap();
            lock.lock().unwrap();
            thread::scope(|scope| {
                let (send, receive) = mpsc::sync_channel(1);
                let ids = &mut ids;
                let crossing = scope.spawn(move || {
                    let start = Instant::now();
                    let id = ids.next_id().0;
                    send.send(()).unwrap();
                    (id, start.elapsed())
                });
                let crossed_while_locked = receive.recv_timeout(Duration::from_millis(120)).is_ok();
                drop(lock);
                let (id, elapsed) = crossing.join().unwrap();
                assert_eq!(id, last + 1);
                assert_eq!(crossed_while_locked, ahead);
                timings.push(elapsed);
            });
            issued = last + 1;
        }
        assert_eq!(ceiling(&file), 48);
        println!("lookahead={ahead} rollover={timings:?} issued={issued} reserved=48");
    }
}

#[test]
fn prepared_grants_exclude_local_ids_without_hiding_an_interleaved_worker() {
    let file = Ledger::new("interleaved");
    entity_ids::initialize(&file.0, "q16", 100, 8.try_into().unwrap()).unwrap();
    let (_server, source) = serve_ledger(&file, "127.0.0.1:0");
    let client = descriptor(&source);
    let mut a = prefetch(&client);
    let mut b = remote(&client).unwrap();
    let (ns, _) = a.recovery_namespace().unwrap();
    assert_eq!(b.next_id().0, 109);
    for id in 101..=107 {
        assert_eq!(a.next_id().0, id);
    }
    a.validate_shared_id(ns, 109).unwrap();
    assert_eq!(ceiling(&file), 124);
    for local in [101, 108, 117, 124] {
        assert!(a.validate_shared_id(ns, local).is_err());
    }
    assert_eq!(a.next_id().0, 108);
    assert_eq!(a.next_id().0, 117);
    a.validate_shared_id(ns, 109).unwrap();
    assert!(a.validate_shared_id(ns, 108).is_err());
    assert!(a.validate_shared_id(ns, 124).is_err());
    for id in 118..=123 {
        assert_eq!(a.next_id().0, id);
    }
    a.validate_shared_id(ns, 109).unwrap();
    assert_eq!(ceiling(&file), 132);
    drop(a);
    let mut restarted = prefetch(&client);
    assert_eq!(restarted.recovery_namespace(), Some((ns, 132)));
    assert_eq!(restarted.next_id().0, 133);
}

#[test]
fn preparation_failure_preserves_the_tail_and_retries_only_on_demand() {
    let file = Ledger::new("tail");
    entity_ids::initialize(&file.0, "q16", u64::MAX - 11, 8.try_into().unwrap()).unwrap();
    let (server, source) = serve_ledger(&file, "127.0.0.1:0");
    let client = descriptor(&source);
    let mut ids = prefetch(&client);
    drop(server);
    for offset in (3..=10).rev() {
        assert_eq!(ids.try_next_id().unwrap().0, u64::MAX - offset);
    }
    assert!(ids.try_next_id().is_err());
    let (_server, same) = serve_ledger(&file, source["address"].as_str().unwrap());
    assert_eq!(same, source);
    for offset in (0..=2).rev() {
        assert_eq!(ids.try_next_id().unwrap().0, u64::MAX - offset);
    }
    assert!(ids.try_next_id().is_err());
    assert_eq!(ceiling(&file), u64::MAX);
}
