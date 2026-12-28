---
type: Algorithm
title: Common filtering of colour and roughness
description: Use the same two sample positions and mip level for the visible channels of a detailed procedural finish.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-maps.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod]
sources:
  - id: design
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1067--separate-motion-of-the-grain-from-changes-in-filtering
    title: Separate motion of the grain from changes in filtering
  - id: feline
    resource: https://www.merl.com/publications/docs/TR2000-23.pdf
    title: Simple and Table Feline, WRL research report 99/1
  - id: sampler
    resource: https://swiftshader.googlesource.com/SwiftShader/+/refs/heads/master/src/Pipeline/SamplerCore.cpp
    title: SwiftShader texture sampler
  - id: lean
    resource: https://userpages.cs.umbc.edu/olano/papers/lean/
    title: LEAN mapping
generated: { by: "OpenAI/Codex", at: "2026-12-21T15:02:59Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a small rotation the colour of the grain can change even
with the height scale set to zero. A filter for the height alone
leaves the other channels dependent on the renderer's choice of
anisotropic samples[^sampler]. Check the channels separately before
attributing movement to a change in the surface normal[^design].

# Idea

Use the same bounded line filter[^feline] at the centre of the
pixel and at each of the four positions used to measure slopes.
Share the centre samples between colour and roughness when both
belong to one texture.

# Method

Use the [directional filter](paired-height.md) on the UV
derivatives of the square colour map. Read two trilinear samples
on opposite sides of its centre, at one computed mip level. With
a [packed plane](surface-plane.md), average the two RGBA vectors.
Use G to modulate roughness. Decode B and A into linear albedo.
On separate maps use the colour average directly and average the
two roughness samples at the same positions and level. The texture
sampler applies the [stream](surface-stream.md) floor.

# Invariants

The detailed maps use a single recipe, tile size, metric UV
transform and mip schedule. A missing map leaves the preview or
untextured material intact. The paired colour program has its own
cache key. The source selects the layout. The variant being drawn
selects whether a map is resident. The hook changes no simulation
state, seed, texture storage or uploads.

# Cost

Two explicit centre reads on packed data, four on separate data,
in place of two implicit reads. Add eight more to use paired
height samples. The shader computes the filter in each UV domain.
A hardware sampler may be faster for implicit anisotropy.

# Failure modes

Independent transforms, alpha coverage, video, non-square images
or separately resident channels require another path. Two taps
can miss a narrow feature. Small changes in translated UVs can
still move an edge. A lower temporal maximum alone cannot establish
spatial accuracy.

# Alternatives

Keep the native sampler, filter only the heights, or spend extra
storage on slope moments for specular response[^lean].

# Oracle

Use [surface budgets](../oracles/surface-budgets.md#metric-relief).
Measure two angular steps, fixed points of the wood and analytic
slope error. Compare matched room views at equal resolution before
measuring the streamed route.

# Reuse

Call `usePairedChannels(material)` from `web/surface-maps.mjs`
on an opaque standard material. For packed data install
`useSurfacePlane` with detail enabled. Use
`useMetricRelief(material, metres, 'paired')` to apply the same
filter to the heights. Install all hooks on the source before
making lighting variants. Release variants, clear maps and undo
the hooks in reverse order.

[^design]: [D-1067](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1067--separate-motion-of-the-grain-from-changes-in-filtering).
[^sampler]: [SwiftShader sampler](https://swiftshader.googlesource.com/SwiftShader/+/refs/heads/master/src/Pipeline/SamplerCore.cpp).
[^feline]: [McCormack et al., Simple and Table Feline](https://www.merl.com/publications/docs/TR2000-23.pdf).
[^lean]: [Olano and Baker, LEAN mapping](https://userpages.cs.umbc.edu/olano/papers/lean/).
