// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{DriverInput, Quat, RoadImpact, Vec3, car, human};
use bevy::math::{Mat3, Vec2, Vec3Swizzles};
use osage_dynamics::{AnimatedBody, AnimationHandoff, BodyTransform, RigStart};
use osage_world_paris::{road_vehicle::impact::recovery::Clip, walk::Walk};

#[path = "pressure.rs"]
pub(super) mod pressure;

pub(super) fn grid(y: f32) -> Walk {
    Walk::new(0.25, 80, 200, Vec2::new(-10., -10.), vec![y; 80 * 200], Vec3::ZERO)
}

pub(super) fn horizontal(clip: Clip) -> RoadImpact {
    horizontal_in(clip, car(0.))
}

fn horizontal_in(clip: Clip, vehicle: osage_world_paris::road_vehicle::RoadVehicle) -> RoadImpact {
    horizontal_at(clip, vehicle, [4., 0.4, 1.], [0.; 3])
}

fn horizontal_at(
    clip: Clip,
    vehicle: osage_world_paris::road_vehicle::RoadVehicle,
    origin_m: [f32; 3],
    velocity_m_s: [f32; 3],
) -> RoadImpact {
    let rig = human::human();
    let angle = if clip == Clip::FaceDown { 1. } else { -1. };
    let turn = Quat::from_rotation_y(0.7) * Quat::from_rotation_x(angle * std::f32::consts::FRAC_PI_2);
    let pivot = rig[0].center;
    let animation = AnimationHandoff {
        sample_interval_s: 1. / 60.,
        parts: rig
            .iter()
            .map(|p| {
                let pose = BodyTransform {
                    center_m: (turn * (p.center - pivot)).to_array(),
                    rotation_xyzw: (turn * p.rotation).to_array(),
                };
                AnimatedBody { name: p.name.clone(), previous: pose, current: pose }
            })
            .collect(),
    };
    let start = RigStart { origin_m, velocity_m_s, animation: Some(&animation) };
    RoadImpact::from_rig(vehicle, &rig, start, 0.6).unwrap()
}

pub(super) fn settle(scene: &mut RoadImpact) -> usize {
    let mut hits = 0;
    for tick in 1..=700 {
        scene.step(DriverInput::default(), |_, _, c| hits += c.len());
        if scene.rested() {
            assert!(tick >= 30);
            println!("rest tick {tick}, hits {hits}, pelvis {:?}", scene.parts().next().unwrap().center);
            return hits;
        }
    }
    let peak = scene
        .parts()
        .map(|p| (Vec3::from_array(p.linear_velocity).length(), Vec3::from_array(p.angular_velocity).length()))
        .fold((0_f32, 0_f32), |(a, b), (x, y)| (a.max(x), b.max(y)));
    panic!("failed to rest, peak speeds {peak:?}, pelvis {:?}", scene.parts().next().unwrap().center);
}

// Use the passive rig's local mass tensor, including the spherical
// pelvis. Compute once per segment rather than once per pose.
pub(super) fn local_inertia(part: &osage_dynamics::Part) -> Mat3 {
    use rapier3d::prelude::ColliderBuilder;
    if let Some(diagonal) = part.inertia {
        return Mat3::from_diagonal(diagonal);
    }
    let shape = if part.half_segment == 0. {
        ColliderBuilder::ball(part.radius)
    } else {
        ColliderBuilder::capsule_y(part.half_segment, part.radius)
    };
    shape.mass(part.mass).build().mass_properties().reconstruct_inertia_matrix()
}

// World angular momentum about a segment's own centre at the interval
// midpoint. q and -q describe the same pose. Take the short arc.
fn spin(a: Quat, b: Quat, inertia: Mat3) -> Vec3 {
    let b = if a.dot(b) < 0. { -b } else { b };
    let mid = (a + b).normalize();
    let omega = (a.inverse() * b).to_scaled_axis() * 60.;
    mid * (inertia * omega)
}

pub(super) fn spin_rate([a, b, c]: [Quat; 3], inertia: Mat3) -> Vec3 {
    (spin(b, c, inertia) - spin(a, b, inertia)) * 60.
}

