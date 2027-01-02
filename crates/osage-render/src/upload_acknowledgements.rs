// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
//! Upload completion coordination around a [`Publisher`].
//!
//! Queued progress, final submission and backend completion are distinct.
//! Only [`Coordinator::complete`] can make a replacement publishable, and
//! only after every byte of its extent was reported queued and the final
//! submission was named.
//!
//! This module cannot observe a GPU. The caller of [`Coordinator::complete`]
//! must hold a real backend completion for the named submission. The caller
//! of [`Coordinator::fail`] must know that no work for the operation remains
//! outstanding in the backend, including writes not yet submitted.

use std::sync::Arc;

use crate::visual_publication::{
    Error as PublicationError, Limits, Payload, Publisher, Retired, Target, Ticket, Upload,
};

/// Caller's name for one backend submission.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Submission(pub u64);

/// Identity of one admitted operation in one coordinator. Clones name the
/// same operation, which resolves only once.
#[derive(Clone, Debug)]
pub struct Token {
    // Held by every token, so the allocation cannot be reused by another
    // coordinator while a token is alive.
    scope: Arc<()>,
    ticket: Ticket,
}

/// An upload the producer may now perform.
#[derive(Clone, Debug)]
pub struct Admission {
    /// Names the operation in later calls.
    pub token: Token,
    /// The ticket returned when it was staged.
    pub ticket: Ticket,
    /// The slot occupant it was staged for.
    pub target: Target,
    /// Declared upload extent in bytes.
    pub extent: u64,
}

/// State of an admitted operation that is still held.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Status {
    /// The slot occupant it was staged for.
    pub target: Target,
    /// Declared upload extent in bytes.
    pub extent: u64,
    /// Contiguous bytes reported queued, from zero.
    pub queued: u64,
    /// The submission containing the final region, once named.
    pub submission: Option<Submission>,
    /// Completed and waiting for a frame boundary.
    pub completed: bool,
    /// False once superseded, cancelled, released or drained.
    pub wanted: bool,
}

/// Why a call was refused. A refusal changes nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    /// The publisher refused.
    Publisher(PublicationError),
    /// A zero extent, an empty region or a region past the extent.
    Extent,
    /// The token belongs to another coordinator.
    Foreign,
    /// The operation already has its terminal result.
    Resolved,
    /// The region starts before the queued progress.
    Overlap,
    /// The region starts after the queued progress.
    Gap,
    /// The final submission cannot be named before the extent is queued.
    Incomplete,
    /// The final submission was already named.
    Armed,
    /// Completion arrived before the final submission was named.
    NotArmed,
    /// Completion named a different submission.
    Submission,
}

/// A handle that was not accepted.
#[derive(Debug, PartialEq, Eq)]
pub struct Refusal<H> {
    /// Why it was refused.
    pub error: Error,
    /// The handle given to the call.
    pub handle: H,
}

#[derive(Clone, Copy, Debug)]
enum Phase {
    Staged,
    Open,
    Armed(Submission),
    Completed(Submission),
}

#[derive(Debug)]
struct Record {
    ticket: Ticket,
    target: Target,
    extent: u64,
    queued: u64,
    phase: Phase,
    wanted: bool,
}

/// A publisher whose uploads settle only through acknowledged operations.
#[derive(Debug)]
pub struct Coordinator<H> {
    publisher: Publisher<H>,
    // One record per replacement the publisher holds.
    records: Vec<Record>,
    scope: Arc<()>,
}

impl<H> Coordinator<H> {
    /// An empty coordinator within `limits`.
    pub fn new(limits: Limits) -> Result<Self, Error> {
        let publisher = Publisher::new(limits).map_err(Error::Publisher)?;
        let records = Vec::with_capacity(limits.pending);
        Ok(Self { publisher, records, scope: Arc::new(()) })
    }

    /// Current generation of a slot, unless absent or exhausted.
    pub fn generation(&self, slot: usize) -> Option<u64> {
        self.publisher.generation(slot)
    }

    /// The published handle of a slot and its payload.
    pub fn drawable(&self, slot: usize) -> Option<(&H, Payload)> {
        self.publisher.drawable(slot)
    }

    /// Upload cost of the replacements still held.
    pub fn pending_bytes(&self) -> u64 {
        self.publisher.pending_bytes()
    }

    /// Admitted operations that still need a terminal result.
    pub fn unresolved(&self) -> usize {
        let open = |r: &&Record| matches!(r.phase, Phase::Open | Phase::Armed(_));
        self.records.iter().filter(open).count()
    }

