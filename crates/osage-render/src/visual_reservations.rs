// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Bounded reservations for simultaneous visual preparation work.
//!
//! Compatible observers share one physical charge and one dispatch.
//! Cancellation removes individual observers. Dispatched work remains
//! charged until its worker explicitly settles, even without observers.
//!
//! The caller supplies immutable identities and conservative byte counts.
//! This module owns bookkeeping only. Selection, execution, verification,
//! publication and disposal of prepared resources belong to the caller.

use std::sync::Arc;

/// Maximum number of physical reservations in one ledger.
pub const MAX_RESERVATIONS: usize = 4096;

/// Maximum number of simultaneous observer tickets in one ledger.
pub const MAX_TICKETS: usize = 16384;

/// Preparation operation associated with an immutable payload.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PayloadKind {
    /// Preparation of lighting pages.
    LightingPages,
    /// Preparation of a directional foliage atlas.
    FoliageAtlas,
}

/// Immutable identity of the complete preparation operation.
///
/// The digest must cover the input and every option affecting the result,
/// including the preparation format and its revision. The producer verifies
/// the digest. An all-zero digest is reserved for missing evidence.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Payload {
    /// The preparation operation.
    pub kind: PayloadKind,
    /// Caller-verified canonical identity.
    pub digest: [u8; 32],
}

/// Simultaneous physical storage declared by the preparation producer.
///
/// Count distinct backing storage once. Scratch is the largest simultaneous
/// temporary requirement in addition to the retained input and output.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cost {
    /// Input storage retained during preparation.
    pub input: u64,
    /// Storage for the prepared result.
    pub output: u64,
    /// Peak additional temporary storage.
    pub scratch: u64,
}

impl Cost {
    /// Check the complete declaration without allocating storage.
    pub fn total(self) -> Result<u64, Error> {
        self.input.checked_add(self.output).and_then(|n| n.checked_add(self.scratch)).ok_or(Error::Overflow)
    }
}

/// One consumer's identity, independent of physical payload identity.
///
/// The caller advances generation whenever its observer slot changes owner.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Observer {
    /// Caller-owned observer slot.
    pub slot: u64,
    /// Generation of the current occupant.
    pub generation: u64,
}

/// A request for a physical preparation and one independent observation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Request {
    /// Immutable preparation identity.
    pub payload: Payload,
    /// Complete physical cost declaration.
    pub cost: Cost,
    /// Recipient identity at admission.
    pub observer: Observer,
}

/// Admission and lifecycle failures leave existing reservations unchanged.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    /// Metadata capacities must be positive and within the public limits.
    InvalidCapacity,
    /// The payload digest is missing.
    MissingDigest,
    /// Declared bytes or aggregate accounting cannot fit in a u64.
    Overflow,
    /// The aggregate physical byte ceiling would be exceeded.
    ByteLimit,
    /// A live payload has a different component cost declaration.
    ConflictingCost,
    /// All physical reservation slots are occupied.
    ReservationLimit,
    /// All observer slots are occupied.
    TicketLimit,
    /// The nonrepeating admission sequence has been exhausted.
    IdentityExhausted,
    /// The ticket was withdrawn, settled or issued by another ledger.
    StaleTicket,
    /// The dispatch has settled or belongs to another ledger.
    StaleDispatch,
    /// Another observer already dispatched this preparation.
    AlreadyDispatched,
    /// Metadata allocation failed.
    MetadataAllocation,
}

// Pointer identity distinguishes independent ledgers without a process-wide
// counter. Outstanding handles retain this one allocation across ledger drops.
#[derive(Clone, Debug)]
struct Scope(Arc<()>);

impl PartialEq for Scope {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

impl Eq for Scope {}

/// Opaque, independently cancellable observation of a physical reservation.
///
/// Cloning a ticket copies its authority and creates no new observation.
/// A fresh admission always receives a different serial.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ticket {
    scope: Scope,
    index: usize,
    serial: u64,
    observer: Observer,
}

impl Ticket {
    /// The observer and generation captured when this ticket was admitted.
    pub fn observer(&self) -> Observer {
        self.observer
    }
}

