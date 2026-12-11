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
generated: { by: "OpenAI/Codex", at: "2026-12-11T14:57:31Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A live walker's pose alone cannot tell the next region which inputs the first region already admitted.[^q16] Reusing its numeric session ID on the destination could give another player control over the walker.

# Idea

Capture accepted input, identity and motion at a completed simulation tick. Commit only after a live destination acknowledges the last source-owned tick. Leave the socket and its control grant in their original region.

# Method

Both regions execute against an operator-released tick. A captures at the end of N, continues through N+1 and supplies a final checkpoint. The checkpoint includes the actor ID, manifest and ledger namespace, semantic components, transform, velocity, applied input and ordered pending strides. B validates the image and acknowledges its readiness. The coordinator commits the first target tick at the verified boundary. For each subsequent tick, A supplies the accepted numbered inputs and B runs the Paris movement systems. The returned pose is published through the original session. A return transfer uses the same procedure with the simulator and destination exchanged. The home gateway still seals inputs, retains the same control grant and can become the simulator again. Each new decision checks the current ownership epoch. A stale operation with an exact historical key returns its original receipt. To identify the simulator at an earlier completed tick, bound the query by the initial capture and latest durable actor checkpoint, then select the ownership interval from the committed decisions. A region's progress marker can advance while the walker is absent.

A non-home region can put its admitted imported walker in a single-actor worker. Each local world update releases one more numbered tick to the worker. The worker follows the same journal decisions, input batches, two movement substeps and durable confirmation used to recover an interrupted tick. The public ECS can admit and move other actors while the worker waits. It publishes the traveller only when the worker supplies an exact image for that world tick. The owner must commit a simulated pose before publication. A mirror can expose that verified pose before persisting its own acknowledgement. Near live time the main world can wait 100 ms. Consecutive updates proceed without that wait when the worker remains on the same timed-out observation or falls behind by more than three ticks. After a committed return home, the non-simulating peer can validate the next confirmed image and record its regional start and finish in the same durable transaction. The preceding equal marks and the exact next tick are checked under the lock. Each input lot and completed simulation still has its own durable record at home. [Peer implementation](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/handoff/runtime/peer.rs)

For a backlogged settled mirror, both regions can opt into `--visit-walker-fold-confirmations`. Home can include the peer's exact previous acknowledgement in its own successor save. The peer falls back to a standalone save after a 33 ms rendezvous. At a depth of 64 ticks the two enabled SDK runs each saved 129 full records instead of 192, including 63 shared acknowledgements and 63 directory-only syncs on B. The crossed wall times and stalled-home cost keep this disabled by default. [Replay, fault points and measurements](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/walker-reentry-clock.md#sharing-a-durable-confirmation-under-backlog)

# Invariants

There is one simulator for the transferred walker. Replicated identity and input ordering survive the handoff. The imported entity receives no local session ownership. A separate player in B keeps their session, even if the two gateways assigned the same numeric session ID.

# Cost

The two processes synchronize a shared journal and exchange data on each active transferred tick. A compact receipt for each completed leg is appended to the adjacent decision log when a new leg starts. Routine updates serialize only the current leg. Historical lookups scan the committed prefix. Each fixed tick includes two Paris movement substeps. Holding the clock holds simulation while the gateways can receive messages.

# Failure modes

An incomplete or stale destination acknowledgement prevents a commit. A missing input queue can preserve the pose at the cut yet diverge on the very next tick. Source and destination require matching scene and allocator identities. When a live peer is paused or the decision is outstanding, both regions can wait at the boundary with their gateways open. On restart the destination checks for a sealed, unfinished tick and replays it before announcing readiness. Loss of the home process closes the original socket and the destination retires the walker. The fixture assumes one trusted storage authority.

# Alternatives

A single process can exercise checkpoint decoding and queue resumption using a manually stepped ECS. Crossing a boundary with contacts between moving actors also requires neighbouring history and an identified owner for the contact solve.

# Oracle

Two live regions and a single-region SDK control compare poses and acknowledgements through the transition. The destination already hosts a locally controlled walker. [Repeated physical crossings](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_round_trips.rs) compare each input and pose while the same actor changes sides. A second [SDK test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_return_crash.rs) kills the non-home region before and after the return decision. On Linux, the one-way trial suspends the destination after the first input batch reaches the source journal. [SDK trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_handoff.rs)

The operator can append `--try` to `walker-transfer-status JOURNAL` and `walker-owner-at JOURNAL ACTOR TICK`. If another process holds the transaction lock, the command returns `{"transaction":"busy"}` without reading or certifying any journal state. If it acquires the lock, it performs the same consistent query as the ordinary command, including its errors for an absent actor or an unconfirmed tick. This bounds waiting for transaction ownership. Filesystem access and ordinary process scheduling still take time. The [stopped-holder oracle](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/stopped-walker-lock.md) verifies the PID, inode, waiting processes and both CLI modes. Across two local runs the pair of nonblocking CLI processes returned in 5.6–5.8 ms and 18.4–18.6 ms respectively, including process startup. B still waited for the stopped writer before executing the next walker tick.

An [independent-service trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/independent-walker-service.md) compares two versions on the same stopped-owner handoff. While B waits for the walker transaction, its already admitted visitors can commit and retry an independently routed door mutation and obtain the original durable receipt. The replicated door catches up when B finishes its tick. The oracle compares every recovered traveller and resident pose with separate single-region references and retains the frozen walker checkpoint.

An additional SDK trial enables the independent peer and repeats three crossings. The home socket and its single-region reference must agree on each pose and input, including when B takes authority again. A 60-tick window includes a 35 ms journal delay and compares each publicly received pose and membership with a single-region control, with either member as owner. The three processes read one shared clock. Each release is at least one 30 Hz interval after the last and waits for all three SDK readers to finish the previous tick. This bounds outstanding work during the healthy membership check. In a separate overload experiment six copies shared one CPU. Three observed a real removal after the 100 ms publication budget expired even with one release in flight. The public peer removed the unconfirmed image. The subsequent SIGSTOP control also requires removal while the home is unavailable and checks the resumed inputs against the reference. Closing the home socket retires the remote walker and the resident continues moving. [Crossing oracle](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_round_trips.rs)

On Grenelle, a resident and a newly admitted visitor on B both received confirmed movement while A held the transferred walker’s transaction under SIGSTOP. The observer on B recovered the walker after release. Its settled position matched the durable checkpoint and a single-region replay. All 240 healthy ticks inspected across WebSocket and WebTransport had exact checkpoints. The repaired observer saw one return per transport at the end of the outage. [Browser projection and movement trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/browser-unrelated-progress.md)

The [mirror crash oracle](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_mirror_observation_crash.rs) kills a region after its real SDK client receives a pose and before its writer persists that tick. The home retains the checkpoint. The replacement peer generation confirms the next tick at a frozen clock and both public views agree with the standalone control after an overlapping input retry.

# Reuse

Use the operator-driven pilot for fixed Paris walkers on a shared local deployment. The static door has a separate [ownership protocol](/algorithms/door-ownership.md). [Operator procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-handoff.md)

[^q16]: [Q16 acceptance](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object).
