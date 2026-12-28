// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Personal deadlines close after movement and simultaneous acceptance.
//! A branch depends on one person's outcomes, never on a mission verdict.

use super::*;
use minds::GoalOutcome;

impl Member {
    /// Called only for a goal already selected by the personal agenda.
    pub(super) fn explain_activation(&self, id: u64, parents: &mut Vec<Cause>, basis: &mut Vec<u64>) {
        if let Some(rule) = self.contingencies.iter().find(|r| r.goal == id) {
            parents.push(Cause::GoalResult { actor: self.policy.actor, goal: rule.after });
            basis.extend(&rule.evidence);
        }
    }

    /// A witness is an on-site choice, an arrival or an acceptance.
    /// Without one the deadline calendar is closing this person's window.
    pub(super) fn finish_goal(
        &self,
        person: &mut Resident,
        goal: u64,
        now: u64,
        witness: Option<Cause>,
        receipt: &mut Receipt,
    ) -> bool {
        let agenda = person.agenda.as_mut().expect("goal requires agenda");
        if !agenda.tracks(goal) {
            return witness.is_some() && agenda.complete(goal);
        }
        let outcome = if witness.is_some() { GoalOutcome::Met } else { GoalOutcome::Missed };
        let Some(result) = agenda.resolve(goal, now, outcome) else { return false };
        let actor = self.policy.actor;
        let mut basis = self.goals.iter().find(|g| g.id == goal).expect("known goal").evidence.clone();
        let mut parents: Vec<_> = witness.into_iter().collect();
        if witness.is_none()
            && let Some(journey) = &person.journey
            && journey.goal == Some(goal)
        {
            // The actor is still travelling. Do not invent an arrival.
            parents.push(Cause::Attempt { actor, tick: journey.began });
        }
        self.explain_activation(goal, &mut parents, &mut basis);
        receipt.record(Cause::GoalResult { actor, goal }, now, parents, &basis);
        receipt.resolutions.push((actor, result));
        true
    }
}

impl Package {
    fn memories_due(&self, results: &[(u64, minds::Resolution)]) -> Vec<(u64, &OutcomeMemory, GoalOutcome)> {
        let mut due = Vec::new();
        if !self.has_outcome_memories {
            return due;
        }
        for (actor, result) in results {
            let role = &self.cast[actor];
            if let Some(rule) = role.outcome_memories.iter().find(|m| m.goal == result.goal) {
                due.push((*actor, rule, result.outcome));
            }
        }
        // Within this phase use the same stable ID order as other observations.
        due.sort_unstable_by_key(|(_, rule, _)| rule.id);
        due
    }

    /// Resolve every action first. Feedback can enter the post-action
    /// briefing now, but no order, question or dispatch can use it yet.
    pub(super) fn remember_outcomes(&self, state: &mut State, receipt: &mut Receipt) -> Result<(), String> {
        let tick = state.next_tick;
        for (actor, rule, outcome) in self.memories_due(&receipt.resolutions) {
            let observation = Observation {
                id: rule.id,
                recipient: actor,
                source: actor,
                topic: rule.topic,
                value: match outcome {
                    GoalOutcome::Met => rule.met,
                    GoalOutcome::Missed => rule.missed,
                },
                revision: rule.revision,
                observed: tick,
                delivered: tick,
                expires: None,
            };
            let reception = self.admit(state, &observation)?;
            let parent = Cause::GoalResult { actor, goal: rule.goal };
            receipt.record(reception.cause(rule.id), tick, vec![parent], &rule.evidence);
            receipt.feedback.push(Feedback { observation, reception });
        }
        Ok(())
    }

    pub(super) fn review_goals(&self, state: &mut State) {
        let Some(due) = self.goal_reviews.get(&state.next_tick) else { return };
        for &(actor, goal) in due {
            if state.people[&actor].agenda.as_ref().unwrap().is_pending(goal) {
                state.people.get_mut(&actor).unwrap().wake = true;
                state.ready.push(actor);
            }
        }
    }

    pub(super) fn close_goals(&self, state: &mut State, receipt: &mut Receipt) {
        let now = state.next_tick;
        let Some(due) = self.goal_deadlines.get(&now) else { return };
        for &(actor, goal) in due {
            if !state.people[&actor].agenda.as_ref().unwrap().is_pending(goal) {
                continue;
            }
            let person = state.people.get_mut(&actor).unwrap();
            if self.cast[&actor].finish_goal(person, goal, now, None, receipt) {
                person.wake = true;
                state.ready.push(actor);
            }
        }
    }
}

#[cfg(test)]
mod tests;
