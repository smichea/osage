---
type: Attested Computation
title: Timing a reserved walking admission
description: Compare recorded state offers with timer wake and local dispatch, and encode one hypothetical cumulative update.
status: draft
tags: [oracle, walking, replication, timing]
runtime: shell
parameters:
  - { name: probe, type: string, required: true }
  - { name: folders, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-dispatch.py
  receipt: [trace, next_us, gateway, drain, encoded_bytes, original_bytes, copy_bytes, trials, anchored, summary]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/walk_admission_timer.rs
generated: { by: "OpenAI/Codex", at: "2026-12-14T04:07:18Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Build the local probe with `cargo build --offline -p osage-paris-server --example walk_admission_timer`. Pass `target/debug/examples/walk_admission_timer` and the individual S5 WebTransport visit directories to `python3 worlds/ville-paris/check-door-dispatch.py`. Check the envelope with `cargo test --offline -p osage-paris-server --example walk_admission_timer` and the boundaries with `python3 worlds/ville-paris/test-door-dispatch.py`.

Validate capture digests and actor identity. Find the first moving step after restoration, reconstruct its FIFO admission, and retain each extension through the end of the drain. Check the historical state offer times for that session against the [reserved repeat](../algorithms/walk-admission-reserve.md) window. Offers cannot establish packet delivery. For the [outbox replay](walk-admission-outbox.md), group state parts by tick and retain each preparation timestamp, original offer offset and ordered part lengths for the first 100 ms.

When the suffix is identifiable and the two state parts bracket the timer with the next offer, retain the [finite buffer replay](../algorithms/walk-admission-buffer.md) inputs through the first empty observation. A missing bracket leaves that comparison unavailable.

The Rust probe encodes a private candidate component inside the [server state splitter](walk-split-budget.md). Count the original envelopes and one copy separately. The one-byte type identifier is a size assumption. No type is registered. No transport header or retransmission is charged.

Use two Tokio workers. Record the timer wake and the instant a local receiver obtains the encoded buffer. Compare a free receiver and two simulated busy periods. Separately replay the measured age of the admission at the first state offer, then time a deadline relative to admission or to that offer. Each measurement starts with the bytes available. It excludes transport service, clock conversion and actual regional handoff.

Count dispatches from 17 through 23 ms inclusive, excluding any dispatch at or after the next extension. Intersect this condition with dispatch strictly after each outage endpoint. These counts measure a timing opportunity. They do not prove displayed accuracy. Timing varies with host load. Retain the nanosecond samples for each run.

Retain the first moving step timestamp and tick in the restart context for the [movement stages](walk-datagram-clock.md). The first logged gateway prefix reaching this sequence can precede the packet that admitted it.

Retain the first gateway endpoint reaching the movement sequence. The [browser write comparison](walk-datagram-clock.md) uses it to bound possible repeats without choosing an individual datagram.
