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
                // Equal payloads across legs exercise the epoch in the member ACK.
                let boundary = Image { tick: op.boundary_tick(), data: vec![12, 39] };
                op.captured = Some(Image { tick: op.capture_tick, data: vec![11] });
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
                op.confirmed = Some(Image { tick, data: vec![99] });
                for m in r.regions.values_mut() {
                    m.started = tick;
                    m.finished = tick;
                }
                Ok(())
            })
            .unwrap();
    }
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

#[test]
fn a_v1_inflight_lot_keeps_its_original_home_session_and_epoch_on_upgrade() {
    let mut site = Site::new();
    WalkerCoordinator::request(site.path.clone(), "A", "B", 88, "legacy", 21).unwrap();
    site.stage(&site.b, 1);
    assert_eq!(WalkerCoordinator::commit(site.path.clone(), 23).unwrap(), 2);
    let mut old: Value = serde_json::from_slice(&fs::read(&site.path).unwrap()).unwrap();
    old["context"]["format"] = json!("osage-paris-walker-handoff/1");
    old.as_object_mut().unwrap().remove("history_bytes");
    let obj = old["operation"].as_object_mut().unwrap();
    obj.remove("home");
    obj.remove("home_generation");
    obj.remove("source_epoch");
    let session = obj.remove("home_session").unwrap();
    obj.insert("source_session".into(), session);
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
