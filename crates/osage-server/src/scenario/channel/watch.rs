// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! A pending watch consumes no region thread. The world still calls the
//! exchange once per update. Only new scenario commits can wake readers.

use super::{Limits, PageError, PerceptionBatch, Read, ScenarioHost, Watch, WorldActionReply};
use osage_scenario::PerceptionHead;
use std::collections::BTreeMap;

impl ScenarioHost {
    pub(super) fn start_read(&mut self, read: Read, before: usize, limits: Limits) -> Option<WorldActionReply> {
        let delivery = self.seats.get(&read.session).filter(|s| s.active).and_then(|s| s.delivery.as_ref());
        // Never replay bytes from a different projection. Keep the
        // initial choice until this seat is released.
        if delivery.is_some_and(|d| d.meetings != read.meetings || d.citations != read.citations) {
            return Some(read.respond(Err(PageError::Invalid)));
        }
        if let Some(d) = delivery
            && read.after == d.after
        {
            return Some(read.respond(Ok(d.bytes.clone())));
        }
        if let Some(wait) = self.watches.get(&read.session) {
            // A retry shares its original deadline and one eventual reply.
            return (wait.read != read).then(|| read.respond(Err(PageError::Invalid)));
        }
        if read.watch
            && let Some(d) = delivery
            && read.after == Some(d.sent)
            && d.current.is_some()
            && d.next.position.next == before
            && (self.run.cut() != before || !self.ended())
        {
            // Compare against the cut before this update. A watch arriving
            // just in time for a commit must include that commit.
            let until = before.saturating_add(limits.ticks.get());
            self.watches.insert(read.session, Watch { read, checked: before, until });
            return None;
        }
        // The first page, backlog (including a split tick), late renewals
        // and a completed run all use ordinary bounded delivery.
        Some(read.respond(self.read_now(read, limits)))
    }

    pub(super) fn wake_readers(&mut self, limits: Limits, replies: &mut Vec<WorldActionReply>) {
        let listeners = self
            .watches
            .keys()
            .filter_map(|s| self.seats.get(s).filter(|seat| seat.active).map(|seat| seat.actor))
            .collect();
        let mut heads = self
            .run
            .commits()
            .next_back()
            .expect("a watch requires a committed situation")
            .receipt
            .perception_heads(&listeners, limits.observations);
        let mut pending = std::mem::take(&mut self.watches);
        pending.retain(|_, wait| {
            let result = match self.check_watch(wait, &mut heads, limits) {
                Ok(None) => {
                    wait.checked = self.run.cut();
                    return true;
                }
                Ok(Some(bytes)) => Ok(bytes),
                Err(error) => Err(error),
            };
            replies.push(wait.read.respond(result));
            false
        });
        self.watches = pending;
    }

    fn check_watch(
        &mut self,
        wait: &Watch,
        heads: &mut BTreeMap<u64, PerceptionHead>,
        limits: Limits,
    ) -> Result<Option<Vec<u8>>, PageError> {
        let read = wait.read;
        let seat = self.seats.get(&read.session).filter(|s| s.active).ok_or(PageError::Invalid)?;
        let d = seat.delivery.as_ref().filter(|d| Some(d.sent) == read.after).ok_or(PageError::Invalid)?;
        let cut = self.run.cut();
        let span = cut - d.next.position.next;
        if wait.checked.checked_add(1) != Some(cut) || span > limits.ticks.get() {
            // A direct host step or reduced world budget requires normal
            // catch-up. Never skip a tick we have not checked for this role.
            return self.read_now(read, limits).map(Some);
        }

        let head = heads.remove(&seat.actor).unwrap_or_default();
        let current = if head.next.is_some() {
            None
        } else {
            let previous = d.current.as_deref().ok_or(PageError::Invalid)?;
            let mut now = self.situation(read).ok_or(PageError::Invalid)?;
            if head.events.is_empty() && cut < wait.until && span < limits.ticks.get() && !self.ended() {
                // A new clock reading by itself conveys no change. Compare
                // all other fields, including deadlines and possession.
                let tick = now.tick;
                now.tick = previous.tick;
                if &now == previous {
                    return Ok(None);
                }
                now.tick = tick;
            }
            Some(now)
        };
        // Every intervening commit was silent for this player. Keep the
        // previous receipt intact until the new page has been encoded.
        let mut next = d.next.clone();
        next.position.next = cut - usize::from(head.next.is_some());
        next.within = head.next;
        let batch = PerceptionBatch { events: head.events, next, more: head.next.is_some() };
        self.publish(read, batch, current, limits).map(Some)
    }
}
