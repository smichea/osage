// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Private evidence, deterministic proposals and optional goals for a simulated person.
//! The caller delivers observations, advances time and resolves actions.
//! Keep minds and the reasons for their proposals off public replication.

mod agenda;
mod briefing;
mod compact;
mod corroboration;
mod experience;
mod travel;
pub use experience::{Assessment, MAX_CHECKS, Preference};
pub use travel::{CompletedTrip, TravelForecast};
pub mod language;
pub mod learning;
pub mod prelude;
pub use agenda::{
    Agenda, Appraisal, Contingency, Decision, Goal, GoalOutcome, Interruption, LastChance, Resolution, Target,
    WaitReason, WaitReview,
};
pub use briefing::{Briefing, Claim, OpenGoal, Tally};
pub use corroboration::{Attribution, Corroboration, Requirement};

use std::{collections::BTreeMap, fmt};

use serde::Deserialize;

/// An authored rule. Only listed sources can supply evidence. The rule
/// proposes `verb` with the current known value of `topic` as its target.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Policy {
    pub actor: u64,
    pub trusted: Vec<u64>,
    pub topic: u64,
    pub verb: u64,
}

/// A claim as delivered to one person. Source identifies the revision
/// stream visible to that person. Do not expose hidden upstream origins.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Observation {
    pub id: u64,
    pub recipient: u64,
    pub source: u64,
    pub topic: u64,
    pub value: u64,
    pub revision: u64,
    pub observed: u64,
    pub delivered: u64,
    /// Exclusive end of support, in the same logical ticks as delivery.
    pub expires: Option<u64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Belief {
    Unknown,
    Conflict,
    Known(u64),
}

/// Result of an addressed report in a live, ordered stream.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Admission {
    Admitted,
    Untrusted,
    Duplicate,
    Superseded,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub enum Reason {
    /// An observation or personal check relevant to this choice arrived this tick.
    Observation,
    /// All active support comes from earlier deliveries.
    Memory,
}

/// A private explanation. The caller must separately authorize the action.
#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Proposal {
    pub actor: u64,
    pub verb: u64,
    pub topic: u64,
    pub target: u64,
    pub evidence: Vec<u64>,
    pub reason: Reason,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference: Option<Box<Preference>>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum MindError {
    InvalidDates,
    WrongTick,
    ReusedId(u64),
}

impl fmt::Display for MindError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidDates => f.write_str("observation requires observed <= delivered < expiry"),
            Self::WrongTick => f.write_str("observation delivered outside its declared tick"),
            Self::ReusedId(id) => write!(f, "conflicting observation ID {id}"),
        }
    }
}

impl std::error::Error for MindError {}

/// Forecasts advance deadlines and expiry while keeping the information
/// available to the decision maker fixed.
#[derive(Clone, Copy)]
struct DecisionTime {
    known_at: u64,
    valid_at: u64,
}

impl DecisionTime {
    fn current(now: u64) -> Self {
        Self { known_at: now, valid_at: now }
    }
}

/// Clone this record with the host's checkpoint. Queries use only admitted
/// reports delivered through the requested tick.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mind {
    policy: Policy,
    records: BTreeMap<u64, Observation>,
    prior: Option<Box<prelude::Prior>>,
    // Only names actually cited to this person travel with live records.
    citations: Option<std::sync::Arc<BTreeMap<u64, u64>>>,
    experience: Option<std::sync::Arc<experience::Experience>>,
    trips: Option<std::sync::Arc<travel::Trips>>,
    learning: Option<std::sync::Arc<learning::Learner>>,
}

impl Mind {
    pub fn new(policy: Policy) -> Self {
        Self {
            policy,
            records: BTreeMap::new(),
            prior: None,
            citations: None,
            experience: None,
            trips: None,
            learning: None,
        }
    }

    /// Returns true for a new admitted report, even if a newer revision
    /// already supersedes it. Wrong recipients, untrusted sources and exact
    /// repeats have no effect. Errors never modify the mind.
    pub fn observe(&mut self, report: &Observation, now: u64) -> Result<bool, MindError> {
        Ok(self.receive(report, now, false, None, None)? == Admission::Admitted)
    }

    /// Admit only reports that can supply evidence at delivery. The host
    /// reserves all IDs, including rejected reports. A later report may
    /// still supersede this one, even in the same tick.
    pub fn observe_live(&mut self, report: &Observation, now: u64) -> Result<Admission, MindError> {
        self.receive(report, now, true, None, None)
    }

