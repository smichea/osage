<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Tree workshop

This browser experiment tests the reusable geometry, bark, history projection
and GLB exporter in osage-procedural. The five source assets supply the
species rules. No scan or texture file is needed to draw a specimen.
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
  settings and the example event. **Ouvrir** accepts all three versions,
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

The five species buttons reset the profile. **Ajusté V2** loads a proportion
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

## Optional catalogue

The default build includes no third-party catalogue. Open a local
`arboretum-pilot/1` file from the ProcThreeTree 2.31.0 pilot (one
export or the batch), or a converted `osage.tree-library/1` (V2) or
`osage.tree-library/2` (V3) file. A build with an embedded V3 library
opens its first profile in **Léger**. Other builds start on the birch.
Search by source name, botanical name, French habit or identifier.
Enter chooses the first match. Only the selected profile produces a
mesh. The file limits are 16 KiB per workshop recipe and 4 MiB or
2,000 entries per library. To convert, check and embed a local input,
use the following commands at the repository root.

```sh
node tools/asset-studio/trees/convert-library.mjs adn-2000.json > osage-v3-2000.json
node tools/asset-studio/trees/check-library.mjs osage-v3-2000.json 1253
node tools/asset-studio/trees/build.mjs osage-v3-2000.json
```

The native library stores a shared attribution block and a list of
profiles with source ID, name, botanical name, type, structural species
and resolved DNA. The original source ID includes the form suffix.
Attribution and source labels accompany exports after an edit.
The adapter normalises relative proportions, blends source reach samples
with native taper, estimates side shoot length and selects available
material donors. It now transfers all seven structural values from
the pilot. Existing native V2 libraries keep their original structure.
Palms, tree ferns and flowers have no equivalent organs in this asset.
The check compares float32 skeletons and verifies attachments, stem
bounds and leaf counts. For V3 it also verifies the target height, first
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
