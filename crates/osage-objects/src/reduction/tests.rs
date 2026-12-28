// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

const POINTS: [[f32; 3]; 6] = [[1., 0., 0.], [0., 1., 0.], [-1., 0., 0.], [0., -1., 0.], [0., 0., 1.], [0., 0., -1.]];
const FACES: [u32; 24] = [0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4, 1, 0, 5, 2, 1, 5, 3, 2, 5, 0, 3, 5];

fn shape<'a>(positions: &'a [[f32; 3]], indices: &'a [u32]) -> VisualSurface<'a> {
    VisualSurface { positions, indices }
}

fn octahedron() -> VisualSurface<'static> {
    shape(&POINTS, &FACES)
}

#[test]
fn successive_limits_reuse_only_previous_vertices_and_stop_at_a_tetrahedron() {
    let source = octahedron();
    let result = source.closed_levels(&[7, 6, 5, 3], None).unwrap();
    assert_eq!(result.iter().map(|ids| ids.len() / 3).collect::<Vec<_>>(), [6, 6, 4]);
    assert_eq!(result[0], result[1]);
    assert_eq!(source.closed_levels(&[4], None).unwrap(), result[2..]);
    for ids in &result {
        let surface = shape(&POINTS, ids);
        assert!(Surface::new(surface, None).is_some());
        assert!(source.deviation(surface, 0.05, 1000).unwrap().upper_m > 0.);
    }
    assert!(result[2].iter().all(|i| result[1].contains(i)));
    assert!(shape(&POINTS, &result[2]).closed_levels(&[2], None).unwrap().is_empty());
}

#[test]
fn rejected_inputs_and_limits_are_distinct_from_an_unattainable_target() {
    for limits in [&[][..], &[8], &[0], &[6, 0], &[4, 6], &[6, 6]] {
        assert!(octahedron().closed_levels(limits, None).is_none());
    }
    for bad in [&[][..], &FACES[1..], &FACES[3..], &[0, 1, 2, 0, 2, 1]] {
        assert!(Surface::new(shape(&POINTS, bad), None).is_none());
    }
    for index in [1, 4, u32::MAX] {
        let mut ids = FACES;
        ids[0] = index;
        assert!(shape(&POINTS, &ids).closed_levels(&[4], None).is_none());
    }
    let mut reversed = FACES;
    reversed.swap(0, 1);
    assert!(shape(&POINTS, &reversed).closed_levels(&[4], None).is_none());
    let mut duplicated = FACES.to_vec();
    duplicated.extend_from_slice(&FACES[..3]);
    assert!(shape(&POINTS, &duplicated).closed_levels(&[4], None).is_none());
    let mut p = POINTS;
    p[4] = [2., -1., 0.];
    assert!(shape(&p, &FACES).closed_levels(&[4], None).is_none());
    p[4] = [f32::INFINITY, 0., 0.];
    assert!(shape(&p, &FACES).closed_levels(&[4], None).is_none());
    let mut uv = [[0.; 2]; 6];
    assert!(octahedron().closed_levels(&[4], Some(&uv[..5])).is_none());
    uv[3][0] = f32::NAN;
    assert!(octahedron().closed_levels(&[4], Some(&uv)).is_none());
}

#[test]
fn a_common_third_neighbour_makes_an_equatorial_edge_illegal() {
    // The triangular bipyramid has three edges between equatorial
    // vertices. Contracting one would join two pairs of faces.
    let points = [POINTS[0], POINTS[1], POINTS[2], POINTS[4], POINTS[5]];
    let ids = [0, 1, 3, 1, 2, 3, 2, 0, 3, 1, 0, 4, 2, 1, 4, 0, 2, 4];
    let mut m = Surface::new(shape(&points, &ids), None).unwrap();
    assert!(m.validate(0, 1).is_none());
    assert!(m.validate(1, 0).is_none());
}

#[test]
fn nearly_touching_components_remain_separate_but_a_pinched_vertex_is_invalid() {
    let mut positions = POINTS.to_vec();
    let mut triangles = FACES.to_vec();
    triangles.extend(FACES.map(|i| i + 6));
    let offset = 2. + 2. * f32::EPSILON;
    positions.extend(POINTS.map(|[x, y, z]| [x + offset, y, z]));
    let levels = shape(&positions, &triangles).closed_levels(&[8, 6], None).unwrap();
    assert_eq!(levels.len(), 1);
    let used = &levels[0];
    assert_eq!(used.len(), 24);
    assert!(used[..12].iter().all(|&i| i < 6));
    assert!(used[12..].iter().all(|&i| i >= 6));
    positions[8] = [1., -0., 0.];
    assert!(shape(&positions, &triangles).closed_levels(&[8], None).is_none());
}

