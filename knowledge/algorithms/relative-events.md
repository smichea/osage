---
type: Algorithm
title: Mission timing relative to a named event
description: Preserve source windows, check a joint realization and compile its elapsed limits into a dated mission.
resource: https://github.com/smichea/osage/blob/main/crates/osage-history/src/relative.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, time, provenance, missions, planning]
sources:
  - id: time
    title: Time Ontology in OWL
    resource: https://www.w3.org/TR/owl-time/
  - id: stn
    title: Unified Planning 1.3 STNPlan
    resource: https://unified-planning.readthedocs.io/en/latest/api/plans/STNPlan.html
  - id: distance
    title: Algorithms for a Temporal Decoupling Problem in Multi-Agent Planning
    resource: https://cdn.aaai.org/AAAI/2002/AAAI02-071.pdf
  - id: flexibility
    title: Flexibility Revisited
    resource: https://cdn.aaai.org/ojs/13720/13720-40-17238-1-2-20201228.pdf
  - id: sparse
    title: Bellman–Ford distances in NetworkX
    resource: https://networkx.org/documentation/stable/reference/algorithms/generated/networkx.algorithms.shortest_paths.weighted.bellman_ford_predecessor_and_distance.html
  - id: dense
    title: Floyd–Warshall in NetworkX
    resource: https://networkx.org/documentation/stable/reference/algorithms/generated/networkx.algorithms.shortest_paths.dense.floyd_warshall.html
  - id: decision
    title: Osage D-1025
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1025--bind-a-mission-to-a-sequence-of-relative-events
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:27:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A source reports first light or a sequence of bells. An author
can test the timing of a watch without claiming to know a local
clock offset.[^time] If the second bell is twenty seconds after
the first, two plausible times chosen independently can still
violate that interval.[^flexibility]

# Idea

Use a simple temporal network[^stn] with one named origin.
Bound every event before applying any choices. Keep those bounds
and solve again with all approved choices together. A required
event must have one remaining time. Leave the dates of the evidence
and the participants' private knowledge untouched.[^decision]

# Method

1. Give each mark a positive ID. Reserve zero for the origin.
   A span from a to b bounds t(b) − t(a) inclusively in whole
   seconds. Add the upper bound as the weight from a to b and
   the negative lower bound from b to a. A pin adds both edges
   to the origin for an equality. Reject missing marks, empty
   evidence and duplicated IDs. Require an initial path to the
   origin even for a mark with an explicit choice.
2. Compute shortest paths from the origin in both directions.[^distance]
   Each Bellman–Ford round propagates the previous round's changes
   only.[^sparse] A further improvement in round V proves a negative
   cycle. Reject disconnected components. Keep the forward distance
   and the negated reverse distance as latest and earliest times.
   Widen before negation and addition. Reject bounds outside i64.
3. Keep the first strict improvement at each distance in stable
   traversal order. Follow predecessor paths on demand for the
   original and chosen bounds, including the original bounds of
   any pin used. A witness identifies spans, choices and supporting
   claims. The author sees ranges and reasons.
4. The [scenario compiler](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/relative.rs)
   checks every citation in the dated slice. Multiply fixed seconds
   by the positive tick frequency in i128. Compare signed endpoints
   before clipping. Combine passage intervals through
   [scheduled links](scheduled-links.md) before placing people.
   Intersect the watch with a [deliberate search](deliberate-search.md).
   Apply the earlier of the budget and any [civil](civil-deadlines.md)
   and relative cutoffs. Reject an empty required watch or objective.
5. Keep the timing choice on the reviewed reading. The date planner
   applies it only to one requested period. A changed reason changes
   the build. Omit the field for previous proposals and archives.

# Invariants

* Every path gives an upper bound by summing the differences.
  The triangle inequality makes the vector of forward distances
  itself feasible. The negated reverse distances give a second
  feasible vector. Integer weights attain both extrema.
* Strict improvement prevents predecessor cycles on equal paths.
  Every valid joint choice preserves the source bounds.
* A passage can finish at its closing tick. An objective needs
  a committed event strictly before its cutoff. A watch gives
  an opportunity to look. It cannot grant an observation.
* No choice determines a historical clock conversion or leaks an
  assertion to an actor. A scheduled mark alone emits no event.

# Cost

For V marks including the origin and E directed edges, each search
costs O(VE) worst case and O(V+E) storage. Sequence construction
also indexes names and spans in ordered maps and copies citations.
A pin set adds two searches. Tracing one bound follows at most V−1
predecessors plus ordered insertion of the returned support. Printing
every explanation can take quadratic path visits on a long chain.
There is no temporal solver in the simulation loop.

# Failure modes

An explicit choice needs a reason and approval, including choices
before the origin. A wrong range or an invented placement remains
an author responsibility. Disjoint intervals for one delay need
separate hypotheses. Calendar rollover, natural-light computation
and unpredictable future events need separate mechanisms.

# Alternatives

Use a [civil day](civil-day.md) for a supported clock conversion.
[Shared historical changes](shared-changes.md) handle equality and
order in days. An all-pairs closure[^dense] answers arbitrary pairs
at the cost of quadratic storage. This use needs bounds from a
single origin only.

# Oracle

`cargo test -p osage-history --lib relative:: -- --nocapture`
compares three marks in −2…2 with every combination of eight bounds
on three cyclic differences. Vary two optional pins independently.
Of 18,432 queries, 5,988 had a solution. All ranges and both extremal
assignments agreed with direct enumeration. Independent pin checks
would have admitted 3,986 impossible combinations. Also test extreme
signed values, disconnected and inconsistent graphs, source ordering
and justification through several intermediate marks.

With `--release`, the 192-mark, 381-span sparse control agreed with
a local Floyd–Warshall implementation before and after a pin.
Across 21 alternating samples, min/median/max in µs were 116/125/143
for the source, 123/133/149 for the source plus selection and
2,553/2,723/2,843 for both dense closures. This measures a specific
graph and local implementations. It excludes compilation, report
formatting and rendering.

`cargo test -p osage-scenario --test relative_time` checks six
cases including 40 archive cuts on four Julian watch schedules,
a delivery exactly at a cutoff, a closed required path, a second
civil clock, a year-only alternative and invalid edits. The
process control reloaded 31 earlier archives byte for byte.

# Reuse

Call `history::relative::Sequence::resolve` with no choices to inspect
the source, then with approved pins for a particular hypothesis.
Use `Schedule::marks` and `Schedule::support` for the bounds and witness.
Add a `relative::Plan` to a reading or period decision and inspect
`Program::relative` after compilation. See the [bell example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#when-a-bell-sets-the-deadline).

[^time]: Time positions can use different reference systems.
[^stn]: Compare the lower and upper bounds on a pair of time points.
[^distance]: The distance graph connects negative cycles and consistency.
[^flexibility]: Time windows describe only part of a feasible schedule.
[^sparse]: Signed edges and reachable negative cycles.
[^dense]: All-pairs distances with signed edges.
[^decision]: Scope, baseline and expected improvements recorded before coding.