    /// Stages a replacement whose upload is `extent` bytes. Also returns a
    /// displaced replacement, unless its operation is unresolved.
    pub fn stage(
        &mut self,
        target: Target,
        payload: Payload,
        handle: H,
        extent: u64,
    ) -> Result<(Ticket, Option<Retired<H>>), Refusal<H>> {
        if extent == 0 {
            return Err(Refusal { error: Error::Extent, handle });
        }
        match self.publisher.stage(target, payload, handle, extent) {
            Ok((ticket, retired)) => {
                self.prune();
                self.abandon(Some(target.slot));
                let phase = Phase::Staged;
                self.records.push(Record { ticket, target, extent, queued: 0, phase, wanted: true });
                Ok((ticket, retired))
            }
            Err(refused) => Err(Refusal { error: Error::Publisher(refused.error), handle: refused.handle }),
        }
    }

    /// Publishes completed replacements and sets this frame's allowance.
    pub fn begin_frame(&mut self, frame: u64, allowance: u64, retire: impl FnMut(Retired<H>)) -> Result<usize, Error> {
        let published = self.publisher.begin_frame(frame, allowance, retire).map_err(Error::Publisher)?;
        self.prune();
        Ok(published)
    }

    /// Issues the next operation that fits the remaining allowance.
    pub fn admit(&mut self) -> Option<Admission> {
        let ticket = self.publisher.admit()?;
        let record = self.records.iter_mut().find(|r| r.ticket == ticket)?;
        record.phase = Phase::Open;
        let token = Token { scope: Arc::clone(&self.scope), ticket };
        Some(Admission { token, ticket, target: record.target, extent: record.extent })
    }

    /// The state of an operation, while this coordinator holds it.
    pub fn status(&self, token: &Token) -> Option<Status> {
        let record = &self.records[self.find(token).ok()?];
        let (submission, completed) = match record.phase {
            Phase::Staged | Phase::Open => (None, false),
            Phase::Armed(s) => (Some(s), false),
            Phase::Completed(s) => (Some(s), true),
        };
        Some(Status {
            target: record.target,
            extent: record.extent,
            queued: record.queued,
            submission,
            completed,
            wanted: record.wanted,
        })
    }

    /// The handle of a held operation, for writing into it.
    pub fn handle(&self, token: &Token) -> Option<&H> {
        self.find(token).ok()?;
        self.publisher.handle(token.ticket)
    }

    /// Records that bytes `start..end` were queued for writing. Regions must
    /// be contiguous from zero. This never publishes.
    pub fn progress(&mut self, token: &Token, start: u64, end: u64) -> Result<(), Error> {
        let index = self.find(token)?;
        let record = &mut self.records[index];
        match record.phase {
            Phase::Open => {}
            Phase::Armed(_) => return Err(Error::Armed),
            Phase::Staged | Phase::Completed(_) => return Err(Error::Resolved),
        }
        if start < record.queued {
            return Err(Error::Overlap);
        }
        if start > record.queued {
            return Err(Error::Gap);
        }
        if end <= start || end > record.extent {
            return Err(Error::Extent);
        }
        record.queued = end;
        Ok(())
    }

    /// Names the submission containing the final region. Call it only after
    /// that submission was handed to the backend.
    pub fn arm(&mut self, token: &Token, submission: Submission) -> Result<(), Error> {
        let index = self.find(token)?;
        let record = &mut self.records[index];
        match record.phase {
            Phase::Open if record.queued == record.extent => {
                record.phase = Phase::Armed(submission);
                Ok(())
            }
            Phase::Open => Err(Error::Incomplete),
            Phase::Armed(_) => Err(Error::Armed),
            Phase::Staged | Phase::Completed(_) => Err(Error::Resolved),
        }
    }

    /// Accepts the backend's completion of the armed submission. Returns the
    /// handle if the operation was no longer wanted.
    pub fn complete(&mut self, token: &Token, submission: Submission) -> Result<Option<Retired<H>>, Error> {
        let index = self.find(token)?;
        match self.records[index].phase {
            Phase::Armed(armed) if armed == submission => {
                let retired = self.settle(index, Upload::Done)?;
                if retired.is_none() {
                    self.records[index].phase = Phase::Completed(submission);
                }
                Ok(retired)
            }
            Phase::Armed(_) => Err(Error::Submission),
            Phase::Open => Err(Error::NotArmed),
            Phase::Staged | Phase::Completed(_) => Err(Error::Resolved),
        }
    }

    /// Accepts a terminal failure, or the producer's confirmation that
    /// abandoned work has nothing outstanding. Returns the handle.
    pub fn fail(&mut self, token: &Token) -> Result<Option<Retired<H>>, Error> {
        let index = self.find(token)?;
        match self.records[index].phase {
            Phase::Open | Phase::Armed(_) => self.settle(index, Upload::Failed),
            Phase::Staged | Phase::Completed(_) => Err(Error::Resolved),
        }
    }

    /// Cancels the replacement of a slot and keeps its drawable. An issued
    /// operation stays held and charged until it resolves.
    pub fn cancel(&mut self, target: Target) -> Result<Option<Retired<H>>, Error> {
        let retired = self.publisher.cancel(target).map_err(Error::Publisher)?;
        self.prune();
        self.abandon(Some(target.slot));
        Ok(retired)
    }

