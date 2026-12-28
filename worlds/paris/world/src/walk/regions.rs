// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Conservative floor connectivity for pedestrian routing. A positive result still needs
//! a swept-footprint path through the region.

use super::{STEP, Walk, grid_rounding};
use std::ops::Range;

/// A horizontal run of candidate centre cells whose consecutive heights are within stepping distance.
#[derive(Clone, Debug)]
struct Run {
    columns: Range<usize>,
    region: usize,
}

#[derive(Clone, Debug)]
pub(super) struct FloorRegions {
    rows: Vec<usize>,
    runs: Vec<Run>,
}

impl FloorRegions {
    pub(super) fn build(walk: &Walk) -> Self {
        let candidates = possible_centres(walk);
        let mut runs: Vec<Run> = Vec::new();
        let mut rows = vec![0];
        let mut parents = Vec::new();
        let mut top = std::borrow::Cow::Borrowed(&[][..]);
        for z in 0..walk.rows {
            let start = z * walk.columns;
            let row = walk.heights.row(start..start + walk.columns);
            let possible = &candidates[start..start + walk.columns];
            let mut previous = if z > 0 { rows[z - 1] } else { 0 };
            let mut x = 0;
            while x < row.len() {
                let left = x;
                x += 1;
                if !possible[left] {
                    continue;
                }
                while x < row.len() && possible[x] && (row[x] - row[x - 1]).abs() <= STEP {
                    x += 1;
                }
                let columns = left..x;
                let id = runs.len();
                parents.push(id);
                // Keep all runs in the preceding row that touch this one, including diagonals.
                while previous < rows[z] && runs[previous].columns.end < left {
                    previous += 1;
                }
                for above in &runs[previous..rows[z]] {
                    if above.columns.start > x {
                        break;
                    }
                    if touch_within_step(&row, &columns, &top, &above.columns) {
                        let a = root(&mut parents, id);
                        let b = root(&mut parents, above.region);
                        parents[a] = b;
                    }
                }
                runs.push(Run { columns, region: id });
            }
            top = row;
            rows.push(runs.len());
        }
        for run in &mut runs {
            run.region = root(&mut parents, run.region);
        }
        Self { rows, runs }
    }

    fn region(&self, (x, z): (usize, usize)) -> Option<usize> {
        let row = &self.runs[self.rows[z]..self.rows[z + 1]];
        let run = row.get(row.partition_point(|r| r.columns.end <= x))?;
        (x >= run.columns.start).then_some(run.region)
    }

    pub(super) fn connected(&self, a: (usize, usize), b: (usize, usize)) -> bool {
        self.region(a).is_some_and(|region| Some(region) == self.region(b))
    }
}

/// A disc needs at least its diameter of continuous floor through its centre
/// on both axes. Measure each span on the original floor: cells that cannot
/// host a centre can still support the outer part of the disc.
fn possible_centres(walk: &Walk) -> Vec<bool> {
    let mut possible: Vec<_> = walk.heights.iter().map(|h| h.is_finite()).collect();
    let diameter = 2. * walk.radius - grid_rounding(walk.cell, walk.columns, walk.rows, walk.origin);
    if walk.cell >= diameter {
        return possible;
    }
    let mut remove_short = |start: usize, stride: usize, count: usize| {
        let mut first = 0;
        for i in 0..=count {
            if i < count && walk.heights[start + i * stride].is_finite() {
                continue;
            }
            if ((i - first) as f32) * walk.cell < diameter {
                for j in first..i {
                    possible[start + j * stride] = false;
                }
            }
            first = i + 1;
        }
    };
    for z in 0..walk.rows {
        remove_short(z * walk.columns, 1, walk.columns);
    }
    for x in 0..walk.columns {
        remove_short(x, walk.columns, walk.rows);
    }
    possible
}

/// Geometry within two runs can slope. Check the actual heights at their shared boundary.
fn touch_within_step(row: &[f32], run: &Range<usize>, top: &[f32], above: &Range<usize>) -> bool {
    let left = run.start.max(above.start.saturating_sub(1));
    let right = run.end.min(above.end.saturating_add(1));
    (left..right).any(|x| {
        let neighbours = above.start.max(x.saturating_sub(1))..above.end.min(x.saturating_add(2));
        top[neighbours].iter().any(|&h| (h - row[x]).abs() <= STEP)
    })
}

fn root(parents: &mut [usize], mut i: usize) -> usize {
    while parents[i] != i {
        parents[i] = parents[parents[i]];
        i = parents[i];
    }
    i
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::math::{Vec2, Vec3};

    #[test]
    fn runs_match_cell_reachability_across_steps_gaps_and_diagonals() {
        let (w, h) = (9, 7);
        let mut seed = 42_u32;
        for sample in 0..24 {
            let heights = (0..w * h)
                .map(|_| {
                    seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                    [f32::NAN, 0., 0.2, STEP, STEP.next_up(), 1., 1.25, 2.][(seed >> 29) as usize]
                })
                .collect();
            let cell = [0.125, 0.2, 0.5][sample % 3];
            let grid = Walk::new(cell, w, h, Vec2::ZERO, heights, Vec3::ZERO);
            let can_fit: Vec<_> = (0..w * h)
                .map(|i| {
                    let count = |dx: isize, dz: isize| {
                        (1..)
                            .take_while(|&k| {
                                let x = (i % w).checked_add_signed(k * dx);
                                let z = (i / w).checked_add_signed(k * dz);
                                x.zip(z).is_some_and(|(x, z)| x < w && z < h && grid.heights[z * w + x].is_finite())
                            })
                            .count()
                    };
                    grid.heights[i].is_finite()
                        && [(1, 0), (0, 1)]
                            .iter()
                            .all(|&(dx, dz)| (1 + count(dx, dz) + count(-dx, -dz)) as f32 * cell >= 2. * grid.radius)
                })
                .collect();
            let regions = FloorRegions::build(&grid);
            for start in 0..w * h {
                let mut reached = vec![false; w * h];
                let mut pending = Vec::new();
                if can_fit[start] {
                    reached[start] = true;
                    pending.push(start);
                }
                while let Some(i) = pending.pop() {
                    let (x, z) = (i % w, i / w);
                    for nz in z.saturating_sub(1)..=(z + 1).min(h - 1) {
                        for nx in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                            let j = nz * w + nx;
                            if can_fit[j] && !reached[j] && (grid.heights[i] - grid.heights[j]).abs() <= STEP {
                                reached[j] = true;
                                pending.push(j);
                            }
                        }
                    }
                }
                for (j, expected) in reached.into_iter().enumerate() {
                    assert_eq!(regions.connected((start % w, start / w), (j % w, j / w)), expected);
                }
            }
        }
    }
}
