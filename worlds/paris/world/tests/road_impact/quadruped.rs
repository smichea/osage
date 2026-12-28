// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Q12 lateral load on a passive four-legged machine.
use super::recovery::{local_inertia, spin_rate};
use super::{DriverInput, Part, Quat, RoadImpact, SUBSTEPS, Vec3, car, hinge_error};
use rapier3d::{
    math::Pose as Frame,
    parry::query::contact,
    prelude::{Capsule, SharedShape},
};

use osage_world_paris::road_vehicle::impact::recovery::quadruped::{Stance, Travel, machine};

fn reference_hull() -> SharedShape {
    let mut vertices = Vec::new();
    for x in [-1., 1.] {
        for y in [-0.32, 0.32] {
            for z in [-1., 1.] {
                vertices.push(Vec3::new(0.88 * x, y, 1.70 * z));
                vertices.push(Vec3::new(0.70 * x, y, 2.05 * z));
            }
        }
    }
    SharedShape::convex_hull(&vertices).unwrap()
}

fn overlap(hull: &SharedShape, pose: Frame, shape: &Capsule) -> f32 {
    let extent = shape.half_height() + shape.radius;
    let gap = pose.translation.abs() - Vec3::new(0.88, 0.32, 2.05);
    if gap.max_element() > extent {
        return 0.;
    }
    contact(&Frame::IDENTITY, hull.as_ref(), &pose, shape, 0.).unwrap().map_or(0., |c| {
        assert!(c.dist.is_finite());
        (-c.dist).max(0.)
    })
}

#[test]
fn flank_depth_includes_edges_and_excludes_clipped_corners() {
    let hull = reference_hull();
    let limb = Capsule::new_y(0.10, 0.05);
    for sign in [-1_f32, 1.] {
        let at = |x, z| overlap(&hull, Frame::translation(sign * x, 0., z), &limb);
        assert!((at(0.92, 0.) - 0.01).abs() < 0.0001);
        assert_eq!(at(0.94, 0.), 0.);
        assert_eq!(at(0.88, 2.04), 0.);
        assert!(at(0.80, 1.91) > 0.);
    }
}

#[derive(Default, Debug)]
struct ResultRow {
    recovered: bool,
    first: u32,
    side: bool,
    episodes: u32,
    work_j: f32,
    depth_mm: f32,
    hinge_deg: f32,
    quiet: u32,
    settled_at: u32,
    drift_mm: f32,
}

