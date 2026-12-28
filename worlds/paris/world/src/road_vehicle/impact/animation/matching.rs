// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Compare settled physical poses with the early phases of a one-shot rise.
use super::super::recovery::NAMES;
use super::{BodyTransform, HumanMotion, Quat, STEP_SECONDS, Vec3};

#[derive(Debug, Clone, Copy)]
pub struct Entry {
    pub seconds: f32,
    pub yaw_rad: f32,
    pub rms_m: f32,
    pub mirrored: bool,
}

struct Pose {
    points: [Vec3; 30],
    facing_y: f32,
    upright: f32,
}

impl HumanMotion {
    fn features(&self, frame: &[BodyTransform]) -> Result<Pose, String> {
        if frame.len() != NAMES.len() || !self.rig.iter().map(|p| p.name.as_str()).eq(NAMES) {
            return Err("expected the city human profile".into());
        }
        let mut points = [Vec3::ZERO; 30];
        let root = Vec3::from_array(frame[0].center_m);
        for ((pair, part), body) in points.as_chunks_mut::<2>().0.iter_mut().zip(&self.rig).zip(frame) {
            let q = Quat::from_array(body.rotation_xyzw);
            let centre = Vec3::from_array(body.center_m) - root;
            let axis = q * Vec3::Y * part.half_segment;
            if !q.is_normalized() || !centre.is_finite() || !axis.is_finite() {
                return Err("invalid segment pose".into());
            }
            pair.copy_from_slice(&[centre - axis, centre + axis]);
        }
        let torso = Quat::from_array(frame[1].rotation_xyzw) * self.rig[1].rotation.inverse();
        Ok(Pose { points, facing_y: (torso * Vec3::Z).y, upright: (torso * Vec3::Y).y })
    }

    /// Cache grounded candidates once per asset. Leave at least half a second to stand.
    pub fn recovery_entries(&self) -> Result<RecoveryEntries<'_>, String> {
        Ok(RecoveryEntries { motion: self, phases: self.entry_phases()? })
    }

    fn entry_phases(&self) -> Result<Vec<(f32, Pose)>, String> {
        let sample = |t| self.features(&self.project(&self.sample_once(t)?, 0.)?);
        if !(0.5..=8.).contains(&self.duration) || sample(self.duration)?.upright < 0.85 {
            return Err("expected a short motion ending upright".into());
        }
        let mut phases = Vec::new();
        for tick in 0..=(((self.duration - 0.5) / STEP_SECONDS).floor() as usize) {
            let seconds = tick as f32 * STEP_SECONDS;
            let pose = sample(seconds)?;
            if pose.facing_y.abs() >= 0.5 {
                phases.push((seconds, pose));
            }
        }
        if phases.is_empty() {
            return Err("no lying entry".into());
        }
        Ok(phases)
    }
}

pub struct RecoveryEntries<'a> {
    motion: &'a HumanMotion,
    phases: Vec<(f32, Pose)>,
}

impl RecoveryEntries<'_> {
    /// Minimise squared endpoint error over yaw for each same-side candidate.
    pub fn closest(&self, settled: &[BodyTransform]) -> Result<Option<Entry>, String> {
        Ok(fits(&self.phases, self.motion.features(settled)?)
            .into_iter()
            .flatten()
            .filter(|entry| entry.rms_m <= MAX_RMS_M)
            .min_by(|a, b| a.rms_m.total_cmp(&b.rms_m)))
    }
}

// Reflect the query instead of caching a second copy of every phase.
// Reflection reverses yaw, so negate the fitted yaw on the way back.
fn fits(phases: &[(f32, Pose)], mut query: Pose) -> [Option<Entry>; 2] {
    let original = fit(phases, &query);
    let (left, right) = query.points[6..].split_at_mut(12);
    left.swap_with_slice(right);
    for point in &mut query.points {
        point.x = -point.x;
    }
    let reflected = fit(phases, &query).map(|entry| Entry { yaw_rad: -entry.yaw_rad, mirrored: true, ..entry });
    [original, reflected]
}

