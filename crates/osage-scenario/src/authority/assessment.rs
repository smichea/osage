// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Schedule a listener's comparison with a subsequent personal sighting.
//! The authored row identifies a question. It supplies neither answer.

use crate::{BuildError, Cause, Draft, Member, Package, Receipt, State, build::invalid, minds};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Due {
    signal: (u64, u64),
    sights: Vec<u64>,
}

/// Tick of the check → signal keys in report ID order.
pub(crate) type Checks = BTreeMap<u64, Vec<Due>>;

pub(crate) fn schedule(
    draft: &Draft,
    cast: &BTreeMap<u64, Member>,
    mut require: impl FnMut(String, &[u64]) -> Result<(), BuildError>,
) -> Result<Checks, BuildError> {
    let mut due = Checks::new();
    if draft.signals.iter().all(|s| s.check.is_none()) {
        return Ok(due);
    }
    let looks: BTreeMap<_, _> = draft.looks.iter().map(|l| (l.id, l)).collect();
    let mut topics = BTreeMap::new();
    let mut alternatives = BTreeMap::new();
    for signal in &draft.signals {
        let Some(check) = &signal.check else { continue };
        let path = format!("signals[{}].check", signal.id);
        require(path.clone(), &check.evidence)?;
        let listener = &cast[&signal.recipient];
        let goal = listener
            .goals
            .iter()
            .find(|g| g.id == check.goal)
            .ok_or_else(|| invalid(&path, "unknown listener goal"))?;
        let mut sights = check.sights.clone();
        sights.sort_unstable();
        let sight =
            sights.first().and_then(|id| looks.get(id)).ok_or_else(|| invalid(&path, "require a known sighting"))?;
        let mut targets = BTreeSet::new();
        for id in &sights {
            let other = looks.get(id).ok_or_else(|| invalid(&path, "unknown sighting"))?;
            if other.search.is_some() {
                return Err(invalid(path, "a prediction needs a fixed observation time"));
            }
            if !targets.insert(other.target)
                || (sights.len() > 1 && sight.subject.is_none())
                || (other.actor, other.topic, other.subject, other.tick, other.revision)
                    != (sight.actor, sight.topic, sight.subject, sight.tick, sight.revision)
            {
                return Err(invalid(path, "require distinct positions for the same observation"));
            }
        }
        let question = (signal.recipient, goal.id, sight.topic);
        if alternatives.entry(question).or_insert_with(|| sights.clone()) != &sights {
            return Err(invalid(path, "compare forecasts about the same question with the same observations"));
        }
        if sight.actor != signal.recipient
            || sight.topic == goal.topic
            || (signal.language.is_none() && sight.topic != signal.topic)
        {
            return Err(invalid(path, "require the listener's own sight of an earlier, distinct question"));
        }
        // The compiler already checked the latest possible delivery.
        if signal.first_dispatch().expect("checked opportunity") + signal.delay >= sight.tick
            || sight.tick >= goal.before
        {
            return Err(invalid(
                path,
                "require a possible delivery before the check and the check before the deadline",
            ));
        }
        let history = topics.entry((signal.recipient, goal.id, signal.source)).or_insert_with(BTreeSet::new);
        if !history.insert(sight.topic) || history.len() > minds::MAX_CHECKS {
            return Err(invalid(path, "duplicate question or too many personal checks for this informant"));
        }
        due.entry(sight.tick).or_default().push(Due { signal: (signal.dispatch, signal.id), sights });
    }
    for keys in due.values_mut() {
        keys.sort_unstable_by_key(|row| row.signal.1);
    }
    Ok(due)
}

impl Package {
    /// Evaluate only after admitting all perceptions at the current tick.
    pub(super) fn check_reports(&self, state: &mut State, receipt: &mut Receipt) {
        let now = state.next_tick();
        let Some(keys) = self.checks.get(&now) else { return };
        for row in keys {
            let signal = &self.signals[&row.signal];
            let actor = signal.recipient;
            let check = signal.check.as_ref().expect("scheduled check");
            let goal = self.cast[&actor].goals.iter().find(|g| g.id == check.goal).expect("checked goal");
            let person = state.people.get_mut(&actor).unwrap();
            let Some(result) = row.sights.iter().find_map(|&id| person.mind.check_report(goal, signal.id, id, now))
            else {
                continue;
            };
            receipt.record(
                Cause::Assessment(signal.id),
                now,
                vec![Cause::Observation(signal.id), Cause::Observation(result.sight)],
                &check.evidence,
            );
            receipt.assessments.push(result);
        }
    }
}
