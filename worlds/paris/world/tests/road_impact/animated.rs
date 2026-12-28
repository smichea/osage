// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{DriverInput, Part, Pose, Quat, RoadImpact, STEP_SECONDS, SUBSTEPS, Vec3, car, depth, hinge_error, human};
use osage_dynamics::{AnimatedBody, AnimationHandoff, BodyTransform, RigStart};
use osage_world_paris::road_vehicle::impact::Posture;

// An advancing root and a flexing elbow. The wrist follows its forearm.
// Reverse input order and flip the quaternion sign in the older sample.
pub(super) fn samples(rig: &[Part]) -> AnimationHandoff {
    let elbow = Vec3::from_array(rig[4].anchor.to_array());
    let parts = rig
        .iter()
        .enumerate()
        .rev()
        .map(|(i, part)| {
            let sample = |previous: bool| {
                let turn = if matches!(i, 4 | 5) {
                    Quat::from_rotation_y(if previous { -0.46 } else { -0.50 })
                } else {
                    Quat::IDENTITY
                };
                let shift = if previous { -0.004 } else { 0. };
                let rotation = turn * Quat::from_array(part.rotation.to_array());
                BodyTransform {
                    center_m: (elbow + turn * (Vec3::from_array(part.center.to_array()) - elbow) + Vec3::X * shift)
                        .to_array(),
                    rotation_xyzw: (if previous { -rotation } else { rotation }).to_array(),
                }
            };
            AnimatedBody { name: part.name.clone(), previous: sample(true), current: sample(false) }
        })
        .collect();
    AnimationHandoff { sample_interval_s: STEP_SECONDS, parts }
}

pub(super) fn activate(rig: &[Part], animation: &AnimationHandoff, x: f32) -> Result<RoadImpact, String> {
    let vehicle = car(2.8);
    let before = vehicle.state();
    let start = RigStart { origin_m: [x, 2.48, 1.6], velocity_m_s: [0.26, -2., 0.], animation: Some(animation) };
    let scene = RoadImpact::from_rig(vehicle, rig, start, 0.6)?;
    assert_eq!(scene.chassis(), before);
    Ok(scene)
}

fn rotation(pose: Pose) -> Quat {
    Quat::from_array(pose.rotation_xyzw)
}

#[test]
fn samples_preserve_pose_momentum_and_anchor_velocities_before_the_first_solve() {
    let rig = human::human();
    let animation = samples(&rig);
    let scene = activate(&rig, &animation, 0.).unwrap();
    let poses: Vec<_> = scene.parts().collect();
    assert_eq!(scene.posture(), Posture::Driven);
    assert_eq!(poses.len(), rig.len());
    let vel = |i: usize| Vec3::from_array(poses[i].linear_velocity);
    let omega = |i: usize| Vec3::from_array(poses[i].angular_velocity);
    assert!(vel(0).distance(Vec3::new(0.5, -2., 0.)) < 0.00001);
    assert!(omega(4).distance(Vec3::NEG_Y * 2.4) < 0.0001);
    assert!(vel(5).distance(vel(3)) > 0.6);
    for (i, p) in rig.iter().enumerate() {
        let current = animation.parts.iter().find(|s| s.name == p.name).unwrap().current;
        let expected = Vec3::from_array(current.center_m) + Vec3::new(0., 2.48, 1.6);
        assert!(Vec3::from_array(poses[i].center).distance(expected) < 0.00001);
        assert!(rotation(poses[i]).dot(Quat::from_array(current.rotation_xyzw)).abs() > 0.99999);
        let Some(parent) = p.parent else { continue };
        let at_anchor = |j: usize| {
            let arm = rotation(poses[j])
                * Quat::from_array(rig[j].rotation.to_array()).inverse()
                * Vec3::from_array((p.anchor - rig[j].center).to_array());
            vel(j) + omega(j).cross(arm)
        };
        assert!(at_anchor(i).distance(at_anchor(parent)) < 0.00001);
    }
}

#[test]
fn release_once_after_first_loaded_contact_on_car_or_road() {
    for x in [0., 4.] {
        let rig = human::human();
        let mut scene = activate(&rig, &samples(&rig), x).unwrap();
        let mut first = None;
        let mut step = 0;
        let mut max_depth = 0_f32;
        let mut poses = Vec::new();
        let mut worst_drift = 0_f32;
        let relative = |poses: &[Pose]| rotation(poses[3]).inverse() * rotation(poses[4]);
        let captured = relative(&scene.parts().collect::<Vec<_>>());
        for _ in 0..240 {
            scene.step(DriverInput::default(), |_, s, witnesses| {
                step += 1;
                poses.clear();
                poses.extend(s.parts());
                assert!(poses.iter().all(|p| rotation(*p).is_normalized()
                    && p.center.into_iter().chain(p.linear_velocity).chain(p.angular_velocity).all(f32::is_finite)));
                if x != 0. {
                    assert!(witnesses.is_empty());
                }
                match s.posture() {
                    Posture::Driven => {
                        assert!(first.is_none() && witnesses.is_empty());
                        worst_drift = worst_drift.max(captured.angle_between(relative(&poses)).abs());
                    }
                    Posture::Releasing { strength } => {
                        if first.is_none() {
                            if x == 0. {
                                assert!(witnesses.iter().any(|c| c.normal_ns > 0. && c.normal[1] > 0.95));
                            } else {
                                assert!(poses.iter().any(|p| p.center[1] < 0.1));
                            }
                            first = Some(step);
                        }
                        let elapsed = step - first.unwrap();
                        assert!(elapsed < 48);
                        assert_eq!(strength, (48 - elapsed) as f32 / 48.);
                    }
                    Posture::Free => assert!(step >= first.unwrap() + 48),
                }
                if x == 0. && first.is_some_and(|start| step >= start + 2) {
                    for (pose, part) in poses.iter().zip(&rig) {
                        max_depth = max_depth.max(depth(s.chassis(), *pose, part));
                    }
                }
            });
        }
        let hinge = hinge_error(&rig, &poses);
        println!(
            "x={x} first release {first:?}, peak elbow drift {worst_drift:.5} rad, depth {max_depth:.6} m, final hinge {hinge:.5} degrees"
        );
        assert!(first.unwrap() > 100 && worst_drift < 0.15);
        assert_eq!(scene.posture(), Posture::Free);
        assert!(max_depth <= 0.02 && hinge <= 5.);
        assert_eq!(step, 240 * u32::from(SUBSTEPS));
    }
}

#[test]
fn malformed_samples_are_refused_and_unsampled_entry_stays_passive() {
    let rig = human::human();
    let mut invalid = samples(&rig);
    invalid.parts[0].name = invalid.parts[1].name.clone();
    assert!(activate(&rig, &invalid, 0.).is_err());
    let mut invalid = samples(&rig);
    invalid.sample_interval_s = 0.;
    assert!(activate(&rig, &invalid, 0.).is_err());
    let mut invalid = samples(&rig);
    invalid.parts[0].current.rotation_xyzw = [0.; 4];
    assert!(activate(&rig, &invalid, 0.).is_err());
    let mut passive = RoadImpact::new(car(0.), &rig, [0., 2.48, 1.6], [0., -2., 0.], 0.6).unwrap();
    for _ in 0..35 {
        passive.step(DriverInput::default(), |_, s, _| assert_eq!(s.posture(), Posture::Free));
    }
}
