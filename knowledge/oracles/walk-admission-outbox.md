---
type: Attested Computation
title: Replaying a walking admission timer at the gateway outbox
description: Compare paired ordinary state bytes and queue delays with one optional timed copy.
status: draft
tags: [oracle, walking, replication, timing]
runtime: shell
parameters:
  - { name: OSAGE_ADMISSION_CAPTURE, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/outbox/admission.rs
  receipt: [trace, scoped, busy_ms, service_ms, delay_ns, missing_ticks, missing_bytes, displaced_ticks, displaced_bytes, copy_ns, reason]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/summarize-door-outbox.py
generated: { by: "OpenAI/Codex", at: "2026-12-13T23:56:13Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use the [dispatch capture](walk-admission-dispatch.md) as input. Set `OSAGE_ADMISSION_CAPTURE` to its absolute path. Run `cargo test --offline -p osage-server --lib outbox::admission -- --include-ignored --nocapture --test-threads=1`. Retain the output, then pass the capture and output paths to `python3 worlds/ville-paris/summarize-door-outbox.py`.

Read each session's state offers during the first 100 ms after regional admission. Rebuild ordinary states with the recorded tick, preparation timestamp and encoded part lengths. Use one stable synthetic entity per part. Verify sizes with the server splitter at 1,383 bytes. Original component contents and the per-entity coalescing pattern are unknown.

Append the first notice to the first ordinary state of the same tick and require the preparation clock to follow admission. The server splitter must preserve two parts and the exact first buffer. Decode the second part, remove the appended component and compare every remaining field. Pass the test log with `--append-log` to the [finite buffer replay](../algorithms/walk-admission-buffer.md) to supply the measured length change for each visit.

Feed two real local outboxes at the same recorded offsets. Both receive the initial hypothetical notice after the first ordinary batch. Only the candidate writer can repeat its buffer. Arm a deadline 20 ms after admission. Process ready queue messages first. A newer tail, different restart, goodbye or closed channel cancels the outstanding copy. Discard a copy past 23 ms. Keep it outside the ordinary queue so it cannot overwrite a newer component.

Repeat five times on each public and scoped queue. Delay initial reading by 0, 24 or 55 ms. In separate trials with immediate reading, keep the writer occupied for 10, 30 or 60 ms after dispatching the copy. These waits model service time. No socket is opened.

Check delivered ordinary buffers byte for byte. Compute elapsed time from each enqueue attempt through encoding. Pair only ticks delivered on both sides. Report nearest-rank p95 of candidate minus control delays separately from the two individual percentiles. Count displaced bytes from ticks delivered only in the control. Validate tick sets and recompute missing bytes against the original part lengths. The scoped queue can already coalesce old ticks without a copy.
