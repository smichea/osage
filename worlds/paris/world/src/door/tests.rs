// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use osage_world_module_api::osage_proto::v0::ActionRequest;
use std::{
    fs,
    sync::atomic::{AtomicU64, Ordering},
};

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let root = std::env::temp_dir().join(format!(
            "osage-door-authority-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&root).unwrap();
        fs::write(root.join("ledger"), b"mock").unwrap();
        Self(root)
    }

    fn path(&self) -> PathBuf {
        self.0.join("door.json")
    }

    fn member(&self, region: &str) -> DoorStore {
        DoorStore::open_region(self.path(), region.into(), [11; 32], self.0.join("ledger")).unwrap()
    }

    fn transfer(&self, from: &str, to: &str, epoch: u64) -> io::Result<u64> {
        DoorStore::transfer(self.path(), from, to, epoch)
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

// The real ledger allocates disjoint ranges and validates remote membership.
fn ids(start: u64) -> EntityIds {
    EntityIds::with_shared_reservations(
        [8; 16],
        move || Ok(start..=start + 9),
        |id, _| {
            if (1..=500).contains(&id) { Ok(()) } else { Err(io::Error::other("unknown ID")) }
        },
    )
    .unwrap()
}

fn action(id: u64, sequence: u64, expected: u64, desired: bool, epoch: Option<u64>) -> WorldAction {
    let args = proto::DoorSet {
        id: ID.into(),
        open: Some(desired),
        expected_revision: Some(expected),
        incarnation: "test".into(),
        expected_owner_epoch: epoch,
    };
    WorldAction {
        session: 1,
        kind: SessionKind::Human,
        role: Role::Player,
        principal: "player".into(),
        persistent_identity: true,
        request: ActionRequest {
            target: id,
            request_id: sequence,
            action: SET.into(),
            arguments: args.encode_to_vec(),
        },
    }
}

#[test]
fn stale_epoch_is_fenced_after_an_aba_with_unchanged_revision() {
    let fixture = Fixture::new();
    let mut a = fixture.member("A");
    let id = a.entity(&mut ids(400)).unwrap().0;
    let first = a.apply(&action(id, 1, 0, false, Some(1)), id).unwrap();
    let mut b = fixture.member("B");
    assert_eq!(b.entity(&mut ids(10)).unwrap().0, id); // earlier block, later activation
    assert_eq!(fixture.transfer("A", "B", 1).unwrap(), 2);
    a.refresh().unwrap(); // prepares current position as destination
    assert_eq!(fixture.transfer("B", "A", 2).unwrap(), 3);
    assert_eq!(fixture.transfer("B", "A", 2).unwrap(), 3); // interrupted coordinator replay
    assert!(fixture.transfer("A", "B", 1).is_err());
    let bytes = fs::read(fixture.path()).unwrap();
    for epoch in [Some(1), Some(3)] {
        assert_eq!(a.apply(&action(id, 1, 0, false, epoch), id).unwrap(), first);
    }
    for epoch in [Some(2), None] {
        assert_eq!(a.apply(&action(id, 1, 0, false, epoch), id).unwrap_err().0, ActionStatus::Rejected);
    }
    assert_eq!(b.apply(&action(id, 1, 0, false, Some(1)), id).unwrap_err().0, ActionStatus::Rejected);
    for epoch in [Some(1), Some(2), None] {
        assert_eq!(a.apply(&action(id, 2, 0, true, epoch), id).unwrap_err().0, ActionStatus::Rejected);
    }
    assert_eq!(b.apply(&action(id, 2, 0, true, Some(3)), id).unwrap_err().0, ActionStatus::Rejected);
    assert_eq!(fs::read(fixture.path()).unwrap(), bytes);
    let result = a.apply(&action(id, 2, 0, true, Some(3)), id).unwrap();
    assert_eq!(
        (result.open, result.revision, result.owner_epoch, result.owner_region.as_deref()),
        (true, 1, Some(3), Some("A"))
    );
    b.refresh().unwrap();
    assert_eq!(b.state(), result);
}

#[test]
fn transfer_requires_a_live_shadow_that_acknowledged_the_last_operation() {
    let fixture = Fixture::new();
    let mut a = fixture.member("A");
    assert!(a.entity(&mut EntityIds::default()).is_err());
    assert!(!fixture.path().exists());
    let id = a.entity(&mut ids(10)).unwrap().0;
    assert!(DoorStore::open_region(fixture.path(), "A".into(), [11; 32], fixture.0.join("ledger")).is_err());
    assert!(DoorStore::open(fixture.path()).is_err());
    assert!(fixture.transfer("A", "B", 1).is_err());
    let mut wrong = DoorStore::open_region(fixture.path(), "B".into(), [99; 32], fixture.0.join("ledger")).unwrap();
    assert!(wrong.entity(&mut ids(20)).is_err());
    assert!(fixture.transfer("A", "B", 1).is_err());
    drop(wrong);
    let copy = fixture.0.join("ledger-copy");
    fs::copy(fixture.0.join("ledger"), &copy).unwrap();
    let mut wrong = DoorStore::open_region(fixture.path(), "B".into(), [11; 32], copy).unwrap();
    assert!(wrong.entity(&mut ids(20)).is_err());
    assert!(fixture.transfer("A", "B", 1).is_err());
    drop(wrong);
    let mut b = fixture.member("B");
    assert!(fixture.transfer("A", "B", 1).is_err());
    b.entity(&mut ids(20)).unwrap();
    // This operation leaves the door at revision zero but durably adds an outcome.
    let noop = a.apply(&action(id, 1, 0, false, Some(1)), id).unwrap();
    assert_eq!(noop.revision, 0);
    assert!(fixture.transfer("A", "B", 1).is_err());
    b.refresh().unwrap();
    drop(b);
    assert!(fixture.transfer("A", "B", 1).is_err()); // stale ACK from dead process
    let mut b = fixture.member("B");
    assert!(fixture.transfer("A", "B", 1).is_err()); // new incarnation still preparing
    b.entity(&mut ids(30)).unwrap();
    let pending = fixture.0.join("door.json.pending");
    fs::create_dir(&pending).unwrap();
    assert!(fixture.transfer("A", "B", 1).is_err());
    fs::remove_dir(pending).unwrap();
    assert_eq!(fixture.transfer("A", "B", 1).unwrap(), 2);
    assert_eq!(a.apply(&action(id, 1, 0, false, Some(2)), id).unwrap_err().0, ActionStatus::Rejected);
    assert_eq!(b.apply(&action(id, 1, 0, false, Some(2)), id).unwrap(), noop); // original receipt
    drop(a);
    drop(b);
    assert!(DoorStore::open(fixture.path()).is_err());
    assert_eq!(fixture.transfer("A", "B", 1).unwrap(), 2); // committed decision survives process loss
    let mut restarted = fixture.member("B");
    assert_eq!(restarted.entity(&mut ids(40)).unwrap().0, id);
    assert_eq!(restarted.state().owner_epoch, Some(2));
}

#[test]
fn competing_handoff_and_writer_have_only_one_winner() {
    let fixture = Fixture::new();
    let mut a = fixture.member("A");
    let id = a.entity(&mut ids(80)).unwrap().0;
    let mut b = fixture.member("B");
    b.entity(&mut ids(90)).unwrap();
    let barrier = std::sync::Barrier::new(2);
    let (wrote, transferred) = std::thread::scope(|scope| {
        let writer = scope.spawn(|| {
            barrier.wait();
            a.apply(&action(id, 1, 0, true, Some(1)), id).is_ok()
        });
        barrier.wait();
        let transferred = fixture.transfer("A", "B", 1).is_ok();
        (writer.join().unwrap(), transferred)
    });
    assert_ne!(wrote, transferred);
    b.refresh().unwrap();
    assert_eq!(b.state().open, wrote);
    assert_eq!(b.state().owner_epoch, Some(if transferred { 2 } else { 1 }));
}

#[cfg(unix)]
#[test]
fn a_member_cannot_truncate_a_linked_file() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    let lock = fixture.0.join("door.json.member-A");
    let other = fixture.0.join("other-data");
    fs::write(&other, b"keep existing data").unwrap();
    symlink(&other, &lock).unwrap();
    let open = || DoorStore::open_region(fixture.path(), "A".into(), [11; 32], fixture.0.join("ledger"));
    assert!(open().is_err());
    fs::remove_file(&lock).unwrap();
    fs::hard_link(&other, &lock).unwrap();
    assert!(open().is_err());
    assert_eq!(fs::read(&other).unwrap(), b"keep existing data");
    fs::remove_file(&lock).unwrap();
    let missing = fixture.0.join("unrelated");
    symlink(&missing, &lock).unwrap();
    assert!(open().is_err());
    assert!(!missing.exists());
}

#[test]
fn conversion_preserves_the_exclusive_id_revision_and_recorded_results() {
    let fixture = Fixture::new();
    let mut exclusive = DoorStore::open(fixture.path()).unwrap();
    let id = exclusive.entity(&mut ids(100)).unwrap().0;
    let original = exclusive.apply(&action(id, 7, 0, true, None), id).unwrap();
    // The original lifetime lock prevents conversion while it can write.
    assert!(DoorStore::open_region(fixture.path(), "A".into(), [11; 32], fixture.0.join("ledger")).is_err());
    drop(exclusive);
    let mut a = fixture.member("A");
    assert_eq!(a.entity(&mut ids(120)).unwrap().0, id);
    assert_eq!((a.state().open, a.state().revision, a.state().owner_epoch), (true, 1, Some(1)));
    let converted = fs::read(fixture.path()).unwrap();
    // The old binary decodes the top-level journal directly.
    assert!(serde_json::from_slice::<Journal>(&converted).is_err());
    assert_eq!(a.apply(&action(id, 7, 0, true, Some(1)), id).unwrap(), original);
    assert_eq!(a.apply(&action(id, 7, 0, true, None), id).unwrap_err().0, ActionStatus::Rejected);
    assert_eq!(fs::read(fixture.path()).unwrap(), converted);
}

#[cfg(target_os = "linux")]
#[test]
fn the_owner_worker_waits_out_brief_journal_contention_and_bounds_a_stopped_holder() {
    use std::time::{Duration, Instant};
    let fixture = Fixture::new();
    let mut a = fixture.member("A");
    let target = a.entity(&mut ids(20)).unwrap().0;
    let guard = a.file.transaction().unwrap();
    let reply = std::thread::scope(|scope| {
        let writer = scope.spawn(|| a.apply_at(&action(target, 1, 0, true, Some(1)), target, Some(1)));
        std::thread::sleep(Duration::from_millis(15));
        drop(guard);
        writer.join().unwrap().unwrap()
    });
    assert_eq!((reply.revision, reply.open), (1, true));
    let _guard = a.file.transaction().unwrap();
    let since = Instant::now();
    let denied = a.apply_at(&action(target, 2, 1, false, Some(1)), target, Some(1)).unwrap_err();
    assert_eq!(denied.0, ActionStatus::Unknown);
    assert!(since.elapsed() < Duration::from_secs(2));
}

#[cfg(target_os = "linux")]
#[test]
fn a_routed_shadow_refreshes_while_motion_reads_the_committed_panel() {
    use std::time::{Duration, Instant};
    let fixture = Fixture::new();
    let mut a = fixture.member("A").with_panel_clock(None).unwrap();
    let id = a.entity(&mut ids(20)).unwrap();
    let mut b = fixture.member("B").with_panel_clock(None).unwrap().with_action_relay().unwrap();
    assert_eq!(b.entity(&mut ids(40)).unwrap(), id);
    a.apply(&action(id.0, 1, 0, true, Some(1)), id.0).unwrap();
    let committed = a.authority.as_ref().unwrap().position;
    let receipt = a.file.member_path("B");
    let _motion_reader = a.file.try_read_transaction().unwrap();
    let _routed = super::routing::RoutedDoor::start(b, id).unwrap();
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        let ack = serde_json::from_slice::<serde_json::Value>(&fs::read(&receipt).unwrap());
        if ack.is_ok_and(|value| value["position"].as_u64() == Some(committed)) {
            break;
        }
        assert!(Instant::now() < deadline, "the shadow could not refresh alongside a motion reader");
        std::thread::sleep(Duration::from_millis(2));
    }
}