/// Opaque authority to settle one dispatched physical preparation.
///
/// The worker must retain this handle until preparation storage is released
/// or transferred into independently accounted ownership.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Dispatch {
    scope: Scope,
    index: usize,
    serial: u64,
    payload: Payload,
    cost: Cost,
}

impl Dispatch {
    /// Immutable operation to execute.
    pub fn payload(&self) -> Payload {
        self.payload
    }

    /// Physical storage covered by this dispatch.
    pub fn cost(&self) -> Cost {
        self.cost
    }
}

/// The state encountered when an observer joined a reservation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Admission {
    /// A new physical reservation was created.
    New,
    /// An existing reservation is waiting for dispatch.
    SharedQueued,
    /// Preparation is already running, possibly after earlier withdrawals.
    SharedDispatched,
}

/// Result of withdrawing one observation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Withdrawal {
    /// Other observers still require the same preparation.
    Shared,
    /// The last queued observer withdrew and the charge was released.
    Released,
    /// The worker still owns the charge with no remaining observers.
    AwaitingSettlement,
}

/// Current and historical physical accounting.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Accounting {
    /// Configured aggregate byte ceiling.
    pub limit: u64,
    /// Bytes charged to queued and dispatched work.
    pub outstanding: u64,
    /// Largest successful aggregate charge since construction.
    pub peak: u64,
    /// Number of charged physical preparations.
    pub reservations: usize,
    /// Number of live observer tickets.
    pub tickets: usize,
    /// Number of charged preparations already dispatched.
    pub dispatched: usize,
}

#[derive(Clone, Copy, Debug)]
struct Job {
    serial: u64,
    payload: Payload,
    cost: Cost,
    bytes: u64,
    observers: usize,
    dispatched: bool,
}

#[derive(Clone, Copy, Debug)]
struct Reader {
    serial: u64,
    job: usize,
    observer: Observer,
}

fn slots<T>(count: usize) -> Result<Vec<Option<T>>, Error> {
    let mut result = Vec::new();
    result.try_reserve_exact(count).map_err(|_| Error::MetadataAllocation)?;
    result.resize_with(count, || None);
    Ok(result)
}

/// One aggregate preparation ledger shared across visual payload kinds.
///
/// Physical slots and ticket slots have fixed capacities. All mutations
/// require exclusive access. No background work or admission policy is run.
#[derive(Debug)]
pub struct Reservations {
    scope: Scope,
    jobs: Vec<Option<Job>>,
    readers: Vec<Option<Reader>>,
    serial: u64,
    accounting: Accounting,
}

impl Reservations {
    /// Construct a ledger with fixed metadata bounds and a byte ceiling.
    ///
    /// A zero-byte ceiling permits only zero-cost declarations. Metadata
    /// limits still apply to every admission, including zero-cost work.
    pub fn new(limit: u64, reservations: usize, tickets: usize) -> Result<Self, Error> {
        if !(1..=MAX_RESERVATIONS).contains(&reservations) || !(1..=MAX_TICKETS).contains(&tickets) {
            return Err(Error::InvalidCapacity);
        }
        Ok(Self {
            scope: Scope(Arc::new(())),
            jobs: slots(reservations)?,
            readers: slots(tickets)?,
            serial: 0,
            accounting: Accounting { limit, outstanding: 0, peak: 0, reservations: 0, tickets: 0, dispatched: 0 },
        })
    }

    /// Snapshot physical charges and live metadata counts.
    pub fn accounting(&self) -> Accounting {
        self.accounting
    }

    /// Remaining capacity available for distinct physical preparations.
    pub fn available(&self) -> u64 {
        self.accounting.limit - self.accounting.outstanding
    }

