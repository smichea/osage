// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use std::{
    fs,
    sync::atomic::{AtomicUsize, Ordering},
};

struct Site {
    dir: PathBuf,
    path: PathBuf,
    a: WalkerCoordinator,
    b: WalkerCoordinator,
}

impl Site {
    fn new() -> Self {
        Self::with_manifest([123; 32])
    }

    fn with_manifest(manifest: [u8; 32]) -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "osage-walker-decisions-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("walker.json");
        let ledger = dir.join("ledger");
        let clock = dir.join("clock");
        fs::write(&ledger, []).unwrap();
        fs::write(&clock, b"0").unwrap();
        let open = |name: &str| {
            WalkerCoordinator::open(path.clone(), name.into(), manifest, ledger.clone(), clock.clone()).unwrap()
        };
        Self { dir, a: open("A"), b: open("B"), path }
    }

    fn stage(&self, target: &WalkerCoordinator, ack_epoch: u64) {
        self.stage_images(target, ack_epoch, 5, checkpoint)
    }

    fn stage_images(
        &self,
        target: &WalkerCoordinator,
        ack_epoch: u64,
        session: u64,
        image: impl Fn(&Operation, u64) -> Image,
    ) {
        target
            .update(|r| {
                let op = r.operation.as_mut().unwrap();
                op.bind_home_session(session)?;
                let boundary = image(op, op.boundary_tick());
                op.captured = Some(image(op, op.capture_tick));
                for m in r.regions.values_mut() {
                    m.started = boundary.tick;
                    m.finished = boundary.tick;
                }
                target.acknowledge(ack_epoch, &boundary)?;
                op.boundary = Some(boundary);
                op.ack_generation = Some(target.generation);
                Ok(())
            })
            .unwrap();
    }

    fn confirm(&self, tick: u64) {
        self.a
            .update(|r| {
                confirm_record(r, tick);
                Ok(())
            })
            .unwrap();
    }
}

fn confirm_record(r: &mut Record, tick: u64) {
    let op = r.operation.as_mut().unwrap();
    op.confirmed = Some(checkpoint(op, tick));
    op.batch = None;
    for m in r.regions.values_mut() {
        m.started = tick;
        m.finished = tick;
    }
}

pub(super) fn checkpoint(op: &Operation, tick: u64) -> Image {
    let mut cp = WalkerCheckpoint {
        tick,
        actor: op.actor,
        manifest: vec![123; 32],
        namespace: vec![3; 16],
        ..Default::default()
    };
    cp.controller.per_world_id = op.principal.clone();
    Image::from(&cp)
}

