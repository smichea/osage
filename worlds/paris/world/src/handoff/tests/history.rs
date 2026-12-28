// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Compare a full historical query with reusing one validated, immutable leg.
use super::*;
use std::{os::unix::fs::MetadataExt, time::Instant};

#[derive(PartialEq, Eq)]
struct Stamp {
    dev: u64,
    inode: u64,
    len: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}

fn stamp(file: &JournalFile) -> io::Result<Stamp> {
    let m = existing_lock_file(&history_path(file))?.metadata()?;
    Ok(Stamp {
        dev: m.dev(),
        inode: m.ino(),
        len: m.len(),
        modified: (m.mtime(), m.mtime_nsec()),
        changed: (m.ctime(), m.ctime_nsec()),
    })
}

// The coordinator only appends beyond the committed prefix. A stamp can
// invalidate a proof on visible changes, but cannot certify arbitrary contents.
struct Leg {
    key: RequestKey,
    epoch: u64,
    first: u64,
    home_generation: u64,
    controller_generation: u64,
    session: u64,
    bytes: u64,
    stamp: Stamp,
    inherited_through: u64,
    last: WalkerCheckpoint,
}

impl Leg {
    fn prepare(site: &Site) -> io::Result<Self> {
        // Synchronous fixture setup can tolerate transient lock contention.
        // Keep the worker's single nonblocking attempt independent.
        let file = &site.a.file;
        Self::scan_locked(file, &site.a.region, file.routed_transaction()?)
    }

    fn scan(file: &JournalFile, region: &str) -> io::Result<Self> {
        Self::scan_locked(file, region, file.try_transaction()?)
    }

    fn scan_locked(file: &JournalFile, region: &str, guard: crate::journal::JournalGuard) -> io::Result<Self> {
        let rec = {
            let _guard = guard;
            // A durable mark outlives its process. Check the lease before
            // releasing the lock that excludes a competing registration.
            if !live(file, region, None)? {
                return Err(invalid("home is no longer live"));
            }
            read(file)?
        };
        let op = rec.operation.as_ref().ok_or_else(|| invalid("missing operation"))?;
        let first = op.first_target_tick.ok_or_else(|| invalid("pending transfer"))?;
        let session = op.home_session.ok_or_else(|| invalid("missing session"))?;
        if op.target != region || op.home != region || op.ended.is_some() || rec.history_bytes == 0 {
            return Err(invalid("expected a committed return home"));
        }
        let confirmed = op.confirmed.as_ref().ok_or_else(|| invalid("missing home confirmation"))?;
        if confirmed.tick < first || rec.regions.get(region).map(|m| m.generation) != Some(op.home_generation) {
            return Err(invalid("stale home confirmation"));
        }
        let last = WalkerCoordinator::validate_execution(&rec, op, confirmed.tick)?;
        let inherited_through = queue_tail(&last)?;
        let before = stamp(file)?;
        // Validate the captured prefix outside the save lock. A concurrent
        // change to this leg or the byte count invalidates reuse at dispatch.
        visit_receipts(file, rec.history_bytes, op, |_| {})?;
        if stamp(file)? != before {
            return Err(invalid("history changed during validation"));
        }
        Ok(Self {
            key: op.key(),
            epoch: op.source_epoch,
            first,
            session,
            home_generation: op.home_generation,
            controller_generation: op.controller_generation,
            bytes: rec.history_bytes,
            stamp: before,
            inherited_through,
            last,
        })
    }

    fn dispatch(&mut self, site: &Site, rec: &Record, tick: u64, consume: impl FnOnce(&Value)) -> io::Result<Value> {
        let mut eligible = false;
        let binding = checked_advisory(
            site,
            rec,
            self.session,
            tick,
            |op| {
                if rec.context != site.a.context
                    || op.key() != self.key
                    || op.source_epoch != self.epoch
                    || op.first_target_tick != Some(self.first)
                    || op.home_generation != self.home_generation
                    || op.controller_generation != self.controller_generation
                    || rec.history_bytes != self.bytes
                    || tick < self.first
                    || op.confirmed.as_ref().map(|cp| cp.tick) != Some(tick)
                    || self.first <= op.ready_image()?.tick
                    || stamp(&site.a.file)? != self.stamp
                {
                    return Ok(false);
                }
                let current = WalkerCoordinator::validate_execution(rec, op, tick)?;
                let prior = &self.last;
                if current.tick < prior.tick
                    || current.applied < prior.applied
                    || current.namespace != prior.namespace
                    || current.controller != prior.controller
                    || (current.tick == prior.tick && current != *prior)
                    || queue_tail(&current)? < queue_tail(prior)?
                {
                    return Ok(false);
                }
                // Steps already accepted but not yet executed must survive a
                // later save unchanged, even if the worker skipped ticks.
                let spent = (current.applied - prior.applied).min(prior.pending.len() as u64) as usize;
                if !current.pending.starts_with(&prior.pending[spent..]) {
                    return Ok(false);
                }
                eligible = current.applied >= self.inherited_through;
                self.last = current;
                Ok(true)
            },
            |_| {},
        )?;
        // A valid proof stays installed while inherited commands drain.
        if eligible {
            consume(&binding);
        }
        Ok(binding)
    }
}

fn queue_tail(image: &WalkerCheckpoint) -> io::Result<u64> {
    crate::walk_steps::Authority::from_queue(image.applied, &image.pending)
        .map(|steps| steps.admitted_through())
        .ok_or_else(|| invalid("invalid confirmed walking queue"))
}

fn extend(site: &Site, epoch: u64, capture: u64) {
    let (source, target) = if epoch % 2 == 1 { (&site.a, &site.b) } else { (&site.b, &site.a) };
    WalkerCoordinator::request_at_epoch(
        site.path.clone(),
        &source.region,
        &target.region,
        77,
        "visitor",
        capture,
        epoch,
    )
    .unwrap();
    site.stage(target, epoch);
    site.confirm(capture + 1);
    WalkerCoordinator::commit_at_epoch(site.path.clone(), capture + 2, epoch).unwrap();
    site.confirm(capture + 2);
}

// Keep six pending steps across worker restarts. A new scan must derive
// its own boundary from the journal, even if an earlier worker was ready.
fn queued_confirmation(site: &Site, tick: u64, applied: u64) {
    site.a
        .update(|r| {
            confirm_record(r, tick);
            let op = r.operation.as_mut().unwrap();
            let mut cp = op.confirmed.as_ref().unwrap().decode()?;
            cp.applied = applied;
            cp.pending = (1..=6)
                .map(|offset| crate::proto::Stroll {
                    forward: 1.,
                    heading: (applied + offset) as f32 * 0.01,
                    ..Default::default()
                })
                .collect();
            op.confirmed = Some(Image::from(&cp));
            Ok(())
        })
        .unwrap();
}

#[test]
fn advisory_history_restart_rebinds_the_confirmed_queue() {
    let site = returned_site();
    queued_confirmation(&site, 17, 2);
    let mut first = Leg::prepare(&site).unwrap();
    assert_eq!(first.inherited_through, 8);
    let mut writes = vec![];
    for tick in 18..=20 {
        queued_confirmation(&site, tick, (tick - 16) * 2);
        let _guard = site.a.file.transaction().unwrap();
        let rec = read(&site.a.file).unwrap();
        assert!(!first.dispatch(&site, &rec, tick, |_| writes.push(tick)).unwrap().is_null());
    }
    assert_eq!(writes, [20]);
    drop(first);
    let file = JournalFile::shared(site.path.clone()).unwrap();
    let mut restarted = Leg::scan(&file, "A").unwrap();
    assert_eq!(restarted.inherited_through, 14);
    for tick in 21..=23 {
        queued_confirmation(&site, tick, (tick - 16) * 2);
        let _guard = file.transaction().unwrap();
        let rec = read(&file).unwrap();
        restarted.dispatch(&site, &rec, tick, |_| writes.push(tick)).unwrap();
    }
    assert_eq!(writes, [20, 23]);
}

#[test]
fn advisory_history_rejects_rollback_and_rewritten_pending_input() {
    let site = returned_site();
    queued_confirmation(&site, 17, 2);
    let mut proof = Leg::prepare(&site).unwrap();
    queued_confirmation(&site, 20, 8);
    let _guard = site.a.file.transaction().unwrap();
    let rec = read(&site.a.file).unwrap();
    let mut sent = false;
    proof.dispatch(&site, &rec, 20, |_| sent = true).unwrap();
    assert!(sent);
    for (tick, applied, count, rewrite) in
        [(19, 8, 6, false), (20, 8, 6, true), (21, 7, 7, false), (21, 10, 3, false), (21, 10, 6, true)]
    {
        let mut rec = read(&site.a.file).unwrap();
        let op = rec.operation.as_mut().unwrap();
        let mut cp = op.confirmed.as_ref().unwrap().decode().unwrap();
        cp.tick = tick;
        cp.applied = applied;
        cp.pending.resize(count, Default::default());
        if rewrite {
            cp.pending[0].forward = -1.;
        }
        op.confirmed = Some(Image::from(&cp));
        assert!(proof.dispatch(&site, &rec, tick, |_| panic!()).unwrap().is_null());
    }
}

#[test]
fn advisory_history_delayed_worker_loses_session_on_restart_or_replacement() {
    use std::{sync::mpsc, time::Duration};
    for restart in [false, true] {
        let mut site = returned_site();
        queued_confirmation(&site, 17, 2);
        let (sent, published) = mpsc::channel();
        let mut worker = Preparation::start(&site, || {}, move || sent.send(()).unwrap());
        worker.request();
        published.recv_timeout(Duration::from_secs(10)).unwrap();
        queued_confirmation(&site, 20, 8);
        if restart {
            drop(std::mem::replace(&mut site.a, site.b.clone()));
            site.a = WalkerCoordinator::open(
                site.path.clone(),
                "A".into(),
                [123; 32],
                site.dir.join("ledger"),
                site.dir.join("clock"),
            )
            .unwrap();
            assert!(Leg::prepare(&site).is_err());
        } else {
            site.a
                .update(|r| {
                    r.operation.as_mut().unwrap().bind_home_session(10)?;
                    Ok(())
                })
                .unwrap();
            let next = Leg::prepare(&site).unwrap();
            assert_eq!((next.session, next.inherited_through), (10, 14));
        }
        let _guard = site.a.file.transaction().unwrap();
        worker.after_save(&site, &read(&site.a.file).unwrap(), 20, |_| panic!());
        assert!(worker.ready.is_none() && !worker.outstanding);
        drop(_guard);
        worker.stop();
        worker.join();
    }
}

