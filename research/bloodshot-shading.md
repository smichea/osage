<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# What Bloodshot can teach Osage about materials and light

28 December 2026. Source review of Anomaly's [Bloodshot at `e5b9d61e4e29`](https://github.com/anomalyco/bloodshot/commit/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290)
on `dev` ([MIT](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/LICENSE)). All Bloodshot links below refer to that revision.
I inspected public sources and existing Osage results. I did not build Bloodshot,
run either renderer or establish a speed or quality advantage. Numbers under
**Proposed test** are trial designs and acceptance targets.

**First experiment.** Preserve the spread of reflections when reducing a
procedural normal map. Osage already computes the information needed for a first estimate.
The experiment can leave the number of GPU reads, allocated texels and triangles
unchanged. Next, measure light leaking through a partition between sky probes.
For native ray tracing, use Osage's own path tracer as the first control.
Bloodshot offers useful independent checks if the inputs can be matched.

## 1. Keeping the same material at several resolutions

### The useful contract

Bloodshot's [adapter](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/shading/materials/adapter.blood#L38-L43)
converts physical lengths into scene units. It [samples one recipe](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/shading/materials/adapter.blood#L92-L135)
in metres with a seed and resets scalar factors for maps that already contain
absolute values. This prevents a second multiplication by albedo or roughness.
The recipe implementation itself comes from a [separate pinned package](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/ARCHITECTURE.md#L59-L63).
This review covers its binding and the in-repository
[periodic noise](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/core/noise/periodic.blood#L1-L86), without assuming
anything about the quality of that package's individual recipes.

The [swatch baker](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/shading/materials/pbr_swatch3d.blood#L41-L99)
always emits colour and roughness. It can omit other channels at their defaults.
It uses [wrapped height differences](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/shading/materials/swatch3d.blood#L105-L168)
for normals, with a 16-bit option. The [texture convention](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/shading/texture/tex2d.blood#L1-L21)
makes row order, slope signs and texel centres explicit. The host owns the
[versioned seed and recipe key](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/io/cache_adapter.blood#L6-L38)
and adds [dimensions and physical repeat size](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/io/material_cache.blood#L13-L27).
Metal [distinguishes colour and data uploads](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/pathtrace_texture_mac.m#L1-L6),
[requests anisotropy up to 16](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/pathtrace_texture_mac.m#L152-L165)
and [generates mipmaps](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/pathtrace_texture_mac.m#L324-L357).

Osage has two distinct controls. [Square finishes](../knowledge/algorithms/surface-pyramid.md)
preserve parent bytes and put metric height and roughness in RG8.
[Periodic bark](../crates/osage-procedural/web/bark.mjs) generates a normal map
from millimetre heights. [Dated stem reduction](../knowledge/algorithms/bark-mip.md)
applies wounds before filtering, including fractional row overlaps. Its
[material](../crates/osage-procedural/web/arbor.mjs) already assigns sRGB only
to colour and uses a unit roughness factor. Keep the two encodings distinct.
For any cached result, include recipe version, physical scale, seed, selected
level and filtering convention. Share the undamaged repeat. Key a wound-bearing
chart additionally by geometry, relevant event history and evaluation date.
Include normal strength when it affects baked roughness.

### The specific loss to test

[Toksvig's observation](https://developer.download.nvidia.com/whitepapers/2006/Mipmapping_Normal_Maps.pdf)
is that the average of different unit normals shortens. Its length estimates
unresolved variation but cannot distinguish parallel grooves from isotropic noise.
Bloodshot's [Metal surface evaluation](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/shaders/pathtrace_surface_facet.metal.inc#L364-L395)
measures that length before using the sampled direction. Positive `specular_aa`
[widens the GGX lobe](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/shaders/pathtrace_surface_facet.metal.inc#L42-L48)
according to strength and a variance estimate. Zero still enables an older
correction for some normal lengths. Slope maps with a reconstructed Z of one
cannot supply the same signal. The [material documentation](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/shading/materials/material3d.blood#L141-L148)
warns of a false roughness floor with 8-bit normals. Its
[flat mirror test](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/tests/pathtrace_linux_mat_ext_tests.blood#L394-L413)
allows less than 3% change in peak response for a flat 16-bit map.

The closest open-source **bake-time** control is
[Godot 4.5](https://github.com/godotengine/godot/blob/4.5-stable/core/io/image.cpp#L1963-L2101).
It reconstructs normal Z, builds a three-component summed-area table, estimates
dispersion from the footprint mean and adds a bounded contribution to squared
roughness. This is a credible baseline when a stock raster material must consume
the result. Its table costs 24 bytes per source texel with eight-byte doubles,
or 24 MiB for a 256 × 4096 chart, excluding the source image.

In [Osage's row filter](../crates/osage-procedural/web/stem-surface.mjs)
the length is available just before normalisation. The roughness output currently
uses an independent mean. Try writing a corrected scalar into that same map
after each footprint closes. Compare the inexpensive length estimate against
an offline control that first normalises each decoded source vector. A uniform
tilted normal must give zero added roughness despite quantisation. Test the
[actual stem and branch scales](../assets/procedural/trees/web/tree.mjs)
of 1.12 and 0.81 separately. Preserve the mip-zero path and the existing colour
and direction bytes. The correction covers only the reduction to the selected
base. Later hardware mip filtering can still lose variance. Test that second
loss separately before considering a custom mip chain. Never compensate the
same footprint twice.

**Proposed test.** Repeat the [five-tree comparison](../design/11-roadmap-review.md#planning-bark-resolution-for-a-mixed-depth-cell-d-1269)
at 1, 2, 4 and 8 MiB with seeds 1253, 42 and 17. Freeze
[resource choices](../knowledge/algorithms/detail-budget.md), geometry, wound,
camera and lights across variants. The earlier static test improved wood error
in 11 of 12 pairs, but seed 17 regressed at 8 MiB. Keep that case. Add a flat
patch, tilted patch, alternating slopes and polished ridges under a narrow
moving highlight. Compare current reduction, a Godot-style control and the
streaming candidate. Label a reimplementation as a proxy. Use full-resolution
shading integrated over 4 × 4 subpixels, doubling to 8 × 8 on a subset to
check convergence. Keep the source level fixed during integration.

* Score wood separately from foliage. Track linear highlight energy, peak
  and width, plus RMS of frame differences minus reference frame differences
  during eight 1/8-pixel steps on both axes, following the
  [existing motion oracle](../knowledge/oracles/render-modules.md). Report
  each seed, angle and level, including regressions.
* Seek at least 15% lower median temporal error on the moving highlights,
  under 3% energy drift from the integrated reference, unchanged flat patches
  and no increase in mean wood error across the original views. Report absolute
  errors for nearly dark regions. Require identical masks, texture storage
  requests and draw counts. Keep median cold generation overhead below 10%
  across ten alternating pairs and report peak resident memory. The
  [previous reduction already cost CPU time](../design/11-roadmap-review.md#filtering-the-dated-bark-of-five-distant-trees-d-1268).
  If the gain occurs only on polished fixtures, keep the bark default.

The [existing area and export tests](../knowledge/algorithms/bark-mip.md#oracle)
and [budget checks](../knowledge/algorithms/bark-budget.md#oracle) are the
regression controls. Preserve their current mode. Run the new variant under
an explicit option and verify its roughness maps after both GLB round trips.

## 2. Light under cover and in the open

**Partition leakage.** Bloodshot's [Metal probe grid](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/shaders/pathtrace_probes.metal.inc#L1-L41)
stores six directional RGB values and two moments of visibility distance per
direction. It weights eight neighbours by position, orientation and a penalty
when the receiver lies farther than the expected blocker. Its
[bake](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/shaders/pathtrace_probes.metal.inc#L57-L141) uses the previous
iteration for another diffuse return. The [partition test](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/tests/gpu_pathtrace_lighting_tests.blood#L251-L263)
checks blocked red light against 10% of open red light and repeats the open
render. The open and blocked cases use different iteration counts. Hold this
variable fixed in Osage. [DDGI](https://research.nvidia.com/publication/2019-05_dynamic-diffuse-global-illumination-ray-traced-irradiance-fields)
is a broader reference for visibility-aware interpolation.

The Metal record alone is eight float4s, 128 bytes per probe. Osage's
[WebGL field](../knowledge/algorithms/sky-volume.md) costs 4 or 12 bytes per
probe and transfers visibility for a live hemisphere with a simplified ground
return. Its 12-byte variant needs three filtered reads. A filter that reweights
each neighbour independently loses that hardware interpolation advantage.
The existing bake records blocked directions, so estimating distances also
requires new work during generation.

**Proposed test.** First compare on CPU against the [existing half-cell offset](../design/11-roadmap-review.md#directional-sky-under-cover),
which already brought RMS down to 0.05860 and 0.03847 for the two wall positions.
Use the same 16,384-direction reference and add thin walls, corners, doorways,
outside-grid positions and a traversing receiver. Compare the current offset,
a distance-aware variant and a denser current grid at equal total storage.
Require 25% lower wall RMS in both positions, at most 0.002 absolute RMS
regression at probe centres, and no increase in the largest erroneous step
along the walk. Report bake time, bytes and lookup count. Only then try a
shader. Keep direct shadowing separate and preserve the worker's cancellation,
frame-boundary admission and fade. A visibility fix establishes no evidence
of coloured multi-bounce illumination.

**Daylight calibration.** Bloodshot [partitions RGBE samples before half-float upload](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/scene/daylight.blood#L98-L167)
using sky contrast and a cone around the peak. It estimates a finite disk,
subtracts the selected sky contribution and [meters a horizontal grey card](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/scene/daylight.blood#L38-L55).
Osage's [native panorama](../knowledge/techniques/panorama.md) already separates
the sun, restores surrounding sky within the lighting disc, limits glare and
calibrates clear and overcast photographs differently. Keep those controls.
Extend the [native tests](../crates/osage-render/src/panorama.rs) with a
[seam-straddling, high-radiance sun](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/scene/daylight.blood#L169-L198),
a zenith case, a uniform dome and two comparable bright patches. On synthetic
single suns seek under 1% beam-plus-sky irradiance error before artistic caps
and under one source texel of angular drift on rotation. Record the effects
of deliberate glare limiting separately. A multi-source sky tests when to
decline a single-sun fit.

## 3. What to borrow from the path tracer

Bloodshot's [Metal transport](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/ARCHITECTURE.md#L315-L347) combines
hardware traversal with sampled direct and indirect paths.
[Visible-normal sampling and a directional albedo table](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/shaders/pathtrace_ggx.metal.inc#L16-L62)
support anisotropic GGX. The [coat shader](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/shaders/pathtrace_openpbr.metal.inc#L1-L56)
uses relative indices of refraction, absorption and film interference.
Treat these as implementation choices. Conformance to the full
[OpenPBR model](https://github.com/AcademySoftwareFoundation/OpenPBR) was
not established. [Thin-sheet transmission](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/shaders/pathtrace_surface_lobes.metal.inc#L310-L347)
also changes the transmitted colour. Compare a neutral and a tinted sheet to
[Osage's forward leaf model](../knowledge/algorithms/leaf-light.md) at fixed
front reflectance before considering a colour change. The native leaf extension
currently targets T1–T3. T4 keeps a standard material.

The [direct-light sampler](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/shaders/pathtrace_restir.metal.inc#L512-L558)
re-evaluates frozen neighbouring proposals at the current receiver, rejecting
incompatible depths and normals. Its [rough-metal test](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/tests/gpu_pathtrace_lighting_tests.blood#L72-L85)
compares one sample per pixel with and without reuse to 512 samples, scoring
red-channel RMSE and summed energy. Equal shadow opportunities do not imply
equal GPU time. [Temporal recovery](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/shaders/pathtrace_svgf.metal.inc#L1-L74)
distinguishes motion of the surface and reflected image, using up to
[twelve earlier raw exposures](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/ffi/history3d.blood#L1-L31).
[Changes to the light or material](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/temporal_packet.h#L13-L41)
invalidate history. Even one hypothetical RGBA16F plane per earlier exposure
would cost 337.5 MiB at 2560 × 1440 across twelve exposures, before guides.
This arithmetic illustrates scale, without estimating Bloodshot's actual peak.

Osage already has [T4 Solari, ReSTIR and a reference path tracer](../crates/osage-render/src/raytracing.rs),
plus a [demodulated temporal and spatial filter](../knowledge/techniques/traced-light-denoising.md).
[A previous fixed-floor comparison](10-incoming-light.md#the-traced-block-under-a-dome-d-138-2026-11-19)
reported a 9% lift from filtering in that setup. Recheck this first.
The most economical trial is to reject stale history on a light cut.
Separate specular motion would require evidence that the renderer exposes
the required secondary-hit guides or can produce them affordably.

**Proposed test.** Freeze scene and camera writes while accumulating
`OSAGE_PATHTRACE=1`. Verify convergence by doubling samples until patch means
change by less than 1%. Compare realtime output with [filtering off](../crates/osage-render/src/denoise.rs)
(`OSAGE_DENOISE=0`) and on. Vary `OSAGE_SOLARI` separately. Measure linear
RGB error and filter-induced mean drift on a diffuse floor and rough metal.
Then move a reflected light, uncover a stripe and switch the lamp abruptly.
Use converged stills at those poses. Target under 2% mean drift on lit uniform
patches and halve the number of frames with residuals above 5% of the light
step, without raising stationary RMS noise. Include the cost of rejected history.

## 4. Independent evidence and hardware limits

1. **Check interchange.** Begin with one opaque portable [Osage GLB](trees-glb.md)
   and a calibration plane. Bloodshot's [reader](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L1-L6)
   uses dense triangles, embedded images and the first UV set. It
   [rejects MASK and BLEND](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L207-L209).
   Verify scale, camera axes, linear vertex tint, green roughness, zero
   metallic factor and the [normal Y conversion](../crates/osage-procedural/web/tree-export.mjs).
   Confirm the actual import before comparing. For coated materials, test a
   packed texture with unequal red and green channels. The [importer](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/geometry/io/gltf3d.blood#L295-L309)
   flags a green versus red channel mismatch for clearcoat roughness. A
   grayscale swatch would hide it. Hold lighting, camera, exposure and colour
   transform fixed.
2. **Record the backend.** On Linux [automatic tracing](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/docs/setup.md#L109-L113)
   can fall back to CPU. [Nonzero specular AA activates MatExt](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/linux/trace/gpu/packet.c#L69-L99),
   which disqualifies this wgpu path. Forced wgpu rejects it. A speed
   comparison across that switch would confound two renderers. Keep the
   reference process optional and outside client dependencies.
3. **Separate reference from diagnostics.** For a converged linear still,
   disable [adaptive stopping, temporal filtering, denoising and outlier suppression](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/scene/scene3d.blood#L145-L194).
   Record samples, bounce count and sample key. Capture a second diagnostic
   exposure with a spatial pass. At zero passes both [Linux](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/linux/trace/aov.c#L176-L181)
   and [Metal](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/mac/pathtrace_aov_mac.m#L90-L95) drop diffuse and specular
   outputs. Verify every expected channel exists. The [AOV sheet](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/measure/measure_aov_cli.blood#L188-L200)
   groups albedo, normal, roughness, depth, ID, diffuse and specular.
   [Albedo skew](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/verify/measure/measure_aov.blood#L319-L332) and
   [two-light differences](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/verify/measure/measure_profile.blood#L101-L113)
   can flag baked light on uniform patches. Wounds and natural gradients
   confound the former. [SSIM and colour differences](https://github.com/anomalyco/bloodshot/blob/e5b9d61e4e292b0836d9dd7c7ee7d43bea5b7290/src/host/measure/measure_metrics.blood#L1-L32)
   operate on RGB8. Score radiance before display mapping separately.
4. **Prove playability independently.** Use [WebGL checks](../knowledge/oracles/render-modules.md)
   for correctness and [mixed resource accounting](../tools/asset-studio/trees/measure-detail.mjs)
   for nominal storage. Native [tier budgets](../crates/osage-render/src/lib.rs)
   are 33.3 ms at 720p for T1, 16.7 ms at 1080p for T2, 16.7 ms at 1440p for
   T3 and 33.3 ms at 1440p for T4. Start with load-time filtering on modest
   hardware, test extra visibility reads separately on stronger hardware and
   reserve the traced comparison for devices reporting active ray support.
   Use [paired native runs](../knowledge/oracles/render-bench.md) only for
   changes exercised there. For browser changes repeat the same scripted
   camera on actual integrated and discrete GPUs. Report first usable
   frame, shader compilation, uploads, peak memory, p50/p95/p99 intervals,
   misses and input-to-present latency over five alternating pairs.
   Compare fixed quality first, then [adaptive pacing](../knowledge/techniques/frame-pacing.md)
   where available. Require unchanged simulation and matched camera paths.
   Keep the cheaper path when the gain fails to reproduce under the tier budget.
