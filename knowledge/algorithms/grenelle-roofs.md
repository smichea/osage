---
type: Algorithm
title: Grenelle roof refinement
description: Approximate illustrative roof pitches inside an existing triangulated footprint with courtyard holes.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/river_roofs.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, buildings, geometry]
sources:
  - id: terrain
    resource: https://www.cs.cmu.edu/~garland/scape/scape.pdf
    title: Garland and Heckbert, Fast Polygonal Approximation of Terrains and Height Fields, 1995
  - id: skeleton
    resource: https://www.cgal.org/2023/05/09/improved_straight_skeleton/
    title: CGAL weighted straight skeletons and extrusion, 2023
generated: { by: "OpenAI/Codex", at: "2026-12-16T22:34:10Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Give the background shells of the [frontage kit](../modules/grenelle-frontages.md) a legible roofline without bridging courtyards or modifying their original collision shapes.

# Idea

Inspired by error-driven height field refinement[^terrain], approximate a distance field on the input top triangles. Use all singly incident edges as eaves. Allocate triangles by profile error and footprint complexity.

# Method

Measure horizontal distance d in metres to the closest eave segment. Above a 16 cm rim, take the minimum of 1.65d, 1.86 + 0.22d and 3.65 m. Keep commercial tops flat. Queue triangles by interpolation error times twice the area raised to 0.16. Check the centroid and edge quarters and midpoints. Insert a centre when interior error dominates, otherwise split the edge midpoint and both incident triangles. Skip stale queue entries. Stop below 18 mm sampled deviation or at the local budget. Sample the profile gradient at each final triangle centre with a 1 cm step for shading. Keep geometric normals for the vertical rim. Give each building nine triangles per source triangle plus 1.65 per perimeter metre.

# Invariants

Boundary values are constant. The new vertical rim meets the original boundary at its lower edge. Every internal edge must appear exactly twice with opposite directions. The original surveyed MCJP mesh stays outside the selection.

# Cost

Distance evaluation scans all boundary segments per uncached point. Subdivision uses a heap and an incident face index. The pilot has 5,047 surface triangles and 698 rim triangles in a single batch.

# Failure modes

Probe errors cannot bound the maximum between samples. Very narrow original triangles can produce slivers. The roof can extend 3.81 m above its shell without new physical support. These pitches cannot serve as landing surfaces or measured architecture.

# Alternatives

The [comparison](../oracles/grenelle-route-geometry.md#grenelle-roof-trial-2026-12-16) discusses straight skeleton extrusion[^skeleton], error-driven refinement and uniform subdivision.

# Oracle

Decode the exported positions and normals. Compare boundary edges, projected area and area-weighted errors at reproducible random locations. Remove the last rim triangle from each roof to check rejection.

# Reuse

Select `--roofs` on the [bank cook](../modules/grenelle-riverbank.md). This implies frontages. Other scenes require validated upward caps, metre coordinates and a local pitch study.

[^terrain]: [Garland and Heckbert, 1995](https://www.cs.cmu.edu/~garland/scape/scape.pdf).
[^skeleton]: [CGAL straight skeleton extrusion](https://www.cgal.org/2023/05/09/improved_straight_skeleton/).