// The orbital moment below uses forward cross up, which points left.
fn pressure_with_spin(moment: f32, load: f32, forward: Vec3, rate: Vec3) -> f32 {
    (moment + forward.cross(Vec3::Y).dot(rate)) / load
}

#[test]
fn segment_spin_respects_heading_and_quaternion_sign() {
    let inertia = Mat3::from_diagonal(Vec3::new(2., 3., 4.));
    for yaw in [0., 0.85] {
        let q = Quat::from_rotation_y(yaw);
        let forward = q * Vec3::Z;
        let pressure = |angles: [f32; 3]| {
            let [a, b, c] = angles.map(|x| q * Quat::from_rotation_x(x));
            pressure_with_spin(10., 100., forward, spin_rate([a, -b, c], inertia))
        };
        assert_eq!(pressure([0.; 3]), 0.1);
        assert!((pressure([-0.02, 0., 0.02]) - 0.1).abs() < 1e-5);
        // 0.005 rad per tick squared gives +18 rad/s² about local X.
        // At 100 N the added 36 Nm shifts pressure 0.36 m backwards.
        assert!((pressure([0., 0., 0.005]) + 0.26).abs() < 1e-5);
    }
    // Constant angular velocity need not imply constant world momentum.
    let axis = Vec3::new(1., 1., 0.).normalize();
    let rate = spin_rate([-1., 0., 1.].map(|t| Quat::from_axis_angle(axis, t / 60.)), inertia);
    assert!((rate - axis.cross(inertia * axis)).length() < 0.001);
}

