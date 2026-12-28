// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A repeatable CPU workload for a process timer. No window, assets,
//! upload, thread pool or simulation. A fixed sum guards the workload.
use osage_geometry::detail::{Level, Request, ResidentLevels, ViewBudget, ViewPlanner};
use std::hint::black_box;

fn main() {
    let levels = ResidentLevels::new(
        [(4, 2.), (12, 0.5), (28, 0.125), (72, 0.)].into_iter().enumerate().map(|(key, (triangles, error))| Level {
            key,
            triangles,
            error,
        }),
    )
    .unwrap();
    let mut planner = ViewPlanner::default();
    let mut requests = [Request { levels: &levels, pixels_per_unit: 0., previous: None }; 128];
    let mut total = 0usize;
    for frame in 0..4096 {
        for (i, request) in requests.iter_mut().enumerate() {
            request.pixels_per_unit = ((frame + i * 19) % 512) as f64 / 32.;
        }
        let budget = ViewBudget { triangles: 4200, target_px: 1., retention: 1.25 };
        let plan = planner.select(black_box(&requests), budget).unwrap();
        assert!(plan.triangles <= budget.triangles);
        total += plan.triangles;
        for (request, choice) in requests.iter_mut().zip(plan.choices) {
            request.previous = Some(choice.key);
        }
    }
    assert_eq!(total, 17_195_936);
    println!("{total}");
}
