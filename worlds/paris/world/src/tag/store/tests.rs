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
