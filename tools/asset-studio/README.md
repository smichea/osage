<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Procedural asset study

This local editor exercises the [shared inverse modeller](../../knowledge/algorithms/procedural-fit.md).
The oak and coil programs supply the admissible shapes and changes. The
engine sees candidate projections and observation masks. The editor
never sends observations or imports an executable program.

## Run from the repository root

With the workspace's Rust and JavaScript dependencies already present,
build one self-contained page. The default build runs the geometry-only
[oak catalogue](../../assets/procedural/oak/examples/catalogue.rs) offline.
An optional argument gives the path to a previously generated catalogue.

```sh
node tools/asset-studio/build.mjs
xdg-open "$PWD/bench/out/asset-studio/atelier-osage.html"
node --test crates/osage-procedural/web/{observation,inverse,fit}.test.mjs
node --test tools/asset-studio/catalogue.test.mjs
```

1. Select the oak example. The two references have different seeds.
   Adjust the shared parameters or use **Ajuster l’ADN**. The first
   two shapes are intact. A match can leave multiple seeds tied.
2. Freeze the program and parameters. Use **Chercher les hypothèses**
   to explain another individual. In the oak example the target has
   seed 1253 and lacks the first limb. Drag the model to inspect it.
   The view slider only rotates the preview.
3. Repeat with the coil. Four seeds give the same front silhouette.
   Select different rows and rotate to inspect the difference in depth.
4. Save the selected parameters or hypothesis as JSON. Reloading checks
   the program revision, allowed parameters, seed and event. Reattach
   the reference to compute the score again. Saved scores and alternate
   explanations have no authority over simulation.

## Limits

One file describes one specimen. Import up to six for calibration or
one for identification. Each file is limited to 8 MiB. A PNG, JPEG or
WebP needs a transparent or fairly uniform background and an isolated
subject. Adjust the threshold and bearing before comparing. The OBJ
reader uses Y-up positions and polygon faces, with no external material
or texture access. Its front and orthogonal side share a single seed.

The score measures intersection over union after fitting each outline
to a 96 × 96 square. Projections discard absolute scale and position.
The oak uses two chords per curved axis and no leaves. The search
covers 33 oak samples and 16 spiral samples. Shared adjustments in
this study apply to the projection. A selected profile does not
rewrite the native asset. No event date, cause, new morphology or
probability of a history follows from the score. The synthetic checks
use a common rasteriser for references and predictions. Accuracy on
natural photographs remains unmeasured.
