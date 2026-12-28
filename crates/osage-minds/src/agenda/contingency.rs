// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! A finite plan over one person's actual outcomes. A dormant goal
//! is absent from every choice, inquiry, estimate and briefing.

use super::*;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GoalOutcome {
    Met,
    Missed,
}

/// Activate `goal` only after this person resolves `after` with `when`.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Contingency {
    pub goal: u64,
    pub after: u64,
    pub when: GoalOutcome,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Resolution {
    pub goal: u64,
    pub outcome: GoalOutcome,
    /// Matching children that still have a future decision tick.
    pub activated: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Linked {
    // Includes leaves, whose own finish must also respect the deadline.
    successors: Arc<BTreeMap<u64, Vec<(GoalOutcome, Goal)>>>,
    released: BTreeMap<u64, u64>,
    resolved: BTreeMap<u64, GoalOutcome>,
}

impl Agenda {
    /// Each child has a single trigger in this agenda. Check the earliest
    /// possible release iteratively, without assuming any travel time or
    /// access to evidence. Actual feasibility belongs to the world.
    pub fn with_contingencies(goals: &[Goal], rules: &[Contingency]) -> Result<Self, String> {
        Self::with_tracked_goals(goals, rules, [])
    }

    /// Keep a deadline and an explicit result even for a standalone goal
    /// that has no successors. The host chooses which results to observe.
    pub fn with_tracked_goals(
        goals: &[Goal],
        rules: &[Contingency],
        tracked: impl IntoIterator<Item = u64>,
    ) -> Result<Self, String> {
        let mut agenda = Self::new(goals)?;
        let mut successors = BTreeMap::new();
        for goal in tracked {
            if !agenda.pending.contains_key(&goal) {
                return Err(format!("unknown tracked goal {goal}"));
            }
            successors.entry(goal).or_insert_with(Vec::new);
        }
        if rules.is_empty() && successors.is_empty() {
            return Ok(agenda);
        }
        let mut incoming = BTreeMap::new();
        for r in rules {
            for id in [r.goal, r.after] {
                if !agenda.pending.contains_key(&id) {
                    return Err(format!("unknown personal goal {id}"));
                }
                successors.entry(id).or_insert_with(Vec::new);
            }
            if incoming.insert(r.goal, (r.after, r.when)).is_some() {
                return Err(format!("multiple conditions for goal {}", r.goal));
            }
        }
        // Sorted child IDs give the same resolution for any rule order.
        for (id, (after, when)) in incoming {
            let child = agenda.pending.remove(&id).unwrap();
            successors.get_mut(&after).unwrap().push((when, child));
        }
        let mut ready: Vec<_> = agenda.pending.values().map(|g| (g, g.opens)).collect();
        let mut visited = 0;
        while let Some((parent, earliest)) = ready.pop() {
            visited += 1;
            let Some(children) = successors.get(&parent.id) else { continue };
            for (when, child) in children {
                let release = match when {
                    // earliest < parent.before, so the increment fits.
                    GoalOutcome::Met => earliest + 1,
                    GoalOutcome::Missed => parent.before,
                };
                let first = child.opens.max(release);
                if first >= child.before {
                    return Err(format!("goal {} has no decision tick after {}", child.id, parent.id));
                }
                ready.push((child, first));
            }
        }
        if visited != goals.len() {
            return Err("cyclic personal goals".into());
        }
        agenda.linked = Some(Box::new(Linked {
            successors: Arc::new(successors),
            released: BTreeMap::new(),
            resolved: BTreeMap::new(),
        }));
        Ok(agenda)
    }

    /// The host schedules an expiry check at `before - 1` for every
    /// tracked goal, including leaves. Ignore inactive branches.
    pub fn tracks(&self, id: u64) -> bool {
        self.linked.as_ref().is_some_and(|p| p.successors.contains_key(&id))
    }

    pub fn outcome(&self, id: u64) -> Option<GoalOutcome> {
        self.linked.as_ref()?.resolved.get(&id).copied()
    }

    /// Report successes before closing the final eligible tick. Call for
    /// misses only after every action on that tick has been considered.
    /// An already open child is visible in the post-action briefing.
    /// Its first possible execution is in the following decision phase.
    pub fn resolve(&mut self, goal: u64, now: u64, outcome: GoalOutcome) -> Option<Resolution> {
        let plan = self.linked.as_mut()?;
        let children = plan.successors.get(&goal)?;
        let current = self.pending.get(&goal)?;
        if !(current.opens..current.before).contains(&now)
            || plan.released.get(&goal).is_some_and(|&tick| now <= tick)
            || (outcome == GoalOutcome::Missed && now + 1 != current.before)
        {
            return None;
        }
        self.pending.remove(&goal);
        plan.released.remove(&goal);
        plan.resolved.insert(goal, outcome);
        let mut activated = vec![];
        for (when, child) in children {
            if *when == outcome && now + 1 < child.before {
                let mut active = child.clone();
                active.opens = active.opens.max(now);
                plan.released.insert(child.id, now);
                self.pending.insert(child.id, active);
                activated.push(child.id);
            }
        }
        Some(Resolution { goal, outcome, activated })
    }
}

#[cfg(test)]
mod tests;
