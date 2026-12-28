// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::{Goal, Mind, WaitReason};

/// One private goal's minimum number of explicitly distinguishable accounts.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Requirement {
    pub goal: u64,
    pub minimum: u64,
}

/// A label disclosed to this listener with the named observation. Retellings
/// of the same account share one label. Omit an unknown origin entirely.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Attribution {
    pub observation: u64,
    pub stated_origin: u64,
}

/// Immutable rules for one role. Keep them outside replicated actor state.
/// Never fill gaps using hidden author ancestry or immediate speaker IDs.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Corroboration {
    minima: BTreeMap<u64, u64>,
    origins: BTreeMap<u64, u64>,
}

impl Corroboration {
    /// The host validates unique observation IDs, recipient ownership and
    /// disclosure. An attribution only applies once the observation supports
    /// a proposal in this person's mind.
    pub fn new(goals: &[Goal], requirements: &[Requirement], attributions: &[Attribution]) -> Result<Self, String> {
        let mut rule = Self::default();
        for r in requirements {
            if r.minimum == 0 || !goals.iter().any(|g| g.id == r.goal) {
                return Err(format!("goal {} needs a known goal and positive minimum", r.goal));
            }
            if rule.minima.insert(r.goal, r.minimum).is_some() {
                return Err(format!("duplicate requirement for goal {}", r.goal));
            }
        }
        for a in attributions {
            if rule.origins.insert(a.observation, a.stated_origin).is_some() {
                return Err(format!("duplicate attribution for observation {}", a.observation));
            }
        }
        Ok(rule)
    }

    /// Count disclosed families on the active support for a known claim.
    /// Future, expired, disputed and untrusted claims supply no support.
    pub fn stated_origins(&self, mind: &Mind, topic: u64, now: u64) -> usize {
        mind.count_origins(mind.support(topic, now), Some(self), u64::MAX) as usize
    }

    /// Count fixed labels alone when the host uses no live citations.
    pub fn count_up_to(&self, support: impl IntoIterator<Item = u64>, limit: u64) -> u64 {
        count_distinct(support.into_iter().filter_map(|id| self.origins.get(&id).copied()), limit)
    }

    pub(super) fn check(&self, mind: &Mind, goal: u64, support: &[u64]) -> Result<(), WaitReason> {
        let Some(&required) = self.minima.get(&goal) else { return Ok(()) };
        let known = mind.count_origins(support.iter().copied(), Some(self), required);
        if known == required { Ok(()) } else { Err(WaitReason::Uncorroborated { known, required }) }
    }
}

fn count_distinct(origins: impl Iterator<Item = u64>, limit: u64) -> u64 {
    if limit == 0 {
        return 0;
    }
    let mut distinct = BTreeSet::new();
    for origin in origins {
        distinct.insert(origin);
        if distinct.len() as u64 == limit {
            break;
        }
    }
    distinct.len() as u64
}

impl Mind {
    /// Resolve a label on this person's own evidence. The host supplies
    /// only IDs in the active support and rejects overlapping label rules.
    pub fn origin(&self, id: u64, rules: Option<&Corroboration>) -> Option<u64> {
        self.citation(id).or_else(|| rules?.origins.get(&id).copied())
    }

    /// Count distinct fixed and delivered names together. Use only the
    /// supporting IDs of one claim, excluding any separate motives.
    pub fn count_origins(
        &self,
        support: impl IntoIterator<Item = u64>,
        rules: Option<&Corroboration>,
        limit: u64,
    ) -> u64 {
        if self.citations.is_none() {
            return rules.map_or(0, |rules| rules.count_up_to(support, limit));
        }
        count_distinct(support.into_iter().filter_map(|id| self.origin(id, rules)), limit)
    }

