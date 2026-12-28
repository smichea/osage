<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# D-966 — Bound simultaneous observations at the participant

Reviewed 2026-12-20. The [D-960 delivery comparison](../../knowledge/algorithms/role-delivery.md)
uses [Matrix incremental sync](https://spec.matrix.org/v1.13/client-server-api/#syncing)
for receipt reuse and [NATS pull consumers](https://docs.nats.io/learn/jetstream/pull-consumers)
for bounded batches. [D-958](../../knowledge/algorithms/perception-batches.md)
bounds each response even when a tick spans many pages. Neither the
per-page count nor the 64 KiB wire ceiling limits the total observations
retained for a single unfinished tick. The strongest compatibility
reference is the existing D-960 and D-962 readers on the same stream.

Offer an optional client maximum per tick in both SDKs, independent of
world configuration. Omission preserves existing readers. Accept unsigned
32-bit limits including zero for situation-only clients. Check every
complete and partial tick, including one wholly inside a page. An
unfinished suffix promises at least one further observation, so it
must leave room for that observation. Complete ticks may use the full
allowance. Never discard an observation to fit a limit.

Use the saved suffix length once for the incoming first tick. Reset
the count at each boundary. Inspect only the incoming page, after
validating chronology and before publishing the receipt, completion
flag, observations or situation. Require O(page length) checking time
and constant extra counters. The application still owns completed
updates and the decoder still handles one bounded wire page at a time.

Compare segmented input with complete authorized ticks. Require exact
delivery at the limit, rejection above it and unchanged state on retry,
including a page that closes one tick and opens another. Test a long
single-tick stream, empty input, several separate ticks and terminal
replies. The TypeScript watch helper must stop and report failure once.
A cached oversized reply can block the stream permanently at this limit.
Stop consumption in that case. No wire negotiation, filtering or
recovery of an already acknowledged assignment is implied.
