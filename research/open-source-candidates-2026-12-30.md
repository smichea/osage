<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Six open-source projects to test against Osage

30 December 2026 · Research only · Osage `5e24be8d`

**Start with flip-rs on paired images.** Then compare ctt on the same
masked foliage and use wgpu-profiler only if a GPU pass still lacks a
measurement. These tests address the [moving-scene question](mesh-scene-qualification.md)
without changing the world simulation. Reserve the other three projects
for specific problems in terrain delivery, distant scenery and walking.

This survey complements [the previous rendering review](20-rendering-software.md).
The dates below identify releases, including recent versions of established
projects. I checked the upstream documentation against the
[Rust lockfile](../Cargo.lock), [worker lockfile](../tools/object-convert/mesh-worker/Cargo.lock),
[npm lockfile](../package-lock.json) and the existing comparisons.
None of these six packages appears in those lockfiles. The native stack
uses Bevy 0.20.1 and wgpu 30.0.1. The browser stack uses Three.js 0.187.0.
No candidate was installed, built or benchmarked for this survey.

| Priority | Release reviewed | Upstream licence | First useful result |
|---|---|---|---|
| 1 | [flip-rs 0.1.2](https://docs.rs/crate/flip-rs/latest) · 2 Oct 2026 | BSD-3-Clause | Locate a visible error that a whole-frame average hides |
| 2 | [ctt 0.7.1](https://docs.rs/crate/ctt/latest) · 24 Dec 2026 | [MIT, Apache-2.0 or Zlib](https://docs.rs/crate/ctt/latest/source/Cargo.toml) | Compare cutout preservation at the same encoded size |
| 3 | [wgpu-profiler 0.28.0](https://docs.rs/crate/wgpu-profiler/0.28.0) · 31 Jul 2026 | MIT or Apache-2.0 | Attribute a change to a specific GPU pass |
| 4 | [bevytiles 0.2.1](https://docs.rs/crate/bevytiles/latest) · 16 Nov 2026 | MIT or Apache-2.0 | Measure redundant terrain requests during a reversal |
| 5 | [Spark 2.5.0](https://github.com/sparkjsdev/spark/releases/tag/v2.5.0) · 25 Dec 2026 | [MIT](https://github.com/sparkjsdev/spark) | Compare a streamed distant view with the current skyline |
| 6 | [landmass 0.9.4](https://docs.rs/crate/landmass/latest) · 12 Dec 2026 | MIT or Apache-2.0 | Replay a pedestrian deadlock with a second steering system |

These are project licences. Check the exact release, enabled backends,
transitive dependencies and data rights separately before adoption.
Follow the [contribution rules](../CONTRIBUTING.md#clean-sources).
Keep the first experiments local and reversible.

## 1. Find visible defects in simplified geometry

[flip-rs](https://github.com/Tavrin/flip-rs) is a Rust implementation of
NVIDIA FLIP 1.7. It produces a spatial map of perceptual differences.
Its [documentation](https://docs.rs/crate/flip-rs/latest) distinguishes
sRGB input for LDR from linear RGB for HDR and specifies Rust 1.88.
This makes an isolated CPU comparison plausible alongside the existing
[mesh worker](../tools/object-convert/mesh-worker/Cargo.toml).

**Trial.** Export full-resolution reference and candidate images from
the same renderer. Include the fence, both façades, a deliberately
missing wire, a colour-only change and an unchanged repeat. Use the same
exposure, tone mapping and viewing geometry for each pair. Record pixels
per degree, mean and high-percentile FLIP error, the worst region and
CPU time. Compare those rankings with mask disagreement and linear RGB
RMSE from the [current study](offline-mesh-selection.md#matched-evaluation).
Check a small set against the [reference implementation](https://github.com/NVlabs/flip)
before using scores to reject assets.

**Keep it if** the map consistently identifies reviewed defects missed
by the existing thresholds without flagging control repeats. Start with
an offline report. The geometry bounds and intersection checks stay in
force. A still-image metric cannot decide whether a level flickers.
Inspect adjacent frames around each switch as well.

## 2. Keep foliage and chain-link fences legible at distance

[ctt](https://github.com/cwfitzgerald/ctt) offers several block encoders.
Its [mipmap option](https://docs.rs/crate/ctt/latest/source/README.md)
`--mipmap-alpha-cutoff` uses the material cutoff when building smaller
levels. This is a useful independent control for Osage's
[filtered masks](31-filtered-masks.md#held-out-iris-xe-results).
At 1080p the previous improvement in disagreement was only 0.3662 to
0.3633 percentage points. The ordering can change after compression.

**Trial.** Reuse the nineteen held-out poses and the same cutoff.
Compare the current D-1282 chain, the four-line treatment with the 9/8
adjustment and ctt's mipmaps. First inspect the uncompressed levels.
Then use the same BC7 encoder, settings and dimensions for each chain,
decode on the same adapter and repeat. Keep the 12 still results and
seven motion differences separate. Record coverage, disagreement,
colour, frame-to-frame error, cook time, transferred bytes and resident
block bytes. Repeat on the fence as a distinct material.

**Keep it if** it improves motion or preparation time without losing
thin features at the same storage budget. Pin the encoder explicitly.
The [manifest](https://docs.rs/crate/ctt/latest/source/Cargo.toml)
includes prebuilt ISPC support among its defaults. Review that path
before any trial. Direct BC7 in KTX2 is a native experiment.
[KHR_texture_basisu](https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_texture_basisu/README.md)
specifies ETC1S or UASTC. Preserve the [portable fallback and existing
UASTC path](../tools/object-convert/README.md#optional-gpu-compression).

## 3. Measure GPU work that the current trace cannot isolate

The [Kart bench](../worlds/kart/native/src/bench.rs) and
[native paging trace](../worlds/ville-paris/src/paging/live.rs)
already use Bevy's [render diagnostics](https://docs.rs/bevy/latest/bevy/render/diagnostic/struct.RenderDiagnosticsPlugin.html).
First inspect their pass spans. [wgpu-profiler 0.28.0](https://docs.rs/crate/wgpu-profiler/0.28.0)
targets wgpu 30 and buffers results across frames. Its timestamp support
depends on device features. Writes inside passes need additional support.

**Trial.** Select one unmeasured command sequence in the
[indexed example](23-view-detail.md#reproduction). Compare diagnostics
off, Bevy alone and a separate run with explicit profiler scopes.
Keep the workload fixed. Join each result to its own submission, record
missing samples and measure CPU overhead and whole-frame p95. Avoid a
synchronous readback each frame. Check one coarse pass against Bevy
before interpreting more detailed spans.

**Keep it if** a previously unattributed cost can be isolated with
repeatable readings and no material perturbation of the run. If Bevy
already answers the question, keep the current instrumentation. On an
unsupported adapter report the timing as unavailable.

## 4. Compare terrain request policies on a recorded camera path

[bevytiles](https://github.com/ziv/bevytiles) 0.2 supports Bevy 0.20.
It separates the desired set of terrain tiles from fetching, synthesis
and publication. Its [offline tests](https://docs.rs/crate/bevytiles/latest)
use seeded caches. The supplied imagery and elevation services have
their own terms. Keep them disabled.

**Trial.** Use a synthetic ramp across four windows from the
[terrain checks](../knowledge/modules/paris-terrain.md). Adapt the
same bounds and resolution levels to both policies. Replay a descent,
a fast turn and a reversal with one delayed tile. Compare to the
[current request path](../knowledge/algorithms/paged-lod-requests.md)
at equal viewport and resident bytes. Count requests, cancellations,
duplicate bytes, late refinements, parent fallback duration, visible
gaps and peak memory. Price any conversion between tile schemes.

**Keep it if** the desired-set policy improves delivery on the same
ground footprint without holes. Transfer only the useful policy.
Keep surveyed elevations, datum conversion, bridge decks and collision
ownership with Osage. A height field alone cannot represent both decks.

## 5. Try a distant view made from streamed Gaussian splats

[Spark](https://github.com/sparkjsdev/spark) combines splats and meshes
in Three.js WebGL2. Its [level-of-detail system](https://sparkjs.dev/docs/lod-getting-started/)
supports paged RAD chunks and a splat budget. The [December release](https://github.com/sparkjsdev/spark/releases/tag/v2.5.0)
also added incremental SPZ v4 decoding. Check compatibility with the
locked Three.js revision in a separate viewer before any client change.

**Trial.** Build a small distant façade from the same licensed local
geometry in every arm. Compare the [moving skyline](../knowledge/algorithms/paris-skyline-stream.md),
[colour and depth views](../knowledge/algorithms/depth-views.md) and
paged splats on identical lateral moves and reveals. Use held-out camera
poses and a common high-detail reference. Keep original contact geometry
and the near scene. Measure bytes until useful detail, CPU sorting,
peak GPU allocation, overdraw, frame p95, newly exposed holes and ghost
duration. Include preparation cost and require a reproducible asset bake.

**Keep it if** the distant layer improves quality at equal frame and
memory budgets on modest hardware. Reject the approach if sorting,
transparency or preparation dominates. Keep dynamic lighting and
interaction outside this first comparison.

## 6. Use a second solver to examine stalled pedestrians

[landmass](https://github.com/andriyDev/landmass) supports navigation
meshes split into islands and local avoidance. The [Rust API](https://docs.rs/crate/landmass/latest)
returns a desired move that can be inspected before applying it.
This is a later simulation study. Keep the rendering comparison first,
as specified by [the roadmap](../design/11-roadmap-review.md#scope-after-the-first-rendering-comparison).

**Trial.** Reuse the [encounter replays](../knowledge/algorithms/pedestrian-encounters.md#oracle)
for a straight passage, a bend and a passage with no passing bay. Use
the same radii, speed limits, tick duration, destination and player path.
First compare candidate velocities at identical snapshots. Then run two
independent offline simulations with their own subsequent states. Validate
both through the same Osage walkability and contact checks. Measure
minimum gap, deadlock duration, completed trips and p99 CPU time per tick.
Repeat with different insertion orders and compare per-tick digests.

**Keep it if** it resolves a reproducible failure without moving a
controlled player, crossing a wall or compromising replay. Separate
differences caused by converting the walk grid to a navigation mesh
from differences in the steering rule. No server dependency is proposed.
