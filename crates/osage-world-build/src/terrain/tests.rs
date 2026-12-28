// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::{
    Blueprint, Person, Space, build,
    frames::Frames,
    scope::Dependencies,
    sight::{SightLines, Visibility},
};
use Surface::*;

fn cell(at: [u32; 2], height_cm: i64, surface: Surface, id: u64) -> Cell {
    Cell { at, height_cm, surface, evidence: vec![id] }
}

fn strip() -> Patch {
    Patch {
        frame: "enu/1".into(),
        origin_cm: [-150, -50],
        size: [3, 1],
        cell_cm: 100,
        eye_cm: 20,
        max_step_cm: 10,
        anchor_base: 10,
        link_base: 100,
        barrier_base: 200,
        evidence: vec![1],
        cells: vec![
            cell([0, 0], 0, Land { ticks: 3 }, 2),
            cell([2, 0], 0, Land { ticks: 2 }, 3),
            cell([1, 0], 0, Water {}, 4),
            cell([1, 0], 10, Land { ticks: 4 }, 5),
            cell([1, 0], 10, Road { ticks: 1 }, 6),
            cell([1, 0], 20, Land { ticks: 4 }, 7),
            cell([1, 0], 19, Rock {}, 8),
        ],
    }
}

fn assemble(c: Construction) -> (Space, SightLines) {
    let sight = SightLines::new(&c.barriers).unwrap();
    let bp = Blueprint {
        frame: "enu/1".into(),
        anchors: c.anchors,
        links: c.links,
        placement: Default::default(),
        people: vec![Person {
            door_speed_cm_s: None,
            size: None,
            id: 7,
            at: 10,
            enters: 0,
            leaves: 10,
            passes: vec![],
            evidence: vec![1],
        }],
        required: vec![],
    };
    let all = (1..=8).collect();
    (build(&bp, 10, &all, &all).unwrap(), sight)
}

