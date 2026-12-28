// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Private author checks over a bounded tree of actual model transitions.

use crate::{Model, Stamp, Transition};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Limits {
    /// Maximum number of committed input groups, independent of clock ticks.
    pub horizon: usize,
    /// Maximum calls to [Model::transition], including rejected trials.
    pub attempts: usize,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Choice<I> {
    /// One entire group of admitted inputs, including any simultaneous actions.
    Input(I),
    /// The caller attests that every possibility at this prefix has been listed.
    Exhaustive,
    /// End of a sample or a prefix whose remaining options are unknown.
    Incomplete,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Verdict<I> {
    /// Replay these groups from a fresh run of the same model.
    Witness(Vec<I>),
    /// No satisfying prefix in the declared finite domain through the horizon.
    Contradiction,
    /// A budget, partial enumeration or invalid transition prevented a proof.
    Unknown,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Report<I> {
    pub verdict: Verdict<I>,
    pub attempts: usize,
    /// Model errors and clock reversals. A committed refusal is a valid step.
    pub rejected: usize,
    /// Longest accepted prefix examined, including any witness.
    pub peak_depth: usize,
}

struct Node<S, I> {
    state: S,
    stamp: Option<Stamp>,
    depth: usize,
    /// Backtracking visits only forks that still have another choice.
    sibling: Option<(usize, I)>,
}

/// Inspect the initial state and each accepted prefix in depth-first order.
/// `choice(depth, state, index)` enumerates alternatives from index zero.
/// `goal(depth, state, receipt)` receives `None` only at the root.
///
/// Callbacks must be deterministic and side-effect free. Search can
/// query one choice ahead before entering a subtree. The world supplies
/// only admitted choices using the appropriate role views. The authority
/// state and returned witness are private. A witness establishes existence,
/// not that a player can infer a winning policy from their observations.
///
/// Include idle input explicitly when waiting can change the outcome.
/// Use [Choice::Incomplete] whenever closure is uncertain. Even at an
/// exhausted budget, an end marker may be queried to finish a proof.
pub fn search<M: Model>(
    model: &M,
    limits: Limits,
    mut choice: impl FnMut(usize, &M::State, usize) -> Choice<M::Input>,
    mut goal: impl FnMut(usize, &M::State, Option<&M::Receipt>) -> bool,
) -> Report<M::Input> {
    let mut report = Report { verdict: Verdict::Contradiction, attempts: 0, rejected: 0, peak_depth: 0 };
    let root = model.start();
    if goal(0, &root, None) {
        report.verdict = Verdict::Witness(Vec::new());
        return report;
    }
    let mut stack = vec![Node { state: root, stamp: None, depth: 0, sibling: None }];
    let mut path = Vec::new();
    while let Some(Node { state, stamp, depth, sibling }) = stack.pop() {
        path.truncate(depth);
        if depth == limits.horizon {
            continue;
        }
        let (index, input) = match sibling {
            Some(choice) => choice,
            None => match choice(depth, &state, 0) {
                Choice::Input(first) => (0, first),
                Choice::Incomplete => {
                    report.verdict = Verdict::Unknown;
                    continue;
                }
                Choice::Exhaustive => continue,
            },
        };
        if report.attempts == limits.attempts {
            report.verdict = Verdict::Unknown;
            break;
        }
        // Only a sibling can need the original state after a failed trial.
        let trial = match choice(depth, &state, index + 1) {
            Choice::Input(next) => {
                let copy = state.clone();
                stack.push(Node { state, stamp, depth, sibling: Some((index + 1, next)) });
                copy
            }
            Choice::Incomplete => {
                report.verdict = Verdict::Unknown;
                state
            }
            Choice::Exhaustive => state,
        };
        report.attempts += 1;
        let Transition { state, stamp, receipt } = match model.transition(trial, &input) {
            Ok(step) if stamp.is_none_or(|prior| prior <= step.stamp) => step,
            _ => {
                report.rejected += 1;
                report.verdict = Verdict::Unknown;
                continue;
            }
        };
        path.push(input);
        report.peak_depth = report.peak_depth.max(path.len());
        if goal(path.len(), &state, Some(&receipt)) {
            report.verdict = Verdict::Witness(path);
            break;
        }
        stack.push(Node { state, stamp: Some(stamp), depth: path.len(), sibling: None });
    }
    report
}

#[cfg(test)]
mod tests;
