// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A page or worker instantiates its own module. Buffer offsets are valid
//! until the next allocation. A movement result is overwritten by the next step.
use crate::bollard::{BollardCollision, TriangleMesh};
use std::cell::RefCell;

#[derive(Default)]
struct Instance {
    staging: [Vec<u32>; 4],
    collision: Option<BollardCollision>,
    result: [f32; 3],
}

thread_local! {
    static INSTANCE: RefCell<Instance> = RefCell::new(Instance::default());
}

/// Return an aligned offset for `count` scalar values; zero denotes failure.
/// Supply each stream once before prepare: 0/1 road XYZ/index, 2/3 post XYZ/index.
#[unsafe(no_mangle)]
pub extern "C" fn motion_buffer(kind: usize, count: usize) -> *mut u32 {
    INSTANCE.with_borrow_mut(|i| {
        let Some(dst) = i.staging.get_mut(kind) else { return std::ptr::null_mut() };
        dst.clear();
        if count == 0 || !count.is_multiple_of(3) || dst.try_reserve_exact(count).is_err() {
            return std::ptr::null_mut();
        }
        dst.resize(count, 0);
        dst.as_mut_ptr()
    })
}

fn mesh(points: Vec<u32>, indices: Vec<u32>) -> Option<TriangleMesh> {
    let (coords, left) = points.as_chunks::<3>();
    let (faces, trailing) = indices.as_chunks::<3>();
    if coords.is_empty() || faces.is_empty() || !left.is_empty() || !trailing.is_empty() {
        return None;
    }
    let vertices = coords.iter().map(|xyz| xyz.map(f32::from_bits)).collect();
    Some((vertices, faces.to_vec()))
}

#[unsafe(no_mangle)]
pub extern "C" fn motion_prepare(
    ax: f32,
    ay: f32,
    az: f32,
    px: f32,
    py: f32,
    pz: f32,
    qx: f32,
    qy: f32,
    qz: f32,
    qw: f32,
) -> bool {
    INSTANCE.with_borrow_mut(|i| {
        i.collision = None;
        let [road_points, road_faces, post_points, post_faces] = std::mem::take(&mut i.staging);
        let (Some(road), Some(post)) = (mesh(road_points, road_faces), mesh(post_points, post_faces)) else {
            return false;
        };
        i.collision = BollardCollision::new(road, post, [ax, ay, az], [px, py, pz], [qx, qy, qz, qw]).ok();
        i.collision.is_some()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn motion_detached(detached: u32) -> bool {
    INSTANCE.with_borrow(|i| {
        let Some(c) = &i.collision else { return false };
        if detached > 1 {
            return false;
        }
        c.set_detached(detached != 0);
        true
    })
}

fn valid(from: [f32; 3], to: [f32; 3], radius: f32) -> bool {
    radius.is_finite() && radius > 0. && from.into_iter().chain(to).all(f32::is_finite)
}

#[unsafe(no_mangle)]
pub extern "C" fn motion_near(x: f32, y: f32, z: f32, tx: f32, ty: f32, tz: f32, radius: f32) -> bool {
    let (from, to) = ([x, y, z], [tx, ty, tz]);
    valid(from, to, radius)
        && INSTANCE.with_borrow(|i| i.collision.as_ref().is_some_and(|c| c.nearby(from, to, radius)))
}

#[unsafe(no_mangle)]
pub extern "C" fn motion_step(x: f32, y: f32, z: f32, tx: f32, ty: f32, tz: f32, radius: f32) -> *const f32 {
    let (from, to) = ([x, y, z], [tx, ty, tz]);
    INSTANCE.with_borrow_mut(|i| {
        let Some(c) = &i.collision else { return std::ptr::null() };
        if !valid(from, to, radius) {
            return std::ptr::null();
        }
        i.result = c.movement(from, to, radius);
        i.result.as_ptr()
    })
}

thread_local! {
    static DOOR: RefCell<(Option<crate::door::DoorPanel>, [f32; 3])> = const { RefCell::new((None, [0.; 3])) };
}

#[unsafe(no_mangle)]
pub extern "C" fn door_panel_init(
    hx: f32,
    hy: f32,
    hz: f32,
    width: f32,
    height: f32,
    thickness: f32,
    yaw_deg: f32,
    angle_deg: f32,
) -> bool {
    DOOR.with_borrow_mut(|i| {
        i.0 = crate::door::DoorPanel::new([hx, hy, hz], [width, height, thickness], yaw_deg, angle_deg);
        i.0.is_some()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn door_panel_step(
    open: u32,
    fx: f32,
    fy: f32,
    fz: f32,
    cx: f32,
    cy: f32,
    cz: f32,
    radius: f32,
    height: f32,
) -> *const f32 {
    DOOR.with_borrow_mut(|i| {
        let Some(panel) = &i.0 else { return std::ptr::null() };
        if open > 1 || !valid([fx, fy, fz], [cx, cy, cz], radius) || !height.is_finite() || height < 2. * radius {
            return std::ptr::null();
        }
        i.1 = panel.constrain(open != 0, [fx, fy, fz], [cx, cy, cz], radius, height);
        i.1.as_ptr()
    })
}
