---
type: Algorithm
title: Bridge deck intersections along a quay transect
description: Find every closed interval where a finite survey line meets the projected road mesh.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_acquisition.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, geometry, walking]
sources:
  - id: survey
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md#deck-intersections-away-from-the-road-centre
    title: Deck intersections away from the road centre
generated: { by: "OpenAI/Codex", at: "2026-12-16T11:07:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A pavement can pass beneath the road deck where the centre of its
survey transect misses the deck[^survey]. Height observations nearby
may describe different physical levels at the same horizontal position.

# Idea

Project the road triangles into Lambert-93. Intersect the whole finite
line with their union. Reuse the same test for pavement intervals,
individual observations and chords between them.

# Method

Start with the closed parameter range from zero to one. For each
triangle edge, evaluate the opposite barycentric coordinate at both
endpoints by dividing oriented double areas. The coordinate varies
linearly along the segment. Two negative values exclude the face.
When only one is negative, intersect the remaining range with the
half interval on the nonnegative side. Keep a single point when the
bounds coincide. Scale by segment length, sort and merge intervals
that overlap or differ by at most 10⁻⁸ m.

# Invariants

Reversing face winding preserves coverage. Distances run from the
first endpoint. Coincident endpoints yield either no intersection
or one zero-length interval. Duplicate and stacked triangles never
double-count a span.

# Cost

For F faces and K hits the scan takes O(F + K log K) time and O(K)
additional space per segment.

# Failure modes

Ignore faces with absolute projected double area at most 10⁻¹⁰ m².
Near edges, finite precision and the straight chords between projected
vertices limit accuracy. A gap between triangles is no evidence of
a physical opening. The projection alone cannot distinguish floors.

# Alternatives

A centre query suffices for the axis itself. Sampling at fixed steps
can miss a short intersection or a tangent.

# Oracle

The [quay delivery check](../oracles/grenelle-quay-delivery.md)
compares the intervals to independent point queries in the original
scene frame and checks shared edges, winding and isolated contacts.

# Reuse

The [junction approach search](junction-approaches.md) applies the same
clipping in local scene XZ with both inputs in metres.

Keep the model hash and transect direction with each interval.
Use level-identified observations wherever two floors can coincide.

[^survey]: [Survey evidence](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md#deck-intersections-away-from-the-road-centre).