// Compare the point-mass and rigid-segment pressure requirements
// with identical sagittal support, acceleration and normal load.
fn check_transfer(trial: &str, frames: &[Vec<[f32; 7]>], yaw: f32, clip: Clip) {
    let rig = human::human();
    let forward = Quat::from_rotation_y(yaw) * Vec3::Z;
    let tensors: Vec<_> = rig.iter().map(local_inertia).collect();
    let mass: f32 = rig.iter().map(|p| p.mass).sum();
    let mut bounds = (1_f32, 0_f32);
    let mut shared = 0;
    for (first, last) in [(2, 24), (25, 48), (49, 84), (85, 119)] {
        let mut static_miss = 0.;
        let mut dynamic_miss = 0.;
        let mut rigid_sum = 0.;
        let mut rigid_peak = 0_f32;
        let mut change = 0_f32;
        let mut peak = 0_f32;
        let mut unloaded = 0;
        let mut min_load = f32::INFINITY;
        for tick in first..=last {
            let frame = &frames[tick - 1];
            let mut hands = (f32::INFINITY, f32::NEG_INFINITY);
            let mut other = hands;
            let (mut moment, mut load, mut weighted) = (0., 0., 0.);
            let origin = Vec3::from_slice(&frame[0]);
            let mut rate = Vec3::ZERO;
            for (i, part) in rig.iter().enumerate() {
                let p = Vec3::from_slice(&frame[i]);
                let axis = Quat::from_slice(&frame[i][3..]) * Vec3::Y;
                let group = if matches!(i, 5 | 11) { &mut hands } else { &mut other };
                for cap in [p - axis * part.half_segment, p + axis * part.half_segment] {
                    if cap.y - part.radius <= 0.005 {
                        let x = forward.dot(cap - origin);
                        group.0 = group.0.min(x);
                        group.1 = group.1.max(x);
                    }
                }
                let before = Vec3::from_slice(&frames[tick - 2][i]);
                let after = Vec3::from_slice(&frames[tick][i]);
                let force = part.mass * (((after - p) + (before - p)) * 3600. + Vec3::Y * 9.81);
                let x = forward.dot(p - origin);
                weighted += x * part.mass;
                moment += x * force.y - p.y * forward.dot(force);
                load += force.y;
                let rotations = [tick - 2, tick - 1, tick].map(|j| Quat::from_slice(&frames[j][i][3..]).normalize());
                rate += spin_rate(rotations, tensors[i]);
            }
            let lo = hands.0.min(other.0);
            let hi = hands.1.max(other.1);
            assert!(lo.is_finite() && hi.is_finite());
            let miss = |x: f32| (lo - x).max(x - hi).max(0.);
            static_miss += miss(weighted / mass);
            min_load = min_load.min(load);
            if load <= 0. {
                unloaded += 1;
                continue;
            }
            let pressure = moment / load;
            let error = miss(pressure);
            let rigid = pressure_with_spin(moment, load, forward, rate);
            assert!(rigid.is_finite());
            change = change.max((rigid - pressure).abs());
            rigid_sum += miss(rigid);
            rigid_peak = rigid_peak.max(miss(rigid));
            dynamic_miss += error;
            peak = peak.max(error);
            if clip == Clip::FaceUp && (51..=52).contains(&tick) {
                assert!(hands.1 < other.0 && pressure >= hands.1 && pressure <= other.0);
            }
            // Bound hand share by placing each group's resultant at
            // either end of its span. Only separated groups qualify.
            if (15..=24).contains(&tick)
                && other.0.is_finite()
                && hands.1.is_finite()
                && other.1 < hands.0
                && pressure >= other.1
                && pressure <= hands.0
            {
                bounds.0 = bounds.0.min((pressure - other.1) / (hands.1 - other.1));
                bounds.1 = bounds.1.max((pressure - other.0) / (hands.0 - other.0));
                shared += 1;
            }
        }
        let count = last - first + 1;
        assert!(unloaded < count);
        static_miss /= count as f32;
        dynamic_miss /= (count - unloaded) as f32;
        println!(
            "{trial} {first}-{last} static {static_miss:.4} dynamic {dynamic_miss:.4} peak {peak:.4} unloaded {unloaded} min load {min_load:.1} N"
        );
        let rigid_mean = rigid_sum / (count - unloaded) as f32;
        println!("{trial} {first}-{last} rigid {rigid_mean:.4} peak {rigid_peak:.4} pressure change {change:.4}");
        if first < 49 && clip == Clip::FaceUp {
            assert_eq!(unloaded, 0);
            assert!(static_miss < 0.10 && dynamic_miss < 0.14 && peak < 0.40);
        }
        if first == 2 && clip == Clip::FaceDown {
            assert_eq!(unloaded, 0);
            assert!(dynamic_miss < 0.16 && peak < 0.65);
        }
        if first == 25 && clip == Clip::FaceDown {
            assert_eq!(unloaded, 0);
            assert!(static_miss < 0.20 && dynamic_miss < 0.16 && peak < 0.48);
        }
        if first >= 49 {
            assert_eq!(unloaded, 0);
            let (limit, dynamic) = match (first, clip) {
                (85, _) => (0.100, 0.110),
                (_, Clip::FaceDown) => {
                    assert!(peak < 0.75);
                    (0.160, 0.31)
                }
                (_, Clip::FaceUp) => {
                    assert!(peak < 0.65 && min_load > 300.);
                    assert!(rigid_mean < 0.225 && rigid_peak < 0.65);
                    (0.175, 0.225)
                }
            };
            assert!(static_miss < limit && dynamic_miss < dynamic);
        }
    }
    if clip == Clip::FaceDown {
        println!("{trial} hand share over {shared} sagittally supported samples {bounds:?}");
        assert!(shared >= 5 && bounds.0 > 0. && bounds.1 < 1.);
    }
}

pub(super) fn check_rise_limits(label: &str, rig: &[super::Part], frames: &[Vec<[f32; 7]>]) {
    assert_eq!(frames.len(), 120);
    let mut limits = super::limits::JointLimits::default();
    for (tick, frame) in frames.iter().enumerate() {
        assert_eq!(frame.len(), rig.len());
        limits.observe(rig, tick + 1, |i| Quat::from_slice(&frame[i][3..]));
    }
    limits.check(label, rig);
}

