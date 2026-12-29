<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Terminal crowns for palms and tree ferns

29 December 2026. Comparison before implementation, R7 and R8.

## Baselines and target

[ProcThreeTree 2.31.0](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/grow.js)
(MIT, SamG-Coder and contributors) has arching [feather
fronds](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/plants/fronds.js),
pleated fans and specialised [tree
ferns](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/plants/countries/new-zealand/tree-ferns.js).
Its balanced meshes are the most relevant executable reference
because they use the same pilot inputs. Its alternative
[frond cards](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/plants/frond-cards.js)
reduce individual leaflet geometry at the cost of a new texture
and coverage convention. Opaque triangles in the CPU raster cannot
resolve cutouts. No botanical ground truth is implied.

[Osage V3](trees-growth.md) at 2757367 already has seeded branch
addresses, two foliage budgets, stem history, separate static levels
and GLB export. Its 110 palm and tree fern profiles use a spreading
birch scaffold. The source's start parameter for a terminal crown
is an input to a growth rule. Interpreting it literally as the first
branch height can distribute leaf-bearing branches down the stem.

Use a separate, bounded terminal crown program. Keep one stem,
attach all fronds to actual knots near its tip, and give older and
younger fronds different inclinations. Compare paired leaflets, a
single folded fan per petiole and a second order of pinnae bearing
pinnules. Share the existing sweep, instance, ranking and export
paths. Keep previous recipes and the 1,890 other profiles unchanged.

At equal apparent height measure the vertical distribution of
projected area against the balanced reference, using the same profile
IDs, seeds and views for V3 and V4. Target lower median vertical
transport error and fewer median light triangles. Also report raw
silhouette overlap, regressions and the cost by form. Use seed 1253
for development and 2029 for a separate check. Verify the complete
catalogue and physically coincident insertions, tip height, materials,
levels and GLB modes. No claim about forest frame time follows from
these single-tree measurements.

## Fitting plan after the first projection

At seed 1253 the first direct transfer gave 7.93% median vertical
error against 5.07% for V3. Sparse leaflets underfilled the upper
crown. A second distribution of reach, blade size and arch brought
this to 5.27%. The fan and fern medians improved relative to V3.
Pinnate palms still had 5.62% error against 3.75% for V3.

Compare a final direct transfer and an optional fit to measurements
from the same source mesh at seed 1253. Reuse the idea of a bounded
candidate search from [Osage fitting](../knowledge/algorithms/procedural-fit.md).
Unlike a full shape reconstruction, only match projected mass and its
two marginal distributions. Preserve the seed, habit, height, radius,
lean, frond count and density. Keep the search close to the pilot
controls. Do not select candidates using seed 2029 or its views.
Publish all regressions as well as improvements.

## Guarding the form of a variant

The first calibrated library had one reversed spread (the broad
Caranday palm) and 23 variants retained less than half the input
difference from their base. Two California fan palm forms reached
92.91% overlap in the 64-pixel catalogue check at seed 2029.
Preserve at least half the initial signed spread difference from the
base per family, where the base exists. Only change the fitted spread,
without touching the other controls. This review used seed 2029.
Reserve seed 4079 with angles 11°, 71° and 131° for the final
comparison of the fixed algorithm.

## Final measurements

The pilot at revision 514ea2f includes 79 feather palms, 18 pleated
palms and 13 tree ferns. Use each source recipe with its own species,
the same seed, balanced detail and curve and ring resolutions of one.
For Osage generate the complete light tree with no event. Project
both geometry groups as opaque triangles using the workshop CPU
raster. Scale each mesh uniformly to 96 pixels from the foot to the
highest transformed vertex. Use three azimuths 60° apart starting
at 0°, 17° and 11° for seeds 1253, 2029 and 4079 respectively.
Retain pixels covered in at least 8 of 16 subsamples.

Sum foreground pixels per row over the three views and divide by
total occupied area. Sum the absolute differences in the cumulative
distributions and divide by 96. This one-dimensional transport
distance estimates vertical displacement as a share of height.
It discards horizontal arrangement. Also divide the total intersection
by the total union of each pair of masks (IoU). A high IoU can reward
a solid crown even when the internal structure is wrong.

| Seed | Median vertical error V3 | Direct V4 | Fitted V4 | Profiles improved vs V3 | Median IoU V3 → V4 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1253, fit | 5.07% | 4.51% | 1.40% | 95/110 | 52.87% → 53.06% |
| 2029, form review | 4.77% | 3.86% | 1.94% | 100/110 | 52.74% → 53.60% |
| 4079, held out | 5.51% | 3.61% | 1.70% | 98/110 | 51.34% → 52.36% |

| Held-out habit | Median vertical error V3 → V4 | Median IoU V3 → V4 | Median light triangles V3 → V4 | Reference triangles |
| --- | ---: | ---: | ---: | ---: |
| Feather palm | 4.37% → 1.75% | 51.45% → 50.15% | 211,238 → 18,048 | 27,784 |
| Fan palm | 6.55% → 1.60% | 52.51% → 69.41% | 298,570 → 13,788 | 24,989 |
| Tree fern | 10.71% → 1.66% | 41.85% → 62.24% | 290,864 → 152,776 | 27,330 |

At seed 4079 the V3 and V4 triangle medians over all profiles were
231,150 and 18,700. Explicit secondary ribs and pinnules still cost
considerably more than the reference fern. IoU improved on 47/110
specimens, including all 18 fans, ten ferns and 19 feather palms.
All twelve vertical regressions were feather palms. The broad form of
Baron's Palm regressed the most, by about 7.6 percentage points.
Clumps, prop roots, branched trunks, persistent dead fronds and
flowers are outside these programs. No forest frame time was measured.

The 2,000-profile library preserved all 1,890 other entries, with
2,000 distinct skeletons at seed 1253. All 62 variants with a base
kept the direction and at least half of the source spread difference.
The separate [catalogue test](trees-growth.md) at 64 pixels and seed
2029 retained 14 pairs above 90% among 1,999,000. No frond profile
had a neighbour above 88.28%. This test reused unchanged V3 masks.

## Reproduction

Run the [workshop commands](../tools/asset-studio/trees/README.md)
with the pilot input and a JSON object mapping profile IDs to
`{rows, columns}`. Each array holds 256 integer counts from the
reference projections at seed 1253, aggregated over three 256 × 256
frames. The frond delivery includes these counts, packed masks,
the comparison script, pilot input, both native libraries and the
per-profile tables. The reference meshes and metrics are optional
inputs to the offline procedure. The generator and the workshop
require neither of them at runtime.
