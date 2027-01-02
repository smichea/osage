// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
//! Bounded per-slot staging and frame-boundary publication of prepared
//! visual replacements.
//!
//! A slot keeps its drawable handle until a replacement has been admitted,
//! acknowledged as uploaded and published by a later frame boundary. This
//! module performs no GPU work. The caller uploads what [`Publisher::admit`]
//! returns and reports the result with [`Publisher::settle`]. Every handle
//! given to the publisher comes back once: in a [`Retired`] or [`Refused`]
//! value. Dropping the publisher drops the handles it still owns.

/// Largest number of slots in one publisher.
pub const MAX_SLOTS: usize = 1024;
/// Largest number of replacements held at once.
pub const MAX_PENDING: usize = 256;

/// Identity of the content behind a handle, such as its digest.
pub type Payload = [u8; 32];

/// Fixed bounds of a publisher.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limits {
    /// Slots, in `1..=MAX_SLOTS`.
    pub slots: usize,
    /// Replacements held at once, in `1..=MAX_PENDING`.
    pub pending: usize,
    /// Total upload cost of the held replacements.
    pub pending_bytes: u64,
}

/// One occupant of a slot.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Target {
    /// Slot index.
    pub slot: usize,
    /// Generation from [`Publisher::generation`].
    pub generation: u64,
}

/// Names one replacement. Only meaningful to the publisher that issued it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Ticket(u64);

/// How a submitted upload settled.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Upload {
    /// The handle is ready to draw.
    Done,
    /// The handle cannot be drawn.
    Failed,
}

/// Why a handle came back.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Why {
    /// A newer drawable took its place.
    Replaced,
    /// A newer replacement was staged.
    Superseded,
    /// The replacement was cancelled.
    Cancelled,
    /// The upload failed.
    Failed,
    /// The slot was released.
    Released,
    /// The publisher was drained.
    Drained,
}

/// Why a call was refused. A refusal changes nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    /// A limit is outside its range.
    Limits,
    /// The publisher was drained.
    Closed,
    /// No such slot.
    Slot,
    /// The slot has another occupant.
    Stale,
    /// Same payload as the target, or an upload already acknowledged.
    Duplicate,
    /// No room for another replacement.
    Full,
    /// The cost does not fit the byte bound.
    Bytes,
    /// A slot generation or the ticket counter ran out.
    Exhausted,
    /// The frame identifier did not increase.
    Frame,
    /// No replacement has this ticket.
    Ticket,
    /// The replacement was never admitted.
    NotSubmitted,
}

/// A handle returned to its owner.
#[derive(Debug, PartialEq, Eq)]
pub struct Retired<H> {
    /// Slot it was staged for.
    pub slot: usize,
    /// Generation it was staged for.
    pub generation: u64,
    /// Its content identity.
    pub payload: Payload,
    /// The owned handle.
    pub handle: H,
    /// Why it came back.
    pub why: Why,
}

/// A handle that was not accepted.
#[derive(Debug, PartialEq, Eq)]
pub struct Refused<H> {
    /// Why it was refused.
    pub error: Error,
    /// The handle given to the call.
    pub handle: H,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum State {
    Queued,
    Submitted,
    Ready,
    // Submitted, no longer wanted and still owned until it settles.
    Abandoned(Why),
}

#[derive(Debug)]
struct Entry<H> {
    ticket: Ticket,
    target: Target,
    payload: Payload,
    bytes: u64,
    state: State,
    handle: H,
}

#[derive(Debug)]
struct Slot<H> {
    generation: u64,
    exhausted: bool,
    live: Option<(Payload, H)>,
}

/// Owner of drawable handles and their pending replacements. All storage is
/// allocated by [`Publisher::new`].
#[derive(Debug)]
pub struct Publisher<H> {
    slots: Vec<Slot<H>>,
    // At most one entry per slot is not abandoned.
    entries: Vec<Option<Entry<H>>>,
    max_bytes: u64,
    last: Ticket,
    frame: Option<u64>,
    allowance: u64,
    closed: bool,
}

impl<H> Publisher<H> {
    /// An empty publisher within `limits`.
    pub fn new(limits: Limits) -> Result<Self, Error> {
        if !(1..=MAX_SLOTS).contains(&limits.slots) || !(1..=MAX_PENDING).contains(&limits.pending) {
            return Err(Error::Limits);
        }
        let mut slots = Vec::with_capacity(limits.slots);
        slots.resize_with(limits.slots, || Slot { generation: 0, exhausted: false, live: None });
        let mut entries = Vec::with_capacity(limits.pending);
        entries.resize_with(limits.pending, || None);
        Ok(Self {
            slots,
            entries,
            max_bytes: limits.pending_bytes,
            last: Ticket(0),
            frame: None,
            allowance: 0,
            closed: false,
        })
    }

