// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

#![cfg(feature = "road-impact")]

#[path = "../../../ville-paris/src/people/human.rs"]
mod human;
use bevy::math::{Quat, Vec3};
use osage_dynamics::{Part, Pose};
use osage_world_paris::road_vehicle::{
    DriverInput, RoadSurface, RoadVehicle, STEP_SECONDS, VehicleState,
    impact::{RoadImpact, SUBSTEPS},
};

fn car(speed: f32) -> RoadVehicle {
    let mut car = RoadVehicle::new(
        vec![[-10., 0., -15.], [-10., 0., 40.], [10., 0., 40.], [10., 0., -15.]],
        vec![[0, 1, 2], [0, 2, 3]],
        [0., 0.],
        [0., 1.],
        RoadSurface::DryAsphalt,
    )
    .unwrap();
    for _ in 0..30 {
        car.step(DriverInput::default());
    }
    car.set_forward_speed(speed).unwrap();
    car
}

// Project the lowest point of each capsule onto the clipped chassis top.
// A side contact whose lowest point misses the face is outside this metric.
fn depth(car: VehicleState, body: Pose, part: &Part) -> f32 {
    let inv = Quat::from_array(car.rotation_xyzw).inverse();
    let center = inv * (Vec3::from_array(body.center) - Vec3::from_array(car.center_m));
    let axis = inv * (Quat::from_array(body.rotation_xyzw) * Vec3::Y);
    let at = center - axis * part.half_segment.copysign(axis.y);
    let width = 0.88 - (at.z.abs() - 1.70).max(0.) * (0.18 / 0.35);
    if at.z.abs() <= 2.05 && at.x.abs() <= width && at.y >= 0. { (0.32 - at.y + part.radius).max(0.) } else { 0. }
}

fn hinge_error(rig: &[Part], poses: &[Pose]) -> f32 {
    let change =
        |i: usize| Quat::from_array(poses[i].rotation_xyzw) * Quat::from_array(rig[i].rotation.to_array()).inverse();
    let mut error = 0_f32;
    for (i, p) in rig.iter().enumerate() {
        let Some(parent) = p.parent else { continue };
        let free: Vec<_> = (0..3).filter(|&j| p.limits_deg[j] != [0., 0.]).collect();
        let &[axis] = free.as_slice() else { continue };
        let mut q = change(parent).inverse() * change(i);
        if q.w < 0. {
            q = -q;
        }
        let q = q.to_array();
        let twist = (2. * q[axis].atan2(q[3])).to_degrees();
        let swing = (2. * q[(axis + 1) % 3].hypot(q[(axis + 2) % 3]).atan2(q[3].hypot(q[axis]))).to_degrees();
        let [lo, hi] = p.limits_deg[axis];
        error = error.max(swing).max(lo - twist).max(twist - hi);
    }
    error
}

#[derive(Debug, Default)]
struct ResultRow {
    first: u32,
    episodes: u32,
    loaded_points: usize,
    onset_work_j: f32,
    peak_depth_mm: f32,
    final_hinge_deg: f32,
    first_normal_ns: f32,
    chassis_down_m_s: f32,
    angular_speed: f32,
    balance_ns: f32,
}