    /// Resolve a reason to check a report using this person's current
    /// accounts, including names explicitly cited to this listener.
    pub fn report_need(
        &self,
        topic: u64,
        now: u64,
        required: u64,
        rules: Option<&Corroboration>,
    ) -> Option<WaitReason> {
        let (belief, reports) = self.resolve(topic, now);
        match belief {
            crate::Belief::Unknown => Some(WaitReason::Unknown),
            crate::Belief::Conflict => Some(WaitReason::Conflict),
            crate::Belief::Known(_) => {
                let known = self.count_origins(reports.iter().map(|o| o.id), rules, required);
                (known < required).then_some(WaitReason::Uncorroborated { known, required })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Agenda, Belief, Mind, Observation, Policy};

    fn listener() -> Mind {
        Mind::new(Policy { actor: 8, trusted: vec![1, 2, 3, 8], topic: 10, verb: 40 })
    }

    fn goals() -> [Goal; 2] {
        let first = Goal {
            id: 1,
            topic: 10,
            priority: 5,
            opens: 0,
            before: 20,
            estimated_ticks: 1,
            targets: vec![],
            evidence: vec![900],
        };
        let fallback = Goal { id: 2, topic: 20, priority: 2, ..first.clone() };
        [first, fallback]
    }

    fn report(id: u64, source: u64, tick: u64) -> Observation {
        Observation {
            id,
            source,
            recipient: 8,
            topic: 10,
            value: 3,
            revision: 1,
            observed: 0,
            delivered: tick,
            expires: None,
        }
    }

    #[test]
    fn one_rumour_never_displaces_the_fallback_until_another_account_arrives() {
        let goals = goals();
        let agenda = Agenda::new(&goals).unwrap();
        let mut mind = listener();
        let reports = [
            Observation { topic: 20, value: 9, ..report(10, 8, 0) },
            report(11, 1, 1),
            report(12, 2, 2),
            Observation { expires: Some(6), ..report(13, 3, 4) },
            Observation { revision: 2, ..report(14, 1, 7) },
            Observation { revision: 3, ..report(15, 1, 8) },
            Observation { value: 4, revision: 2, ..report(16, 3, 9) },
        ];
        for r in &reports {
            assert_eq!(mind.observe(r, r.delivered), Ok(true));
        }
        assert_eq!(mind.observe(&report(17, 7, 2), 2), Ok(false));
        let labels = [(11, 1), (12, 1), (13, 2), (14, 3), (15, 1), (16, 4), (17, 5)]
            .map(|(observation, stated_origin)| Attribution { observation, stated_origin });
        let rule = Corroboration::new(&goals, &[Requirement { goal: 1, minimum: 2 }], &labels).unwrap();
        for tick in [1, 2, 3, 6, 8] {
            let d = agenda.decide_with(&mind, tick, &rule);
            assert_eq!(mind.belief(10, tick), Belief::Known(3));
            assert_eq!(d.waiting, [(1, WaitReason::Uncorroborated { known: 1, required: 2 })]);
            assert_eq!(d.chosen.unwrap().1.evidence, [10]);
        }
        for tick in [4, 5, 7] {
            let d = agenda.decide_with(&mind, tick, &rule);
            assert_eq!(d, agenda.decide(&mind, tick));
            let (goal, p) = d.chosen.unwrap();
            assert_eq!(goal, 1);
            assert_eq!(p.evidence, if tick == 7 { vec![12, 14] } else { vec![11, 12, 13] });
        }
        assert_eq!(mind.report_need(10, 9, 1, Some(&rule)), Some(WaitReason::Conflict));
        assert_eq!(mind.report_need(10, 4, 1, None), Some(WaitReason::Uncorroborated { known: 0, required: 1 }));
        assert_eq!(agenda.decide_with(&mind, 9, &rule).waiting, [(1, WaitReason::Conflict)]);
        assert_eq!(agenda.decide_with(&mind, 19, &rule).waiting, [(1, WaitReason::TooLate), (2, WaitReason::TooLate)]);
    }

    #[test]
    fn decisions_match_all_small_disclosure_patterns_and_delivery_orders() {
        let goals = goals();
        let agenda = Agenda::new(&goals).unwrap();
        let mut checks = 0;
        for pattern in 0..64 {
            // Each report is absent, unattributed, attributed to A or attributed to B.
            let states = [pattern % 4, pattern / 4 % 4, pattern / 16];
            let known = u64::from(states.contains(&2)) + u64::from(states.contains(&3));
            for order in [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] {
                let mut mind = listener();
                let mut labels = Vec::new();
                for i in order {
                    let id = i as u64 + 1;
                    if states[i] != 0 {
                        mind.observe(&report(id, id, 1), 1).unwrap();
                    }
                    if states[i] >= 2 {
                        labels.push(Attribution { observation: id, stated_origin: states[i] });
                    }
                }
                let direct = agenda.decide(&mind, 1);
                assert_eq!(agenda.decide_with(&mind, 1, &Corroboration::default()), direct);
                for minimum in 1..=3 {
                    let rule = Corroboration::new(&goals, &[Requirement { goal: 1, minimum }], &labels).unwrap();
                    let d = agenda.decide_with(&mind, 1, &rule);
                    let need = if pattern == 0 {
                        Some(WaitReason::Unknown)
                    } else {
                        (known < minimum).then_some(WaitReason::Uncorroborated { known, required: minimum })
                    };
                    assert_eq!(mind.report_need(10, 1, minimum, Some(&rule)), need);
                    if pattern == 0 || known >= minimum {
                        assert_eq!(d, direct);
                    } else {
                        assert!(d.chosen.is_none());
                        assert_eq!(d.waiting[0], (1, WaitReason::Uncorroborated { known, required: minimum }));
                    }
                    checks += 1;
                }
            }
        }
        assert_eq!(checks, 1152);
    }

    #[test]
    fn only_a_fresh_admission_can_attach_a_citation() {
        use crate::{Admission, MindError};
        let mut mind = listener();
        let row = report(11, 1, 1);
        assert_eq!(mind.observe_live_cited(&row, 1, Some(91)), Ok(Admission::Admitted));
        let snapshot = mind.clone();
        assert_eq!(mind.observe_live_cited(&row, 1, Some(91)), Ok(Admission::Duplicate));
        assert_eq!(mind.observe_live_cited(&row, 1, Some(92)), Err(MindError::ReusedId(11)));
        assert_eq!(mind.observe_live(&row, 1), Err(MindError::ReusedId(11)));
        assert_eq!(mind.observe_live_cited(&report(12, 9, 1), 1, Some(92)), Ok(Admission::Untrusted));
        let stale = Observation { revision: 0, ..report(13, 1, 1) };
        assert_eq!(mind.observe_live_cited(&stale, 1, Some(92)), Ok(Admission::Superseded));
        assert_eq!(mind.observe_live_cited(&report(14, 2, 2), 1, Some(92)), Err(MindError::WrongTick));
        assert_eq!(mind, snapshot);
        assert_eq!(mind.report_need(10, 1, 2, None), Some(WaitReason::Uncorroborated { known: 1, required: 2 }));
        assert_eq!(mind.observe_live_cited(&report(15, 2, 2), 2, Some(92)), Ok(Admission::Admitted));
        assert_eq!(mind.report_need(10, 2, 2, None), None);
        assert_eq!(snapshot.report_need(10, 2, 2, None), Some(WaitReason::Uncorroborated { known: 1, required: 2 }));
    }

    #[test]
    fn compacted_citations_match_full_history_across_corrections_and_expiry() {
        use crate::Admission;
        let mut live = listener();
        let mut full = live.clone();
        let rule = Corroboration::new(
            &goals(),
            &[Requirement { goal: 1, minimum: 2 }],
            &[Attribution { observation: 1, stated_origin: 101 }],
        )
        .unwrap();
        let fixed = report(1, 1, 0);
        for person in [&mut live, &mut full] {
            person.observe_live(&fixed, 0).unwrap();
        }
        let mut peak = 0;
        for revision in 1..=512 {
            let origin = 101 + revision % 2;
            let tick = revision * 2;
            let changing = Observation { revision, expires: Some(tick + 1), ..report(1 + revision, 2, tick) };
            for person in [&mut live, &mut full] {
                assert_eq!(person.observe_live_cited(&changing, tick, Some(origin)), Ok(Admission::Admitted));
            }
            live.compact_for_unique_stream(tick);
            let held = live.citations.as_ref().map_or(0, |entries| entries.len());
            peak = peak.max(held);
            assert_eq!(held + 1, live.records.len());
            for now in tick..=tick + 1 {
                let expected = 1 + usize::from(origin != 101 && now == tick);
                assert_eq!(rule.stated_origins(&live, 10, now), expected);
                assert_eq!(rule.stated_origins(&full, 10, now), expected);
                assert_eq!(live.briefing(now, None, Some(&rule)), full.briefing(now, None, Some(&rule)));
                assert_eq!(live.report_need(10, now, 2, Some(&rule)).is_none(), expected == 2);
            }
        }
        let retained = full.citations.as_ref().unwrap().len();
        assert_eq!((peak, retained), (3, 512));
        let stale = Observation { revision: 510, ..report(514, 2, 1025) };
        assert_eq!(live.observe_live_cited(&stale, 1025, Some(100)), Ok(Admission::Superseded));
        assert_eq!(rule.stated_origins(&live, 10, 1025), 1);
        println!("512 cited revisions: peak retained names {peak} compacted, {retained} full");
    }

    #[test]
    fn reject_ambiguous_labels_and_invalid_requirements() {
        let goals = goals();
        let r = Requirement { goal: 1, minimum: 1 };
        for bad in
            [vec![Requirement { goal: 3, minimum: 1 }], vec![Requirement { goal: 1, minimum: 0 }], vec![r.clone(), r]]
        {
            assert!(Corroboration::new(&goals, &bad, &[]).is_err());
        }
        let labels = [1, 2].map(|stated_origin| Attribution { observation: 1, stated_origin });
        assert!(Corroboration::new(&goals, &[], &labels).is_err());
    }
}
