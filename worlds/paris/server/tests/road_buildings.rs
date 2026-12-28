// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Verify the same contact decoder used by visit admission, including facade openings.
#[path = "../src/visit/road_vehicle.rs"]
mod road_vehicle;

use osage_world_paris::road_vehicle::{DriverInput, RoadVehicle};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn hex(digest: &[u8]) -> String {
    use std::fmt::Write;
    let mut result = String::new();
    for byte in digest {
        write!(result, "{byte:02x}").unwrap();
    }
    result
}

fn drive(shapes: &[Value], scene: &str, spawn: [f32; 2], heading: [f32; 2]) -> anyhow::Result<RoadVehicle> {
    let course = json!({"version":1,"id":"building-probe","spawn_xz":spawn,"forward_xz":heading,
                        "surface":"dry-asphalt","collider":"collider/road"});
    let mut contact = json!({"scene_sha256":"test", "shapes":[{"name":"collider/road",
        "positions":[-50,0,-50,-50,0,350,350,0,350,350,0,-50],"indices":[0,1,2,0,2,3]}]});
    contact["shapes"].as_array_mut().unwrap().extend_from_slice(shapes);
    let bytes = serde_json::to_vec(&contact)?;
    assert_eq!(road_vehicle::surface(&bytes, Some("test"))?.1.len(), 2);
    Ok(road_vehicle::admit(&serde_json::to_vec(&course)?, &bytes, scene)?.into_vehicle())
}

fn panel(x0: f32, x1: f32, z: f32) -> Value {
    json!({"name":"collider/BATIMENT1","positions":[x0,0,z,x1,0,z,x1,3,z,x0,3,z],"indices":[0,1,2,0,2,3]})
}