#[test]
fn the_same_strip_controls_approach_entry_costs_and_visibility() {
    use Visibility::*;
    let p = strip();
    assert_eq!(p.references().collect::<Vec<_>>(), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert_eq!(p.reserved().unwrap(), Reserved { anchors: 10..=12, links: 100..=111, barriers: 200..=202 });
    for (id, arrival, view) in
        [(4, None, Clear), (5, Some(6), Clear), (6, Some(3), Clear), (7, None, Blocked(201)), (8, None, Clear)]
    {
        let active = [1, 2, 3, id].into();
        let c = p.construct("enu/1", &active, 10).unwrap();
        let mut reordered = p.clone();
        reordered.cells.reverse();
        assert_eq!(reordered.construct("enu/1", &active, 10).unwrap(), c);
        assert_eq!(c.barriers[1].evidence, [1, id]);
        assert_eq!(c.barriers[1].min_cm, [-50, -50, i64::MIN]);
        if arrival.is_some() {
            assert_eq!(c.links[0].id, 100);
            assert_eq!(c.links[0].evidence, [1, 2, id]);
            assert_eq!(c.links[3].id, 110);
        }
        let (space, sight) = assemble(c);
        let frames = Frames::build(&space, 10, &[]).unwrap();
        assert_eq!(frames.position(10, 0), Some([-100, 0, 20]));
        assert_eq!(frames.position(12, 0), Some([100, 0, 20]));
        assert_eq!(space.route(7, 10, 12, 0).map(|r| r.arrival), arrival);
        assert_eq!(space.route(7, 12, 10, 0).map(|r| r.arrival), arrival.map(|t| t + 1));
        assert_eq!(sight.visibility(&frames, 10, 12, 0, 200), view);
        let scope = space.scope(4, &[7], &Dependencies { visible: vec![12], ..Default::default() }).unwrap();
        assert_eq!(scope.reachable.contains(&12), id == 6);
        assert_eq!(scope.remote.contains(&12), id != 6);
    }
}

#[test]
fn every_small_map_matches_explicit_tick_expansion() {
    // Enumerate all three non-spawn cells, including a walkable step,
    // a forbidden cliff and a cheaper bypass. Compare all four destinations.
    let mut cases = 0;
    for mut code in 0..125 {
        let mut p = strip();
        p.size = [2, 2];
        p.cells.truncate(1);
        for at in [[1, 0], [0, 1], [1, 1]] {
            let (h, s) =
                [(0, Water {}), (0, Rock {}), (0, Road { ticks: 1 }), (10, Land { ticks: 3 }), (11, Land { ticks: 2 })]
                    [code % 5];
            code /= 5;
            p.cells.push(cell(at, h, s, 2));
        }
        let mut at = [[false; 4]; 10];
        at[0][0] = true;
        for t in 0..10 {
            for (i, a) in p.cells.iter().enumerate() {
                if !at[t][i] {
                    continue;
                }
                if t < 9 {
                    at[t + 1][i] = true;
                }
                for (j, b) in p.cells.iter().enumerate() {
                    let cost = match b.surface {
                        Land { ticks } | Road { ticks } => ticks as usize,
                        _ => continue,
                    };
                    if a.at[0].abs_diff(b.at[0]) + a.at[1].abs_diff(b.at[1]) == 1
                        && (a.height_cm - b.height_cm).abs() <= 10
                        && t + cost < 10
                    {
                        at[t + cost][j] = true;
                    }
                }
            }
        }
        let (space, _) = assemble(p.construct("enu/1", &[1, 2].into(), 10).unwrap());
        for i in 0..4 {
            assert_eq!(
                space.route(7, 10, 10 + i as u64, 0).map(|r| r.arrival as usize),
                at.iter().position(|row| row[i])
            );
            cases += 1;
        }
    }
    assert_eq!(cases, 500);
}

#[test]
fn reject_ambiguous_missing_misaligned_or_oversized_input() {
    let p = strip();
    let active = [1, 2, 3, 4].into();
    assert!(p.construct("enu/2", &active, 10).is_err());
    assert!(p.construct("enu/1", &active, 0).is_err());
    for ids in [vec![2, 3, 4], vec![1, 2, 3], vec![1, 2, 3, 4, 5]] {
        assert!(p.construct("enu/1", &ids.into_iter().collect(), 10).is_err());
    }
    let mutations: &[fn(&mut Patch)] = &[
        |p| p.size = [u32::MAX; 2],
        |p| p.size = [u32::MAX, 1],
        |p| p.size[0] = 0,
        |p| p.frame.clear(),
        |p| p.cell_cm = 0,
        |p| p.cell_cm = 5,
        |p| p.cell_cm = u64::MAX - 1,
        |p| p.origin_cm[1] = i64::MAX,
        |p| p.eye_cm = 0,
        |p| p.cells[0].height_cm = i64::MAX,
        |p| p.cells[4].surface = Road { ticks: 0 },
        |p| p.cells[3].at = [3, 0],
        |p| p.anchor_base = u64::MAX,
        |p| p.link_base = u64::MAX - 10,
        |p| p.barrier_base = u64::MAX,
        |p| p.evidence.clear(),
        |p| p.cells[2].evidence.clear(),
    ];
    for (index, change) in mutations.iter().enumerate() {
        let mut bad = p.clone();
        change(&mut bad);
        assert!(bad.construct("enu/1", &active, 10).is_err(), "mutation {index}");
    }
}

#[test]
fn extreme_corners_heights_and_ids_fit_without_wrapping() {
    let mut p = strip();
    p.size = [1, 1];
    p.cells.truncate(1);
    p.cells[0].height_cm = i64::MIN;
    p.origin_cm = [i64::MIN; 2];
    p.cell_cm = u64::MAX - 1;
    p.eye_cm = u64::MAX;
    p.anchor_base = u64::MAX;
    p.barrier_base = u64::MAX;
    p.link_base = u64::MAX - 3;
    let c = p.construct("enu/1", &[1, 2].into(), 10).unwrap();
    assert_eq!(c.anchors[0].position_cm, [-1, -1, i64::MAX]);
    assert_eq!(c.barriers[0].max_cm, [i64::MAX - 1, i64::MAX - 1, i64::MIN]);
    assert!(c.links.is_empty());
    assert!(p.reserved().unwrap().links.contains(&u64::MAX));
}
