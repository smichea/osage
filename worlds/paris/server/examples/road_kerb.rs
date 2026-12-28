// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Drive the production Paris chassis across the independently authored pedestrian-engineering strip.
#[path = "../../../ville-paris/examples/support/pavement.rs"]
mod pavement;
use anyhow::{Result, ensure};
use osage_world_paris::road_vehicle::{DriverInput, RoadSurface, RoadVehicle, VehicleState};
use serde_json::{Value, json};

fn faces(raised: bool) -> Vec<[[f32; 3]; 3]> {
    let mut faces: Vec<_> = pavement::horizontal_faces().take(if raised { 4 } else { 2 }).collect();
    if raised {
        // Close the strip's four exposed faces in the chassis collision mesh.
        let [start, end, height] = pavement::STRIP;
        let x = pavement::HALF_WIDTH;
        let lower = [[-x, 0., start], [x, 0., start], [x, 0., end], [-x, 0., end]];
        for i in 0..4 {
            let a = lower[i];
            let b = lower[(i + 1) % 4];
            let c = [b[0], height, b[2]];
            let d = [a[0], height, a[2]];
            faces.extend([[a, c, b], [a, d, c]]);
        }
    }
    faces
}

fn speed(state: VehicleState) -> f32 {
    state.velocity_m_s.into_iter().map(|v| v * v).sum::<f32>().sqrt()
}

fn run(raised: bool, angle_deg: f32) -> Result<Value> {
    let input = faces(raised);
    let points = input.iter().flatten().copied().collect();
    let triangles = (0..input.len() as u32).map(|i| [3 * i, 3 * i + 1, 3 * i + 2]).collect();
    let angle = angle_deg.to_radians();
    let mut car = RoadVehicle::new(points, triangles, [0., 0.], [angle.sin(), angle.cos()], RoadSurface::DryAsphalt)
        .map_err(anyhow::Error::msg)?;
    let parked = DriverInput { brake: 1., ..Default::default() };
    let mut states = vec![car.state()];
    for _ in 0..120 {
        states.push(car.step(parked));
    }
    let base = car.state();
    ensure!(speed(base) < 0.005, "chassis did not settle before launch");
    let mut enter = [None; 4];
    let mut exit = [None; 4];
    let mut max_pitch = 0_f32;
    let mut max_roll = 0_f32;
    let mut max_load = 0_f32;
    let mut max_y = base.center_m[1];
    let mut airborne = [0u32; 4];
    for _ in 0..900 {
        let s = car.state();
        // A speed governor supplies driver commands; there are no pose or velocity resets.
        let error = 1.4 - speed(s);
        let input =
            DriverInput { throttle: (error * 1.5).clamp(0., 1.), brake: (-error * 0.35).clamp(0., 1.), steering: 0. };
        let s = car.step(input);
        states.push(s);
        let [x, y, z, w] = s.rotation_xyzw;
        max_pitch = max_pitch.max((2. * (y * z - w * x)).clamp(-1., 1.).asin().to_degrees().abs());
        max_roll = max_roll.max((2. * (x * y + w * z)).clamp(-1., 1.).asin().to_degrees().abs());
        max_y = max_y.max(s.center_m[1]);
        for i in 0..4 {
            max_load = max_load.max(s.wheel_loads_n[i]);
            match s.support_triangles[i] {
                Some(2 | 3) => {
                    ensure!((s.wheel_points_m[i][1] - pavement::STRIP[2]).abs() < 0.001, "false wheel-top witness");
                    ensure!(exit[i].is_none(), "wheel recrossed the raised strip");
                    enter[i].get_or_insert(s.tick);
                }
                Some(0 | 1) if enter[i].is_some() && s.wheel_points_m[i][2] > pavement::STRIP[1] => {
                    exit[i].get_or_insert(s.tick);
                }
                None => airborne[i] += 1,
                _ => {}
            }
        }
        if s.center_m[2] > 7.0 {
            break;
        }
    }
    ensure!(car.state().center_m[2] > 7., "vehicle did not clear the section");
    for _ in 0..180 {
        states.push(car.step(parked));
    }
    let end = car.state();
    ensure!(speed(end) < 0.005 && end.wheel_contacts.into_iter().all(|v| v), "vehicle did not settle after departure");
    if raised {
        ensure!(enter.iter().chain(&exit).all(Option::is_some), "missing four-wheel passage");
        ensure!(max_pitch > 1. && max_y - base.center_m[1] > 0.04, "missing chassis response");
        ensure!(
            enter[0] < enter[2] && enter[1] < enter[3] && exit[0] < exit[2] && exit[1] < exit[3],
            "wrong axle order"
        );
    } else {
        ensure!(enter == [None; 4] && max_y - base.center_m[1] < 0.01, "spurious flat response");
    }
    Ok(json!({"engineering_fixture":if raised {"authored pavement strip with risers"} else {"flat control"},
        "approach_angle_deg":angle_deg,"raised":raised,"wheel_order":["front_left","front_right","rear_left","rear_right"],
        "top_first_tick":enter,"road_after_top_tick":exit,"airborne_drive_steps":airborne,
        "max_chassis_rise_m":max_y-base.center_m[1],"max_abs_pitch_deg":max_pitch,"max_abs_roll_deg":max_roll,
        "max_drive_wheel_load_n":max_load,"stopped_center_m":end.center_m,"stopped_speed_m_s":speed(end),
        "triangles_m":input,"states":states}))
}
fn main() -> Result<()> {
    let mut cases = vec![];
    for (raised, angle) in [(false, 0.), (true, 0.), (true, 5.)] {
        let case = run(raised, angle)?;
        ensure!(serde_json::to_vec(&case)? == serde_json::to_vec(&run(raised, angle)?)?, "fresh run diverged");
        cases.push(case);
    }
    println!(
        "{}",
        serde_json::to_string(&json!({"fixed_hz":60,"profile_z_start_end_height_m":pavement::STRIP,
        "width_x_m":2.*pavement::HALF_WIDTH,"fresh_admissions_identical":true,"cases":cases}))?
    );
    Ok(())
}
