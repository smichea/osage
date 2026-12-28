<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 19 — Reading street materials at walking speed

21 December 2026. A rendering comparison on the [common scene](../design/11-roadmap-review.md#current-priority-on-21-december-2026).
The starting point is the [S6 walk](../knowledge/oracles/paris-s6-draw.md).
Compare the same camera, geometry and output size. Record changes in
lighting separately from changes in surface finish.

## What to inspect

| Feature | Visible question for Osage | Controlled comparison |
|---|---|---|
| Opaque surfaces and glass | Can the eye distinguish painted metal, stone, asphalt and glass even within one shadow? | Freeze the exposure and camera. Move a highlight across the rail and a window. Check scale, texture repetition, grazing-angle blur and how the materials read in shade. |
| Contact and sun shadows | Do pillars, shoes and wheels appear to meet the ground without a detached dark patch? | Inspect the feet, post bases and curb through a slow turn. Separate sun visibility from local contact. Repeat inside the viaduct shadow. |
| Distant geometry | Does the street retain its shape, motion and recognizable landmarks through an approach? | Track silhouette edges and the first frame with the next representation ready. Record the worst switch at the same camera. Include work moved into reflections and view preparation. |
| Vegetation | Do branches stay in place when crossing the bridge? | Compare full geometry, simplified geometry, crossed images and colour with depth in the [D-1027 trial](../knowledge/algorithms/depth-views.md). Measure errors inside affected regions as well as over the frame. |
| Reflections | Are distant buildings stable in the Seine? Does a post in front of water stay in front? | Sweep the eye past the railing, including the screen edge. Compare still and moving water. Count the reflected pass and record missing contributors. |
| Aerial perspective | Can one tell the near railing from the opposite bank, with a continuous skyline? | Keep focal length and time fixed. Check contrast and silhouette in near, middle and distant regions, then repeat at low sun. |
| Exposure and filtering | Do signs remain legible at night? Do thin rails shimmer or disappear when turning? | Replay the same angular motion with fixed output size. Check highlights, lost dark detail, flicker, exposure recovery and internal scaling together. |

## Osage observation on Bir-Hakeim

Use the dressed S6 recording, stop 37, looking back with the orientation
from stop 38. The [capture procedure](../knowledge/algorithms/depth-views.md#oracle)
fixes the camera, participants and 1920 × 1080 drawing buffer. For the
lighting check keep the original geometry selected. Set the visit
condition to day, sun, sunset and day again. Allow the renderer to draw
twice before each read. The two ordinary day RGBA hashes were equal
(`f418469cdac1b77153d25e643baf2da2ee4b0134764dd58e84ee6143925d1506`).

| Three.js counters on this view | Day | High sun | Low sun |
|---|---:|---:|---:|
| Calls | 119 | 239 | 239 |
| Triangles | 373,744 | 755,838 | 755,838 |
| Distinct colours on a patch of foreground | 1 | 211 | 2 |
| Distinct colours on a patch of river | 1 | 845 | 772 |
| Distinct colours in a shaded part of the near foreground | 1 | 3 | 3 |

The last three rows count distinct decoded colours, with the origin
at the top left. The rectangles are respectively 280 × 180 at (820,780),
140 × 38 at (40,622) and 120 × 128 at (1150,770). For a lossless capture,
`magick identify -format '%k' 'frame.png[280x180+820+780]'` reproduces
the first count. These are diagnostics for flat patches. A shadow edge
can account for many colours without adding surface detail. Reflections
can include geometry outside the main field of view. Renderer counters
do not by themselves measure GPU time.

The [existing sunlight path](../worlds/ville-paris/visit/route/conditions.js)
makes the deck shadow, sky gradient, water reflection and depth haze
visible. These switches also change lighting and materials together.
The green foreground remains broad and uniform away from the shadow.
The near rail and underside of the structure have large areas without
visible surface variation. The far bank has conspicuous gaps. A
foreground person is absent from this view, so it cannot rate faces,
feet or clothing.

## Implication for the engine

Use the sun view as a **second** reference alongside ordinary day.
Start with consistent material scale, indirect light and contact near
the viewer. Measure the cost of the reflected scene independently.
Keep distant views eligible for [incoming light](10-incoming-light.md)
and [object holograms](09-holographic-textures.md). A cached tree cannot
repair the shading of the road or fill a missing building. Compare
surface and lighting changes on the same recorded inputs before raising
the default quality. Require the nearby walker, persistent object,
both directions and the frame and input checks in
[D-1026](../design/decisions.md#d-1026--make-one-responsive-credible-scene-across-pcs-the-next-priority)
for a hardware claim.

## Correction and separation of lighting effects

The green patch in the first recording is a geometry issue. The
[original bank](../knowledge/oracles/grenelle-route-geometry.md#s6-paired-views-results-before-grading)
at −0.82 m covered the physical deck at −1.14 m by 32 cm at Passy.
The [graded bank](../knowledge/oracles/grenelle-route-geometry.md#s6-passy-grading-results)
clears the road by 2 cm. Keep the first recording for the
[matched reflection cost](../design/07-city-scale-quality.md#geometry-in-the-river-reflection-d-1029).
Judge road appearance on the graded geometry.

Use the graded S6 manifest `6a9de9a9…` and the 58-stop receipt
`87ac026a7a8c72740a66607fbb150cb2b8c7a03ad4f4b584452ffdf7d327b742`.
In the browser sampling view select original trees, reduce motion
and freeze walkers. Use SwiftShader and a 1920 × 1080 drawing buffer.
Use the orientation of 38 from 37 in sun, then the recorded eyes and
orientations at stops 6 through 9 in night. Keep material assignments,
camera and geometry fixed for each comparison. Draw twice and read
the full RGBA reference. Zero one property, redraw and restore before
the next pair. Force a fresh mirror on each draw where visible.
Count pixels whose largest absolute RGB channel change exceeds the
specified threshold. Check alpha and the restored image hash.

| Eye | Property zeroed | Any change | More than 16 |
|---|---|---:|---:|
| 37 | Directional intensity 3.35 | 643,285 | 547,533 |
| 37 | Hemisphere intensity 1.32 | 1,343,174 | 1,287,515 |
| 37 | Directional shadow strength 1 | 586,370 | 437,876 |
| 37 | Exponential fog density 0.00135 | 259,473 | 53,089 |
| 6 | Both courtyard point lights at 6.5 | 672,121 | 46,065 |
| 6 | Lantern material emission 2.2 | 0 | 0 |
| 7 | Both courtyard point lights | 1,074,806 | 735,737 |
| 7 | Lantern material emission | 5,246 | 5,246 |
| 8 | Both courtyard point lights | 0 | 0 |
| 9 | Both courtyard point lights | 237,520 | 0 |

All restored frames matched. Two independent runs reproduced every
count and hash. The point lights each reach 7 m. At stop 6 the
luminous material contributes no measured pixels while the lights
still affect the surroundings. At stop 9 the maximum change is 15.
A cutoff based only on fixture visibility would lose the effect at
both stops. Compare the influence on visible surfaces separately
from the geometry that emits light. Include the reflected view in
that test. For the bridge, the broad response to hemisphere lighting
makes shelter under the deck a useful control for indirect light.
The affected regions overlap. Pixel counts establish visibility of
a change and cannot be summed to measure energy or cost.