#[test]
fn passage_is_not_filled_by_the_building_bounds() {
    let mut opening = panel(-5., -2., 8.);
    let right = panel(2., 5., 8.);
    opening["positions"].as_array_mut().unwrap().extend_from_slice(right["positions"].as_array().unwrap());
    opening["indices"] = json!([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    let run = |shapes: &[Value]| {
        let mut car = drive(shapes, "test", [0., 0.], [0., 1.]).unwrap();
        car.set_forward_speed(10.).unwrap();
        (0..90).map(|_| car.step(DriverInput::default())).collect::<Vec<_>>()
    };
    let clear = run(&[]);
    assert_eq!(run(&[opening]), clear);
    assert!(clear.last().unwrap().center_m[2] > 14.);
    let closed = run(&[panel(-5., 5., 8.)]);
    assert!(closed.iter().all(|s| s.center_m[2] < 6.1));
    assert!(closed.iter().any(|s| s.center_m[2] > 5.8));
}

#[test]
fn reject_unbound_ambiguous_malformed_or_overlapping_buildings() {
    let wall = panel(-5., 5., 8.);
    let admit = |shapes: &[Value], scene| drive(shapes, scene, [0., 0.], [0., 1.]);
    assert!(admit(std::slice::from_ref(&wall), "other").is_err());
    assert!(admit(&[wall.clone(), wall.clone()], "test").is_err());
    assert!(admit(&[panel(-5., 5., 0.)], "test").is_err());
    for bad in [json!([0, 1]), json!([0, 1, 4]), json!([0, 1, 1]), json!([])] {
        let mut shape = wall.clone();
        shape["indices"] = bad;
        assert!(admit(&[shape], "test").is_err());
    }
}

#[test]
#[ignore = "requires the retained Grenelle contact object"]
fn glancing_pass_along_retained_grenelle_facade() {
    let bytes = std::fs::read(std::env::var_os("OSAGE_BUILDING_CONTACT").unwrap()).unwrap();
    assert_eq!(hex(&Sha256::digest(&bytes)), "70e0bdf72ef1fac7fb2a3a2837a25107b637558c2840bc02d88b0154115ffef2");
    let contact: Value = serde_json::from_slice(&bytes).unwrap();
    let walls: Vec<_> = contact["shapes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| s["name"].as_str().unwrap().starts_with("collider/BATIMENT"))
        .cloned()
        .collect();
    assert_eq!(walls.len(), 34);
    assert_eq!(walls.iter().map(|s| s["indices"].as_array().unwrap().len() / 3).sum::<usize>(), 5248);
    // Outer edge of BATIMENT0000000000163895, local XZ metres. The test pavement is artificial.
    let [x, z] = [116.92156_f32, 166.53981_f32];
    let (dx, dz) = (158.799 - x, 230.17242 - z);
    let length = dx.hypot(dz);
    let (u, v) = (dx / length, dz / length);
    let spawn = [x + 10. * u + 1.7 * v, z + 10. * v - 1.7 * u];
    let heading = [u - 0.08 * v, v + 0.08 * u];
    for include in [false, true] {
        let selected: Vec<_> =
            walls.iter().filter(|s| include || s["name"] != "collider/BATIMENT0000000000163895").cloned().collect();
        let mut car = drive(&selected, "test", spawn, heading).unwrap();
        car.set_forward_speed(15.).unwrap();
        let mut loaded = 0;
        let mut clearance = f32::INFINITY;
        for _ in 0..100 {
            let state = car.step(DriverInput::default());
            assert!(state.wheel_contacts.iter().all(|v| *v));
            let [cx, _, cz] = state.center_m;
            clearance = clearance.min((cx - x) * v - (cz - z) * u);
            if state.wall_power_w > 0. {
                loaded += 1;
            }
        }
        println!("Grenelle retained={include} centre clearance={clearance:.4} m loaded={loaded}");
        if include {
            assert!(loaded > 0 && clearance > 0.7);
        } else {
            assert_eq!(loaded, 0);
            assert!(clearance < 0.);
        }
    }
}

#[test]
fn arch_requires_one_scene_bound_mesh_and_keeps_building_ids_numeric() {
    let mut arch = panel(-5., 5., 8.);
    arch["name"] = json!("collider/cygnes-arch");
    let admit = |shapes: &[Value], scene| drive(shapes, scene, [0., 0.], [0., 1.]);
    assert!(admit(std::slice::from_ref(&arch), "other").is_err());
    assert!(admit(&[arch.clone(), arch.clone()], "test").is_err());
    let mut car = admit(&[arch.clone(), panel(-5., 5., 20.)], "test").unwrap();
    car.set_forward_speed(10.).unwrap();
    assert!((0..90).all(|_| car.step(DriverInput::default()).center_m[2] < 6.1));
    arch["indices"] = json!([0, 1, 4]);
    assert!(admit(std::slice::from_ref(&arch), "test").is_err());
    arch["name"] = json!("collider/cygnes-arch-trim");
    assert!(admit(std::slice::from_ref(&arch), "test").is_ok());
    arch["name"] = json!("collider/BATIMENTarch");
    arch["indices"] = json!([0, 1, 2]);
    assert!(admit(&[arch], "test").is_err());
}

#[test]
#[ignore = "requires the D-377 island arch contact object"]
fn four_piers_block_the_chassis_and_open_lanes_preserve_every_state() {
    let bytes = std::fs::read(std::env::var_os("OSAGE_ARCH_CONTACT").unwrap()).unwrap();
    assert_eq!(hex(&Sha256::digest(&bytes)), "462012a97315cfdf0a5213a430d850627980d41c7d821af970e8d37784c4d616");
    let mut control: Value = serde_json::from_slice(&bytes).unwrap();
    control["shapes"].as_array_mut().unwrap().retain(|s| s["name"] != "collider/cygnes-arch");
    let scene = control["scene_sha256"].as_str().unwrap();
    let control = serde_json::to_vec(&control).unwrap();
    // Deck frame from the pinned route. Approach the outer faces from both banks.
    let [u, v] = [0.54195267_f32, 0.840409];
    let [x, z] = [74.27331 - 122.13 * u, 115.09425 - 122.13 * v];
    for dir in [-1., 1.] {
        for offset in [-8.39_f32, -3.25, 0., 3.25, 8.39] {
            let spawn = [x - 18. * dir * u - offset * v, z - 18. * dir * v + offset * u];
            let course = serde_json::to_vec(&json!({"version":1,"id":"arch-probe","spawn_xz":spawn,
                "forward_xz":[dir*u,dir*v],"surface":"dry-asphalt","collider":"collider/road"}))
            .unwrap();
            let run = |contact: &[u8]| {
                let mut car = road_vehicle::admit(&course, contact, scene).unwrap().into_vehicle();
                car.set_forward_speed(12.).unwrap();
                (0..200).map(|_| car.step(DriverInput::default())).collect::<Vec<_>>()
            };
            let clear = run(&control);
            let actual = run(&bytes);
            let station = |[cx, _, cz]: [f32; 3]| dir * ((cx - x) * u + (cz - z) * v);
            let end = station(clear.last().unwrap().center_m);
            let peak = actual.iter().map(|s| station(s.center_m)).fold(f32::NEG_INFINITY, f32::max);
            println!("dir={dir} offset={offset} control={end:.3} peak={peak:.3}");
            assert!(end > 14.);
            assert!(clear.iter().all(|s| s.wheel_contacts.iter().all(|c| *c)));
            if offset.abs() == 3.25 {
                assert!((-12.6..-11.9).contains(&peak));
            } else {
                assert!(actual == clear, "changed free lane at {offset} in direction {dir}");
            }
        }
    }
}

#[test]
fn passy_requires_one_bound_avenue_and_a_crossing_width() {
    let course = json!({"version":1,"id":"passy","spawn_xz":[0,0],"forward_xz":[0,1],
        "surface":"dry-asphalt","collider":"collider/road"});
    let avenue = json!({"name":"collider/passy-avenue",
        "positions":[-50,-0.65,-50,-50,-0.65,50,50,-0.65,50,50,-0.65,-50],"indices":[0,1,2,0,2,3]});
    let trial = |count, scene, width| {
        let contact = json!({"scene_sha256":"test","shapes":vec![avenue.clone();count]});
        road_vehicle::passy(
            course.to_string().as_bytes(),
            contact.to_string().as_bytes(),
            scene,
            [[0., 0.], [width, 0.]],
            osage_world_paris::road_visit::PassyPlan::Solo,
        )
    };
    assert!(trial(1, "test", 11.4).is_ok());
    assert!(trial(1, "different", 11.4).is_err());
    assert!(trial(1, "test", 10.).is_err());
    assert!(trial(0, "test", 11.4).is_err());
    assert!(trial(2, "test", 11.4).is_err());
}
