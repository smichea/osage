---
type: Algorithm
title: Forward decision memory
description: Discard obsolete private reports while preserving later decisions and their evidence.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/compact.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [simulation, observation, memory, performance]
sources:
  - id: trace
    title: Differential Dataflow TraceReader logical compaction
    resource: https://docs.rs/differential-dataflow/latest/differential_dataflow/trace/trait.TraceReader.html
  - id: kafka
    title: Apache Kafka design and log compaction
    resource: https://kafka.apache.org/41/design/design/
  - id: study
    title: Human decisions under incomplete information
    resource: https://github.com/smichea/osage/blob/main/research/17-human-decisions.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A person repeatedly observes a changing fact. Copying their entire
history for every isolated tick makes decisions increasingly expensive.
Exact future decisions need active reports and their identities[^study].
The host can recover earlier decisions from journal checkpoints.

# Idea

Choose a tick from which all later queries must remain exact[^trace].
A topic and source identify one revision stream. Preserve every active
report at the highest delivered revision, including disagreements.
Keep the revision number even after the last such report expires.

# Method

On a [mind](../modules/osage-minds.md) with at least five reports,
compute each stream's maximum delivered revision through the cut,
including any revision retained by the [prelude](private-prelude.md).
Leave future deliveries untouched. Remove lower revisions. When a
highest revision report has reached its exclusive expiry, preserve the
revision number and discard the expired report. Retain the prelude
identities of surviving memories. Prune [cited names](citing-an-account.md)
with the discarded observations. For smaller histories defer the pass.

# Invariants

A future delivery can only maintain or increase the maximum revision.
The live admission check compares a trusted report against both
retained revision numbers and delivered records, including expired
ones. A lower revision cannot prompt a new decision. An equal revision
can supply more evidence or introduce a conflict.
A removed lower revision therefore cannot support a later belief.
An expired report can never regain support. Its revision still blocks
a late, older claim. Active reports retain their original delivery ticks,
IDs and values. Equal revisions may disagree and expiry can resolve that
disagreement. These properties preserve the distinction between recall
and fresh evidence, including reports admitted at the cut itself.

# Cost

For R stored reports and S distinct streams, the pass needs O(S)
temporary entries and O(R log(R + S + 2)) time including ordered
deletions and prelude identity checks. Immediately afterwards storage
for observations and revision state is O(S + A + F + 1), where A counts
all active highest-revision reports and F counts future deliveries.
Up to four reports can remain without a pass. Many active ties, a growing
set of topics or frequent unproductive scans can erase the benefit.
Live admission adds one ordered revision lookup and at most one
scan of the retained reports. [Personal checks](personal-checks.md)
use separate bounded storage per goal and informant. Discarding an
obsolete report preserves a comparison already made. Its original
observations remain in the authority's journal.

# Failure modes

The host must enforce globally fresh observation IDs. A discarded
report cannot protect against later reuse of its ID. Never read or
deliver before a compacted cut. Restore an earlier checkpoint and
replay instead. The method cannot verify these host guarantees.
Different compaction schedules can retain different obsolete records.
Use the same schedule for exact checkpoint equality.

# Alternatives

Keep the full mind for arbitrary historical queries or duplicate
detection. Keeping just the last value per key[^kafka] would lose
conflicting evidence and could replace a new revision with stale mail.

# Oracle

Run `cargo test -p osage-minds compact::tests`. Compare the full mind
after each of 96 admissions over five query ticks per admission.
Check beliefs, ordered evidence, proposals, agendas and language output.
Additional cases exercise stale mail after expiry, tied support, prelude
memory at tick zero, buffered reports and 512 successive revisions.

Run `cargo test -p osage-minds corroboration::tests -- --nocapture`
to compare a fixed attribution and 512 successive cited revisions
of another stream. Across active and expired readings the current
claims, counts and need for confirmation agree. The compacted mind
retained at most three cited names after each pass, compared with
512 in the full history. Simultaneously active ties can still grow.

An isolated optimized Rust control cloned 512 minds per tick, admitted
one new revision each and requested one proposal per person. Each mind
started with a separate stable topic. After one warm-up pair, nine
alternating pairs on a shared host gave the following medians.

| Ticks | Full reports | Retained reports | Full time | Compacted time |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 1,024 | 1,024 | 52.3 µs | 52.7 µs |
| 32 | 16,896 | 1,536 | 7.35 ms | 2.51 ms |
| 128 | 66,048 | 1,536 | 174.28 ms | 10.16 ms |

These are elapsed times for the whole loop. The one-tick control showed
no clear gain. The measurements exclude scheduling, transport and
rendering.

A separate measurement in the [scheduled adapter](scenario-schedule.md)
used 36 alternating samples per build on logical CPU 3. For 512 actors
and 32 successive reports each, full memory took 21.282 ms in median
(range 18.50 to 26.29) and compaction took 15.175 ms (14.62 to 17.90).
Idle, staggered and burst medians over 1,024 ticks went from 0.199,
1.752 and 1.003 ms to 0.211, 1.730 and 0.989 ms. No consistent gain
for those three workloads. The complete 5,160-line traces matched.
These paired blocks were separate from the schedule comparison.
Both measurements predate the separate live admission check.

# Reuse

Use `mind.observe_live(&report, now)` to distinguish admission,
supersession, distrust and repeats. The host reserves all IDs including
those of rejected reports. Use `mind.observe` for full history instead.
Call `mind.compact_for_unique_stream(now)` after successful admissions
and on expiry wakes in a forward simulation. It returns the number of
removed reports. Keep private history and checkpoint restoration in
the host. Never expose a person's evidence to another role.

[^trace]: Logical compaction sacrifices earlier distinctions under a declared time constraint.
[^kafka]: Compare retention of a last value per key in Kafka's compacted log.
[^study]: The private decision model requires dated observations and causal evidence.
