// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

#![cfg(feature = "road-animation")]

use bevy::math::DVec3;
use osage_world_paris::road_vehicle::impact::animation::{acoustics::PassageGraph, replica::Passage};

const ENERGY: [f64; 3] = [0.25, 0.04, 0.0025];

fn door(z: f64, x: f64) -> Passage {
    let rooms = [("near", z - 2., z), ("far", z, z + 2.)].map(|(id, start, end)| {
        serde_json::json!({
            "id":id,"origin_m":[0,0,0],"yaw_deg":0,"bounds_m":[[-4,0,start],[4,3,end]]
        })
    });
    let panel = [[x, 0., z], [x + 1., 0., z], [x + 1., 2.5, z], [x, 2.5, z]];
    let opened = panel.map(|[u, y, _]| [x, y, z + u - x]);
    let recipe = serde_json::json!({
        "version":1,"door_id":format!("leaf-{x}-{z}"),"rooms":rooms,
        "portal":{"rooms":["near","far"],"corners_m":panel},
        "panel_corners_m":{"closed":panel,"open":opened},
        "material":{"bands_hz":[250,1000,4000],"transmission":ENERGY}
    });
    Passage::from_recipe(&serde_json::to_vec(&recipe).unwrap()).unwrap()
}

#[test]
fn each_leaf_filters_once_in_either_direction() {
    let mut graph = PassageGraph::default();
    let source = DVec3::new(0., 1., -1.);
    let eye = DVec3::new(0., 1., 3.);
    let first = door(0., -0.5);
    let second = door(2., -0.5);
    graph.replace(9, &second, false).unwrap();
    graph.replace(2, &first, false).unwrap();
    for (a, b, ids) in [(source, eye, [2, 9]), (eye, source, [9, 2])] {
        let path = graph.route(a, b);
        assert!(path.complete);
        assert_eq!(path.energy, ENERGY.map(|t| t * t));
        assert_eq!(path.doors, ids);
        assert_eq!(path.relative, a - b);
    }
    graph.replace(9, &second, true).unwrap();
    assert_eq!(graph.route(source, eye).energy, ENERGY);
    graph.replace(2, &first, true).unwrap();
    assert_eq!(graph.route(source, eye).energy, [1.; 3]);
    graph.replace(9, &second, false).unwrap();
    graph.remove(2);
    assert_eq!(graph.route(DVec3::new(0., 1., 1.), eye).energy, ENERGY);
    assert_eq!(graph.route(source, eye).energy, [1.; 3]);
    let mut bad = second;
    bad.aperture_m[2] = 1.;
    assert!(graph.replace(9, &bad, false).is_none());
    assert!(graph.is_empty());
}

#[test]
fn offset_openings_give_the_unfolded_length_and_last_bearing() {
    let mut graph = PassageGraph::default();
    graph.replace(1, &door(0., -2.), false).unwrap();
    graph.replace(2, &door(2., 1.), false).unwrap();
    let source = DVec3::new(0., 1., -1.);
    let eye = DVec3::new(0., 1., 3.);
    // The string touches (-1,1,0) then (1,1,2), exactly four diagonal units.
    let path = graph.route(source, eye);
    let reverse = graph.route(eye, source);
    assert!(path.complete && reverse.complete);
    assert!(path.relative.distance(DVec3::new(4., 0., -4.)) < 1e-4);
    assert!(reverse.relative.distance(DVec3::new(-4., 0., 4.)) < 1e-4);
    assert_eq!(path.energy, ENERGY.map(|t| t * t));
    assert_eq!(path.energy, reverse.energy);
    println!("bent route {:.6} m, bands {:?}", path.relative.length(), path.energy);
}

