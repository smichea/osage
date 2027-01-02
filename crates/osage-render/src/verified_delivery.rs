// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Verified delivery of reserved visual preparation payloads.
//!
//! Trusted admission precedes acquisition. Verification precedes decoding.
//! Current observers receive bounded decoded views before settlement.
//! The producer supplies transport, verification, decoding and handoff.

use crate::visual_reservations::{Dispatch, Observer, Payload, Reservations};

/// Independently trusted metadata for one immutable preparation.
///
/// The identity covers every preparation-relevant option. Neither length
/// may be established solely from the incoming response.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Trusted {
    /// Expected immutable operation and digest.
    pub payload: Payload,
    /// Exact encoded body length.
    pub encoded: u64,
    /// Maximum decoded prefix length.
    pub decoded_limit: u64,
}

/// Resources and evidence for one synchronous terminal transaction.
///
/// The exclusive ledger borrow prevents concurrent ticket changes through
/// this ledger. The producer retains ownership of the output storage.
pub struct Delivery<'a> {
    /// Ledger that issued the dispatch.
    pub reservations: &'a mut Reservations,
    /// Authority for the outstanding physical work.
    pub dispatch: &'a Dispatch,
    /// Metadata from an independently trusted source.
    pub trusted: Trusted,
    /// Externally announced response length in bytes.
    pub announced: u64,
    /// Existing storage available for the decoded result.
    pub output: &'a mut [u8],
}

/// Acquisition authority issued only after successful admission.
///
/// The acquisition callback must use the authorized length as its bound.
#[derive(Debug, PartialEq, Eq)]
pub struct Authorization {
    payload: Payload,
    length: usize,
}

impl Authorization {
    /// Identity of the admitted operation.
    pub fn payload(&self) -> Payload {
        self.payload
    }

    /// Exact authorized body length on this target.
    pub fn length(&self) -> usize {
        self.length
    }
}

/// Immutable view of the exact body accepted by the verifier.
///
/// Private construction ties this view to a successful verification.
#[derive(Debug)]
pub struct VerifiedBody<'a> {
    payload: Payload,
    bytes: &'a [u8],
}

impl<'a> VerifiedBody<'a> {
    /// Identity passed to the successful verifier.
    pub fn payload(&self) -> Payload {
        self.payload
    }

    /// Exact bytes accepted by the verifier.
    pub fn bytes(&self) -> &'a [u8] {
        self.bytes
    }
}

/// Successful terminal accounting for one physical dispatch.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Receipt {
    /// Number of decoded bytes produced.
    pub decoded: usize,
    /// Number of current observations served.
    pub delivered: usize,
    /// Remaining tickets retired, including superseded generations.
    pub retired: usize,
}

/// Delivery failures.
///
/// Except for `InactiveDispatch`, a returned error terminates and settles
/// the dispatch. Callback panics are outside this return contract.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    /// Foreign, settled or otherwise inactive dispatch.
    InactiveDispatch,
    /// Trusted identity differs from the dispatch identity.
    IdentityMismatch,
    /// Encoded size exceeds the reserved input.
    InputLimit,
    /// Decoded ceiling exceeds the reserved output.
    OutputLimit,
    /// A required slice cannot be represented on this target.
    AddressLimit,
    /// Announced length differs from the trusted encoded size.
    AnnouncedLength,
    /// Existing output storage cannot cover the decoded ceiling.
    OutputStorage,
    /// Acquisition terminated without a body.
    Acquisition,
    /// Actual body length differs from the authorization.
    BodyLength,
    /// The external verifier rejected the acquired body.
    Verification,
    /// The decoder reported failure.
    Decode,
    /// The decoder reported a prefix beyond its destination.
    DecodedOverflow,
}

fn slice_length(bytes: u64) -> Result<usize, Error> {
    let length = usize::try_from(bytes).map_err(|_| Error::AddressLimit)?;
    if length > isize::MAX as usize {
        return Err(Error::AddressLimit);
    }
    Ok(length)
}

fn authorize(job: &Delivery<'_>) -> Result<(Authorization, usize), Error> {
    let trusted = job.trusted;
    let payload = job.dispatch.payload();
    let cost = job.dispatch.cost();
    if trusted.payload != payload {
        return Err(Error::IdentityMismatch);
    }
    if trusted.encoded > cost.input {
        return Err(Error::InputLimit);
    }
    if trusted.decoded_limit > cost.output {
        return Err(Error::OutputLimit);
    }
    if job.announced != trusted.encoded {
        return Err(Error::AnnouncedLength);
    }
    let length = slice_length(trusted.encoded)?;
    let limit = slice_length(trusted.decoded_limit)?;
    if job.output.len() < limit {
        return Err(Error::OutputStorage);
    }
    Ok((Authorization { payload, length }, limit))
}

