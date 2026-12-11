// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Replay the declared dry and wet tyre coefficients through exactly the Paris server's verified manifest admission.
#[allow(dead_code, reason = "the vehicle oracle uses only the server loader’s road admission and digest")]
#[path = "../src/visit.rs"]
mod visit;
use anyhow::{Context, Result, ensure};
use osage_world_paris::road_vehicle::{DriverInput, RoadSurface, STEP_SECONDS, VehicleState};
use serde_json::{Value, json};
use std::{collections::BTreeSet, path::Path};

fn distance(a: VehicleState, b: VehicleState) -> f32 {
    (a.center_m[0] - b.center_m[0]).hypot(a.center_m[2] - b.center_m[2])
}

fn speed(s: VehicleState) -> f32 {
    s.velocity_m_s.iter().map(|v| v * v).sum::<f32>().sqrt()
}

fn run(path: &Path, surface: RoadSurface) -> Result<Value> {
    let (visit, driver) = visit::load_with_road(path, true)?;
    let mut car = driver.context("absent vehicle role")?.into_vehicle();
    ensure!(car.surface() == surface, "wrong tyre pair/order");
    let hold = DriverInput { brake: 1., ..Default::default() };
    let mut states = vec![car.state()];
    for _ in 0..180 {
        states.push(car.step(hold));
    }
    let ready = car.state();
    ensure!(speed(ready) < 0.015, "chassis still moving at brake admission: {:?}", ready.velocity_m_s);
    let settle_y_m = (ready.center_m[1] - states[120].center_m[1]).abs();
    ensure!(settle_y_m < 0.005, "suspension oscillating after settlement");
    car.set_forward_speed(15.).map_err(anyhow::Error::msg)?;
    let moving = car.state();
    ensure!((speed(moving) - 15.).abs() < 0.0001, "initial speed");
    let mut previous = moving;
    let mut path_m = 0.;
    let mut stop = None;
    for _ in 0..600 {
        let s = car.step(hold);
        path_m += distance(previous, s);
        states.push(s);
        if speed(s) < 0.05 {
            let (first, _) = *stop.get_or_insert((s, path_m));
            if s.tick - first.tick >= 120 {
                break;
            }
        } else {
            stop = None;
        }
        previous = s;
    }
    let (stop, distance_m) = stop.context("braking did not settle below 0.05 m/s")?;
    let parked = car.state();
    let drift = distance(parked, stop);
    ensure!(parked.tick - stop.tick >= 120 && drift < 0.04, "parked drift: {drift}");
    for _ in 0..90 {
        states.push(car.step(DriverInput { throttle: 0.65, ..Default::default() }));
    }
    let restart_m = distance(car.state(), parked);
    ensure!(restart_m > 1. && speed(car.state()) > 1., "throttle did not restart the parked chassis");
    let mut triangles = BTreeSet::new();
    let (mut min_load, mut max_load) = (f32::INFINITY, 0_f32);
    let (mut max_pitch, mut max_roll) = (0_f32, 0_f32);
    for s in &states {
        for i in 0..4 {
            ensure!(s.wheel_contacts[i] && s.wheel_loads_n[i] > 0., "lost ground on wheel {i} tick {}", s.tick);
            triangles.insert(s.support_triangles[i].context("missing triangle")?);
            min_load = min_load.min(s.wheel_loads_n[i]);
            max_load = max_load.max(s.wheel_loads_n[i]);
            ensure!(s.tyre_force_n[i] <= surface.tyre_friction() * s.wheel_loads_n[i] + 0.01, "wheel grip");
        }
        let [x, y, z, w] = s.rotation_xyzw;
        // Elevation of the local forward and right axes, measured against the horizontal.
        max_pitch = max_pitch.max((2. * (y * z - w * x)).clamp(-1., 1.).asin().to_degrees().abs());
        max_roll = max_roll.max((2. * (x * y + w * z)).clamp(-1., 1.).asin().to_degrees().abs());
    }
    ensure!(triangles.len() >= 2, "run remained on a single source triangle");
    Ok(json!({"manifest_sha256":visit::hex(&visit.digest),"material":surface,"tyre_mu":surface.tyre_friction(),
        "step_s":STEP_SECONDS,"source_triangle_ids":triangles,"test_start":moving,
        "stop_tick":stop.tick,"braking_ticks":stop.tick-moving.tick,"braking_path_xz_m":distance_m,
        "stop_center_m":stop.center_m,"settled_y_delta_m":settle_y_m,"parked_2s_drift_m":drift,
        "load_range_n":[min_load,max_load],"max_abs_pitch_deg":max_pitch,"max_abs_roll_deg":max_roll,
        "restart_1_5s_xz_m":restart_m,"states":states}))
}

fn same_road(a: &Path, b: &Path) -> Result<()> {
    fn parts(path: &Path) -> Result<(Value, Value)> {
        let mut manifest: Value = serde_json::from_slice(&std::fs::read(path)?)?;
        let entry = manifest["files"]
            .as_object_mut()
            .context("visit files")?
            .remove("roadVehicle")
            .context("missing recipe")?;
        let mut recipe: Value = serde_json::from_slice(&std::fs::read(
            path.parent()
                .and_then(Path::parent)
                .context("bundle")?
                .join(entry["path"].as_str().context("recipe path")?),
        )?)?;
        recipe.as_object_mut().context("recipe")?.remove("surface").context("material")?;
        Ok((manifest, recipe))
    }
    ensure!(parts(a)? == parts(b)?, "dry and wet scenes or spawn differ");
    Ok(())
}
fn main() -> Result<()> {
    let a: Vec<_> = std::env::args_os().skip(1).collect();
    ensure!(a.len() == 2, "road_braking DRY_MANIFEST WET_MANIFEST");
    let (dry_path, wet_path) = (Path::new(&a[0]), Path::new(&a[1]));
    // Admission checks all source hashes before any subsequent comparison reads the paths.
    let dry = run(dry_path, RoadSurface::DryAsphalt)?;
    let wet = run(wet_path, RoadSurface::WetAsphalt)?;
    same_road(dry_path, wet_path)?;
    ensure!(wet["braking_path_xz_m"].as_f64() > dry["braking_path_xz_m"].as_f64(), "wet stopping distance");
    ensure!(
        serde_json::to_vec(&dry)? == serde_json::to_vec(&run(dry_path, RoadSurface::DryAsphalt)?)?,
        "dry restart diverged"
    );
    ensure!(
        serde_json::to_vec(&wet)? == serde_json::to_vec(&run(wet_path, RoadSurface::WetAsphalt)?)?,
        "wet restart diverged"
    );
    println!("{}", serde_json::to_string(&json!({"fresh_admissions_identical":true,"dry":dry,"wet":wet}))?);
    Ok(())
}
