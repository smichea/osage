---
type: Algorithm
title: Delivering a private role over reliable actions
description: Reassemble a role's observations across retries without sending the authority's cursor.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/channel.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, region, communication, privacy]
sources:
  - id: matrix
    title: Matrix Client-Server API v1.13
    resource: https://spec.matrix.org/v1.13/client-server-api/#syncing
  - id: nats
    title: NATS JetStream pull consumers
    resource: https://docs.nats.io/learn/jetstream/pull-consumers
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Transient statements can disappear from a character's current beliefs
between polls. Sending the server journal to recover them would reveal
other people's observations. Retrying a poll after a tick advances can
also give a different result, even if the player has accepted nothing.

# Idea

Use the previous response as a receipt as in Matrix incremental
sync[^matrix]. Apply bounded pull delivery[^nats] to the role's own
[visible batch](perception-batches.md). Preserve one exact response
until the reader acknowledges it with the next poll.

# Method

1. A world binds a human player to a playable role. Give that assignment
   a fresh random 16-byte label on the first successful read. Start at
   that seat's first permitted commit. Keep the underlying offsets and
   cursor identity on the server.
2. Check assignment and session on every call. An echo of the latest
   label and page number authorizes advancing the cursor within the
   already authorized seat. An exact repeat of the preceding receipt
   recovers the cached bytes. A first poll has no receipt.
   Store the request's optional `meetings` and [`citations`](citing-an-account.md)
   flags with the first delivery. Reject a change to either before
   looking up cached bytes. Reject any other receipt sequence.
3. Stage a bounded projection. On byte overflow, check that any current
   situation fits alone. Halve the actual observation count and project
   again from the same receipt and tick window. Each smaller batch has
   its own precise continuation. If one last observation and the
   situation fit only separately, send that observation and obtain the
   latest situation on a subsequent read. Commit the receipt, continuation
   and response together only after successful encoding.
4. The [reader](../modules/osage-scenario-client.md) checks the expected
   request ID, assignment, successor page, time order and continuity.
   Combine any unfinished instant with its continuation. Release complete
   instants in order. Retain the latest incomplete suffix.
5. The world validates the requested destination or explicitly
   permits a [question](player-questions.md), an [addressed
   claim](player-statements.md) or an [alternative report](alternative-reports.md)
   for the assigned player. Check the same assignment label
   for all commands, then apply the
   host's existing admission and request ID rules. At a region update,
   queue orders before stepping and collect reads after the commit.
   Return each result only to the requesting session.

# Invariants

* The session and seat confer authority. Possession of a label alone
  cannot read, choose or select a character.
* No skipped or duplicate page can advance a compliant reader. A reader
  requesting the next page accepts responsibility for the previous one.
* An expired role loses its assignment while the run continues. The
  final active seat can reconcile a completed order after the last tick.
  Fresh work cannot enter an ended run.
* Reads do not insert frames, lengthen deadlines or delay the scenario
  clock in simulated time. Wall-clock cost still matters.

# Cost

Per active reader, keep one encoded result of at most 64 KiB, constant
continuation state and the host's existing order cache. A caught-up
reader also retains the typed situation for change detection. A repeated poll
copies that result. A new one pays for projection, any current briefing,
encoding and delivery. With N positive observations, overflow adds up
to floor(log2 N) projections, each potentially revisiting silent ticks.
Halving can leave spare capacity. The byte limit applies to the encoded payload.
It does not cap world allocations for assembling an unusually large
briefing, the sum of queued replies, or the largest simultaneous input
held by the client.

# Failure modes

A malformed request, unassigned session or unknown continuation yields
a generic rejection. Failure to encode within the limit leaves the last
successful page intact. An indivisible situation or observation too
large for one response returns an empty failed action with reason
`page too large`. A smaller briefing or a future binding is then needed.
Session loss ends this delivery stream. There is no durable client
acknowledgement. Reading faster than the simulator can produce repeated
current views, with no repeated observations.

# Alternatives

A [watch](role-watch.md) uses the same receipt and can reply sooner
than a sparse poll on a new visible input. A complete per-tick read
is the local reference. A plain snapshot loses
a superseded report. Sending internal offsets gives the client information
about data it should never receive. Unsolicited per-tick delivery has no
per-reader limit and offers no choice of polling interval.

# Oracle

Run `cargo test --locked -p osage-server --lib byte_limit_` for
D-969. A burst of 1,024 reports must drain without manual intervention
on polls and watches. Retry bytes must match even under a different
world limit. A situation too large alone must leave the preceding
receipt usable.

The original D-960 comparison below covers immediate reads. See
[waiting readers](role-watch.md) for the extended socket control
and the shorter deadline.

On 2026-12-20, Linux x86-64, Intel Core i5-1335U, debug profile, no
display, [the WebSocket control](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/socket.rs)
compared a 7 Hz scenario on a 30 Hz region with direct simulation.
The two SDK sessions were a player and an observer repeating each request.
`cargo test --locked -p osage-server --lib scenario::tests::socket -- --nocapture`
prints the player's successful read payload totals. The table shows
medians over eleven separate executions of the same test binary. Each
execution opens fresh connections for each appointment and schedule.

| Appointment | Poll every tick | Poll at most nine ticks apart | Choice tick | Objective met |
| --- | ---: | ---: | ---: | ---: |
| Near | 37,602 B in 130 reads | 4,665 B in 16 reads | 49 | 64 |
| Far | 38,007 B in 130 reads | 4,711 B in 16 reads | 49 | 119 |

Across the 22 pairs the ratio of frequent to sparse payloads ranged
from 7.90 to 8.21. The byte counts vary with JSON encoding of the
random label. They exclude requests, observer traffic, framing and
order responses. Both
schedules deliver the same single observation and all 130 authority
commits agree with the reference for that appointment. The sparse reader
learns the cue eight ticks later. A different mission may not tolerate
that delay. The test requires more than a sixfold payload reduction on
these inputs and makes no hardware or latency comparison.

[Channel tests](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/channel.rs)
also cover a changed occupant at the same session ID, a burst of 1,024
messages, speech without interpretation, invalid requests, order retries,
personal goals and changing a wait.

# Reuse

Use this pattern when a world can reconstruct player-visible inputs
from immutable receipts. Bound the reader's backlog and the time allowed
for delivery against the decisions that depend on those inputs.

[^matrix]: [Matrix client-server sync](https://spec.matrix.org/v1.13/client-server-api/#syncing).
[^nats]: [NATS pull consumers](https://docs.nats.io/learn/jetstream/pull-consumers).
