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