#[test]
fn advisory_history_same_session_return_rejects_an_unread_proof() {
    use std::{sync::mpsc, time::Duration};
    let site = returned_site();
    queued_confirmation(&site, 17, 2);
    let stale = advisory_grant(&site, 5, 17).unwrap();
    let (sent, published) = mpsc::channel();
    let mut worker = Preparation::start(&site, || {}, move || sent.send(()).unwrap());
    worker.request();
    published.recv_timeout(Duration::from_secs(10)).unwrap();
    // Two durable switches while the result is waiting. The original
    // session, home membership, region epoch and transfer history all match.
    let mut lifecycle = vec![stale.clone()];
    for (tick, session) in [(18, 10), (19, 5)] {
        site.a
            .update(|r| {
                r.operation.as_mut().unwrap().bind_home_session(session)?;
                Ok(())
            })
            .unwrap();
        queued_confirmation(&site, tick, (tick - 16) * 2);
        lifecycle.push(advisory_grant(&site, session, tick).unwrap());
    }
    queued_confirmation(&site, 20, 8);
    let mut writes = vec![];
    {
        let _guard = site.a.file.transaction().unwrap();
        let rec = read(&site.a.file).unwrap();
        assert_eq!(rec.operation.as_ref().unwrap().epoch(), 3);
        worker.after_save(&site, &rec, 20, |grant| writes.push(grant.clone()));
    }
    assert!(writes.is_empty(), "old proof authorized {writes:?}");
    assert!(worker.ready.is_none() && !worker.outstanding);
    worker.request();
    published.recv_timeout(Duration::from_secs(10)).unwrap();
    for tick in 21..=23 {
        queued_confirmation(&site, tick, (tick - 16) * 2);
        let _guard = site.a.file.transaction().unwrap();
        worker.after_save(&site, &read(&site.a.file).unwrap(), tick, |grant| writes.push(grant.clone()));
    }
    worker.stop();
    worker.join();
    assert_eq!(writes, [advisory_grant(&site, 5, 23).unwrap()]);
    assert_eq!(stale["generation"], 3);
    assert_eq!(writes[0]["generation"], 5);
    lifecycle.push(writes.remove(0));
    println!("advisory-controller={}", serde_json::json!(lifecycle));
    // Two more regional transfers must preserve both controller changes.
    extend(&site, 3, 24);
    extend(&site, 4, 27);
    let next = Leg::prepare(&site).unwrap();
    assert_eq!((next.controller_generation, next.session), (2, 5));
    assert_eq!(advisory_grant(&site, 5, 29).unwrap()["generation"], 7);
}

#[test]
fn advisory_history_binding_retries_and_generation_exhaustion() {
    let site = returned_site();
    let _guard = site.a.file.transaction().unwrap();
    let mut rec = read(&site.a.file).unwrap();
    let op = rec.operation.as_mut().unwrap();
    assert_eq!(op.controller_generation, 0);
    assert!(serde_json::to_value(&*op).unwrap().get("controller_generation").is_none());
    op.bind_home_session(5).unwrap();
    assert_eq!(op.controller_generation, 0);
    op.bind_home_session(10).unwrap();
    op.bind_home_session(10).unwrap();
    assert_eq!(op.controller_generation, 1);
    op.controller_generation = u64::MAX;
    assert!(op.bind_home_session(5).is_err());
    assert_eq!((op.controller_generation, op.home_session), (u64::MAX, Some(10)));
    assert!(advisory_in_record(&site, &rec, 10, 16, |_| panic!()).unwrap().is_null());
}

// The previous writer accepted only these context formats and ignored
// unknown operation and membership fields. Project its read and rewrite.
fn previous_writer(bytes: &[u8]) -> serde_json::Result<Value> {
    #[derive(Deserialize)]
    enum PreviousFormat {
        #[serde(rename = "osage-paris-walker-handoff/1")]
        Legacy,
        #[serde(rename = "osage-paris-walker-handoff/2")]
        Walker,
        #[serde(rename = "osage-paris-walker-handoff/3")]
        MovingDoor,
    }
    let mut record: Value = serde_json::from_slice(bytes)?;
    serde_json::from_value::<PreviousFormat>(record["context"]["format"].clone())?;
    record["operation"].as_object_mut().unwrap().remove("controller_generation");
    for mark in record["regions"].as_object_mut().unwrap().values_mut() {
        mark.as_object_mut().unwrap().remove("replacement_reader");
    }
    Ok(record)
}

#[test]
fn advisory_history_worker_skips_a_busy_snapshot() {
    let site = returned_site();
    let guard = site.b.file.transaction().unwrap();
    let result = Leg::scan(&site.a.file, &site.a.region);
    assert_eq!(result.err().unwrap().kind(), io::ErrorKind::WouldBlock);
    drop(guard);
    assert_eq!(Leg::prepare(&site).unwrap().session, 5);
}

#[test]
fn advisory_history_old_writer_cannot_erase_a_same_session_return() {
    let site = returned_site();
    let mut proof = Leg::prepare(&site).unwrap();
    let original = fs::read(&site.path).unwrap();
    let legacy = previous_writer(&original).unwrap();
    assert_eq!(legacy["operation"], serde_json::from_slice::<Value>(&original).unwrap()["operation"]);
    assert!(legacy["regions"]["A"].get("replacement_reader").is_none());
    for session in [10, 5] {
        site.a.update(|r| r.operation.as_mut().unwrap().bind_home_session(session)).unwrap();
    }
    let _guard = site.a.file.transaction().unwrap();
    let stored = fs::read(&site.path).unwrap();
    if let Ok(rewritten) = previous_writer(&stored) {
        let rec = serde_json::from_value::<Record>(rewritten).unwrap().upgrade().unwrap();
        let decision = proof.dispatch(&site, &rec, 16, |_| {}).unwrap();
        panic!("old writer accepted replacement and produced {decision}");
    }
    let rec = read(&site.a.file).unwrap();
    assert!(proof.dispatch(&site, &rec, 16, |_| panic!()).unwrap().is_null());
    assert_eq!(advisory_in_record(&site, &rec, 5, 16, |_| {}).unwrap()["generation"], 5);
    assert_eq!(fs::read(&site.path).unwrap(), stored);
}

#[test]
fn advisory_history_replacement_format_requires_the_counter_and_door_binding() {
    let site = returned_site();
    for panel in [false, true] {
        let mut rec = read(&site.a.file).unwrap();
        if panel {
            rec.context.format = Format::MovingDoor;
            rec.context.door_journal = Some(site.dir.join("door.json"));
        }
        let original = serde_json::to_vec(&rec).unwrap();
        let original_format = previous_writer(&original).unwrap()["context"]["format"].clone();
        rec.operation.as_mut().unwrap().bind_home_session(10).unwrap();
        let bytes = serde_json::to_vec(&rec).unwrap();
        assert!(previous_writer(&bytes).is_err());
        let encoded = serde_json::from_slice::<Value>(&bytes).unwrap();
        assert_eq!(
            encoded["context"]["format"],
            if panel { "osage-paris-walker-handoff/5" } else { "osage-paris-walker-handoff/4" }
        );
        let restored = serde_json::from_slice::<Record>(&bytes).unwrap().upgrade().unwrap();
        assert!(restored.context == rec.context);
        assert_eq!(serde_json::to_vec(&restored).unwrap(), bytes);
        for change in ["missing", "zero", "session", "downgrade", "door"] {
            let mut value = encoded.clone();
            match change {
                "missing" => {
                    value["operation"].as_object_mut().unwrap().remove("controller_generation");
                }
                "zero" => value["operation"]["controller_generation"] = json!(0),
                "session" => value["operation"]["home_session"] = Value::Null,
                "downgrade" => value["context"]["format"] = original_format.clone(),
                _ => value["context"]["door_journal"] = if panel { Value::Null } else { json!("other") },
            }
            assert!(serde_json::from_value::<Record>(value).unwrap().upgrade().is_err(), "{change}");
        }
    }
}

#[test]
#[ignore = "requires OSAGE_PREVIOUS_PARIS_SERVER built before controller generations"]
fn advisory_history_previous_binary_refuses_replacement_before_archiving() {
    let binary = std::env::var_os("OSAGE_PREVIOUS_PARIS_SERVER").unwrap();
    for panel in [false, true] {
        for protected in [false, true] {
            let site = returned_site();
            let history = history_path(&site.a.file);
            let before = fs::read(&history).unwrap();
            let stored = {
                let _guard = site.a.file.transaction().unwrap();
                let mut rec = read(&site.a.file).unwrap();
                if panel {
                    rec.context.format = Format::MovingDoor;
                    rec.context.door_journal = Some(site.dir.join("door.json"));
                }
                let op = rec.operation.as_mut().unwrap();
                op.bind_home_session(10).unwrap();
                op.bind_home_session(5).unwrap();
                let mut stored = serde_json::to_value(&rec).unwrap();
                if !protected {
                    // Reproduce the original additive field under the old format.
                    stored["context"]["format"] = serde_json::to_value(rec.context.format).unwrap();
                }
                site.a.file.save(&stored).unwrap();
                fs::read(&site.path).unwrap()
            };
            let output = std::process::Command::new(&binary)
                .arg("transfer-walker")
                .arg(&site.path)
                .args(["A", "B", "77", "visitor", "17", "3"])
                .output()
                .unwrap();
            let err = String::from_utf8_lossy(&output.stderr);
            let after = fs::read(&site.path).unwrap();
            if protected {
                assert!(!output.status.success() && err.contains("unknown variant"), "{err}");
                assert_eq!(stored, after);
                assert_eq!(fs::read(&history).unwrap(), before);
            } else {
                assert!(output.status.success(), "{err}");
                let value: Value = serde_json::from_slice(&after).unwrap();
                assert_eq!(value["operation"]["capture_tick"], 17);
                assert!(value["operation"].get("controller_generation").is_none());
                assert!(fs::read(&history).unwrap().len() > before.len());
            }
            println!("old writer panel={panel} protected={protected} wrote={}", output.status.success());
        }
    }
}

fn attempt_replacement(site: &Site) -> io::Result<()> {
    site.a.update(|r| r.operation.as_mut().unwrap().bind_home_session(10))
}

