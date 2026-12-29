// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
use osage_dynamics::Capsule;

pub const CAPSULE: Capsule = Capsule { radius: 0.28, half_segment: 0.60, mass: 75.0, friction: 0.5 };

#[cfg(target_arch = "wasm32")]
mod web;

#[test]
fn replay_capsule_falls_vertically_in_free_space() {
    use osage_dynamics::{Engine, Settings, Simulation};

    let settings = Settings { tick_hz: 60, gravity: 9.81, terminal_speed: 50., capsule: CAPSULE };
    let start = [2., CAPSULE.radius + CAPSULE.half_segment, -3.];
    let mut sim = Simulation::new(Engine::Rapier, &[], &[], settings, start, [0.; 3]).unwrap();
    for _ in 0..6 {
        sim.step().unwrap();
    }
    let [x, y, z] = sim.pose.center;
    assert!((x - start[0]).abs() < 1e-5 && (z - start[2]).abs() < 1e-5);
    // After 0.1 s the analytical drop is 4.905 cm. Allow one integration step.
    assert!((0.04..0.06).contains(&(start[1] - y)));
    assert!(sim.contacts.is_empty());
}
