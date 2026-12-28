---
type: Algorithm
title: Reading part of a crowded instant
description: Bound the number of addressed perceptions without dropping the rest of the tick.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/perceptions.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, privacy, region, performance]
sources:
  - id: kafka
    title: Apache Kafka consumer configurations
    resource: https://kafka.apache.org/40/configuration/consumer-configs/
  - id: nats
    title: NATS JetStream pull consumers
    resource: https://docs.nats.io/learn/jetstream/pull-consumers
generated: { by: "OpenAI/Codex", at: "2026-12-20T15:25:07Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A single tick of an encounter can contain thousands of messages.
Limiting the number of ticks read still permits a very large result.
Truncating it loses observations. Rebuilding the whole tick at every
read repeats both the allocation and the scan.

# Idea

Bound the response as in a record poll[^kafka] or pull batch[^nats].
Apply the event limit after the listener's own projection. Keep the
privileged position inside a committed tick in the world adapter.

# Method

Reuse the [same receipt merge](role-perceptions.md) for all modes.
The continuation stores four offsets, into sounds, interpretations,
questions and sights. A spoken form and any admitted interpretation
advance together. A direct claim counts once. A rejected direct
report, an unheard question or a sight without evidence consumes
no room. An untranslated sound still counts.

When a batch fills, continue only to find the next visible item in
that tick. Stop immediately before it. If none exists, the tick is
complete. In either case leave later ticks for the next request.
The private [host](../modules/scenario-host.md) couples this position
to the exact assignment and to the first incomplete or unread commit.
It tests the binding before every read. A partially read tick counts
towards the positive tick limit again on resumption.

# Invariants

* Concatenating accepted batches in order yields the same observations
  as a whole-page read of the same prefix. Capacity may change between
  reads. A reader retries from its last accepted cursor.
* More inputs to someone else cannot change the event count or create
  a partial tick for this player. Internal offsets stay server-side.
  This makes no guarantee about timing side channels.
* A batch boundary never splits a form from its interpretation.
  Splitting a tick in the response gives no extra point for a world
  decision. Preserve simultaneity when presenting the final group.

# Cost

Constant additional cursor space. An event allowance of E needs
O(E) output space per fresh batch. Allow O(N + P) scanning steps over
N receipt entries and P successful reads, excluding retries, with one
extra ordered evidence lookup per relevant visible sight check.
A page may inspect many hidden inputs. The immutable journal stays
in memory independently of the page size.

# Failure modes

A record allowance alone cannot guarantee a byte budget, client frame
time, read duration or prompt access to relevant information. A
consumer that never catches up can miss its opportunity to react.
If an assignment ends, discard a partially assembled tick and the
reader's cursor. Keep private projections out of other players' views.

# Alternatives

[Full intervals](role-perceptions.md) serve consumers that require
whole ticks. [Shared scans](shared-perception-pages.md) serve many
separate sessions reading overlapping intervals. The
[comparison](https://github.com/smichea/osage/blob/main/research/18-mission-replay.md#reading-many-inputs-from-one-instant)
discusses materializing a complete tick ahead of the consumer.

# Oracle

Run `cargo test --offline -p osage-scenario --test perceptions`.
For 4,096 interleavings of speech, direct claims, other recipients
and rejected inputs, five initial limits and subsequent changes of
capacity reproduce the expected sequence and last-page indication.
Another test covers an invisible suffix after 4,096 questions.
A separate local differential check generated 8,192 histories
and seven starting capacities. Removing inputs addressed to others
and rejected interpretations preserved all 278,931 batches,
including their boundaries. Seven compiled data controls gave
6,306 more comparisons over roles, instants and limits.

Run `cargo test --offline -p osage-server --lib scenario::tests::perceptions`.
Three region rates, eight tick limits and six event limits give 144
reads of the same history through to completion. The controls include
resuming after new commits, repeated reads, controller changes and
an assignment in another run at the same tick.

Run `cargo run --offline --release -p osage-scenario --example population -- --batches`.
On 2026-12-20 CPU 3, 72 samples over eight processes. The input has
8,192 questions for two recipients. Each measurement delivers all
4,096 authorized records for one reader on one tick. Times are medians
in microseconds, including construction and destruction of the vectors.

| Limit | Full then slice | Rebuild per request | Resume | Full vector | Largest resumed vector |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 8 | 26.2 | 13,287.6 | 23.1 | 224 KiB | 448 B |
| 64 | 26.2 | 1,670.7 | 11.1 | 224 KiB | 3.5 KiB |
| 4,096 | 25.6 | 25.8 | 26.8 | 224 KiB | 224 KiB |

Capacities count the output allocation only, excluding the input,
allocator overhead and the test's reference output. At limit eight
the full and resumed time ranges overlap. At 4,096 the cursor has
no allocation advantage. With `--perceptions` the 512-seat shared
scan of 15,872 inputs took 1.156 ms before and 1.068 ms after,
with overlapping ranges on 36 samples per build. All 5,160 lines
of the population authority trace remained identical.

# Reuse

For a single new commit with many [waiting readers](role-watch.md),
`perception_heads` records a prefix per role during one shared scan.
The position before each visible item can become the continuation for
its recipient. Omit listeners with no inputs. Resume individual roles
with the same single-reader routine.

Call `ScenarioHost::perception_batch` with a positive tick count and
positive event count. Pass None on the first read. Keep the returned
cursor only after the receiving side accepts the batch. Use
`partial_tick()` before treating the last instant as complete and
`more` to decide whether another read can progress immediately.
Maintain a separate cursor for each assignment.

[^kafka]: Apache Kafka consumer configuration, max.poll.records.
[^nats]: NATS JetStream, fetching a batch.
