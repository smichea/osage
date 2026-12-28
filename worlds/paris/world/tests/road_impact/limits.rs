// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::Quat;
use osage_dynamics::Part;

#[derive(Default)]
pub(super) struct JointLimits {
    peak: (f32, usize, usize, usize),
    hinge: f32,
    samples: usize,
}

impl JointLimits {
    // Match the signed sine half-angle limits used by HumanMotion::project.
    pub(super) fn observe(&mut self, rig: &[Part], tick: usize, rotation: impl Fn(usize) -> Quat) {
        self.samples += 1;
        let delta = |i: usize| rotation(i).normalize() * rig[i].rotation.inverse();
        for (i, p) in rig.iter().enumerate() {
            let Some(parent) = p.parent else { continue };
            let mut q = p.joint_rotation.inverse() * delta(parent).inverse() * delta(i) * p.joint_rotation;
            assert!(q.is_finite());
            if q.w < 0. {
                q = -q;
            }
            let q = q.to_array();
            for (axis, [lo, hi]) in p.limits_deg.into_iter().enumerate() {
                let angle = 2. * q[axis].clamp(-1., 1.).asin().to_degrees();
                let error = (angle - angle.clamp(lo, hi)).abs();
                if error > self.peak.0 {
                    self.peak = (error, tick, i, axis);
                }
                if lo != hi && p.limits_deg[(axis + 1) % 3] == [0.; 2] && p.limits_deg[(axis + 2) % 3] == [0.; 2] {
                    let twist = (2. * q[axis].atan2(q[3])).to_degrees();
                    let swing =
                        (2. * q[(axis + 1) % 3].hypot(q[(axis + 2) % 3]).atan2(q[3].hypot(q[axis]))).to_degrees();
                    self.hinge = self.hinge.max(swing).max(lo - twist).max(twist - hi);
                }
            }
        }
    }

    pub(super) fn check(&self, label: &str, rig: &[Part]) {
        let (error, tick, joint, axis) = self.peak;
        println!(
            "limits {label} samples {} peak {error:.4} deg tick {tick} {} axis {axis}, hinge {:.5} deg",
            self.samples, rig[joint].name, self.hinge
        );
        assert!(self.samples > 0 && error <= 5. && self.hinge <= 5., "{label} at {tick}: {}", rig[joint].name);
    }
}
