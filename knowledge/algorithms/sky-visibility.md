---
type: Algorithm
title: Sky visibility on static surfaces
description: Project overlapping occluders onto a graded surface and reuse its diffuse sky visibility across cameras.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-visibility.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, lighting, occlusion]
sources:
  - id: projection
    title: Tim McGraw and Brian Sowers, Hardware Accelerated Per-Texel Ambient Occlusion Mapping
    resource: https://web.ics.purdue.edu/~tmcgraw/papers/mcgraw-ao-2008.pdf
  - id: disk
    title: Physically Based Rendering, fourth edition, Sampling Multidimensional Functions
    resource: https://www.pbr-book.org/4ed/Sampling_Algorithms/Sampling_Multidimensional_Functions
  - id: padding
    title: Lightmapper, invalid samples and dilation
    resource: https://github.com/ands/lightmapper
  - id: client
    title: Three.js material integration
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-layer.mjs
  - id: sparse
    title: Range minima with a sparse table
    resource: https://cp-algorithms.com/data_structures/sparse-table.html
  - id: oracle
    title: Graded road comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-sky-visibility.mjs
  - id: buried
    title: D-1217, Extend sky visibility under a buried solid
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1217--extend-sky-visibility-under-a-buried-solid
generated: { by: "OpenAI/Codex", at: "2026-12-26T16:53:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A surface beneath a canopy receives diffuse light through the sides.
The sun shadow tests one direction. The camera depth buffer can miss
the entire canopy. The [courtyard horizon](paris-court-sky.md)
assumes a continuous wall up to its roof.

# Idea

Project opaque triangles into a grid of upward rays for many sky
directions[^projection]. The grid is fixed to a surface in the world.
For every direction accumulate one bit per sample regardless of
overlapping blockers. Use the resulting fraction with the live sky.

# Method

Use the supplied horizontal axis and its perpendicular as texture
axes. Fit the patch around the receiving triangles. At each texel
centre keep the highest upward face by interpolating vertex heights.
Generate a spiral of N uniform disk samples[^disk] with squared radius
q = (i + 0.5) / N and azimuth i × π × (3 − √5). Their lifts sample
the cosine-weighted upper hemisphere. Multiply each horizontal unit
direction by √(q / (1 − q)) and the grid scale to get the displacement
d per metre of elevation.

For each blocking triangle project horizontal coordinates P to P − dY.
Expand its grid bounds by d times the interval of receiver elevations.
At a grid position X of elevation h, test X − dh in the projected
triangle. Use barycentric coordinates there to recover the intersection
height. Count the direction once if any triangle is more than 0.1 mm
above h. Store 255 times the fraction of directions still visible.

On a graded surface first bound the candidate columns using the whole
height interval. Precompute minimum and maximum elevations per strip
of 16 columns. Fill a sparse table[^sparse] by combining adjacent
intervals of equal length. For n candidate strips read two intervals
of length 2 raised to floor(log2(n)), starting at the first strip
and ending at the last. Their union covers the range and overlap
cannot change an extremum. Empty strips contribute neither bound.
Intersect the global rectangle with the projection over this tighter
height interval, rounding each new edge outward. The final ray test
still uses the actual height of every candidate.

A texel inside a solid foot can darken its neighbours through bilinear
filtering. Mark samples under a downward-facing base within 2 mm of the
receiving surface. A deeper foundation can also supply an explicit
solid[^buried]. Project its horizontal polygon into the grid and
test a horizontal ray against its edges. Count each crossing once,
including only the lower endpoint. Accept odd counts in either
winding and reject the boundary. Require a fully dark centre with
more than 2 mm clearance inside both elevation limits. Keep the
whole 3 × 3 neighbourhood on the receiver. On each axis require
the two consecutive height increments to agree within 2 mm. Merge
the accepted centres with the original contact mask. Retain the
origin of each contact, with the flush test taking precedence.

Extend light into the fully hidden
first ring[^padding]. From each of the four axial directions take
the adjacent exposed value a and the next one b. Continue a decrease
toward the base with max(0, a − s × max(0, b − a)). Use s = 1 for
a flush base, ½ under an embedded solid and zero for constant
extension. Use a alone if b is missing. Average the available
directions before rounding. Never propagate through a covered
sample. Apply the same slope choice to a lone diagonal. A full
slope under a buried solid amplified changes to the blocker mesh
beyond the [profile error limit](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1219--limit-extrapolation-over-an-embedded-base).

If there is no exposed axial neighbour, one diagonal can be
the only exposed centre in a bilinear footprint. Require exactly
one such neighbour. Both intermediate axial samples must be
support contacts. Reject a mixed height difference over 2 mm
across the four centres. Compare the diagonal's height increment
with the next increment along the same line, or zero without
a second exposed sample. Reject differences over 2 mm. These
checks accept a planar grade with two exposed centres and
reject an isolated step. Two successive risers can mimic an
incline along a diagonal. On each axis with a rise over 2 mm
in magnitude, require a matching increment behind the contact
within 2 mm. Apply the same constant or decreasing
extension along that one diagonal. Always select donors from
the original masks.

With either padding mode, fill one ring outside the receiving
surface. A bilinear footprint near an edge can otherwise mix in a
fully visible sky value. For each empty texel take the rounded
mean of the exposed receivers in the surrounding eight cells.
The original height and base masks exclude other empty cells and
support interiors. The pass is independent of traversal order and
needs no second map. Leave a void without an exposed neighbour at
full sky. A strip narrower than a texel can still miss all valid
samples. A one-texel gap can mix adjacent surfaces.

# Invariants

Keep original materials while the worker runs. Clone materials in
source order so the road and overlapping paint keep their relative
opaque sort order. Chain existing shader hooks. Multiply the hemisphere
irradiance only, preserving direct lights, shadow maps and emission.
Restore the previous selection before switching variants. On abort
terminate preparation or release only the private map and variants.

# Cost

Optional solids use 2 KiB of scratch storage and one copy of each
loop on either side of the worker boundary. For a loop of N vertices
and A centres in its clipped bounding rectangle, charge N × (N + A)
for the simple polygon check and rasterization. Reject a total above
33,554,432. This adds no shader or per-frame work.

With no axial donor the contact pass checks at most four
diagonals and one farther sample during generation. It uses
the same storage and shader.

For a fixed direction, work scales with the sum of clipped triangle
rectangle areas plus one grid traversal. The worker reuses a byte
mask and 16-bit counters. Heights use double precision. One R8 map and
a bilinear lookup per affected fragment suffice for the graded bridge
trial. Actual [measurements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#sky-visibility-under-a-viaduct-d-1030)
include worker times, errors and software draws.

For S strips, both tables together take 16 × S × (1 + floor(log2(S)))
bytes. Two range reads per extremum suffice. The work per direction
still depends on the clipped rectangles. A flat patch or a single
strip needs no table. See the [paired comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#local-elevation-ranges-d-1032).

# Failure modes

The supplied prism must lie inside opaque structure over the stated
interval. A bounding rectangle across an open groove gives a false
contact. A change of grade can leave a hidden centre unmarked. Two
unrelated faces cannot certify a solid by their vertical order alone.
The height checks cannot prove connectivity between centres.
A corner with multiple open diagonals or no exposed sample
can remain dark. A narrow edge or a gap under a texel can
still be missed. Do not infer visibility on multiple floors.

One static, nearly horizontal receiving layer per patch. The integral
uses world up, including on gentle grades. Normal maps still affect the
base lighting. A fully enclosed region receives no sky. Reflected
radiance from the surroundings is absent. Thin geometry can be missed.
The shader assumes a supported Three.js lighting chunk and one sky
model. Relative ordering against unenrolled coplanar meshes can change.

# Alternatives

Use a [polygon integral](paris-passage-skin.md) for a single opening,
or [screen-space occlusion](../techniques/ambient-occlusion.md) for
fine dynamic contacts. Leave the hemisphere unchanged if the geometry
is moving or the footprint has multiple floors.

# Oracle

The unit tests compare a square canopy against the projected solid
angle and exercise slopes, overlap, missing samples, resource lifetime
and shader composition. The bridge check[^oracle] compares 262 probes
against independent world-space triangle intersections, verifies the
actual worker bytes, and compares direct-only and ordinary daylight
images with the effect removed.
Pass `localBounds: false` to `skyVisibility` to retain the whole
height interval. Tests require identical bytes on irregular widths,
rotated surfaces, holes and grade reversals.
The contact tests cover all four quadrants, an inclined plane,
a sheltered opening across a wall, different levels and islands.
At four walls of a 45-degree square court, compare the filtered
value with the projected solid angle of the roof opening. Compare
closed solids buried by 28 and 224 mm against the same flush solid
for both windings, a rotated grid and both padding modes. Check
overhangs, exact edges, recesses, exposure, steps and voids.

In the graded S6 comparison[^buried], sample each face centre at
1, 4, 8, 16 and 40 cm outside the recessed base of columns 4, 5,
50, 51, 54, 55, 72 and 73 (zero-based). Use the independent
two-sided polar ray test with 128 × 128 directions on the same
envelope. At the nearest three distances the mean absolute errors
on the light and full grids fell from 0.1085 and 0.1005 to 0.0402
and 0.0202. Constant extension gave 0.0553 and 0.0325. Ten and
eleven of the 96 errors increased, by at most 0.0398 and 0.0220.
The 40 cm probes did not change. Only 1,073 and 1,496 first-ring
interior bytes changed. The 78 loops took 26,208 bytes. On Node
26.12.0, the initial full-slope trial alternating the computation
with and without loops gave median paired CPU increases of 2.64%
(four light pairs, −7.03% to +4.92%) and 0.64% (two full pairs,
+0.25% to +1.02%). These small samples cannot establish a 3%
upper bound. This measures a visibility term on a particular set of
surfaces. It does not measure overall image quality or frame pacing.

# Reuse

Use `staticTriangles(meshes)`[^client] to extract a copy of the
world-space vertices in active draw order for the [surface
clearance check](surface-clearance.md). Reflected transforms
reverse the triangle winding in this copy.

Call `prepareSky({receivers, blockers, surfaces, axis, columns, rows, samples, supports}, signal)`[^client]
with independent opaque, static meshes and an XZ axis. Include decals
over the receiver in surfaces. Optional `supports` lists at most
4,096 vertical prisms. Supply one `Float64Array` per prism in world
metres, ordered `[bottom, top, x0, z0, x1, z1, ...]`. List 3 to 128
vertices of a simple loop without repeating the first. The worker
receives a snapshot. The caller retains its buffers. These shapes
identify hidden texels only. The actual faces still belong in
`blockers`. Keep the unmodified path for a null
result. Call `restore()` before changing the underlying material,
`advance(timeMs, reducedMotion)` once per presentation update and
`apply()` before rendering. If advance reports completion, refresh
any applicable cached reflection. Abort when leaving the scene.

## Several heights

For vertical and moving receivers the [directional volume](sky-volume.md)
reuses the projected triangle union on a stack of level slices.
`skySlices` supplies the first layer, a mask projection function
and the number of layers in this batch. The default batch of one
uses the original projection. A larger batch shares edge setup.
Consume each mask before projecting the next direction.
With the optional [fine floor](sky-ground.md), supply the integer
vertical sampling numerator as a fourth argument to the projection.
The volume uses it to account for overlapping high and low blockers
before the projection returns the complete coarse mask.
The surface layer keeps its own cosine sampling, contact padding
and receiver restrictions. Choose a single owner per material.

[^projection]: Directional rasterization of static geometry.
[^disk]: Cosine-weighted hemisphere sampling by disk projection.
[^padding]: Reuse the idea of extending valid samples into hidden areas.
[^client]: The client snapshots geometry and owns the temporary materials.
[^sparse]: Idempotent extrema on two overlapping intervals.
[^oracle]: The graded road uses a second series of post locations for validation.

[^buried]: Explicit contact solids and the comparison against the original graded field.
