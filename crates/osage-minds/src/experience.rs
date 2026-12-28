// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! An optional, goal-specific action preference. The world identifies
//! comparable episodes. A preference never becomes a factual claim.

use super::{BTreeMap, Goal, Mind, Observation, Tally};
use std::cmp::Ordering;
use std::sync::Arc;

/// Declared bound for each (goal, informant) pair. No rolling eviction.
pub const MAX_CHECKS: usize = 255;

/// The listener compared an earlier interpretation to a firsthand sight.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Assessment {
    pub actor: u64,
    pub source: u64,
    pub goal: u64,
    pub topic: u64,
    pub report: u64,
    pub sight: u64,
    pub tick: u64,
    pub matched: bool,
}

/// Private reasons for preferring some informants on one goal.
/// These IDs cannot count toward an independent-origin threshold.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Preference {
    /// Other active reports consulted, distinct from the chosen support.
    pub other_reports: Vec<u64>,
    /// IDs of the reports for which the listener made personal checks.
    pub checks: Vec<u64>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(super) struct Experience {
    by_goal_source: BTreeMap<(u64, u64), BTreeMap<u64, Assessment>>,
}

#[derive(Clone, Copy, Debug, Default)]
struct Score {
    matches: u32,
    trials: u32,
}

impl Score {
    fn record(&mut self, check: &Assessment) {
        self.trials += 1;
        self.matches += u32::from(check.matched);
    }

    // Beta(1,1) expectation. Each product is at most 256 * 257.
    fn compare(self, other: Self) -> Ordering {
        ((self.matches + 1) * (other.trials + 2)).cmp(&((other.matches + 1) * (self.trials + 2)))
    }
}

impl Mind {
    /// Only actual personal comparisons for this goal. Informants never
    /// assessed by the listener have no row, even if known to the author.
    pub(super) fn tallies(&self, goal: &Goal, now: u64) -> Vec<Tally> {
        let Some(history) = &self.experience else { return vec![] };
        let mut tallies = Vec::new();
        for (&(_, source), rows) in history.by_goal_source.range((goal.id, 0)..=(goal.id, u64::MAX)) {
            let mut score = Score::default();
            for prior in rows.values().filter(|a| a.tick <= now && a.topic != goal.topic) {
                score.record(prior);
            }
            if score.trials != 0 {
                tallies.push(Tally { source, matches: score.matches, trials: score.trials });
            }
        }
        tallies
    }

    /// Called by the host after admitting a complete tick. It must identify
    /// the named sight as a direct observation of the same stable question.
    /// Missing, stale, ambiguous or concurrent reports teach nothing.
    pub fn check_report(&mut self, goal: &Goal, report: u64, sight: u64, now: u64) -> Option<Assessment> {
        let prior = self.records.get(&report)?;
        let direct = self.records.get(&sight)?;
        let actor = self.policy.actor;
        if prior.source == actor
            || direct.source != actor
            || prior.topic != direct.topic
            || prior.topic == goal.topic
            || prior.delivered >= direct.observed
            || direct.observed != now
            || direct.delivered != now
            || now >= goal.before
        {
            return None;
        }
        let (_, active) = self.resolve(prior.topic, now);
        for claim in [prior, direct] {
            if !active.iter().any(|r| r.id == claim.id)
                || active.iter().any(|r| r.source == claim.source && r.value != claim.value)
            {
                return None;
            }
        }
        let assessment = Assessment {
            actor,
            goal: goal.id,
            source: prior.source,
            topic: prior.topic,
            report,
            sight,
            tick: now,
            matched: prior.value == direct.value,
        };
        let key = (goal.id, prior.source);
        if self
            .experience
            .as_ref()
            .and_then(|e| e.by_goal_source.get(&key))
            .is_some_and(|known| known.contains_key(&prior.topic) || known.len() >= MAX_CHECKS)
        {
            return None;
        }
        Arc::make_mut(self.experience.get_or_insert_with(Default::default))
            .by_goal_source
            .entry(key)
            .or_default()
            .insert(assessment.topic, assessment);
        Some(assessment)
    }

