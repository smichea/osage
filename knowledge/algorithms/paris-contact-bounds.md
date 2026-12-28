---
type: Algorithm
title: Paris contact bounds
description: Prune static capsule and endpoint queries while preserving source face order.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-clearance.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, geometry]
sources:
  - id: replay
    title: Street capsule replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs
  - id: control
    title: Exhaustive triangle comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-clearance.mjs
  - id: fixtures
    title: Contact obstacles and boundary cases
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-walk.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T21:09:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The offline [street replay](../modules/paris-city-walk.md) checks straight capsule sweeps against static contact faces. The first face for which separation fails and the number of preceding candidates are part of the evidence. A spatial sort can change both.

# Idea

Build a hierarchy over contiguous runs of up to eight faces in contact file order. A disjoint parent rules out every enclosed face without reordering witnesses.

# Method

Reuse the original Float32 contact vertices and triangle boxes. Store six binary64 extrema per group in a packed array. Repeat until at most eight top-level boxes remain. Visit children in increasing index order. Reject only strict non-overlap on at least one axis. Test individual leaf boxes with three.js Box3. For an endpoint, enclose each sphere in a guarded query cube before the original box distance and nearest-point tests.

Record ordered ranges per shape name during construction. Resolve a support face in the first range containing its local index, including when names repeat. The two stop paths[^replay] use this lookup for their plane normals.

# Invariants

Every parent encloses its children. The last group can be partial. A query touching an upper or lower bound survives. The [triangle separation](paris-grade-clearance.md), [endpoint obstruction](paris-endpoint-clearance.md) and independent physics probes retain their existing tolerances.

# Cost

Construction takes linear work. On Passy the extra packed bounds occupy 88,512 bytes for 12,892 triangles. This excludes the name map, JavaScript allocation overhead and the original face data. Lookup scans the number of shapes sharing a name. Traversal can still visit every face.

# Failure modes

A mesh interleaving distant faces can defeat pruning. Rebuild the index after a geometry change. The static check cannot establish pedestrian permission or dynamic clearance.

# Alternatives

The [floor index](../modules/paris-street-support.md) bins projected triangles in two dimensions. The [object ray hierarchy](instanced-object-rays.md) supports transforms and repeated models. This index covers one fixed contact mesh.

# Oracle

From worlds/ville-paris run `python3 -m unittest test_city_walk` with OSAGE_SKYLINE_VISIT pointing to the pinned Passy manifest. The exhaustive control[^control] shares only the narrow separation test with the sweep under comparison. Check original and adjusted paths, both stop profiles, both endpoints and support planes. Count internal and leaf box tests through the first failing witness. Compare five alternating timed batches without counters after one instrumented batch. Synthetic cases[^fixtures] include boundary contact, coincident walls, duplicate names and an incomplete final group.

The Passy run checked 25 street profiles, the obstructed direct chord and both continuous stops. Across 43 original and raised paths, every separation result matched. Box tests fell from 22,983,100 to 159,552 including internal nodes, a 99.31 percent reduction. Median sweep time fell from 1,300.16 to 43.49 ms. Building all triangle records and the hierarchy took 100.86 ms. The batch timings exclude construction, endpoint queries, the player controller and rendering. The shared machine was also running the local district endurance test.

# Reuse

Build one index per static mesh with triangleIndex. Use contacts for an inclusive box query and supportFace for a named local triangle. Do not retain the index across contact revisions.

[^replay]: The original direct chord and both continuous approaches remain separate.
[^control]: The reference iterates all triangle boxes in source order.
[^fixtures]: The obstacle tests also exercise independent Rapier casts.
