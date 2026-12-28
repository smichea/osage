---
type: Algorithm
title: Physical scope of a mission
description: Find reachable anchors and feasible crossings while retaining declared remote needs.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/scope.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, navigation, scheduling]
sources:
  - id: fifo
    title: Dehne, Omran and Sack on time-dependent FIFO networks
    resource: https://people.scs.carleton.ca/~dehne/papers/2-89.pdf
  - id: compiler
    title: Osage experience compiler and physical construction
    resource: https://github.com/smichea/osage/blob/main/design/14-experience-compiler.md
  - id: study
    title: Place and time, including the offshore sighting example
    resource: https://github.com/smichea/osage/blob/main/research/16-place-time.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:32:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Which locations need detail before a mission deadline? A traveller may
take a slower path than the earliest one. A lookout can see a coastline
without having any route to land.[^study] The compiler also needs fixed
meeting points and boundaries where messages or people arrive.[^compiler]

# Idea

Expand the [timed route search](timed-routes.md) from each traveller's
spawn. When waiting is always legal, an earlier arrival can reproduce
any later continuation.[^fifo] Keep additional anchor IDs by reason
without granting any new movement.

# Method

Use the active topology of a built [space](../modules/osage-world-build.md).
Choose an exclusive tick bound within its duration. Validate every
declared anchor and incoming event. Retain incoming events before the
bound by ID. Include visible, audible and pinned anchors independently.
[Scenario preparation](../modules/osage-scenario.md) contributes
both ends of a directed channel for each leg of an
[exchange](asking.md). The question may take a different route from
the answer. Keep audible IDs even when also reached by a traveller.

Visit distinct actors by ID. For each entrant before the bound, start a
priority queue at the spawn and entry tick. Expand the earliest arrival
at each stop. Require [clearance](load-clearance.md) on the link
and at its destination. Apply [walking times](door-pace.md) on
paced door courses. Check that the actor has the pass and can wait for opening,
cross by closing and arrive strictly before departure from the world
and the scope bound. Retain every eligible link, including a slower
parallel edge or a return leg. Only a strictly better arrival changes
the queue. Store each actor's earliest times separately.

Take the union of the reached anchors. Remove those IDs from the set
of declared needs to obtain the remote set. Keep the original reasons
for both sets. No declared need enters the search queue.

# Invariants

A future entrant has an empty arrival map. No actor borrows another
actor's access. Every retained link has both endpoints in the reachable
set. Every feasible completed route lies inside the scope, including
its intermediate waiting places. Repeated anchor IDs are harmless.

# Cost

For P distinct requested actors, V anchors and E links, travel costs
O(P (V + E) log(V + E + 1)) plus pass checks and the [time and
opening lookups](timed-routes.md#cost). Each pass check scans the
actor's passes. Output space for travel is O(P (V + 1) + E).
Ordered input sets and schedule validation add O(N log(N + 1)) work
for N supplied IDs and events, plus lookups in the space.
The algorithm never iterates over idle ticks.

# Failure modes

Unknown actors, inactive anchors, invalid horizons, duplicate event IDs
and events outside the build duration fail validation. A short preview
excludes crossings still in progress at its cutoff. Keep the full
authority graph for continuing those journeys. This plan cannot infer
occlusion, audibility, barriers or missing geometry. Unsafe waiting
and changing passes would require more state. [Passage capacity](passage-capacity.md)
can delay or prevent a particular trip. Scope deliberately covers
all individual possibilities before anyone makes a booking.

# Alternatives

A radius around a spawn can include inaccessible rooms and miss distant
targets. Repeating a route search per destination yields earliest times.
The chosen paths alone can miss feasible links. D-874 reuses one
expansion per entrant to retain those alternatives.

# Oracle

Run `cargo test -p osage-world-build`. The [control](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/tests.rs)
checks all 128 subgraphs of seven links, two pass sets and twelve
horizons. All 3,072 searches matched a separate simulation of waits
and departures at each tick for both arrivals and traversable links.
All 12,288 single-destination queries agreed on reachability and earliest
arrival. Separate tests check later entrants, excluded supports, remote
dependencies and order invariance. No latency or asset savings were measured.

Run `cargo test -p osage-scenario --test inquiry preparation`. Move a
directed channel between the request and response. Its two isolated
endpoints must remain in the build. Overlap the two legs and verify
that no new trip or message is admitted.

# Reuse

Call `Space::scope(before, actors, &dependencies)` with the travellers
whose movement matters. Pin fixed roles and objective locations.
Declare possible visual and audible targets even if they are beyond
travel range. Supply each incoming event with an ID, anchor and tick.
Use `anchors()` for the combined set and `arrivals` to explain access.
Keep these authority-side results separate from each actor's knowledge.

[^fifo]: [FIFO network model](https://people.scs.carleton.ca/~dehne/papers/2-89.pdf).
[^compiler]: [Bound the world from actions](https://github.com/smichea/osage/blob/main/design/14-experience-compiler.md#how-generation-works).
[^study]: [Historical sighting example](https://github.com/smichea/osage/blob/main/research/16-place-time.md).
