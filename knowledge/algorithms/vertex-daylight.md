---
type: Algorithm
title: Vertex daylight for matte scenery
description: Approximate physical lighting at the vertices of plain surfaces under ambient, hemisphere and directional lights.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/vertex-daylight.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, lighting, browser, performance]
sources:
  - id: standard
    title: Three.js MeshStandardMaterial
    resource: https://threejs.org/docs/pages/MeshStandardMaterial.html
  - id: lambert
    title: Three.js MeshLambertMaterial
    resource: https://threejs.org/docs/pages/MeshLambertMaterial.html
  - id: vertex
    title: Godot spatial shader render modes
    resource: https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/spatial_shader.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T18:20:51Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

After [culling pedestrians](skin-visibility.md), daylight on the
opaque street can take most of the time on a software renderer.
The reference standard material[^standard] evaluates the physical
model for each fragment. Diffuse lighting alone[^lambert] loses
the view-dependent response.

# Idea

Use the vertex lighting trade-off[^vertex] on matte surfaces with
explicit planar normals. Evaluate the standard light equations once
per vertex and face orientation. Interpolate the resulting linear
radiance before tone mapping and display conversion.

# Method

Clone a plain Three.js r187 standard material. In the program hook,
keep the original shaders for a scene environment, active shadow
maps, probes, grids, area lights, spots, point lights and sun lights.
Use vertex daylight for directional, ambient and hemisphere light.

After vertex colour, normal and view position are available, set up
a rough, nonmetallic dielectric with 0.04 reflectance at normal
incidence. Include the renderer's physical equations, DFG lookup
and light accumulation chunks. A plane with a constant normal needs
no additional roughness from normal derivatives. Sum direct diffuse,
indirect diffuse and direct specular terms. For two-sided surfaces
compute the reverse orientation as well. Choose the correct varying
per fragment from the facing bit. Keep the existing clipping, depth,
emission, output transforms and fog. Use a distinct program cache key.

# Invariants

The caller keeps the original material. Reject textures, metallic,
glossy, transparent, wireframe, derivative-normal and custom shader
materials. The minimum roughness of 0.6 is a local admission threshold.
Do not change features after construction. Keep coverage and geometry
identical across the two paths. This option is independent of actor
presentation and the simulation.

# Cost

For V shaded vertices, L lights and F fragments, light accumulation
moves from O(FL) to O(VL) plus O(F) interpolation and output. A
double-sided surface evaluates both orientations and sends two RGB
varyings. The lookup uses the existing renderer texture. Compiling a
second program takes extra time and memory.

# Failure modes

A broad highlight can peak between vertices. Glancing angles, large
faces and spatially varying normals can show interpolation error.
Small triangles or many lights can make the extra vertex work costly.
This hook depends on Three.js shader chunks. Recheck the insertion
points, light equations and the fallback paths when upgrading.

# Alternatives

Keep standard shading on detailed surfaces and under untested light
conditions. Lambert can be cheaper than physical shading but loses
specular response. Unlit colours do not follow the moving sun.

# Oracle

The [street daylight comparison](../oracles/walking-crowd.md#street-daylight-20-december-2026)
checks RGB differences on covered pixels, alpha, a point light,
synchronized frame cost and a separate paced decision.

# Reuse

Call `vertexDaylight(source)` on eligible scenery with explicit
normals. Assign the result to the mesh and dispose it when no longer
needed. Restore the original material when leaving this quality mode.

[^standard]: [Three.js MeshStandardMaterial](https://threejs.org/docs/pages/MeshStandardMaterial.html).
[^lambert]: [Three.js MeshLambertMaterial](https://threejs.org/docs/pages/MeshLambertMaterial.html).
[^vertex]: [Godot spatial shader render modes](https://docs.godotengine.org/en/stable/tutorials/shaders/shader_reference/spatial_shader.html).
