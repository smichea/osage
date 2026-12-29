<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Five controls for the reach of a crown

29 December 2026. Comparison before implementation.

## Baselines and choice

[ProcThreeTree 2.31.0](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/plants/woodlands.js)
by SamG-Coder and contributors (MIT) describes primary branch reach at
five heights along the leader. Its species rules, foliage and growth
program are coupled. [Space colonisation](https://algorithmicbotany.org/papers/colonization.egwnp2007.html)
can seek a spatial envelope under competition. New growth changes
attachments and requires a separate identity scheme. See the existing
[tree study](../knowledge/algorithms/tree-assembly.md) for alternatives
for detail and bark.

Our closest working control is the [Osage habit at 04dceca](https://github.com/smichea/osage/blob/04dceca9b5057a0895fe1f15bc062a1b4584533b/assets/procedural/trees/web/habit.mjs).
A pilot adjusted nominal stem radius and primary spread independently.
Fine meshes at seeds 3 and 7 gave the mean diameter/height and crown
radius/height ratios. Multiplying each parameter by target over mean,
then measuring seed 1253, gave crown radii of 4.89, 2.69 and 4.18 m
for oak, birch and beech. The targets were 3.64, 1.75 and 3.08 m.
Secondary growth still adds a fixed number of metres.

The pilot used the third marginal quartiles of those two ratios in the
[TreeGen summaries](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/studies/NOTICE.md)
of [Tallo 1.0.0, Jucker et al. (2022)](https://doi.org/10.5281/zenodo.6637599)
([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). The pairing
and application to meshes are synthetic. Neither conditions of growth nor
age are matched. No endorsement is implied. Exclude fir (height mismatch)
and willow (missing paired reference) from the ratio comparison.

## Target and constraints

Reduce absolute relative crown radius error against the scalar pilot for
each of these three trees without tuning on seed 1253. First try the
same five equal factors derived from seeds 3 and 7. Interpolate factors
by primary attachment height. Give the entire family that horizontal
scale and let the caller vary secondary reach again. Keep vertical habit,
including hanging shoots, and exact shared knots. Avoid clipping tips
against an implicit surface. Five controls are an envelope of expected
reach. Individual tips and blades can extend beyond it.

Check five height bands, projected coverage and interior gaps from held
views, paths, knot indices, leaf slots, texture planning and surviving
levels. Keep defaults reproducible for all five original habits. Changing
one material must leave unrelated geometry alone. Measure the cost in
knots, triangles and instance counts. Support independent blade and bark
selection without a new runtime dependency. A reference library can inform
relative proportions, with explicit disclosure when the native habit
cannot represent a source. No inference about forest GPU time follows.

## Adjustment for coverage

The equal-factor control reduced the radial error on the first reserved
seed to 5.1%, 6.4% and 2.8%. Its mean light foliage gap fractions on
three views also fell from 27%, 47%, 28% to 16%, 24%, 15%. That loss
of visible gaps motivates a second control. With unchanged vertical
dimensions and slot counts, approximate projected area by width times
height. Scale the blade's linear dimensions by the square root of the
width factor so the sum of blade areas scales like the crown projection.
Try this fixed rule without fitting another constant. Report the first
control as well. Check the effect on new seeds 41, 701 and 2903, using
the same cameras, and do not infer botanical blade dimensions.

## Results and replay

Run the following command at the repository root.

```sh
node tools/asset-studio/trees/measure-crown.mjs 1253 29 631 1789 3109 41 701 2903
```

All radii in the first table use the mean of the two horizontal
half-widths of the transformed fine foliage. The height is the highest
vertex of the tree. Divide radius by that height before computing the
absolute relative error against the synthetic target. The pilot column
uses the earlier primary-only experiment. The two right columns use the
same five equal reach factors, first with fixed blade size and then
with blade area proportional to reach. The shape of a non-uniform
envelope is tested separately by the knot oracle.

| Seed 1253 | Target diameter/H | Target radius/H | Original m | Pilot m | Fixed m | Adjusted m | Pilot error | Adjusted error |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Oak | .0305 | .343750 | 6.944 | 4.887 | 3.827 | 3.793 | 34.21% | 4.28% |
| Birch | .0102835 | .139752 | 3.731 | 2.691 | 1.863 | 1.830 | 53.63% | 4.50% |
| Beech | .0172941 | .236111 | 5.643 | 4.178 | 3.166 | 3.139 | 35.63% | 2.03% |

The actual foliage is divided into five equal height intervals between
its lowest and highest vertex. These bands measure the result after
lift and droop. They differ from the five primary insertion heights
that control the generator. Each entry gives the radii in metres from
bottom to top.

| Seed 1253 | Original | Adjusted |
|---|---|---|
| Oak | 5.05, 6.56, 6.15, 4.65, 4.45 | 2.75, 3.59, 3.35, 2.46, 2.41 |
| Birch | 3.06, 3.66, 3.23, 2.99, 2.10 | 1.46, 1.77, 1.57, 1.44, 1.01 |
| Beech | 4.13, 5.58, 4.93, 4.85, 4.20 | 2.31, 3.11, 2.76, 2.70, 2.35 |

The light foliage raster uses a 24 m square at 1024 samples per side,
azimuths 30, 90 and 150 degrees. Count vacant samples within the
occupied part of each row, from first to last hit inclusive. Divide
by the sum of those spans. Average the three gap fractions per tree.
The area column gives the mean occupied projection before and after
the full adjustment. These are geometric measurements with opaque blades.

| Seed 1253 | Original gaps | Fixed gaps | Adjusted gaps | Area m² | Fine triangles | Leaf slots |
|---|---:|---:|---:|---|---|---:|
| Oak | 26.95% | 15.56% | 25.00% | 48.73 → 26.41 | 2,906,840 → 2,901,672 | 86,400 |
| Birch | 46.69% | 24.49% | 43.77% | 22.75 → 10.84 | 1,664,622 → 1,661,848 | 47,880 |
| Beech | 28.14% | 15.10% | 26.43% | 52.16 → 29.18 | 3,728,260 → 3,720,862 | 110,880 |

Across the nine new cases at seeds 41, 701 and 2903 the mean absolute
change in gap fraction from the original fell from 16.64 percentage
points with fixed leaves to 2.06 with scaled leaves. Mean absolute
relative radius error remained close to 6.62% in both. Across all
24 cases the adjusted mean radius error was 7.98% and the maximum
21.21%. These figures describe a parameter study on three habits.
They do not measure performance on new species or field silhouettes.
The triangle reduction comes from thinner rings selecting fewer sides.
Changing blade shape can also increase cost. No frame rate was measured.

## Library trial

An external pilot from the cited TreeGen revision supplied 2,000
profiles on 848 source names. The optional [adapter](../tools/asset-studio/trees/library.mjs)
keeps the native habit's vertical geometry. It transfers relative
widths, girth, secondary reach and appearance using bounded heuristics.
The [library check](../tools/asset-studio/trees/check-library.mjs)
at seed 1253 found 2,000 distinct ordered arrays of float32 knot
coordinates and radii. It checked the parent object, path, knot and
slot count on 10,924,465 axes against the five original habits.
It constructed one skeleton at a time. This test says nothing about
perceptual distance, faithfulness to each source or memory for a
rendered forest. The input library is optional and distributed separately.