    /// Current generation of a slot, unless absent or exhausted.
    pub fn generation(&self, slot: usize) -> Option<u64> {
        self.slots.get(slot).filter(|s| !s.exhausted).map(|s| s.generation)
    }

    /// The published handle of a slot and its payload.
    pub fn drawable(&self, slot: usize) -> Option<(&H, Payload)> {
        let (payload, handle) = self.slots.get(slot)?.live.as_ref()?;
        Some((handle, *payload))
    }

    /// The handle of a held replacement, for uploading it.
    pub fn handle(&self, ticket: Ticket) -> Option<&H> {
        let held = self.entries.iter().flatten().find(|e| e.ticket == ticket);
        held.map(|e| &e.handle)
    }

    /// Replacements still held.
    pub fn pending(&self) -> usize {
        self.entries.iter().flatten().count()
    }

    /// Upload cost of the replacements still held.
    pub fn pending_bytes(&self) -> u64 {
        self.entries.iter().flatten().map(|e| e.bytes).sum()
    }

    fn check(&self, target: Target) -> Result<(), Error> {
        let slot = self.slots.get(target.slot).ok_or(Error::Slot)?;
        if slot.exhausted {
            return Err(Error::Exhausted);
        }
        if slot.generation != target.generation {
            return Err(Error::Stale);
        }
        Ok(())
    }

    fn wanted(&self, slot: usize) -> Option<usize> {
        self.entries
            .iter()
            .position(|e| e.as_ref().is_some_and(|e| e.target.slot == slot && !matches!(e.state, State::Abandoned(_))))
    }

    fn take(&mut self, index: usize, why: Why) -> Option<Retired<H>> {
        self.entries[index].take().map(|e| Retired {
            slot: e.target.slot,
            generation: e.target.generation,
            payload: e.payload,
            handle: e.handle,
            why,
        })
    }

    fn discard(&mut self, index: usize, why: Why) -> Option<Retired<H>> {
        let entry = self.entries[index].as_mut()?;
        match entry.state {
            State::Submitted => {
                entry.state = State::Abandoned(why);
                None
            }
            State::Abandoned(_) => None,
            State::Queued | State::Ready => self.take(index, why),
        }
    }

    // The new ticket, the replacement to displace and the entry to fill.
    fn plan(&self, target: Target, payload: Payload, bytes: u64) -> Result<(Ticket, Option<usize>, usize), Error> {
        if self.closed {
            return Err(Error::Closed);
        }
        self.check(target)?;
        let old = self.wanted(target.slot);
        let current = match old {
            Some(i) => self.entries[i].as_ref().map(|e| e.payload),
            None => self.slots[target.slot].live.as_ref().map(|live| live.0),
        };
        if current == Some(payload) {
            return Err(Error::Duplicate);
        }
        let ticket = Ticket(self.last.0.checked_add(1).ok_or(Error::Exhausted)?);
        let reclaim = old.filter(|&i| self.entries[i].as_ref().is_some_and(|e| e.state != State::Submitted));
        let kept = self.entries.iter().enumerate().filter(|(i, _)| Some(*i) != reclaim);
        let used: u64 = kept.filter_map(|(_, e)| e.as_ref()).map(|e| e.bytes).sum();
        if bytes > self.max_bytes - used {
            return Err(Error::Bytes);
        }
        let free = reclaim.or_else(|| self.entries.iter().position(Option::is_none));
        Ok((ticket, old, free.ok_or(Error::Full)?))
    }

