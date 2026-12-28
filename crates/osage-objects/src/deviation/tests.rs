// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

const FACE: [u32; 3] = [0, 1, 2];
const UNIT: [[f32; 3]; 3] = [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]];

fn mesh<'a>(positions: &'a [[f32; 3]], indices: &'a [u32]) -> VisualSurface<'a> {
    VisualSurface { positions, indices }
}

fn check(a: VisualSurface, b: VisualSurface, expected: f64, tolerance: f64) {
    for (s, t) in [(a, b), (b, a)] {
        let result = s.deviation(t, tolerance, 2048).unwrap();
        assert!(
            0. <= result.lower_m && result.lower_m <= expected && expected <= result.upper_m,
            "{result:?} vs {expected}"
        );
        assert!(result.upper_m - result.lower_m <= tolerance, "{result:?}");
        assert!(result.splits <= 2048);
    }
}

#[test]
fn rejects_partial_invalid_empty_or_nonfinite_input() {
    let good = mesh(&UNIT, &FACE);
    for gap in [f64::NAN, f64::INFINITY, 0., -1.] {
        assert!(good.deviation(good, gap, 10).is_none());
    }
    for ids in [&[][..], &[0], &[0, 1], &[0, 1, 2, 0], &[0, 1, 3], &[0, u32::MAX, 0]] {
        assert!(mesh(&UNIT, ids).deviation(good, 1., 1).is_none());
        assert!(good.deviation(mesh(&UNIT, ids), 1., 1).is_none());
    }
    for v in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        let mut p = UNIT;
        p[1][2] = v;
        assert!(mesh(&p, &FACE).deviation(good, 1., 1).is_none());
    }
}

#[test]
fn matches_reindexed_reversed_and_duplicate_faces_exactly() {
    let points = [UNIT[1], [-0., 1., 0.], [f32::NAN; 3], [-0., 0., -0.]];
    let a = mesh(&UNIT, &FACE);
    let b = mesh(&points, &[0, 3, 1, 3, 0, 1]);
    for (s, t) in [(a, b), (b, a)] {
        assert_eq!(s.deviation(t, 1e-15, 0), Some(SurfaceDeviation { lower_m: 0., upper_m: 0., splits: 0 }));
    }
}

#[test]
fn parallel_and_degenerate_surfaces_cover_extreme_scales() {
    let a = mesh(&UNIT, &FACE);
    let plane = UNIT.map(|[x, y, _]| [x, y, 0.375]);
    check(a, mesh(&plane, &FACE), 0.375, 1e-10);
    check(a, mesh(&UNIT, &[0, 0, 1]), 1., 1e-10);
    check(a, mesh(&UNIT, &[0, 0, 0]), 1., 1e-10);
    for extent in [f32::MAX, 1e15, 1e-16, f32::from_bits(1)] {
        let points = [[extent, extent, extent], [-extent, extent, extent], [extent, -extent, extent]];
        let opposite = points.map(|[x, y, z]| [x, y, -z]);
        let length = 2. * f64::from(extent);
        check(mesh(&points, &FACE), mesh(&opposite, &FACE), length, length * 1e-8);
    }
    let thin = [[0., 0., 0.], [1., 0., 0.], [0.5, 1e-28, 0.]];
    check(mesh(&thin, &FACE), mesh(&thin, &[0, 1, 0]), 1e-28, 1e-10);
}

#[test]
fn reversed_diagonal_has_no_surface_error() {
    let p = [UNIT[0], UNIT[1], UNIT[2], [1., 1., 0.]];
    let a = mesh(&p, &[0, 1, 2, 1, 3, 2]);
    let b = mesh(&p, &[0, 1, 3, 0, 3, 2]);
    check(a, b, 0., 1e-10);
    let exacting = a.deviation(b, 1e-20, 32).unwrap();
    assert!(exacting.upper_m > 1e-20);
    assert_eq!(exacting.lower_m, 0.);
}

#[test]
fn the_two_faces_can_be_split_at_an_attribute_seam() {
    let p = [UNIT[0], UNIT[1], UNIT[2], [1., 1., 0.], [-0., 0., 0.], [1., 1., 0.]];
    let a = mesh(&p, &[0, 1, 2, 1, 3, 2]);
    let b = mesh(&p, &[0, 1, 3, 4, 5, 2]);
    let initial = a.deviation(b, 1e-10, 0).unwrap();
    assert!(initial.upper_m < 1e-10, "{initial:?}");
    assert_eq!(initial.splits, 0);
}

#[test]
fn a_shared_edge_does_not_fill_a_fold_or_a_recess() {
    // The midpoint of CD projects into ABC, at distance 1/sqrt(3).
    // Splitting CD there lets each half use one of ABC and ABD,
    // with its greatest distance at the midpoint. The opposite
    // triangulation has the same error by symmetry.
    let p = [[0., 0., 0.], [1., 1., 0.], [1., 0., 1.], [0., 1., 1.]];
    let ab = [0, 1, 2, 0, 1, 3];
    let cd = [0, 2, 3, 1, 2, 3];
    check(mesh(&p, &ab), mesh(&p, &cd), 1. / 3f64.sqrt(), 1e-8);

    // In the plane the diagonal CD can lie beyond the end of AB.
    // Its midpoint projects to the middle of BC (or BD).
    let p = [UNIT[0], UNIT[1], [2., 1., 0.], [2., -1., 0.]];
    check(mesh(&p, &ab), mesh(&p, &[0, 2, 3]), 0.5f64.sqrt(), 1e-8);
}