    /// The caller translates an explicitly cited origin to the listener's
    /// vocabulary. The name has no effect on trust or revision ordering.
    pub fn observe_live_cited(
        &mut self,
        report: &Observation,
        now: u64,
        origin: Option<u64>,
    ) -> Result<Admission, MindError> {
        self.receive(report, now, true, origin, None)
    }

    fn citation(&self, id: u64) -> Option<u64> {
        self.citations.as_ref()?.get(&id).copied()
    }

    /// Highest revision delivered from this immediate source on the topic.
    /// Expired observations still establish a floor. A compacted mind is
    /// suitable only for queries at or after its last compaction.
    pub fn latest_revision(&self, source: u64, topic: u64, now: u64) -> Option<u64> {
        let prior = self.prior.as_ref().and_then(|p| p.latest.get(&(topic, source))).copied();
        self.records
            .values()
            .filter(|r| r.delivered <= now && r.topic == topic && r.source == source)
            .map(|r| r.revision)
            .chain(prior)
            .max()
    }

    fn receive(
        &mut self,
        report: &Observation,
        now: u64,
        live: bool,
        cited: Option<u64>,
        earlier_trust: Option<&[u64]>,
    ) -> Result<Admission, MindError> {
        let trusted = earlier_trust.unwrap_or(&self.policy.trusted);
        if report.recipient != self.policy.actor || !trusted.contains(&report.source) {
            return Ok(Admission::Untrusted);
        }
        if let Some(known) = self.records.get(&report.id) {
            return if known == report && self.citation(report.id) == cited {
                Ok(Admission::Duplicate)
            } else {
                Err(MindError::ReusedId(report.id))
            };
        }
        if report.observed > report.delivered || report.expires.is_some_and(|end| end <= report.delivered) {
            return Err(MindError::InvalidDates);
        }
        if report.delivered != now {
            return Err(MindError::WrongTick);
        }
        // Expiry removes support, never the source's revision floor.
        if live && self.latest_revision(report.source, report.topic, now).is_some_and(|r| r > report.revision) {
            return Ok(Admission::Superseded);
        }
        self.records.insert(report.id, report.clone());
        if let Some(origin) = cited {
            std::sync::Arc::make_mut(self.citations.get_or_insert_with(Default::default)).insert(report.id, origin);
        }
        Ok(Admission::Admitted)
    }

    pub fn belief(&self, topic: u64, now: u64) -> Belief {
        self.resolve(topic, now).0
    }

    /// Private accounts considered on a topic, including disagreement.
    /// These IDs explain why a question remains open. Use `support` for
    /// evidence of an unambiguous belief.
    pub fn accounts(&self, topic: u64, now: u64) -> Vec<u64> {
        self.resolve(topic, now).1.into_iter().map(|r| r.id).collect()
    }

    /// Private observation IDs in ascending order for one unambiguous belief.
    /// No evidence is attributed to an unknown or disputed value.
    pub fn support(&self, topic: u64, now: u64) -> Vec<u64> {
        self.known_with_support(topic, now).map(|(_, ids)| ids).unwrap_or_default()
    }

    /// Resolve belief and its evidence in one pass for a private decision.
    pub fn known_with_support(&self, topic: u64, now: u64) -> Option<(u64, Vec<u64>)> {
        let (Belief::Known(value), reports) = self.resolve(topic, now) else { return None };
        Some((value, reports.into_iter().map(|r| r.id).collect()))
    }

    /// Call after delivering the whole tick. Reading the proposal never
    /// consumes it. The host chooses whether and when to act on a change.
    pub fn propose(&self, now: u64) -> Option<Proposal> {
        self.proposal_for(self.policy.topic, DecisionTime::current(now), &[], None).ok()
    }

    /// The agenda has sorted and validated any supplied rows.
    fn proposal_for(
        &self,
        topic: u64,
        time: DecisionTime,
        targets: &[Target],
        goal: Option<u64>,
    ) -> Result<Proposal, WaitReason> {
        let (belief, mut support) = self.resolve_at(topic, time);
        let now = time.known_at;
        let mut fresh =
            support.iter().any(|r| r.delivered == now && !self.prior.as_ref().is_some_and(|p| p.ids.contains(&r.id)));
        let (value, preference) = match belief {
            Belief::Known(value) => (value, None),
            Belief::Unknown => return Err(WaitReason::Unknown),
            Belief::Conflict => {
                let (value, reasons, checked) =
                    goal.and_then(|id| self.prefer(id, now, &mut support)).ok_or(WaitReason::Conflict)?;
                fresh |= checked;
                (value, Some(Box::new(reasons)))
            }
        };
        let target = if targets.is_empty() {
            value
        } else {
            let row = targets.binary_search_by_key(&value, |entry| entry.value).map_err(|_| WaitReason::Unmapped)?;
            targets[row].target
        };
        Ok(Proposal {
            actor: self.policy.actor,
            verb: self.policy.verb,
            topic,
            target,
            evidence: support.iter().map(|r| r.id).collect(),
            reason: if fresh { Reason::Observation } else { Reason::Memory },
            preference,
        })
    }

