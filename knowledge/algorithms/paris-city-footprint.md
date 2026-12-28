---
type: Algorithm
title: Sparse Paris footprint pages
description: Measure how much of each grid cell lies in each district.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_index.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: grid
    title: Osage cube grid
    resource: https://github.com/smichea/osage/blob/main/crates/osage-cubes/src/lib.rs
  - id: clip
    title: District clipping
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/cook-pages.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T09:54:13Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A cell centre can miss a narrow river bank. Assigning the whole cell to one district also loses information about shared cells.

# Idea

Sweep projected rings across the horizontal cube grid[^grid] and retain every positive area contribution.

# Method

Cut at each vertex X and each column boundary. Within a strip, pair sorted crossings per ring. Reverse the events for holes. Process exits before entries along a shared line. For each occupied span, integrate the lower edge height minus the upper edge height after clamping each height to the row. Each clamped integral consists of a trapezoid and a possible full-height rectangle.

# Invariants

Compare each district total with the signed combination of absolute shoelace areas before rounding, allowing 0.00001 m². Round each contribution to square millimetres with a minimum of one. A line contact owns zero area.

# Cost

Sort all distinct cuts once. Each strip sorts its active edges and visits the rows touched by its spans. Long edges can be revisited at many cuts. The offline builder holds all output cells in memory.

# Failure modes

Reject overlapping occupied spans, inverted edge order and open rings. The sweep assumes simple rings and matching boundaries. It cannot certify topology or detect a missing strip between districts. Very small slivers are sensitive to projection precision.

# Alternatives

Clipping every ring against four half-planes per candidate cell[^clip] provides a direct reference. Earcut would require clipping the resulting triangles as well. See D-495.

# Oracle

Run `python3 -m unittest test_city_index` in `worlds/ville-paris`. Compare cell sets and areas within 1 mm² per cell before quantisation. The archived bridge occupied seven cells and the Seine polygon with two holes occupied 281. Maximum absolute error across both was below 1.2e-11 m². Three local runs on the river took 44–47 ms for the sweep and 916–1238 ms for clipping. The bridge took under 1 ms with either method. These are geometry timings on two shapes only.

# Reuse

Use the [boundary index](../modules/paris-city-index.md) to address pages. The [registered Paris Data edition](paris-official-footprint.md) handles one measured overlap separately. Query detailed geometry separately for point containment.

[^grid]: The level-zero cube edge sets the horizontal cell size.
[^clip]: The district cooker provides the half-plane clip function used by the independent test.
