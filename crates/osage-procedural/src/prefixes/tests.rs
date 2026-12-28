// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use crate::{IndexedDraw, indexed_levels};
use std::cell::RefCell;

fn sample_plan() -> VertexPrefixes {
    VertexPrefixes::new(10, vec![vec![9, 2, 7], vec![5, 9, 2, 2, 7, 5], vec![9, 3, 7]]).unwrap()
}

#[test]
fn first_use_order_is_stable_even_when_the_lists_are_not_nested() {
    let plan = sample_plan();
    assert_eq!(plan.samples(0).unwrap(), [9, 2, 7]);
    assert_eq!(plan.samples(1).unwrap(), [9, 2, 7, 5]);
    assert_eq!(plan.samples(2).unwrap(), [9, 2, 7, 5, 3]);
    assert_eq!(plan.indices(0).unwrap(), [0, 1, 2]);
    assert_eq!(plan.indices(1).unwrap(), [3, 0, 1, 1, 2, 3]);
    assert_eq!(plan.indices(2).unwrap(), [0, 4, 2]);
    let first = plan.bind(|i| i);
    assert!(first.topology(0, 1).is_none());
    assert!(first.topology(2, 0).is_some());
    assert!(first.topology(3, 0).is_none());
    assert!(plan.samples(3).is_none());
    assert!(plan.indices(3).is_none());
}

#[test]
fn sampling_waits_for_both_budgets_and_uses_only_the_highest_selected_prefix() {
    let plan = sample_plan();
    let seen = RefCell::new(Vec::new());
    let surfaces = [plan.bind(|i| {
        seen.borrow_mut().push(i);
        // Equal positions with different material samples.
        ([0u16; 3], i as u16)
    })];
    let selections = [(0, 1), (0, 0), (0, 1)];
    let bytes = 4 * 8 + 9 * 4 + 3 * size_of::<IndexedDraw>();
    assert!(indexed_levels(&surfaces, &selections, bytes - 1, 5).is_none());
    assert!(indexed_levels(&surfaces, &selections, bytes, 4).is_none());
    assert!(indexed_levels(&surfaces, &[(0, 0), (0, 3)], usize::MAX, 9).is_none());
    assert!(seen.borrow().is_empty());
    let batch = indexed_levels(&surfaces, &selections, bytes, 5).unwrap();
    assert_eq!(batch.resident_bytes(), bytes);
    assert_eq!(batch.triangles(), 5);
    assert_eq!(seen.into_inner(), [9, 2, 7, 5]);
    assert_eq!(batch.draws()[0], batch.draws()[2]);
    let (vertices, ids) = batch.draw(1).unwrap();
    assert_eq!(ids.iter().map(|&i| vertices[i as usize].1).collect::<Vec<_>>(), [9, 2, 7]);
}

#[test]
fn a_shared_plan_keeps_payloads_distinct_and_only_combines_compatible_patterns() {
    let plan = sample_plan();
    let other = sample_plan();
    let source = |seed| move |i| [seed, i];
    let surfaces = [plan.bind(source(1)), plan.bind(source(2)), other.bind(source(3))];
    let draws = [(1, 0), (0, 0), (2, 0)];
    let shared = indexed_levels(&surfaces, &draws, usize::MAX, 3).unwrap();
    assert_eq!(shared.vertices().len(), 9);
    assert_eq!(shared.indices().len(), 6);
    for (i, &seed) in [2, 1, 3].iter().enumerate() {
        let (vertices, _) = shared.draw(i).unwrap();
        assert_eq!(vertices, [[seed, 9], [seed, 2], [seed, 7]]);
    }
    let different = indexed_levels(&surfaces, &[(0, 0), (0, 1), (1, 0)], usize::MAX, 4).unwrap();
    assert_eq!(different.vertices().len(), 7);
    assert_eq!(different.indices().len(), 12);
    assert_eq!(different.draws()[0].vertex_count, 4);
    assert_eq!(different.draws()[2].vertex_count, 3);
}

#[test]
fn sparse_address_spaces_depend_on_referenced_samples() {
    let top = u32::MAX - 1;
    let plan = VertexPrefixes::new(u32::MAX as usize, vec![vec![top, 42, 1], vec![1, 42, top]]).unwrap();
    assert_eq!(plan.samples(1).unwrap(), [top, 42, 1]);
    assert_eq!(plan.indices(1).unwrap(), [2, 1, 0]);
    assert!(VertexPrefixes::new(u32::MAX as usize, vec![vec![0, 1, u32::MAX]]).is_none());
}

#[test]
fn empty_draws_and_the_last_detail_are_addressable() {
    let mut lists = vec![vec![]; 256];
    lists[255] = vec![0, 1, 2];
    let plan = VertexPrefixes::new(3, lists).unwrap();
    assert!(plan.samples(254).unwrap().is_empty());
    assert_eq!(plan.samples(255).unwrap(), [0, 1, 2]);
    let empty =
        indexed_levels(&[plan.bind(|_| -> u32 { panic!() })], &[(0, 254)], size_of::<IndexedDraw>(), 0).unwrap();
    assert!(empty.vertices().is_empty());
    assert!(empty.indices().is_empty());
    assert_eq!(empty.draws().len(), 1);
}

#[test]
fn invalid_lists_fail_before_any_plan_escapes() {
    assert!(VertexPrefixes::new(3, vec![]).is_none());
    assert!(VertexPrefixes::new(3, vec![vec![]; 257]).is_none());
    assert!(VertexPrefixes::new(3, vec![vec![0, 1, 2], vec![0, 1]]).is_none());
    assert!(VertexPrefixes::new(3, vec![vec![0, 1, 2], vec![0, 1, 3]]).is_none());
    assert!(VertexPrefixes::new(0, vec![vec![0, 0, 0]]).is_none());
    if usize::BITS > 32 {
        assert!(VertexPrefixes::new(usize::MAX, vec![vec![]]).is_none());
    }
}

#[test]
fn dense_and_sparse_remaps_match_a_linear_search_across_all_levels() {
    // At some levels an earlier triangle is absent. Its addresses
    // must keep their slots when they reappear in another order.
    let mut next = 37u32;
    let lists: Vec<Vec<u32>> = (0..256)
        .map(|level| {
            (0..3 * (level % 7))
                .map(|_| {
                    next = next.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    (next >> 19) % 103
                })
                .collect()
        })
        .collect();
    let dense = VertexPrefixes::new(103, lists.clone()).unwrap();
    let sparse = VertexPrefixes::new(u32::MAX as usize, lists.clone()).unwrap();
    let mut order = Vec::new();
    for (level, original) in lists.iter().enumerate() {
        let detail = level as u8;
        let mut expected = Vec::new();
        for &id in original {
            if !order.contains(&id) {
                order.push(id);
            }
            expected.push(order.iter().position(|&x| x == id).unwrap() as u32);
        }
        for plan in [&dense, &sparse] {
            assert_eq!(plan.samples(detail).unwrap(), order);
            assert_eq!(plan.indices(detail).unwrap(), expected);
        }
    }
    assert_eq!(order.len(), 103);
}
