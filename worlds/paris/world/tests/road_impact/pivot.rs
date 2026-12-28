// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Pressure of the displayed skeleton against the actual shoe contact patch.
use super::{Contact, DVec2, Quat, Vec3, human, local_inertia, outside_distance, shares, spin_rate};
use bevy::math::Mat3;
use serde::Deserialize;

fn hull_miss(points: Vec<DVec2>, target: DVec2) -> f64 {
    target.distance(project(points, target))
}

fn project(mut points: Vec<DVec2>, target: DVec2) -> DVec2 {
    assert!(!points.is_empty());
    points.sort_by(|p, q| p.x.total_cmp(&q.x).then(p.y.total_cmp(&q.y)));
    points.dedup();
    if points.len() == 1 {
        return points[0];
    }
    let mut hull: Vec<DVec2> = Vec::new();
    for _ in 0..2 {
        let start = hull.len();
        for &p in &points {
            while hull.len() >= start + 2 {
                let b = hull[hull.len() - 1];
                let a = hull[hull.len() - 2];
                if (b - a).perp_dot(p - b) > 0. {
                    break;
                }
                hull.pop();
            }
            hull.push(p);
        }
        hull.pop();
        points.reverse();
    }
    let mut inside = hull.len() >= 3;
    let mut best = hull[0];
    for (i, &p) in hull.iter().enumerate() {
        let e = hull[(i + 1) % hull.len()] - p;
        let delta = target - p;
        inside &= e.perp_dot(delta) >= 0.;
        let t = (e.dot(delta) / e.length_squared()).clamp(0., 1.);
        let candidate = p + e * t;
        if candidate.distance_squared(target) < best.distance_squared(target) {
            best = candidate;
        }
    }
    if inside { target } else { best }
}

#[test]
fn polygon_distance_agrees_with_normal_shares() {
    let points = [DVec2::ZERO, DVec2::ZERO, DVec2::X, 2. * DVec2::X, DVec2::Y, DVec2::ONE, 2. * DVec2::Y];
    for n in 1..=points.len() {
        let contacts: Vec<_> = points[..n].iter().map(|&point| Contact { point, part: 8 }).collect();
        for x in -2..=10 {
            for z in -2..=10 {
                let p = DVec2::new(x as f64, z as f64) / 4.;
                let expected = if shares(&contacts, p).is_some() { 0. } else { outside_distance(&contacts, p) };
                assert!((hull_miss(points[..n].to_vec(), p) - expected).abs() < 1e-10);
            }
        }
    }
}

#[derive(Deserialize)]
struct Trial {
    direct: bool,
    look: u8,
    sign: i8,
    shifted: bool,
    samples: Vec<Sample>,
    posture: [f64; 9],
}

#[derive(Clone, Deserialize)]
struct Sample {
    parts: [[f32; 7]; 15],
    raw: [[f32; 7]; 15],
    spine: [f32; 3],
    feet: Vec<[f64; 2]>,
    side: [f64; 2],
}

