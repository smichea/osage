// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::{cmp::Reverse, collections::BTreeMap};

use serde::Deserialize;

use crate::{Corroboration, DecisionTime, Mind, Proposal, TravelForecast};

mod contingency;
pub use contingency::{Contingency, GoalOutcome, Resolution};
mod interruption;
pub use interruption::{Interruption, LastChance, WaitReview};

/// One response to a possible value of a goal's topic.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    pub value: u64,
    pub target: u64,
}

/// A private motivation. The goal identifies a question, never its answer.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Goal {
    pub id: u64,
    pub topic: u64,
    /// Larger numbers rank first.
    pub priority: u64,
    /// Inclusive first decision tick.
    pub opens: u64,
    /// Exclusive deadline for the estimated finish.
    pub before: u64,
    /// The actor's own estimate. With travel memory it is a lower bound.
    pub estimated_ticks: u64,
    /// Empty uses the value directly. Otherwise only listed values can prompt action.
    #[serde(default)]
    pub targets: Vec<Target>,
    /// Authoring provenance. These IDs confer no knowledge on the actor.
    pub evidence: Vec<u64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub enum WaitReason {
    NotOpen,
    TooLate,
    Unknown,
    Conflict,
    /// The belief is known but the goal has no response for it.
    Unmapped,
    /// Fewer distinct origins were stated than the person requires to act.
    Uncorroborated {
        known: u64,
        required: u64,
    },
}

/// Private decision record. Only blocked options appear in `waiting`,
/// in ascending goal ID order. Eligible runners-up remain pending.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Decision {
    pub chosen: Option<(u64, Proposal)>,
    pub waiting: Vec<(u64, WaitReason)>,
}

/// A supported destination can become too late after recalling prior trips.
/// Keep the estimate even when no proposal can be made.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Appraisal {
    pub response: Result<Proposal, WaitReason>,
    pub forecast: Option<TravelForecast>,
}

/// One actor's remaining goals. Checkpoint this alongside the corresponding
/// mind before completing a goal. Clone both records to fork the timeline.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Agenda {
    pending: BTreeMap<u64, Goal>,
    linked: Option<Box<contingency::Linked>>,
}

impl Goal {
    fn rank(&self) -> (Reverse<u64>, u64, u64) {
        (Reverse(self.priority), self.before, self.id)
    }

    /// Use only evidence available to this person. No path query.
    pub(super) fn consider(&self, mind: &Mind, now: u64, rule: Option<&Corroboration>) -> Appraisal {
        self.consider_at(mind, DecisionTime::current(now), rule)
    }

    fn consider_at(&self, mind: &Mind, time: DecisionTime, rule: Option<&Corroboration>) -> Appraisal {
        let blocked = |why| Appraisal { response: Err(why), forecast: None };
        if time.valid_at < self.opens {
            return blocked(WaitReason::NotOpen);
        }
        let late = |duration| time.valid_at.checked_add(duration).is_none_or(|finish| finish >= self.before);
        let too_late = late(self.estimated_ticks);
        if time.valid_at >= self.before || (too_late && mind.trips.is_none()) {
            return blocked(WaitReason::TooLate);
        }
        let candidate = mind.proposal_for(self.topic, time, &self.targets, Some(self.id)).and_then(|proposal| {
            if let Some(rule) = rule {
                rule.check(mind, self.id, &proposal.evidence)?;
            }
            Ok(proposal)
        });
        let forecast = candidate
            .as_ref()
            .ok()
            .and_then(|proposal| mind.travel_forecast(self.id, self.estimated_ticks, proposal, time.known_at));
        let response = if too_late || forecast.as_ref().is_some_and(|f| late(f.estimated_ticks)) {
            Err(WaitReason::TooLate)
        } else {
            candidate
        };
        Appraisal { response, forecast }
    }
}

impl Agenda {
    pub fn new(goals: &[Goal]) -> Result<Self, String> {
        let mut pending = BTreeMap::new();
        for goal in goals {
            if goal.opens >= goal.before {
                return Err(format!("goal {} requires opens < before", goal.id));
            }
            let mut goal = goal.clone();
            goal.targets.sort_unstable_by_key(|row| row.value);
            for pair in goal.targets.windows(2) {
                if pair[0].value == pair[1].value {
                    return Err(format!("goal {} repeats value {}", goal.id, pair[0].value));
                }
            }
            let id = goal.id;
            if pending.insert(id, goal).is_some() {
                return Err(format!("duplicate goal {id}"));
            }
        }
        Ok(Self { pending, linked: None })
    }

