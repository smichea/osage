// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Bound a common strategy by a menu, a horizon and actual authority calls.
//! The policy and its complete observation tree are private author data.

use crate::{
    Model, Stamp,
    feasibility::{Choice, Limits},
};

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Report<I, O> {
    pub verdict: Verdict<I, O>,
    /// Charges each call to a single model, even a rejected call.
    pub attempts: usize,
    /// Rejected groups or clock reversals encountered during the search.
    pub rejected: usize,
    /// Longest accepted prefix examined in any one model.
    pub peak_depth: usize,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Verdict<I, O> {
    Witness(Strategy<I, O>),
    /// Exhaustion in the given menu, observations, models and horizon.
    Contradiction,
    /// Coverage is incomplete and no witness has been found.
    Unknown,
}

/// The root is last. Every edge points to an earlier decision or stops.
/// This flat representation also bounds call stack use during drop.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Strategy<I, O> {
    steps: Vec<Decision<I, O>>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
struct Decision<I, O> {
    input: I,
    edges: Vec<(O, Option<usize>)>,
}

impl<I, O> Strategy<I, O> {
    pub fn decisions(&self) -> usize {
        self.steps.len()
    }

    /// The caller needs no build index, authority state or objective status.
    pub fn start(&self) -> Cursor<'_, I, O> {
        Cursor { plan: self, next: self.steps.len().checked_sub(1) }
    }
}

impl<I: Eq, O> Strategy<I, O> {
    /// Largest additional observation delay up to `cap` that preserves
    /// every input and stop time of this particular witness. A different
    /// strategy can work with a longer delay.
    ///
    /// The order of children induces a depth-first ordering on leaves.
    /// Agreement of adjacent leaves after each split implies agreement
    /// across the intervening interval. Compare only the two boundary
    /// paths. Each edge occurs in at most one walk of each orientation.
    pub fn delay_margin(&self, cap: usize) -> usize {
        let mut margin = cap;
        for node in &self.steps {
            for pair in node.edges.windows(2) {
                let (mut left, mut right) = (pair[0].1, pair[1].1);
                let mut same = 0;
                while same < margin {
                    match (left, right) {
                        (None, None) => break,
                        (Some(a), Some(b)) if self.steps[a].input == self.steps[b].input => {
                            same += 1;
                            left = self.steps[a].edges.last().expect("decision has an observation").1;
                            right = self.steps[b].edges[0].1;
                        }
                        _ => {
                            margin = same;
                            if margin == 0 {
                                return 0;
                            }
                        }
                    }
                }
            }
        }
        margin
    }
}

pub struct Cursor<'a, I, O> {
    plan: &'a Strategy<I, O>,
    next: Option<usize>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Unexpected {
    Finished,
    Observation,
}

impl<'a, I, O: Eq> Cursor<'a, I, O> {
    /// None means every compatible model has reached the goal.
    pub fn input(&self) -> Option<&'a I> {
        self.next.map(|i| &self.plan.steps[i].input)
    }

    /// Advance once per committed group. A mismatch preserves the cursor.
    pub fn observe(&mut self, observation: &O) -> Result<(), Unexpected> {
        let i = self.next.ok_or(Unexpected::Finished)?;
        let edges = &self.plan.steps[i].edges;
        let (_, next) = edges.iter().find(|(o, _)| o == observation).ok_or(Unexpected::Observation)?;
        self.next = *next;
        Ok(())
    }
}

#[derive(Clone)]
struct World<S> {
    index: usize,
    state: S,
    stamp: Option<Stamp>,
}

struct Group<S> {
    worlds: Vec<World<S>>,
    all_met: bool,
}

// A pending alternative must handle every observation. An edge stays
// terminal until its child proves a nonempty continuation.
struct Alternative<I, O, S> {
    decision: Decision<I, O>,
    groups: Vec<Group<S>>,
    mark: usize,
    unknown: bool,
}