    /// Admit an observer after checking every fallible condition.
    ///
    /// Equal payloads share only when all three declared costs agree.
    /// Identical observer labels still receive independent tickets.
    pub fn admit(&mut self, request: Request) -> Result<(Ticket, Admission), Error> {
        if request.payload.digest == [0; 32] {
            return Err(Error::MissingDigest);
        }
        let bytes = request.cost.total()?;
        let serial = self.serial.checked_add(1).ok_or(Error::IdentityExhausted)?;
        let existing = self.jobs.iter().position(|slot| slot.is_some_and(|job| job.payload == request.payload));

        let (index, job, state, outstanding) = if let Some(index) = existing {
            let mut job = self.jobs[index].ok_or(Error::StaleTicket)?;
            if job.cost != request.cost {
                return Err(Error::ConflictingCost);
            }
            let state = if job.dispatched { Admission::SharedDispatched } else { Admission::SharedQueued };
            job.observers += 1;
            (index, job, state, self.accounting.outstanding)
        } else {
            let outstanding = self.accounting.outstanding.checked_add(bytes).ok_or(Error::Overflow)?;
            if outstanding > self.accounting.limit {
                return Err(Error::ByteLimit);
            }
            let index = self.jobs.iter().position(Option::is_none).ok_or(Error::ReservationLimit)?;
            let job =
                Job { serial, payload: request.payload, cost: request.cost, bytes, observers: 1, dispatched: false };
            (index, job, Admission::New, outstanding)
        };

        let reader_index = self.readers.iter().position(Option::is_none).ok_or(Error::TicketLimit)?;

        self.serial = serial;
        self.jobs[index] = Some(job);
        self.readers[reader_index] = Some(Reader { serial, job: index, observer: request.observer });
        self.accounting.outstanding = outstanding;
        self.accounting.peak = self.accounting.peak.max(outstanding);
        self.accounting.tickets += 1;
        if state == Admission::New {
            self.accounting.reservations += 1;
        }
        Ok((Ticket { scope: self.scope.clone(), index: reader_index, serial, observer: request.observer }, state))
    }

    fn reader(&self, ticket: &Ticket) -> Result<Reader, Error> {
        if ticket.scope != self.scope {
            return Err(Error::StaleTicket);
        }
        self.readers
            .get(ticket.index)
            .copied()
            .flatten()
            .filter(|r| r.serial == ticket.serial && r.observer == ticket.observer)
            .ok_or(Error::StaleTicket)
    }

    /// Check whether a ticket remains live for the supplied occupant.
    pub fn is_live(&self, ticket: &Ticket, current: Observer) -> bool {
        ticket.observer == current && self.reader(ticket).is_ok()
    }

    /// Dispatch a queued physical preparation exactly once.
    ///
    /// Any surviving observer can initiate dispatch. The resulting handle
    /// remains valid independently of the initiating ticket.
    pub fn dispatch(&mut self, ticket: &Ticket) -> Result<Dispatch, Error> {
        let reader = self.reader(ticket)?;
        let job = self.jobs[reader.job].as_mut().ok_or(Error::StaleTicket)?;
        if job.dispatched {
            return Err(Error::AlreadyDispatched);
        }
        job.dispatched = true;
        self.accounting.dispatched += 1;
        Ok(Dispatch {
            scope: self.scope.clone(),
            index: reader.job,
            serial: job.serial,
            payload: job.payload,
            cost: job.cost,
        })
    }

    fn release(&mut self, index: usize, job: Job) {
        self.jobs[index] = None;
        self.accounting.outstanding -= job.bytes;
        self.accounting.reservations -= 1;
        if job.dispatched {
            self.accounting.dispatched -= 1;
        }
    }

    /// Withdraw one ticket without cancelling unrelated observations.
    pub fn cancel(&mut self, ticket: &Ticket) -> Result<Withdrawal, Error> {
        let reader = self.reader(ticket)?;
        let mut job = self.jobs[reader.job].ok_or(Error::StaleTicket)?;
        self.readers[ticket.index] = None;
        self.accounting.tickets -= 1;
        job.observers -= 1;
        if job.observers == 0 && !job.dispatched {
            self.release(reader.job, job);
            return Ok(Withdrawal::Released);
        }
        self.jobs[reader.job] = Some(job);
        if job.observers == 0 { Ok(Withdrawal::AwaitingSettlement) } else { Ok(Withdrawal::Shared) }
    }

