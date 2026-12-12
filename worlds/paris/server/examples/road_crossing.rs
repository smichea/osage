// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Traverse a declared deck from rest with bounded throttle and brake, reporting every production step.
#[allow(dead_code, reason = "only the server's verified road admission is exercised here")]
#[path = "../src/visit.rs"]
mod visit;
use anyhow::{Context, Result, ensure};
use osage_world_paris::{road_vehicle::STEP_SECONDS, road_visit::DeckCrossing};
use serde_json::{Value, json};
use std::path::Path;

fn drive(path: &Path) -> Result<Value> {
    let (manifest, driver) = visit::load_with_road(path, true)?;
    let mut car = driver.context("missing vehicle")?.into_vehicle();
    let mut drive = DeckCrossing::new(car.state());
    let mut states = vec![car.state()];
    let mut inputs = Vec::new();
    let mut stop_tick = None;
    for _ in 0..3600 {
        let input = drive.input(car.state());
        let s = car.step(input);
        inputs.push([input.throttle, input.brake, input.steering]);
        for i in 0..4 {
            ensure!(
                s.wheel_contacts[i] && s.wheel_loads_n[i] > 0. && s.support_triangles[i].is_some(),
                "lost wheel {i} at tick {}, center {:?}",
                s.tick,
                s.center_m
            );
        }
        states.push(s);
        if drive.parking() && s.velocity_m_s.iter().map(|v| v * v).sum::<f32>().sqrt() < 0.05 {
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
