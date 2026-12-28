---
type: Algorithm
title: Paris replay districts
description: Classify recorded camera positions against projected municipal rings before replay.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_trace.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: rings
    title: Scalar polygon membership
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_acquisition.py
  - id: audit
    title: Independent full-ring comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_trace.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T20:43:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A tile's list of area contributors cannot determine which district covers a particular sample. A route may cross a limit without leaving its tile.

# Idea

Filter the scalar crossing test[^rings] by horizontal strip at publication time. Send the transitions with the [trace directory](paris-trace-pages.md).

# Method

Project the [official rings](paris-official-footprint.md) into the same local east and south coordinates as the walk. Index each edge by every 81 m row spanned by its closed vertical interval. At each position, test the row's edges for containment on the segment, then count positive-X ray crossings modulo two per polygon using a half-open vertical interval. Holes toggle parity in the same polygon. Union the polygons and choose the lowest covering district including edges.

# Invariants

Check the footprint digest against the trace, the projected frame and the municipal export digest. Record tick zero and each change as a pair of integer tick and district. Zero denotes outside. The reader rejects missing initial ticks, repeated adjacent labels, unordered transitions and out-of-range values. A binary search finds the last change at or before the displayed sample.

# Cost

Storage scales with edge-strip incidences during preparation and with changes in the browser. The four Bir-Hakeim runs each have a single label. The directory grew by 84 bytes to 8,309 bytes. The first transfer totals 13,263 bytes including the first sample block.

# Failure modes

Coordinates use binary64. Exact collinearity in that arithmetic can differ from a survey boundary after projection. This is a replay annotation. It confers no server authority. The publisher must be trusted to generate the directory. Frequent transitions can enlarge the initial transfer.

# Alternatives

Using the first contributor costs no additional bytes. Scanning full rings per frame would require distributing projected boundaries.

# Oracle

From worlds/ville-paris run the independent vertical-ray audit[^audit] against the original trace and its footprint manifest.

```sh
python3 -c 'from test_city_trace import audit_districts;from pathlib import Path;import sys;audit_districts(*map(Path,sys.argv[1:]))' "$TRACE" "$FOOTPRINT"
```

All 60,455 pilot positions and 4,204 probes at offsets 20 and 61 m on each axis in 1,051 mixed cells agreed. The first contributor differed at zero pilot positions and 2,190 probes. These probes are deliberately concentrated in mixed cells. The unit test covers shared edges, holes, disjoint parts, outside positions and strip boundaries.

# Reuse

Prepare a [labelled replay](../modules/paris-trace-publisher.md) from the matching official footprint. Older directories omit the annotation.

[^rings]: The local quay acquisition tool tests the shell and excludes holes.
[^audit]: The pinned edition has one ring per polygon.
