// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use crate::{NestedSurface, indexed_levels};
use std::cell::Cell;

fn levels(costs: &[(usize, f64)]) -> ResidentLevels {
    ResidentLevels::new(costs.iter().enumerate().map(|(key, &(triangles, error))| Level { key, triangles, error }))
        .unwrap()
}

fn view(levels: &ResidentLevels, pixels_per_unit: f64) -> Request<'_> {
    Request { levels, pixels_per_unit, previous: None }
}

const BUDGET: ViewBudget = ViewBudget { triangles: 12, target_px: 1., retention: 1. };

#[test]
fn eliminate_dominated_levels_without_changing_keys() {
    let m = levels(&[(20, 0.), (6, 2.), (3, 5.), (12, 4.), (9, 2.), (3, 6.), (20, -0.)]);
    assert_eq!(m.levels().iter().map(|l| l.key).collect::<Vec<_>>(), [2, 1, 0]);
    let mut reversed = m.levels().to_vec();
    reversed.reverse();
    assert_eq!(ResidentLevels::new(reversed).unwrap().levels(), m.levels());
    assert!(ResidentLevels::new([]).is_none());
    let base = m.levels()[0];
    assert!(ResidentLevels::new([base, Level { error: 0., ..base }]).is_none());
    assert!(ResidentLevels::new([Level { triangles: 0, ..base }]).is_none());
    for error in [f64::NAN, -1., f64::INFINITY] {
        assert!(ResidentLevels::new([Level { error, ..base }]).is_none());
    }
}

#[test]
fn exact_floor_and_overflow_never_return_a_partial_plan() {
    let l = levels(&[(6, 0.3), (10, 0.)]);
    let inputs = [view(&l, 10.); 2];
    let mut p = ViewPlanner::default();
    assert_eq!(
        p.select(&inputs, ViewBudget { triangles: 11, ..BUDGET }).unwrap_err(),
        PlanError::BelowMinimum { triangles: 12 }
    );
    let floor = p.select(&inputs, BUDGET).unwrap();
    assert_eq!(floor.triangles, 12);
    assert_eq!(floor.choices.len(), 2);
    let giant = levels(&[(usize::MAX, 0.)]);
    assert_eq!(p.select(&[view(&giant, 1.); 2], BUDGET).unwrap_err(), PlanError::TriangleOverflow);
    assert_eq!(p.select(&[], BUDGET).unwrap().triangles, 0);
    let full = p.select(&inputs, ViewBudget { triangles: 20, ..BUDGET }).unwrap();
    assert_eq!(full.triangles, 20);
    assert_eq!(full.worst_px, 0.);
}

#[test]
fn infinite_pixel_target_is_invalid_even_for_an_empty_view() {
    let budget = ViewBudget { target_px: f64::INFINITY, ..BUDGET };
    assert_eq!(ViewPlanner::default().select(&[], budget).unwrap_err(), PlanError::InvalidBudget);
}

#[test]
fn projections_near_the_eye_preserve_exact_representations() {
    let l = levels(&[(2, 0.25), (4, 0.125), (6, 0.)]);
    let mut p = ViewPlanner::default();
    let near = view(&l, f64::INFINITY);
    let plan = p.select(&[near, view(&l, 0.)], BUDGET).unwrap();
    assert_eq!(plan.choices[0].key, 2);
    assert_eq!(plan.choices[1].key, 0);
    assert_eq!(plan.worst_px, 0.);
    for bad in [f64::NAN, -1., f64::NEG_INFINITY] {
        assert_eq!(
            p.select(&[near, view(&l, bad)], BUDGET).unwrap_err(),
            PlanError::InvalidProjection { placement: 1 }
        );
    }
    for (target_px, retention) in [(-0.1, 1.), (1., 0.99), (f64::NAN, 1.), (1., f64::INFINITY)] {
        assert_eq!(
            p.select(&[near], ViewBudget { target_px, retention, ..BUDGET }).unwrap_err(),
            PlanError::InvalidBudget
        );
    }
}

#[test]
fn previous_fine_choice_holds_only_within_the_band_and_after_mandatory_steps() {
    let l = levels(&[(4, 1.), (8, 0.)]);
    let mut p = ViewPlanner::default();
    let held = Request { previous: Some(1), ..view(&l, 0.9) };
    let other_view = view(&l, 0.9);
    let budget = ViewBudget { retention: 1.25, ..BUDGET };
    let plan = p.select(&[other_view, held], budget).unwrap();
    assert_eq!((plan.choices[0].key, plan.choices[1].key), (0, 1));
    let plan = p.select(&[held, view(&l, 1.1)], budget).unwrap();
    assert_eq!((plan.choices[0].key, plan.choices[1].key), (0, 1));
    let reset = Request { previous: Some(42), ..held };
    let far = Request { pixels_per_unit: 0.8, ..held };
    assert_eq!(p.select(&[far, reset], budget).unwrap().triangles, 8);
    assert_eq!(p.select(&[held], BUDGET).unwrap().triangles, 4);
    assert_eq!(p.select(&[other_view], budget).unwrap().triangles, 4);
}