impl Drop for Site {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn decisions_replay_read_only_across_an_aba_and_ignore_an_interrupted_archive_suffix() {
    let site = Site::new();
    let path = || site.path.clone();
    WalkerCoordinator::request(path(), "A", "B", 77, "visitor", 11).unwrap();
    site.stage(&site.b, 1);
    assert_eq!(WalkerCoordinator::commit(path(), 13).unwrap(), 2);
    // The new record must not displace the previous tick's confirmation while
    // its home gateway is still waiting for it.
    assert!(WalkerCoordinator::request_at_epoch(path(), "B", "A", 77, "visitor", 14, 2).is_err());
    site.confirm(13);
    assert!(WalkerCoordinator::request(path(), "B", "A", 77, "visitor", 14).is_err());
    WalkerCoordinator::request_at_epoch(path(), "B", "A", 77, "visitor", 14, 2).unwrap();
    let archived = history_path(&site.a.file);
    fs::OpenOptions::new().append(true).open(&archived).unwrap().write_all(b"crash-before-journal-rename").unwrap();
    assert_eq!(WalkerCoordinator::commit(path(), 13).unwrap(), 2);
    site.stage(&site.a, 1);
    assert!(
        WalkerCoordinator::commit_at_epoch(path(), 16, 2).is_err(),
        "the exact checkpoint bytes from the first leg cannot acknowledge the second"
    );
    site.stage(&site.a, 2);
    assert_eq!(WalkerCoordinator::commit_at_epoch(path(), 16, 2).unwrap(), 3);
    site.confirm(16);
    assert!(WalkerCoordinator::request_at_epoch(path(), "A", "B", 77, "visitor", 17, 1).is_err());
    WalkerCoordinator::request_at_epoch(path(), "A", "B", 77, "visitor", 17, 3).unwrap();
    let state = fs::read(path()).unwrap();
    let prefix = fs::read(&archived).unwrap();
    assert!(!String::from_utf8_lossy(&prefix).contains("crash-before-journal-rename"));
    assert_eq!(WalkerCoordinator::commit_at_epoch(path(), 13, 1).unwrap(), 2);
    assert_eq!(WalkerCoordinator::commit(path(), 16).unwrap(), 3);
    WalkerCoordinator::request(path(), "A", "B", 77, "visitor", 11).unwrap();
    assert!(WalkerCoordinator::request_at_epoch(path(), "A", "B", 78, "visitor", 11, 1).is_err());
    assert!(WalkerCoordinator::commit_at_epoch(path(), 13, 3).is_err());
    assert_eq!(fs::read(path()).unwrap(), state);
    assert_eq!(fs::read(&archived).unwrap(), prefix);
    let status = WalkerCoordinator::status(path()).unwrap();
    assert_eq!(
        (status["home"].as_str(), status["owner"].as_str(), status["epoch"].as_u64()),
        (Some("A"), Some("A"), Some(3))
    );
    assert_eq!(status["confirmed_tick"], 16);
    let op = read(&site.a.file).unwrap().operation.unwrap();
    assert_eq!(op.home_session, Some(5));
}

fn legacy_record(site: &Site) -> Value {
    let mut old: Value = serde_json::from_slice(&fs::read(&site.path).unwrap()).unwrap();
    old["context"]["format"] = json!("osage-paris-walker-handoff/1");
    old.as_object_mut().unwrap().remove("history_bytes");
    let obj = old["operation"].as_object_mut().unwrap();
    obj.remove("home");
    obj.remove("home_generation");
    obj.remove("source_epoch");
    let session = obj.remove("home_session").unwrap();
    obj.insert("source_session".into(), session);
    old
}

#[test]
fn a_v1_inflight_lot_keeps_its_original_home_session_and_epoch_on_upgrade() {
    let mut site = Site::new();
    WalkerCoordinator::request(site.path.clone(), "A", "B", 88, "legacy", 21).unwrap();
    site.stage(&site.b, 1);
    assert_eq!(WalkerCoordinator::commit(site.path.clone(), 23).unwrap(), 2);
    let mut old = legacy_record(&site);
    let obj = old["operation"].as_object_mut().unwrap();
    obj.insert("batch".into(), json!({"tick":23,"base_tick":22,"base_applied":18,"inputs":[]}));
    fs::write(&site.path, serde_json::to_vec(&old).unwrap()).unwrap();
    let legacy_bytes = fs::read(&site.path).unwrap();
    assert_eq!(WalkerCoordinator::status(site.path.clone()).unwrap()["epoch"], 2);
    assert_eq!(fs::read(&site.path).unwrap(), legacy_bytes, "inspection of a v1 file is read-only");
    let open = || {
        WalkerCoordinator::open(
            site.path.clone(),
            "observer".into(),
            [123; 32],
            site.dir.join("ledger"),
            site.dir.join("clock"),
        )
    };
    assert!(open().is_err(), "a v2 observer must not retire live v1 processes");
    assert_eq!(WalkerCoordinator::commit(site.path.clone(), 23).unwrap(), 2);
    assert_eq!(fs::read(&site.path).unwrap(), legacy_bytes);
    let mut prepared = old;
    prepared["operation"]["first_target_tick"] = Value::Null;
    prepared["operation"]["batch"] = Value::Null;
    let prepared_bytes = serde_json::to_vec(&prepared).unwrap();
    fs::write(&site.path, &prepared_bytes).unwrap();
    let error = WalkerCoordinator::commit(site.path.clone(), 23).unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::WouldBlock);
    assert!(error.to_string().contains("stop all live v1"));
    assert_eq!(fs::read(&site.path).unwrap(), prepared_bytes);
    fs::write(&site.path, &legacy_bytes).unwrap();
    // Release both leases without removing the fixture that stores the old record.
    let a_generation = site.a.generation;
    Arc::get_mut(&mut site.a.lease).unwrap().file().unlock().unwrap();
    Arc::get_mut(&mut site.b.lease).unwrap().file().unlock().unwrap();
    let observer = open().unwrap();
    let rec: Record = observer.file.read().unwrap().unwrap();
    assert!(rec.context.format == Format::Walker);
    let op = rec.operation.unwrap();
    assert_eq!((&*op.home, op.home_generation, op.home_session, op.source_epoch), ("A", a_generation, Some(5), 1));
    assert_eq!((op.owner(), op.epoch()), ("B", 2));
    assert_eq!(op.batch.unwrap().epoch, 2);
}

