---
type: Module
title: Paris terrain input plan
description: Budget native samples and separate catalogued terrain from unverified locations.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_terrain_plan.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, terrain, geometry]
sources:
  - id: city
    title: Paris Data arrondissements
    resource: https://opendata.paris.fr/explore/dataset/arrondissements/information/
  - id: sampler
    title: Local IGN request builder
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_mnt.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:36:45Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Budget Q20 terrain acquisition against the [registered city](paris-city-index.md) and produce offline input plans for matching local IGN catalogue records.

# Concepts

The municipal export[^city] identifies occupied cells. The local IGN record identifies one catalogue tile and supplies the reference lattice. A slot is a possible 2,000 by 2,000 sample tile on this lattice. Its offset is measured in tile widths east and south of Grenelle.

# Architecture

Verify local digests, the visit frame and the IGN request through the original sampler[^sampler]. Build the municipal index and [merge sample windows](../algorithms/paris-terrain-windows.md). Preserve source attribution in the report and in the catalogued plan.

# Interfaces

From `worlds/ville-paris` with the visit manifest and registered Paris Data installed, run

```sh
export OSAGE_MNT_CATALOGUE=../../bench/out/grenelle-route/altimetry/lidar-tile.json
python3 city_terrain_plan.py "$OSAGE_SKYLINE_VISIT" "$OSAGE_MNT_CATALOGUE" "$OUT"
python3 -m unittest test_city_terrain_plan
```

Optionally add `--inventory FILE SHA256` for a separately reviewed local WFS metadata collection. The supplied digest pins this input. The original Grenelle record remains mandatory. The report's `metadata_query` describes a bounded WFS request covering the centres of all slots. The tool never sends it. See [catalogue matching](../algorithms/paris-terrain-catalogue.md).

Read `terrain-plan.json` in the output directory. Each slot contains half-open local pixel boxes in left, top, right, bottom order. Only a catalogued slot names a digest-addressed plan file. Use it with `quay_mnt.py PLAN --requests FILE` for offline request generation or with [city_terrain.py](paris-terrain.md) and a matching local receipt. The plan contains no station transects.

# Invariants

Every occupied cell includes its surrounding samples. District and wood controls identify required slots. The reserved status `unverified` carries no inferred request URL. The tool performs no acquisition.

# Knowledge

See [sample windows](../algorithms/paris-terrain-windows.md) for the union comparison and scratch estimate.

# Reuse

Use the district table to identify the catalogue records needed for a district. Shared slots may belong to multiple districts.

# Limits

With the Grenelle record alone, 139 slots remain extrapolations. A caller-supplied digest establishes byte identity only. Review the origin and licence independently. Local metadata establishes neither raster availability nor coverage, licensing of a response, traversability or route quality. The plan covers whole cells, including outside portions of boundary cells and water.

[^city]: The registered edition supplies all twenty arrondissements.
[^sampler]: GetMap parameters come from the pinned local catalogue feature.