fn fit(phases: &[(f32, Pose)], query: &Pose) -> Option<Entry> {
    let mut best = None;
    for (seconds, pose) in phases {
        if query.facing_y.signum() != pose.facing_y.signum() || query.facing_y.abs() < 0.5 {
            continue;
        }
        let (mut cos, mut sin) = (0., 0.);
        for (p, q) in pose.points.iter().zip(&query.points) {
            cos += p.x * q.x + p.z * q.z;
            sin += p.z * q.x - p.x * q.z;
        }
        let yaw_rad = sin.atan2(cos);
        let turn = Quat::from_rotation_y(yaw_rad);
        let sum = pose.points.iter().zip(&query.points).map(|(&p, &q)| (turn * p).distance_squared(q)).sum::<f32>();
        let rms_m = (sum / pose.points.len() as f32).sqrt();
        if best.is_none_or(|old: Entry| rms_m < old.rms_m) {
            best = Some(Entry { seconds: *seconds, yaw_rad, rms_m, mirrored: false });
        }
    }
    best
}

use super::super::{RoadImpact, recovery::RISE};
use crate::walk::Walk;
use bevy::math::{Vec2, Vec3Swizzles};
use osage_dynamics::Part;
use std::sync::Arc;

pub(in crate::road_vehicle::impact) const MAX_RMS_M: f32 = 0.28;

pub(in crate::road_vehicle::impact) fn ranked(tracks: &[RiseMotion], start: &[BodyTransform]) -> Vec<(usize, Entry)> {
    let mut candidates = Vec::new();
    for (index, track) in tracks.iter().enumerate() {
        let Ok(query) = track.motion.features(start) else { continue };
        for entry in fits(&track.phases, query).into_iter().flatten() {
            candidates.push((index, entry));
        }
    }
    candidates.sort_by(|a, b| a.1.rms_m.total_cmp(&b.1.rms_m));
    candidates
}

pub(in crate::road_vehicle::impact) struct RiseMotion {
    motion: HumanMotion,
    phases: Vec<(f32, Pose)>,
}

impl HumanMotion {
    /// Share one prepared recovery clip across subsequent patrol impacts.
    pub fn set_recovery(&mut self, model: &[u8], library: &[u8], name: &str) -> Result<(), String> {
        self.set_recoveries(model, &[(library, name)])
    }

    /// Replace the shared library atomically. Empty input disables authored recovery.
    pub fn set_recoveries(&mut self, model: &[u8], clips: &[(&[u8], &str)]) -> Result<(), String> {
        self.recovery = RiseMotion::load_all(model, clips, &self.rig)?;
        Ok(())
    }
}

impl RoadImpact {
    /// Attach the same optional motion to an already simulated drop.
    pub fn set_recovery(&mut self, model: &[u8], library: &[u8], name: &str) -> Result<(), String> {
        self.set_recoveries(model, &[(library, name)])
    }

    /// Replace the shared library atomically. Empty input disables authored recovery.
    pub fn set_recoveries(&mut self, model: &[u8], clips: &[(&[u8], &str)]) -> Result<(), String> {
        self.recovery = RiseMotion::load_all(model, clips, &self.rig)?;
        Ok(())
    }
}

impl RiseMotion {
    fn load_all(model: &[u8], clips: &[(&[u8], &str)], rig: &[Part]) -> Result<Arc<[Self]>, String> {
        let mut tracks = Vec::with_capacity(clips.len());
        for &(library, name) in clips {
            let motion = HumanMotion::load(model, library, name, rig)?;
            let phases = motion.entry_phases()?;
            tracks.push(Self { motion, phases });
        }
        Ok(tracks.into())
    }

