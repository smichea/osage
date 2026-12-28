// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Single-writer storage replay only. No live journal reader accepts this format.
use super::*;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    os::unix::{
        fs::{FileExt, MetadataExt},
        net::UnixDatagram,
    },
    time::{Duration, Instant},
};

const SIZE: usize = 8192;
const END: usize = SIZE - 32;
// Two ticks of batch + checkpoint receipts, regardless of the queue depth.
const RECEIPT_LIMIT: usize = 4;

fn frame(generation: u64, record: &Record) -> Vec<u8> {
    let mut bytes = vec![0; 12];
    bytes[..8].copy_from_slice(&generation.to_le_bytes());
    serde_json::to_writer(&mut bytes, record).unwrap();
    assert!(bytes.len() <= END);
    let len = bytes.len() as u32;
    bytes[8..12].copy_from_slice(&len.to_le_bytes());
    bytes.resize(END, 0);
    bytes.extend_from_slice(&Sha256::digest(&bytes));
    bytes
}

fn decode(index: usize, bytes: &[u8]) -> Option<(u64, &[u8])> {
    if bytes.len() != SIZE || Sha256::digest(&bytes[..END])[..] != bytes[END..] {
        return None;
    }
    let generation = u64::from_le_bytes(bytes[..8].try_into().unwrap());
    let len = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
    if generation == 0 || generation % 2 != index as u64 || !(12..=END).contains(&len) {
        return None;
    }
    Some((generation, &bytes[12..len]))
}

struct Selected {
    generation: u64,
    payload: Vec<u8>,
    digest: [u8; 32],
    file: File,
}

struct Slots {
    paths: [PathBuf; 2],
    files: [File; 2],
}

impl Slots {
    fn new(site: &Site) -> Self {
        Self::in_dir(&site.dir)
    }

    fn in_dir(dir: &Path) -> Self {
        let paths = [dir.join("even"), dir.join("odd")];
        let files = paths.each_ref().map(|path| {
            let f = File::options().create_new(true).write(true).open(path).unwrap();
            f.write_all_at(&[0; SIZE], 0).unwrap();
            f.sync_all().unwrap();
            f
        });
        File::open(dir).unwrap().sync_all().unwrap();
        Self { paths, files }
    }

    fn write(&self, generation: u64, bytes: &[u8]) {
        let f = &self.files[(generation % 2) as usize];
        f.write_all_at(bytes, 0).unwrap();
        f.sync_all().unwrap();
    }

    fn select(&self, validation: &mut Duration) -> io::Result<Option<Selected>> {
        let mut latest: Option<Selected> = None;
        for (index, path) in self.paths.iter().enumerate() {
            let file = File::options().read(true).write(true).open(path)?;
            let mut bytes = vec![0; SIZE];
            if file.metadata()?.len() != SIZE as u64 {
                continue;
            }
            file.read_exact_at(&mut bytes, 0)?;
            let start = Instant::now();
            let decoded = decode(index, &bytes);
            *validation += start.elapsed();
            if let Some((generation, payload)) = decoded
                && latest.as_ref().is_none_or(|old| generation > old.generation)
            {
                latest = Some(Selected {
                    generation,
                    payload: payload.to_vec(),
                    digest: bytes[END..].try_into().unwrap(),
                    file,
                });
            }
        }
        Ok(latest)
    }

    fn recover(&self) -> Option<(u64, Vec<u8>)> {
        let Selected { generation, payload, .. } = self.select(&mut Duration::default()).unwrap()?;
        check_record(&payload);
        Some((generation, payload))
    }
}

fn check_record(payload: &[u8]) {
    let record: Record = serde_json::from_slice(payload).unwrap();
    assert_eq!(serde_json::to_vec(&record).unwrap(), payload);
}

// Capture both durable boundaries of the real folded movement replay.
fn capture(ticks: u64) -> (Site, Vec<Record>) {
    let (site, mut home, _, _) = history::home_at_return(true);
    let mut records = Vec::new();
    for tick in 17..17 + ticks {
        let steps = vec![crate::proto::Stroll { forward: 1., ..Default::default() }; 2];
        let last = (tick - 16) * 2;
        let packet = crate::proto::WalkSteps { first: last - 1, steps };
        site.a
            .update(|r| {
                r.regions.get_mut("A").unwrap().started = tick;
                runtime::seal(r.operation.as_mut().unwrap(), tick, vec![(packet, last)], None)
            })
            .unwrap();
        let batch = read(&site.a.file).unwrap();
        assert_eq!(batch.operation.as_ref().unwrap().batch.as_ref().unwrap().tick, tick);
        records.push(batch);
        runtime::replay_sealed_step(home.world_mut(), &site.a, &site.b, tick, |_| {}).unwrap();
        let checkpoint = read(&site.a.file).unwrap();
        let op = checkpoint.operation.as_ref().unwrap();
        assert!(op.batch.is_none());
        let image = op.confirmed.as_ref().unwrap().decode().unwrap();
        assert_eq!((image.tick, image.applied), (tick, last));
        records.push(checkpoint);
    }
    (site, records)
}

#[test]
fn slot_recovery_after_interrupted_batch_and_checkpoint() {
    let (site, records) = capture(2);
    let slots = Slots::new(&site);
    assert!(slots.recover().is_none());
    for (i, record) in records.iter().enumerate() {
        let generation = i as u64 + 1;
        let next = frame(generation, record);
        let previous = slots.recover();
        let target = &slots.paths[(generation % 2) as usize];
        let old = fs::read(target).unwrap();
        for cut in [1, 8, 12, 127, 512, 2048, 4096, END, SIZE - 1] {
            slots.write(generation, &old);
            slots.write(generation, &next[..cut]);
            let found = slots.recover();
            // The final bytes may already equal the old suffix.
            if old[cut..] == next[cut..] {
                assert_eq!(found, Some((generation, serde_json::to_vec(record).unwrap())));
            } else {
                assert_eq!(found, previous);
            }
        }
        let mut torn = next.clone();
        torn[64] ^= 1;
        slots.write(generation, &torn);
        assert_eq!(slots.recover(), previous);
        slots.write(generation, &next);
        assert_eq!(slots.recover(), Some((generation, serde_json::to_vec(record).unwrap())));
        assert!(decode((generation % 2) as usize, &next[..END]).is_none());
        assert!(decode((generation % 2) as usize ^ 1, &next).is_none());
    }
}