    /// Stages a replacement costing `bytes` to upload. Also returns the
    /// displaced replacement, unless its upload is still in flight.
    pub fn stage(
        &mut self,
        target: Target,
        payload: Payload,
        handle: H,
        bytes: u64,
    ) -> Result<(Ticket, Option<Retired<H>>), Refused<H>> {
        let (ticket, old, free) = match self.plan(target, payload, bytes) {
            Ok(plan) => plan,
            Err(error) => return Err(Refused { error, handle }),
        };
        let retired = old.and_then(|i| self.discard(i, Why::Superseded));
        self.entries[free] = Some(Entry { ticket, target, payload, bytes, state: State::Queued, handle });
        self.last = ticket;
        Ok((ticket, retired))
    }

    /// Crosses a frame boundary. Publishes every acknowledged replacement,
    /// passes displaced drawables to `retire`, then sets the allowance for
    /// this frame. Returns the number published.
    pub fn begin_frame(
        &mut self,
        frame: u64,
        allowance: u64,
        mut retire: impl FnMut(Retired<H>),
    ) -> Result<usize, Error> {
        if self.closed {
            return Err(Error::Closed);
        }
        if self.frame.is_some_and(|last| frame <= last) {
            return Err(Error::Frame);
        }
        self.frame = Some(frame);
        self.allowance = allowance;
        let mut published = 0;
        for held in &mut self.entries {
            let Some(entry) = held.take_if(|e| e.state == State::Ready) else {
                continue;
            };
            let Target { slot, generation } = entry.target;
            let old = self.slots[slot].live.replace((entry.payload, entry.handle));
            published += 1;
            if let Some((payload, handle)) = old {
                retire(Retired { slot, generation, payload, handle, why: Why::Replaced });
            }
        }
        Ok(published)
    }

    /// Admits the oldest queued replacement that fits the remaining
    /// allowance and charges it once. Costlier ones stay queued.
    pub fn admit(&mut self) -> Option<Ticket> {
        self.frame?;
        let allowance = self.allowance;
        let queued = self.entries.iter_mut().flatten();
        let affordable = queued.filter(|e| e.state == State::Queued && e.bytes <= allowance);
        let entry = affordable.min_by_key(|e| e.ticket)?;
        entry.state = State::Submitted;
        self.allowance -= entry.bytes;
        Some(entry.ticket)
    }

    /// Acknowledges an admitted upload. Returns the handle if it failed or
    /// was abandoned while in flight.
    pub fn settle(&mut self, ticket: Ticket, upload: Upload) -> Result<Option<Retired<H>>, Error> {
        let named = |e: &Option<Entry<H>>| e.as_ref().is_some_and(|e| e.ticket == ticket);
        let index = self.entries.iter().position(named).ok_or(Error::Ticket)?;
        let entry = self.entries[index].as_mut().ok_or(Error::Ticket)?;
        match entry.state {
            State::Queued => Err(Error::NotSubmitted),
            State::Ready => Err(Error::Duplicate),
            State::Submitted if upload == Upload::Done => {
                entry.state = State::Ready;
                Ok(None)
            }
            State::Submitted => Ok(self.take(index, Why::Failed)),
            State::Abandoned(why) => Ok(self.take(index, why)),
        }
    }

    /// Cancels the replacement of a slot and keeps its drawable.
    pub fn cancel(&mut self, target: Target) -> Result<Option<Retired<H>>, Error> {
        self.check(target)?;
        Ok(self.wanted(target.slot).and_then(|i| self.discard(i, Why::Cancelled)))
    }

    /// Ends the occupancy of a slot. This is the only call besides `drain`
    /// that removes a drawable without providing another.
    pub fn release(&mut self, target: Target, mut retire: impl FnMut(Retired<H>)) -> Result<(), Error> {
        if self.closed {
            return Err(Error::Closed);
        }
        self.check(target)?;
        if let Some(retired) = self.wanted(target.slot).and_then(|i| self.discard(i, Why::Released)) {
            retire(retired);
        }
        let Target { slot, generation } = target;
        let state = &mut self.slots[slot];
        match generation.checked_add(1) {
            Some(next) => state.generation = next,
            None => state.exhausted = true,
        }
        if let Some((payload, handle)) = state.live.take() {
            retire(Retired { slot, generation, payload, handle, why: Why::Released });
        }
        Ok(())
    }

