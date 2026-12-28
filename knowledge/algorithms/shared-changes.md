---
type: Algorithm
title: Shared changes in a dated world
description: Resolve the consequences of simultaneous changes and check whole-visit assumptions against a common calendar.
resource: https://github.com/smichea/osage/blob/main/crates/osage-history/src/transitions.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, provenance, authoring]
sources:
  - id: meets
    title: W3C Time Ontology in OWL
    resource: https://www.w3.org/TR/owl-time/
  - id: stn
    title: Dechter, Meiri and Pearl — Temporal constraint networks
    resource: https://ics.uci.edu/~csp/r10.pdf
  - id: planning
    title: Unified Planning STNPlan 51b925cd0
    resource: https://unified-planning.readthedocs.io/en/latest/_modules/unified_planning/plans/stn_plan.html
  - id: order
    title: Petgraph 0.8.3 topological order
    resource: https://docs.rs/petgraph/0.8.3/petgraph/algo/fn.toposort.html
  - id: scc
    title: Petgraph 0.8.3 Kosaraju components
    resource: https://docs.rs/petgraph/0.8.3/petgraph/algo/scc/kosaraju_scc/fn.kosaraju_scc.html
  - id: decision
    title: Osage D-1019
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1019--resolve-shared-changes-on-one-civil-calendar
generated: { by: "OpenAI/Codex", at: "2026-12-21T03:19:58Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A plan changed in July. A screen came down as part of the same
refit. Which target can an observer see on 15 July? Resolving
[each date separately](uncertain-boundaries.md) can accept a layout
that never existed under the stated relationship.

# Idea

Model an identified change as one day shared by the starts and
exclusive ends in the record[^meets]. Use lower and upper bounds on
time points[^stn][^planning]. Keep both ways an interval can miss the
visit. The resulting constraints admit a graph solution[^decision].

# Method

1. Index assertions and approved transitions at one catalogue revision.
   Each active link needs a reason, at least two distinct assertions
   and admission of every member, including those outside the visit.
   Each finite endpoint can belong to one active link. Intersect all
   reported windows for the same change. Give other endpoints of
   participating assertions private nodes.
2. Draw an edge from each start S to its finite end E. Require at
   least one civil day of separation. Reject a cycle[^order].
   For inclusive visit F through L, a presence decision requires
   S ≤ F and E > L. An omitted open interval requires S > L.
3. For each omitted finite interval, either E ≤ F or S > L. Copy the
   graph and add E → S for this interval only. The reverse edge means
   that E > F forces S > L. In any nontrivial strongly connected
   component[^scc], every node must be on the same side of the visit.
   To see why, start at a node after F. All forward edges preserve
   that inequality. A cycle must use a reverse edge, which pushes
   its target past L. All nodes reachable from there are past L.
   The only other possibility puts every node at or before F.
4. Visit components in topological order. Inside each, follow the
   original strict order. Raise each lower bound past the earliest
   date of each parent. If any node of a nontrivial component must
   fall after F, raise the whole component past L and repeat that
   local pass once. For latest bounds, reverse both orders. Lower each
   upper bound to precede every child. If a node of a nontrivial
   component cannot fall after L, cap all its dates at F and repeat
   the local backward pass. Reject any empty range or calendar overflow.
5. An interval internal to a component is absent. Across components
   its earliest start and latest end can occur together. Assign the
   earliest schedule to the start component and all its ancestors,
   and the latest schedule to the rest. Each edge crossing this cut
   goes from early to late. The widest interval thus tests possible
   overlap and full coverage. The earliest end and latest start
   independently test whether the interval can miss the visit.
   Preserve an unresolved choice if feasible schedules still disagree.

# Invariants

Earliest and latest are attainable extrema. Intermediate dates may
be impossible. Each component's forward pass picks the earliest
feasible side of the visit. Each backward pass picks the latest.
No output asserts a chosen day of change.

The [slice](../modules/osage-history.md) retains explicit decisions
in `assumptions` and forced states of otherwise uncertain assertions in
`implied`. Either makes a selected claim synthetic for dated use.
An independently certain claim keeps its own status. Source choices,
rights, dependencies and mandatory properties are checked separately.

# Cost

For V endpoint nodes and E strict edges, each graph pass takes O(V + E)
work and memory. Each component has at most two passes per direction.
Indexing and canonical ordering take O(N log(N + 1)) work for N input
records and references. Retained reasons require their own space.
The simulation consumes the compiled setting.

# Failure modes

A shared date is an author claim. Coincident month labels alone supply
no link. An active link to an obsolete assertion fails. Correct a link
by closing its revision range and supplying a new ID. The method
does not infer simultaneous events across calendars, relative delays,
probabilities, or changes during play.

# Alternatives

A simple temporal network represents equalities and bounded differences.
A required absence introduces a disjunction. Testing every calendar
directly handles it but costs the product of the window widths.
This solution uses the common visit and strictly ordered endpoints.
Arbitrary temporal disjunctions require a more general solver.

# Oracle

Run `cargo test -p osage-history --lib -- --nocapture` and
`cargo test -p osage-scenario --test site_editions one_refit -- --nocapture`.

The [enumeration](https://github.com/smichea/osage/blob/main/crates/osage-history/src/transitions/tests.rs)
assigns each of four events to one of five days across a Julian leap
day. Four sets of bounds, three visits and four choices on each of
six possible edges give 49,152 graphs. All feasibility results, event
extrema and 30,125 classifications agree. Of 41,193 impossible graphs,
independent pair checks miss 10,565. These counts apply to the test
matrix. A separate [catalogue test](https://github.com/smichea/osage/blob/main/crates/osage-history/src/tests/transitions.rs)
covers 8,191 successive changes, revisions and source admission.

The [refit](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/site_editions.rs)
reproduces the same committed events from one explicit decision as
from four compatible independent decisions. One version blocks sight.
The other leads to a report at tick 8. The incompatible mixture fails.
The earlier revision's archive cannot resume under changed inputs.

# Reuse

Apply a single replacement to the outgoing and incoming drawing, the
screen it removes and the record of removal. Keep each claim's own
source and the reason for linking them available to the reviewer.

[^meets]: OWL-Time describes intervals sharing an end and a beginning.
[^stn]: Temporal constraint networks distinguish simple and general constraints.
[^planning]: STNPlan is an open implementation using bounded differences.
[^order]: Petgraph provides an iterative topological sort with cycle detection.
[^scc]: The iterative implementation returns components in reverse topological order.
[^decision]: Source comparison, intended gains and limits recorded before coding.