/// Complete one live dispatch synchronously.
///
/// `acquire` receives authorization only after length and storage checks.
/// It returns sole ownership of an exact boxed slice or reports terminal
/// failure with `None`. No acquisition occurs without remaining tickets.
///
/// `verify` must establish the dispatch identity against the actual bytes.
/// `decode` receives a verified view and a cleared destination limited to
/// the trusted ceiling. It returns the written prefix length or `None`.
///
/// `current` returns the current generation for a slot or `None` if absent.
/// `receive` consumes the decoded prefix once per current surviving ticket.
/// Any retained copy or ownership transfer must be independently accounted
/// before the callback returns. Output remains caller-owned on every path.
///
/// Invoke only when rejection can terminate the underlying work immediately.
/// Outstanding external operations must retain their charge until completion
/// or acknowledged abandonment. Callbacks must return normally and respect
/// their declared scratch and allocation bounds.
///
/// Foreign or repeated attempts invoke no callbacks and change no accounting.
pub fn deliver<A, V, D, C, F>(
    job: Delivery<'_>,
    acquire: A,
    verify: V,
    decode: D,
    mut current: C,
    mut receive: F,
) -> Result<Receipt, Error>
where
    A: FnOnce(Authorization) -> Option<Box<[u8]>>,
    V: FnOnce(Payload, &[u8]) -> bool,
    D: FnOnce(VerifiedBody<'_>, &mut [u8]) -> Option<usize>,
    C: FnMut(u64) -> Option<u64>,
    F: FnMut(Observer, Payload, &[u8]),
{
    let observed = job.reservations.observers(job.dispatch).map_err(|_| Error::InactiveDispatch)?.next().is_some();

    // Keep all ordinary terminal outcomes inside the same lifetime.
    // The owned body is dropped before the single settlement point.
    let result = (|| -> Result<(usize, usize), Error> {
        let (permit, limit) = authorize(&job)?;
        if !observed {
            return Ok((0, 0));
        }

        let expected = permit.length();
        let body = acquire(permit).ok_or(Error::Acquisition)?;
        if body.len() != expected {
            return Err(Error::BodyLength);
        }

        let payload = job.dispatch.payload();
        if !verify(payload, &body) {
            return Err(Error::Verification);
        }
        let verified = VerifiedBody { payload, bytes: &body };
        let destination = &mut job.output[..limit];
        destination.fill(0);
        let written = decode(verified, destination).ok_or(Error::Decode)?;
        if written > limit {
            return Err(Error::DecodedOverflow);
        }

        let mut delivered = 0;
        let observers = job.reservations.observers(job.dispatch).map_err(|_| Error::InactiveDispatch)?;
        for observer in observers {
            if current(observer.slot) == Some(observer.generation) {
                receive(observer, payload, &destination[..written]);
                delivered += 1;
            }
        }
        Ok((written, delivered))
    })();

    let retired = job.reservations.settle(job.dispatch).map_err(|_| Error::InactiveDispatch)?;
    result.map(|(decoded, delivered)| Receipt { decoded, delivered, retired })
}

/// Settle a dispatch after confirmed external termination without a body.
///
/// Cancellation of an observer alone does not establish termination.
/// Returns the number of retired tickets or `Error::InactiveDispatch`.
pub fn abort(reservations: &mut Reservations, dispatch: &Dispatch) -> Result<usize, Error> {
    reservations.settle(dispatch).map_err(|_| Error::InactiveDispatch)
}

#[cfg(test)]
mod tests {
    use super::{Delivery, Error, Receipt, Trusted, abort, deliver};
    use crate::visual_reservations::{
        Admission, Cost, Dispatch, Error as LedgerError, Observer, Payload, PayloadKind, Request, Reservations, Ticket,
        Withdrawal,
    };
    use std::cell::Cell;

    fn request(slot: u64, generation: u64) -> Request {
        Request {
            payload: Payload { kind: PayloadKind::LightingPages, digest: [7; 32] },
            cost: Cost { input: 4, output: 6, scratch: 2 },
            observer: Observer { slot, generation },
        }
    }

    fn trusted() -> Trusted {
        Trusted { payload: request(1, 1).payload, encoded: 4, decoded_limit: 6 }
    }

    fn setup() -> (Reservations, Ticket, Dispatch) {
        let mut ledger = Reservations::new(12, 2, 4).unwrap();
        let (ticket, admission) = ledger.admit(request(1, 1)).unwrap();
        assert_eq!(admission, Admission::New);
        let work = ledger.dispatch(&ticket).unwrap();
        assert_eq!(ledger.accounting().outstanding, 12);
        (ledger, ticket, work)
    }

    fn job<'a>(reservations: &'a mut Reservations, dispatch: &'a Dispatch, output: &'a mut [u8]) -> Delivery<'a> {
        Delivery { reservations, dispatch, trusted: trusted(), announced: 4, output }
    }

    fn body() -> Box<[u8]> {
        Box::new([1, 2, 3, 4])
    }

    fn drained(ledger: &mut Reservations, work: &Dispatch) {
        let state = ledger.accounting();
        assert_eq!(state.outstanding, 0);
        assert_eq!(state.tickets, 0);
        assert_eq!(state.dispatched, 0);
        assert_eq!(state.reservations, 0);
        assert_eq!(state.peak, 12);
        assert!(ledger.observers(work).is_err());
        assert_eq!(abort(ledger, work), Err(Error::InactiveDispatch));
        assert_eq!(ledger.accounting(), state);
    }

    fn reject(metadata: Trusted, announced: u64, storage: usize, expected: Error) {
        let (mut ledger, _, work) = setup();
        let mut output = [9; 6];
        let transaction = Delivery {
            reservations: &mut ledger,
            dispatch: &work,
            trusted: metadata,
            announced,
            output: &mut output[..storage],
        };
        let result = deliver(
            transaction,
            |_| unreachable!(),
            |_, _| unreachable!(),
            |_, _| unreachable!(),
            |_| unreachable!(),
            |_, _, _| unreachable!(),
        );
        assert_eq!(result, Err(expected));
        assert_eq!(output, [9; 6]);
        drained(&mut ledger, &work);
    }

    #[test]
    fn exact_body_serves_only_the_surviving_observer() {
        let (mut ledger, first, work) = setup();
        let (second, admission) = ledger.admit(request(2, 8)).unwrap();
        assert_eq!(admission, Admission::SharedDispatched);
        assert_eq!(ledger.cancel(&first), Ok(Withdrawal::Shared));
        assert_eq!(ledger.accounting().outstanding, 12);

        let stage = Cell::new(0);
        let address = Cell::new(0_usize);
        let mut output = [99; 8];
        let receipt = deliver(
            job(&mut ledger, &work, &mut output),
            |permit| {
                assert_eq!(permit.payload(), work.payload());
                assert_eq!(permit.length(), 4);
                assert_eq!(stage.replace(1), 0);
                let owned = body();
                address.set(owned.as_ptr() as usize);
                Some(owned)
            },
            |identity, bytes| {
                assert_eq!(stage.replace(2), 1);
                assert_eq!(identity, work.payload());
                assert_eq!(bytes.as_ptr() as usize, address.get());
                bytes == [1, 2, 3, 4]
            },
            |verified, destination| {
                assert_eq!(stage.replace(3), 2);
                assert_eq!(verified.payload(), work.payload());
                assert_eq!(verified.bytes().as_ptr() as usize, address.get());
                assert_eq!(destination, [0; 6]);
                destination.copy_from_slice(&[1, 2, 3, 4, 5, 6]);
                Some(6)
            },
            |slot| (slot == 2).then_some(8),
            |observer, identity, bytes| {
                assert_eq!(stage.replace(4), 3);
                assert_eq!(observer, second.observer());
                assert_eq!(identity, work.payload());
                assert_eq!(bytes, [1, 2, 3, 4, 5, 6]);
            },
        );
        assert_eq!(receipt, Ok(Receipt { decoded: 6, delivered: 1, retired: 1 }));
        assert_eq!(stage.get(), 4);
        assert_eq!(output, [1, 2, 3, 4, 5, 6, 99, 99]);
        assert!(!ledger.is_live(&second, second.observer()));
        drained(&mut ledger, &work);
    }

    #[test]
    fn admission_checks_lengths_costs_and_identity_before_acquisition() {
        for announced in [3, 5, u64::MAX] {
            reject(trusted(), announced, 6, Error::AnnouncedLength);
        }
        reject(trusted(), 4, 5, Error::OutputStorage);

        let mut metadata = trusted();
        metadata.encoded = 5;
        reject(metadata, 5, 6, Error::InputLimit);
        metadata = trusted();
        metadata.decoded_limit = 7;
        reject(metadata, 4, 6, Error::OutputLimit);
        metadata = trusted();
        metadata.payload.digest = [8; 32];
        reject(metadata, 4, 6, Error::IdentityMismatch);
        metadata = trusted();
        metadata.payload.kind = PayloadKind::FoliageAtlas;
        reject(metadata, 4, 6, Error::IdentityMismatch);
    }

    #[test]
    fn actual_length_precedes_verification_and_decoding() {
        for length in [0, 3, 5] {
            let (mut ledger, _, work) = setup();
            let mut output = [5; 6];
            let result = deliver(
                job(&mut ledger, &work, &mut output),
                |_| Some(vec![1; length].into_boxed_slice()),
                |_, _| unreachable!(),
                |_, _| unreachable!(),
                |_| unreachable!(),
                |_, _, _| unreachable!(),
            );
            assert_eq!(result, Err(Error::BodyLength));
            assert_eq!(output, [5; 6]);
            drained(&mut ledger, &work);
        }
    }

    #[test]
    fn failed_acquisition_and_verification_never_decode() {
        for acquired in [false, true] {
            let (mut ledger, _, work) = setup();
            let checks = Cell::new(0);
            let decodes = Cell::new(0);
            let mut output = [3; 6];
            let result = deliver(
                job(&mut ledger, &work, &mut output),
                |_| acquired.then(body),
                |identity, bytes| {
                    checks.set(checks.get() + 1);
                    assert_eq!(identity, work.payload());
                    assert_eq!(bytes, [1, 2, 3, 4]);
                    false
                },
                |_, _| {
                    decodes.set(decodes.get() + 1);
                    Some(0)
                },
                |_| unreachable!(),
                |_, _, _| unreachable!(),
            );
            let expected = if acquired { Error::Verification } else { Error::Acquisition };
            assert_eq!(result, Err(expected));
            assert_eq!(checks.get(), usize::from(acquired));
            assert_eq!(decodes.get(), 0);
            assert_eq!(output, [3; 6]);
            drained(&mut ledger, &work);
        }
    }

    #[test]
    fn failed_or_oversized_decode_cannot_reach_recipients() {
        for written in [None, Some(7), Some(usize::MAX)] {
            let (mut ledger, _, work) = setup();
            let mut output = [9; 8];
            let result = deliver(
                job(&mut ledger, &work, &mut output),
                |_| Some(body()),
                |_, _| true,
                |_, destination| {
                    assert_eq!(destination.len(), 6);
                    destination.fill(1);
                    written
                },
                |_| unreachable!(),
                |_, _, _| unreachable!(),
            );
            let expected = if written.is_some() { Error::DecodedOverflow } else { Error::Decode };
            assert_eq!(result, Err(expected));
            assert_eq!(&output[6..], &[9, 9]);
            drained(&mut ledger, &work);
        }
    }

    #[test]
    fn withdrawn_and_superseded_observers_receive_nothing() {
        for withdraw in [false, true] {
            let (mut ledger, ticket, work) = setup();
            if withdraw {
                assert_eq!(ledger.cancel(&ticket), Ok(Withdrawal::AwaitingSettlement));
            }
            assert_eq!(ledger.accounting().outstanding, 12);
            let acquired = Cell::new(false);
            let mut output = [0; 6];
            let receipt = deliver(
                job(&mut ledger, &work, &mut output),
                |_| {
                    acquired.set(true);
                    Some(body())
                },
                |_, _| true,
                |_, _| Some(4),
                |_| Some(2),
                |_, _, _| unreachable!(),
            )
            .unwrap();
            assert_eq!(receipt.delivered, 0);
            assert_eq!(receipt.retired, usize::from(!withdraw));
            assert_eq!(acquired.get(), !withdraw);
            drained(&mut ledger, &work);
        }
    }

    fn inactive(ledger: &mut Reservations, work: &Dispatch) {
        let before = ledger.accounting();
        let mut output = [8; 6];
        let result = deliver(
            job(ledger, work, &mut output),
            |_| unreachable!(),
            |_, _| unreachable!(),
            |_, _| unreachable!(),
            |_| unreachable!(),
            |_, _, _| unreachable!(),
        );
        assert_eq!(result, Err(Error::InactiveDispatch));
        assert_eq!(ledger.accounting(), before);
        assert_eq!(output, [8; 6]);
    }

    #[test]
    fn foreign_and_repeated_completions_preserve_accounting() {
        let (mut a, _, first) = setup();
        let (mut b, ticket, second) = setup();
        for _ in 0..2 {
            inactive(&mut b, &first);
            assert!(b.is_live(&ticket, ticket.observer()));
        }
        assert_eq!(abort(&mut a, &first), Ok(1));
        inactive(&mut a, &first);
        assert_eq!(abort(&mut b, &second), Ok(1));
        drained(&mut a, &first);
        drained(&mut b, &second);
    }

    #[test]
    fn reused_slot_rejects_late_completion() {
        let (mut ledger, _, old) = setup();
        assert_eq!(abort(&mut ledger, &old), Ok(1));
        let (ticket, _) = ledger.admit(request(1, 2)).unwrap();
        let fresh = ledger.dispatch(&ticket).unwrap();
        inactive(&mut ledger, &old);
        assert!(ledger.is_live(&ticket, ticket.observer()));
        assert_eq!(abort(&mut ledger, &fresh), Ok(1));
        drained(&mut ledger, &fresh);
    }

    #[test]
    fn exact_charge_and_one_byte_short_use_real_reservations() {
        let mut short = Reservations::new(11, 1, 1).unwrap();
        assert_eq!(short.admit(request(1, 1)), Err(LedgerError::ByteLimit));
        assert_eq!(short.accounting().outstanding, 0);

        let (mut ledger, _, work) = setup();
        let mut output = [7; 6];
        let receipt = deliver(
            job(&mut ledger, &work, &mut output),
            |_| Some(body()),
            |_, bytes| bytes == [1, 2, 3, 4],
            |verified, destination| {
                destination[..4].copy_from_slice(verified.bytes());
                Some(4)
            },
            |_| Some(1),
            |_, _, bytes| assert_eq!(bytes, [1, 2, 3, 4]),
        )
        .unwrap();
        assert_eq!(receipt.delivered, 1);
        assert_eq!(output, [1, 2, 3, 4, 0, 0]);
        drained(&mut ledger, &work);
        inactive(&mut ledger, &work);
    }
}