fn drop_case(speed: f32, seed: u32) -> ResultRow {
    let rig = human::human();
    assert_eq!(rig.len(), 15);
    let x = ((seed % 10) as f32 + 0.5) / 10. - 0.5;
    let z = ((seed / 10) as f32 + 0.5) / 10. - 0.5;
    let vehicle = car(speed);
    let before = vehicle.state();
    let origin = [0.5 * x, before.center_m[1] + 0.32 + 1.5 + 0.5 * z, 1.6 + 0.4 * z];
    let velocity = [0.5 + 0.6 * z, -2. + 0.7 * x, 0.];
    let mut scene = RoadImpact::new(vehicle, &rig, origin, velocity, 0.6).unwrap();
    assert_eq!(before, scene.chassis());
    let mass = rig.iter().map(|p| p.mass).sum::<f32>();
    let momentum = |poses: &[Pose]| rig.iter().zip(poses).map(|(p, s)| p.mass * s.linear_velocity[1]).sum::<f32>();
    let mut row = ResultRow::default();
    let mut poses: Vec<_> = scene.parts().collect();
    let mut previous = before;
    let mut n = 0_u32;
    let mut last_support = None;
    let mut sounded = false;
    for tick in 1..=240 {
        let mut expected = None;
        scene.step(DriverInput::default(), |substep, world, contacts| {
            n += 1;
            let car = world.chassis();
            // Count runs from raw native manifolds, including unloaded support.
            if world.chassis_contact() {
                if last_support.is_none_or(|last| n - last > u32::from(SUBSTEPS)) {
                    sounded = false;
                }
                last_support = Some(n);
            } else {
                assert!(contacts.is_empty());
            }
            row.loaded_points += contacts.len();
            if !contacts.is_empty() && !sounded {
                sounded = true;
                row.episodes += 1;
                assert!(expected.replace(substep).is_none());
            }
            assert_eq!(car.tick, before.tick + tick);
            assert!(car.wheel_contacts.into_iter().all(|hit| hit));
            assert!(car.wheel_loads_n.into_iter().all(|v| v.is_finite() && v > 0.));
            let old = momentum(&poses);
            for (p, s) in poses.iter_mut().zip(world.parts()) {
                assert!(s.center.into_iter().chain(s.linear_velocity).chain(s.angular_velocity).all(f32::is_finite));
                assert!(Quat::from_array(s.rotation_xyzw).is_normalized());
                *p = s;
            }
            if row.first == 0 && !contacts.is_empty() {
                row.first = n;
                row.first_normal_ns = contacts.iter().map(|c| c.normal_ns).sum();
                assert!(contacts.iter().any(|c| c.normal[1] > 0.95 && c.chassis_anchor_m[2] > 0.));
                let dt = STEP_SECONDS / f32::from(SUBSTEPS);
                // At this first loaded step the actor is clear of the ground.
                // Subtract gravity and the four normal forces on the flat road.
                let actor_impulse = momentum(&poses) - old + mass * 9.81 * dt;
                let chassis_impulse = 1250. * (car.velocity_m_s[1] - previous.velocity_m_s[1] + 9.81 * dt)
                    - car.wheel_loads_n.iter().sum::<f32>() * dt;
                assert!(actor_impulse > 0. && chassis_impulse < 0.);
                row.balance_ns = (actor_impulse + chassis_impulse).abs();
            }
            for c in contacts {
                assert_eq!((c.tick, c.substep), (car.tick, substep));
                assert!(c.normal_ns > 0. && c.tangent_ns.is_finite());
                let normal = Vec3::from_array(c.normal);
                assert!(normal.is_normalized());
                let a = Vec3::from_array(car.center_m)
                    + Quat::from_array(car.rotation_xyzw) * Vec3::from_array(c.chassis_anchor_m);
                let b = Vec3::from_array(poses[c.part].center)
                    + Quat::from_array(poses[c.part].rotation_xyzw) * Vec3::from_array(c.part_anchor_m);
                assert!(((b - a).dot(normal) - c.separation_m).abs() < 0.00001);
            }
            if row.first > 0 {
                row.chassis_down_m_s = row.chassis_down_m_s.max(-car.velocity_m_s[1]);
                row.angular_speed = row.angular_speed.max(Vec3::from_array(car.angular_velocity_rad_s).length());
                if n >= row.first + 2 {
                    for (pose, part) in poses.iter().zip(&rig) {
                        row.peak_depth_mm = row.peak_depth_mm.max(1000. * depth(car, *pose, part));
                    }
                }
            }
            previous = car;
        });
        let cue = scene.impact_cue();
        assert_eq!(cue.map(|c| c.witness.substep), expected, "speed {speed} seed {seed} tick {tick}");
        if let Some(c) = cue {
            assert_eq!(c.witness.tick, before.tick + tick);
            assert!(c.normal_ns > 0. && c.work_j.is_finite() && c.work_j >= 0.);
            row.onset_work_j += c.work_j;
        }
    }
    assert_eq!(n, 240 * u32::from(SUBSTEPS));
    row.final_hinge_deg = hinge_error(&rig, &poses);
    row
}

#[test]
fn suspended_chassis_receives_the_opposite_reaction() {
    for speed in [0., 2.8] {
        let row = drop_case(speed, 44);
        println!("speed {speed} {row:?}");
        assert!(row.first > 0 && row.first_normal_ns > 0. && row.chassis_down_m_s > 0.01 && row.angular_speed > 0.01);
        assert!(row.balance_ns < 0.05 && row.peak_depth_mm <= 20. && row.final_hinge_deg <= 5.);
    }
}

#[test]
fn reject_invalid_rig_before_solving() {
    let mut rig = human::human();
    rig[1].parent = Some(2);
    assert!(RoadImpact::new(car(0.), &rig, [0.; 3], [0.; 3], 0.6).is_err());
}

