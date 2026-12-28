// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Author-only comparison of one participant's choices across approved builds.
//! The strategy contains other people's possible experiences. Never send it
//! to a session.

use crate::{
    Control, Frame, Order, Package, Perception, Receipt, Refusal, RoleView, State,
    minds::Briefing,
    mission::Status,
    run::{
        Run,
        feasibility::{Choice, Limits},
        strategy,
    },
};
use serde::Deserialize;
use std::collections::{BTreeMap, BTreeSet, VecDeque};

/// At an unlisted tick the only choice is to wait. Control starts with
/// the first commit and remains assigned throughout the trial.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Study {
    pub actor: u64,
    pub objectives: Vec<u64>,
    pub attempts: usize,
    #[serde(default)]
    pub choices: Vec<Menu>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Menu {
    pub tick: u64,
    /// None means no order. A target requests ordinary travel.
    pub targets: Vec<Option<u64>>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Information {
    /// Use the same actions for all builds.
    Fixed,
    /// Allow distinctions using the role's observations after each commit.
    Participant,
    /// As Participant, but withhold feedback for this many extra commits.
    Delayed(usize),
}

impl Information {
    fn lag(self) -> Option<usize> {
        match self {
            Self::Fixed => None,
            Self::Participant => Some(0),
            Self::Delayed(ticks) => Some(ticks),
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Feedback {
    pub view: RoleView,
    pub briefing: Briefing,
    pub perceptions: Vec<Perception>,
    pub resolution: Option<Result<(), Refusal>>,
}

impl Feedback {
    fn project(model: &Package, state: &State, receipt: &Receipt, actor: u64) -> Option<Self> {
        let view = model.view_at(state, actor)?;
        if !view.manual {
            return None;
        }
        let briefing = model.briefing_at(state, actor)?;
        let mut perceptions = Vec::new();
        receipt.append_perceptions(actor, &mut perceptions);
        let resolution = receipt.attempts.iter().filter(|a| a.order.actor == actor).find_map(|a| a.player_result());
        Some(Self { view, briefing, perceptions, resolution })
    }

    /// The latest whole group only. The caller must own the relevant
    /// assignment. Earlier occupants' inputs are outside this projection.
    pub fn latest(run: &Run<Package>, actor: u64) -> Option<Self> {
        Self::project(run.model(), run.state(), &run.commits().next_back()?.receipt, actor)
    }
}

pub type Plan = strategy::Strategy<Frame, Option<Feedback>>;
pub type Report = strategy::Report<Frame, Option<Feedback>>;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Outcome {
    Feasible,
    Impossible,
    Unknown,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Probe {
    pub delay: usize,
    pub attempts: usize,
    pub rejected: usize,
    pub outcome: Outcome,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tolerance {
    pub cap: usize,
    pub witnessed: Option<(usize, Plan)>,
    pub impossible_from: Option<usize>,
    pub probes: Vec<Probe>,
    pub attempts: usize,
}

impl Tolerance {
    /// Complete within the supplied cap, including failure even at zero.
    pub fn complete(&self) -> bool {
        self.impossible_from == Some(0)
            || self.witnessed.as_ref().is_some_and(|(delay, _)| {
                *delay == self.cap || self.impossible_from.is_some_and(|high| high.checked_sub(*delay) == Some(1))
            })
    }
}

struct Experiment<'a> {
    actor: u64,
    goals: BTreeSet<u64>,
    limits: Limits,
    choices: BTreeMap<usize, &'a [Option<u64>]>,
}

impl Experiment<'_> {
    fn targets(&self, depth: usize) -> &[Option<u64>] {
        self.choices.get(&depth).copied().unwrap_or(&[None])
    }

    fn frame(&self, depth: usize, target: Option<u64>) -> Frame {
        let mut frame = Frame::default();
        if depth == 0 {
            frame.control.push(Control { actor: self.actor, manual: true });
        }
        if let Some(target) = target {
            frame.orders.push(Order::travel(self.actor, target));
        }
        frame
    }

    fn search(&self, models: &[Package], information: Information, attempts: usize) -> Result<Report, String> {
        let choices = |depth: usize, i: usize| {
            self.targets(depth).get(i).map_or(Choice::Exhaustive, |&t| Choice::Input(self.frame(depth, t)))
        };
        let limits = Limits { attempts, ..self.limits };
        match information.lag() {
            None => strategy::search(models, limits, choices, |_, _, receipt| (None, self.met(receipt))),
            Some(delay) => strategy::delayed(models, limits, delay, choices, |model, state, receipt| {
                let input = Feedback::project(model, state, receipt, self.actor)
                    .expect("one seat stays occupied through the prepared horizon");
                (input, self.met(receipt))
            }),
        }
        .map_err(|_| "no builds to test".into())
    }

    fn met(&self, receipt: &Receipt) -> bool {
        receipt
            .outcomes
            .iter()
            .filter(|o| self.goals.contains(&o.objective) && matches!(o.status, Status::Met { .. }))
            .count()
            == self.goals.len()
    }
}

// Compare the selected predicates and their entire prerequisite closure.
// Dates may change the windows. The author vouches for ID meanings.
fn objectives(model: &Package, goals: &BTreeSet<u64>) -> Result<BTreeMap<u64, crate::Objective>, String> {
    let mut remaining = goals.clone();
    let mut result = BTreeMap::new();
    while let Some(id) = remaining.pop_first() {
        let mut goal = model.program.objectives.get(&id).ok_or_else(|| format!("unknown objective {id}"))?.clone();
        goal.start = 0;
        goal.end = model.duration();
        goal.after.sort_unstable();
        remaining.extend(goal.after.iter().filter(|id| !result.contains_key(*id)).copied());
        result.insert(id, goal);
    }
    Ok(result)
}

impl Study {
    fn prepare(&self, models: &[Package]) -> Result<Experiment<'_>, String> {
        let first = models.first().ok_or("select at least one approved build")?;
        let horizon = usize::try_from(first.duration()).map_err(|_| "trial duration exceeds this host")?;
        let goals: BTreeSet<_> = self.objectives.iter().copied().collect();
        if goals.is_empty() || goals.len() != self.objectives.len() {
            return Err("select one or more distinct objectives".into());
        }
        let required = objectives(first, &goals)?;
        let mut choices = BTreeMap::new();
        for row in &self.choices {
            if row.tick >= first.duration()
                || row.targets.is_empty()
                || choices.insert(row.tick as usize, row.targets.as_slice()).is_some()
                || row.targets.iter().collect::<BTreeSet<_>>().len() != row.targets.len()
            {
                return Err(format!("invalid or repeated choice at tick {}", row.tick));
            }
        }
        for (i, model) in models.iter().enumerate() {
            if model.ticks_per_second() != first.ticks_per_second() || model.duration() != first.duration() {
                return Err(format!("build {i} has a different clock or duration"));
            }
            if !model.playable(self.actor, 0)
                || !model.playable(self.actor, model.duration() - 1)
                || model.role(self.actor) != first.role(self.actor)
            {
                return Err(format!("build {i} needs the same continuously playable role {}", self.actor));
            }
            if i != 0 && objectives(model, &goals)? != required {
                return Err(format!("build {i} changes a selected objective or prerequisite"));
            }
            for target in choices.values().flat_map(|targets| targets.iter().flatten()) {
                if !model.space().anchors().contains_key(target) {
                    return Err(format!("unknown destination {target} in build {i}"));
                }
            }
        }
        Ok(Experiment { actor: self.actor, goals, limits: Limits { horizon, attempts: self.attempts }, choices })
    }

    /// Compare the same authorized menu in all supplied models. The caller
    /// aligns the identifiers and the meaning of the offered destinations.
    pub fn search(&self, models: &[Package], information: Information) -> Result<Report, String> {
        let study = self.prepare(models)?;
        study.search(models, information, self.attempts)
    }

    /// Largest supported extra observation delay up to `cap`. The
    /// transition budget covers the entire search, including both ends.
    /// Each shorter delay may ignore newer observations, so a witness
    /// implies feasibility below it and a contradiction excludes longer
    /// delays. An unknown probe establishes neither fact.
    pub fn tolerance(&self, models: &[Package], cap: usize) -> Result<Tolerance, String> {
        let study = self.prepare(models)?;
        let mut result = Tolerance { cap, witnessed: None, impossible_from: None, probes: Vec::new(), attempts: 0 };
        let mut delay = 0;
        let mut beyond = None;
        loop {
            let report = study.search(models, Information::Delayed(delay), self.attempts - result.attempts)?;
            result.attempts += report.attempts;
            let outcome = match report.verdict {
                strategy::Verdict::Witness(plan) => {
                    result.witnessed = Some((delay, plan));
                    Outcome::Feasible
                }
                strategy::Verdict::Contradiction => {
                    result.impossible_from = Some(delay);
                    Outcome::Impossible
                }
                strategy::Verdict::Unknown => Outcome::Unknown,
            };
            result.probes.push(Probe { delay, attempts: report.attempts, rejected: report.rejected, outcome });
            if outcome == Outcome::Unknown || result.complete() {
                return Ok(result);
            }
            let (low, plan) = result.witnessed.as_ref().expect("zero delay is feasible");
            if delay == 0 {
                // Use the actions already found only to order probes.
                // Each bound must be independently established.
                let margin = plan.delay_margin(cap);
                beyond = margin.checked_add(1).filter(|&d| d <= cap);
                if margin > 0 {
                    delay = margin;
                    continue;
                }
            }
            delay = match result.impossible_from {
                Some(high) => low + (high - low) / 2,
                None => beyond.take().unwrap_or(cap),
            };
        }
    }

    /// Test a strategy against a fresh authority. Recheck every menu and
    /// the goals at the stopping cut, even on a previously untested build.
    pub fn replay(&self, model: Package, information: Information, plan: &Plan) -> Result<Run<Package>, String> {
        let study = self.prepare(std::slice::from_ref(&model))?;
        let mut run = Run::new(1, model);
        let mut cursor = plan.start();
        let mut pending = VecDeque::new();
        while let Some(frame) = cursor.input() {
            let depth = run.cut();
            if depth >= study.limits.horizon || !study.targets(depth).iter().any(|&t| study.frame(depth, t) == *frame) {
                return Err(format!("strategy outside the menu at tick {depth}"));
            }
            run.advance(frame.clone()).map_err(|why| format!("tick {depth} failed: {why:?}"))?;
            let feedback = if let Some(delay) = information.lag() {
                // A FIFO independent of the solver's backtracking vectors.
                // Exclude observations due after the whole experiment.
                if depth < study.limits.horizon.saturating_sub(delay) {
                    pending.push_back(Feedback::latest(&run, self.actor).ok_or("lost the studied seat")?);
                }
                if depth >= delay { pending.pop_front() } else { None }
            } else {
                None
            };
            cursor.observe(&feedback).map_err(|_| format!("unexpected observation at tick {depth}"))?;
        }
        if !run.commits().next_back().is_some_and(|c| study.met(&c.receipt)) {
            return Err("strategy stopped without meeting all requested objectives".into());
        }
        Ok(run)
    }
}
