// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One instance per visit connection. JavaScript copies protobuf bytes in,
//! then reads the apparent relative vector and band energies synchronously.
use glam::DVec3;
use prost::Message;
use std::cell::RefCell;

pub mod replica {
    include!(concat!(env!("OUT_DIR"), "/paris.impact.v1.rs"));
}

#[path = "../../world/src/road_vehicle/impact/animation/acoustics.rs"]
pub mod acoustics;

thread_local! {
    static GRAPH: RefCell<acoustics::PassageGraph> = RefCell::default();
    static INPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<[f64; 6]> = const { RefCell::new([0.; 6]) };
}

#[unsafe(no_mangle)]
pub extern "C" fn passage_input(size: usize) -> *mut u8 {
    INPUT.with_borrow_mut(|bytes| {
        bytes.resize(size, 0);
        bytes.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn passage_remove(id: u64) {
    GRAPH.with_borrow_mut(|graph| graph.remove(id));
}

#[unsafe(no_mangle)]
pub extern "C" fn passage_replace(id: u64, open: bool) -> bool {
    passage_remove(id);
    let Ok(packet) = INPUT.with_borrow(|bytes| replica::Passage::decode(bytes.as_slice())) else {
        return false;
    };
    GRAPH.with_borrow_mut(|graph| graph.replace(id, &packet, open).is_some())
}

#[unsafe(no_mangle)]
pub extern "C" fn passage_route(x: f64, y: f64, z: f64, ex: f64, ey: f64, ez: f64) -> *const f64 {
    GRAPH.with_borrow(|graph| {
        let source = DVec3::new(x, y, z);
        let eye = DVec3::new(ex, ey, ez);
        if graph.is_empty() || !source.is_finite() || !eye.is_finite() {
            return std::ptr::null();
        }
        let route = graph.route(source, eye);
        OUTPUT.with_borrow_mut(|out| {
            out[..3].copy_from_slice(&route.relative.to_array());
            out[3..].copy_from_slice(&route.energy);
            out.as_ptr()
        })
    })
}

#[test]
fn malformed_replacement_withdraws_the_previous_acoustic_route() {
    let room = |start, end| replica::passage::Cell {
        origin_m: vec![0.; 3],
        yaw_deg: 0.,
        bounds_m: vec![-2., -2., start, 2., 2., end],
    };
    let face = vec![-1., -1., 0., 1., -1., 0., 1., 1., 0., -1., 1., 0.];
    let packet = replica::Passage {
        door_id: "door".into(),
        cells: vec![room(-2., 0.), room(0., 2.)],
        aperture_m: face.clone(),
        closed_m: face.clone(),
        open_m: face,
        transmission: vec![0.5, 0.25, 0.125],
        exit: None,
    };
    INPUT.set(packet.encode_to_vec());
    assert!(passage_replace(7, false));
    let route = || passage_route(0., 0., -1., 0., 0., 1.);
    assert!(!route().is_null());
    assert_eq!(OUTPUT.with_borrow(|out| *out), [0., 0., -2., 0.5, 0.25, 0.125]);
    INPUT.set(vec![0x80]);
    assert!(!passage_replace(7, true));
    assert!(route().is_null());
}