    /// Closes the publisher and returns every handle not in flight. Returns
    /// the number still awaiting `settle`.
    pub fn drain(&mut self, mut retire: impl FnMut(Retired<H>)) -> usize {
        self.closed = true;
        self.allowance = 0;
        for index in 0..self.entries.len() {
            if let Some(retired) = self.discard(index, Why::Drained) {
                retire(retired);
            }
        }
        for (slot, state) in self.slots.iter_mut().enumerate() {
            let generation = state.generation;
            if let Some((payload, handle)) = state.live.take() {
                retire(Retired { slot, generation, payload, handle, why: Why::Drained });
            }
        }
        self.pending()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    type P = Publisher<char>;

    fn payload(handle: char) -> Payload {
        [handle as u8; 32]
    }

    fn target(p: &P, slot: usize) -> Target {
        Target { slot, generation: p.generation(slot).unwrap() }
    }

    fn stage(p: &mut P, slot: usize, handle: char, bytes: u64) -> Ticket {
        let at = target(p, slot);
        p.stage(at, payload(handle), handle, bytes).unwrap().0
    }

    fn refused(p: &mut P, at: Target, handle: char, bytes: u64) -> (Error, char) {
        let r = p.stage(at, payload(handle), handle, bytes).unwrap_err();
        (r.error, r.handle)
    }

    fn frame(p: &mut P, id: u64, allowance: u64) -> Vec<char> {
        let mut out = Vec::new();
        p.begin_frame(id, allowance, |r| out.push(r.handle)).unwrap();
        out
    }

    fn shown(p: &P, slot: usize) -> Option<char> {
        p.drawable(slot).map(|(handle, _)| *handle)
    }

    fn drawable_a() -> P {
        let mut p = P::new(Limits { slots: 2, pending: 4, pending_bytes: 200 }).unwrap();
        let a = stage(&mut p, 0, 'A', 0);
        frame(&mut p, 1, 0);
        assert_eq!(p.admit(), Some(a));
        assert_eq!(p.settle(a, Upload::Done), Ok(None));
        assert_eq!(shown(&p, 0), None);
        frame(&mut p, 2, 0);
        p
    }

    #[test]
    fn reverse_acknowledgement_never_publishes_the_stale_upload() {
        let mut p = drawable_a();
        let b = stage(&mut p, 0, 'B', 60);
        let c = stage(&mut p, 1, 'C', 20);
        frame(&mut p, 3, 20);
        assert_eq!((p.admit(), p.admit()), (Some(c), None));
        assert_eq!(shown(&p, 0), Some('A'));
        frame(&mut p, 4, 60);
        assert_eq!(p.admit(), Some(b));
        let at = target(&p, 0);
        let (d, gone) = p.stage(at, payload('D'), 'D', 30).unwrap();
        assert_eq!(gone, None);
        assert_eq!(p.pending_bytes(), 110);
        frame(&mut p, 5, 30);
        assert_eq!(p.admit(), Some(d));
        assert_eq!(p.settle(d, Upload::Done), Ok(None));
        let stale = p.settle(b, Upload::Done).unwrap().unwrap();
        assert_eq!((stale.handle, stale.why), ('B', Why::Superseded));
        assert_eq!(p.settle(b, Upload::Done), Err(Error::Ticket));
        assert_eq!(shown(&p, 0), Some('A'));
        assert_eq!(frame(&mut p, 6, 0), ['A']);
        assert_eq!(shown(&p, 0), Some('D'));
        assert_eq!(p.settle(c, Upload::Done), Ok(None));
        assert!(frame(&mut p, 7, 0).is_empty());
        assert_eq!((shown(&p, 1), p.pending()), (Some('C'), 0));
    }

    #[test]
    fn allowance_is_exact_and_does_not_carry() {
        let mut p = drawable_a();
        let b = stage(&mut p, 0, 'B', 20);
        frame(&mut p, 3, 19);
        assert_eq!(p.admit(), None);
        frame(&mut p, 4, 19);
        assert_eq!(p.admit(), None);
        frame(&mut p, 5, 20);
        stage(&mut p, 1, 'C', 1);
        assert_eq!((p.admit(), p.admit()), (Some(b), None));
    }

    #[test]
    fn repeated_frames_and_acknowledgements_are_refused() {
        let mut p = drawable_a();
        let b = stage(&mut p, 0, 'B', 5);
        assert_eq!(p.settle(b, Upload::Done), Err(Error::NotSubmitted));
        frame(&mut p, 3, 5);
        assert_eq!(p.admit(), Some(b));
        assert_eq!(p.settle(b, Upload::Done), Ok(None));
        assert_eq!(p.settle(b, Upload::Done), Err(Error::Duplicate));
        for id in [3, 2] {
            assert_eq!(p.begin_frame(id, 9, |_| panic!("retired")), Err(Error::Frame));
            assert_eq!(shown(&p, 0), Some('A'));
        }
        assert_eq!(frame(&mut p, 4, 0), ['A']);
        assert_eq!(p.settle(b, Upload::Done), Err(Error::Ticket));
    }

    #[test]
    fn cancellation_and_reuse_reject_the_previous_occupant() {
        let mut p = drawable_a();
        let b = stage(&mut p, 0, 'B', 5);
        frame(&mut p, 3, 5);
        assert_eq!(p.admit(), Some(b));
        let old = target(&p, 0);
        assert_eq!(p.cancel(old), Ok(None));
        assert_eq!((shown(&p, 0), p.handle(b)), (Some('A'), Some(&'B')));
        let mut out = Vec::new();
        p.release(old, |r| out.push((r.handle, r.why))).unwrap();
        assert_eq!(out, [('A', Why::Released)]);
        assert_eq!(refused(&mut p, old, 'X', 1), (Error::Stale, 'X'));
        let e = stage(&mut p, 0, 'E', 1);
        let late = p.settle(b, Upload::Done).unwrap().unwrap();
        assert_eq!((late.handle, late.why), ('B', Why::Cancelled));
        frame(&mut p, 4, 1);
        assert_eq!(p.admit(), Some(e));
        assert_eq!(p.settle(e, Upload::Done), Ok(None));
        frame(&mut p, 5, 0);
        assert_eq!(shown(&p, 0), Some('E'));
    }

    #[test]
    fn bounds_and_failures_keep_handles() {
        let mut p = P::new(Limits { slots: 3, pending: 2, pending_bytes: 100 }).unwrap();
        let at = target(&p, 0);
        stage(&mut p, 0, 'B', 60);
        assert_eq!(refused(&mut p, at, 'B', 1), (Error::Duplicate, 'B'));
        let other = target(&p, 1);
        assert_eq!(refused(&mut p, other, 'C', 41), (Error::Bytes, 'C'));
        let c = stage(&mut p, 1, 'C', 40);
        let third = target(&p, 2);
        assert_eq!(refused(&mut p, third, 'D', 0), (Error::Full, 'D'));
        let absent = Target { slot: 3, generation: 0 };
        assert_eq!(refused(&mut p, absent, 'E', 0), (Error::Slot, 'E'));
        let (f, gone) = p.stage(at, payload('F'), 'F', 60).unwrap();
        assert_eq!(gone.map(|r| r.handle), Some('B'));
        assert_eq!((p.pending(), p.pending_bytes()), (2, 100));
        frame(&mut p, 1, 60);
        assert_eq!((p.admit(), p.admit()), (Some(c), None));
        frame(&mut p, 2, 60);
        assert_eq!(p.admit(), Some(f));
        let failed = p.settle(f, Upload::Failed).unwrap().unwrap();
        assert_eq!((failed.handle, failed.why), ('F', Why::Failed));
        assert_eq!(p.pending_bytes(), 40);
        let none = Limits { slots: 0, pending: 1, pending_bytes: 0 };
        assert_eq!(P::new(none).err(), Some(Error::Limits));
        let many = Limits { slots: 1, pending: MAX_PENDING + 1, pending_bytes: 0 };
        assert_eq!(P::new(many).err(), Some(Error::Limits));
    }

    #[test]
    fn failed_upload_keeps_the_drawable() {
        let mut p = drawable_a();
        let b = stage(&mut p, 0, 'B', 5);
        frame(&mut p, 3, 5);
        assert_eq!(p.admit(), Some(b));
        let failed = p.settle(b, Upload::Failed).unwrap().unwrap();
        assert_eq!((failed.handle, failed.why), ('B', Why::Failed));
        assert!(frame(&mut p, 4, 0).is_empty());
        assert_eq!((shown(&p, 0), p.pending()), (Some('A'), 0));
    }

    #[test]
    fn counters_do_not_wrap() {
        let mut p = drawable_a();
        p.slots[0].generation = u64::MAX;
        let last = target(&p, 0);
        let mut out = Vec::new();
        p.release(last, |r| out.push(r.handle)).unwrap();
        assert_eq!((out, p.generation(0)), (vec!['A'], None));
        assert_eq!(refused(&mut p, last, 'B', 0), (Error::Exhausted, 'B'));
        p.last = Ticket(u64::MAX);
        let other = target(&p, 1);
        assert_eq!(refused(&mut p, other, 'C', 0), (Error::Exhausted, 'C'));
    }

    #[test]
    fn drain_returns_every_handle_once() {
        let mut p = drawable_a();
        let b = stage(&mut p, 0, 'B', 1);
        let c = stage(&mut p, 1, 'C', 1);
        frame(&mut p, 3, 2);
        assert_eq!((p.admit(), p.admit()), (Some(b), Some(c)));
        assert_eq!(p.settle(c, Upload::Done), Ok(None));
        stage(&mut p, 0, 'D', 1);
        let mut out = Vec::new();
        assert_eq!(p.drain(|r| out.push(r.handle)), 1);
        assert_eq!(p.drain(|r| out.push(r.handle)), 1);
        out.push(p.settle(b, Upload::Done).unwrap().unwrap().handle);
        out.sort_unstable();
        assert_eq!(out, ['A', 'B', 'C', 'D']);
        assert_eq!(p.pending(), 0);
        let at = target(&p, 0);
        assert_eq!(refused(&mut p, at, 'E', 0), (Error::Closed, 'E'));
        assert_eq!(p.begin_frame(4, 0, |_| {}), Err(Error::Closed));
    }

    #[test]
    fn unlimited_admission_reaches_the_same_handles() {
        let run = |allowance| {
            let mut p = drawable_a();
            stage(&mut p, 0, 'B', 60);
            stage(&mut p, 1, 'C', 20);
            stage(&mut p, 0, 'D', 30);
            for id in 3..8 {
                frame(&mut p, id, allowance);
                while let Some(ticket) = p.admit() {
                    assert_eq!(p.settle(ticket, Upload::Done), Ok(None));
                }
            }
            (shown(&p, 0), shown(&p, 1))
        };
        assert_eq!(run(30), run(u64::MAX));
        assert_eq!(run(30), (Some('D'), Some('C')));
    }
}

#[cfg(test)]
mod independent_boundary {
    use super::*;

