<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# D-969 — Fit role observations to the encoded page budget

2026-12-20

## Comparison before implementation

Reuse the [D-960 comparison](../../knowledge/algorithms/role-delivery.md)
of [Matrix incremental sync](https://spec.matrix.org/v1.13/client-server-api/#syncing)
and [NATS bounded pulls](https://docs.nats.io/learn/jetstream/pull-consumers),
plus [D-961 shared watches](../../knowledge/algorithms/role-watch.md).
The strongest local baseline preserves the last receipt on failure and
lets the world lower the count on a new request. For 1,024 reports on
one tick, the channel control required a failed read and an operator
change to 128. Counts cannot predict JSON bytes for a particular role.
A fixed smaller count penalizes short messages. Truncating a serialized
page loses the correspondence between its private cursor and its payload.

## Decision and oracle

Keep the first projection and bounded encoding. Only on byte overflow,
halve the actual event count and project again from the last successful
receipt with unchanged tick scope, assignment and page number. Use the
same path after a shared wake. Check any indivisible situation separately
on overflow. If one observation and the situation fit separately, deliver
the observation first and let the next read obtain the then-current
situation, even at a stationary cut. A terminal watch requires the
situation. If an indivisible part cannot fit, fail without replacing
the receipt. Publish only a complete encoding.

Target zero external count changes for the burst, no missing or repeated
observations, identical retry bytes and every successful page at most
64 KiB. Check immediate and waiting reads, terminal catch-up, and
oversized situations. Halving adds at most floor(log2 N) projections
for N positive events, possibly revisiting silent commits. It does not
maximize packing, bound the initial typed projection or guarantee that
a reader keeps up with a continuously busy world.

## Result

Both immediate and shared reads split a burst of 1,024 observations.
The first workspace run caught a second watch test that still expected
a failed wake followed by a manual budget change. Compare the complete
ordered observations from the automatic split with a second run using
a limit of 128 from the beginning. Repeat every request and compare the
returned bytes, including after a budget reduction. The original upper
bound, the stationary final situation and the failure of a situation
too large by itself all have separate passing controls. The complete
server scenario suite has 41 passing and five ignored tests, including
the separately paced controls.