    pub(in crate::road_vehicle::impact) fn path(
        &self,
        entry: Entry,
        start: &[BodyTransform],
        bridge: Option<(&[Vec<BodyTransform>], usize)>,
        walk: &Walk,
    ) -> Option<(Vec3, f32, Vec<Vec<BodyTransform>>)> {
        let m = &self.motion;
        let root = Vec3::from_array(start[0].center_m);
        let ground = walk.ground(root.xz())?;
        let sample = |t| {
            let yaw = if entry.mirrored { -entry.yaw_rad } else { entry.yaw_rad };
            let mut bodies = m.project(&m.sample_once(t).ok()?, yaw).ok()?;
            if entry.mirrored {
                let (left, right) = bodies[3..].split_at_mut(6);
                left.swap_with_slice(right);
                for body in &mut bodies {
                    body.center_m[0] *= -1.;
                    // Conjugating by the X reflection negates the axial Y and Z components.
                    body.rotation_xyzw[1] *= -1.;
                    body.rotation_xyzw[2] *= -1.;
                }
            }
            Some(bodies)
        };
        let origin = Vec3::from_array(sample(entry.seconds)?[0].center_m);
        let delta =
            |pose: &[BodyTransform], i: usize| Quat::from_array(pose[i].rotation_xyzw) * m.rig[i].rotation.inverse();
        let local = |pose: &[BodyTransform], i: usize| {
            let q = delta(pose, i);
            m.rig[i].parent.map_or(q, |j| delta(pose, j).inverse() * q)
        };
        let mut frames = bridge.map_or_else(|| vec![start.to_vec()], |(path, at)| path[..=at].to_vec());
        let at = frames.len() - 1;
        // The procedural tuck is already in motion. Give it longer to
        // yield to the clip, then catch up before the standing key.
        let (fade, correction_limit) = if bridge.is_some() { (42., 0.015) } else { (24., 0.01) };
        let mut shift = Vec2::ZERO;
        for tick in 1..=RISE - at {
            let t = tick as f32 / (RISE - at) as f32;
            let t = if bridge.is_some() { t - 0.5 * t * (1. - t) } else { t };
            let outgoing = bridge.map_or(start, |(path, _)| &path[at + tick]);
            let source = sample(entry.seconds + (m.duration - entry.seconds) * t)?;
            let u = (tick as f32 / fade).min(1.);
            let weight = u * u * (3. - 2. * u);
            let mut change = [Quat::IDENTITY; 15];
            let mut centres = [Vec3::ZERO; 15];
            let mut lowest = f32::INFINITY;
            for (i, p) in m.rig.iter().enumerate() {
                let q = local(outgoing, i).slerp(local(&source, i), weight).normalize();
                change[i] = q;
                if let Some(j) = p.parent {
                    change[i] = change[j] * q;
                    centres[i] =
                        centres[j] + change[j] * (p.anchor - m.rig[j].center) - change[i] * (p.anchor - p.center);
                }
                if !matches!(i, 3..=5 | 9..=11) {
                    let axis = change[i] * p.rotation * Vec3::Y;
                    lowest = lowest.min(centres[i].y - axis.y.abs() * p.half_segment - p.radius);
                }
            }
            let floor = lowest;
            for arm in [3, 9] {
                lowest = lowest.min(clear_arm(&m.rig, arm, &mut centres, &mut change, floor)?);
            }
            if floor - lowest > 0.005 {
                return None;
            }
            let offset = Vec3::from_array(source[0].center_m) - origin;
            let mut position = root + offset * weight;
            if bridge.is_some() {
                position += (Vec3::from_array(outgoing[0].center_m) - root) * (1. - weight);
            }
            position.y = ground - lowest;
            let previous = frames.last()?;
            // The common translation minimising squared horizontal movement
            // on a double plant is the mean of the two single-foot shifts.
            let mut correction = Vec2::ZERO;
            let mut contacts = 0;
            for i in [8, 14] {
                let foot = &m.rig[i];
                let grounded =
                    |p: Vec3, q: Quat| p.y - ground - foot.radius - (q * Vec3::Y).y.abs() * foot.half_segment <= 0.005;
                let before = Vec3::from_array(previous[i].center_m);
                let next = position + centres[i];
                if grounded(before, Quat::from_array(previous[i].rotation_xyzw))
                    && grounded(next, change[i] * foot.rotation)
                {
                    correction += before.xz() - next.xz() - shift;
                    contacts += 1;
                }
            }
            if contacts > 0 {
                shift += (correction / contacts as f32).clamp_length_max(correction_limit);
            }
            position += Vec3::new(shift.x, 0., shift.y);
            if !position.is_finite() || position.distance(previous[0].center_m.into()) >= 0.05 {
                return None;
            }
            let mut frame = Vec::with_capacity(15);
            for (i, p) in m.rig.iter().enumerate() {
                let centre = position + centres[i];
                if centre.distance(previous[i].center_m.into()) >= 0.10 {
                    return None;
                }
                frame.push(BodyTransform {
                    center_m: centre.to_array(),
                    rotation_xyzw: (change[i] * p.rotation).to_array(),
                });
            }
            frames.push(frame);
        }
        soften_transfer(&m.rig, &mut frames[at..], ground);
        let last = frames.last()?;
        let mut feet = (Vec3::from_array(last[8].center_m) + Vec3::from_array(last[14].center_m)) * 0.5;
        feet.y = walk.ground(feet.xz())?;
        if (feet.y - ground).abs() > 0.001 {
            return None;
        }
        let forward = delta(last, 1) * Vec3::Z;
        Some((feet, forward.x.atan2(forward.z), frames))
    }
}