#[test]
fn equal_errors_favour_previous_then_cheaper_then_earlier() {
    let a = levels(&[(2, 1.), (8, 0.)]);
    let b = levels(&[(2, 1.), (6, 0.)]);
    let mut p = ViewPlanner::default();
    let cheap = view(&b, 3.);
    let expensive = view(&a, 3.);
    let retained = Request { previous: Some(1), ..expensive };
    let plan = p.select(&[expensive, cheap, cheap], BUDGET).unwrap();
    assert_eq!(plan.choices.iter().map(|c| c.key).collect::<Vec<_>>(), [0, 1, 0]);
    let plan = p.select(&[cheap, cheap, retained], BUDGET).unwrap();
    assert_eq!(plan.choices.iter().map(|c| c.key).collect::<Vec<_>>(), [0, 0, 1]);
}

#[test]
fn all_small_ceilings_match_exhaustive_minimax_even_when_one_upgrade_blocks() {
    let a = levels(&[(12, 0.), (2, 0.7), (3, 2.), (7, 0.2)]);
    let b = levels(&[(3, 1.), (4, 0.6), (9, 0.1)]);
    let mut planner = ViewPlanner::default();
    let mut cases = 0;
    for x in [0., 1., 3., 12.] {
        for y in [0.2, 1., 2., 8.] {
            for z in [0.3, 1.5, 6.] {
                let inputs = [view(&a, x), Request { previous: Some(2), ..view(&b, y) }, view(&a, z)];
                for target_px in [0., 0.5, 1., 2.] {
                    for triangles in 7..=33 {
                        let plan =
                            planner.select(&inputs, ViewBudget { triangles, target_px, retention: 1.3 }).unwrap();
                        assert_eq!(plan.choices.len(), inputs.len());
                        assert!(plan.triangles <= triangles);
                        assert_eq!(plan.triangles, plan.choices.iter().map(|c| c.triangles).sum::<usize>());
                        let mut best = f64::INFINITY;
                        for i in a.levels() {
                            for j in b.levels() {
                                for k in a.levels() {
                                    if i.triangles + j.triangles + k.triangles <= triangles {
                                        best = best.min(target_px.max(x * i.error).max(y * j.error).max(z * k.error));
                                    }
                                }
                            }
                        }
                        assert_eq!(plan.worst_px.max(target_px), best);
                        cases += 1;
                    }
                }
            }
        }
    }
    assert_eq!(cases, 5184);
}

// Two resolutions of one panel. Both index lists address the same vertices.
struct Panel(Cell<usize>);

impl NestedSurface for Panel {
    type Vertex = u32;
    type Topology = u8;
    fn vertex_count(&self, detail: u8) -> Option<usize> {
        [3, 4].get(detail as usize).copied()
    }
    fn topology(&self, source: u8, detail: u8) -> Option<(u8, usize)> {
        (source == 1 && detail <= 1).then_some((detail, usize::from(detail) + 1))
    }
    fn write_vertices(&self, _: u8, emit: impl FnMut(u32)) {
        self.0.set(self.0.get() + 1);
        (0..4).for_each(emit);
    }
    fn write_triangles(&self, _: u8, detail: u8, mut emit: impl FnMut([u32; 3])) {
        emit([0, 1, 2]);
        if detail == 1 {
            emit([1, 3, 2]);
        }
    }
}

#[test]
fn two_placements_trade_detail_without_another_sample_or_upload() {
    let panels = [Panel(Cell::new(0))];
    let batch = indexed_levels(&panels, &[(0, 1), (0, 0)], 84, 3).unwrap();
    assert_eq!(batch.resident_bytes(), 84);
    let desc = batch.draws().to_vec();
    drop(batch);
    assert!(ResidentLevels::indexed(&desc, [(2, 0.)]).is_none());
    let bad = IndexedDraw { index_count: 7, ..desc[0] };
    assert!(ResidentLevels::indexed(&[bad], [(0, 0.)]).is_none());
    let panel = ResidentLevels::indexed(&desc, [(0, 0.), (1, 0.1)]).unwrap();
    let mut planner = ViewPlanner::default();
    let limited = ViewBudget { triangles: 3, ..BUDGET };
    for (a, b, fine) in [(100., 2., 0), (2., 100., 1), (100., 2., 0)] {
        let plan = planner.select(&[view(&panel, a), view(&panel, b)], limited).unwrap();
        assert_eq!(plan.choices[fine].key, 0);
        assert_eq!(plan.choices[1 - fine].key, 1);
        assert_eq!(plan.triangles, 3);
        assert_eq!(plan.worst_px, 0.2); // One shared choice would leave 10 px.
        assert_eq!(desc[plan.choices[fine].key].index_count, 6);
    }
    assert_eq!(panels[0].0.get(), 1);
}
