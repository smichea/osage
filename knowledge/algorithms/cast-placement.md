---
type: Algorithm
title: Feasible cast placement
description: Place a complete cast from dated slots, access and individual deadlines or identify a shortage.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/placement.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, population, matching]
sources:
  - id: matching
    title: Princeton Algorithms, bipartite matching
    resource: https://algs4.cs.princeton.edu/65reductions/BipartiteMatching.java.html
  - id: networkx
    title: NetworkX Hopcroft–Karp matching
    resource: https://networkx.org/documentation/stable/reference/algorithms/generated/networkx.algorithms.bipartite.matching.hopcroft_karp_matching.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T03:41:51Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Assigning the first available place to a flexible role can strand the
only person who must pass a gate before it closes. Changing a reading
can also change the eligible starting positions.

# Idea

Build a bipartite graph of roles and slots. Find a matching covering
all roles, keeping stable actor IDs and allowing an earlier choice to
move.[^matching]

# Method

The scenario compiler resolves [dated actors](dated-actors.md) before
matching. Each present actor supplies a fixed person or one role.
A supported absence consumes no slot.
Remove slots missing selected evidence or active anchor support.
Check each slot's attributes, anchor [clearance](load-clearance.md)
and open interval against the role.
Use [timed routes](timed-routes.md) with that role's passes to check
each mandatory trip from that slot. Add an edge only if all fit.
If a role with a [walking speed](door-pace.md) has a mandatory
trip, first use the original times. Reserve places from the union
of eligible starts for every role. Repeat the check and matching
with the actual durations on that grid. This costs a second pass
and can leave some reserved places unused.

When there are no required trips and needs and sizes agree, test
each active slot against the earliest and latest entries and exits.
Discard a slot with missing tags or one that no one can use. If all
remaining slots cover every shift, pair sorted IDs. Otherwise use the
individual graph. On identical rows the ordered search takes the first
free slot. After S such slots the next search reaches all first S+1
actors and all S slots, which also gives the exact shortage directly.

Process actors in ID order. Start a breadth-first search at the next
actor. For each eligible slot in ID order record the first actor that
reached it. If occupied, add the owner to the frontier. On a free slot,
assign its recorded predecessor to it. Continue from the slot that
person just released until reaching the initially unmatched person.
When no free slot is reachable, return every reached actor and every
slot the search visited.

# Invariants

Every visited slot in a failed search belongs to a reached actor.
Those owners plus the initially unmatched actor need more slots than
their complete neighbourhood contains. Success gives every generated
person one distinct slot. The person's evidence includes the slot's
assertions. Fixed positions are outside this reservation pool.

# Cost

For R roles, S slots and E feasible pairs, each matching takes at most R
searches over the graph, with logarithmic ordered-map operations.
Eligibility may cost one route search per trip and candidate slot
per pass. [Walking times](door-pace.md) can require two passes.
Proving identical rows uses O(R + S) additional space and one pass
through roles and slots plus tag checks and sorting actor IDs. No
slots are reused between shifts.

# Failure modes

A shortage can result from evidence, travel, access, capacity or
availability. Report the affected IDs. Do not repair it by assigning
an unverified location. The solution does not minimize total distance.

# Alternatives

Hopcroft–Karp batches augmenting paths for larger graphs.[^networkx]
Weighted assignment makes sense when an author can justify a cost.
This control prioritizes feasibility and a reproducible shortage.

# Oracle

`cargo test -p osage-world-build all_small_eligibility_graphs -- --nocapture`
compares every one of the 4,096 graphs of three people and four slots
against exhaustive assignment. Zero mismatches. Greedy first-fit
missed 605 feasible cases. Every reported shortage had too few
neighbours. This is a correctness comparison. No external solver
timing was measured. In the witness control, selecting a different
reading changes the generated position without moving the actor by hand.

Another 648 inputs compare placement with the full graph, including
a shortage's exact IDs, staggered windows, eligibility holes and
reversed inputs. All agree. A release build of
`one_supported_profile_populates_512_distinct_posts` times planning
and compiling a [group](shifted-cohorts.md) at 512 interchangeable
slots. On this host, medians over 24 alternating samples each on
CPU 3 fell from 100.609 ms (95.492–110.878) with the full graph to
6.401 ms (5.879–8.048). A separate set of 24 runs each measured a
median process peak of 13,778 vs 10,184 KiB with Linux wait4,
including test setup and 24 simulated ticks. Timing excludes that
setup and those ticks. These results concern this shared set of
options only. A single restricted trip still uses the general graph.

# Reuse

Offer a slot for each allowed occupancy in
[osage-world-build](../modules/osage-world-build.md). Slots can share
an anchor. Keep names and reasons for eligibility in the world.

[^matching]: Breadth-first augmenting paths in bipartite graphs.
[^networkx]: Maximum-cardinality matching in NetworkX.
