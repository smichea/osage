---
type: Module
title: Paris skyline loader
description: Load distant geometry independently of the detailed visit.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_skyline.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, geometry]
sources:
  - id: batch
    title: Three.js visit batches
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/building-batches.js
  - id: cook
    title: District cooker
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/cook-pages.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:19:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Prepare and load distant building geometry without launching a visit.

# Concepts

The [boundary directory](paris-city-index.md) supplies high-level bounds. A separate skyline root pins its visual source and lists independently compressed geometry pages.

# Architecture

The Python cooker reads a pinned visit manifest and its GLB through the district decoder.[^cook] The [Three.js reader](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs) batches selected geometry[^batch] and records source index ranges on each mesh.

# Interfaces

For a standalone editor, call `await view.reload(directoryDigest, windowXZ)`
on the handle from `loadCitySkyline`. Keep both revisions in the
same store. A successful swap returns true and updates skylineBounds.
A superseded read returns false. Errors reject and preserve the old
view. Survey, atlas, crossing and terrain sessions reject a skyline
swap because the other layers pin a common source. See the [resident
reload check](../oracles/paris-skyline-reload.md).

The optional [fitted bays](../algorithms/paris-wall-bays.md) use
`facades=bays` on city.html. Page buffer counts include the extra
wall corners and the per-vertex bay attribute.

For free movement, call
`loadCityAtlas({inventory, read, material, crossingMaterial, windowXZ})`
with the same reader convention as the survey stream. Its handle adds
checkpoints, reviewXZ, source attribution and a [municipal lookup](../algorithms/paris-atlas-stream.md).
Call `cell(x,z)` for the tile, district parts and inventoried layers.
A null result requires a window update. Use inventories built since
D-558 to obtain the review targets.

For the [survey stream](../algorithms/paris-survey-stream.md), call
`loadCitySurvey({inventory, read, material, crossingMaterial, halfWidth, start})`.
The reader receives a layer directory, content-addressed filename
and optional abort signal. The inventory itself uses the empty layer.
Distances are metres. Start defaults to zero. Attach the returned
group once. Use `at(distance)` for XZ, await `move(distance)` before
committing a view, and ignore null results. The handle exposes name,
length, snapshot and dispose. The survey uses the island route in
version three inventories.

Python Skyline.meshes yields the page record, building name and decoded mesh for the [pilot inventory](../algorithms/paris-city-inventory.md). Skyline.read collects those meshes by name.

Run from `worlds/ville-paris` with a local Passy visit manifest whose filename is its SHA-256 digest plus the JSON extension.

```sh
python3 city_skyline.py "$MANIFEST" "$OUTPUT"
OSAGE_SKYLINE_VISIT="$MANIFEST" python3 -m unittest test_city_skyline test_city_index test_pilot_scene test_paging_coarse
```

Pass `loadCitySkyline` the footprint and skyline root digests, two asynchronous object readers returning Uint8Array, a local XZ window and an unlit material. The result includes a Three.js group, bounds, the Lambert origin and a disposal function. The caller retains the material.

Call `update([minX,minZ,maxX,maxZ])` on the returned object to move the window. It resolves true on success, false on supersession or cancellation by disposal, and rejects on a current read failure. The skyline page reader receives an optional AbortSignal as its second argument. Use `snapshot()` for visible page count, cumulative page reads, pending read status and current and peak position, normal and index bytes.

Call `update(windowXZ,camera)` to add [distant visible pages](../algorithms/paris-walk-views.md) using a Three.js WebGL camera in city coordinates. The local cache counters exclude this extra geometry pass.

The skyline and atlas accept a nonnegative finite `cameraPaddingM` (default zero) and support a flat Three.js ArrayCamera for [anticipating turns](../algorithms/paris-walk-turns.md). Subcameras [share a traversal](../algorithms/paris-camera-traversal.md) in batches of up to 30. Index statistics distinguish prepared boxes from individual frustum tests. The caller chooses the camera used for display.

