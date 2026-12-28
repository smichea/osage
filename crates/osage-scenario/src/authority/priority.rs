// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Private alarms for a competing goal during an existing meeting.
//! Neither the current physical contact check nor its next scheduled
//! time can enter this clock.

use super::*;

/// Author-only reason for an attempt. A later receipt determines
/// whether the order actually interrupted the meeting.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize)]
pub struct PriorityChange {
    pub meeting: Cause,
    pub commitment: u64,
    pub urgent: u64,
    pub estimated_ticks: u64,
    pub reason: minds::LastChance,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct Hold {
    pub commitment: u64,
    pub meeting: Cause,
    next: Option<u64>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(super) struct Reviews {
    holds: BTreeMap<u64, Hold>,
    scheduled: BTreeSet<(u64, u64)>,
}

impl Reviews {
    pub(super) fn protected(&self, actor: u64) -> bool {
        self.holds.contains_key(&actor)
    }

    pub(super) fn hold(&self, actor: u64) -> Option<Hold> {
        self.holds.get(&actor).copied()
    }

    fn remove(&mut self, actor: u64) {
        if let Some(Hold { next: Some(tick), .. }) = self.holds.remove(&actor) {
            self.scheduled.remove(&(tick, actor));
        }
    }

    fn insert(&mut self, actor: u64, hold: Hold) {
        self.remove(actor);
        if let Some(tick) = hold.next {
            self.scheduled.insert((tick, actor));
        }
        self.holds.insert(actor, hold);
    }

    pub(super) fn reschedule(clock: &mut Arc<Self>, actor: u64, hold: Hold, next: Option<u64>) {
        if next != hold.next {
            Arc::make_mut(clock).insert(actor, Hold { next, ..hold });
        }
    }
}

impl State {
    /// Called only for protected carriers participating in this exchange.
    /// A check of unchanged physical conditions cannot wake the decision.
    pub(super) fn sync_meeting(&mut self, actor: u64, commitment: u64) {
        let current = self.awaiting_recipient(actor).map(RecipientWait::cause).or_else(|| self.outstanding(actor));
        if current == self.priorities.hold(actor).map(|hold| hold.meeting) {
            return;
        }
        let clock = Arc::make_mut(&mut self.priorities);
        if let Some(meeting) = current {
            clock.insert(actor, Hold { commitment, meeting, next: Some(self.next_tick + 1) });
        } else {
            clock.remove(actor);
            // A broken or expired offer can also free a deferred errand.
            let person = self.people.get_mut(&actor).unwrap();
            if person.journey.is_none() {
                person.wake = true;
                self.ready.push(actor);
            }
        }
    }

    pub(super) fn review_meetings(&mut self) {
        if self.priorities.scheduled.first().is_none_or(|&(tick, _)| tick > self.next_tick) {
            return;
        }
        let clock = Arc::make_mut(&mut self.priorities);
        while let Some(&(tick, actor)) = clock.scheduled.first()
            && tick <= self.next_tick
        {
            clock.scheduled.pop_first();
            clock.holds.get_mut(&actor).expect("pending meeting").next = None;
            self.people.get_mut(&actor).unwrap().wake = true;
            self.ready.push(actor);
        }
    }
}
