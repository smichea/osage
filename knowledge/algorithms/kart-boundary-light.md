---
type: Algorithm
title: Incoming light on kart camera cells
description: Partition an instanced forest, bake the outward camera rays and selectively refresh samples affected by a moving mesh.
resource: https://github.com/smichea/osage/tree/main/worlds/kart/components/boundary-light
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, holograms, geometry, kart]
sources:
  - id: regions
    title: Regions and the light between them
    resource: https://github.com/smichea/osage/blob/main/design/05-regions-and-light.md
generated: { by: "OpenAI/Codex", at: "2026-11-29T12:00:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A kart can see thousands of instanced trees from a narrow strip of road. A tree can hide another from the camera or from the sky that lights it. The light visible from a point on the road varies with both the eye position and the viewing direction.

# Idea

Use separate partitions for the work and for the result. Geometry regions cover the forest. Only cells that the camera visits need a persistent incoming light field.[^regions] Each source mesh has one triangle hierarchy shared by all its placements.

# Method

Bisect the longest eligible axis of a region when both children are estimated to carry at most 85% of the parent’s load. A placement whose box crosses the plane appears in both lists. Keep the partition tree for tracing. A ray crosses its near child first and visits its far child only when it reaches the dividing plane. A ray parallel to a shared plane belongs to the positive side. Intersect the referenced mesh only over the local interval. Stop at the first opaque surface. Material cutouts can transmit the ray.

A miss sees a static gradient sky. A diffuse hit gathers four deterministic cosine-weighted sky samples. Each term carries the number of regions along its path. Crossing a region costs one turn, with the reflecting region counted once. Summing the terms that have arrived by a given turn evaluates the response to switching the sky on. The one-bounce shortcut traces these paths in one process. The regional solver can produce every camera-face sample with one to three diffuse reflections. It follows each requested direction through the partition and records a pass at each crossed region and a diffuse operator at each surface. Each reflection requests four incident directions. The graph terminates at the fixed sky or the bounce cutoff. Operators in a region evaluate their internal paths together. An input from an adjacent region reads the preceding turn's buffer. Each turn swaps the buffers. Dependency depth bounds the number of turns to steady state. The solver releases the graph after writing the sample. A one-bounce oracle compares the two computations at each turn. The solver runs within a single process and exchanges samples along requested rays. Independent workers exchanging reusable face grids remain an experiment.

For animation, declare a box containing both poses of a moving mesh. Record whether the original primary ray or any of its four illumination rays crossed that box before its first opaque hit. Only those samples need a new trace. An old primary ray blocked by the moving object reaches the box even when moving the object away later reveals geometry. The replay runs a separate full second bake and compares all four channels of every texel.

# Invariants

Camera cubes have disjoint interiors. The lower boundary belongs to the cube and the higher boundary belongs to its neighbour. A recorded direction points from the eye toward the scene. Radiance travels in the reverse direction. Each face stores linear RGB and the distance along its sampled ray, in metres, with negative distance for sky. The six decoded little-endian RGBA32F arrays are ordered −X, +X, −Y, +Y, −Z, +Z. The field version and dimensions are in `field.json`. Version 1 stores the arrays verbatim. Version 2 stores one hit bit per texel, in raster order, least significant bit first, followed by the four original floats of each hit. A miss regenerates the fixed sky colour for its angular texel and a depth of −1. The file suffix is `.mask-rgba32f`. The client accepts both versions.

# Cost

Pinewood's 181 exported chunks contain 26,330 placements of seven meshes with 25,237,402 unique triangles. Expanding every placement would give 86,310,020,142 triangles. A run with a target of 120 million instanced triangles per region produced 2,760 regions. Its most heavily overlapping region referenced 1.742 billion triangles. Within a region, placements are sorted spatially and grouped until the next placement would exceed the work budget. Each group gets a placement hierarchy. On Pinewood this gives 3,223 work groups and caps the largest at 119,995,697 instanced triangles. If one glTF primitive exceeds the budget, split its triangles at the median centroid along the widest centroid axis. Repeat until each fragment fits, then build its triangle hierarchy. Fragments share vertex, normal, UV and material data across all placements. Several small primitives can share a fragment within the same budget. With a one-million-triangle ceiling, the seven source variants produced 39 fragments. Instancing and partitioning yielded 41,009 regions and 1,042,119 jobs, each at most 990,513 triangles. The first camera cell at 64 directions per axis took 41.7 s to bake with this ceiling and 7.5 s with the 120-million ceiling. Its six packed faces matched byte for byte. Only spatial regions count as light turns. All seven source meshes and their hierarchies fit in memory for this test.

With four positions per face axis and 128 directions per angular axis, each face has 512 × 512 texels. Six decoded faces occupy 24 MiB per camera cell. In the starting cell, the hit mask and the original 240,640 hit samples occupy 3.86 MiB on disk. On the development laptop, one measured run built the forest in 52.1 s and baked one 9 m camera cell in 55.2 s. Process peak resident memory was 3.74 GiB. These are CPU measurements of an instanced forest. A separate [paged geometry experiment](/algorithms/paged-light-geometry.md) measures the cost of accessing a single model containing over a billion distinct triangles.

# Failure modes

Sparse angular sampling blurs fine foliage. A single depth per texel cannot represent several overlapping silhouettes. The native material composites forest coverage over the game's live background and chooses the strongest contributing forest sample for depth. Its image can differ from the CPU reconstruction. The fixed sky and the supplied geometry determine the sources. A scene exported with only trees omits illumination from the rest of the race scene. A moving zone can change its rigid transform and replace its source mesh. The replay stores two discrete states. Continuous skin deformation and movement outside the declared envelope need more work. The multi-group bake uses one diffuse bounce. The regional multi-bounce mode currently accepts static geometry.

# Alternatives

The kart's existing woods renderer draws crossed cards or streams object-centred holograms. The experiment retains cards outside the covered camera cells, during page loading and for multiple cameras. Source trees outside the bake's chunk list retain their usual representation.

# Oracle

Compare the region walk with a global placement hierarchy using the same triangle and lighting implementations. In the Pinewood starting view, 3,442 of 20,736 reference rays struck forest. Both methods agreed on colour, hit and distance for every ray. The fully sampled region paths settled by turn 126. The RMSE of the finite face table against the reference was 0.1001 in linear RGB, down from 0.1298 with three positions and 20 directions per axis. Both position and angle resolution changed. This is one view, and the comparison isolates partition and sampling errors. A batch covered 27 m of the starting straight with three adjacent 9 m cells at four positions and 64 directions per axis. Grouping the heaviest regions reduced their combined bake time from 54.8 s to 41.5 s in two laptop runs. Walking the cuts in ray order with early exit brought the three-cell total to 27.4 s in a further run. All eighteen decoded face arrays were byte-identical. The timings exclude the shared forest build. The global and regional tracers agreed on all three 192 × 108 views. The explicit boundary exchange agreed on 128 additional probes per cell at each turn. The budget regression forces a twelve-triangle source into three-triangle work groups and compares every stored surface value with the original bake. A second oracle exercises a moving occluder and its shadows. Its fixed envelope selected 3,254 of 31,104 texels for refresh. Of the 1,309 changed texels, 912 changed colour at the same hit distance. The patched field matched a full bake exactly. [Replay test](https://github.com/smichea/osage/blob/main/worlds/kart/components/boundary-light/tests/zone_replay.rs)

# Reuse

After exporting the forest chunks, run the baker with a new output directory. A JSON array of world-space cube minima can replace the single minimum as `@cells.json`. All listed cells share the forest build. The native client accepts either output through `OSAGE_KART_BOUNDARY_FIELD`. It keeps the resident camera page and reads the next page on a background task as the camera moves. A static page has one atlas. A page with changed samples and a kart-proximity trigger has one atlas for each pose. A sparse grid locates the eye. With this field selected and one active kart camera, a move across cube faces is clipped to the connected part of the baked corridor. A starting position outside the corridor is placed at the nearest interior point. One inward-facing cube draws the resident field. The card groups preserve their original variant indices when split.

```sh
cargo run --release -p osage-kart-boundary-light --features bake --bin kart-light-bake -- \
  target/woods-chunks assets /tmp/pinewood-start -4.5,-1,-4.5 9 4 128 120000000 -1,0.1,0.4
cargo test -p osage-kart-boundary-light --features bake
```

To cover an entire lap, the planner follows the physics centre line and includes both barriers, road height, crests and the given camera margins. For example this asks for the camera between one and five metres above the road and within three metres horizontally of the drivable strip. The small atlas is for verifying coverage and storage.

```sh
kart-light-bake --track-cells 9 1 5 3 > pinewood-cells.json
kart-light-bake target/woods-chunks assets /tmp/pinewood-lap @pinewood-cells.json 9 2 8 120000000 -1,0.1,0.4 --atlas-only
```

With the above settings the complete lap has 315 camera cells. Two complete packed bakes took 114.5 s and 127.9 s end to end, including geometry preparation. The latter used ordered tree traversal and peaked at 3.77 GiB resident memory. The 1,890 face files total 1,400,816 bytes, before filesystem allocation and JSON metadata. All 483,840 samples matched the previous raw encoding, whose face files occupied 7,741,440 bytes. An offscreen native run loaded these pages and drew the moving camera with SwiftShader. On a separate held view, 132 frames of the procedural scene at 160 × 90 provided nine timed samples after warm-up. Mean software frame time was 1,395 ms with the field and 955 ms with the procedural forest. Concurrent builds were running. Physical GPU frame time remains unmeasured. This resolution tests coverage and paging. The higher-resolution comparison above covers the starting straight.

The corridor uses segment-to-square distance in plan view. For camera clearance, the baker tests the actual transformed triangles of any tree whose bounding box overlaps a camera cell. The native reader requires clear camera cells because it has only the exterior field. The native paging regression delays a read while the camera crosses a face, checks that cards cover the delay, verifies the replacement transform and material, then enables a second camera to check the fallback.

Append `--exchange-bounces 2` to bake the steady field by propagating light through the regions. The report records the longest causal chain in turns and checks 128 rays against a direct recursive evaluation over the global geometry hierarchy. Adding another bounce requests up to four times as many secondary rays at surfaces. A wall-and-floor test confirms that one-bounce faces match the shortcut byte for byte and that a second bounce adds red light from the wall to 448 floor samples at unchanged depth. A local two-reflector test checks that both reflections within the same region consume one turn together, and that the neighbouring region sees them one turn later.

On the same 315-cell Pinewood route with two spatial positions and eight angular samples per axis, the regional solver took 104.4 s end to end with one bounce and 211.1 s with two. Peak RSS in both runs was 3.77 GiB. The extra reflection brightened at least one colour channel in 61,083 of 83,765 surface samples. All 1,890 hit masks and all depths matched. The two-bounce global reference agreed exactly on RGB and depth for 40,320 probes. The longest dependency chain took 203 turns. After the triangle-query change, the 315-camera-cell regression took 193.3 s. All 40,320 probes still agreed with the global reference. Visibility and depth were unchanged across the lap. Eight of the 483,840 samples changed RGB, and an additional global two-bounce trace matched every channel of all eight. Timings include building the resident forest, and other tasks were running on the same machine.

Append `--zone-replay zone.json` to test a pair of poses. The JSON object supplies a relative glTF `model`, a world-space `min` and `max`, and two `poses`, each translation XYZ, quaternion XYZW and positive uniform scale. The output field represents the second pose. Its report records touched samples, changes at unchanged depth, refresh time and the comparison with a full refresh.

A zone can supply `second_model` when its second pose has different geometry. Both transformed meshes must fit the same world-space envelope. Each field stores the raised pose and a reversible sparse `pose.delta`. Its eight-byte header is ASCII `KPD1` followed by the decoded texel count as little-endian u32. Each record is an ascending u32 texel index and 16 bytes of bitwise XOR between the two RGBA32F values. Indices span the six faces in file order. This also permits a texel to change between a sky miss and a surface hit. The reader validates the complete record stream before applying it.

The optional `kart_trigger_m` is a horizontal radius about the envelope's centre. On a changed page the kart client reconstructs both images at load time and switches the material's image handle as a racing kart enters or leaves this radius. Ghost karts do not activate the zone. Pages with zero changes keep a single image. Pose changes do not perform a disk read or retrace rays. This two-state mechanism runs independently of the crowd's individual temper and continuous movements.

The native `spectator_light_zone` example exports the game's hands-on-knees figure (5,876 triangles) and standing, waving figure (6,100 triangles), with an authored palette, above a tier. In a 0.5 m cell with three positions and 192 directions per axis, the envelope selected 81,761 of 1,990,656 samples. Recomputing them changed 8,476, including 3,373 changes of light on an existing surface. All channels matched a full recomputation. The patch occupies 169,528 bytes. The game uploads two 30.4 MiB images for this changed page. A regression switches between both handles on approach and departure and exercises a delayed page read. Another reconstructs the entire other pose from the patch and compares it with a separate bake. A fixed-camera offscreen kart run at 256 × 144 on SwiftShader selected the waving image on approach and returned to the seated image on departure.

```sh
cargo run --release -p osage-kart-native --no-default-features --example spectator_light_zone -- /tmp/stand
kart-light-bake /tmp/stand /tmp/stand /tmp/stand-field 0.75,1.15,-0.25 0.5 3 192 120000000 -1,-0.1,0 --zone-replay /tmp/stand/zone.json
```

To animate several sections of a stand, use the [independent spectator poses](/algorithms/kart-spectator-poses.md) bake and shader.

[^regions]: [Regions and the light between them](https://github.com/smichea/osage/blob/main/design/05-regions-and-light.md).
