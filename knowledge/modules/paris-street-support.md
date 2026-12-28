---
type: Module
title: Paris street support
description: Audit the contact mesh beneath complete survey chains.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_support.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: deck
    title: Closed deck spans
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_acquisition.py
  - id: graph
    title: Street directory
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_streets.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:29:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Measure how much of a mapped street has geometric support in a pinned visit and identify where a continuous trace first stops.

# Concepts

The street directory[^graph] uses projected distances. The support report uses the visit's local tangent frame and absolute NGF-IGN69 heights. The two length totals differ by about 0.91 m across the archived block.

# Architecture

Verify the visit and contact digests, the visual reference and the vertical frame. Index upward faces from road, quay, Passy avenue and frontage, Cygnes and courtyard floor. Transform the survey polyline back into scene XZ and clip its chords against the indexed triangles.[^deck]

# Interfaces

Run from `worlds/ville-paris` with the [street directory](paris-streets.md) and a local Passy manifest.

```sh
python3 city_support.py "$STREET_ROOT" "$MANIFEST" "$REPORT"
python3 city_streets.py "$OUTPUT" --mode survey --support-visit "$MANIFEST" \
  --between TRONROUT0000000000193966:0 TRONROUT0000000000195660:1
```

The first command audits every axis in stored order. The second follows the entire selected chain continuously across its junctions. Witness rows contain shape name, face index, entry and exit stations, and elevations at those stations. Gaps record uncovered horizontal intervals in metres from the start.

# Invariants

Keep projected coverage, the strict reachable prefix and the relaxed sensitivity result distinct. A change of tolerance never grants travel access. A geometric chain retains its unverified surface flag.

# Knowledge

[Grade continuity](../algorithms/paris-grade-continuity.md) covers the interval search and the numerical thresholds.

# Reuse

The [partial grade search](../algorithms/paris-street-fragments.md) reuses the same face intersections and transfer windows to find continuous portions beyond the first break.

On Passy visit `a58bc4c921999f12e92a20b3c43e2b79934608b69777613d3f02ded293478297`, 46 of 73 axes intersect selected surfaces over a positive length. The sum of projected support is 2,108.792 m. Strict continuity holds for 15 axes totalling 1,267.092 m. The 10 micrometre sensitivity check reaches 25 axes totalling 1,859.531 m.

# Limits

No start height is imposed. The result describes whether any selected support can be followed. The separate [physical replay](paris-city-walk.md) checks the visitor capsule against the static mesh. It tests neither slope limits nor body width, overhead clearance, road permissions or readiness of the actual character controller.

[^deck]: The quay routine provides per-triangle station intervals.
[^graph]: The directory retains exact endpoint identities and ordered projected polylines.