    /// Retain the winning support in original observation order. Ties
    /// across destinations and conflicting personal evidence block action.
    pub(super) fn prefer(
        &self,
        goal: u64,
        now: u64,
        reports: &mut Vec<&Observation>,
    ) -> Option<(u64, Preference, bool)> {
        let history = self.experience.as_ref()?;
        if reports.iter().any(|r| r.source == self.policy.actor) {
            return None;
        }
        let mut scores = BTreeMap::new();
        let mut checks = vec![];
        let mut fresh = false;
        for report in reports.iter() {
            scores.entry(report.source).or_insert_with(|| {
                let mut score = Score::default();
                if let Some(rows) = history.by_goal_source.get(&(goal, report.source)) {
                    for prior in rows.values().filter(|a| a.tick <= now && a.topic != report.topic) {
                        score.record(prior);
                        fresh |= prior.tick == now;
                        checks.push(prior.report);
                    }
                }
                score
            });
        }
        let top = scores.values().copied().max_by(|a, b| a.compare(*b))?;
        if top.compare(Score::default()) != Ordering::Greater {
            return None;
        }
        let mut other_reports = vec![];
        reports.retain(|r| {
            let keep = scores[&r.source].compare(top).is_eq();
            if !keep {
                other_reports.push(r.id);
            }
            keep
        });
        let value = reports.first()?.value;
        if reports.iter().any(|r| r.value != value) {
            return None;
        }
        checks.sort_unstable();
        Some((value, Preference { other_reports, checks }, fresh))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Agenda, Belief, Policy, Reason, WaitReason};

    fn listener() -> Mind {
        Mind::new(Policy { actor: 1, trusted: vec![1, 2, 3], topic: 10, verb: 7 })
    }
    fn goal() -> Goal {
        Goal {
            id: 90,
            priority: 1,
            opens: 0,
            before: 800,
            estimated_ticks: 1,
            topic: 10,
            targets: vec![],
            evidence: vec![1],
        }
    }
    fn claim(id: u64, source: u64, topic: u64, value: u64, tick: u64) -> Observation {
        Observation {
            id,
            recipient: 1,
            source,
            topic,
            value,
            revision: 1,
            observed: tick,
            delivered: tick,
            expires: None,
        }
    }
    fn observe(m: &mut Mind, o: Observation) {
        assert!(m.observe(&o, o.delivered).unwrap());
    }
    fn dispute(m: &mut Mind) {
        observe(m, claim(8, 2, 10, 5, 0));
        observe(m, claim(9, 3, 10, 6, 0));
    }
    fn train(m: &mut Mind, source: u64, n: u64, hits: u64) {
        for i in 0..n {
            let topic = source * 1000 + i;
            let tick = 2 * i;
            observe(m, claim(topic * 2, source, topic, 50, tick));
            observe(m, claim(topic * 2 + 1, 1, topic, if i < hits { 50 } else { 51 }, tick + 1));
            let x = m.check_report(&goal(), topic * 2, topic * 2 + 1, tick + 1);
            if i >= MAX_CHECKS as u64 {
                assert!(x.is_none());
            } else {
                assert_eq!(x.unwrap().matched, i < hits);
                assert!(m.check_report(&goal(), topic * 2, topic * 2 + 1, tick + 1).is_none());
            }
        }
    }

    #[test]
    fn deferral_cannot_consult_a_later_personal_check() {
        let mut mind = listener();
        let agenda = Agenda::new(&[goal(), Goal { id: 91, topic: 11, priority: 2, ..goal() }]).unwrap();
        dispute(&mut mind);
        observe(&mut mind, claim(40, 3, 100, 7, 0));
        train(&mut mind, 2, 1, 1);
        let decision = agenda.decide(&mind, 1);
        assert_eq!(decision.chosen.as_ref().unwrap().1.target, 5);
        assert!(agenda.can_wait_for(1, &mind, None, &decision, 91, 4));
        // The second guide catches up at tick 3, leaving no unique leader.
        observe(&mut mind, claim(41, 1, 100, 7, 3));
        assert!(mind.check_report(&goal(), 40, 41, 3).unwrap().matched);
        assert!(agenda.decide(&mind, 3).chosen.is_none());
        assert_eq!(agenda.decide(&mind, 1), decision);
        assert!(agenda.can_wait_for(1, &mind, None, &decision, 91, 4));
    }