    type P = Publisher<char>;

    fn payload(c: char) -> Payload {
        [c as u8; 32]
    }

    fn limits(slots: usize, pending: usize, pending_bytes: u64) -> Limits {
        Limits { slots, pending, pending_bytes }
    }

    fn frame(p: &mut P, id: u64, allowance: u64) -> Vec<char> {
        let mut out = Vec::new();
        p.begin_frame(id, allowance, |r| out.push(r.handle)).unwrap();
        out
    }

    fn shown(p: &P, slot: usize) -> Option<char> {
        p.drawable(slot).map(|(handle, _)| *handle)
    }

    // Desired: a superseded upload that is still in flight keeps its entry and
    // bytes until settled, so the bound holds. A refusal returns the handle,
    // and settling frees the room. Each handle comes back exactly once.
    #[test]
    fn in_flight_supersession_holds_capacity_until_settled() {
        let mut p = P::new(limits(1, 2, 200)).unwrap();
        let at = Target { slot: 0, generation: p.generation(0).unwrap() };
        let (b, gone) = p.stage(at, payload('B'), 'B', 10).unwrap();
        assert!(gone.is_none());
        frame(&mut p, 1, 100);
        assert_eq!(p.admit(), Some(b));
        let (d, gone) = p.stage(at, payload('D'), 'D', 20).unwrap();
        assert!(gone.is_none());
        assert_eq!((p.pending(), p.pending_bytes()), (2, 30));
        frame(&mut p, 2, 100);
        assert_eq!(p.admit(), Some(d));
        let refused = p.stage(at, payload('F'), 'F', 30).unwrap_err();
        assert_eq!((refused.error, refused.handle), (Error::Full, 'F'));
        assert_eq!((p.pending(), p.pending_bytes()), (2, 30));
        let early = p.settle(b, Upload::Done).unwrap().unwrap();
        assert_eq!((early.handle, early.why), ('B', Why::Superseded));
        assert_eq!((p.pending(), p.pending_bytes()), (1, 20));
        let (f, gone) = p.stage(at, payload('F'), 'F', 30).unwrap();
        assert!(gone.is_none());
        assert_eq!(p.pending_bytes(), 50);
        let late = p.settle(d, Upload::Done).unwrap().unwrap();
        assert_eq!((late.handle, late.why), ('D', Why::Superseded));
        assert!(p.drawable(0).is_none());
        frame(&mut p, 3, 100);
        assert_eq!(p.admit(), Some(f));
        assert_eq!(p.settle(f, Upload::Done), Ok(None));
        assert!(frame(&mut p, 4, 0).is_empty());
        assert_eq!(shown(&p, 0), Some('F'));
        let mut out = Vec::new();
        assert_eq!(p.drain(|r| out.push(r.handle)), 0);
        assert_eq!(out, ['F']);
    }