    /// Active obligations only. A dormant or resolved contingency is absent.
    pub fn is_pending(&self, id: u64) -> bool {
        self.pending.contains_key(&id)
    }

    pub(super) fn open(&self, now: u64) -> impl Iterator<Item = &Goal> {
        self.pending.values().filter(move |g| g.opens <= now && now < g.before)
    }

    /// Retire a simple goal after host confirmation. For a linked goal
    /// use [Self::resolve] so a completion cannot bypass the deadline.
    pub fn complete(&mut self, id: u64) -> bool {
        !self.tracks(id) && self.pending.remove(&id).is_some()
    }

    /// After admitting this tick's observations, select the highest priority
    /// feasible goal, breaking ties by earliest deadline then smallest ID.
    /// No commitment or completion is implied by reading this result.
    pub fn decide(&self, mind: &Mind, now: u64) -> Decision {
        self.deliberate(mind, now, None).0
    }

    /// Apply this person's stated-origin requirements before ranking options.
    /// The caller must pair the rules and observations of the same role.
    pub fn decide_with(&self, mind: &Mind, now: u64, rule: &Corroboration) -> Decision {
        self.deliberate(mind, now, Some(rule)).0
    }

    /// Evaluate one private goal, including the reason to wait. Omit
    /// unknown and completed goals. This query has no side effects.
    pub fn evaluate(
        &self,
        id: u64,
        mind: &Mind,
        now: u64,
        rule: Option<&Corroboration>,
    ) -> Option<Result<Proposal, WaitReason>> {
        Some(self.appraise(id, mind, now, rule)?.response)
    }

    /// A reason to seek information about exactly this topic and
    /// commitment. Closed goals and a missing response rule provide none.
    pub fn information_need(
        &self,
        id: u64,
        topic: u64,
        mind: &Mind,
        now: u64,
        rule: Option<&Corroboration>,
    ) -> Option<WaitReason> {
        let goal = self.pending.get(&id).filter(|goal| goal.topic == topic)?;
        use WaitReason::*;
        match goal.consider(mind, now, rule).response {
            Err(why @ (Unknown | Conflict | Uncorroborated { .. })) => Some(why),
            Err(NotOpen | TooLate | Unmapped) | Ok(_) => None,
        }
    }

    /// Evaluate one pending goal and retain the private basis of any
    /// remembered travel time. Use the same rule as for selection.
    pub fn appraise(&self, id: u64, mind: &Mind, now: u64, rule: Option<&Corroboration>) -> Option<Appraisal> {
        Some(self.pending.get(&id)?.consider(mind, now, rule))
    }

    /// Evaluate one pending commitment without automatically choosing the
    /// actor's highest priority. Hidden or unsupported goals have no answer.
    pub fn response(&self, id: u64, mind: &Mind, now: u64, rule: Option<&Corroboration>) -> Option<Proposal> {
        self.evaluate(id, mind, now, rule)?.ok()
    }

    /// Could this person wait for the preferred goal's missing evidence
    /// and still take the same fallback? Use a current decision made
    /// for this mind and these rules. Only currently admitted evidence
    /// and its known expiry enter the forecast. This makes no prediction
    /// about future messages, contact or the state of a real route.
    pub fn can_wait_for(
        &self,
        now: u64,
        mind: &Mind,
        rule: Option<&Corroboration>,
        decision: &Decision,
        preferred: u64,
        until: u64,
    ) -> bool {
        let Some((id, current)) = &decision.chosen else {
            return false;
        };
        let (Some(better), Some(fallback)) = (self.pending.get(&preferred), self.pending.get(id)) else {
            return false;
        };
        if until <= now
            || better.priority <= fallback.priority
            || until.checked_add(better.estimated_ticks).is_none_or(|t| t >= better.before)
        {
            return false;
        }
        let Ok(i) = decision.waiting.binary_search_by_key(&preferred, |row| row.0) else {
            return false;
        };
        if !matches!(
            decision.waiting[i].1,
            WaitReason::Unknown | WaitReason::Conflict | WaitReason::Uncorroborated { .. }
        ) {
            return false;
        }
        let forecast = DecisionTime { known_at: now, valid_at: until };
        fallback.consider_at(mind, forecast, rule).response.is_ok_and(|plan| plan.target == current.target)
    }