#[cfg(test)]
mod independent_boundary {
    use super::*;
    use crate::visual_reservations::{
        Admission, Cost, Dispatch, Error as LedgerError, Observer, Payload, PayloadKind, Request, Reservations,
    };
    use std::cell::Cell;

    fn payload(n: u8) -> Payload {
        Payload { kind: PayloadKind::LightingPages, digest: [n; 32] }
    }

    // Total 12 bytes: 4 encoded, 6 decoded, 2 scratch.
    fn cost() -> Cost {
        Cost { input: 4, output: 6, scratch: 2 }
    }

    fn request(n: u8, slot: u64, generation: u64, cost: Cost) -> Request {
        Request { payload: payload(n), cost, observer: Observer { slot, generation } }
    }

    fn trusted(n: u8, encoded: u64, decoded_limit: u64) -> Trusted {
        Trusted { payload: payload(n), encoded, decoded_limit }
    }

    fn serve(l: &mut Reservations, d: &Dispatch, n: u8, generation: u64, seen: &Cell<usize>) -> Result<Receipt, Error> {
        let mut out = [0u8; 6];
        deliver(
            Delivery { reservations: l, dispatch: d, trusted: trusted(n, 4, 6), announced: 4, output: &mut out },
            |_| Some(vec![1u8, 2, 3, 4].into_boxed_slice()),
            |id, bytes| id == payload(n) && bytes == &[1u8, 2, 3, 4][..],
            |view, dest| {
                dest[..4].copy_from_slice(view.bytes());
                Some(4)
            },
            |_| Some(generation),
            |_, _, bytes| {
                assert_eq!(bytes, &[1u8, 2, 3, 4][..]);
                seen.set(seen.get() + 1);
            },
        )
    }