#[test]
#[ignore = "storage comparison, run alone with TMPDIR on the filesystem being measured"]
fn slot_save_cost() {
    let (site, records) = capture(96);
    let slots = Slots::new(&site);
    let atomic = JournalFile::open(site.dir.join("atomic")).unwrap();
    let mut samples: [Vec<_>; 4] = Default::default();
    for (i, record) in records.iter().enumerate() {
        let generation = i as u64 + 1;
        let expected = serde_json::to_vec(record).unwrap();
        // Alternate first writer by tick so each boundary sees both orders.
        for offset in 0..2 {
            let mode = (i / 2 + offset) % 2;
            let start = Instant::now();
            if mode == 0 {
                atomic.save(record).unwrap();
            } else {
                slots.write(generation, &frame(generation, record));
            }
            samples[mode * 2 + i % 2].push(start.elapsed());
        }
        assert_eq!(fs::read(atomic.path()).unwrap(), expected);
        assert_eq!(slots.recover(), Some((generation, expected)));
    }
    for (name, sample) in
        ["atomic_batch", "atomic_checkpoint", "slot_batch", "slot_checkpoint"].into_iter().zip(&mut samples)
    {
        report(name, sample);
        println!("{name} total_us={}", sample.iter().sum::<std::time::Duration>().as_micros());
    }
}

#[derive(Debug)]
struct Reader {
    examined: usize,
    acquired: Instant,
    loaded: Instant,
    validation: Duration,
    checked: Instant,
    synced: Instant,
}

// The fixture supervisor owns the queue and assigns a fresh term for
// each writer. A term never comes from the potentially stale data file.
struct Channel {
    socket: UnixDatagram,
    term: u64,
    recovering: std::cell::Cell<bool>,
}

impl Channel {
    fn new(socket: UnixDatagram, term: u64) -> Self {
        socket.set_nonblocking(true).unwrap();
        Self { socket, term, recovering: std::cell::Cell::new(false) }
    }

    fn pair() -> (Self, Self) {
        let (tx, rx) = UnixDatagram::pair().unwrap();
        (Self::new(tx, 1), Self::new(rx, 1))
    }

    fn replace_writer(&mut self, journal: &JournalFile) -> io::Result<()> {
        let guard = journal.try_transaction()?;
        self.term = self.term.checked_add(1).ok_or_else(|| invalid("writer term exhausted"))?;
        self.recovering.set(true);
        guard.unlock()
    }

    fn receipt(
        &self,
        guard: &crate::journal::JournalGuard,
        file: &File,
        generation: u64,
        digest: &[u8],
    ) -> io::Result<[u8; 80]> {
        let journal = guard.metadata()?;
        let slot = file.metadata()?;
        let mut bytes = [0; 80];
        for (field, word) in bytes[..48].as_chunks_mut::<8>().0.iter_mut().zip([
            journal.dev(),
            journal.ino(),
            slot.dev(),
            slot.ino(),
            generation,
            self.term,
        ]) {
            field.copy_from_slice(&word.to_le_bytes());
        }
        bytes[48..].copy_from_slice(digest);
        Ok(bytes)
    }
}

fn sync_and_publish(
    guard: &crate::journal::JournalGuard,
    file: &File,
    bytes: &[u8],
    sender: &Channel,
    sync: impl FnOnce(&File) -> io::Result<()>,
) -> io::Result<bool> {
    sync(file)?;
    let generation = u64::from_le_bytes(bytes[..8].try_into().unwrap());
    let hint = sender.receipt(guard, file, generation, &bytes[END..])?;
    // A missing hint only costs another sync. Never wait for a reader under the lock.
    Ok(matches!(sender.socket.send(&hint), Ok(80)))
}

fn acknowledge(
    slots: &Slots,
    journal: &JournalFile,
    sync: impl FnOnce(&File) -> io::Result<()>,
    deliver: impl FnOnce(u64, &[u8]),
) -> io::Result<Reader> {
    acknowledge_with(slots, journal, None, sync, deliver)
}

fn acknowledge_with(
    slots: &Slots,
    journal: &JournalFile,
    receiver: Option<&Channel>,
    sync: impl FnOnce(&File) -> io::Result<()>,
    deliver: impl FnOnce(u64, &[u8]),
) -> io::Result<Reader> {
    let guard = journal.try_read_transaction()?;
    let acquired = Instant::now();
    let mut validation = Duration::ZERO;
    let Selected { generation, payload, file, digest } =
        slots.select(&mut validation)?.ok_or_else(|| invalid("no complete generation"))?;
    let loaded = Instant::now();
    check_record(&payload);
    let checked = Instant::now();
    // One extra byte detects a valid prefix followed by trailing data.
    let mut hint = [0; 81];
    let mut matched = false;
    let mut examined = 0;
    if let Some(rx) = receiver.filter(|rx| !rx.recovering.get()) {
        let expected = rx.receipt(&guard, &file, generation, &digest)?;
        for _ in 0..RECEIPT_LIMIT {
            let Ok(size) = rx.socket.recv(&mut hint) else { break };
            examined += 1;
            if size == expected.len() && hint[..size] == expected {
                matched = true;
                break;
            }
        }
    }
    if !matched {
        sync(&file)?;
        if let Some(rx) = receiver {
            rx.recovering.set(false);
        }
    }
    let synced = Instant::now();
    deliver(generation, &payload);
    // A concurrent test can fork while this descriptor is open. Release
    // the lock at delivery even if a child still holds a copy until exec.
    guard.unlock()?;
    Ok(Reader { examined, acquired, loaded, validation, checked, synced })
}

