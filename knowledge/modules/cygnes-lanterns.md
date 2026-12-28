---
type: Module
title: Cygnes parapet lanterns
description: Fit four lamps to the island staircase and light nearby walkers, stone and vegetation at night.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-lanterns.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
sources:
  - id: point
    title: Three.js r187 point light attenuation
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_pars_begin.glsl.js
  - id: direct
    title: Three.js r187 direct light
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_fragment_begin.glsl.js
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:21:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Make the [island staircase](../algorithms/cygnes-stairs.md) legible in
dry and rainy night views without adding lights to the entire route.

# Concepts

The [shop irradiance map](../algorithms/passy-shop-light.md) fits a
horizontal diffuse surface. The stair bevels, wall faces and wet paving
also need changing normals and view-dependent highlights. Use the same
attenuation[^point] and physical direct lighting[^direct] as four
standard point lights, restricted to selected materials.

During [twilight](../algorithms/passy-hours.md#twilight) the glass
and the shared energy uniform fade together, including on walkers.

# Architecture

Read the two top edges of each parapet. Interpolate the midpoint
of the 160 mm cap at 24% and 83% of the way downhill. Use the same
four translations for a batch of turned posts with eight uprights
and a batch of tapered opaque glass panes. The foot extends 25 mm into
the inclined stone. Position each light 1.455 m above its foot.

Transform the four world positions into view space. Within 7.5 m,
use inverse-square attenuation with the standard smooth cutoff and
a warm colour scaled by 15. Evaluate the standard direct term after
the existing lights on the path, walls, island ground and grass.
Preserve the [wet material](../algorithms/grenelle-rain-cover.md)
hook so the glass and the stone respond independently.

# Interfaces

The visit supplies the wall and receivers after fitting the verge.
Restore the previous materials before each preset change. Select
night variants only after setting the paving wetness. The visit
owns teardown on abort.

After the local and district pose updates, check visible walker roots
attached directly to the scene. Bind their skinned standard materials
within 10 m of any lamp. The 2.5 m margin beyond the light cutoff
allows for the distance from the root to the head and limbs. Only
traverse a rig on entry. Remember each original mesh material so
another clone sharing the outfit can stay unlit. Restore it on
hiding, departure, preset change or teardown. The variant calls the
existing outfit shader hook before adding the lamp uniforms.

# Invariants

Require the pinned 32 risers and wall layout. Leave contacts and
source meshes unchanged. Reuse a night clone per source material.
Release both batches, geometry, materials and cached variants once.

# Knowledge

The [night comparison](../oracles/grenelle-route-geometry.md#island-lanterns)
isolates the four static receivers and compares against global lights.
The [walker comparison](../oracles/grenelle-route-geometry.md#walkers-under-parapet-lanterns)
repeats this for the local avatar, district player and passer.
[Moving shadows](../algorithms/cygnes-lamp-shadows.md) affect only the stair and parapet materials.

# Reuse

Refit cap indices and dimensions before using another access layout.
Verify shader hooks against the installed Three.js release. Budget
two draws per visible pass and up to four local evaluations per
night fragment on the selected meshes.

# Limits

The fixtures and intensity are illustrative. No wall occlusion,
light spill onto other structures or photometric calibration. The
root margin assumes a human-sized rig and a stable mesh hierarchy.
The wall can leak light onto nearby grass. No hardware time measured.

[^point]: Three.js [attenuation](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_pars_begin.glsl.js).
[^direct]: Three.js [direct lighting](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_fragment_begin.glsl.js).