    // Desired: settling one dispatch retires only that job's tickets and
    // charge. Another job on the same ledger stays live and deliverable.
    #[test]
    fn settling_one_job_leaves_the_other_job_untouched() {
        let mut l = Reservations::new(24, 2, 4).unwrap();
        let (t1, _) = l.admit(request(1, 1, 1, cost())).unwrap();
        let (t2, _) = l.admit(request(2, 2, 1, cost())).unwrap();
        let d1 = l.dispatch(&t1).unwrap();
        let d2 = l.dispatch(&t2).unwrap();
        assert_eq!(l.accounting().outstanding, 24);
        let mut out = [5u8; 6];
        let failed = deliver(
            Delivery { reservations: &mut l, dispatch: &d1, trusted: trusted(1, 4, 6), announced: 4, output: &mut out },
            |_| Some(vec![1u8, 2, 3, 4].into_boxed_slice()),
            |_, _| false,
            |_, _| unreachable!(),
            |_| unreachable!(),
            |_, _, _| unreachable!(),
        );
        assert_eq!(failed, Err(Error::Verification));
        assert_eq!(out, [5; 6]);
        let a = l.accounting();
        assert_eq!((a.outstanding, a.tickets, a.reservations, a.dispatched), (12, 1, 1, 1));
        assert!(!l.is_live(&t1, t1.observer()) && l.is_live(&t2, t2.observer()));
        assert_eq!(l.observers(&d2).unwrap().collect::<Vec<_>>(), [t2.observer()]);
        assert_eq!(abort(&mut l, &d1), Err(Error::InactiveDispatch));
        assert_eq!(l.accounting(), a);
        let seen = Cell::new(0);
        let receipt = serve(&mut l, &d2, 2, 1, &seen);
        assert_eq!(receipt, Ok(Receipt { decoded: 4, delivered: 1, retired: 1 }));
        assert_eq!(seen.get(), 1);
        let end = l.accounting();
        assert_eq!((end.outstanding, end.tickets, end.reservations, end.dispatched, end.peak), (0, 0, 0, 0, 24));
    }

