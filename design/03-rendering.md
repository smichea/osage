# 03 — Rendering programme: towards the GTA 6 bar, together

Date: 2026-11-10 · Status: **under way** (state in §4, updated 2026-11-14) · Bar and gap analysis: [research/04](../research/04-rendering-vs-rage.md)

osage aims at rendering in the class of RAGE / GTA 6 and at scaling down to old hardware. No single team gets there in one go: this programme organises the work so that many people and AI agents can advance it **in parallel, measurably, without stepping on each other**. The kart world is its testbed.

## 1. Principles

1. **One technique, one plugin.** Every rendering technique (sky, sun shadows, ambient occlusion, GI, reflections, vegetation…) is a Bevy plugin in `osage-render`, independent of the others, configured per **tier**. A contributor improves or adds one without touching the rest.
2. **Tiers, not one quality.** The same world renders at every tier ([research/00 §fidelity tiers](../research/00-synthesis.md#fidelity-tiers--same-world-same-source-content)): T1 minimal (old integrated GPUs, WebGL2) · T2 standard (current integrated GPUs, WebGPU) · T3 high (discrete GPUs, no ray tracing) · T4 ultra (ray tracing hardware). A technique states which tiers it serves and what it costs; lower tiers never depend on higher ones.
3. **An oracle decides "done".** Every task names the machine-checkable proof that it is finished (§3): a frame-time budget held on reference hardware, a reference image matched, a determinism hash, a conformance test. Decompilation communities finish whole games with thousands of contributors and AI agents this way — small tasks, an objective check, public progress ([research/07](../research/07-zelda-reverse-engineering.md)). A rendering change comes with the **bench** before and after; a regression beyond a tier's budget blocks it.
4. **Upstream first.** What belongs in Bevy goes to Bevy (MIT/Apache): osage carries open-world specifics (tiers, streaming, HLOD, vegetation at scale, the bench) and contributes general techniques upstream.
5. **Clean content.** Only content with a known free licence enters the repository or the asset manifest (§5).
6. **[Play before full detail](19-progressive-entry.md).** Provide a usable base. Choose compatible detail before transfer, account for overlap during replacement and keep the previous coverage until the next representation is drawable. Measure controls and frame pacing while content arrives.

## 2. Architecture

| Piece | Path | Licence |
|---|---|---|
| Render plugins and tiers | `crates/osage-render` | AGPL-3.0-or-later WITH osage-exceptions (ADR-0001 §5) |
| Testbed: the native kart client — online play and the bench | `worlds/kart/native` | MIT OR Apache-2.0 (D-031) |
| Kart physics, circuit, rules (shared with the server) | `worlds/kart/physics`, `worlds/kart/world` | MIT OR Apache-2.0 |
| Light tier: the browser kart client | `worlds/kart/client` | MIT OR Apache-2.0 |

`osage-render` gives the app an `OsageRenderPlugin` with a `Tier`; every technique plugin reads the tier and configures the camera marked `OsageCamera` and the sun marked `Sun`. A technique plugin is a module with its settings per tier, its documentation and a bench scene showing it.

## 3. Oracles: how "done" is decided

| Oracle | Proves | State |
|---|---|---|
| **The bench** (below) | a technique's cost stays within its tiers' budgets on reference hardware | `kart-native --bench` |
| **Reference images** | a change did not alter what is drawn, or altered it as intended | screenshots at fixed frames from the bench; automatic comparison in CI (software Vulkan) to come |
| **Determinism hashes** | the same inputs give the same bits on every platform | kart physics: native and WebAssembly checked against `golden.txt` in CI |
| **Conformance tests** | a client or a world module speaks the protocol and follows the rules | end-to-end and world tests in CI |

**The bench.** `kart-native --bench` is a timedemo. It runs without a server: the world's autopilot drives six karts round the circuit with the world's own physics, **one step per frame**, so every run draws the same frames whatever the machine; frames are drawn as fast as the machine can and their times recorded. It writes to `bench/out/<tier>-<time>/`:

- `report.json`: tier, commit, GPU, driver and CPU, resolution, frame times (mean, p50, p95, p99, worst; the worst warm-up frame apart, since first-use stutter is a defect too), share of frames over the tier's budget;
- `shot-NNNNN.png`: screenshots at fixed frames, to compare across changes and machines.

How to run it, and the results of the reference machines: [`bench/README.md`](../bench/README.md).

**Reference hardware** (others welcome: add yours to `bench/README.md`):

| Machine | Tier | Role |
|---|---|---|
| Laptop, Intel Iris Xe (Raptor Lake-P) | T2 | the "modest hardware" reference |
| Google Cloud g2-standard-4, NVIDIA L4 (D-042) | T3–T4 | the high-end reference, made for each run |
| CI, software Vulkan (lavapipe) | — | correctness screenshots only, no timings |

**Budgets** (frame time at the bench's resolution; first proposal, to be refined with measurements):

| Tier | Resolution | Budget |
|---|---|---|
| T1 | 720p | 33.3 ms |
| T2 | 1080p (upscaled allowed) | 16.7 ms |
| T3 | 1440p | 16.7 ms |
| T4 | 1440p | 33.3 ms |

First results (2026-11-10, Iris Xe, [bench/README](../bench/README.md#results)): T1 within budget; T2 at its budget on average, with a good third of the frames over. To get there, T2 gave up ambient occlusion, temporal anti-aliasing and sky lighting, each measured with `--without`, and draws 85 % of its output size (R11).

## 4. Workstreams

Each workstream has a scope, a state, its next milestones and its oracle. Milestones are cut into issues small enough for one contributor or agent to finish and for a machine to check (label `render:<workstream>`); a workstream's progress is its accepted milestones over its listed ones, and is public.

| # | Workstream | State (2026-11) | Next milestones | Accepted when |
|---|---|---|---|---|
| R1 | **Sky and sun**: physical atmosphere, sun, time of day | `osage_render::sky`: physical atmosphere (T2+), flat sky and fog (T1); `osage_render::panorama`: a world's unclipped HDR photograph of the sky, the sun found in it and calibrated to 100 000 lux, its light from T3 with the sun taken out; the kart world has two, noon and a late afternoon with the sun 7° up, each turned and exposed for itself (`--sky`, 2026-11-11); `osage_render::sky_light`: a constant light below T3 | a time of day that moves; moving clouds (with R12) | bench screenshots at three times of day; no budget regression |
| R2 | **Cascades, contact shadows and soft shadows** | `osage_render::shadows` uses cascades per raster tier and PCSS from T3. [Forward ground](../knowledge/algorithms/solar-contact.md) can test a finite solar segment on raster T3 and T4. Both this and [native contacts](../knowledge/techniques/sun-shadows.md) are opt-in. | Address [remaining errors near blockers](11-roadmap-review.md#finite-solar-contacts-on-forward-ground) and check motion with TAA and material cost on hardware. | No visible acne or detached shadows within budget. |
| R3 | **Ambient occlusion** | [Native screen-space occlusion](../knowledge/techniques/ambient-occlusion.md) from raster T3. Optional [fine ground visibility](../knowledge/algorithms/sky-ground.md) for static level WebGL receivers. | Verify temporal stability and cost on integrated graphics. | Compare near and distant receivers against rays, and check frame pacing. |
| R4 | **Global illumination** | WebGL experiment with [directional sky visibility](../knowledge/algorithms/sky-volume.md) and a diffuse return from a level floor ([D-1236 and D-1237](11-roadmap-review.md#directional-sky-under-cover)). No native GI at T1–T3. At T4 `osage_render::raytracing`: Bevy Solari's direct and indirect light with ReSTIR on hardware with ray queries, each drawn mesh doubled for the rays, lamps marked as shining surfaces (`Emitter`), glows exposed as the raster shows them (D-093–D-095); 26.3 ms by day, 32.8 ms at night in the rain on the cloud L4 | probe GI (T2–T3: irradiance volumes or DDGI-like); T4 measured on a player's RTX card | indirect light visible under the bridge/barriers; budget per tier |
| R5 | **Reflections** | Bevy SSR; traced reflections at T4 (Solari: the floodlights in a wet road at night, D-094) | SSR T3; RT reflections T4; reflection probes | wet asphalt and kart paint shots |
| R6 | **Materials and textures** | 2k Poly Haven surfaces through `osage-content` (mipmaps in linear light, anisotropy): asphalt darkened along the racing line, grass as a grain under meadow colours varied in clumps and patches by a ground material (`osage_render::ground`), gravel traps, painted concrete kerbs and walls; farmland colours far out | road wear and tyre marks as decals; texture streaming and compression (KTX2); sampling the grain at two scales against repetition; splatting grass, earth and gravel by masks (parallax occlusion on the road and the gravel was tried on 2026-11-11 with Poly Haven's height maps: at the chase camera's grazing angle it smeared the aggregate rather than raising it, and was not kept) | shots; asset manifest checks |
| R7 | **Vegetation and terrain** | [Addressed geometry](../knowledge/algorithms/addressed-geometry.md) and [inverse modelling](../knowledge/algorithms/procedural-fit.md) tested on a separate [oak program](../knowledge/modules/procedural-oak.md). [Two-sided leaf lighting](../knowledge/algorithms/leaf-light.md) on selected T1–T3 materials, [tested on fixed meshes](11-roadmap-review.md#two-sided-leaf-light-at-fixed-geometry). Hills from noise (`osage-kart-land`); from T3, modelled pines, firs and broadleaf trees, bushes, ferns, flowers and rocks placed by `osage-kart-roadside` on `osage-props`, a carpet of grass tufts that follows the camera, lit as the ground; woods of tree cards (pictures of the models, rasterised at load) from 110 m off the track at T3 and from 35 m at T2; procedural trees at T1 | octahedral impostors (no visible crossing); grass fields in 3D; modelled trees near the track at T2 | 10 000+ plants within T2 budget |
| R8 | **Geometry and LOD** | `osage-props`: glTF models placed many times in batches, with levels of detail by vertex clustering for solid things and by thinning for foliage (T3 on the Iris Xe from about 125 to 81 ms with twice the trees); `osage-procedural`: blended solids (signed distance fields meshed by surface nets) for figures | error-driven simplification; meshlets (T3+); HLOD for static scenery | dense scenery shot within budget |
| R9 | **Vehicles, people and effects** | `osage-kart-model`: a racing kart to scale with a material per finish, rounded moulded bodywork, numbers, its driver sculpted as one body, its body tumbling through a trick and bouncing on landing (D-096); `osage-kart-crowd`: spectators seated and standing, marshals; tyre smoke a faint veil and dust, no sparks or flames on the photographed circuit | modelled karts and drivers; decals; tyre marks | shots; effects within budget |
| R10 | **Post-processing and anti-aliasing** | [Per-camera temporal history](../knowledge/techniques/post-processing.md) follows changes to target, size and viewport. `osage_render::post`: HDR and exposure (all), FXAA (T1–T2), bloom (T2+), TAA and motion blur (T3+); the world's `Look`: tonemapper (ACES for the kart world), saturation, exposure offset, and a lens from T3 (vignette, colour fringes) | Improve [crown and line stability together](11-roadmap-review.md#spatial-antialiasing-on-trees-and-thin-lines) before changing FXAA. Auto exposure and depth of field for replays | shots; budget |
| R11 | **Upscaling and denoising** | `osage_render::resolution`: the scene is drawn into a picture no taller than the tier allows and stretched to the window under a sharp interface; T2 draws 85 % of its output size; `osage_render::denoise`: the traced light averaged over the frames before (reprojected, variance-clipped) then filtered by an edge-avoiding à-trous wavelet, 2.3 ms on the L4 (D-095, D-097) | a sharper upscaler than bilinear; temporal upscaling (T3+), which would buy T4 back its margin; DLSS behind licence answer | quality vs native resolution at equal time |
| R12 | **Weather, water, volumetrics** | rain under an overcast photographed sky, wet roads that grip less and reflect, spray and haze (D-068, D-069); night under floodlights (D-085) | volumetric fog, clouds, rain, wet surfaces | shots; budget |
| R13 | **Performance and scalability** | the bench, on the laptop (T1, T2) and a cloud L4 (T3, T4, at most once an hour, D-042, D-043); it waits for the scenery to load and, without a window, keeps one frame in flight | GPU timings per pass; automatic tier detection; a universal shader while specialised ones compile (no first-use stutter: a level of detail first in range cost the L4 0.75 s mid-lap until osage-props drew every level once at the start) | every PR shows its bench |
| R14 | **Content pipeline and tools** | `assets/manifest.toml` and `tools/fetch-assets.py` (download, hash check; files a person must download are marked); content is optional at run time | glTF import of the CC0 kits; KTX2 textures; a CI check that nothing outside the manifest is used; debug views (wireframe, overdraw) | CI checks the manifest |

The research is clear that the hardest gap is **content and tools** (research/04 §C): R6–R9 and R14 are as important as the techniques.

## 5. Content

- Sources: content under **any open licence** (D-122) — public domain and CC0 first (Poly Haven, ambientCG, Kenney), and also attribution and share-alike licences, free-software licences and publishers' free-use licences that allow shipping in a game — and procedural generation. What each licence asks is done: its author credited, its licence kept, its files not offered apart from the game where it forbids that.
- Every downloaded file is listed in [`assets/manifest.toml`](../assets/manifest.toml) (URL, SHA-256, licence, author, what uses it). Large binaries stay out of git: `python3 tools/fetch-assets.py` downloads and checks them. The game runs without them, in procedural form. To come (R14): a CI check that nothing outside the manifest is used.
- Some publishers ask automated clients not to crawl their site (Kenney does): their files are marked `manual` in the manifest and downloaded by a person.
- Content generated by AI tools waits for the legal review of AI-generated works (follow-up 1 of the decision log).
- Never: assets or code taken from commercial games, including decompiled, recompiled or extracted ones — see the clean-sources rule in [CONTRIBUTING](../CONTRIBUTING.md#clean-sources) and [research/07](../research/07-zelda-reverse-engineering.md).

## 6. How to contribute a technique

1. Pick or open an issue in a workstream; for anything touching several workstreams or the tiers themselves, write a short design note in the PR (problem, approach, tiers served, expected cost).
2. Implement it as a plugin in `osage-render` (or a change to one), with settings per tier and a doc comment that says what it does and costs.
3. Run the bench on at least one reference machine before and after; paste both summaries and two screenshots in the PR.
4. AI agents follow the same path; their PRs are signed off by their responsible human (CONTRIBUTING).

## Shared material loading and character compatibility

D-847 corrects [odd texture reduction](../knowledge/algorithms/texture-mip-area.md)
in the shared R6 loader. On 2026-12-20 the previous reduction failed
a 3 × 1 mean and a 5 × 3 edge impulse. The new implementation passed
both, all 289 shapes from 1 × 1 through 17 × 17, and fractional area
comparisons. Direct comparison with the previous loader on every
pair of power-of-two dimensions from 1 through 256 across colour,
grain, data and normal textures yielded 324 identical complete byte
chains. The input allocation now holds each successive level. No GPU
time or process memory change is inferred from this CPU comparison.

D-848 adds [bounded skin palettes](../knowledge/algorithms/skin-draw-palettes.md)
for preparing large skeletons under a per-draw limit. D-849 preserves
the same interactions on all tiers. Draw compatibility and animation
cost have separate oracles. A successful partition alone says nothing
about frame pacing or input latency.

## Walking crowds on the web

D-963 and D-964 add [shared skin clips](../knowledge/algorithms/skin-clip.md)
to the TypeScript SDK. For repeated movement on one binding, the
client can evaluate each actor at the current phase without repeating
the hierarchy traversal. Retain the live evaluator for blends, physical
interaction and custom poses. Never derive contacts or input from a
reduced visual clip.

The [walking crowd control](../knowledge/oracles/walking-crowd.md)
compares both meshes of a manifest walk against the original animation.
For 10 mm and 2 mm tested tolerances the selected samples used 18.1%
and 34.5% fewer bytes than uniform interpolation. The original 160
interval grid failed one intermediate check. The 320 interval grid
passes those checks. This is specific to the measured motion and
binding. A second control times a software projection of 512 independently
phased skeletons while a player acts through the browser SDK.

D-965 adds [instanced skin surfaces](../knowledge/algorithms/skin-instances.md)
for opaque WebGL2 characters with a fixed identity binding. Keep a
separate live path for close interaction and unique motion. The renderer
shares clip samples across differently phased actors, including their
depth and distance passes. The software control compares it with a
separate skinned mesh per actor on the same triangles.

D-970 adds [distant animated impostors](../knowledge/algorithms/skin-impostors.md).
Only use these where the projection, illumination and heading set are
stable and one depth per actor is acceptable. The same role clock,
inputs, root positions and deadlines apply. Image error, animation frame
gaps and command delivery are separate acceptance checks. See the
[measured limits](../knowledge/oracles/walking-crowd.md) before choosing
a representation. Neither path selects hardware tiers automatically.

## Moving observers and local detail

D-971 and D-972 add a [perspective crowd](../knowledge/algorithms/skin-crowd.md)
for repeated walks. The client can select an actor for a full mesh.
The remaining people move between full surfaces, reduced surfaces and
azimuth-dependent images with front surface depth. Use the images for
small, distant characters. Frozen colour requires lighting symmetric
about the vertical. D-973 adds [live scene lighting](../knowledge/algorithms/skin-lighting.md)
for opaque standard materials. A stable identity carries the previous
choice between frames. Each root and cycle time comes from the same
source regardless of representation.

The [720p control](../knowledge/oracles/walking-crowd.md#moving-camera-20-december-2026)
runs a moving observer on the software adapter while a role receives
a private cue and acts. With all near geometry at full detail the
three measured p95 frame gaps exceeded 33.3 ms. Updating the optional
mesh count from completed draws brought the three gaps below that
proposal. Always using the reduced near meshes was faster and lost
more detail on the image samples. Account for startup, image error,
outlying intervals, lighting and the cost of the rest of the world
before choosing a budget. A renderer running on another device must
measure its own completed work.

In the [daylight check](../knowledge/oracles/walking-crowd.md#changing-daylight-20-december-2026)
on 512 walkers, D-973 reduced the mean error in colour change from
24.70 to 9.49 levels at equal sampling. Fitting the surface properties
into the 32 MiB texture budget raised silhouette disagreement from
6.59% to 6.91% against the previous larger cells. Two of three runs
per lighting method met the 33.3 ms frame-gap proposal. The last pair
missed it with almost no optional upgrades left. The scene had one
moving sun, a hemisphere light and no buildings or shadows.

### Reducing transparent area and drawing resolution

D-974 and D-975 optionally [trim each captured view](../knowledge/algorithms/skin-window.md).
At fixed mesh detail the 720p software draw p95 fell from 18.6 to
14.1 ms for T1. The original square and trimmed path differed on
0.33% of mask pixels. At matched subpixel alignment three pixels
changed across eight images. Against full geometry both paths were
near 7.3% disagreement. The capture still occupies the original space.

D-976 optionally [adapts drawing resolution](../knowledge/algorithms/crowd-resolution.md)
after the mesh budget runs out. The [six-CPU control](../knowledge/oracles/walking-crowd.md#trimming-and-resolution-20-december-2026)
kept p95 completion gaps below 33.3 ms in three runs. Most draws
used the 540p floor. Its mask disagreement reached 13.0% on average
after scaling to 720p. Use the fixed-size path when this loss is
unacceptable. The live test covers one browser participant and a
visual crowd in isolation. Real device pacing and the combined cost
of the scene remain open.

### Visibility and daylight in an opaque street

D-977 gives the browser crowd an optional [per-actor visibility test](../knowledge/algorithms/skin-visibility.md).
Keep the full pose list and supply guaranteed solid wall rectangles for
the current view only. In the [junction comparison](../knowledge/oracles/walking-crowd.md#street-visibility-20-december-2026),
the walls hid about 55% of the actors left after the frustum test.
All 128 views at fixed mesh quota matched the batch reference exactly.
Do not use these results to remove actors from simulation, perception,
other camera passes or network state.

D-978 adds [vertex daylight](../knowledge/algorithms/vertex-daylight.md)
for opaque, matte, untextured surfaces with explicit normals. It leaves
moving bodies alone. On this street the mean display-channel error
relative to standard shading was 0.924 against 3.189 for Lambert.
Both the accuracy and timing advantage depend on geometry and lights.

D-979 tests a fourth scale in the existing browser budget. In the
[six-CPU street trial](../knowledge/oracles/walking-crowd.md#street-daylight-20-december-2026)
with vertex daylight, the 540-line floor gave 34.6–36.4 ms p95 gaps.
Allowing 450 lines gave 29.0–33.1 ms. The latter sacrificed more
silhouette detail, spent most draws at minimum size and still reached
63.5 ms on one interval. The fixed default remains. This trial uses
illustrative geometry, one connected participant and a software
renderer. Physical device pacing, shadows and a complete city with
textured surfaces remain open.

### Showing the regional walking stream

D-980 adds an SDK [walking sampler](../knowledge/algorithms/walking-poses.md)
between the public replica and the renderer. At 1.2 m/s, two ticks
of delay at 30 Hz cost 8 cm of lag and removed the repeated samples
in the one-tick jitter control. In the [street trial](../knowledge/oracles/walking-crowd.md#regional-walkers-20-december-2026)
a single participant received 512 scripted walkers. Their positions
and phases followed the public stream through a server-only stop.
All eight runs preserved the private decision and met 33.3 ms p95
between completed draws on six logical CPUs with software rendering.
Most draws used 450 lines. This leaves real device performance,
independent behaviour and sustained wide-area jitter untested.

D-981 lets clients [prepare the empty crowd](../knowledge/algorithms/crowd-preload.md)
before joining. The first populated image matched the cold image
in the fixed-view comparisons. In paced sessions the first populated
draw took 92–133 ms after preparation against 206–242 ms cold.
Only two of four pairs met the halving target. Readiness took
152–326 ms longer. Keep preparation optional and measure both
intervals when assessing admission latency.

### Showing 512 roles with private decisions

D-982 through D-985 connect [approved positions on a journey](../knowledge/algorithms/scenario-bodies.md)
to the previous walking stream. The player and all walkers share
one authored authority. Only the player uses a network session.
[Staggered refreshes](../knowledge/algorithms/transform-refresh.md)
kept a short initial step inside the client's five-tick gap limit.
They raised accepted updates by about 0.65% in this moving population.
A stationary population would pay proportionally more.

In the [paired readings](../knowledge/oracles/walking-crowd.md#walking-decisions-20-december-2026)
the guide's account changed the listener's intermediate stop by
1.39 m. Both T1 and T4 submitted the expected body and phase on both
routes. Five of eight runs met the 33.3 ms p95 gap target. The three
misses spent over 95% of draws at the 450-line floor. A separate
365.5 ms interval affected a run with a passing p95. Compare worst
intervals and the age of the sampled poses as well as steady frame
times. The combined nominal interpolation delay was 210 ms before
network, drawing and display costs. Input uses an independent path.

### Keep static scenery detail when the camera moves

D-986 and D-987 add an [ordered index view](../knowledge/algorithms/static-triangles.md)
to the shared Three.js client. It can skip groups of triangles
outside the camera and send only a changed suffix of the index
buffer. Retain the complete geometry for other passes. The regional
walking control uses the view by default. Whole submission remains
available through `OSAGE_WALK_STATIC=full`.

In the [six-CPU comparison](../knowledge/oracles/walking-crowd.md#static-triangle-submission-20-december-2026)
this removed 61.5% of submitted static triangles. All RGBA bytes
matched in 128 moving views at each tier. At 450 lines the median
cost for the entire scene fell by 8.9–10.1% against the original
and 5.4–6.0% against Three.js BatchedMesh. The four paced runs
with the narrower view stayed at or above 540 lines with p95 gaps
below 29 ms. Repeating the original also met the pacing target,
using 450 lines for 30% of its draws. The view costs a separate
geometry allocation. These are local software-rendering results.