    fn running(&self, dispatch: &Dispatch) -> Result<Job, Error> {
        if dispatch.scope != self.scope {
            return Err(Error::StaleDispatch);
        }
        self.jobs
            .get(dispatch.index)
            .copied()
            .flatten()
            .filter(|job| {
                job.dispatched
                    && job.serial == dispatch.serial
                    && job.payload == dispatch.payload
                    && job.cost == dispatch.cost
            })
            .ok_or(Error::StaleDispatch)
    }

    /// Enumerate current recipients without allocating a completion queue.
    ///
    /// This is a snapshot under a shared borrow. The caller must compare
    /// each captured observer with its current occupant before delivery.
    /// No delivery or publication is performed here.
    pub fn observers(&self, dispatch: &Dispatch) -> Result<impl Iterator<Item = Observer> + '_, Error> {
        self.running(dispatch)?;
        let index = dispatch.index;
        Ok(self.readers.iter().flatten().filter_map(move |reader| (reader.job == index).then_some(reader.observer)))
    }

    /// Explicitly settle successful, failed or abandoned dispatched work.
    ///
    /// Invalidate all remaining tickets and release the physical charge
    /// exactly once. Returns the number of remaining observations retired.
    /// Collect any required recipient information before calling this.
    pub fn settle(&mut self, dispatch: &Dispatch) -> Result<usize, Error> {
        let job = self.running(dispatch)?;
        for slot in &mut self.readers {
            if slot.is_some_and(|reader| reader.job == dispatch.index) {
                *slot = None;
            }
        }
        self.accounting.tickets -= job.observers;
        self.release(dispatch.index, job);
        Ok(job.observers)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(kind: PayloadKind, id: u8, bytes: u64, generation: u64) -> Request {
        Request {
            payload: Payload { kind, digest: [id; 32] },
            cost: Cost { input: bytes / 4, output: bytes / 2, scratch: bytes - bytes / 4 - bytes / 2 },
            observer: Observer { slot: u64::from(id), generation },
        }
    }

    fn light(id: u8, bytes: u64) -> Request {
        request(PayloadKind::LightingPages, id, bytes, 1)
    }

    fn drained(book: &Reservations) {
        let a = book.accounting();
        assert_eq!(a.outstanding, 0);
        assert_eq!(a.reservations, 0);
        assert_eq!(a.tickets, 0);
        assert_eq!(a.dispatched, 0);
        assert_eq!(book.available(), a.limit);
        assert!(a.peak <= a.limit);
    }

    #[test]
    fn aggregate_limit_and_reversed_settlement() {
        let mut book = Reservations::new(100, 3, 4).unwrap();
        let (a, _) = book.admit(light(1, 60)).unwrap();
        let (b, _) = book.admit(request(PayloadKind::FoliageAtlas, 1, 40, 1)).unwrap();
        let first = book.dispatch(&a).unwrap();
        let second = book.dispatch(&b).unwrap();
        let before = book.accounting();
        assert_eq!(before.outstanding, 100);
        assert_eq!(before.peak, 100);
        assert_eq!(book.admit(light(3, 1)), Err(Error::ByteLimit));
        assert_eq!(book.accounting(), before);
        assert_eq!(book.settle(&second), Ok(1));
        assert_eq!(book.accounting().outstanding, 60);
        assert!(book.is_live(&a, a.observer()));
        assert_eq!(book.settle(&second), Err(Error::StaleDispatch));
        assert_eq!(book.settle(&first), Ok(1));
        drained(&book);
    }

    #[test]
    fn shared_and_single_consumers_have_identical_physical_cost() {
        for consumers in [1, 2, 8] {
            let mut book = Reservations::new(60, 1, 8).unwrap();
            let (first, state) = book.admit(light(1, 60)).unwrap();
            assert_eq!(state, Admission::New);
            let work = book.dispatch(&first).unwrap();
            for generation in 2..=consumers {
                let mut next = light(1, 60);
                next.observer.generation = generation;
                let (ticket, state) = book.admit(next).unwrap();
                assert_eq!(state, Admission::SharedDispatched);
                assert_eq!(book.dispatch(&ticket), Err(Error::AlreadyDispatched));
            }
            let a = book.accounting();
            assert_eq!(a.outstanding, 60);
            assert_eq!(a.peak, 60);
            assert_eq!(a.reservations, 1);
            assert_eq!(a.dispatched, 1);
            assert_eq!(book.observers(&work).unwrap().count(), consumers as usize);
            assert_eq!(book.settle(&work), Ok(consumers as usize));
            drained(&book);
        }
    }

    #[test]
    fn independent_withdrawal_keeps_running_work_charged() {
        let mut book = Reservations::new(100, 2, 3).unwrap();
        let (a, _) = book.admit(light(1, 60)).unwrap();
        let mut next = light(1, 60);
        next.observer.slot = 90;
        let (b, state) = book.admit(next).unwrap();
        assert_eq!(state, Admission::SharedQueued);
        let work = book.dispatch(&b).unwrap();
        assert_eq!(book.cancel(&b), Ok(Withdrawal::Shared));
        assert_eq!(book.observers(&work).unwrap().next(), Some(a.observer()));
        assert_eq!(book.cancel(&a), Ok(Withdrawal::AwaitingSettlement));
        assert_eq!(book.accounting().outstanding, 60);
        assert_eq!(book.accounting().tickets, 0);
        assert_eq!(book.observers(&work).unwrap().count(), 0);
        assert_eq!(book.admit(light(2, 41)), Err(Error::ByteLimit));
        assert_eq!(book.cancel(&a), Err(Error::StaleTicket));
        assert_eq!(book.settle(&work), Ok(0));
        drained(&book);
    }

    #[test]
    fn queued_cancellation_and_slot_reuse_reject_old_authority() {
        let mut book = Reservations::new(100, 1, 2).unwrap();
        let (a, _) = book.admit(light(1, 50)).unwrap();
        let (b, _) = book.admit(light(1, 50)).unwrap();
        assert_ne!(a, b);
        assert_eq!(book.cancel(&a), Ok(Withdrawal::Shared));
        assert_eq!(book.cancel(&b), Ok(Withdrawal::Released));
        drained(&book);
        let (fresh, _) = book.admit(light(1, 50)).unwrap();
        let before = book.accounting();
        assert_eq!(book.cancel(&a), Err(Error::StaleTicket));
        assert_eq!(book.dispatch(&b), Err(Error::StaleTicket));
        assert_eq!(book.accounting(), before);
        let work = book.dispatch(&fresh).unwrap();
        assert_eq!(book.settle(&work), Ok(1));
        let (replacement, _) = book.admit(light(1, 50)).unwrap();
        let current = book.dispatch(&replacement).unwrap();
        let before = book.accounting();
        assert_eq!(book.settle(&work), Err(Error::StaleDispatch));
        assert_eq!(book.accounting(), before);
        assert_eq!(book.settle(&current), Ok(1));
        drained(&book);
    }

    #[test]
    fn abandoned_dispatch_can_gain_a_new_generation() {
        let mut book = Reservations::new(60, 1, 1).unwrap();
        let (old, _) = book.admit(light(1, 60)).unwrap();
        let work = book.dispatch(&old).unwrap();
        assert_eq!(book.cancel(&old), Ok(Withdrawal::AwaitingSettlement));
        let mut next = light(1, 60);
        next.observer.generation = 2;
        let (new, state) = book.admit(next).unwrap();
        assert_eq!(state, Admission::SharedDispatched);
        assert!(!book.is_live(&old, next.observer));
        assert!(!book.is_live(&new, old.observer()));
        assert!(book.is_live(&new, next.observer));
        assert_eq!(book.cancel(&old), Err(Error::StaleTicket));
        assert_eq!(book.observers(&work).unwrap().next(), Some(next.observer));
        assert_eq!(book.settle(&work), Ok(1));
        assert!(!book.is_live(&new, next.observer));
        drained(&book);
    }

    #[test]
    fn equal_totals_do_not_hide_conflicting_declarations() {
        let mut book = Reservations::new(100, 2, 3).unwrap();
        let (ticket, _) = book.admit(light(1, 60)).unwrap();
        let before = book.accounting();
        let mut conflict = light(1, 60);
        conflict.cost.input += 1;
        conflict.cost.scratch -= 1;
        assert_eq!(book.admit(conflict), Err(Error::ConflictingCost));
        assert_eq!(book.admit(light(1, 59)), Err(Error::ConflictingCost));
        assert_eq!(book.accounting(), before);
        assert_eq!(book.cancel(&ticket), Ok(Withdrawal::Released));
        drained(&book);
    }

    #[test]
    fn metadata_exhaustion_is_atomic_even_for_zero_cost() {
        assert_eq!(Reservations::new(100, MAX_RESERVATIONS + 1, 1).unwrap_err(), Error::InvalidCapacity);
        assert_eq!(Reservations::new(100, 1, MAX_TICKETS + 1).unwrap_err(), Error::InvalidCapacity);
        assert!(Reservations::new(100, 0, 1).is_err());
        let mut book = Reservations::new(0, 1, 2).unwrap();
        let (a, _) = book.admit(light(1, 0)).unwrap();
        let before = book.accounting();
        assert_eq!(book.admit(light(2, 0)), Err(Error::ReservationLimit));
        assert_eq!(book.accounting(), before);
        let (b, _) = book.admit(light(1, 0)).unwrap();
        let before = book.accounting();
        assert_eq!(book.admit(light(1, 0)), Err(Error::TicketLimit));
        assert_eq!(book.accounting(), before);
        assert_eq!(book.cancel(&a), Ok(Withdrawal::Shared));
        assert_eq!(book.cancel(&b), Ok(Withdrawal::Released));
        drained(&book);
    }

    #[test]
    fn overflow_and_missing_identity_cannot_change_live_work() {
        let mut book = Reservations::new(u64::MAX, 2, 2).unwrap();
        let (ticket, _) = book.admit(light(1, u64::MAX)).unwrap();
        let before = book.accounting();
        let mut bad = light(2, 0);
        bad.cost = Cost { input: u64::MAX, output: 1, scratch: 0 };
        assert_eq!(book.admit(bad), Err(Error::Overflow));
        assert_eq!(book.admit(light(2, 1)), Err(Error::Overflow));
        assert_eq!(book.admit(light(0, 0)), Err(Error::MissingDigest));
        assert_eq!(book.accounting(), before);
        assert_eq!(book.cancel(&ticket), Ok(Withdrawal::Released));
        drained(&book);
    }

    #[test]
    fn independent_ledgers_cannot_settle_each_others_work() {
        let mut a = Reservations::new(60, 1, 1).unwrap();
        let mut b = Reservations::new(60, 1, 1).unwrap();
        let (ta, _) = a.admit(light(1, 60)).unwrap();
        let (tb, _) = b.admit(light(1, 60)).unwrap();
        let wa = a.dispatch(&ta).unwrap();
        let wb = b.dispatch(&tb).unwrap();
        let before = b.accounting();
        assert_eq!(b.cancel(&ta), Err(Error::StaleTicket));
        assert_eq!(b.settle(&wa), Err(Error::StaleDispatch));
        assert_eq!(b.accounting(), before);
        assert_eq!(a.settle(&wa), Ok(1));
        assert_eq!(b.settle(&wb), Ok(1));
        drained(&a);
        drained(&b);
    }
}

