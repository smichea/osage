<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Height and branch distribution in an editable tree

29 December 2026. Comparison before implementation.

## Baselines

[ProcThreeTree 2.31.0](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/grow.js)
by SamG-Coder and contributors (MIT) varies height, insertion fraction,
branch count, lift, droop, curvature and twist by species. It also has
specialised forms outside the five Osage habits. [Space colonisation](https://algorithmicbotany.org/papers/colonization.egwnp2007.html)
can fill a volume through competition between shoots. It would need
a new identity rule when changing one control. The closest executable
baseline is [Osage V2](trees-crown.md) at ef04031. Its five width
controls and separate materials retain native vertical geometry and
branch counts. Resizing the whole mesh would move a physical wound
and leave the relative distribution of branches unchanged.

In the 2,000-profile pilot, the light mesh of 1,402 profiles had a
neighbour at or above 90% intersection over union on both seeds
1253 and 701. Of 8,238 flagged pairs, 6,153 used the beech habit.
The external review selected 12 disjoint beech pairs with at least
20% difference in nominal height and 25% in branch count. Their lower
score exceeded 95%. This is a stress set chosen for high similarity.
The inputs are artistic parameters. They do not predict growth in nature.

## Target and constraints

Opt in through a new profile version. Use metres for the height of the
highest woody centre, fraction of that height for the first branch, and
an exact count of primary axes, including those in whorls. Keep the
leader in the 2–50 m bark chart domain and preserve the existing leaf
slot ceiling. Branch origins must coincide with real knots. At fixed
topology keep paths and seeds stable across edits and levels. A change
in branch count may change attachments, but must never orphan a shoot.
Keep previous recipes and their rendering unchanged.

Measure the twelve pairs with the original light mesh raster under
a common scale and after scaling each tree to the same woody height.
Use the same three views at seeds 1253 and 701, then fresh views and
a reserved seed. Target a decrease in median overlap in both frames,
and fewer pairs over 90% at equal height. Report costs, any reversals,
and how far rendered tips extend beyond the woody height. Check all
2,000 skeletons, bounds, history, levels, exports and both old formats.

## Result

The [structural block](../knowledge/algorithms/tree-growth.md) sets
the highest woody centre, first primary insertion, number of primary
limbs, lift, droop, curvature and progressive rotation. It reuses the
five existing habits, local seed streams and bark renderer. The leader
ends below the target, with the remaining space filled by its scaffold.
A high primary count can force fewer laterals per primary. Foliage
instances scale with stature. These choices affect projected density
as well as branch layout.

### Twelve selected pairs

Run `node tools/asset-studio/trees/measure-growth.mjs osage-v3-24.json SEED`.
Order the 24 V3 profiles by the twelve original pairs. Drop only
`growth` for V2. Use the actual light meshes with opaque triangles
and the CPU raster from D-1262. A pixel counts when at least 8 of 16
subsamples are covered. Sum intersection and union separately over
the three views, then divide. A lower value means less common area.
Origins coincide at the foot of the stem. At common scale use the
same projection for all four trees of a pair. At equal height use
8 × 256 / 24 pixels from the foot to the highest woody centre of each.
View offsets are 0°, 30° and 17° for seeds 1253, 701 and 2029,
respectively. Add 60° and 120° for the other two views of each seed.

| Seeds | Observations | Median at common scale, V2 → V3 | Median at equal height, V2 → V3 |
| --- | ---: | ---: | ---: |
| 1253 and 701 | 24 | 96.44% → 20.31% | 96.47% → 64.40% |
| 2029, held out | 12 | 95.03% → 18.29% | 95.35% → 61.31% |

All 36 observations decreased in both frames. The largest V3 score
at equal height was 74.66%. The selection favours differences in
height and count. It cannot estimate a typical improvement. Over 72
tree and seed combinations, median light triangle count changed from
352,042 to 240,783 and median blade count from 36,960 to 25,200.
Rendered tips extended up to 0.336 m above the V3 target in this sample.

### Whole pilot

At seed 1253, all 2,000 V3 skeletons had distinct float32 geometry
digests. The check covered 8,662,460 axes, 40,396,584 knot entries
and 152,148,493 leaf slots. The largest tree by slot count had 178,560.
Each tree met its height, first insertion, primary count, shared origin
and stem bounds checks. Omitting growth recovered every native V2
profile. The ten original V1 mesh and texture digests (five habits,
two detail modes, seed 1253) remained unchanged.

For the full pairwise scan use seed 2029, angles 17°, 77° and 137°
and the same coverage rule at 64 pixels of woody height. This smaller
projection keeps wide crowns in the frame. Omit texture baking. For
each version one control per habit reproduced the complete light mesh
mask byte for byte. Compare all 1,999,000 unordered pairs within each
version. This is a separate, matched comparison. The earlier two-seed
screen used a different criterion.

| Metric at equal height | V2 | V3 |
| --- | ---: | ---: |
| Median overlap with closest neighbour | 91.15% | 78.51% |
| Profiles with a neighbour at or above 90% | 1,256 | 28 |
| Pairs at or above 90% | 8,002 | 14 |
| Pairs at or above 95% | 118 | 4 |

Thirteen of the fourteen V3 pairs were already above the 90% threshold.
One crossed it in the other direction. Each pair shares its habit and
primary count. When remeasured at the finer resolution of the twelve
pair study, eleven of the fourteen reached 90% on all three seeds.
Only the fourteen flagged pairs received this second check. A single
catalogue scan does not guarantee distinct silhouettes at other seeds,
angles, distances or budgets.

The reported costs concern individual geometry. They do not measure
frame pacing or the memory required for a forest. The 97 palm and
13 tree fern profiles still use the birch scaffold. Flowers have no
separate geometry. The label attached to a pilot profile is its source
name, with no assertion of botanical fidelity.
