---
type: Algorithm
title: Paris walking window reuse
description: Reuse an exact atlas selection between nearby physical controller positions.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, navigation]
sources:
  - id: trace
    title: Physical controller replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs
  - id: check
    title: Exhaustive walking stream comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-walk-stream.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T18:55:52Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A physical walk produces many updates between page changes. The [atlas](paris-atlas-stream.md) previously scanned every page even for a single stride.

# Idea

The maximum signed gap between two axis-aligned rectangles changes by at most the largest absolute displacement of any window edge. Reuse the last full selection while all ordinary page decisions remain unchanged.

# Method

During a scan compute the maximum of the four directed gaps for each ordinary descriptor. A nonpositive maximum means intersection. Keep the minimum absolute maximum as the movement limit. Compare every subsequent window to the original scan, including when its size changes. Recompute at equality. Check the municipal integer range and each radial landmark predicate separately on every reuse. Pass the selected set through the existing [commit and retry logic](paris-skyline-stream.md).

# Invariants

Selection caching never implies residency. A failed transfer must still be retried. The cached set stays private. The trace records initial and post-step XZ positions for each completed direction of a passing [stop route](paris-stop-routes.md), retaining the accepted tracking retry when applicable[^trace]. Reproject the actual visit positions to local Lambert-93. Preserve the visit, contact, footprint and street identities.

# Cost

One extra descriptor set and the previous window per reader. A hit checks four coordinates, the municipal range, landmarks and the existing selected set. Misses scan all descriptors. The four original Passy XZ traces occupy 2,344,834 JSON bytes. Version two adds foot elevations for [walking camera checks](paris-walk-views.md), increasing the trace to 3,442,397 bytes. This optional diagnostic cost is separate from atlas buffers.

# Failure modes

Measuring displacement from the previous tick can accumulate drift. A stationary window on an exact boundary can trigger repeated scans. Tests use local reads and wait for every update. They do not measure display rate, network backlog, GPU memory, long-term residency or pedestrian access.

# Alternatives

The [survey itinerary](paris-survey-stream.md) samples a projected line at fixed distances. It does not include physical deviations, retries or the actual return trajectory. D-581 compares exhaustive selection at controller cadence.

# Oracle

From worlds/ville-paris run `python3 -m unittest test_city_walk test_city_inventory test_city_skyline` with the registered municipal data and the pinned Passy visit. The [walk command](../modules/paris-city-walk.md) also exports optional traces. Pass the inventory path and trace path to `node visit/route/check-city-walk-stream.mjs`.

Across four directional runs at 60 Hz with a 70 m half-width, 60,455 positions plus initial loading required 215 full scans and 60,241 reuses. All visible digest lists and current cells agreed with exhaustive tests[^check]. Fresh readers agreed at each of 18 selections including the first. The reader issued 27 payload reads and peaked at 1,386,614 tracked bytes, returning to zero on disposal. Separate controls exercise inclusive edges, varying window widths and the radial tower threshold.

# Reuse

Call `selectionStats()` on the skyline or atlas reader to distinguish full scans from reuses. Inspect `visibleDigests()` for the committed payload keys.

[^trace]: The replay records positions after the same walker steps that drive the support checks.
[^check]: The oracle evaluates every page predicate independently and reads municipal cell contributions from the archived pages.
