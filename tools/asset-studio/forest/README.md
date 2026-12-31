<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Forest workshop

This browser experiment measures the [shared forest renderer](../../../knowledge/algorithms/tree-forest.md)
with the V5 [tree collection](../trees/README.md). It exercises a
global level-of-detail budget across 2,000 different models, including
the original woody habits, palms, tree ferns and flowering trees.
The [study](../../../research/trees-forest.md) records the comparison
and limitations. No binary model or library is built into the engine.

## Build from a library

Use the repository root, Node 24, the locked workspace dependencies
and a V5 library in the format `osage.tree-library/4`. Set `LIB` to
its path. Keep the output and intermediate files outside source
directories. The complete bake processes each light tree in isolation.

```sh
LIB=../osage-v5-2000.json
DIR=../work
OUT=../results
mkdir -p "$OUT"
node tools/asset-studio/forest/bake.mjs "$LIB" "$DIR"
node tools/asset-studio/forest/measure.mjs "$LIB" "$DIR" "$OUT"
node tools/asset-studio/forest/build.mjs "$LIB" "$DIR" "$OUT/Foret-Osage-V6.html"
```

With a precomputed directory, run only the last two commands. To
partition a fresh bake, append the zero-based start and stride to
the bake command, e.g. `0 3`, `1 3` and `2 3`. Wait for every partition.
The worker and bake use seed 1253. Rebuild the cache after changing
the geometry or the projection code. The loader checks profile
identity, species, DNA, season order and payload lengths.

Each binary contains successive groups of three 64 by 64 planes.
The JSON beside it records the light model bounds and costs. The
first state is spring or an evergreen cache entry shared across
seasons. Two high bits identify wood, foliage or blossom. The next
two hold coverage minus one and the last four hold quantised light.
A zero byte is empty. The page decodes these into RGBA once for each
change of tier or season. Three.js and the worker are embedded.
No server or external requests are needed. Use a recent browser
with WebGL 2, blob workers and gzip DecompressionStream.

## Inspect and measure

The French controls switch between valley, river, ridge and map.
Drag to orbit and zoom with the wheel. A click selects the nearest
projected crown centre within 42 CSS pixels. Search by label,
botanical name or ID. Centring keeps the original position while
hiding crowns in front of the selection. The header downloads an
`osage.forest/1` plan with seed, season, attribution and tree recipes.
Positions are XYZ in metres, Y up. Yaw is in radians about Y.
The ADN button downloads one `osage.tree/3`, `/4` or `/5` recipe that
can be opened by the tree workshop. All seasons preserve placement.
Only the 264 profiles with a bloom block respond to season in V5.

Éco and Atlas use only projections. Éco always uses 32 pixels.
Atlas uses the selected renderer’s page budget.
Adaptatif uses the larger atlas with at most one original light
model and three reduced models. They omit the high-detail bark maps.
All tiers count placements inside a conservative frustum, including
occluded trees. The budget counts estimated bytes of scene textures
and geometry, before driver overhead, framebuffer and CPU copies.

Use **Mesurer sur cet appareil**, then **Résultats JSON**. The test
collects 20 frames per view and tier on a hardware path or five on
a detected software path. It records `setupMs` once per mode, a warmup
per view, camera and mesh wait in `settleMs`, CPU submission in
`submitMs` and draw through synchronized readback in `completeMs`.
The last two intervals overlap. `gpuMs` is null for software, missing,
late or disjoint queries. JS heap samples, when available, are
browser-wide estimates subject to garbage collection. Keep the
window size, season and camera path fixed for comparisons. The
on-page indicator and last report are reset when season changes.

The offline analysis writes `mesures-foret.json`, `plantation.json`
(measurements only), `mesures-2000.csv` with the nearest visual
neighbour of each tree and `paires-proches.csv` with every pair
at or above 90 percent intersection over union. Screen-space
shape counts use normalized masks, before any occlusion or tint.

## Oracles and credit

```sh
node --test --test-isolation=none crates/osage-procedural/web/forest.test.mjs assets/procedural/trees/web/tree-forest.test.mjs tools/asset-studio/forest/coverage.test.mjs
```

The V5 catalogue carries attribution for ProcThreeTree and the
Tallo summaries used in earlier variants. Retain the source notices
when exporting or redistributing it. See the [tree workshop](../trees/README.md).
The forest code is original. The shared modules and asset helper
use MIT OR Apache-2.0. The workshop uses the repository's AGPL
licence with exceptions. The page includes the Three.js MIT notice.

## Continuous rendering and fixed planting comparison

The V7 page keeps the single-card budget for every fully projected
tree. Select **V6** or **V7** on the same input library
and camera. This comparison varies only the presentation. Select
**Mi-distance** to pin the current specimen to its reduced mesh and
isolate the level for comparison. The projected neighbours remain.
Click again to return to the valley. The regular adaptive views
allocate levels according to projected size.

