// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use osage_scenario::{library::ProductKeys, spatial::Trip};

fn missions(d: Draft, actor: u64) -> (Library, Recipe, Recipe) {
    let mut keys = ProductKeys::named("hall", 1);
    let (mut shelves, original) = d.clone().into_library("passage", keys.clone()).unwrap();
    let mut changed = d;
    changed.space.required.push(Trip { actor, to: 2, depart: 0, before: changed.duration });
    keys.mission.revision += 1;
    let (second, variant) = changed.into_library("passage", keys).unwrap();
    shelves.missions.extend(second.missions);
    (Library::new(shelves).unwrap(), original, variant)
}

#[test]
#[ignore = "release measurement of inspecting and selecting two 512-person missions"]
fn compare_mission_preparation() {
    let eager = measure_mission_preparation(true);
    assert_eq!(eager, measure_mission_preparation(false));
}

fn measure_mission_preparation(eager: bool) -> Vec<osage_scenario::Attempt> {
    use std::time::Instant;

    eprintln!("eager {eager}");
    let (mut d, frame) = hall(0, true);
    d.duration = 512 * 1024;
    d.layout.as_mut().unwrap().doors[0].closes = d.duration;
    for person in &mut d.space.people {
        person.leaves = d.duration;
        person.door_speed_cm_s = [90u32, 120, 150, 180][(person.id / 2 % 4) as usize].try_into().ok();
    }
    let id = d.brief.resolve().unwrap().id;
    // Reproduce the old four preparations without needing an old binary.
    // Two independent libraries cannot reuse a selected plan.
    let independent = eager.then(|| missions(d.clone(), 100).0);
    let (shelf, original, changed) = missions(d, 100);
    let start = Instant::now();
    let map = shelf.preview(&original, id).unwrap();
    if eager {
        map.standing.prepare_traffic();
    }
    eprintln!("preview {:?}", start.elapsed());
    let start = Instant::now();
    let review = shelf.review(&original, id).unwrap();
    if eager {
        review.map.standing.prepare_traffic();
    }
    eprintln!("review {:?}", start.elapsed());
    assert_eq!(map.standing, review.map.standing);
    assert_eq!(map.space, review.map.space);
    let start = Instant::now();
    let a = shelf.compile(&original).unwrap();
    eprintln!("first build {:?}", start.elapsed());
    let start = Instant::now();
    let b = independent.as_ref().unwrap_or(&shelf).compile(&changed).unwrap();
    eprintln!("second build {:?}", start.elapsed());
    assert_ne!(a.space().witnesses(), b.space().witnesses());
    assert_eq!(a.program().standing(), map.standing.as_ref());
    assert_eq!(b.program().standing(), map.standing.as_ref());
    assert_eq!(std::ptr::eq(a.program().standing(), b.program().standing()), !eager);
    let mut reference = None;
    for (i, model) in [a, b].into_iter().enumerate() {
        let start = Instant::now();
        let mut run = Run::new(1, model);
        eprintln!("open {i} {:?}", start.elapsed());
        let input = frame.clone();
        let start = Instant::now();
        let attempts = &run.advance(input).unwrap().receipt.attempts;
        eprintln!("burst {i} {:?}", start.elapsed());
        assert_eq!(attempts.len(), 512);
        if let Some(first) = &reference {
            assert_eq!(attempts, first);
        } else {
            reference = Some(attempts.clone());
        }
    }
    reference.unwrap()
}

#[test]
fn parallel_selections_share_geometry_but_keep_missions_calendars_and_archives_separate() {
    use std::{ptr, sync::Barrier, thread};

    let (library, original, changed) = missions(crossing_people(Some(1), true), 30);
    let sibling = library.clone();
    let start = Barrier::new(2);
    let (a, b) = thread::scope(|scope| {
        let task = scope.spawn(|| {
            start.wait();
            sibling.compile(&changed).unwrap()
        });
        start.wait();
        let a = library.compile(&original).unwrap();
        (a, task.join().unwrap())
    });
    let selected = a.program().standing();
    assert!(ptr::eq(selected, b.program().standing()));
    assert_ne!(a.program().sources(), b.program().sources());
    assert_ne!(a.space().witnesses(), b.space().witnesses());
    let mut left = a.program().traffic().unwrap();
    let mut right = b.program().traffic().unwrap();
    let first = left.request(30, 1, 2, 0, None);
    assert!(first.route.is_some());
    assert_eq!((left.booked(), right.booked()), (1, 0));
    assert_eq!(first, right.request(30, 1, 2, 0, None));
    let opposing = right.request(15, 2, 1, 0, None);
    assert!(!opposing.conflicts.is_empty());
    assert_eq!((left.booked(), right.booked()), (1, 2));
    assert_eq!(opposing, left.request(15, 2, 1, 0, None));

    let mut stale = original.clone();
    stale.selections = changed.selections.clone();
    assert!(library.compile(&stale).unwrap_err().to_string().contains("review"));
    assert!(library.link(&original, &[]).is_err());
    let producer = osage_scenario::Producer { actor: 30, verb: 7, recipient: None, object: None };
    let custom = library.link(&original, &[producer]).unwrap();
    assert!(ptr::eq(selected, custom.standing()));
    assert_eq!(custom.traffic().unwrap().booked(), 0);

    let bytes = archive::save(&Run::new(1, a.clone())).unwrap();
    let limits = archive::Limits { bytes: 1 << 20, ticks: 24 };
    assert!(matches!(archive::load(b, &bytes, limits), Err(archive::Error::WrongBuild)));
    let rebuilt = library.compile(&original).unwrap();
    assert!(ptr::eq(selected, rebuilt.program().standing()));
    archive::load(rebuilt, &bytes, limits).unwrap();
}

#[test]
fn reuse_compares_the_compiled_people_and_courses_and_remembers_only_the_latest_selection() {
    use std::ptr;

    let mut d = crossing_people(None, true);
    d.layout.as_mut().unwrap().doors[0].ticks = 4;
    let mut keys = ProductKeys::named("hall", 1);
    let (mut shelves, original) = d.clone().into_library("passage", keys.clone()).unwrap();
    keys.population.revision = 2;
    let slower = pace::runner_speed(&d, 90);
    let (other, changed_pace) = slower.clone().into_library("passage", keys.clone()).unwrap();
    shelves.populations.extend(other.populations);
    keys.setting.revision = 2;
    let mut relocated = slower;
    relocated.layout.as_mut().unwrap().doors[0].span_cm = [130, 230];
    let expected = compile(&relocated).unwrap();
    let (other, moved) = relocated.into_library("passage", keys).unwrap();
    shelves.settings.extend(other.settings);
    let library = Library::new(shelves).unwrap();

    let a = library.compile(&original).unwrap();
    let b = library.compile(&changed_pace).unwrap();
    let c = library.compile(&moved).unwrap();
    let plan = |package: &Package| package.program().standing().courses()[&(30, 11)].ticks().unwrap();
    assert_eq!((plan(&a), plan(&b)), (4, 7));
    assert_ne!(b.program().standing(), c.program().standing());
    assert_eq!(c.program().standing(), expected.program().standing());
    let again = library.compile(&original).unwrap();
    assert_eq!(a, again);
    assert!(!ptr::eq(a.program().standing(), again.program().standing()));
    let repeated = library.compile(&original).unwrap();
    assert!(ptr::eq(again.program().standing(), repeated.program().standing()));
}
