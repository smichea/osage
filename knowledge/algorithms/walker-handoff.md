---
type: Algorithm
title: Transferring a fixed walker at a shared region tick
description: Two Paris regions stage a walker checkpoint, commit a tick boundary and continue its numbered inputs on the original public session.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/handoff/mod.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, region, replication, walking]
sources:
  - id: q16
    title: Two regions with a single writer per object
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:25:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A live walker's pose alone cannot tell the next region which inputs the first region already admitted.[^q16] Reusing its numeric session ID on the destination could give another player control over the walker.

# Idea

Capture accepted input, identity and motion at a completed simulation tick. Commit only after a live destination acknowledges the last source-owned tick. Leave the socket and its control grant in their original region.

# Method

Both regions execute against an operator-released tick. A captures at the end of N, continues through N+1 and supplies a final checkpoint. The checkpoint includes the actor ID, manifest and ledger namespace, semantic components, transform, velocity, applied input and ordered pending strides. B validates the image and acknowledges its readiness. The coordinator commits the first target tick at the verified boundary. For each subsequent tick, A supplies the accepted numbered inputs and B runs the Paris movement systems. The returned pose is published through the original session. A return transfer uses the same procedure with the simulator and destination exchanged. The home gateway still seals inputs, retains the same control grant and can become the simulator again. Each new decision checks the current ownership epoch. A stale operation with an exact historical key returns its original receipt. To identify the simulator at an earlier completed tick, bound the query by the initial capture and latest durable actor checkpoint, then select the ownership interval from the committed decisions. A region's progress marker can advance while the walker is absent.

A non-home region can put its admitted imported walker in a single-actor worker. Each local world update releases one more numbered tick to the worker. The worker follows the same journal decisions, input batches, two movement substeps and durable confirmation used to recover an interrupted tick. The public ECS can admit and move other actors while the worker waits. It publishes the traveller only when the worker supplies an exact image for that world tick. The owner must commit a simulated pose before publication. A mirror can expose that verified pose before persisting its own acknowledgement. Near live time the main world can wait 100 ms. Consecutive updates proceed without that wait when the worker remains on the same timed-out observation or falls behind by more than three ticks. After a committed return home, the non-simulating peer can validate the next confirmed image and record its regional start and finish in the same durable transaction. The preceding equal marks and the exact next tick are checked under the lock. Each input lot and completed simulation still has its own durable record at home. Owner confirmation reuses the original home identity carried through every transfer. An ordinary home wait resolves the peer from each fresh journal image. The writer still checks ownership, batch tick and epoch under lock. [Peer implementation](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/handoff/runtime/peer.rs)

For a backlogged settled mirror, both regions can opt into `--visit-walker-fold-confirmations`. Home can include the peer's exact previous acknowledgement in its own successor save. The peer falls back to a standalone save after a 33 ms rendezvous. At a depth of 64 ticks the two enabled SDK runs each saved 129 full records instead of 192, including 63 shared acknowledgements and 63 directory-only syncs on B. The crossed wall times and stalled-home cost keep this disabled by default. [Replay, fault points and measurements](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#sharing-a-durable-confirmation-under-backlog)

# Invariants

Only the last coordinator clone releases the [regional lease](../modules/paris-journal-locks.md) on normal shutdown. A successful probe means the region is absent even if its previous acknowledgement is still readable. A contended probe can check the acknowledgement without releasing the peer's lock.

Each compatible region sets `replacement_reader` to its membership generation at open and on its own durable saves. Before the first controller replacement, check the live membership locks under the save transaction. The home membership must match the original home. Both transfer endpoints must be present. Each live region sharing the journal must advertise the current generation, including any additional reader. Missing or stale support defers replacement without saving the new binding. Ordinary transfers still use the existing acknowledgement protocol.

A sealed batch stays with the controller that submitted it. Reject a different session while the batch is pending or the operation has ended. The [replacement trial](walk-confirmation-history.md) waits for both participants to finish the same tick before changing the binding.

The operation retains a controller generation independently of the region epoch and membership generation. Initial binding and a retry of the same session keep the counter unchanged. Changing an existing session increments the counter in the transaction that records the binding. Carry it across subsequent transfer requests. Zero is omitted in the original formats. The first replacement writes format 4 for walking alone or 5 when bound to a moving door. Both require a nonzero controller generation and a home session. On read, validate these fields and the door binding before restoring the ordinary in-memory walking or moving-door context. The same encoding applies on each subsequent save. Live handoff still ends on loss of the original session. The [confirmation fixture](walk-confirmation-history.md) exercises explicit replacement under the journal lock.

There is one simulator for the transferred walker. Replicated identity and input ordering survive the handoff. The imported entity receives no local session ownership. A separate player in B keeps their session, even if the two gateways assigned the same numeric session ID.

# Cost

One optional generation number per regional mark. Only the first replacement probes all recorded memberships for reader compatibility.

The two processes synchronize a shared journal and exchange data on each active transferred tick. A compact receipt for each completed leg is appended to the adjacent decision log when a new leg starts. Routine updates serialize only the current leg. Historical lookups scan the committed prefix. Each fixed tick includes two Paris movement substeps. Holding the clock holds simulation while the gateways can receive messages.