fn check_rise(scene: RoadImpact, expected: Clip, trial: &str) {
    let rig = human::human();
    let initial: Vec<_> = scene.parts().collect();
    let car_before = scene.chassis();
    let mut rise = scene.try_recover(&grid(0.), |_| true).ok().expect("available standing place");
    assert_eq!(rise.landing().clip, expected);
    let output = std::env::var_os("OSAGE_RISE_VIEW").map(std::path::PathBuf::from);
    let mut frames = Vec::new();
    let mut support = None;
    let mut drift = 0_f32;
    assert_eq!(rise.chassis(), car_before);
    for (a, b) in rise.parts().iter().zip(&initial) {
        assert_eq!(a.center_m, b.center);
        assert_eq!(a.rotation_xyzw, b.rotation_xyzw);
    }
    let mut previous = Vec3::from_array(initial[0].center);
    let mut max_jump = 0_f32;
    let mut max_gap = 0_f32;
    let mut planted = None;
    let mut contacts = [0; 4];
    let mut travel = [0_f32; 4];
    let mut last = [None; 4];
    let mut feet = [8, 14].map(|i| Vec3::from_array(initial[i].center));
    let mut foot_step = 0_f32;
    for (slot, i) in [8, 14].into_iter().enumerate() {
        let axis = Quat::from_array(initial[i].rotation_xyzw) * Vec3::Y;
        let height = feet[slot].y - rig[i].radius - rig[i].half_segment * axis.y.abs();
        last[slot + 2] = (height <= 0.005).then(|| feet[slot].xz());
    }
    let mut seated = 0_f32;
    let mut peak = previous.y;
    let mut descent = 0_f32;
    for tick in 1..=150 {
        rise.step(DriverInput::default());
        assert_eq!(rise.chassis().tick, car_before.tick + tick);
        assert_eq!(rise.animated(), tick >= 120);
        assert_eq!(rise.can_reactivate(), tick >= 150);
        if tick == 120 {
            rise = *rise.finish().err().expect("cooldown");
        }
        let parts = rise.parts();
        if tick <= 120 {
            frames.push(
                parts
                    .iter()
                    .map(|p| {
                        let [x, y, z] = p.center_m;
                        let [qx, qy, qz, qw] = p.rotation_xyzw;
                        [x, y, z, qx, qy, qz, qw]
                    })
                    .collect::<Vec<_>>(),
            );
        }
        let pos = |i: usize| Vec3::from_array(parts[i].center_m);
        let rot = |i: usize| Quat::from_array(parts[i].rotation_xyzw);
        let delta = |i: usize| rot(i) * rig[i].rotation.inverse();
        max_jump = max_jump.max(previous.distance(pos(0)));
        if pos(0).y <= rig[0].radius + 0.005 && previous.y <= rig[0].radius + 0.005 {
            seated += pos(0).xz().distance(previous.xz());
        }
        previous = pos(0);
        let mut lowest = f32::INFINITY;
        for (i, p) in rig.iter().enumerate() {
            assert!(rot(i).is_normalized() && pos(i).is_finite());
            lowest = lowest.min(pos(i).y - p.radius - p.half_segment * (rot(i) * Vec3::Y).y.abs());
            if let Some(j) = p.parent {
                let left = pos(j) + delta(j) * (p.anchor - rig[j].center);
                let right = pos(i) + delta(i) * (p.anchor - p.center);
                max_gap = max_gap.max(left.distance(right));
            }
        }
        assert!(lowest.abs() < 0.0001);
        if tick <= 84 {
            peak = peak.max(pos(0).y);
            descent = descent.max(peak - pos(0).y);
            for (slot, i) in [5, 11, 8, 14].into_iter().enumerate() {
                let height = pos(i).y - rig[i].radius - rig[i].half_segment * (rot(i) * Vec3::Y).y.abs();
                if slot >= 2 {
                    let foot = &mut feet[slot - 2];
                    foot_step = foot_step.max(foot.distance(pos(i)));
                    *foot = pos(i);
                    if expected == Clip::FaceDown && tick == 8 {
                        println!("{trial} foot {i} clearance {height:.5}");
                        assert!(height > 0.008);
                    }
                }
                let next = (height <= 0.005).then(|| pos(i).xz());
                if let Some(point) = next {
                    contacts[slot] += 1;
                    if let Some(prior) = last[slot] {
                        travel[slot] += point.distance(prior);
                    }
                }
                last[slot] = next;
            }
        }
        let hold = if expected == Clip::FaceDown { 15..=24 } else { 42..=53 };
        if hold.contains(&tick) {
            let tips = [5, 11].map(|i| pos(i) + rot(i) * Vec3::Y * rig[i].half_segment);
            let first = support.get_or_insert(tips);
            for (slot, i) in [5, 11].into_iter().enumerate() {
                assert!((tips[slot].y - rig[i].radius).abs() < 0.0001);
                drift = drift.max(tips[slot].distance(first[slot]));
            }
        }
        if expected == Clip::FaceUp && (54..=80).contains(&tick) {
            for i in [3, 4, 5, 9, 10, 11] {
                let prior = &frames[tick as usize - 2][i];
                assert!(pos(i).distance(Vec3::new(prior[0], prior[1], prior[2])) < 0.075);
            }
        }
        if expected == Clip::FaceUp && (48..=120).contains(&tick) {
            let spine = delta(0).inverse() * delta(1);
            assert!(spine.to_scaled_axis().x.abs() <= 30.001_f32.to_radians());
            if tick == 64 {
                let up = delta(1) * Vec3::Y;
                let forward = Quat::from_rotation_y(rise.landing().yaw_rad) * Vec3::Z;
                let lean = up.dot(forward).atan2(up.y).to_degrees();
                println!("{trial} trunk lean {lean:.2} degrees at tick {tick}");
                assert!(lean > 5.);
            }
            for i in [8, 14] {
                let pitch = (delta(i - 1).inverse() * delta(i)).to_scaled_axis().x.to_degrees();
                assert!((-40.001..=30.001).contains(&pitch), "ankle {i} tick {tick} pitch {pitch}");
                // Require both ends at release and during extension. A
                // toe-only contact would pass the centre travel check.
                if (50..=66).contains(&tick) || (96..=107).contains(&tick) {
                    let rise = (rot(i) * Vec3::Y).y.abs() * rig[i].half_segment;
                    assert!(pos(i).y + rise - rig[i].radius < 0.002, "heel {i} tick {tick}");
                }
            }
        }
        if tick >= 48 {
            let feet = [pos(8).xz(), pos(14).xz()];
            let start = planted.get_or_insert(feet);
            for (a, b) in feet.iter().zip(start) {
                assert!(a.distance(*b) < 0.0001);
            }
        }
    }
    println!("transfer {:?} {contacts:?} {travel:?} descent {descent:.5} seated {seated:.5}", rise.landing().clip);
    assert!(seated < 0.005 && descent < 0.065);
    if expected == Clip::FaceDown {
        println!("{trial} peak foot step {foot_step:.5}");
        assert!(foot_step < 0.055);
    }
    println!("{trial} hand drift {drift:.7} m");
    assert!(support.is_some() && drift < 0.001);
    assert!(travel[0] < 0.025 && travel[1] < 0.025);
    assert!(contacts[2] >= 20 && contacts[3] >= 20);
    assert!(travel[2] < 0.025 && travel[3] < 0.025);
    let target = Vec3::from_array(rise.landing().feet_m);
    let head = Vec3::from_array(rise.parts()[2].center_m);
    assert!(head.y > 1.5 && head.xz().distance(target.xz()) < 0.25);
    println!("{:?} maximum pelvis step {max_jump:.6} m, anchor error {max_gap:.7} m", rise.landing().clip);
    assert!(max_jump < 0.05 && max_gap < 0.0001);
    check_rise_limits(trial, &rig, &frames);
    check_transfer(trial, &frames, rise.landing().yaw_rad, expected);
    pressure::check(trial, &frames, rise.landing().yaw_rad);
    if let Some(dir) = output {
        std::fs::create_dir_all(&dir).unwrap();
        if trial == "back" {
            let start: Vec<_> = initial
                .iter()
                .map(|p| {
                    let [x, y, z] = p.center;
                    let [qx, qy, qz, qw] = p.rotation_xyzw;
                    [x, y, z, qx, qy, qz, qw]
                })
                .collect();
            let file = std::fs::File::create(dir.join("back-start.json")).unwrap();
            serde_json::to_writer(std::io::BufWriter::new(file), &start).unwrap();
        }
        let file = std::fs::File::create(dir.join(format!("{trial}.json"))).unwrap();
        serde_json::to_writer(std::io::BufWriter::new(file), &frames).unwrap();
    }
    let (mut vehicle, _) = rise.finish().ok().unwrap();
    let next = vehicle.step(DriverInput::default());
    assert_eq!(next.tick, car_before.tick + 151);
    assert!(next.wheel_contacts.into_iter().all(|hit| hit));
}

