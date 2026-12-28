---
type: Module
title: osage-procedural
description: Generate addressed geometry, fit procedural assets to observations and reproduce seeded materials.
resource: https://github.com/smichea/osage/tree/main/crates/osage-procedural
licence: MIT OR Apache-2.0
status: draft
tags: [procedural, geometry, batching, materials]
generated: { by: "OpenAI/Codex", at: "2026-12-28T21:42:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Build static scenery from code at little cost, and scatter things the same way at every run. Split from the kart client (D-035) so that any world can use it.

# Concepts

- **Shape:** a mesh in its own space: a Bevy primitive, a solid of revolution, a tube along a path, flat faces, a block, a prism extruded from a convex outline, crisp (sheet metal) or with rounded corners shaded smooth (moulded plastic).
- **Paint:** vertex colours, plain or from foot to top.
- **Batch:** placed, painted shapes gathered into one mesh per patch of land, with texture coordinates in metres projected from the side each face faces most (`box_uv`), so that a grain laid on the batch keeps its size on every object.
- **Dice:** a small seeded generator: the same numbers on every machine.
- **Sculpture:** round cones, ellipsoids and boxes blended into one smooth surface, folded like cloth where asked, painted by groups: a figure without seams ([blended solids](/algorithms/blended-solids.md)).

# Architecture

The Rust side builds [sculpted scenery](/algorithms/sculpted-scenery.md).
The independent browser path builds [material pyramids](/algorithms/surface-pyramid.md)
on a worker and shares the resulting maps across a finish.
The worker reuses [lattice rows](/algorithms/surface-pyramid.md#sampling-a-regular-grid)
within each octave. When refining a packed plane it projects
one row at a time. Point sampling remains available for previews.

# Interfaces

For [tree assembly](../algorithms/tree-assembly.md), pass an addressed
skeleton to the shared sweep and foliage builders. Project bark history
with the surface chart and [export GLB](../algorithms/tree-export.md)
separately. The optional `arborLOD(axes, base, bands, distantBlade)` takes the same
axis order and a freshly assembled tree group. It returns a Three.js
LOD with nested foliage budgets and their supporting wood. Supplying
a cheaper indexed blade with the same local origin, axes and projected
area spends the saved triangles on more original slots of the same
shoots. This increases instance storage. Each child group can be
exported independently. The species programs and leaf profiles live
in source assets outside this library.

For gradual changes, [arborTransition](../algorithms/tree-transition.md)
uses the same plan with paired instance prefixes and one shared
branch index. Call the view's `update(camera)` before rendering.
Its optional `prepare` wraps a synchronous loading frame.

Where only one distant level is resident, [arborLevel](../algorithms/tree-level.md)
selects the support paths before sweeping wood and placing blades.
The same band can also be exported as a standalone group.
For [distant bark](../algorithms/bark-mip.md), `stemSurface` and
`barkMip` reduce the dated chart and periodic branch tile separately.
For a [static cell](../algorithms/bark-budget.md), `budgetBark`
assigns an individual mip per tree under shared byte and size limits.

Use [Lineage and Generator](/algorithms/addressed-geometry.md) for a
specific part. Keep the path in the owning asset. The
[oak](/modules/procedural-oak.md) supplies its own morphology,
topology and detail costs. A caller can use `Shape::deform` to
change positions and normals without changing the triangle indices.

For [inverse modelling](/algorithms/procedural-fit.md), use
`observeFile` or `observeRaw` from `web/observation.mjs`, then
`calibrate` and `identify` from `web/fit.mjs`. Versioned programs
live outside this library. A candidate is an authoring hypothesis.
Only the world can admit an event to an individual's history.

On a static mesh with metre coordinates, [meadow colour](/algorithms/meadow.md)
varies the linear base tint at four scales. Install
`useMeadow(material,{seed,quality})` from `web/meadow.mjs` and supply
`osageMeadow` as a scalar attribute. Split vertices at sharp mask
boundaries. The default `full` evaluates up to four fields per
pixel. The `light` option uses at most two and restores the
same distant tint by one metre per pixel.

For static painted surfaces in a local metre frame, use
`usePaintGrain(material,{seed,masked:true})` from `web/paint-grain.mjs`.
The [analytic gradient](/algorithms/paint-grain.md) perturbs the
normal and roughness together. Share one scalar `osageSkyGloss`
attribute with the [reflection](/algorithms/sky-gloss.md).
Release lighting copies before detaching material hooks in reverse
order. A premature detach rejects the call and preserves the chain.

In `web/surface.mjs`, call `surfaceTile({version:1, room:127, material:'oak', surface:0}, 128)`.
The size can be 64, 128, 256 or 512. The material can be
`limestone`, `oak`, `enamel` or `aggregate`. The neutral aggregate
uses the same five-metre square at every size. On a continuous
finish the [optional aggregate projection](/algorithms/aggregate-projection.md)
varies the lookup position consistently across these sizes.
Use `bakeSurface(recipe,size,signal)`
and `surfaceMaps(tile,anisotropy,detailed)` from `web/surface-maps.mjs`
for asynchronous preparation and Three.js uploads.
For limestone only, `version:2` uses an area-filtered bevel.
Keep the version in the finish identity, including for parent
levels sent to a worker. Version 1 retains the original tiles.
For [metric relief](/algorithms/surface-relief.md) on detailed
materials, apply `useMetricRelief` from `web/surface-relief.mjs`
with `finish(recipe).reliefMetres` from `web/surface-recipes.mjs`.
For version 2 limestone, `useLimestoneRelief(material,recipe,filter)`
can instead restore [joint slopes](/algorithms/surface-relief.md#optional-limestone-joints)
at low texture resolutions. Keep the default single mapped
program for streaming. A fourth argument `{specialize:true}`
allows [separate programs](/algorithms/surface-relief.md#choosing-a-program)
when the caller can warm both states on each target before use.
With one resident tile per finish, call
`warmLimestoneRelief(sources,draw)` to
[prepare a batch](/algorithms/surface-relief.md#preparing-a-batch-before-display)
in two synchronous loading draws. Keep both off the live
display and refresh every reflection twice. Detaching releases the
source material's compiled programs. Texture ownership stays
with the caller.
The nominal height belongs to the material. With `fadeBase:true`
on the stream, set `material.bumpScale` to this height multiplied
by `handle.current.reliefScale` on each change. An initial fade can
continue across mip changes. Use the same factor on all the pieces.
The optional third argument `'paired'` selects
[directional height filtering](/algorithms/paired-height.md)
on square tiles. Profile it against native gradients per renderer.
Use `usePairedChannels` from `web/surface-maps.mjs` to apply
the [same filtering to colour and roughness](/algorithms/paired-channels.md)
from one detailed tile. The two hooks can be selected independently.

For either limestone version, `useMasonryColour` from
`web/surface-masonry.mjs` varies the [colour of individual stones](/algorithms/surface-masonry.md)
across repeats. Keep a common unwrapped UV origin across pieces
of a connected wall. It supports light and detailed maps and
both layouts without changing the generated bytes. Keep the
same `palette` on all pieces and across budgets. The default
`classic` preserves previous assignments. The optional `cross`
mixes both coordinates to break up repeated columns.
For static meshes pass `{geometry, bounds}` to
[skip unresolved tint per camera](/algorithms/projected-cell.md).
Its projected cell bound is independent of the current mip.
To control [switching on small draws](/algorithms/material-switch.md)
add `switchPixels` to the same options. Zero removes the delay.

For [view-dependent resolution](/algorithms/surface-stream.md), use
`surfaceStream(renderer,{maxSize:128,detailed:false})` from
`web/surface-stream.mjs` for colour only. The default supports
512² with height and roughness. Use `surfaceView(bounds,metres)`
from `web/surface-view.mjs` to estimate the size for each view.
Share the pool and one metric UV origin across a continuous finish.
Set `maxBytes` for [a ceiling across finishes](/algorithms/surface-budget.md).
The limit includes nominal mip storage for overlapping replacements.
With a finite limit, `holdRefinements:true` lets the stream keep
an unfinished refinement through brief decreases in demand while
the worker has no other work. It still needs a grant to upload.
For a two-plane texture interrupted between uploads the CPU
packet can wait under the same conditions. The partial colour
map is disposed and both planes must upload before publication.
Keep submitting projected sizes while drawing a plain fallback.
`pool.usage` reports current texture data and CPU level arrays.
Use `pool.pin(texture)` for a fixed single-level byte map sharing
the ceiling. Bind it only after its handle has a current texture.
The [shared visibility tiles](/algorithms/box-pages.md) use this
mechanism when material detail changes in motion.
During [simultaneous entry](/algorithms/box-entry.md) call
the light stream's `update` after rebinding source maps.
Advance the shared pool only once per displayed update.

For an opaque standard material with shared UVs, the optional
[colour plane](/algorithms/surface-plane.md) saves two bytes
per texel at each resolution. Set `packed:true` on the pool and
call `useSurfacePlane(material,recipe,detailed)` from
`web/surface-maps.mjs` before binding textures or preparing
light variants. Remove variants and maps before undoing the hook.
Direct bakes use `surfacePlane(recipe,size,detailed)`.

Pass `{maxGrowthSize:256}` to the pool's `advance` during motion
to postpone new 512² textures while keeping loaded detail eligible.
Each update without this option uses the profile cap.

For cold rooms, prepare a [shared preview](/algorithms/surface-preview.md)
with `surfacePreview(recipes,{size:8,maxBytes,background:true})`
from `web/surface-preview.mjs`. Pass it to `useSurfacePlane` as
the fourth argument. Pin the preview once before requesting
finishes. It supplies the tint and first patterns without changing
the key, final pyramid or gameplay. Dispose it on room exit.

`Shape::{new, lathe, gore, sweep, faces, block, extrude, extrude_rounded}`, `Paint::{plain, blend, shaded}`, `Batch::{add, add_within, append, merged, meshes}`, `box_uv`, `Dice::{roll, between, pick}`, `Sculpture::{new, cone, ellipsoid, cuboid, rounded, paint_cone, paint_box, folded, bone, distance, group_at, weights, shapes, skinned}`.

This crate re-exports the renderer-independent [geometry core](osage-geometry.md)
under the original names. Run its budget tests separately with
`cargo test -p osage-geometry`.

For [shared indexed levels](../algorithms/indexed-levels.md),
implement `NestedSurface` on a recipe with stable material frames.
Pass the resolved surfaces and (slot, level) pairs to `indexed_levels`.
Its immutable batch provides local slices or shared arrays and draw
descriptors. Geometry bytes are shared, triangles count per draw.
Compile the available ranges and their local deviations once with
`detail::ResidentLevels`. Use a [view planner](../algorithms/resident-detail.md)
to select a draw for each visible placement under one triangle ceiling.

For lists of triangles using the same sample numbers,
`prefixes::VertexPrefixes::new` prepares [vertex prefixes](../algorithms/vertex-prefixes.md)
from coarse to fine. Use `bind` to provide attributes by raw
number. The batch reads only the largest requested prefix per
source after checking both budgets.

# Invariants

The same browser recipe produces the same shared mip bytes at every budget.

Every kind of shape faces outwards, mirrored placements and outlines turning either way included; a batch splits by patch of land; paint by height runs from foot to top; texture coordinates are metres on the side a face faces; a sculpture's mesh lies on its surface, faces out, and is painted by its pieces. Tested.

# Knowledge

- [Browser rendering checks](/oracles/render-modules.md) compare stone relief and lit error at four sizes.

- [Surface budgets](/oracles/surface-budgets.md) checks both texture generation and its use on a river wall.

- Algorithms: [sculpted scenery](/algorithms/sculpted-scenery.md), [blended solids](/algorithms/blended-solids.md).
- Used by [osage-kart-native](/modules/kart-native.md) and [osage-kart-roadside](/modules/kart-roadside.md).

# Reuse

Any Bevy app can use the shapes. The synchronous tile generator only
needs JavaScript. The browser adapter uses Three.js. Permissive licence.

# Limits

The Bevy batches still use vertex colours. Procedural textures are
available on the Web path. A caller supplies stable keys and metric UVs.
