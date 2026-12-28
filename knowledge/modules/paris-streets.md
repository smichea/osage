---
type: Module
title: Paris street directory
description: Keep exact source endpoints resident and load selected centreline geometry on demand.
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
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:24:43Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Query the survey topology around Bir-Hakeim independently of the detailed scene.

# Concepts

The retained IGN block[^survey] has 73 road features with 400 source positions, 66 distinct endpoints and 10,460.057 m of projected centrelines. The other 41 features are excluded. The separate bridge receipt supplies light-vehicle access and reverse traffic direction for one deck feature.[^traffic]

# Architecture

The resident directory retains sorted geographic endpoints, costs, access evidence and page indices. The bounds centre assigns each polyline to one 729 m page. Actual bounds include overhangs. Each compressed page preserves its full ordered local XZ polylines.

The offline Python search accepts an optional `allowed` set.
It can remove arcs from any query mode. It cannot grant access,
change the source topology or certify a composed path. See
[resumable street search](../algorithms/paris-street-search.md).

# Interfaces

From `worlds/ville-paris`, build the directory and inspect the geometric chain along Allée des Cygnes. The suffix selects the first or last endpoint of the stored line.

```sh
python3 city_streets.py "$OUTPUT" --mode survey --between \
  TRONROUT0000000000193966:0 TRONROUT0000000000195660:1
```

Add `--support-visit "$MANIFEST"` to audit [centreline support](paris-street-support.md) on the selected chain. The result retains its access and verification flags.

Open an existing root with `Streets(path)`. Advance `Search(graph, start, end, mode)` by a positive operation budget. After completion `result` is absent for unreachable pairs. Use `graph.geometry(result)` outside the bounded search to resolve the polyline.

# Invariants

Survey mode ignores direction and access. The light_vehicle and pedestrian modes require explicit evidence per link. The retained deck has no pedestrian permission field value. Even a documented direction supplies no surface guarantee. Every result identifies its directory and reports surface verification as false.

# Knowledge

[Resumable street search](../algorithms/paris-street-search.md) specifies costs, tie handling and the independent comparison.

# Reuse

The directory occupies 6,123 bytes and the three geometry pages total 6,923 bytes. The 701.536 m Allée des Cygnes chain needs two pages. A search can finish with the geometry offline. Missing or corrupt selected pages fail during resolution.

The island_chain helper resolves the three ordered source IDs of the
Allée des Cygnes against the verified archive. It checks the street name
on both sides and every projected bend. The [walk replay](paris-city-walk.md)
and [inventory](../algorithms/paris-city-inventory.md) use the same
survey result. The test renumbers nodes and rejects a moved interior point.

# Limits

The data cannot resolve grade at every shared endpoint, turning rules, pavement clearance or travel permissions across the city. The command cooks the archived extract locally. Worker integration and city-wide reachability remain open.

[^survey]: The retained block drops elevations and most traffic attributes.
[^traffic]: The original junction audit checks the separate deck record against the retained line order.