#[test]
fn owner_at_requires_completed_actor_ticks_on_each_side_of_an_aba() {
    let site = Site::new();
    let path = || site.path.clone();
    let owner = |t| WalkerCoordinator::owner_at(path(), 77, t);
    let expected = |t, name, epoch| json!({"actor":77,"tick":t,"owner":name,"epoch":epoch});
    assert!(owner(11).is_err());
    WalkerCoordinator::request(path(), "A", "B", 77, "visitor", 11).unwrap();
    assert!(owner(11).is_err());
    site.a
        .update(|r| {
            let op = r.operation.as_mut().unwrap();
            op.bind_home_session(5)?;
            op.captured = Some(checkpoint(op, 11));
            r.regions.get_mut("A").unwrap().finished = 12;
            Ok(())
        })
        .unwrap();
    assert!(owner(10).is_err());
    assert_eq!(owner(11).unwrap(), expected(11, "A", 1));
    assert!(owner(12).is_err(), "a region's completion mark is not a walker checkpoint");
    assert!(WalkerCoordinator::owner_at(path(), 78, 11).is_err());
    site.stage(&site.b, 1);
    assert_eq!(owner(12).unwrap(), expected(12, "A", 1));
    WalkerCoordinator::commit(path(), 13).unwrap();
    site.a
        .update(|r| {
            r.operation.as_mut().unwrap().batch =
                Some(Batch { epoch: 2, panel: None, tick: 13, base_tick: 12, base_applied: 0, inputs: vec![] });
            Ok(())
        })
        .unwrap();
    assert!(owner(13).is_err(), "a decided transfer and sealed input do not certify execution");
    site.confirm(13);
    site.confirm(14);
    WalkerCoordinator::request_at_epoch(path(), "B", "A", 77, "visitor", 17, 2).unwrap();
    assert_eq!(owner(12).unwrap(), expected(12, "A", 1));
    assert_eq!(owner(13).unwrap(), expected(13, "B", 2));
    assert_eq!(owner(14).unwrap(), expected(14, "B", 2));
    assert!(owner(15).is_err(), "pending capture does not extend the previous confirmation");
    site.stage(&site.a, 2);
    site.confirm(18);
    assert_eq!(owner(18).unwrap(), expected(18, "B", 2));
    WalkerCoordinator::commit_at_epoch(path(), 19, 2).unwrap();
    assert!(owner(19).is_err());
    site.a
        .update(|r| {
            r.operation.as_mut().unwrap().ended = Some(19);
            Ok(())
        })
        .unwrap();
    assert!(owner(19).is_err(), "departure before the step never creates that step");
    site.a
        .update(|r| {
            r.operation.as_mut().unwrap().ended = None;
            Ok(())
        })
        .unwrap();
    site.confirm(19);
    site.a
        .update(|r| {
            r.operation.as_mut().unwrap().ended = Some(19);
            Ok(())
        })
        .unwrap();
    assert_eq!(owner(19).unwrap(), expected(19, "A", 3), "loss at the held tick preserves the completed step");
    assert!(owner(20).is_err());

    let history = history_path(&site.a.file);
    let prefix = fs::read(&history).unwrap();
    let journal = fs::read(path()).unwrap();
    fs::OpenOptions::new().append(true).open(&history).unwrap().write_all(b"unfinished append").unwrap();
    assert_eq!(owner(17).unwrap(), expected(17, "B", 2));
    assert_eq!(fs::read(path()).unwrap(), journal, "owner lookup is read-only");
    fs::write(&history, &prefix[..prefix.len() - 1]).unwrap();
    assert!(owner(11).is_err(), "a missing byte in the committed prefix invalidates the chain");
    let altered = String::from_utf8(prefix.clone()).unwrap().replace("\"source_epoch\":1", "\"source_epoch\":9");
    assert_ne!(altered.as_bytes(), prefix);
    fs::write(&history, altered).unwrap();
    assert!(owner(19).is_err(), "a forged epoch in a complete-length prefix is not an ownership chain");
}

