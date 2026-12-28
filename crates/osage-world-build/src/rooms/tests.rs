// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

mod paths;
use crate::{
    Blueprint, Person, Space, build,
    frames::Frames,
    sight::{SightLines, Visibility},
};

fn pair() -> Layout {
    Layout {
        separate_travellers: false,
        standing_gap_cm: None,
        floor_cm: 0,
        ceiling_cm: 10,
        rooms: vec![
            Room {
                id: 8,
                min_cm: [-10, -5],
                max_cm: [0, 5],
                position_cm: [-5, 0, 4],
                walls: [1, 2, 3, 4],
                evidence: vec![1],
            },
            Room {
                id: 4,
                min_cm: [0, -5],
                max_cm: [10, 5],
                position_cm: [5, 0, 4],
                walls: [2, 5, 6, 7],
                evidence: vec![2],
            },
        ],
        doors: vec![Door {
            wall: 2,
            span_cm: [-2, 2],
            top_cm: 7,
            fragments: [8, 9],
            links: [12, 13],
            ticks: 2,
            opens: 3,
            closes: 6,
            pass: Some(7),
            passage: None,
            evidence: vec![3, 1],
        }],
    }
}

fn assemble(l: &Layout, selected: BTreeSet<u64>) -> (Space, Visibility) {
    let c = l.construct(&selected).unwrap();
    let mut people = vec![];
    if selected.contains(&1) {
        for (id, passes) in [(1, vec![7]), (2, vec![])] {
            people.push(Person {
                door_speed_cm_s: None,
                size: None,
                id,
                at: 8,
                enters: 0,
                leaves: 10,
                passes,
                evidence: vec![1],
            });
        }
    }
    let plan = Blueprint {
        frame: "test/1".into(),
        anchors: c.anchors,
        links: c.links,
        people,
        placement: Default::default(),
        required: vec![],
    };
    let space = build(&plan, 10, &[1, 2, 3].into(), &selected).unwrap();
    let frames = Frames::build(&space, 10, &[]).unwrap();
    let sight = SightLines::new(&c.barriers).unwrap();
    (space, sight.visibility(&frames, 8, 4, 0, u64::MAX))
}

#[test]
fn the_same_opening_controls_sight_and_travel() {
    let mut l = pair();
    let (space, view) = assemble(&l, [1, 2, 3].into());
    assert_eq!(view, Visibility::Clear);
    assert_eq!(space.route(1, 8, 4, 0).unwrap().arrival, 5);
    assert_eq!(space.route(1, 4, 8, 4).unwrap().crossings[0].link, 13);
    assert!(space.route(1, 8, 4, 5).is_none());
    assert!(space.route(2, 8, 4, 0).is_none());
    l.doors[0].span_cm = [1, 4];
    let (space, view) = assemble(&l, [1, 2, 3].into());
    assert_eq!(view, Visibility::Blocked(2));
    assert!(space.route(1, 8, 4, 0).is_some());
    l.doors.clear();
    let (space, view) = assemble(&l, [1, 2, 3].into());
    assert_eq!(view, Visibility::Blocked(2));
    assert!(space.route(1, 8, 4, 0).is_none());
}

#[test]
fn each_evidence_subset_seals_unsupported_openings() {
    for mask in 0..8 {
        let ids: BTreeSet<u64> = (1..=3).filter(|i| mask & (1 << (i - 1)) != 0).collect();
        let c = pair().construct(&ids).unwrap();
        let (space, view) = assemble(&pair(), ids.clone());
        assert_eq!(space.route(1, 8, 4, 0).is_some(), mask == 7);
        assert_eq!(c.links.len(), if mask == 7 { 2 } else { 0 });
        assert_eq!(c.door_paths.len(), c.links.len());
        match mask & 3 {
            0 => assert_eq!(c, Construction::default()),
            1 | 2 => {
                assert_eq!(view, Visibility::Unavailable);
                assert_eq!(c.barriers.len(), 4);
                let wall = c.barriers.iter().find(|b| b.id == 2).unwrap();
                assert_eq!((wall.min_cm, wall.max_cm), ([0, -5, 0], [0, 5, 10]));
                assert_eq!(wall.evidence, [mask & 3]);
            }
            _ if mask == 7 => {
                assert_eq!(view, Visibility::Clear);
                assert_eq!(c.barriers.len(), 9);
                for b in c.barriers.iter().filter(|b| matches!(b.id, 2 | 8 | 9)) {
                    assert_eq!(b.evidence, [1, 2, 3]);
                }
                assert!(c.links.iter().all(|l| l.evidence == [1, 2, 3]));
            }
            _ => {
                assert_eq!(view, Visibility::Blocked(2));
                assert_eq!(c.barriers.len(), 7);
            }
        }
        let mut reordered = pair();
        reordered.rooms.reverse();
        reordered.doors[0].evidence.reverse();
        assert_eq!(reordered.construct(&ids).unwrap(), c);
    }
}