The first camera update builds a [bounds hierarchy](../algorithms/paris-camera-index.md) for directories above 32 scene descriptors. Above 512 descriptors [preparation continues between draws](../algorithms/paris-camera-startup.md). During preparation the reader uses [temporary groups](../algorithms/paris-camera-groups.md) as they become available. Disposal cancels outstanding preparation and drops the index. The test utility `cityCameraIndex(descriptors)` exposes selection and cumulative node and box counts for an immutable directory.

The skyline, atlas and survey loaders accept an optional `cacheBytes` budget for [encoded pages](../algorithms/paris-page-cache.md). Zero disables retention. The snapshot counts external page reads. Use `cacheStats()` for hits, evictions, payload bytes delivered by external page readers and current and peak retained bytes. Directory reads are excluded.

The [walking window check](../algorithms/paris-walk-stream.md) uses `selectionStats()` for scan counts and `visibleDigests()` for the current committed selection.

To include [terrain](paris-terrain.md), supply the version two directory digest in `terrain`, a `readTerrain` function and a separate caller-owned `terrainMaterial`. The loader requires the same visit identity and projected frame. Tests explicitly enable georeferenced fixtures with `allowFixture`. The optional [river and bridge](paris-city-crossing.md) also join the same selection and commit. A failed terrain page leaves the previous building and terrain group intact.

The atlas, survey and skyline entry points accept an optional
`landmarkRange` in metres. Only [the landmark](../algorithms/paris-landmark-stream.md)
uses this additional distance. The default is 1,458 m in the pilot.
All three expose `setLandmarkNight(boolean)` for the [tower illumination](../algorithms/paris-landmark-night.md). The default is daylight.

An optional bridgeFinish callback runs on the decoded bridge before
commit. Count its verified transfers separately from the page cache.
The [streamed finish](paris-city-finish.md) owns the returned textures
and materials. Include the estimated base levels in the buffer counter
and invoke disposal on eviction or shutdown. The asynchronous
passyFinish callback receives the mesh, height, object identifier,
abort signal and transfer counter. Charge a shared finish object
once from the first admission to the last eviction. The serial
pump allows the [avenue](../algorithms/passy-aggregate.md) to
borrow the bridge colour even across partially overlapping loads.

D-683 exposes `renderRevision()` on the view. A page commit or
landmark lighting change advances the revision. An unchanged page
selection leaves it alone. The [river mirror](paris-city-water.md)
uses this for a fixed daylight scene. Callers remain responsible
for changes outside the loader.

D-692 adds `bindWalker(content)` on the atlas handle for
[shared walker positions](../algorithms/paris-walker-frame.md).
Resolve it once using the matching visit content.

# Invariants

Compare the two grid frames and verify digests before decompression. No detailed boundary page is needed. Preserve the visible selection on failure and release uncommitted geometries.

# Knowledge

[Skyline page precision and cost](../algorithms/paris-skyline-pages.md) documents the independent position comparison. [Moving skyline windows](../algorithms/paris-skyline-stream.md) covers residency, cancellation and repeated visits.

# Reuse

The [municipal replay](paris-city-replay.md) attaches the atlas to a served WebGL scene with nonblocking updates and controller poses.

The optional [island canopy](paris-city-canopy.md) uses one instanced proxy for distant camera requests and a Three.js LOD group for the complete page. Its three meshes share one material. The two near batches share vertex attributes and compact their instance matrices independently.

Pilot manifest `a58bc4c921999f12e92a20b3c43e2b79934608b69777613d3f02ded293478297` produced 39 buildings and 5,299 triangles in one page, excluding 50 other scene nodes. The optional local test checks that inventory. The two-page fixture runs without a visit export.

# Limits

The pilot boot test also opens the [official footprint](paris-city-index.md) when installed. Its 39 buildings and 5,299 triangles matched the synthetic-directory control with a maximum coordinate error of 0.00000379 m. The broader city has no corresponding geometry coverage yet. The loader has no automatic handoff to detailed geometry. Node tests inspect Three.js meshes without drawing frames. Visibility, lighting, network cost and city-wide coverage remain unmeasured.

[^batch]: The visit provides the reference for opaque mesh batching.
[^cook]: The existing cooker decodes indexed GLB meshes.