    // Desired: a zero-byte ceiling admits zero-cost work, and delivery of an
    // empty body through empty caller storage settles exactly once.
    #[test]
    fn zero_cost_work_delivers_an_empty_body_and_settles_once() {
        let zero = Cost { input: 0, output: 0, scratch: 0 };
        let mut l = Reservations::new(0, 1, 1).unwrap();
        let (t, _) = l.admit(request(3, 1, 1, zero)).unwrap();
        let d = l.dispatch(&t).unwrap();
        let seen = Cell::new(0);
        let mut out: [u8; 0] = [];
        let receipt = deliver(
            Delivery { reservations: &mut l, dispatch: &d, trusted: trusted(3, 0, 0), announced: 0, output: &mut out },
            |permit| {
                assert_eq!(permit.length(), 0);
                Some(Vec::<u8>::new().into_boxed_slice())
            },
            |_, bytes| bytes.is_empty(),
            |view, dest| {
                assert!(view.bytes().is_empty() && dest.is_empty());
                Some(0)
            },
            |_| Some(1),
            |_, _, bytes| {
                assert!(bytes.is_empty());
                seen.set(seen.get() + 1);
            },
        );
        assert_eq!(receipt, Ok(Receipt { decoded: 0, delivered: 1, retired: 1 }));
        assert_eq!(seen.get(), 1);
        let a = l.accounting();
        assert_eq!((a.outstanding, a.tickets, a.reservations, a.dispatched, a.peak), (0, 0, 0, 0, 0));
        assert_eq!(abort(&mut l, &d), Err(Error::InactiveDispatch));
        assert_eq!(l.accounting(), a);
    }