# Failure modes

A failed replacement save before rename leaves the original controller in the local world and the original binding on disk. A process exit after the durable save can leave a new session in the journal even though the old session was still installed locally. On restart, the lost home membership ends the operation. Neither the old nor the replacement session inherits a live actor from that checkpoint. The [replacement recovery trial](walk-confirmation-history.md#oracle) compares saved inputs and checks the next simulation tick.

An older writer can erase the optional reader fields on a normal save. Each compatible region can restore only its own field. A writer that understands only formats 1–3 cannot participate after replacement. It will reject the journal at the format field. The reader also rejects a positive generation under those formats. The format guard cannot detect a rollback of the complete file or a rewrite that deliberately changes both format and generation.

An incomplete or stale destination acknowledgement prevents a commit. A missing input queue can preserve the pose at the cut yet diverge on the very next tick. Source and destination require matching scene and allocator identities. When a live peer is paused or the decision is outstanding, both regions can wait at the boundary with their gateways open. On restart the destination checks for a sealed, unfinished tick and replays it before announcing readiness. Loss of the home process closes the original socket and the destination retires the walker. The fixture assumes one trusted storage authority.

# Alternatives

A single process can exercise checkpoint decoding and queue resumption using a manually stepped ECS. Crossing a boundary with contacts between moving actors also requires neighbouring history and an identified owner for the contact solve.

# Oracle

The Unix `advisory_history_mirror_survives_home_exit` test imports the confirmed walker into a second process before the home process exits. Run the mirror inline and on its independent worker. At the next update, require withdrawal whether the home is absent, registered under another membership generation or fully restarted.

On Unix, run the [previous writer check](walk-confirmation-history.md#oracle) with a pre-change server executable. Verify the journal and archived receipts byte for byte after a rejected request.

The [confirmation replay](walk-confirmation-history.md#oracle) exercises ordinary and folded home saves through the recovery movement path. Both can run a synchronous observer after a successful durable save and before releasing the transaction. The live folded path can sample the save time here for diagnostics. It logs the sample after releasing the transaction.

Two live regions and a single-region SDK control compare poses and acknowledgements through the transition. The destination already hosts a locally controlled walker. [Repeated physical crossings](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_round_trips.rs) compare each input and pose while the same actor changes sides. A second [SDK test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_return_crash.rs) kills the non-home region before and after the return decision. On Linux, the one-way trial suspends the destination after the first input batch reaches the source journal. [SDK trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_handoff.rs)

The operator can append `--try` to `walker-transfer-status JOURNAL` and `walker-owner-at JOURNAL ACTOR TICK`. If another process holds the transaction lock, the command returns `{"transaction":"busy"}` without reading or certifying any journal state. If it acquires the lock, it performs the same consistent query as the ordinary command, including its errors for an absent actor or an unconfirmed tick. This bounds waiting for transaction ownership. Filesystem access and ordinary process scheduling still take time. The [stopped-holder oracle](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/stopped-walker-lock.md) verifies the PID, inode, waiting processes and both CLI modes. Across two local runs the pair of nonblocking CLI processes returned in 5.6–5.8 ms and 18.4–18.6 ms respectively, including process startup. B still waited for the stopped writer before executing the next walker tick.

An [independent-service trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/independent-walker-service.md) compares two versions on the same stopped-owner handoff. While B waits for the walker transaction, its already admitted visitors can commit and retry an independently routed door mutation and obtain the original durable receipt. The replicated door catches up when B finishes its tick. The oracle compares every recovered traveller and resident pose with separate single-region references and retains the frozen walker checkpoint.

An additional SDK trial enables the independent peer and repeats three crossings. The home socket and its single-region reference must agree on each pose and input, including when B takes authority again. A 60-tick window includes a 35 ms journal delay and compares each publicly received pose and membership with a single-region control, with either member as owner. The three processes read one shared clock. Each release is at least one 30 Hz interval after the last and waits for all three SDK readers to finish the previous tick. This bounds outstanding work during the healthy membership check. In a separate overload experiment six copies shared one CPU. Three observed a real removal after the 100 ms publication budget expired even with one release in flight. The public peer removed the unconfirmed image. The subsequent SIGSTOP control also requires removal while the home is unavailable and checks the resumed inputs against the reference. Closing the home socket retires the remote walker and the resident continues moving. [Crossing oracle](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_round_trips.rs)

On Grenelle, a resident and a newly admitted visitor on B both received confirmed movement while A held the transferred walker’s transaction under SIGSTOP. The observer on B recovered the walker after release. Its settled position matched the durable checkpoint and a single-region replay. All 240 healthy ticks inspected across WebSocket and WebTransport had exact checkpoints. The repaired observer saw one return per transport at the end of the outage. [Browser projection and movement trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/browser-unrelated-progress.md)

The [mirror crash oracle](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_mirror_observation_crash.rs) kills a region after its real SDK client receives a pose and before its writer persists that tick. The home retains the checkpoint. The replacement peer generation confirms the next tick at a frozen clock and both public views agree with the standalone control after an overlapping input retry.

The [matched browser comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#browser-confirmation-comparison-at-a-fixed-checkpoint) aligns the traveller at one confirmed neutral command and the same durable tick before suspension. Validate each independent ledger namespace before comparing the remaining checkpoint bytes. Count the home writes and each mirror confirmation across the released backlog, then report absence in the observer’s membership timeline separately from the interval after resuming the owner. A diagnostic pause in ticket delivery affects the latter and must be reported.

For the [continuous 30 Hz variant](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#continuous-30-hz-recovery), stage the ticket beside the live clock. Bracket the atomic rename in its own 1/30 s slot from SIGCONT through the final observer window. Check both the external ticket read by B and the local tick submitted to the peer. The mirror can expose an exact pose before it finishes confirming that tick. Report the first exact public image and the first tick with both lags zero separately.

Enable `osage_walker_recovery=debug` to [time the settled mirror](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#accounting-for-mirror-recovery-time). Measure the decision, home image wait and read, installation through observation, and durable confirmation as consecutive intervals on one worker. A standalone mirror save belongs inside confirmation. A folded confirmation may wait for the next home image, shortening the following read. Compare whole ticks and report the two boundary ticks outside the measurement.

For a same-host comparison, pass `--fold-timing` to the reentry checker. Join each durable home save for tick T+1 to the receipt for T. The mirror can see the renamed file before the writer finishes its directory sync. Measure through successful guard acquisition and the mirror’s own directory sync, including the exclusive recheck after polling expires. Only diagnostic joins use the host wall clock. The deadline and enclosing worker timer remain monotonic.

Use [successor timing](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#time-through-the-home-successor) to split the post-lease wait across both transactions, activation, the world schedule and receipt checks. Intersect each interval with the mirror wait because the home can start the next batch before the mirror writes its offer.

Enable `osage_walker_io=debug` alongside the mirror phase trace and run [save accounting](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#journal-save-stages) with `--save-cost`. The journal observer samples creation, JSON encoding through flush, file sync, rename and directory sync on the writer's monotonic clock. The writer emits the measurements after dropping the transaction. Count both whole home saves on each interior tick and each independent peer save separately. These durations overlap the mirror wait.

For a [fixed backlog comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#fixed-backlog-comparison), add `--fixed-backlog` to a matched comparison with mirror phase traces. Measure from the first completion after the pause through the common release tick. Validate each completion interval against the worker phases. Report additional ticks waiting at the end separately from browser return latency. Follow the worker and regional lag samples through the first SDK snapshot. Compare the first positive projection budget, first visible image and first completed tick with zero lag. Observation can precede confirmation.

For [gap closure](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#closing-the-remaining-gap), stop at the worker completion sampled by the last zero-budget projection. Compare the net rate to the first halving with the rate after reaching ten outstanding ticks. Keep the end of a full 60 s timeout as a censored observation. Use `--successor-cost` with `--fixed-backlog` and `--compare` for folded successor phases. Count independent saves after an offer separately from saves without an offer. The former require the full 33 ms polling budget and a recheck under the writer lock.

The [receipt deadline comparison](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#mirror-receipt-deadline) substitutes a logical retry clock to check an exact race, then alternates real 33 and 50 ms polling budgets in tests. Delay the home before and inside the writer transaction. With the home asleep, require independent progress. Under the exclusive recheck, a home commit after the last poll must prevent a redundant write. The live mirror still polls for 33 ms. Lock acquisition and synchronization can take additional time.

The [joint completion replay](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#joint-completion-over-successive-ticks) measures the later of A's successor and B's confirmation on one monotonic clock. Carry the same walker and two pending commands across twelve ticks. Validate each image against independent movement and require both marks before proceeding. Delay the input batch before or inside its writer transaction and include an inactive home. A lock on the batch can still leave time for B to commit independently before the successor save.

The [browser outage trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-handoff.md#browser-outage-during-handoff) transfers a stationary actor while the gateway connection is impaired. Check the original session against the first imported checkpoint, then distinguish movement on the destination from retirement and fresh admission at home.

The queued browser trial holds both regions while the browser sends its approach. At capture the source has applied two steps. The source finishes two more at the boundary. The first target checkpoint has applied six, with 42 remaining. Both regions must agree on each completed tick before the next release. By default the operator closes the door after the queue drains. With `--close-pending` the operator closes at applied count six. The independent door relay must persist the pose for the next tick while the clock is held. The blocked walker keeps its position while the leaf stays closed. With `--reopen-pending` the door changes hands at step 12. The bank reopens after step 18. Its remaining 30 strides advance the walker by 700 mm.

The optional distinct heading trial saves a checkpoint after every pair of commands. Compare the remaining Stroll messages by their binary32 fields and the final yaw of each tick by its unit quaternion. Opposite quaternion signs represent the same rotation. The blocked interval still consumes two inputs and updates the heading each tick.

# Reuse

Use the operator-driven pilot for fixed Paris walkers on a shared local deployment. The static door has a separate [ownership protocol](/algorithms/door-ownership.md). [Operator procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-handoff.md)

[^q16]: [Q16 acceptance](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object).
