// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use std::{
    fs,
    sync::{
        Barrier,
        atomic::{AtomicU64, Ordering},
    },
    thread,
};

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "osage-tag-score-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        for name in ["ledger", "clock", "frames", "other"] {
            fs::write(dir.join(name), []).unwrap();
        }
        Self(dir)
    }

    fn join(&self, region: &str) -> io::Result<TagStore> {
        TagStore::open_regional(
            self.0.join("score"),
            "course".into(),
            region.into(),
            if region == "A" { "B" } else { "A" }.into(),
            self.0.join("ledger"),
            self.0.join("clock"),
            self.0.join("frames"),
        )
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn attempt(actor: u64, sequence: u64) -> Operation<'static> {
    Operation { principal: "sender", epoch: 1, actor, sequence, arguments: b"one" }
}

#[test]
fn concurrent_copies_commit_one_durable_outcome_after_both_find_no_prior_result() {
    for accepted in [true, false] {
        let f = Fixture::new();
        let mut a = f.join("A").unwrap();
        let mut b = f.join("B").unwrap();
        assert_eq!(a.previous(&attempt(10, 1)).unwrap(), None);
        assert_eq!(b.previous(&attempt(10, 1)).unwrap(), None);
        let barrier = Barrier::new(2);
        let commit = |store: &mut TagStore, tick| {
            let op = attempt(10, 1);
            barrier.wait();
            let decision =
                if accepted { Ok((Decision::Tagged, 20, Some("recipient"))) } else { Err("view tick expired") };
            store.commit(&op, tick, decision).unwrap()
        };
        let (first, second) = thread::scope(|threads| {
            let left = threads.spawn(|| commit(&mut a, 12));
            let right = threads.spawn(|| commit(&mut b, 13));
            (left.join().unwrap(), right.join().unwrap())
        });
        assert_eq!(first, second);
        assert_eq!(first.is_ok(), accepted);
        if !accepted {
            assert_eq!(first.as_ref().unwrap_err(), "view tick expired");
        }
        drop((a, b));
        let mut reopened = f.join("A").unwrap();
        assert_eq!(reopened.previous(&attempt(10, 1)).unwrap(), Some(first));
        assert_eq!(reopened.data.players["sender"].outcomes.len(), 1);
        assert_eq!(reopened.data.revision, u64::from(accepted));
        assert_eq!(reopened.state("recipient").times_tagged, u64::from(accepted));
    }
}

#[test]
fn simultaneous_gateways_share_cooldown_score_and_exact_outcomes() {
    let f = Fixture::new();
    let mut a = f.join("A").unwrap();
    let mut b = f.join("B").unwrap();
    let barrier = Barrier::new(2);
    let commit = |store: &mut TagStore, actor: u64| {
        barrier.wait();
        store.commit(&attempt(actor, 1), 12, Ok((Decision::Tagged, 20, Some("recipient")))).unwrap()
    };
    let (left, right) = thread::scope(|threads| {
        let first = threads.spawn(|| commit(&mut a, 10));
        let second = threads.spawn(|| commit(&mut b, 11));
        (first.join().unwrap(), second.join().unwrap())
    });
    assert_ne!(left.is_ok(), right.is_ok());
    assert_eq!(left.as_ref().err().or(right.as_ref().err()).unwrap(), "tag cooldown");
    for (actor, original) in [(10, left), (11, right)] {
        assert_eq!(a.previous(&attempt(actor, 1)).unwrap(), Some(original.clone()));
        assert_eq!(b.commit(&attempt(actor, 1), 30, Ok((Decision::Miss, 0, None))).unwrap(), original);
        let conflict = Operation { arguments: b"changed", ..attempt(actor, 1) };
        assert_eq!(
            b.previous(&conflict).unwrap().unwrap().unwrap_err(),
            "tag sequence reused with different arguments"
        );
    }
    assert_eq!(a.state("recipient").times_tagged, 1);
    assert_eq!(b.state("sender").last_action_revision, 1);
    assert_eq!(
        b.commit(&attempt(11, 2), 15, Ok((Decision::Tagged, 20, Some("recipient")))).unwrap().map(|_| ()),
        Ok(())
    );
    a.refresh(0).unwrap();
    assert_eq!(a.state("recipient").times_tagged, 2);
    assert_eq!(a.state("recipient").last_tag_revision, 2);
}

