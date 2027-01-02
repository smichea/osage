<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Directional tree pages on a moving route

**2 January 2027.** Local experiment for [D-1328](../design/decisions.md#d-1328--refine-a-stand-by-direction-and-keep-its-shadow-during-the-handoff)
on base `4d65dc10`. We measured whether an optional
representation can replace several visible groups, keep their shadows
and avoid transferring data again on a turn. The vehicle, track,
authority and simulation are controls.

## Comparisons and limits

* Compare [the existing view field](09-holographic-textures.md) and
  [bounded windows](../knowledge/algorithms/hologram-window.md) to
  [pages](../knowledge/algorithms/wood-standins.md). The original full
  field covers more angles. Require an affordable independently
  decodable group, a known camera and an actual matching draw before
  removing the cheap representation.
* Compare complete-block reuse with the [Paris encoded cache](../knowledge/algorithms/paris-page-cache.md).
  Paris can check independent digests. Here the identity is a single
  live immutable index. Size and decode checks do not establish
  authenticity. Target zero repeated image bytes when the set fits.
  Cancelling a view must stop subsequent requests. A partial response
  never counts as an independently reusable file.
* Compare [opaque strips](../knowledge/algorithms/wood-shadow-strips.md)
  to alpha-tested casters at low sun. Compare the colour result with
  the ordinary [tree cards](../knowledge/algorithms/tree-cards.md) and
  directly drawing the same geometry. Demand lower cost than the
  meshes and check whether the requested detail earns its cost.

The following measurements are from local runs on Intel Iris Xe
(RPL-U), Vulkan, T2, with other work running. Use paired poses and
report the tails. A single timed run cannot establish a speedup.
The loopback origin counted body bytes, including cancelled work and
metadata. It excluded headers and unrelated assets. Captures are
original engine output. No test content is part of the distribution.

## Reproduction recipe

Use a local asset set and a new output directory for each run.
`OSAGE_WOODS_CHUNKS` exports placed groups when the circuit is built.
The [exporter](../worlds/kart/native/src/woods_holograms.rs) writes
one scene file per qualifying 60 m square. These runs substituted
three locally generated summer profiles from the [procedural tree
generator](../assets/procedural/trees/web/tree.mjs) for both the
crossed planes and the views, compensating for the scale in the
exporter. The archived control for the shadow experiment is separate.

For each scene with a selected grid, prepare the framing and one
2 by 4 group at 512 pixels wide. The `w512` path is the advertised
alternate of the base pack. Use existing local tools and offline
dependencies. For a fresh test directory, the sequence is

```sh
mkdir -p "$work" "$root/woods-forest/$cell"
export HOLOGRAM_KEY=black HOLOGRAM_SCENE="$scene"
HOLOGRAM_FRAME_ONLY=1 hologram-bake "$work/frame" "" 512
hologram-bake "$work/images" "" 512
hologram-pack --precise-depth "$work/images" "$root/woods-forest/$cell/w512" 2x4 26
printf '%s level=512\n' "$cell" >> "$root/woods-forest/chunks.txt"
```

Serve the directory with `hologram-serve "$root" 127.0.0.1:29775 0`
or a counting loopback origin that implements the same file requests.
Use distinct empty shader caches for the paired synchronous replay.

```sh
OSAGE_HOLOGRAM_SERVER=127.0.0.1:29775 kart-native --bench --tier T2 \
  --headless --track forest --sky noon --resolution 1280x720 \
  --frames 2400 --film 29,2349,40 --out "$work/replay"
```

Repeat with the variable unset and no local packs. Compare all retained
captures at the same frame number. The measurement build also logged
camera translation and direction each frame and offered asynchronous
compilation as a separate cold-start experiment. Normal benchmark
compilation is synchronous. The diagnostic hooks, source scenes,
private captures and measured route are local fixtures. Regenerating
a different fixture can change every count below.

## What the loopback origin and the renderer saw

Of 181 exported plots, select at most four promising centres per
pose after the first 80 frames. Prefer central, nearby stands outside
the proxy. For each, sample candidate directions every fifth visit
and choose one 3° grid covering the most visits. This gave 41 plots
with 7,356 placements. Reusing the evaluation route to choose the
captures biases coverage upwards. These are partial angle ranges.

Two bakes of the four stationary plots agreed with the independently
transformed primitive boxes within 0.004 mm. The earlier asynchronous
framing error reached 9.21 m. All colour, albedo and depth views agreed
between the corrected runs. Three of the 32 normal views differed in
one pixel each. Across the 41 moving plots, the largest axial error
bound from the depth quantiser was 16.7 mm. That is a bound on the
encoded samples only. It says nothing about unobserved surfaces.

The 2,400 camera poses in each paired replay matched, as did race
`cb76699da7ffb218` and camera path `0eedcfbcffa726dd`. The first synchronous
pair used 1,088 by 612 actual pixels. The first draw in that pair was acknowledged
at frame 31. Frame 29 was identical. All 58 later sampled frames
differed by at least 12 on one RGB channel in over 0.1% of the image.
This measures visible change. It cannot tell which result is better.


| Reader on the moving trace | Image requests | Repeated image bytes | Total body bytes | First acknowledged frame |
| --- | ---: | ---: | ---: | ---: |
| Complete blocks only, synchronous | 188 | 5,784,188 | 43,001,821 | 31 |
| Keep complete responses on cancellation, synchronous | 162 | 0 | 36,931,781 | 31 |
| Complete blocks only, asynchronous | 192 | 7,041,112 | 44,258,745 | 424 |
| Keep complete responses on cancellation, asynchronous | 163 | 0 | 37,263,103 | 394 |

These four runs isolate retention, using the same lighting
and proxy depth. A duplicate is any body beyond the first for the same path, counted
at the server. The difference in total bytes can also include different
cancellation points. The 48 MiB allowance fits all 37,566,273 offered
image bytes for lighting. The prelit series is unnecessary. All four
runs acknowledged 39 distinct plots with 6,975 placements and up to
four plots at once. The maximum of 975 placements counts all trees in
the active plots, including hidden ones. On the asynchronous return
trial two plots cost 1,292,244 bytes together without reaching a draw.
A camera can still outrun a useful transfer.

## Recheck with recovered depth and opaque lighting

The next three pairs use the proposed lighting and reuse policy.
Report the p95 for pages and the mean for both variants in ms.
In each pair both processes start with empty application caches.
For the last pair seed each driver cache with its own preceding
asynchronous run.

| Compilation | Mean planes | Mean pages | p95 pages | Images | Body bytes | First acknowledged frame |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Synchronous | 30.02 | 33.88 | 49.09 | 162 | 37,217,633 | 31 |
| Asynchronous, empty driver cache | 28.80 | 36.18 | 59.61 | 162 | 37,217,633 | 397 |
| Asynchronous, seeded driver cache | 28.37 | 35.51 | 53.00 | 164 | 37,593,662 | 93 |

All three used 39 of 41 plots, with the same peak of four and 975
placements. Every image path was requested at most once per run.
Two plots never reached the draw phase. Their image bodies accounted
for 1,246,774 bytes in each of the first two runs and 1,622,803 in
the third. An offline reconstruction of the four-slot ranking from
the poses and observed incumbents gave just five and ten consecutive
selections for these two plots. The lens used in that estimate was
a fixed 62° vertical field. The actual lens changes with speed.
Short linear extrapolation could also reject useful work. The reader
still schedules from current demand.

On the synchronous pair the first capture matched exactly. All 58
subsequent samples differed on more than 0.1% of the pixels by
the threshold above. The same test on asynchronous early captures
would confound content and shader availability. With empty driver
caches, the first seven captures with pages and the first eight
without them each had just one colour. The two renderers progressed
from black to grey at different times. With seeded driver caches the
first capture was still flat on both. These are off-screen observations
of an instrumented benchmark without the game's splash screen. They
cannot establish when a player can act. The authored
[startup overlay](../worlds/kart/native/src/splash.rs) on this base
has a minimum seven-second timer and a 0.6 s fade. Budget the
actual visible response separately.

## Entry over a live connection

To distinguish joining from taking control, run a local `kart-server`
with WebTransport and voice off, the forest track, eight laps and
dry weather. Start a new `kart-native` process on the loopback
WebSocket with `--autodrive --headless --tier T2 --resolution 1280x720`.
Use the moving route's optional origin or leave it unset. Keep the
assets local. Give each trial an isolated home. Seed only the Mesa
shader cache from the corresponding first run. Cap the server, client
and optional origin together at 1.91 CPU cores. Other builds were
running. These conditions intentionally constrain throughput.

In a diagnostic build, use one monotonic clock from client main.
Mark when the client handles its welcome, when the course exists
with no pending props, when the first local kart state reports a
positive applied input sequence, when its absolute speed first
exceeds 0.5 and when the splash system starts its fade. Both state
observations use the server replica, before any visual interpolation.
The first four trials requested 27 captures in 45 seconds of engine
time. For the last two, schedule the required headless capture at
120 seconds and stop 2.5 seconds after the splash system finishes.
No capture ran in either control.

| Optional pages | Driver cache | Captures | Welcome (s) | Course ready (s) | Applied (s) | Moving (s) | Fade begins (s) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Off | Empty | 27 | 2.16 | 18.83 | 25.11 | 25.90 | 31.91 |
| On | Empty | 27 | 2.47 | 20.25 | 27.00 | 27.67 | 33.83 |
| Off | Seeded | 27 | 2.39 | 21.28 | 29.11 | 29.77 | 35.77 |
| On | Seeded | 27 | 2.98 | 21.56 | 27.15 | 28.31 | 33.93 |
| Off | Empty | 0 | 2.21 | 19.04 | 26.30 | 27.10 | 33.07 |
| On | Empty | 0 | 2.35 | 18.18 | 23.16 | 24.53 | 29.75 |

The first observed motion preceded the fade by 5.22 to 6.16 seconds,
including in both runs without captures. The client accepted optional
pages in the two longer runs with the origin enabled. In the shorter
one it prepared pages but had yet to acknowledge a draw. Disabling
the origin did not remove the gap. Check the first playable scene
and its controls independently of both network admission and the
splash timer. The off-screen target excludes the window overlay,
and screenshots finish asynchronously. A single automated session
per condition gives no human input latency, visible presentation
timestamp or percentile estimate.

## Local failure controls

At the fixed camera below, offer four plots to T1 for 238 frames.
The counting origin saw no requests, including metadata. This is the
T1 software setting on the same machine. On T2 for 465 frames, delay
the catalogue for longer than the run. One request started, no image
arrived and all five captures matched the original planes byte for
byte. In a new run corrupt each first depth response. All four
failed. The first capture at frame 124 matched the planes. The four
plots became active between frames 136 and 177. Frames 204, 284, 364
and 444 matched a successful detailed run exactly. Serving the same
content with the native `hologram-serve` also produced the five
successful control captures. These tests establish recovery from
these faults only. Use an independent trust and integrity mechanism
for remote content.

## Selecting a smaller level before transfer

As a separate control, use the 56 plots in the local archive, with
the original 2048-pixel lighting fields. Make a 512-pixel alternative
for each plot with `hologram-pack --level "$source" "$output/w512" 4`.
Keep the tiling and grid. Run the same held four-plot camera for
465 frames. In the first directory list five reduced levels, including
three of the visible plots. List all 56 reduced levels in the second
directory. Compare the actual responses and every camera pose.

| Advertised compact plots | Selected widths | Image bytes | All body bytes |
| --- | --- | ---: | ---: |
| 5 | Three at 512 and one at 2048 | 13,120,650 | 13,128,496 |
| 56 | Four at 512 | 3,522,291 | 3,529,728 |

The same 16 series were requested. The fourth plot alone went from
10,317,728 to 719,369 bytes once its alternative was listed. Total
transfer dropped by 73.1% in that view, with the same four plots
admitted. This comparison measures delivery. It does not establish
image equivalence. On a held camera a compatible legacy plot can
still be reduced locally if no suitable alternative was advertised.
Include both the files and their directory entries when preparing a
world. The new levels cost additional storage at the origin.

## Quality and cost

For a controlled view use `--camera -15,3.7,95,-102,11,99`,
`--frames 157 --film 124,148,12`, the same resolution and four local
groups at (-2,1), (-3,0), (-5,1) and (-5,2). Replace only those trees
by full meshes for the reference. Draw all their parts at the original
transforms. The 575 trees here have different material behaviour
between representations, especially in backlight.

The table gives mean absolute error in RGB code values on the same
rectangle (`380 <= x < 900`, `120 <= y < 356`), averaged over the
three captures.

| Representation | Noon | Evening |
| --- | ---: | ---: |
| Crossed planes | 3.24 | 3.36 |
| Directional pages, proxy depth | 4.82 | 8.36 |
| Reconstructed hit depth, needle response | 4.16 | 6.42 |
| Reconstructed hit depth, opaque response | 4.01 | 3.41 |

A lower error is closer to the full mesh in displayed colour.
Transmitting light through the entire capture makes trunks too bright.
With hit depth and an opaque lighting response, the evening error
fell by 59%. The crossed planes still had lower error in this view.
Losing transmission through genuine needles and gaps in the crowns
remain visible limitations. Opaque depth testing cannot resolve the
ordering of two transparent plots.

In these short runs only 28 frames per viewpoint count as timed.
At noon the mean was 28.38 ms with planes, 28.60 ms with the new
pages and 70.15 ms for the meshes. At low sun it was 32.29 ms,
29.45 ms and 107.01 ms respectively. Each page run transferred
3,033,367 bytes including metadata. Both used the same 575 placements
and active plots. These samples cannot resolve small differences.

The separate archive test uses `--sky evening`,
`--camera -102,3.5,-22,-153,10,14` and
`--frames 665 --film 149,649,125`. This angle falls outside the
detailed views. For the same pose at frame 649 the road patch
(`620 <= x < 800`, `430 <= y < 570`) had mean display luma 202.26
without shadows. Alpha-tested and opaque strip casters both gave
25.85. On the whole frame, 0.03% of pixels differed by 12 or more
on at least one channel between the two caster types. The 115.74 ms
mean with the alpha casters fell to 31.87 ms with the strips on
that run. The control isolates the distant casters, not the
alignment of a particular tree with its shadow during a switch.

## Standard lap and noon shadow control

Run the uninstrumented release clients on the standard track
(`--bench --tier T2 --headless`, no optional origin). The default
Paddock lap uses 1,632 by 918 rendered pixels for 1,920 by 1,080
output. Each run drew 2,400 frames with race `2a62476cae77818b`
and camera path `06abb83af23a03c0`. Compare the initial pair with
three more pairs alternating the order. A is the base at
`4d65dc10`. B includes all the changes in this experiment.
Times are milliseconds per frame after the bench's exclusions.

| Order | A mean | B mean | A p95 | B p95 | A p99 | B p99 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Initial, A then B | 34.75 | 34.83 | 46.94 | 50.35 | 53.97 | 72.91 |
| B then A | 32.18 | 35.37 | 42.25 | 48.47 | 57.78 | 63.95 |
| A then B | 32.00 | 34.33 | 43.80 | 47.93 | 63.00 | 77.40 |
| B then A | 32.66 | 33.67 | 46.69 | 45.13 | 62.68 | 65.34 |

The initial runs were hours apart. In the three closer pairs, the
mean increased by 1.01 to 3.19 ms. Every B run had a higher p99.
The reported mean `per_view_shadow_pass` increased by only 0.08
to 0.18 ms in the three repeats. The builds differ in more than
the casters, and CPU and GPU work overlap. The test cannot
attribute the frame-time difference to a single pass. Both
versions miss the 16.67 ms target on this device.

At frame 900 compare the tree stand above the signs on the right
(`1090 <= x < 1460`, `155 <= y < 315`) and a lower road patch
(`420 <= x < 1250`, `543 <= y < 744`). Use display luma
`0.2126 R + 0.7152 G + 0.0722 B` on the original 8-bit values.

| Caster | Stand mean | Stand below 10 | Road mean |
| --- | ---: | ---: | ---: |
| Original, no far tree shadows | 28.80 | 6.33% | 47.94 |
| Alpha-tested cards | 4.40 | 97.93% | 47.91 |
| Opaque strips | 4.47 | 97.29% | 47.91 |

The alpha-tested reference uses the same card planes. It tests
the approximation and gives no ground truth for light inside
a dense canopy. Both shadowed versions leave very little visible
detail in this stand. Reverting to the expensive casters alone
would not address this. Validate diffuse light and self-shadowing
against a full geometry reference before shipping these settings.

## Cross-check without diagnostic hooks

Use the release executable from the headless standard lap, with
no camera logging, substitution control or startup markers. All five
still captures from the native origin matched the instrumented run
byte for byte. The five low-sun archive captures also matched the
earlier strip trial.

Re-run the moving route with a new driver cache per invocation,
synchronous shader compilation and an isolated loopback origin.
The first uninstrumented run requested the same 205 response bodies
as the instrumented one, in a different order. The count includes
catalogue, index and image traffic. All 162 image requests were
unique. The same 39 plots were acknowledged and the camera and race
hashes agreed. Of 59 sampled frames, 48 matched the instrumented
ones exactly in decoded RGB. At most 2.88% of pixels in any pair
differed by the threshold above. The timings of asynchronous transfers
and individual handoffs are not deterministic. No sample from this
comparison measures a player's input latency.

Repeat in reverse order after the workspace and software-rendering
jobs finish. Each process draws 2,400 frames at 1,088 by 612 on T2.
In each pair only the detailed version uses the loopback origin.
All times are milliseconds per frame after the benchmark warmup.

| Order and load | Version | Mean | p95 | p99 | Over 16.67 ms |
| --- | --- | ---: | ---: | ---: | ---: |
| First, concurrent builds | Pages | 39.26 | 64.53 | 90.66 | 99.72% |
| Second, concurrent builds | Planes | 29.95 | 42.77 | 60.20 | 98.58% |
| First, builds finished | Planes | 27.64 | 37.85 | 46.11 | 98.01% |
| Second, builds finished | Pages | 32.23 | 48.79 | 56.62 | 99.57% |

The reverse pair used the same camera and race hashes. With pages,
the origin sent exactly the same set of bodies, 37,217,633 bytes
including metadata, with no repeated or partial image response.
The same 39 plots drew. In both pairs all 58 samples after the first
cleared the 0.1% image difference threshold. The first matched
exactly. The mean cost of enabling the stream rose by 4.59 ms
in the second pair. Both versions miss the budget. Order and
other work changed together, so these two trials cannot isolate
how much of the variation came from build contention.

## Reliability of the independent leaf tests

The seven opt-in SwiftShader tests in `osage-props` are outside
the ordinary workspace result. A 560 s timeout interrupted the
cascade comparison. It passed in 685.55 s without that limit.
All three library tests passed. All four integration cases passed
at least once across runs, but three also failed.

With the same executable the standard-material comparison first
reported 9,199 mismatched pixels in the first 96 by 96 patch, then
zero in all twelve comparisons. In two serial runs of `leaf_light`,
the package build failed on that patch and the opaque control,
and the workspace build failed on sunlight. Keep both failed runs.
The test scene uses `LeafPlugin` directly. It does not load tree
pages or the new stand geometry.

A diagnostic build logged the pipeline cache and the pictures
without changing the comparisons. After the first two updates only
two of 35 pipelines were ready. The other 33 reported unloaded
shaders. The third update had three of 36 ready. All 36,864 pixels
of the standard-material picture were black. By the next update
all 36 pipelines were ready. The leaf picture then had 1,252 black
pixels. Synchronous compilation alone cannot guarantee that shader
assets have arrived. Treat the lighting check as intermittent until
the test waits for pipeline readiness before requesting the picture.

## Wait for the first software scene

Hold pose 2 in the shared test support and check the cached states
after each draw. In Bevy 0.20.1, a missing shader or import can be
requeued during `PipelineCache::process_queue`. The waiting list can
also contain a pipeline that just finished. Require a nonempty cache
whose states are all `Ok` within twelve draws. Then render poses 1
and 0 with their original frame numbers. Read the image once. No
colour or pixel threshold enters the readiness check.

In a local test build we queued one extra compute pipeline and
withheld its shader. The check failed after twelve updates, before
asking for the picture. Providing the shader before update seven
made it ready on update eight. All twelve regions then matched.
The blurred regions retained 227, 250, 377 and 295 changed pixels.

For a cold run select the SwiftShader Vulkan ICD alone with
`VK_DRIVER_FILES`, `WGPU_BACKEND=vulkan`, `WGPU_ADAPTER_NAME=swiftshader`
and `WGPU_FORCE_FALLBACK_ADAPTER=1`. Use an empty cache directory.
Run `cargo test -p osage-props --test leaf_light -- --ignored --test-threads=1 --nocapture`
or invoke the corresponding test binary from `crates/osage-props`.
Two package runs passed all four tests (214 and 202 seconds).
The first wrapper checked file hashes from the package directory
after test completion and failed. The repeat checked from the
workspace root and passed. In the full workspace build, the four
integration and three library tests passed in 224 and 873 seconds
respectively. Two transient warnings about a missing shader import
during startup resolved before capture. Repeated initialization of
the process logger still emits diagnostics. These opt-in runs are
separate from the 2,298 active Cargo tests. The wait runs only in test support. The game's
render loop is unchanged.

## Where the Paddock stand loses light

Use the frame 900 windows above. The shorter headless lap with
`--frames 929 --film 300,900,600` reproduced that frame byte for
byte with the standard and instrumented clients. The instrumented
runs below share race `5c175d4601ed8e62`, camera `5c365a4668fea76c`
and the same frame 900 projection and sun. The extra controls are
local diagnostic builds. Their frame times do not measure game cost.

On the wood groups only, vary `WoodsCoverage::shadows` and add or
remove `NotShadowReceiver` on the visible planes independently.
Retain all other shadow receivers. The road mean stays between
47.90 and 47.95. The stand means are display luma out of 255.

| Trees cast | Planes receive | Stand mean | Below 10 |
| --- | --- | ---: | ---: |
| Yes | Yes | 4.47 | 97.29% |
| No | Yes | 28.80 | 6.33% |
| Yes | No | 21.49 | 21.82% |
| No | No | 28.80 | 6.33% |

Enabling the casters darkens this window by 24.33 with reception
on the planes and 7.31 without. The difference of 17.02 accounts
for about 70% of that effect. This includes trees shading each other.
It cannot isolate a single tree's self-shadow or infer a physical
transmittance from display values.

For a geometry control, project the eight corners of each tree's
world-aligned box enclosing its three cards. Keep boxes in front of
the camera that intersect the stand window. There is a gap between
90 and 140 m in the distance from the eye to these trees' roots.
Select all 110 closer than 90 m out of the 20,462 placements. The
selection includes 68 pines and 42 firs. Remove their cards and
casters, preserving the original variant indices on every remaining
tree. Draw the source models of the removed cards at the original
transforms, using the original placement index modulo three. These
are the scaled saplings used for the cards.

Use `Scatter` with full geometry, no distance limit, and the
ordinary opaque conversion for materials marked as blended.
Activate the selected geometry at frame 886 and remove it after
the capture. Verify all 110 variant indices and 262 parts containing
30,565,287 source triangles. Compare against a separate run with
those cards removed and no replacement. Across the 59,200 pixels
in the window, 59,194 differ from this empty control by at least 12
on one channel in the regular or full-geometry run. In a smaller
check within 60 m, 17 trees affect 10,370 pixels by the same rule.

| Visible stand | Which trees cast | Mean | Below 10 | RGB error vs full geometry |
| --- | --- | ---: | ---: | ---: |
| Full geometry | All | 5.93 | 92.01% | 0.00 |
| Full geometry | Only the 110 | 5.94 | 91.96% | 0.01 |
| Full geometry | Only the other trees | 20.34 | 39.80% | 12.18 |
| Full geometry | None | 20.37 | 39.65% | 12.20 |
| Planes | All | 4.47 | 97.29% | 1.95 |
| Planes without reception | All | 21.49 | 21.82% | 13.27 |
| Planes | None | 28.80 | 6.33% | 19.43 |

Here RGB error is mean absolute error per channel over the whole
window. At this pose, the dark region comes mainly from shadows
cast by the near stand itself. Suppressing reception makes the
planes substantially less faithful to the source geometry. Despite
the small mean error, their dark area remains too large. Compare
sky light, transmission and ground contact separately before
making a general change to shadows.

A separate material control kept all casters and the same 110
trees. At frame 344, preload the trees under hidden parents with
`Leaf::NEEDLE.on_material(1)`. Reveal them at frame 886. All 262
parts with a `LeafMaterial` were hidden before the change and
visible by frame 900. The source material lists and selection
rule give 110 twig parts in slot 1 and 152 solid parts. The latter
use `Leaf::wood` with zero transmission. At frame 900 the stand
mean rose from 5.93 to 10.07 and the fraction below 10 fell
from 92.01% to 56.88%. RGB error against the ordinary models
was 3.20. The road mean changed by less than 0.01.

The needle material also changes the way the two sides are lit.
This comparison measures the combined effect of the material
and its preparation. It does not isolate transmission alone.
Neither the 110 models nor this material override enter the
shipping scene. Compare the cheaper planes against both geometry
controls in other lighting before choosing a production setting.
