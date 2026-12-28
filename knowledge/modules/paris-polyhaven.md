---
type: Module
title: Paris Poly Haven input checks
description: Verify road, pavement and daylight inputs as complete sets before conversion or cache reuse.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_polyhaven.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, materials, daylight, provenance]
sources:
  - id: manifest
    title: Registered assets
    resource: https://github.com/smichea/osage/blob/main/assets/manifest.toml
  - id: footprint
    title: Paris Data source validation
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/official_footprint.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:17:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Reject incomplete attribution, duplicate records and mismatched bytes
before producing derivatives for Paris streets and skies.

# Concepts

The caller selects paths from fixed recipes. The local manifest[^manifest]
supplies attribution, licence, source and digest. As in the municipal
boundary reader[^footprint], require the expected source for each input.

# Architecture

Group manifest entries by requested path. Check each group and retain
the exact verified bytes for the encoder. The road and pavement maps
form one set. The one or two skies form another. The lossless road
reference requests only the road colour input.

# Interfaces

`verified_inputs(root, paths)` returns a mapping from relative paths
to SHA-256 hex strings paired with original bytes. Invalid records
raise ValueError. Missing files propagate the filesystem error.

# Invariants

Require one record per path, CC0-1.0, a nonblank author, the Poly
Haven asset page matching the parent folder and the content digest.
Run this check even when every derived object is already cached.

# Knowledge

From worlds/ville-paris run `python3 -m unittest test_city_inventory`.
The provenance fixture mutates eleven properties or record cases
for each of eight inputs. With the registered assets and visit,
the cache tests also exercise a duplicated road entry and a blank
overcast author against existing outputs.

# Reuse

See [road conversion](../algorithms/paris-finish-cache.md) and
[sky preparation](paris-city-daylight.md). Keep paths under
assets/polyhaven and choose them in the recipe.

# Limits

The trusted manifest supplies the author and digest. This check
cannot independently authenticate them. Input storage peaks at
about 36 MiB for two skies or 14 MiB for six texture maps before
encoder working memory. Separate sets and geometry can publish
independently.

[^manifest]: [Asset manifest](https://github.com/smichea/osage/blob/main/assets/manifest.toml).
[^footprint]: [Official footprint reader](https://github.com/smichea/osage/blob/main/worlds/ville-paris/official_footprint.py).
