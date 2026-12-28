// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A generated part can choose its own topology and supported levels.
//! The caller owns the presentation budget and the visible state (D-1254).

/// Implement on an already resolved part of a versioned, trusted asset.
/// Rendering requests must leave the authoritative state unchanged.
/// The same part and detail must produce the same result irrespective
/// of previous requests. The output can include material coordinates.
pub trait Generator {
    type Output;

    /// Predict the triangle count without building a mesh. A missing
    /// level is allowed, and the counts need not increase monotonically.
    fn cost(&self, detail: u8) -> Option<usize>;

    /// Build the requested level, or decline if unavailable.
    fn generate(&self, detail: u8) -> Option<Self::Output>;
}

/// One selected representation, with the cost quoted by the asset.
#[derive(Debug)]
pub struct Generated<T> {
    pub detail: u8,
    pub triangles: usize,
    pub geometry: T,
}

/// Build the highest affordable level at or below the requested one.
/// Charge the shared budget only after a successful build. If nothing
/// fits, the caller can keep a previously drawn ancestor or defer work.
/// This is cooperative budgeting for trusted code, not a sandbox.
pub fn generate_within<G: Generator + ?Sized>(
    part: &G,
    maximum: u8,
    remaining: &mut usize,
) -> Option<Generated<G::Output>> {
    for detail in (0..=maximum).rev() {
        if let Some(triangles) = part.cost(detail)
            && triangles <= *remaining
            && let Some(geometry) = part.generate(detail)
        {
            *remaining -= triangles;
            return Some(Generated { detail, triangles, geometry });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Shape;
    use bevy::prelude::*;
    use std::cell::RefCell;

    // An unrelated asset, with gaps and one unavailable detail level.
    struct Tube(RefCell<Vec<u8>>);

    impl Generator for Tube {
        type Output = Shape;

        fn cost(&self, detail: u8) -> Option<usize> {
            match detail {
                1 => Some(8),
                2 => Some(32),
                4 => Some(24),
                5 => Some(26),
                _ => None,
            }
        }

        fn generate(&self, detail: u8) -> Option<Shape> {
            self.0.borrow_mut().push(detail);
            if detail == 5 {
                return None;
            }
            Some(Shape::sweep(&[Vec3::ZERO, Vec3::Y], 0.1, self.cost(detail)? / 2, Vec3::Z))
        }
    }

    #[test]
    fn only_attempt_affordable_levels_and_charge_committed_geometry() {
        let part = Tube(RefCell::default());
        let mut budget = 32;
        let built = generate_within(&part, u8::MAX, &mut budget).unwrap();
        assert_eq!((built.detail, built.triangles, budget), (4, 24, 8));
        assert_eq!(built.geometry.indices().len(), 3 * built.triangles);
        assert_eq!(generate_within(&part, 3, &mut budget).unwrap().detail, 1);
        assert_eq!(budget, 0);
        assert!(generate_within(&part, 5, &mut budget).is_none());
        assert_eq!(*part.0.borrow(), [5, 4, 1]);
    }

    #[test]
    fn deformations_keep_topology_and_refresh_paint_bounds() {
        let source = Shape::sweep(&[Vec3::ZERO, Vec3::Y], 1.0, 4, Vec3::X);
        let shifted = source.clone().deform(|_, point, normal| (point + Vec3::Y * 3.0, normal));
        assert_eq!((shifted.foot, shifted.top), (3.0, 4.0));
        assert_eq!(shifted.indices(), source.indices());
        assert_eq!(shifted.normals(), source.normals());
    }
}
