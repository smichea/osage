<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Tree workshop

This browser experiment tests the reusable geometry, bark, history projection
and GLB exporter in osage-procedural. The assets supply five woody habits
and three terminal crowns. No scan or texture file is needed to draw a specimen.
The UI is in French. It requires WebGL 2 and runs entirely on the client.

## Reproduce

From the repository root with the locked npm dependencies installed, run

```sh
node --test crates/osage-procedural/web/bark.test.mjs assets/procedural/trees/web/*.test.mjs tools/asset-studio/trees/*.test.mjs
node tools/asset-studio/trees/build.mjs
xdg-open "$PWD/bench/out/asset-studio/arbres-osage.html"
```

The build produces a self-contained HTML page. The source UI imports
Three.js, OrbitControls and GLTFExporter from the locked Three package.
The bundle carries the Three licence. The engine sources and assets carry
their individual SPDX licences.

The default subject is a silver birch with seed 1253. Use **Tronc** for a
dated wound in the bark. The three views use the same event list and query
different years. The **Feuille** view is a high-detail specimen of one blade
or needle. Camera controls affect the preview only.

* **JSON** retains the versioned workshop recipe, including the preview
  settings and the example event. **Ouvrir** accepts all six versions,
  a native library or the optional pilot described below.
* **GLB** exports the complete current tree in metres, including its
  bark maps and canopy, even while the preview shows only a leaf or wood.
  **Compact** requires EXT_mesh_gpu_instancing and uses per-instance tint.
  **Sans extension** writes individual triangles for readers without
  instancing support. Start with **Léger** for this larger export.
* The generated model has no wind, collisions, growth schedule or runtime
  attachment addresses. The wound is a visual approximation on a fixed
  stem. The closure interval is an illustrative parameter.

## Editing an individual tree

The five woody models reset the profile. **Ajusté V2** loads a proportion
study for oak, birch or beech. From V2, **Voir le témoin** temporarily restores
the original at the same seed. **Revoir l’ADN** returns to the edits.
Exports always use the currently displayed version. **Effacer** clears
the profile. Moving a slider updates its readout immediately. Releasing
it commits the edit. The preview reports the model's bounding box.
The [crown study](../../../research/trees-crown.md) measures transformed
vertices and also reports gaps between leaves.

An unedited tree still uses `osage.tree/1`. A version 2 recipe stores a
resolved `dna` object independently of seed, detail, camera view and
history. Use the same optional object in the asset from other clients.

```js
import {treeDNA} from './assets/procedural/trees/web/habit.mjs';
import {tree} from './assets/procedural/trees/web/tree.mjs';

const dna = treeDNA('oak', {
  crown: [.8, 1, .95, .7, .45], secondary: .85, girth: .75,
  leaf: 'beech', leafScale: .9, green: '#708733', bark: 'oak', relief: .8,
});
const group = tree('oak', 1253, 0, [], 0, dna);
```

All controls are optional in a patch. Five crown factors (0.1–2)
multiply reach at the primary insertion heights from bottom to top.
Secondary and later offsets receive one additional factor (0.25–2).
Girth scales nominal radius (0.25–1.5). Leaf scale (0.4–2) multiplies
blade dimensions. Relief scales bark normals (0.1–2). The shape and bark
keys select any of the five habits. Green is an sRGB hex colour. Bright
instance tints are limited for glTF. Pass the same profile last to
`treeLOD`, `treeLevel` or `treeTransition` and in `entry.dna` for
`treeDetails` and `planTreeCell`.

## Height and branching

**Activer les réglages V3** adds a complete `growth` block to a V1
or V2 specimen, using the current habit's starting values. **Voir V2**
temporarily removes only that block. **Revoir V3** restores the edits.
Both views use the same seed. The new recipe is `osage.tree/3`.

```js
const profile = treeDNA('beech', {
  growth: {height: 4, start: .248, branches: 4, lift: .451, droop: .12, bend: .218, twist: .27},
});
const shortTree = tree('beech', 1253, 0, [], 0, profile);
```

| Key | Range | Meaning |
| --- | --- | --- |
| `height` | 2.2–66 m | Highest woody centre. Rings and foliage may extend beyond it. |
| `start` | 0.02–0.72 | First primary insertion as a fraction of that height. |
| `branches` | 3–56 | Integer number of primaries, including every member of a fir whorl. |
| `lift` | 0–1.2 | Upward pitch control. |
| `droop` | 0–1 | Downward pitch and arch. |
| `bend` | 0–1 | Vertical and sideways curvature. |
| `twist` | 0–1.1 | Additional progressive rotation, reaching (value − 0.5) × 360° at the top. |

