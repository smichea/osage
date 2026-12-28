// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! A second question can be motivated by an unanswered first one.
//! Neither speaker gets access to the other person's private evidence.

use super::*;

/// A reserved incoming account has one purpose, identified by the
/// outgoing reply's (opening tick, signal ID).
pub(crate) type Consultations = BTreeMap<u64, Key>;

pub(crate) fn consultations(
    signals: &BTreeMap<Key, Signal>,
    calendar: &mut Calendar,
) -> Result<Consultations, BuildError> {
    let mut links = Consultations::new();
    for (&key, reply) in signals {
        let Some(rule) = &reply.confirmation else { continue };
        for &id in &rule.consult {
            if links.insert(id, key).is_some() {
                return Err(invalid(
                    format!("signals[{}].confirmation", reply.id),
                    format!("duplicate consultation {id}"),
                ));
            }
        }
    }
    if links.is_empty() {
        return Ok(links);
    }

    // Validate after all IDs are known, independently of author order.
    let by_id: BTreeMap<_, _> = signals.values().map(|s| (s.id, s)).collect();
    let mut visited = BTreeMap::new();
    for (&id, key) in &links {
        let reply = &signals[key];
        let path = format!("signals[{}].confirmation", reply.id);
        let Some(check) = by_id.get(&id) else {
            return Err(invalid(path, format!("missing consultation {id}")));
        };
        if check.recipient != reply.source
            || check.topic != reply.topic
            || check.inquiry.as_ref().is_none_or(|q| q.goal.is_some())
        {
            return Err(invalid(
                path,
                format!("consultation {id} must ask about this topic for this speaker without a goal"),
            ));
        }
        // Every chain needs an independently initiated first question.
        let mut current = id;
        while let Some(&(_, parent)) = links.get(&current) {
            if let Some(&start) = visited.get(&current) {
                if start == id {
                    return Err(invalid(path, "circular consultation"));
                }
                break;
            }
            visited.insert(current, id);
            current = parent;
        }
    }

    // The return must arrive by the last tick of the local reply window.
    // Do not anticipate actual loss, travel, interpretation or extra delays.
    calendar.retain(|_, rows| {
        rows.retain_mut(|row| {
            let Some(parent) = links.get(&row.signal.1) else { return true };
            let check = &signals[&row.signal];
            let end = signals[parent].last_dispatch().expect("checked reply window");
            let Some(last) = end.checked_sub(check.delay) else { return false };
            if last < check.first_dispatch().expect("checked inquiry") {
                return false;
            }
            let question = check.inquiry.as_ref().expect("checked consultation");
            row.last = row.last.min(last - question.delay);
            true
        });
        !rows.is_empty()
    });
    Ok(links)
}

impl Package {
    /// Count labels on the primary belief only. In particular a motive
    /// for choosing different words cannot provide corroboration.
    pub(in crate::authority) fn missing_origins(
        &self,
        signal: &Signal,
        speaker: &Mind,
        support: &[u64],
    ) -> Option<(u64, u64)> {
        let required = signal.confirmation.as_ref()?.minimum;
        let known = speaker.count_origins(support.iter().copied(), self.corroboration.get(&signal.source), required);
        (known < required).then_some((known, required))
    }

    pub(super) fn consultation_need(&self, state: &State, parent: Key) -> Option<WaitReason> {
        let reply = &self.signals[&parent];
        let actor = reply.source;
        if !state.inquiries.received.contains(&reply.id)
            || state.manual.contains(&actor)
            || self.stationary(state, actor).is_none()
        {
            return None;
        }
        let required = reply.confirmation.as_ref().expect("checked consultation").minimum;
        state.people[&actor].mind.report_need(reply.topic, state.next_tick, required, self.corroboration.get(&actor))
    }
}