#[test]
fn the_two_sides_of_a_seam_keep_their_own_indices() {
    let mut points = POINTS.to_vec();
    points.extend(POINTS[..4].iter().map(|&[x, y, _]| [x, y, -0.]));
    let mut faces = FACES;
    for i in &mut faces[12..] {
        if *i < 4 {
            *i += 6;
        }
    }
    let mut uv: Vec<_> =
        points.iter().enumerate().map(|(i, &[x, y, _])| if i >= 6 || i == 5 { [4. - x, y] } else { [x, y] }).collect();
    uv[4] = [-0.2, 0.];
    uv[5] = [4.2, 0.];
    let mut m = Surface::new(shape(&points, &faces), Some(&uv)).unwrap();
    let sides = m.validate(0, 1).unwrap();
    assert_eq!(sides.map(|(i, v)| (i, v.raw)), [(0, 1), (6, 7)]);
    m.collapse(0, 1, sides, &mut BinaryHeap::new());
    let out: Vec<_> = m.faces.iter().filter(|f| f[0].point != NONE).flat_map(|f| f.map(|c| c.raw)).collect();
    assert_eq!(out.len(), 18);
    assert!(out[..9].iter().all(|&i| (1..=4).contains(&i)));
    assert!(out[9..].iter().all(|&i| i == 5 || i >= 7));

    // Join the two destination corners on only one side of the edge.
    for i in &mut faces {
        if *i == 7 {
            *i = 1;
        }
    }
    let mut partial = Surface::new(shape(&points, &faces), None).unwrap();
    assert!(partial.validate(0, 1).is_none());
    assert!(partial.validate(1, 0).is_none());
}

#[test]
fn corners_missing_a_matching_destination_prevent_a_collapse() {
    // A hard-edged model with distinct raw vertices at every corner.
    let p = FACES.map(|i| POINTS[i as usize]);
    let ids: Vec<_> = (0..24).collect();
    assert!(shape(&p, &ids).closed_levels(&[6], None).unwrap().is_empty());
}

#[test]
fn check_the_orientation_of_surviving_faces_in_both_spaces() {
    let mut m = Surface::new(octahedron(), None).unwrap();
    assert!(m.validate(0, 1).is_some());
    let mut points = POINTS;
    points[1] = [-1., 0.2, 0.];
    let mut folded = Surface::new(shape(&points, &FACES), None).unwrap();
    assert!(folded.validate(0, 1).is_none());
    let mut uv = [[1., 0.], [-1., 0.], [2., 1.], [0., 1.], [0., 0.], [0., 0.]];
    for x in [-1., 0.] {
        uv[1][0] = x;
        let mut mirrored = Surface::new(octahedron(), Some(&uv)).unwrap();
        assert!(mirrored.validate(0, 1).is_none());
    }
}

#[test]
fn translation_and_unused_attributes_do_not_change_the_sequence() {
    let limits = [6, 4];
    let reference = octahedron().closed_levels(&limits, None).unwrap();
    let mut p = POINTS.map(|v| v.map(|x| 4_194_304. + x)).to_vec();
    p.push([f32::NAN; 3]);
    let mut uv = [[0.; 2]; 7];
    uv[6] = [f32::INFINITY; 2];
    let shifted = shape(&p, &FACES);
    assert_eq!(shifted.closed_levels(&limits, Some(&uv)).unwrap(), reference);
    assert_eq!(shifted.closed_levels(&limits, None).unwrap(), reference);
}

fn bipyramid(count: u32) -> (Vec<[f32; 3]>, Vec<u32>) {
    let mut p = vec![[0., 0., 1.], [0., 0., -1.]];
    let mut indices = Vec::new();
    for i in 0..count {
        let angle = std::f64::consts::TAU * f64::from(i) / f64::from(count);
        p.push([angle.cos() as f32, angle.sin() as f32, 0.]);
        let a = i + 2;
        let b = (i + 1) % count + 2;
        indices.extend([0, a, b, 1, b, a]);
    }
    (p, indices)
}

#[test]
fn a_large_fan_can_be_reduced_unless_the_corners_are_split() {
    let (p, ids) = bipyramid(256);
    let limits = [256, 4, 2];
    let levels = shape(&p, &ids).closed_levels(&limits, None).unwrap();
    assert_eq!(levels.len(), 2);
    assert_eq!(levels[0].len(), 256 * 3);
    assert_eq!(levels[1].len(), 4 * 3);
    for indices in levels {
        assert!(Surface::new(shape(&p, &indices), None).is_some());
    }

    let flat: Vec<_> = ids.iter().map(|&i| p[i as usize]).collect();
    let raw: Vec<_> = (0..ids.len() as u32).collect();
    assert!(shape(&flat, &raw).closed_levels(&limits, None).unwrap().is_empty());
}

#[test]
fn planar_faces_and_equal_costs_keep_the_hole_open() {
    // A hollow box has a square tunnel. Adjacent walls share their
    // corners. Several edges of each face have identical costs.
    let mut p = Vec::new();
    for (z, radius) in [(1., 2.), (1., 1.), (-1., 1.), (-1., 2.)] {
        for [x, y] in [[1., 1.], [-1., 1.], [-1., -1.], [1., -1.]] {
            p.push([radius * x, radius * y, z]);
        }
    }
    let mut ids = Vec::new();
    for i in 0..4 {
        for j in 0..4 {
            let at = |i: u32, j: u32| (i % 4) * 4 + j % 4;
            let (a, b) = (at(i, j), at(i, j + 1));
            let (c, d) = (at(i + 1, j + 1), at(i + 1, j));
            ids.extend([a, b, c, a, c, d]);
        }
    }

    let source = shape(&p, &ids);
    let levels = source.closed_levels(&[30, 28, 12], None).unwrap();
    assert_eq!(levels.len(), 2);
    for out in &levels {
        let surface = Surface::new(shape(&p, out), None).unwrap();
        // Each edge occurs twice. V - E + F stays zero on a torus.
        assert_eq!(2 * surface.vertices.len(), surface.faces.len());
    }
    assert_eq!(levels, source.closed_levels(&[30, 28], None).unwrap());
}