#[cfg(target_os = "linux")]
#[test]
fn a_failed_background_reader_withdraws_its_acknowledgement_across_all_store_clones() {
    use std::time::{Duration, Instant};
    let fixture = Fixture::new();
    let mut a = fixture.member("A");
    a.entity(&mut ids(20)).unwrap();
    let mut b = fixture.member("B").with_action_relay().unwrap();
    let id = b.entity(&mut ids(40)).unwrap();
    let routed = super::routing::RoutedDoor::start(b.clone(), id).unwrap();
    let saved = fs::read(fixture.path()).unwrap();
    {
        let _guard = a.file.transaction().unwrap();
        fs::write(fixture.path(), b"incomplete").unwrap();
    }
    let limit = Instant::now() + Duration::from_secs(3);
    while b.member.as_ref().unwrap().live() {
        assert!(Instant::now() < limit, "failed worker left a live ready member");
        std::thread::sleep(Duration::from_millis(2));
    }
    {
        let _guard = a.file.transaction().unwrap();
        fs::write(fixture.path(), saved).unwrap();
    }
    assert!(fixture.transfer("A", "B", 1).is_err());
    drop(routed);
    let mut restarted = fixture.member("B");
    assert_eq!(restarted.entity(&mut ids(60)).unwrap(), id);
    assert_eq!(fixture.transfer("A", "B", 1).unwrap(), 2);
    assert_eq!(b.apply_at(&action(id.0, 1, 0, true, Some(2)), id.0, Some(2)).unwrap_err().0, ActionStatus::Unknown);
}

