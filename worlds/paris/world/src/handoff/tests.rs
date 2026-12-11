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
            WalkerCoordinator::open(path.clone(), name.into(), [123; 32], ledger.clone(), clock.clone()).unwrap()
        };
        Self { dir, a: open("A"), b: open("B"), path }
    }

    fn stage(&self, target: &WalkerCoordinator, ack_epoch: u64) {
        target
            .update(|r| {
                let op = r.operation.as_mut().unwrap();
                op.home_session = Some(5);
                let boundary = checkpoint(op, op.boundary_tick());
                op.captured = Some(checkpoint(op, op.capture_tick));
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
                let op = r.operation.as_mut().unwrap();
                op.confirmed = Some(checkpoint(op, tick));
                op.batch = None;
                for m in r.regions.values_mut() {
                    m.started = tick;
                    m.finished = tick;
                }
                Ok(())
            })
            .unwrap();
    }
}

fn checkpoint(op: &Operation, tick: u64) -> Image {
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
    Arc::get_mut(&mut site.a.lease).unwrap().unlock().unwrap();
    Arc::get_mut(&mut site.b.lease).unwrap().unlock().unwrap();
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
            op.home_session = Some(5);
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
    site.a.lease.unlock().unwrap();
    site.b.lease.unlock().unwrap();
    let _observer =
        WalkerCoordinator::open(path(), "observer".into(), [123; 32], site.dir.join("ledger"), site.dir.join("clock"))
            .unwrap();
    site.a.lease.try_lock().unwrap();
    site.b.lease.try_lock().unwrap();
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
