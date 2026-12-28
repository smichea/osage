---
type: Module
title: Paris boundary index
description: Build and audit the horizontal directory for Paris.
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

# Purpose

Prepare a Q20 city footprint from a separately verified local export of the Ville de Paris arrondissements dataset.

# Concepts

The southwest pilot corner anchors east and south distances in metres. Nine by nine 81 m cells form a page on the cube grid.[^grid]

# Architecture

The root stores half-open tile bounds, district totals and page coordinates, counts, byte lengths and SHA-256 digests. Both root and pages use their digest as file name.

# Interfaces

The pinned Paris Data edition uses [separate overlap accounting](../algorithms/paris-official-footprint.md).
Keep the decoded GeoJSON and metadata at the paths in assets/manifest.toml.
Run these commands from the repository root.

```sh
python3 tools/fetch-assets.py --check
mkdir -p bench/out
python3 worlds/ville-paris/official_footprint.py bench/out/paris-footprint > bench/out/paris-footprint-report.json
```

The report lists each arrondissement's reachable bytes, tile and page
counts, area and difference from the original surface field. The root
digest for the registered edition is
`cef84403771f9dfe9e2ce2d1090d17383aa60fe3bb72cf4dc00047493a220850`.
The original data and derived page database are attributed to Direction
de l'Urbanisme - Ville de Paris under ODbL 1.0.

For other strictly partitioned exports, supply the independently recorded digest, edition and licence of the approved GeoJSON export.

```sh
python3 worlds/ville-paris/city_index.py "$GEOJSON" "$OUTPUT" \
  --sha256 "$DIGEST" --edition "$EDITION" --licence "$LICENCE"
```

Open the returned manifest path with `Directory(Path(path))`. The call `lookup(x, z)` reads at most one page and returns pairs of district number and square millimetres for the containing cell. An absent cell yields an empty list. A missing referenced file raises an error.

# Invariants

The CLI requires twenty unique c_ar values with corresponding c_arinsee codes. Audit every page offline and reconcile bounds and district totals. Reachable bytes count each shared page once per touching district, so district costs overlap.

# Knowledge

[Sparse Paris footprint pages](../algorithms/paris-city-footprint.md) compares the sweep with direct clipping.[^clip]

# Reuse

The [pilot inventory](../algorithms/paris-city-inventory.md) joins decoded geometry to the verified cells and budgets shared pages per district.

Run `python3 -m unittest test_city_index test_pilot_scene` from `worlds/ville-paris`. The generated fixture has 16,391 cells in 238 pages. Its directory uses 20,236 bytes and its pages use 440,353 bytes. Reordering features with the same source identity preserves the root digest.

# Limits

The synthetic fixture uses invented districts. The registered test runs only when the Paris Data export is installed. The digest checks file identity against the supplied pin. It cannot establish provenance, licence or coverage of the woods. No terrain assets or simulation state are included.

[^grid]: The level-zero cube edge sets the horizontal cell size.
[^clip]: The district cooker provides the half-plane clip function used by the independent test.