// A clipped elbow must not lever the entire body off the road. Turn the
// chain about its shoulder, preserving wrist and elbow angles. Weight the
// swing axis by penetration to avoid jumps when the deepest cap changes.
fn clear_arm(rig: &[Part], arm: usize, centres: &mut [Vec3; 15], change: &mut [Quat; 15], floor: f32) -> Option<f32> {
    let shoulder = centres[arm] + change[arm] * (rig[arm].anchor - rig[arm].center);
    for pass in 0..=5 {
        let mut lowest = f32::INFINITY;
        let mut deepest = Vec3::ZERO;
        let mut sum = Vec3::ZERO;
        for i in arm..arm + 3 {
            let axis = change[i] * rig[i].rotation * Vec3::Y * rig[i].half_segment;
            for tip in [centres[i] - axis, centres[i] + axis] {
                let height = tip.y - rig[i].radius;
                let v = tip - shoulder;
                sum += v * (floor - height).max(0.);
                if height < lowest {
                    lowest = height;
                    deepest = v;
                }
            }
        }
        let depth = floor - lowest;
        if depth <= 1e-5 || pass == 5 {
            return Some(lowest);
        }
        let axis = sum.cross(Vec3::Y).try_normalize()?;
        let length = deepest.length();
        let angle = ((deepest.y + depth) / length).min(1.).asin() - (deepest.y / length).clamp(-1., 1.).asin();
        let rotation = Quat::from_axis_angle(axis, angle);
        for i in arm..arm + 3 {
            centres[i] = shoulder + rotation * (centres[i] - shoulder);
            change[i] = rotation * change[i];
        }
    }
    None
}

