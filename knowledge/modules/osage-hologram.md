---
type: Module
title: osage-hologram
description: Holographic textures (issue #7) — an object's appearance from every viewing angle, baked, and compressed as a video along the viewing direction.
resource: https://github.com/smichea/osage/tree/main/crates/osage-hologram
licence: MIT OR Apache-2.0
status: draft
tags: [content, rendering, research, light-field]
generated: { by: "OpenAI/Codex", at: "2027-01-02T12:32:50Z" }
---

# Purpose

Test the idea of texturing objects with how they look from every viewing angle — a field of views — compressed as video is, the step from one view to the next being a step of viewing angle (research [09](https://github.com/smichea/osage/blob/main/research/09-holographic-textures.md)).

# Concepts

- **Grid:** the viewing directions an object is photographed from, azimuths and elevations, its front facing +Z.
- **Path:** the views' order as a video: along a row of azimuths, back along the next, each view a step of angle from the last.

- **Directional pages** give a fixed plot a bounded alternative to
  the full source cache. [Selection and handoff](/algorithms/wood-standins.md)
  covers `pages::Collection`, `Paged`, `PageBudget` and the separate
  render-phase acknowledgement. Gate `pages::Refine` while the
  camera has no real view yet. Set the allowance for encoded blocks
  independently of resident textures. `PageBudget::level_width`
  selects a preferred [packed resolution](/modules/osage-hologram-stream.md)
  before reading images. A centre direction outside the half-step
  edge margin (at most three degrees) keeps the base visible.
  Reuse is private to a live index and ends
  at eviction, a change of level or scene teardown. A cancelled block can
  retain whole responses in unused cache space. Recheck every resumed
  block before use. The `Streamed` reader uses its own per-source
  request and recovery state, separate from this cache.

# Architecture

## Reproducible framing

For the same plot and placements, the framing run and the image run
must agree on the centre and radius within 1 mm. A grid change may
affect aspect. Compare against the union of all transformed primitive
boxes, including a plot entirely on one side of the origin.
The original `Update` pass sampled the first available boxes when
`osage_props::Waiting` reached zero. A multi-model plot measured
57.70 m and 54.28 m on different runs. The count tracks loading,
while commands and propagation have their own schedules.

Use Bevy 0.20.1's `Last` schedule after the scatter commands,
`TransformSystems::Propagate` and `VisibilitySystems::CalculateBounds`
in `PostUpdate`. An extra fixed delay cannot establish readiness.
Validate each nonempty scatter and take the boxes, colour, depth,
albedo and normals from the same placed children. Exclude the tiny
pipeline warm-up meshes. The extra check is linear in the number
of parts, once per bake. Keep this check for an explicit crop.
An incomplete scene must fail before producing a framing.

## Views and display

`hologram-bake OUT [MODEL] [SIZE] [X,Y,Z,R]` loads a model of the asset manifest through [osage-props](/modules/osage-props.md), off screen, and photographs it orthographically — the framing the same in every view — from every direction of the grid (`HOLOGRAM_GRID` for another), under one fixed sun, one PNG per view named by its row and column. `tools/hologram-measure.py` then compares, at several qualities, the views stored one by one (JPEG, WebP) with the views as one video along the angle (H.265, AV1) and in random order, by PSNR and SSIM.

`HologramPlugin` draws a `Hologram` (a folder of views baked on magenta, its grid, the photographed sphere, a stand-in rectangle): its views loaded and stacked into one texture array, an unlit material whose shader (`hologram.wesl`) blends, for each pixel, the four views around the direction of the eye, each sampled where its orthographic camera saw the point; magenta is nothing, partly magenta edges unmixed. `hologram-view` films a model and its hologram side by side; `hologram-street` times a street of 40 facades as models, holograms, or both by distance; `hologram-forest` a plot of 120 trees (about 500 million faces) as trees or as its hologram (`HOLOGRAM_FOREST` bakes such a plot, `HOLOGRAM_ASPECT` frames it wide and low, `HOLOGRAM_KEY=black` with `masked` tells the object by depth). A stand-in may be a box (`stand_depth`). Views stay on the CPU, only their stacks go to the GPU; with `window`, only a window of views around the direction it is seen from, slid as the camera moves, and widened to the whole grid when the directions its sphere spans need more than its own (a chunk of woods beside the track spans the whole grid; a fixed window cut it down a vertical line), back only once well away: two sizes, for a window resized is made again whole. A view's layer wraps round the window (row and column modulo its size), so a window slid by a column rewrites that column's layers only. A window heavier than its budget (768 MB for its three arrays) has its views halved or quartered, each reduced texel the one of its square nearest the camera in colour, depth and normals alike; views are reduced once each, a few a frame, and the window made again once they are all there. Views that come into a window still in place are written into its arrays' layers on the GPU (`write_texture`), not the arrays made again; a new window's arrays are made empty on the GPU and filled four layers a frame, the old window drawn until they are full. A view's pictures are taken (or reduced) once and shared by every write of them. Holograms drawn from one folder share one stack. A hologram may fade in over a range of distances (`fade_in`) as its model's visibility range fades the model out.

`stream::StreamPlugin` draws holograms whose views come from a server ([osage-hologram-stream](/modules/osage-hologram-stream.md), D-134): an entity with `Streamed` (a server, the hologram's folder there, a window, and the stand-in to draw it on if not a box over its whole sphere: a camera inside the stand-in sees nothing of the hologram) gets its `stream.json`, then a few times a second tells the server where the viewer is, in the hologram's frame, and how fast it goes; the blocks the server answers are fetched and decoded by threads of their own, and their views fill the hologram's window as they come — where one has not come yet, the nearest that has stands in for it. `hologram-stream-view SERVER PATH OUT` films a streamed hologram turning round it and prints what came over the network.

[Native view windows](../algorithms/hologram-window.md) follow
the angular extent of the rectangle or box in the shader's coordinate
frame. In D-1113 and D-1115 each axis can widen and shrink again.
Changing array layouts keeps the drawn set until the replacement
still covers the eye and all its writes have been submitted. The
CPU cache retains prepared views across these changes. D-1119
prepares a shared fallback triplet once per batch even if many
layers need it.

# Interfaces

### Block recovery in `Streamed`

Each new source or change of server or path gets a fresh generation
before the request for `stream.json`. Ignore stale metadata, demand
and block replies. The old stream stops making requests. Its images
can stand in while the new source opens. Demand queries carry increasing
numbers within one generation. After a reply is used, ignore replies
with that number or lower. A failed query carries no demand and does
not supersede an earlier one.

A failed dispatch or fetch needs a new demand issued after the failure.
Wait at least one, two and then four demand periods (0.25 seconds each).
A block has at most four attempts per generation. Never reissue a
delivered or outstanding block. Slow replies can span several periods.
The reader keeps a token and the source location per entity, two
counters per stream and a small entry per admitted block. Exhaustion
can leave the fallback visible. A failed metadata request has no retry.
A disconnected queue cannot revive itself. A worker that exits without
replying leaves an outstanding block. Removing and restoring the same
source within one frame is observed at the next metadata check.
Replacing a drawn stand-in with a different shape needs separate work.

For each block file `Client::get_checked` compares the response length
with its entry in `stream.json` when available. A mismatch rejects the
whole block before allocating that file's body or explicitly reading it.
Header buffering may prefetch some bytes. Missing entries supply no
length expectation. Neither this path nor its unchanged metadata and
demand requests supply an independent ceiling. The same origin supplies
both lengths. Equal lengths cannot prove identity, bound total memory
or limit decoded output. The separate [delivery guard](/algorithms/verified-delivery.md)
would require trusted evidence and an admission budget.

Run `cargo test -p osage-hologram recovery` for query reordering,
retries, late metadata and block replies, closed queues and exhaustion.
These tests exercise the state machine. Image installation, GPU
completion and frame timing need their own observations.

### Other interfaces

[Directional foliage](../algorithms/foliage-views.md) exposes
`prepareFoliage` for cancellable indexed projections and
`foliageViews` for one camera-facing surface per upright placement.
It can keep an opaque prefix in the same draw. The optional
`footprintTarget` predicate selects single-sample targets such as
a mirror for a size-dependent alpha threshold. It leaves the
canvas and multisampled passes unchanged. A batch created with
`sortedReflection: true` offers `drawReflection(scene, target, render)`
for a synchronous mirror pass with one grove. It reuses the
atlas, separates the opaque prefix and sorts the transparent
cards by centre depth. Share a
[foliage budget](../algorithms/foliage-budget.md) across calls to
`prepareFoliageBatch` to account for worker arrays, retained
images and complete mip chains. The optional
[shadow replacement](../algorithms/shadow-replacement.md) keeps
the original caster while independently switching colour meshes
under one fixed light.

The [indexed replacement helper](../algorithms/indexed-replacement.md)
packs a static triangle prefix with another indexed mesh. It returns
independently owned geometry. The caller chooses its material,
activation range and which passes retain the source. When the
generated suffix already follows first use, `indexedPrefix` lets
the generator reserve and fill a prefix in the final buffers.

The [web placement helper](../algorithms/instance-detail.md) selects
geometry in the current camera and viewport, including the mirror.
Its fixed shadow selection stays independent of the colour passes.
The optional `holdOnResize` and `refreshOnGrowth` settings delay
new omissions for one reduced draw and narrow the retention
band on a return to higher projected density, respectively.
For a gradual reduction in the entry threshold's reference
density, use `densityStep` in place of the one-draw hold.
For independent choices on changing grids, `poseRetention`
uses one [retained distance](../algorithms/pose-retention.md)
per placement, without the hold or growth refresh. An optional
`densityStep` spreads simplifications over successive draws
while tracking that distance. A rise ends the delay immediately.
Use `presentationDensity` instead of a local step to share
one reading across tiled or repeated colour draws.

The [surface clearance check](../algorithms/surface-clearance.md)
compares overlapping static surfaces before rendering a study.
It shares triangle extraction with the web sky layer and convex
clipping with the reflection window.

The [web sky layer](../algorithms/sky-visibility.md) bakes one
component of incident light on static surfaces. The same field
applies to the main and reflected cameras and changes with the
current hemisphere colour. It can be used without view capture.

The [static box layer](../algorithms/box-visibility.md) handles
vertical and stacked receivers. It prepares diffuse and directional
visibility on a worker and applies both to live materials through
one texture. Objects must stay fixed while using it.
Optional [shared tiles](../algorithms/box-pages.md) retain the
same dense samples with one extra table read. The combined
surface pool reserves their actual uploaded size.
For [late arrival](../algorithms/box-entry.md), start
`streamBoxLight` alongside the material requests. It keeps
the original boxes visible, binds the admitted map at zero
strength and updates a shared vector over presentation time.
The [retained chart option](../algorithms/box-charts.md)
adds a single vertex attribute to a source box for lighting.
The layer releases its claim on restoration. The attribute's
buffer stays with the original geometry.
For a single WebGL view, the optional [material batches](../algorithms/box-batches.md)
draw repeated, translated boxes through `layer.render` or `stream.render`.
Each eligible material gets a separate indexed geometry and shares
the current texture and light bindings with the ordinary draw.

The [reflection helper](../algorithms/reflection-detail.md) offers
a lower-cost indexed mesh inside a single planar mirror draw.
It keeps world geometry available for the direct view, shading and
shadow updates. [Raster bounds](../algorithms/reflection-window.md)
can independently restrict the mirror to a finite horizontal
receiver and its maximum lookup displacement. An optional
[visibility test](../algorithms/receiver-visibility.md) can reject
the receiver before its material requests a mirror draw.
Both paths widen the clip planes to allow for Float32 error.
The raster bounds also account for the separately uploaded
mirror lookup matrix.
A [sample filter](../algorithms/sample-filter.md) can separately
omit triangles between pixel centres on single-sample targets.
It reuses the vertex buffers. By default, a change in projection
requires fresh indices. A [bound on projected movement](../algorithms/sample-motion.md)
can extend the life of each list without freezing the image.

An optional [spatial reconstruction](../algorithms/spatial-resolve.md)
draws a complete moving view in a smaller viewport on a fixed
WebGL canvas. The pass reads the resolved colours once and
enlarges the scene before the client draws its interface.
Use its `getSourceSize` query after the motion decision for
detail selection that precedes the colour pass. It uses the
same physical grid as the actual copy. The pass restores both
the logical and physical viewport of the caller, including
after a nested render at a fractional pixel ratio.
The optional [motion resolution controller](../algorithms/motion-resolution.md)
selects the scale from completed GPU queries. Keep a single
timer owner and choose the scale before asking for the source
size. Wrap the entire colour pass, including the display
filter, in one measurement.
Two [limited Hermite options](../algorithms/limited-hermite.md)
reduce brightness variation on moving lines. The adaptive
option also uses a shared RGB decision on oblique contours.
The optional [area filter](../algorithms/area-reconstruction.md)
integrates the colour over overlapping pixels and limits the
two axes together. Select it with `spatialResolve(renderer,'area')`.
The [turn filter](../algorithms/turn-resolve.md) can supplement
adaptive Hermite with one preceding raw colour grid when the camera rotates
at a fixed eye. Discard history on a direct draw or cut.
The [display comparison](../algorithms/resolution-errors.md)
replays smaller inputs on a common grid. It measures selected
detail separately from changes in source size and checks the
experimental shortcut for uniform neighbourhoods.

An optional [early depth pass](../algorithms/early-depth.md)
can submit a cheap opaque surface in both cameras before the
other solids, retaining the original order of colour draws.
A recursive copy has ordinary picking and needs its own pass.

The [web depth views](../algorithms/depth-views.md) add a local
single-view alternative for static opaque objects in a WebGL2 scene.
The renderer supplies the original geometry and lighting. This path
needs no baked files and does not exercise AV1 or the streaming server.
For a rigid perspective camera with square pixels, `reuseOnResize`
can keep a valid smaller view visible during a resolution increase
if its projected texels fit within one pixel on the capture plane.
This optional path trades temporary colour accuracy for fewer
triangles while waiting for an upgrade.
Bind the destination before selecting visibility. Alternate
targets and a lost context leave the original meshes visible.
On restoration the pass reads the canvas coverage again.

`HologramPlugin`, `Hologram { folder, grid, centre, radius, stand, flat, lit, fade_in }`, `stream::{StreamPlugin, Streamed, Stream}`, `DepthMaterial`, `NormalMaterial`, `decode_depth`, `HologramMaterial`, `Views`; `Grid { azimuths, elevations }`, `Grid::new`, `Grid::facade`, `Grid::direction(azimuth, elevation)`, `Grid::path`, `Grid::name(row, column)`; the `hologram-bake` program.

Two optional WebGL hooks use the existing shading passes.
[Sky and ground gloss](/algorithms/sky-gloss.md) supplies a
rough reflection to standard materials without an environment
map. Its optional mask selects painted regions within a batch.
A roof with a straight horizontal axis can clip the reflection
by its two edges at the local clearance. The full path integrates
arcs. The light path approximates them for rough paint.
[Directional haze](/algorithms/sky-fog.md) applies a live linear
sky gradient to perspective objects under exponential fog.
An optional common reference grey adjusts the weight curve to
recover contrast lost when switching from encoded interpolation.
Install on a source before cloning, forward callbacks with
their receiver and detach in reverse order. See the [daylight
checks](/oracles/surface-budgets.md#daylight-materials).

When a lit masked march hits foliage, use the rotated surface point
in world space for shadow sampling. Only the directional page variant
also uses the projected hit for the fragment depth test against opaque
geometry. A miss keeps the proxy depth. The box remains a coverage proxy.
It never serves as a caster. The page path keeps the simpler geometry
available while the images or the GPU pipeline are missing.

# Invariants

- The facade grid has 15 × 9 views; the path visits each once, each a step from the last; directions are unit and azimuth 0, elevation 0 looks at the front. Tested.

# Knowledge

The [browser rendering checks](../oracles/render-modules.md) cover
depth and lighting, foliage coverage and changing viewport resolution.

The [surface oracle](../oracles/surface-budgets.md) compares
visibility against individual rays and cached directional shadows.

- Research: `research/09-holographic-textures.md` (first results: ×5–10 smaller than independent images at good quality when views are 2.5° apart).

- Used by [kart-native](/modules/kart-native.md): apartment and factory blocks behind Harbour Town (D-132). Direction: in 3D only what physics needs, the rest holograms (D-133).
- Streamed by [osage-hologram-stream](/modules/osage-hologram-stream.md), as the nested cubes of [osage-cubes](/modules/osage-cubes.md) list them (D-134).

# Reuse

Any Bevy app or tool that needs an object photographed from a grid of directions. Permissive licence.

# Limits

With `lit`, it is drawn from views of its colour without light and of its normals, through the world's lighting. Each view's depth corrects the parallax (`HOLOGRAM_FLAT` not to): a `masked` hologram (a stand of trees, deep and mostly empty) marches the eye's ray through the sphere in the nearest view until it passes behind what that view saw; others settle each view's point from the stand-in; close up it is blurred at 256 px; no shadow; the light is baked; drawn blended (no depth prepass).
