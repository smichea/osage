---
type: Attested Computation
title: Browser rendering checks
description: Compare relief, foliage, depth and resolution changes on synthetic charts.
status: draft
tags: [oracle, rendering, web, lod]
runtime: shell
parameters:
  - { name: checks, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/tools/check-render-modules.mjs
  receipt: [name, product, adapter, three, result]
attester:
  resource: https://github.com/smichea/osage/blob/main/tools/check-render-modules.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-28T13:41:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use the installed Three package, Node and Chromium with WebGL 2
and SwiftShader. From the repository root run all six checks
or name individual checks after the command.

```sh
node tools/check-render-modules.mjs
node crates/osage-procedural/web/bench-surface-bevel.mjs --time
```

The first command serves the local modules on loopback with a
temporary headless profile. Each check creates a fresh renderer.
Require a successful exit and one JSON record per requested check.
Reject missing software driver identification, shader compilation
failures, lost contexts and WebGL errors. The second command is a
separate CPU control. No world build or device timing is required.

## Limestone

`limestone` draws a full period of the [seeded surface](../algorithms/surface-pyramid.md)
at 512², room 127, surface 0. Read [metric normals](../algorithms/surface-relief.md)
and four lit RGB images. Use root mean square error per channel
in byte values against direct version 1 heights. At 512² require
version 2 to reduce all five errors. Also compare the 128²
variants with a 4 × 4 box reduction of the direct heights.

The `courses` column applies [analytic joint slopes](../algorithms/surface-relief.md#optional-limestone-joints)
to the very same version 2 recipe. At 64² require lower normal
error and a reduction of at least 20% in each of the four lit
errors against ordinary version 2. At the middle of each row
check the two pixels bracketing each displaced vertical joint,
including the period seam. The red normal value must fall by
more than 40 codes from left to right. At 512² require all
five frames to match ordinary version 2 byte for byte.

For `motion`, sample a central 128² crop at 512 pixels per
period. Translate the camera along X or Y in eight steps of
1/8 pixel with a directional light from the corresponding
axis and positive Z. Keep the 512² tile as the reference for
each filter. Measure RMS over the RGB differences between
successive frames minus the same differences in the reference.
Require an improvement for both axes at 64², 128² and 256²
with native and paired height filtering. This measures a
specific movement across joints under magnification.

Reuse each corrected material at the initial camera position,
first with a full tile and then with the original one. Require
the full reference and first corrected frame byte for byte.
Count calls to the material compile hook. The specialized
64² sweep must use two programs over the round trip, and
the ordinary single-program setting at 128² and 256² must
use one each. Keep X cold. For Y, call
`warmLimestoneRelief` with the 64² pair bound. Both variants
must compile before the sweep, with no change to the map
bindings or new compilation on promotion and return. This
checks local reuse for a fixed pass.

The CPU control checks six keys, signed joint residuals smaller
than three codes in magnitude, and lower height and slope errors.
With `--time` report median and p95 of 21 warm full bakes per
size and version, after three warm-ups.

## Foliage

`foliage` uses the 400-frame [heading check](../algorithms/foliage-views.md)
and 64 partial-coverage frames. For the latter, alternate single
and four-sample targets on a live material. Read the central
16² quad against black. The blue channel records the resolved
contribution. Compare red and green with unpremultiplied
albedo scaled by that contribution within three codes. Allow
one sample plus two codes for a fractional mask. Check alpha,
empty border, nearest selection, the last-to-first seam and
equivalence under unused blend state on an opaque prefix.

For the optional footprint cutoff, alternate a selected target,
a multisample target and a second single-sample target. Hold
atlas alpha constant one code either side of the three cutoff
values. Check every pixel at widths 2, 4, 8, 16 and 20 on both
64 and 128 square atlases. Require the exact binary masks and
byte equality across the multisampled renders.

The sorted chart places two cards with alpha 128/255 on either
side of a narrower green strip. With lighting removed, the
result over black should be (128, 0, 64) off the strip and
(128, 127, 0) on it. Check all 1,024 pixels and retain a
quarter destination alpha within two codes. Reverse input order
and move the eye to the opposite side and back. Require six
triangles in two draws for each of the twelve frames. Repeat
with the optional detail filter and compare every sorted pixel.

On both atlas sizes use a constant alpha and a striped opaque
control to test the four-sample option. At eight pixels compare
alpha 140 with the unmodified shader at 161. Check the intermediate
gain at sixteen pixels. Use the stripe pattern to distinguish
the half-level bias from opacity gain. Check exclusion of another
four-sample target, single samples, hard coverage and large cards.
Keep the absolute sample thresholds specific to the driver.

Run the [directional foliage study](../algorithms/foliage-views.md#oracle)
for the island. Read `target-cutoffs.json` before using its
older subset `reflection-scores.json`. In each frame `area`
is the full mesh's integrated coverage. Each arm reports
signed relative area error, intersection over union, mean
absolute linear RGB error and change in the signed coverage
residual per mean covered pixel. The `mesh` arm draws the
same geometry with one sample. The four constant controls
must be nested, and the footprint mask must include the half
mask and be contained by the three-eighths mask.

The `mipArea` control adapts the [cutout area method](../algorithms/cutout-mipmaps.md).
Pool the twelve layers, sample each texel at four quarter
offsets with clamped bilinear filtering and use the level-zero
passing fraction at one half. Average each 2 × 2 alpha block
to a byte, rounding halves up. Estimate the closest passing
fraction at each smaller level from the integer histogram
with weights 9, 3, 3 and 1. Prefer the threshold nearest one
half on a tie. Centre changed thresholds between consecutive
quantisation steps. Interpolate the per-level thresholds at
the estimated isotropic mip level. This offline control does
not model angular interpolation during fitting. Driver-generated
mips can round differently. Neither control alters the texels.

Use the four original headings at 150, 300 and 600 m for
`rows`. Check the first five shifts from −0.5 to +0.5 pixel
against the full mesh at 4 × 4 resolution. For `holdout`
use 212, 424 and 600 m at 52.5°, 118°, 195° and 359.75°,
with vertical direction −0.08 before normalising. For steps
−2 through 2 vary range by 1% and heading by 0.25° per step,
and offset the crop by 0.2 and 0.125 pixel along the two axes.
Compare the same low-resolution samples with 4 × 4 (`frames`) and
7 × 7 (`finer`) mesh averages. Both share the mesh and driver.
For the footprint option preserve the 150 m scores exactly.
Require lower mean absolute
area error and no loss of mean overlap at every other distance
for all twelve-heading layouts. Require no higher peak residual
change on the original full-atlas tracks. Report the other
motion results independently, including regressions.

Suffix `MS` means a four-sample half-float target. Read the
resolved texture after leaving the multisample framebuffer.
Suffix `Over` uses the real sorted pass at one sample. Recover
coverage as one minus the mean increase of RGB on switching
from black to white. Require agreement in all channels within
2/1024, round to quarters only for MSAA and check destination
alpha. The original binary arms still require exact equality.

Suffix `DetailMS` selects the small-card filter on the same
multisample target. For every twelve-heading layout in `holdout`
and `paired`, require higher mean intersection over union and
lower mean absolute area error than `MS` for both reference grids.
At 424 and 600 m require less than half the mean area error.
Record colour and motion regressions independently.

For `paired`, use the first two trees and the midpoint of
their transformed atlas centres. Use the same motions as
`holdout` at 0°, 10°, 170° and 180° relative to the line
between them. Require shared binary pixels at the midpoint of
each track. For each twelve-direction layout require mean
overlap at least as high as both binary options, a lower peak
change than either at 424 m and lower mean absolute area error
than half at 600 m. Keep the four-sample controls independent.

In `foliage.profiles.json` compare the main, mirror and shadow
submissions. `views[].water` counts changed display pixels and
those with any channel changing by more than 16 codes after
the water pass. `views[].sortedWater` compares the sorted
draw against the same fixed threshold. Require one extra
reflected draw with the same triangle count, and unchanged
main and shadow counts. These differences measure visibility of the
change. They do not establish which reflection is more accurate.

## Depth

`depth` compares the [captured view](../algorithms/depth-views.md)
with geometry under five camera masks, with the green light
parented to the red light. Check exact refresh counts and
centre colours within two codes. Then double the drawing
height from 720 to 1440 at four lateral offsets. Another
source consumes the refresh slot. Score a 128 × 32 crop in
linear RGB and count newly revealed blue pixels below 25%
blue intensity. A white plane between the red and green
plates tests occlusion at the same pixels. Require exact
geometry on the default resize frame and equal settled
images. Report transient misses separately.

## Scale

`scale` switches internal width from 65% to 80% and back at
1920 and 3840 display pixels. Use a constant angular signal
of bright lines one unit wide on a 1920-unit span. Sample
their exact coverage on each reduced grid. Compare bilinear,
bounded cubic and adaptive Hermite [reconstruction](../algorithms/spatial-resolve.md)
with full-grid coverage. Measure RMS in display values from
zero to one, weakest peak, maximum per-line rise and drop,
and maximum area change in line widths. Require an exact return, opaque alpha,
visible lines and the reduced-grid contrast ceiling within
two codes. These short strips isolate reconstruction. Neither
the strips nor the other charts establish a frame rate.

Check six filters against scalar coefficients within one code
and compare the two Hermite paths on small colour changes.
At 1.25 device pixels per logical pixel, use a physical buffer
of 160 × 1,440 and require 112 × 1,008 at 70% before and after
a nested render target. Query the dimensions before drawing
and require refusal of the same query inside the draw. Compare
all output bytes. At 543 × 547 logical pixels use both r187
entry grids, 679 × 684 after an explicit viewport and 678 × 683
after a target return. Require the same output bytes and a
440 × 443 nested grid at 65%. Check the original logical
viewport and both the renderer and GL physical viewports
after each draw.

## Motion viewport

Use the [graded S6 inputs](viaduct-motion.md#inputs) and a fresh
output directory. Run the normal motion checkbox with resizing
and the bounded, Hermite, adaptive and turn filters on a fixed
display.

```sh
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-viewport "$RECEIPT"
```

The manifest and route receipt identify the build. The two
32-pixel gestures use the live starting view. Allow the full
display to return between gestures. Require five consecutive
size states, full, reduced, full, reduced and full, with repeats
within a state allowed. Read `movement[].frames` in
`viewport.profiles.json`. Record the raw GL viewport at entry
to the main scene and on return. Require zero origin and both
dimensions equal to the copy or, without a copy, the canvas.
Require detail selection to use this same height from the first
changed frame. With reconstruction require the copy at
65% of each physical dimension. The resize path must reduce
the pixel ratio from 1.25 without a copy. A one-column or
one-row difference between paths is possible at fractional
pixel ratios. This check reads GL state and cannot measure
frame pacing.

The same command records `presentation.output` on a separate
page with the profiled bridge, sunlight and `walk-detail=stepped`.
Use station 37 looking along the bearing of 38. The [presentation
check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bridge-travel.mjs)
uses the visit's drawing entry point at the same physical
display ratio. Start with a 1435 × 840 canvas and record
`presentation.beforeShrink` separately. Shrink to 717 × 420
without changing the lens. Require the column cost to fall
immediately. Keep the eye fixed and alternate a resting draw,
five reduced views and a return. Repeat with double-size
sampling at rest. This part explicitly selects reduced draws
and does not estimate GPU time.

Read all 78 profile IDs and the submitted triangle counts.
Call the colour selector a second time on the same camera
to detect any extra step. Require unchanged mirror choices,
a fixed shadow profile on both initial draws, correct physical
grids and an exact return of the levels and image hash at
each rest setting.
Compare all five reduced displays byte for byte by SHA-256
across the two runs. Their initial column cost must fall before
the fourth reduced draw and agree by the fourth and fifth.

For [GPU feedback](../algorithms/motion-resolution.md) also
run the two isolated checks with the workspace Node runtime.

```sh
node --test crates/osage-hologram/web/motion-resolution.test.mjs
node tools/check-motion-budget.mjs
```

The first uses a delayed WebGL double. Enforce the query cap,
order, availability and scale boundaries. The second loads the
actual TypeScript crowd controller, sets the optional actor
count to zero and feeds each controller the cost of the scale
it selected. The replay excludes delay and browser scheduling.
Include a steep increase in cost at each boundary. In order of
decreasing source size the two triples are 32, 19, 7 ms and
19, 5, 3 ms. Count switches and missed deadlines over 360
observations at 60 Hz. Require no more than ten switches and
a p95 inside the deadline for the moving controller.

The viewport command also writes `feedback` for sustained
turns with the normal motion checkbox and a captured pointer.
Advance two horizontal pixels after each draw. The programmed
trace overrides the returned duration only. Query completion
still follows the browser. Feed three 30 ms, three 20 ms,
five 12 ms and then 4 ms samples. Require the exact sequence
of source heights at accepted counts 3, 6, 26 and 41. A timed
full view has one direct scene pass. A timed smaller one adds
one framebuffer copy and a filter. Require the same grid at
both ends of the scene and in projected detail selection.
Release the pointer and verify a full draw with no timer
after the motion hold expires.

On the retry trace feed 32, 19, 7, 19, 7 and 4 ms for
3, 3, 15, 3, 20 and 36 accepted results respectively. Require
the first upward trial at count 21 to end at 24. The smaller
source must survive four more five-sample blocks and recover
only at counts 59 and 74. Inspect every draw including those
without a fresh result.

The observed trace retains actual GPU durations. The relaxed
trace supplies 25 ms against a 30 Hz target and must stay
direct. The absent trace declines the timer extension and
must exercise the existing 65% path. All five use the same
starting view. Read `frames` for actual choices and `samples`
for accepted durations, including the draw on which a result
became available. Viewport inspection and concurrent work
affect timings. These runs check feedback. Hardware frame
rates require separate measurements.

## Turning at a fixed eye

Run the [turn filter](../algorithms/turn-resolve.md) with
the same [graded inputs](viaduct-motion.md#inputs). Use
different empty output directories for the two runs.

```sh
node --test crates/osage-hologram/web/spatial-resolve.test.mjs
node tools/check-render-modules.mjs turn
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-turn-resolution "$RECEIPT"
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$TREES" --bridge-turn-trees "$RECEIPT"
```

In the software browser, force loss and restoration on the
test context. Require reuse flags false, true, false, true,
the spatial output on return and successful disposal.
On each grid check 33 phases per axis, both polarities,
integer motion, changed colours, flat backgrounds and a
newly exposed margin. The hue test deliberately gives both
grids a small phase offset. Count the channels that changed
without the colour guard and require zero changes with it.
Translate a saturated strip through 17 positions at six
slopes. Compare with exact pixel coverage. Separate signed
area bias, area RMS and the largest per-row peak-to-peak
variation. Record peak and centroid errors as well as
display and successive errors. This separates the weights from the
perspective matrix, checked independently on a parented
camera and an off-axis lens.

Read `turn-resolution.profiles.json` for two nine-frame
turns at 720p, 1080p and 1440p. Prepare each path with an
unscored direct draw. At each position use the same direct
full-size view for both reduced grids, with one independent
history per grid and one common copy per grid for all
methods. Request the 60 Hz controller to select the timed
path's [geometry history](../algorithms/pose-retention.md).
The audit itself sets the grids. Immediately after the
reference draw issue one extra unscored 65% draw with its own
linear filter. Require its raw hash (`beforeHalf`) to equal
the 65% hash after the 50% draw on every pose. Exclude the
probe from filter timings and histories. Require the integrated display output to
equal the separate filter and one copy per reduced draw.
The synthetic timestamps are 1/60 s apart. This tests the
choice of samples independently of software execution time.
Use `turn-trees.profiles.json` for the separate 720p run with
directional trees, depth-sorted reflections and full sky.
It saves every direct, linear, Hermite, [area](../algorithms/area-reconstruction.md),
adaptive and turn image at 50%, 65% and 85%. Check the same full
reference for all three scales. For each turn and scale require
at least 3% lower pooled RGB RMS for area than for linear, with
lower edge and motion errors. The spatial check also requires at
most half the Hermite variation in integrated line brightness
for three contrasts on aligned and unaligned rows.
In the viewport check repeat the programmed turn with the
same filter. Verify that every first draw after a size
change or release starts without an earlier observation.

Count display and edge errors as in the spatial comparison.
For motion, subtract consecutive signed RGB errors in
display coordinates. Reset for each grid and turn. Pool
squared errors over the corresponding component counts
before taking the square root. A smaller value means closer
agreement with the full-resolution change. It cannot alone
demonstrate steady brightness or interactive performance.

## Captured grids

Use the [grid study](viaduct-motion.md#output-grids) output as
an optional input. No running world is needed for this replay.

```sh
node tools/check-render-modules.mjs --grids "$OUT" --time
```

Check the three sizes and five views before loading any PNG.
Require the recorded scene, full sky field, camera, lighting
preset and full submissions to agree across the three grids.
Require fewer main column triangles with the selector enabled.
Verify all thirty decoded RGBA8 hashes and the native counts.
Check a one-to-one upload at 1440p for the ten largest inputs.
For each smaller pair use [matched image errors](../algorithms/resolution-errors.md)
against the corresponding 1440p fine reference. Require identical
Hermite and `hermiteFlat` output bytes. Compare `coverage` with
the number of output pixels and aligned groups of four.

Omit `--time` for image checks alone. With it, read `samples`
in milliseconds in order A B B A B A A B. A is original
Hermite and B its flat-cell variant. Draw the warm selected
texture and synchronise each sample with a one-pixel read.
Neither method pays for the source scene in these measurements.

## Oblique scale and motion

`oblique` draws a 160 × 120 crop at display pitches 1 and 0.5
in the same 1920-unit space. Integrate a unit-width strip about
x + s y = p. Use slopes 1/8, −3/8 and 7/8 and 17 phases from
−0.5 to 0.5. Compute coverage from the difference of two
cumulative areas for a sum of uniform coordinates. Reflect y
for negative slopes. The Node test compares this integral with
independently clipped horizontal segments in 2,048 subrows.

Use the same greyscale signal for all three channels. Run the
three filters on 104 × 78, 128 × 96 and the first input again.
Require identical returns, opaque grey and no new peak beyond
two byte codes. Ignore eight rows on each side. Check analytic
row area against sqrt(1 + s²). Score the whole row for peak,
centroid and relative area, and a fixed 12-unit horizontal band
for pixel RMS. Measure centroid displacement from sampled truth
in display pixels. The opposite phases and rows should cancel
under a half turn. Reject a mean displacement over 1/32 pixel
or a single row over 0.75 pixel from the continuous centre.
The software check includes synthetic shift failures in Node.

Per slope and pitch, `jump`, `areaJump` and `positionJump`
compare 80% with 65% at the same phase over 1,768 rows.
`moving` compares successive errors in row peak at a fixed
density over 1,664 pairs. Report RMS, signed mean and maximum
absolute value. This exercises the filter with prepared inputs.
The vertical check also exercises render target allocation.