#[test]
fn panel_tick_survives_a_late_peer_transfer_and_rejoin() {
    use crate::walk::{DoorPanel, Walk};

    let fixture = Fixture::new();
    let clock = fixture.0.join("clock");
    fs::write(&clock, "10\n").unwrap();
    let mut a = fixture.member("A");
    let id = a.entity(&mut ids(1)).unwrap().0;
    a.apply(&action(id, 1, 0, true, Some(1)), id).unwrap();
    drop(a);

    let member = |name: &str| fixture.member(name).with_panel_clock(Some(clock.clone())).unwrap();
    let mut a = member("A");
    a.entity_at(&mut ids(21), 10).unwrap();
    let mut b = member("B");
    b.entity_at(&mut ids(101), 10).unwrap();

    let geometry = DoorPanel::new([0.; 3], [2., 2.5, 0.045], 0., -90.).unwrap();
    let walk = Walk::new(0.25, 40, 40, Vec2::splat(-5.), vec![0.; 1600], Vec3::ZERO).with_door(geometry);
    let peer = walk.independent_door();
    let crosses = |w: &Walk| w.slide(Vec3::new(1., 0., -0.6), Vec2::new(0., 1.2)).z > 0.5;
    assert!(a.pin_panel(&walk, 9).is_err(), "no history before migration");
    a.pin_panel(&walk, 10).unwrap();
    assert!(crosses(&walk), "migration restores an already open door");
    fs::write(&clock, "11\n").unwrap();
    let close = action(id, 2, 1, false, Some(1));
    assert_eq!(a.apply(&close, id).unwrap().revision, 2);
    assert!(!a.state().open, "action published immediately");
    a.pin_panel(&walk, 11).unwrap();
    assert!(crosses(&walk), "release 11 preceded the close");
    b.pin_panel(&walk, 12).unwrap();
    assert!(!crosses(&walk), "both regions see the closure at tick 12");
    b.pin_panel(&peer, 11).unwrap();
    assert!(crosses(&peer) && !crosses(&walk), "peer catch-up must not change live residents");
    let before = fs::read(fixture.path()).unwrap();
    for _ in 0..6 {
        a.apply(&close, id).unwrap();
        a.pin_panel(&walk, 12).unwrap();
        b.pin_panel(&peer, 11).unwrap();
    }
    assert_eq!(fs::read(fixture.path()).unwrap(), before, "reads and duplicate actions must not grow history");
    b.refresh().unwrap();
    assert_eq!(fixture.transfer("A", "B", 1).unwrap(), 2);
    fs::write(&clock, "12").unwrap();
    b.apply(&action(id, 3, 2, true, Some(2)), id).unwrap();
    b.apply(&action(id, 4, 3, false, Some(2)), id).unwrap();
    b.apply(&action(id, 5, 4, true, Some(2)), id).unwrap();
    let record: serde_json::Value = serde_json::from_slice(&fs::read(fixture.path()).unwrap()).unwrap();
    assert_eq!(record["door"]["panel"]["poses"].as_object().unwrap().len(), 3);
    assert_eq!(record["door"]["panel"]["poses"]["13"]["revision"], 5);
    drop(b);
    fs::write(&clock, "13").unwrap();
    let mut b = member("B");
    b.entity_at(&mut ids(151), 13).unwrap();
    b.pin_panel(&walk, 13).unwrap();
    assert!(crosses(&walk));
    b.pin_panel(&peer, 12).unwrap();
    assert!(!crosses(&peer));
    let committed = fs::read(fixture.path()).unwrap();
    fs::write(&clock, "regressed!").unwrap();
    assert!(b.apply(&action(id, 6, 5, false, Some(2)), id).is_err());
    assert_eq!(fs::read(fixture.path()).unwrap(), committed);
}

