<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# D-968 — Keep the listener's information fixed while forecasting a delay

Reviewed 2026-12-20. Proposed for osage-minds.

## Comparison

The [replay study](../../research/18-mission-replay.md) uses
[OpenSpiel information states](https://openspiel.readthedocs.io/en/latest/concepts.html)
to distinguish histories by what a participant could observe.
[Principles of Intention Reconsideration](https://www.cs.ox.ac.uk/people/michael.wooldridge/pubs/agents2001a.pdf)
motivates the time budget in [D-949](../decisions.md#d-949--wait-for-a-better-answer-only-while-another-errand-still-fits).
A fixed delay can lose a fallback. D-949 instead asks whether the
fallback will remain supported and timely at the estimated reply.

The strongest local reference is the existing rule on a mind stopped
at the decision tick. A full history can answer earlier queries, yet
the forecast asks it for evidence through the reply tick. A later
renewal can make an unsafe delay look safe. A later disagreement can
prevent waiting even though every present account still supports it.

## Decision

Keep two ticks in the private evaluation. Use the decision tick for
deliveries, revision floors and personal checks. Evaluate exclusive
expiry, goal availability and estimated completion at the reply tick.
Use the same tick for both in ordinary decisions. Preserve the existing
memory scan and source ranking without copying a history per estimate.
Compacted histories retain their existing lower bound on query times.

## Falsification

Replay the same choice on a prefix and a full mind with later renewals,
contradictions, revisions and personal assessments. Require zero changes
before those observations arrive and verify normal reconsideration at
delivery. Cross the expiry boundary of already known support and test
a revision that expires before the forecast. Earlier content must stay
superseded. Run `cargo test -p osage-minds deferral` and the full crate.
This checks access to evidence under a conditional forecast. It does
not estimate the likelihood of an answer or modify role control.

## Result

The old forecast differed from the prefix in 79 of 240 comparisons
(33 renewals, 23 contradictions and 23 temporary corrections).
It also consulted a later personal check and counted a renewal before
delivery when an intervening known revision would expire. All three
new tests failed before the change. The same 240 comparisons produced
zero differences after the change. Direct Rust execution passed all
38 crate tests. The forecast still scans the retained history without
cloning it. No elapsed time or human behaviour was measured.
