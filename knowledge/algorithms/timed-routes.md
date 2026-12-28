---
type: Algorithm
title: Earliest permitted travel through timed links
description: Find an exact witness for a trip with waits, access checks and a strict arrival limit.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/lib.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, navigation, scheduling]
sources:
  - id: fifo
    title: Dehne, Omran and Sack on time-dependent FIFO networks
    resource: https://people.scs.carleton.ca/~dehne/papers/2-89.pdf
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:32:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A shortest path through the map can use a door from the wrong period,
cross after closing or require a pass the traveller never received.

# Idea

Filter historical support once. When waiting is always legal, a traveller
reaching an anchor earlier can reproduce every continuation available to
a later arrival. One earliest tick at each anchor suffices.[^fifo]

# Method

Use the [directed street search](paris-city-itinerary.md) as the static
case. Initialize the starting anchor with the departure tick. Pop the
earliest time and then the smallest anchor ID. Ignore stale entries.
Visit outgoing links by ID. Skip an unavailable pass. Test
[clearance](load-clearance.md) at the origin and on each
link and its destination when the traveller declares a size. Use
the actor's [door duration](door-pace.md) when a speed applies.
A missing course then makes that door unavailable. For a
[discontinuous schedule](scheduled-links.md) choose the first opening
that can fit the whole traversal. Depart at the later of arrival and
opening, then add the link duration with overflow
checking. Retain the candidate only if the traversal fits before closing,
the traveller remains present and the arrival is strictly earlier than
the stored one. Save the link and its crossing interval. Reverse this
chain when the destination becomes final. Compare its arrival to the
author's exclusive bound.

For [shared passage admission](passage-capacity.md) also skip
intervals at capacity, rechecking hours after each skip. Each
traveller sees a fixed calendar for the duration of this search.
For [concurrent crossings](concurrent-crossings.md) also skip
incompatible departures and recheck both hours and capacity.
A traveller who arrives earlier may wait at their reserved place.
The same earlier-arrival argument applies.

For an observer at tick t, find the first crossing whose end exceeds t.
Before its start the traveller is waiting at that crossing's origin.
During traversal the traveller has no stationary anchor. Once no
crossing remains, the traveller is at the destination.

# Invariants

Positive link durations make predecessor chains acyclic. Equal arrivals
keep the first predecessor in the specified order. A zero-edge witness
proves presence only. It cannot emit an arrival event.

# Cost

For V anchors and E links the ordered maps and heap take
O((V + E) log(V + E)) work plus pass checks, with O(V + E) memory.
Each scheduled link adds O(log(m + 1) + k) work for m retained
intervals, skipping k intervals too short for this person, and
O(m) storage. Looking up individual times costs logarithmic work. A full passage may need repeated probes
and a private conflict record per skip. Checking a pass scans
the traveller's list.
A location query takes
O(log L) for L crossings.

# Failure modes

A link with an overflowing arrival is unusable. The model fails if
waiting is unsafe or access depends on earlier crossings. Add the
missing state to the search in such worlds.

# Alternatives

Static shortest paths work for permanently open links. Enumerating
all simple paths is practical as a small independent control.

# Oracle

`cargo test -p osage-world-build` compares all 128 subgraphs of seven
links for two pass sets and twelve departure times each. All 3,072
arrivals or disconnections matched enumeration. Run
`cargo test -p osage-scenario --test authoring` for a tick-by-tick
comparison including a wait at an intermediate anchor.

# Reuse

Query [osage-world-build](../modules/osage-world-build.md) only after
applying the selected historical evidence. Keep this authority check
separate from a person's estimated cost.

[^fifo]: The FIFO case of time-dependent networks with waiting.
