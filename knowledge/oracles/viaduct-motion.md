---
type: Attested Computation
title: Viaduct detail in motion
description: Isolate model changes during a camera turn and approach at two resolutions.
status: draft
tags: [oracle, paris, rendering, geometry, lod]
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
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bridge-motion.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-25T21:26:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Use the [graded S6 build](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#sky-visibility-under-a-viaduct-d-1030),
its 58-station receipt and a WebGL 2 browser with multi-draw.
The wrapper starts a loopback visit in an isolated network namespace.
Use a fresh output directory for each study.

The graded reference has manifest `6a9de9a9…` and receipt
`87ac026a…`. Before captures the [surface clearance check](../algorithms/surface-clearance.md)
reads the active static meshes on the camera's layers with
visible, colour-writing materials. It checks the horizontal road
at −1.14 m against the opposite bank. Require at least 480 m²
of pairwise overlap and a 1 to 5 cm gap on the S6 surfaces.
Reject interior overlaps within either layer and ignore areas
at or below 10⁻⁶ m² in all three comparisons.
Record the result per run. The older flat build `788e24d3…`
has a matching 58-station receipt `831faad8…` but fails this
check. Do not mix moving cameras from those two recordings.

```sh
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-motion "$RECEIPT"
```

# Computation

Keep high sun, static sky visibility and the
[profiled bridge](../modules/viaduct-profiles.md). Freeze walkers.
At station 37 use the bearing from 38, rotate through 36 steps of
10 degrees and close at the initial bearing. Then move to station 38
in 20 equal steps with that initial bearing. Include the starting
pose as a reference and exclude it from each sum.

Render each pose at full column detail and at each
[selection setting](../algorithms/instance-detail.md). Use the
visit's real batch for the active setting. The two controls track
their own camera histories and supply only geometry indices to that
same batch. Prime each setting at the first pose and repeat it to
check ID stability. Refresh the river each time. Identify the main
eye by camera identity. Require a separate, persistent reflection
camera and a 640 × 360 target. Reject duplicate column draws per eye
and check that any refreshed shadow uses only the middle profile.
Check the draw counts and the closing image hashes of both stable
settings. Require the active setting to stay below one pixel in a
thousand over the threshold in every sampled turn view.

At a change, render the current pose again. For each pass, replace
only the indices of columns submitted both now and one step ago
with their previous values. Keep newly admitted geometry unchanged.
Read the submitted IDs from the Three.js r187 indirect texture
after frustum culling. Check every replayed ID and both submitted
sets. A submitted column can still be hidden by closer geometry.
The replay bypasses the selectors so it cannot
affect the next selection.

# Measurements

`motion.profiles.json` holds the manifest and receipt digests and
one run per target height. `turn` and `walk` aggregate main and
mirror column triangles, switch counts, pixels exceeding 16 in any
RGB channel against full detail, the subset in the outer tenth on
either side and the replacement-only difference. Report the worst
single view as well as cumulative counts. A zero switch count only
excludes geometry replacement. Shading and visibility still change.
The [graded measurements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#viaduct-detail-in-motion-d-1033-to-d-1036)
include fixed views, the two movement paths and the cost of
preserving a stable selection near the edges.

Use `--bridge-film` in place of `--bridge-motion` to capture a separate
10-second, 14.4 m camera move at 1080p. Each version saves 300 PNGs.
`film.profiles.json` records poses, frame hashes and draw counts.
The versions use the same path and different bridge geometry, each
with its own lighting occluders. This is an offline visual check.
The output cadence says nothing about real-time presentation.

## Resolution recovery

Run the same wrapper with `--bridge-resize` in place of
`--bridge-motion` and a fresh output directory. Read
`resize.profiles.json`. Keep the camera bearing of station 38
and survey 21 evenly spaced positions from 37 to 38. At each
position run a fixed-pose sequence at 80, 65, 80, 65, 65, 80,
100, 65, 65 and 100 percent. Compare ordinary and 25% retention,
a one-draw hold, hold plus recovery, [pose retention](../algorithms/pose-retention.md)
and a fresh selector.
Use the normal projection and budget of each profile. Count
a geometry switch when either draw submitted the placement.
A second stationary reduced draw exhausts the hold.

Render the first position with the most ordinary reversals
on the first return to 80%. Keep the original shadow pass and
640 × 360 mirror. Compare all variants with all-fine geometry
at each internal size and with the first image at that size.
Read maximum channel error, its sum and the count over 16 in
RGB. Check the combined selection against a fresh camera for
every placement on increases in the survey. Require matching
pixels on increases at the rendered position. Record triangle
counts, draw calls, culling changes and switches in each view.
With pose retention require every survey level to match the
fresh choice at the fixed eye. Verify all ten rendered images
against the fresh selector and require identical returns.
Require stable mirror profiles and culling. This comparison
does not exercise a moving eye or time a dynamic controller.

## Moving resolution change

Run with `--bridge-travel` and inspect `travel.profiles.json`.
The [moving trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bridge-travel.mjs)
uses the same 21 eyes, then reverses direction. Keep each
selector's history for both legs. Alternate 20 steps at 65%
and 14 more draws at rest at 65% with one full-size stop.
Start at full size and repeat the entire path separately at a
constant 65%. The pause samples a nominal 30 Hz cadence. The
test does not measure a controller or its response time.

Advance an additional ordinary selector on the same poses
at 100%. For every adaptive draw compare the `pose` levels
and submitted indices with the corresponding fixed-scale
selector. This includes periods of movement while its grid
was absent. A fresh camera need not agree after an approach.

Combine pose retention with a 1.15 step in the separate
`poseStep` control. Check every placement against the same
reference. No choice may be coarser. Require equality on
the fourth and subsequent reduced draws and immediately at
full size. Compare the peak number of replacements during
motion with `pose` alone. Score stops separately.

For each policy count submitted triangles and distinguish entries,
exits and switches among placements present on consecutive draws.
Read back every adaptive draw with a switch in any policy. Hold
the mirror at the intermediate profile, keep the shadow pass and
compare the main view with all-fine geometry. For replacement
pixels replay only common placements with their previous profiles
at the current pose and scale. Require equal sets of submissions
for the pair and compare with the survey. Keep the two full-size
stops separate when reporting peaks. Count the release after a
hold as part of motion. Only the adaptive path gets pixel replays.

## Output grids

Use `--bridge-grids` with the same graded inputs and a fresh output
directory. Read `grids.profiles.json` and the PNGs named
`HEIGHT-POSE-ROLE.png`. Capture the return, outward, post,
foot and sunset views at 720p, 1080p and 1440p. Keep the
radial threshold at one pixel and use the same full sky field.
Require matching field hashes and clearance in all runs.

The `full` images keep the columns at their finest level in
both colour passes. Verify the same draw and triangle counts
in each pass across resolutions. The `auto` images use the
normal selector. Hold the non-column triangle counts constant
for each pair. A third draw, `crossed`, keeps the main columns
fine and replays the last adaptive mirror selection. Check its
two sets of submissions against the corresponding source passes.
Check cold and renewed shadow geometry and require a shared
cached shadow while comparing the three readbacks.

Read `differences.auto` for the whole adaptive change against
full detail, `differences.crossed` for the reflection alone and
`differences.direct` for the change in the main view with that
adaptive reflection. For each pixel with a combined difference
above 16 in at least one 8-bit RGB channel, `parts` counts
whether the crossed RGB equals the full result (`main`), the
adaptive result (`mirror`) or neither (`mixed`). The two
isolated counts can overlap or cancel. The classification
describes only the captured substitutions.
These resolutions are software-rendered controls. Actual frame
presentation on the target hardware remains unmeasured.
Use the [captured grid comparison](render-modules.md#captured-grids)
to replay these same thirty images on a common 1440p display.
