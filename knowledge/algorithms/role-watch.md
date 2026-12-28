---
type: Algorithm
title: Waiting for a role change
description: Deliver a newly visible observation on its own tick while limiting repeated snapshots.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/channel/watch.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, communication, privacy, performance]
sources:
  - id: matrix
    title: Matrix Client-Server API v1.13
    resource: https://spec.matrix.org/v1.13/client-server-api/#syncing
  - id: kafka
    title: Apache Kafka consumer configurations
    resource: https://kafka.apache.org/40/configuration/consumer-configs/
  - id: rfc
    title: RFC 6202
    resource: https://www.rfc-editor.org/rfc/rfc6202
generated: { by: "OpenAI/Codex", at: "2026-12-20T23:35:45Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A quiet period can end with an urgent message. In a twelve-tick
interval the player may need to leave on the fifth tick. Checking
every tick works but repeats a great deal of private information.
Spacing the checks can make the mission impossible for that player.

# Idea

Hold one read open, as in Matrix incremental sync[^matrix]. Limit
the wait, as in a Kafka fetch[^kafka]. Count committed scenario ticks
and check the individual role's information. A change to another
character must have no effect on a waiting player's response schedule.

# Method

1. A [participant](../modules/osage-scenario-client.md) sends
   `osage.scenario.watch/1` with the same receipt as an immediate poll.
   On first contact, late renewal, a partial tick or any remaining
   backlog, the [host](../modules/scenario-host.md) serves an ordinary
   bounded page. The first page after a new assignment starts at that
   assignment. A retry of a delivered page recovers its bytes.
2. If the last page reached the cut just before this region update,
   keep the request ID, receipt, checked position and deadline. Compute
   the deadline once from the world's tick limit. Coalesce exact
   retries of the waiting request. Reject competing reads. Keep
   processing orders on the same connection.
3. At each new commit take the active assigned people who are waiting.
   In one ordered pass through the receipt, collect a bounded prefix
   for each. Store the position immediately before the first omitted
   visible item per person. Stop early if all prefixes have an omitted
   item. A silent listener needs no result vector. Use the same
   [interpretation and ordering](perception-batches.md) as immediate
   single-person reads.
4. An observation always warrants a reply, even if it confirms an
   existing belief. With no input, compare the individual's current
   situation to the previous one, ignoring only the clock. A possession
   transfer, new advice or the start of a wait can therefore wake the
   reader. An opted-in [carrier](recipient-wait.md) can see a
   change from waiting for a person to waiting for acceptance.
   Otherwise hold until the silence limit or final commit.
   If a check was missed or a reduced budget makes the window too
   long, return to the ordinary scan from the last published cursor.
5. The previous response and its continuation stay intact until the
   new page fits. On byte overflow, reproject just that reader from
   its published cursor with a smaller count. The shared prefix only
   supplies a continuation for its original length. A complete final
   observation can precede its situation by one page. Renew immediately
   in that case, even if the scenario clock has stopped.
   Return a partial instant without a current situation
   and resume it via [addressed delivery](role-delivery.md). Set the
   end marker only on a watch that reached the final situation.
   The reader renews after each accepted page until that marker.

# Invariants

* A watch cannot grant access. Check the current seat and its receipt
  again on delivery. A departure discards the watch. Expiry during
  play returns an empty refusal to the original session.
* An input arriving during registration is eligible on that commit.
  A split tick keeps its own continuation for each person.
* A receipt for an earlier assignment cannot advance another stream.
  Failed serialization cannot consume an observation.
* Region updates between scenario commits do not consume the wait.
  Identical commands at identical times yield identical authority
  histories, regardless of how often the participant reads.

# Cost

For a new receipt of M records and W listeners, a shared ordered scan
costs O(M log(W + 1)) recipient lookup work, plus evidence checks.
Output holds at most the visible limit per waiting role. A private
watch retains constant metadata. Each caught-up role retains its last
typed situation alongside the encoded page. The situation comparison
still constructs a current projection each tick. Its cost includes
personal memory, agenda, comparisons and custody. The 64 KiB wire
limit bounds a reply, leaving those intermediate costs world-dependent.

# Failure modes

A very busy role can produce a reply each tick. While a new request
is in transit there is a gap[^rfc]. A late renewal reads the backlog
immediately. It cannot restore missed decision time. If the simulation
is paused, its wait budget also pauses. A client can use the normal
connection liveness mechanism. A giant briefing can still exceed
the page limit. Keep a single read outstanding, route order results
independently and clear all private state on handover.

# Alternatives

The strongest freshness baseline polls every tick. A fixed sparse
schedule uses far fewer responses but can miss a decision. A timer
reset on every retry can starve the reader. A shared notification
that *someone* received an input can disclose another person's
activity. The visibility test must precede the wake decision.

# Oracle

The D-969 controls in `cargo test --locked -p osage-server --lib byte_limit_`
exercise an oversized shared wake, a retry under a changed budget and
a final situation that fits only on the next page at the same tick.

On 2026-12-20, Linux x86-64, Intel Core i5-1335U, release profile,
headless. Run `cargo test --locked --release -p osage-server --lib scenario::tests:: -- --test-threads=1 --nocapture`.
[Projection tests](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/perceptions.rs)
also compare shared prefixes and continuation tails against individual
reads for 4,096 delivery patterns and a tick with 8,192 questions.

## First contact

In the [meeting control](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/watch.rs)
a carrier is already at the right desk. After the initial page,
a watch with meetings enabled returns at ticks 1, 5 and 6.
Polling on every tick also reveals the wait at 1, the pending offer
at 5 and the transfer at 6. With the default projection the watch
returns only at 6. Neither watch reports the recipient setting out
at 3. An unrelated role at the same desk sees no meeting in its
view. All three histories have identical authoritative commits.

## Appointment

[Two SDK connections](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/socket.rs)
enter a local gateway and a 30 Hz region with a 7 Hz scenario. The
observer repeats every read and order and receives only refusals.
The controls fix ingress cutoffs and receive the actual WebSocket
results before advancing. Medians over eleven separate executions
of each case, 99 runs in total. Bytes count successful player read
payloads, excluding requests, order responses, observers and framing.

| Appointment | Every tick, T4 | Nine ticks apart, T1 | Watch up to twelve ticks, T1 |
| --- | ---: | ---: | ---: |
| Near, fixed choice time | 37,732 B / 130 | 4,713 B / 16 | 4,139 B / 14 |
| Far, fixed choice time | 38,007 B / 130 | 4,695 B / 16 | 3,857 B / 13 |
| Far, shorter deadline | 37,731 B / 130 | 4,727 B / 16 | 4,145 B / 14 |

Each cell gives bytes and read count. In both fixed cases all 130
commits agree with the direct run for that appointment. In the shorter
case the sparse client learns the destination at 48 and sets out at
49. The goal expires. The watch receives a routine update at 36 and
would next receive one at 48. The message interrupts it at 40. Both
the frequent reader and the watching reader leave at 41 and succeed
at 111, one tick before the deadline. The assigned tier alone entails
no performance claim on a physical client.

## Independent clocks

The [paced socket test](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/socket/realtime.rs)
uses the same shorter deadline. This time the live region runs with
absolute 30 Hz deadlines while the 7 Hz scenario advances. The
WebSocket gateway uses TCP_NODELAY. The client schedules routine
reads relative to its first reply. It issues the order immediately on
learning the destination. The server timestamps commits after the
world update and before replication. It continues without waiting for
the SDK. Match the clock readings only at the end of the run. Check
the actual order and every commit against a direct run.

Run `cargo test --release --locked -p osage-server --lib scenario::tests::socket::realtime::live_reader_and_region_use_independent_clocks -- --ignored --nocapture --test-threads=1`.
Three separate executions on the machine above, each with a fresh
connection per schedule. Counts stop when the order is sent. The
previous table counts reads over the full mission.

| Client | Reads to cue | Cue to SDK | Cue to order commit | Order tick | Outcome |
| --- | ---: | ---: | ---: | ---: | --- |
| Every tick, T4 | 41 | 0.349 | 133.404 | 41 | Met at 111 |
| Nine ticks apart, T1 | 7 | 1,133.471 | 1,266.407 | 49 | Expired |
| Watch, T1 | 5 | 0.340 | 133.295 | 41 | Met at 111 |

Times are medians in milliseconds over three runs. The median time
from the cue to receiving confirmation was 133.523 ms with a watch.
The 0.009 ms difference in cue delivery between the watch and
frequent polling is too small to establish a speed advantage here.
The saving is in the number of reads. The next
scenario tick dominates the time to apply a timely order. A submillisecond
local delivery by itself cannot promise submillisecond control.
The client continuously serves network messages and makes an immediate
scripted decision. There is no human reaction time, frame scheduler
or off-machine link in these observations. The separate
[browser control](latest-frame.md) also schedules the page and a
scene worker while the same region runs.

## Crowd

[512 waiting readers](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/watch.rs)
start together. One role sees a change at tick 3. At tick 7 all see
individually distinguishable inputs. Compare eight authority commits,
each recipient, the input contents and the final state. The test binary
ran on logical CPU 3 in 31 fresh processes. Each process runs both
schedules twice in opposite order. The table gives medians over 62
samples per schedule and nearest-rank 95th percentiles. Times measure
elapsed microseconds inside the host exchange including simulation,
projection and encoding. They exclude setup, client decoding, network
IO and rendering.

| Measurement | Immediate each tick | Watch |
| --- | ---: | ---: |
| Replies | 4,096 | 1,025 |
| Read payload, rounded bytes | 1,232,555 | 346,432 |
| Quiet ticks 2, 5 and 6 pooled, median µs | 1,097 | 306 |
| One sight at tick 3, median µs | 1,146 | 341 |
| Simultaneous sights at tick 7, median / p95 µs | 2,637 / 3,835 | 2,128 / 3,281 |
| Total eight ticks, median / p95 µs | 10,843 / 13,124 | 5,801 / 7,720 |

The initial page costs about 1.3 ms under either schedule. Most of the
saving comes during silence. These bounds cover this small personal
state and single burst. They establish neither 512 live connections
nor a frame budget.

# Reuse

Use this pattern when the authority can compare current personal
state separately from short-lived inputs. Choose a silence limit
appropriate to the world and process replies independently of visual
detail and rendering cadence.

[^matrix]: [Matrix Client-Server API](https://spec.matrix.org/v1.13/client-server-api/#syncing).
[^kafka]: [Apache Kafka consumer settings](https://kafka.apache.org/40/configuration/consumer-configs/).
[^rfc]: [RFC 6202](https://www.rfc-editor.org/rfc/rfc6202).
