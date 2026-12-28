<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 20 — Recent open rendering software worth testing

26 December 2026. Selection criteria are a visible gain while walking
outdoors, a reproducible public implementation and a plausible route to
the [same scene on two PCs](../design/11-roadmap-review.md#current-priority-on-21-december-2026).
The project links identify the reviewed releases or revisions. These are comparison candidates. None is a new dependency.

## First comparison — light under cover

1. **Three.js [r187](https://github.com/mrdoob/three.js/releases/tag/r187)**
   ([MIT](https://github.com/mrdoob/three.js/blob/r187/LICENSE)), already
   installed. [LightProbeGridWebGL](https://threejs.org/docs/pages/LightProbeGridWebGL.html)
   stores order-two spherical harmonics for diffuse colour in a 3D atlas.
   The [r187 writer](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/lighting/LightProbeGridWebGL.js)
   uses 32-bit floats. The [reader](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lightprobes_pars_fragment.glsl.js)
   offsets along the normal by half a cell and makes seven filtered reads.
   An 8 × 4 × 8 grid needs 1,536 cube faces per capture pass and
   8 × 4 × 7 × (8 + 2) × 16 = 35,840 bytes for the final atlas.
   The [half-float fallback](https://github.com/mrdoob/three.js/commit/a1863b46d0afb1e8457dd450337c53815d040cb0)
   is absent locally. Use its SH evaluator to check the narrower
   [Osage sky field](../knowledge/algorithms/sky-volume.md) on identical
   directions. A separate capture is required for coloured interreflection.
2. **[Solstice](https://github.com/SamG-Coder/solstice)** (MIT, Rust and
   WebGPU). Its outdoor [demonstration](https://github.com/SamG-Coder/solstice/commit/179fc5fe902fe0e0c03e6c716613f6b8c12e54c7)
   and [surface rejection change](https://github.com/SamG-Coder/solstice/commit/2d51954a88adcbb3b4efc5eff46f4ba24bc917f0)
   make it a useful second reference. Screen probes can reject a sample
   across a depth or normal discontinuity. An air probe has no surface
   normal. In Osage, first move a receiver past a thin opaque wall and
   measure light crossing the wall. Compare a visibility check along
   each interpolation segment with ordinary trilinear filtering. Track
   missing samples, cost and bright seams. Keep the screen technique
   as a separate option for a future depth-aware resolve.

### First result on the installed grid

The [reproduction and measurements](../design/11-roadmap-review.md#captured-cubemaps-compared-with-transferred-visibility)
use a black roof under a white sky. On a hundred probes, Osage's
three-block field uses 1,200 bytes. The Three r187 grid uses
15,680 bytes. At 256 directions per probe Osage reached .00764
RMS error, compared with .00694 for the Three grid at 16 × 16
per face. At 64 directions the error rose to .02783. These
are diffuse readbacks at probe centres. Local sources, speed and
gameplay across tiers need their own tests. The four-tree field
also exposed darkening when nearby probes lie inside wood.
Normal offsets reduce that error but depend on the receiver.

### Can a cluster hierarchy speed up the sky field?

The [Solstice CPU partitioner](https://github.com/SamG-Coder/solstice/blob/7f12a9e7e22088c67099092ba39b46b3bca509d1/crates/solstice-builder/src/partition.rs)
and [cluster culling shader](https://github.com/SamG-Coder/solstice/blob/7f12a9e7e22088c67099092ba39b46b3bca509d1/crates/solstice-render/shaders/vg/cull.wgsl#L280-L303)
suggest rejecting a whole group before testing its triangles.
For unstructured rays [TinyBVH](https://github.com/jbikker/tinybvh/blob/58439efd892f6738f7ffc4e7fcf3cd50ecb9a3b2/README.md#L91-L106)
offers a dedicated occlusion query. We tested the two ideas with
local JavaScript prototypes, including construction time. The
[four-tree comparison](../design/11-roadmap-review.md#sharing-a-projection-across-heights)
found a cheaper option for this regular grid. Parallel rays let
the renderer reuse projected edges across all eight heights.
Keep the hierarchy candidates for irregular receivers or geometry
that can amortise an index over multiple bakes. No upstream
renderer or library was timed in this comparison.

## Next comparisons in order of visible impact

### WebGL2 contact at the base of a trunk

Use [N8AO 2.1.2](https://github.com/N8python/n8ao/commit/15fd53815c1655b004606e0ef96ba9f2681472c5)
(CC0-1.0) as a screen-space comparison candidate. The
[Performance preset](https://github.com/N8python/n8ao/blob/15fd53815c1655b004606e0ef96ba9f2681472c5/README.md#L164-L191)
uses eight occlusion samples and four filter samples per iteration.
Half resolution is a separate switch. Check the
[floating-point render targets](https://github.com/N8python/n8ao/blob/15fd53815c1655b004606e0ef96ba9f2681472c5/src/N8AOPass.js#L303-L322)
on the actual device first. The [package](https://github.com/N8python/n8ao/blob/15fd53815c1655b004606e0ef96ba9f2681472c5/package.json#L24-L27)
also expects postprocessing. Neither package is installed here.

Start with the same high and low suns, one-cell wood offset and
settled sky field. Compare no contact term, 640 × 360 and
1280 × 720 occlusion at 1280 × 720 output. Lock exposure and the
short world-space radius. Disable [accumulation](https://github.com/N8python/n8ao/blob/15fd53815c1655b004606e0ef96ba9f2681472c5/README.md#L246-L251)
because the object motion is unknown to the filter. Vary the
[depth atlas](https://github.com/N8python/n8ao/commit/c82921812bc010f1641c263ec181251bc88b0c32)
independently. Measure contrast between the footprint and adjacent
paving, halos against the sky, near-black pixels under the crown
and temporal variation on matching surfaces over the 48 cm path.
Reject a gain from darkening the entire canopy. Count the whole
frame including depth preparation and reconstruction against the
T2 budget. This is a proposed comparison with no local timing yet.

### Results with installed renderers on 26 December

The [Three r187 screen-space control](../design/11-roadmap-review.md#screen-space-control)
showed little additional ambient occlusion below the right tree at a
0.6 m radius. The [independent four-tree comparison](../design/11-roadmap-review.md#fine-floor-visibility-under-four-trees)
found that the one-metre sky estimate was already too dark there.
Resolve low geometry on a finer floor first. Adding a second contact
factor to the same static tree risks compounding that error. Use a
moving blocker absent from the static field to study the remaining
benefit of a screen-space pass. N8AO itself remains unmeasured.

For direct sunlight, [Bevy's contact setting](../design/11-roadmap-review.md#solar-contacts-on-the-native-renderer)
also darkened pixels beyond the reach of the configured ray in
software tests at two resolutions. Keep the per-light opt-in while
testing motion, depth agreement and cost on target hardware.

### Solar self-shadowing on shallow ground

The [Bevy 0.20.1 depth march](https://github.com/bevyengine/bevy/blob/a0577b5c6a7b208719dd761c5c6a7a539e472a97/crates/bevy_pbr/src/ssr/raymarch.wesl#L260-L318)
already checks point and bilinear depths. A ray has to pass the
farther of the two, including a relative bias of .000002. The
nearer depth limits penetration. The [solar shading function](https://github.com/bevyengine/bevy/blob/a0577b5c6a7b208719dd761c5c6a7a539e472a97/crates/bevy_pbr/src/render/pbr_functions.wesl#L289-L322)
gives full occlusion to accepted hits in the first half of the
thickness window. Reducing the upper bound still admits shallow
hits. Two open renderers suggest independent controls.

* [null3d 0.3.5](https://github.com/null3d-engine/null3d/blob/de29dda02f45448aad7fc70b328534ec2f5852c5/Cargo.toml#L6-L8)
  (MIT or Apache-2.0) estimates the receiver's depth gradient
  from the closest depth on each axis. Its [sun visibility pass](https://github.com/null3d-engine/null3d/blob/de29dda02f45448aad7fc70b328534ec2f5852c5/crates/null3d-shaders/wgsl/ao.wgsl#L340-L434)
  uses this gradient to shift a sampled depth from the texel's
  position to the point on the ray. Its minimum gap also scales
  with view depth. Separate the slope correction from that bias.
  At 5 m a .004 relative threshold consumes a 2 cm window.
* [Anima 0.1.0](https://github.com/saffronjam/saffron-anima/blob/30ee11957cdcdc6b409bd0adca4559b11a7ee6d5/engine/Cargo.toml#L6-L10)
  (MIT) [moves the origin](https://github.com/saffronjam/saffron-anima/blob/30ee11957cdcdc6b409bd0adca4559b11a7ee6d5/engine/assets/shaders/contact.slang#L56-L94)
  2 cm along the normal and requires over 1 cm of depth separation.
  Check for a new shadow under the box raised 25 mm in D-1242.

These are source comparisons. Neither renderer was installed or
timed. The low first-step fractions among distant errors in D-1242
suggest testing the start of the ray independently before changing
depth reconstruction or moving the receiver. An [isolated test of
that first sample](../design/11-roadmap-review.md#first-sample-along-the-solar-ray)
kept at least 490 of 493 plausible contacts in the larger phase
10 view. Repeat with the slope and gap controls to investigate
the remaining errors near occluders.

The [finite segment comparison](../design/11-roadmap-review.md#finite-solar-contacts-on-forward-ground)
subsequently tested each candidate at its own pixel centre in view
space. The four ground views had 70 changed clear rays, down from
1,095 with the first-sample control. A small view retained 55 of 63
strong plausible contacts. Use this as a second control when
comparing gradients at shallow angles. Keep the receiver opt-in.

### Keeping a lit crown legible through movement

The separate foliage prototype exposes two different problems.
In a 720p backlit fir at 6 m, the share of nearly black pixels
fell from 98% to 38% at fixed geometry. In a lateral move past
`tree_small_02` at 30 m under a high sun, the mean change in
luminance at fixed screen positions rose from .0660 to .0756.
The second comparison also changed the geometry. It includes
real movement of the silhouette and a change of brightness.
The 16-sample control (.0313) uses the same proposed leaf
lighting, so it only tests sampling. All three are software
measurements without temporal filtering.

First isolate the material on the full mesh and retain the current
distance thresholds. Test the front and back with tangents both
with and without a normal map, including a texture budget change.
The [upstream Bevy fix](https://github.com/bevyengine/bevy/pull/26770)
explains why a flat normal map can mask a back-face error in
0.20.1. Check the normal prepass too. Before enabling temporal
filtering, verify that the previous position of a shrinking leaf
uses the previous frame's deformation. Otherwise the velocity
field itself misses part of the movement.

1. **[Wicked Engine 0.72.156](https://github.com/turanszkij/WickedEngine/releases/tag/v0.72.156)**
   ([MIT](https://github.com/turanszkij/WickedEngine/blob/v0.72.156/LICENSE.txt)).
   Its [temporal pass](https://github.com/turanszkij/WickedEngine/blob/v0.72.156/WickedEngine/shaders/temporalaaCS.hlsl#L49-L107)
   selects motion at the closest of nine depths in a 3 × 3 tile.
   It rejects history when both UV motion and the difference
   between current and reprojected linear depth exceed thresholds.
   [Bevy 0.20.1](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_anti_alias/src/taa/taa.wesl#L89-L185)
   checks the centre and four diagonals two pixels away. Test the
   two footprints with identical history filtering first, then
   vary rejection alone. Count how often the motion gate opens
   at walking speed. A direct implementation examines four more
   depth values per pixel. A separate 32-bit depth history costs
   3.52 MiB at 1280 × 720 before any reuse. Measure trails at
   reversal and error against the same supersampled moving view
   on the outline, inside the crown and on newly visible sky.
2. **[Open Engine](https://github.com/Game-Crafters-Guild/OpenEngine/releases/tag/v2026.12.0-alpha.1)**
   ([MIT](https://github.com/Game-Crafters-Guild/OpenEngine/blob/main/LICENSE)).
   The December alpha dates the project. Its [current impostor
   documentation](https://openengine.dev/docs/rendering/impostors/)
   describes filtered mean normals, a response to their spread
   and optional transmission. Check feature availability separately
   for that tag and for the web renderer. The native [Osage
   hologram](../crates/osage-hologram/src/hologram.wesl) normalises
   a coverage-weighted sum of four directional samples. Its
   length divided by coverage also responds to disagreement
   between views. It cannot by itself distinguish that from a
   distribution of leaf orientations within one texel. Compare
   both effects with a flat sheet and a fan of leaves at equal
   coverage. Rotate the sun at fixed camera, then orbit under
   fixed light. Track brightness and sky coverage across the
   mesh transition, the extra atlas bytes and reads. Preserve
   the unlit and single-sample controls.
3. **[Filament 1.82.0](https://github.com/google/filament/releases/tag/v1.82.0)**
   ([Apache-2.0](https://github.com/google/filament/blob/v1.82.0/LICENSE)).
   Its [diffuse lobes](https://github.com/google/filament/blob/v1.82.0/shaders/src/surface_shading_model_standard.fs#L155-L168)
   and [opposite-side irradiance](https://github.com/google/filament/blob/v1.82.0/shaders/src/surface_light_indirect.fs#L417-L423)
   use a transmission fraction. The leaf prototype takes a
   transmitted-to-reflected ratio. For a neutral diffuse control
   with equal lobe shapes and no clipping, match total diffuse
   energy first and convert ratio `t` to fraction `t / (1 + t)`.
   Leaf ratios of .75 and .5 then correspond to 3/7 and 1/3.
   The [punctual light path](https://github.com/google/filament/blob/v1.82.0/shaders/src/surface_light_punctual.fs#L180-L229)
   gates its shadow lookup on a positive front cosine. Compare
   a single lamp on either side, with and without an opaque
   blocker between lamp and leaf. Turn off sky and sun. Require
   the blocked lamp's contribution to disappear on both faces.
   Count additional lighting evaluations and shadow samples per
   affected lamp before extending the sunlight path.

These are source and documentation comparisons. No external
renderer was installed or timed for these three studies.

### Wider renderer comparisons

| Project and evidence | Experiment using existing Osage content | Conditions for adoption |
|---|---|---|
| [luma.gl GTAO](https://luma.gl/docs/packages/engine/effects/passes/gtao), [timing and stability study](https://github.com/visgl/luma.gl/commit/d5c424fc2c636d50c015b4736aaa146c614f4031), [MIT](https://github.com/visgl/luma.gl/blob/master/LICENSE) | In [ambient occlusion](../crates/osage-render/src/ambient_occlusion.rs) compare roots, heels and a thin curb at half resolution. Apply occlusion only to ambient irradiance. | The documented WebGPU pass has five intermediate targets. Count bandwidth, ghosting and missed narrow edges. Hold direct-only pixels unchanged. Reject double darkening under existing sky occlusion. |
| [bevy_grass 0.20.6](https://github.com/GEMI/bevy-grass) (MIT, pre-release) | Compare blade transmission and normals at grazing angles against [carpet](../crates/osage-props/src/carpet.rs). Turn toward the sun during wind and track coverage and motion through the transition to distant ground. | Compute blades and motion vectors are relevant to Bevy 0.20 and WebGPU. Keep a WebGL2 path, where these compute shaders cannot run. |
| [pmndrs/upscaler v0.6.2](https://github.com/pmndrs/upscaler/releases/tag/v0.6.2), [MIT](https://github.com/pmndrs/upscaler/blob/main/LICENSE) | At the same 85% linear scale compare the current [resolution](../crates/osage-render/src/resolution.rs) filter, spatial reconstruction and temporal reconstruction. Measure visible detail and trailing branches at a pan reversal. | The [Three integration](https://github.com/pmndrs/upscaler/blob/main/docs/getting-started.md) targets WebGPU. Check jitter, disocclusion and motion vectors before comparing moving output. Include the cost of the history and its reset. |
| [bevy_atmos 0.2.0](https://github.com/Nilbong/bevy_atmos/commit/5719b1309f2f3bcd008f999f564983fbe8395c74), [MIT or Apache-2.0](https://github.com/Nilbong/bevy_atmos/blob/main/Cargo.toml) | Drive [sky](../crates/osage-render/src/sky.rs), diffuse light and reflections from a shared cloud field. Follow the shadow of a cloud across a clearing, then turn quickly. | The crate targets Bevy 0.19.1. The [author reports](https://nilbong.github.io/bevy_atmos/) smearing at the screen edge during rapid turns with quarter-rate cloud updates. Measure lag and luminance changes independently. |

Use the same geometry, camera and sunlight for each pair. Lock exposure
first. Record stills, movement, memory, p95 frame time and input delay
before choosing a quality level. Software readbacks can establish image
differences only. The native tier budget requires a hardware run.

## Native integration check

The installed Bevy 0.20.1 [volume reader](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/light_probe/irradiance_volume.wesl)
expects six axial colours. Store the positive directions first in
Y and the negative directions half an atlas height later. Select X,
Y and Z by depth thirds. Three filtered samples are weighted by
the squared normal components. At RGBA16F that costs 48 bytes per
probe. The [component](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_light/src/probe.rs)
defaults to zero intensity.

The [lighting path](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/pbr_functions.wesl)
marks diffuse indirect as supplied when the volume variant runs.
It still adds ambient on ordinary unlightmapped surfaces. A positive
local term alone therefore cannot darken the existing T2 ambient.
Test a whole-view replacement with explicit lighting outside the
occupied part of the grid. Check lightmapped surfaces, a moving
receiver and a camera looking out of the volume. The [platform
guard](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/light_probe/irradiance_volume.rs)
also explains why the native reader cannot directly serve the
WebGL test. These are source observations. No native probe variant
was enabled in this study.
