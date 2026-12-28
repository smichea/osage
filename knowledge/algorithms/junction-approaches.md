---
type: Algorithm
title: Finding road axes between a junction and the bridge entrance
description: Trace the shortest geometric chain on exact source endpoints and measure the missing road projection.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-junction-traffic.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, roads]
sources:
  - id: survey
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/junction-traffic.md#from-the-junctions-to-the-bridge-entrance
    title: From the junctions to the bridge entrance
generated: { by: "OpenAI/Codex", at: "2026-12-16T11:07:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

An inventory of roads touching two junctions can omit the links
between those junctions and a verified driving control[^survey].

# Idea

Use the direction on the control to locate its entrance. Search the
retained geometry independently of any later direction evidence.

# Method

Build an undirected graph on exact first and last XY pairs. Exclude
the control itself. Weight each edge by the sum of its segment lengths
in the visit frame. Use Dijkstra's algorithm from each junction, with
the other junction blocked. Break equal distance ties by the sequence
of source IDs and traversal directions. For each oriented segment,
compute [closed road intervals](quay-deck-spans.md) in scene XZ.
Add the distance already travelled, merge touching intervals within
10⁻⁸ m and report the remaining gaps.

# Invariants

A crossing inside a polyline creates no graph connection. Every
traversal retains its source ID and direction relative to stored
coordinates. A later source can contradict the required direction
without changing the historical geometry.

# Cost

The search settles each reachable vertex once and pushes at most two
entries per feature. Storing and comparing path tuples costs up to the
path length per operation. Each selected segment scans the road faces.

# Failure modes

Shared XY can join different levels. A missing endpoint or an incomplete
extract can remove a real connection. The shortest geometric chain may
be closed to vehicles. Horizontal overlap alone cannot prove contact.

# Alternatives

Once lane and movement data exist, search a directed graph of verified
lane transitions. Keep the geometric result for acquisition coverage.

# Oracle

The [traffic checker](../oracles/grenelle-junction-traffic.md) exercises
a bent axis, a blocked junction, a near miss, a short support gap and
reversal of the stored order.

# Reuse

Select the entrance from an independent direction record. Preserve
unreachable results and do not infer turns from endpoint adjacency.

[^survey]: [Grenelle survey](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/junction-traffic.md#from-the-junctions-to-the-bridge-entrance).