#[test]
fn a_delayed_v1_cut_preserves_its_unexecuted_ticks_and_both_receipt_keys_in_the_archive() {
    let site = Site::new();
    let path = || site.path.clone();
    WalkerCoordinator::request(path(), "A", "B", 81, "legacy", 21).unwrap();
    site.stage(&site.b, 1);
    site.confirm(27);
    let mut old = legacy_record(&site);
    old["operation"]["first_target_tick"] = json!(26);
    fs::write(&site.path, serde_json::to_vec(&old).unwrap()).unwrap();

    let verify = || {
        let who = |t| WalkerCoordinator::owner_at(path(), 81, t);
        assert_eq!(who(21).unwrap()["epoch"], 1);
        assert_eq!(who(22).unwrap()["owner"], "A");
        for t in 23..26 {
            assert_eq!(who(t).unwrap_err().kind(), io::ErrorKind::NotFound);
        }
        assert_eq!(who(26).unwrap()["owner"], "B");
        assert_eq!(who(27).unwrap()["epoch"], 2);
        WalkerCoordinator::request(path(), "A", "B", 81, "legacy", 21).unwrap();
        assert_eq!(WalkerCoordinator::commit(path(), 26).unwrap(), 2);
        assert!(WalkerCoordinator::commit(path(), 23).is_err());
    };
    verify();
    // Run the production cold format upgrade. Keep the original synthetic
    // memberships for this journal-only test of subsequent admin commands.
    site.a.lease.file().unlock().unwrap();
    site.b.lease.file().unlock().unwrap();
    let _observer =
        WalkerCoordinator::open(path(), "observer".into(), [123; 32], site.dir.join("ledger"), site.dir.join("clock"))
            .unwrap();
    site.a.lease.file().try_lock().unwrap();
    site.b.lease.file().try_lock().unwrap();
    WalkerCoordinator::request_at_epoch(path(), "B", "A", 81, "legacy", 28, 2).unwrap();
    let journal = fs::read(path()).unwrap();
    let sidecar = history_path(&site.a.file);
    let before = fs::read(&sidecar).unwrap();
    verify();
    assert_eq!(fs::read(path()).unwrap(), journal);
    assert_eq!(fs::read(&sidecar).unwrap(), before);

    site.stage(&site.a, 2);
    WalkerCoordinator::commit_at_epoch(path(), 30, 2).unwrap();
    site.confirm(30);
    WalkerCoordinator::request_at_epoch(path(), "A", "B", 81, "legacy", 31, 3).unwrap();
    verify();
    assert_eq!(WalkerCoordinator::owner_at(path(), 81, 30).unwrap()["epoch"], 3);
}

#[test]
fn operator_probes_report_contention_without_reading_an_uncommitted_view() {
    let site = Site::new();
    let path = || site.path.clone();
    let status = WalkerCoordinator::status(path()).unwrap();
    let lock = site.a.file.transaction().unwrap();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::scope(|threads| {
        threads.spawn(|| {
            let status = WalkerCoordinator::try_status(path()).unwrap();
            let owner = WalkerCoordinator::try_owner_at(path(), 77, 11).unwrap();
            tx.send((status, owner)).unwrap();
        });
        let result = rx.recv_timeout(std::time::Duration::from_secs(2));
        drop(lock);
        let busy = json!({"transaction": "busy"});
        assert_eq!(result.unwrap(), (busy.clone(), busy));
    });
    assert_eq!(WalkerCoordinator::try_status(path()).unwrap(), status);
    assert_eq!(WalkerCoordinator::try_owner_at(path(), 77, 11).unwrap_err().kind(), io::ErrorKind::NotFound);
}

#[test]
fn stopping_an_independent_peer_interrupts_a_contended_update_without_writing() {
    use std::sync::atomic::AtomicBool;
    use std::time::Duration;
    let site = Site::new();
    let mut cfg = site.b.clone();
    let cancelled = Arc::new(AtomicBool::new(false));
    cfg.cancel = Some(cancelled.clone());
    let old = fs::read(&site.path).unwrap();
    let _holder = site.a.file.transaction().unwrap();
    let (send, done) = std::sync::mpsc::sync_channel(1);
    let thread = std::thread::spawn(move || {
        let result: io::Result<()> = cfg.update(|_| panic!("cancelled update ran under a foreign lock"));
        send.send(result).unwrap();
    });
    std::thread::sleep(Duration::from_millis(10));
    cancelled.store(true, Ordering::Release);
    let error = done.recv_timeout(Duration::from_secs(2)).expect("worker stopped under contention").unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::Interrupted);
    thread.join().unwrap();
    assert_eq!(fs::read(&site.path).unwrap(), old);
}

