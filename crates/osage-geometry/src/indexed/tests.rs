// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use std::cell::Cell;

// A flat panel with a point on one edge at level 2. Level 1 is absent.
struct Panel<'a> {
    offset: u32,
    samples: &'a Cell<usize>,
    patterns: &'a Cell<usize>,
    invalid: bool,
}

impl NestedSurface for Panel<'_> {
    type Vertex = u32;
    type Topology = (u8, u8);

    fn vertex_count(&self, detail: u8) -> Option<usize> {
        match detail {
            0 => Some(3),
            2 => Some(4),
            _ => None,
        }
    }

    fn topology(&self, source: u8, detail: u8) -> Option<((u8, u8), usize)> {
        Some(((source, detail), self.vertex_count(detail)? - 2))
    }

    fn write_vertices(&self, source: u8, mut emit: impl FnMut(u32)) {
        self.samples.set(self.samples.get() + 1);
        for v in 0..self.vertex_count(source).unwrap() {
            emit(self.offset + v as u32);
        }
    }

    fn write_triangles(&self, _: u8, detail: u8, mut emit: impl FnMut([u32; 3])) {
        self.patterns.set(self.patterns.get() + 1);
        if self.invalid {
            emit([0, 1, 4]);
        } else if detail == 0 {
            emit([0, 1, 2]);
        } else {
            emit([0, 1, 3]);
            emit([0, 3, 2]);
        }
    }
}

#[test]
fn charge_shared_payload_once_and_every_placement_in_selection_order() {
    let samples = Cell::new(0);
    let patterns = Cell::new(0);
    let surfaces = [10, 20, 30].map(|offset| Panel { offset, samples: &samples, patterns: &patterns, invalid: false });
    let views = [(2, 0), (0, 2), (2, 2), (0, 0), (0, 0)];
    let bytes = 5 * 16 + 8 * 4 + 9 * 4;
    assert!(indexed_levels(&surfaces, &views, bytes - 1, 7).is_none());
    assert!(indexed_levels(&surfaces, &views, bytes, 6).is_none());
    assert!(indexed_levels(&surfaces, &[(0, 1), (0, 2)], bytes, 7).is_none());
    assert!(indexed_levels(&surfaces, &[(3, 0)], bytes, 7).is_none());
    assert_eq!((samples.get(), patterns.get()), (0, 0));

    let batch = indexed_levels(&surfaces, &views, bytes, 7).unwrap();
    assert_eq!((samples.get(), patterns.get()), (2, 2));
    assert_eq!(batch.resident_bytes(), bytes);
    assert_eq!(batch.triangles(), 7);
    assert_eq!(batch.draws()[0].first_index, batch.draws()[3].first_index);
    assert_eq!(batch.draws()[3], batch.draws()[4]);
    assert_eq!(batch.draw(0), Some((&[30, 31, 32, 33][..], &[0, 1, 2][..])));
    assert_eq!(batch.draw(1), Some((&[10, 11, 12, 13][..], &[0, 1, 3, 0, 3, 2][..])));
    assert!(batch.draw(5).is_none());
    let next = indexed_levels(&surfaces, &[(2, 0)], bytes, 1).unwrap();
    assert_eq!(next.vertices(), [30, 31, 32]);
    assert_eq!(indexed_levels(&surfaces, &[], 0, 0).unwrap().resident_bytes(), 0);
}

#[test]
fn a_bad_index_cannot_address_an_adjacent_surface() {
    let samples = Cell::new(0);
    let patterns = Cell::new(0);
    let surfaces = [true, false].map(|invalid| Panel { offset: 0, samples: &samples, patterns: &patterns, invalid });
    assert!(indexed_levels(&surfaces, &[(0, 0), (1, 0)], usize::MAX, usize::MAX).is_none());
    assert_eq!(samples.get(), 0);
}

// A faulty producer can reuse a key with inconsistent dimensions, or
// emit a different number of vertices than the reservation promised.
#[derive(Clone, Copy)]
struct Report {
    vertices: usize,
    triangles: usize,
    written: Option<usize>,
}

impl NestedSurface for Report {
    type Vertex = u32;
    type Topology = ();

    fn vertex_count(&self, _: u8) -> Option<usize> {
        Some(self.vertices)
    }
    fn topology(&self, _: u8, _: u8) -> Option<((), usize)> {
        Some(((), self.triangles))
    }
    fn write_triangles(&self, _: u8, _: u8, mut emit: impl FnMut([u32; 3])) {
        assert!(self.written.is_some(), "inconsistent dimensions must fail before sampling");
        emit([0, 1, 2]);
    }
    fn write_vertices(&self, _: u8, mut emit: impl FnMut(u32)) {
        for i in 0..self.written.unwrap() {
            emit(i as u32);
        }
    }
}

#[test]
fn shared_patterns_require_consistent_vertex_and_triangle_counts() {
    let a = Report { vertices: 3, triangles: 1, written: None };
    for b in [Report { vertices: 4, ..a }, Report { triangles: 2, ..a }] {
        assert!(indexed_levels(&[a, b], &[(0, 0), (1, 0)], usize::MAX, 3).is_none());
    }
}

#[test]
fn too_few_or_too_many_vertices_cannot_escape_as_a_batch() {
    for count in [2, 3, 4] {
        let surface = Report { vertices: 3, triangles: 1, written: Some(count) };
        let batch = indexed_levels(&[surface], &[(0, 0)], usize::MAX, 1);
        assert_eq!(batch.is_some(), count == 3);
    }
}