#[test]
fn one_hundred_matched_drops_on_each_chassis() {
    let mut failures = Vec::new();
    for speed in [0., 2.8] {
        let mut depth = 0_f32;
        let mut hinge = 0_f32;
        let mut balance = 0_f32;
        let mut first = (u32::MAX, 0);
        let mut min_pitch = f32::INFINITY;
        let (mut episodes, mut points, mut work) = (0, 0, 0.);
        for seed in 0..100 {
            let row = drop_case(speed, seed);
            episodes += row.episodes;
            points += row.loaded_points;
            work += row.onset_work_j;
            if row.first == 0
                || row.episodes == 0
                || row.onset_work_j <= 0.
                || row.first_normal_ns <= 0.
                || row.chassis_down_m_s <= 0.01
                || row.angular_speed <= 0.01
                || row.balance_ns >= 0.05
                || row.peak_depth_mm > 20.
                || row.final_hinge_deg > 5.
            {
                failures.push((speed, seed, format!("{row:?}")));
            }
            first = (first.0.min(row.first), first.1.max(row.first));
            depth = depth.max(row.peak_depth_mm);
            hinge = hinge.max(row.final_hinge_deg);
            balance = balance.max(row.balance_ns);
            min_pitch = min_pitch.min(row.angular_speed);
        }
        println!(
            "speed {speed} m/s, 100 seeds, {episodes} cues from {points} loaded points, {work:.3} J onset proxy, first loaded substep {first:?}, maximum depth {depth:.4} mm, hinge {hinge:.5} deg, vertical impulse residual {balance:.6} N s, minimum peak angular speed {min_pitch:.5} rad/s"
        );
    }
    assert!(failures.is_empty(), "{failures:#?}");
}

#[path = "road_impact/animated.rs"]
mod animated;

#[path = "road_impact/quadruped.rs"]
mod quadruped;

#[path = "road_impact/limits.rs"]
mod limits;

#[path = "road_impact/recovery.rs"]
mod recovery;

#[cfg(feature = "road-animation")]
#[path = "road_impact/clip.rs"]
mod clip;

#[test]
fn sound_onset_replays_at_the_same_sample_across_blocks() {
    use osage_sound_voices::{RATE, contact::Matter};
    use osage_world_paris::road_vehicle::impact::sound::ImpactRecord;
    let rig = human::human();
    let mut scene = RoadImpact::new(car(2.8), &rig, [0., 2.48, 1.6], [0.5, -2., 0.], 0.6).unwrap();
    let mut first = None;
    for _ in 0..120 {
        scene.step(DriverInput::default(), |_, world, points| {
            if !points.is_empty() && first.is_none() {
                let w = points.iter().max_by(|a, b| a.normal_ns.total_cmp(&b.normal_ns)).unwrap();
                let car = world.chassis();
                let mut sum = Vec3::ZERO;
                for c in points {
                    sum += (Vec3::from_array(car.center_m)
                        + Quat::from_array(car.rotation_xyzw) * Vec3::from_array(c.chassis_anchor_m))
                        * c.normal_ns;
                }
                let normal = points.iter().map(|p| p.normal_ns).sum::<f32>();
                let tangent = points.iter().map(|p| p.tangent_ns).sum::<f32>();
                first = Some((w.substep, normal, tangent, sum / normal, w.normal_ns));
            }
        });
        if first.is_some() {
            break;
        }
        assert!(scene.impact_cue().is_none());
    }
    let (substep, normal, tangent, point, peak) = first.unwrap();
    let cue = scene.impact_cue().unwrap();
    assert_eq!(cue.witness.tick, scene.chassis().tick);
    assert_eq!(cue.witness.substep, substep);
    assert_eq!(cue.witness.normal_ns, peak);
    assert_eq!(cue.normal_ns, normal);
    assert_eq!(cue.tangent_ns, tangent);
    assert!(point.distance(cue.point_m.into()) < 0.00001);
    assert!(cue.work_j > 0. && cue.work_j.is_finite());
    let record = ImpactRecord { vehicle_id: 44, actor_id: 12, cue };
    let wire = serde_json::to_vec(&record).unwrap();
    let replay: ImpactRecord = serde_json::from_slice(&wire).unwrap();
    assert_eq!(record, replay);
    let render = |r: ImpactRecord, chunk: usize| {
        // Bir-Hakeim's steel plate and rubber sole contact materials.
        let plate = Matter { tone: 190., ring: 0.7, shape: 1., hardness: 0.9, scuff: 0.08, grain: 0. };
        let sole = Matter { tone: 0., ring: 0., shape: 0., hardness: 0.3, scuff: 0., grain: 0. };
        let mut strike = r.strike(&plate, &sole);
        let mut samples = vec![f32::NAN; 4800];
        for block in samples.chunks_mut(chunk) {
            strike.render(block);
        }
        samples
    };
    let samples = render(record, 4800);
    assert_eq!(samples, render(replay, 113));
    assert_eq!(samples, render(replay, 100));
    let offset = RATE as usize / 60 * usize::from(substep) / usize::from(SUBSTEPS);
    assert!(samples[..offset].iter().all(|&s| s == 0.));
    assert!(samples[offset..offset + 100].iter().any(|s| s.abs() > 1e-6));
    assert!(samples.iter().all(|s| s.is_finite() && s.abs() <= 1.));
    println!(
        "onset at tick {} substep {substep} offset {offset}, {normal:.4} N s, {:.4} J proxy, peak {:.6}",
        cue.witness.tick,
        cue.work_j,
        samples.iter().copied().map(f32::abs).fold(0., f32::max)
    );
}
