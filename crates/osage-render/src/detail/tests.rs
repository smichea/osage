// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use bevy::math::{DVec2, Vec4, proj};

const SCREEN: UVec2 = UVec2::new(1920, 1080);

fn density(bounds: DetailBox, m: Mat4, size: UVec2) -> f64 {
    let Some(Projection::Visible { pixels_per_unit }) = bounds.project(m, size) else {
        panic!("missing projected box")
    };
    pixels_per_unit
}

#[test]
fn clipping_keeps_boundary_cases_and_distinguishes_invalid_input() {
    let b = DetailBox::new(Vec3::splat(-0.25), Vec3::splat(0.25)).unwrap();
    assert!(DetailBox::new(Vec3::X, Vec3::ZERO).is_none());
    assert!(DetailBox::new(Vec3::NAN, Vec3::ONE).is_none());
    assert!(b.project(Mat4::IDENTITY, UVec2::ZERO).is_none());
    assert!(b.project(Mat4::from_translation(Vec3::NAN), SCREEN).is_none());
    for (axis, limit) in
        [(Vec3::X, 1_f32), (-Vec3::X, 1.), (Vec3::Y, 1.), (-Vec3::Y, 1.), (Vec3::Z, 1.), (-Vec3::Z, 0.)]
    {
        let shift = |distance: f32| Mat4::from_translation(axis * (limit + 0.25 + distance));
        assert_eq!(b.project(shift(0.01), SCREEN), Some(Projection::Outside));
        assert_eq!(density(b, shift(0.), SCREEN), 960.);
    }
    let perspective = proj::perspective_infinite_reverse(1.1, 16. / 9., 0.1);
    assert_eq!(density(b, perspective, SCREEN), f64::INFINITY);
    assert_eq!(b.project(perspective * Mat4::from_translation(Vec3::Z), SCREEN), Some(Projection::Outside));
}

#[test]
fn focal_scale_comes_from_the_drawing_buffer() {
    let origin = DetailBox::new(Vec3::ZERO, Vec3::ZERO).unwrap();
    let pose = Mat4::from_translation(Vec3::NEG_Z * 10.);
    let p = proj::perspective(std::f32::consts::FRAC_PI_2, 16. / 9., 0.1, 100.) * pose;
    assert!((density(origin, p, SCREEN) - 54.).abs() < 1e-4);
    assert_eq!(density(origin, p, SCREEN), 2. * density(origin, p, SCREEN / 2));
    let ortho = proj::orthographic(-4., 4., -2., 2., 0.1, 100.);
    assert_eq!(density(origin, ortho * pose, SCREEN), 270.);
    assert_eq!(density(origin, ortho * pose * pose, SCREEN), 270.);
}

#[test]
fn projected_separation_is_bounded_under_shear_and_an_offset_lens() {
    let bounds = DetailBox::new(Vec3::splat(-1.), Vec3::ONE).unwrap();
    let model = Mat4::from_cols(
        Vec4::new(1.2, 0.4, -0.5, 0.),
        Vec4::new(-1.3, 0.1, -0.1, 0.),
        Vec4::new(0.7, 0.2, 1.1, 0.),
        Vec4::new(-0.7, 0.3, -4., 1.),
    );
    let mut perspective = proj::perspective(1.25, 16. / 9., 0.05, 200.);
    perspective.z_axis.x = 0.45;
    perspective.z_axis.y = -0.15;
    for p in [perspective, proj::orthographic(-4., 4., -3., 3., 0., 10.)] {
        let m = p * model;
        let scale = density(bounds, m, SCREEN);
        assert!(scale.is_finite() && scale > 0.);
        let pixel = |v: DVec3| -> DVec2 {
            let h = m.as_dmat4() * v.extend(1.);
            h.truncate().truncate() * SCREEN.as_dvec2() * (0.5 / h.w)
        };
        let grid = |n: usize| DVec3::new((n % 5) as f64, (n / 5 % 5) as f64, (n / 25) as f64) * 0.5 - DVec3::ONE;
        for i in 0..125 {
            for j in 0..i {
                let (a, b) = (grid(i), grid(j));
                assert!(pixel(a).distance(pixel(b)) <= scale * a.distance(b) + 1e-8);
            }
        }
    }
}

fn draw(base_vertex: u32) -> IndexedDraw {
    IndexedDraw { base_vertex, vertex_count: 3, first_index: 0, index_count: 3 }
}

fn choose(key: usize) -> Choice {
    Choice { key, triangles: 1, error_px: 0. }
}

#[test]
fn only_adjacent_equal_ranges_merge_and_instance_offsets_survive() {
    let draws = [draw(0), draw(3), draw(0)];
    let choices = [0, 2, 1, 1, 1, 2].map(choose);
    for origin in [VertexOrigin::Batch, VertexOrigin::Source] {
        let mut issued = Vec::new();
        let count = submit(&draws, &choices, 7, origin, |key, instances| {
            issued.push((key, instances));
            true
        });
        assert_eq!(count, Some(3));
        assert_eq!(issued, [(0, 7..9), (1, 9..12), (2, 12..13)]);
    }
}

#[test]
fn invalid_tail_or_overflow_is_rejected_before_first_draw() {
    let draws = [draw(0), draw(i32::MAX as u32 + 1), IndexedDraw { index_count: 0, ..draw(0) }];
    let check =
        |choices: &[Choice], offset| submit(&draws, choices, offset, VertexOrigin::Batch, |_, _| unreachable!());
    assert_eq!(check(&[], u32::MAX), Some(0));
    assert_eq!(check(&[choose(0)], u32::MAX), None);
    for key in [1, 2, 3] {
        assert_eq!(check(&[choose(0), choose(key)], 0), None);
    }
    for triangles in [0, 2, usize::MAX] {
        assert_eq!(check(&[choose(0), Choice { triangles, ..choose(0) }], 0), None);
    }
    assert_eq!(submit(&draws, &[choose(1)], 0, VertexOrigin::Source, |_, _| true), Some(1));
}
