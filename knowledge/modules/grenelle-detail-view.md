---
type: Module
title: Grenelle fine detail
description: Resolve a double-width and double-height view in linear light while preserving the browser visit fog.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/detail-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, anti-aliasing]
generated: { by: "OpenAI/Codex", at: "2026-12-25T22:25:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Inspect small windows, rails and roof edges in the WebGL visit. The optional Détails fins checkbox leaves ordinary quality as the default.

# Concepts

The default browser canvas already requests multisampling. Increase shading density as well as silhouette coverage. Render the scene once at twice the drawing buffer dimensions, keeping the camera and walker level selection constant. Average the four resolved colours in linear light.

# Architecture

Three.js 0.187.0 applies fog after the output colour conversion. Ordinary offscreen targets change that blend. Use the renderer's display target flag (isXRRenderTarget) to select the same shader output and fog uniforms as the canvas, without starting an XR session. Request RGBA8 storage explicitly to avoid double encoding. The screen triangle uses four texel fetches, sRGB decoding and the canvas output conversion. Preserve call statistics across the resolve.

# Interfaces

The optional `walk-reconstruct=bounded` visit setting routes
the reduced moving view through [spatial reconstruction](../algorithms/spatial-resolve.md)
while keeping the full canvas. With normal motion reduction
enabled, `linear`, `centre`, `cross` and `cubic` select its
comparisons. The [limited tangent filters](../algorithms/limited-hermite.md)
use `walk-reconstruct=hermite` or `walk-reconstruct=adaptive`.
With `walk-reconstruct=turn` the [turn filter](../algorithms/turn-resolve.md)
can use one earlier observation from the same eye. It falls
back to adaptive Hermite when walking changes the eye. Clear
history on direct drawing, changes of condition, visibility,
context or motion control.
The ordinary path still resizes the canvas. After changing the
size or pixel ratio, check the physical viewport. If it differs
from the canvas, reselect the default target. This keeps both
axes aligned before and after a reflection at fractional ratios.
After finalising the camera, decide whether to reduce the view
before preparing vegetation and actors. Use the resulting canvas
height for a resize. For a fixed display use the physical source
height from `getSourceSize`, falling back to the canvas height
when reconstruction is unavailable. This applies on the first
turn and on the first draw returning to full size.
At rest, return to the selected detail setting. The separate
moving pass never supersamples its source.

With the same motion checkbox, `walk-motion-budget=60` or
`walk-motion-budget=30` requests a local time budget of
1/60 or 1/30 second. It enables [resolution feedback](../algorithms/motion-resolution.md)
and defaults to the adaptive colour filter. An explicit
reconstruction filter still takes precedence. The dedicated
half-scale opening experiment keeps its fixed size. Pause
feedback on release, reset on context or control changes,
and release the queries on abort.

When this controller is installed and the [viaduct profiles](viaduct-profiles.md)
are active, choose column geometry with [pose retention](../algorithms/pose-retention.md).
In particular the visit can draw the intermediate grid both before
and after a 50% trial without inheriting the latter's coarse levels.

For a fixed canvas resolver with these profiles, the optional
`walk-detail=stepped` brackets the main view with a shared
[density step](../algorithms/pose-retention.md#reuse). Start
from the physical display dimensions. When the canvas dimensions
change, reset just the main camera's density before its first draw
at the new size. Retain the pose history. A separate double-size
target uses its actual density without prolonging the decline
on the first moving draw. If the resolver refuses the selected
grid, discard its step and present the fallback at canvas size.
Without a resolver, keep the existing resize path.

Bind the control and visit abort signal once per renderer. Supply the scene, camera and motion reduction flag for each frame. Bypass the extra pass during reduced motion rendering. Release the attachments on deselection, oversize or abort.

# Invariants

At most 2,073,600 output pixels and both doubled dimensions within texture and renderbuffer limits. Restore the canvas target and statistics mode even on failure. Keep the original day and daylight audit settings unless using the dedicated sampling probe.

# Knowledge

The [motion viewport check](../oracles/render-modules.md#motion-viewport)
compares the height used for projected detail with the actual
scene height on each recorded draw.

The [sampling trial](../oracles/grenelle-route-geometry.md#grenelle-sampling-trial-2026-12-16) compares the canvas with a separate triple-resolution reference. The [river mirror](grenelle-river-light.md) can render inside this pass.

# Reuse

Confirm the display output path again on three.js upgrades. The probe checks the two fixed architecture crops using an independent CPU resolve.

# Limits

Four times as many shaded pixels plus a screen draw. At 720p, four colour samples and four depth samples at four bytes each plus resolved colour and depth can require about 141 MiB before driver overhead. Browser implementations vary. The mode targets inspection and carries no frame-time guarantee. It cannot remove motion judder or correct undersampled mirror contents.
