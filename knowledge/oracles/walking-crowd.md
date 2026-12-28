---
type: Attested Computation
title: Walking crowd in a browser
description: Compare skin displacement, image differences and the time to act alongside 512 animated characters.
status: draft
tags: [oracle, animation, skinning, browser, missions]
runtime: shell
parameters:
  - { name: OSAGE_BROWSER_MEMORY, type: string, required: false }
  - { name: OSAGE_SKIN_AT_START, type: string, required: false }
  - { name: OSAGE_MOVING_CROWD, type: string, required: false }
  - { name: OSAGE_WALK_SETUP, type: string, required: false }
  - { name: OSAGE_WALK_STATIC, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/packages/client-three/bench/walk-worker.mjs
  receipt: [actors, keys, cacheBytes, packedBytes, setupMs, fetchMs, poseMs, drawMs, uiMs, frames, peak, replaced, terminal, confirmed]
attester:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/socket/realtime.rs
generated: { by: "OpenAI/Codex", at: "2026-12-20T20:20:52Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Computation

Use installed workspace packages, Node, Chromium and the Quaternius
Universal Animation Library from the [manifest](https://github.com/smichea/osage/blob/main/assets/manifest.toml).
Build the SDK first. Run from the repository root.

```sh
npm run build -w @osage/sdk
npm test -w @osage/sdk
node packages/client-three/bench/compare-walk.mjs
OSAGE_BROWSER_MEMORY=1 cargo test --release --locked -p osage-server --lib \
  scenario::tests::socket::realtime::browser_controls_in_a_walking_crowd \
  -- --ignored --nocapture --test-threads=1
node packages/client-three/bench/run-walk.mjs --inspect
node packages/client-three/bench/run-walk.mjs --inspect '' T1
OSAGE_BROWSER_MEMORY=1 cargo test --release --locked -p osage-server --lib \
  scenario::tests::socket::realtime::browser_controls_with_ \
  -- --ignored --nocapture --test-threads=1
```

The [numerical comparison](https://github.com/smichea/osage/blob/main/packages/client-three/bench/compare-walk.mjs)
loads the two mannequin primitives in UAL1_Standard.glb. Check 65
joint bindings, rest positions, nonnegative normalized weights and
an identity mesh transform. Include the rest joint origins in the
boxes. Evaluate Walk_Loop with the Three.js mixer at 321 times over
the full 1.333 s cycle. Generate [shared skin clips](../algorithms/skin-clip.md)
for 10 mm (T1) and 2 mm (T4) mesh-space tolerance.

Compare with the first passing uniform linear grid, testing every
integer interval count in ascending order through 320. Recheck
each candidate against the same source times using independent
corner transforms. Also hold the previous key on those same uniform
grids. Round trip each clip through the SDK cache. At each grid time
and at all 320 intervening midpoints compare all 8,546 vertices to
Three.js getVertexPosition. Also check the [direct player](../algorithms/shared-clip-interval.md)
against the mixer. Report maximum Euclidean displacement. Require the
two interpolated modes to pass both vertex checks, the source-grid box
check and a smaller cache for this clip under adaptive selection.

The [local server](https://github.com/smichea/osage/blob/main/packages/client-three/bench/run-walk.mjs)
builds the worker in memory. All four clients load the same glTF.
The three cached clients receive a prepared clip over loopback.
Set `OSAGE_SKIN_AT_START=1` to prepare in the worker instead.
For all paths, use a [bounded scene queue](../algorithms/latest-frame.md)
and one live [role](../modules/browser-participant.md). Keep the
[short appointment](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#react-before-the-next-routine-read)
and the independent region clock. No artificial draw delay.

The direct path uses 512 independent channel players on one reusable
scratch hierarchy. Each pose produces its own complete palette.
The cached paths sample at the same per-actor offsets using elapsed
page time, including missed draws. Time all 512 evaluations together.
Then project joint origins and draw limb, torso and head segments on a
640 × 360 software canvas. Keep root positions separate. The page
reports callback and draw completion gaps from its own clock. Require
a terminal watch, one admitted order at 41, success at 111 and every
committed frame equal to the direct reference for those inputs.

### WebGL2 comparisons

The [surface check](https://github.com/smichea/osage/blob/main/packages/client-three/bench/inspect-bodies.mjs)
requires local headless Chromium with SwiftShader. The optional argument
after `--inspect` writes one directional-light sample to a new PNG.
Omit it or use an empty string to retain no image. A second argument
selects the clip tolerance, with T4 as default.

Use separate Three.js skinned meshes and one shared skeleton per actor
as the reference. Both renderers use the same material, transforms,
binding, animation times and compact clip. Compare [instanced surfaces](../algorithms/skin-instances.md)
at four phases, including both endpoints. Move all actors from outside
the view and reverse their slots. Compare the union of foreground
pixels, the symmetric difference of their masks, mean absolute RGB
channel difference, reconstructed orthographic depth and shadows from
directional and point lights. Require less than 0.2% mask difference
and mean error below 0.5 colour levels or 0.1 mm. Verify that lights
and a tangent-space normal map actually change the reference.

At about 18 pixels per person, vary the triangle budget for 64 rotated
walkers. Repeat the individual and grouped comparison on the chosen
mesh. Independently compare [distant impostors](../algorithms/skin-impostors.md)
with the original skinned surfaces for 128 walkers at two headings,
fractional pixel offsets and phases that do not coincide with the
sheet grid. Check cycle wrapping, slot order, removal and lifetime.

The [surface worker](https://github.com/smichea/osage/blob/main/packages/client-three/bench/body-worker.mjs)
uses the same appointment and independent animation phases. Render
512 walkers at one heading, in colour without shadows. Read one pixel
before reporting each completion. Check actual draw and triangle counts
and reject a WebGL error. Measure setup through scene preparation,
render time including synchronization, intervals between completions
and gaps between page callbacks. The first draw includes lazy shader
work. The region allows time before assignment for client startup.
No extra time is available to act once the mission starts.

### Moving perspective observer

Build the SDK and use a local Chromium with SwiftShader as above.
The [image and selection checks](https://github.com/smichea/osage/blob/main/packages/client-three/bench/inspect-moving.mjs)
use the T1 clip by default. Give an empty image path and T4 to repeat
with the more precise clip. The sheet settings stay the same. Allow
32 MiB at T1 and 64 MiB at T4 for sheet and pose textures combined.

```sh
node packages/client-three/bench/run-walk.mjs --inspect-moving
node packages/client-three/bench/run-walk.mjs --inspect-moving '' T4
for mode in reference reduced plane surface minimum adaptive
do
  OSAGE_MOVING_CROWD="$mode" OSAGE_BROWSER_MEMORY=1 \
    cargo test --release --locked -p osage-server --lib \
    scenario::tests::socket::realtime::browser_controls_with_distant_actors \
    -- --exact --ignored --nocapture --test-threads=1
done
```

The moving paths use the existing T1 distant-actor session. Read the
`moving` field for the representation. Use only this test filter with
`OSAGE_MOVING_CROWD`. Omit the variable for the original fixed view.
The [scene](https://github.com/smichea/osage/blob/main/packages/client-three/bench/moving-scene.mjs)
moves 512 actors on offset circles using elapsed seconds and individual
cycle phases. The perspective observer moves laterally and forward at
different frequencies. The camera has a 54° vertical field of view.
No actor or camera motion advances the authoritative scenario.

The reference uses [batched full geometry](../algorithms/skin-instances.md).
The reduced mode gives everyone the 1,535-triangle mesh. The four
[mixed paths](../algorithms/skin-crowd.md) use the same vertical lighting
and an animated sheet at 16 azimuths, 32 phases and 72 texels per tile.
A projected height of 56 pixels selects geometry. Drop back to the
sheet below 44. Views steeper than 15° require geometry. Plane uses
root depth and full near geometry. Surface samples depth. Minimum
switches near bodies to reduced meshes. Adaptive begins with four
optional upgrades and reports each synchronized worker render to the
budget controller. At 1280 × 720, verify the drawing buffer and the
expected number of calls and triangles for each completed frame.
Complete one initial draw before connecting, reporting its cost in
`readyMs`. Omit this initialization from feedback and frame intervals.

The visibility check moves a depth-only occluder across the same
body at eight offsets, four viewpoints and known phase and heading
keys. Compare covered pixels only where both unobstructed masks agree
the actor is present. Require less than half the root-plane errors in
each case and equivalent unobstructed images. Keep silhouette errors
separate. At five camera times with continuously varying headings
compare each representation against the full mesh, including a fixed
four-slot allocation for a repeatable mixed image. The moving image
guard is below 9% mask disagreement and 20 levels mean RGB error on
each sample. Test identity and slot reordering, a selected override,
duplicate and absent actors, switching thresholds, phase continuity,
incompatible bindings, quota recovery and invalid samples separately.

### Daylight response

Use the [daylight check](https://github.com/smichea/osage/blob/main/packages/client-three/bench/inspect-light.mjs)
to compare full geometry with frozen images at 72 and 60 texels and
[scene lighting](../algorithms/skin-lighting.md) at 60 texels. The
direction and palette follow the Paris daytime arc. Keep the sky
constant and use two instants 14% and 86% of the way along the arc.
For the paced trial sweep between them over 20 seconds, with a moving
observer, feedback on mesh upgrades and one private order as above.

```sh
node packages/client-three/bench/run-walk.mjs --inspect-light
node packages/client-three/bench/run-walk.mjs --inspect-light '' T4
for mode in frozen relit
do
  OSAGE_MOVING_CROWD="$mode" OSAGE_BROWSER_MEMORY=1 \
    cargo test --release --locked -p osage-server --lib \
    scenario::tests::socket::realtime::browser_controls_with_distant_actors \
    -- --exact --ignored --nocapture --test-threads=1
done
```

Hold each camera and pose constant across its pair of images. Measure
absolute per-channel error in the signed change of display RGB against
the full geometry, then average the two absolute colour errors. Use
only pixels covered in both representations and require the same
silhouette for both lights and both 60-texel paths. Require less than
half the frozen response error and lower absolute colour error on every
sample. Check four camera bearings and pose keys with the original
material and again with constant base colour, tangent normal, metalness
and roughness maps. Use three times for all 512 trajectories with
four full upgrades and the original materials. Limit mask disagreement
to 12% for the enlarged single actor and 9% for the crowd. Check the
padded allocation limit and release all textures back to the baseline
after a first standard material initializes the shared lighting lookup.

### Drawing windows and resolution

Run after building the SDK. Append `'' T4` to either inspection to
repeat the image comparison with the finer motion clip. For the live
comparison on this host restrict the release test and its descendants
to Linux CPU IDs 4 through 9. On another host record the chosen CPU set.

```sh
node packages/client-three/bench/run-walk.mjs --inspect-trim
node packages/client-three/bench/run-walk.mjs --inspect-scale
for mode in relit trim small scale
do
  OSAGE_MOVING_CROWD="$mode" OSAGE_BROWSER_MEMORY=1 \
    taskset --cpu-list 4-9 nice -n 19 ionice -c3 \
    cargo test --release --locked -p osage-server --lib \
    scenario::tests::socket::realtime::browser_controls_with_distant_actors \
    -- --exact --ignored --nocapture --test-threads=1
done
```

[Check the windows](https://github.com/smichea/osage/blob/main/packages/client-three/bench/inspect-trim.mjs)
against the bilinear footprint of every nonzero alpha texel in all
512 captured cells. Compare square and trimmed render times at 720p,
alternating order for 96 pairs after eight warmup pairs. Use no
optional upgrades. Include submission and a synchronized read of one
pixel in each time. Every twelfth pair, outside the timer, also draw
the aligned square and full geometry. Check coverage and colour
against both references. Read back the atlas only for this check.
For occlusion, `--inspect-moving` repeats the sliding obstacle trial
with trimming. The separate `--inspect` check exercises missing,
translated and disposed instance bounds.

[Check resolution](https://github.com/smichea/osage/blob/main/packages/client-three/bench/inspect-scale.mjs)
with five views at 720, 630, 540 and 450 lines. Use a single selected actor
and zero optional upgrades. Draw each result onto a 1280 × 720 2D
canvas with browser image smoothing. Against full geometry at 720p,
measure mask disagreement at half coverage over the mask union
and mean absolute RGB error on shared pixels. This scaling comparison
does not measure the display compositor. A separate deterministic
duration sequence tests overload, cooldown, stale observations,
scale limits, recovery and return to optional upgrades.

The paced trial keeps the displayed canvas at 1280 × 720 CSS pixels
and checks its size at each change. `relit` uses D-973. `trim` adds
[trimmed and aligned views](../algorithms/skin-window.md). `small`
uses those same views at fixed 540p. `scale` enables
[resolution feedback](../algorithms/crowd-resolution.md) at the same
three sizes. All four keep the original mesh budget at their highest
available size. Report the actual drawing-buffer height counts, one
per completed draw, including the first one before any interval.

### Street, visibility and lighting

Build the SDK first. Use the same release control with the commands
below. Select `T4` instead of `T1` for the finer clip during inspection.
The paced case uses T1. Keep the CPU set constant while comparing
paths. For the constrained run on this host insert `taskset --cpu-list 4-9`
before `nice`. Leave `DISPLAY` and `WAYLAND_DISPLAY` unset.

```sh
for check in street daylight scale
do
  node packages/client-three/bench/run-walk.mjs "--inspect-$check" '' T1
done
for mode in street frustum walls lambert vertex economy
do
  OSAGE_MOVING_CROWD="$mode" OSAGE_BROWSER_MEMORY=1 \
    nice -n 16 ionice -c3 cargo test --release --locked -p osage-server --lib \
    scenario::tests::socket::realtime::browser_controls_with_distant_actors \
    -- --exact --ignored --nocapture --test-threads=1
done
```

[Build the junction](https://github.com/smichea/osage/blob/main/packages/client-three/bench/street-fixture.py)
in memory with Python 3 and the existing Passy geometry functions.
Street axes use the [local reference](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/block.geojson)
from IGN, BD TOPO®, retrieved 7 December 2026, Licence Ouverte 2.0.
The pavement and twelve buildings are illustrative. No new asset is
installed. The 22,068 triangles in two opaque draws exclude the
surrounding terrain, sky and shadows. Move 480 walkers in four lanes
along the avenue and 32 more on Rue des Eaux at 1.2 m/s, looping at
the ends. The perspective eye moves back and forth along the side
street and pans toward the crossing under changing daylight.

[Check visibility](https://github.com/smichea/osage/blob/main/packages/client-three/bench/inspect-street.mjs)
at sixteen views spaced 1.25 seconds apart, each at 720, 630, 540
and 450 lines. Keep zero optional
upgrades. Select walker 187 and require its full mesh to return after
occlusion. Compare every RGBA byte with ordinary Three.js batch
culling (`street`), then per-actor frusta (`frustum`) and finally
twelve solid rear walls (`walls`). Validate each rectangle against
its two source triangles in world space. Check all 512 submissions,
draw calls and triangle counts including the renderer's own batch
rejections. Require walls to withhold at least a quarter of the
in-frustum actors in aggregate. Check clipping, displaced depth, wall
edges, both orientations and malformed rectangles separately.

[Check daylight](https://github.com/smichea/osage/blob/main/packages/client-three/bench/inspect-daylight.mjs)
at the same views at 720p with the crowd removed. Compare standard, Lambert
and [vertex daylight](../algorithms/vertex-daylight.md). Require
identical alpha and lower mean absolute display RGB error for the
vertex path than Lambert on the covered street. Add a point light and
require a changed reference and an exact match to it. Then restore
all 512 animated walkers with wall filtering, zero optional upgrades
and a 960 × 540 buffer. After six warmup triples, rotate the order
over 48 camera positions. Include placement and a one-pixel
synchronized read in each draw. In the paced case `lambert` and
`vertex` change the street material only, relative to `walls`.
`economy` also permits a fourth 800 × 450 step below 540p.
Keep the same displayed canvas size and verify the same private
decision as before.

### Regional poses and first use

Build the SDK, use the same local Quaternius walk and junction as in
the street control and keep the region and the browser on the same
host. Use the existing release command with these filters. On this
host the constrained runs use logical CPUs 4 through 9. Repeat the
inspection with T4 for the finer motion clip. Compare the PNG files
at a given tier byte for byte. Supply fresh output paths on each run.

```sh
unset DISPLAY WAYLAND_DISPLAY
for setup in cold compile upload empty
do
  OSAGE_WALK_SETUP="$setup" taskset --cpu-list 4-9 nice -n 17 ionice -c3 \
    node packages/client-three/bench/run-walk.mjs --inspect-ready "$setup.png" T1
done
for setup in cold empty
do
  for tier in t1 t4
  do
    OSAGE_WALK_SETUP="$setup" OSAGE_BROWSER_MEMORY=1 taskset --cpu-list 4-9 \
      nice -n 17 ionice -c3 cargo test --release --locked -p osage-server --lib \
      "scenario::tests::socket::realtime::street::regional_walkers_$tier" \
      -- --exact --ignored --nocapture --test-threads=1
  done
done
```

[The region](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/socket/realtime/street.rs)
uses the metre-spaced lane samples for 512 ordinary public Transforms.
It starts the paths with the first participant, then publishes on the
30 Hz region clock. Its fourth lane stops for two seconds after six
seconds. Only the server knows this schedule. Every actor has a
regional ID. The 7 Hz appointment exercise runs independently on
that region. This joins a real public load and a real private mission.
The pedestrians serve as a scripted replication load. They do not
each simulate a mind or participate in the appointment.

[The page](https://github.com/smichea/osage/blob/main/packages/sdk-ts/test/browser/client.mjs)
applies the replica before sending snapshots through
[LatestFrame](../algorithms/latest-frame.md). The
[walking sampler](../algorithms/walking-poses.md) uses two ticks of
delay, a five-tick gap limit, 3 m/s speed limit and the existing
[walk calibration](../algorithms/replicated-footfalls.md) of
0.979 × 40 / 30 m per cycle. The worker advances only the daylight
and camera locally. It draws no pedestrians before admission.
Require 512 actors, more than 400 updates per actor in aggregate,
the same order and the full reference commit sequence.

For actor 188, look up its submitted position in the active instance
ranges. Check the actual sheet cell or mesh interpolation attributes
for the phase. The page measures the longest stationary interval with
unchanged phase followed by movement over 20 cm and a different phase.
The region requires more than a second of this stop, exact coordinates
and agreement to 0.005 cycle with the accumulated server path. A
submitted instance is evidence of placement, not a proof of visibility
at a particular pixel.

[The startup inspection](https://github.com/smichea/osage/blob/main/packages/client-three/bench/inspect-ready.mjs)
uses a fresh software browser and a deterministic first set of poses.
Measure through the first empty street draw, then the first populated
draw at 720p with four optional upgrades, then twelve further draws.
Read a pixel for completion. Compare the first populated images. The
street image sweep additionally tests an interrupted preparation and
checks the entire previous framebuffer and the restored scissor state.
In the regional trial use the economy settings. End timing at the
terminal role reply before the WebSocket close handshake. Record the
first visible workload separately from gaps between completions.

### Following an account through a walking body

Use the same software browser and six CPU IDs. Start with the
[ordinary test](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/socket/realtime/street/cast.rs)
on synthetic lanes. It checks all 512 roles at every committed cut
in two otherwise identical drafts. An exact replay from the first
checkpoint must recover all commits and the private state.

```sh
cargo test --locked -p osage-server --lib one_changed_account_moves_only_its_listener_after_receipt
unset DISPLAY WAYLAND_DISPLAY
for tier in t1 t4
do
  OSAGE_WALK_SETUP=empty OSAGE_BROWSER_MEMORY=1 taskset --cpu-list 4-9 \
    nice -n 17 ionice -c3 cargo test --release --locked -p osage-server --lib \
    "scenario::tests::socket::realtime::street::cast::walking_minds_$tier" \
    -- --exact --ignored --nocapture --test-threads=1
done
```

In the paced exercise, use the junction's lane points as endpoints
in a synthetic copy of the appointment frame in centimetres, with
axes east, north and up. These are invented links. The dated occasion
in the appointment template makes no claim about this drawing. The
private guide has one memory, with value A or B. Both paths are
available in both runs. The guide and walker meet at the same anchor.
A report leaves at tick 0 and reaches the walker at 1. The walker
uses the report to choose. The other 511 walkers use their own
successful sights at tick 0. Check each resulting proposal, its
specific evidence, two crossings, eventual arrival at
128 and the corresponding belief. Issue no player order to a walker.

Each body has a public ID unrelated to the private role number.
Sample its [track](../algorithms/scenario-bodies.md) at 30 Hz.
The publishing system receives the approved host and reads no
separate drawing or A/B switch. It requests a [five-tick refresh](../algorithms/transform-refresh.md)
for each walking body. The camera, worker and page run the unmodified regional
variant. Require the submitted instance for body 188 to hold its
intermediate position and phase before resuming. Compare position
to lane sample 99 and phase to the initial phase plus straight travel
from lane 3 sample 92 in calibrated cycles. The test allows a circular
error under 0.005 cycle. A scripted participant has the same private
deadline as in the scripted control. Compare its entire run with
direct execution for its actual order. Use the same scripted control
on the same build to help interpret timing.

### Checking static triangle submission

[Compare the three draws](https://github.com/smichea/osage/blob/main/packages/client-three/bench/inspect-static.mjs)
on the local junction using the same installed walk and the same
software WebGL 2 environment. Keep the CPU set and scheduling of
the regional control.

```sh
unset DISPLAY WAYLAND_DISPLAY
for tier in T1 T4
do
  taskset --cpu-list 4-9 nice -n 17 ionice -c3 \
    node packages/client-three/bench/run-walk.mjs --inspect-static '' "$tier"
done
```

Compare the two complete static surfaces against Three.js r187
BatchedMesh and [ordered index ranges](../algorithms/static-triangles.md).
Both filters use groups of 64 consecutive triangles. The library
control reuses vertices within each group. Enable per-object sphere
tests, disable instance sorting and record multi-draw support.
Use the same vertex daylight material, animated population of 512,
wall and actor visibility tests and zero optional upgrades. Include
the camera movement and light arc over 20 seconds of simulated time.

At each of 720, 630, 540 and 450 lines compare all RGBA bytes at
32 instants. Count changed bytes for the library control. Require
exact matches for ordered ranges. Exercise edge contact, complete
rejection, restoring visibility, changing membership at a fixed
length, partial uploads, ownership, restart markers and invalid
bindings with separate controlled geometry.

At 800 × 450 warm six steps, then rotate submission order for
72 steps. Time from camera and pose advancement through a one-pixel
synchronized read. Exclude switching between test paths, loading,
static preprocessing and full-image comparison. Subtract the
submitted actors' calls and triangles from the renderer's totals.
Report index bytes requested for updates separately from initial
allocation and other GPU transfers. Require a 30% reduction in
static triangles and a 60% reduction in index bytes from the
32-bit update. Report the 10% median timing goal independently.

For pacing repeat the [walking decision command](#following-an-account-through-a-walking-body)
with `OSAGE_WALK_STATIC=full` and `OSAGE_WALK_STATIC=ranges`.
Regional sessions default to `ranges`. Use `full` for the
earlier regional and startup trials. Check the same mission,
admission, body and timing conditions in both modes.

# Limits

There is one connected participant and a visual crowd. In the
walking decision control each displayed person has a separate
private mind with a simple response policy. No crowd member
has an independent network session. The canvas
control draws projected skeletons. A separate WebGL2 control rasterizes
surfaces in software. Neither measures physical GPU memory, scanout or
human reaction time. T1 and T4 set the requested tier and local motion
tolerance. They run on one host.
A finite sample grid cannot bound untested times. All costs depend on
clip, browser scheduling and host load.

# Local evidence

20 December 2026 on Linux, Intel Core i5-1335U, Node 26.12.0,
Three.js 0.187.0 and headless Chromium 155.0.8059.84 with GPU
acceleration disabled for the canvas runs and forced software WebGL2
for the surface runs.

| Grid | Keys | Data bytes | Max sampled vertex, mm | Max midpoint vertex, mm | Max sampled box, mm |
| --- | ---: | ---: | ---: | ---: | ---: |
| T1 held | 33 | 102,960 | 150.174 | 158.283 | 151.621 |
| T1 uniform | 33 | 102,960 | 8.092 | 7.374 | 8.174 |
| T1 selected | 27 | 84,348 | 9.952 | 9.914 | 9.983 |
| T4 held | 81 | 252,720 | 51.136 | 59.635 | 51.530 |
| T4 uniform | 81 | 252,720 | 1.016 | 0.953 | 1.032 |
| T4 selected | 53 | 165,572 | 1.929 | 1.899 | 1.961 |

Each encoded clip adds 16 bytes. The selected grids saved 18.1% and
34.5% of the uniform data respectively. Uniform interpolation was
more accurate. The direct evaluator stayed within 0.00030 mm of
the mixer at the box corners. At 160 source intervals a T4 midpoint
missed its 2 mm target at 2.056 mm. Doubling the grid changed which
keys were kept while retaining 53. One Node run took 21 ms to build
the reference grid and 393 and 125 ms to select the T1 and T4 keys.

### Paced browser comparison

Three fresh profiles per mode used the prepared cache and
[Linux memory sampling](../techniques/paris-browser-memory.md).
Other workspace checks overlapped the first two series. Each entry
is the median of the per-run statistic. Triples show median, 95th
percentile and maximum milliseconds.

| Mode | Pose work for 512 actors | Draw completion gap | Page callback gap | Median snapshots replaced |
| --- | --- | --- | --- | ---: |
| Direct T1 | 6.8 / 14.5 / 18.5 | 16.7 / 20.3 / 24.5 | 16.7 / 16.9 / 17.3 | 3 |
| Uniform T1 | 1.4 / 1.8 / 3.5 | 16.7 / 17.9 / 22.0 | 16.7 / 16.9 / 20.5 | 0 |
| Selected T1 | 1.3 / 1.7 / 4.2 | 16.6 / 17.9 / 20.3 | 16.7 / 16.9 / 17.9 | 0 |
| Selected T4 | 1.1 / 2.0 / 5.1 | 16.6 / 18.2 / 23.8 | 16.7 / 16.9 / 17.5 | 0 |

All twelve sessions passed the same order, outcome and commit checks.
The strongest direct run had a median pose cost of 6.3 ms and the
slowest 13.1 ms. The direct path missed 0, 3 and 41 snapshots.
Its worst single draw completion gap reached 48.9 ms. Uniform and
selected playback were similar in cost. The evidence supports a
storage saving over the uniform clip and a pose work saving over
live evaluation. It does not establish a speed advantage over
uniform sampling or between the two quality settings.

| Mode | Setup, ms | Local cache fetch, ms | Cue receipt to input, ms | Cue commit to order commit, ms | Peak sampled PSS, MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct T1 | 93.4 | 0 | 5.0 | 133.203 | 473.3 |
| Uniform T1 | 3.3 | 4.1 | 9.2 | 133.071 | 455.7 |
| Selected T1 | 4.7 | 4.4 | 9.7 | 133.359 | 452.1 |
| Selected T4 | 3.0 | 5.1 | 9.5 | 133.200 | 454.4 |

Setup includes allocating output palettes and preparing players or
decoding the clip after the common model load. In a separate first
trial constructing the selected clips inside the worker took 490 ms
at T1 and 171 ms at T4 including setup. Preparing in advance moves
the search out of the participant's startup path. The test runner
still performs this work before browser launch and adds the packed
bytes to the transfer. Each PSS observation covered 10 or 11 Chromium
processes and took 35 to 123 ms. Whole-browser totals include unrelated
costs. The timing resolution and sample size do not support ranking
the cached paths by memory use or input latency.

### WebGL2 image checks

The forced adapter reported ANGLE, Vulkan 1.3.0 and SwiftShader
(Subzero). On the T4 four-person view, all 16,727 foreground pixels
matched in RGB and coverage on both the original and reordered draws.
The largest depth difference was 0.0060 mm. The ground and both lit
shadow passes matched. Switching on the directional and point shadows
changed 12,166 and 16,390 channels respectively by more than four
levels in the reference. The tangent-space comparison matched too.
The T1 clip yielded 16,735 matching pixels, with at most 0.0179 mm
depth difference. This checks equivalence to the same sampled clip.
The separate vertex comparison measures its source error.

For T4, [meshoptimizer](https://github.com/zeux/meshoptimizer/blob/master/js/README.md)
with permissive simplification and pruning kept the surviving vertices'
original weights. The exact triangle counts can fall below the budget.
Count the pixels belonging to exactly one silhouette divided by the
union of both masks. The 1,535-triangle setting was the smallest
tested choice below 5% on this view. The mean RGB difference includes
pixels missing on one side.

| Triangles per actor | Different pixels / union | Mean RGB error |
| ---: | ---: | ---: |
| 383 | 621 / 3,343 | 34.48 |
| 765 | 297 / 3,341 | 19.23 |
| 1,151 | 189 / 3,347 | 13.29 |
| 1,535 | 141 / 3,344 | 10.54 |
| 2,304 | 97 / 3,349 | 7.53 |
| 3,071 | 68 / 3,340 | 5.49 |

The reduced T1 clip and mesh changed 146 of 3,345 pixels against
the full mesh using that same clip. Individual and instanced drawing
of the reduced mesh matched on both clips. This is a local choice
for the test binding. It gives no general quality guarantee.

The separate sheet experiment used the full mesh for capture, and
two headings at 1 and −0.75 radians. The first 64-phase, 128-texel
nearest-filtered comparison missed the target at 353 of 6,727 pixels
on T4. Linear sampling and correcting for coverage changed this to
313 of 6,710. The selected case is the last row below.

| Phases | Tile side | Target bytes for two headings | T1 mask difference | T4 mask difference |
| ---: | ---: | ---: | ---: | ---: |
| 16 | 96 | 2,654,208 | 10.16% | 10.20% |
| 32 | 96 | 4,718,592 | 6.68% | 6.86% |
| 64 | 48 | 2,433,024 | 10.54% | 10.36% |
| 64 | 96 | 9,732,096 | 5.81% | 5.90% |
| 64 | 128 | 17,301,504 | 4.61% | 4.66% |

The last row gave mean channel errors of 11.45 and 11.65. This sample
uses different orientations and pixel locations from the triangle
sweep. Do not rank the two approximations by those percentages alone.

### Paced WebGL2 runs

For 512 bodies the T1 mesh had 1,289 vertices per person and 785,920
submitted triangles per colour frame. T4 had 8,546 vertices per person
and 7,036,928 triangles per frame. Batching changed neither count.
The two pose textures together took 1,116,000 bytes for T1 and
14,500,160 bytes for T4. The individual baseline has no pose atlas.
Each actor has a bone texture shared across its two primitives.

The table reports two runs on the same laptop. The first preceded the
additional transform guards. The second includes them. Figures are
median / 95th percentile intervals in ms between completed frames,
excluding the first draw. Setup, peak callback gap and browser PSS
are from the second run. Absolute timings varied considerably. Compare
paths within each run.

| Surface | Colour calls | First gaps | Second gaps | Setup ms | Maximum callback gap ms | Median PSS MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Individual T1 | 1,024 | 171.7 / 206.7 | 101.8 / 115.6 | 361.1 | 49.0 | 536.7 |
| Batch T1 | 2 | 123.6 / 181.4 | 72.2 / 82.7 | 376.4 | 72.9 | 536.1 |
| Individual T4 | 1,024 | 1,088.9 / 1,297.3 | 783.8 / 1,020.9 | 346.1 | 815.6 | 526.9 |
| Batch T4 | 2 | 647.6 / 890.4 | 519.8 / 571.5 | 461.4 | 505.3 | 546.5 |

The individual T4 runs had only 17 and 24 completed intervals.
All eight orders were admitted at tick 41 and the commitment was
met at 111. Neither mesh path met the 33.4 ms frame-gap target on
this adapter. A successful command in a single window can coexist
with a large gap elsewhere in the trial.

At the fixed distant view the T1 sheet sampled 64 phases for one
heading from the original mesh, with a 128-texel tile side. Its
colour and depth target used an estimated 8,388,608 bytes, rising to
15,780,096 bytes with the temporary pose textures during capture.
Each frame submitted 1,024 triangles in one call. The sheet replaces
the full mesh only on the local presentation path.

| Sheet run | Setup ms | Completed intervals | Gap p50 / p95 / max ms | UI gap p95 ms | Peak render ms | Cue to admission ms |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| 1 | 378.8 | 1,220 | 16.7 / 17.7 / 20.7 | 16.9 | 132.7 | 133.272 |
| 2 | 543.9 | 1,081 | 17.7 / 24.3 / 31.0 | 17.3 | 281.6 | 133.498 |
| 3 | 629.2 | 1,175 | 16.9 / 22.3 / 31.2 | 17.1 | 288.9 | 133.752 |

All three runs met the local 33.4 ms p95 target. Median whole-browser
PSS ranged from 540.4 to 542.6 MiB. The longest rendering jobs include
startup work outside the inter-frame sample. Include preparation and
first draw when budgeting time to the first image. The latest-frame
queue replaced 7, 145 and 51 pending snapshots respectively. Commands
were admitted at 41, the commitment succeeded at 111 and all scenario
commits matched direct execution. An additional debug run during a
build had a 26.1 ms p95 interval and one 75.6 ms gap. These samples
do not establish smoothness under arbitrary load, a moving view or
a real GPU tier.

The separate native Kart T2 comparison has no recorded before/after
pair. Its headless SwiftShader baseline was stopped after 17 minutes
without the first capture. The WebGL2 comparisons above exercise the
changed browser code directly.

### Moving camera, 20 December 2026

On the same software adapter, T1 root-plane depth made 30,206 wrong
visibility decisions among 144,336 covered pixel and occluder pairs.
Using captured depth reduced that to 2,110. The four separate pairs
of error counts were 8,171 → 442, 7,123 → 626, 8,480 → 500 and
6,432 → 542. For T4 the corresponding totals were 30,103 → 2,125
among 144,088 pairs. These checks isolate occlusion from shape error.
They do not measure newly exposed surfaces between capture angles.

At the five camera samples, T1 reduced geometry on every actor had
2.57–2.76% silhouette disagreement. Full meshes near the eye with
distant views had 4.45–7.05%. Reducing every near mesh gave 5.96–7.76%.
Four optional full meshes improved the mask and mean RGB difference
against that minimum at each sampled instant, reaching 5.35–7.36%
and 12.7–16.2 colour levels. T4 at the same four slots gave 5.40–7.40%.
The samples use a fixed quota so that the images are reproducible.
They are independent of the timing feedback below.

Each timed session used T1 with 27 retained keys and 512 independently
phased actors. The texture totals for full geometry, all reduced,
two levels and three levels were respectively 7,391,488, 1,116,000,
29,330,176 and 30,446,176 bytes. The last figure includes the sheet
and depth, full and reduced poses. It excludes CPU copies, framebuffers
and driver allocations. T4 with three levels required 38,626,912 bytes
in the image control. No T4 moving frame budget is inferred.

| T1 representation | Completed intervals | Gap p50 / p95 / max ms | Ready ms | UI gap p95 ms |
| --- | ---: | --- | ---: | ---: |
| Full geometry | 38 | 521.9 / 535.6 / 540.3 | 954.9 | 16.9 |
| Reduced geometry | 253 | 79.6 / 88.0 / 109.4 | 556.4 | 17.0 |
| Plane | 801 | 21.9 / 44.3 / 81.4 | 1,040.0 | 17.2 |
| Surface 1 | 901 | 20.1 / 34.7 / 38.7 | 978.4 | 16.9 |
| Surface 2 | 778 | 23.0 / 42.1 / 54.0 | 1,234.0 | 17.1 |
| Surface 3 | 799 | 21.8 / 41.4 / 54.2 | 1,208.8 | 17.0 |
| Minimum 1 | 1,210 | 16.7 / 19.4 / 33.4 | 1,177.9 | 16.9 |
| Minimum 2 | 1,224 | 16.7 / 18.2 / 22.0 | 1,208.8 | 16.9 |
| Adaptive 1 | 1,047 | 19.6 / 23.4 / 31.8 | 978.0 | 16.9 |
| Adaptive 2 | 994 | 20.2 / 24.6 / 33.9 | 1,165.9 | 17.0 |
| Adaptive 3 | 968 | 20.8 / 25.3 / 47.5 | 1,223.2 | 17.0 |

All eleven orders reached tick 41 and the commitment at 111, with
identical commits to the direct reference for those inputs. The
size thresholds chose between 8 and 23 near meshes on each frame.
All three adaptive runs met the local 33.3 ms p95 proposal. Full
meshes accounted for 8,154 / 13,718, 6,228 / 13,216 and 5,948 / 12,975
near actor appearances across completed draws. Minimum was faster
and never upgraded a body. Adaptive used three to five colour calls,
replaced 178, 232 and 258 pending snapshots, and showed individual
gaps up to 47.5 ms. Median browser PSS was 566.7–568.3 MiB. The
full-geometry path had one 503.6 ms page callback gap despite a low
p95. A single admission window does not cover every such spike.

This is a software WebGL2 measure of a moving observer under vertical
light, with no shadows, buildings, other scene loads or independent
simulation for the 512 walkers. It establishes a useful local cost
and image trade-off. It does not qualify a city, a native client,
reference hardware, interaction with a real crowd or the time visible
on a physical display.

A final adaptive rerun immediately after rebuilding the release
server completed 853 intervals. Setup took 721 ms, with the first
draw complete at 1,856.1 ms. The completion gaps were 23.3 / 31.2 /
44.0 ms at p50, p95 and maximum. UI p95 was 17.2 ms. The worker
replaced 372 pending snapshots. The order was admitted at 41 and the
commitment met at 111. Only 466 of 11,058 near actor appearances
received the full mesh, with zero to four optional slots used per
draw. This variation is material to image quality. The frame-time
result cannot be treated as a guarantee of how many upgrades fit.

### Changing daylight, 20 December 2026

Same software adapter. Each entry is an arithmetic mean of the per-view
measurements in the daylight check. Errors use levels on an 8-bit RGB
scale. The last two columns compare coverage with the full meshes.
Both 60-texel alternatives had identical masks. The 72-texel control
uses frozen vertical illumination.

| Clip and subject | Change error, frozen 72 | Frozen 60 | Live 60 | Colour error, frozen 60 | Live 60 | Mask error, 72 | 60 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| T1 single | 28.40 | 28.43 | 5.36 | 19.85 | 7.37 | 7.36% | 8.43% |
| T1 mapped | 22.68 | 22.71 | 4.71 | 15.16 | 5.39 | 7.36% | 8.43% |
| T1 crowd | 24.73 | 24.70 | 9.49 | 17.05 | 8.75 | 6.59% | 6.91% |
| T4 single | 28.44 | 28.46 | 5.37 | 19.85 | 7.30 | 7.33% | 8.06% |
| T4 mapped | 22.72 | 22.73 | 4.72 | 15.16 | 5.33 | 7.33% | 8.06% |
| T4 crowd | 24.71 | 24.69 | 9.48 | 17.05 | 8.75 | 6.65% | 6.93% |

Every paired sample passed the response target. For T1 the mean
magnitude of the change in the 512-actor view was 34.83 for full
geometry, 10.92 for the frozen alternative and 34.47 for the relit
alternative. Near geometry responds in both alternatives. These
measurements establish an improvement over D-972 for this load.
They do not rank the method against other engines or evaluate shadows.

Pose and target textures at T1 required 30,446,176 bytes for frozen
72, 23,742,688 for frozen 60 and 31,360,288 for live 60. At T4 those
counts were 38,626,912, 31,923,424 and 39,541,024 bytes. All three
paths released the textures they allocated. Three.js retains its
shared lighting lookup after the first standard material.

The following runs used T1 with 60-texel cells. Measure completion
gaps at the page separately from the worker draw. Full appearances
count the actual optional upgrades over all near mesh appearances.

| Lighting | Intervals | Draw p95, ms | Gap p50 / p95 / max, ms | Ready, ms | UI p95, ms | Full appearances |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frozen 1 | 1,001 | 23.7 | 20.3 / 24.2 / 45.6 | 1,119.1 | 17.0 | 7,345 / 13,227 |
| Live 1 | 961 | 24.5 | 20.9 / 25.1 / 31.0 | 1,002.9 | 17.1 | 4,740 / 12,895 |
| Frozen 2 | 991 | 24.6 | 20.6 / 25.3 / 30.3 | 1,025.7 | 17.0 | 7,335 / 13,043 |
| Live 2 | 922 | 25.7 | 21.9 / 26.2 / 35.4 | 1,113.6 | 17.0 | 3,298 / 12,293 |
| Live 3 | 676 | 37.8 | 29.7 / 38.6 / 48.7 | 1,695.9 | 17.3 | 7 / 8,793 |
| Frozen 3 | 789 | 34.8 | 25.5 / 35.2 / 53.6 | 1,639.5 | 17.3 | 152 / 10,401 |

In all six completed sessions the order reached tick 41, the commitment
was met at tick 111 and the commits matched the direct run. Admission
took 133.1–134.5 ms from the cue. A separate interrupted invocation
ended with SIGTERM before producing a timing record. Both final runs
missed the 33.3 ms proposal even after almost all optional upgrades
disappeared. They ran with other active processes on the host. A
controlled interference comparison would be needed to attribute the
difference. Live lighting costs upgrade opportunities. The present
controller has no cheaper setting once the optional count reaches zero.

### Trimming and resolution, 20 December 2026

Same software renderer. The original cell grid contained 512 views,
60 texels on a side. On T1 the alpha scan retained rectangles
covering 36.21% of the square area. The projected vertex windows
covered 39.92%. The T4 figures were 36.08% and 39.79%. Every visible
texel and its filter footprint fit inside the projected window.
The original one-texel guard missed part of one footprint, motivating
the extra quarter texel. The capture still uses 31,360,288 bytes for
target and pose textures at T1. The extra window table and instance
attributes cost 8,192 bytes each for 512 cells and 512 instances.

| Motion | Original square draw p50 / p95, ms | Trimmed p50 / p95, ms | Mask changes vs aligned square | Mean mask change vs original | Original vs full | Trimmed vs full |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| T1 | 13.2 / 18.6 | 9.6 / 14.1 | 3 / 283,993 | 0.326% | 7.354% | 7.326% |
| T4 | 13.4 / 18.2 | 9.7 / 13.4 | 5 / 284,279 | 0.350% | 7.329% | 7.324% |

The original D-974 target of less than 0.1% change against unaligned
squares was missed. After D-975, isolating the crop with the same
subpixel alignment kept each view below 0.004%. Mean RGB error
against full geometry was 10.00 for the original square and 9.99
for the trimmed view at T1. The original sliding obstacle trial
found 2,110 surface-depth errors in 144,336 decisions. The trimmed
version found 2,113 in 144,344, against 30,205 using plane depth.
The evidence supports a reduction in draw cost at similar image error.

The scaling comparison used one pinned actor. The values below are
five-view averages against 720p full geometry at the same display size.

| Drawing size | T1 mask | T1 RGB | T4 mask | T4 RGB |
| --- | ---: | ---: | ---: | ---: |
| 1280 × 720 | 7.36% | 9.81 | 7.34% | 9.79 |
| 1120 × 630 | 11.55% | 14.52 | 11.52% | 14.52 |
| 960 × 540 | 13.04% | 15.58 | 13.01% | 15.60 |

At lower resolutions the mask error exceeds the original 9% image
guard for 720p. Offering these sizes is a deliberate quality trade
under pressure. The selected actor retained full geometry at all sizes.

In the following paced runs the process tree could use six logical
CPUs (4–9). The first four measurements motivated resolution feedback.
They predate the CSS-size check. The next seven include it. The
adapter, clip, target display size and scenario were unchanged. All
three feedback runs used precisely two size changes.

| Trial | Ready, ms | Gap p50 / p95 / max, ms | UI p95, ms | Draws 720 / 630 / 540 | Full / near appearances |
| --- | ---: | ---: | ---: | ---: | ---: |
| Square 1 | 1,445.5 | 25.8 / 33.0 / 38.0 | 16.8 | 759 / 0 / 0 | 9 / 9,792 |
| Trim 1 | 1,588.9 | 23.1 / 34.8 / 99.4 | 17.1 | 799 / 0 / 0 | 1,039 / 10,419 |
| Trim 2 | 2,119.6 | 26.0 / 36.4 / 47.9 | 17.0 | 753 / 0 / 0 | 194 / 9,577 |
| Square 2 | 2,274.5 | 35.4 / 42.6 / 49.9 | 17.0 | 577 / 0 / 0 | 7 / 7,702 |
| Feedback 1 | 1,919.7 | 21.7 / 29.1 / 41.2 | 17.0 | 26 / 176 / 691 | 7 / 6,985 |
| Trim 3 | 2,101.5 | 25.1 / 33.4 / 43.9 | 16.9 | 785 / 0 / 0 | 11 / 10,204 |
| Small 1 | 2,088.0 | 22.3 / 27.3 / 45.9 | 17.0 | 0 / 0 / 896 | 900 / 6,431 |
| Feedback 2 | 2,143.1 | 23.5 / 32.4 / 52.1 | 17.2 | 67 / 14 / 759 | 7 / 6,433 |
| Trim 4 | 2,091.6 | 26.4 / 35.3 / 56.4 | 17.0 | 749 / 0 / 0 | 48 / 9,744 |
| Small 2 | 2,329.4 | 22.2 / 27.9 / 54.0 | 17.1 | 0 / 0 / 898 | 576 / 6,460 |
| Feedback 3 | 2,131.9 | 21.9 / 28.1 / 59.6 | 17.0 | 27 / 34 / 843 | 28 / 6,932 |

Each order reached tick 41 and the commitment at 111. Cue to admission
was 132.6–133.9 ms. All commits matched the direct run. Feedback met
the 33.3 ms proposal at p95 in all three sessions. Individual gaps
still reached 59.6 ms and the worker replaced 332, 387 and 322 pending
frames. Fixed 540p had a lower p95 in both runs and upgraded more
meshes. Feedback retained higher resolution for 202, 81 and 61 draws
respectively. Most draws were at the floor. No recovery occurred in
those three constrained runs.

In a separate unpaced recovery check on the whole host, request full
geometry for 20 people over 20 synchronized draws, then release those
requests for 256 draws. With T1, median draw time went from 47.8 to
17.6 ms. Feedback selected 630 lines at draw 2 and 540 at 12, returned
to 630 at 98 and 720 at 154, then selected 630 at 224. T4 moved down
at 2 and 17 and returned at 73 and 129, with medians of 28.8 and
11.4 ms. These are separate runs on a shared host. They establish
recovery under variable load, without ranking the tiers by speed or
qualifying any physical device.

### Street visibility, 20 December 2026

At 1280 × 720, sixteen times per clip, all RGBA bytes matched the
batch reference for both filters. The selected actor had full geometry
in all sixteen frustum-only draws, in fourteen draws with walls and
again after emerging. The share hidden by walls is the sum of those
rejections divided by all 512 submissions per frame less frustum
rejections, across the sweep. The count of triangles excludes the
constant 22,068 for the street.

| Clip | Mean outside | Mean hidden by walls | Share after frustum | Mean crowd triangles, batch / frustum / walls |
| --- | ---: | ---: | ---: | ---: |
| T1, 27 keys | 316.8 | 107.2 | 54.95% | 214,152 / 36,648 / 33,662 |
| T4, 53 keys | 316.8 | 107.2 | 54.90% | 214,823 / 36,648 / 33,662 |

The 630, 540 and 450-line runs also matched byte for byte at each
size. They removed 54.74–54.86% after the frustum, with fourteen
selected draws each. Across both tiers and all sizes this checks 128
views against two filtered versions apiece.

The frustum removed many mesh candidates behind the eye. Walls mostly
removed cheaper distant planes. The inspection disables optional
upgrades because changing the visible set can change their allocation.
The first live check assumed that every nonempty primitive batch was
drawn. Three.js rejected an entire primitive outside the frustum. The
oracle now tests the renderer's per-batch bounds separately from the
per-actor counts before checking the actual draws.

Paced T1 sessions used SwiftShader with no CPU affinity restriction,
the D-976 scales and standard scenery materials. The first three
trials ran in reverse order to the second three. Each had two changes
of buffer size and ended at 540 lines. Gap measures time between
completions. Draw includes the synchronized read. PSS is the median
of five browser process-tree samples per run.

| Trial | Gap p50 / p95 / max, ms | Draw p95, ms | UI p95, ms | PSS, MiB |
| --- | ---: | ---: | ---: | ---: |
| Walls 1 | 33.9 / 42.3 / 62.3 | 41.6 | 17.8 | 574.8 |
| Frustum 1 | 39.3 / 51.9 / 71.3 | 51.2 | 18.3 | 566.7 |
| Batch 1 | 51.6 / 69.1 / 81.6 | 68.4 | 18.3 | 574.1 |
| Batch 2 | 30.0 / 40.2 / 47.7 | 39.8 | 17.4 | 578.2 |
| Frustum 2 | 26.5 / 34.9 / 51.5 | 34.6 | 17.8 | 573.9 |
| Walls 2 | 24.1 / 28.9 / 41.0 | 28.2 | 17.4 | 580.3 |

Within each series the two filters together had the shortest p95
gap. The difference between series illustrates host variability.
Only one session met 33.3 ms at p95. Orders arrived at tick 41 and
event 3 at 111 matched the direct run throughout. Cue to admission
was 131.9–133.4 ms. T1 still used 31,360,288 bytes for the sheet and
pose textures. The visibility test adds planes on the CPU.

### Street daylight, 20 December 2026

Across sixteen 720p street-only views, the two clip configurations
gave the same 12,231,076 covered pixels and the same colour statistics.
Every alpha byte matched. Under the added point light the reference
changed and vertex mode reproduced it exactly. These absolute errors
are per displayed colour channel, in units of 1/255.

| Scenery against standard | Mean | p99 | Maximum |
| --- | ---: | ---: | ---: |
| Lambert | 3.189 | 24 | 83 |
| Vertex daylight | 0.924 | 10 | 21 |

After the first measurements, set local regression guards of mean
below 1.5 and p99 at most 15 for this fixture. Require a difference
from standard to catch an accidental fallback. The limits concern
the sampled faces and lighting only. In particular a highlight can
be missed between vertices. The measured improvement is relative to
the Lambert path on this street.

At fixed 540p with the crowd restored, the 48 interleaved triples
per run gave the following synchronized p50 / p95 times in ms. The
second pair repeats the comparison under different host load.

| Trial | Standard | Lambert | Vertex |
| --- | ---: | ---: | ---: |
| T1 first | 18.6 / 22.4 | 11.6 / 15.8 | 9.8 / 12.7 |
| T4 first | 18.7 / 20.3 | 11.6 / 13.8 | 9.7 / 10.8 |
| T1 repeat | 32.7 / 37.9 | 21.7 / 27.1 | 18.9 / 24.0 |
| T4 repeat | 33.2 / 37.9 | 22.4 / 27.9 | 18.7 / 22.3 |

With feedback on the unrestricted host the two vertex runs completed
933 and 930 draws, all at 720p, including 2,632 and 2,098 full mesh
appearances. Their p95 gaps were 25.2 and 25.9 ms. Lambert reached
26.2 ms with 322 full appearances over 899 draws, all at 720p.
A subsequent standard run reached 34.2 ms and spent 715 of 730 draws
at 540p. All four had wall filtering. The draw intervals in these
paced trials include scheduling and changes to the quality budget.

Restrict the process tree to CPUs 4–9 as in D-976. Keep wall filtering,
the same private decision and the same 512 trajectories. Vertex has
a minimum of 540 lines. Economy adds the optional 450-line floor.
The table is in execution order. Count the initial image in the size
columns. The maximum gap excludes startup.

| Trial | Ready, ms | Gap p50 / p95 / max, ms | UI p95, ms | Draws 720 / 630 / 540 / 450 | Pending replaced |
| --- | ---: | ---: | ---: | ---: | ---: |
| Standard | 1,682.7 | 39.1 / 42.7 / 194.5 | 16.9 | 5 / 10 / 488 / 0 | 723 |
| Vertex 1 | 1,869.6 | 28.5 / 34.6 / 44.2 | 17.0 | 5 / 13 / 686 / 0 | 521 |
| Vertex 2 | 2,211.7 | 29.3 / 35.0 / 56.0 | 17.0 | 5 / 10 / 663 / 0 | 545 |
| Lambert | 1,971.2 | 31.1 / 39.4 / 65.6 | 17.0 | 5 / 10 / 616 / 0 | 590 |
| Economy 1 | 1,893.8 | 23.0 / 29.0 / 46.6 | 16.9 | 5 / 23 / 74 / 767 | 356 |
| Vertex 3 | 2,059.9 | 29.3 / 36.4 / 61.8 | 17.1 | 5 / 10 / 657 / 0 | 550 |
| Economy 2 | 2,481.4 | 24.2 / 31.7 / 59.6 | 17.0 | 5 / 10 / 12 / 772 | 422 |
| Economy 3 | 2,238.7 | 24.7 / 31.2 / 54.7 | 17.0 | 5 / 10 / 15 / 761 | 431 |
| Economy 4 | 2,289.4 | 25.7 / 33.1 / 63.5 | 17.1 | 5 / 10 / 11 / 736 | 460 |

Across these thirteen paced runs every order arrived at tick 41 and
event 3 at tick 111 matched the direct outcome. Cue to admission took
132.7–134.0 ms. Median browser PSS ranged from 566.8 to 586.2 MiB.
Only the four-step path met 33.3 ms p95 on all its constrained runs.
It spent 88–97% of draws at the floor and still had individual gaps
up to 63.5 ms. The final economy run included a short knowledge check
on the host. These are measurements of one software renderer.

In the separate five-view silhouette comparison against full geometry
at 720p, 450 lines gave 15.26% mean mask disagreement and 17.28 mean
absolute RGB error for T1, 15.23% and 17.24 for T4. At 540 lines
the corresponding values were 13.04% and 15.58, 13.01% and 15.60.
All four sizes retained a selected actor's full mesh. The extra step
trades further silhouette detail for time. It is an opt-in floor.
In the original three-size pressure test, T1 stayed at 540p after the
load dropped in this repeat. T4 recovered 630 and 720 at draws 76
and 132. Recovery depends on available headroom.

### Regional walkers, 20 December 2026

The [SDK tests](https://github.com/smichea/osage/blob/main/packages/sdk-ts/test/walking-poses.test.ts)
send 30 Hz motion at 1.2 m/s. Delay ticks 5, 18, 31, 44 and 57 by
one period each. Over the two seconds after tick 3 the last-value
control holds for 5, 65 and 185 samples at 30, 60 and 120 Hz
respectively. Peak displayed speeds are 2.4, 4.8 and 9.6 m/s. Two
ticks of delay remove these holds and keep peak speed within
0.0001 m/s of 1.2. Maximum deviation from the delayed line stays
below 0.001 mm in this straight test. The two-tick buffer places
the actor 8 cm behind current motion. Three ticks also remove the
holds at a cost of 12 cm. No ground contact or audio claim follows.

The first live run exposed a stance change. A repeated position
after a long interval reset the walker's phase. A break in the
received path now discards the uncertain distance and keeps the
previous phase. A separate measurement defect let a frozen final
frame during connection shutdown displace a completed stop. Only
intervals followed by motion now count. The paced comparisons below
end at the terminal role reply.

#### Preparing the first populated view

Use CPU IDs 4–9 and a fresh Chromium software context for each run.
Cold uses normal lazy setup. Compile calls Three.js `compileAsync`.
Upload adds `initTexture` on all retained pose atlases. Empty adds the
[empty-scissor pass](../algorithms/crowd-preload.md). Numbers are ms
for the deterministic 720p inspection, including readback. Setup
through the empty frame includes fetching and preparing the rig on
the local page. The final column is the lower median of twelve
subsequent draws of the same view. The PNG bytes for the first
populated image matched across all settings within each tier.

| Trial in order | Through empty scene | First populated draw | Total | Further draws |
| --- | ---: | ---: | ---: | ---: |
| T1 cold | 1,561.4 | 411.0 | 1,972.4 | 90.1 |
| T1 compile | 1,871.2 | 174.9 | 2,046.1 | 30.7 |
| T1 upload | 1,877.2 | 232.5 | 2,109.7 | 36.5 |
| T1 empty | 2,190.0 | 97.7 | 2,287.7 | 37.7 |
| T4 empty | 1,980.8 | 42.9 | 2,023.7 | 34.2 |
| T4 upload | 1,890.3 | 140.8 | 2,031.1 | 34.0 |
| T4 compile | 2,189.5 | 238.9 | 2,428.4 | 36.8 |
| T4 cold | 2,177.4 | 173.4 | 2,350.8 | 37.0 |
| T1 empty | 2,168.9 | 60.8 | 2,229.7 | 40.5 |
| T1 upload | 2,239.4 | 215.6 | 2,455.0 | 39.6 |
| T1 compile | 2,054.0 | 227.6 | 2,281.6 | 40.3 |
| T1 cold | 2,314.8 | 246.4 | 2,561.2 | 41.5 |

The first cold T1 trial also had unusually slow later draws. The
first populated draw with empty scissoring was under half the cold
duration in each series. Total time through that image did not
consistently improve. The 128-view visibility sweep retained the
previous framebuffer through preparation and restored scissoring
and empty counts after an injected interruption and a successful pass.

#### Public movement and private decisions together

The following sessions use the 30 Hz regional publisher, one live
participant on WebSocket and the original 7 Hz appointment scenario.
They run on CPU IDs 4–9 with resolution feedback down to 450 lines.
Ready includes the worker setup through its initial street draw. First
draw measures the first frame with the 512 admitted transforms.
Age runs from the page's pose sample to the worker's completion on
the page clock. It excludes the interpolation delay, transport to the
page and scanout. UI is the interval between page animation callbacks.
All times are in ms. PSS is the median of five browser process-tree
samples.

| Run in order | Ready | First draw / age | Completion gap p50 / p95 / max | UI p95 | Age p95 | PSS MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| T1 cold 1 | 2,044.1 | 242.1 / 246.4 | 24.5 / 31.1 / 66.3 | 18.8 | 43.3 | 606.8 |
| T1 empty 1 | 2,370.2 | 109.7 / 113.4 | 25.2 / 31.6 / 42.8 | 17.0 | 43.0 | 590.5 |
| T4 empty 1 | 2,337.2 | 133.1 / 136.7 | 24.2 / 29.0 / 58.3 | 17.0 | 40.6 | 628.6 |
| T4 cold 1 | 2,185.2 | 235.7 / 239.5 | 22.7 / 29.9 / 55.4 | 17.0 | 41.9 | 611.9 |
| T1 empty 2 | 2,310.4 | 111.6 / 115.4 | 24.9 / 31.0 / 47.8 | 18.2 | 42.1 | 582.3 |
| T1 cold 2 | 2,024.3 | 205.7 / 209.3 | 24.9 / 31.7 / 44.9 | 17.0 | 43.0 | 591.6 |
| T4 cold 2 | 2,216.4 | 233.1 / 237.1 | 25.0 / 32.5 / 50.9 | 17.0 | 44.2 | 611.2 |
| T4 empty 2 | 2,383.5 | 91.9 / 95.8 | 25.3 / 33.1 / 51.3 | 17.1 | 45.9 | 616.1 |

Each run received 512 entries and 275,664 transform updates. Intake
p95 was 2.3–2.7 ms and sampling p95 was 0.3–0.4 ms. The queue
replaced 345–410 pending views per run. Actor 188 held its stance for
1,917–1,950 ms at (−111.364037, −0.5, −93.782867) metres and phase
0.464952 before resuming. In all eight runs the private order arrived
at tick 41, 133.1–133.6 ms after the cue, and event 3 matched the
direct result at tick 111.

All eight p95 completion gaps met 33.3 ms. This took 92–97% of draws
at 450 lines and individual gaps still reached 66.3 ms. The first
populated draw is outside that interval distribution. The empty
pass cut it by 54.7%, 43.5%, 45.7% and 60.6% in the four pairs in
order. Only the first T1 and second T4 pairs met the halving target.
Preparation increased time to readiness by 152–326 ms. First sample
age still exceeded 100 ms in three of the four prepared sessions.
These paired trials include variable background load on one host.
They do not establish faster joining or smooth first contact on a
physical device.

### Walking decisions, 20 December 2026

[Reproduce](#following-an-account-through-a-walking-body) with
the same browser as the regional trial. In the regular paired test
the drafts differed only in one guide's opening observation. All
positions matched at ticks 0 and 1. Only the listener's position
differed at each of ticks 2 through 129. The other 511 walkers kept
their positions across versions. Replaying all 130 ticks from the
initial checkpoint recovered every commit and the full private state.

#### Failure at the first step

The initial paced order was T1 A, T1 B, T4 B, T4 B. The two T1
cases passed. Both T4 attempts reached B with the correct position
but phase 0.402276, a deficit of 0.011901 cycle against the
straight-line reference. Both stopped the test before the next
case. Neither changed the appointment verdict. This was an
admission-time effect. The listener's first motion follows eight
quiet regional updates. A full keyframe within the last five ticks
can keep this first step inside the client's gap limit.

At the first change the horizontal displacement is 13 by 11 mm.
Dividing its length by the 1.30533 m cycle predicts a phase change
of 0.01305. The two different B results differed by 0.013047.
[Renewing the stationary transform](../algorithms/transform-refresh.md)
on a five-tick period preserved the step in all 30 deterministic
alignments. Neither the client's gap limit nor the comparison
tolerance changed. The earlier attempts had 273,732–273,733
accepted updates per session.

#### Paced runs with optional refresh

Use the same clocks, units, software renderer and six logical CPUs
as the [regional trial](#public-movement-and-private-decisions-together).
A follows lane 3. B crosses to lane 2. Script uses D-980 without
the additional refresh. The first T4 B measurement overlapped the
end of the JavaScript checks. The host also ran variable background
work. The rows below are in run order.

| Session | Ready | First draw / age | Completion gap p50 / p95 / max | UI p95 | Age p95 | PSS MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| T4 B | 1,963.4 | 64.8 / 66.8 | 21.2 / 26.2 / 42.7 | 18.5 | 38.5 | 614.1 |
| T4 A | 1,707.7 | 65.3 / 67.5 | 24.3 / 28.2 / 36.9 | 16.9 | 41.5 | 617.9 |
| T1 A | 1,624.3 | 58.9 / 60.9 | 24.0 / 28.3 / 365.5 | 16.9 | 41.6 | 599.4 |
| T1 B | 2,049.3 | 83.0 / 85.6 | 25.6 / 33.5 / 51.5 | 17.0 | 45.0 | 582.3 |
| T1 script | 2,249.0 | 111.8 / 115.2 | 24.8 / 31.5 / 45.1 | 18.1 | 42.3 | 582.7 |
| T4 script | 2,242.3 | 109.5 / 112.6 | 23.9 / 32.0 / 46.0 | 17.2 | 44.4 | 612.8 |
| T4 B | 1,980.9 | 91.7 / 94.2 | 25.1 / 32.1 / 46.0 | 18.5 | 43.7 | 615.7 |
| T4 A | 2,524.1 | 94.9 / 97.9 | 26.4 / 33.0 / 44.3 | 17.1 | 45.4 | 611.3 |
| T1 A | 2,168.8 | 91.6 / 94.9 | 27.1 / 35.7 / 51.6 | 19.5 | 45.4 | 583.6 |
| T1 B | 2,274.9 | 97.4 / 101.3 | 27.2 / 35.5 / 48.3 | 17.3 | 46.1 | 581.4 |

Body time covers track sampling and transform updates for the
512 people, including issuing spawn commands on the first update.
It excludes private decisions, command application and network
publication. Values are wall-clock microseconds across 554 regional
updates. The heights count completed draws.

| Session | Body µs p50 / p95 / max | Accepted updates | Draws 720 / 630 / 540 / 450 | Pending views replaced |
| --- | ---: | ---: | ---: | ---: |
| T4 B | 385 / 578 / 1,847 | 275,512 | 5 / 32 / 198 / 609 | 260 |
| T4 A | 380 / 652 / 1,639 | 275,510 | 59 / 135 / 339 / 235 | 336 |
| T1 A | 360 / 497 / 14,222 | 275,513 | 87 / 126 / 499 / 4 | 377 |
| T1 B | 592 / 1,263 / 4,541 | 275,510 | 5 / 10 / 17 / 663 | 410 |
| T1 script | — | 275,664 | 5 / 10 / 10 / 690 | 388 |
| T4 script | — | 275,664 | 5 / 12 / 18 / 710 | 358 |
| T4 B | 468 / 797 / 2,840 | 275,510 | 5 / 10 / 11 / 685 | 393 |
| T4 A | 579 / 792 / 3,286 | 275,511 | 5 / 10 / 13 / 648 | 428 |
| T1 A | 598 / 785 / 4,058 | 275,509 | 5 / 10 / 17 / 623 | 448 |
| T1 B | 644 / 1,138 / 2,307 | 275,509 | 5 / 10 / 10 / 623 | 456 |

In all eight authored sessions 512 minds supplied 512 distinct
proposals. Each was supported by the expected observation ID.
The listener stopped at (−111.70, −0.50, −93.37) m with phase
0.311436 for A and (−110.63, −0.50, −92.48) m with phase 0.415323
for B. The stops differ by 1.39 m. The body stayed still for
1,883–1,950 ms before moving again. Compared with the initial
sessions there were about 1,780 additional accepted transforms
per run, about 0.65%. Intake p95 was 1.6–2.8 ms and the p95 time
to sample poses on the page was 0.2–0.5 ms.

The two scripted and eight authored sessions all admitted the order
at tick 41 and reproduced event 3 at 111. Cue to admission took
132.9–133.5 ms in the eight authored sessions. Their complete
histories matched their respective direct executions. These actors
have simple responses to evidence. The test does not model negotiation
between walkers or many simultaneous players.

Five of eight authored sessions and both scripted controls met
33.3 ms p95 between completed draws. Three T1 sessions reached
33.5, 35.7 and 35.5 ms despite spending over 95% of draws at
450 lines. Even the first T1 A session with a passing p95 had a
365.5 ms gap. In that run the maximum worker draw was 349.8 ms,
maximum UI interval 178.3 ms and longest intake 19.7 ms. The
maxima do not establish simultaneous stalls or a particular cause.
The large gap did not recur in the second pair. These trials cannot
separate changes in host load from differences in visual detail.
Neither the low-tier target nor smooth animation on physical devices
is established.

### Static triangle submission, 20 December 2026

[Reproduce](#checking-static-triangle-submission) on six logical
CPUs in Chromium with ANGLE SwiftShader. T1 and T4 set the walk key
counts to 27 and 53. Both use the same local software renderer.
The multi-draw extension was available. All paths used two calls
for the street. Each inspection compared 128 complete frames
covering 80,179,200 pixels per method against whole submission.
Neither method changed a single RGBA byte on these views.

| Method | Mean triangles | Min / max | Geometry bytes | Mean dirty index bytes | Maximum |
| --- | ---: | ---: | ---: | ---: | ---: |
| Whole | 22,068 | 22,068 / 22,068 | 1,499,840 | 0 | 0 |
| BatchedMesh | 8,846 | 6,206 / 10,238 | 1,367,432 | 0 | 0 |
| Initial ranges | 8,493.1 | 5,502 / 9,982 | 1,499,840 | 72,382 | 119,784 |
| Narrow suffix | 8,493.1 | 5,502 / 9,982 | 1,367,432 | 21,609.7 | 57,972 |

Geometry bytes count index and vertex arrays in the drawn version.
The range path retains the source separately and adds 345 boxes
and membership bytes. The batch also needs instance data and can
update its indirect texture. Neither is included. These are requested
index updates, excluding initial upload. The narrower view saved
70.1% of those bytes compared to updating all visible 32-bit indices.
The current comparison reconstructs that earlier cost from changes
in draw lengths and index versions. The initial runs measured it
directly. The boxes saved 61.5% of the submitted triangles against
whole surfaces and 4.0% against the library's spheres.

#### Synchronized time at 450 lines

Each cell gives p50, p95 and maximum in milliseconds over 72 draws
of the street and crowd. Compare within a row. The load from other
processes changed between inspections.

| View | Tier | Whole | BatchedMesh | Ordered ranges |
| --- | --- | ---: | ---: | ---: |
| Initial | T1 | 17.4 / 21.3 / 23.0 | 16.6 / 20.1 / 23.2 | 16.0 / 19.2 / 21.3 |
| Initial | T4 | 19.0 / 22.6 / 24.4 | 18.1 / 22.5 / 25.1 | 17.2 / 21.0 / 23.6 |
| Narrow 1 | T1 | 13.0 / 14.4 / 17.1 | 12.5 / 13.7 / 14.2 | 11.8 / 12.9 / 13.6 |
| Narrow 1 | T4 | 14.3 / 15.8 / 16.8 | 13.8 / 15.3 / 18.6 | 13.0 / 14.2 / 15.8 |
| Narrow 2 | T4 | 13.5 / 14.5 / 14.8 | 13.0 / 14.1 / 14.3 | 12.3 / 13.2 / 13.6 |
| Narrow 2 | T1 | 13.9 / 14.8 / 15.5 | 13.3 / 14.5 / 14.5 | 12.5 / 13.6 / 13.8 |

The four narrow comparisons reduced the median by 8.9–10.1%
against whole submission and 5.4–6.0% against BatchedMesh. Only one
met the 10% time goal against the original. The difference between
the initial and final runs does not isolate a speed gain from
narrowing. The reduction in requested bytes was repeatable.
At startup with `empty` preparation each tier's first populated
PNG was byte-identical between whole submission and the new default.

#### Paced decisions with static filtering

Same clocks and units as the [walking decision trial](#walking-decisions-20-december-2026).
In run order, whole means both untouched meshes, initial ranges
means the 32-bit view and ranges means the narrower view with
suffix updates. All checks kept the original resolution steps.
Times are milliseconds. Memory is the median sampled proportional
set size of the software browser.

| Path | Tier | Reading | Ready | First draw / age | Gap p50 / p95 / max | UI p95 | Pose age p95 | Draws 720 / 630 / 540 / 450 | PSS MiB |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Whole | T1 | A | 1549.7 | 56.3 / 58.3 | 25.0 / 28.2 / 30.2 | 16.9 | 41.1 | 162 / 444 / 121 / 0 | 599.8 |
| Whole | T1 | B | 1623.8 | 59.1 / 61.2 | 24.7 / 28.6 / 32.8 | 16.9 | 41.6 | 72 / 144 / 524 / 0 | 600.9 |
| Whole | T4 | B | 2360.6 | 121.1 / 126.6 | 27.4 / 35.5 / 54.4 | 17.1 | 46.4 | 5 / 10 / 17 / 618 | 616.5 |
| Whole | T4 | A | 2430.8 | 99.6 / 103.2 | 28.1 / 37.5 / 56.0 | 17.1 | 48.0 | 5 / 10 / 10 / 601 | 616.2 |
| Initial ranges | T1 | A | 2019.2 | 87.4 / 91.4 | 22.6 / 27.5 / 51.8 | 16.9 | 40.3 | 5 / 12 / 373 / 408 | 571.9 |
| Initial ranges | T1 | B | 1660.9 | 59.7 / 61.9 | 24.3 / 28.5 / 43.8 | 16.9 | 41.6 | 37 / 176 / 536 / 0 | 577.4 |
| Ranges | T4 | B | 1655.2 | 57.3 / 59.6 | 24.7 / 28.2 / 33.6 | 17.8 | 41.2 | 78 / 299 / 372 / 0 | 606.3 |
| Ranges | T4 | A | 1696.7 | 59.4 / 61.6 | 23.5 / 28.3 / 33.0 | 17.7 | 41.7 | 76 / 140 / 553 / 0 | 605.7 |
| Ranges | T1 | A | 1624.8 | 59.2 / 61.3 | 25.4 / 28.8 / 32.4 | 16.9 | 41.9 | 69 / 520 / 127 / 0 | 578.7 |
| Ranges | T1 | B | 1616.5 | 57.7 / 60.0 | 22.8 / 27.4 / 33.3 | 16.9 | 39.7 | 43 / 63 / 683 / 0 | 573.7 |
| Whole repeat | T1 | A | 1617.2 | 63.3 / 65.3 | 25.8 / 28.8 / 42.2 | 16.9 | 42.0 | 60 / 427 / 28 / 220 | 580.1 |
| Whole repeat | T1 | B | 1701.2 | 69.5 / 71.8 | 25.2 / 28.5 / 33.2 | 16.9 | 41.7 | 13 / 202 / 512 / 0 | 576.2 |
| Whole repeat | T4 | B | 1705.9 | 58.8 / 60.9 | 20.9 / 27.4 / 36.4 | 16.9 | 38.9 | 20 / 103 / 19 / 702 | 604.9 |
| Whole repeat | T4 | A | 1748.6 | 62.2 / 64.3 | 24.8 / 28.0 / 35.1 | 18.2 | 40.6 | 7 / 132 / 601 / 0 | 607.7 |

All 14 sessions preserved the 512 individual decisions, the
listener's stop and phase in each reading and the player's full
commit sequence. The stop lasted 1,883–1,950 ms. Accepted updates
ranged from 275,417 to 275,920. The order arrived at tick 41 after
133.2–133.7 ms and the appointment succeeded at tick 111.

With the narrower view, p95 gaps were 27.4–28.8 ms. The longest
gap reached 33.6 ms. First populated draws took 57.3–59.4 ms.
Pose age at p95 was 39.7–41.9 ms and intake p95 was 1.5–1.6 ms.
All 3,023 draws used at least 540 lines. There were 316–388
replaced pending views per session. Both T4 sessions with the
original surfaces initially missed the 33.3 ms target. Repeating
them after the load changed met it. In that repeat, T4 B had a
lower median gap and pose age than the filtered case and used 450
lines for 702 of 844 draws. Across the four whole repeats 922 of
3,046 draws used 450 lines. Quality changed with the feedback
controller. These sessions give no isolated latency gain or
physical-device guarantee.

#### Recheck after the regional doorway change

The same ranges control uses straight routes without door turns.
It checks the unchanged path through the regional sampler. In
order T1 A, T1 B, T4 B, T4 A, the p95 gaps were 33.4, 32.9, 32.3
and 32.7 ms. The longest gap reached 67.6 ms. One of four sessions
exceeded 33.3 ms at p95. The controller used 450 lines for 2,698
of 2,817 draws. The order took 133.2–133.9 ms to enter at tick 41
and the appointment succeeded at tick 111. Both tiers retained
all 512 decisions and the same stop and phase per reading.
The host load differed from the earlier sessions. This repeat
shows the limit under load, with no isolated timing estimate for
[door turns](../algorithms/doorway-paths.md).