    // Desired: when the frame identifier cannot increase, publication is
    // withheld without wrapping. The drawable stays and drain loses no handle.
    #[test]
    fn last_frame_identifier_withholds_publication_and_loses_nothing() {
        let mut p = P::new(limits(1, 2, 100)).unwrap();
        let at = Target { slot: 0, generation: 0 };
        let a = p.stage(at, payload('A'), 'A', 0).unwrap().0;
        frame(&mut p, 1, 0);
        assert_eq!(p.admit(), Some(a));
        assert_eq!(p.settle(a, Upload::Done), Ok(None));
        frame(&mut p, 2, 0);
        assert_eq!(shown(&p, 0), Some('A'));
        let b = p.stage(at, payload('B'), 'B', 5).unwrap().0;
        assert!(frame(&mut p, u64::MAX, 5).is_empty());
        assert_eq!(p.admit(), Some(b));
        assert_eq!(p.settle(b, Upload::Done), Ok(None));
        for id in [u64::MAX, 0] {
            assert_eq!(p.begin_frame(id, 9, |_| panic!("retired")), Err(Error::Frame));
        }
        assert_eq!((shown(&p, 0), p.handle(b)), (Some('A'), Some(&'B')));
        let mut out = Vec::new();
        assert_eq!(p.drain(|r| out.push(r.handle)), 0);
        out.sort_unstable();
        assert_eq!(out, ['A', 'B']);
        assert_eq!(p.pending(), 0);
    }

