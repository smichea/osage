// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Addressable, illustrative oak axes and leaf poses in tree-local metres (D-1253).

use crate::{BUDS, OakLeaf};
use bevy::prelude::*;
use osage_procedural::{Dice, Lineage, Shape};
use std::f32::consts::TAU;

const LIMB: u32 = u32::from_be_bytes(*b"LIMB");
const LEAF: u32 = u32::from_be_bytes(*b"LEAF");
const POSE: u32 = u32::from_be_bytes(*b"POSE");
const TWIG: usize = 3;
// At each order the last BUDS rings of a coarse sweep bear the next organs.
const SEGMENTS: [u32; 4] = [12, 8, 6, 10];
const TAPER: f32 = 0.63;

/// Version 1 oak. The trunk has address `[]`. Append a zero-based slot
/// per fork, then a separate leaf slot on a twig. Keep these addresses for
/// edits, since equal seeds alone do not identify an organ.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Oak(OakBranch);

/// A quadratic axis with a linearly decreasing radius. Holds no descendants.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OakBranch {
    lineage: Lineage,
    order: usize,
    attachment: f32,
    start: Vec3,
    chord: Vec3,
    bend: Vec3,
    radius: f32,
    phase: f32,
}

/// One leaf's persistent profile key and placement. No mesh has been allocated.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OakBlade {
    /// Full seed inherited through the branch path and the leaf's own slot.
    pub lineage: Lineage,
    /// From the blade's local space to the tree, with +Y along the midrib.
    pub pose: Transform,
    /// Parameter on the bearing twig.
    pub attachment: f32,
}

impl OakBlade {
    /// Build just this blade in its own space. Apply [Self::pose] once.
    pub fn mesh(&self, detail: u8) -> Option<Mesh> {
        OakLeaf::from_lineage(self.lineage).mesh(detail)
    }
}

impl Oak {
    /// Grow just the trunk, rooted at the origin with Y up.
    pub fn from_seed(seed: u64) -> Self {
        let mut dice = Dice(seed);
        let height = dice.between(5.5, 7.5);
        Self(OakBranch {
            lineage: Lineage::root(seed),
            order: 0,
            attachment: 0.0,
            start: Vec3::ZERO,
            chord: Vec3::new(dice.between(-0.4, 0.4), height, dice.between(-0.4, 0.4)),
            bend: Vec3::new(dice.between(-0.9, 0.9), 0.0, dice.between(-0.9, 0.9)),
            radius: height * dice.between(0.029, 0.037),
            phase: dice.between(0.0, TAU),
        })
    }

    /// Follow only the given slots. An invalid slot or a fourth fork ends the lookup.
    pub fn branch(&self, path: &[u32]) -> Option<OakBranch> {
        path.iter().try_fold(self.0, |branch, &slot| branch.child(slot))
    }

    /// Resolve a single leaf without growing siblings or drawing any geometry.
    pub fn leaf(&self, path: &[u32], slot: u32) -> Option<OakBlade> {
        self.branch(path)?.leaf(slot)
    }

    /// Visit at most 297 axes in parent-first order. Return false to skip
    /// descendants. The visitor chooses which sweeps and blades to draw.
    pub fn visit(&self, mut visit: impl FnMut(&[u32], &OakBranch) -> bool) {
        fn walk(branch: &OakBranch, path: &mut [u32; TWIG], visit: &mut impl FnMut(&[u32], &OakBranch) -> bool) {
            if visit(&path[..branch.order], branch) {
                for slot in 0..branch.child_count() {
                    path[branch.order] = slot;
                    walk(&branch.child(slot).unwrap(), path, visit);
                }
            }
        }
        walk(&self.0, &mut [0; TWIG], &mut visit);
    }
}

impl OakBranch {
    /// Local variation inherited from the entire address.
    pub fn seed(&self) -> u64 {
        self.lineage.seed()
    }

    /// Parameter on the parent axis, zero for the trunk.
    pub fn attachment(&self) -> f32 {
        self.attachment
    }

    /// Number of child branches, zero for a twig.
    pub fn child_count(&self) -> u32 {
        if self.order == TWIG { 0 } else { BUDS[self.order] }
    }

    /// Number of leaves borne directly on this axis.
    pub fn leaf_count(&self) -> u32 {
        if self.order == TWIG { BUDS[TWIG] } else { 0 }
    }

    /// Centre and radius in metres. Clamp the parameter to the base and tip.
    pub fn sample(&self, t: f32) -> (Vec3, f32) {
        let t = if t.is_nan() { 0.0 } else { t.clamp(0.0, 1.0) };
        (self.start + t * (self.chord + (1.0 - t) * self.bend), self.radius * (1.0 - TAPER * t))
    }

    fn velocity(&self, t: f32) -> Vec3 {
        self.chord + (1.0 - 2.0 * t) * self.bend
    }