#[test]
fn replay_after_a_hit_can_overlap_the_recipient_refresh() {
    let f = Fixture::new();
    let mut a = f.join("A").unwrap();
    let mut b = f.join("B").unwrap();
    let rejected = attempt(10, 1);
    let next = attempt(10, 2);
    let reason = "view tick unavailable";
    assert_eq!(a.commit(&rejected, 10, Err(reason)).unwrap(), Err(reason.into()));
    b.refresh(11).unwrap();
    let hit = a.commit(&next, 12, Ok((Decision::Tagged, 20, Some("recipient")))).unwrap().unwrap();
    let bytes = fs::read(a.file.path()).unwrap();
    assert_eq!(b.state("recipient").times_tagged, 0);

    // Keep the periodic reader in its critical section for every lookup.
    let reader = b.file.try_read_transaction().unwrap();
    assert_eq!(a.previous(&rejected).unwrap(), Some(Err(reason.into())));
    assert_eq!(a.previous(&next).unwrap(), Some(Ok(hit)));
    assert_eq!(a.previous(&attempt(10, 3)).unwrap(), None);
    b.refresh_score().unwrap();
    drop(reader);
    let recipient = b.state("recipient");
    assert_eq!((recipient.times_tagged, recipient.last_tag_revision), (1, 1));
    assert_eq!(fs::read(a.file.path()).unwrap(), bytes);
}