#[test]
#[ignore = "requires OSAGE_PIVOT_RIG from check-recovery-pivot.mjs"]
fn rendered_pivot_pressure() {
    if let Some(path) = std::env::var_os("OSAGE_PIVOT_CALIBRATION") {
        fit_pivot_curves(path);
    }
    let path = std::env::var_os("OSAGE_PIVOT_RIG").expect("export the browser pivot first");
    let trials: Vec<Trial> = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let rig = human::human();
    let tensors: Vec<_> = rig.iter().map(local_inertia).collect();
    let mut seen = std::collections::BTreeSet::new();
    if let Some(path) = std::env::var_os("OSAGE_PIVOT_DENSE") {
        let dense: Vec<Trial> = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
        assert_eq!(dense.len(), trials.len());
        let mut stats = [(0usize, 0usize, 0_f64, 0_f64); 2];
        let mut head = 0_f32;
        let mut hand = 0_f32;
        let mut pelvis_accel = 0_f32;
        let mut low = f32::INFINITY;
        let mut high = f32::NEG_INFINITY;
        for (t, base) in dense.iter().zip(&trials) {
            assert_eq!((t.look, t.sign, t.shifted, t.direct), (base.look, base.sign, base.shifted, base.direct));
            assert_eq!(t.samples.len(), 33);
            for pair in t.samples.windows(2) {
                let step = |i: usize| Vec3::from_slice(&pair[0].parts[i]).distance(Vec3::from_slice(&pair[1].parts[i]));
                head = head.max(step(2));
                hand = hand.max(step(5)).max(step(11));
            }
            for (i, w) in t.samples.windows(3).enumerate() {
                let [a, b, c] = [0, 1, 2].map(|j| w[j].parts[0][1]);
                pelvis_accel = pelvis_accel.max(((a - b) + (c - b)).abs() * 3600.);
                let (load, m) = wrench(w, &rig, &tensors, 60.);
                low = low.min(load);
                high = high.max(load);
                if load <= 0. {
                    continue;
                }
                let target = DVec2::new(m.z as f64, -m.x as f64) / load as f64;
                let miss = hull_miss(w[1].feet.iter().copied().map(DVec2::from_array).collect(), target);
                let r = &mut stats[i % 2];
                r.0 += 1;
                r.1 += usize::from(miss < 1e-7);
                r.2 += miss;
                r.3 = r.3.max(miss);
            }
        }
        println!("60 Hz load {low:.1}..{high:.1}, head {:.2} hand {:.2} mm", 1000. * head, 1000. * hand);
        for (label, (n, passes, total, peak)) in ["midpoints", "knots"].into_iter().zip(stats) {
            println!(
                "60 Hz {label} loaded {n} passes {passes} mean {:.2} peak {:.2} mm",
                1000. * total / n as f64,
                1000. * peak
            );
        }
        println!("60 Hz peak vertical pelvis acceleration {pelvis_accel:.2} m/s²");
        assert!(pelvis_accel < 1. && low > 450. && high < 1800.);
        assert!(head < 0.028 && hand < 0.040);
        let [(odd, mid_pass, mid_sum, mid_peak), (even, knot_pass, knot_sum, knot_peak)] = stats;
        assert_eq!((odd, even), (768, 720));
        assert!(mid_pass >= 540 && mid_sum / 768. < 0.007 && mid_peak < 0.17);
        assert!(knot_pass >= 540 && knot_sum / 720. < 0.007 && knot_peak < 0.12);
    }
    let mut loaded = 0;
    let mut planar = 0;
    let mut lateral = 0;
    let mut residual = 0.;
    let mut peak = 0_f64;
    let mut min_load = f32::INFINITY;
    let mut max_load = 0_f32;
    let mut baseline = 0.;
    let mut head = 0_f32;
    let mut hand = 0_f32;
    let mut least_passes = 15;
    let mut original = (0usize, 0., 0_f64);
    let mut held = (0usize, 0., 0_f64);
    for trial in trials {
        assert!(matches!(trial.sign, -1 | 1) && matches!(trial.look, 0 | 1 | 3 | 5 | 6 | 8));
        assert!(seen.insert((trial.direct, trial.look, trial.sign, trial.shifted)));
        assert_eq!(trial.samples.len(), 17);
        let mut raw = trial.samples.clone();
        for sample in &mut raw {
            sample.parts = sample.raw;
        }
        for pair in trial.samples.windows(2) {
            let step = |i: usize| Vec3::from_slice(&pair[0].parts[i]).distance(Vec3::from_slice(&pair[1].parts[i]));
            head = head.max(step(2));
            hand = hand.max(step(5)).max(step(11));
        }
        let mut errors = Vec::new();
        let mut reference = 0.;
        for (window, control) in trial.samples.windows(3).zip(raw.windows(3)) {
            let middle = &window[1];
            let (load, moment) = wrench(window, &rig, &tensors, 30.);
            min_load = min_load.min(load);
            max_load = max_load.max(load);
            if load <= 0. {
                continue;
            }
            loaded += 1;
            let target = DVec2::new(moment.z as f64, -moment.x as f64) / load as f64;
            let feet: Vec<_> = middle.feet.iter().copied().map(DVec2::from_array).collect();
            let side = DVec2::from_array(middle.side);
            let across = target.dot(side);
            lateral +=
                usize::from(feet.iter().any(|p| p.dot(side) <= across) && feet.iter().any(|p| p.dot(side) >= across));
            let (normal, torque) = wrench(control, &rig, &tensors, 30.);
            assert!(normal > 0.);
            let old = DVec2::new(torque.z as f64, -torque.x as f64) / normal as f64;
            reference += hull_miss(feet.clone(), old);
            let miss = hull_miss(feet, target);
            planar += usize::from(miss < 1e-7);
            if matches!(trial.look, 0 | 6) {
                original.0 += usize::from(miss < 1e-7);
                original.1 += miss;
                original.2 = original.2.max(miss);
            }
            if !matches!(trial.look, 0 | 5) {
                held.0 += usize::from(miss < 1e-7);
                held.1 += miss;
                held.2 = held.2.max(miss);
            }
            errors.push(miss);
            residual += miss;
            peak = peak.max(miss);
        }
        baseline += reference;
        assert_eq!(errors.len(), 15);
        assert!(errors.iter().sum::<f64>() < reference * 0.5);
        let passes = errors.iter().filter(|e| **e < 1e-7).count();
        least_passes = least_passes.min(passes);
        if !trial.direct && !trial.shifted {
            println!(
                "look {} sign {} mean {:.1} peak {:.1} planar {}",
                trial.look,
                trial.sign,
                1000. * errors.iter().sum::<f64>() / errors.len() as f64,
                1000. * errors.iter().copied().fold(0., f64::max),
                passes
            );
        }
    }
    assert_eq!(seen.len(), 48);
    println!("unseen starts {}/480 mean {:.2} peak {:.2} mm", held.0, 1000. * held.1 / 480., 1000. * held.2);
    println!("original {}/240 mean {:.2} peak {:.2} mm", original.0, 1000. * original.1 / 240., 1000. * original.2);
    println!(
        "pivot loaded {loaded}/720 load {min_load:.1}..{max_load:.1} N lateral {lateral} planar {planar} mean {:.2} peak {:.2} mm",
        1000. * residual / loaded as f64,
        1000. * peak
    );
    println!(
        "control mean {:.2} mm, peak head {:.2} mm, hand {:.2} mm",
        1000. * baseline / 720.,
        head * 1000.,
        hand * 1000.
    );
    assert_eq!(loaded, 720);
    assert!(least_passes >= 9);
    assert!(head < 0.05 && hand < 0.08);
    assert!(original.0 >= 220 && original.1 / 240. < 0.002);
    assert!(held.0 >= 405 && held.1 / 480. < 0.0025);
    assert!(lateral >= 690 && planar >= 645 && residual / 720. < 0.002 && peak < 0.035);
}