#[test]
fn both_sides_rise_only_after_settling() {
    for clip in [Clip::FaceUp, Clip::FaceDown] {
        let scene = horizontal(clip);
        let mut scene = *scene.try_recover(&grid(0.), |_| panic!("premature reservation")).err().unwrap();
        assert_eq!(settle(&mut scene), 0);
        check_rise(scene, clip, if clip == Clip::FaceDown { "prone" } else { "back" });
    }
}

#[test]
fn blocked_and_wrong_level_attempts_keep_the_solved_scene_for_retry() {
    let mut scene = horizontal(Clip::FaceUp);
    settle(&mut scene);
    let before: Vec<_> = scene.parts().collect();
    let car_before = scene.chassis();
    for level in [0.1, -0.1, 4., f32::NAN] {
        scene = *scene.try_recover(&grid(level), |_| panic!("wrong level")).err().unwrap();
    }
    let mut offers = 0;
    scene = *scene
        .try_recover(&grid(0.), |_| {
            offers += 1;
            false
        })
        .err()
        .unwrap();
    assert!(offers > 1);
    assert_eq!(scene.parts().collect::<Vec<_>>(), before);
    assert_eq!(scene.chassis(), car_before);
    let mut calls = 0;
    let mut rise = scene
        .try_recover(&grid(0.), |_| {
            calls += 1;
            calls == 2
        })
        .ok()
        .unwrap();
    assert_eq!(calls, 2);
    assert!(Vec3::from_array(rise.landing().feet_m).xz().distance(Vec3::from_array(before[0].center).xz()) <= 0.6);
    let origin = Vec3::from_array(before[0].center).xz();
    for _ in 0..48 {
        rise.step(DriverInput::default());
        assert_eq!(Vec3::from_array(rise.parts()[0].center_m).xz(), origin);
    }
}