    // Desired, as documented: one delivery per surviving ticket, so identical
    // observer labels are served twice. A full ticket table is refused while
    // the job is live and is reusable after settlement.
    #[test]
    fn identical_labels_are_served_per_ticket_and_the_table_recycles() {
        let mut l = Reservations::new(12, 1, 2).unwrap();
        let (a, _) = l.admit(request(1, 5, 3, cost())).unwrap();
        let (b, state) = l.admit(request(1, 5, 3, cost())).unwrap();
        assert_eq!(state, Admission::SharedQueued);
        assert_eq!(l.admit(request(1, 6, 3, cost())).unwrap_err(), LedgerError::TicketLimit);
        let d = l.dispatch(&b).unwrap();
        let seen = Cell::new(0);
        let receipt = serve(&mut l, &d, 1, 3, &seen);
        assert_eq!(receipt, Ok(Receipt { decoded: 4, delivered: 2, retired: 2 }));
        assert_eq!(seen.get(), 2);
        assert!(!l.is_live(&a, a.observer()) && !l.is_live(&b, b.observer()));
        assert_eq!(l.accounting().tickets, 0);
        let (_, again) = l.admit(request(2, 5, 3, cost())).unwrap();
        assert_eq!(again, Admission::New);
        assert_eq!(l.accounting().outstanding, 12);
    }
}