#[test]
fn moving_panel_binds_both_regions_to_one_door_journal() {
    let site = Site::new();
    let common = site.dir.join("door.json");
    let other = site.dir.join("forked-door.json");
    let admit = |name: &str, path: PathBuf, door: Option<PathBuf>| {
        WalkerCoordinator::open_with_panel(
            path,
            name.into(),
            [123; 32],
            site.dir.join("ledger"),
            site.dir.join("clock"),
            door,
        )
    };
    assert!(admit("C", site.path.clone(), Some(common.clone())).is_err(), "cannot migrate a live unbound peer");
    let pilot = site.dir.join("new-walker.json");
    let a = admit("A", pilot.clone(), Some(common.clone())).unwrap();
    assert!(admit("B", pilot.clone(), Some(other)).is_err());
    assert!(admit("B", pilot.clone(), None).is_err());
    let b = admit("B", pilot, Some(common)).unwrap();
    assert!(a.context == b.context);
}

/// Home owns epoch three and has published 17. Its mirror has only acknowledged 16.
pub(super) fn with_unconfirmed_return(f: impl FnOnce(&WalkerCoordinator, &WalkerCoordinator)) {
    let site = Site::new();
    WalkerCoordinator::request(site.path.clone(), "A", "B", 77, "visitor", 11).unwrap();
    site.stage(&site.b, 1);
    WalkerCoordinator::commit(site.path.clone(), 13).unwrap();
    site.confirm(13);
    WalkerCoordinator::request_at_epoch(site.path.clone(), "B", "A", 77, "visitor", 14, 2).unwrap();
    site.stage(&site.a, 2);
    WalkerCoordinator::commit_at_epoch(site.path.clone(), 16, 2).unwrap();
    site.confirm(16);
    site.a
        .update(|r| {
            let op = r.operation.as_mut().unwrap();
            op.confirmed = Some(checkpoint(op, 17));
            let m = r.regions.get_mut("A").unwrap();
            m.started = 17;
            m.finished = 17;
            Ok(())
        })
        .unwrap();
    f(&site.a, &site.b);
}

// A historical owner lookup alone remains valid after departure or transfer.
// Check the current decision and the latest durable execution under the same lock.
fn advisory_grant(site: &Site, session: u64, tick: u64) -> io::Result<Value> {
    with_advisory_grant(site, session, tick, |_| {})
}

fn with_advisory_grant(site: &Site, session: u64, tick: u64, consume: impl FnOnce(&Value)) -> io::Result<Value> {
    let file = &site.a.file;
    let _guard = file.try_transaction()?;
    let rec = read(file)?;
    advisory_in_record(site, &rec, session, tick, consume)
}

fn advisory_in_record(
    site: &Site,
    rec: &Record,
    session: u64,
    tick: u64,
    consume: impl FnOnce(&Value),
) -> io::Result<Value> {
    checked_advisory(
        site,
        rec,
        session,
        tick,
        |op| {
            let proof = WalkerCoordinator::owner_in_record(&site.a.file, rec, op.actor, tick)?;
            Ok(proof["epoch"] == op.epoch() && proof["owner"] == op.home)
        },
        consume,
    )
}

fn checked_advisory(
    site: &Site,
    rec: &Record,
    session: u64,
    tick: u64,
    verify: impl FnOnce(&Operation) -> io::Result<bool>,
    consume: impl FnOnce(&Value),
) -> io::Result<Value> {
    let Some(op) = &rec.operation else { return Ok(Value::Null) };
    let latest = [&op.captured, &op.boundary, &op.confirmed].into_iter().flatten().map(|img| img.tick).max();
    if op.ended.is_some()
        || op.home_session != Some(session)
        || op.home != site.a.region
        || op.owner() != op.home
        || op.home_generation != site.a.generation
        || rec.regions.get(&op.home).map(|mark| mark.generation) != Some(op.home_generation)
        || latest != Some(tick)
        || !live(&site.a.file, &op.home, None)?
    {
        return Ok(Value::Null);
    }
    if !verify(op)? {
        return Ok(Value::Null);
    }
    // The test transport carries one monotone generation. Each regional
    // transfer or controller change advances it, including a return to the
    // same numeric session. Exhaustion disables this optional grant.
    let Some(generation) = op.epoch().checked_add(op.controller_generation) else { return Ok(Value::Null) };
    let grant = json!({"actor":op.actor, "session":session, "generation":generation, "tick":tick});
    consume(&grant);
    Ok(grant)
}