#[test]
fn back_push_stays_fixed_during_sideways_detours() {
    let rig = human::human();
    for side in [-1., 1.] {
        let mut scene = horizontal(Clip::FaceUp);
        settle(&mut scene);
        let root = Vec3::from_array(scene.parts().next().unwrap().center);
        let mut rise = scene
            .try_recover(&grid(0.), |landing| {
                let right = Quat::from_rotation_y(landing.yaw_rad) * Vec3::X;
                let delta = Vec3::from_array(landing.feet_m) - root;
                side * delta.dot(right) > 0.3
            })
            .ok()
            .expect("lateral place");
        let yaw = Quat::from_rotation_y(rise.landing().yaw_rad);
        for tick in 1..=84 {
            rise.step(DriverInput::default());
            if tick == 64 {
                // Translating the feet already contributes acceleration.
                // Keep the old trunk trajectory on both lateral routes.
                let torso = Quat::from_array(rise.parts()[1].rotation_xyzw) * rig[1].rotation.inverse();
                let up = yaw.inverse() * torso * Vec3::Y;
                assert!((up.z.atan2(up.y).to_degrees() - 0.87).abs() < 0.05);
            }
            if tick == 84 {
                let centre = |i: usize| Vec3::from_array(rise.parts()[i].center_m);
                let feet = (centre(8) + centre(14)) * 0.5;
                assert!(feet.xz().distance(Vec3::from_array(rise.landing().feet_m).xz()) < 0.0001);
            }
            if !(42..=53).contains(&tick) {
                continue;
            }
            for (i, sign) in [(5, 1.), (11, -1.)] {
                let p = &rise.parts()[i];
                let axis = Quat::from_array(p.rotation_xyzw) * Vec3::Y;
                let tip = Vec3::from_array(p.center_m) + axis * rig[i].half_segment;
                let target = root.with_y(rig[i].radius) + yaw * Vec3::new(sign * 0.28, 0., -0.37);
                assert!(tip.distance(target) < 0.0001, "{side} {tick} {i}");
            }
        }
    }
}

#[test]
fn moving_chassis_is_not_a_standing_place() {
    check_moving_support(RoadImpact::new(car(2.8), &human::human(), [0., 2.48, 1.6], [0.5, -2., 0.], 0.6).unwrap());
    // Match the platform velocity to keep the actor aboard for all 700 ticks.
    check_moving_support(horizontal_at(Clip::FaceUp, car(2.8), [0., 1.4, 0.], [0., 0., 2.8]));
}

