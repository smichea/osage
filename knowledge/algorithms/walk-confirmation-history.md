---
type: Algorithm
title: Reusing a validated walker transfer history at confirmation
description: Test whether a saved home confirmation can use a previously checked prefix without parsing all transfers while holding the journal lock.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/handoff/tests/history.rs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#confirmation-cost-as-transfer-history-grows
    title: Confirmation cost as transfer history grows
generated: { by: "OpenAI/Codex", at: "2026-12-15T05:44:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A full [walker ownership](walker-handoff.md) query checks every past transfer. Doing this during [advisory dispatch](walk-advisory-dispatch.md) prolongs the transaction for every new confirmation.

# Idea

Validate the committed prefix once for a return home. Its last transfer predates the current capture. Every new confirmation on or after the return belongs to the home region while that same operation is active.

# Method

Read the journal under a short transaction. Release it and validate all receipts up to the captured byte count against the captured operation. Reject a change in file identity, length, modification time or change time across this scan.

Under the snapshot transaction, check that the home lease is still held. A dead process can leave its last mark intact until a peer advances. At scan time require a confirmed home image at or after the return and the original home membership generation. Validate the numbered queue and capture its final sequence as the inherited boundary. Reopening the journal for a new worker takes a fresh boundary from that image, so it may defer feedback even for steps submitted by the current player.

After a durable save, match the request, epoch, first target tick, session, controller generation, home membership, prefix length and file metadata again. Require the current home owner, a boundary before the return and the exact latest confirmed tick. Recheck the home lease and validate the checkpoint identity under the transaction before invoking a synchronous memory sink.

Retain the most recently checked checkpoint with the proof. Applied and admitted sequences must be monotone. Compare the remaining unexecuted suffix with the start of the new queue. Reject a changed checkpoint at the same tick, a changed controller or a different entity namespace. While the inherited prefix drains, keep the proof installed and skip the sink. The [private sample](walk-private-advisory.md) still requires pending commands and a current session.

The [worker replay](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#preparing-a-return-proof-in-the-background) sends a wakeup after the save lock is released. The worker holds a journal handle and the region name. It takes no regional membership lease. It snapshots the current operation with a single try-lock and sends either a proof or an error. A later successful save polls the result once without waiting. An absent, failed or mismatched proof drops that tick. Request another scan after unlock if needed.

Stop by closing both channels and clearing the installed proof. Join the worker separately, outside the transaction. An unread result and a result published after shutdown must both be unusable.

# Invariants

The experimental replacement request identifies the current transfer, both membership generations, the controller generation, the old and proposed sessions and the exact confirmed image. Prepare only on a committed return home with no sealed batch and both participants at the completed image tick. Recheck the request under the journal transaction while holding the local world exclusively. Compare the walker's actual tick, checkpoint and owner. Update the local owner only after a successful durable save and before releasing the transaction. This fixture assumes admission of the proposed player. It does not expose a live replacement command.

A session ID can return before the worker result is read. Check the captured controller generation even when the session and region epoch match. The [dispatch replay](walk-advisory-dispatch.md) represents each grant with the checked sum of the regional epoch and the number of controller replacements. Overflow suppresses the optional grant.

One outstanding request covers a queued wakeup, a scan or an unread result. No sample waits for preparation. Only the active return to the original home qualifies. An earlier proof cannot be carried across another round trip. A failed check loses the optional sample and leaves the completed save intact.

# Cost

Preparing a leg scans the committed bytes once outside the save lock. Reuse under the lock checks one file and compares the new checkpoint with one retained checkpoint regardless of receipt count. A valid queue contains at most 48 steps. Neither file access latency nor checkpoint size has a fixed time bound.

# Failure modes

The journal writer preserves its committed prefix. A new worker cannot detect a rollback of the entire journal that happened before its first read. The proof compares observed images and cannot establish every intervening tick. Unix metadata can reveal replacement or truncation but does not prove byte equality. Silent damage or changes invisible at the filesystem timestamp resolution could escape detection. A harmless interrupted append can invalidate reuse. A failed scan can be retried on the next save. Persistent faults can therefore repeat work. Stopping cannot interrupt a filesystem call already in progress. This experiment provides no historical lookup or live dispatch.

# Alternatives

A complete scan at dispatch detects malformed older records even if metadata is unchanged. Keep it as the reference for historical queries.

# Oracle

Synchronous test setup uses the bounded journal acquisition helper. The worker takes one nonblocking snapshot attempt. In `advisory_history_worker_skips_a_busy_snapshot` hold a competing transaction and require WouldBlock, then release it and check the returned session.

The [Chromium loopback trial](../oracles/walk-browser-loopback.md) drives the same Paris home helper from the browser sender. The helper exports the installed Paris schema bundle, world entry and checkpoint controller with its initial pose. The server routes real numbered Intent frames and uses the WebSocket writer for both the public pose and the optional private component. Compare all five checkpoints to the independent walker and require identical samples across regional links. The browser offers the next packet on each public pose before the private verdict is read. After tick 21 the same home saves a replacement and verifies that the old session has lost its grant before the permission leave reaches the browser.

The ignored Unix helper `live_gateway_home` runs under the [gateway trial](walk-advisory-dispatch.md#oracle). Prepare the proof before executing the first four commands of the returned leg. Dispatch at tick 17 after two commands execute and the peer finishes. Inside the eligible callback verify transaction exclusion and bind the saved journal to the published Paris pose and optional encoded queue. Check that the public component matches the confirmed checkpoint and omits the private cursor. In the early schedule the home saves tick 18 before printing the grant and digest. The remaining schedules use the pipe to place the event before or after verdict consumption. For consecutive approvals the same process reuses its proof at ticks 18 and 19. It drops the simulated busy transaction before advancing and reuses an already saved tick 18 without replay. Each confirmation advances the applied sequence by two. The recovery schedules repeat the pending pair at tick 20 so the queue drains, then submit commands 9 through 12 at tick 21. Only the empty queue lacks a private sample.

On Unix, run the regression tests and the isolated measurement separately with a scratch directory on the filesystem of interest in `TMPDIR`[^replay].

```sh
cargo test --offline -p osage-world-paris --lib advisory_history
cargo test --offline -p osage-world-paris --lib advisory_history_cost -- --ignored --nocapture --test-threads=1
```

The Unix regression filter includes `advisory_history_failed_replacement_save_preserves_owner_and_retry` and `advisory_history_restart_after_replacement_save`. Obstruct the temporary file path in a disposable journal and check the local owner, journal, receipts and retry. In a separate process, exit with status 73 after the durable save and before the owner update. Reopen both regions in each order and run startup and the next tick. Require an ended operation at tick 17, identical checkpoint bytes, an empty sealed batch slot and no actor at tick 18. Check both separate and folded confirmations. This tests process loss after directory synchronization. It does not simulate loss of power during a filesystem write.

For a mixed-version check, set `OSAGE_PREVIOUS_PARIS_SERVER` to an absolute path to a local Paris server built before the counter was introduced. Run `cargo test --offline -p osage-world-paris --lib advisory_history_previous_binary -- --ignored --nocapture`. The tests use disposable journals and issue one transfer request per case. Check that the old executable can still request an ordinary transfer. Its save removes the reader claims. Require the replacement to wait and the two regions to finish the transfer and renew their own claims. Require the previous writer to demonstrate counter loss in the additive-field control and reject [replacement formats](walker-handoff.md#invariants) before changing either file.

In both acknowledgement modes, prepare at tick 16 and seal steps 1 through 4 at 17. Refuse replacement until confirmation and mirror acknowledgement. Recheck the old request and allow a fresh one. Compare the full image after a conflicting retry of steps 3 and 4 followed by steps 5 and 6. Also exercise a changed local tick, new regional owner, restarted peer and a return to the same session.

Reopen the journal with six pending steps. Verify that a delayed result cannot pass a home restart or session replacement. Exercise a lower tick, a changed image at the same tick, a lower applied count, a shortened queue and a changed pending command. Hold a result across the session sequence 5, 10, 5 within epoch 3. Require a new scan before the sink accepts tick 23. Verify generation 7 after two more transfers. Check replacement, missing and truncated files, a damaged checkpoint and an obsolete leg. The worker tests hold a result across 64 saves and a new return, force a busy snapshot and stop with both an in-flight and an unread result. Require both paths to produce identical grants on every successful confirmation.

The [home movement replay](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#home-movement-during-proof-preparation) runs under the same regression filter. Compare saved checkpoint bytes with and without the worker for both separate and folded mirror acknowledgements. Compare each decoded image with a separate uninterrupted walker. Check for 32 applied strides after 16 ticks and a successful proof only on the last eight ticks with the worker. Overlapping packets leave two pending inputs except on every fourth tick. Only six of the eight successful proofs produce a [private sample](walk-private-advisory.md). A second trip retains the same admitted actor and session, then resumes at input 33. The [browser replay](../oracles/walk-private-feedback.md) checks the original and returning samples against the coordinator decisions.

# Reuse

Only consider reuse where committed history is immutable and the consumer needs the latest confirmation. Preserve the full query for arbitrary ticks.

[^replay]: [Transfer history replay](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#confirmation-cost-as-transfer-history-grows).