    /// Ends the occupancy of a slot and removes its drawable.
    pub fn release(&mut self, target: Target, retire: impl FnMut(Retired<H>)) -> Result<(), Error> {
        self.publisher.release(target, retire).map_err(Error::Publisher)?;
        self.prune();
        self.abandon(Some(target.slot));
        Ok(())
    }

    /// Closes the coordinator and returns every handle that has no
    /// unresolved operation. Returns the number of unresolved operations.
    pub fn drain(&mut self, retire: impl FnMut(Retired<H>)) -> usize {
        self.publisher.drain(retire);
        self.prune();
        self.abandon(None);
        self.unresolved()
    }

    fn find(&self, token: &Token) -> Result<usize, Error> {
        if !Arc::ptr_eq(&token.scope, &self.scope) {
            return Err(Error::Foreign);
        }
        // Tokens are issued only at admission, so absence means resolved.
        self.records.iter().position(|r| r.ticket == token.ticket).ok_or(Error::Resolved)
    }

    fn settle(&mut self, index: usize, upload: Upload) -> Result<Option<Retired<H>>, Error> {
        let ticket = self.records[index].ticket;
        let retired = self.publisher.settle(ticket, upload).map_err(Error::Publisher)?;
        if self.publisher.handle(ticket).is_none() {
            self.records.swap_remove(index);
        }
        Ok(retired)
    }

    fn prune(&mut self) {
        let publisher = &self.publisher;
        self.records.retain(|r| publisher.handle(r.ticket).is_some());
    }