V7 Atlas and Adaptatif blend neighboring side projections near the
direction boundary. One tilting plane blends the side and overhead
views across an elevation range. The V7 adaptive path additionally
increases the blade triangle share from 0.025 to 0.08 and estimates
directional exposure from nearby insertions. The original upper
limit of one light and three reduced trees remains. Full bark maps
are available only in the specimen workshop.

During streaming, the old representation keeps its screen samples
until the other representation is ready. A resident entering or
leaving the scene can share a draw with its projection. The number
of cards can temporarily exceed the number of far trees. The extra
triangles are charged. The resident counters count trees once. A
level-to-level swap releases the old slot before loading the new
mesh. Explicit changes of season, style or tier clear the cache.
Reduced motion and the settled benchmark skip the temporal ramp.
Benchmark JSON records the selected render version and per-frame
card, resident and coverage counts.

### Recreate the V7 catalogue

The optional tooling compares the [shapes](../../../knowledge/algorithms/tree-diversity.md)
of all profiles at corresponding seasons. Use a V5 source library,
its V6 cache and the saved V6 plantation. To start from scratch,
run the earlier bake and measure commands first. Pass the same
reference planting to every later measurement and build. Using a
new placement would change the comparison.

```sh
F=tools/asset-studio/forest
BASE=../osage-v5-2000.json
OLD=../work-v6
PLAN=../plantation-v6.json
DST=../results
NEW=../work
V7="$DST/osage-v7-2000.json"
node "$F/diversify.mjs" "$BASE" "$OLD" "$NEW" "$DST"
node "$F/measure.mjs" "$V7" "$NEW" "$DST" "$PLAN"
node "$F/measure-levels.mjs" "$V7" "$DST/niveaux.json"
node "$F/check-variations.mjs" "$BASE" "$DST"
node "$F/build.mjs" "$V7" "$NEW" "$DST/Foret-Osage-V7.html" "$PLAN"
node --test --test-isolation=none crates/osage-procedural/web/forest*.test.mjs assets/procedural/trees/web/tree-forest.test.mjs tools/asset-studio/forest/*.test.mjs
```

The library schema and existing per-tree recipe versions are
unchanged. The ledger contains the changed control per ID, all the
original spring conflicts and the union of conflicts across seasons.
The two extra seeds check the original spring conflicts only.
`measure-levels.mjs` takes up to five evenly spaced base profiles
from each of nine groups in library order. It retains each source
profile's default season and projects every alternative inside a
common bounding box for that profile. See the [continuity study](../../../research/trees-continuity.md)
for results, remaining artefacts and the software-rendering caveat.

## Rendering the V7 catalogue with the V8 budget

Keep the V7 library, V7 projection cache and a reference planting.
The last argument to the builder can be either the V6 or V7
plantation with the same transforms. Run from the repository root
with the same dependencies as above.

```sh
F=tools/asset-studio/forest
LIB=../osage-v7-2000.json
PLAN=../plantation.json
mkdir -p ../results
node "$F/measure-budget.mjs" "$LIB" ../results/budget.json
node "$F/build.mjs" "$LIB" ../work ../results/Foret-Osage-V8.html "$PLAN"
node --test --test-isolation=none crates/osage-procedural/web/forest*.test.mjs assets/procedural/trees/web/tree-forest.test.mjs tools/asset-studio/forest/*.test.mjs
```

**V8** selects the static budget. **V7** and **V6**
reproduce the previous rendering choices on the same input.
V8 selects a [mixed atlas](../../../knowledge/algorithms/forest-packing.md)
in Atlas and Adaptatif. On a 2,000-tree stand the largest 1,024
tree spans use 64 pixels and the other 976 use 32 pixels. The
counters show texture cost and the number of cards that use a
single-view shader. The mixed batch can use one extra draw.
The simple Éco path keeps the uniform 32-pixel sampler.

V8 retains the V7 leaf budget. It [reduces branch rings](../../../knowledge/algorithms/branch-rings.md)
at the middle level and sends [affine transforms](../../../knowledge/algorithms/forest-foliage.md)
for blades and flowers at both mesh levels. The original skeleton
determines pose, occurrence and tint. The worker applies canopy
exposure before packing the transforms.

The measurement script compares 45 profiles in the original V7
frame. The first row uses the V7 middle level, followed by four
constant height divisors and the V8 policy. It checks all instance
matrices and colours. Its byte counts cover the arrays sent by the
worker, excluding unused texture coordinates. See the [experiment](../../../research/trees-budget.md)
for conditions and limitations.

For paired measurements use the built page with a fixed viewport.
Under each renderer use **Mesurer sur cet appareil**, wait, and
save **Résultats JSON** before switching. Repeat in reverse order.
Each frame includes `atlasBytes`, `single` and `renderVersion`.
The same test is available as `await forest.run()` in the console.

## Screen-based detail in V9

**V9** is the default. Reuse the V7 catalogue, baked directory
and saved plantation. The following commands run from the root of
the repository. The audit uses the original 2,000-tree stand.