Use the complete block or omit it. The generator sizes the tree before
baking its bark, so a wound at 1.8 m stays at 1.8 m. A high primary count
can reduce the number of laterals to keep the 180,000 leaf slot limit.
Seed and branch address determine local variation. Editing a count can
change attachments. The [growth study](../../../research/trees-growth.md)
compares light silhouettes at common scale and at equal woody height.

## Terminal crowns

Choose **Penné**, **Éventail** or **Fougère**. Each opens the first
matching library item, or a built-in example if none is present.
**Voir V3** loads the former birch profile for a converted item.
**Revoir V4** restores the edited V4 and keeps the selected seed.
**Réinitialiser** returns to the standalone example. The isolated leaf
view shows a normalised leaflet, a fan or a pinnule. Physical lengths
depend on the address of the blade in the crown.

Use a separate profile for a single column and its terminal fronds.
The same tree builders, planner, event and export functions apply.

```js
const example = treeDNA('palm');
const changed = treeDNA('palm', {
  ...example, frond: {...example.frond, spread: .38, lean: .08},
  growth: {...example.growth, branches: 23, droop: .45},
});
const palm = tree('palm', 1253, 0, [], 0, changed);
```

The V4 recipe uses `osage.tree/4`, a species key of `palm`, `fan`
or `fern`, and the following controls.

* `growth` uses the seven controls above with height limited to 3–40 m
  and first insertion to 0.48–0.85 of height. The count is the number
  of fronds. Height targets the highest support centre.
* `frond` contains radius in metres (0.03–0.95), spread as a fraction
  of height (0.12–0.8), lean as a fraction of height (0–0.2) and
  density (0.5–1.8). Density influences leaflet count, pleat count or
  fern subdivision. Both nested blocks are complete when supplied.
* `green`, `leafScale` and `relief` use the usual ranges. The stem
  surface key `bark` accepts `ringed`, `fibrous` or `beech` (smooth).
  A surface wound is an example of a dated visual event.

See the [terminal crown study](../../../research/trees-fronds.md) for
calibration, the three views per seed, costs and remaining errors.

## Flowering crowns

**Ajouter une floraison** enables V5 on a woody tree. If needed, this
also activates the habit's default growth block. Choose **Fleur** for a
magnified specimen even out of season. The four season buttons in
**Arbre** select a static appearance. Changing **Floraison** sets the
peak and shows it immediately. **Voir V4** temporarily removes the
flower layer, restoring the woody V3 program used by that catalogue.
The V5 recipe stores a complete `bloom` block with its woody `growth`.

```js
import {defaultBloom} from './assets/procedural/trees/web/bloom.mjs';
import {defaultGrowth} from './assets/procedural/trees/web/growth.mjs';

const flowering = treeDNA('oak', {
  growth: defaultGrowth('oak'),
  bloom: {...defaultBloom, form: 'cup', density: .6, season: 'spring'},
});
const spring = tree('oak', 1253, 0, [], 0, flowering);
```

| Key | Values |
|---|---|
| `form` | `open`, `cup`, `bell`, `brush`, `raceme`, `sabre` |
| `pose` | `out`, `up`, `down` |
| `petals` | 3–12 integer petal or spray divisions |
| `density`, `cover` | 0–1 fraction of the head budget and the seasonal leaf cover during bloom |
| `size` | 0.35–2 relative head size |
| `colour`, `autumn` | Flower and fall colours in six-digit sRGB hex |
| `habit` | `deciduous`, `semi`, `evergreen` |
| `peak`, `season` | `spring`, `summer`, `autumn`, `winter` |

The [flower study](../../../research/trees-bloom.md) describes the
mapping and assumptions. The optional JSON observations contain a
matching source revision and `rows`. Each row contains `id`, `name`,
`shape`, `traits`, `tips`, `density`, an optional `head` with kind,
pose, colour, size, frequency (`per`), bareness and petal count, and
an optional `calendar` with day, habit and fall colour. Keep a fitted
V4 library as the input to preserve its terminal crown controls.

```sh
node tools/asset-studio/trees/flower-library.mjs osage-v4-2000.json floraisons.json > osage-v5-2000.json
node tools/asset-studio/trees/check-library.mjs osage-v5-2000.json 1253
node tools/asset-studio/trees/measure-bloom.mjs osage-v4-2000.json osage-v5-2000.json 1253
node tools/asset-studio/trees/build.mjs osage-v5-2000.json
```

## Optional catalogue