    fn resolve(&self, topic: u64, now: u64) -> (Belief, Vec<&Observation>) {
        self.resolve_at(topic, DecisionTime::current(now))
    }

    fn resolve_at(&self, topic: u64, time: DecisionTime) -> (Belief, Vec<&Observation>) {
        let delivered = self.records.values().filter(|r| r.topic == topic && r.delivered <= time.known_at);
        let mut latest = BTreeMap::<u64, u64>::new();
        // Expiry removes support, never the fact that a revision superseded another.
        for r in delivered.clone() {
            let revision = latest.entry(r.source).or_insert_with(|| {
                self.prior.as_ref().and_then(|p| p.latest.get(&(topic, r.source))).copied().unwrap_or_default()
            });
            *revision = (*revision).max(r.revision);
        }
        let support: Vec<_> = delivered
            .filter(|r| r.revision == latest[&r.source] && r.expires.is_none_or(|end| time.valid_at < end))
            .collect();
        let belief = match support.first() {
            None => Belief::Unknown,
            Some(first) if support.iter().all(|r| r.value == first.value) => Belief::Known(first.value),
            Some(_) => Belief::Conflict,
        };
        (belief, support)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mind(actor: u64) -> Mind {
        Mind::new(Policy { actor, trusted: vec![7, 8], topic: 4, verb: 60 })
    }

    fn report(id: u64, source: u64, revision: u64, value: u64, tick: u64) -> Observation {
        Observation {
            id,
            recipient: 13,
            source,
            topic: 4,
            value,
            revision,
            observed: 0,
            delivered: tick,
            expires: None,
        }
    }

    #[test]
    fn live_admission_keeps_revision_floors_across_expiry_and_compaction() {
        let mut history = mind(13);
        let mut live = history.clone();
        for id in 1..=5 {
            let r = Observation { expires: Some(3), ..report(id, 7, id, 42, 1) };
            assert_eq!(live.observe_live(&r, 1), Ok(Admission::Admitted));
            history.observe(&r, 1).unwrap();
        }
        assert_eq!(live.compact_for_unique_stream(3), 5);
        let snapshot = live.clone();
        let stale = report(6, 7, 4, 33, 3);
        assert_eq!(live.observe_live(&stale, 3), Ok(Admission::Superseded));
        assert_eq!(live, snapshot);
        assert!(history.observe(&stale, 3).unwrap());
        for r in [report(7, 7, 5, 1, 4), report(8, 7, 5, 2, 4), report(9, 7, 6, 3, 5)] {
            history.observe(&r, r.delivered).unwrap();
            assert_eq!(live.observe_live(&r, r.delivered), Ok(Admission::Admitted));
            assert_eq!(live.observe_live(&r, r.delivered), Ok(Admission::Duplicate));
        }
        for tick in 3..=6 {
            assert_eq!(live.belief(4, tick), history.belief(4, tick));
            assert_eq!(live.support(4, tick), history.support(4, tick));
            assert_eq!(live.propose(tick), history.propose(tick));
        }
        assert_eq!(live.belief(4, 4), Belief::Conflict);
    }

    #[test]
    fn admission_compares_only_this_sources_received_revisions_on_this_topic() {
        let mut live = mind(13);
        live.observe(&report(1, 7, 8, 1, 9), 9).unwrap();
        live.observe(&report(2, 8, 8, 1, 1), 1).unwrap();
        live.observe(&Observation { topic: 5, ..report(3, 7, 8, 1, 1) }, 1).unwrap();
        assert_eq!(live.observe_live(&report(4, 7, 1, 1, 2), 2), Ok(Admission::Admitted));
        assert_eq!(live.observe_live(&report(5, 7, 1, 1, 9), 9), Ok(Admission::Superseded));
    }

    #[test]
    fn support_tracks_the_private_cut_in_id_order() {
        let mut person = mind(13);
        for event in [
            report(90, 7, 1, 2, 1),
            report(30, 8, 1, 2, 2),
            Observation { expires: Some(5), ..report(5, 7, 2, 3, 3) },
            Observation { expires: Some(6), ..report(8, 8, 2, 3, 4) },
        ] {
            person.observe(&event, event.delivered).unwrap();
        }
        let expected: &[&[u64]] = &[&[], &[90], &[30, 90], &[], &[5, 8], &[8], &[]];
        for (tick, ids) in (0..).zip(expected) {
            assert_eq!(person.support(4, tick), *ids);
            assert!(person.support(5, tick).is_empty());
        }
    }

    #[test]
    fn memory_follows_what_this_person_received_at_each_cut() {
        let events = [
            report(1, 7, 1, 2, 0),
            Observation { observed: 10, expires: Some(20), ..report(2, 7, 2, 5, 12) },
            report(3, 7, 1, 2, 13),
        ];
        let mut person = mind(13);
        let mut stranger = mind(14);
        let mut cuts = vec![person.clone()];
        for event in &events {
            assert_eq!(person.observe(event, event.delivered), Ok(true));
            assert_eq!(stranger.observe(event, event.delivered), Ok(false));
            cuts.push(person.clone());
        }
        assert_eq!(stranger, mind(14));
        assert_eq!(person.propose(11).unwrap().target, 2);
        let proposal = Proposal {
            actor: 13,
            verb: 60,
            target: 5,
            topic: 4,
            evidence: vec![2],
            reason: Reason::Observation,
            preference: None,
        };
        assert_eq!(person.propose(12), Some(proposal.clone()));
        assert_eq!(person.propose(13), Some(Proposal { reason: Reason::Memory, ..proposal }));
        assert_eq!(person.belief(4, 20), Belief::Unknown);
        assert!(person.propose(20).is_none());
        for (cut, mut restored) in cuts.into_iter().enumerate() {
            for event in &events[cut..] {
                restored.observe(event, event.delivered).unwrap();
            }
            assert_eq!(restored, person);
            for tick in 0..=21 {
                assert_eq!(restored.propose(tick), person.propose(tick));
            }
        }
    }

    #[test]
    fn source_revisions_are_local_and_delivery_order_is_irrelevant() {
        let events = [report(9, 7, 30, 2, 1), report(7, 8, 1, 5, 1), report(6, 7, 29, 5, 1)];
        let mut reference = None;
        for order in [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] {
            let mut person = mind(13);
            for index in order {
                person.observe(&events[index], 1).unwrap();
            }
            assert_eq!(person.belief(4, 1), Belief::Conflict);
            assert!(person.propose(1).is_none());
            person.observe(&report(10, 8, 2, 2, 2), 2).unwrap();
            assert_eq!(person.propose(2).unwrap().evidence, [9, 10]);
            assert_eq!(&person, reference.get_or_insert_with(|| person.clone()));
        }
    }

    #[test]
    fn same_revision_disagreement_withholds_action_until_resolved() {
        let mut person = mind(13);
        person.observe(&report(8, 7, 1, 2, 0), 0).unwrap();
        person.observe(&report(2, 7, 1, 5, 0), 0).unwrap();
        assert_eq!(person.belief(4, 0), Belief::Conflict);
        assert!(person.propose(0).is_none());
        person.observe(&report(3, 7, 2, 5, 1), 1).unwrap();
        assert_eq!(person.propose(1).unwrap().evidence, [3]);
    }

    #[test]
    fn rejected_or_repeated_deliveries_cannot_change_private_state() {
        let mut person = mind(13);
        let event = Observation { topic: 9, ..report(3, 7, 1, 8, 2) };
        let initial = person.clone();
        assert_eq!(person.observe(&event, 1), Err(MindError::WrongTick));
        assert_eq!(person.observe(&event, 3), Err(MindError::WrongTick));
        assert_eq!(person.observe(&Observation { observed: 3, ..event }, 2), Err(MindError::InvalidDates));
        assert_eq!(person.observe(&Observation { expires: Some(2), ..event }, 2), Err(MindError::InvalidDates));
        assert_eq!(person.observe(&Observation { source: 77, ..event }, 2), Ok(false));
        assert_eq!(person, initial);
        assert_eq!(person.observe(&event, 2), Ok(true));
        let admitted = person.clone();
        assert_eq!(person.observe(&event, 3), Ok(false));
        assert_eq!(person.observe(&Observation { value: 42, ..event }, 2), Err(MindError::ReusedId(3)));
        assert_eq!(person, admitted);
        assert_eq!(person.belief(9, 2), Belief::Known(8));
        assert_eq!(person.propose(2), None);
    }
}
