<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 24 — Ground material specialisation

## Plan before implementation, 28 December 2026

The [native diagnostic](22-indexed-draws.md#independent-native-tier-diagnostic)
reports an opaque pass averaging 22.85 ms on an integrated Iris Xe
at 1632 × 918. That pass contains most of the world. The figure
does not identify the cost of the ground. The [earlier measurements](../knowledge/techniques/ground-variation.md#cost)
put untiled asphalt with history at about 1.2 ms extra on the old
720p T2 workload. Retain the same grain, road wear and lighting.

### Baselines

- The existing Osage material uses uniform-controlled branches for
  hexagonal sampling, rock and paved wear. A wave can skip the same
  branch across all its pixels, and all materials can share the
  program. This is the strongest local baseline. The compiler must
  accommodate both branches, even for an application with no rock.
- [Khronos' specialisation sample](https://docs.vulkan.org/samples/latest/samples/performance/specialization_constants/README.html)
  supplies invariant values at pipeline creation so unused work can
  be eliminated. Its example uses lights in a loop and its speed
  figures cannot be applied to this material.
- [WESL conditional translation](https://wesl-lang.dev/spec/ConditionalTranslation)
  removes unused statements at link time. Bevy 0.20.1 forwards the
  material extension key to [specialize](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/extended_material.rs).
  Osage already uses this for receiver-specific solar contacts.
  Using the same path keeps both forward and deferred rendering.
- [Godot 4.6](https://docs.godotengine.org/en/4.6/tutorials/performance/pipeline_compilations.html)
  describes the cost of new variants encountered during play and
  a general shader during compilation. Osage must check first use
  and keep the number of keys bounded. In particular rain, wind,
  colours and seeds must not invalidate pipelines on every change.
- A depth prepass might save opaque shading under occlusion. The
  [existing T2 report](../knowledge/techniques/post-processing.md)
  identifies depth disagreement on this hardware. A material change
  can be evaluated without introducing another depth pass.

### Proposed comparison

Specialise only the three structural choices using exactly the
predicates of the original shader. Keep strength, spacing, grain
coordinates, weather, the clock and the entire PBR response dynamic.
The eight combinations are an upper bound per existing key. Assess
the number actually exercised. When a mesh lacks UVs all three blocks
are already absent. Avoid changing the vertex and shadow shaders.

The desired gain is a smaller linked fragment program where features
are disabled and a lower warm opaque pass median in the same T2
workload. Inspect the linked shader and measure them separately.
Require pixel agreement with the uniform version under a fixed light,
camera, grain and clock. Cover repeated and untiled grain, rock,
paving and their combinations, edits to a live material, and the
contact-shadow control. Verify that changing weather, colours and
nonzero strengths creates no extra key. Account for extra pipelines,
first-use cost, p95 and p99 and the complete frame. Keep the same
simulation and geometry. A linked instruction count alone cannot
establish a gain in frame time. Reject a default change if the results
do not justify it.

## First control and next comparison

The eight combinations and two UV-free changes produced ten render
pipeline descriptors in the specialised prototype. The uniform control
created two. The two UV-free descriptors linked the same source. Only
the number of unique shaders drops in that case, since Bevy includes
the extension's material key before it inspects the mesh layout.

Both versions agreed at all 633,600 RGB pixels in eleven software
captures including the return to the first configuration. The contact
shadow test passed for both. With UVs, the baseline emitted 6,768
static instructions after optimisation. The specialised versions
emitted 5,294 for a repeated grain with neither rock nor wear, 6,349
for an untiled paved path without rock, and 6,737 with all three
features. Static savings between 0.46% and 21.78% are possible but the
extra pipelines risk stalls. A used uniform branch was already cheap
to skip on a whole draw. Keep this arm experimental.

### Single-program alternative before implementation

The shader evaluates smooth 2D value noise many times for variation,
weather and wear. Each of four lattice corners prepares a pair of
fractional coordinates. Of the eight scalar coordinates only four
are distinct. [Sharpe's texture-free noise discussion](https://briansharpe.wordpress.com/2011/10/01/gpu-texture-free-noise/)
and [WebGL noise](https://github.com/ashima/webgl-noise/blob/master/src/classicnoise2D.glsl)
process several lattice points together. Their random fields and
interpolations would change existing surfaces. Keep Osage's hash,
coefficients, cell choices and interpolation. Compare preparing the
two opposite corners once and reusing each coordinate for its two
edges with the current four independent evaluations. Also test
evaluating the four scalar hashes in parallel. Compare the resulting
arithmetic and code size with the same compiler options. Scalar GPU
back ends may already remove redundant operations or expand vector
expressions. Reusing the coordinates must not add another pipeline.

Target half as many scalar input multiplications and fractional parts
per four corners and fewer static instructions without extra pipeline
keys. Check the original expression at boundaries, negative positions
and typical world scales. [WGSL floating point rules](https://www.w3.org/TR/WGSL/#floating-point-evaluation)
allow implementation-dependent rounding. Treat a difference in any
fixed software image as a rejection and verify the real workload
separately before claiming a performance gain.

### Coordinate parity before the CPU correction

The CPU inspection functions `hash` and `hex_tiles` currently use
`Vec2::fract`. [glam](https://docs.rs/glam/latest/glam/f32/struct.Vec2.html#method.fract)
0.33.12 subtracts truncation there. The
[WGSL rule](https://www.w3.org/TR/WGSL/#fract-builtin) subtracts the
floor, as does glam's `fract_gl`. In particular a skewed coordinate
of −0.25 belongs to the cell starting at −1 and is 0.75 along it.
Negative fractional weights can also be invalid inputs to a nonintegral
blend exponent. Use the existing GPU convention as the reference.
Test both signs, integer crossings and fractional exponents. Require
finite, normalised weights and the same cell selection. Measure the
CPU sample discrepancy before and after the correction. No change
to the grain pattern on the GPU is needed to fix this defect.

## Result, 28 December 2026

The [implementation](../knowledge/algorithms/value-noise.md) packs the
two opposite corners in one vector. Multiplication by the spatial
scale, taking the fractional part and adding the offset each consume
four scalar components. Reusing the shifted coordinates also saves
four additions relative to preparing them after pairing the corners.
The single-point hash remains available for the grain and road marks.
Both functions live in the same shader library.

### Static code comparison

The test loaded the complete ground material, captured the actual
fragment definitions through Bevy 0.20.1's pipeline cache and linked
the modules with its shader cache. Naga 30.0.1 validated the WGSL and
emitted SPIR-V 1.3 for `fragment`. SPIRV-Tools v2026.4 checked each
module for Vulkan 1.1 before and after `spirv-opt --strip-debug -O`.
The instruction count includes all non-comment lines in the resulting
disassembly. The arithmetic column counts scalar components of
floating point add, subtract, multiply and fractional part, expanding
each dot product of length n as n multiplications and n−1 additions.
It omits other operations. This is a fixed compiler comparison.

| Fragment | With UVs | Arithmetic | Without UVs | Arithmetic |
|---|---:|---:|---:|---:|
| Four independent scalar calls | 6,768 | 3,350 | 5,089 | 2,027 |
| Two coordinate pairs, four scalar calls | 6,768 | 3,134 | 5,086 | 1,955 |
| Four values, offset after pairing | 6,301 | 3,134 | 4,930 | 1,955 |
| Four values, shared offset | 6,230 | 3,062 | 4,906 | 1,931 |

With UVs this removes 538 static instructions and 288 counted scalar
operations over all paths. The optimised module shrank from 134,680
to 124,080 bytes. Both versions have 110 image sample instructions
and 100 conditional branches, including lighting. A given fragment
executes only some paths. The driver can change the instruction
selection, vector width, register allocation and actual cost.

The chosen implementation kept the two original pipelines through the
same sequence of material changes. All eleven 320 × 180 RGB readbacks
matched the previous shader exactly on SwiftShader. The scene had two
planes at different slopes, an asymmetric repeated grain, a fixed light,
eight combinations of pavement, grain sampling and rock, a return to
the first configuration and two UV-free cases. Each of the eight
combinations gave a distinct image. The solar contact test also passed.
The compute check matched four scalar samples at 1,048,576 positions
bit for bit. These checks cover one software adapter.

### Synchronous software timing

On the Core i5-1335U, Linux, 28 December 2026, two headless Bevy
apps used Chromium SwiftShader on logical CPUs 0 to 3. Force an
update and a device wait per frame at 320 × 180. Compare the
original and shared noise on mown grass, pavement, mixed rock and
grain alone. The RGB preflight matched on each pair. Alternate
ABBA and BAAB over eight blocks per material. Skip one frame after
each switch and measure the next six. There were 384 intervals per
implementation.

Across materials the original and revised median times were 169.22
and 169.14 ms. Their p95s were 215.52 and 219.66 ms. Comparing
medians within the 32 material and order blocks gave 17 wins for the
revised shader. The per-material median time ratios ranged from 0.991
to 1.008. This run under concurrent CPU load shows no consistent speed
gain. It includes the app update and a forced wait. It cannot measure
the hardware shader cost or frame pacing. Local inputs and samples
are in `bench/out/ground-cost-20261228/timing/`.

### Signed material coordinates

The CPU inspection grid spans −8 to 8 repeats on both axes at 1/16
intervals. Each row samples 66,049 positions. The control explicitly
subtracts the floor, selects the cell triangle, clamps before raising
each weight to the exponent and applies the same 3% sampling cutoff.
Count nonfinite or negative weights separately from finite differences
greater than 0.000001.

| Blend exponent | Invalid before | Other differences before | Invalid after | Other differences after |
|---|---:|---:|---:|---:|
| 1 | 0 | 54,172 | 0 | 0 |
| 2.5 | 54,227 | 0 | 0 | 0 |
| 6 | 0 | 48,759 | 0 | 0 |

The CPU cell hash disagreed with the floor-based formula at 49,406
positions before and zero afterwards. The defect concerned the CPU
reference for a textured surface. The original ground shader already
used the floor. The engine's simulation and authored materials were
unaffected.

### Reproduction

Use the repository's Rust toolchain and local dependencies. The two
ignored checks require a software Vulkan implementation. Point both
loader variables at its manifest. For the local Chromium SwiftShader
installation the commands were equivalent to

```sh
cargo test -p osage-render ground::tests
unset WGPU_ADAPTER_NAME VK_ADD_DRIVER_FILES DISPLAY WAYLAND_DISPLAY
export VK_DRIVER_FILES=/usr/lib/chromium/vk_swiftshader_icd.json
export VK_ICD_FILENAMES="$VK_DRIVER_FILES"
export WGPU_BACKEND=vulkan WGPU_FORCE_FALLBACK_ADAPTER=1
cargo test -p osage-render --test ground_noise -- --ignored
cargo test -p osage-render --test ground_sun -- --ignored
```

The local evidence under `bench/out/ground-cost-20261228/` includes
the scripts, captured shader sources, disassemblies' input modules,
software readbacks and comparison logs. The comparison used optimised
Rust binaries linked to the local release dependency cache. See the
separate end-to-end T2 test below for the limits of these results.

### T2 comparison protocol

Use two isolated release builds of `672137f` with the same
locked dependencies, compilation settings and assets. The second
build includes only the shader edits and registration of the new
noise library. Exclude the change to the CPU inspection routine
and all other pending work. Run one paired comparison in both
orders, A B then B A, on the local Intel Vulkan adapter without
a display. Use the standard 2,400-frame `kart-lap/3` T2 run for
each observation. Give each program a fresh driver cache directory
for first use and retain it for its second run. Record all runs.

Require the same race and camera hashes, grid steps, settings, asset
presence, resolution and four scheduled screenshots. Compare the
mean opaque pass first, then mean, p95, p99 and the fraction of
frames over budget. Require the direction of a timing improvement
in both orders and compare it with variation within each program.
Opaque work includes many materials. The receipt cannot isolate the
cost of one shader or qualify input latency. The second build is
a measured local patch and cannot receive clean-commit attestation.

### T2 observations on 28 December 2026

The four headless release runs used Vulkan on an Intel Iris Xe
(RPL-U), Mesa 26.2.5 and Core i5-1335U. Build A was the clean
baseline. Build B added the noise library, its registration and the
change to the ground shader. The SHA-256 of the comparison patch was
`cc8d7788df8931208674a3bfd2e774964ec6d152951584aa8dae78088202dae2`.
All four reported race `2a62476cae77818b` and camera path
`06abb83af23a03c0`, three grid steps and three loading frames,
2,287 meshes, no ranged meshes, assets enabled and a 1,632 × 918
scene for a 1,920 × 1,080 output. These counts differ substantially
from [the L4 runs](27-frame-costs.md). The route is shared, the
workload varies by tier.

Times are milliseconds. The warm-up maximum covers the first 120
frames. The other columns describe the timed sample or the reported
mean GPU time of the opaque pass. Do not add that pass to frame time.

| Run | Timed | Opaque | Mean | p50 | p95 | p99 | Worst | Warm-up max | Over 16.67 ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| A1 | 2,265 | 22.30 | 35.69 | 35.31 | 47.18 | 59.35 | 131.76 | 643.40 | 99.25% |
| B1 | 2,264 | 20.71 | 31.62 | 31.25 | 39.66 | 46.19 | 67.51 | 1,137.28 | 99.56% |
| B2 | 2,264 | 21.38 | 33.06 | 33.07 | 40.20 | 44.67 | 79.15 | 212.85 | 99.82% |
| A2 | 2,265 | 21.45 | 31.94 | 31.13 | 42.89 | 53.29 | 77.01 | 347.67 | 99.51% |

Opaque time fell by 1.59 ms in the first order and 0.07 ms in the
reverse order. The difference between the two runs of A was 0.85 ms,
and of B, 0.67 ms. Frame p95 fell by 7.52 and 2.69 ms. Mean frame
time improved by 4.07 ms in the first order and regressed by 1.12 ms
in the second. Other processes were active on this shared machine.
All four failed the time budget. Two pairs under these conditions
provide no reliable estimate of a frame-time benefit. Retain the
smaller program on the strength of the static and isolated results.

The exact screenshot check failed at frame 300, including between
repeats of A. Across the four A/B comparisons, 125 to 1,839 of
1,498,176 pixels differed there. Exactly four exceeded one 8-bit
channel step in each comparison. The largest difference was eight
steps and RGB RMS was at most 0.02184 steps. A/A differed at one
pixel by one step. B/B differed at 1,931 pixels, six by more than
one step. Frames 900, 1,500 and 2,100 were byte-identical across
all four runs. The early difference cannot be attributed to one
shader from these observations. Keep the exact check and its failure.
Local builds, run script, reports, comparisons and captures are in
`bench/out/ground-cost-20261228/t2/`.