    // Alternate around the parent by the golden angle, with local variation.
    fn bud(&self, slot: u32, dice: &mut Dice) -> (f32, Vec3, Vec3) {
        let steps = SEGMENTS[self.order];
        let t = (steps + 1 - BUDS[self.order] + slot) as f32 / steps as f32;
        let axis = self.velocity(t).normalize();
        let side = axis.cross(self.chord.normalize().any_orthonormal_vector()).normalize();
        let (sin, cos) = (self.phase + 2.399_963_1 * slot as f32 + dice.between(-0.24, 0.24)).sin_cos();
        (t, axis, cos * side + sin * axis.cross(side))
    }

    /// Grow just one axis. Upper limbs shorten and turn towards the crown.
    pub fn child(&self, slot: u32) -> Option<Self> {
        if slot >= self.child_count() {
            return None;
        }
        let lineage = self.lineage.child(LIMB, slot);
        let mut dice = Dice(lineage.seed());
        let (t, axis, radial) = self.bud(slot, &mut dice);
        let (start, radius) = self.sample(t);
        let (angle, ratio) = match self.order {
            0 => (1.6 - 0.88 * t, 0.64 - 0.32 * t * t),
            1 => (0.85, 0.43),
            _ => (0.72, 0.37),
        };
        let (sin, cos) = (angle + dice.between(-0.2, 0.2)).sin_cos();
        let length = self.chord.length() * ratio * dice.between(0.83, 1.17);
        Some(Self {
            lineage,
            order: self.order + 1,
            attachment: t,
            start,
            chord: length * (axis * cos + radial * sin + 0.12 * Vec3::Y).normalize(),
            bend: length * (axis.cross(radial) * dice.between(-0.2, 0.2) - Vec3::Y * dice.between(0.1, 0.3)),
            radius: radius * dice.between(0.38, 0.49),
            phase: dice.between(0.0, TAU),
        })
    }

    /// Pose one blade with its base on the twig and its upper face towards the sky.
    pub fn leaf(&self, slot: u32) -> Option<OakBlade> {
        if slot >= self.leaf_count() {
            return None;
        }
        let lineage = self.lineage.child(LEAF, slot);
        let mut dice = Dice(lineage.child(POSE, 0).seed());
        let (attachment, axis, radial) = self.bud(slot, &mut dice);
        let y = (radial + axis * dice.between(0.3, 0.9)).normalize();
        let x = y.cross(Vec3::Y).normalize_or(y.any_orthonormal_vector());
        let frame = Quat::from_mat3(&Mat3::from_cols(x, y, x.cross(y)));
        let rotation = frame * Quat::from_rotation_y(dice.between(-0.42, 0.42));
        let pose = Transform::from_translation(self.sample(attachment).0).with_rotation(rotation);
        Some(OakBlade { lineage, pose, attachment })
    }

    fn grid(&self, detail: u8) -> Option<(usize, usize)> {
        if detail > 3 {
            return None;
        }
        Some(((SEGMENTS[self.order] as usize) << detail, 4 << detail))
    }

    /// Exact cost of this axis alone, before allocating any geometry.
    pub fn triangles(&self, detail: u8) -> Option<usize> {
        let (steps, sides) = self.grid(detail)?;
        Some(2 * steps * sides)
    }

