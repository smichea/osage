---
type: Algorithm
title: Passy roof profiles
description: Vary the cabin silhouette per slot without splitting the convoy batches.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, traffic]
sources:
  - id: instances
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js
    title: Three.js r187 InstancedMesh
  - id: targets
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLMorphtargets.js
    title: Three.js r187 WebGLMorphtargets
generated: { by: "OpenAI/Codex", at: "2026-12-20T02:23:13Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Paint distinguishes eight [traffic slots](passy-convoy.md) but the
cars share a silhouette. Separate roof, glazing and trim batches
for two more bodies would add up to six draws.

# Idea

Generate three cabins from the same sections. Use the hatchback
as the base and select an absolute target[^targets] per slot.

# Method

Measure rear and front inset at the roof edge from the belt in
metres. Use 0.46 and 0.72 for the hatchback, 0.105 and 0.59 for
the estate, 0.74 and 0.84 for the fastback. Interpolate each
inset linearly in height. Rebuild the shell, normals, windows,
liner and bevels together. Keep the furniture and driver fixed.

The lead and followers 3 and 6 use the base. Followers 1, 5 and 7
use the estate. Followers 2 and 4 use the fastback. Allocate the
weight texture[^instances] at full capacity before clearing the
visible count. Write the slot's two weights at the same packed
index as the pose and tint on all three cabin batches.

D-800 writes the same profile index into the fourth component of
the municipal position vector for each active vehicle. The shared
[shadow](passy-car-sun.md) and [reflection](passy-car-reflections.md)
clips pick the rear and front slopes above. The detailed route has
no morphs and leaves that component at zero. Compare both projections
against [morphed triangles](../oracles/paris-city-passy.md#projected-roof-profiles).

# Invariants

Vertex correspondence, belt, height, chassis, axle positions
and collision geometry stay fixed. All three weights including
the base sum to one. The independent camera keeps its base car.

# Cost

The daylight convoy uses 2,256 cabin vertices per car. Two targets
each take two RGBA float texels per vertex. Three weight textures
take 288 bytes in total. The six textures carry 144,672 bytes
before padding, temporary arrays and driver overhead. Geometry
construction and vertex texture reads add work.

# Failure modes

Allocating after the first departure can leave too few weight
rows for returning cars. Assigning weights by packed index can
change another car's roof on departure.

# Alternatives

A shear also moves the seated driver. Separate batches avoid
vertex texture reads but require extra draws.

# Oracle

The [Passy checks](../oracles/paris-city-passy.md#daylight-car-glazing)
compare side silhouettes and restore the street view after forcing
all slots to the base. The geometry test verifies the belt,
interior clearance, unit normals and slot reassignment.

# Reuse

Retain identical panel order across profiles. Recheck the rear
headrests and dashboard when increasing either inset.

[^instances]: Three.js [InstancedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js).
[^targets]: Three.js [WebGLMorphtargets](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLMorphtargets.js).