#[test]
fn advisory_follows_confirmed_home_epochs_and_ends_on_departure() {
    let site = Site::new();
    let path = || site.path.clone();
    let grant = |session, tick| advisory_grant(&site, session, tick).unwrap();
    let mut trace = Vec::new();
    let mut active = Value::Null;
    let mut sample = |tick| {
        let next = grant(5, tick);
        if active["generation"] != next["generation"] {
            if !active.is_null() {
                trace.push(json!(["revoke", active]));
            }
            if !next.is_null() {
                trace.push(json!(["install", next]));
            }
        }
        active = next.clone();
        next
    };
    WalkerCoordinator::request(path(), "A", "B", 77, "visitor", 11).unwrap();
    assert!(grant(5, 11).is_null());
    site.stage(&site.b, 1);
    let initial = sample(12);
    assert_eq!(initial, json!({"actor":77, "session":5, "generation":1, "tick":12}));
    assert!(grant(6, 12).is_null());
    assert!(grant(5, 11).is_null());
    WalkerCoordinator::commit(path(), 13).unwrap();
    assert_eq!(WalkerCoordinator::owner_at(path(), 77, 12).unwrap()["epoch"], 1);
    assert!(sample(12).is_null());
    site.confirm(13);
    assert!(sample(13).is_null());
    WalkerCoordinator::request_at_epoch(path(), "B", "A", 77, "visitor", 14, 2).unwrap();
    site.stage(&site.a, 2);
    site.confirm(15);
    WalkerCoordinator::commit_at_epoch(path(), 16, 2).unwrap();
    assert!(sample(15).is_null());
    assert!(sample(16).is_null());
    site.confirm(16);
    let returned = sample(16);
    assert_eq!(returned, json!({"actor":77, "session":5, "generation":3, "tick":16}));
    assert!(grant(6, 16).is_null());
    runtime::replay_departure(site.a.clone(), 17, 77, 5, 5);
    assert!(sample(16).is_null());
    assert!(grant(6, 16).is_null());
    assert_eq!(WalkerCoordinator::owner_at(path(), 77, 16).unwrap()["epoch"], 3);
    assert_eq!(trace.len(), 4);
    println!("advisory-decisions={}", json!(trace));
}