#[cfg(test)]
mod independent_boundary {
    use super::*;

    // Zero input and scratch keep every declared total explicit.
    fn want(id: u8, bytes: u64) -> Request {
        Request {
            payload: Payload { kind: PayloadKind::FoliageAtlas, digest: [id; 32] },
            cost: Cost { input: 0, output: bytes, scratch: 0 },
            observer: Observer { slot: u64::from(id), generation: 1 },
        }
    }

    fn empty(book: &Reservations, peak: u64) {
        let a = book.accounting();
        assert_eq!((a.outstanding, a.reservations, a.tickets, a.dispatched), (0, 0, 0, 0));
        assert_eq!(a.peak, peak);
        assert_eq!(book.available(), a.limit);
    }

    // Desired: a dispatched reservation with no observers still occupies its
    // metadata slot. A distinct zero-byte payload gets ReservationLimit with
    // every count unchanged. Settlement frees the slot for reuse.
    #[test]
    fn abandoned_dispatch_keeps_its_reservation_slot() {
        let mut book = Reservations::new(100, 1, 2).unwrap();
        let (a, _) = book.admit(want(1, 60)).unwrap();
        let work = book.dispatch(&a).unwrap();
        assert_eq!(book.cancel(&a), Ok(Withdrawal::AwaitingSettlement));
        let before = book.accounting();
        assert_eq!((before.tickets, before.reservations, before.dispatched), (0, 1, 1));
        assert_eq!(book.admit(want(2, 0)), Err(Error::ReservationLimit));
        assert_eq!(book.accounting(), before);
        assert_eq!(book.settle(&work), Ok(0));
        empty(&book, 60);
        let (b, state) = book.admit(want(2, 0)).unwrap();
        assert_eq!(state, Admission::New);
        assert_eq!(book.cancel(&b), Ok(Withdrawal::Released));
        empty(&book, 60);
    }