fn wrench(window: &[Sample], rig: &[osage_dynamics::Part], tensors: &[Mat3], hz: f32) -> (f32, Vec3) {
    let mut load = 0.;
    let mut moment = Vec3::ZERO;
    for (j, part) in rig.iter().enumerate() {
        let [before, p, after] = [0, 1, 2].map(|i| Vec3::from_slice(&window[i].parts[j]));
        let force = part.mass * (((after - p) + (before - p)) * (hz * hz) + Vec3::Y * 9.81);
        load += force.y;
        let rotations = [0, 1, 2].map(|i| Quat::from_slice(&window[i].parts[j][3..]).normalize());
        // Both angular velocity and its derivative scale with Hz.
        moment += p.cross(force) + (hz / 60.).powi(2) * spin_rate(rotations, tensors[j]);
    }
    assert!(moment.is_finite() && load.is_finite());
    (load, moment)
}

// Fifteen free angular samples per axis. The first pose of four steps
// stays fixed, so the corrections join the idle pose at zero turn.
fn fit<const N: usize>(samples: &[Sample], rig: &[osage_dynamics::Part], tensors: &[Mat3]) -> [f64; N] {
    // At 60 Hz only odd poses move. Even poses retain the 30 Hz fit.
    let dense = N == 32;
    assert_eq!((N, samples.len()), if dense { (32, 33) } else { (30, 17) });
    let evaluate = |angles: [f64; N]| {
        let mut poses = samples.to_vec();
        for (i, s) in poses.iter_mut().enumerate() {
            if (dense && i % 2 == 0) || (!dense && i % 16 == 0) {
                continue;
            }
            let n = if dense { i - 1 } else { 2 * (i - 1) };
            let x = Vec3::new(s.side[0] as f32, 0., s.side[1] as f32);
            let q = Quat::from_scaled_axis(x * angles[n] as f32 + x.cross(Vec3::Y) * angles[n + 1] as f32);
            let origin = Vec3::from_array(s.spine);
            for j in [1, 2, 3, 4, 5, 9, 10, 11] {
                let part = &mut s.parts[j];
                let p = origin + q * (Vec3::from_slice(part) - origin);
                let r = q * Quat::from_slice(&part[3..]);
                part[..3].copy_from_slice(&p.to_array());
                part[3..].copy_from_slice(&r.to_array());
            }
        }
        poses
            .windows(3)
            .map(|w| {
                let (load, m) = wrench(w, rig, tensors, if dense { 60. } else { 30. });
                (load as f64, DVec2::new(m.z as f64, -m.x as f64))
            })
            .collect::<Vec<_>>()
    };
    let feet: Vec<_> = samples[1..samples.len() - 1]
        .iter()
        .map(|s| s.feet.iter().copied().map(DVec2::from_array).collect::<Vec<_>>())
        .collect();
    let centres: Vec<_> =
        feet.iter().map(|points| points.iter().copied().sum::<DVec2>() / points.len() as f64).collect();
    let mut angles = [0.; N];
    for pass in 0..16 {
        let mut goals = centres.clone();
        // Warm start on the mean sole point. Then let a wide double
        // support absorb some of the angular correction from a narrower
        // neighbour. Freeze each target for the entire linearization.
        if pass >= 4 {
            for (i, (load, moment)) in evaluate(angles).into_iter().enumerate() {
                if load > 0. {
                    let inset = feet[i].iter().map(|p| centres[i].lerp(*p, 0.35)).collect();
                    goals[i] = project(inset, moment / load);
                }
            }
        }
        let residual = |angles| {
            evaluate(angles)
                .into_iter()
                .zip(&goals)
                .flat_map(|((load, moment), goal)| ((moment - *goal * load) / 735.).to_array())
                .collect::<Vec<_>>()
        };
        let mut error = residual(angles);
        let columns: Vec<Vec<_>> = (0..N)
            .map(|i| {
                let mut perturbed = angles;
                perturbed[i] += 0.001;
                residual(perturbed).iter().zip(&error).map(|(x, y)| (x - y) * 1000.).collect()
            })
            .collect();
        let sweeps = if dense {
            32
        } else if pass < 4 {
            5000
        } else {
            1200
        };
        for _ in 0..sweeps {
            for (i, c) in columns.iter().enumerate() {
                let slope = c.iter().zip(&error).map(|(x, y)| x * y).sum::<f64>() + 0.005 * angles[i];
                let scale = 0.005 + c.iter().map(|x| x * x).sum::<f64>();
                let bound = if dense { 0.32 } else { 0.30 };
                let next = (angles[i] - slope / scale).clamp(-bound, bound);
                for (e, v) in error.iter_mut().zip(c) {
                    *e += v * (next - angles[i]);
                }
                angles[i] = next;
            }
        }
    }
    angles.map(|x| (x * 1e6).round() / 1e6)
}

