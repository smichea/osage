// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Necessary ground-plane conditions on normal forces during a scripted rise.
use super::{Quat, Vec3, Vec3Swizzles, human, local_inertia, pressure_with_spin, spin_rate};
use bevy::math::DVec2;

#[derive(Clone, Copy)]
struct Contact {
    point: DVec2,
    part: usize,
}

// Combined, left, right. Separate extrema need not be simultaneous.
type Shares = [(f64, f64); 3];

// The unit sum and two first moments give at most three independent
// equations. A linear extremum has a representative on at most three
// contacts. Keep coincident witnesses with different limb labels.
fn shares(contacts: &[Contact], target: DVec2) -> Option<Shares> {
    let mut bounds: Shares = [(1., 0.); 3];
    let mut accept = |basis: &[(Contact, f64)]| {
        if basis.iter().any(|(_, w)| *w < -1e-10) {
            return;
        }
        let point: DVec2 = basis.iter().map(|(p, w)| p.point * *w).sum();
        if point.distance(target) > 1e-7 {
            return;
        }
        let sum = |part| basis.iter().filter(|(p, _)| p.part == part).fold(0_f64, |total, (_, w)| total + w);
        let (left, right) = (sum(5), sum(11));
        for ((lo, hi), value) in bounds.iter_mut().zip([left + right, left, right]) {
            let value = value.clamp(0., 1.);
            *lo = lo.min(value);
            *hi = hi.max(value);
        }
    };
    for (i, &a) in contacts.iter().enumerate() {
        accept(&[(a, 1.)]);
        let delta = target - a.point;
        for (j, &b) in contacts.iter().enumerate().skip(i + 1) {
            let ab = b.point - a.point;
            if ab.length_squared() == 0. {
                continue;
            }
            let t = delta.dot(ab) / ab.length_squared();
            accept(&[(a, 1. - t), (b, t)]);
            for &c in &contacts[j + 1..] {
                let ac = c.point - a.point;
                let det = ab.perp_dot(ac);
                if det.abs() < 1e-14 {
                    continue;
                }
                let u = delta.perp_dot(ac) / det;
                let v = ab.perp_dot(delta) / det;
                accept(&[(a, 1. - u - v), (b, u), (c, v)]);
            }
        }
    }
    (bounds[0].0 <= bounds[0].1).then_some(bounds)
}

// Only called for an exterior point. Every hull edge occurs among
// these pairs, including degenerate supports with just one witness.
fn outside_distance(points: &[Contact], target: DVec2) -> f64 {
    let mut best = f64::INFINITY;
    for (i, a) in points.iter().enumerate() {
        let delta = target - a.point;
        best = best.min(delta.length_squared());
        for b in &points[i + 1..] {
            let edge = b.point - a.point;
            let length = edge.length_squared();
            if length > 0. {
                let t = (delta.dot(edge) / length).clamp(0., 1.);
                best = best.min((delta - edge * t).length_squared());
            }
        }
    }
    best.sqrt()
}

#[test]
fn normal_shares_resolve_lateral_misses_and_degenerate_support() {
    let foot = |x, z| Contact { point: DVec2::new(x, z), part: 8 };
    let hand = |x, z| Contact { part: 5, ..foot(x, z) };
    let check = |points: &[Contact], target, min: f64, max: f64| {
        let (lo, hi) = shares(points, target).unwrap()[0];
        assert!((lo - min).abs() < 1e-6 && (hi - max).abs() < 1e-6);
    };
    assert!(shares(&[], DVec2::ZERO).is_none());
    let mut points = vec![foot(0., 0.)];
    check(&points, DVec2::ZERO, 0., 0.);
    assert_eq!(outside_distance(&points, DVec2::Y), 1.);
    points.push(hand(0., 0.));
    check(&points, DVec2::ZERO, 0., 1.);
    points.push(foot(0., 2.));
    check(&points, DVec2::Y, 0., 0.5);
    assert!(shares(&points, DVec2::new(0.01, 1.)).is_none());
    assert!((outside_distance(&points, DVec2::new(0.01, 1.)) - 0.01).abs() < 1e-10);
    points.push(hand(2., 0.));
    check(&points, DVec2::new(0.5, 1.), 0.25, 0.5);
    assert!(shares(&points, DVec2::new(1.01, 1.)).is_none());
    assert!((outside_distance(&points, DVec2::new(1.01, 1.)) - 0.01 / 2_f64.sqrt()).abs() < 1e-10);
    points.push(foot(2., 2.));
    check(&points, DVec2::ONE, 0., 0.5);
    let pair = [hand(0., 0.), Contact { part: 11, ..hand(2., 0.) }];
    assert_eq!(shares(&pair, DVec2::X).unwrap(), [(1., 1.), (0.5, 0.5), (0.5, 0.5)]);
    let duplicates = [hand(0., 0.), Contact { part: 11, ..hand(0., 0.) }];
    assert_eq!(shares(&duplicates, DVec2::ZERO).unwrap(), [(1., 1.), (0., 1.), (0., 1.)]);
    points.reverse();
    check(&points, DVec2::ONE, 0., 0.5);
}