impl<I, O: Eq, S> Alternative<I, O, S> {
    fn new(input: I, mark: usize) -> Self {
        Self { decision: Decision { input, edges: Vec::new() }, groups: Vec::new(), mark, unknown: false }
    }

    fn add(&mut self, observation: O, world: World<S>, met: bool) {
        let edges = &mut self.decision.edges;
        let i = edges.iter().position(|(o, _)| *o == observation).unwrap_or_else(|| {
            edges.push((observation, None));
            self.groups.push(Group { worlds: Vec::new(), all_met: true });
            edges.len() - 1
        });
        self.groups[i].worlds.push(world);
        self.groups[i].all_met &= met;
    }
}

struct Node<I, O, S> {
    worlds: Vec<World<S>>,
    next: usize,
    sibling: Option<Choice<I>>,
    unknown: bool,
    alternative: Option<Alternative<I, O, S>>,
}

enum Answer {
    Solved(usize),
    Impossible,
    Unknown,
}

impl<I, O, S> Node<I, O, S> {
    fn new(worlds: Vec<World<S>>) -> Self {
        Self { worlds, next: 0, sibling: None, unknown: false, alternative: None }
    }

    fn receive(&mut self, answer: Answer, steps: &mut Vec<Decision<I, O>>) {
        let trial = self.alternative.as_mut().expect("a child belongs to a pending action");
        match answer {
            // Pop groups in reverse order. Remaining length is the edge
            // index of the group that has just returned.
            Answer::Solved(index) => trial.decision.edges[trial.groups.len()].1 = Some(index),
            Answer::Unknown => trial.unknown = true,
            Answer::Impossible => {
                // A failed observation disproves this action even when
                // another observation had incomplete coverage.
                steps.truncate(trial.mark);
                self.alternative = None;
            }
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct EmptySet;

/// Find a positive-length plan. Every model starts in the same information
/// set. `choice(depth, index)` supplies a common, deterministic menu.
/// `evaluate` returns the participant's observation and the private goal
/// test after a commit. Never include a hidden result in the observation.
/// Equal observations on the same path must lead to the same decision.
/// Distinct histories stay separate even if their latest observations agree.
///
/// Callbacks and models must be deterministic and side-effect free. Only
/// a common prefix meeting the goal throughout a group can end that branch.
/// Search can query one choice ahead before entering a subtree.
/// As in [crate::feasibility::search], a rejected transition or incomplete
/// menu cannot by itself prove impossibility.
pub fn search<M: Model, O: Eq>(
    models: &[M],
    limits: Limits,
    choice: impl FnMut(usize, usize) -> Choice<M::Input>,
    mut evaluate: impl FnMut(&M, &M::State, &M::Receipt) -> (O, bool),
) -> Result<Report<M::Input, O>, EmptySet> {
    explore(models, limits, choice, |_, _, m, s, r| evaluate(m, s, r))
}

/// As [search], with every participant observation returned after a
/// fixed number of additional commits. The goal test stays current.
/// Before the first delivery the cursor sees None in every world.
/// A caller replaying the strategy can use an ordinary FIFO.
pub fn delayed<M: Model, O: Eq + Clone>(
    models: &[M],
    limits: Limits,
    delay: usize,
    choice: impl FnMut(usize, usize) -> Choice<M::Input>,
    mut evaluate: impl FnMut(&M, &M::State, &M::Receipt) -> (O, bool),
) -> Result<Report<M::Input, Option<O>>, EmptySet> {
    let last = limits.horizon.saturating_sub(delay);
    let mut history: Vec<Vec<O>> = (0..models.len()).map(|_| Vec::new()).collect();
    explore(models, limits, choice, |depth, index, model, state, receipt| {
        let (observation, met) = evaluate(model, state, receipt);
        if delay == 0 {
            return (Some(observation), met);
        }
        // Exactly one child contains each world. A sibling cannot
        // change its earlier observations. Revisiting a choice discards
        // the speculative suffix before the new observation is added.
        let prior = &mut history[index];
        prior.truncate(depth);
        let due = depth.checked_sub(delay).map(|d| prior[d].clone());
        if depth < last {
            prior.push(observation);
        }
        (due, met)
    })
}

fn explore<M: Model, O: Eq>(
    models: &[M],
    limits: Limits,
    mut choice: impl FnMut(usize, usize) -> Choice<M::Input>,
    mut evaluate: impl FnMut(usize, usize, &M, &M::State, &M::Receipt) -> (O, bool),
) -> Result<Report<M::Input, O>, EmptySet> {
    if models.is_empty() {
        return Err(EmptySet);
    }
    let worlds = models.iter().enumerate().map(|(index, m)| World { index, state: m.start(), stamp: None }).collect();
    let mut report = Report { verdict: Verdict::Unknown, attempts: 0, rejected: 0, peak_depth: 0 };
    let mut stack = vec![Node::new(worlds)];
    let mut steps = Vec::new();
    let mut returning = None;
    'search: loop {
        let Some(depth) = stack.len().checked_sub(1) else {
            report.verdict = match returning {
                Some(Answer::Solved(_)) => Verdict::Witness(Strategy { steps }),
                Some(Answer::Impossible) => Verdict::Contradiction,
                _ => Verdict::Unknown,
            };
            return Ok(report);
        };
        let node = &mut stack[depth];
        if let Some(answer) = returning.take() {
            node.receive(answer, &mut steps);
        }
        if let Some(mut pending) = node.alternative.take() {
            while let Some(group) = pending.groups.pop() {
                if !group.all_met {
                    node.alternative = Some(pending);
                    stack.push(Node::new(group.worlds));
                    continue 'search;
                }
            }
            if pending.unknown {
                steps.truncate(pending.mark);
                node.unknown = true;
                continue;
            }
            returning = Some(Answer::Solved(steps.len()));
            steps.push(pending.decision);
            stack.pop();
            continue;
        }

        let candidate = if depth == limits.horizon {
            Choice::Exhaustive
        } else {
            node.sibling.take().unwrap_or_else(|| choice(depth, 0))
        };
        let Choice::Input(input) = candidate else {
            returning = Some(if node.unknown || matches!(candidate, Choice::Incomplete) {
                Answer::Unknown
            } else {
                Answer::Impossible
            });
            stack.pop();
            continue;
        };
        let remaining = limits.attempts - report.attempts;
        if remaining == 0 {
            return Ok(report);
        }
        let count = node.worlds.len();
        node.next += 1;
        let sibling = choice(depth, node.next);
        // Keep parents only for remaining alternatives. With either
        // end marker a failed trial can discard every state it touched.
        // Clone lazily so an early failure never copies untried worlds.
        let moved = if matches!(sibling, Choice::Input(_)) { Vec::new() } else { std::mem::take(&mut node.worlds) };
        node.sibling = Some(sibling);
        let mut trial = Alternative::new(input, steps.len());
        for world in moved.into_iter().chain(node.worlds.iter().cloned()).take(remaining) {
            report.attempts += 1;
            let model = &models[world.index];
            let next = match model.transition(world.state, &trial.decision.input) {
                Ok(step) if Some(step.stamp) >= world.stamp => step,
                _ => {
                    report.rejected += 1;
                    node.unknown = true;
                    continue 'search;
                }
            };
            report.peak_depth = report.peak_depth.max(depth + 1);
            let (observation, met) = evaluate(depth, world.index, model, &next.state, &next.receipt);
            trial.add(observation, World { index: world.index, state: next.state, stamp: Some(next.stamp) }, met);
        }
        if remaining < count {
            return Ok(report);
        }
        node.alternative = Some(trial);
    }
}

#[cfg(test)]
mod tests;