    // Desired: bytes freed by a queued withdrawal and by a late settlement are
    // both reusable. A request equal to the ceiling fits, a compatible twin
    // adds no bytes, one more byte is refused, and the peak never falls.
    #[test]
    fn reclaimed_bytes_refill_the_ceiling_exactly() {
        let mut book = Reservations::new(100, 3, 3).unwrap();
        let (a, _) = book.admit(want(1, 60)).unwrap();
        let (b, _) = book.admit(want(2, 40)).unwrap();
        assert_eq!(book.accounting().peak, 100);
        let work = book.dispatch(&a).unwrap();
        assert_eq!(book.cancel(&a), Ok(Withdrawal::AwaitingSettlement));
        assert_eq!(book.cancel(&b), Ok(Withdrawal::Released));
        assert_eq!(book.accounting().outstanding, 60);
        assert_eq!(book.available(), 40);
        assert_eq!(book.admit(want(3, 41)), Err(Error::ByteLimit));
        assert_eq!(book.settle(&work), Ok(0));
        empty(&book, 100);

        let (full, state) = book.admit(want(3, 100)).unwrap();
        assert_eq!(state, Admission::New);
        assert_eq!(book.available(), 0);
        let (twin, state) = book.admit(want(3, 100)).unwrap();
        assert_eq!(state, Admission::SharedQueued);
        let before = book.accounting();
        assert_eq!((before.outstanding, before.reservations), (100, 1));
        assert_eq!(book.admit(want(4, 1)), Err(Error::ByteLimit));
        assert_eq!(book.accounting(), before);
        assert_eq!(book.cancel(&full), Ok(Withdrawal::Shared));
        assert_eq!(book.cancel(&twin), Ok(Withdrawal::Released));
        empty(&book, 100);
    }

