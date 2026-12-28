---
type: Attested Computation
title: Surface budgets
description: Check the material pyramid, its worker transfer and reversible shading on the graded river bank.
status: draft
tags: [oracle, rendering, materials, lod]
runtime: shell
parameters:
  - { name: built_root, type: path, required: true }
  - { name: manifest, type: path, required: true }
  - { name: output, type: path, required: true }
  - { name: receipt, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-courtyard-motion.py
  receipt: [manifest, receipt, runs]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bridge-bank.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-26T14:53:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

The separate [browser rendering checks](render-modules.md)
can exercise versioned limestone without a world build.
For the oscillating demand test use `surface-stream.test.mjs`.
Start at packed 128² and submit 112 pixels twice then 110 four
or 24 times, over ten cycles. Simulate delivery after the fourth
update. Compare jobs, uploads, first detail and the live peak
with the optional refinement wait on and off.

For separate colour and relief planes, alternate two requests
at 120 pixels with two at 97.5. Deliver the worker packet after
the second update. Require the discarded colour to leave no GPU
allocation. Under the optional wait a held packet needs a new
grant and both uploads. Check visibility of the old pair until
the replacement is complete.

Compare CPU recipes using two independent web directories with
their own `surface.mjs` and `surface-recipes.mjs`. The current
directory is the candidate when the second argument is omitted.

```sh
node crates/osage-procedural/web/bench-recipe-cost.mjs "$BASELINE" "$CANDIDATE"
```

Check raw wrapped samples and complete and incremental levels
for six room and surface pairs per material, including each
packed stride. Time full chains at each of four sizes. Use
twelve warm-up pairs then 24 timed pairs, reversing which
implementation starts for the same key on each pass through
the six keys. Report milliseconds and paired percent changes.
Compare two copies of the reference and swap the directories
in a fresh process before interpreting small timing differences.

Use the [graded S6 build](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#sky-visibility-under-a-viaduct-d-1030),
its 58-station receipt and a WebGL 2 browser with multi-draw.
Use a fresh output directory for each comparison. Run from the
repository root.

```sh
node --test crates/osage-procedural/web/surface*.test.mjs worlds/ville-paris/visit/route/check-river-masonry.mjs
node --test crates/osage-hologram/web/box-visibility.test.mjs crates/osage-hologram/web/box-pages.test.mjs
node crates/osage-procedural/web/bench-surface.mjs
node crates/osage-procedural/web/bench-surface.mjs --oak
node crates/osage-procedural/web/bench-surface.mjs --oak-sampling
node crates/osage-procedural/web/bench-surface-colour.mjs
node crates/osage-procedural/web/bench-surface-preview.mjs
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-bank "$RECEIPT"
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT/stream" --bridge-stream "$RECEIPT"
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT/lighting" --bridge-lighting "$RECEIPT"
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT/aggregate" --bridge-aggregate "$RECEIPT"
node crates/osage-hologram/web/bench-box-visibility.mjs "$OUT/stream/light-room.json" "$OUT/stream/full-room.json"
node crates/osage-hologram/web/bench-box-disk.mjs "$OUT/stream/light-room.json" "$OUT/stream/full-room.json"
node crates/osage-hologram/web/bench-box-pages.mjs "$OUT/stream/light-room.json" "$OUT/stream/full-room.json"
node crates/osage-hologram/web/bench-box-charts.mjs "$OUT/stream/light-room.json" "$OUT/stream/full-room.json"
```

# Computation

## Daylight materials

Use `--bridge-lighting` with the graded S6 manifest and receipt.
Capture the 720 and 1080 controls with their respective profile
and sky budgets. At each size collect the combined treatment
at the ordinary budget, the opposite budget and the intermediate
budget. Then capture each of the four effects separately.
The [meadow](../algorithms/meadow.md), [paint](../algorithms/paint-grain.md),
[gloss](../algorithms/sky-gloss.md) and [haze](../algorithms/sky-fog.md)
cards describe their individual shader checks. Check bindings
at the column foot. Match geometry and draw counts to each
control in the main view, mirror and shadow map. Keep the same
ordered camera history in all cases. Include both 15 degree
turns and the close approach before changing to low sun.
The second return refreshes shadows after the lighting change.
Compare it with the second return of the control and require
the same colour hash as the first return. Compare ground shadows, the
rendered footprint of the painted and stone parts, the contrast
of the distant lattice against the dome and the two 15 degree
turns. Confirm that the original bank and landmark materials
and ordinary day return unchanged. A pixel change alone does
not establish fidelity. These forced mirror refreshes do not
measure live frame pacing.

At the foot and sunset headings, use the D-1230 lattice box
from (164,108) inclusive to (410,451) exclusive in 720p
coordinates from the top left. At 1080 multiply each endpoint
by 1.5 and round halves up.
Interpolate the two adjacent sky samples on each row. Reject
an edge strip more than one code away from this interpolation.
Record RMS of all channel residuals, plus pixel counts where
the largest absolute residual exceeds 8 or 16 codes. The
unrelated treatments must leave these values unchanged.
Compare D-1231 against the ordinary control. The shaded reference
recovers over 97% of the RMS at both sizes. The count at the
16-code threshold still falls short of 99% at sunset.

## Aggregate and dormant materials

Run `--bridge-aggregate` with the graded S6 receipt. In the 720
and 1080 pairs first capture the ordinary grain, then enable
the [aggregate plane](../algorithms/surface-pyramid.md#aggregate)
at 128 RG and 512 RGBA respectively. Keep the same warm-up
views. Check one serial worker, the size of each cloned parent
and every mip of the currently displayed map against a direct
CPU bake. Check the first return, column foot, sunset and
second return with sky shading. Expect equal geometry counts,
different pixels and an identical second return. Check relief
and roughness bindings on the detailed copy.

For each layout repeat with `road-grain=varied`. Check the
phase uniform on the sky copy, each image against the regular
packed control and identical mip hashes before and after
eviction. A separate [projection comparison](../algorithms/aggregate-projection.md)
uses uniform bilinear probes, matched subtexel phases, axial,
diagonal and nearby lags, and the same oblique trajectories
as the regular aggregate. Compare each moving material with
its own area integral. Separate odd and even pixel shifts.

Switch to day and draw 24 small views. Inspect the dormant
material and its last sampler uniforms before drawing it again.
Require only the one-texel estimate. Return to sun, promote again
and compare all mips and the return image. Restore the original
day and compare its hash. Repeat the 1080 pair's candidate with
the fivefold sampler request and check the effective ceiling
against the device capability. This test requests reduced motion and
forces mirror updates. The Node stream tests exercise the
intermediate fades. These checks do not time the live renderer.

Check the [pyramid](../algorithms/surface-pyramid.md) at 64, 128,
256 and 512 for each recipe. Independently sum every block of
children. Check the smaller rounded mips directly against the base.
Verify wrapping on both sides, stable hashes, reversed request
order, variation within a room and rejection of invalid recipes.
For each material version, compare the complete 512² through
1² chains to the scalar reference digest over 230091/701 and
4294967295/2147483648, in that order. Hash colour then relief
at each level. Separately check an arbitrary nonopaque parent
with saturated bytes and verify that refinement leaves it intact.

For each material, warm each budget once and alternate the order
over 21 paired CPU generations. Measure generation of both maps
excluding worker startup, transfer and GPU work. Reduce the 512²
colour and scalar channels directly in four-by-four blocks to check
the 128² values. Repeat against unconstrained samples of the raw
recipe. Report mean and worst absolute differences separately.
The raw reference uses the point sampler and the same final
material equations. It bypasses the lattice row cache and
the hierarchical constraints.

The oak control samples sixteen room and surface pairs. Reduce
the raw 512² bake to 128² and 64² without rounding. Compare
the stored base and its four stored children with those means.
Require the four signed errors to average to their parent's
error. Split their squared sum into four times the squared
parent error and the squared deviations from that mean. Check
both identities exactly for every block and channel. Report
the pooled inherited share and the range over individual keys.
This tests the [pyramid constraint](../algorithms/surface-pyramid.md),
independent of how the finish is shaded.

The [sampling comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#sampling-the-oak-base-d-1111)
repeats this computation on the initial keys and sixteen
additional keys, numbered 16 through 31. Evaluate five offline
alternatives and v1. Check both resolutions, all five channels,
the boundary rows touching board joints, the worst 64² error
and counts of keys losing to v1 at each resolution. Candidate
maps are local to the benchmark and never enter a worker cache.

Check the [wall](../algorithms/river-masonry.md) on an open fixture
with a short reach and reversed terminal winding. Verify the source
positions, continuous UVs, water contacts, nondegenerate faces,
worker cancellation and ownership of the textures and materials.

Run the production page at 1280 × 720 with the light budget and
1920 × 1080 with the full budget. Hold the sky, bridge selection,
camera and lighting fixed within a comparison. Capture the original
source, the new geometry with untextured vertex tint, the textured
version and a repeat. Refresh shadows and reflections. Check draw
counts, exact repeated frames, visible change and the geometry
budget. The controls include material changes as well as silhouette
changes. The light and full views have different pixel counts.
Do not attribute their whole-image difference to texture alone.

Check six weather presets, borrowed materials and the day readback.
Compare all uploaded mip bytes against a separate Node bake. Render
a three-by-three panel with the three materials as rows and
`(room, surface)` pairs `(127,0)`, `(127,1)`, `(128,0)` as columns.
Compare all nine base levels on both channels to Node at each size.

For [progressive textures](../algorithms/surface-stream.md) check
the packet bytes against full generation, sharing, failed workers,
cancellation during upload, retry limits, viewport changes and
disposal. The [browser comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-surface-stream.mjs)
waits for the distant view to settle before moving close. Record
the floor on each texture, transfers and uploads. Compare each
settled endpoint to the full budget at the same pose. Refresh the
reflection and require exact repetition before each comparison.
Measure the largest frame-to-frame mean of each pixel's largest
absolute RGB difference at the fixed close pose. Compare it to
the largest change between successive settled levels at that pose.
Return to the distant view after six travel steps and check eviction.

Separately, rotate three first-draw controls after a warm-up. For
each, start a fresh worker and request animation frames continuously
until the first textured draw into a 128² target. Synchronise by
reading one pixel. Compare the progressive path with complete
64² and cap-sized jobs. Count live textures before and after the
experiment. On a single warm worker compare generating successive
new levels, generating the entire chain at each size and going
straight to the cap. This last test excludes frame waits and uploads.

# Measurements

`bank.profiles.json` includes the two input digests, map byte counts,
mip and panel hashes, three poses, main and reflected workloads,
repeat hashes, changes in RGB and the restored day digest. The PNGs
include the actual framebuffer captures. The [measured comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#seeded-surfaces-on-the-river-bank-d-1038-to-d-1042)
records the CPU distributions and limits. `stream.profiles.json`
includes the [progressive comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#progressive-surface-textures-d-1043),
with frame rows, references, worker jobs, first draws and warm
worker sweeps under each run's `stream` field. These software tests
cannot certify frame pacing on a physical GPU.

## Shared memory ceiling

The same `--bridge-stream` command runs a [twelve-finish room](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/check-surface-room.mjs)
with the [pool allocator](../algorithms/surface-budget.md).
Before the browser comparison, the unit tests count live mip
bytes at each upload and each disposal. Check the last doubling
at the exact byte limit and one byte below. Include alternating
visibility, two simultaneous requests for the same key, a stalled
worker during demotion, upload failure, full absence and a turn
across twenty competing surfaces.

The [three-finish test](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-budget.test.mjs)
also enumerates grants at each feasible byte threshold and just
below it. Compare base coverage and the largest visible demand per
texel in settled views. For a changing view, stop requests to a
resident finish while its neighbour keeps moving. Compare the
seventh update with a seven-frame hold whether the hidden finish
keeps its base or completes a reduction. Check packed and separate
channels and release the entire pool on teardown.

Use the same renderer, lighting, poses, meshes and pixel dimensions
for five room runs. Measure the cap-sized reference, unbounded
per-tile demand, the largest safe uniform cap, a frozen first
allocation and the dynamic allocation. Change the camera from the
left end to the right end and back. Advance until 32 idle updates
have passed, then draw and read back. Compare to the reference
on the full screen and the half closest to the camera. Require
the same draw count and exact first and last hashes within each
run. The two bounded runs must start with identical images.
Check the size vector on return and verify that leaving the room
releases CPU levels and textures.

Each `room` record contains the ceiling, per-view pixels, widths,
texture bytes, hashes, RGB errors, worker packets, uploads and
peak nominal texture bytes. The two endpoint PNGs per policy
show the actual browser draws. See the [measurements and costs](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#texture-memory-across-a-room-d-1044-to-d-1046).

## Face lighting and cached shadows

The pool run also invokes the [box lighting check](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/check-box-light.mjs)
on the same objects once the materials have settled. The receiver
charts belong to the [visibility layer](../algorithms/box-visibility.md).
Keep the light and full geometry identical. The nominal atlas caps
are 1 and 4 MiB in addition to the material budgets.

Check ambient and directional shading separately by turning off
the other light and enabling only the corresponding unused mask.
Require the same image with both masks disabled and when rotating
the sun with only the old sun mask enabled. Each active channel
must change over 1,000 pixels by more than eight levels. Allow at
most a one-level increase per channel. Disabling the layer must
restore the exact source digest on both views and the return.
The combined view must also reproduce its initial digest on return.

Compare the direct channel to a new directional PCF map and to a
frozen one. Repeat for a smaller square PCF target fitted to the
actual atlas byte count using the WebGL attachment component sizes.
Read back fresh and cached images and require pixel equality. Move
the camera 38 cm along X in the first pose and compare the cached
small target with a new draw at this camera. The two cached paths
must have no shadow draws. Check a fresh pass really rendered
casters. Record counts, timings including readback, the maximum
absolute RGB channel difference per pixel and the number over
eight. The PNGs contain both positions. Each room JSON stores the
input, atlas digest, preparation time, targets and draw statistics
in `records.pool.lighting`.

The [ray check](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/bench-box-visibility.mjs)
must reproduce the browser atlas digest and every exposed byte of
a seven-box subset using independent slab tests. Compare the same
two implementations at centre and offset samples across the whole
room, then near shadow transitions. Report angular error against
2,048 ambient and 512 disk samples. The [disk comparison](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/bench-box-disk.mjs)
freezes the edge locations using the original 16 or 32 spiral rays.
Compare the alternative disks with 2,048 direct rays and with exact
circular segments. The two samplings answer different questions.
See the [costs and comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#visibility-on-static-boxes-d-1047-to-d-1049).

## Shared tiles and movement

The [page comparison](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/bench-box-pages.mjs)
uses the same lighting inputs. Check every pair of bytes in every
page against the dense map, including the neighbours beyond the
last cell. Require the selected payload to reproduce the browser
digest. Time 15 rotating runs after the first check. Compare with
whole-face aliases, removal of constant axes and symmetric rims.
Use 4 and 8 for the two selected page sides. The compact map must
occupy less than half the dense bytes. At identical material
detail require at most one level of error per RGB channel on
both views. Compare with a lower-density control between 95%
and 100% of the compact map's size.

Release these independent controls. In the [combined trial](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/check-surface-travel.mjs)
let the materials settle before admitting the fixed texture.
Repeat the reservation by identity. Require at most one upload
per update and check the peak at each actual texture initialisation.
Count disposal events and verify the renderer's live texture count.
Move in 16 cosine-spaced steps between the same endpoints in each
direction. At each step and at the three settled views, compare
the streamed material bindings with a full variant refresh on the
same surfaces. Require identical pixels, the frustum draw count
and no shadow pass. Check that the original layout changes texture
resolution during movement, that all requested bases stay present
and that only full refresh increments material versions during
travel. No worker timing is required to match across runs.

The room JSON `motion` and `released` objects record transfer
bytes, material versions, preparation steps and sizes per pose
with and without base protection. Compare the same camera draw
counts, the twelfth step of each leg and all settled views.
The controls use separate pools and worker lifetimes.
Verify a matching
first and last digest, then 26 absent updates with just the atlas
remaining. Dispose the layer and require zero retained data.
See [results and costs](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#sharing-visibility-and-material-memory-d-1050-to-d-1052).

## Colour reconstruction at equal resolution and equal memory

Measure the [colour plane](../algorithms/surface-plane.md) in
linear byte units. For each of three materials, generate all mips
for eight room and surface combinations. For each omitted channel
compare the available recipe equation to separate affine fits on
the base and on the finest mip. Compute mean absolute error, RMS,
the ceiling of the 99th percentile and maximum error. Time 15
alternating pairs after four warm pairs per recipe and size.
Check incremental growth against direct generation, including
the two retained colours, both relief components, scalar means,
shader setup and disposal.

In each browser profile, hold the light map and camera path fixed.
Render the original at the cap in `reference`. Repeat at the same
cap with the plane in `matched`. These independent controls can
exceed the selected profile limit. Render `motion` and `packed`
under that limit, including transient overlaps. Check source
materials before adding the light map, then the three settled
poses and 32 moving views. The oracle holds the reference frames
in CPU memory outside the texture pool. Per pixel take the
largest absolute difference over display RGB channels. Record
its frame mean, its mean in the half towards the camera endpoint,
its maximum and the number of pixels above eight levels.
Report the half-frame measure as a proxy for nearby surfaces.

At the same cap require frame means below 0.5 and maxima no
greater than eight. Check that the packed light profile stays at
128² with zero texture uploads while moving. Check that the packed
worker transfers just the successive additions and the detailed
path needs a single upload per finish per size. Compare both
profiles with the [reported results](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#colour-planes-for-procedural-finishes-d-1053).

## Growth during motion

In the detailed trial compare `packed` with `uniformPlane` and
`deferred`. The first control keeps every finish at 256² through
all views. The second keeps the normal settled resolutions and
limits growth to 256² only for each moving update. Preserve
height and roughness in all three runs. Measure the largest
upload, moving and total traffic, image error and peak storage.
Check for matching settled images between the unrestricted and
deferred runs. The unit tests also cover newly visible finishes,
late replies, half-uploaded pairs, idle eviction and restart.
See [D-1054](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1054--limit-new-texture-growth-during-camera-motion).

## Cold room entry

Compare [preview sampling](../algorithms/surface-preview.md)
to the exact pyramid on the eight earlier keys, separately
from rooms 256 through 319 used to fit the initial tint.
Compare the largest linear RGB error per texel at the preview
size and after periodic bilinear sampling at the 64² centres.
Record scalar roughness and setup times. Rotate the test order.
Use seven fresh processes for cold timing and 15 warm trials
after four warm-ups. Exclude imports, worker startup and draw.

In the same room hold the lighting map ready before surface
demand. A fresh pool and worker start each policy. The three
room records are `bare`, `preview` and `worker`. The latter
requests one preview packet ahead of the first ordinary base
using the same worker. Check a material tint before the preview
and one image after each base upload with a 64² growth limit.
Count uploads and live renderer textures and compare every
binding against a full refresh. Record one draw per distinct
completion count, independent of how many updates the worker
takes. Use the twelve completed bases as the display RGB
reference. An initial mean-only capture and the worker's
startup tint are separate controls.

Require equality between the direct and worker previews at all
thirteen stages. Lift the growth cap and require the settled
D-1053 image. Stop requests for 26 updates, require the initial
fallback after eviction and the measured tint after preview
disposal. Check the first and last hashes as well as peak storage
and the identity of the worker. Measurements include readback
delays where noted in the [results](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#cold-room-entry-d-1055-to-d-1057).

## Simultaneous entry

For [late static shadows](../algorithms/box-entry.md), release
the original vertex buffers before the first draw. Submit both
worker requests with a fresh pool. Check all 89 visible draws
before either texture arrives. Follow the normal material growth
under the one-upload limit. Compare the first binding at zero
strength to the same instant with original materials. Record
binding order and weights in `concurrent`. Check the final
image hash, resident sizes and bytes against `worker`.

Freeze the camera and fully resident finishes. Replay the
observed weights from thirteen states at simulated 60 Hz.
Compare the same endpoints using an immediate switch, linear,
quadratic, their midpoint and a constant speed joined to a
quadratic at half time. For each adjacent pair report the
mean and maximum of the largest absolute RGB channel change
per pixel. Count pixels exceeding eight levels. Compare peaks
across the sequence. Require exact endpoints and allow at most
one level of upward rounding per channel. Reject material
revisions and texture uploads during weight changes. See the
[measured steps](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#late-static-shadows-d-1058-and-d-1059).

Exercise both completion orders with controlled workers. Check
abort during preparation, before reservation and during use,
refused reservations, failed uploads, stale transforms, shutdown
and the 30, 60 and 120 Hz schedules. A readback between updates
does not measure hardware frame latency.

## Receiver buffers

Use [the WebGL buffer check](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/check-box-buffers.mjs)
from the same room and command. Compare disposable copies with
[retained attributes](../algorithms/box-charts.md) in both formats.
The simultaneous entry also exercises the compact form during
surface arrivals. The earlier fully prepared worker trial still
uses disposable copies.

For each storage choice start with fresh copies of the original
source geometries and the original camera. Prepare the lighting
and request the same visible finishes until the pool settles.
Observe buffer and vertex array creation and deletion, new
stores and updates. Read the actual binding for each target,
including the current vertex array's element buffer. Verify
the store size and track live and peak bytes. These extra queries
and image readbacks prevent interpretation as a timing test.

Record the plain first draw and the first illuminated draw.
Keep the materials fixed at their initial view's settled sizes
over eight camera steps to the opposite end of the room.
Compare the original and restored images. Reapply the same
layer, dispose it, bake the same order again, then reverse the
receiver order and bake once more. Compare all thirteen images
per mode to the disposable control in the same order. Check that
every draw count matches and that retained attributes receive
only subdata updates on a layout change. Verify release of the
vertex arrays, buffers and geometries at assembly removal.
Repeat with one scaled unit cube for every placement. This
changes the material UVs and the culling bounds. Use the same
scaled geometry for the disposable control in that trial.
Check that the additional views share one temporary set of
position, normal, material UV and index buffers. On the second
bake only one chart persists in this arrangement.

The host benchmark replays one finished visibility packet for
each set of 89 bounds. Scale either distinct unit cubes or a
single shared cube, using one common material. Rotate all six
permutations of the three methods and discard the first nine
iterations. Record median and p95 of capture plus layer creation,
binding and their sum over 45 subsequent repetitions. Exclude
worker startup and computation, transfers, drawing and disposal.
Recreate the layer after each disposal with the same geometries.
See [D-1060 measurements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#receiver-buffers-d-1060).

## Box draws

The same `--bridge-stream` run calls
[checkBoxBatches](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/check-box-batches.mjs)
after the receiver checks. Read `buffers.batches` in each room report.
Compare ordinary boxes, Three.js BatchedMesh and
[material batches](../algorithms/box-batches.md) on the same settled
materials and lighting. Keep the eight singleton materials as
ordinary draws. Give each repeated material one BatchedMesh with
per-object sorting and culling. Count direct indexed calls and
multi-draw calls at the WebGL boundary, including the number of
ranges. Cross-check calls and triangles with the renderer.

Start with an overview to allocate all visible buffers. Measure
extra vertex and index storage, texture object count, index updates
and vec3 uniform bytes. Follow nine positions and a return. Vary
lighting strength from zero to one over the first three positions.
Compare every RGBA byte with ordinary draws. Require the same
triangles, fewer calls, no changed pixels and no live extra resources
after disposal. Report library differences independently. Submission
and readback samples include instrumentation and scheduling noise.

For an extension-free control, use a separate WebGL2 context that
returns null for `WEBGL_multi_draw` from `getExtension` before
renderer construction. Replay the room check with the same dimensions,
camera and compact charts. The bridge outside the room requires the
extension. Limit this control to the room.

During the simultaneous cold entry compare `stream.render` to an
ordinary draw with identical maps before binding, at all thirteen
weights and on settlement. Check `concurrent.batchCalls` and the
original texture budget. The browser comparison uses software
rasterization. It cannot qualify interactive pacing.

## Metric relief

The [mean slope control](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#mean-slope-and-texture-grants-d-1080)
uses the same normal readback and independent analytic heights.
For each sinusoid let x and y be the signed cycles along the two
edges of a pixel after projection into the plane. Multiply its
centre slope by sinc(x) × sinc(y), where sinc(t) = sin(πt)/(πt)
and sinc(0) = 1. This follows the box filter in
[pbrt](https://www.pbr-book.org/4ed/Sampling_and_Reconstruction/Sampling_Theory).
Normalise after combining slopes. The `meanSlope` field reports
RMS and maximum angular error. The original `rms` and `max`
remain the point comparisons. Check the gain by numerical
integration in `surface-relief.test.mjs`.

The `surface*.test.mjs` glob includes installation, removal,
shader keys and both orders with the packed colour decoder.
`--bridge-bank` invokes [the relief test](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/check-surface-relief.mjs)
in the detailed profile. Inspect `relief.json` and the
`oak-*.png` and `paired-oak-*.png` sets. Run `--bridge-stream` for the room and
the bank with changing texture residency.

The [first-map check](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/check-surface-entry.mjs)
records `entry` in `relief.json`. Compare the first packed 64²
map with its 8² preview at 192 × 108 under a fixed grazing light.
Use three finishes, two independent keys, yaw 0° and 55°, and
both filters. Include the admission step and six updates. Compare
the largest mean per-pixel maximum RGB change with an immediate
switch. Require a reduction in each view. Repeat with fixed
colour and roughness and require at least a halving on limestone.
Check the settled frame against a separate synchronous bake.
Verify the two bound texture identities and their actual minimum
levels, the number of shader programs, one draw per view, the
texture ceiling and restoration of the texture count.

Read view-space normals as RGB8 at 320 by 180. Compare each
with the analytic normal before rounding the input height field.
Check nine views of slow variation and six of the finer pattern,
including mirrored UVs. Repeat with 23° and 45° rolls. Undo the roll
on the sample positions and on the decoded normals. One control
removes the minimum UV span from the same shader. Both gradients
of these planar charts have nonzero length. Pool squared angles
by band and roll. Require native [metric relief](../algorithms/surface-relief.md)
to beat all six controls on each of the six aggregates. Require
[paired filtering](../algorithms/paired-height.md) to stay within
0.05° of the native error or improve it. Match individual views by
frequency, roll, width, angle and mirror sign. Require each
increase to stay below 0.1°. Confirm the lit
oak has an effect relative to zero scale and compare the old
scale on the same packed map.

For each of two views and all three doublings from 64² through
512², check all seven
mip floors. At admission require zero changed pixels. Compare
the worst single step with switching immediately, using the mean
and maximum of the largest absolute RGB channel change per pixel
and the number of pixels above eight. Check each group independently.
Require one draw of two triangles and one live finish texture
during growth. Check disposal. For the perspective approach render
before and after each advance at exactly the same camera pose.
Check admission again and report the remaining eighteen differences
separately from camera motion. The first seven poses extend the
original fourteen-pose approach back to about two metres.

For the settled 512² oak, compare the ordinary scale of 0.012,
native gradients, paired heights alone and paired heights with
[paired channels](../algorithms/paired-channels.md) on a two by
0.8 metre patch. At 0° and 55°
warm all programs for three draws, rotate the order over
twelve groups of four and read back 320 by 180 after every five renders.
Divide each duration by five and report medians, including the
readback. Retain the raw timings. Never gate on wall time here.

Check against an ordinary material with the bump map removed
for five special cases. Use an absent height map, a tangent-space
or object-space normal map, constant UVs and a supplied normal
in the geometric tangent plane. The normal map controls use
one temporary texel. Keep colour and roughness filtering the same
within each control pair. Require the same RGB bytes in each pair.

For twelve views of oak, perturb both yaw and roll by ±0.025°.
Include a roll of 45° where the two screen edge lengths exchange
order, angles up to 84° and widths from 0.18 to 1.6 metres.
Compare the two frames for each filter and both endpoints
between filters. The original D-1067 gate requires mean
disagreement below one code value and a peak of at most 16
at the second pose of each turn, and no increase in average
frame change. Inspect `turnAgreement.before` and
`turnAgreement.delta` for every failure of those same image
limits at the first and second poses. A nonempty list fails the
two-sided comparison even if the original gate passes. Report
local temporal peaks separately.

Repeat at ±0.0005°. Compare the mean disagreement over the series
and report the peak difference between programs. The native
sampler itself can change abruptly here. Require at most four
codes of temporal change on the paired path and a lower peak
than filtering the heights alone. In a separate ±0.025° test
at a yaw of acos(0.6), translate the orthographic plane to hold
each of seven wood locations under one pixel centre. Compare
the peak channel change over those points. Require at most
eight codes and a lower peak than paired heights alone. Keep
the analytic slope checks independent of movement.

Both browser studies request
`height-filter=paired` and check its program key on the detailed
bank. The light profile keeps its existing colour and roughness.

See [the measurements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#metric-relief-d-1064)
for the reference functions and [the filter comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#directional-height-filtering-d-1065-and-d-1066)
for the original timings. See [the channel comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#filtering-the-visible-channels-d-1067)
for the revised spacing, motion and costs.

## Long walls

Run the two bridge commands above. Both request
`stone-colour=varied`. Verify the program key independently of the
height filter. Check the original mip hashes and triangle and draw
counts again. For each new chain admitted during the approach at
LOD floor one, require zero changed pixels.

The bank run evaluates [masonry colour](../algorithms/surface-masonry.md)
in WebGL with two storage layouts, both budgets and four room and
surface pairs. Inspect `light-masonry.json` and `full-masonry.json`.
For a 1,056 by 512 linear RGB8 readback measure 64 columns and 32
courses across both zero coordinates. Leave a margin of one block
on each side and include the stagger of odd courses. Compare the
following programs on the same maps.

* Repeat the original stone pattern.
* Generate an independent tint per absolute block with the same
  mask and lattice.
* Permute the original 64 tints in each complete logical group.
  Compare the default mapping, a one-fold control and the crossed
  palette. Check the same images for all three.

For these three permutations read the selected palette index in
a separate linear pass. Each group must use all 64 addresses.
Count the minimum number of distinct source rows and columns on
each wrapped line. Include both grid diagonals and both diagonals
of the physical stagger. The latter visit column offsets
`ceil(row / 2)` and `-floor(row / 2)`. Require eight distinct
coordinates on the crossed axes and at least four on its
diagonals. All 256 classic columns on each wall must retain their
single-column origin. The folded control must retain at least
one whole source line along a row of the test set.

Report the highest local red correlation across pairs of groups
at offsets (1,0), (0,1), (1,1), (1,−1), (2,0) and (0,2).
The `palettes` arrays time classic and crossed lit programs with
the same maps and projected size. Alternate their order for 12
rounds of four draws including a readback after the last draw.
The [position search and reserved rooms](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/bench-masonry-palette.mjs)
also compare source addresses and face tones before shading.

Average the red channel over the central five by five pixels of
each block. Measure Pearson correlation one tile apart along each
axis, excluding pairs outside the wall. Require a repeating
reference above 0.999 and absolute correlation below 0.25 after
permutation. Require the standard deviation of block averages
within 15% of the original. Check the overall mean within 0.1
code, group mean standard deviation below 0.1 and lower than the
independent control. A constant colour cannot pass these tests.

Require the red correction to vary by at most one code within
each central sample. Check RGB exactly at every horizontal and
vertical joint centre sampled on the wall. For room 127, surface
zero, pin the red correction at six signed addresses to the CPU
lattice. Redraw as two meshes with independent local origins and
matching global UVs. Require agreement within one code, an exact
return to the original single draw and identical output to the
unmodified material at one pixel per block.

For the same key measure the joint profile at 128 samples per
block along the normal to each gap. On either side of the centre
measure excess red above the higher of the centre and the point
21 samples away. Subtract the excess already present in the
original map and keep positive differences. For each axis check
at least 100 profiles, p95 at most eight codes and peak at most
twelve. This catches a displaced bright rim even when centres
are unchanged.

For [per-draw selection](../algorithms/projected-cell.md) compare
the lit adaptive output and the immediate option byte for byte
with the original varied shader in both layouts and budgets.
Alternate cameras and an 80 by 45 linear target with the
320 by 180 display. Vary zoom in both directions and tilt the
wall under off-centre perspective. Extend the initial 21 views
with six small views and a return to the display. Verify both
sequences. With the [area budget](../algorithms/material-switch.md)
only the fifth and sixth consecutive small draws switch to
the repeat. Check the three program preparations, no growth
on reuse, an observable tint in the resolved controls and
agreement with plain repeat whenever the tint was omitted.

Check `draws` on every streamed frame. At the close, distant
and return poses require a detailed main draw and a reflection
in each series without material invalidations. Keep the
first distant reflection's camera and viewport. After the
route, draw the wall alone in white on black into an equal
size target. Count covered pixels and compare with the estimate
in `reflection`. On this fixture require a step bound in
(0, 1.5], actual nonzero coverage at most the estimate and
the estimate below 16,384 on a larger target.

In the fixed bank run, inspect `light-wall.json` and
`full-wall.json`. Capture the distant display and reflection
cameras during the actual render. Isolate the same wall mesh,
materials and transforms under one hemisphere light. Clone
the half-float reflection target. Require identical hashes in
both views across always varied, immediate and adaptive
programs. After three warm-up pairs run all six orders twice,
timing four reflection and display pairs per sample. Include
one synchronising display pixel read per sample. Expect
96 material version increments on the immediate path and
zero on the other two. This isolates submission and shading
of the distant wall. It excludes the rest of the city.
Then time the projection alone with and without the area
calculation at the reflection viewport. Alternate the order
for two warm-ups and twelve samples of 256 calls. Store
microseconds per call in `projectionMicros`.

For elapsed time use the separate maps with standard lighting.
Compare repeat, always varied, immediate and adaptive with
32 pixels per block, one pixel per block and paired views
at one and four pixels per block. Extend the wall beyond the
display and adjust orthographic zoom to keep the smaller
view at one pixel per block for 80 by 45, 160 by 90 and
192 by 108 targets. Warm each path three times. Rotate four
balanced orders three times, with one readback per four draws
or pairs. Count material version increments and program key
lookups after warm-up. Require zero for fixed views, two per
pair for immediate, and two per pair only on the largest
target for adaptive. Report median time per draw or pair.
Keep the raw measurements and check texture count after disposal.
See the [D-1068 colour comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#stone-colour-across-long-walls-d-1068)
and the [D-1069 selection](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#projected-size-of-masonry-cells-d-1069)
and [D-1070 switching](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#switching-cost-on-small-surfaces-d-1070)
timings.
