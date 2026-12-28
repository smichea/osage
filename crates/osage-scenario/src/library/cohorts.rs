// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Turn declared groups and shifts into distinct individual inputs.
//! The existing placement pass still decides eligibility and assignment.

use super::{BTreeMap, BTreeSet, BuildError, Deserialize, Member, Population, Role, Slot, invalid};
use crate::minds::Attribution;

/// Origin labels stated to one listener. The mission linker checks each
/// observation's recipient once the actual signals and perceptions are known.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Disclosures {
    pub actor: u64,
    pub attributions: Vec<Attribution>,
}

/// The first position and member share an actor ID. Subsequent people
/// receive consecutive IDs and time-shifted presence and goal windows.
/// Each requires an authored slot. Every outcome memory reserves one
/// consecutive ID per member. No evidence enters anyone's memory.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Cohort {
    pub count: u32,
    pub stagger: u64,
    pub position: Role,
    pub member: Member,
    /// Omitted listeners have no disclosed origins, even with a shared threshold.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub disclosures: Vec<Disclosures>,
    /// Support for the group size and schedule, separate from the profile.
    pub evidence: Vec<u64>,
}

fn include(target: &mut Vec<u64>, ids: &[u64]) {
    target.extend_from_slice(ids);
    target.sort_unstable();
    target.dedup();
}

impl Cohort {
    fn check(&self, duration: u64) -> Result<u64, BuildError> {
        let first = self.position.id;
        let problem = |why: &str| invalid(format!("cohorts[{first}]"), why);
        if self.count == 0 || self.member.policy.actor != first || self.member.role.trim().is_empty() {
            return Err(problem("give a positive count and a single starting actor ID and role"));
        }
        if self.evidence.is_empty() || self.position.evidence.is_empty() || self.member.evidence.is_empty() {
            return Err(problem("support the group, placement and behaviour"));
        }
        if self.member.offer.is_some() || !self.member.attributions.is_empty() {
            return Err(problem("individual offers and personal attributions cannot be copied to a group"));
        }
        let last = u64::from(self.count - 1);
        let shift = last.checked_mul(self.stagger).ok_or_else(|| problem("shift overflow"))?;
        if self.position.enters >= self.position.leaves
            || self.position.leaves.checked_add(shift).is_none_or(|t| t > duration)
            || self
                .member
                .goals
                .iter()
                .any(|g| g.opens < self.position.enters || g.opens >= g.before || g.before > self.position.leaves)
        {
            return Err(problem("the presence and goal windows must fit every shift"));
        }
        first.checked_add(last).ok_or_else(|| problem("actor ID overflow"))
    }

    fn emit(&self, offset: u64) -> (Role, Member) {
        // The last shift bounds all additions, including each goal.
        let shift = offset * self.stagger;
        let mut position = self.position.clone();
        let mut member = self.member.clone();
        position.id += offset;
        position.enters += shift;
        position.leaves += shift;
        include(&mut position.evidence, &self.evidence);
        include(&mut member.evidence, &self.evidence);
        for id in &mut member.policy.trusted {
            if *id == self.position.id {
                *id = position.id;
            }
        }
        member.policy.actor = position.id;
        for g in &mut member.goals {
            g.opens += shift;
            g.before += shift;
        }
        for rule in &mut member.outcome_memories {
            // The interval check below bounded the last member's ID.
            rule.id += offset;
        }
        (position, member)
    }
}

impl Population {
    /// Expand only the requested roster. The caller must still check
    /// individual eligibility, support and scheduled observations.
    pub fn expand_cohorts(mut self, slots: &[Slot], duration: u64) -> Result<Self, BuildError> {
        if self.cohorts.is_empty() {
            return Ok(self);
        }
        let mut groups = std::mem::take(&mut self.cohorts);
        groups.sort_by_key(|g| g.position.id);
        let reserved: BTreeSet<_> = self
            .people
            .iter()
            .map(|p| p.id)
            .chain(self.roles.iter().map(|r| r.id))
            .chain(self.cast.iter().map(|m| m.policy.actor))
            .chain(self.actor_editions.iter().map(|e| e.actor))
            .collect();
        let mut previous = None;
        let mut ranges = Vec::new();
        let mut available = slots.len().saturating_sub(self.roles.len());
        for group in &groups {
            let from = group.position.id;
            let through = group.check(duration)?;
            if previous.is_some_and(|last| last >= from) || reserved.range(from..=through).next().is_some() {
                return Err(invalid(format!("cohorts[{from}]"), "overlapping actor IDs"));
            }
            previous = Some(through);
            for rule in &group.member.outcome_memories {
                let end = rule.id.checked_add(through - from).ok_or_else(|| {
                    invalid(format!("cohorts[{from}].outcome_memories[{}]", rule.id), "observation ID overflow")
                })?;
                ranges.push((rule.id, end, from));
            }
            available = available
                .checked_sub(group.count as usize)
                .ok_or_else(|| invalid("cohorts", "more assigned roles than supplied slots"))?;
        }
        // Compare inclusive ranges without expanding the roster. A range
        // may end at u64::MAX. Linking still checks all other observations.
        ranges.sort_unstable();
        for pair in ranges.windows(2) {
            let (start, _, owner) = pair[1];
            if start <= pair[0].1 {
                return Err(invalid(
                    format!("cohorts[{owner}].outcome_memories[{start}]"),
                    "overlapping observation IDs",
                ));
            }
        }
        let mut disclosures = BTreeMap::new();
        let mut observations = BTreeSet::new();
        for group in &mut groups {
            let first = group.position.id;
            for row in group.disclosures.drain(..) {
                let path = format!("cohorts[{first}].disclosures[{}]", row.actor);
                if row.actor < first || row.actor - first >= u64::from(group.count) {
                    return Err(invalid(path, "listener outside this cohort"));
                }
                for a in &row.attributions {
                    if !observations.insert(a.observation) {
                        return Err(invalid(path, format!("repeated attribution for observation {}", a.observation)));
                    }
                }
                if disclosures.insert(row.actor, row.attributions).is_some() {
                    return Err(invalid(path, "duplicate listener"));
                }
            }
        }
        for group in groups {
            for i in 0..u64::from(group.count) {
                let (position, mut member) = group.emit(i);
                if let Some(labels) = disclosures.remove(&position.id) {
                    member.attributions = labels;
                }
                self.roles.push(position);
                self.cast.push(member);
            }
        }
        Ok(self)
    }
}