    // Desired: handles kept after their ledger is dropped stay inert against a
    // successor. The successor has the same capacities and issues the same slot
    // and serial to an equal request, so only the scope tells them apart.
    #[test]
    fn handles_outliving_their_ledger_never_alias_a_successor() {
        let ticket;
        let work;
        {
            let mut old = Reservations::new(60, 1, 1).unwrap();
            let (t, _) = old.admit(want(1, 60)).unwrap();
            work = old.dispatch(&t).unwrap();
            ticket = t;
        }
        let mut fresh = Reservations::new(60, 1, 1).unwrap();
        let (live, _) = fresh.admit(want(1, 60)).unwrap();
        let running = fresh.dispatch(&live).unwrap();
        let before = fresh.accounting();
        assert_eq!(fresh.cancel(&ticket), Err(Error::StaleTicket));
        assert_eq!(fresh.dispatch(&ticket), Err(Error::StaleTicket));
        assert!(!fresh.is_live(&ticket, ticket.observer()));
        assert_eq!(fresh.settle(&work), Err(Error::StaleDispatch));
        assert!(fresh.observers(&work).is_err());
        assert_eq!(fresh.accounting(), before);
        assert!(fresh.is_live(&live, live.observer()));
        assert_eq!(fresh.settle(&running), Ok(1));
        empty(&fresh, 60);
    }
}
