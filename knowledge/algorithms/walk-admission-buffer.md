---
type: Algorithm
title: Tracing a walking notice through the datagram buffer
description: Bracket packet construction for a first notice and a timed copy, including ordinary state eviction.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/walk_admission_buffer.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: From the outbox to packet construction
generated: { by: "OpenAI/Codex", at: "2026-12-14T11:11:17Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A writer can dispatch a copy by its deadline while old datagrams still wait for packet construction. A second send can also displace ordinary state[^replay].

# Idea

Compare three queues with identical service opportunities. Replay ordinary state alone, then with the initial notice, then with that notice and a copy. Measure the incremental cost of each insertion.

# Method

Use the [pending suffix](datagram-pending-suffix.md) at the first state offer after regional admission. Require a two-part publication before 17 ms and a following counter sample after 23 ms. End at the first empty observation, retaining the next counter for the final bracket.

Use the [finite replay](datagram-finite-replay.md) order of counter, free-space and offer observations. Enumerate packet construction counts at each reading and enqueue. Reject histories inconsistent with the original free space. Insert the first notice directly after the second part. Place the 20 ms copy at every possible division of the subsequent construction opportunities before the next counter.

Compare unconditional copying with a check for sufficient free space. In a third variant give notices construction priority, keep eviction in arrival order, and suppress the copy if the original still waits. Bound construction times by adjacent counter readings. With priority, a copy implies the first was constructed by 20 ms. If still pending, the first must use a later opportunity.

For the attachment comparison, use the [splitter measurement](../oracles/walk-admission-outbox.md) to enlarge only the second record. Preserve its identity when counting ordinary bytes lost or still pending. Use the original length for its service opportunity. Record the original, standalone and enlarged construction ranks under the same observations.

With `--append-log` and `--retirement`, sweep the maximum number of oldest pending records removed before the first offer. Apply earlier service first. Keep retired identities separate from evictions and exclude them from spared bytes. Report payload without the per-record charge. For each service model take the lowest retirement cost compatible with construction by 23 ms. A guarantee requires a single limit meeting the deadline across every history, including losses. The trace lacks component keys. Use the [splitter oracle](../oracles/walk-split-budget.md) to check coverage separately.

# Invariants

Retain distinct record identities even when costs agree. Use the same observed construction counts for all queues. Each opportunity can carry one record. In the byte-limited comparison also require that the candidate fit the original record's charge. An unused opportunity expires immediately.

# Cost

The reachable states depend on the counter gaps, buffer capacity and distinct evictions. Merge identical queues, construction ranks and loss sets after every observation. Split around the timer only once.

# Failure modes

Construction may change the subsequent service schedule in a real connection. A constructed record can still be lost. A trial may retain records at the original drain. Report these as pending. Wide timing brackets cannot prove a deadline was met.

# Alternatives

Attach admission evidence to an ordinary state or avoid adding any new record.

# Oracle

Run `python3 worlds/ville-paris/walk_admission_buffer.py` with the [dispatch capture](../oracles/walk-admission-dispatch.md) as its argument. Check the [outbox](../oracles/walk-admission-outbox.md) separately. Run `python3 worlds/ville-paris/test-door-dispatch.py` to verify synthetic eviction and timing boundaries.

For the [independent offer](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#independent-offer-at-admission), require no construction counter change across the admission gap. Reconstruct the accepted suffix immediately before the preceding offer and add that offer. Insert one notice at admission. Enumerate the service counts at the space reading and at enqueue, requiring the original available space through the first empty reading. Replay each compatible slot sequence in FIFO and with notice priority, optionally limiting each slot to its original size. Use all timed counter readings to bound the absolute construction rank. Report extra evictions separately from remaining ordinary bytes and changed slots.

For the [attachment comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#attaching-an-admission-notice-to-state), charge the extra payload once on the selected record with no new record overhead. For each compatible history check capacity at admission and compare the exact eviction sequence at each enqueue until construction. Any earlier divergence invalidates the unchanged-slot replay. The pending-record variant requires hypothetical access to a queued payload. For construction-time attachment keep the notice outside the queue and select the first fitting record in the actual service order of each history. Report disagreement explicitly and never replace a lost carrier after selection. A maximum datagram size does not establish spare capacity in the actual transmitted packet.

# Reuse

Require an inferred record charge, a verified pending suffix and accepted ordinary offers through the control drain. Retain every feasible outcome and distinguish additional evictions from spared records.

[^replay]: [From the outbox to packet construction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#from-the-outbox-to-packet-construction).
