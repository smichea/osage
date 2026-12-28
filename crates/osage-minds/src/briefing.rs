// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Information for a person taking over a role. Never hand a viewer
//! the author's goal tables, report IDs or internal decision record.

use crate::{Agenda, Corroboration, Mind, WaitReason};

/// One active claim. Distinct answers by the same speaker can coexist.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub struct Claim {
    pub topic: u64,
    pub source: u64,
    pub value: u64,
    /// Optional name explicitly passed to this person, never a private source ID.
    pub cited_origin: Option<u64>,
}

/// This listener's own prior comparisons in one context.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Tally {
    pub source: u64,
    pub matches: u32,
    pub trials: u32,
}

/// A pending commitment within its open interval. The person's estimate
/// can already make it too late. A response implies no physical access.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OpenGoal {
    /// Local to this person's agenda.
    pub id: u64,
    pub topic: u64,
    pub before: u64,
    pub estimated_ticks: u64,
    pub tallies: Vec<Tally>,
    pub response: Result<u64, WaitReason>,
}

/// Only for the authorized controller of the corresponding role.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Briefing {
    pub claims: Vec<Claim>,
    pub goals: Vec<OpenGoal>,
}

impl Mind {
    /// Use the agenda and stated-origin rules of this same person at
    /// the same cut. As with belief queries, restore before reading an
    /// earlier tick of a forward-compacted mind.
    pub fn briefing(&self, now: u64, agenda: Option<&Agenda>, rule: Option<&Corroboration>) -> Briefing {
        let latest = self.latest_revisions(now);
        let mut claims = Vec::new();
        for r in self.records.values() {
            if r.delivered <= now && r.revision == latest[&(r.topic, r.source)] && r.expires.is_none_or(|end| now < end)
            {
                claims.push(Claim {
                    topic: r.topic,
                    source: r.source,
                    value: r.value,
                    cited_origin: self.citation(r.id),
                });
            }
        }
        claims.sort_unstable();
        claims.dedup();
        let goals = agenda
            .into_iter()
            .flat_map(|agenda| agenda.open(now))
            .map(|goal| {
                let appraisal = goal.consider(self, now, rule);
                OpenGoal {
                    id: goal.id,
                    topic: goal.topic,
                    before: goal.before,
                    estimated_ticks: appraisal.forecast.map_or(goal.estimated_ticks, |f| f.estimated_ticks),
                    tallies: self.tallies(goal, now),
                    response: appraisal.response.map(|p| p.target),
                }
            })
            .collect();
        Briefing { claims, goals }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Attribution, Belief, Goal, Observation, Policy, Requirement, Target};
    use std::collections::BTreeSet;

    fn listener() -> Mind {
        Mind::new(Policy { actor: 8, trusted: vec![1, 2, 8], topic: 4, verb: 60 })
    }

    fn report(id: u64, source: u64, value: u64, tick: u64) -> Observation {
        Observation {
            id,
            recipient: 8,
            source,
            topic: 4,
            value,
            revision: 1,
            observed: 0,
            delivered: tick,
            expires: None,
        }
    }

    #[test]
    fn current_accounts_preserve_conflict_without_ids_dates_or_duplicate_votes() {
        let mut records = vec![
            report(1, 1, 7, 0),
            report(2, 1, 7, 1),
            report(3, 1, 9, 1),
            report(4, 2, 7, 0),
            Observation { expires: Some(4), revision: 3, ..report(5, 1, 9, 2) },
            Observation { revision: 2, ..report(6, 1, 7, 5) },
            Observation { topic: 5, ..report(7, 8, 2, 8) },
            report(8, 3, 111, 0),
            Observation { recipient: 9, ..report(9, 8, 222, 0) },
        ];
        let mut past = listener();
        for r in &records {
            past.observe(r, r.delivered).unwrap();
        }
        let mut reordered = listener();
        records.reverse();
        for mut r in records.clone() {
            r.id = 100 - r.id;
            reordered.observe(&r, r.delivered).unwrap();
        }
        for tick in 0..=10 {
            let briefing = past.briefing(tick, None, None);
            assert_eq!(briefing, reordered.briefing(tick, None, None));
            let delivered: Vec<_> = records
                .iter()
                .filter(|r| r.recipient == 8 && [1, 2, 8].contains(&r.source) && r.delivered <= tick)
                .collect();
            // The reference checks each row against every possible successor.
            let expected: BTreeSet<_> = delivered
                .iter()
                .filter(|r| r.expires.is_none_or(|end| tick < end))
                .filter(|r| {
                    !delivered.iter().any(|s| s.topic == r.topic && s.source == r.source && s.revision > r.revision)
                })
                .map(|r| Claim { topic: r.topic, source: r.source, value: r.value, cited_origin: None })
                .collect();
            assert_eq!(briefing.claims, expected.into_iter().collect::<Vec<_>>());
            for topic in [4, 5, 6] {
                let answers: BTreeSet<_> =
                    briefing.claims.iter().filter(|c| c.topic == topic).map(|c| c.value).collect();
                let answer = match answers.len() {
                    0 => Belief::Unknown,
                    1 => Belief::Known(*answers.first().unwrap()),
                    _ => Belief::Conflict,
                };
                assert_eq!(answer, past.belief(topic, tick));
            }
        }
        assert_eq!(past.briefing(1, None, None).claims.len(), 3);
        assert_eq!(past.briefing(5, None, None).claims, [Claim { topic: 4, source: 2, value: 7, cited_origin: None }]);
    }

    #[test]
    fn only_open_goals_and_supported_responses_leave_the_agenda() {
        let mut mind = listener();
        assert!(mind.observe(&report(11, 1, 7, 0), 0).unwrap());
        assert!(mind.observe(&report(12, 2, 7, 2), 2).unwrap());
        let goal = Goal {
            id: 6,
            topic: 4,
            priority: 1,
            opens: 1,
            before: 5,
            estimated_ticks: 1,
            targets: vec![Target { value: 7, target: 9 }, Target { value: 0, target: 500 }],
            evidence: vec![800],
        };
        let goals = [goal.clone(), Goal { id: 8, topic: 77, opens: 4, ..goal }];
        let mut agenda = Agenda::new(&goals).unwrap();
        let rule = Corroboration::new(
            &goals,
            &[Requirement { goal: 6, minimum: 2 }],
            &[Attribution { observation: 11, stated_origin: 10 }, Attribution { observation: 12, stated_origin: 11 }],
        )
        .unwrap();
        let view = |agenda: &Agenda, tick| mind.briefing(tick, Some(agenda), Some(&rule)).goals;
        assert!(view(&agenda, 0).is_empty());
        assert_eq!(
            view(&agenda, 1),
            [OpenGoal {
                id: 6,
                topic: 4,
                before: 5,
                estimated_ticks: 1,
                tallies: vec![],
                response: Err(WaitReason::Uncorroborated { known: 1, required: 2 })
            }]
        );
        assert_eq!(view(&agenda, 2)[0].response, Ok(9));
        assert_eq!(view(&agenda, 4).len(), 2);
        assert_eq!(view(&agenda, 4)[0].response, Err(WaitReason::TooLate));
        assert!(view(&agenda, 5).is_empty());
        let mut changed = goals.clone();
        changed[0].targets[1].target = 666;
        changed[0].evidence.clear();
        changed[1].topic = 3000;
        for tick in 0..4 {
            assert_eq!(view(&agenda, tick), view(&Agenda::new(&changed).unwrap(), tick));
        }
        assert!(agenda.complete(6));
        assert!(view(&agenda, 3).is_empty());
    }
}