#[test]
fn independent_midplane_oracle_on_both_axes() {
    // Every segment joins points equidistant from the separating plane.
    // Test the doubled midpoint directly against the authored void.
    let mut count = 0;
    for axis in 0..2 {
        let mut plan = pair();
        if axis == 1 {
            for r in &mut plan.rooms {
                r.min_cm.swap(0, 1);
                r.max_cm.swap(0, 1);
                r.position_cm.swap(0, 1);
                r.walls.rotate_left(2);
            }
        }
        let generated = plan.construct(&[1, 2, 3].into()).unwrap();
        let sight = SightLines::new(&generated.barriers).unwrap();
        let mut map = Blueprint {
            frame: "test/1".into(),
            anchors: generated.anchors,
            links: generated.links,
            people: vec![],
            placement: Default::default(),
            required: vec![],
        };
        let all = [1, 2, 3].into();
        for a in -4..=4 {
            for b in -4..=4 {
                for za in 1..=9 {
                    for zb in 1..=9 {
                        map.anchors[0].position_cm[1 - axis] = a;
                        map.anchors[0].position_cm[2] = za;
                        map.anchors[1].position_cm[1 - axis] = b;
                        map.anchors[1].position_cm[2] = zb;
                        let space = build(&map, 10, &all, &all).unwrap();
                        let frames = Frames::build(&space, 10, &[]).unwrap();
                        let visible = sight.visibility(&frames, 4, 8, 0, 40) == Visibility::Clear;
                        assert_eq!(visible, -4 < a + b && a + b < 4 && za + zb < 14);
                        count += 1;
                    }
                }
            }
        }
    }
    assert_eq!(count, 13_122);
}

#[test]
fn extremes_and_inactive_malformed_plans() {
    let mut extreme = pair();
    extreme.rooms[0].min_cm[0] = i64::MIN;
    extreme.rooms[1].max_cm[0] = i64::MAX;
    extreme.floor_cm = i64::MIN;
    extreme.ceiling_cm = i64::MAX;
    assert_eq!(assemble(&extreme, [1, 2, 3].into()).1, Visibility::Clear);
    let invalid: &[fn(&mut Layout)] = &[
        |l| l.floor_cm = 10,
        |l| l.rooms.clear(),
        |l| l.rooms[1].id = 8,
        |l| l.rooms[0].position_cm[0] = 0,
        |l| l.rooms[1].min_cm[0] = -1,
        |l| l.rooms[0].max_cm[1] = 4,
        |l| l.rooms[1].walls[0] = 17,
        |l| l.rooms[0].walls[1] = 1,
        |l| l.rooms[1].evidence.clear(),
        |l| l.doors[0].wall = 1,
        |l| l.doors[0].wall = 99,
        |l| l.doors[0].span_cm = [-5, 2],
        |l| l.doors[0].span_cm = [1, 1],
        |l| l.doors[0].top_cm = 10,
        |l| l.doors[0].top_cm = 0,
        |l| l.doors[0].ticks = 0,
        |l| l.doors[0].opens = u64::MAX,
        |l| l.doors[0].closes = 4,
        |l| l.doors[0].fragments[1] = 2,
        |l| l.doors[0].links[1] = 12,
        |l| l.doors[0].evidence.clear(),
        |l| l.doors.push(l.doors[0].clone()),
    ];
    for (index, change) in invalid.iter().enumerate() {
        let mut plan = pair();
        change(&mut plan);
        assert!(plan.construct(&BTreeSet::new()).is_err(), "mutation {index}");
    }
}
