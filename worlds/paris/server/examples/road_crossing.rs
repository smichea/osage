// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Traverse a declared deck from rest with bounded throttle and brake, reporting every production step.
#[allow(dead_code, reason = "only the server's verified road admission is exercised here")]
#[path = "../src/visit.rs"]
mod visit;
use anyhow::{Context, Result, ensure};
use osage_world_paris::road_vehicle::{DriverInput, STEP_SECONDS};
use serde_json::{Value, json};
use std::path::Path;

fn drive(path: &Path) -> Result<Value> {
    let (manifest, driver) = visit::load_with_road(path, true)?;
    let mut car = driver.context("missing vehicle")?.into_vehicle();
    let origin = car.state().center_m;
    let [x, y, z, w] = car.state().rotation_xyzw;
    let direction = [2. * (x * z + w * y), 1. - 2. * (x * x + y * y)];
    let mut states = vec![car.state()];
    let mut inputs = Vec::new();
    let mut stop_tick = None;
    let mut parking = false;
    for _ in 0..3600 {
        let state = car.state();
        let travel = (state.center_m[0] - origin[0]) * direction[0] + (state.center_m[2] - origin[2]) * direction[1];
        let speed = state.velocity_m_s[0].hypot(state.velocity_m_s[2]);
        // Taper the 8 m/s cruise target with sqrt(2*a*d), then approach at 0.9 m/s.
        let target = (3. * (100.2 - travel).max(0.)).sqrt().clamp(0.9, 8.);
        parking |= travel >= 100.2;
        let input = if state.tick < 120 || parking {
            DriverInput { brake: 1., ..Default::default() }
        } else {
            DriverInput {
                throttle: ((target - speed) * 1.1).clamp(0., 1.),
                brake: ((speed - target) * 0.75).clamp(0., 1.),
                steering: 0.,
            }
        };
        let s = car.step(input);
        inputs.push([input.throttle, input.brake, input.steering]);
        for i in 0..4 {
            ensure!(
                s.wheel_contacts[i] && s.wheel_loads_n[i] > 0. && s.support_triangles[i].is_some(),
                "lost wheel {i} at tick {}, {travel:.3} m after departure, center {:?}",
                s.tick,
                s.center_m
            );
        }
        states.push(s);
        if parking && s.velocity_m_s.iter().map(|v| v * v).sum::<f32>().sqrt() < 0.05 {
            if s.tick - *stop_tick.get_or_insert(s.tick) >= 180 {
                break;
            }
        } else {
            stop_tick = None;
        }
    }
    let stop = stop_tick.context("vehicle did not finish")?;
    ensure!(car.state().tick == stop + 180, "missing 3 s hold");
    Ok(json!({"manifest_sha256":visit::hex(&manifest.digest),"step_s":STEP_SECONDS,"states":states,
        "stop_tick":stop,"inputs":inputs,"material":car.surface()}))
}

fn main() -> Result<()> {
    let path = std::env::args_os().nth(1).context("road_crossing MANIFEST")?;
    let result = drive(Path::new(&path))?;
    ensure!(
        serde_json::to_vec(&result)? == serde_json::to_vec(&drive(Path::new(&path))?)?,
        "full replay of a fresh admission diverged"
    );
    println!("{}", serde_json::to_string(&result)?);
    Ok(())
}