    /// Rank the remaining goals and give the author every private
    /// travel estimate consulted, including those ruling out an option.
    pub fn deliberate(&self, mind: &Mind, now: u64, rule: Option<&Corroboration>) -> (Decision, Vec<TravelForecast>) {
        let mut forecasts = Vec::new();
        let mut waiting = Vec::new();
        let mut chosen = None;
        let mut best = None;
        for goal in self.pending.values() {
            let appraisal = goal.consider(mind, now, rule);
            forecasts.extend(appraisal.forecast);
            match appraisal.response {
                Err(reason) => waiting.push((goal.id, reason)),
                Ok(proposal) => {
                    let rank = goal.rank();
                    if best.is_none_or(|previous| rank < previous) {
                        best = Some(rank);
                        chosen = Some((goal.id, proposal));
                    }
                }
            }
        }
        (Decision { chosen, waiting }, forecasts)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Observation, Policy, Reason};

    fn person() -> Mind {
        Mind::new(Policy { actor: 8, trusted: vec![1, 2], topic: 10, verb: 60 })
    }

    fn goal(id: u64, priority: u64, opens: u64, before: u64, estimated_ticks: u64) -> Goal {
        Goal { id, topic: id * 10, priority, opens, before, estimated_ticks, targets: vec![], evidence: vec![700 + id] }
    }

    fn report(id: u64, topic: u64, delivered: u64) -> Observation {
        Observation {
            id,
            topic,
            recipient: 8,
            source: 1,
            revision: 1,
            observed: 0,
            delivered,
            value: topic + 1,
            expires: None,
        }
    }

    #[test]
    fn mapping_changes_only_the_response_and_never_resolves_a_dispute() {
        let mut mind = person();
        mind.observe(&report(80, 10, 0), 0).unwrap();
        let direct = mind.propose(0).unwrap();
        for target in [12, 100] {
            let mut mapped = goal(1, 5, 0, 10, 1);
            mapped.targets = vec![Target { value: 12, target }, Target { value: 11, target }];
            let agenda = Agenda::new(std::slice::from_ref(&mapped)).unwrap();
            mapped.targets.reverse();
            assert_eq!(agenda, Agenda::new(&[mapped]).unwrap());
            assert_eq!(agenda.decide(&mind, 0).chosen, Some((1, Proposal { target, ..direct.clone() })));
            assert_eq!(mind.propose(0), Some(direct.clone()));
            let mut fork = mind.clone();
            fork.observe(&Observation { source: 2, value: 12, ..report(81, 10, 1) }, 1).unwrap();
            assert_eq!(agenda.decide(&fork, 1), Decision { chosen: None, waiting: vec![(1, WaitReason::Conflict)] });
        }
    }

    #[test]
    fn unmapped_values_block_only_that_goal_and_duplicate_keys_are_invalid() {
        let mut mind = person();
        mind.observe(&report(80, 10, 0), 0).unwrap();
        let mut preferred = goal(1, 5, 0, 10, 1);
        preferred.targets = vec![Target { value: 12, target: 11 }, Target { value: 10, target: 99 }];
        let backup = Goal { topic: 10, ..goal(2, 1, 0, 10, 1) };
        let agenda = Agenda::new(&[preferred.clone(), backup]).unwrap();
        let decision = agenda.decide(&mind, 0);
        assert_eq!(decision.waiting, [(1, WaitReason::Unmapped)]);
        assert_eq!(decision.chosen, Some((2, mind.propose(0).unwrap())));
        mind.observe(&Observation { revision: 2, value: 12, ..report(81, 10, 1) }, 1).unwrap();
        let (id, proposal) = agenda.decide(&mind, 1).chosen.unwrap();
        assert_eq!((id, proposal.target), (1, 11));
        assert_eq!(proposal.evidence, [81]);
        assert_eq!(mind.propose(1).unwrap().target, 12);
        for target in [11, 99] {
            preferred.targets.push(Target { value: 12, target });
            assert!(Agenda::new(std::slice::from_ref(&preferred)).is_err());
            preferred.targets.pop();
        }
    }