The default build includes no third-party catalogue. Open a local
`arboretum-pilot/1` file from the ProcThreeTree 2.31.0 pilot (one
export or the batch), or a converted library. The versions are
`osage.tree-library/1` (V2), `osage.tree-library/2` (V3),
`osage.tree-library/3` (mixed V3 and V4) and `osage.tree-library/4`
(mixed V3, V4 and V5). The V11 collection uses `osage.tree-library/5`
with `osage.tree/6` recipes. Both flowering library formats open on their first flowering entry
in **Léger** if present. An embedded V4 catalogue
opens on its first terminal crown in **Léger** if present. A V3
catalogue opens on its first item. The other builds start on birch.
Search by source name, botanical name, French habit or identifier.
Enter chooses the first match. Only the selected profile produces a
mesh. The file limits are 16 KiB per workshop recipe and 4 MiB or
2,000 entries per library. To convert, check and embed a local input,
use the following commands at the repository root.

```sh
node tools/asset-studio/trees/convert-library.mjs adn-2000.json > direct.json
node tools/asset-studio/trees/check-library.mjs direct.json 1253
node tools/asset-studio/trees/build.mjs direct.json
```

The native library stores a shared attribution block and a list of
profiles with source ID, name, botanical name, type, structural species
and resolved DNA. The original source ID includes the form suffix.
Attribution and source labels accompany exports after an edit.
The adapter normalises relative proportions, blends source reach samples
with native taper, estimates side shoot length and selects available
material donors. The woody programs transfer seven structural values
from the pilot. For a terminal crown the pilot start maps to an
insertion fraction of 0.52 + 0.26 × start. The adapter stores a
separate V3 control. Existing native libraries keep their structure.
Flower descriptions need the additional import above. The asset uses one stem.

If reference histograms are available, optionally calibrate the three
new forms before embedding them. Each ID in the targets file maps to
two 256-entry arrays, `rows` and `columns`, of summed foreground counts
from three projections using seed 1253. Plain conversion skips this step.

```sh
node tools/asset-studio/trees/fit-fronds.mjs direct.json cibles-1253.json > osage-v4-2000.json
node tools/asset-studio/trees/check-library.mjs osage-v4-2000.json 1253
node tools/asset-studio/trees/build.mjs osage-v4-2000.json
```

The check compares float32 skeletons and verifies attachments, stem
bounds and leaf counts. From V3 onward it also verifies the target height, first
insertion and primary count. A repeated skeleton fails that diversity
check even when different colours would be valid library choices.

For a V3 library ordered into adjacent pairs, run
`node tools/asset-studio/trees/measure-growth.mjs osage-v3-24.json 2029`.
Each JSON line reports the two versions at three angles. Add `--masks`
for packed 256 × 256 silhouettes. Use small subsets that fit the fixed
projection window. The measurement rejects clipped triangles.

See the [engine card](../../../knowledge/algorithms/tree-assembly.md),
[profile algorithm](../../../knowledge/algorithms/tree-crown.md) and
[GLB comparison](../../../research/trees-glb.md).

## V11 · Maturity, direction and seasonal foliage

The [life profile](../../../knowledge/algorithms/tree-life.md) is an
optional block on an existing growth recipe. The JSON recipe is
`osage.tree/6` and a full collection is `osage.tree-library/5`. Use
**Activer les traits V11** on a growth recipe or open a V11 entry.
**Voir V10** removes the additional block for a comparison. **Revoir
V11** restores the active variant. The wood and leaf views keep the
same underlying recipe. Exporting a GLB freezes the selected season.

| Field | Interpretation |
| --- | --- |
| `maturity` | Artistic development of stem girth and horizontal reach at fixed target height |
| `asymmetry` | Strength of preferential expansion in one sector |
| `bearing` | Fraction of a full turn from local +Z towards +X |
| `vigour` | Blade size at fixed support count |

The four parameters are required numbers between zero and one. When
there is no bloom block, include `season`, `habit` and `autumn` with
the same values as in V5. Otherwise use the bloom calendar exclusively.
Terminal crowns retain their blades. Adding or removing a bloom in the
editor transfers the calendar. Wound history retains its own timeline.

Use the attributed V7 library and the original pilot with matching
revision, numeric identifiers, types and names. The converter keeps
the V7 calibrations and all head provenance. Each non-flowering
profile records `cycleSource` as `described` for an explicit habit
tag or `inferred` for an artistic default. The fallback gives
unclassified broadleaves partial winter cover, and treats terminal
forms and conifers as evergreen. These are illustrations. See the
[stand instructions](../forest/README.md) for calibration and exports.

```sh
T=tools/asset-studio/trees
node "$T/life-library.mjs" ../osage-v7-2000.json ../pilote/adn-2000.json > ../life.json
node "$T/check-library.mjs" ../life.json 1253
node "$T/build.mjs" ../life.json
```