#[test]
fn incompatible_physical_clock_cannot_change_a_live_member() {
    let fixture = Fixture::new();
    let mut local = fixture.member("local").with_panel_clock(None).unwrap();
    let id = local.entity_at(&mut ids(1), 0).unwrap().0;
    let before = fs::read(fixture.path()).unwrap();
    let clock = fixture.0.join("other-clock");
    fs::write(&clock, "0").unwrap();
    let other = "bad";
    let mut bad = fixture.member(other).with_panel_clock(Some(clock)).unwrap();
    assert!(bad.entity_at(&mut ids(51), 0).is_err());
    assert_eq!(before, fs::read(fixture.path()).unwrap());
    assert!(fixture.transfer("local", other, 1).is_err());
    assert_eq!(local.apply(&action(id, 1, 0, true, Some(1)), id).unwrap().revision, 1);
}

#[test]
fn busy_door_transaction_fences_only_the_two_possible_panel_poses() {
    use crate::walk::{DoorPanel, PanelPose, Walk};
    let fixture = Fixture::new();
    let clock = fixture.0.join("clock");
    fs::write(&clock, "3").unwrap();
    let mut a = fixture.member("A").with_panel_clock(Some(clock.clone())).unwrap();
    let id = a.entity_at(&mut ids(1), 3).unwrap().0;
    let open = action(id, 1, 0, true, Some(1));
    a.apply(&open, id).unwrap();
    fs::write(&clock, "4").unwrap();
    let geometry = DoorPanel::new([0.; 3], [2., 2.5, 0.045], 0., -90.).unwrap();
    let walk = Walk::new(0.25, 40, 40, Vec2::splat(-5.), vec![0.; 1600], Vec3::ZERO).with_door(geometry);
    let guard = a.file.transaction().unwrap();
    a.refresh().unwrap();
    assert_eq!(a.apply(&open, id).unwrap_err().0, ActionStatus::Unknown);
    a.pin_panel(&walk, 4).unwrap();
    let sealed = walk.panel_pose().unwrap();
    assert_eq!(sealed, PanelPose::Uncertain);
    let along = Vec2::new(0., 1.2);
    let foot = Vec3::new(1., 0., -0.6);
    let limited = walk.slide(foot, along);
    assert!(limited.z < 0.);
    assert!(walk.slide(Vec3::new(-0.6, 0., 1.), Vec2::new(1.2, 0.)).x < 0.);
    assert!(walk.slide(Vec3::new(3., 0., -0.6), along).z > 0.5);
    drop(guard);
    a.pin_panel(&walk, 4).unwrap();
    assert!(walk.slide(foot, along).z > 0.5);
    let transferred = walk.independent_door();
    transferred.set_panel_pose(sealed);
    assert_eq!(transferred.slide(foot, along), limited);
}