#[test]
fn a_longer_open_route_beats_a_closed_shortcut_in_both_arrival_orders() {
    for order in [[0, 1, 2], [2, 1, 0]] {
        let mut graph = PassageGraph::default();
        let routes = [(5, door(0., -0.5), false), (6, door(0., -2.), true), (7, door(2., -0.5), true)];
        for i in order {
            let (id, passage, open) = &routes[i];
            graph.replace(*id, passage, *open).unwrap();
        }
        let source = DVec3::new(0., 1., -1.);
        let eye = DVec3::new(0., 1., 3.);
        let path = graph.route(source, eye);
        assert_eq!(path.doors, [6, 7]);
        assert_eq!(path.energy, [1.; 3]);
        assert!(path.relative.length() > 4.);
        graph.remove(6);
        assert_eq!(graph.route(source, eye).doors, [5, 7]);
    }
}

#[test]
fn shared_volumes_rotate_and_move_with_the_corridor() {
    let mut graph = PassageGraph::default();
    let turn = |[x, y, z]: [f64; 3]| [20. + z, 3. + y, -40. - x];
    for (id, z) in [(2, 0.), (1, 2.)] {
        let mut p = door(z, -0.5);
        for cell in &mut p.cells {
            cell.origin_m = turn([0.; 3]).into();
            cell.yaw_deg = 90.;
        }
        for face in [&mut p.aperture_m, &mut p.closed_m, &mut p.open_m] {
            for point in face.as_chunks_mut::<3>().0 {
                *point = turn(*point);
            }
        }
        graph.replace(id, &p, false).unwrap();
    }
    let source = DVec3::from_array(turn([0., 1., -1.]));
    let eye = DVec3::from_array(turn([0., 1., 3.]));
    let result = graph.route(source, eye);
    assert_eq!(result.doors, [2, 1]);
    assert_eq!(result.relative, source - eye);
    assert_eq!(result.energy, ENERGY.map(|t| t * t));
    assert_eq!(graph.route(eye, eye).energy, [1.; 3]);
}

#[test]
fn finite_room_search_marks_an_exhausted_budget() {
    let mut graph = PassageGraph::default();
    for id in 0..70 {
        graph.replace(id, &door(0., -0.5), false).unwrap();
    }
    let result = graph.route(DVec3::new(0., 1., -1.), DVec3::new(0., 1., 1.));
    assert!(!result.complete);
    assert_eq!(result.doors, [0]);
    assert_eq!(result.energy, ENERGY);
}

#[test]
fn free_exit_belongs_to_the_published_entity_and_has_no_leaf() {
    use osage_world_paris::road_vehicle::impact::animation::replica::passage::Exit;
    let mut graph = PassageGraph::default();
    let mut passage = door(0., -0.5);
    let far = door(2., -0.5);
    let source = DVec3::new(0., 1., -1.);
    let arrival = DVec3::new(0., 1., 3.);
    graph.replace(7, &passage, false).unwrap();
    assert_eq!(graph.route(source, arrival).energy, [1.; 3]);
    passage.exit = Some(Exit { room: Some(far.cells[1].clone()), aperture_m: far.aperture_m });
    for open in [false, true, false] {
        graph.replace(7, &passage, open).unwrap();
        for (a, b) in [(source, arrival), (arrival, source)] {
            let path = graph.route(a, b);
            assert!(path.complete);
            assert_eq!(path.relative, a - b);
            assert_eq!(path.energy, if open { [1.; 3] } else { ENERGY });
            assert_eq!(path.doors, [7]);
        }
        let exit = graph.route(DVec3::new(0., 1., 1.), arrival);
        assert!(exit.doors.is_empty());
        assert_eq!(exit.energy, [1.; 3]);
    }
    graph.remove(7);
    assert!(graph.is_empty());
    graph.replace(7, &passage, false).unwrap();
    // Same wall and distinct boxes, but both interiors face the same way.
    let room = passage.exit.as_mut().unwrap().room.as_mut().unwrap();
    room.bounds_m[2] = 1.;
    room.bounds_m[5] = 2.;
    assert!(graph.replace(7, &passage, false).is_none());
    assert!(graph.is_empty());
}
