---
type: Algorithm
title: Verifying visual input before decoding
description: Bound decoding and deliver only to surviving observers.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/verified_delivery.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, streaming, memory]
sources:
  - id: reader
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram-stream/src/http.rs
    title: Transport reader
  - id: ledger
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/visual-reservations.md
    title: Visual preparation ledger
  - id: goal
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
    title: City streaming and publication requirements
generated: { by: "OpenAI/Codex", at: "2027-01-02T12:32:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [transport reader](../modules/osage-hologram-stream.md) can
check an exact length and a byte allowance before allocating a response.
Even when both checks pass, the bytes can have the wrong identity for a
reserved preparation. Verification needs independent evidence and a
bound on the decoded output. The guard described here exposes that
contract. Callers still have to supply the evidence and use it.

# Idea

Compose the existing physical reservation ledger with a synchronous guard that enforces admission, verification, bounded decoding, current-generation delivery and terminal settlement.

The intended gain is zero unauthorized acquisitions, premature decodes, stale deliveries and duplicate settlements.

# Method

`Delivery` groups the ledger, dispatch, trusted metadata, announced length and output storage. `deliver` takes this transaction and five callbacks, keeping its public interface within six arguments.

Validate dispatch authority through `Reservations::observers`. Compare the trusted identity and component bounds with the dispatch before issuing `Authorization`.

Acquire an owned boxed slice, check its actual length and verify its contents against the dispatch identity. Construct `VerifiedBody` privately from those same bytes.

Clear and restrict the decoder destination to the trusted ceiling. Check the reported prefix length. Enumerate surviving tickets and compare each generation immediately before handoff.

Release the body before settlement. `abort` handles confirmed external termination.

# Invariants

- Foreign and inactive attempts preserve accounting.
- Verification and decoding observe identical encoded storage.
- Decoder access through the destination respects the output ceiling.
- Each current surviving ticket receives at most one handoff.
- Every normally returning live transaction settles exactly once.
- Withdrawal alone retains outstanding physical charges.

# Cost

For E encoded bytes, D decoded capacity and T configured ticket slots, the guard adds zero heap allocations, zero persistent ledger entries and zero recipient-buffer bytes.

It temporarily owns one externally acquired E-byte slice and borrows D destination bytes. Fixed-size metadata, handles and iterators require O(1) additional storage. Exact stack layout depends on target and callback types.

At most three ticket scans cost O(T). Clearing costs O(D). Acquisition, verification, decoding and recipient processing add their respective costs. Existing input, output and scratch charges remain unchanged.

# Failure modes

Metadata authenticity, verifier correctness, actual allocation capacity, scratch use and generation accuracy remain external responsibilities. Decoder failure can modify the destination. Callback panic or nontermination requires external recovery.

Asynchronous work must retain its charge until actual termination. Recipients must complete consumption or establish separately accounted ownership before returning.

# Alternatives

The HTTP baseline provides transport success. The stronger physical-page baseline in `knowledge/algorithms/physical-page-reservations.md` and the `visual_reservations` sibling provide shared physical accounting and independent cancellation. This module reuses those mechanisms and adds the missing verification sequence.

# Oracle

Nine inline tests exercise real dispatches, exact and insufficient charges, malformed announcements and bodies, identity substitution, callback ordering, failed verification, decoded overflow, cancellation, generation replacement, foreign authority, repeated completion and slot reuse.

Expected outcomes include zero premature decoder calls, unchanged foreign accounting and complete terminal release. The tests exercise the API in isolation. Performance remains unmeasured.

Three independent boundary tests supplement the inline tests. Three shared handoff tests in the acknowledgement module pass bytes through all four modules. They cover next-frame visibility, cancellation and a mismatched submission. They simulate acquisition and completion and do not measure physical latency.

# Reuse

The module lives beside `visual_reservations`. A shared read adapter supplies trusted metadata, acquisition and verification. Preparation consumers supply bounded decoding and current-generation handoff.

Backend completion and publication remain separate producer responsibilities. Production integration and matched measurements remain outstanding.

Compare the reader[^reader] with the ledger[^ledger] under the Q05 requirements[^goal].

[^reader]: [Transport reader](https://github.com/smichea/osage/blob/main/crates/osage-hologram-stream/src/http.rs).
[^ledger]: [Visual preparation ledger](https://github.com/smichea/osage/blob/main/knowledge/algorithms/visual-reservations.md).
[^goal]: [City streaming and publication requirements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md).