#[test]
fn advisory_reconnect_cannot_rebind_the_existing_actor() {
    let site = Site::new();
    WalkerCoordinator::request(site.path.clone(), "A", "B", 77, "visitor", 11).unwrap();
    site.stage(&site.b, 1);
    {
        let _guard = site.a.file.transaction().unwrap();
        assert_eq!(advisory_grant(&site, 5, 12).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    }
    assert!(!advisory_grant(&site, 5, 12).unwrap().is_null());
    runtime::replay_departure(site.a.clone(), 13, 77, 6, 5);
    assert!(advisory_grant(&site, 5, 12).unwrap().is_null());
    assert!(advisory_grant(&site, 6, 12).unwrap().is_null());
    assert_eq!(read(&site.a.file).unwrap().operation.unwrap().ended, Some(13));
}

#[test]
fn advisory_commit_before_gateway_notice() {
    // Each run holds the same prepared sample. Withhold all subsequent notices.
    for event in ["unchanged", "busy", "transfer", "departure", "restart"] {
        let mut site = Site::new();
        WalkerCoordinator::request(site.path.clone(), "A", "B", 77, "visitor", 11).unwrap();
        site.stage(&site.b, 1);
        let prepared = advisory_grant(&site, 5, 12).unwrap();
        assert_eq!(prepared["generation"], 1);
        let mut guard = None;
        match event {
            "unchanged" => {}
            "busy" => guard = Some(site.a.file.transaction().unwrap()),
            "transfer" => {
                WalkerCoordinator::commit(site.path.clone(), 13).unwrap();
            }
            "departure" => runtime::replay_departure(site.a.clone(), 13, 77, 5, 5),
            "restart" => {
                let generation = site.a.generation;
                drop(std::mem::replace(&mut site.a, site.b.clone()));
                site.a = WalkerCoordinator::open(
                    site.path.clone(),
                    "A".into(),
                    [123; 32],
                    site.dir.join("ledger"),
                    site.dir.join("clock"),
                )
                .unwrap();
                assert_eq!(site.a.generation, generation + 1);
            }
            _ => unreachable!(),
        }

        let mut checked = None;
        let result = with_advisory_grant(&site, 5, 12, |current| {
            if current == &prepared {
                assert_eq!(WalkerCoordinator::try_status(site.path.clone()).unwrap(), json!({"transaction":"busy"}));
                checked = Some(12);
            }
        });
        assert_eq!(checked, (event == "unchanged").then_some(12), "{event}");
        if event == "busy" {
            assert_eq!(result.unwrap_err().kind(), io::ErrorKind::WouldBlock);
            drop(guard);
            assert_eq!(advisory_grant(&site, 5, 12).unwrap(), prepared);
            assert_eq!(checked, None);
        } else {
            assert_eq!(result.unwrap().is_null(), event != "unchanged");
        }
        println!("advisory-dispatch={}", json!([event, prepared, checked]));
    }
}

fn report(name: &str, values: &mut [std::time::Duration]) {
    if values.is_empty() {
        println!("{name} n=0");
        return;
    }
    values.sort_unstable();
    let percentile = |p: usize| values[(values.len() * p).div_ceil(100) - 1].as_micros();
    println!("{name} n={} us p50={} p95={} p99={}", values.len(), percentile(50), percentile(95), percentile(99));
}

// One independent dispatch opportunity per save. Keep the decision fixed so
// contention is the only acceptable reason to discard a prepared sample.
#[test]
#[ignore = "timing experiment, run alone with TMPDIR on the filesystem being measured"]
fn advisory_journal_cost() {
    use std::{
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };

    let site = Site::new();
    WalkerCoordinator::request(site.path.clone(), "A", "B", 77, "visitor", 11).unwrap();
    site.stage(&site.b, 1);
    let prepared = advisory_grant(&site, 5, 12).unwrap();
    assert_eq!(prepared["generation"], 1);
    let attempt = || {
        let mut wrote = false;
        let start = Instant::now();
        let result = with_advisory_grant(&site, 5, 12, |grant| wrote = grant == &prepared);
        let elapsed = start.elapsed();
        match result {
            Ok(grant) => assert_eq!(grant, prepared),
            Err(err) => {
                assert_eq!(err.kind(), io::ErrorKind::WouldBlock);
                assert!(!wrote);
                return (false, elapsed);
            }
        }
        assert!(wrote);
        (true, elapsed)
    };
    let mut idle = Vec::new();
    for _ in 0..500 {
        let (ok, cost) = attempt();
        assert!(ok);
        idle.push(cost);
    }
    report("idle", &mut idle);

    const OFFSETS: [u64; 9] = [0, 100, 250, 500, 1000, 2000, 3000, 5000, 10000];
    const ROUNDS: usize = 50;
    let mut saves = Vec::new();
    let mut accepted = Vec::new();
    let mut busy = Vec::new();
    let mut drops = [0; OFFSETS.len()];
    let mut phases = OFFSETS.map(|_| Vec::new());
    thread::scope(|scope| {
        let (request, requests) = mpsc::channel();
        let (signal, signals) = mpsc::channel();
        let peer = &site.b;
        scope.spawn(move || {
            for () in requests {
                peer.update(|_| {
                    signal.send(Instant::now()).unwrap();
                    Ok(())
                })
                .unwrap();
                signal.send(Instant::now()).unwrap();
            }
        });
        for _ in 0..ROUNDS {
            for (i, delay) in OFFSETS.into_iter().enumerate() {
                request.send(()).unwrap();
                let start = signals.recv().unwrap();
                let wait = Duration::from_micros(delay).saturating_sub(start.elapsed());
                if !wait.is_zero() {
                    thread::sleep(wait);
                }
                phases[i].push(start.elapsed());
                let (ok, cost) = attempt();
                if ok {
                    accepted.push(cost);
                } else {
                    drops[i] += 1;
                    busy.push(cost);
                }
                saves.push(signals.recv().unwrap() - start);
            }
        }
    });
    for (i, offset) in OFFSETS.into_iter().enumerate() {
        report(&format!("offset_us={offset} dropped={}/{}", drops[i], ROUNDS), &mut phases[i]);
    }
    assert_eq!(accepted.len() + busy.len(), ROUNDS * OFFSETS.len());
    report("save", &mut saves);
    report("accepted", &mut accepted);
    report("busy", &mut busy);
    assert_eq!(advisory_grant(&site, 5, 12).unwrap(), prepared);
}

fn returned_site() -> Site {
    let site = Site::new();
    let path = || site.path.clone();
    WalkerCoordinator::request(path(), "A", "B", 77, "visitor", 11).unwrap();
    site.stage(&site.b, 1);
    WalkerCoordinator::commit(path(), 13).unwrap();
    site.confirm(13);
    WalkerCoordinator::request_at_epoch(path(), "B", "A", 77, "visitor", 14, 2).unwrap();
    site.stage(&site.a, 2);
    site.confirm(15);
    WalkerCoordinator::commit_at_epoch(path(), 16, 2).unwrap();
    site.confirm(16);
    site
}

#[test]
fn advisory_only_after_successful_save_under_lock() {
    let site = returned_site();
    let never = |_: &Record| panic!("no durable update");
    site.a.update_observed(|_| Ok(((), false)), never).unwrap();
    assert!(site.a.update_observed::<()>(|_| Err(invalid("cancelled")), never).is_err());
    let advance = |r: &mut Record| {
        confirm_record(r, 17);
        Ok(((), true))
    };
    // A directory in the temporary file's place makes the real save fail before rename.
    let pending = site.dir.join("walker.json.pending");
    fs::create_dir(&pending).unwrap();
    assert!(site.a.update_observed(advance, never).is_err());
    fs::remove_dir(pending).unwrap();
    assert_eq!(advisory_grant(&site, 5, 16).unwrap()["generation"], 3);
    let mut sink = vec![];
    site.a
        .update_observed(advance, |r| {
            assert_eq!(site.b.file.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
            assert_eq!(read(&site.b.file).unwrap().operation.unwrap().confirmed.unwrap().tick, 17);
            for (session, tick) in [(5, 16), (6, 17), (5, 17)] {
                advisory_in_record(&site, r, session, tick, |grant| sink.push(grant.clone())).unwrap();
            }
        })
        .unwrap();
    assert_eq!(sink, [json!({"actor":77,"session":5,"generation":3,"tick":17})]);
    assert_eq!(advisory_grant(&site, 5, 17).unwrap(), sink[0]);

    // A later peer can exclude a separate reader without affecting the completed write.
    let _peer = site.b.file.transaction().unwrap();
    assert_eq!(advisory_grant(&site, 5, 17).unwrap_err().kind(), io::ErrorKind::WouldBlock);
}

#[test]
#[ignore = "timing experiment, run alone with TMPDIR on the filesystem being measured"]
fn advisory_save_cost() {
    use std::time::Instant;

    let site = returned_site();
    let mut inline = Vec::new();
    let mut separate = Vec::new();
    let mut totals = [Vec::new(), Vec::new()];
    let mut sink = Vec::with_capacity(600);
    for tick in 17..617 {
        // ABBA alternates which path goes first in each pair.
        let under_lock = matches!((tick - 17) % 4, 0 | 3);
        let prepared = json!({"actor":77,"session":5,"generation":3,"tick":tick});
        let commit = |grant: &Value| {
            if grant == &prepared {
                sink.push(tick);
            }
        };
        let start = Instant::now();
        let change = |r: &mut Record| {
            confirm_record(r, tick);
            Ok(((), true))
        };
        if under_lock {
            site.a
                .update_observed(change, |r| {
                    let check = Instant::now();
                    advisory_in_record(&site, r, 5, tick, commit).unwrap();
                    inline.push(check.elapsed());
                })
                .unwrap();
        } else {
            site.a.update_if(change).unwrap();
            let check = Instant::now();
            with_advisory_grant(&site, 5, tick, commit).unwrap();
            separate.push(check.elapsed());
        }
        totals[usize::from(under_lock)].push(start.elapsed());
    }
    assert!(sink.into_iter().eq(17..617));
    report("after_save_locked", &mut inline);
    report("separate_check", &mut separate);
    report("total_locked", &mut totals[1]);
    report("total_separate", &mut totals[0]);
}

#[cfg(unix)]
mod history;

#[cfg(unix)]
mod slots;

#[cfg(unix)]
pub(super) fn with_return_world(f: impl FnOnce(&WalkerCoordinator, &WalkerCoordinator, &mut World)) {
    let (site, mut home, _, _) = history::home_at_return(true);
    f(&site.a, &site.b, home.world_mut());
}

#[cfg(target_os = "linux")]
#[test]
fn regional_lease_stops_advertising_a_walker_after_its_last_clone() {
    let mut site = Site::new();
    let duplicate = site.b.lease.file().try_clone().unwrap();
    site.b.write_lease(b"prepared").unwrap();
    let retained = std::mem::replace(&mut site.b, site.a.clone());
    assert!(live(&site.a.file, "B", Some(b"prepared")).unwrap());
    drop(retained);
    assert!(!live(&site.a.file, "B", Some(b"prepared")).unwrap());
    let open = || {
        WalkerCoordinator::open(
            site.path.clone(),
            "B".into(),
            [123; 32],
            site.dir.join("ledger"),
            site.dir.join("clock"),
        )
    };
    let replacement = open().unwrap();
    assert!(!live(&site.a.file, "B", Some(b"prepared")).unwrap());
    drop(duplicate);
    assert!(open().is_err());
    drop(replacement);
    assert!(open().is_ok());
}
