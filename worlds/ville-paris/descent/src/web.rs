// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
use std::cell::RefCell;

use osage_dynamics::{Engine, Settings, Simulation, StaticMesh};
use serde::Deserialize;

use crate::CAPSULE;

#[derive(Deserialize)]
struct Contacts {
    shapes: Vec<Shape>,
}

#[derive(Deserialize)]
struct Shape {
    name: String,
    positions: Vec<f32>,
    indices: Vec<u32>,
}

thread_local! {
    static INPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static MESHES: RefCell<Vec<StaticMesh>> = const { RefCell::new(Vec::new()) };
    static SIM: RefCell<Option<Simulation>> = const { RefCell::new(None) };
    // Centre XYZ, rotation XYZW, contact point XYZ. The surface index is returned by advance().
    static SAMPLE: RefCell<[f32; 10]> = const { RefCell::new([0.; 10]) };
}

#[unsafe(no_mangle)]
pub extern "C" fn input_buffer(length: usize) -> *mut u8 {
    INPUT.with_borrow_mut(|bytes| {
        bytes.resize(length, 0);
        bytes.as_mut_ptr()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn load_contacts() -> bool {
    SIM.with_borrow_mut(|slot| *slot = None);
    MESHES.with_borrow_mut(|meshes| {
        meshes.clear();
        let bytes = INPUT.take();
        let Ok(contacts) = serde_json::from_slice::<Contacts>(&bytes) else { return false };
        for shape in contacts.shapes {
            let (vertices, extra) = shape.positions.as_chunks::<3>();
            let (triangles, trailing) = shape.indices.as_chunks::<3>();
            if !extra.is_empty() || !trailing.is_empty() {
                meshes.clear();
                return false;
            }
            meshes.push(StaticMesh {
                id: shape.name,
                material: None,
                vertices: vertices.to_vec(),
                triangles: triangles.to_vec(),
            });
        }
        !meshes.is_empty()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn start(
    hz: u32,
    gravity: f32,
    terminal: f32,
    x: f32,
    y: f32,
    z: f32,
    vx: f32,
    vy: f32,
    vz: f32,
) -> bool {
    let settings = Settings { tick_hz: hz, gravity, terminal_speed: terminal, capsule: CAPSULE };
    let centre = [x, y + (CAPSULE.radius + CAPSULE.half_segment), z];
    let sim = MESHES.with_borrow(|meshes| Simulation::new(Engine::Rapier, meshes, &[], settings, centre, [vx, vy, vz]));
    SIM.with_borrow_mut(|slot| {
        *slot = sim.ok();
        if let Some(s) = slot {
            SAMPLE.with_borrow_mut(|out| {
                out[..3].copy_from_slice(&s.pose.center);
                out[3..7].copy_from_slice(&s.pose.rotation_xyzw);
            });
        }
        slot.is_some()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn advance() -> i32 {
    SIM.with_borrow_mut(|slot| {
        let Some(sim) = slot else { return -2 };
        if sim.step().is_err() {
            return -2;
        }
        SAMPLE.with_borrow_mut(|out| {
            out[..3].copy_from_slice(&sim.pose.center);
            out[3..7].copy_from_slice(&sim.pose.rotation_xyzw);
            if let Some(contact) = sim.contacts.first() {
                out[7..].copy_from_slice(&contact.point);
                contact.surface as i32
            } else {
                -1
            }
        })
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn sample() -> *const f32 {
    SAMPLE.with_borrow(|out| out.as_ptr())
}