    fn abandon(&mut self, slot: Option<usize>) {
        for record in &mut self.records {
            if slot.is_none_or(|s| record.target.slot == s) {
                record.wanted = false;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::visual_publication::{MAX_PENDING, Why};

    type C = Coordinator<char>;

    fn empty() -> C {
        C::new(Limits { slots: 2, pending: 4, pending_bytes: 100 }).unwrap()
    }

    fn target(c: &C, slot: usize) -> Target {
        Target { slot, generation: c.generation(slot).unwrap() }
    }

    fn stage(c: &mut C, slot: usize, handle: char, extent: u64) {
        let at = target(c, slot);
        c.stage(at, [handle as u8; 32], handle, extent).unwrap();
    }

    fn admit(c: &mut C) -> Token {
        c.admit().unwrap().token
    }

    fn write(c: &mut C, token: &Token, extent: u64, submission: u64) {
        c.progress(token, 0, extent).unwrap();
        c.arm(token, Submission(submission)).unwrap();
    }

    fn frame(c: &mut C, id: u64, allowance: u64) -> Vec<(char, Why)> {
        let mut out = Vec::new();
        c.begin_frame(id, allowance, |r| out.push((r.handle, r.why))).unwrap();
        out
    }

    fn shown(c: &C, slot: usize) -> Option<char> {
        c.drawable(slot).map(|(handle, _)| *handle)
    }

    fn with_a() -> C {
        let mut c = empty();
        stage(&mut c, 0, 'A', 1);
        frame(&mut c, 1, 1);
        let a = admit(&mut c);
        write(&mut c, &a, 1, 1);
        assert_eq!(c.complete(&a, Submission(1)), Ok(None));
        frame(&mut c, 2, 0);
        c
    }

    #[test]
    fn only_armed_completion_publishes() {
        let mut c = with_a();
        stage(&mut c, 0, 'B', 10);
        frame(&mut c, 3, 10);
        let b = admit(&mut c);
        assert_eq!(c.complete(&b, Submission(2)), Err(Error::NotArmed));
        assert_eq!(c.arm(&b, Submission(2)), Err(Error::Incomplete));
        assert_eq!(c.progress(&b, 0, 4), Ok(()));
        assert_eq!(c.progress(&b, 0, 4), Err(Error::Overlap));
        assert_eq!(c.progress(&b, 5, 10), Err(Error::Gap));
        assert_eq!(c.progress(&b, 4, 4), Err(Error::Extent));
        assert_eq!(c.progress(&b, 4, 11), Err(Error::Extent));
        assert_eq!(c.progress(&b, 4, 10), Ok(()));
        assert!(frame(&mut c, 4, 0).is_empty());
        assert_eq!(c.complete(&b, Submission(2)), Err(Error::NotArmed));
        assert_eq!(c.arm(&b, Submission(2)), Ok(()));
        assert_eq!(c.arm(&b, Submission(2)), Err(Error::Armed));
        assert_eq!(c.progress(&b, 10, 11), Err(Error::Armed));
        assert_eq!(c.complete(&b, Submission(3)), Err(Error::Submission));
        assert!(frame(&mut c, 5, 0).is_empty());
        assert_eq!(c.complete(&b, Submission(2)), Ok(None));
        assert_eq!(c.complete(&b, Submission(2)), Err(Error::Resolved));
        assert_eq!(c.fail(&b), Err(Error::Resolved));
        assert_eq!(shown(&c, 0), Some('A'));
        assert_eq!(frame(&mut c, 6, 0), [('A', Why::Replaced)]);
        assert_eq!(shown(&c, 0), Some('B'));
        assert_eq!(c.complete(&b, Submission(2)), Err(Error::Resolved));
    }

    #[test]
    fn reused_slot_rejects_the_previous_generation() {
        let mut c = with_a();
        let image = [7; 32];
        let first = target(&c, 0);
        c.stage(first, image, 'B', 10).unwrap();
        frame(&mut c, 3, 20);
        let b = admit(&mut c);
        write(&mut c, &b, 10, 2);
        let mut out = Vec::new();
        c.release(first, |r| out.push((r.handle, r.why))).unwrap();
        assert_eq!(out, [('A', Why::Released)]);
        let second = target(&c, 0);
        assert_ne!(first.generation, second.generation);
        c.stage(second, image, 'C', 10).unwrap();
        let next = admit(&mut c);
        write(&mut c, &next, 10, 3);
        assert_eq!(c.complete(&next, Submission(3)), Ok(None));
        let late = c.complete(&b, Submission(2)).unwrap().unwrap();
        assert_eq!((late.handle, late.why, late.generation), ('B', Why::Released, first.generation));
        assert_eq!(c.complete(&b, Submission(2)), Err(Error::Resolved));
        assert!(frame(&mut c, 4, 0).is_empty());
        assert_eq!(shown(&c, 0), Some('C'));
    }

    #[test]
    fn foreign_tokens_are_refused() {
        let issue = || {
            let mut c = empty();
            stage(&mut c, 0, 'B', 1);
            frame(&mut c, 1, 1);
            let token = admit(&mut c);
            (c, token)
        };
        let (first, foreign) = issue();
        drop(first);
        let (mut c, own) = issue();
        assert_eq!(foreign.ticket, own.ticket);
        assert_eq!(c.progress(&foreign, 0, 1), Err(Error::Foreign));
        assert_eq!(c.arm(&foreign, Submission(1)), Err(Error::Foreign));
        assert_eq!(c.complete(&foreign, Submission(1)), Err(Error::Foreign));
        assert_eq!(c.fail(&foreign), Err(Error::Foreign));
        assert_eq!((c.status(&foreign), c.handle(&foreign)), (None, None));
        assert_eq!((c.unresolved(), c.handle(&own)), (1, Some(&'B')));
    }

    #[test]
    fn abandoned_work_stays_charged_and_failure_keeps_the_drawable() {
        let mut c = with_a();
        stage(&mut c, 0, 'B', 60);
        frame(&mut c, 3, 60);
        let b = admit(&mut c);
        c.progress(&b, 0, 20).unwrap();
        let at = target(&c, 0);
        assert_eq!(c.cancel(at), Ok(None));
        assert_eq!((c.pending_bytes(), c.unresolved()), (60, 1));
        assert_eq!(c.status(&b).map(|s| s.wanted), Some(false));
        assert_eq!((shown(&c, 0), c.handle(&b)), (Some('A'), Some(&'B')));
        let over = c.stage(at, [9; 32], 'C', 41).unwrap_err();
        assert_eq!((over.error, over.handle), (Error::Publisher(PublicationError::Bytes), 'C'));
        stage(&mut c, 0, 'C', 40);
        let gone = c.fail(&b).unwrap().unwrap();
        assert_eq!((gone.handle, gone.why), ('B', Why::Cancelled));
        assert_eq!(c.fail(&b), Err(Error::Resolved));
        assert_eq!(c.pending_bytes(), 40);
        frame(&mut c, 4, 40);
        let next = admit(&mut c);
        write(&mut c, &next, 40, 3);
        let failed = c.fail(&next).unwrap().unwrap();
        assert_eq!((failed.handle, failed.why), ('C', Why::Failed));
        assert!(frame(&mut c, 5, 0).is_empty());
        assert_eq!(shown(&c, 0), Some('A'));
    }

    #[test]
    fn reversed_completion_publishes_only_the_current_replacement() {
        let mut c = with_a();
        stage(&mut c, 0, 'B', 10);
        frame(&mut c, 3, 10);
        let b = admit(&mut c);
        write(&mut c, &b, 10, 2);
        stage(&mut c, 0, 'D', 10);
        frame(&mut c, 4, 10);
        let d = admit(&mut c);
        write(&mut c, &d, 10, 3);
        assert_eq!(c.complete(&d, Submission(3)), Ok(None));
        let stale = c.complete(&b, Submission(2)).unwrap().unwrap();
        assert_eq!((stale.handle, stale.why), ('B', Why::Superseded));
        assert_eq!(shown(&c, 0), Some('A'));
        assert_eq!(frame(&mut c, 5, 0), [('A', Why::Replaced)]);
        assert_eq!(shown(&c, 0), Some('D'));
    }

    #[test]
    fn allowance_must_cover_the_whole_extent() {
        let mut c = with_a();
        stage(&mut c, 0, 'B', 10);
        frame(&mut c, 3, 9);
        assert!(c.admit().is_none());
        frame(&mut c, 4, 10);
        assert_eq!(c.admit().map(|a| a.extent), Some(10));
        assert!(c.admit().is_none());
    }

    #[test]
    fn drain_returns_every_handle_once() {
        let mut c = with_a();
        stage(&mut c, 0, 'B', 10);
        stage(&mut c, 1, 'C', 10);
        frame(&mut c, 3, 20);
        let (b, done) = (admit(&mut c), admit(&mut c));
        write(&mut c, &done, 10, 2);
        assert_eq!(c.complete(&done, Submission(2)), Ok(None));
        stage(&mut c, 0, 'D', 10);
        let mut out = Vec::new();
        assert_eq!(c.drain(|r| out.push(r.handle)), 1);
        assert_eq!(c.drain(|r| out.push(r.handle)), 1);
        out.push(c.fail(&b).unwrap().unwrap().handle);
        out.sort_unstable();
        assert_eq!(out, ['A', 'B', 'C', 'D']);
        assert_eq!((c.unresolved(), c.pending_bytes()), (0, 0));
    }

    #[test]
    fn bookkeeping_stays_within_its_bounds() {
        let many = Limits { slots: 1, pending: MAX_PENDING + 1, pending_bytes: 1 };
        assert_eq!(C::new(many).err(), Some(Error::Publisher(PublicationError::Limits)));
        let mut c = C::new(Limits { slots: 2, pending: 1, pending_bytes: 10 }).unwrap();
        let capacity = c.records.capacity();
        let at = target(&c, 0);
        let mut returned = 0;
        for i in 0..100 {
            let (_, old) = c.stage(at, [i; 32], 'x', 10).unwrap();
            returned += usize::from(old.is_some());
        }
        assert_eq!((returned, c.records.len(), c.records.capacity()), (99, 1, capacity));
        let other = target(&c, 1);
        let full = c.stage(other, [1; 32], 'y', 0).unwrap_err();
        assert_eq!((full.error, full.handle), (Error::Extent, 'y'));
        let full = c.stage(other, [1; 32], 'y', 1).unwrap_err();
        assert_eq!(full.handle, 'y');
    }
}

#[cfg(test)]
mod independent_boundary {
    use super::*;
    use crate::visual_publication::{Error as PublicationError, Limits, Target, Why};

    fn coordinator() -> Coordinator<u32> {
        let limits = Limits { slots: 2, pending: 4, pending_bytes: 100 };
        Coordinator::new(limits).unwrap()
    }

    fn at(c: &Coordinator<u32>, slot: usize) -> Target {
        Target { slot, generation: c.generation(slot).unwrap() }
    }

    // Desired: a replacement that completed but has not crossed a frame
    // boundary is returned once when superseded. Its token resolves, it is
    // never shown, and only the newer completed replacement becomes visible.
    #[test]
    fn completed_replacement_superseded_before_the_boundary_is_never_shown() {
        let mut c = coordinator();
        let t = at(&c, 0);
        c.stage(t, [1; 32], 11, 10).unwrap();
        c.begin_frame(1, 100, |_| {}).unwrap();
        let a = c.admit().unwrap();
        c.progress(&a.token, 0, 10).unwrap();
        c.arm(&a.token, Submission(1)).unwrap();
        assert_eq!(c.complete(&a.token, Submission(1)), Ok(None));
        let (_, shown) = c.stage(t, [2; 32], 12, 10).unwrap();
        let shown = shown.unwrap();
        assert_eq!((shown.handle, shown.why), (11, Why::Superseded));
        assert_eq!(c.status(&a.token), None);
        assert_eq!(c.complete(&a.token, Submission(1)), Err(Error::Resolved));
        assert_eq!(c.fail(&a.token), Err(Error::Resolved));
        assert_eq!(c.pending_bytes(), 10);
        let mut back = Vec::new();
        assert_eq!(c.begin_frame(2, 100, |r| back.push(r.handle)), Ok(0));
        assert!(c.drawable(0).is_none() && back.is_empty());
        let b = c.admit().unwrap();
        c.progress(&b.token, 0, 10).unwrap();
        c.arm(&b.token, Submission(2)).unwrap();
        assert_eq!(c.complete(&b.token, Submission(2)), Ok(None));
        assert_eq!(c.begin_frame(3, 100, |r| back.push(r.handle)), Ok(1));
        assert_eq!(c.drawable(0), Some((&12, [2; 32])));
        assert_eq!(c.drain(|r| back.push(r.handle)), 0);
        assert_eq!(back, vec![12]);
    }

    // Desired: work in flight when its slot is released stays charged. A late
    // acknowledgement returns its handle once and never publishes. It also
    // leaves a same-payload replacement on the reused slot untouched.
    #[test]
    fn late_completion_after_release_never_republishes_or_touches_reuse() {
        let mut c = coordinator();
        let old = at(&c, 0);
        c.stage(old, [1; 32], 21, 10).unwrap();
        c.begin_frame(1, 100, |_| {}).unwrap();
        let a = c.admit().unwrap();
        c.progress(&a.token, 0, 10).unwrap();
        c.arm(&a.token, Submission(7)).unwrap();
        let mut back = Vec::new();
        c.release(old, |r| back.push((r.handle, r.why))).unwrap();
        assert!(back.is_empty());
        assert_eq!(c.unresolved(), 1);
        assert_eq!(c.status(&a.token).map(|s| s.wanted), Some(false));
        let fresh = at(&c, 0);
        assert_eq!(fresh.generation, old.generation + 1);
        c.stage(fresh, [1; 32], 22, 10).unwrap();
        assert_eq!(c.pending_bytes(), 20);
        assert_eq!(c.begin_frame(2, 100, |r| back.push((r.handle, r.why))), Ok(0));
        let b = c.admit().unwrap();
        assert_eq!(b.target, fresh);
        let state = |c: &Coordinator<u32>| c.status(&b.token).map(|s| (s.queued, s.wanted, s.submission));
        assert_eq!(state(&c), Some((0, true, None)));
        let retired = c.complete(&a.token, Submission(7)).unwrap().unwrap();
        let seen = (retired.handle, retired.why, retired.generation);
        assert_eq!(seen, (21, Why::Released, old.generation));
        assert_eq!(c.complete(&a.token, Submission(7)), Err(Error::Resolved));
        assert_eq!(state(&c), Some((0, true, None)));
        assert_eq!(c.pending_bytes(), 10);
        assert_eq!(c.begin_frame(3, 100, |r| back.push((r.handle, r.why))), Ok(0));
        assert!(c.drawable(0).is_none());
        c.progress(&b.token, 0, 10).unwrap();
        c.arm(&b.token, Submission(8)).unwrap();
        assert_eq!(c.complete(&b.token, Submission(8)), Ok(None));
        assert_eq!(c.begin_frame(4, 100, |r| back.push((r.handle, r.why))), Ok(1));
        assert_eq!(c.drawable(0), Some((&22, [1; 32])));
        assert_eq!(c.drain(|r| back.push((r.handle, r.why))), 0);
        assert_eq!(back, vec![(22, Why::Drained)]);
    }

    // Desired: cancelled in-flight work keeps its bookkeeping slot as well as
    // its bytes. A staging that no longer fits is refused with its handle and
    // changes nothing. Terminal resolution of the old work restores capacity.
    #[test]
    fn abandoned_work_also_holds_its_bookkeeping_slot() {
        let limits = Limits { slots: 2, pending: 2, pending_bytes: 100 };
        let mut c: Coordinator<u32> = Coordinator::new(limits).unwrap();
        let t0 = at(&c, 0);
        c.stage(t0, [1; 32], 31, 10).unwrap();
        c.begin_frame(1, 100, |_| {}).unwrap();
        let a = c.admit().unwrap();
        assert_eq!(c.cancel(t0), Ok(None));
        c.stage(t0, [2; 32], 32, 10).unwrap();
        let t1 = at(&c, 1);
        let refused = c.stage(t1, [3; 32], 33, 10).unwrap_err();
        let full = Error::Publisher(PublicationError::Full);
        assert_eq!((refused.error, refused.handle), (full, 33));
        assert_eq!((c.pending_bytes(), c.unresolved()), (20, 1));
        assert_eq!(c.status(&a.token).map(|s| s.wanted), Some(false));
        let done = c.fail(&a.token).unwrap().unwrap();
        assert_eq!((done.handle, done.why), (31, Why::Cancelled));
        assert_eq!((c.pending_bytes(), c.unresolved()), (10, 0));
        assert!(c.stage(t1, [3; 32], 33, 10).is_ok());
    }
}

#[cfg(test)]
mod handoff_checks {
    use crate::upload_acknowledgements::{Coordinator, Error as UploadError, Submission, Token};
    use crate::verified_delivery::{Delivery, Error as DeliveryError, Receipt, Trusted, abort, deliver};
    use crate::visual_publication::{Limits, Publisher, Retired, Target, Ticket as Staged, Upload, Why};
    use crate::visual_reservations::{
        Admission as Joined, Cost, Observer, Payload, PayloadKind, Request, Reservations,
    };

    type Pixels = [u8; 4];

    const LIMITS: Limits = Limits { slots: 1, pending: 1, pending_bytes: 4 };
    const COST: Cost = Cost { input: 4, output: 4, scratch: 0 };

    fn target(generation: u64) -> Target {
        Target { slot: 0, generation }
    }

    fn payload(id: u8) -> Payload {
        Payload { kind: PayloadKind::LightingPages, digest: [id; 32] }
    }

    fn request(id: u8, generation: u64) -> Request {
        let observer = Observer { slot: 0, generation };
        Request { payload: payload(id), cost: COST, observer }
    }

    // Reserve, verify, decode and stage inside the delivery callback.
    fn hand_off(
        ledger: &mut Reservations,
        screen: &mut Coordinator<Pixels>,
        id: u8,
        body: Pixels,
        generations: &[u64],
    ) -> (Staged, Pixels) {
        let mut first = None;
        for &generation in generations {
            let (ticket, joined) = ledger.admit(request(id, generation)).unwrap();
            if first.is_none() {
                assert_eq!(joined, Joined::New);
                first = Some(ticket);
            } else {
                assert_eq!(joined, Joined::SharedQueued);
            }
        }
        let dispatch = ledger.dispatch(&first.unwrap()).unwrap();
        assert_eq!(ledger.accounting().outstanding, 8);
        let now = screen.generation(0);
        let mut output = [0xAA; 4];
        let mut staged = None;
        let receipt = deliver(
            Delivery {
                reservations: &mut *ledger,
                dispatch: &dispatch,
                trusted: Trusted { payload: payload(id), encoded: 4, decoded_limit: 4 },
                announced: 4,
                output: &mut output,
            },
            |permit| {
                assert_eq!((permit.payload(), permit.length()), (payload(id), 4));
                Some(Box::from(body))
            },
            |identity, bytes| identity == payload(id) && bytes == body,
            |view, decoded| {
                assert_eq!(view.payload(), payload(id));
                for (to, from) in decoded.iter_mut().zip(view.bytes()) {
                    *to = !from;
                }
                Some(view.bytes().len())
            },
            |slot| now.filter(|_| slot == 0),
            |observer, identity, bytes| {
                assert_eq!((observer.slot, Some(observer.generation)), (0, now));
                assert_eq!(identity, payload(id));
                let pixels = Pixels::try_from(bytes).unwrap();
                let target = target(observer.generation);
                let (ticket, old) = screen.stage(target, identity.digest, pixels, 4).unwrap();
                assert!(old.is_none() && staged.is_none());
                // Charged by publication before the preparation settles.
                assert_eq!(screen.pending_bytes(), 4);
                staged = Some((ticket, pixels));
            },
        );
        let retired = generations.len();
        assert_eq!(receipt, Ok(Receipt { decoded: 4, delivered: 1, retired }));
        let (ticket, pixels) = staged.unwrap();
        assert_eq!(pixels, body.map(|byte| !byte));
        assert_eq!(output, pixels);
        assert_eq!(ledger.accounting().outstanding, 0);
        (ticket, pixels)
    }

    // Admit and queue every byte, without naming a submission.
    fn upload(screen: &mut Coordinator<Pixels>, frame: u64, staged: Staged, pixels: Pixels) -> Token {
        let target = target(screen.generation(0).unwrap());
        assert_eq!(screen.begin_frame(frame, 4, |_| unreachable!()), Ok(0));
        let job = screen.admit().unwrap();
        assert_eq!((job.ticket, job.target, job.extent), (staged, target, 4));
        assert!(screen.admit().is_none());
        let mut queued = [0; 4];
        for (start, end) in [(0, 2), (2, 4)] {
            let source = screen.handle(&job.token).unwrap();
            queued[start..end].copy_from_slice(&source[start..end]);
            screen.progress(&job.token, start as u64, end as u64).unwrap();
            assert_eq!(screen.status(&job.token).unwrap().queued, end as u64);
        }
        assert_eq!(queued, pixels);
        job.token
    }

    fn assert_idle(ledger: &Reservations, screen: &Coordinator<Pixels>) {
        let held = ledger.accounting();
        assert_eq!((held.outstanding, held.reservations, held.tickets, held.dispatched), (0, 0, 0, 0));
        assert_eq!((screen.pending_bytes(), screen.unresolved()), (0, 0));
    }

    #[test]
    fn verified_bytes_appear_only_on_the_frame_after_completion() {
        let mut ledger = Reservations::new(8, 1, 2).unwrap();
        let mut screen = Coordinator::<Pixels>::new(LIMITS).unwrap();
        screen.release(target(0), |_| unreachable!()).unwrap();
        assert_eq!(screen.generation(0), Some(1));
        // Generation 0 shares the work but must receive nothing.
        let (staged, pixels) = hand_off(&mut ledger, &mut screen, 1, [1, 2, 3, 4], &[0, 1]);
        let token = upload(&mut screen, 1, staged, pixels);
        assert_eq!(screen.begin_frame(2, 0, |_| unreachable!()), Ok(0));
        assert_eq!(screen.drawable(0), None);
        // Explicitly simulated submission and trusted completion: no GPU.
        screen.arm(&token, Submission(7)).unwrap();
        assert_eq!(screen.begin_frame(3, 0, |_| unreachable!()), Ok(0));
        assert_eq!(screen.drawable(0), None);
        assert_eq!(screen.complete(&token, Submission(7)), Ok(None));
        assert!(screen.status(&token).unwrap().completed);
        assert_eq!(screen.drawable(0), None);
        assert_eq!(screen.begin_frame(4, 0, |_| unreachable!()), Ok(1));
        assert_eq!(screen.drawable(0), Some((&pixels, [1; 32])));
        assert_eq!(screen.status(&token), None);
        assert_idle(&ledger, &screen);
    }

    #[test]
    fn cancelled_upload_and_aborted_preparation_preserve_the_drawable() {
        let mut ledger = Reservations::new(8, 1, 2).unwrap();
        let mut screen = Coordinator::<Pixels>::new(LIMITS).unwrap();
        let (staged, old) = hand_off(&mut ledger, &mut screen, 1, [1, 2, 3, 4], &[0]);
        let token = upload(&mut screen, 1, staged, old);
        screen.arm(&token, Submission(1)).unwrap();
        assert_eq!(screen.complete(&token, Submission(1)), Ok(None));
        assert_eq!(screen.begin_frame(2, 0, |_| unreachable!()), Ok(1));

        let (staged, new) = hand_off(&mut ledger, &mut screen, 2, [5, 6, 7, 8], &[0]);
        let token = upload(&mut screen, 3, staged, new);
        screen.arm(&token, Submission(2)).unwrap();
        assert_eq!(screen.cancel(target(0)), Ok(None));
        assert!(!screen.status(&token).unwrap().wanted);
        assert_eq!((screen.pending_bytes(), screen.unresolved()), (4, 1));
        assert_eq!(screen.begin_frame(4, 0, |_| unreachable!()), Ok(0));
        assert_eq!(screen.drawable(0), Some((&old, [1; 32])));
        let returned = Retired { slot: 0, generation: 0, payload: [2; 32], handle: new, why: Why::Cancelled };
        assert_eq!(screen.complete(&token, Submission(2)), Ok(Some(returned)));
        assert_eq!(screen.complete(&token, Submission(2)), Err(UploadError::Resolved));

        let (ticket, _) = ledger.admit(request(3, 0)).unwrap();
        let dispatch = ledger.dispatch(&ticket).unwrap();
        assert_eq!(abort(&mut ledger, &dispatch), Ok(1));
        let mut output = [0; 4];
        let late = deliver(
            Delivery {
                reservations: &mut ledger,
                dispatch: &dispatch,
                trusted: Trusted { payload: payload(3), encoded: 4, decoded_limit: 4 },
                announced: 4,
                output: &mut output,
            },
            |_| unreachable!(),
            |_, _| unreachable!(),
            |_, _| unreachable!(),
            |_| unreachable!(),
            |_, _, _| unreachable!(),
        );
        assert_eq!(late, Err(DeliveryError::InactiveDispatch));
        assert_eq!(screen.begin_frame(5, 4, |_| unreachable!()), Ok(0));
        assert!(screen.admit().is_none());
        assert_eq!(screen.drawable(0), Some((&old, [1; 32])));
        assert_idle(&ledger, &screen);
    }

    #[test]
    fn coordinator_requires_a_named_completion_the_publisher_cannot_see() {
        let mut ledger = Reservations::new(8, 1, 2).unwrap();
        let mut screen = Coordinator::<Pixels>::new(LIMITS).unwrap();
        let mut direct = Publisher::<Pixels>::new(LIMITS).unwrap();
        let (staged, pixels) = hand_off(&mut ledger, &mut screen, 4, [9, 8, 7, 6], &[0]);
        let token = upload(&mut screen, 1, staged, pixels);

        // The bare publisher accepts the caller's word immediately.
        let (bare, _) = direct.stage(target(0), [4; 32], pixels, 4).unwrap();
        assert_eq!(direct.begin_frame(1, 4, |_| unreachable!()), Ok(0));
        assert_eq!(direct.admit(), Some(bare));
        assert_eq!(direct.settle(bare, Upload::Done), Ok(None));
        assert_eq!(direct.begin_frame(2, 0, |_| unreachable!()), Ok(1));

        assert_eq!(screen.complete(&token, Submission(3)), Err(UploadError::NotArmed));
        assert_eq!(screen.begin_frame(2, 0, |_| unreachable!()), Ok(0));
        assert_eq!(screen.drawable(0), None);
        screen.arm(&token, Submission(3)).unwrap();
        assert_eq!(screen.complete(&token, Submission(4)), Err(UploadError::Submission));
        assert_eq!(screen.complete(&token, Submission(3)), Ok(None));
        assert_eq!(screen.begin_frame(3, 0, |_| unreachable!()), Ok(1));
        assert_eq!(screen.drawable(0), direct.drawable(0));
        assert_eq!(direct.pending_bytes(), 0);
        assert_idle(&ledger, &screen);
    }
}