    #[test]
    fn ranking_matches_every_small_pair_on_an_independent_common_scale() {
        let a = Agenda::new(&[goal()]).unwrap();
        let cases: Vec<_> = (0..=6u64).flat_map(|trials| (0..=trials).map(move |hits| (trials, hits))).collect();
        let mut comparisons = 0;
        for &(x, hx) in &cases {
            for &(y, hy) in &cases {
                let mut m = listener();
                dispute(&mut m);
                train(&mut m, 2, x, hx);
                train(&mut m, 3, y, hy);
                // 840 is divisible by every denominator in this oracle.
                let first = 840 / (x + 2) * (hx + 1);
                let second = 840 / (y + 2) * (hy + 1);
                let expected = if first > second.max(420) {
                    Some((5, vec![8]))
                } else if second > first.max(420) {
                    Some((6, vec![9]))
                } else {
                    None
                };
                let d = a.decide(&m, 20);
                assert_eq!(d.chosen.map(|(_, p)| (p.target, p.evidence)), expected);
                assert_eq!(m.belief(10, 20), Belief::Conflict);
                assert!(m.propose(20).is_none() && m.support(10, 20).is_empty());
                comparisons += 1;
            }
        }
        assert_eq!(comparisons, 784);
    }

    #[test]
    fn an_action_preference_belongs_to_the_goal_and_only_after_the_check() {
        let mut m = listener();
        dispute(&mut m);
        let a = Agenda::new(&[goal()]).unwrap();
        let other = Agenda::new(&[Goal { id: 91, ..goal() }]).unwrap();
        let baseline = m.clone();
        train(&mut m, 2, 1, 1);
        assert!(a.decide(&baseline, 2).chosen.is_none());
        assert_eq!(a.decide(&m, 0).waiting, [(90, WaitReason::Conflict)]);
        assert_eq!(other.decide(&m, 2).waiting, [(91, WaitReason::Conflict)]);
        let (_, action) = a.decide(&m, 1).chosen.unwrap();
        assert_eq!((action.target, action.reason), (5, Reason::Observation));
        assert_eq!(action.evidence, [8]);
        assert_eq!(*action.preference.unwrap(), Preference { other_reports: vec![9], checks: vec![4000] });
        assert_eq!(a.decide(&m, 2).chosen.unwrap().1.reason, Reason::Memory);
        // Equal ratings with contrary claims are inconclusive.
        let mut tied = m.clone();
        train(&mut tied, 3, 1, 1);
        assert!(a.decide(&tied, 2).chosen.is_none());
        assert_eq!(a.decide(&m, 2).chosen.unwrap().1.target, 5);
        for source in [1, 2] {
            let mut disputed = m.clone();
            observe(&mut disputed, claim(44, source, 10, 6, 2));
            assert!(a.decide(&disputed, 2).chosen.is_none());
        }
    }

    #[test]
    fn checks_require_active_unambiguous_admitted_observations_in_order() {
        for case in 0..10 {
            let mut m = listener();
            let mut prior = claim(1, 2, 40, 4, 0);
            let mut direct = claim(2, 1, 40, 4, 2);
            match case {
                0 => prior.source = 1,
                1 => direct.source = 3,
                2 => prior.topic = 41,
                3 => {
                    direct.topic = 10;
                    prior.topic = 10;
                }
                4 => prior.delivered = 2,
                5 => prior.expires = Some(2),
                6 => observe(&mut m, claim(5, 2, 40, 7, 1)),
                7 => observe(&mut m, claim(6, 1, 40, 7, 2)),
                8 => observe(&mut m, Observation { revision: 2, ..claim(7, 2, 40, 4, 1) }),
                _ => direct.observed = 1,
            }
            observe(&mut m, prior);
            observe(&mut m, direct);
            let before = m.clone();
            assert!(m.check_report(&goal(), 1, 2, 2).is_none());
            assert_eq!(m, before);
        }
    }

    #[test]
    fn no_repetition_or_integer_limit_can_inflate_a_score() {
        let mut m = listener();
        dispute(&mut m);
        train(&mut m, 2, 256, 255);
        train(&mut m, 3, 255, 254);
        let a = Agenda::new(&[goal()]).unwrap();
        let (_, decision) = a.decide(&m, 520).chosen.unwrap();
        assert_eq!(decision.target, 5);
        assert_eq!(decision.preference.unwrap().checks.len(), 510);
        assert_eq!(Score { matches: 255, trials: 255 }.compare(Score { matches: 254, trials: 254 }), Ordering::Greater);
        // Repeating the original calibration question under new IDs adds no trial.
        let mut m = listener();
        train(&mut m, 2, 1, 1);
        observe(&mut m, claim(77, 2, 2000, 50, 5));
        observe(&mut m, claim(78, 1, 2000, 50, 6));
        assert!(m.check_report(&goal(), 77, 78, 6).is_none());
    }
}