    #[test]
    fn missing_disputed_or_late_goals_cannot_override_a_known_alternative() {
        let mut mind = person();
        let fallback = goal(1, 1, 0, 100, 1);
        let agenda = Agenda::new(&[fallback.clone(), goal(2, 20, 5, 15, 2)]).unwrap();
        mind.observe(&report(1, 10, 0), 0).unwrap();
        let default = mind.propose(1).unwrap();
        assert_eq!(Agenda::new(&[fallback]).unwrap().decide(&mind, 1).chosen, Some((1, default.clone())));
        assert!(!mind.observe(&Observation { recipient: 9, ..report(2, 20, 5) }, 5).unwrap());
        assert!(!mind.observe(&Observation { source: 99, ..report(3, 20, 5) }, 5).unwrap());
        mind.observe(&report(4, 20, 7), 7).unwrap();
        mind.observe(&Observation { source: 2, value: 31, expires: Some(11), ..report(5, 20, 8) }, 8).unwrap();

        for (now, why) in
            [(4, WaitReason::NotOpen), (5, WaitReason::Unknown), (8, WaitReason::Conflict), (13, WaitReason::TooLate)]
        {
            let decision = agenda.decide(&mind, now);
            assert_eq!(decision.waiting, [(2, why)]);
            assert_eq!(decision.chosen, Some((1, default.clone())));
        }
        let (id, fresh) = agenda.decide(&mind, 7).chosen.unwrap();
        assert_eq!((id, fresh.topic, fresh.target, fresh.verb, fresh.reason), (2, 20, 21, 60, Reason::Observation));
        assert_eq!(fresh.evidence, [4]);
        let mut fork = agenda.clone();
        let (_, recalled) = fork.decide(&mind, 12).chosen.unwrap();
        assert_eq!(recalled.reason, Reason::Memory);
        assert!(fork.complete(2));
        assert!(!fork.complete(2));
        assert_eq!(fork.decide(&mind, 12).chosen, Some((1, default)));
        assert_eq!(agenda.decide(&mind, 12).chosen, Some((2, recalled)));
        assert!(fork.complete(1));
        assert_eq!(fork.decide(&mind, 12), Decision { chosen: None, waiting: vec![] });
    }

    #[test]
    fn permutations_match_independent_pairwise_selection() {
        let mut mind = person();
        let goals = [goal(1, 5, 4, 10, 2), goal(2, 5, 1, 10, 1), goal(3, 5, 2, 9, 2), goal(4, 8, 5, 15, 4)];
        for g in &goals {
            mind.observe(&report(g.id, g.topic, 0), 0).unwrap();
        }
        let canonical = Agenda::new(&goals).unwrap();
        let mut checks = 0;
        for i in 0..4 {
            for j in 0..4 {
                for k in 0..4 {
                    if i == j || j == k || i == k {
                        continue;
                    }
                    let order = [i, j, k, 6 - i - j - k].map(|index| goals[index].clone());
                    let agenda = Agenda::new(&order).unwrap();
                    for tick in 0_u64..=15 {
                        let possible: Vec<_> = order
                            .iter()
                            .filter(|g| {
                                g.opens <= tick
                                    && u128::from(tick) + u128::from(g.estimated_ticks) < u128::from(g.before)
                            })
                            .collect();
                        let winner = possible.iter().find(|g| {
                            possible.iter().all(|other| {
                                g.priority > other.priority
                                    || (g.priority == other.priority
                                        && (g.before < other.before || (g.before == other.before && g.id <= other.id)))
                            })
                        });
                        let decision = agenda.decide(&mind, tick);
                        assert_eq!(decision, canonical.decide(&mind, tick));
                        assert_eq!(decision.chosen.map(|(id, _)| id), winner.map(|g| g.id));
                        checks += 1;
                    }
                }
            }
        }
        assert_eq!(checks, 384);
    }

