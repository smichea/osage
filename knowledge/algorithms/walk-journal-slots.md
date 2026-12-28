---
type: Algorithm
title: Replaying walker saves across two fixed files
description: Compare two independently synchronized generations against atomic replacement on the same recorded input batches and movement checkpoints.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/handoff/tests/slots.rs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, storage]
sources:
  - id: timing
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#journal-save-stages
    title: Journal save stages
generated: { by: "OpenAI/Codex", at: "2026-12-15T11:33:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Each [walker handoff](walker-handoff.md) input batch and completed checkpoint needs its own durable boundary. Replacing the journal twice per tick requires two file syncs and two parent directory syncs.[^timing]

# Idea

In a single-writer storage experiment, prepare two files and synchronize the directory once. Alternate generations so the previous complete record survives a partial overwrite.

# Method

Generate records with the existing movement replay after a return home. Store each as JSON in an 8192-byte frame. A little-endian 64-bit generation and 32-bit end offset precede the payload. Zero padding fills the space before the final 32-byte SHA-256 digest of all preceding bytes. Write at offset zero and synchronize that file. Reopen both paths, validate length, digest, generation parity and payload bounds, then deserialize the highest complete generation.

A concurrent reader takes a shared transaction lock before selecting the frame. It keeps the selected file open through acknowledgement and delivers the generation and bytes while still holding the lock. By default it synchronizes that same descriptor before delivery. A dead writer releases its exclusive lock even if its sync never ran. A successful recovery sync can make a fully written generation durable in that case. The reader reports the actual recovered generation, which can still be the prior one after an incomplete write.

The [receipt variant](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#ephemeral-writer-receipt) sends one nonblocking Unix datagram under the exclusive guard after a successful writer sync. It carries device and inode numbers for both the transaction lock and the synchronized slot, the generation, a supervisor-assigned writer term and the frame digest. Under the shared guard the reader attempts up to four nonblocking receives, enough for two ticks of batch and checkpoint saves. It stops at the first exact match or receive error. Malformed and stale datagrams each consume one attempt. Only an exact match permits skipping the second sync.

# Invariants

Generation one starts in the odd file. The writer advances once per successful save. Both input and result records must round-trip byte for byte. The [writer replacement test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#writer-lifetime) retains the socket across writers. A supervisor advances the term under an exclusive transaction guard after the previous writer exits. The first read must successfully sync the selected file under a shared guard before enabling receipt checks. A failed sync leaves recovery pending. A term never wraps.

Receipt delivery is optional. A missing, consumed, malformed or stale receipt takes the normal recovery path. The live journal and its readers remain unchanged.

The [movement recovery fixture](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#movement-from-a-sealed-batch) keeps the coordinator at the last confirmed tick. Recover only the immediately following batch. Under the writer lock, require the same owner, epoch, applied input count and canonical record after adding the proposed batch and advancing the start mark. Synchronize its open descriptor before saving the imported record. If the [import already completed](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#retry-after-durable-import), require the start mark and every canonical byte to match the pending journal. Leave that journal intact and resume its existing batch. A conflicting batch cannot replace pending commands. The existing replay installs the base image, applies the numbered inputs and saves the result. A successful confirmation makes the old batch ineligible even if the latest slot later disappears.

If the [writer exits after confirmation](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#publication-after-confirmation), a surviving caller retains the imported generation and digest. With the peer already settled, the only permitted changes are the confirmed image, cleared batch and reason, and completed home mark. Check the entire transition under the journal transaction. Publish the exact coordinator record only if the matching import is still latest. Synchronize an identical publication on retry and refuse conflicting or newer frames. This path requires no movement simulation.

# Cost

Two fixed files occupy 16 KiB per fixture. Each generation hashes and writes 8 KiB. Recovery reads both files. The write-only timing includes serialization and synchronization. A second timing adds both lock acquisitions, readback, JSON validation and a reader sync for every generation. Both timings exclude setup and movement. Subtract frame validation from file loading so the seven measured stages account for the full handoff exactly once. The reader keeps the selected descriptor open through sync. The fixture explicitly unlocks after successful delivery to avoid relying on the final close of a descriptor briefly inherited by a parallel child process.

# Failure modes

A partial new frame normally fails its digest. An unchanged suffix can leave the entire intended frame intact. Recovery can see a complete unacknowledged write. The digest cannot authenticate the writer or detect rollback of both files. A read or sync error prevents acknowledgement. Writer exclusion depends on every participant using the same transaction lock. The test assumes stable file names, unique generations within a writer lifetime and trusted local endpoints. A receipt is ephemeral and cannot authorize a different writer lifetime. The experiment assumes a surviving supervisor that knows when to replace the writer. It does not authenticate a production sender or support reuse of a channel across journal recreation. Migration, generation wrap and physical power loss remain outside its scope.

# Alternatives

The live atomic replacement supports variable record sizes and gives readers a single complete file at a stable path.

# Oracle

Run `cargo test -p osage-world-paris --lib handoff::tests::slots -- --include-ignored --test-threads=1 --nocapture` with TMPDIR on the measured filesystem. Check interrupted prefixes and a corrupted payload during initialization and reuse, then compare every saved generation with the atomic control.

For [optimized costs](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#optimized-slot-acknowledgement), use the paired test driver with a fresh output directory. It checks the binary digest across three runs and reconciles each set of stage totals.

For [delayed readers](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#bounded-receipt-backlog), skip reads to place the newest frame at the scan boundary and one position beyond it. Saturate the datagram queue with old receipts and require recovery sync after the next send fails. Check the count drained on each pass and restore the fast path only for an exact match.

For [checkpoint polling](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#checkpoint-polling), replay the same ordered records with two durable saves per tick and at most one read. Rotate the order of replacement, receipts for both saves and receipts for checkpoints alone. The driver rebuilds the queue by generation and checks each fallback against the four-message limit. A missed poll affects storage readback only.

For both a batch and a checkpoint, pause a child writer before the digest, after writing the entire frame and after synchronization. Verify exclusion at each pause and kill the writer. Exercise normal release after synchronization. Interrupt or release a writer after it sends the receipt. Confirm that the reader cannot consume it early. Once consumed, inject a reader sync failure before retrying. On paths without a receipt, inject the same failure immediately after writer release. Require the exact generation, payload and file identity, exclusive lock rejection during sync and delivery, and successful writer lock acquisition afterward.

For movement recovery, compare a fresh world against an uninterrupted movement reference at the interrupted tick and the next tick. Check that retrying either a completed checkpoint or a resurfacing batch cannot change the confirmed journal or live actor. Kill an importer after its durable save and before releasing the guard. Reject an opposite-direction batch at the same tick, then require the original batch to pass without a save callback or inode change. This assumes the original coordinator and session remain available.

Kill the confirming process inside its post-save callback. Check the independent walker image and exact published frame, then verify idempotence, unchanged journal bytes and inode, and preservation of both conflicting and newer generations.

# Reuse

Use this test for estimating storage costs before selecting a durable format. A deployment would need explicit journal binding, ownership and recovery rules.

[^timing]: [Journal save stages](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#journal-save-stages) separates the two sync calls in each replacement.
