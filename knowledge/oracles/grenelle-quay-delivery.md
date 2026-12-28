---
type: Attested Computation
title: Surveyed sections on the southern Grenelle quays
description: Check pavement edges, transverse slopes and longitudinal observations separately for each bank level.
status: draft
tags: [oracle, paris, geometry, walking]
runtime: shell
parameters:
  - { name: plan, type: path, required: true }
  - { name: delivery, type: path, required: true }
  - { name: out, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_delivery.py
  receipt: [stations, access_transitions]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_quay_acquisition.py
generated: { by: "OpenAI/Codex", at: "2026-12-16T11:00:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Use the [station worksheet and delivery format](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md#station-delivery-and-acceptance).
Preserve the pavement dataset digest, feature ID and polygon index. The
height references identify individual source points in NGF-IGN69.

# Computation

Intersect each finite transect with pedestrian polygons. Measure the
distance between crossings for each candidate. Require a unique
three-point section at both ends of a one-metre station interval to
estimate a longitudinal grade. The chord between observed midpoint
samples must advance along the target displacement and stay strictly
inside one polygon. Reject contact with exterior or interior rings.
Divide signed height change by observed horizontal distance in Lambert-93.

The [deck intersection test](../algorithms/quay-deck-spans.md)
uses the projected road faces from the acquisition worksheet.
Require identified surveyed or classified heights at the original
seven centre crossings and where a candidate intersects the deck.
Check the observation locations and the chords used for grades as
well. The station worksheet and raster observations retain distances
from the first transect endpoint. A candidate reports its own
distances from the first pavement crossing.

# Checks

The first nine lower transects overlap the projected deck.
Check 2,010 original mesh queries at the first ten lower stations
and compare the exported geometry with the worksheet.

A synthetic four-metre pavement has 2% transverse and −3% longitudinal
slope. Shift its second observation to 1.1 m and check the denominator.
A hole, a different polygon, a repeated or reversed point, a missing
section and a skipped station each prevent the estimate. Empty delivery
on the cached worksheet leaves 200 intervals unresolved. The result
cannot establish a continuous accessible path or a connection to the visit.

# Published access anchors

The [worksheet generator](https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_acquisition.py)
traces the chord from the walk to the quay support separately on the
road, quay and server grid. Retain the winding and barycentric height
of every incident triangle in the manifest datum. Check endpoint cells
independently of open intervals. The [archived example](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md#published-access-anchors)
has a missing final grid cell on the upper approach and two road faces
1.60 m apart on the lower approach. Neither supplies a surveyed port floor.

# Access profiles

Use [ordered height observations](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md#surveyed-access-profiles)
from a replayed model tie to the station-zero midpoint. Require distinct
consecutive orders and level evidence throughout. Check each chord
inside the same pavement polygon and keep source-qualified endpoint
IDs. Compare the first shot with the actual supporting mesh height by
subtracting capsule clearance. Report vertical differences for review
even when the horizontal match is close.
