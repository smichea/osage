---
type: Algorithm
title: Reconstructing a reduced moving view
description: Draw into a smaller viewport on a fixed WebGL canvas and limit cubic reconstruction to the four nearest colours.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/spatial-resolve.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, resolution, upscaling]
sources:
  - id: framebuffer
    title: Three.js WebGLRenderer and framebuffer copy
    resource: https://threejs.org/docs/pages/WebGLRenderer.html#copyFramebufferToTexture
  - id: bicubic
    title: Bicubic filtering in fewer taps
    resource: https://vec3.ca/posts/bicubic-filtering-in-fewer-taps
  - id: cross
    title: Microsoft, Temporal AntiAliasing, cubic sampling options
    resource: https://learn.microsoft.com/en-us/samples/microsoft/xbox-gdk-samples/temporalantialiasing/
  - id: limit
    title: FidelityFX FSR 1, EASU neighbourhood limits
    resource: https://github.com/GPUOpen-Effects/FidelityFX-FSR/blob/master/ffx-fsr/ffx_fsr1.h
generated: { by: "OpenAI/Codex", at: "2026-12-28T13:41:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Drawing fewer pixels during camera motion can soften a rail
or a window. Changing the canvas size can also stall a frame.
Rendering to an ordinary offscreen target can change fog and
make objects that distinguish the main camera by its target
disappear.

# Idea

Keep the output size and draw the scene into a smaller
viewport at the lower left. Copy the resolved display
colours[^framebuffer]. Reconstruct the full view without a
previous image. Compare cubic filtering[^bicubic], a cheaper
cross[^cross] and a cross limited to the four nearest colours
as in the neighbourhood bound of EASU[^limit].

# Method

Scale both physical dimensions and round down. When the next
integer divided by the original dimension equals the requested
scale exactly, use that integer. This recovers 1,008 rows at
70% of 1,440 without promoting the adjacent smaller scale.
An approximate scale stored at lower precision may no longer
match the original ratio. Set the logical
viewport to the chosen dimensions plus one eighth of a pixel,
divided by the pixel ratio. This keeps both r187 viewport
rounding paths on the same integer after a nested reflection.
Copy just the populated area to an RGBA8 framebuffer texture.
Restore the viewport and cover the canvas with one triangle.
Leave exposure, fog and display conversion in the first draw.

Save both the logical viewport and the physical size on entry.
[Three.js r187](https://github.com/mrdoob/three.js/blob/r187/src/renderers/WebGLRenderer.js)
rounds the former on an explicit viewport change but floors it
when returning to the canvas from a render target. Restore the
logical rectangle first. Only if rounding would differ from the
saved physical size, reselect the default target to recover the
floored rectangle. The caller owns the choice of full-size grid.

Detail selection can run before the renderer enters its small
viewport. Decide the scale for this camera first. Read the
physical source size with the same checks and rounding as the
draw. At pixel ratio 1.25, a logical 543 × 549 view has a
678 × 686 drawing buffer. At 65% the source is 440 × 445.
Applying the combined ratio directly gives 441 × 446.
Selectors running inside a draw can still use the actual
[current viewport](instance-detail.md) for each pass.

Map output pixel centres to input pixel coordinates, subtract
half a pixel and take the fractional part t on each axis. The
outer Catmull–Rom weights are `l = −t(1−t)²/2` and
`r = −(1−t)t²/2`. Combine the two inner weights into
`m = 1−l−r` with interpolation fraction
`f = t(0.5 + 2t − 1.5t²)/m`. The two axes give a three by
three grid of filtered samples.

For the bounded version fetch the four nearest values
explicitly and interpolate them at the two fractions f.
Call this central value C. Let X be the weighted sum of the
two outer samples along the central row using their weights
l and r. Let Y be the corresponding sum on the central column.
Approximate a corner by its two axial neighbours minus C.
Combining terms gives `C(mx + my − 1) + X + Y`. Before
limiting, this preserves both one-dimensional kernels on
signals of the form `g(x) + h(y)`. Clamp each channel of the
result to the minimum and maximum among the four nearest
values. Repeat the edge texels at the image boundary.

The [limited Hermite options](limited-hermite.md) keep the
same number of reads. They limit tangents before reconstructing
each axis. The adaptive option can restore some contrast on
oblique contours.
The [area option](area-reconstruction.md) integrates limited
slopes over two overlapping intervals per axis. It uses the
same four inner texels and four filtered neighbours. It has
no history and preserves the mean in display codes before
sampler and output rounding.
The separate [turn option](turn-resolve.md) retains one
additional raw source and adds two linear observations when
reprojecting the preceding view. Its spatial fallback is
the adaptive option.

# Invariants

Require an ordinary full-canvas main draw that clears colour
and depth. Reject split or scissored views, array cameras,
XR, active targets and unsupported scales. Preserve the
renderer's logical and physical viewports, clear mode and statistics mode
on exceptions. Defer disposal requested in a draw callback
until the active draw unwinds. Abort unfinished stages and
reject further draws after disposal. The camera, reflection size, input and world
clock stay with the caller. The final pass replaces colour
only. A later draw must not rely on full-resolution scene
depth.
On context loss release the copy textures and filter, refuse
new draws and wait for restoration. Recreate the pass on
the next accepted draw. A nested render that leaves a target
bound aborts the copy and returns to the default framebuffer.

# Cost

For the spatial methods, one scene draw at reduced dimensions, one framebuffer copy,
one full-size triangle and a retained four bytes per reduced
pixel. The bounded filter uses four nearest reads and four
linear reads per output pixel. Keeping the full-size canvas
also retains its original colour, depth and sample storage.
The first use allocates the texture and can compile a shader.
Viewport restoration keeps one extra vector and uses the
renderer state without a synchronous GPU query.

# Failure modes

Cubic reconstruction can overshoot high contrast edges.
Limiting prevents new extrema but cannot recover a rail
missed by the lower sampling rate. Detail selection can
change with the viewport. The extra pass and multisample
resolve may cost more than resizing the canvas, especially
when the display is large. Use an opaque sRGB scene with
standard sampling and no postprocessing that assumes a
full-size depth buffer. Recheck renderer state on upgrades.

# Alternatives

Resize the canvas and let the browser enlarge it. The fixed
canvas permits comparison with bilinear filtering, the
normalized central pair on each axis, the normalized cross
that omits four corners and the full nine-read kernel.
The low-level controls also vary the cubic coefficient,
amplify the detail over bilinear or restrict the adaptive
blend to cells with two separated diagonal pairs.

# Oracle

The [browser rendering checks](../oracles/render-modules.md)
also compare a fixed line pattern across 65%, 80% and back
to 65% on two grids. A stable total line area can still hide
a large change in local peak brightness.

```sh
node --test crates/osage-hologram/web/spatial-resolve.test.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-reconstruct "$LIVE/receipt.json"
```

Check unsupported states, fractional pixel ratios, release
and exception paths. Compare the eleven original filters and
the area filter to scalar references on a ramp, an impulse,
a diagonal and a constant. For the latter, intersect each
source cell with both intervals explicitly.
Check the reduced source against a resized canvas. Measure
display, edge and successive-frame errors on the [S6 crossing](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#reconstructing-a-moving-view-d-1076).
Time the filter separately from the whole scene. Check
thin line phases, colour stability and two oblique slopes
with independent analytic controls.
Run `node tools/check-render-modules.mjs scale oblique` for the
[two-density comparisons](../oracles/render-modules.md). Compare
peak changes at identical poses separately from changes in peak
error along a moving strip. A repeatable return to the smaller
size alone cannot detect a constant subpixel displacement.
The same browser checks include the `hermiteFlat` experiment.
[Matched display errors](resolution-errors.md) compare changes to
source resolution and to selected detail separately.

# Reuse

Prepare `spatialResolve(renderer, 'bounded')` once. If preparing
detail before rendering, pass a reusable Three.js `Vector2` to
`getSourceSize(camera, scale, target)`. It returns that vector
with physical width and height, or null with the vector unchanged
on refusal, including nested calls and calls after disposal.
Use the ordinary view dimensions on refusal. The query allocates
no texture and makes no draw. It is a snapshot. Keep the camera,
target and viewport state stable through submission. A later
draw rechecks them and can still fail or be interrupted.

Pass `draw(scene, camera, scale)` a fraction strictly between
zero and one. A false return asks the caller to draw its
ordinary view. Call `dispose()` on teardown. The lower-level
`spatialFilter` accepts a display-encoded texture with linear
filtering, no mipmaps and clamped edges.

[^framebuffer]: [WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html#copyFramebufferToTexture).
[^bicubic]: [Bicubic filtering](https://vec3.ca/posts/bicubic-filtering-in-fewer-taps).
[^cross]: [Five and nine samples](https://learn.microsoft.com/en-us/samples/microsoft/xbox-gdk-samples/temporalantialiasing/).
[^limit]: [FSR 1 neighbourhood bounds](https://github.com/GPUOpen-Effects/FidelityFX-FSR/blob/master/ffx-fsr/ffx_fsr1.h).