// Grounding independently sampled poses can cause abrupt changes in
// velocity. Limit vertical acceleration and steer the pressure point
// towards the planted hands and feet, preserving both ends of the sequence.
fn soften_transfer(rig: &[Part], frames: &mut [Vec<BodyTransform>], ground: f32) {
    extend_stance(rig, frames, ground);
    let mass: f64 = rig.iter().map(|p| f64::from(p.mass)).sum();
    let height = |frame: &[BodyTransform]| {
        rig.iter().zip(frame).map(|(p, b)| f64::from(p.mass) * f64::from(b.center_m[1] - ground)).sum::<f64>() / mass
    };
    let mut heights: Vec<_> = frames.iter().map(|f| height(f)).collect();
    let initial = heights.clone();
    // Keep an unmodified reference only for the few frames we edit.
    let mut originals = vec![None; frames.len()];
    let allowance = 0.5 * 8. * f64::from(STEP_SECONDS).powi(2);
    for _ in 0..6 {
        let mut changed = false;
        for i in 1..frames.len() - 1 {
            let midpoint = (heights[i - 1] + heights[i + 1]) * 0.5;
            let target = heights[i].clamp(midpoint - allowance, midpoint + allowance);
            let excess = heights[i] - target;
            let step = balance_step(rig, &frames[i - 1..=i + 1], ground);
            let dt2 = f64::from(STEP_SECONDS).powi(2);
            // Limit the first push to 21 m/s². Allow only 0.4 m/s²
            // extra at neighbouring samples to spread the impulse.
            let original = (initial[i - 1] + initial[i + 1] - 2. * initial[i]) / dt2;
            let limit_up = (original + 0.4).min(21.);
            let lift = midpoint - 0.5 * limit_up * dt2 - initial[i];
            if lift < 0.00001 && excess.abs() < 0.00001 && step.length_squared() < 1e-10 {
                continue;
            }
            let base = originals[i].as_ref().unwrap_or(&frames[i]);
            let drop = base[0].center_m[1] - frames[i][0].center_m[1] + excess as f32;
            if !(-0.006..=0.004).contains(&drop) {
                continue;
            }
            let previous = Vec3::from_array(frames[i][0].center_m) - Vec3::from_array(base[0].center_m);
            // Limit the first shift after forearm release. A larger step
            // transfers the missed moment to the last fixed sample.
            let limit = if [4, 10].into_iter().any(|j| gap_to_ground(&rig[j], &frames[i - 1][j], ground) <= 0.005) {
                0.0016
            } else {
                0.012
            };
            let shift = (previous.xz() + step).clamp_length_max(limit);
            // If the horizontal step exceeds leg reach, still try the
            // vertical adjustment at the previously accepted position.
            let fit = |xz: Vec2, tolerance: f64| {
                let frame = bend_support(rig, base, ground, Vec3::new(xz.x, -drop, xz.y))?;
                let next = height(&frame);
                ((next - target).abs() < tolerance
                    && safe_step(&frame, &frames[i - 1])
                    && safe_step(&frame, &frames[i + 1]))
                .then_some((frame, next))
            };
            // A lateral hinge adjustment can change mass height slightly.
            let mut candidate = fit(shift, excess.abs().max(0.0002));
            if candidate.is_none() && excess.abs() >= 0.00001 && shift != previous.xz() {
                candidate = fit(previous.xz(), excess.abs());
            }
            if candidate.is_none()
                && lift > 0.00001
                && let Some(frame) =
                    lift_free_leg(rig, base, &frames[(i + 3).min(frames.len() - 1)], ground, (mass * lift) as f32)
            {
                let next = height(&frame);
                if next > heights[i] + 0.000001
                    && safe_step(&frame, &frames[i - 1])
                    && safe_step(&frame, &frames[i + 1])
                {
                    candidate = Some((frame, next));
                }
            }
            if let Some((frame, next)) = candidate {
                heights[i] = next;
                originals[i].get_or_insert(std::mem::replace(&mut frames[i], frame));
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
}

// Use orbital moments for the fit. The independent replay also includes
// segment spin. Handle one cap, a segment or a support triangle.
fn balance_step(rig: &[Part], window: &[Vec<BodyTransform>], ground: f32) -> Vec2 {
    let origin = Vec3::from_array(window[1][0].center_m).with_y(ground);
    let mut support = [Vec2::ZERO; 3];
    let mut count = 0;
    for i in [8, 14, 5, 11] {
        let end = window[1][i];
        let axis = Quat::from_array(end.rotation_xyzw) * Vec3::Y * rig[i].half_segment;
        let centre = Vec3::from_array(end.center_m) - origin;
        for cap in [centre - axis, centre + axis] {
            if cap.y - rig[i].radius <= 0.005 {
                if count == support.len() {
                    return Vec2::ZERO;
                }
                support[count] = cap.xz();
                count += 1;
            }
        }
    }
    if count == 0 {
        return Vec2::ZERO;
    }
    let mut load = 0.;
    let mut moment = Vec2::ZERO;
    let mut weighted_height = 0.;
    let inv_dt2 = 1. / STEP_SECONDS.powi(2);
    for (j, p) in rig.iter().enumerate() {
        let pos = |k: usize| Vec3::from_array(window[k][j].center_m);
        let current = pos(1);
        let arm = current - origin;
        let force = p.mass * (((pos(0) - current) + (pos(2) - current)) * inv_dt2 + Vec3::Y * 9.81);
        load += force.y;
        moment += arm.xz() * force.y - arm.y * force.xz();
        weighted_height += arm.y * p.mass;
    }
    if load <= 0. {
        return Vec2::ZERO;
    }
    let pressure = moment / load;
    let [a, b, c] = support;
    let closest = |start: Vec2, end: Vec2| {
        let edge = end - start;
        if edge.length_squared() <= 1e-10 {
            return start;
        }
        start + edge * ((pressure - start).dot(edge) / edge.length_squared()).clamp(0., 1.)
    };
    let target = match count {
        1 => a,
        2 => closest(a, b),
        _ => {
            let edges = [(a, b), (b, c), (c, a)];
            let side = edges.map(|(u, v)| (v - u).perp_dot(pressure - u));
            if side.iter().all(|&d| d > 0.) || side.iter().all(|&d| d < 0.) {
                return Vec2::ZERO;
            }
            edges
                .map(|(u, v)| closest(u, v))
                .into_iter()
                .min_by(|u, v| pressure.distance_squared(*u).total_cmp(&pressure.distance_squared(*v)))
                .unwrap()
        }
    };
    // Shifting the middle sample by d reduces horizontal acceleration
    // by 2 d / dt² and moves the normal reaction lever by d.
    0.85 * (target * load - moment) / (load + 2. * weighted_height * inv_dt2)
}

fn gap_to_ground(p: &Part, b: &BodyTransform, ground: f32) -> f32 {
    let axis = Quat::from_array(b.rotation_xyzw) * Vec3::Y;
    b.center_m[1] - ground - p.radius - p.half_segment * axis.y.abs()
}

// Look 50 ms ahead to avoid lifting the foot approaching touchdown. A small rotation around the
// hip lifts its mass without moving any of the contact witnesses.
fn lift_free_leg(
    rig: &[Part],
    base: &[BodyTransform],
    future: &[BodyTransform],
    ground: f32,
    moment: f32,
) -> Option<Vec<BodyTransform>> {
    let gap = |i: usize| gap_to_ground(&rig[i], &base[i], ground);
    if ![4, 5, 10, 11].into_iter().any(|i| gap(i) <= 0.005) {
        return None;
    }
    let thigh =
        if gap_to_ground(&rig[8], &future[8], ground) > gap_to_ground(&rig[14], &future[14], ground) { 6 } else { 12 };
    let leg = thigh..thigh + 3;
    if leg.clone().any(|i| gap(i) <= 0.005) {
        return None;
    }
    let p = &rig[thigh];
    let delta = Quat::from_array(base[thigh].rotation_xyzw) * p.rotation.inverse();
    let hip = Vec3::from_array(base[thigh].center_m) + delta * (p.anchor - p.center);
    let lever = |i: usize| Vec3::from_array(base[i].center_m) - hip;
    let axis = leg.clone().map(|i| rig[i].mass * lever(i)).sum::<Vec3>().cross(Vec3::Y);
    let angle = (moment / axis.length()).min(4_f32.to_radians());
    let turn = Quat::from_axis_angle(axis.try_normalize()?, angle);
    let mut frame = base.to_vec();
    for i in leg {
        frame[i].center_m = (hip + turn * lever(i)).to_array();
        frame[i].rotation_xyzw = (turn * Quat::from_array(base[i].rotation_xyzw)).normalize().to_array();
        if gap_to_ground(&rig[i], &frame[i], ground) <= 0.005 {
            return None;
        }
    }
    Some(frame)
}

fn bend_support(rig: &[Part], base: &[BodyTransform], ground: f32, offset: Vec3) -> Option<Vec<BodyTransform>> {
    let drop = -offset.y;
    let clearance = |i: usize, b: &BodyTransform| gap_to_ground(&rig[i], b, ground);
    if base.iter().enumerate().any(|(i, b)| !matches!(i, 5 | 8 | 11 | 14) && clearance(i, b) <= 0.005 + drop.max(0.)) {
        return None;
    }
    let mut frame = base.to_vec();
    for b in &mut frame {
        b.center_m = (Vec3::from_array(b.center_m) + offset).to_array();
    }
    let mut planted = false;
    for end in [8, 14, 5, 11] {
        let gap = clearance(end, &base[end]);
        if gap > 0.005 + drop.max(0.) {
            continue;
        }
        planted |= matches!(end, 8 | 14) && gap <= 0.005;
        frame[end] = base[end];
        refit(rig, base, &mut frame, end, offset, ground, Fit::Local)?;
    }
    planted.then_some(frame)
}

enum Fit {
    Local,
    Stance,
    Swing,
}

fn refit(
    rig: &[Part],
    base: &[BodyTransform],
    frame: &mut [BodyTransform],
    end: usize,
    offset: Vec3,
    ground: f32,
    fit: Fit,
) -> Option<()> {
    let angle: f32 = match fit {
        Fit::Local => 3.,
        Fit::Stance => 15.,
        Fit::Swing => 32.,
    };
    let delta = |i: usize| Quat::from_array(base[i].rotation_xyzw) * rig[i].rotation.inverse();
    let joint = |i: usize| Vec3::from_array(base[i].center_m) + delta(i) * (rig[i].anchor - rig[i].center);
    let [root, hinge, old_tip] = [end - 2, end - 1, end].map(joint);
    let target = root + offset;
    let tip = Vec3::from_array(frame[end].center_m)
        + Quat::from_array(frame[end].rotation_xyzw)
            * rig[end].rotation.inverse()
            * (rig[end].anchor - rig[end].center);
    let d = tip.distance(target);
    let axis = (tip - target).try_normalize()?;
    let (u, v) = (root.distance(hinge), hinge.distance(old_tip));
    if d >= u + v || d <= (u - v).abs() {
        return None;
    }
    let along = (d * d + u * u - v * v) / (2. * d);
    let pole = (hinge - target).reject_from_normalized(axis).try_normalize()?;
    let middle = target + axis * along + pole * (u * u - along * along).max(0.).sqrt();
    for (i, start, old, new) in
        [(end - 2, target, hinge - root, middle - target), (end - 1, middle, old_tip - hinge, tip - middle)]
    {
        // Preserve sub-milliradian bends. Snapping nearly parallel
        // directions to identity opens a gap at the next anchor.
        let (a, b) = (old.try_normalize()?, new.try_normalize()?);
        let dot = a.dot(b);
        if dot < angle.to_radians().cos() {
            return None;
        }
        let axis = a.cross(b);
        let swing = Quat::from_xyzw(axis.x, axis.y, axis.z, 1. + dot).normalize();
        let q = (swing * delta(i)).normalize();
        frame[i].center_m = (start + q * (rig[i].center - rig[i].anchor)).to_array();
        frame[i].rotation_xyzw = (q * rig[i].rotation).normalize().to_array();
        if gap_to_ground(&rig[i], &frame[i], ground) <= 0.005 {
            return None;
        }
    }
    align_hinge(rig, frame, end - 1);
    if !matches!(fit, Fit::Local) {
        steer_knee(rig, frame, end, target, axis);
        for i in [end - 2, end - 1] {
            if gap_to_ground(&rig[i], &frame[i], ground) <= 0.005 {
                return None;
            }
        }
    }
    Some(())
}

// Keep the trailing foot down through the preparatory lift, then
// release it over 300 ms. Shift the pelvis towards the net pressure
// correction and return smoothly to the original standing pose.
fn extend_stance(rig: &[Part], frames: &mut [Vec<BodyTransform>], ground: f32) {
    const SWING: usize = 18;
    let planted = |f: &[BodyTransform], j: usize| gap_to_ground(&rig[j], &f[j], ground) <= 0.005;
    for (foot, other) in [(8, 14), (14, 8)] {
        let Some(land) = frames.iter().rposition(|f| !planted(f, foot)).map(|k| k + 1) else { continue };
        if land >= frames.len() {
            continue;
        }
        let Some(start) = frames[..land].iter().rposition(|f| planted(f, foot)) else { continue };
        if land - start < SWING + 6
            || frames[start + 1..]
                .iter()
                .any(|f| !planted(f, other) || f.iter().enumerate().any(|(j, _)| !matches!(j, 8 | 14) && planted(f, j)))
        {
            continue;
        }
        let Some(direction) =
            (start + 1..land).map(|k| balance_step(rig, &frames[k - 1..=k + 1], ground)).sum::<Vec2>().try_normalize()
        else {
            continue;
        };
        let anchor = frames[start][foot];
        let edit = |i: usize| {
            let base = &frames[i];
            let mut frame = base.clone();
            let phase = (i - start) as f32 / (frames.len() - 1 - start) as f32;
            let shift = direction * 0.065 * (phase * std::f32::consts::PI).sin().powi(2);
            let offset = Vec3::new(shift.x, 0., shift.y);
            for b in &mut frame {
                b.center_m = (Vec3::from_array(b.center_m) + offset).to_array();
            }
            frame[other] = base[other];
            refit(rig, base, &mut frame, other, offset, ground, Fit::Stance)?;
            frame[foot] = if i <= land - SWING {
                anchor
            } else if i >= land {
                base[foot]
            } else {
                let t = 1. - (land - i) as f32 / SWING as f32;
                let weight = t * t * (3. - 2. * t);
                let centre = Vec3::from_array(anchor.center_m).lerp(base[foot].center_m.into(), weight)
                    + Vec3::Y * (0.032 * (std::f32::consts::PI * t).sin());
                let turn =
                    Quat::from_array(anchor.rotation_xyzw).slerp(Quat::from_array(base[foot].rotation_xyzw), weight);
                BodyTransform { center_m: centre.to_array(), rotation_xyzw: turn.to_array() }
            };
            if (i > land - SWING && i < land) && planted(&frame, foot) {
                return None;
            }
            refit(rig, base, &mut frame, foot, offset, ground, Fit::Swing)?;
            Some(frame)
        };
        // Accept or reject the full edit, including the last join.
        let last = frames.len() - 1;
        let Some(changes) = (start + 1..last).map(edit).collect::<Option<Vec<_>>>() else { continue };
        let safe = std::iter::once(&frames[start])
            .chain(&changes)
            .zip(changes.iter().chain(std::iter::once(&frames[last])))
            .all(|(a, b)| safe_step(a, b));
        if safe {
            for (dst, src) in frames[start + 1..last].iter_mut().zip(changes) {
                *dst = src;
            }
            return;
        }
    }
}

fn safe_step(frame: &[BodyTransform], adjacent: &[BodyTransform]) -> bool {
    frame
        .iter()
        .zip(adjacent)
        .enumerate()
        .all(|(j, (a, b))| Vec3::from_array(a.center_m).distance(b.center_m.into()) < if j == 0 { 0.05 } else { 0.10 })
}

// Roll each capsule around its own long axis. Both hinge axes
// should point along the normal of the bend plane. The city rig
// uses bind X for knees and bind Y for elbows.
fn align_hinge(rig: &[Part], frame: &mut [BodyTransform], joint: usize) {
    let links = [joint - 1, joint];
    let rotations = links.map(|i| Quat::from_array(frame[i].rotation_xyzw));
    let [a, b] = rotations.map(|q| q * Vec3::Y);
    let bend = a.cross(b);
    if bend.length_squared() < 0.01 {
        return;
    }
    let mut normal = bend.normalize();
    let axis = if matches!(joint, 7 | 13) { Vec3::X } else { Vec3::Y };
    let [u, v] = links.map(|i| Quat::from_array(frame[i].rotation_xyzw) * rig[i].rotation.inverse() * axis);
    if normal.dot(u + v) < 0. {
        normal = -normal;
    }
    for ((j, rot), (bone, x)) in links.into_iter().zip(rotations).zip([(a, u), (b, v)]) {
        let angle = bone.dot(x.cross(normal)).atan2(x.dot(normal)).clamp(-0.3, 0.3);
        frame[j].rotation_xyzw = (rot * Quat::from_rotation_y(angle)).normalize().to_array();
    }
}

// Rotate both links around the hip-to-ankle line, keeping the foot
// and knee angle fixed. In the city rig the ankle frame is identity.
// For a small turn h the local foot rotation becomes
// (1 - h * local / 2) * q to first order. Solve for its Y component.
fn steer_knee(rig: &[Part], frame: &mut [BodyTransform], end: usize, target: Vec3, axis: Vec3) {
    let delta = |i: usize| Quat::from_array(frame[i].rotation_xyzw) * rig[i].rotation.inverse();
    let calf = delta(end - 1);
    let mut q = calf.inverse() * delta(end);
    if q.w < 0. {
        q = -q;
    }
    let [lo, hi] = rig[end].limits_deg[1].map(|x| (x.to_radians() * 0.5).sin());
    let error = q.y - q.y.clamp(lo, hi);
    let local = calf.inverse() * axis;
    let slope = local.y * q.w + local.cross(q.xyz()).y;
    if slope.abs() > 0.2 && error.abs() > 0.00001 {
        let turn = Quat::from_axis_angle(axis, (2. * error / slope).clamp(-0.3, 0.3));
        for i in [end - 2, end - 1] {
            frame[i].center_m = (target + turn * (Vec3::from_array(frame[i].center_m) - target)).to_array();
            frame[i].rotation_xyzw = (turn * Quat::from_array(frame[i].rotation_xyzw)).normalize().to_array();
        }
    }
}