fn check_moving_support(mut scene: RoadImpact) {
    let mut hits = 0;
    for _ in 0..700 {
        scene.step(DriverInput::default(), |_, _, c| hits += c.len());
        assert!(!scene.rested());
    }
    let body = scene.parts().next().unwrap();
    assert!(hits > 0 && body.center[1] > 0.9 && body.linear_velocity[2] > 2.);
    assert!(scene.try_recover(&grid(0.), |_| panic!("moving support")).is_err());
}

#[test]
fn offset_animated_drop_leaves_the_moving_chassis_and_recovers() {
    let rig = human::human();
    let mut scene = super::animated::activate(&rig, &super::animated::samples(&rig), 0.50).unwrap();
    assert!(settle(&mut scene) > 0);
    check_rise(scene, Clip::FaceDown, "offset");
}

#[test]
fn the_transfer_path_avoids_both_bollard_poses() {
    use osage_paris_walk_motion::bollard::BollardCollision;
    let road = (vec![[-10., 0., -10.], [-10., 0., 10.], [10., 0., 10.], [10., 0., -10.]], vec![[0, 1, 2], [0, 2, 3]]);
    let model = (vec![[-0.05, 0., 0.], [0.05, 0., 0.], [-0.05, 1., 0.], [0.05, 1., 0.]], vec![[0, 2, 1], [1, 2, 3]]);
    let post = BollardCollision::new(road, model, [4., 0., 1.], [5., 0., 1.], [0., 0., 0., 1.]).unwrap();
    let walk = grid(0.).with_bollard(post.clone());
    let mut scene = horizontal(Clip::FaceDown);
    settle(&mut scene);
    for detached in [false, true] {
        post.set_detached(detached);
        scene = *scene.try_recover(&walk, |_| panic!("path overlaps post")).err().unwrap();
    }
    assert!(scene.try_recover(&grid(0.), |_| true).is_ok());
}

#[test]
fn head_clearance_precedes_reservation() {
    let walk = grid(0.);
    let mut scene = horizontal(Clip::FaceUp);
    settle(&mut scene);
    let settled = scene.parts().next().unwrap().center;
    let mut clear = scene.try_recover(&walk, |_| true).ok().unwrap();
    let landing = clear.landing();
    let target = Vec3::from_array(landing.feet_m);
    let mut distant = horizontal_in(Clip::FaceUp, car(0.).with_wall([7., 0., -2.], [7.25, 3., 4.]).unwrap());
    settle(&mut distant);
    let mut other = distant.try_recover(&walk, |_| true).ok().unwrap();
    let mut obstruction = None;
    for _ in 0..=120 {
        for (a, b) in clear.parts().iter().zip(other.parts()) {
            assert_eq!(a.center_m, b.center_m);
            assert_eq!(a.rotation_xyzw, b.rotation_xyzw);
        }
        let head = Vec3::from_array(clear.parts()[2].center_m);
        if head.y > 0.65 && head.xz().distance(target.xz()) > landing.radius_m + 0.1 {
            obstruction.get_or_insert(head);
        }
        clear.step(DriverInput::default());
        other.step(DriverInput::default());
    }
    let head = obstruction.expect("head swings outside standing footprint");
    let half = Vec3::splat(0.05);
    let vehicle = car(0.).with_wall((head - half).to_array(), (head + half).to_array()).unwrap();
    let mut blocked = horizontal_in(Clip::FaceUp, vehicle);
    settle(&mut blocked);
    let pelvis = blocked.parts().next().unwrap().center;
    assert_eq!(pelvis, settled);
    assert!(Vec3::from_array(pelvis).xz().distance(target.xz()) <= 0.6);
    let mut offers = 0;
    let retained = blocked
        .try_recover(&walk, |place| {
            assert_ne!(place.feet_m, landing.feet_m);
            offers += 1;
            false
        })
        .err()
        .expect("retain the actor");
    assert!(retained.rested());
    assert_eq!(offers, 0);
    assert_eq!(retained.parts().next().unwrap().center, pelvis);
    println!("head obstruction {head:?}, alternative offers {offers}");
}