fn trial(seed: u32, mut record: impl FnMut(&'static str, super::VehicleState, &[super::Pose])) -> ResultRow {
    let side = if seed.is_multiple_of(2) { 1. } else { -1. };
    let speed = 2.4 + 0.4 * ((seed / 2) % 5) as f32;
    let z = -0.72 + 0.16 * (seed / 10) as f32;
    let rig = machine();
    let hull = reference_hull();
    let shapes: Vec<_> = rig.iter().map(|p| Capsule::new_y(p.half_segment, p.radius)).collect();
    let mut scene = RoadImpact::new(car(0.), &rig, [side * 1.35, 0.10, z], [-side * speed, 0., 0.], 0.6).unwrap();
    if seed == 0 {
        scene = *scene.try_right_machine(|_, _| panic!("premature reservation")).err().unwrap();
    }
    assert_eq!(scene.set_hinge_damping(1.5).unwrap(), 8);
    let mut parts: Vec<_> = scene.parts().collect();
    record("impact", scene.chassis(), &parts);
    let mut row = ResultRow::default();
    let mut last = None;
    let mut sounded = false;
    let mut n = 0u32;
    // Bound end-cap travel during the entire half-second quiet window.
    let mut reference = vec![[Vec3::ZERO; 2]; rig.len()];
    for tick in 1..=720 {
        if row.quiet == 0 {
            row.drift_mm = 0.;
        }
        let mut expected = None;
        let mut onset_work = 0_f32;
        let mut quiet = true;
        scene.step(DriverInput::default(), |step, world, contacts| {
            n += 1;
            let chassis = world.chassis();
            let q = Quat::from_array(chassis.rotation_xyzw);
            assert!(q.is_normalized() && Vec3::from_array(chassis.center_m).is_finite(), "seed {seed} step {n}");
            let local = Frame::from_parts(Vec3::from_array(chassis.center_m), q).inverse();
            if world.chassis_contact() {
                if last.is_none_or(|t| n - t > u32::from(SUBSTEPS)) {
                    sounded = false;
                }
                last = Some(n);
            } else {
                assert!(contacts.is_empty(), "seed {seed} step {n}");
            }
            if !contacts.is_empty() && !sounded {
                sounded = true;
                row.episodes += 1;
                for hit in contacts {
                    assert!(hit.closing_m_s.is_finite() && hit.normal_ns > 0., "seed {seed} step {n}");
                    onset_work += 0.5 * hit.normal_ns * hit.closing_m_s;
                }
                assert!(expected.replace(step).is_none());
                if row.first == 0 {
                    row.first = n;
                    row.side = contacts.iter().any(|c| {
                        let normal = q.inverse() * Vec3::from_array(c.normal);
                        normal.x * side > 0.95 && c.chassis_anchor_m[0] * side > 0.87 && c.normal_ns > 0.
                    });
                }
            }
            for (i, ((part, pose), shape)) in parts.iter_mut().zip(world.parts()).zip(&shapes).enumerate() {
                let rot = Quat::from_array(pose.rotation_xyzw);
                let pos = Vec3::from_array(pose.center);
                let v = Vec3::from_array(pose.linear_velocity);
                let spin = Vec3::from_array(pose.angular_velocity);
                assert!(
                    rot.is_normalized() && pos.is_finite() && v.is_finite() && spin.is_finite(),
                    "seed {seed} step {n}"
                );
                quiet &= v.length() <= 0.05 && spin.length() <= 0.25;
                if quiet {
                    let half = rot * Vec3::Y * rig[i].half_segment;
                    let tips = [pos - half, pos + half];
                    if row.quiet == 0 && step == 1 {
                        reference[i] = tips;
                    }
                    for (start, now) in reference[i].into_iter().zip(tips) {
                        row.drift_mm = row.drift_mm.max(1000. * start.distance(now));
                    }
                }
                if row.first > 0 && n >= row.first + 2 {
                    row.depth_mm = row.depth_mm.max(1000. * overlap(&hull, local * Frame::from_parts(pos, rot), shape));
                }
                *part = pose;
            }
        });
        record("impact", scene.chassis(), &parts);
        let cue = scene.impact_cue();
        assert_eq!(cue.map(|c| c.witness.substep), expected, "seed {seed} step {n}");
        if let Some(c) = cue {
            assert!(c.work_j.is_finite() && c.work_j >= 0. && c.normal_ns > 0.);
            assert_eq!(c.witness.tick, scene.chassis().tick, "seed {seed} step {n}");
            assert_eq!(c.work_j, onset_work, "seed {seed} step {n}");
            row.work_j += c.work_j;
        }
        row.quiet = if quiet && row.drift_mm <= 5. { row.quiet + 1 } else { 0 };
        if row.quiet >= 30 {
            row.settled_at = tick;
            break;
        }
    }
    row.hinge_deg = hinge_error(&rig, &parts);
    if seed == 0 {
        let before = scene.chassis();
        let mut calls = 0;
        scene = *scene
            .try_right_machine(|_, _| {
                calls += 1;
                false
            })
            .err()
            .unwrap();
        assert!(calls > 0);
        assert_eq!(before, scene.chassis());
        assert!(scene.parts().eq(parts.iter().copied()));
    }
    let Ok(mut rise) = scene.try_right_machine(|_, _| true) else {
        println!("declined seed {seed}");
        return row;
    };
    let stance = rise.landing();
    let mut root = Vec3::from_array(parts[0].center);
    let origin = root;
    let mut shift = 0.;
    let mut planted = [None; 4];
    let mut peak = 0_f32;
    let mut slip = 0_f32;
    let start_tick = rise.chassis().tick;
    for tick in 0..=150 {
        if tick > 0 {
            rise.step(DriverInput::default());
        }
        assert_eq!(rise.animated(), tick >= 120);
        assert_eq!(rise.can_reactivate(), tick >= 150);
        let car = rise.chassis();
        assert_eq!(car.tick, start_tick + tick);
        let local = Frame::from_parts(Vec3::from_array(car.center_m), Quat::from_array(car.rotation_xyzw)).inverse();
        let mut floor = f32::INFINITY;
        for (i, p) in rise.parts().iter().enumerate() {
            if tick == 0 {
                assert_eq!(p.center_m, parts[i].center);
                assert_eq!(p.rotation_xyzw, parts[i].rotation_xyzw);
            }
            parts[i].center = p.center_m;
            parts[i].rotation_xyzw = p.rotation_xyzw;
            let pos = Vec3::from_array(p.center_m);
            let rot = Quat::from_array(p.rotation_xyzw);
            assert!(pos.is_finite() && rot.is_normalized());
            assert_eq!(
                overlap(&hull, local * Frame::from_parts(pos, rot), &shapes[i]),
                0.,
                "seed {seed} tick {tick} part {i}"
            );
            let half = rot * Vec3::Y * rig[i].half_segment;
            floor = floor.min(pos.y - half.y.abs() - rig[i].radius);
            if i == 0 {
                peak = peak.max(root.distance(pos));
                root = pos;
                if tick == 36 {
                    shift = (pos - origin).with_y(0.).length();
                }
            } else if i.is_multiple_of(2) && tick >= 36 {
                let cap = pos + half;
                let gap = cap.y - rig[i].radius;
                if tick >= 120 {
                    assert!(gap.abs() < 0.005, "seed {seed} tick {tick} foot {i}");
                }
                if gap.abs() < 0.005 {
                    let anchor = planted[i / 2 - 1].get_or_insert(cap);
                    let mut delta = cap - *anchor;
                    delta.y = 0.;
                    slip = slip.max(delta.length());
                }
            }
        }
        if tick > 0 {
            record(if tick <= 120 { "rise" } else { "hold" }, car, &parts);
        }
        assert!(floor.abs() < 0.005, "seed {seed} tick {tick} floor {floor}");
        assert!(hinge_error(&rig, &parts) < 5.);
    }
    assert!(peak < 0.05 && slip < 0.005, "seed {seed} peak {peak} slip {slip}");
    assert!((root - Vec3::from_array(stance.center_m) - Vec3::Y * 0.60).length() < 0.005);
    let (mut vehicle, start) = rise.finish().ok().unwrap();
    let mut walk_slip = 0_f32;
    let mut walk_peak = 0_f32;
    let mut high = [0_f32; 4];
    let mut lifted = [0; 4];
    let mut feet = [None; 4];
    let Some(stride) = start.try_departure(&vehicle, Travel::Forward, 3, |_| true) else {
        println!("blocked departure {seed}");
        return row;
    };
    let travel = stride.travel();
    let mut walk = stride.into_crawl();
    let mut trace = Vec::new();
    let mut cycles = 1;
    let end = loop {
        let tick = trace.len();
        assert!(tick <= 3 * 192 + 16);
        if tick > 0 {
            walk.step(&vehicle, cycles < 3, |_| {
                cycles += 1;
                true
            });
            vehicle.step(DriverInput::default());
        }
        let frame = walk.parts();
        trace.push(frame.to_vec());
        let car = vehicle.state();
        assert_eq!(car.tick, start_tick + 150 + tick as u64);
        let local = Frame::from_parts(Vec3::from_array(car.center_m), Quat::from_array(car.rotation_xyzw)).inverse();
        let mut contacts = 0;
        for (i, p) in frame.iter().enumerate() {
            let pos = Vec3::from_array(p.center_m);
            let rot = Quat::from_array(p.rotation_xyzw);
            if tick == 0 {
                assert!(pos.distance(Vec3::from_array(parts[i].center)) < 0.00001);
                assert!(rot.dot(Quat::from_array(parts[i].rotation_xyzw)).abs() > 0.99999);
            }
            parts[i].center = p.center_m;
            parts[i].rotation_xyzw = p.rotation_xyzw;
            assert!(pos.is_finite() && rot.is_normalized());
            assert_eq!(
                overlap(&hull, local * Frame::from_parts(pos, rot), &shapes[i]),
                0.,
                "seed {seed} step {tick} part {i}"
            );
            let half = rot * Vec3::Y * rig[i].half_segment;
            assert!(pos.y - half.y.abs() - rig[i].radius >= -0.005);
            if i == 0 {
                walk_peak = walk_peak.max(pos.distance(root));
                root = pos;
            } else if i.is_multiple_of(2) {
                let j = i / 2 - 1;
                let tip = pos + half;
                let gap = tip.y - rig[i].radius;
                high[j] = high[j].max(gap);
                if gap < 0.005 {
                    contacts += 1;
                    let cap = tip.with_y(0.);
                    walk_slip = walk_slip.max(cap.distance(*feet[j].get_or_insert(cap)));
                } else if feet[j].take().is_some() {
                    lifted[j] += 1;
                }
            }
        }
        if tick > 0 {
            record("crawl", car, &parts);
        }
        assert!(contacts >= 3 && hinge_error(&rig, &parts) < 5.);
        if let Some(end) = walk.stopped() {
            break end;
        }
    };
    assert_eq!(cycles, 3, "early stop on seed {seed}");
    assert_eq!(trace.len(), 192 * cycles + 17);
    let margin = pressure_margin(&trace, &rig, start.center_m[1]);
    assert!(margin > 0.0045, "seed {seed} pressure {margin}");
    assert_eq!(lifted, [cycles; 4]);
    assert!(high.iter().all(|&h| h > 0.039));
    assert!(walk_slip < 0.005 && walk_peak < 0.05);
    let goal = Vec3::from_array(end.center_m);
    assert!((root - goal - Vec3::Y * 0.60).length() < 0.005);
    assert!((goal.distance(Vec3::from_array(start.center_m)) - 0.14 * cycles as f32).abs() < 0.00001);
    println!("departure {seed} {travel:?} peak {walk_peak:.6} slip {walk_slip:.6} margin {margin:.6} cycles {cycles}");
    println!("righted {seed} peak {peak:.6} slip {slip:.6} shift {shift:.4}");
    row.recovered = true;
    row
}

fn check(seeds: impl Iterator<Item = u32>) {
    let mut failures = Vec::new();
    let (mut depth, mut hinge, mut work, mut episodes, mut count) = (0_f32, 0_f32, 0_f32, 0, 0);
    let (mut latest, mut late, mut drift) = (0, 0, 0_f32);
    for seed in seeds {
        let row = trial(seed, |_, _, _| {});
        count += 1;
        latest = latest.max(row.settled_at);
        late += usize::from(row.settled_at > 240);
        drift = drift.max(row.drift_mm);
        depth = depth.max(row.depth_mm);
        hinge = hinge.max(row.hinge_deg);
        work += row.work_j;
        episodes += row.episodes;
        if !row.recovered || !row.side || row.quiet < 30 || row.depth_mm > 20. || row.hinge_deg > 5. || row.work_j <= 0.
        {
            failures.push((seed, row));
        }
    }
    println!(
        "{count} lateral trials, {episodes} episodes, {work:.3} J onset proxy, peak depth {depth:.4} mm, hinge {hinge:.5} deg"
    );
    println!("{late} beyond four seconds, last settled tick {latest}, peak quiet drift {drift:.4} mm");
    assert!(failures.is_empty(), "{failures:?}");
}

#[test]
fn mirrored_side_loads() {
    check([0, 1, 10, 11, 48, 49, 60, 97, 98, 99].into_iter());
}

#[test]
#[ignore = "100 lateral impacts on the suspended vehicle"]
fn one_hundred_side_contacts() {
    check(0..100);
}

#[test]
fn disabling_resistance_preserves_the_original_solve() {
    let machine = machine();
    let make = || RoadImpact::new(car(0.), &machine, [1.35, 0.10, -0.56], [-2.4, 0., 0.], 0.6).unwrap();
    let mut baseline = make();
    let mut reset = make();
    let mut damped = make();
    assert_eq!(reset.set_hinge_damping(1.5).unwrap(), 8);
    assert_eq!(reset.set_hinge_damping(0.).unwrap(), 8);
    for invalid in [-1., f32::INFINITY, f32::NAN] {
        assert!(reset.set_hinge_damping(invalid).is_err());
    }
    assert_eq!(damped.set_hinge_damping(1.5).unwrap(), 8);
    let mut changed = false;
    for _ in 0..420 {
        for scene in [&mut baseline, &mut reset, &mut damped] {
            scene.step(DriverInput::default(), |_, _, _| {});
        }
        assert_eq!(baseline.chassis(), reset.chassis());
        assert!(baseline.parts().eq(reset.parts()));
        changed |= !baseline.parts().eq(damped.parts());
    }
    assert!(changed);
}

#[test]
fn stride_reserves_only_clear_supported_paths() {
    let stance = Stance { center_m: [3., 0., 0.], yaw_rad: 0. };
    let road = car(0.);
    let mut called = false;
    assert!(
        stance
            .try_stride(&road, Travel::Forward, |_| {
                called = true;
                false
            })
            .is_none()
    );
    assert!(called);
    let first = stance.try_stride(&road, Travel::Forward, |_| true).unwrap();
    let back = first.end().try_stride(&road, Travel::Backward, |_| true).unwrap();
    assert_eq!(back.end().center_m, stance.center_m);
    for origin in [[0., 0., 0.], [3., 1., 0.], [3., 0., 39.65]] {
        let invalid = Stance { center_m: origin, ..stance };
        assert!(invalid.try_stride(&road, Travel::Forward, |_| panic!("unsafe reservation")).is_none());
    }
    let wall = road.with_wall([2.5, 0., 0.59], [3.5, 1., 0.61]).unwrap();
    assert!(stance.try_stride(&wall, Travel::Forward, |_| panic!("wall")).is_none());
    assert!(stance.try_stride(&wall, Travel::Backward, |_| true).is_some());
}
// Minimum signed distance from the inferred centre of pressure to
// each supporting edge. Include the stationary samples at the seams.
fn pressure_margin(frames: &[Vec<osage_dynamics::BodyTransform>], rig: &[Part], floor: f32) -> f32 {
    use bevy::math::{Vec2, Vec3Swizzles};
    let tensors: Vec<_> = rig.iter().map(local_inertia).collect();
    let mut worst = f32::INFINITY;
    for (tick, frame) in frames.iter().enumerate() {
        let before = &frames[tick.saturating_sub(1)];
        let after = &frames[(tick + 1).min(frames.len() - 1)];
        let mut moment = Vec3::ZERO;
        let mut load = 0.;
        let mut feet = Vec::new();
        let origin = Vec3::from_array(frame[0].center_m).with_y(floor);
        for (i, p) in rig.iter().enumerate() {
            let [a, b, c] = [before, frame, after].map(|f| Vec3::from_array(f[i].center_m));
            let q = [before, frame, after].map(|f| Quat::from_array(f[i].rotation_xyzw).normalize());
            let force = p.mass * (((a - b) + (c - b)) * 3600. + Vec3::Y * 9.81);
            load += force.y;
            moment += (b - origin).cross(force) + spin_rate(q, tensors[i]);
            if i > 0 && i.is_multiple_of(2) {
                let cap = b + q[1] * Vec3::Y * p.half_segment;
                if cap.y - p.radius - floor < 0.00001 {
                    feet.push((cap - origin).xz());
                }
            }
        }
        assert!(feet.len() >= 3 && load > 0.);
        let pressure = Vec2::new(moment.z, -moment.x) / load;
        // Front left, front right, rear right, rear left in XZ.
        if feet.len() == 4 {
            feet.swap(2, 3);
        }
        for i in 0..feet.len() {
            let a = feet[i];
            let edge = feet[(i + 1) % feet.len()] - a;
            let sign = edge.perp_dot(feet[(i + 2) % feet.len()] - a).signum();
            let margin = sign * edge.perp_dot(pressure - a) / edge.length();
            worst = worst.min(margin);
        }
    }
    worst
}

#[test]
fn continuous_crawl_replaces_only_the_standing_exit() {
    let rig = machine();
    for travel in [Travel::Forward, Travel::Backward] {
        let mut road = car(0.);
        let start = Stance { center_m: [4., 0., 0.], yaw_rad: 0.35 };
        let first = start.try_stride(&road, travel, |_| true).unwrap();
        let standing = first.frames()[0][0].center_m[1];
        let mut walk = first.into_crawl();
        let mut trace = vec![walk.parts().to_vec()];
        let mut requests = 0;
        for tick in 1..=192 * 10 + 16 {
            walk.step(&road, true, |candidate| {
                requests += 1;
                assert_eq!(tick, 192 * requests + 1);
                for (a, b) in trace.last().unwrap().iter().zip(&candidate.frames()[0]) {
                    assert!(Vec3::from_array(a.center_m).distance(Vec3::from_array(b.center_m)) < 1e-5);
                    assert!(Quat::from_array(a.rotation_xyzw).dot(Quat::from_array(b.rotation_xyzw)).abs() > 0.99999);
                }
                requests < 10
            });
            road.step(DriverInput::default());
            if (16..=192 * 10).contains(&tick) {
                assert!((standing - walk.parts()[0].center_m[1] - 0.018).abs() < 1e-5);
            }
            trace.push(walk.parts().to_vec());
            assert_eq!(walk.stopped().is_some(), tick == 192 * 10 + 16);
        }
        assert_eq!(requests, 10);
        let end = walk.stopped().unwrap();
        let direction = match travel {
            Travel::Forward => 1.,
            Travel::Backward => -1.,
        };
        let expected =
            Vec3::from_array(start.center_m) + Quat::from_rotation_y(start.yaw_rad) * Vec3::Z * (direction * 1.4);
        assert!(Vec3::from_array(end.center_m).distance(expected) < 1e-5);
        let margin = pressure_margin(&trace, &rig, 0.);
        println!("{travel:?} ten cycles, margin {margin:.6}");
        assert!(margin > 0.0045);
        walk.step(&road, true, |_| panic!("restarted after stop"));
        assert_eq!(walk.parts()[0].center_m, trace.last().unwrap()[0].center_m);
    }
}

#[test]
fn blocked_extension_plays_the_reserved_stop() {
    let stance = Stance { center_m: [3., 0., 0.], yaw_rad: 0. };
    let road = car(0.).with_wall([2.5, 0., 0.73], [3.5, 1., 0.75]).unwrap();
    let first = stance.try_stride(&road, Travel::Forward, |_| true).unwrap();
    let expected = first.frames().to_vec();
    let mut walk = first.into_crawl();
    for frame in expected.iter().skip(1) {
        walk.step(&road, true, |_| panic!("blocked replacement reached the host"));
        for (a, b) in frame.iter().zip(walk.parts()) {
            assert_eq!(a.center_m, b.center_m);
            assert_eq!(a.rotation_xyzw, b.rotation_xyzw);
        }
    }
    assert!(walk.stopped().is_some());
}

#[test]
#[ignore = "optional 60 Hz side-impact recording"]
fn record_deployment() {
    let Some(path) = std::env::var_os("OSAGE_QUADRUPED_VIEW") else { return };
    let mut frames = Vec::new();
    let mut last = None;
    let row = trial(48, |phase, car, parts| {
        if let Some(tick) = last {
            assert_eq!(car.tick, tick + 1);
        }
        last = Some(car.tick);
        let poses: Vec<_> = parts.iter().map(|p| (p.center, p.rotation_xyzw)).collect();
        frames.push((phase, (car.center_m, car.rotation_xyzw), poses));
    });
    assert!(row.recovered);
    let shapes: Vec<_> = machine().iter().map(|part| (part.radius, part.half_segment)).collect();
    serde_json::to_writer(std::fs::File::create_new(path).unwrap(), &(shapes, frames)).unwrap();
}

#[test]
fn preview_scores_clear_cycles_before_requesting_the_first_reservation() {
    use Travel::{Backward, Forward};
    let start = Stance { center_m: [3., 0., 0.], yaw_rad: 0. };
    let road = car(0.);
    assert!(start.try_departure(&road, Forward, 0, |_| panic!("empty request")).is_none());
    for direction in [Forward, Backward] {
        let mut calls = 0;
        let stride = start
            .try_departure(&road, direction, 3, |first| {
                calls += 1;
                assert_eq!(first.travel(), direction);
                assert_eq!(first.frames().len(), 209);
                true
            })
            .unwrap();
        assert_eq!(stride.travel(), direction);
        assert_eq!(calls, 1);
    }
    let wall = road.with_wall([2.5, 0., 0.73], [3.5, 1., 0.75]).unwrap();
    // The first stride fits both ways, but only reverse can continue.
    assert_eq!(start.try_departure(&wall, Forward, 1, |_| true).unwrap().travel(), Forward);
    let mut offers = Vec::new();
    let chosen = start
        .try_departure(&wall, Forward, 3, |s| {
            offers.push(s.travel());
            s.travel() == Forward
        })
        .unwrap();
    assert_eq!(offers, [Backward, Forward]);
    assert_eq!(chosen.travel(), Forward);
    let chosen = start.try_departure(&wall, Forward, 3, |_| true).unwrap();
    assert_eq!(chosen.travel(), Backward);
    assert!((chosen.end().center_m[2] + 0.14).abs() < 1e-6);
    // A changed street invalidates a preview. The accepted stop remains usable.
    let street = wall.with_wall([2.5, 0., -0.75], [3.5, 1., -0.73]).unwrap();
    let mut walk = chosen.into_crawl();
    for _ in 0..208 {
        walk.step(&street, true, |_| panic!("preview bypassed the fresh geometry check"));
    }
    assert!(walk.stopped().is_some());
    for direction in [Forward, Backward] {
        let mut offers = Vec::new();
        assert!(
            start
                .try_departure(&street, direction, 3, |s| {
                    offers.push(s.travel());
                    false
                })
                .is_none()
        );
        assert_eq!(offers.len(), 2);
        assert_eq!(offers[0], direction);
        assert_ne!(offers[0], offers[1]);
    }
    let enclosed = street.with_wall([2.5, 0., -0.6], [3.5, 1., 0.6]).unwrap();
    assert!(start.try_departure(&enclosed, Forward, 3, |_| panic!("occupied origin")).is_none());
}

#[test]
fn forecast_blocks_an_approaching_car_before_reserving_a_stride() {
    let start = Stance { center_m: [0., 0., 5.], yaw_rad: 0. };
    let mut vehicle = car(0.);
    assert!(start.try_stride(&vehicle, Travel::Forward, |_| true).is_some());
    vehicle.set_forward_speed(2.).unwrap();
    let before = vehicle.state();
    assert!(start.try_departure(&vehicle, Travel::Forward, 3, |_| panic!("predicted contact")).is_none());
    assert_eq!(before, vehicle.state());
    vehicle.set_forward_speed(-2.).unwrap();
    assert!(start.try_stride(&vehicle, Travel::Forward, |_| true).is_some());
    vehicle.set_forward_speed(2.).unwrap();
    assert!(Stance { center_m: [1.6, 0., 5.], ..start }.try_stride(&vehicle, Travel::Forward, |_| true).is_some());
}

#[test]
fn forecast_offsets_the_second_cycle_from_touchdown() {
    use Travel::{Backward, Forward};
    let start = Stance { center_m: [0., 0., 8.5], yaw_rad: 0. };
    let vehicle = car(0.9);
    // At 208 ticks even reverse is clear. At 400 ticks the nose
    // reaches z=8.05, inside only the reversing machine's trunk.
    let first = start.try_departure(&vehicle, Backward, 1, |_| true).unwrap();
    assert_eq!(first.travel(), Backward);
    let next = start.try_departure(&vehicle, Backward, 2, |_| true).unwrap();
    assert_eq!(next.travel(), Forward);
}
