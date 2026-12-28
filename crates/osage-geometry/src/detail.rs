// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Per-view selection among already resident representations (D-1275).
//! The caller resolves history and visibility first. Two placements of
//! one source can draw different index ranges without another upload.

use crate::IndexedDraw;
use crate::contracts::{PixelScale, PixelTarget, Retention, retained_threshold};
use std::{cmp::Reverse, collections::BinaryHeap};

/// One complete representation. Keys are local to the caller's resource.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Level {
    pub key: usize,
    pub triangles: usize,
    /// Deviation from the reference surface, in local units.
    pub error: f64,
}

/// Compile once per resource revision. Increasing triangle costs and
/// strictly decreasing deviations let the planner keep one pending step
/// per placement, even if the asset offers levels out of order.
#[derive(Clone, Debug)]
pub struct ResidentLevels(Box<[Level]>);

impl ResidentLevels {
    /// Reject empty sets, repeated keys, empty draws and invalid deviations.
    /// For equal cost and deviation the lower key wins.
    pub fn new(levels: impl IntoIterator<Item = Level>) -> Option<Self> {
        let mut levels: Vec<_> = levels.into_iter().collect();
        if levels.is_empty() || levels.iter().any(|l| l.triangles == 0 || !l.error.is_finite() || l.error < 0.) {
            return None;
        }
        levels.sort_unstable_by_key(|l| l.key);
        if levels.windows(2).any(|p| p[0].key == p[1].key) {
            return None;
        }
        for l in &mut levels {
            l.error = l.error.abs(); // Canonicalise negative zero for total_cmp.
        }
        levels.sort_unstable_by(|a, b| {
            a.triangles.cmp(&b.triangles).then_with(|| a.error.total_cmp(&b.error)).then(a.key.cmp(&b.key))
        });
        let mut best = f64::INFINITY;
        levels.retain(|l| {
            if l.error >= best {
                return false;
            }
            best = l.error;
            true
        });
        Some(Self(levels.into_boxed_slice()))
    }

    /// Pair draw indices with their deviations. Use the same descriptor
    /// table when drawing. The caller guarantees that the choices represent
    /// the same visible part and have compatible materials.
    pub fn indexed(draws: &[IndexedDraw], levels: impl IntoIterator<Item = (usize, f64)>) -> Option<Self> {
        let mut options = Vec::new();
        for (key, error) in levels {
            let count = draws.get(key)?.index_count;
            if !count.is_multiple_of(3) {
                return None;
            }
            options.push(Level { key, triangles: (count / 3) as usize, error });
        }
        Self::new(options)
    }

    pub fn levels(&self) -> &[Level] {
        &self.0
    }
}

/// One visible placement. Keep an independent previous key for each
/// placement, view and revision. An unknown previous key is ignored.
#[derive(Clone, Copy, Debug)]
pub struct Request<'a> {
    pub levels: &'a ResidentLevels,
    /// Drawing-buffer pixels per local unit, including placement stretch.
    /// Positive infinity is valid for a box crossing the near plane.
    pub pixels_per_unit: f64,
    pub previous: Option<usize>,
}

/// Presentation costs in just this view. The resident byte limit is
/// enforced separately, for example by [crate::indexed_levels].
#[derive(Clone, Copy, Debug)]
pub struct ViewBudget {
    pub triangles: usize,
    pub target_px: f64,
    /// Retain finer geometry down to target_px / retention if there is
    /// spare capacity. Use 1 for immediate coarsening.
    pub retention: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Choice {
    pub key: usize,
    pub triangles: usize,
    pub error_px: f64,
}

#[derive(Debug)]
pub struct Plan<'a> {
    /// Exactly one key per input in submission order, even for shared data.
    pub choices: &'a [Choice],
    pub triangles: usize,
    pub worst_px: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PlanError {
    InvalidBudget,
    InvalidProjection { placement: usize },
    TriangleOverflow,
    BelowMinimum { triangles: usize },
}

// BinaryHeap ranks the largest outstanding error first. At equal error
// prefer an existing choice, then cheaper steps, then stable input order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Upgrade {
    error_bits: u64,
    retained: bool,
    cost: Reverse<usize>,
    placement: Reverse<usize>,
    next: usize,
    previous: usize,
}

#[derive(Clone, Copy)]
struct Thresholds {
    target: PixelTarget,
    retained: PixelTarget,
}

/// Reuse storage between draws. No camera or revision history is held here.
#[derive(Default)]
pub struct ViewPlanner {
    queue: BinaryHeap<Upgrade>,
    choices: Vec<Choice>,
}

impl ViewPlanner {
    /// Minimise the maximum of the target and all projected errors under
    /// the ceiling. At any threshold every step starting above it is
    /// mandatory. An unaffordable step blocks that placement only.
    pub fn select(&mut self, requests: &[Request<'_>], budget: ViewBudget) -> Result<Plan<'_>, PlanError> {
        let target = PixelTarget::new(budget.target_px).ok_or(PlanError::InvalidBudget)?;
        let retention = Retention::new(budget.retention).ok_or(PlanError::InvalidBudget)?;
        let thresholds = Thresholds { target, retained: retained_threshold(target, retention) };
        self.choices.clear();
        self.queue.clear();
        let mut triangles = 0usize;
        for (placement, &request) in requests.iter().enumerate() {
            let scale = PixelScale::new(request.pixels_per_unit).ok_or(PlanError::InvalidProjection { placement })?;
            let levels = request.levels.levels();
            triangles = triangles.checked_add(levels[0].triangles).ok_or(PlanError::TriangleOverflow)?;
            let previous = request.previous.and_then(|key| levels.iter().position(|l| l.key == key)).unwrap_or(0);
            self.choices.push(choice(levels[0], scale.get()));
            self.schedule(placement, levels, 1, previous, thresholds);
        }
        if triangles > budget.triangles {
            return Err(PlanError::BelowMinimum { triangles });
        }
        while let Some(step) = self.queue.pop() {
            if step.cost.0 > budget.triangles - triangles {
                continue;
            }
            let i = step.placement.0;
            let request = requests[i];
            let levels = request.levels.levels();
            triangles += step.cost.0;
            self.choices[i] = choice(levels[step.next], request.pixels_per_unit);
            self.schedule(i, levels, step.next + 1, step.previous, thresholds);
        }
        let worst_px = self.choices.iter().map(|c| c.error_px).fold(0., f64::max);
        Ok(Plan { choices: &self.choices, triangles, worst_px })
    }

    fn schedule(&mut self, i: usize, levels: &[Level], next: usize, previous: usize, thresholds: Thresholds) {
        let Some(level) = levels.get(next) else { return };
        let current = self.choices[i];
        let retained = next <= previous;
        let threshold = if retained { thresholds.retained } else { thresholds.target };
        if current.error_px > threshold.get() {
            self.queue.push(Upgrade {
                // Positive IEEE 754 values, including infinity, sort as unsigned integers.
                error_bits: current.error_px.to_bits(),
                retained,
                cost: Reverse(level.triangles - current.triangles),
                placement: Reverse(i),
                next,
                previous,
            });
        }
    }
}

fn choice(level: Level, pixels_per_unit: f64) -> Choice {
    let error_px = if level.error == 0. { 0. } else { level.error * pixels_per_unit };
    Choice { key: level.key, triangles: level.triangles, error_px }
}

#[cfg(test)]
mod tests;