#[test]
fn solid_wall_stops_the_chassis() {
    assert!(car(0.).with_wall([0.; 3], [0.; 3]).is_err());
    assert!(car(0.).with_wall([0.; 3], [1., f32::NAN, 1.]).is_err());
    let mut open = car(6.);
    let mut blocked = car(6.).with_wall([-4., 0., 5.], [4., 3., 5.25]).unwrap();
    let mut peak = 0_f32;
    for _ in 0..90 {
        open.step(DriverInput::default());
        let state = blocked.step(DriverInput::default());
        peak = peak.max(state.center_m[2]);
    }
    println!("open z {}, wall peak z {peak}", open.state().center_m[2]);
    assert!(open.state().center_m[2] > 7.);
    assert!((2.8..3.1).contains(&peak));
}

#[test]
fn mapped_opening_preserves_the_rise_and_a_filled_panel_blocks_it() {
    // At head height during the rise, outside the final upright capsule.
    // The two jambs share one mesh whose AABB spans the opening.
    let walk = grid(0.);
    let mut baseline = horizontal(Clip::FaceUp);
    settle(&mut baseline);
    let mut recovery = baseline.try_recover(&walk, |_| true).ok().unwrap();
    let mut poses = Vec::new();
    for _ in 0..=120 {
        poses.push(recovery.parts().to_vec());
        recovery.step(DriverInput::default());
    }
    let [x, y, z] = poses.iter().map(|frame| frame[2].center_m).find(|p| p[1] > 0.65).unwrap();
    let panel = |lo, hi| [[lo, y - 0.05, z], [hi, y - 0.05, z], [hi, y + 0.05, z], [lo, y + 0.05, z]];
    let faces = [[0, 1, 2], [0, 2, 3]];
    for remote in [0, 34] {
        for filled in [false, true] {
            let mut vehicle = car(0.);
            for i in 0..remote {
                let left = 20. + 2. * i as f32;
                vehicle = vehicle.with_building(panel(left, left + 1.).to_vec(), faces.to_vec()).unwrap();
            }
            let mut vertices = panel(x - 2.25, x - 2.).to_vec();
            vertices.extend(panel(x + 2., x + 2.25));
            let mut triangles = faces.to_vec();
            triangles.extend([[4, 5, 6], [4, 6, 7]]);
            if filled {
                triangles.extend([[1, 4, 7], [1, 7, 2]]);
            }
            let mut scene = horizontal_in(Clip::FaceUp, vehicle.with_building(vertices, triangles).unwrap());
            settle(&mut scene);
            let result = scene.try_recover(&walk, |_| {
                assert!(!filled, "reservation through a facade");
                true
            });
            if filled {
                assert!(result.err().unwrap().rested());
            } else {
                let mut rise = result.ok().expect("unobstructed opening");
                for frame in &poses {
                    for (observed, expected) in rise.parts().iter().zip(frame) {
                        assert_eq!(observed.center_m, expected.center_m);
                        assert_eq!(observed.rotation_xyzw, expected.rotation_xyzw);
                    }
                    rise.step(DriverInput::default());
                }
            }
            println!("remote={remote}, filled={filled}, head={x},{y},{z}");
        }
    }
}

#[test]
fn forecast_checks_a_vehicle_approaching_a_rested_human() {
    let walk = grid(0.);
    for speed in [0., -1.6, 1.6] {
        let mut scene = horizontal_at(Clip::FaceUp, car(speed), [0., 0.4, 9.], [0.; 3]);
        assert_eq!(settle(&mut scene), 0);
        let before = scene.chassis();
        let separation = scene.parts().next().unwrap().center[2] - before.center_m[2];
        println!("speed {speed} separation {separation}");
        assert!(separation > 3.5);
        let mut requested = false;
        let result = scene.try_recover(&walk, |_| {
            requested = true;
            true
        });
        assert_eq!(requested, speed <= 0., "speed {speed} before {before:?}");
        if speed > 0. {
            let retained = result.err().unwrap();
            assert_eq!(retained.chassis(), before);
            assert!(retained.rested());
        } else {
            assert!(result.is_ok());
        }
    }
}