```sh
F=tools/asset-studio/forest
LIB=../osage-v7-2000.json
PLAN=../plantation.json
mkdir -p ../results
node "$F/build.mjs" "$LIB" ../work ../results/Foret-Osage-V9.html "$PLAN"
node "$F/measure-detail.mjs" "$LIB" ../work "$PLAN" ../results/projections.json
node --test --test-isolation=none crates/osage-procedural/web/forest*.test.mjs assets/procedural/trees/web/tree-forest.test.mjs tools/asset-studio/forest/*.test.mjs
```

Open the file offline. In **Atlas** search for `tg0006-base` and
press Enter. Switch between **V8** and **V9** to compare the cherry
at fixed framing. **V7** is a uniform 64-pixel reference in this
tier. In **Adaptatif**, the same focus can be replaced by real
geometry. The V9 worker, recipe formats, lighting, mesh limits,
placement, seasons and geometry match V8. The only new renderer
input is the projected span already estimated during culling.

For large stands the [projection cache](../../../knowledge/algorithms/forest-detail.md)
keeps each base at 32 pixels and up to 256 detailed triples at
64 pixels. The two arrays together use about 48 MiB for 2,000
profiles. The extra batch can add one draw. A moving hardware
view can request up to 32 new triples per draw. Fully resident
mesh trees do not need a projection. The orange indicator also
covers unfinished detail uploads. The panel counts refined cards
among submitted cards. Shader selection is a separate counter.
The benchmark and the software path refill all selected slots in
one draw. On a smaller library the renderer keeps the complete
64-pixel array whenever that fits in the same budget.

The stable benchmark records `detail.writes`, `detail.pending`
and `detail.refined` alongside the V8 counters. Switching tier,
renderer or season discards cached detail. Keep the viewport and
season unchanged to compare versions. Run both orders. The offline
audit checks the resolved bytes of all three views at both sizes
for every season. It also exercises the capped refill on a path of
84 camera poses without GL. Its counts include occluded trees.
See the [study](../../../research/trees-projection-cache.md)
for the measurement protocol and trade-offs.

## V10 · Visible portions of the stand

Use the V9 inputs and build command above. The default renderer is
now V10. Select **V9** for the previous path. At the same 48 MiB
projection budget the plan can take the single-sample path on both
arrays. The sparse path trims empty borders of pure cards and
rejects whole blocks of static terrain. Compare `sceneTriangles`
for the scene, `triangles` for vegetation, `single` for pure cards
and `calls` for all draws. The unchanged economy mode retains the
original terrain. The closest mesh uses a finer light-space grid.
The card and mesh share a translated rank pattern in each 8 by 8
tile. Motion reduction skips all eight steps.

Run `node --test --test-isolation=none crates/osage-procedural/web/{forest-detail,forest-transition,grid-visibility}.test.mjs`.
See the [paired measurements](../../../research/trees-sparse-draw.md)
for the trade between submissions and updates.

## V11 · Seasonal collection on the V10 renderer

Start with the inputs of the [life converter](../trees/README.md).
Reuse V7 coordinates by identifier. The V11 label identifies the
collection. Buttons V6 through V10 compare renderers for the very
same V11 inputs. Use the V10 build and earlier library to compare
against the original collection.

```sh
T=tools/asset-studio/trees
F=tools/asset-studio/forest
BASE=../osage-v7-2000.json
PLAN=../plantation-v7.json
OUT=../results
LIB=$OUT/osage-v11-2000.json
mkdir -p "$OUT"
node "$T/life-library.mjs" "$BASE" ../pilote/adn-2000.json > "$OUT/life.json"
node "$F/bake.mjs" "$OUT/life.json" ../initial
node "$F/diversify.mjs" "$OUT/life.json" ../initial ../work "$OUT" osage-v11-2000.json
node "$T/check-library.mjs" "$LIB" 1253
node "$F/measure.mjs" "$LIB" ../work "$OUT" "$PLAN"
node "$F/measure-life.mjs" "$BASE" "$LIB" ../work "$PLAN" "$OUT"
node "$F/measure-detail.mjs" "$LIB" ../work "$PLAN" "$OUT/projections.json"
node "$F/build.mjs" "$LIB" ../work "$OUT/Foret-Osage-V11.html" "$PLAN"
node "$T/build.mjs" "$LIB"
```

The converter retains the earlier program under the new block. Bake
all four views of the year for flowering and shedding trees. Evergreen
non-flowering crowns reuse geometry and resolve colour in each season.
The offline conflict pass only adjusts a life control. It tries
bearing, vigour, asymmetry and maturity and checks all seasons before
accepting. The measurement checks the complete original program,
all recipes and pairwise overlap of the three local masks in each
season. It writes spring recipes under `ADN`. Inspect `audit-saisons.json`
and `variations.json` for residual conflicts. The 48 MiB budget covers
the GPU projection arrays. The compressed page, decoded seasonal
sources, meshes, index buffers and driver memory are separate.
