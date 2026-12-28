---
type: Algorithm
title: Fitting shared shape parameters and individual variations
description: Select a procedural program from several specimens, then rank seeds and edits for a new specimen using silhouette overlap.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/fit.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [procedural, geometry, inference, rendering, authoring]
sources:
  - id: design
    title: D-1256 on shared structure and individual explanations
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1256--separate-shared-structure-from-an-individuals-explanation
  - id: masks
    title: Osage silhouette overlap and ranking
    resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/inverse.mjs
  - id: search
    title: Garifullin, Maiorov and Frolov, Single-view 3D reconstruction via inverse procedural modeling, 2023
    resource: https://arxiv.org/abs/2310.13373
  - id: trees
    title: Tseng, Inverse Procedural Trees
    resource: https://github.com/klmtseng/inverse-procedural-trees
  - id: assembly
    title: Jones et al., ShapeAssembly, 2020
    resource: https://github.com/rkjones4/ShapeAssembly
generated: { by: "OpenAI/Codex", at: "2026-12-26T22:25:15Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Several specimens may share a construction rule while differing in shape
and damage. Letting each view select a different seed can explain two
incompatible views as a perfect match. Forcing all specimens to share a
seed can reject the right construction rule.

# Idea

Search a finite library of programs and parameter values[^design].
For each shared choice, find one seed per reference specimen. Freeze
the selected program and parameters before considering edits to a new
individual. Reserve an unseen view to check the prediction.

# Method

1. Group views by specimen. Each view supplies a yaw in radians and
   a square mask. Label subject pixels 1, background 0 and unknown
   pixels 2. Require at least one visible subject pixel per view.
2. Enumerate the Cartesian product of each program's parameter lists.
   For every combination and seed, generate tapered line segments
   with the program's first event, which must mean no alteration.
3. Project each endpoint to `(x cos(yaw) + z sin(yaw), −y)`.
   Include radii in the bounds. Centre the result and scale uniformly
   to leave four pixels of padding on the longer dimension. Sample each
   segment at most half a pixel apart. Fill the union of discs with
   linearly interpolated radii, each at least 0.71 pixels. Centre and
   rescale the tight raster bounds using the same padding and nearest
   pixel centres as for the [observations](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/observation.mjs).
4. On known pixels, divide the number of subject pixels in both masks
   by the number in either mask. An empty union supplies no score.
   Average this intersection over union (IoU) over the views of
   specimen i to obtain `S(i, seed, event)`[^masks].
5. In `calibrate`, score each program and parameter combination by
   `mean_i max_seed S(i, seed, unchanged)`. Return the combinations in
   descending order with a best seed and score for each specimen.
6. In `identify`, keep the chosen program and parameters fixed.
   Rank the Cartesian product of seeds and allowed events against
   all supplied views of the new individual. Render the selected
   candidate at the withheld angle only after selection.

# Invariants

Each specimen has one vote regardless of its view count. A failed view
rejects the ranking. The asset owns the parameters, geometry and allowed
edits. Its name plays no part in scoring. The proposed explanation
never changes a recorded history.

# Cost

Let C be the sum over programs of parameter combinations times seeds.
With N specimens and V views in total, calibration builds C geometries
and projects C × V masks. Identification uses one geometry per seed
and event pair. Each projection pays for the covered disc samples
and a scan of the square mask. The ranker stores O(C × N) scores
and sorts C rows in O(C log C) time. Only the current candidate's
geometry is cached. Cancellation can interrupt between projections.

# Failure modes

Independent centring loses position and absolute scale. Occlusion can
change the crop. A front view can hide depth completely. The minimum
radius thickens fine structures and can merge distinct outlines.
Calibration keeps all tied seeds per specimen and supplies one
representative for display. Identification keeps tied rows in input order. Their order
offers no evidence about which seed or date was real. A missing part
alone cannot distinguish an injury from an alternative growth pattern.

# Alternatives

ShapeAssembly[^assembly] represents shapes with a language of construction
operations. Osage selects among existing programs. For trees, Garifullin
et al.[^search] optimise parameters with a genetic algorithm and compare
wood and foliage by horizontal bands. Inverse Procedural Trees[^trees]
uses differential evolution with a fixed seed and multiple image terms.
These are stronger options for continuous fitting to photographs.
The controlled comparison here asks whether adding a known alteration
reduces held-out error against the same seed library with intact shapes.

# Oracle

Run `node --test crates/osage-procedural/web/inverse.test.mjs crates/osage-procedural/web/fit.test.mjs`.
The [fit tests](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/fit.test.mjs)
use a four-axis fixture and a widening spiral without identifying
metadata. At 72 × 72, both recover one profile and the individual seeds
3 and 7. A single view identifies seed 11 and an edit on a third
specimen. Both predict its side view with IoU 1. The spiral requires
an oblique view to do so. From the front, seeds 3, 7, 11 and 15 tie
at 1 and the first predicts the wrong side view.

## Full catalogue check, 26 December 2026

On Linux x86-64, Core i5-1335U, Node 26.12.0, use 96 × 96 masks.
Run `cargo run --quiet -p osage-asset-oak --example catalogue` to
produce the [version 1 samples](https://github.com/smichea/osage/blob/main/assets/procedural/oak/examples/catalogue.rs).
Pass the parsed output to [oak](https://github.com/smichea/osage/blob/main/assets/procedural/oak/web/program.mjs).
Include [coil](https://github.com/smichea/osage/blob/main/assets/procedural/coil/web/program.mjs)
as the other program. Use the same test procedure with intact front
views of oak seeds 3 and 7, both with spread and girth 1. The search
over 18 profiles and 441 profile-seed pairs recovered both parameters
and seeds. Mean IoU was 1, followed by 0.897975 for girth 0.8.
The best spiral scored 0.275975.

For the third specimen, remove the subtree at slot 0 from seed 1253.
Fit only yaw 0. Check yaw π/2 after both searches finish.

| Allowed choices | Candidates | Selected seed | Front IoU | Held-out IoU |
|---|---:|---:|---:|---:|
| Intact only | 33 | 28 | 0.355845 | 0.271105 |
| Intact or one of eight cuts | 297 | 1253 with slot 0 removed | 1 | 1 |

Both winners were unique. The larger search used nine times as many
candidates. It included the exact answer and used the same rasteriser
for reference and prediction. The result measures recovery inside
this catalogue. Accuracy on photographs, latency and peak memory
remain unmeasured.

# Reuse

Supply a versioned program with parameter choices, seeds, events and
a deterministic `segments(parameters, seed, event)` function. Each
segment is a pair of `[x, y, z, radius]` endpoints. Preserve the program
revision, supplied angles and competing explanations with the result.
Use additional dated observations to test a proposed history.

[^design]: [D-1256 and its test boundary](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1256--separate-shared-structure-from-an-individuals-explanation).
[^masks]: [Known-pixel IoU and equal specimen weights](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/inverse.mjs).
[^search]: [Tree similarity and search, sections 3.4 and 4.1](https://arxiv.org/pdf/2310.13373).
[^trees]: [Parameter search in Inverse Procedural Trees](https://github.com/klmtseng/inverse-procedural-trees/blob/main/src/ipt/fit.py).
[^assembly]: [ShapeAssembly program representation](https://github.com/rkjones4/ShapeAssembly).
