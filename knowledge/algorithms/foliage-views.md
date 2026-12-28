---
type: Algorithm
title: Directional foliage views
description: Project a leaning upright mesh around a ring and draw one surface per placement in the direct view and mirror.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/foliage-views.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, foliage, lod]
sources:
  - id: godot
    resource: https://github.com/wojtekpil/Godot-Octahedral-Impostors
    title: Godot Octahedral Impostors
  - id: coverage
    resource: https://threejs.org/docs/pages/Material.html
    title: Three.js Material
  - id: atlas
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/directional-atlas.mjs
    title: Indexed foliage projections
  - id: comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-foliage.mjs
    title: Reference views and moving coverage errors
generated: { by: "OpenAI/Codex", at: "2026-12-26T00:48:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Distant trees still need recognisable outlines. The fixed
[three-plane representation](cygnes-cards.md) exposes its crossings
and projects several crowns on top of each other. Selecting a single
nearest view instead can make a branch jump when the camera turns.

# Idea

Spend the same texel budget on a ring of twelve views. Interpolate
the two nearest directions on one surface facing each camera.
Keep the root fixed and represent the lean in geometry. Restrict
the viewing range to low elevations. A full octahedral atlas[^godot]
would also encode changes of elevation.

# Method

Use an indexed model with its foot on the local Y axis. In the
[shared rasteriser](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/directional-atlas.mjs)[^atlas]
let t be height above the foot divided by the mesh height. Fit
the top offset D = sum(t × (x,z)) / sum(t²). Remove tD from
each horizontal position. Use one radius enclosing all residuals.
Project each residual on (cos θ, −sin θ) and retain the greatest
original depth along (sin θ, cos θ). Average four samples per
texel including transparent black in empty samples. The guard
on either side corresponds to two texels at 128 and one at 64.
The [budgeted reduction](foliage-budget.md) can average four
128-square texels per output instead of projecting at 64.
Pad the same extent on the quad. This restores the original axis
through the foot and top for all directions.

The shared rasteriser includes both sides of an edge. In the
uncertainty interval of one machine epsilon around zero, recompute
the third barycentric weight from its directed edge before testing
its sign. This avoids a crack when two separately divided weights
round up. No fixed expansion is applied to the outline. Equal-depth
samples keep the existing depth test and draw order. See the
[shared-edge test](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#shared-edges-in-foliage-projections-d-1081).

Each placement repeats its centre, scaled axis, half width and
yaw at four vertices. Use the actual eye direction for each
perspective view and the view axis for an orthographic one.
Undo the placement yaw to choose adjacent layers modulo the
array depth. Compile that count into the shader. Use twelve by
default and in both reduced layouts. Eight is a comparison.
Mix premultiplied samples before unpremultiplication and lighting.
Apply optional wood and foliage tints. Use alpha to coverage[^coverage]
on multisample targets, retaining the background alpha. Use a
half-coverage cutoff by default on single-sample targets. A zero width marks
the untouched prefix in an [indexed replacement](indexed-replacement.md).
In the coverage path set both blend equations on the private
copy to addition and disable output premultiplication. Use the
source RGB and the destination alpha. A cloned opaque material
may carry otherwise inactive blend settings. Multiplying RGB by
the mask again would darken partial coverage.

For a selected single-sample target, estimate the normalised
texture footprint from the greater length ρ of the two screen
derivatives of UV, as in [isotropic mip selection](https://www.pbr-book.org/4ed/Textures_and_Materials/Image_Texture).
Evaluate before discarding fragments. Lower the cutoff by one
sixteenth per octave over two octaves. Compute it as
`0.5 − log2(clamp(256 ρ², 1, 16)) / 32`.
An axis-aligned square of side 16, 8 or 4 pixels therefore tests
one half, seven sixteenths or three eighths. The same projection
uses the same threshold with either atlas resolution. This test
changes the binary mask after mixing the two directions.

On a selected four-sample display, the optional
[small-card filter](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1218--fade-in-a-finer-filter-for-small-multisample-cards)
uses the same squared footprint. Set e = max(0, 1024 ρ² − 1).
Bias both texture lookups by −min(½, e/6) levels before mixing
the associated colours. Recover albedo from that result and apply
the tint as usual. Only for the sample mask, increase opacity by
the factor 1 + min(0.15, e/64), capped at one after multiplication.
The bias reaches half a level at 16 projected pixels on the shorter
axis of an aligned card. Both adjustments vanish at 32 pixels.
This keeps the two lookups and opaque depth writes. It adds
derivatives and arithmetic, and can sample finer, less local mips.
Coverage thresholds can differ between implementations. A pair
of equal masks can still cover the same samples. Inspect motion
and colour separately from recovery of area.
It preserves the premultiplied samples and the shared mip chain.

An alternative for one reflected grove is [source over](https://www.w3.org/TR/compositing-1/#porterduffcompositingoperators_srcover).
Use the camera supplied to the scene hook after matrix updates.
Order card centres by increasing view z, with input slot as the
tie breaker. This follows the centre approximation of Three.js
[BatchedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/BatchedMesh.js).
Keep both triangles of a card together. Use a private grouped
index and the same vertex streams. Submit the prefix as opaque
and the sorted cards as one double-sided transparent draw.
Test opaque depth without writing depth for the cards. Apply
filtered coverage once to the lit colour. For coverage a, colour
C and background B, write aC + (1 − a)B and retain destination
alpha. The original lighting and atlas remain shared.

For static placements, view z is a linear form in the local
centre plus a common translation. Reuse the index immediately
when the three linear coefficients match exactly. Otherwise
recompute depths and scan neighbouring slots in the previous
permutation. Camera and parent rotations both enter the view
matrix. The first inversion ends the ordered prefix. Insert each
remaining slot into that prefix, shifting larger predecessors
to the right. Break equal depths by input slot throughout.
For N cards allow N shifts across the entire pass. If another
shift is needed, put the held slot back in the current hole
before sorting the whole permutation with the same comparator.
This keeps every slot exactly once even on a sudden reversal.

# Invariants

Check sample coverage against the active destination on every
draw. If the canvas reports no attributes during context loss,
use the single-sample cutoff. The next valid draw rechecks the
canvas. A bound target still supplies its own sample count.
Check the optional predicate only on targets with at most
one sample. Restrict it to a particular destination. A main
view with postprocessing can also use a single-sample target.

Only switch to the separate groups for a single render of the
specified target with zero multisample samples. A nested view
gets the original mesh before its scene hook. Restore the mesh
and hook on normal return and exceptions. Dispose both geometries
together. Either one may have been the only user to upload the
common vertex streams.

Only upright placements with positive uniform scales. Keep the
parent rigid or uniformly scaled. Keep the canvas opaque, preserve
the detailed caster and expand the CPU bounds for all azimuths.
The preparation worker receives independent copies of positions,
colours and indices. Aborting, missing worker support or a failed
bake leaves the source available. Dispose only private resources.

# Cost

Twelve 128-square RGBA8 images use 786,432 bytes at the base level
and 1,048,560 with the full mip chain. Reducing the side to 64
retains 196,608 and 262,128 bytes respectively. The rasteriser visits each
triangle bounding rectangle at twice the linear resolution for
each view. A standalone batch of 10,000 placements takes 2,040,000
bytes of vertex and index payload for 20,000 triangles. Shader work
includes two filtered samples per covered fragment. This storage
test measures neither frame time nor the cost of the full casters.
The optional program adds one boolean uniform and evaluates
the derivatives, two squared lengths and a clamped logarithm
on the selected target. It keeps both reads and all draw counts.
The sorted alternative adds one index buffer and ten bytes of
typed depth and order storage per placement. Testing the
coefficients takes constant time. The scan and bounded insertion
pass take linear time at most, followed by a full sort if necessary.
Upload only the suffix if the order changes. A nonempty opaque prefix costs one extra
draw in the mirror. No additional target or atlas is required.
The standalone batch writes 16-bit indices directly through 16,383
placements and uses 32-bit indices from 16,384. The latter would
otherwise use WebGL's reserved restart index. With a prefix, the
generator counts the compacted vertices first and writes the
quads directly at the final offsets. A 305-vertex prefix moves
the first 32-bit batch to 16,308 placements.

# Failure modes

No depth reprojection or elevated views. Interpolation can soften
branches. The quad approximates depth and normals. Binary
mirrors retain a hard edge. Lowering the threshold can recover area
and still increase changes between two poses. Subpixel motion can still change coverage more
than the three-plane reference for individual headings. Masked
materials and surface textures cannot serve as an opaque prefix.
An environment map samples by direction and can be retained.
Centre order can be wrong for intersecting surfaces. The single
transparent draw cannot interleave with another transparent
batch. Use an opaque background and a single grove. A flat
shaded source keeps its planar lighting in both views.

# Alternatives

[Local depth views](depth-views.md) refresh lighting per object.
[Animated views](skin-impostors.md) share poses and headings.
[Cutout mipmaps](cutout-mipmaps.md) preserve area at a binary
cutoff, a different objective from sample coverage.
For mirror order, an ordinary array can exploit runs on some
JavaScript engines. The [Three.js radix helper](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/utils/SortUtils.js)
needs an unsigned 32-bit key and auxiliary storage. A single
such key cannot retain arbitrary double precision depths and
the slot tie breaker.

# Oracle

The [browser rendering checks](../oracles/render-modules.md)
alternate single-sample and four-sample targets on a live
material. Compare partial striped layers, including the seam,
against nearest selection and a cloned opaque prefix.

```sh
node --test crates/osage-hologram/web/foliage-views.test.mjs
node crates/osage-hologram/web/bench-foliage-views.mjs
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-foliage "$LIVE/receipt.json"
```

Compare with detailed geometry and three fixed projections[^comparison].
Check all three resolutions, heading changes, lateral moves, colour,
draws, shadow selection and restoration using the
[recorded comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#directional-foliage-d-1079).
Pass a previous module path to the benchmark to compare output
buffers and alternate preparation timings. The `reflectionMs`
medians cover the CPU hook on translations and turns over a
regular grid. A previous module without a sorted pass has no
entry for this timing. Exclude browser submission, index
uploads, pixel work and frame scheduling. The browser test also
compares the single-sample shader at four thresholds against a
finer full-mesh reference in a mirror-sized projection. Its
`reflection-scores.json` records motion, area bias, overlap and
linear colour error before water shading. The `layouts-*.json`
files retain both 64-square projections and eight-view controls.
The [footprint comparison](../oracles/render-modules.md#foliage)
adds a per-level area control and separate camera tracks with
two reference grids. See `target-cutoffs.json` and the three
post-water comparisons at each height in `foliage.profiles.json`.
The [sorted reflection study](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1174-and-d-1175--partial-coverage-in-reflected-trees)
adds overlapping real crowns, a multisample control, and
independent colour and depth checks on two synthetic cards.
The [budget test](foliage-budget.md) also checks constant-colour
layers through the actual interpolating shader before lighting,
including rotated parents and both camera types.

For [D-1191](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1191--check-whether-reflected-groves-need-sorting-outside-the-view),
check whether deferring the sort until after culling would help.
Use the [graded S6 inputs](../oracles/viaduct-motion.md#inputs)
(`6a9de9a9`, receipt `87ac026a`) and the [720p turn run](../oracles/render-modules.md)
with `--bridge-turn-trees`. Count calls to `Mesh.intersectsFrustum`
on the grouped mirror mesh named `Foliage views`. On 25 December
2026, Chromium with SwiftShader on an i5-1335U rejected none of
67 calls. The sphere of radius 394.108 m includes the opaque
island and the 110 expanded cards.

To separate poses from repeated draws, replay the 18 targets
at scale 0.5 in `turn-trees.profiles.json` and the 58 station
eyes with their recorded aim quaternions. Use Three.js r187
with a 64° vertical field of view, aspect 16/9 and clipping
distances 0.1 and 900 m. Require the water sphere and
[receiver test](reflection-window.md) to pass. Use the oblique
projection of the 640 × 360 Reflector for the grove test.
The Node replay rejected zero of 18 turns and zero of 49
eligible station views. For a wider sweep replace each station
aim with `Euler(-0.03, j * Math.PI / 45, 0, 'YXZ')` for
`j = 0…89`. Only 27 of 4,808 eligible views rejected the grove.
These counts exclude occlusion, mirror reuse and pixel work.
Delaying the sort until the transparent material also caused
one extra index upload on the first visible frame in a replay
of [r187 binding states](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLBindingStates.js)
with simulated buffer calls. Keep the scene hook for this workload.

For [D-1192](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1192--measure-a-bounded-insertion-pass-on-reflected-foliage),
use the same 18 mirror cameras in file order and all 110 cards
with their opaque prefix. Time `drawReflection` and the scene
hook under Node 26.12.0 on the same machine and date. Compare
the previous typed sort after the first inversion, the same
sort on a persistent ordinary array, and insertion with eight
or N shifts. Rotate the first variant by one after each block.
Loop the 18 poses 68 times per block. After two warm-up blocks,
take the median of eight block means from `process.threadCpuUsage`.
CPU costs were 15.70, 13.41, 7.25 and 7.31 µs per call respectively.
The typed baseline and N had interquartile ranges of 9.64–17.03
and 5.68–7.60 µs. This comparison does not separate the two
insertion budgets reliably.

Check reversals with six views at yaw iπ and x = 0.25i,
i = 0…5, repeated 84 times per block. Costs were 29.53, 13.78,
30.49 and 31.48 µs. The ordinary array won on reversals.
On the [benchmark grid](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/bench-foliage-views.mjs)
with 10,000 cards and eight views at yaw 0.005i and x = 0.25i,
the typed baseline and N cost 5.69 and 5.74 ms per call.
Check the full fallback at five and six inversions on five slots,
ties, unchanged versions, index ranges and both index widths.
These CPU timings exclude WebGL uploads, shading and frame pacing.

# Reuse

Call `prepareFoliage({positions,colors,ids}, signal, ready)` with
packed XYZ, linear RGB in [0,1] and unsigned 16- or 32-bit indices.
In the callback, use `foliageViews(matrices, atlas, options)`.
For the optional footprint test set
`footprintTarget: target => target === mirror.getRenderTarget()`.
The callback runs per eligible draw and must return true to
change the threshold. Omit it for the original cutoff.
For a four-sample target pass `detailTarget: target => target === selected`.
The callback must return true. A null target means the antialiased
canvas. Check its actual sample count before opting in. The default,
the hard mask, the opaque prefix and the sorted layer keep their
previous sampling.
For fractional coverage set `sortedReflection: true` and wrap a
single synchronous mirror pass in
`batch.drawReflection(scene, target, render)`. Keep the batch
unchanged during the call. Use a standard colour pass, full
draw range and separate caster. Omit the option for packed
rendering everywhere.
For an explicit comparison pass `{size, layers, filter}` after
`ready`. Default to 128, twelve and `direct`. A 64-square
array also accepts `box`. Use the shared [admission and
installation helper](foliage-budget.md) for a capped job.
Optional `base` uses normalised RGBA8 colours, normals unless
flat shaded, and a double-sided standard material with the
original compile hook. `keep` counts prefix indices. Install the
returned mesh only on success. A [fixed shadow](shadow-replacement.md)
can use the original in parallel. Call `dispose()` on removal.

[^godot]: [Godot Octahedral Impostors](https://github.com/wojtekpil/Godot-Octahedral-Impostors).
[^coverage]: [Material](https://threejs.org/docs/pages/Material.html).
[^atlas]: [Projection code](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/directional-atlas.mjs).
[^comparison]: [Paired image comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-foliage.mjs).
