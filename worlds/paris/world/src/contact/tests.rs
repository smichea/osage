// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use std::fs;
use std::sync::atomic::{AtomicUsize, Ordering};

struct Site(PathBuf);
impl Site {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "osage-contact-journal-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("clock"), b"0").unwrap();
        fs::write(dir.join("ledger"), []).unwrap();
        Self(dir)
    }
    fn path(&self) -> PathBuf {
        self.0.join("contact.json")
    }
    fn open(&self, region: &str) -> io::Result<ContactStore> {
        ContactStore::open(self.path(), region.into(), [19; 32], self.0.join("ledger"), self.0.join("clock"))
    }
    fn pair(&self, low: &str, high: &str) {
        ContactStore::pair(self.path(), 20, high, 10, low, 1).unwrap();
    }
}
impl Drop for Site {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn pose(s: &ContactStore, actor: u64, tick: u64, substep: u8, x: f32, y: f32) -> io::Result<()> {
    s.observe(actor, tick, substep, [0x36; 16], 1, [x, y, 0.], [0.; 3], 0.2)
}

#[test]
fn only_the_live_small_actor_solver_can_commit_and_recover_an_already_sealed_edge() {
    let site = Site::new();
    let a = site.open("A").unwrap();
    let b = site.open("B").unwrap();
    assert!(site.open("A").is_err());
    site.pair("A", "B");
    ContactStore::pair(site.path(), 10, "A", 20, "B", 1).unwrap();
    assert!(ContactStore::pair(site.path(), 10, "B", 20, "A", 1).is_err());
    assert!(pose(&b, 10, 1, 1, 0., 0.).is_err());
    assert!(pose(&a, 10, 1, 2, 0., 0.).is_err(), "numbered gap");
    pose(&a, 10, 1, 1, 0., 0.).unwrap();
    pose(&a, 10, 1, 2, 0., 0.).unwrap();
    let status = ContactStore::status(site.path()).unwrap();
    assert_eq!(status["observed_through"][0]["substep"], 2);
    assert!(status["observed_through"][1].is_null());
    assert!(b.resolve(1).is_err());
    assert_eq!(a.resolve(1).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    pose(&b, 20, 1, 1, 0.41, 0.).unwrap();
    pose(&b, 20, 1, 1, 0.41, 0.).unwrap();
    assert!(pose(&b, 20, 1, 1, 0.2, 0.).is_err());
    pose(&b, 20, 1, 2, 0.39, 0.).unwrap();
    // Release the old process lease but keep an obsolete handle to test the generation fence.
    a._lease.unlock().unwrap();
    let recovered = site.open("A").unwrap();
    recovered.resume(1).unwrap();
    assert!(a.resolve(1).is_err());
    recovered.resolve(1).unwrap();
    let before = fs::read(site.path()).unwrap();
    recovered.resolve(1).unwrap();
    assert_eq!(before, fs::read(site.path()).unwrap());
    let view = b.view().unwrap().unwrap();
    assert_eq!(view.actors, [10, 20]);
    assert_eq!(view.revisions, [1; 2]);
    assert_eq!(view.events.len(), 1);
    let ev = &view.events[0];
    assert_eq!(ev.kind, "begin");
    assert_eq!((ev.tick, ev.substep), (1, 2));
    assert_eq!(ev.generations, [1, 1]);
    assert_eq!(ev.solver_generation, 2);
    assert_eq!(ev.body_epochs, [1, 1]);
    assert_eq!(view.episode_id.as_ref(), Some(&ev.episode_id));
    for ss in 1..=2 {
        pose(&recovered, 10, 2, ss, 0., 0.).unwrap();
        pose(&b, 20, 2, ss, 0.5, 0.).unwrap();
    }
    recovered.resolve(2).unwrap();
    let end = recovered.view().unwrap().unwrap();
    assert_eq!(end.events.len(), 2);
    assert_eq!(end.revisions, [2; 2]);
    assert!(end.episode_id.is_none());
    assert_eq!(end.events[1].episode_id, ev.episode_id);
    assert_ne!(end.events[1].event_id, ev.event_id);
}

#[test]
fn real_absence_breaks_continuity_without_an_invented_transition_on_recovery() {
    let site = Site::new();
    let a = site.open("A").unwrap();
    let b = site.open("B").unwrap();
    site.pair("A", "B");
    for ss in 1..=2 {
        pose(&a, 10, 1, ss, 0., 0.).unwrap();
        pose(&b, 20, 1, ss, if ss == 1 { 0.5 } else { 0.3 }, 0.).unwrap();
    }
    a.resolve(1).unwrap();
    let start = a.view().unwrap().unwrap();
    for ss in 1..=2 {
        pose(&a, 10, 2, ss, 0., 0.).unwrap();
    }
    assert_eq!(a.resolve(2).unwrap_err().kind(), io::ErrorKind::WouldBlock);
    assert_eq!(a.view().unwrap().unwrap(), start);
    for ss in 1..=2 {
        b.missing(20, 2, ss, "assigned body absent").unwrap();
    }
    a.resolve(2).unwrap();
    let lost = a.view().unwrap().unwrap();
    assert_eq!(lost.phase, "unresolved");
    assert_eq!(lost.inside, None);
    assert_eq!(lost.reason, "assigned body absent");
    assert_eq!(lost.revisions, [1, 1]);
    assert_eq!(lost.events, start.events);
    for ss in 1..=2 {
        pose(&a, 10, 3, ss, 0., 0.).unwrap();
        pose(&b, 20, 3, ss, if ss == 1 { 0.3 } else { 0.6 }, 0.).unwrap();
    }
    a.resolve(3).unwrap();
    let recovered = a.view().unwrap().unwrap();
    assert_eq!(recovered.phase, "resolved");
    assert_eq!(recovered.inside, Some(false));
    assert_eq!(recovered.events, start.events);
    assert!(a.observe(10, 4, 1, [0x45; 16], 1, [0.; 3], [0.; 3], 0.2).is_err(), "foreign ID ledger namespace");
}

#[test]
fn colocated_capsules_reject_contacts_between_floors_and_detect_a_rounded_endcap() {
    let site = Site::new();
    let r = site.open("R").unwrap();
    site.pair("R", "R");
    assert_eq!(r.assignment(1).unwrap().unwrap().local, [true; 2]);
    pose(&r, 10, 1, 1, 0., 0.).unwrap();
    pose(&r, 20, 1, 1, 0., crate::walk::EYES + 0.01).unwrap();
    pose(&r, 10, 1, 2, 0., 0.).unwrap();
    pose(&r, 20, 1, 2, 0.01, crate::walk::EYES - 0.01).unwrap();
    r.resolve(1).unwrap();
    let v = r.view().unwrap().unwrap();
    assert_eq!(v.inside, Some(true));
    assert_eq!(v.events.len(), 1);
    assert_eq!(v.events[0].substep, 2);
    assert!(r.observe(10, 2, 1, [0x36; 16], 0, [0.; 3], [0.; 3], 0.2).is_err());
}

#[test]
fn a_restarted_member_reports_only_its_unrecorded_local_substeps() {
    let site = Site::new();
    let a = site.open("A").unwrap();
    let b = site.open("B").unwrap();
    site.pair("A", "B");
    pose(&a, 10, 1, 1, 0., 0.).unwrap();
    pose(&b, 20, 1, 1, 0.5, 0.).unwrap();
    drop(b);
    let b = site.open("B").unwrap();
    b.resume(2).unwrap();
    for (t, s) in [(1, 2), (2, 1), (2, 2)] {
        pose(&a, 10, t, s, 0., 0.).unwrap();
    }
    a.resolve(2).unwrap();
    let v = a.view().unwrap().unwrap();
    assert_eq!(v.phase, "unresolved");
    assert_eq!(v.through_tick, 2);
    assert_eq!(v.through_substep, 2);
    assert!(v.events.is_empty());
    assert!(v.reason.contains("restart"));
    for ss in 1..=2 {
        pose(&a, 10, 3, ss, 0., 0.).unwrap();
        pose(&b, 20, 3, ss, 0.3, 0.).unwrap();
    }
    a.resolve(3).unwrap();
    let v = a.view().unwrap().unwrap();
    assert_eq!(v.inside, Some(true));
    assert!(v.events.is_empty());
}

#[test]
fn a_certified_new_owner_takes_the_unsolved_prefix_and_keeps_the_original_pair_receipt() {
    let site = Site::new();
    let a = site.open("A").unwrap();
    let b = site.open("B").unwrap();
    site.pair("A", "B");
    let permit = |region: &str, epoch, tick| Authority {
        region: region.into(),
        epoch,
        actor: 10,
        tick,
        walker: site.0.join("walker"),
    };
    let original = permit("A", 1, 1);
    a.bind_authority(&original).unwrap();
    for ss in 1..=2 {
        a.observe_at(&original, ss, [0x36; 16], [0.; 3], [0.; 3], 0.2).unwrap();
        pose(&b, 20, 1, ss, if ss == 1 { 0.5 } else { 0.3 }, 0.).unwrap();
    }
    let next = permit("B", 2, 2);
    b.bind_authority(&next).unwrap();
    assert_eq!(a.resolve(1).unwrap_err().kind(), io::ErrorKind::PermissionDenied);
    let journal = fs::read(site.path()).unwrap();
    site.pair("A", "B");
    assert_eq!(fs::read(site.path()).unwrap(), journal);
    assert!(ContactStore::pair(site.path(), 10, "B", 20, "B", 1).is_err(), "original assignment is immutable");
    assert!(a.bind_authority(&permit("A", 1, 2)).is_err());
    assert!(a.observe_at(&next, 1, [0x36; 16], [0.; 3], [0.; 3], 0.2).is_err());
    assert!(pose(&b, 10, 2, 1, 0., 0.).is_err(), "tracked bodies require a certificate");
    b.resolve(1).unwrap();
    let begin = b.view().unwrap().unwrap().events.remove(0);
    assert_eq!(begin.solver, "B");
    assert_eq!(begin.solver_epoch, 2);
    let mut legacy = serde_json::to_value(&begin).unwrap();
    legacy.as_object_mut().unwrap().remove("solver_epoch");
    assert_eq!(serde_json::from_value::<ContactEvent>(legacy).unwrap().solver_epoch, 0);
    assert_eq!(begin.owners, ["A", "B"]);
    assert_eq!(begin.body_epochs, [1, 1]);
    for ss in 1..=2 {
        b.observe_at(&next, ss, [0x36; 16], [0.; 3], [0.; 3], 0.2).unwrap();
        pose(&b, 20, 2, ss, 0.6, 0.).unwrap();
    }
    b.resolve(2).unwrap();
    let v = b.view().unwrap().unwrap();
    assert_eq!(v.revisions, [2; 2]);
    assert_eq!(v.events.len(), 2);
    assert_eq!(v.events[1].episode_id, begin.episode_id);
    assert_eq!(v.events[1].owners, ["B", "B"]);
    assert_eq!(v.events[1].body_epochs, [2, 1]);
}

#[test]
fn saturation_preserves_all_sealed_poses_then_recovers_without_an_event_storm() {
    let site = Site::new();
    let a = site.open("A").unwrap();
    let b = site.open("B").unwrap();
    site.pair("A", "B");
    // 128 real low-body samples, then one extendible gap (no peer has answered).
    for tick in 1..=68 {
        for ss in 1..=2 {
            pose(&a, 10, tick, ss, 0., 0.).unwrap();
        }
    }
    let contact = a.fenced().unwrap().pair.unwrap();
    assert_eq!(contact.bodies[0].pending.len(), MAX_PENDING + 1);
    assert!(matches!(&contact.bodies[0].pending[MAX_PENDING - 1].evidence, Evidence::Pose { .. }));
    assert!(matches!(&contact.bodies[0].pending[MAX_PENDING].evidence,Evidence::Missing(reason) if reason==OVERFLOW));
    pose(&a, 10, 68, 1, 0., 0.).unwrap(); // read-only retry inside the discarded suffix
    // Delayed high-body slots are consumed in order. Until the gap the pair
    // alternates at every substep, far beyond the retained 32 transitions.
    for tick in 1..=68 {
        for ss in 1..=2 {
            pose(&b, 20, tick, ss, if ss == 1 { 0.6 } else { 0.3 }, 0.).unwrap();
        }
        a.resolve(tick).unwrap();
    }
    let v = a.view().unwrap().unwrap();
    assert_eq!(v.phase, "unresolved");
    assert_eq!(v.reason, OVERFLOW);
    assert_eq!(v.revisions, [127; 2]);
    assert_eq!(v.events.len(), 32);
    assert_eq!(v.events[0].revisions, [96; 2]);
    assert_eq!(v.events[31].revisions, [127; 2]);
    assert!(v.inside.is_none());
    for ss in 1..=2 {
        pose(&a, 10, 69, ss, 0., 0.).unwrap();
        pose(&b, 20, 69, ss, 0.3, 0.).unwrap();
    }
    a.resolve(69).unwrap();
    let restored = a.view().unwrap().unwrap();
    assert_eq!(restored.inside, Some(true));
    assert_eq!(restored.events, v.events);
    assert_eq!(restored.revisions, [127; 2]);
}

#[test]
fn restart_after_a_transfer_preserves_the_live_previous_owners_late_samples() {
    use crate::checkpoint::WalkerCheckpoint;
    use prost::Message;
    let site = Site::new();
    let a = site.open("A").unwrap();
    let b = site.open("B").unwrap();
    a.resume(0).unwrap();
    b.resume(0).unwrap();
    site.pair("A", "B");
    let path = site.0.join("walker.json");
    let walker =
        WalkerCoordinator::open(path.clone(), "A".into(), [19; 32], site.0.join("ledger"), site.0.join("clock"))
            .unwrap();
    WalkerCoordinator::request(path.clone(), "A", "B", 10, "traveller", 1).unwrap();
    // A real v2 journal at a completed transfer boundary. The fixed-world
    // SDK oracle supplies these same checkpoints through the movement hooks.
    let image = |tick| {
        let mut cp = WalkerCheckpoint {
            tick,
            actor: 10,
            manifest: vec![19; 32],
            namespace: vec![0x36; 16],
            ..Default::default()
        };
        cp.controller.per_world_id = "traveller".into();
        json!({"tick":tick,"data":cp.encode_to_vec()})
    };
    let mut ledger: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    let op = &mut ledger["operation"];
    op["home_session"] = json!(1);
    op["captured"] = image(1);
    op["boundary"] = image(2);
    op["first_target_tick"] = json!(3);
    op["confirmed"] = image(3);
    fs::write(&path, serde_json::to_vec(&ledger).unwrap()).unwrap();
    let first = a.certify(&walker, 10, 1).unwrap().unwrap();
    let late = a.certify(&walker, 10, 2).unwrap().unwrap();
    for ss in 1..=2 {
        a.observe_at(&first, ss, [0x36; 16], [0.; 3], [0.; 3], 0.2).unwrap();
        pose(&b, 20, 1, ss, 0.6, 0.).unwrap();
    }
    for ss in 1..=2 {
        pose(&b, 20, 2, ss, 0.3, 0.).unwrap();
    }
    drop(b);
    let restarted = site.open("B").unwrap();
    let moved = restarted.certify(&walker, 10, 3).unwrap().unwrap();
    assert_eq!((moved.region.as_str(), moved.epoch), ("B", 2));
    restarted.resume(3).unwrap();
    let observed = ContactStore::status(site.path()).unwrap();
    assert_eq!(observed["observed_through"][0]["tick"], 1, "B cannot declare A's tick 2 unavailable");
    for ss in 1..=2 {
        a.observe_at(&late, ss, [0x36; 16], [0.; 3], [0.; 3], 0.2).unwrap();
    }
    restarted.resolve(3).unwrap();
    let result = restarted.view().unwrap().unwrap();
    assert_eq!((result.through_tick, result.through_substep), (3, 2));
    assert_eq!(result.phase, "unresolved");
    assert_eq!(result.revisions, [1, 1]);
    let e = &result.events[0];
    assert_eq!((e.kind.as_str(), e.tick, e.solver.as_str()), ("begin", 2, "B"));
    assert_eq!(e.owners, ["A", "B"]);
    assert_eq!(e.generations, [1, 1]);
    assert_eq!(e.solver_generation, 2);
}