fn fit_pivot_curves(path: std::ffi::OsString) {
    let trials: Vec<Trial> = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let rig = human::human();
    let tensors: Vec<_> = rig.iter().map(local_inertia).collect();
    let dense = trials.first().unwrap().samples.len() == 33;
    let mut seen = std::collections::BTreeSet::new();
    for trial in trials {
        assert!(!trial.shifted && !trial.direct);
        assert!(matches!(trial.sign, -1 | 1));
        assert!(
            [0, 33, 56, 45, 5, 28, 22, 113].contains(&trial.look) || dense && [87, 47, 70, 64].contains(&trial.look)
        );
        assert!(seen.insert((trial.look, trial.sign)));
        let mut raw = trial.samples;
        if dense {
            for sample in raw.iter_mut().skip(1).step_by(2) {
                sample.parts = sample.raw;
            }
            if trial.sign < 0 && matches!(trial.look, 87 | 47 | 70 | 64) {
                println!("posture {} {:?}", trial.look, trial.posture.map(|v| (v * 1e6).round() / 1e6));
            }
            println!("mid {} {} {:?}", trial.look, trial.sign, fit::<32>(&raw, &rig, &tensors));
            continue;
        }
        assert_eq!(raw.len(), 17);
        for sample in &mut raw {
            sample.parts = sample.raw;
        }
        println!("fit {} {} {:?}", trial.look, trial.sign, fit::<30>(&raw, &rig, &tensors));
        if trial.sign < 0 {
            println!("posture {} {:?}", trial.look, trial.posture.map(|v| (v * 1e6).round() / 1e6));
        }
    }
    assert_eq!(seen.len(), if dense { 24 } else { 16 });
}