pub(crate) fn check(trial: &str, frames: &[Vec<[f32; 7]>], yaw: f32) -> Vec<(usize, Shares)> {
    let rig = human::human();
    let tensors: Vec<_> = rig.iter().map(local_inertia).collect();
    let forward = Quat::from_rotation_y(yaw) * Vec3::Z;
    let project = |p: DVec2| forward.xz().as_dvec2().dot(p);
    let mut unloaded = 0;
    let mut peak = (0_f32, 0);
    let mut foot_peak = (0_f32, 0);
    let mut minimum = f32::INFINITY;
    let mut sagittal = 0;
    let mut planar = 0;
    let mut residual = 0.;
    let mut worst = (0., 0);
    let mut foot_miss = 0_f64;
    let mut hand_peak = 0_f64;
    let mut touches = 0;
    let mut required = Vec::new();
    let mut hand_load = 0_f64;
    assert_eq!(frames.len(), 120);
    for (i, window) in frames.windows(3).enumerate() {
        let frame = &window[1];
        assert_eq!(frame.len(), rig.len());
        let origin = Vec3::from_slice(&frame[0]).with_y(0.);
        let mut contacts = Vec::new();
        let mut load = 0.;
        let mut torque = Vec3::ZERO;
        let mut rate = Vec3::ZERO;
        let mut sagittal_moment = 0.;
        for (j, part) in rig.iter().enumerate() {
            let p = Vec3::from_slice(&frame[j]);
            let axis = Quat::from_slice(&frame[j][3..]) * Vec3::Y;
            for cap in [p - axis * part.half_segment, p + axis * part.half_segment] {
                if cap.y - part.radius <= 0.005 {
                    contacts.push(Contact { point: (cap - origin).xz().as_dvec2(), part: j });
                }
            }
            let before = Vec3::from_slice(&window[0][j]);
            let after = Vec3::from_slice(&window[2][j]);
            let force = part.mass * (((after - p) + (before - p)) * 3600. + Vec3::Y * 9.81);
            let arm = p - origin;
            load += force.y;
            torque += arm.cross(force);
            sagittal_moment += forward.dot(arm) * force.y - p.y * forward.dot(force);
            let rotations = [0, 1, 2].map(|k| Quat::from_slice(&window[k][j][3..]).normalize());
            rate += spin_rate(rotations, tensors[j]);
        }
        assert!(load.is_finite() && torque.is_finite() && rate.is_finite());
        minimum = minimum.min(load);
        if load > foot_peak.0 && !contacts.is_empty() && contacts.iter().all(|c| matches!(c.part, 8 | 14)) {
            foot_peak = (load, i + 2);
        }
        if load > peak.0 {
            peak = (load, i + 2);
        }
        if load <= 0. {
            unloaded += 1;
            println!(
                "nonpositive {trial} tick {} load {load:.1} N, contact parts {:?}",
                i + 2,
                contacts.iter().map(|p| p.part).collect::<Vec<_>>()
            );
            continue;
        }
        // At y=0, (x,0,z) cross F has horizontal components (-z Fy,x Fy).
        let total = torque + rate;
        let pressure = DVec2::new(total.z as f64, -total.x as f64) / load as f64;
        let x = project(pressure);
        let reference = pressure_with_spin(sagittal_moment, load, forward, rate) as f64;
        assert!((x - reference).abs() < 1e-5 * (1. + x.abs()));
        let pass = contacts.iter().any(|c| project(c.point) <= x + 1e-7)
            && contacts.iter().any(|c| project(c.point) >= x - 1e-7);
        sagittal += usize::from(pass);
        touches += usize::from(contacts.iter().any(|p| matches!(p.part, 5 | 11)));
        if let Some(bounds) = shares(&contacts, pressure) {
            assert!(pass);
            planar += 1;
            let [(lo, hi), (ll, lh), (rl, rh)] = bounds;
            hand_load = hand_load.max(lo * f64::from(load));
            if lo > 1e-6 {
                println!(
                    "hand {trial} {} {lo:.4}..{hi:.4} of {load:.1} N, left {ll:.4}..{lh:.4}, right {rl:.4}..{rh:.4}",
                    i + 2
                );
                required.push((i + 2, bounds));
            }
        } else {
            let miss = outside_distance(&contacts, pressure) * f64::from(load);
            assert!(miss.is_finite());
            residual += miss;
            if !contacts.is_empty() && contacts.iter().all(|c| matches!(c.part, 8 | 14)) {
                foot_miss = foot_miss.max(miss);
            }
            if contacts.iter().any(|c| matches!(c.part, 5 | 11)) {
                hand_peak = hand_peak.max(miss);
            }
            if miss > worst.0 {
                worst = (miss, i + 2);
            }
        }
    }
    let mean = residual / (frames.len() - 2 - unloaded) as f64;
    println!("foot residual {trial} peak {foot_miss:.3} Nm");
    println!("hand residual {trial} peak {hand_peak:.3} Nm");
    println!("residual {trial} mean {mean:.3} Nm, peak {:.3} Nm tick {}", worst.0, worst.1);
    println!(
        "pressure {trial}: unloaded {unloaded}, sagittal {sagittal}, planar {planar}, hand contact {touches}, required {}",
        required.len()
    );
    println!("foot peak {trial} tick {} load {:.1} N", foot_peak.1, foot_peak.0);
    println!("minimum {trial} {minimum:.1} N, peak tick {} load {:.1} N", peak.1, peak.0);
    assert!(unloaded == 0 && planar >= 9 && required.len() >= 5);
    // Foot peaks compare to D-431, loads to D-434 and moments to D-435.
    match trial {
        "relaxed" | "reflected" => {
            assert!(foot_miss < 0.85 * 360.20 && mean < 0.9 * 139.46);
            assert!(hand_peak < 0.65 * 548.53);
            assert!(peak.0 < 0.85 * 2855.9 && required.len() >= 6);
            assert!(planar >= 24 && worst.0 < 0.85 * 548.53);
            assert!(foot_peak.0 > 0. && foot_peak.0 < 0.7 * 3113.);
        }
        "supine" => {
            assert!(foot_miss < 0.85 * 359.75 && mean < 0.9 * 134.04);
            assert!(hand_peak < 0.65 * 682.58);
            assert!(peak.0 < 0.85 * 2883.0 && required.len() >= 8);
            assert!(planar >= 35 && worst.0 < 0.85 * 682.58);
            assert!(foot_peak.0 > 0. && foot_peak.0 < 0.7 * 2664.);
        }
        "back" => {
            println!("back peak minimum hand load {hand_load:.1} N");
            // Compare with D-443 on the supported samples and require
            // feasible load sharing throughout the change of support.
            assert!(peak.0 < 1980. && hand_load < 1550.);
            assert!(planar >= 41 && required.len() >= 14);
            assert!(foot_peak.0 > 0. && foot_peak.0 < 1328.5);
            assert!(mean < 74. && worst.0 < 315.);
            assert!(hand_peak < 0.1 && foot_miss < 290.);
            assert!((53..=54).all(|tick| required.iter().any(|(i, _)| *i == tick)));
            assert!((48..=52).all(|tick| required.iter().any(|(i, bounds)| *i == tick && bounds[0].0 < 0.90)));
        }
        _ => {}
    }
    required
}

#[path = "pivot.rs"]
mod pivot;