    /// Open tapered tube in tree space. Levels 0 to 3 double the segment
    /// and side counts. Even the coarsest rings include every attachment centre.
    pub fn sweep(&self, detail: u8) -> Option<Shape> {
        let (steps, sides) = self.grid(detail)?;
        // Deform a straight unit sweep. The analytic tangent keeps common
        // rings identical even at endpoints where a chord would depend on detail.
        let path: Vec<_> = (0..=steps).map(|i| Vec3::Y * i as f32).collect();
        let tube = Shape::sweep(&path, 1.0, sides, Vec3::Z);
        let side = self.chord.normalize().any_orthonormal_vector();
        let ring = |i: usize| {
            let t = i as f32 / steps as f32;
            let (centre, radius) = self.sample(t);
            let velocity = self.velocity(t);
            let speed = velocity.length();
            let y = velocity / speed;
            let z = side.cross(y).normalize();
            let x = y.cross(z);
            // The outside of a bend travels farther per unit t. The
            // second derivative of the centreline is -2 * bend.
            let correction = (2.0 * radius / speed) * self.bend;
            move |n: Vec3| {
                let radial = x * n.x + z * n.z;
                let slope = TAPER * self.radius / (speed + correction.dot(radial));
                (centre + radial * radius, (radial + y * slope).normalize())
            }
        };
        let mut current = 0;
        let mut place = ring(current);
        Some(tube.deform(|index, _, normal| {
            let i = index / (sides + 1);
            if i != current {
                current = i;
                place = ring(i);
            }
            place(normal)
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn direct_lookup_matches_the_full_lineage_and_every_attachment() {
        for seed in [0, 123, u64::MAX] {
            let oak = Oak::from_seed(seed);
            let (mut axes, mut leaves) = (0, 0);
            oak.visit(|path, axis| {
                axes += 1;
                let key = path.iter().fold(Lineage::root(seed), |key, &slot| key.child(LIMB, slot));
                assert_eq!(axis.seed(), key.seed());
                assert_eq!(oak.branch(path), Some(*axis));
                let (base, radius) = axis.sample(0.0);
                let (tip, end_radius) = axis.sample(1.0);
                assert!(base.is_finite() && tip.is_finite() && tip != base);
                assert!(radius > end_radius && end_radius > 0.0);
                if let Some((_, parent)) = path.split_last() {
                    let (origin, parent_radius) = oak.branch(parent).unwrap().sample(axis.attachment());
                    assert_eq!(base, origin);
                    assert!(radius < parent_radius);
                }
                for slot in (0..axis.leaf_count()).rev() {
                    leaves += 1;
                    let blade = axis.leaf(slot).unwrap();
                    assert_eq!(oak.leaf(path, slot), Some(blade));
                    assert_eq!(blade.lineage, key.child(LEAF, slot));
                    assert_eq!(blade.pose.translation, axis.sample(blade.attachment).0);
                    assert!(blade.pose.rotation.is_normalized());
                    assert!((blade.pose.rotation * Vec3::Z).y >= 0.0);
                }
                true
            });
            assert_eq!((axes, leaves), (297, 2160));
        }
    }

    #[test]
    fn pruning_preserves_the_surviving_addresses_and_poses() {
        let oak = Oak::from_seed(47);
        let collect = |prune: bool| {
            let mut visits = Vec::new();
            oak.visit(|path, axis| {
                visits.push((path.to_owned(), *axis, axis.leaf(0)));
                !prune || path != [3]
            });
            visits
        };
        let mut full = collect(false);
        full.retain(|(path, _, _)| path.len() <= 1 || path[0] != 3);
        assert_eq!(collect(true), full);
    }

    #[test]
    fn refining_an_axis_preserves_shared_positions_normals_and_poses() {
        let oak = Oak::from_seed(7);
        let twig = [7, 5, 4];
        let blade = oak.leaf(&twig, 8).unwrap();
        for order in 0..=TWIG {
            let axis = oak.branch(&twig[..order]).unwrap();
            let coarse = axis.sweep(0).unwrap();
            assert_eq!(axis.triangles(0), Some(coarse.indices().len() / 3));
            for triangle in coarse.indices().as_chunks::<3>().0 {
                let [a, b, c] = triangle.map(|index| coarse.positions()[index as usize]);
                let normal = (b - a).cross(c - a);
                assert!(normal.dot(coarse.normals()[triangle[0] as usize]) > 0.0);
            }
            for detail in 1..=3 {
                let fine = axis.sweep(detail).unwrap();
                let factor = 1 << detail;
                assert_eq!(axis.triangles(detail), Some(fine.indices().len() / 3));
                assert_eq!(fine.indices().len(), coarse.indices().len() * factor * factor);
                for i in 0..coarse.positions().len() {
                    let j = ((i / 5) * (4 * factor + 1) + i % 5) * factor;
                    assert_eq!(coarse.positions()[i], fine.positions()[j]);
                    assert_eq!(coarse.normals()[i], fine.normals()[j]);
                }
            }
        }
        assert_eq!(oak.leaf(&twig, 8), Some(blade));
        assert!(blade.mesh(0).is_some());
    }

    #[test]
    fn slots_depth_and_detail_are_bounded() {
        let oak = Oak::from_seed(0);
        assert!(oak.branch(&[8]).is_none());
        assert!(oak.branch(&[0, 6]).is_none());
        assert!(oak.branch(&[0, 0, 5]).is_none());
        assert!(oak.branch(&[0; 4]).is_none());
        assert!(oak.leaf(&[], u32::MAX).is_none());
        assert!(oak.leaf(&[0, 0], 0).is_none());
        assert!(oak.leaf(&[0, 0, 0], 9).is_none());
        assert!(oak.leaf(&[0, 0, 0], 0).unwrap().mesh(u8::MAX).is_none());
        let trunk = oak.branch(&[]).unwrap();
        assert!(trunk.triangles(4).is_none() && trunk.triangles(u8::MAX).is_none());
        assert!(trunk.sweep(4).is_none() && trunk.sweep(u8::MAX).is_none());
        assert_eq!(trunk.sample(f32::NAN), trunk.sample(0.0));
        assert_eq!(trunk.sample(f32::INFINITY), trunk.sample(1.0));
    }
}