#[test]
fn differently_triangulated_flat_patches_meet_a_small_split_limit() {
    let mut points = Vec::new();
    let mut ids = Vec::new();
    for x in 0..=4 {
        for y in 0..=3 {
            points.push([x as f32 / 4., y as f32 / 3., 0.]);
            if x < 4 && y < 3 {
                let i = x * 4 + y;
                ids.extend([i, i + 1, i + 5, i + 5, i + 4, i]);
            }
        }
    }
    let square = [UNIT[0], UNIT[1], UNIT[2], [1., 1., 0.]];
    let a = mesh(&square, &[0, 1, 2, 1, 2, 3]);
    let b = mesh(&points, &ids);
    let result = a.deviation(b, 1e-3, 1024).unwrap();
    assert_eq!(result.lower_m, 0.);
    assert!(result.upper_m <= 1e-3, "{result:?}");
}

#[test]
fn a_hole_at_the_circumcentre_needs_an_interior_test() {
    let p = [[0., 0., 0.], [2., 0., 0.], [1., 2., 0.]];
    let a = mesh(&p, &FACE);
    let b = mesh(&p, &[0, 0, 0, 1, 1, 1, 2, 2, 2]);
    // The vertices have zero error. The circumcentre (1,3/4)
    // lies inside and is 5/4 from all three target points.
    let mut previous = f64::INFINITY;
    for limit in 0..=12 {
        let r = a.deviation(b, 1e-9, limit).unwrap();
        assert!(r.lower_m <= 1.25 && 1.25 <= r.upper_m && r.upper_m <= previous, "{r:?}");
        assert!(r.splits <= limit);
        if limit == 0 {
            assert!(r.upper_m - r.lower_m > 1e-9);
        }
        previous = r.upper_m;
    }
    check(a, b, 1.25, 1e-7);
}

#[test]
fn unrelated_components_and_sparse_indices_need_both_directions() {
    let mut p = vec![[f32::NAN; 3]; 8192];
    p[..3].copy_from_slice(&UNIT);
    p[8191] = [0., 0., 5.];
    check(mesh(&p, &[0, 1, 2, 8191, 8191, 8191]), mesh(&UNIT, &FACE), 5., 1e-10);
}

#[test]
fn the_tree_matches_independent_distances_to_closed_boxes() {
    // The boundary consists of twelve triangles, with both orderings
    // of each coordinate. Use the analytic distance to the six planes
    // inside and to the clamped point outside.
    let points = std::array::from_fn::<_, 8, _>(|i| [i as f32 % 2., (i / 2) as f32 % 2., (i / 4) as f32]);
    let mut ids = Vec::new();
    for a in [1, 2, 4] {
        let b = if a == 4 { 1 } else { a * 2 };
        for base in [0, 7 - a - b] {
            ids.extend([base, base + a, base + b, base + a, base + a + b, base + b]);
        }
    }
    let tree = Tree::new(mesh(&points, &ids), true);
    for i in 0..500 {
        let p = DVec3::from_array([17, 43, 71].map(|n| ((i * n) % 101) as f64 / 50. - 0.5));
        let near = tree.nearest(p);
        let q = (p - DVec3::splat(0.5)).abs() - DVec3::splat(0.5);
        let want = q.max(DVec3::ZERO).length() + q.max_element().min(0.).abs();
        assert!((near.lower - want).abs() < 1e-12 && (near.upper - want).abs() < 1e-12);
    }
}

#[test]
fn dense_independent_samples_agree_with_the_enclosure() {
    // Point targets on a unit triangle. Every point on the source
    // lies within sqrt(2)/128 of a sample. The reverse distance is zero.
    let a = mesh(&UNIT, &FACE);
    for seed in 0..7 {
        let points = std::array::from_fn::<_, 13, _>(|i| {
            let x = (i * 17 + seed * 3) % 65;
            let y = (i * i + seed * 11) % (65 - x);
            [x as f32 / 64., y as f32 / 64., 0.]
        });
        let indices = std::array::from_fn::<_, 39, _>(|i| (i / 3) as u32);
        let b = mesh(&points, &indices);
        let mut sample = 0f64;
        for i in 0..=128 {
            for j in 0..=128 - i {
                let nearest = points
                    .iter()
                    .map(|&[x, y, _]| {
                        let dx = f64::from(x) - f64::from(i) / 128.;
                        let dy = f64::from(y) - f64::from(j) / 128.;
                        dx.hypot(dy)
                    })
                    .fold(f64::INFINITY, f64::min);
                sample = sample.max(nearest);
            }
        }
        let fine = a.deviation(b, 1e-6, 4096).unwrap();
        assert!(fine.upper_m >= sample && fine.lower_m <= sample + 2f64.sqrt() / 128.);
        assert!(fine.upper_m - fine.lower_m <= 1e-6);
        for limit in [0, 1, 5, 50] {
            let r = b.deviation(a, 1e-4, limit).unwrap();
            assert!(r.lower_m <= fine.upper_m && fine.lower_m <= r.upper_m, "{r:?} vs {fine:?}");
        }
    }
}