#[test]
fn live_earlier_format_member_cannot_be_upgraded_in_place() {
    let fixture = Fixture::new();
    let mut a = fixture.member("old");
    let id = a.entity_at(&mut ids(1), 0).unwrap().0;
    let mut b = fixture.member("new").with_panel_clock(None).unwrap();
    let before = fs::read(fixture.path()).unwrap();
    assert_eq!(b.entity_at(&mut ids(51), 0).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    assert_eq!(fs::read(fixture.path()).unwrap(), before);
    a.apply(&action(id, 1, 0, true, Some(1)), id).unwrap();
    drop(a);
    assert_eq!(b.entity_at(&mut ids(101), 0).unwrap().0, id);
}

#[test]
fn event_tail_replays_the_snapshot_writer_across_compaction() {
    let dir = Fixture::new();
    let clock = dir.0.join("ledger");
    let path = dir.path();
    // Use the same canonical store path, ledger namespace and ID in both runs.
    let exercise = |store: &mut DoorStore, id| {
        let mut results = Vec::new();
        for n in 1..=140 {
            let mut request = action(id, n, if n % 5 == 0 { 900 } else { store.journal.revision }, n % 3 == 0, None);
            if n % 4 == 0 {
                request.principal = "second".into();
            }
            results.push(store.apply_timed(&request, id, None, 10 + n / 2));
        }
        results
    };
    let mut snapshot = DoorStore::open(path.clone()).unwrap();
    let id = snapshot.entity_at(&mut ids(10), 10).unwrap().0;
    let answers = exercise(&mut snapshot, id);
    let expected = fs::read(&path).unwrap();
    drop(snapshot);
    fs::remove_file(&path).unwrap();
    let open = || DoorStore::open_events(path.clone(), [9; 32], &clock);
    let mut events = open().unwrap();
    assert_eq!(events.entity_at(&mut ids(10), 10).unwrap().0, id);
    assert_eq!(exercise(&mut events, id), answers);
    assert_eq!(serde_json::to_vec(&events.journal).unwrap(), expected);
    drop(events);
    let bytes = fs::read(&path).unwrap();
    let record: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(record["history"]["checkpoint_tick"], 74);
    assert_eq!(record["history"]["events"].as_array().unwrap().len(), 12);
    eprintln!("140 operations snapshot={} event file={}", expected.len(), bytes.len());
    assert!(DoorStore::open(path.clone()).is_err());
    assert!(DoorStore::open_events(path.clone(), [0; 32], &clock).is_err());
    assert!(DoorStore::open_events(path.clone(), [9; 32], &dir.0).is_err());
    assert!(open().unwrap().entity_at(&mut ids(100), 79).is_err());
    let mut rebuilt = open().unwrap();
    assert_eq!(rebuilt.entity_at(&mut ids(100), 80).unwrap().0, id);
    assert_eq!(serde_json::to_vec(&rebuilt.journal).unwrap(), expected);
    let mut retry = action(id, 140, 900, false, None);
    retry.principal = "second".into();
    assert_eq!(rebuilt.apply_timed(&retry, id, None, 81), answers[139]);
    assert!(rebuilt.apply_timed(&action(id, 1, 0, false, None), id, None, 81).is_err());
    assert!(rebuilt.apply_timed(&action(id, 141, 0, true, None), id, None, 79).is_err());
    assert_eq!(fs::read(path).unwrap(), bytes);
}

#[test]
fn event_replay_rejects_reordering_corruption_and_incomplete_writes() {
    let dir = Fixture::new();
    let path = dir.path();
    let open = || DoorStore::open_events(path.clone(), [9; 32], &dir.0.join("ledger"));
    let mut store = open().unwrap();
    let id = store.entity_at(&mut ids(10), 10).unwrap().0;
    store.apply_timed(&action(id, 1, 0, true, None), id, None, 11).unwrap();
    let good = fs::read(&path).unwrap();
    let pending = dir.0.join("door.json.pending");
    fs::create_dir(&pending).unwrap();
    assert!(store.apply_timed(&action(id, 2, 1, false, None), id, None, 12).is_err());
    assert_eq!(store.state().revision, 1);
    assert_eq!(fs::read(&path).unwrap(), good);
    fs::remove_dir(pending).unwrap();
    store.apply_timed(&action(id, 2, 1, false, None), id, None, 12).unwrap();
    drop(store);
    assert_eq!(open().unwrap().state().revision, 2);
    let original: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    for key in ["tick", "sequence", "expected", "desired"] {
        let mut changed = original.clone();
        changed["history"]["events"][1][key] = match key {
            "tick" => 10.into(),
            "sequence" => 1.into(),
            "expected" => 99.into(),
            _ => true.into(),
        };
        fs::write(&path, serde_json::to_vec(&changed).unwrap()).unwrap();
        assert!(open().is_err(), "{key}");
    }
    fs::write(&path, &good[..good.len() - 1]).unwrap();
    assert!(open().is_err());
}

#[test]
fn panel_events_preserve_the_release_ceiling_across_compaction() {
    use crate::walk::{DoorPanel, Walk};

    let dir = Fixture::new();
    let clock = dir.0.join("clock");
    let path = dir.path();
    let open = || DoorStore::open_events(path.clone(), [4; 32], &clock);
    let bind = |store: DoorStore| store.with_panel_clock(Some(clock.clone())).unwrap();
    let exercise = |mut store: DoorStore| {
        let id = store.entity_at(&mut ids(10), 10).unwrap().0;
        for n in 1..=64 {
            fs::write(&clock, (n + 12).to_string()).unwrap();
            let request = action(id, n, n - 1, n % 2 == 1, None);
            store.apply_timed(&request, id, None, n + 9).unwrap();
        }
        // Three changes before the same release leave just one effective pose.
        fs::write(&clock, "80").unwrap();
        for n in 65..=67 {
            store.apply_timed(&action(id, n, n - 1, n % 2 == 1, None), id, None, 74).unwrap();
        }
        store.apply_timed(&action(id, 68, 67, true, None), id, None, 75).unwrap();
        assert_eq!(
            store.apply_timed(&action(id, 69, 66, false, None), id, None, 76).unwrap_err().0,
            ActionStatus::Rejected
        );
        serde_json::to_vec(&store.journal).unwrap()
    };
    fs::write(&clock, "10").unwrap();
    let expected = exercise(bind(DoorStore::open(path.clone()).unwrap()));
    fs::remove_file(&path).unwrap();
    fs::write(&clock, "10").unwrap();
    assert!(open().unwrap().with_panel_clock(None).is_err());
    assert!(open().unwrap().with_panel_clock(Some(dir.0.join("ledger"))).is_err());
    assert_eq!(exercise(bind(open().unwrap())), expected);
    let bytes = fs::read(&path).unwrap();
    let record: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let tail = record["history"]["events"].as_array().unwrap();
    assert_eq!(tail.len(), 5);
    assert!(tail[..3].iter().all(|e| e["panel_tick"] == 81 && e["tick"] == 74));
    assert!(tail[3..].iter().all(|e| e.get("panel_tick").is_none()));
    assert!(open().unwrap().entity_at(&mut ids(100), 80).is_err());
    fs::write(&clock, "79").unwrap();
    assert!(bind(open().unwrap()).entity_at(&mut ids(100), 79).is_err());
    let geometry = DoorPanel::new([0.; 3], [2., 2.5, 0.045], 0., -90.).unwrap();
    let walk = Walk::new(0.25, 40, 40, Vec2::splat(-5.), vec![0.; 1600], Vec3::ZERO).with_door(geometry);
    for now in [80, 150] {
        fs::write(&clock, now.to_string()).unwrap();
        let mut restored = bind(open().unwrap());
        restored.entity_at(&mut ids(100), now).unwrap();
        assert_eq!(serde_json::to_vec(&restored.journal).unwrap(), expected);
        for tick in 10..=now + 1 {
            restored.pin_panel(&walk, tick).unwrap();
            let crosses = walk.slide(Vec3::new(1., 0., -0.6), Vec2::new(0., 1.2)).z > 0.5;
            assert_eq!(crosses, ((14..77).contains(&tick) && tick % 2 == 0) || tick >= 81, "tick {tick}");
        }
    }
    assert_eq!(fs::read(&path).unwrap(), bytes);
    eprintln!("69 decisions, physical snapshot={} event file={}", expected.len(), bytes.len());

    // Verify semantic validation before the digest check, including a no-op
    // and a stale request that must never schedule a collision change.
    for (index, release) in [(0, None), (0, Some(74)), (1, Some(80)), (3, Some(81)), (4, Some(81))] {
        let mut bad = record.clone();
        bad["history"]["events"][index]["panel_tick"] = serde_json::json!(release);
        fs::write(&path, serde_json::to_vec(&bad).unwrap()).unwrap();
        let error = open().err().unwrap().to_string();
        assert!(matches!(error.as_str(), "unexpected physical door release" | "door persistence failed"), "{error}");
    }
}

#[test]
fn shared_events_match_two_transfers_across_compaction() {
    use crate::walk::{DoorPanel, Walk};
    let fixture = Fixture::new();
    let path = fixture.path();
    let clock = fixture.0.join("clock");
    let run = |events: bool| {
        let join = |name| {
            let store = fixture.member(name);
            let store = if events { store.with_shared_events(&clock).unwrap() } else { store };
            store.with_panel_clock(Some(clock.clone())).unwrap()
        };
        fs::write(&clock, "10").unwrap();
        let mut a = join("A");
        let id = a.entity_at(&mut ids(10), 10).unwrap().0;
        let mut b = join("B");
        assert_eq!(b.entity_at(&mut ids(100), 10).unwrap().0, id);
        for n in 1..=63 {
            a.apply(&action(id, n, n - 1, n % 2 == 1, Some(1)), id).unwrap();
        }
        assert!(fixture.transfer("A", "B", 1).is_err(), "stale destination");
        b.refresh().unwrap();
        assert_eq!(fixture.transfer("A", "B", 1).unwrap(), 2);
        let transferred = fs::read(&path).unwrap();
        assert_eq!(fixture.transfer("A", "B", 1).unwrap(), 2);
        assert_eq!(fs::read(&path).unwrap(), transferred);
        drop(b);
        let mut b = join("B");
        b.entity_at(&mut ids(200), 10).unwrap();
        assert_eq!(b.state().owner_epoch, Some(2));
        fs::write(&clock, "11").unwrap();
        let close = action(id, 64, 63, false, Some(2));
        let closed = b.apply(&close, id).unwrap();
        assert_eq!(closed.revision, 64);
        assert!(b.apply(&action(id, 65, 63, true, Some(2)), id).is_err());
        a.refresh().unwrap();
        assert_eq!(fixture.transfer("B", "A", 2).unwrap(), 3);
        drop(a);
        drop(b);
        let committed = fs::read(&path).unwrap();
        let mut a = join("A");
        assert_eq!(a.entity_at(&mut ids(300), 11).unwrap().0, id);
        assert_eq!(a.state().owner_epoch, Some(3));
        assert_eq!(a.apply(&close, id).unwrap(), closed);
        assert!(a.apply(&action(id, 66, 64, true, Some(1)), id).is_err());
        assert_eq!(fs::read(&path).unwrap(), committed);
        let geometry = DoorPanel::new([0.; 3], [2., 2.5, 0.045], 0., -90.).unwrap();
        let walk = Walk::new(0.25, 40, 40, Vec2::splat(-5.), vec![0.; 1600], Vec3::ZERO).with_door(geometry);
        for tick in 10..=12 {
            a.pin_panel(&walk, tick).unwrap();
            let end = walk.slide(Vec3::new(1., 0., -0.6), Vec2::new(0., 1.2));
            assert_eq!(end.z > 0.5, tick == 11);
        }
        serde_json::to_vec(&Shared { authority: a.authority.unwrap(), door: a.journal }).unwrap()
    };
    let expected = run(false);
    assert_eq!(fs::read(&path).unwrap(), expected);
    fs::remove_file(&path).unwrap();
    assert_eq!(run(true), expected);
    let bytes = fs::read(&path).unwrap();
    let record: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    let history = &record["shared_history"];
    assert_eq!(history["checkpoint"]["owner"], "B");
    assert_eq!(history["changes"].as_array().unwrap().len(), 3);
    eprintln!("shared snapshot={} event file={}", expected.len(), bytes.len());
    assert!(fixture.member("C").entity_at(&mut ids(400), 11).is_err());
    let reopen = || {
        fixture
            .member("C")
            .with_shared_events(&clock)
            .unwrap()
            .with_panel_clock(Some(clock.clone()))
            .unwrap()
            .entity_at(&mut ids(400), 11)
    };
    for (field, value) in [("owner", serde_json::json!("A")), ("epoch", serde_json::json!(1))] {
        let mut bad = record.clone();
        bad["shared_history"]["changes"][0]["Edit"][field] = value;
        fs::write(&path, serde_json::to_vec(&bad).unwrap()).unwrap();
        assert!(reopen().is_err());
    }
    fs::write(&path, bytes).unwrap();
    assert!(reopen().is_ok());
}

#[test]
fn logical_shared_events_fence_wrong_clocks_and_storage_modes() {
    let dir = Fixture::new();
    let clock = dir.0.join("clock");
    let other = dir.0.join("other");
    fs::write(&clock, "10").unwrap();
    fs::write(&other, "10").unwrap();
    let mut a = dir.member("A").with_shared_events(&clock).unwrap();
    let id = a.entity_at(&mut ids(10), 10).unwrap().0;
    let mut b = dir.member("B").with_shared_events(&clock).unwrap();
    b.entity_at(&mut ids(100), 10).unwrap();
    let original = fs::read(dir.path()).unwrap();
    assert!(dir.member("C").with_shared_events(&other).unwrap().entity_at(&mut ids(200), 10).is_err());
    assert!(
        dir.member("C")
            .with_shared_events(&clock)
            .unwrap()
            .with_panel_clock(Some(clock.clone()))
            .unwrap()
            .entity_at(&mut ids(200), 10)
            .is_err()
    );
    fs::write(&clock, "9").unwrap();
    assert!(dir.transfer("A", "B", 1).is_err());
    let request = action(id, 1, 0, true, Some(1));
    assert!(a.apply(&request, id).is_err());
    assert_eq!(fs::read(dir.path()).unwrap(), original);
    fs::write(&clock, "12").unwrap();
    let opened = a.apply(&request, id).unwrap();
    b.refresh().unwrap();
    dir.transfer("A", "B", 1).unwrap();
    assert_eq!(b.apply(&request, id).unwrap(), opened);
    assert_eq!(b.state().owner_epoch, Some(2));
    let bytes = fs::read(dir.path()).unwrap();
    let mut value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    value["shared_history"]["changes"][1]["Transfer"]["tick"] = serde_json::json!(13);
    fs::write(dir.path(), serde_json::to_vec(&value).unwrap()).unwrap();
    assert!(b.refresh().unwrap_err().to_string().contains("digest mismatch"));
    assert_eq!(b.state().owner_epoch, Some(2));
}

#[test]
fn door_failover_competing_shadows_preserve_receipts_and_fence_returning_owner() {
    for events in [false, true] {
        let fixture = Fixture::new();
        let clock = fixture.0.join("clock");
        fs::write(&clock, "10").unwrap();
        let join = |name| {
            let store = fixture.member(name);
            if events { store.with_shared_events(&clock).unwrap() } else { store }
        };
        let mut a = join("A");
        let id = a.entity(&mut ids(400)).unwrap().0;
        let mut b = join("B").with_owner_failover().unwrap();
        let mut c = join("C").with_owner_failover().unwrap();
        for candidate in [&mut b, &mut c] {
            assert_eq!(candidate.entity(&mut ids(10)).unwrap().0, id);
            candidate.refresh().unwrap();
            assert_eq!(candidate.state().owner_epoch, Some(1));
        }
        let open = action(id, 1, 0, true, Some(1));
        let opened = a.apply(&open, id).unwrap();
        let retained = a.clone();
        drop(a);
        b.refresh().unwrap();
        assert_eq!(b.state(), opened);
        drop(retained);
        let barrier = std::sync::Barrier::new(2);
        std::thread::scope(|s| {
            for member in [&mut b, &mut c] {
                s.spawn(|| {
                    barrier.wait();
                    member.refresh().unwrap();
                });
            }
        });
        b.refresh().unwrap();
        c.refresh().unwrap();
        assert_eq!(b.state(), c.state());
        assert_eq!(b.state().owner_epoch, Some(2));
        let (owner, shadow) =
            if b.state().owner_region.as_deref() == Some("B") { (&mut b, &mut c) } else { (&mut c, &mut b) };
        let committed = fs::read(fixture.path()).unwrap();
        assert_eq!(owner.apply(&open, id).unwrap(), opened);
        let mut returned = join("A").with_owner_failover().unwrap();
        assert_eq!(returned.entity(&mut ids(500)).unwrap().0, id);
        returned.refresh().unwrap();
        assert_eq!(returned.state(), owner.state());
        let close = action(id, 2, 1, false, Some(2));
        assert!(returned.apply(&close, id).is_err());
        assert!(shadow.apply(&close, id).is_err());
        assert_eq!(fs::read(fixture.path()).unwrap(), committed);
        assert_eq!(owner.apply(&close, id).unwrap().revision, 2);
    }
}

#[test]
fn door_failover_defers_to_busy_reader_and_rejoining_owner() {
    let fixture = Fixture::new();
    let mut a = fixture.member("A");
    let id = a.entity(&mut ids(400)).unwrap().0;
    let mut b = fixture.member("B").with_owner_failover().unwrap();
    b.entity(&mut ids(10)).unwrap();
    drop(a);
    let read = b.file.try_read_transaction().unwrap();
    b.refresh_member(b.file.try_read_transaction().unwrap()).unwrap();
    assert_eq!(b.state().owner_epoch, Some(1));
    drop(read);
    let mut a = fixture.member("A");
    assert_eq!(a.entity(&mut ids(500)).unwrap().0, id);
    b.refresh().unwrap();
    assert_eq!(b.state(), a.state());
    assert_eq!(b.state().owner_epoch, Some(1));
    drop(a);
    b.refresh().unwrap();
    assert_eq!(b.state().owner_epoch, Some(2));
}

#[test]
fn door_outbox_recovers_after_compaction_and_reordered_delivery() {
    use outbox::{Projection, Stream};
    for events in [false, true] {
        let fixture = Fixture::new();
        let clock = fixture.0.join("clock");
        fs::write(&clock, "10").unwrap();
        let join = |name| {
            let store = fixture.member(name);
            if events { store.with_shared_events(&clock).unwrap() } else { store }
        };
        let mut a = join("A");
        let id = a.entity(&mut ids(400)).unwrap().0;
        let mut b = join("B");
        b.entity(&mut ids(10)).unwrap();
        let stream = Stream { namespace: [8; 16], manifest: [11; 32], entity: id };
        let export = || Projection::read(&fixture.path(), &stream).unwrap();
        let gateway = fixture.0.join("gateway");
        let neighbour = fixture.0.join("neighbour");
        let initial = export();
        assert!(initial.apply(&stream, &gateway).unwrap());
        for seq in 1..=68 {
            a.apply(&action(id, seq, seq - 1, seq % 2 == 1, Some(1)), id).unwrap();
        }
        let closed = export();
        assert!(closed.apply(&stream, &gateway).unwrap());
        assert_eq!(closed.state(&stream).unwrap(), a.state());
        assert!(a.apply(&action(id, 69, 0, true, Some(1)), id).is_err());
        assert_eq!(export(), closed, "private rejection changed public state");
        b.refresh().unwrap();
        fixture.transfer("A", "B", 1).unwrap();
        let transferred = export();
        assert!(transferred.apply(&stream, &gateway).unwrap());
        assert!(!closed.apply(&stream, &gateway).unwrap());
        let final_state = b.apply(&action(id, 70, 68, true, Some(2)), id).unwrap();
        drop(a);
        drop(b);
        let committed = fs::read(fixture.path()).unwrap();
        let last = export();
        let bytes = serde_json::to_vec(&last).unwrap();
        let fields: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(fields.as_object().unwrap().len(), 6);
        assert_eq!(fields["stream"], serde_json::to_value(&stream).unwrap());
        assert_eq!(fields["owner"], "B");
        assert_eq!(fields["epoch"], 2);
        assert_eq!(fields["revision"], 69);
        assert_eq!(fields["open"], true);
        assert_eq!(fields["checksum"].as_array().unwrap().len(), 32);
        for path in [&gateway, &neighbour] {
            assert!(last.apply(&stream, path).unwrap());
            for stale in [&initial, &transferred, &closed, &last] {
                assert!(!stale.apply(&stream, path).unwrap());
            }
            assert_eq!(fs::read(path).unwrap(), bytes);
            assert_eq!(last.state(&stream).unwrap(), final_state);
        }
        assert_eq!(fs::read(fixture.path()).unwrap(), committed);
        eprintln!("events={events} owner={} projection={}", committed.len(), bytes.len());
        let wrong = Stream { entity: id + 1, ..stream.clone() };
        assert!(Projection::read(&fixture.path(), &wrong).is_err());
        assert!(last.apply(&wrong, &gateway).is_err());
        assert!(last.state(&wrong).is_err());
        let mut damaged = fields;
        damaged["epoch"] = serde_json::json!(3);
        let corrupt: Projection = serde_json::from_value(damaged).unwrap();
        assert!(corrupt.apply(&stream, &gateway).is_err());
        assert_eq!(fs::read(&gateway).unwrap(), bytes);
        fs::write(&gateway, b"{}").unwrap();
        assert!(last.apply(&stream, &gateway).is_err());
        assert_eq!(fs::read(&gateway).unwrap(), b"{}");
    }
}

#[cfg(target_os = "linux")]
#[test]
fn regional_lease_closes_on_final_drop_or_retirement_despite_a_duplicate() {
    for retirement in 0..3 {
        let f = Fixture::new();
        let open = || DoorStore::open_region(f.path(), "B".into(), [11; 32], f.0.join("ledger"));
        let old = open().unwrap();
        let duplicate = old.member.as_ref().unwrap().duplicate_lease();
        let holder = old.clone();
        drop(old);
        assert!(open().is_err(), "a live application clone still holds B");
        match retirement {
            0 => drop(holder),
            1 => holder.member.as_ref().unwrap().retire(),
            _ => holder.member.as_ref().unwrap().try_retire(),
        }
        let current = open().unwrap();
        drop(duplicate);
        assert!(open().is_err(), "dropping an old duplicate must not release its successor");
        drop(current);
        assert!(open().is_ok());
    }
}

#[cfg(target_os = "linux")]
#[test]
fn regional_lease_rejects_an_offline_destination_even_with_a_duplicated_acknowledgement() {
    let f = Fixture::new();
    let mut a = f.member("A");
    let id = a.entity_at(&mut ids(10), 0).unwrap().0;
    let mut b = f.member("B");
    assert_eq!(b.entity_at(&mut ids(100), 0).unwrap().0, id);
    let inherited = b.member.as_ref().unwrap().duplicate_lease();
    let committed = fs::read(f.path()).unwrap();
    drop(b);
    assert!(f.transfer("A", "B", 1).is_err());
    assert_eq!(fs::read(f.path()).unwrap(), committed);
    let mut replacement = f.member("B");
    assert!(f.transfer("A", "B", 1).is_err());
    replacement.entity_at(&mut ids(200), 0).unwrap();
    assert_eq!(f.transfer("A", "B", 1).unwrap(), 2);
    drop(inherited);
    assert_eq!(f.transfer("A", "B", 1).unwrap(), 2);
}