    // Desired: the upper bounds are inclusive and one past is refused. A full
    // publisher refuses with Full and takes a replacement once one publishes.
    #[test]
    fn slot_and_pending_bounds_are_inclusive_and_recover() {
        assert_eq!(P::new(limits(MAX_SLOTS + 1, 1, 0)).err(), Some(Error::Limits));
        assert_eq!(P::new(limits(1, 0, 0)).err(), Some(Error::Limits));
        let mut p: Publisher<usize> = Publisher::new(limits(MAX_SLOTS, MAX_PENDING, 0)).unwrap();
        assert_eq!(p.generation(MAX_SLOTS - 1), Some(0));
        assert_eq!(p.generation(MAX_SLOTS), None);
        let beyond = Target { slot: MAX_SLOTS, generation: 0 };
        let gone = p.stage(beyond, [1; 32], 7, 0).unwrap_err();
        assert_eq!((gone.error, gone.handle), (Error::Slot, 7));
        for slot in 0..MAX_PENDING {
            let at = Target { slot, generation: 0 };
            assert!(p.stage(at, [1; 32], slot, 0).is_ok());
        }
        assert_eq!(p.pending(), MAX_PENDING);
        let extra = Target { slot: MAX_PENDING, generation: 0 };
        let full = p.stage(extra, [1; 32], MAX_PENDING, 0).unwrap_err();
        assert_eq!((full.error, full.handle), (Error::Full, MAX_PENDING));
        p.begin_frame(1, 0, |_| {}).unwrap();
        let first = p.admit().unwrap();
        assert_eq!(p.settle(first, Upload::Done), Ok(None));
        assert_eq!(p.pending(), MAX_PENDING);
        assert_eq!(p.begin_frame(2, 0, |_| {}), Ok(1));
        assert_eq!(p.pending(), MAX_PENDING - 1);
        assert!(p.stage(extra, [1; 32], MAX_PENDING, 0).is_ok());
    }
}
