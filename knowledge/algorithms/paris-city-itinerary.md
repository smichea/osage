---
type: Algorithm
title: Ordered Paris street neighbourhoods
description: Find one directed chain visiting the five S7 search areas in order.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_itinerary.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, navigation, streaming]
sources:
  - id: search
    title: Resumable endpoint search
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_streets.py
  - id: tests
    title: Exhaustive endpoint assignments
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_itinerary.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T05:28:42Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [checkpoint gap audit](paris-checkpoint-gaps.md) treats each
target independently. Two individually connected legs may use
different, disconnected endpoints at the intermediate landmark.

# Idea

Search a layered version of the [street graph](../modules/paris-streets.md)
with a stage counter. Every intermediate stop has one actual node
for both arrival and departure.

# Method

Enumerate exact street endpoints within a caller-supplied radius of
each projected target. Start all candidates in the first group at
zero cost. Run Dijkstra ordered by accumulated micrometres, stage,
then node. At a candidate for the next stop move to the next stage
without moving along an edge. Doing this immediately cannot prevent
a later visit because subsequent edges have the same permissions
at every stage. Reconstruct the links, direction and link offset
of each stop. Verify selected page hashes, geometry and costs with
the street reader[^search]. Measure projected length separately
from the rounded search cost.

# Invariants

Use only the requested mode and eligible edges. Adjacent overlapping
groups can share a node and consume zero links. Empty groups prevent
completion. Separate reports for the four pairs identify missing
connections. A complete ordered chain still requires a single search.

# Cost

For k stops, up to k times the graph size in labels and arc visits.
Heap work is logarithmic in queued entries. The offline neighbourhood
scan checks all 28 targets against every node.

# Failure modes

A long axis can pass through an area without an endpoint inside it.
A radius is a search parameter. It grants no pedestrian access or
physical connector. No terrain, height or controller check runs here.
A shortest chain need not have the 24 km requested for S7.

# Alternatives

Enumerating all assignments with cached [pair searches](paris-street-search.md)
gives an independent cost baseline. Work grows with the product of
the candidate counts. Picking just the nearest node can miss a route.

# Oracle

From the repository root, use a separate output directory for the
street archive. The municipal audit also needs the pinned Paris Data
assets referenced by the [boundary index](../modules/paris-city-index.md).

```sh
python3 -m unittest discover -s worlds/ville-paris -p test_city_itinerary.py
python3 worlds/ville-paris/city_streets.py "$OUT/streets"
python3 worlds/ville-paris/city_itinerary.py "$OUT"/streets/*.json --radius-m 100
```

D-836 matched the exhaustive cost[^tests] of 445,669,910 µm on a
five-group local fixture while settling 91 states against 240 across
cached pair searches. The selected nine links measure 445.669905 m.
On directory `11fb2b34…`, five nodes are within 100 m of Bir-Hakeim.
The other 27 targets have no candidate, including both woods. All
four S7 pairs lack a geometric chain at this radius.

# Reuse

Pass ordered sets of endpoint IDs to `itinerary`. Restrict the
search with an allowed edge set for an independently checked
inventory. Recheck the whole route before accepting it for replay.

[^search]: [Street reader](https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_streets.py).
[^tests]: [Reference tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_itinerary.py).
