<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 22 — Shared geometry on the device

28 December 2026. [D-1274](../design/decisions.md#d-1274--bind-shared-procedural-buffers-in-a-tracked-render-pass)
extends the [Rust indexed batch](21-blood.md#rust-integration-in-osage)
to a Bevy tracked render pass. Three questions have different controls.
How many vertex and index bytes can we save? How much does submitting
one draw for identical placements save? Can the complete view sustain
60 frames/s on this machine?

The local ThinkPad E14 Gen 5 has an i5-1335U and Intel Iris Xe
(RPL-U), integrated graphics using Vulkan with Mesa 26.2.5. It is
the T2 reference. The 2560 × 1440 test uses the same GPU at T3 output
size. The T3 reference NVIDIA L4 remains unmeasured. The machine was
shared, so compare paired samples within a run. All percentiles use
nearest rank.

## What goes into the buffers

The [renderer](../crates/osage-render/src/indexed.rs) uploads each
source vertex range and each compatible pattern of local indices once.
The [control](../crates/osage-render/examples/indexed/main.rs) uploads
every selection independently, then draws the shared arrays twice.
One path uses signed base vertices. The other binds a slice per source
at base zero. Both produced the same RGBA8 bytes as the independent
uploads on both runs. Every requested tile had coverage. The most
dense atlas covered at least 546 pixels in every occupied tile.

| Oak requests | Independent bytes | Shared bytes | Saved |
| --- | ---: | ---: | ---: |
| 8 out of order, with repeats | 792,096 | 665,376 | 16.00% |
| 66, one level per seed | 6,867,936 | 5,233,392 | 23.80% |
| 196, sparse masks | 19,411,584 | 11,930,352 | 38.54% |
| 396, all six levels | 39,872,448 | 20,559,888 | 48.44% |

These are sums of the actual wgpu vertex and index buffer lengths.
Each selection also retains a 16-byte CPU descriptor. Physical memory,
allocator overhead, transfers, instance data, textures, depth and colour
targets are outside this count. The all-level case exercises maximum
reuse. The one-level case still shares indices between compatible
sources. The savings depend on which selections coexist.

## Native tree pass on Grenelle–Bir-Hakeim

The S6 scene already uses one GLB mesh and one material for the 14
trees. It has no procedural oak blades. The [exporter](../worlds/ville-paris/export-s6-trees.mjs)
checks the graded manifest, visual object and route hashes, then writes
the attributes, local indices, placement matrices and 58 cameras.
The [native pass](../crates/osage-render/examples/indexed/bridge.rs)
uses the original 18,415 vertices and 20,143 triangles. Both variants
use 904,656 bytes of shared geometry and submit 282,002 triangles
per view. A issues fourteen draws. B issues one instanced draw.
The pass has its own attribute shader and depth target. It omits
the browser's culling, lighting, reflections and other objects.

At each size the two paths had identical RGBA8 readbacks at all 58
stations, with 42 nonempty views. Readback preceded timing. Each run
then paired four passes through the 58 stations, alternating which
variant went first. Each of the 232 pairs per size includes transform
transfer, command encoding, submission and a wait through completion.

| Size | Run | p50 A / B (ms) | p95 A / B (ms) | Paired B/A, Q1 / median / Q3 |
| --- | ---: | ---: | ---: | ---: |
| 1080p | 1 | 1.737 / 1.774 | 2.518 / 2.586 | 0.974 / 0.999 / 1.028 |
| 1080p | 2 | 1.767 / 1.733 | 4.519 / 3.436 | 0.962 / 0.990 / 1.024 |
| 1440p | 1 | 1.911 / 1.885 | 4.111 / 4.785 | 0.978 / 0.997 / 1.016 |
| 1440p | 2 | 2.122 / 2.079 | 4.038 / 4.201 | 0.967 / 0.995 / 1.016 |

The paired median saving stays below 1% in each run. Each interquartile
range spans parity. All isolated samples finished within 16.67 ms.
Only a complete frame can test the frame budget.

## Complete S6 scene

Chromium 155 used WebGL2 through ANGLE Vulkan on the Iris Xe with a
virtual display, pixel ratio one and four samples. The test replays
the same 58 daylight views with walkers frozen. We checked the attribute
and index digests, the 14 transforms after normalising signed zeros,
and the camera projection after converting the depth range. The maximum
absolute camera matrix difference was 0.00000761.

The browser experiments ran in a local harness. A uses the original
scene. B groups the trees, retaining the per-camera frustum test and
opaque sort order for the main and reflected views. Both arms render
the same number of triangles at each station. B saves 295 calls per
58 views, from 64.38 to 59.29 calls per view on average. For pixel
checks we drew A and B, the scene without trees and a second A.
Both A images always agreed. We excluded readbacks from timing.

Standard Three.js instancing changed 2,718 pixels at 1080p and 4,650
at 1440p across the 58 images. The maximum change in a channel was
45 codes. Matching the original CPU calculation of model-view and
normal matrices before sending per-instance floats restored exact
RGBA and tree coverage masks on all 116 images.

Each timing excludes a warm pass per variant, then uses ABBA BAAB.
Each arm has 228 intervals between animation callbacks, excluding
pass boundaries. Cadence is the reciprocal of the mean interval.
The clock rounds to 0.1 ms, so a recorded 16.7 ms can be one 60 Hz
refresh. Use the distribution to judge stability.

| Grouping | Size | FPS A / B | p95 A / B (ms) |
| --- | --- | ---: | ---: |
| Standard | 1080p | 44.13 / 44.27 | 33.4 / 33.4 |
| Standard | 1440p | 23.51 / 23.35 | 50.1 / 50.1 |
| Matching matrices, run 1 | 1080p | 42.62 / 41.96 | 33.4 / 33.4 |
| Matching matrices, run 2 | 1080p | 27.86 / 29.61 | 66.6 / 50.1 |
| Matching matrices, run 1 | 1440p | 17.86 / 19.24 | 83.3 / 66.8 |
| Matching matrices, run 2 | 1440p | 21.38 / 21.72 | 66.6 / 66.7 |

Both runs of the matching variant passed every pixel check. The
first 1440p browser reported a temporary profile cleanup error after
the measurements were saved. All 580 camera records and 58 image
comparisons validated. The repeat used a fresh temporary filesystem
and completed cleanly at both sizes.

The one-minute load average ranged from about 8 to 22 across these
runs. At 1080p the change in cadence reversed sign. At 1440p the
second run gained 0.34 FPS and p95 was essentially unchanged. There
is no repeatable improvement in frame pacing across the two sizes.
Even the best full-scene p95 is twice the 16.67 ms budget. This replay
does not measure input latency, simulation, network or physical display
timing. It covers the crossing only.

## Independent native tier diagnostic

The existing 27 December release of Kart ran its moving-camera
`kart-lap/3` benchmark on the same laptop with all default techniques.
Of 2,400 frames, 2,265 entered each timing distribution. The build
predates the new geometry path. It serves only as a tier diagnostic.

| Tier on Iris Xe | Internal size | Output | Mean FPS | p95 / p99 (ms) | Over budget |
| --- | --- | --- | ---: | ---: | ---: |
| T2 | 1632 × 918 | 1080p | 20.30 | 86.02 / 104.50 | 99.87% |
| T3 | 2560 × 1440 | 1440p | 6.01 | 237.52 / 290.37 | 100% |

Both bench attestations failed the mean budget and clean-tree checks.
The first run overlapped a software rendering trial for part of its
duration. Load and build differences rule out a comparison of changes
to the engine. The average opaque pass alone cost 22.85 and 50.26 ms.

## Engine decision

Keep the shared Bevy upload available for nested geometry. Its measured
benefit is smaller buffers. Leave the existing browser renderer unchanged.
For the next comparison, time opaque shading and the other passes at
fixed poses on a quiet machine. Vary internal resolution independently
of geometry, then check full-route response and frame pacing with the
same inputs. The native and browser profiles must remain separate.

## Reproduction

From the repository root with the local Cargo cache, Three.js and
the archived S6 graded bundle, choose a fresh directory for the export.
Omit the final argument to the Rust example to run just the oak checks.

```sh
s=bench/out/agent-roadmap/s6-city
out=$(mktemp -d)
node worlds/ville-paris/export-s6-trees.mjs "$(cat "$s/graded-path")" \
  "$s/graded-replay/receipt.json" "$out/trees"
for run in 1 2
do
  WGPU_BACKEND=vulkan cargo run --release --locked --offline -p osage-render \
    --example indexed -- "$out/trees" > "$out/$run.csv"
done
```

Check the reported adapter before interpreting results. The local
measurements used the release Bevy libraries already on the machine,
with the current Rust sources compiled at optimisation level three.
The visual object SHA-256 was
`087e8ab4d14c278a5e7e06105fb2e267a8601ba03bc68c4d3b1c47c40979780b`.
The local, untracked evidence under `bench/out/` includes the native
CSV pairs and analysis in `indexed-gpu.nqgnonnS/final-*` and
`indexed-gpu.nqgnonnS/analyse.py`, the browser scripts, traces and
instructions in `route-E4ywMsSi/`, and Kart reports and digests in
`tiers-native.uGDJUpjh/`.
