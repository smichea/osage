// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! A carrier can stay for first contact before an offer exists.
//! The private wake index is never an input to the carrier's mind.

use super::*;

#[cfg(test)]
mod tests;

/// A decision to wait at the chosen destination. No information about
/// the other person's route, expected arrival or consent is included.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub struct RecipientWait {
    pub actor: u64,
    pub recipient: u64,
    pub place: u64,
    pub began: u64,
    pub before: u64,
}

impl RecipientWait {
    pub(super) fn cause(self) -> Cause {
        Cause::WaitForRecipient { tick: self.began, actor: self.actor }
    }
}

/// At most one expiry or earlier opportunity per waiting carrier.
/// Pair indexes allow a single recipient to have multiple visitors.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(super) struct Meetings {
    active: BTreeMap<u64, (RecipientWait, u64)>,
    by_recipient: BTreeSet<(u64, u64)>,
    scheduled: BTreeSet<(u64, u64)>,
}

impl Meetings {
    pub(super) fn contains(&self, actor: u64) -> bool {
        self.active.contains_key(&actor)
    }

    pub(super) fn due(&self, now: u64, attempts: &[Attempt]) -> BTreeSet<u64> {
        if self.active.is_empty() {
            return BTreeSet::new();
        }
        let mut due: BTreeSet<_> = self.scheduled.range((now, 0)..=(now, u64::MAX)).map(|&(_, id)| id).collect();
        for attempt in attempts {
            if attempt.result.is_err() && attempt.replaced.is_none() {
                continue;
            }
            // A new journey can cancel a visit or bring forward a meeting.
            // Replacing a journey with a decision to stay also changes the calendar.
            let actor = attempt.order.actor;
            if self.active.contains_key(&actor) {
                due.insert(actor);
            }
            due.extend(self.by_recipient.range((actor, 0)..=(actor, u64::MAX)).map(|&(_, id)| id));
        }
        due
    }

    fn remove(&mut self, actor: u64) {
        if let Some((wait, check)) = self.active.remove(&actor) {
            self.by_recipient.remove(&(wait.recipient, actor));
            self.scheduled.remove(&(check, actor));
        }
    }

    fn set(&mut self, wait: RecipientWait, check: u64) {
        self.remove(wait.actor);
        self.active.insert(wait.actor, (wait, check));
        self.by_recipient.insert((wait.recipient, wait.actor));
        self.scheduled.insert((check, wait.actor));
    }
}

impl State {
    /// Author inspection. A wait ends at first contact, withdrawal or
    /// timeout. Only a real offer can appear in [Self::outstanding].
    pub fn awaiting_recipient(&self, actor: u64) -> Option<RecipientWait> {
        self.meetings.active.get(&actor).map(|&(wait, _)| wait)
    }

    fn release_wait(&mut self, actor: u64) {
        Arc::make_mut(&mut self.meetings).remove(actor);
        // Observations received during the wait remain available to the
        // agenda. A new player trip already schedules a wake on arrival.
        let person = self.people.get_mut(&actor).unwrap();
        if person.journey.is_none() {
            person.wake = true;
            self.ready.push(actor);
        }
    }
}

impl Package {
    pub(super) fn meeting_view(&self, state: &State, actor: u64) -> Option<MeetingView> {
        let offered = state.standing.contains_key(&actor);
        if !offered && !state.meetings.contains(actor) {
            return None;
        }
        let offer = self.cast[&actor].offer.as_ref()?;
        offer.wait_for_recipient.as_ref()?;
        Some(MeetingView { commitment: offer.goal?, recipient: offer.recipient, object: offer.object, offered })
    }

    /// Use the original commitment across repeated decisions at the
    /// same place. Once offered, loss of contact ends that offer.
    pub(super) fn check_handover(
        &self,
        state: &mut State,
        receipt: &mut Receipt,
        from: u64,
        attempt: Option<(u64, Cause)>,
        offer: &Offer,
        goal: Option<&minds::Goal>,
    ) -> Option<(u64, Cause)> {
        let now = state.next_tick;
        let previous = state.standing.get(&from);
        let visit = state.awaiting_recipient(from);
        let (place, parent) = match (previous, visit) {
            (Some(standing), _) => (standing.place, standing.event),
            (_, Some(wait)) => (wait.place, wait.cause()),
            _ => attempt.expect("a new handover requires an attempt"),
        };
        let recipient = offer.recipient;
        let failure = if goal.is_some_and(|g| now >= g.before) {
            Some(Refusal::OfferExpired)
        } else if ((visit.is_some() || state.priorities.protected(from)) && state.people[&from].journey.is_some())
            || self.stationary(state, from) != Some(place)
        {
            Some(Refusal::Withdrawal)
        } else if state.holder(offer.object) != Some(from) {
            Some(Refusal::NoCustody)
        } else if self.stationary(state, recipient) != Some(place) {
            if previous.is_none()
                && let (Some(policy), Some(goal)) = (&offer.wait_for_recipient, goal)
                && now + 1 < goal.before
            {
                let wait = visit.unwrap_or_else(|| {
                    let wait = RecipientWait { actor: from, recipient, place, began: now, before: goal.before };
                    receipt.record(wait.cause(), now, vec![parent], &policy.evidence);
                    receipt.recipient_waits.push(wait);
                    wait
                });
                self.schedule_contact(state, wait);
                return None;
            }
            Some(Refusal::NoRecipient)
        } else {
            None
        };
        if visit.is_some() {
            state.release_wait(from);
        }
        if let Some(why) = failure {
            receipt.failed_exchanges.push((from, why));
            return None;
        }
        Some((place, parent))
    }

    /// Recheck after the first possible change of anchor. This includes
    /// intermediate stops. At the final admissible tick resolve even a
    /// failed meeting, so the agenda can resume at the deadline.
    fn schedule_contact(&self, state: &mut State, wait: RecipientWait) {
        let now = state.next_tick;
        let recipient = wait.recipient;
        let last = wait.before - 1;
        let enters = self.program.space.people()[&recipient].enters;
        let next = if enters > now {
            enters
        } else {
            state.people[&recipient]
                .journey
                .as_ref()
                .and_then(|j| unfinished(&j.route, now))
                .map_or(last, |step| step.arrive)
        };
        let check = next.min(last);
        debug_assert!(check > now);
        if state.meetings.active.get(&wait.actor) != Some(&(wait, check)) {
            Arc::make_mut(&mut state.meetings).set(wait, check);
        }
    }
}