    #[test]
    fn deferral_preserves_the_current_response_only_while_both_time_budgets_fit() {
        let mut mind = person();
        let agenda = Agenda::new(&[goal(1, 1, 1, 9, 2), goal(2, 2, 3, 8, 1)]).unwrap();
        mind.observe(&report(1, 10, 0), 0).unwrap();
        for now in 0..=9 {
            let at = agenda.decide(&mind, now);
            for due in (0..=9).chain([u64::MAX - 1, u64::MAX]) {
                let feasible = now >= 3 && now < due && due <= 6;
                assert_eq!(agenda.can_wait_for(now, &mind, None, &at, 2, due), feasible);
                assert!(!agenda.can_wait_for(now, &mind, None, &at, 1, due));
                assert!(!agenda.can_wait_for(now, &mind, None, &at, 999, due));
            }
        }
        let mut known = mind.clone();
        known.observe(&report(2, 20, 3), 3).unwrap();
        let choice = agenda.decide(&known, 3);
        assert!(!agenda.can_wait_for(3, &known, None, &choice, 2, 4));
    }

    #[test]
    fn deferral_on_full_history_matches_the_delivered_prefix() {
        let agenda = Agenda::new(&[goal(1, 1, 0, 10, 1), goal(2, 2, 0, 10, 1)]).unwrap();
        let mut mismatches = [0; 3];
        for expires in [None, Some(2), Some(4), Some(5)] {
            let mut prefix = person();
            prefix.observe(&Observation { expires, ..report(1, 10, 0) }, 0).unwrap();
            let decision = agenda.decide(&prefix, 1);
            for delivered in 2..=5 {
                let renewal = Observation { revision: 2, ..report(2, 10, delivered) };
                let contradiction = Observation { source: 2, value: 42, ..renewal.clone() };
                let correction = Observation { expires: Some(delivered + 1), value: 42, ..renewal.clone() };
                for (i, future) in [renewal, contradiction, correction].into_iter().enumerate() {
                    let mut full = prefix.clone();
                    full.observe(&future, delivered).unwrap();
                    assert_eq!(agenda.decide(&full, 1), decision);
                    for until in 2..=6 {
                        let expected = agenda.can_wait_for(1, &prefix, None, &decision, 2, until);
                        assert_eq!(expected, expires.is_none_or(|end| until < end));
                        if agenda.can_wait_for(1, &full, None, &decision, 2, until) != expected {
                            mismatches[i] += 1;
                        }
                    }
                }
            }
        }
        assert_eq!(mismatches, [0; 3]);
    }

    #[test]
    fn deferral_reconsiders_deliveries_and_keeps_known_revision_floors() {
        let agenda = Agenda::new(&[goal(1, 1, 0, 10, 1), goal(2, 2, 0, 10, 1)]).unwrap();
        let mut mind = person();
        mind.observe(&report(1, 10, 0), 0).unwrap();
        mind.observe(&Observation { revision: 2, expires: Some(4), ..report(2, 10, 2) }, 2).unwrap();
        mind.observe(&Observation { revision: 3, ..report(3, 10, 3) }, 3).unwrap();
        for (now, expected) in [(1, true), (2, false), (3, true)] {
            let decision = agenda.decide(&mind, now);
            assert_eq!(agenda.can_wait_for(now, &mind, None, &decision, 2, 4), expected);
        }
    }

    #[test]
    fn invalid_windows_duplicates_and_overflow_never_produce_a_choice() {
        let g = goal(1, 0, 0, u64::MAX, 1);
        assert!(Agenda::new(&[g.clone(), g.clone()]).is_err());
        assert!(Agenda::new(&[goal(1, 1, 2, 2, 0)]).is_err());
        let agenda = Agenda::new(&[g]).unwrap();
        let mut mind = person();
        mind.observe(&report(1, 10, 0), 0).unwrap();
        assert!(agenda.decide(&mind, u64::MAX - 2).chosen.is_some());
        for tick in [u64::MAX - 1, u64::MAX] {
            assert_eq!(agenda.decide(&mind, tick), Decision { chosen: None, waiting: vec![(1, WaitReason::TooLate)] });
        }
    }
}