#[test]
fn periodic_readers_share_one_transaction_and_commits_wait_for_both_to_leave() {
    let f = Fixture::new();
    let mut a = f.join("A").unwrap();
    let mut b = f.join("B").unwrap();
    let first = a.file.try_read_transaction().unwrap();
    b.refresh(1).unwrap(); // Real refresh remains available while A holds its read guard.
    let second = b.file.try_read_transaction().unwrap();
    let op = attempt(10, 1);
    let tag = Ok((Decision::Tagged, 20, Some("recipient")));
    assert_eq!(a.previous(&op).unwrap(), None);
    assert_eq!(a.commit(&op, 10, tag).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    drop(first);
    assert_eq!(a.file.try_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
    drop(second);

    let writer = a.file.try_transaction().unwrap();
    assert_eq!(a.file.try_read_transaction().unwrap_err().kind(), io::ErrorKind::WouldBlock);
    assert_eq!(b.refresh(2).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    assert_eq!(b.state("recipient").times_tagged, 0);
    drop(writer);

    let original = a.commit(&op, 10, tag).unwrap();
    b.refresh(3).unwrap();
    assert_eq!(b.state("recipient").times_tagged, 1);
    assert_eq!(b.state("recipient").last_tag_revision, 1);
    assert_eq!(b.previous(&op).unwrap(), Some(original));
}

#[test]
fn refresh_cannot_observe_the_renamed_score_before_directory_sync() {
    let f = Fixture::new();
    let a = f.join("A").unwrap();
    let mut b = f.join("B").unwrap();
    b.refresh(1).unwrap();
    let writer = a.file.transaction().unwrap();
    let mut replacement = a.file.read::<RegionalRecord>().unwrap().unwrap();
    let op = attempt(10, 1);
    let original = replacement.score.record(&op, 12, Ok((Decision::Tagged, 20, Some("recipient")))).unwrap();
    let pending = f.0.join("score.pending");
    let data = File::create_new(&pending).unwrap();
    serde_json::to_writer(&data, &replacement).unwrap();
    data.sync_all().unwrap();
    drop(data);
    fs::rename(pending, a.file.path()).unwrap();

    // The new revision is visible by filename. The directory has not been synchronized.
    assert_eq!(a.file.read::<RegionalRecord>().unwrap().unwrap().score.revision, 1);
    assert_eq!(b.previous(&op).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    assert_eq!(b.refresh(2).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    assert_eq!(b.state("recipient").times_tagged, 0);
    a.file.sync_directory().unwrap();
    drop(writer);

    b.refresh(3).unwrap();
    assert_eq!(b.state("recipient").times_tagged, 1);
    assert_eq!(b.previous(&op).unwrap(), Some(original));
}

#[test]
fn failed_prepare_and_member_replacement_preserve_operation_keys_and_score() {
    let f = Fixture::new();
    let mut old = f.join("A").unwrap();
    assert!(f.join("A").is_err());
    let step = attempt(10, 1);
    let temp = f.0.join("score.pending");
    fs::create_dir(&temp).unwrap();
    assert!(old.commit(&step, 10, Ok((Decision::Tagged, 20, Some("recipient")))).is_err());
    fs::remove_dir(temp).unwrap();
    let mut peer = f.join("B").unwrap();
    assert!(peer.previous(&step).unwrap().is_none());
    let committed = old.commit(&step, 12, Ok((Decision::Tagged, 20, Some("recipient")))).unwrap().unwrap();

    // Simulate a surviving stale handle after its process lifetime lease was released.
    old.regional.as_ref().unwrap()._lease.unlock().unwrap();
    let mut new = f.join("A").unwrap();
    assert_eq!(new.epoch(), 1);
    assert!(old.commit(&attempt(10, 2), 20, Ok((Decision::Miss, 0, None))).is_err());
    assert!(old.previous(&step).is_err());
    for store in [&mut new, &mut peer] {
        assert_eq!(store.previous(&step).unwrap(), Some(Ok(committed.clone())));
        assert_eq!(store.state("recipient").times_tagged, 1);
    }
}

#[test]
fn evicted_receipts_do_not_reopen_a_sequence_or_cooldown_on_restart() {
    let f = Fixture::new();
    let mut store = f.join("B").unwrap();
    let step = attempt(10, 1);
    assert!(store.commit(&step, 4, Ok((Decision::Miss, 0, None))).unwrap().is_ok());
    for sequence in 2..=65 {
        assert!(store.commit(&attempt(11, sequence), 7, Err("out of view")).unwrap().is_err());
    }
    drop(store);
    let mut store = f.join("A").unwrap();
    assert!(store.previous(&step).unwrap().is_none());
    assert_eq!(
        store.commit(&step, 7, Ok((Decision::Tagged, 20, Some("recipient")))).unwrap().unwrap_err(),
        "tag sequence expired"
    );
    assert_eq!(store.commit(&attempt(12, 1), 6, Ok((Decision::Miss, 0, None))).unwrap().unwrap_err(), "tag cooldown");
    assert_eq!(store.state("sender").last_action_revision, 1);
    assert_eq!(store.state("recipient").times_tagged, 0);
}

#[test]
fn solo_and_regional_formats_and_storage_bindings_are_exclusive() {
    let f = Fixture::new();
    let path = f.0.join("score");
    drop(f.join("A").unwrap());
    assert!(TagStore::open(path.clone(), "course".into()).is_err());
    let before = fs::read(&path).unwrap();
    for (course, region, ledger, clock, history) in [
        ("another", "B", "ledger", "clock", "frames"),
        ("course", "C", "ledger", "clock", "frames"),
        ("course", "B", "other", "clock", "frames"),
        ("course", "B", "ledger", "other", "frames"),
        ("course", "B", "ledger", "clock", "other"),
    ] {
        assert!(
            TagStore::open_regional(
                path.clone(),
                course.into(),
                region.into(),
                "A".into(),
                f.0.join(ledger),
                f.0.join(clock),
                f.0.join(history)
            )
            .is_err()
        );
    }
    assert_eq!(fs::read(&path).unwrap(), before);
    let solo = Fixture::new();
    drop(TagStore::open(solo.0.join("score"), "course".into()).unwrap());
    assert!(solo.join("B").is_err());
}

/// Reference path from 72575f9. Use B's actual transaction and lease, but keep
/// its deserialized journal independent of the candidate reader's cache.
fn reference_refresh(store: &TagStore, data: &mut Journal, tick: u64) -> io::Result<()> {
    if let Some(member) = &store.regional {
        let start = super::super::timing::start();
        let txn = store.file.try_transaction();
        if let (Some(before_us), Err(err)) = (start, &txn) {
            let after_us = super::super::timing::now();
            tracing::trace!(target:"osage_score_read", tick, before_us, after_us, outcome=?err.kind());
        }
        let txn = txn?;
        let begin = start.map(|_| super::super::timing::now());
        *data = store.regional_record(member)?.score;
        let end = begin.map(|_| super::super::timing::now());
        drop(txn);
        if let (Some(before_us), Some(read_us), Some(after_us)) = (start, begin, end) {
            tracing::trace!(target:"osage_score_read", tick, before_us, read_us, after_us,
                epoch=data.epoch, revision=data.revision, outcome="ok");
        }
    }
    Ok(())
}

#[test]
#[ignore = "paired release measurement of regional scoreboard refresh"]
fn regional_score_refresh_cost() {
    use crate::proto::{TagAttempt, tag_attempt::Point};
    use std::time::Instant;

    const PAIRS: usize = 24;
    const UNCHANGED: u64 = 16;
    const PLAYERS: [&str; 6] = ["tag-wire-a", "tag-wire-b", "tag-load-0", "tag-load-1", "tag-load-2", "tag-load-3"];

    fn credit(store: &mut TagStore, index: usize, tick: u64) {
        let sender = index % PLAYERS.len();
        let recipient = (sender + 1) % PLAYERS.len();
        let sequence = 1 + (index / PLAYERS.len()) as u64;
        let epoch = store.epoch();
        let arguments = TagAttempt {
            epoch,
            sequence,
            view_tick: tick - 4,
            origin: Some(Point { x: 52.048 + sender as f32, y: 0.781, z: 66.604 }),
            direction: Some(Point { x: -0.542, y: -0.010, z: -0.8403 }),
        }
        .encode_to_vec();
        let op = Operation {
            principal: PLAYERS[sender],
            epoch,
            actor: 1002 + sender as u64,
            sequence,
            arguments: &arguments,
        };
        let answer = store
            .commit(&op, tick, Ok((Decision::Tagged, 1002 + recipient as u64, Some(PLAYERS[recipient]))))
            .unwrap()
            .unwrap();
        assert_eq!(TagResult::decode(answer.as_slice()).unwrap().revision, index as u64 + 1);
    }

    fn assert_equal(reference: &Journal, reader: &TagStore, writer: &TagStore, revision: usize) {
        let expected = serde_json::to_vec(&writer.data).unwrap();
        assert_eq!(serde_json::to_vec(reference).unwrap(), expected);
        assert_eq!(serde_json::to_vec(&reader.data).unwrap(), expected);
        assert_eq!(reader.data.revision, revision as u64);
        assert_eq!(PLAYERS.iter().map(|p| reader.state(p).times_tagged).sum::<u64>(), revision as u64);
    }

    fn measure(
        reader: &mut TagStore,
        reference: &mut Journal,
        reference_first: bool,
        tick: u64,
        samples: &mut [Vec<u64>; 2],
    ) {
        let order = if reference_first { [0, 1] } else { [1, 0] };
        for mode in order {
            let start = Instant::now();
            if mode == 0 {
                reference_refresh(reader, reference, tick).unwrap();
            } else {
                reader.refresh(tick).unwrap();
            }
            samples[mode].push(start.elapsed().as_nanos() as u64);
        }
    }

    fn summary(samples: &mut [u64]) -> serde_json::Value {
        samples.sort_unstable();
        let n = samples.len();
        let total_ns = samples.iter().sum::<u64>();
        serde_json::json!({
            "calls": n, "p50_ns": samples[(n * 50).div_ceil(100) - 1], "p95_ns": samples[(n * 95).div_ceil(100) - 1],
            "total_ns": total_ns, "calls_per_second": n as f64 * 1e9 / total_ns as f64,
        })
    }

    for retained in [0, 64, 384] {
        let mut unchanged = [Vec::new(), Vec::new()];
        let mut changed = [Vec::new(), Vec::new()];
        let mut seed_sizes = Vec::new();
        let mut changed_sizes = Vec::new();
        for pair in 0..PAIRS {
            let fixture = Fixture::new();
            let mut writer = fixture.join("A").unwrap();
            for index in 0..retained {
                credit(&mut writer, index, 100 + index as u64);
            }
            let mut reader = fixture.join("B").unwrap();
            let mut reference = reader.data.clone();
            reader.refresh(0).unwrap();
            reference_refresh(&reader, &mut reference, 0).unwrap();
            let outcomes: usize = reader.data.players.values().map(|p| p.outcomes.len()).sum();
            assert_eq!(outcomes, retained);
            seed_sizes.push(fs::metadata(reader.path()).unwrap().len());
            for call in 0..UNCHANGED {
                measure(
                    &mut reader,
                    &mut reference,
                    (pair + call as usize).is_multiple_of(2),
                    100 + retained as u64 + call,
                    &mut unchanged,
                );
            }
            assert_equal(&reference, &reader, &writer, retained);
            credit(&mut writer, retained, 100 + retained as u64 + UNCHANGED);
            assert_eq!((reference.revision, reader.data.revision), (retained as u64, retained as u64));
            measure(
                &mut reader,
                &mut reference,
                pair.is_multiple_of(2),
                100 + retained as u64 + UNCHANGED,
                &mut changed,
            );
            assert_equal(&reference, &reader, &writer, retained + 1);
            changed_sizes.push(fs::metadata(reader.path()).unwrap().len());
        }
        println!(
            "\nOSAGE_SCORE_REFRESH {}",
            serde_json::json!({
                "initial_outcomes":retained, "principals":PLAYERS.len(), "pairs":PAIRS, "commits":(retained+1)*PAIRS,
                "initial_revision":retained, "first_new_revision":retained+1,
                "initial_bytes_min_max":[seed_sizes.iter().min(),seed_sizes.iter().max()],
                "changed_bytes_min_max":[changed_sizes.iter().min(),changed_sizes.iter().max()],
                "unchanged":{"reference":summary(&mut unchanged[0]),"candidate":summary(&mut unchanged[1])},
                "first_new_revision_read":{"reference":summary(&mut changed[0]),"candidate":summary(&mut changed[1])},
            })
        );
    }
}

#[test]
fn refresh_rechecks_durable_bytes_and_membership_under_the_transaction() {
    let f = Fixture::new();
    let mut writer = f.join("A").unwrap();
    let mut reader = f.join("B").unwrap();
    writer.commit(&attempt(10, 1), 4, Ok((Decision::Tagged, 20, Some("recipient")))).unwrap().unwrap();
    reader.refresh(4).unwrap();
    let first = reader.state("recipient");
    let original = fs::read(reader.path()).unwrap();
    // A writer can have renamed a record but still be waiting for the directory sync.
    let txn = writer.file.transaction().unwrap();
    assert_eq!(reader.refresh(5).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    drop(txn);
    reader.refresh(6).unwrap();
    assert_eq!(reader.state("recipient"), first);

    let step = attempt(10, 2);
    writer.commit(&step, 8, Ok((Decision::Tagged, 20, Some("recipient")))).unwrap().unwrap();
    assert!(reader.previous(&step).unwrap().unwrap().is_ok());
    assert_eq!(reader.state("recipient").times_tagged, 2);
    let current = fs::read(reader.path()).unwrap();
    // Restore the first record, then the second. A later action read must not
    // let the old refresh key stand for a different in-memory score.
    fs::write(reader.path(), &original).unwrap();
    reader.refresh(9).unwrap();
    assert_eq!(reader.state("recipient"), first);
    fs::write(reader.path(), &current).unwrap();
    reader.refresh(10).unwrap();
    assert_eq!(reader.state("recipient").times_tagged, 2);
    let mut corrupt = current.clone();
    corrupt[0] = b'?';
    fs::write(reader.path(), corrupt).unwrap();
    assert!(reader.refresh(11).is_err(), "same-length corruption must be detected");
    fs::write(reader.path(), &current).unwrap();
    reader.refresh(12).unwrap();

    // An oversized but valid record still decodes through the streaming path.
    let mut large = current;
    large.resize(MAX_REFRESH_BYTES as usize + 1, b' ');
    fs::write(reader.path(), large).unwrap();
    reader.refresh(13).unwrap();
    assert!(reader.last_refresh.is_none());
    assert_eq!(reader.state("recipient").times_tagged, 2);

    reader.regional.as_ref().unwrap()._lease.unlock().unwrap();
    let _replacement = f.join("B").unwrap();
    assert!(reader.refresh(14).is_err(), "a retired reader cannot publish from its former generation");
}
