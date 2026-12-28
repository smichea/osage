// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// The actual indexed contact query is also built for the browser predictor.

mod tests {
    use super::super::BollardCollision;
    use crate::walk::{Stride, Walk};
    use crate::walk_steps::DT;
    use bevy::math::{Vec2, Vec3, Vec3Swizzles};

    fn floor_and_post() -> BollardCollision {
        let floor = (vec![[-3., 0., -3.], [-3., 0., 3.], [3., 0., 3.], [3., 0., -3.]], vec![[0, 1, 2], [0, 2, 3]]);
        let post = (vec![[-0.05, 0., 0.], [0.05, 0., 0.], [0.05, 1., 0.], [-0.05, 1., 0.]], vec![[0, 2, 1], [0, 3, 2]]);
        BollardCollision::new(floor, post, [0.; 3], [0.; 3], [0., 0., 0., 1.]).unwrap()
    }

    #[test]
    fn declared_passer_radius_changes_its_sweep_and_floor_limits_still_apply() {
        let grid =
            Walk::new(0.125, 32, 32, Vec2::splat(-2.), vec![0.; 32 * 32], Vec3::ZERO).with_bollard(floor_and_post());
        let stride = Stride { forward: -1., ..Default::default() };
        let stop = |grid: &Walk| {
            let mut p = Vec3::new(0., 0., -1.);
            for _ in 0..100 {
                p = grid.step(p, &stride, DT);
            }
            p.z
        };
        let small = stop(&grid.for_radius(0.12));
        let player = stop(&grid);
        let large = stop(&grid.for_radius(0.42));
        assert!(small > player + 0.12 && player > large + 0.07, "{small} {player} {large}");
        // The physical road extends across a missing strip of walk-grid support.
        let mut h = vec![0.; 32 * 32];
        h[15 * 32..16 * 32].fill(f32::NAN);
        let blocked = Walk::new(0.125, 32, 32, Vec2::splat(-2.), h, Vec3::ZERO).with_bollard(floor_and_post());
        let mut p = Vec3::new(0.19, 0., -1.);
        for _ in 0..100 {
            let next = blocked.step(p, &stride, DT);
            assert!(blocked.clear_segment(p.xz(), next.xz()) && next.z < -0.3, "{p:?} -> {next:?}");
            p = next;
        }
    }
}