fn expect_reader_wait(site: &Site) {
    let before = fs::read(&site.path).unwrap();
    let history = history_path(&site.a.file);
    let receipts = fs::read(&history).unwrap();
    assert_eq!(attempt_replacement(site).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    assert_eq!(fs::read(&site.path).unwrap(), before);
    assert_eq!(fs::read(&history).unwrap(), receipts);
}

#[test]
fn advisory_history_reader_support_is_bound_to_live_membership() {
    let mut site = returned_site();
    let old = site.b.generation;
    drop(std::mem::replace(&mut site.b, site.a.clone()));
    // A perfectly matching mark on disk is insufficient while B is down.
    expect_reader_wait(&site);
    site.b = WalkerCoordinator::open(
        site.path.clone(),
        "B".into(),
        [123; 32],
        site.dir.join("ledger"),
        site.dir.join("clock"),
    )
    .unwrap();
    assert_eq!(site.b.generation, old + 1);
    let mark = &read(&site.a.file).unwrap().regions["B"];
    assert_eq!(mark.replacement_reader, Some(old + 1));
    for announcement in [Some(old), None] {
        site.a
            .update(|r| {
                r.regions.get_mut("B").unwrap().replacement_reader = announcement;
                Ok(())
            })
            .unwrap();
        expect_reader_wait(&site);
        site.confirm(17);
        expect_reader_wait(&site);
    }
    // A save by B itself restores its claim. The guarded write now succeeds.
    site.b.update(|_| Ok(())).unwrap();
    attempt_replacement(&site).unwrap();
    assert_eq!(read(&site.b.file).unwrap().operation.unwrap().controller_generation, 1);
}

#[test]
fn advisory_history_missing_reader_does_not_block_ordinary_handoff() {
    let site = returned_site();
    site.a
        .update(|r| {
            r.regions.get_mut("B").unwrap().replacement_reader = None;
            Ok(())
        })
        .unwrap();
    expect_reader_wait(&site);
    WalkerCoordinator::request_at_epoch(site.path.clone(), "A", "B", 77, "visitor", 17, 3).unwrap();
    site.stage(&site.b, 3);
    // Model an older region's acknowledgement save without reader fields.
    {
        let _guard = site.a.file.transaction().unwrap();
        let legacy = previous_writer(&fs::read(&site.path).unwrap()).unwrap();
        site.a.file.save(&legacy).unwrap();
    }
    assert_eq!(WalkerCoordinator::commit_at_epoch(site.path.clone(), 19, 3).unwrap(), 4);
    site.confirm(19);
    expect_reader_wait(&site);
    let record = read(&site.b.file).unwrap();
    assert_eq!(record.operation.unwrap().owner(), "B");
    assert_eq!(record.regions["B"].replacement_reader, None);
    assert_eq!(record.regions["A"].replacement_reader, Some(site.a.generation));
}

#[test]
fn advisory_history_reader_wait_preserves_both_journal_formats() {
    for panel in [false, true] {
        let mut site = returned_site();
        if panel {
            let door = site.dir.join("door.json");
            for cfg in [&mut site.a, &mut site.b] {
                cfg.context.format = Format::MovingDoor;
                cfg.context.door_journal = Some(door.clone());
            }
        }
        {
            let _guard = site.a.file.transaction().unwrap();
            let mut r = read(&site.a.file).unwrap();
            r.context = site.a.context.clone();
            r.regions.get_mut("B").unwrap().replacement_reader = None;
            site.a.file.save(&r).unwrap();
        }
        expect_reader_wait(&site);
        let mut observed = false;
        site.b.update_observed(|_| Ok(((), false)), |_| observed = true).unwrap();
        assert!(!observed);
        expect_reader_wait(&site);
        site.b.update(|_| Ok(())).unwrap();
        attempt_replacement(&site).unwrap();
        let value: Value = serde_json::from_slice(&fs::read(&site.path).unwrap()).unwrap();
        assert_eq!(
            value["context"]["format"],
            if panel { "osage-paris-walker-handoff/5" } else { "osage-paris-walker-handoff/4" }
        );
        assert!(read(&site.b.file).unwrap().context == site.b.context);
    }
}

#[test]
fn advisory_history_extra_live_reader_must_also_understand_the_journal() {
    let site = returned_site();
    let c = WalkerCoordinator::open(
        site.path.clone(),
        "C".into(),
        [123; 32],
        site.dir.join("ledger"),
        site.dir.join("clock"),
    )
    .unwrap();
    site.a
        .update(|r| {
            r.regions.get_mut("C").unwrap().replacement_reader = None;
            Ok(())
        })
        .unwrap();
    expect_reader_wait(&site);
    drop(c);
    attempt_replacement(&site).unwrap();
}

#[test]
#[ignore = "requires OSAGE_PREVIOUS_PARIS_SERVER built before controller generations"]
fn advisory_history_previous_binary_transfer_clears_reader_claims() {
    let site = returned_site();
    let binary = std::env::var_os("OSAGE_PREVIOUS_PARIS_SERVER").unwrap();
    let output = std::process::Command::new(binary)
        .arg("transfer-walker")
        .arg(&site.path)
        .args(["A", "B", "77", "visitor", "17", "3"])
        .output()
        .unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    let record = read(&site.a.file).unwrap();
    assert_eq!(record.operation.unwrap().capture_tick, 17);
    assert!(record.regions.values().all(|m| m.replacement_reader.is_none()));
    expect_reader_wait(&site);
    site.stage(&site.b, 3);
    assert_eq!(WalkerCoordinator::commit_at_epoch(site.path.clone(), 19, 3).unwrap(), 4);
    site.confirm(19);
    assert!(read(&site.a.file).unwrap().regions.values().all(|m| m.replacement_reader == Some(m.generation)));
}

#[test]
fn advisory_history_rejects_replaced_truncated_and_damaged_receipts() {
    for damage in ["replace", "truncate", "missing"] {
        let site = returned_site();
        let mut leg = Leg::prepare(&site).unwrap();
        let path = history_path(&site.a.file);
        match damage {
            "replace" => {
                let mut bytes = fs::read(&path).unwrap();
                bytes[0] = b'!';
                let replacement = site.dir.join("replacement");
                fs::write(&replacement, bytes).unwrap();
                fs::rename(replacement, &path).unwrap();
            }
            "truncate" => fs::write(&path, b"").unwrap(),
            _ => fs::remove_file(&path).unwrap(),
        }
        let mut writes = 0;
        site.a
            .update_observed(
                |r| {
                    confirm_record(r, 17);
                    Ok(((), true))
                },
                |r| {
                    assert!(advisory_in_record(&site, r, 5, 17, |_| panic!()).is_err());
                    let result = leg.dispatch(&site, r, 17, |_| writes += 1);
                    assert!(result.is_err() || result.unwrap().is_null());
                },
            )
            .unwrap();
        assert_eq!(writes, 0);
        assert!(Leg::prepare(&site).is_err());
        assert_eq!(read(&site.a.file).unwrap().operation.unwrap().confirmed.unwrap().tick, 17);
    }
}

#[test]
fn advisory_history_binds_the_return_and_rechecks_the_confirmation() {
    let site = returned_site();
    let mut leg = Leg::prepare(&site).unwrap();
    {
        let _guard = site.a.file.transaction().unwrap();
        let mut r = read(&site.a.file).unwrap();
        assert_eq!(leg.dispatch(&site, &r, 16, |_| {}).unwrap(), advisory_in_record(&site, &r, 5, 16, |_| {}).unwrap());
        assert!(leg.dispatch(&site, &r, 15, |_| panic!()).unwrap().is_null());
        r.operation.as_mut().unwrap().confirmed.as_mut().unwrap().data.clear();
        assert!(leg.dispatch(&site, &r, 16, |_| panic!()).is_err());
    }
    extend(&site, 3, 17);
    extend(&site, 4, 20);
    let mut next = Leg::prepare(&site).unwrap();
    let _guard = site.a.file.transaction().unwrap();
    let r = read(&site.a.file).unwrap();
    assert!(leg.dispatch(&site, &r, 22, |_| panic!()).unwrap().is_null());
    assert_eq!(next.dispatch(&site, &r, 22, |_| {}).unwrap()["generation"], 5);
}

#[test]
#[ignore = "timing experiment, run alone with TMPDIR on the filesystem being measured"]
fn advisory_history_cost() {
    let site = returned_site();
    let mut epoch = 3;
    let mut tick = 16;
    for receipts in [1, 15, 63, 255] {
        while epoch < receipts + 2 {
            extend(&site, epoch, tick + 1);
            tick += 3;
            epoch += 1;
        }
        let start = Instant::now();
        let mut leg = Leg::prepare(&site).unwrap();
        println!("receipts={receipts} prepare_us={}", start.elapsed().as_micros());
        let mut full = Vec::with_capacity(100);
        let mut reuse = Vec::with_capacity(100);
        for i in 0..100 {
            tick += 1;
            site.a
                .update_observed(
                    |r| {
                        confirm_record(r, tick);
                        Ok(((), true))
                    },
                    |r| {
                        let mut measure = |cached| {
                            let start = Instant::now();
                            let mut wrote = false;
                            let sink = |_: &Value| wrote = true;
                            let grant = if cached {
                                leg.dispatch(&site, r, tick, sink)
                            } else {
                                advisory_in_record(&site, r, 5, tick, sink)
                            }
                            .unwrap();
                            let elapsed = start.elapsed();
                            assert!(wrote);
                            if cached {
                                reuse.push(elapsed);
                            } else {
                                full.push(elapsed);
                            }
                            grant
                        };
                        assert_eq!(measure(i % 2 == 0), measure(i % 2 != 0));
                    },
                )
                .unwrap();
        }
        report("full", &mut full);
        report("reuse", &mut reuse);
    }
}

// One outstanding scan, including its unread result. No sample or checkpoint
// waits in a queue. Only a later save may consume a proof.
struct Preparation {
    requests: Option<std::sync::mpsc::SyncSender<()>>,
    results: Option<std::sync::mpsc::Receiver<io::Result<Leg>>>,
    worker: std::thread::JoinHandle<()>,
    outstanding: bool,
    ready: Option<Leg>,
}

impl Preparation {
    fn start(
        site: &Site,
        mut before_publish: impl FnMut() + Send + 'static,
        published: impl Fn() + Send + 'static,
    ) -> Self {
        use std::{sync::mpsc::sync_channel, thread};
        // Do not keep the region's membership lease alive through a slow read.
        let file = site.a.file.clone();
        let region = site.a.region.clone();
        let (requests, jobs) = sync_channel(1);
        let (output, results) = sync_channel(1);
        let worker = thread::spawn(move || {
            while jobs.recv().is_ok() {
                let proof = Leg::scan(&file, &region);
                before_publish();
                if output.try_send(proof).is_err() {
                    break;
                }
                published();
            }
        });
        Self { requests: Some(requests), results: Some(results), worker, outstanding: false, ready: None }
    }

    // Call after releasing the save lock. Even a failed or stale scan is
    // replaced only on demand, using the latest journal rather than a backlog.
    fn request(&mut self) {
        if self.ready.is_none() && !self.outstanding && self.requests.as_ref().is_some_and(|tx| tx.try_send(()).is_ok())
        {
            self.outstanding = true;
        }
    }

    fn after_save(&mut self, site: &Site, rec: &Record, tick: u64, consume: impl FnOnce(&Value)) {
        let Some(results) = &self.results else { return };
        if self.outstanding {
            match results.try_recv() {
                Ok(result) => {
                    self.outstanding = false;
                    self.ready = result.ok();
                }
                Err(std::sync::mpsc::TryRecvError::Empty) => return,
                Err(std::sync::mpsc::TryRecvError::Disconnected) => return self.stop(),
            }
        }
        if let Some(leg) = &mut self.ready
            && !matches!(leg.dispatch(site, rec, tick, consume), Ok(grant) if !grant.is_null())
        {
            self.ready = None;
        }
    }

    fn stop(&mut self) {
        self.results = None;
        self.requests = None;
        self.ready = None;
        self.outstanding = false;
    }

    // Only the teardown owner joins. No journal lock is held here.
    fn join(mut self) {
        self.stop();
        self.worker.join().unwrap();
    }
}

fn save_sample(site: &Site, prep: &mut Preparation, tick: u64, writes: &mut Vec<u64>) -> Value {
    let mut decision = None;
    let mut epoch = 0;
    site.a
        .update_observed(
            |r| {
                confirm_record(r, tick);
                Ok(((), true))
            },
            |r| {
                epoch = r.operation.as_ref().unwrap().epoch();
                prep.after_save(site, r, tick, |grant| {
                    writes.push(grant["tick"].as_u64().unwrap());
                    decision = Some(grant.clone());
                });
            },
        )
        .unwrap();
    prep.request();
    json!([tick, epoch, decision])
}

#[test]
fn advisory_history_worker_rechecks_delayed_results_and_stops() {
    use std::{sync::mpsc, time::Duration};
    let site = returned_site();
    let (arrive, prepared) = mpsc::channel();
    let (release, resume) = mpsc::channel();
    let (sent, published) = mpsc::channel();
    let limit = Duration::from_secs(10);
    let mut prep = Preparation::start(
        &site,
        move || {
            arrive.send(()).unwrap();
            resume.recv_timeout(limit).unwrap();
        },
        move || sent.send(()).unwrap(),
    );
    let mut trace = Vec::new();
    let mut writes = vec![];
    prep.request();
    prepared.recv_timeout(limit).unwrap();
    // The scan for epoch 3 is complete but cannot return its proof yet.
    for tick in 17..81 {
        trace.push(save_sample(&site, &mut prep, tick, &mut writes));
    }
    extend(&site, 3, 81);
    extend(&site, 4, 84);
    assert!(writes.is_empty());
    assert!(prep.outstanding);
    release.send(()).unwrap();
    published.recv_timeout(limit).unwrap();
    trace.push(save_sample(&site, &mut prep, 87, &mut writes));
    assert!(writes.is_empty());
    // The obsolete completion triggered one fresh scan for epoch 5.
    prepared.recv_timeout(limit).unwrap();
    release.send(()).unwrap();
    published.recv_timeout(limit).unwrap();
    for tick in 88..91 {
        trace.push(save_sample(&site, &mut prep, tick, &mut writes));
    }
    assert_eq!(writes, [88, 89, 90]);

    extend(&site, 5, 91);
    extend(&site, 6, 94);
    trace.push(save_sample(&site, &mut prep, 97, &mut writes));
    prepared.recv_timeout(limit).unwrap();
    prep.stop();
    trace.push(save_sample(&site, &mut prep, 98, &mut writes));
    release.send(()).unwrap();
    prep.join();
    assert!(published.try_recv().is_err());
    assert_eq!(writes, [88, 89, 90]);
    assert_eq!(advisory_grant(&site, 5, 98).unwrap()["generation"], 7);
    println!("advisory-worker={}", json!(trace));
}

#[test]
fn advisory_history_worker_retries_busy_snapshot_and_discards_unread_result() {
    use std::{sync::mpsc, time::Duration};
    let site = returned_site();
    let (sent, published) = mpsc::channel();
    let mut prep = Preparation::start(&site, || {}, move || sent.send(()).unwrap());
    let limit = Duration::from_secs(10);
    {
        let _guard = site.b.file.transaction().unwrap();
        prep.request();
        published.recv_timeout(limit).unwrap();
    }
    let mut writes = vec![];
    save_sample(&site, &mut prep, 17, &mut writes);
    assert!(writes.is_empty());
    published.recv_timeout(limit).unwrap();
    save_sample(&site, &mut prep, 18, &mut writes);
    assert_eq!(writes, [18]);
    extend(&site, 3, 19);
    extend(&site, 4, 22);
    save_sample(&site, &mut prep, 25, &mut writes);
    published.recv_timeout(limit).unwrap();
    prep.stop();
    save_sample(&site, &mut prep, 26, &mut writes);
    prep.join();
    assert_eq!(writes, [18]);
}

pub(super) fn home_at_return(folded: bool) -> (Site, App, WalkerCheckpoint, u64) {
    use crate::walk_steps::shadow;
    return_admitted_home(folded, shadow::admitted_home())
}

fn return_admitted_home(
    folded: bool,
    (home, base, session): (App, WalkerCheckpoint, u64),
) -> (Site, App, WalkerCheckpoint, u64) {
    let mut site = Site::with_manifest(base.manifest.as_slice().try_into().unwrap());
    site.a.fold_confirmations = folded;
    let path = || site.path.clone();
    let principal = &base.controller.per_world_id;
    let image = |_: &Operation, tick| Image::from(&WalkerCheckpoint { tick, ..base.clone() });
    WalkerCoordinator::request(path(), "A", "B", base.actor, principal, 11).unwrap();
    site.stage_images(&site.b, 1, session, image);
    WalkerCoordinator::commit(path(), 13).unwrap();
    site.b
        .update(|r| {
            let op = r.operation.as_mut().unwrap();
            op.confirmed = Some(image(op, 13));
            for m in r.regions.values_mut() {
                m.started = 13;
                m.finished = 13;
            }
            Ok(())
        })
        .unwrap();
    WalkerCoordinator::request_at_epoch(path(), "B", "A", base.actor, principal, 14, 2).unwrap();
    site.stage_images(&site.a, 2, session, image);
    WalkerCoordinator::commit_at_epoch(path(), 16, 2).unwrap();
    site.a
        .update(|r| {
            let op = r.operation.as_mut().unwrap();
            op.confirmed = Some(Image::from(&base));
            let m = r.regions.get_mut("A").unwrap();
            m.started = 16;
            m.finished = 16;
            Ok(())
        })
        .unwrap();

    (site, home, base, session)
}

// A proposed controller is already admitted by the fixture. The request
// names a completed home image and both participating process lifetimes.
#[derive(PartialEq, Eq)]
struct Change {
    key: RequestKey,
    image: Image,
    epoch: u64,
    home_generation: u64,
    peer_generation: u64,
    controller_generation: u64,
    session: u64,
    next: u64,
}

impl Change {
    fn capture(site: &Site, rec: &Record, next: u64) -> io::Result<Self> {
        let op = rec.operation.as_ref().ok_or_else(|| invalid("no active walker"))?;
        let session = op.home_session.ok_or_else(|| invalid("no admitted controller"))?;
        if op.home != site.a.region
            || op.target != op.home
            || op.source != site.b.region
            || op.first_target_tick.is_none()
            || op.ended.is_some()
            || next == session
            || next == 0
        {
            return Err(invalid("expected a different controller on a committed return"));
        }
        let image = op.confirmed.as_ref().ok_or_else(|| invalid("missing home confirmation"))?;
        rec.require_replacement_readers(&site.a.file)?;
        if op.batch.is_some()
            || image.tick < op.first_target_tick.unwrap()
            || [&op.source, &op.target].iter().any(|name| {
                let mark = &rec.regions[*name];
                mark.started != image.tick || mark.finished != image.tick
            })
        {
            return Err(io::Error::new(io::ErrorKind::WouldBlock, "walker tick still in progress"));
        }
        op.check(&image.decode()?)?;
        Ok(Self {
            key: op.key(),
            image: image.clone(),
            epoch: op.epoch(),
            home_generation: op.home_generation,
            peer_generation: rec.regions[&op.source].generation,
            controller_generation: op.controller_generation,
            session,
            next,
        })
    }

    fn prepare(site: &Site, next: u64) -> io::Result<Self> {
        site.a.update_if(|r| Ok((Self::capture(site, r, next)?, false)))
    }

    fn apply(&self, site: &Site, world: &mut World) -> io::Result<()> {
        self.apply_observed(site, world, |_, _| {})
    }

    fn apply_observed(&self, site: &Site, world: &mut World, saved: impl FnOnce(&World, &Record)) -> io::Result<()> {
        use osage_world_module_api::Owner;
        let entity = crate::checkpoint::find_actor(world, self.key.actor)?.ok_or_else(|| invalid("missing walker"))?;
        let local = WalkerCheckpoint::capture(world, entity, world.resource::<osage_world_module_api::Tick>().0)?;
        if Image::from(&local) != self.image || world.get::<Owner>(entity).map(|o| o.0) != Some(self.session) {
            return Err(invalid("local walker changed"));
        }
        site.a.update_observed(
            |r| {
                if Self::capture(site, r, self.next)? != *self {
                    return Err(invalid("stale controller change"));
                }
                r.operation.as_mut().unwrap().bind_home_session(self.next)?;
                Ok(((), true))
            },
            |record| {
                saved(world, record);
                // The world is exclusively borrowed and the journal transaction
                // remains held through this infallible local binding update.
                world.get_mut::<Owner>(entity).unwrap().0 = self.next;
            },
        )
    }
}

fn replacement_after_batch(folded: bool) -> (Site, App, Change) {
    use crate::proto;
    let (site, mut home, _, _) = home_at_return(folded);
    let steps = vec![proto::Stroll { forward: 1., ..Default::default() }; 4];
    runtime::replay_home_step(home.world_mut(), &site.a, &site.b, 17, proto::WalkSteps { first: 1, steps }, |_| {})
        .unwrap();
    runtime::finish_peer(&site.b, 17).unwrap();
    let request = Change::prepare(&site, 10).unwrap();
    let image = request.image.decode().unwrap();
    assert_eq!((image.tick, image.applied, image.pending.len()), (17, 2, 2));
    (site, home, request)
}

// The gateway closes intake on a 30 Hz clock. Empty ticks must advance the
// saved timeline, and duplicate prefixes cannot create extra movement.
fn clocked_replacement(
    site: &Site,
    home: &mut App,
    route: &crate::walk_steps::shadow::advisory::HomeGrant,
    lines: impl Iterator<Item = std::io::Result<String>>,
) {
    use prost::Message as _;
    let mut tail = 0_u64;
    let mut applied = 0_u64;
    for (tick, line) in (17_u64..).zip(lines) {
        let bytes: Vec<Vec<u8>> = serde_json::from_str(&line.unwrap()).unwrap();
        let mut batch = Vec::new();
        for bytes in bytes {
            let packet = crate::proto::WalkSteps::decode(bytes.as_slice()).unwrap();
            let last = packet.first + packet.steps.len() as u64 - 1;
            assert!(last > tail && last <= 24 && last - tail <= 6);
            tail = last;
            assert!((1..=applied + 1).contains(&packet.first));
            assert!(packet.steps.iter().all(|step| step.forward == 1.));
            batch.push((packet, tail));
        }
        site.a.update(|r| runtime::seal(r.operation.as_mut().unwrap(), tick, batch, None)).unwrap();
        runtime::replay_sealed_step(home.world_mut(), &site.a, &site.b, tick, |_| {}).unwrap();
        runtime::finish_peer(&site.b, tick).unwrap();
        let rec = read(&site.a.file).unwrap();
        let image = rec.operation.unwrap().confirmed.unwrap().decode().unwrap();
        assert_eq!((image.tick, image.applied, queue_tail(&image).unwrap()), (tick, tail.min(applied + 2), tail));
        assert!(image.pending.iter().all(|step| step.forward == 1.));
        let pose = (image.applied != applied).then(|| route.check_pose(home.world(), &image, None).1);
        applied = image.applied;
        if tail == 24 {
            Change::prepare(site, 10).unwrap().apply(site, home.world_mut()).unwrap();
            let next = Leg::prepare(site).unwrap();
            assert_eq!((next.session, next.inherited_through), (10, tail));
            assert_eq!(next.last, image);
            assert!(advisory_grant(site, 7, tick).unwrap().is_null());
        }
        println!("clock-frame={}", json!([tick, tail, applied, pose]));
        std::io::stdout().flush().unwrap();
        if tail == 24 {
            return;
        }
    }
    panic!("clock stopped before replacement");
}

// Bind the approval to the journal under the dispatch lock. The home can
// complete another save before the gateway learns about the approval.
#[test]
#[ignore = "child of the live regional gateway trial"]
fn live_gateway_home() {
    use sha2::{Digest, Sha256};
    use std::io::Read;
    let cut = std::env::var("OSAGE_APPROVAL_CUT").unwrap();
    let corner = cut == "browser-long";
    // The live visit takes four rightward steps before the forward prefix.
    let fixture = || {
        if corner {
            crate::walk_steps::shadow::admitted_corner(4. * 1.4 / 60.)
        } else {
            crate::walk_steps::shadow::admitted_home()
        }
    };
    let (site, mut home, base, _) = return_admitted_home(false, fixture());
    let generation = read(&site.a.file).unwrap().operation.unwrap().epoch();
    let route = crate::walk_steps::shadow::advisory::HomeGrant::open(&mut home, base.actor, generation);
    let mut leg = Leg::prepare(&site).unwrap();
    let timed = cut == "browser-timed";
    let long = timed || cut == "browser-long";
    let last_tick = if long { 32 } else { 24 };
    let inherited = if long { 22 } else { 2 };
    let approve = |home: &App, tick, leg: &mut Leg, route: &crate::walk_steps::shadow::advisory::HomeGrant| {
        let mut approval = None;
        let _guard = site.a.file.transaction().unwrap();
        let rec = read(&site.a.file).unwrap();
        let binding = leg
            .dispatch(&site, &rec, tick, |value| {
                assert_eq!(site.b.file.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
                let image = rec.operation.as_ref().unwrap().confirmed.as_ref().unwrap().decode().unwrap();
                let private =
                    route.encode(&image, value["session"].as_u64().unwrap(), value["generation"].as_u64().unwrap());
                assert_eq!(private.is_none(), tick == 20 || tick >= last_tick);
                let (kind, pose) = route.check_pose(home.world(), &image, private.as_deref());
                let journal = Sha256::digest(fs::read(&site.path).unwrap());
                let payload = Sha256::new()
                    .chain_update(kind.to_le_bytes())
                    .chain_update((pose.len() as u64).to_le_bytes())
                    .chain_update(&pose)
                    .chain_update(private.as_deref().unwrap_or_default())
                    .finalize();
                let digest: [u8; 32] = Sha256::new().chain_update(journal).chain_update(payload).finalize().into();
                approval = Some((value.clone(), digest.to_vec(), (tick, kind, pose, private)));
            })
            .unwrap();
        // While inherited steps drain there is only a public pose. Never
        // manufacture an approval or a journal digest for these ticks.
        if long && (22..32).contains(&tick) {
            assert!(approval.is_none());
            assert_eq!(leg.last.pending.len() as u64, 32 - leg.last.applied);
            let (kind, pose) = route.check_pose(home.world(), &leg.last, None);
            return (binding, Vec::new(), (tick, kind, pose, None));
        }
        let approval = approval.unwrap();
        assert_eq!(
            (leg.last.applied, leg.last.pending.len()),
            (
                (tick - 16) * 2,
                if tick == 20 || tick >= last_tick {
                    0
                } else if tick == 21 {
                    inherited as usize
                } else {
                    2
                }
            )
        );
        approval
    };
    if long || cut == "browser" || cut == "browser-clock" {
        use prost::Message as _;
        use std::io::BufRead;
        let (mut reference, _, _) = fixture();
        use osage_world_module_api::{
            Discrete, Replicated, Schema,
            osage_proto::v0::{Component, EntityEnter},
            transform_from_proto,
        };
        let schema = home.world().resource::<Schema>();
        let bundle = schema.bundle().encode_to_vec();
        let world_type = schema.id(crate::types::WORLD).unwrap();
        let ids = home.world().resource::<crate::Ids>();
        let pose = crate::walk_steps::pose(base.applied, transform_from_proto(&base.transform).translation);
        let actor = EntityEnter {
            entity: base.actor,
            snapshot_tick: Some(base.tick),
            components: vec![
                Component { r#type: ids.controller, value: base.controller.encode_to_vec() },
                Component { r#type: ids.walk_pose, value: pose.encode_to_vec() },
            ],
        };
        let world = home.world_mut();
        let section = world
            .query::<(&Replicated, &Discrete)>()
            .iter(world)
            .find_map(|(id, data)| {
                data.0.get(&world_type).map(|value| EntityEnter {
                    entity: id.0,
                    snapshot_tick: Some(base.tick),
                    components: vec![Component { r#type: world_type, value: value.clone() }],
                })
            })
            .unwrap();
        println!(
            "browser-home={}",
            json!([site.path, site.a.file.member_path("A"), bundle, section.encode_to_vec(), actor.encode_to_vec()])
        );
        std::io::stdout().flush().unwrap();
        let mut lines = std::io::stdin().lock().lines();
        if cut == "browser-clock" {
            clocked_replacement(&site, &mut home, &route, lines);
            return;
        }
        // A timed sender offers each growing prefix. Preserve every packet
        // in arrival order when sealing the region tick.
        let read_batch = |lines: &mut std::io::Lines<std::io::StdinLock<'_>>, tick: u64| {
            let bytes: Vec<Vec<u8>> = serde_json::from_str(&lines.next().unwrap().unwrap()).unwrap();
            let count = if timed && tick == 21 {
                24
            } else if (timed && tick > 21) || tick > 32 {
                2
            } else {
                1
            };
            assert_eq!(bytes.len(), count);
            bytes
                .into_iter()
                .enumerate()
                .map(|(index, bytes)| {
                    let packet = crate::proto::WalkSteps::decode(bytes.as_slice()).unwrap();
                    let last = packet.first + packet.steps.len() as u64 - 1;
                    if timed && tick >= 21 {
                        let seq = if tick == 21 { 9 } else { 11 + 2 * (tick - 22) };
                        assert_eq!(last, seq + index as u64);
                        if tick == 21 {
                            assert_eq!(packet.first, 9);
                            assert!(packet.steps.iter().all(|s| s.forward == 1.));
                        } else {
                            assert!((11..=seq).contains(&packet.first));
                            assert!(packet.steps.iter().all(|s| s.forward == -1.));
                        }
                    }
                    (packet, last)
                })
                .collect::<Vec<_>>()
        };
        for tick in 17..=21 {
            let batch = read_batch(&mut lines, tick);
            let packet = &batch.last().unwrap().0;
            assert_eq!(packet.first, 1 + (tick - 17) * 2);
            assert_eq!(
                packet.steps.len(),
                if tick == 20 {
                    2
                } else if tick == 21 {
                    inherited as usize + 2
                } else {
                    4
                }
            );
            let expected = crate::walk_steps::shadow::reference_step(&mut reference, packet);
            site.a.update(|r| runtime::seal(r.operation.as_mut().unwrap(), tick, batch, None)).unwrap();
            runtime::replay_sealed_step(home.world_mut(), &site.a, &site.b, tick, |rec| {
                let image = rec.operation.as_ref().unwrap().confirmed.as_ref().unwrap().decode().unwrap();
                assert_eq!(image, expected);
            })
            .unwrap();
            runtime::finish_peer(&site.b, tick).unwrap();
            let result = approve(&home, tick, &mut leg, &route);
            println!("browser-frame={}", json!(result));
            std::io::stdout().flush().unwrap();
        }
        // Let the last private frame leave before replacing this controller.
        assert_eq!(lines.next().unwrap().unwrap(), "replace");
        Change::prepare(&site, 10).unwrap().apply(&site, home.world_mut()).unwrap();
        let rec = read(&site.a.file).unwrap();
        let op = rec.operation.as_ref().unwrap();
        assert_eq!((op.home_session, op.controller_generation), (Some(10), 1));
        assert_eq!(op.confirmed.as_ref().unwrap().decode().unwrap(), leg.last);
        assert!(advisory_grant(&site, 7, 21).unwrap().is_null());
        let next = advisory_grant(&site, 10, 21).unwrap();
        assert_eq!(next["generation"], 4);
        println!("browser-replaced={next}");
        std::io::stdout().flush().unwrap();
        let mut successor = Leg::prepare(&site).unwrap();
        assert_eq!((successor.session, successor.inherited_through), (10, 10 + inherited));
        let current =
            route.successor(home.world(), &successor.last, successor.session, next["generation"].as_u64().unwrap());
        for tick in 22..=if corner { 53 } else { last_tick } {
            let batch = read_batch(&mut lines, tick);
            let packet = &batch.last().unwrap().0;
            let first = 11 + (tick - 22) * 2;
            if !timed && tick <= 32 {
                assert_eq!(packet.first, first);
                assert_eq!(
                    packet.steps.len(),
                    if long {
                        (33 - first) as usize
                    } else if tick == 24 {
                        2
                    } else {
                        4
                    }
                );
            }
            // The new client starts at the last public acknowledgement.
            // Its retry of 11 and 12 conflicts with the original forward pair.
            let reference_packet = if tick > 32 {
                use crate::proto::{Stroll, WalkSteps};
                let stride = |seq| {
                    if seq <= 56 {
                        Stroll { right: 1., ..Default::default() }
                    } else {
                        Stroll { forward: 1., ..Default::default() }
                    }
                };
                for (i, (packet, last)) in batch.iter().enumerate() {
                    assert_eq!(*last, first + i as u64);
                    assert!((33..=first).contains(&packet.first));
                    assert_eq!(packet.steps, (packet.first..=*last).map(stride).collect::<Vec<_>>());
                }
                WalkSteps { first, steps: vec![stride(first), stride(first + 1)] }
            } else if long {
                assert!(packet.steps.iter().all(|s| s.forward == -1.));
                assert!(successor.last.pending.iter().all(|s| s.forward == 1.));
                crate::proto::WalkSteps { first, steps: successor.last.pending.clone() }
            } else if tick == 22 {
                assert!(successor.last.pending.iter().all(|s| s.forward == 1.));
                assert!(packet.steps.iter().all(|s| s.forward == -1.));
                crate::proto::WalkSteps { first: 13, steps: packet.steps[2..].to_vec() }
            } else {
                packet.clone()
            };
            let expected = crate::walk_steps::shadow::reference_step(&mut reference, &reference_packet);
            site.a.update(|r| runtime::seal(r.operation.as_mut().unwrap(), tick, batch, None)).unwrap();
            runtime::replay_sealed_step(home.world_mut(), &site.a, &site.b, tick, |rec| {
                let op = rec.operation.as_ref().unwrap();
                assert_eq!(op.home_session, Some(10));
                assert_eq!(op.confirmed.as_ref().unwrap().decode().unwrap(), expected);
            })
            .unwrap();
            runtime::finish_peer(&site.b, tick).unwrap();
            assert!(advisory_grant(&site, 7, tick).unwrap().is_null());
            let result = approve(&home, tick, &mut successor, &current);
            println!("browser-frame={}", json!(result));
            std::io::stdout().flush().unwrap();
        }
        assert_eq!(lines.next().unwrap().unwrap(), "done");
        return;
    }
    let steps = vec![crate::proto::Stroll { forward: 1., ..Default::default() }; 4];
    runtime::replay_home_step(
        home.world_mut(),
        &site.a,
        &site.b,
        17,
        crate::proto::WalkSteps { first: 1, steps },
        |_| {},
    )
    .unwrap();
    runtime::finish_peer(&site.b, 17).unwrap();
    let (grant, digest, frame) = approve(&home, 17, &mut leg, &route);
    let advance = |home: &mut App, tick| {
        let (first, count) = match tick {
            20 => (7, 2), // Repeat the outstanding pair and drain it.
            21 => (9, 4),
            _ => ((tick - 16) * 2 + 1, 2),
        };
        let packet = crate::proto::WalkSteps { first, steps: vec![crate::proto::Stroll::default(); count] };
        runtime::replay_home_step(home.world_mut(), &site.a, &site.b, tick, packet, |rec| {
            let op = rec.operation.as_ref().unwrap();
            let image = op.confirmed.as_ref().unwrap().decode().unwrap();
            assert_eq!((op.home_session, image.tick, image.applied), (Some(7), tick, (tick - 16) * 2));
        })
        .unwrap();
        runtime::finish_peer(&site.b, tick).unwrap();
    };
    if cut == "early" {
        advance(&mut home, 18);
    }
    println!("home-grant={}", json!([grant, site.path, site.a.file.member_path("A"), digest, frame]));
    std::io::stdout().flush().unwrap();
    let mut command = [0];
    if cut != "early" {
        std::io::stdin().read_exact(&mut command).unwrap();
        assert_eq!(command, [b'G']);
    }
    let guard = match cut.as_str() {
        "exit" => std::process::exit(SAVED),
        "change" => {
            Change::prepare(&site, 10).unwrap().apply(&site, home.world_mut()).unwrap();
            None
        }
        "advance" => {
            advance(&mut home, 18);
            None
        }
        "rewrite" => {
            let original = fs::read(&site.path).unwrap();
            site.a.update(|_| Ok(())).unwrap();
            assert_eq!(fs::read(&site.path).unwrap(), original);
            None
        }
        "busy" => Some(site.a.file.transaction().unwrap()),
        "live" | "early" => None,
        _ => panic!("unknown gateway cut"),
    };
    println!("home-barrier");
    std::io::stdout().flush().unwrap();
    std::io::stdin().read_exact(&mut command).unwrap();
    drop(guard);
    if command[0] == b'N' {
        assert!(matches!(cut.as_str(), "busy" | "early" | "advance" | "live"));
        let last = if cut == "live" { 19 } else { 21 };
        for tick in 18..=last {
            if tick > 18 || matches!(cut.as_str(), "busy" | "live") {
                advance(&mut home, tick);
            }
            let (grant, digest, frame) = approve(&home, tick, &mut leg, &route);
            println!("home-next={}", json!([grant, digest, frame]));
            std::io::stdout().flush().unwrap();
            std::io::stdin().read_exact(&mut command).unwrap();
            assert_eq!(command, [if tick < last { b'N' } else { b'Q' }]);
        }
    }
    assert_eq!(command, [b'Q']);
}

#[test]
fn advisory_history_failed_replacement_save_preserves_owner_and_retry() {
    use osage_world_module_api::Owner;
    for folded in [false, true] {
        let (site, mut home, request) = replacement_after_batch(folded);
        let entity = crate::checkpoint::find_actor(home.world_mut(), request.key.actor).unwrap().unwrap();
        let before = fs::read(&site.path).unwrap();
        let receipts = fs::read(history_path(&site.a.file)).unwrap();
        let pending = site.dir.join("walker.json.pending");
        fs::create_dir(&pending).unwrap();
        let err = request.apply_observed(&site, home.world_mut(), |_, _| panic!("uncommitted owner")).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::IsADirectory);
        assert_eq!(fs::read(&site.path).unwrap(), before);
        assert_eq!(home.world().get::<Owner>(entity).unwrap().0, request.session);
        assert!(advisory_grant(&site, request.next, 17).unwrap().is_null());
        fs::remove_dir(pending).unwrap();
        request.apply(&site, home.world_mut()).unwrap();
        assert_eq!(home.world().get::<Owner>(entity).unwrap().0, request.next);
        assert!(request.apply(&site, home.world_mut()).is_err());
        let op = read(&site.a.file).unwrap().operation.unwrap();
        assert_eq!(op.controller_generation, 1);
        assert!(op.confirmed.as_ref() == Some(&request.image) && op.batch.is_none());
        assert_eq!(fs::read(history_path(&site.a.file)).unwrap(), receipts);
    }
}

const CHILD: &str = "OSAGE_TEST_EXIT_AFTER_REPLACEMENT";
const SAVED: i32 = 73;

fn replacement_child(root: &std::path::Path, mode: &str) -> std::process::Command {
    let mut command = std::process::Command::new(std::env::current_exe().unwrap());
    command
        .args([
            "--exact",
            "handoff::tests::history::advisory_history_restart_after_replacement_save",
            "--nocapture",
            "--test-threads=1",
        ])
        .env(CHILD, mode)
        .env("TMPDIR", root);
    command
}

#[test]
fn advisory_history_restart_after_replacement_save() {
    use osage_world_module_api::{Owner, Tick};
    if let Ok(mode) = std::env::var(CHILD) {
        let (site, mut home, request) = replacement_after_batch(mode == "folded");
        let entity = crate::checkpoint::find_actor(home.world_mut(), request.key.actor).unwrap().unwrap();
        fs::write(site.dir.join("confirmed.bin"), &request.image.data).unwrap();
        let request = if mode == "mirror" {
            // Hand the mirror lease to the parent before preparing against
            // the new membership. Only the home process exits at the cut.
            use std::io::Read;
            site.b.lease.file().unlock().unwrap();
            println!("mirror-ready={}", site.dir.file_name().unwrap().to_str().unwrap());
            std::io::stdout().flush().unwrap();
            let mut ready = [0];
            std::io::stdin().read_exact(&mut ready).unwrap();
            assert_eq!(ready, [1]);
            Change::prepare(&site, 10).unwrap()
        } else {
            request
        };
        request
            .apply_observed(&site, home.world_mut(), |world, rec| {
                assert_eq!(world.get::<Owner>(entity).unwrap().0, request.session);
                assert_eq!(rec.operation.as_ref().unwrap().home_session, Some(request.next));
                assert_eq!(site.b.file.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
                // Do not run destructors, release leases by process exit.
                std::process::exit(SAVED);
            })
            .unwrap();
        panic!("missing replacement callback");
    }

    for mode in ["separate", "folded"] {
        for home_first in [true, false] {
            let scratch = Site::new();
            let root = scratch.dir.join("child");
            fs::create_dir(&root).unwrap();
            let result = replacement_child(&root, mode).output().unwrap();
            assert_eq!(result.status.code(), Some(SAVED), "{}", String::from_utf8_lossy(&result.stderr));
            let mut entries = fs::read_dir(&root)
                .unwrap()
                .map(|e| e.unwrap().path())
                .filter(|dir| dir.join("confirmed.bin").is_file());
            let dir = entries.next().unwrap();
            assert!(entries.next().is_none());
            let path = dir.join("walker.json");
            let file = JournalFile::shared(path.clone()).unwrap();
            let saved = read(&file).unwrap();
            let op = saved.operation.as_ref().unwrap();
            assert_eq!((op.home_session, op.controller_generation, op.ended), (Some(10), 1, None));
            let confirmed = fs::read(dir.join("confirmed.bin")).unwrap();
            assert_eq!(op.confirmed.as_ref().unwrap().data, confirmed);
            assert!(op.batch.is_none());
            let receipts = fs::read(history_path(&file)).unwrap();
            let mut apps = vec![];
            for region in if home_first { ["A", "B"] } else { ["B", "A"] } {
                let cfg = WalkerCoordinator::open(
                    path.clone(),
                    region.into(),
                    saved.context.manifest,
                    dir.join("ledger"),
                    dir.join("clock"),
                )
                .unwrap();
                let mut app = crate::walk_steps::shadow::region(101);
                app.insert_resource(cfg).insert_resource(Tick(17));
                runtime::install(&mut app);
                app.world_mut().run_schedule(Startup);
                assert!(crate::checkpoint::find_actor(app.world_mut(), op.actor).unwrap().is_none());
                apps.push(app);
            }
            for app in &mut apps {
                app.world_mut().resource_mut::<Tick>().0 = 18;
                app.world_mut().run_schedule(Update);
                assert!(crate::checkpoint::find_actor(app.world_mut(), op.actor).unwrap().is_none());
            }
            let recovered = read(&file).unwrap();
            let stopped = recovered.operation.as_ref().unwrap();
            assert_eq!((stopped.ended, stopped.home_session, stopped.controller_generation), (Some(17), Some(10), 1));
            assert_eq!(stopped.confirmed.as_ref().unwrap().data, confirmed);
            assert!(stopped.batch.is_none());
            assert!(Leg::scan(&file, "A").is_err());
            assert_eq!(fs::read(history_path(&file)).unwrap(), receipts);
            assert!(WalkerCoordinator::owner_at(path.clone(), op.actor, 18).is_err());
            println!("replacement recovery mode={mode} home_first={home_first} ended=17 applied=2 pending=2");
        }
    }
}

#[test]
fn advisory_history_held_proof_cannot_outlive_the_home_lease() {
    let site = returned_site();
    let mut held = Leg::prepare(&site).unwrap();
    queued_confirmation(&site, 17, 2);
    let unchanged = fs::read(&site.path).unwrap();
    assert_eq!(advisory_grant(&site, 5, 17).unwrap()["generation"], 3);
    site.a.lease.file().unlock().unwrap();
    assert!(Leg::prepare(&site).is_err());
    let _guard = site.b.file.transaction().unwrap();
    let rec = read(&site.b.file).unwrap();
    assert!(held.dispatch(&site, &rec, 17, |_| panic!("lost home")).unwrap().is_null());
    assert!(advisory_in_record(&site, &rec, 5, 17, |_| panic!("lost home")).unwrap().is_null());
    assert_eq!(fs::read(&site.path).unwrap(), unchanged);
}

#[test]
fn advisory_history_mirror_survives_home_exit() {
    use osage_world_module_api::{Owner, Tick};
    use std::{
        io::{BufRead, BufReader},
        process::Stdio,
        time::Duration,
    };
    for independent in [false, true] {
        for restart in ["down", "registered", "started"] {
            let scratch = Site::new();
            let root = scratch.dir.join("child");
            fs::create_dir(&root).unwrap();
            let mut child =
                replacement_child(&root, "mirror").stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
            let basename = BufReader::new(child.stdout.take().unwrap())
                .lines()
                .find_map(|line| line.unwrap().split_once("mirror-ready=").map(|(_, name)| name.to_owned()))
                .expect("home did not reach the lease handoff");
            let dir = root.join(basename);
            let path = dir.join("walker.json");
            let file = JournalFile::shared(path.clone()).unwrap();
            let saved = read(&file).unwrap();
            let op = saved.operation.as_ref().unwrap();
            let open = |region: &str| {
                WalkerCoordinator::open(
                    path.clone(),
                    region.into(),
                    saved.context.manifest,
                    dir.join("ledger"),
                    dir.join("clock"),
                )
                .unwrap()
            };
            let mut mirror = crate::walk_steps::shadow::region(101);
            mirror.insert_resource(open("B").with_independent_peer(independent)).insert_resource(Tick(17));
            runtime::install(&mut mirror);
            mirror.world_mut().run_schedule(Startup);
            let entity = crate::checkpoint::find_actor(mirror.world_mut(), op.actor).unwrap().unwrap();
            assert!(mirror.world().get::<Owner>(entity).is_none());
            let image = WalkerCheckpoint::capture(mirror.world(), entity, 17).unwrap();
            assert!(op.confirmed.as_ref() == Some(&Image::from(&image)));
            let prior = Leg::scan(&file, "A").unwrap();
            assert_eq!((prior.session, prior.inherited_through), (7, 4));
            child.stdin.take().unwrap().write_all(&[1]).unwrap();
            assert_eq!(child.wait().unwrap().code(), Some(SAVED));
            let committed = read(&file).unwrap();
            let changed = committed.operation.as_ref().unwrap();
            assert_eq!((changed.home_session, changed.controller_generation, changed.ended), (Some(10), 1, None));
            assert!(!live(&file, "A", None).unwrap());
            assert!(Leg::scan(&file, "A").is_err(), "proof issued after home exit");
            let mut home = crate::walk_steps::shadow::region(201);
            if restart != "down" {
                home.insert_resource(open("A")).insert_resource(Tick(17));
                runtime::install(&mut home);
                if restart == "started" {
                    home.world_mut().run_schedule(Startup);
                }
                assert!(Leg::scan(&file, "A").is_err());
            }
            assert!(mirror.world().get_entity(entity).is_ok());
            mirror.world_mut().resource_mut::<Tick>().0 = 18;
            mirror.world_mut().run_schedule(Update);
            assert!(crate::checkpoint::find_actor(mirror.world_mut(), op.actor).unwrap().is_none());
            let deadline = Instant::now() + Duration::from_secs(5);
            let retired = loop {
                let r = read(&file).unwrap();
                if r.regions["B"].finished == 18 {
                    break r;
                }
                assert!(Instant::now() < deadline, "mirror did not finish tick 18");
                std::thread::sleep(Duration::from_millis(2));
            };
            let ended = retired.operation.unwrap();
            assert_eq!(ended.ended, Some(if restart == "started" { 17 } else { 18 }));
            assert!(ended.confirmed == op.confirmed && ended.batch.is_none());
            assert!(WalkerCoordinator::owner_at(path.clone(), op.actor, 18).is_err());
            assert!(Leg::scan(&file, "A").is_err());
            let row = |operation: &Operation| {
                json!({"actor":operation.actor, "session":operation.home_session,
                "generation":operation.epoch().checked_add(operation.controller_generation).unwrap(), "tick":image.tick})
            };
            println!("advisory-retired={}", json!([independent, restart, row(op), row(&ended)]));
        }
    }
}

#[test]
fn advisory_history_sealed_steps_finish_before_replacement() {
    use crate::{proto, walk_steps::shadow};
    use osage_world_module_api::Owner;
    for folded in [false, true] {
        let (site, mut home, base, session) = home_at_return(folded);
        let (mut reference, _, _) = shadow::admitted_home();
        runtime::finish_peer(&site.b, base.tick).unwrap();
        let pending = Change::prepare(&site, 10).unwrap();
        let entity = crate::checkpoint::find_actor(home.world_mut(), base.actor).unwrap().unwrap();
        let forward = proto::Stroll { forward: 1., ..Default::default() };
        let packet = proto::WalkSteps { first: 1, steps: vec![forward; 4] };
        let expected = shadow::reference_step(&mut reference, &packet);
        site.a.update(|r| runtime::seal(r.operation.as_mut().unwrap(), 17, vec![(packet, 4)], None)).unwrap();
        let sealed = fs::read(&site.path).unwrap();
        assert_eq!(pending.apply(&site, home.world_mut()).unwrap_err().kind(), io::ErrorKind::WouldBlock);
        assert_eq!(attempt_replacement(&site).unwrap_err().kind(), io::ErrorKind::WouldBlock);
        assert_eq!(fs::read(&site.path).unwrap(), sealed);
        assert_eq!(home.world().get::<Owner>(entity).unwrap().0, session);
        runtime::replay_sealed_step(home.world_mut(), &site.a, &site.b, 17, |rec| {
            let op = rec.operation.as_ref().unwrap();
            assert!(op.batch.is_none());
            assert_eq!(op.home_session, Some(session));
            assert_eq!(op.confirmed.as_ref().unwrap().decode().unwrap(), expected);
        })
        .unwrap();
        assert!(Change::prepare(&site, 10).is_err());
        runtime::finish_peer(&site.b, 17).unwrap();
        assert!(pending.apply(&site, home.world_mut()).is_err());
        Change::prepare(&site, 10).unwrap().apply(&site, home.world_mut()).unwrap();
        assert_eq!(home.world().get::<Owner>(entity).unwrap().0, 10);
        // Conflicting retries for inherited steps 3 and 4 cannot replace
        // their original values. Only the new suffix 5 and 6 is appended.
        let back = proto::Stroll { forward: -1., ..Default::default() };
        let retry = proto::WalkSteps { first: 3, steps: vec![back; 4] };
        let expected = shadow::reference_step(&mut reference, &proto::WalkSteps { first: 5, steps: vec![back; 2] });
        runtime::replay_home_step(home.world_mut(), &site.a, &site.b, 18, retry, |rec| {
            let op = rec.operation.as_ref().unwrap();
            let image = op.confirmed.as_ref().unwrap().decode().unwrap();
            assert_eq!((op.home_session, op.controller_generation), (Some(10), 1));
            assert_eq!(image.applied, 4);
            assert_eq!(image.pending, [back; 2]);
            assert_eq!(image, expected);
        })
        .unwrap();
    }
}

#[test]
fn advisory_history_replacement_requires_the_same_local_and_regional_tick() {
    use osage_world_module_api::{Owner, Tick};
    let (site, mut home, base, session) = home_at_return(false);
    runtime::finish_peer(&site.b, base.tick).unwrap();
    let pending = Change::prepare(&site, 10).unwrap();
    let entity = crate::checkpoint::find_actor(home.world_mut(), base.actor).unwrap().unwrap();
    let unchanged = fs::read(&site.path).unwrap();
    home.world_mut().resource_mut::<Tick>().0 += 1;
    assert!(pending.apply(&site, home.world_mut()).is_err());
    home.world_mut().resource_mut::<Tick>().0 = base.tick;
    assert_eq!(fs::read(&site.path).unwrap(), unchanged);
    WalkerCoordinator::request_at_epoch(site.path.clone(), "A", "B", base.actor, &base.controller.per_world_id, 17, 3)
        .unwrap();
    site.stage_images(&site.b, 3, session, |_, tick| Image::from(&WalkerCheckpoint { tick, ..base.clone() }));
    WalkerCoordinator::commit_at_epoch(site.path.clone(), 19, 3).unwrap();
    let moved = fs::read(&site.path).unwrap();
    assert!(pending.apply(&site, home.world_mut()).is_err());
    assert_eq!(fs::read(&site.path).unwrap(), moved);
    assert_eq!(home.world().get::<Owner>(entity).unwrap().0, session);
}

#[test]
fn advisory_history_replacement_request_cannot_cross_restart_or_session_return() {
    let (mut site, mut home, base, session) = home_at_return(false);
    runtime::finish_peer(&site.b, base.tick).unwrap();
    let pending = Change::prepare(&site, 10).unwrap();
    drop(std::mem::replace(&mut site.b, site.a.clone()));
    site.b = WalkerCoordinator::open(
        site.path.clone(),
        "B".into(),
        base.manifest.as_slice().try_into().unwrap(),
        site.dir.join("ledger"),
        site.dir.join("clock"),
    )
    .unwrap();
    let restarted = fs::read(&site.path).unwrap();
    assert!(pending.apply(&site, home.world_mut()).is_err());
    assert_eq!(fs::read(&site.path).unwrap(), restarted);
    let stale = Change::prepare(&site, 10).unwrap();
    for next in [11, session] {
        Change::prepare(&site, next).unwrap().apply(&site, home.world_mut()).unwrap();
    }
    let returned = fs::read(&site.path).unwrap();
    assert!(stale.apply(&site, home.world_mut()).is_err());
    assert_eq!(fs::read(&site.path).unwrap(), returned);
    assert_eq!(advisory_grant(&site, session, 16).unwrap()["generation"], 5);
}

fn home_motion(folded: bool, background: bool) -> Vec<Vec<u8>> {
    use crate::{proto, walk_steps::shadow};
    use std::{sync::mpsc, time::Duration};

    let (site, mut home, base, session) = home_at_return(folded);
    let (mut reference, _, _) = shadow::admitted_home();
    let (ready, waiting) = mpsc::channel();
    let (release, resume) = mpsc::channel();
    let (sent, published) = mpsc::channel();
    let limit = Duration::from_secs(10);
    let mut prep = background.then(|| {
        let mut prep = Preparation::start(
            &site,
            move || {
                ready.send(()).unwrap();
                resume.recv_timeout(limit).unwrap();
            },
            move || sent.send(()).unwrap(),
        );
        prep.request();
        waiting.recv_timeout(limit).unwrap();
        prep
    });
    let generation = read(&site.a.file).unwrap().operation.unwrap().epoch();
    let grant = shadow::advisory::HomeGrant::open(&mut home, base.actor, generation);
    let mut trace = Vec::new();
    let mut writes = vec![];
    let mut images = vec![];
    for tick in 17..=32 {
        if background && tick == 25 {
            release.send(()).unwrap();
            published.recv_timeout(limit).unwrap();
        }
        // A rolling four-stride window overlaps the two retained inputs.
        // Every fourth packet repeats only the outstanding pair and drains it.
        let first = 2 * (tick - 17) + 1;
        let count = if tick % 4 == 0 { 2 } else { 4 };
        let steps = (first..first + count)
            .map(|seq| match seq {
                1..=12 => proto::Stroll { right: 1., ..Default::default() },
                13..=16 => proto::Stroll::default(),
                _ => proto::Stroll { forward: 1., heading: 0.7, ..Default::default() },
            })
            .collect();
        let packet = proto::WalkSteps { first, steps };
        let mut private = None;
        let expected = shadow::reference_step(&mut reference, &packet);
        let mut observed = 0;
        runtime::replay_home_step(home.world_mut(), &site.a, &site.b, tick, packet, |r| {
            observed += 1;
            assert_eq!(site.b.file.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
            if let Some(worker) = &mut prep {
                worker.after_save(&site, r, tick, |binding| {
                    let image = r.operation.as_ref().unwrap().confirmed.as_ref().unwrap().decode().unwrap();
                    assert_eq!(binding["actor"], image.actor);
                    assert_eq!(binding["tick"], image.tick);
                    writes.push(image.tick);
                    private = grant.encode(
                        &image,
                        binding["session"].as_u64().unwrap(),
                        binding["generation"].as_u64().unwrap(),
                    );
                });
            }
        })
        .unwrap();
        assert_eq!(observed, 1);
        if let Some(worker) = &mut prep {
            worker.request();
        }
        let saved = read(&site.a.file).unwrap();
        assert_eq!(saved.regions["A"].finished, tick);
        assert_eq!(saved.regions["B"].finished, tick - 1);
        let op = saved.operation.unwrap();
        assert!(op.batch.is_none());
        let cp = op.confirmed.unwrap();
        assert_eq!(cp.decode().unwrap().applied, 2 * (tick - 16));
        assert_eq!(cp.decode().unwrap(), expected, "folded={folded} worker={background} tick={tick}");
        assert_eq!(expected.pending.len(), if tick % 4 == 0 { 0 } else { 2 });
        assert_eq!(private.is_some(), background && tick >= 25 && tick % 4 != 0);
        let (kind, public) = grant.check_pose(home.world(), &expected, private.as_deref());
        trace.push(json!([tick, kind, public, private]));
        images.push(cp.data);
    }
    if let Some(worker) = prep {
        worker.join();
        assert!(writes.into_iter().eq(25..=32));
        let transfer = same_session_return(&site, &mut home, session);
        println!("advisory-motion={}", json!([folded, base.actor, session, generation, trace, transfer]));
    } else {
        assert!(writes.is_empty());
    }
    images
}

#[test]
fn advisory_history_worker_preserves_home_motion_and_folded_marks() {
    let baseline = home_motion(false, false);
    for (folded, worker) in [(false, true), (true, false), (true, true)] {
        assert_eq!(home_motion(folded, worker), baseline);
    }
}

// Keep the actual local entity and session. The fixture stages stationary
// transfer ticks and resumes the same sequence on the next simulated tick.
fn same_session_return(site: &Site, home: &mut App, session: u64) -> Value {
    use crate::{checkpoint::WalkerRole, proto, walk_steps::shadow};
    let path = || site.path.clone();
    let decision = || {
        let rec = read(&site.a.file).unwrap();
        let op = rec.operation.unwrap();
        assert_eq!(op.home_session, Some(session));
        json!([op.epoch(), op.owner() == op.home, op.first_target_tick.unwrap()])
    };
    let mut decisions = vec![decision()];
    let base = read(&site.a.file).unwrap().operation.unwrap().confirmed.unwrap().decode().unwrap();
    assert_eq!((base.tick, base.applied, base.pending.len()), (32, 32, 0));
    let image = |_: &Operation, tick| Image::from(&WalkerCheckpoint { tick, ..base.clone() });
    site.b
        .update(|r| {
            let peer = r.regions.get_mut("B").unwrap();
            peer.started = 32;
            peer.finished = 32;
            Ok(())
        })
        .unwrap();
    for (from, target, epoch, capture) in [("A", &site.b, 3, 33), ("B", &site.a, 4, 36)] {
        WalkerCoordinator::request_at_epoch(
            path(),
            from,
            &target.region,
            base.actor,
            &base.controller.per_world_id,
            capture,
            epoch,
        )
        .unwrap();
        site.stage_images(target, epoch, session, image);
        let first = capture + 2;
        WalkerCoordinator::commit_at_epoch(path(), first, epoch).unwrap();
        assert!(advisory_grant(site, session, first).unwrap().is_null());
        target
            .update(|r| {
                let op = r.operation.as_mut().unwrap();
                op.confirmed = Some(image(op, first));
                for (name, mark) in &mut r.regions {
                    if target.region == "B" || *name == target.region {
                        mark.started = first;
                        mark.finished = first;
                    }
                }
                Ok(())
            })
            .unwrap();
        decisions.push(decision());
    }
    let binding = advisory_grant(site, session, 38).unwrap();
    let generation = binding["generation"].as_u64().unwrap();
    let returned = read(&site.a.file).unwrap().operation.unwrap().confirmed.unwrap().decode().unwrap();
    returned.install(home.world_mut(), base.actor, &base.controller.per_world_id, WalkerRole::Simulator).unwrap();
    home.world_mut().resource_mut::<osage_world_module_api::Tick>().0 = returned.tick;
    let grant = shadow::advisory::HomeGrant::open(home, base.actor, generation);
    let mut leg = Leg::prepare(site).unwrap();
    let step = proto::Stroll { forward: 1., heading: 0.7, ..Default::default() };
    let packet = proto::WalkSteps { first: 33, steps: vec![step; 4] };
    let mut private = None;
    runtime::replay_home_step(home.world_mut(), &site.a, &site.b, 39, packet, |r| {
        leg.dispatch(site, r, 39, |current| {
            let image = r.operation.as_ref().unwrap().confirmed.as_ref().unwrap().decode().unwrap();
            private = grant.encode(&image, session, current["generation"].as_u64().unwrap());
        })
        .unwrap();
    })
    .unwrap();
    let saved = read(&site.a.file).unwrap().operation.unwrap().confirmed.unwrap().decode().unwrap();
    assert_eq!((saved.applied, saved.pending.len()), (34, 2));
    let bytes = private.unwrap();
    let (kind, public) = grant.check_pose(home.world(), &saved, Some(&bytes));
    assert_eq!(Change::prepare(site, 10).err().unwrap().kind(), io::ErrorKind::WouldBlock);
    runtime::finish_peer(&site.b, saved.tick).unwrap();
    let change = Change::prepare(site, 10).unwrap();
    change.apply(site, home.world_mut()).unwrap();
    let current = advisory_grant(site, change.next, saved.tick).unwrap();
    assert!(advisory_grant(site, session, saved.tick).unwrap().is_null());
    let replacement = shadow::advisory::replacement_motion(
        home,
        &saved,
        &grant,
        change.next,
        current["generation"].as_u64().unwrap(),
    );
    json!([decisions, [saved.tick, kind, public, bytes], replacement])
}

// Feed the browser public checkpoints from real replacements, including
// a full 48-command history assembled from two consecutive packets.
#[test]
#[ignore = "input for the Chromium correction sweep"]
fn browser_inherited_queues() {
    use crate::proto;
    use osage_world_module_api::transform_from_proto;
    let forward = proto::Stroll { forward: 1., ..Default::default() };
    let back = proto::Stroll { forward: -1., ..Default::default() };
    for inherited in [2_u64, 20, 21, 22, 24, 46] {
        let (site, mut home, base, _) = if inherited == 22 {
            return_admitted_home(false, crate::walk_steps::shadow::admitted_corner(0.))
        } else {
            home_at_return(false)
        };
        runtime::finish_peer(&site.b, base.tick).unwrap();
        let end = inherited + 2;
        let packets = (1..=end)
            .step_by(24)
            .map(|first| {
                let last = end.min(first + 23);
                (proto::WalkSteps { first, steps: vec![forward; (last + 1 - first) as usize] }, last)
            })
            .collect();
        site.a.update(|r| runtime::seal(r.operation.as_mut().unwrap(), 17, packets, None)).unwrap();
        let mut poses = Vec::new();
        let mut capture = |rec: &Record| {
            let op = rec.operation.as_ref().unwrap();
            let image = op.confirmed.as_ref().unwrap().decode().unwrap();
            if image.tick > 17 {
                assert_eq!((op.home_session, op.controller_generation), (Some(10), 1));
            }
            assert_eq!(image.applied, end.min(2 * (image.tick - 16)));
            assert_eq!(queue_tail(&image).unwrap(), end);
            assert!(image.pending.iter().all(|step| *step == forward));
            let feet = transform_from_proto(&image.transform).translation;
            assert!((feet.z + image.applied as f32 * 1.4 / 60.).abs() < 0.00001);
            poses.push((image.applied, feet.x, feet.y, feet.z));
        };
        runtime::replay_sealed_step(home.world_mut(), &site.a, &site.b, 17, &mut capture).unwrap();
        runtime::finish_peer(&site.b, 17).unwrap();
        Change::prepare(&site, 10).unwrap().apply(&site, home.world_mut()).unwrap();
        let mut leg = Leg::prepare(&site).unwrap();
        assert_eq!((leg.session, leg.inherited_through), (10, end));
        for first in (3..=end).step_by(2) {
            let tick = 18 + (first - 3) / 2;
            let packet = proto::WalkSteps { first, steps: vec![back; (end + 1 - first).min(24) as usize] };
            runtime::replay_home_step(home.world_mut(), &site.a, &site.b, tick, packet, &mut capture).unwrap();
            runtime::finish_peer(&site.b, tick).unwrap();
            let mut eligible = false;
            let _guard = site.a.file.transaction().unwrap();
            leg.dispatch(&site, &read(&site.a.file).unwrap(), tick, |_| eligible = true).unwrap();
            assert_eq!(eligible, first + 1 >= end);
        }
        println!("browser-queue={}", json!([inherited, poses]));
        if inherited == 22 {
            corner_after_replacement(&site, &mut home, &mut leg);
        }
    }
}

// Compare the browser's default 24-step prefix with a committed home at
// controlled clock phases. An idle key still produces numbered steps.
#[test]
#[ignore = "controlled intake traces for Chromium"]
fn browser_intake_delay() {
    use crate::proto::{Stroll, WalkSteps};
    use osage_world_module_api::transform_from_proto;
    let immediate = (1_u64..=30).map(|hold| (hold, 0, "walk"));
    let later = [22, 23, 24, 30].into_iter().flat_map(|hold| {
        [1, 4, 11, 12]
            .into_iter()
            .flat_map(move |wait| ["walk", "neutral", "silent"].into_iter().map(move |mode| (hold, wait, mode)))
    });
    for (hold, wait, mode) in immediate.chain(later) {
        let (site, mut home, base, _) = home_at_return(false);
        runtime::finish_peer(&site.b, base.tick).unwrap();
        let stride =
            |number| Stroll { forward: if number <= hold || mode == "walk" { 1. } else { 0. }, ..Default::default() };
        let mut tick = base.tick;
        let mut applied = 0;
        let mut poses = Vec::new();
        let mut packets = Vec::new();
        let mut advance = |batch| {
            tick += 1;
            site.a.update(|r| runtime::seal(r.operation.as_mut().unwrap(), tick, batch, None)).unwrap();
            runtime::replay_sealed_step(home.world_mut(), &site.a, &site.b, tick, |_| {}).unwrap();
            runtime::finish_peer(&site.b, tick).unwrap();
            let image = read(&site.a.file).unwrap().operation.unwrap().confirmed.unwrap().decode().unwrap();
            let p = transform_from_proto(&image.transform).translation;
            poses.push((image.applied, p.x, p.y, p.z));
            image
        };
        for _ in 0..(hold - 1) / 2 {
            assert_eq!(advance(Vec::new()).applied, 0);
        }
        let mut tail = 0;
        for offset in 0..=wait {
            let mut batch = Vec::new();
            if offset == 0 || mode != "silent" {
                let first = applied + 1;
                let start = if offset == 0 { 1 } else { hold + offset * 2 - 1 };
                for generated in start..=hold + offset * 2 {
                    let last = generated.min(applied + 24);
                    let steps = (first..=last).map(stride).collect();
                    packets.push((first, last));
                    batch.push((WalkSteps { first, steps }, last));
                    tail = last;
                }
            }
            let image = advance(batch);
            applied = tail.min(applied + 2);
            assert_eq!((image.applied, queue_tail(&image).unwrap()), (applied, tail));
            assert_eq!(image.pending, (applied + 1..=tail).map(stride).collect::<Vec<_>>());
        }
        let before = Leg::prepare(&site).unwrap();
        Change::prepare(&site, 10).unwrap().apply(&site, home.world_mut()).unwrap();
        let next = Leg::prepare(&site).unwrap();
        assert_eq!((next.session, next.inherited_through), (10, tail));
        assert_eq!(next.last, before.last);
        let pending = next.last.pending.len();
        let moving = next.last.pending.iter().filter(|s| s.forward == 1.).count();
        let mut final_pose = *poses.last().unwrap();
        while applied < tail {
            tick += 1;
            let retry = WalkSteps {
                first: applied + 1,
                steps: vec![Stroll { forward: -1., ..Default::default() }; (tail - applied) as usize],
            };
            runtime::replay_home_step(home.world_mut(), &site.a, &site.b, tick, retry, |rec| {
                let op = rec.operation.as_ref().unwrap();
                assert_eq!(op.home_session, Some(10));
                let image = op.confirmed.as_ref().unwrap().decode().unwrap();
                applied = tail.min(applied + 2);
                assert_eq!((image.applied, queue_tail(&image).unwrap()), (applied, tail));
                assert_eq!(image.pending, (applied + 1..=tail).map(stride).collect::<Vec<_>>());
                let p = transform_from_proto(&image.transform).translation;
                final_pose = (applied, p.x, p.y, p.z);
            })
            .unwrap();
            runtime::finish_peer(&site.b, tick).unwrap();
        }
        println!("intake-delay={}", json!([hold, wait, mode, packets, poses, pending, moving, final_pose]));
    }
}

// Continue the saved replacement through the browser's right turn. The
// client may repeat longer prefixes, but only two new inputs enter each tick.
fn corner_after_replacement(site: &Site, home: &mut App, leg: &mut Leg) {
    use crate::proto::{Stroll, WalkPose, WalkSteps};
    use osage_world_module_api::transform_from_proto;
    use prost::Message as _;
    assert_eq!((leg.session, leg.last.applied, leg.last.pending.len()), (10, 24, 0));
    let actor = crate::checkpoint::find_actor(home.world_mut(), leg.last.actor).unwrap().unwrap();
    let kind = home.world().resource::<crate::Ids>().walk_pose;
    let mut poses = Vec::new();
    for pair in 1_u64..=21 {
        let tick = leg.last.tick + 1;
        let command = if pair <= 12 {
            Stroll { right: 1., ..Default::default() }
        } else {
            Stroll { forward: 1., ..Default::default() }
        };
        let packet = WalkSteps { first: leg.last.applied + 1, steps: vec![command; 2] };
        runtime::replay_home_step(home.world_mut(), &site.a, &site.b, tick, packet, |_| {}).unwrap();
        runtime::finish_peer(&site.b, tick).unwrap();
        let _guard = site.a.file.transaction().unwrap();
        let mut eligible = false;
        leg.dispatch(site, &read(&site.a.file).unwrap(), tick, |_| eligible = true).unwrap();
        assert!(eligible && leg.last.pending.is_empty());
        assert_eq!(leg.last.applied, 24 + 2 * pair);
        let feet = transform_from_proto(&leg.last.transform).translation;
        let stride = 2. * 1.4 / 60.;
        assert!((feet.x - (0.15 + pair.min(12) as f32 * stride)).abs() < 0.00001);
        assert!((feet.z + (12 + pair.saturating_sub(12)) as f32 * stride).abs() < 0.00001);
        let public = &home.world().get::<osage_world_module_api::Volatile>(actor).unwrap().0[&kind];
        let pose = WalkPose::decode(public.as_slice()).unwrap();
        assert_eq!(pose, crate::walk_steps::pose(leg.last.applied, feet));
        poses.push((pose.applied, pose.x, pose.y, pose.z));
    }
    println!("browser-corner={}", json!(poses));
}
