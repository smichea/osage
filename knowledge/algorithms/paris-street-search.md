---
type: Algorithm
title: Resumable street search
description: Bound work per call while searching documented links or geometric chains.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_streets.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, navigation]
sources:
  - id: survey
    title: Archived IGN block
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/block.geojson
  - id: traffic
    title: Junction approach audit
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-junction-traffic.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T23:54:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A shortest geometric chain can cross a grade separation or use an undocumented direction if the graph introduces connections at every projected intersection.[^survey]

# Idea

Reuse the [junction endpoint model](junction-approaches.md)[^traffic] and apply the [walk-grid search](walk-grid-routing.md) principle of a lower bound appropriate to the graph metric.

# Method

Join exact source endpoints only. Charge the projected polyline length rounded up to micrometres. Round the straight chord to the destination down to micrometres. The triangle inequality makes this a consistent lower bound. Queue by estimated total, then remaining estimate and sorted endpoint index. Retain the first equal-cost predecessor in deterministic source order.

D-650 takes an optional frozen subset of eligible edge keys.
Copy the set before the first search unit, charge each considered
arc even if excluded, and apply the original directional checks
to the surviving arcs. Removing edges leaves the straight-line
lower bound admissible. The [grid inventory](../modules/paris-city-walk.md)
uses this mechanism only to propose a candidate. The entire chain
must still undergo the local and grid checks.

# Invariants

An operation accounts for a heap pop, an arc consideration or one reconstructed link. Stale candidates consume budget too. Pausing retains the heap, predecessor table and current iterator. Selecting a mode never changes the underlying survey geometry.

# Cost

The binary heap can retain stale entries. A search uses O(V + E) storage and O((V + E) log(V + E)) time. The budget counts operations. Heap costs, memory allocation and the separate geometry read preclude a wall-clock guarantee.

# Failure modes

A shared XY endpoint does not prove a shared elevation. Parallel features retain separate IDs. Close endpoints remain disconnected unless identical. Unavailable evidence prevents a documented route even where a physical path may exist.

# Alternatives

Dijkstra avoids the heuristic and is a useful distance-only baseline on this small extract. Joining nearby coordinates or splitting interior crossings needs more grade and access evidence.

# Oracle

Run `python3 -m unittest test_city_streets` in `worlds/ville-paris`. All 4,356 ordered pairs matched independently constructed Dijkstra costs and reachability. Of these 3,852 connected, including self pairs. A* settled 66,665 nodes against 136,986. Three local runs took 261–373 ms for resumable A* including reconstruction against 168–224 ms for distance-only Dijkstra. The reduction in settled nodes did not improve elapsed time in those runs.

For the filtered comparison set `OSAGE_GRID_INVENTORY`,
`OSAGE_TERMINAL_VISIT` and `OSAGE_GRID_TRACE`. Compare one-unit
and uninterrupted search against a fresh Dijkstra graph made from
the allowed archived roads only. The D-648 pilot admits 21 axes
and has 528 reachable ordered pairs including all 66 self pairs.
The D-649 pilot admits all 22 continuous axes, connecting 572
ordered pairs including all 66 self pairs. All 4,356 filtered costs
and reachability results match Dijkstra in each pilot. The all-pairs
check also rejects stale visit and altered pass data.

On D-664 the 25-axis terminal island filter reaches 716 ordered
pairs including 66 self pairs. All 4,356 pairs agreed with the
independent reference. The inventory checks reject a mismatched
[guidance mode](paris-street-guidance.md).

For an ordered survey, apply the same filter to every leg.
The [walk oracle](../modules/paris-city-walk.md) checks each leg
at one unit per advance, then compares the concatenated directions
and sum of integer costs to the 16-unit run. The terminal itinerary
has 30 traversals over 22 distinct links and costs 1,634,830,014 µm
including repeats. Search work is additive over legs. Stop order
is supplied by the caller.

D-668 adds the separately checked [stepped crossing](paris-stepped-streets.md)
to the optional survey filter. Dijkstra agreed on all 4,356 ordered
pairs. Reachability stays at 716. The 190 shorter paths each save
14.041604 m of projected cost. For example, 4–35 drops from
414.119789 to 400.078185 m. This changes neither the base graph
nor pedestrian access.

# Reuse

The [street directory](../modules/paris-streets.md) retains the source identity across slices. Test one-unit and uninterrupted searches against the same directory revision.

[^survey]: The archive preserves source polylines in two dimensions.
[^traffic]: The junction audit follows exact endpoint matches with full line lengths.
