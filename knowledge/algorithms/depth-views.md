---
type: Algorithm
title: Reusing a static object's colour and depth through camera motion
description: Reproject a local view of a distant opaque mesh and retain the mesh until its view is ready.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/depth-views.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, holograms, browser, depth]
sources:
  - id: lights
    title: Three r187 object visibility and light selection
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/WebGLRenderer.js
  - id: lightcopy
    title: DirectionalLight copy in Three r187
    resource: https://github.com/mrdoob/three.js/blob/r187/src/lights/DirectionalLight.js
  - id: layers
    title: Gernot Schaufler, Per-Object Image Warping with Layered Impostors
    resource: https://www.cs.princeton.edu/courses/archive/spr01/cs598b/papers/schaufler98a.pdf
  - id: coverage
    title: Three.js r187 Material
    resource: https://threejs.org/docs/pages/Material.html
  - id: target
    title: Three.js r187 RenderTarget
    resource: https://threejs.org/docs/pages/RenderTarget.html
  - id: simplify
    title: meshoptimizer 1.1.1
    resource: https://meshoptimizer.org/
generated: { by: "OpenAI/Codex", at: "2026-12-22T04:51:05Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A small part of a view can cost hundreds of thousands of triangles.
Replacing it with a flat picture loses its ordering against intervening
objects. Capturing it repeatedly while turning can shift work into
the most latency-sensitive frames.

# Idea

Build a local [hologram](../modules/osage-hologram.md) for a single
distant object. Reuse a perspective image of colour and depth until
the projected motion due to translation becomes too large. Depth
supports parallax and intersection with real geometry[^layers]. This
is a single visible layer. The native incoming-light probes and the
server's stream remain separate.

# Method

Use the main camera's layer mask for the private capture[^lights]. Keep
the source's static mask. Flatten the listed lights into world
space, preserving their layers and visibility through their
ancestors. Remove cloned descendants[^lightcopy], including any bulbs or
other listed lights. Store the camera mask with each successful
image. On a mask change, compare membership of each visible
light in the two masks. Expire the image if any membership
differs, even on a resize. Otherwise update the remembered mask
without recapturing. Different images can have different ages.

Use the world bounding sphere with radius R. Choose the visible mesh
when the eye distance D is at most twice R, below a caller's limit or
the projected diameter exceeds a threshold. Estimate pixels per world
unit with half the drawing height times the vertical projection scale
divided by D − R. A fixed field of view and a stationary eye give the
same estimate through pure camera rotations.

Capture at most one eligible object per update. Aim a square camera at
its centre, with near and far D ± R. Use the tangent cone plus 4% padding
to set the width W at the sphere centre. Render the source material
and fixed lights over transparent black into an sRGB colour texture
with mipmaps and an unfiltered depth texture[^target]. Use 128 pixels
per side through 64 projected pixels and 256 above. Retain the larger
allocation until disposal.

In the captured basis let the current eye be (x, y, z), with origin at
the sphere centre and +Z towards the original eye. Reuse the image
while z > R and the nominal pixel estimate of the following displacement
fits the configured limit.

```text
R (D hypot(x,y) + |D − z| W / sqrt(2)) / ((D − R) z)
```

This bounds displacement in the original centre plane, using the
plane's half diagonal for the maximum radius and R for maximum relief.
The conversion to pixels is approximate off axis. In the fragment
shader reconstruct relief from perspective depth, move along the
current ray, reproject into the capture and read depth again. Scale the
current fragment's view distance by 1 − relief / z before projecting
it into the main depth buffer. For transparent background samples
use centre depth. Unpremultiply colour after filtering. Use
alpha-to-coverage[^coverage] with multisampling and preserve destination
alpha, or discard below half coverage without multisampling.
Bind the destination before calling `draw`. An alternate target
uses the original meshes. If the canvas attributes are missing
at construction, or the context is lost later, suspend captures
and expose the originals. Invalidate retained images on loss and
restoration. Resume only with valid attributes, updating the
coverage define and blending mode for the restored canvas.

With `reuseOnResize`, an unexpired 128-square view may stay visible
while waiting for a 256-square capture. Keep it only if the worst
projected texel spacing on the capture plane is at most one pixel.
Let E be the current eye, V the current camera's positive Z axis,
both in the capture frame, h = W/2, N the current capture width in
texels and f the focal length in drawing pixels.

```text
depth = dot(E,V) − h (|V.x| + |V.y|)
farthest = hypot(|E.x| + h, |E.y| + h, E.z)
spacing ≤ W f farthest / (N depth²)     for depth > 0
```

The norm of the perspective derivative is f times distance divided
by depth squared. Bound each factor over the whole oriented square.
Reject nonpositive depth. This requires a rigid perspective camera
with square pixels and a projection matching the drawing area.
The existing nominal drift test still applies independently.

# Invariants

Keep a source with alpha to coverage on its original mesh. Its
fractional alpha can be stored in a single-sample capture with
unscaled RGB, which would brighten the filtered edge on division.
A conventional opaque source with a hard alpha test is eligible.
The proxy can still use multisampling on the destination canvas.

Keep source geometry, materials and transforms unchanged. A missing
or expired image falls back to the source if another object already
used this draw's capture. The default does the same for undersized
images. When reuse is enabled, refresh the first waiting image only
if no object needs a missing, expired or too coarse view. Invalidate
before modifying a capture and expose the source if the write fails.
Disable the pass for shadow maps,
other render targets, logarithmic or reversed depth, non-perspective
views, XR and tone mapping. Restore source visibility on suspension,
invalidation, context restoration and disposal. Release owned resources
only. A pure rotation can expose a previously unseen object, but
cannot stale a valid image.

# Cost

With an unchanged camera mask each image needs one mask
comparison. A change can require inspecting all listed lights
and their ancestor visibility per image. A subclass that ignores
the non-recursive copy flag can still allocate temporary children.

Up to sixteen views. A 256-square target needs 611,668 nominal bytes
with four-byte depth and four-byte colour including mips. The maximum
is 9,786,688 bytes before driver costs. Each warm object draws two
triangles with two point depth reads and filtered colour. A refresh
also submits the full source offscreen. Each draw checks all admitted
sources. One update per frame limits counts, with no bound on elapsed
time for shader compilation or GPU upload. Reuse adds a camera check
per draw and a projected spacing test per unexpired undersized view.
It uses the same allocations and can postpone a density upgrade
indefinitely if other views keep expiring.

# Failure modes

A newly exposed surface may have no sample. Thin objects can use depth
from the wrong side of an edge. Refilling many expired images can
cause switches between geometry and captures. Fixed lighting, clear
air, stable world transforms, an opaque background and exclusive
control of source visibility are required. The drift threshold cannot
guarantee equal pixels or prevent disocclusion. A small projected
texel on the centre plane can still lose detail at a silhouette or
on displaced surfaces. Expect more transient colour errors when
keeping smaller captures through a resolution increase.

# Alternatives

[Crossed images](grenelle-bridge-trees.md) can retain more full
geometry in large buffers. Simplified indexed geometry[^simplify]
retains real depth and requires no periodic view refresh. A flat
control reuses the same capture without the ray correction or depth
write. It still allocates depth to isolate the shader change.

# Oracle

The [browser module check](../oracles/render-modules.md) compares
selected lights and a partial disocclusion on a lateral move
at a resolution change. A one-pixel drift threshold still allows
incorrect occlusion on a narrow exposed strip.

```sh
node --test crates/osage-hologram/web/depth-views.test.mjs worlds/ville-paris/visit/route/check-bridge-trees.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-depth "$LIVE/receipt.json"
```

Use the [S6 walk](../oracles/paris-s6-draw.md) D-830 dressed recording
(manifest `788e24d3…`, receipt `831faad8…`). The browser compares eight
views per size, one twelve-step return segment between stations 38 and
39 and a short rotation after settling. Check unchanged full-geometry
reference hashes across every method, unchanged canvas alpha, refresh
budget and return to the exact original orientation. A box partly
through a wall tests both depth orders. The flat version loses its
front face and the corrected one matches the reference in both cases.
Full measurements and limitations are in
[the rendering programme](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#depth-views-on-the-bridge-d-1027).

The `resizes` array in `bridge-depth.json` records four increases
from 540 lines at fixed viewpoints, including a full-geometry control
at the new height. Compare every frame through the first draw with
no refresh. See [the peak work and colour errors](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#depth-views-during-a-resolution-increase).

# Reuse

Call `depthViews(renderer, sources, lights, options)` once per fixed
group. Call `draw(camera, drawingBufferHeight)` before the main colour
pass, `draw(null)` before other passes, `invalidate()` before
changes to the lights or their ancestors
and `dispose()` on teardown. The visit selects ordinary daylight with
`bridge-trees=hologram` or the matched `bridge-trees=flat` control.
Both opt into `reuseOnResize`. The library default is false.

[^layers]: [Layered impostors](https://www.cs.princeton.edu/courses/archive/spr01/cs598b/papers/schaufler98a.pdf).
[^target]: [Render targets](https://threejs.org/docs/pages/RenderTarget.html).
[^coverage]: [Material coverage](https://threejs.org/docs/pages/Material.html).
[^lights]: [Three r187 light selection](https://github.com/mrdoob/three.js/blob/r187/src/renderers/WebGLRenderer.js).
[^lightcopy]: [DirectionalLight copy](https://github.com/mrdoob/three.js/blob/r187/src/lights/DirectionalLight.js).
[^simplify]: [meshoptimizer](https://meshoptimizer.org/).