#[test]
fn slot_receipt_requires_sync_and_exact_identity() {
    let (site, records) = capture(1);
    let slots = Slots::new(&site);
    let journal = JournalFile::shared(site.dir.join("replay")).unwrap();
    let (tx, rx) = Channel::pair();
    let guard = journal.transaction().unwrap();
    let bytes = frame(1, &records[0]);
    let file = &slots.files[1];
    file.write_all_at(&bytes, 0).unwrap();
    assert!(sync_and_publish(&guard, file, &bytes, &tx, |_| Err(io::Error::other("sync failed"))).is_err());
    assert_eq!(rx.socket.recv(&mut [0; 81]).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    sync_and_publish(&guard, file, &bytes, &tx, File::sync_all).unwrap();
    let valid = tx.receipt(&guard, file, 1, &bytes[END..]).unwrap();
    guard.unlock().unwrap();
    let check = |expected_sync| {
        let mut synced = false;
        let mut delivered = false;
        acknowledge_with(
            &slots,
            &journal,
            Some(&rx),
            |f| {
                synced = true;
                f.sync_all()
            },
            |g, payload| {
                assert_eq!(journal.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
                assert_eq!(g, 1);
                assert_eq!(payload, &bytes[12..12 + payload.len()]);
                delivered = true;
            },
        )
        .unwrap();
        assert!(delivered);
        assert_eq!(synced, expected_sync);
    };
    check(false);
    check(true); // consumed receipt
    for i in [0, 8, 16, 24, 32, 40, 48, 79] {
        let mut invalid = valid;
        invalid[i] ^= 1;
        tx.socket.send(&invalid).unwrap();
        check(true);
    }
    tx.socket.send(&valid[..79]).unwrap();
    check(true);
    tx.socket.send(&[valid.as_slice(), &[0]].concat()).unwrap();
    check(true);
    tx.socket.send(&valid).unwrap();
    let guard = journal.transaction().unwrap();
    slots.write(2, &frame(2, &records[1]));
    guard.unlock().unwrap();
    let failed = acknowledge_with(
        &slots,
        &journal,
        Some(&rx),
        |_| Err(io::Error::other("sync failed")),
        |_, _| panic!("stale receipt acknowledged"),
    );
    assert_eq!(failed.unwrap_err().kind(), io::ErrorKind::Other);
}

#[test]
fn slot_receipt_backlog_is_bounded() {
    let (site, records) = capture(7);
    let slots = Slots::new(&site);
    let journal = JournalFile::shared(site.dir.join("replay")).unwrap();
    let (tx, rx) = Channel::pair();

    let publish = |g: u64| {
        let guard = journal.transaction().unwrap();
        let file = &slots.files[(g % 2) as usize];
        let bytes = frame(g, &records[g as usize - 1]);
        file.write_all_at(&bytes, 0).unwrap();
        let sent = sync_and_publish(&guard, file, &bytes, &tx, File::sync_all).unwrap();
        guard.unlock().unwrap();
        sent
    };
    let read_latest = |expected: u64, fallback: bool| {
        let mut delivered = false;
        let mut synced = false;
        let reader = acknowledge_with(
            &slots,
            &journal,
            Some(&rx),
            |f| {
                assert_eq!(journal.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
                synced = true;
                f.sync_all()
            },
            |generation, payload| {
                assert_eq!(generation, expected);
                assert_eq!(payload, serde_json::to_vec(&records[generation as usize - 1]).unwrap());
                delivered = true;
            },
        )
        .unwrap();
        assert!(delivered);
        assert_eq!(synced, fallback);
        assert!(reader.examined <= RECEIPT_LIMIT);
        journal.try_transaction().unwrap().unlock().unwrap();
        reader.examined
    };

    // Skip one batch, then an entire tick and a batch. A receipt one
    // position beyond the budget must remain queued until the next read.
    for g in 1..=12 {
        assert!(publish(g));
        match g {
            2 => assert_eq!(read_latest(g, false), 2),
            6 => assert_eq!(read_latest(g, false), RECEIPT_LIMIT),
            11 => assert_eq!(read_latest(g, true), RECEIPT_LIMIT),
            12 => assert_eq!(read_latest(g, false), 2),
            _ => (),
        }
    }

    // Fill the real socket with copies of a formerly valid receipt. No
    // assumption about kernel queue capacity enters the expected result.
    let guard = journal.transaction().unwrap();
    let old = frame(12, &records[11]);
    let stale = tx.receipt(&guard, &slots.files[0], 12, &old[END..]).unwrap();
    guard.unlock().unwrap();
    let mut queued = 0usize;
    loop {
        match tx.socket.send(&stale) {
            Ok(80) => queued += 1,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => break,
            other => panic!("unexpected send result {other:?}"),
        }
        assert!(queued < 65536, "socket did not saturate");
    }
    assert!(queued > RECEIPT_LIMIT);
    assert!(!publish(13), "full socket accepted the new receipt");
    let failed = acknowledge_with(
        &slots,
        &journal,
        Some(&rx),
        |_| Err(io::Error::other("sync failed")),
        |_, _| panic!("delivered after failed recovery sync"),
    );
    assert_eq!(failed.unwrap_err().kind(), io::ErrorKind::Other);
    let mut remaining = queued - RECEIPT_LIMIT;
    while remaining > 0 {
        let drained = read_latest(13, true);
        assert_eq!(drained, remaining.min(RECEIPT_LIMIT));
        remaining -= drained;
    }
    assert_eq!(read_latest(13, true), 0);
    assert!(publish(14));
    assert_eq!(read_latest(14, false), 1);
    println!(
        "receipt_backlog limit={RECEIPT_LIMIT} queued={queued} passes={} resumed=14",
        queued.div_ceil(RECEIPT_LIMIT)
    );
}

// The child owns the exclusive lock. Its stdin stays open until the parent
// interrupts it. EOF also releases the lock if the parent fails an assertion.
fn paused_writer() {
    use std::io::Read;
    let mut input = io::stdin().lock();
    let mut frame = [0; SIZE];
    let mut stage = [0];
    let mut term = [0; 8];
    input.read_exact(&mut term).unwrap();
    input.read_exact(&mut stage).unwrap();
    input.read_exact(&mut frame).unwrap();
    let generation = u64::from_le_bytes(frame[..8].try_into().unwrap());
    let index = (generation % 2) as usize;
    assert!(decode(index, &frame).is_some());
    let journal = JournalFile::shared(std::env::var_os("OSAGE_SLOT_LOCK").unwrap().into()).unwrap();
    let guard = journal.transaction().unwrap();
    let file = File::options().write(true).open(["even", "odd"][index]).unwrap();
    let bytes = if stage[0] == 0 { &frame[..END] } else { &frame[..] };
    file.write_all_at(bytes, 0).unwrap();
    if stage[0] >= 4 {
        let tx = UnixDatagram::unbound().unwrap();
        tx.connect("receipt.sock").unwrap();
        let tx = Channel::new(tx, u64::from_le_bytes(term));
        sync_and_publish(&guard, &file, bytes, &tx, File::sync_all).unwrap();
    } else if stage[0] >= 2 {
        file.sync_all().unwrap();
    }
    File::create_new("ready").unwrap();
    assert_eq!(input.read(&mut stage).unwrap(), 0);
}

const CHILD: &str = "OSAGE_SLOT_WRITER_CHILD";

fn start_writer(site: &Site, journal: &JournalFile, stage: u8, next: &[u8], term: u64) -> std::process::Child {
    let mut child = start_child(site, journal, "writer");
    let input = child.stdin.as_mut().unwrap();
    input.write_all(&term.to_le_bytes()).unwrap();
    input.write_all(&[stage]).unwrap();
    input.write_all(next).unwrap();
    wait_ready(site, &mut child);
    child
}

fn start_child(site: &Site, journal: &JournalFile, role: &str) -> std::process::Child {
    use std::process::{Command, Stdio};
    let ready = site.dir.join("ready");
    assert!(!ready.exists());
    Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "handoff::tests::slots::slot_acknowledgement_survives_writer_exit", "--nocapture"])
        .current_dir(&site.dir)
        .env(CHILD, role)
        .env("TMPDIR", &site.dir)
        .env("OSAGE_SLOT_LOCK", journal.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .unwrap()
}

fn wait_ready(site: &Site, child: &mut std::process::Child) {
    let ready = site.dir.join("ready");
    let deadline = Instant::now() + Duration::from_secs(10);
    while !ready.exists() {
        assert!(child.try_wait().unwrap().is_none(), "writer exited before the pause");
        assert!(Instant::now() < deadline, "writer never reached the pause");
        std::thread::sleep(Duration::from_millis(2));
    }
}

#[test]
fn slot_acknowledgement_survives_writer_exit() {
    use std::os::unix::process::ExitStatusExt;
    match std::env::var(CHILD).as_deref() {
        Ok("writer") => return paused_writer(),
        Ok("import") => return paused_import(),
        Ok("publish") => return paused_publication(false),
        Ok("publish-folded") => return paused_publication(true),
        _ => (),
    }
    let (site, records) = capture(2);
    let slots = Slots::new(&site);
    let journal = JournalFile::shared(site.dir.join("replay")).unwrap();
    let ready = site.dir.join("ready");
    let socket = UnixDatagram::bind(site.dir.join("receipt.sock")).unwrap();
    assert_eq!(
        acknowledge(&slots, &journal, File::sync_all, |_, _| panic!("empty ack")).unwrap_err().kind(),
        io::ErrorKind::InvalidData
    );
    for generation in [3_u64, 4] {
        let next = frame(generation, &records[generation as usize - 1]);
        for stage in 0..=5_u8 {
            let rx = Channel::new(socket.try_clone().unwrap(), generation * 10 + u64::from(stage));
            for g in generation - 2..generation {
                slots.write(g, &frame(g, &records[g as usize - 1]));
            }
            let mut child = start_writer(&site, &journal, stage, &next, rx.term);

            let expected = if stage == 0 { generation - 1 } else { generation };
            assert_eq!(slots.recover().unwrap().0, expected);
            let busy = acknowledge_with(
                &slots,
                &journal,
                Some(&rx),
                |_| panic!("sync during write"),
                |_, _| panic!("early ack"),
            );
            assert_eq!(busy.unwrap_err().kind(), io::ErrorKind::WouldBlock);
            if stage == 3 || stage == 5 {
                drop(child.stdin.take());
                assert!(child.wait().unwrap().success());
            } else {
                child.kill().unwrap();
                assert_eq!(child.wait().unwrap().signal(), Some(9));
            }
            fs::remove_file(&ready).unwrap();

            if stage >= 4 {
                let mut delivered = false;
                acknowledge_with(
                    &slots,
                    &journal,
                    Some(&rx),
                    |_| panic!("unexpected second sync"),
                    |g, bytes| {
                        assert_eq!(g, expected);
                        assert_eq!(bytes, serde_json::to_vec(&records[g as usize - 1]).unwrap());
                        delivered = true;
                    },
                )
                .unwrap();
                assert!(delivered);
            }
            let failed = acknowledge_with(
                &slots,
                &journal,
                Some(&rx),
                |_| Err(io::Error::other("sync failed")),
                |_, _| panic!("ack after failed sync"),
            );
            assert_eq!(failed.unwrap_err().kind(), io::ErrorKind::Other);
            let synced = std::cell::Cell::new(false);
            let mut delivered = false;
            acknowledge(
                &slots,
                &journal,
                |file| {
                    assert_eq!(journal.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
                    let target = &slots.files[(expected % 2) as usize];
                    assert_eq!(file.metadata()?.ino(), target.metadata()?.ino());
                    file.sync_all()?;
                    synced.set(true);
                    Ok(())
                },
                |g, bytes| {
                    assert!(synced.get());
                    assert_eq!(journal.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
                    assert_eq!(g, expected);
                    assert_eq!(bytes, serde_json::to_vec(&records[g as usize - 1]).unwrap());
                    delivered = true;
                },
            )
            .unwrap();
            assert!(delivered);
            journal.try_transaction().unwrap().unlock().unwrap();
        }
    }
}

// Compare equal work through acknowledgement, with an uncontended handoff
// between separate writer and reader lock acquisitions for each generation.
#[test]
#[ignore = "paired reader and writer cost on the filesystem selected by TMPDIR"]
fn slot_acknowledgement_cost() {
    let (site, records) = capture(96);
    let slots = Slots::new(&site);
    let dir = site.dir.join("receipted");
    fs::create_dir(&dir).unwrap();
    let fast = Slots::in_dir(&dir);
    let (tx, rx) = Channel::pair();
    let journals =
        ["replacement", "replay", "receipted/journal"].map(|name| JournalFile::shared(site.dir.join(name)).unwrap());
    let mut samples: [Vec<_>; 3] = Default::default();
    let mut totals = [[Duration::ZERO; 7]; 3];
    for (i, record) in records.iter().enumerate() {
        let generation = i as u64 + 1;
        let expected = serde_json::to_vec(record).unwrap();
        for offset in 0..3 {
            let mode = (i / 2 + offset) % 3;
            let journal = &journals[mode];
            let start = Instant::now();
            let guard = journal.transaction().unwrap();
            if mode == 0 {
                journal.save(record).unwrap();
            } else if mode == 1 {
                slots.write(generation, &frame(generation, record));
            } else {
                let file = &fast.files[(generation % 2) as usize];
                let bytes = frame(generation, record);
                file.write_all_at(&bytes, 0).unwrap();
                sync_and_publish(&guard, file, &bytes, &tx, File::sync_all).unwrap();
            }
            guard.unlock().unwrap();
            let written = Instant::now();
            let reader = if mode == 0 {
                let reader_guard = journal.try_read_transaction().unwrap();
                let acquired = Instant::now();
                let payload = fs::read(journal.path()).unwrap();
                let loaded = Instant::now();
                check_record(&payload);
                let checked = Instant::now();
                journal.sync_directory().unwrap();
                let synced = Instant::now();
                assert_eq!(payload, expected);
                reader_guard.unlock().unwrap();
                Reader { examined: 0, acquired, loaded, validation: Duration::ZERO, checked, synced }
            } else {
                let (store, receiver) = if mode == 1 { (&slots, None) } else { (&fast, Some(&rx)) };
                acknowledge_with(
                    store,
                    journal,
                    receiver,
                    |file| {
                        assert_eq!(mode, 1, "receipt missing from timed handoff");
                        file.sync_all()
                    },
                    |g, bytes| {
                        assert_eq!(g, generation);
                        assert_eq!(bytes, expected);
                    },
                )
                .unwrap()
            };
            let end = Instant::now();
            assert_eq!(reader.examined, usize::from(mode == 2));
            let parts = [
                written - start,
                reader.acquired - written,
                (reader.loaded - reader.acquired) - reader.validation,
                reader.validation,
                reader.checked - reader.loaded,
                reader.synced - reader.checked,
                end - reader.synced,
            ];
            assert_eq!(parts.iter().sum::<Duration>(), end - start);
            for (total, part) in totals[mode].iter_mut().zip(parts) {
                *total += part;
            }
            samples[mode].push(end - start);
        }
    }
    for ((name, sample), stages) in ["atomic_ack", "slot_ack", "receipt_ack"].into_iter().zip(&mut samples).zip(totals)
    {
        let [writer, lock, load, validate, json, sync, release] = stages.map(|t| t.as_nanos());
        println!(
            "{name} stages_ns writer={writer} lock={lock} load={load} validate={validate} json={json} sync={sync} release={release}"
        );
        report(name, sample);
        println!("{name} total_us={}", sample.iter().sum::<std::time::Duration>().as_micros());
    }
}

// A skipped read models a polling gap in the storage replay. The recorded
// world still executed every tick and every batch has its own durable save.
struct CheckpointReplay {
    journal: JournalFile,
    channel: Option<(Slots, Channel, Channel)>,
    per_tick: usize,
    pending: usize,
}

impl CheckpointReplay {
    fn new(site: &Site, name: &str, per_tick: usize) -> Self {
        let dir = site.dir.join(name);
        fs::create_dir(&dir).unwrap();
        let journal = JournalFile::shared(dir.join("journal")).unwrap();
        let channel = (per_tick != 0).then(|| {
            let (tx, rx) = Channel::pair();
            (Slots::in_dir(&dir), tx, rx)
        });
        Self { journal, channel, per_tick, pending: 0 }
    }

    fn save(&mut self, generation: u64, record: &Record) {
        let guard = self.journal.transaction().unwrap();
        if let Some((slots, tx, _)) = &self.channel {
            let bytes = frame(generation, record);
            let file = &slots.files[(generation % 2) as usize];
            file.write_all_at(&bytes, 0).unwrap();
            if self.per_tick == 2 || generation.is_multiple_of(2) {
                assert!(sync_and_publish(&guard, file, &bytes, tx, File::sync_all).unwrap());
                self.pending += 1;
            } else {
                file.sync_all().unwrap();
            }
        } else {
            self.journal.save(record).unwrap();
        }
        guard.unlock().unwrap();
    }

    fn poll(&mut self, generation: u64, expected: &[u8]) -> (usize, bool) {
        let Some((slots, _, rx)) = &self.channel else {
            let guard = self.journal.try_read_transaction().unwrap();
            let payload = fs::read(self.journal.path()).unwrap();
            check_record(&payload);
            self.journal.sync_directory().unwrap();
            assert_eq!(payload, expected);
            guard.unlock().unwrap();
            return (0, false);
        };
        let mut fallback = false;
        let mut delivered = false;
        let reader = acknowledge_with(
            slots,
            &self.journal,
            Some(rx),
            |file| {
                fallback = true;
                file.sync_all()
            },
            |g, bytes| {
                assert_eq!(g, generation);
                assert_eq!(bytes, expected);
                delivered = true;
            },
        )
        .unwrap();
        assert!(delivered);
        assert_eq!(reader.examined, self.pending.min(RECEIPT_LIMIT));
        assert_eq!(fallback, self.pending > RECEIPT_LIMIT);
        self.pending -= reader.examined;
        (reader.examined, fallback)
    }
}

#[test]
#[ignore = "checkpoint polling with scheduled gaps on the filesystem selected by TMPDIR"]
fn slot_checkpoint_cadence() {
    let (site, records) = capture(96);
    let mut samples = Vec::new();
    for schedule in ["steady", "gaps"] {
        let mut modes = [("atomic", 0), ("both", 2), ("checkpoint", 1)]
            .map(|(name, count)| (name, CheckpointReplay::new(&site, &format!("{schedule}-{name}"), count)));
        for (i, pair) in records.as_chunks::<2>().0.iter().enumerate() {
            let tick = i + 1;
            let poll = schedule == "steady" || !matches!(tick, 9 | 25..=26 | 49..=52 | 73..=80);
            let generation = 2 * tick as u64;
            let expected = serde_json::to_vec(&pair[1]).unwrap();
            for offset in 0..3 {
                let (name, replay) = &mut modes[(i + offset) % 3];
                let start = Instant::now();
                replay.save(generation - 1, &pair[0]);
                replay.save(generation, &pair[1]);
                let written = Instant::now();
                let (examined, fallback) = if poll { replay.poll(generation, &expected) } else { (0, false) };
                let end = if poll { Instant::now() } else { written };
                samples.push((
                    schedule,
                    *name,
                    tick,
                    poll,
                    examined,
                    fallback,
                    (written - start).as_nanos(),
                    (end - written).as_nanos(),
                ));
            }
        }
        assert!(modes.iter().all(|(_, replay)| replay.pending == 0));
    }
    // Keep formatting and stdout out of the measured sequence.
    for sample in samples {
        println!("checkpoint_sample {}", serde_json::to_string(&sample).unwrap());
    }
}

// Keep the lock, file, generation and digest identical across replacements.
// Only the writer term distinguishes old evidence for these bytes.
#[test]
fn slot_receipt_cannot_cross_writer_replacement() {
    use std::os::unix::process::ExitStatusExt;
    let (site, records) = capture(1);
    let slots = Slots::new(&site);
    let journal = JournalFile::shared(site.dir.join("replay")).unwrap();
    let mut rx = Channel::new(UnixDatagram::bind(site.dir.join("receipt.sock")).unwrap(), 1);
    let bytes = frame(2, &records[1]);
    let expected = serde_json::to_vec(&records[1]).unwrap();
    slots.write(1, &frame(1, &records[0]));
    let interrupt = |rx: &mut Channel, stage| {
        let term = rx.term;
        let mut child = start_writer(&site, &journal, stage, &bytes, term);
        assert_eq!(rx.replace_writer(&journal).unwrap_err().kind(), io::ErrorKind::WouldBlock);
        assert_eq!(rx.term, term);
        child.kill().unwrap();
        assert_eq!(child.wait().unwrap().signal(), Some(9));
        fs::remove_file(site.dir.join("ready")).unwrap();
    };
    let poll = |rx: &Channel, must_sync, examined| {
        let mut synced = false;
        let mut delivered = false;
        let read = acknowledge_with(
            &slots,
            &journal,
            Some(rx),
            |file| {
                assert_eq!(journal.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
                synced = true;
                file.sync_all()
            },
            |generation, payload| {
                assert_eq!(generation, 2);
                assert_eq!(payload, expected);
                delivered = true;
            },
        )
        .unwrap();
        assert!(delivered);
        assert_eq!(synced, must_sync);
        assert_eq!(read.examined, examined);
    };

    // Leave the first receipt unread. The new child rewrites the identical
    // checkpoint and dies before sync. No receipt may bypass recovery.
    interrupt(&mut rx, 4);
    rx.replace_writer(&journal).unwrap();
    assert_eq!(rx.term, 2);
    interrupt(&mut rx, 1);
    let failed = acknowledge_with(
        &slots,
        &journal,
        Some(&rx),
        |_| Err(io::Error::other("restart sync failed")),
        |_, _| panic!("unsealed restart"),
    );
    assert_eq!(failed.unwrap_err().kind(), io::ErrorKind::Other);
    assert!(rx.recovering.get());
    poll(&rx, true, 0);
    poll(&rx, true, 1); // old receipt still queued, wrong writer

    // A current receipt is usable only after one successful restart sync.
    rx.replace_writer(&journal).unwrap();
    assert_eq!(rx.term, 3);
    interrupt(&mut rx, 4);
    poll(&rx, true, 0);
    poll(&rx, false, 1);
    poll(&rx, true, 0);
    rx.term = u64::MAX;
    assert_eq!(rx.replace_writer(&journal).unwrap_err().kind(), io::ErrorKind::InvalidData);
    assert_eq!(rx.term, u64::MAX);
}

// Import only a sealed successor to the exact confirmed fixture state. The
// ordinary coordinator remains the movement runtime's transaction boundary.
fn prepare_import(current: &mut Record, slots: &Slots) -> io::Result<((u64, u64), bool)> {
    let Selected { generation, payload, file, .. } =
        slots.select(&mut Duration::default())?.ok_or_else(|| invalid("no complete frame"))?;
    let mut saved = serde_json::from_slice::<Record>(&payload)?.upgrade()?;
    let batch = saved.operation.as_mut().and_then(|op| op.batch.take()).ok_or_else(|| invalid("no sealed batch"))?;
    let tick = batch.tick;
    let mark = current.regions.get_mut("A").unwrap();
    let op = current.operation.as_mut().unwrap();
    let base = op.confirmed.as_ref().ok_or_else(|| invalid("no confirmed base"))?;
    let pending = op.batch.is_some();
    if mark.started != (if pending { tick } else { mark.finished })
        || mark.finished != base.tick
        || mark.finished.checked_add(1) != Some(tick)
        || batch.base_tick != base.tick
        || batch.base_applied != base.decode()?.applied
        || batch.epoch != op.epoch()
        || op.owner() != "A"
        || op.ended.is_some()
    {
        return Err(invalid("stale recovered batch"));
    }
    // An imported batch is immutable. Compare the candidate against the
    // persisted inputs before allowing the runtime to touch the world.
    if !pending {
        mark.started = tick;
        op.batch = Some(batch);
    }
    if serde_json::to_vec(current)? != payload {
        return Err(invalid("recovered batch belongs to another base"));
    }
    file.sync_all()?;
    let next = generation.checked_add(1).ok_or_else(|| invalid("slot generation exhausted"))?;
    Ok(((next, tick), !pending))
}

fn resume_slot_batch(site: &Site, slots: &Slots, home: &mut App) -> io::Result<()> {
    let (generation, tick) = site.a.update_if(|current| prepare_import(current, slots))?;
    runtime::replay_sealed_step(home.world_mut(), &site.a, &site.b, tick, |confirmed| {
        slots.write(generation, &frame(generation, confirmed));
    })
}

#[test]
fn slot_interrupted_checkpoint_resumes_movement_once() {
    use crate::{proto, walk_steps::shadow};
    use std::os::unix::process::ExitStatusExt;

    let forward = proto::Stroll { forward: 1., ..Default::default() };
    let back = proto::Stroll { forward: -1., ..Default::default() };
    let first = proto::WalkSteps { first: 1, steps: vec![forward; 4] };
    let second = proto::WalkSteps { first: 5, steps: vec![back; 2] };
    let third = proto::WalkSteps { first: 7, steps: vec![forward; 2] };
    let (mut reference, _, _) = shadow::admitted_home();
    let prior = shadow::reference_step(&mut reference, &first);
    let expected = shadow::reference_step(&mut reference, &second);
    let following = shadow::reference_step(&mut reference, &third);
    assert_eq!((prior.applied, prior.pending.len()), (2, 2));
    assert_ne!(prior.transform, expected.transform);
    assert_eq!(expected.applied, 4);
    assert_eq!(expected.pending, [back; 2]);
    assert_eq!(following.applied, 6);
    assert_eq!(following.pending, [forward; 2]);

    for folded in [false, true] {
        let (site, mut home, base, _) = history::home_at_return(folded);
        runtime::replay_home_step(home.world_mut(), &site.a, &site.b, 17, first.clone(), |_| {}).unwrap();
        runtime::finish_peer(&site.b, 17).unwrap();
        let slots = Slots::new(&site);
        let mut record = read(&site.a.file).unwrap();
        assert_eq!(record.operation.as_ref().unwrap().confirmed.as_ref().unwrap().decode().unwrap(), prior);
        slots.write(2, &frame(2, &record));

        // Only the slots receive the new inputs. The interrupted writer shares
        // the fixture transaction lock and exits before replacing the digest.
        record.regions.get_mut("A").unwrap().started = 18;
        let op = record.operation.as_mut().unwrap();
        runtime::seal(op, 18, vec![(second.clone(), 6)], None).unwrap();
        let sealed = frame(3, &record);
        slots.write(3, &sealed);
        let op = record.operation.as_mut().unwrap();
        op.batch = None;
        op.confirmed = Some(Image::from(&expected));
        record.regions.get_mut("A").unwrap().finished = 18;
        let intended = frame(4, &record);
        let mut child = start_writer(&site, &site.a.file, 0, &intended, 1);
        assert_eq!(site.a.file.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
        child.kill().unwrap();
        assert_eq!(child.wait().unwrap().signal(), Some(9));
        assert_eq!(slots.recover().unwrap().0, 3);

        // A fresh admitted fixture has no memory of the first four commands.
        drop(home);
        let (mut resumed, _, _) = shadow::admitted_home();
        resume_slot_batch(&site, &slots, &mut resumed).unwrap();
        let entity = crate::checkpoint::find_actor(resumed.world_mut(), base.actor).unwrap().unwrap();
        let committed = fs::read(&site.path).unwrap();
        assert_eq!(slots.recover().unwrap(), (4, committed.clone()));
        assert_eq!(fs::read(&slots.paths[0]).unwrap(), intended);
        assert_eq!(WalkerCheckpoint::capture(resumed.world(), entity, 18).unwrap(), expected);

        // Reject both an already completed generation and the same sealed
        // batch resurfacing after loss of the latest slot.
        for stale in [false, true] {
            if stale {
                slots.write(4, &[0; SIZE]);
                slots.write(4, &intended[..END]);
                assert_eq!(slots.recover().unwrap().0, 3);
            }
            assert_eq!(resume_slot_batch(&site, &slots, &mut resumed).unwrap_err().kind(), io::ErrorKind::InvalidData);
            assert_eq!(fs::read(&site.path).unwrap(), committed);
            assert_eq!(WalkerCheckpoint::capture(resumed.world(), entity, 18).unwrap(), expected);
        }
        runtime::replay_home_step(resumed.world_mut(), &site.a, &site.b, 19, third.clone(), |_| {}).unwrap();
        assert_eq!(WalkerCheckpoint::capture(resumed.world(), entity, 19).unwrap(), following);
    }
}

// The parent keeps the admitted session and membership. The child performs
// only the import transaction and stops before releasing its writer guard.
fn paused_import() {
    use std::io::Read;
    let paths = [PathBuf::from("even"), PathBuf::from("odd")];
    let files = paths.each_ref().map(|p| File::open(p).unwrap());
    let slots = Slots { paths, files };
    let journal = JournalFile::shared(std::env::var_os("OSAGE_SLOT_LOCK").unwrap().into()).unwrap();
    let _guard = journal.transaction().unwrap();
    let mut current = read(&journal).unwrap();
    let (_, changed) = prepare_import(&mut current, &slots).unwrap();
    assert!(changed);
    journal.save(&current).unwrap();
    File::create_new("ready").unwrap();
    assert_eq!(io::stdin().read(&mut [0]).unwrap(), 0);
}

#[test]
fn slot_retry_after_import_preserves_pending_inputs() {
    use crate::{proto, walk_steps::shadow};
    use std::os::unix::process::ExitStatusExt;
    let packet =
        |forward| proto::WalkSteps { first: 1, steps: vec![proto::Stroll { forward, ..Default::default() }; 4] };
    let (mut reference, _, _) = shadow::admitted_home();
    let expected = shadow::reference_step(&mut reference, &packet(1.));
    assert_eq!((expected.applied, expected.pending.len()), (2, 2));
    for folded in [false, true] {
        let (site, home, base, _) = history::home_at_return(folded);
        drop(home);
        let slots = Slots::new(&site);
        let seal = |direction| {
            let mut r = read(&site.a.file).unwrap();
            r.regions.get_mut("A").unwrap().started = 17;
            runtime::seal(r.operation.as_mut().unwrap(), 17, vec![(packet(direction), 4)], None).unwrap();
            frame(1, &r)
        };
        let original = seal(1.);
        let conflicting = seal(-1.);
        assert_ne!(original, conflicting);
        slots.write(1, &original);
        let mut child = start_child(&site, &site.a.file, "import");
        wait_ready(&site, &mut child);
        assert_eq!(site.a.file.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
        child.kill().unwrap();
        assert_eq!(child.wait().unwrap().signal(), Some(9));

        // Keep the old inode open so even an identical replacement is visible.
        let imported = File::open(&site.path).unwrap();
        let pending = fs::read(&site.path).unwrap();
        assert_eq!(decode(1, &original).unwrap().1, pending);
        let unchanged = || {
            assert_eq!(fs::metadata(&site.path).unwrap().ino(), imported.metadata().unwrap().ino());
            assert_eq!(fs::read(&site.path).unwrap(), pending);
        };
        let (mut resumed, _, _) = shadow::admitted_home();
        let entity = crate::checkpoint::find_actor(resumed.world_mut(), base.actor).unwrap().unwrap();
        slots.write(1, &conflicting);
        assert_eq!(resume_slot_batch(&site, &slots, &mut resumed).unwrap_err().kind(), io::ErrorKind::InvalidData);
        unchanged();
        assert_eq!(WalkerCheckpoint::capture(resumed.world(), entity, 16).unwrap(), base);
        assert_eq!(slots.recover().unwrap().0, 1);

        slots.write(1, &original);
        let next =
            site.a.update_observed(|r| prepare_import(r, &slots), |_| panic!("pending batch rewritten")).unwrap();
        assert_eq!(next, (2, 17));
        unchanged();
        resume_slot_batch(&site, &slots, &mut resumed).unwrap();
        assert_eq!(WalkerCheckpoint::capture(resumed.world(), entity, 17).unwrap(), expected);
        let completed = fs::read(&site.path).unwrap();
        assert_eq!(slots.recover().unwrap(), (2, completed.clone()));
        assert_eq!(resume_slot_batch(&site, &slots, &mut resumed).unwrap_err().kind(), io::ErrorKind::InvalidData);
        assert_eq!(fs::read(&site.path).unwrap(), completed);
        assert_eq!(WalkerCheckpoint::capture(resumed.world(), entity, 17).unwrap(), expected);
    }
}

fn publication_packet() -> crate::proto::WalkSteps {
    use crate::proto::*;
    WalkSteps { first: 1, steps: vec![Stroll { forward: 1., ..Default::default() }; 4] }
}

fn paused_publication(folded: bool) {
    use std::io::Read;
    let (site, mut home, _, _) = history::home_at_return(folded);
    runtime::finish_peer(&site.b, 16).unwrap();
    let slots = Slots::new(&site);
    let mut pending = read(&site.a.file).unwrap();
    pending.regions.get_mut("A").unwrap().started = 17;
    runtime::seal(pending.operation.as_mut().unwrap(), 17, vec![(publication_packet(), 4)], None).unwrap();
    let batch = frame(1, &pending);
    slots.write(1, &batch);
    // Stand in for the caller retaining its import receipt across writer exit.
    fs::write("receipt", &batch[END..]).unwrap();
    fs::write("directory", site.dir.file_name().unwrap().as_encoded_bytes()).unwrap();
    let (generation, tick) = site.a.update_if(|r| prepare_import(r, &slots)).unwrap();
    runtime::replay_sealed_step(home.world_mut(), &site.a, &site.b, tick, |confirmed| {
        File::create_new("ready").unwrap();
        assert_eq!(io::stdin().read(&mut [0]).unwrap(), 0);
        slots.write(generation, &frame(generation, confirmed));
    })
    .unwrap();
}

// The caller knows the imported generation and digest. Only the coordinator
// can supply the completed image. This adapter has no access to a world.
fn repair_publication(journal: &JournalFile, slots: &Slots, generation: u64, digest: &[u8]) -> io::Result<bool> {
    let _guard = journal.transaction()?;
    let current = read(journal)?;
    let op = current.operation.as_ref().ok_or_else(|| invalid("missing operation"))?;
    let image = op.confirmed.as_ref().ok_or_else(|| invalid("missing confirmation"))?;
    WalkerCoordinator::validate_execution(&current, op, image.tick)?;
    let next = generation.checked_add(1).ok_or_else(|| invalid("slot generation exhausted"))?;
    let selected = slots.select(&mut Duration::default())?.ok_or_else(|| invalid("missing slot"))?;
    let bytes = fs::read(&slots.paths[1])?;
    let (stored, payload) = decode(1, &bytes).ok_or_else(|| invalid("missing import"))?;
    if stored != generation || &bytes[END..] != digest {
        return Err(invalid("different import"));
    }
    let mut expected = serde_json::from_slice::<Record>(payload)?.upgrade()?;
    let prior = expected.operation.as_mut().ok_or_else(|| invalid("missing batch operation"))?;
    let batch = prior.batch.take().ok_or_else(|| invalid("missing batch"))?;
    if batch.tick != image.tick || batch.epoch != prior.epoch() || prior.owner() != "A" || prior.ended.is_some() {
        return Err(invalid("wrong confirmation"));
    }
    prior.confirmed = Some(image.clone());
    prior.reason = None;
    expected.regions.get_mut("A").ok_or_else(|| invalid("missing home"))?.finished = image.tick;
    let committed = serde_json::to_vec(&current)?;
    if serde_json::to_vec(&expected)? != committed {
        return Err(invalid("coordinator changed"));
    }
    journal.sync_directory()?;
    if selected.generation == next && selected.payload == committed {
        selected.file.sync_all()?;
        return Ok(false);
    }
    if selected.generation != generation {
        return Err(invalid("conflicting publication"));
    }
    slots.write(next, &frame(next, &current));
    Ok(true)
}

#[test]
fn slot_publish_after_confirmed_writer_exit() {
    use crate::walk_steps::shadow;
    use std::os::unix::process::ExitStatusExt;
    let (mut reference, _, _) = shadow::admitted_home();
    let expected = shadow::reference_step(&mut reference, &publication_packet());
    for folded in [false, true] {
        let outer = Site::new();
        let mut child = start_child(&outer, &outer.a.file, if folded { "publish-folded" } else { "publish" });
        wait_ready(&outer, &mut child);
        let dir = outer.dir.join(fs::read_to_string(outer.dir.join("directory")).unwrap());
        let path = dir.join("walker.json");
        let journal = JournalFile::shared(path.clone()).unwrap();
        assert_eq!(journal.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
        child.kill().unwrap();
        assert_eq!(child.wait().unwrap().signal(), Some(9));
        let paths = [dir.join("even"), dir.join("odd")];
        let files = paths.each_ref().map(|p| File::options().write(true).open(p).unwrap());
        let slots = Slots { paths, files };
        let receipt = fs::read(outer.dir.join("receipt")).unwrap();
        let repair = || repair_publication(&journal, &slots, 1, &receipt);
        let original = File::open(&path).unwrap();
        let committed = fs::read(&path).unwrap();
        let current = read(&journal).unwrap();
        assert_eq!(current.operation.as_ref().unwrap().confirmed.as_ref().unwrap().decode().unwrap(), expected);
        let (generation, payload) = slots.recover().unwrap();
        assert_eq!(generation, 1);
        let pending: Record = serde_json::from_slice(&payload).unwrap();
        assert_eq!(repair_publication(&journal, &slots, 1, &[0; 32]).unwrap_err().kind(), io::ErrorKind::InvalidData);
        assert!(repair().unwrap());
        assert!(!repair().unwrap());
        assert_eq!(slots.recover().unwrap(), (2, committed.clone()));
        assert_eq!(fs::read(&slots.paths[0]).unwrap(), frame(2, &current));
        for other in [2, 4] {
            let conflict = frame(other, if other == 2 { &pending } else { &current });
            slots.write(other, &conflict);
            assert_eq!(repair().unwrap_err().kind(), io::ErrorKind::InvalidData);
            assert_eq!(fs::read(&slots.paths[0]).unwrap(), conflict);
        }
        assert_eq!(fs::metadata(&path).unwrap().ino(), original.metadata().unwrap().ino());
        assert_eq!(fs::read(&path).unwrap(), committed);
    }
}
