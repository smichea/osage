<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Five leaf profiles for the asset workshop

26 December 2026. Comparison before implementation. This study concerns
the geometry of one leaf. The asset owns its species and dimensions.
The renderer can instance any returned indexed geometry with a two-sided
material. The returned linear vertex colours multiply a caller's tint.

## What to compare

The local [continuous oak blade](../assets/procedural/oak/src/oak_leaf.rs)
in [D-1253](../design/decisions.md#d-1253--let-each-organ-keep-its-shape-across-tessellations)
has a deterministic profile, curved surface and nested samples. It is
the closest working reference for a shared shape across resolutions.
Its lowest budget is already about 24 triangles per blade. This study
needs a cheaper distant outline and an explicit connection between
the veins, lobes and teeth at close range.

[Modeling lobed leaves](https://www.algorithmicbotany.org/papers/leaves.cgi2003.html)
uses a branching skeleton derived from a silhouette. This permits
separate deformations of each lobe. [Runions et al., 2005](https://www.algorithmicbotany.org/papers/venation.sig2005.pdf)
model the growth of vein networks. Here the generator already supplies
the major attachment sites and the budget applies to a single shape.
Use those sites for both the margin and short curved secondary veins.
Leave development and the finest vein network to separate work.

[Plants](https://github.com/Oaken78/plants) carries leaf coordinates
on a ribbon and cuts the profile in a fragment shader. That gives a
rich outline on few triangles, with the same cut needed in shadow and
depth passes. [TreeForge](https://github.com/Kapilthakur1520/treeforge)
uses triangulated botanical contours, folds and lengthwise curl. Its
outline approach is the closer open implementation for ordinary mesh
passes. Try indexed strips spanning a bent midrib. A dense inspection
mesh can lift the ribs and change the edge directly. This spends
vertices to avoid a texture or custom discard in every pass.

## Botanical constraints

These are illustrative adult blades inside published size ranges.
Sizes refer to the blade in millimetres. Petioles are separate.

| Asset | Reference and distinguishing constraints | Target length × width |
|---|---|---|
| Oak | [Quercus robur, Flora of North America](https://www.efloras.org/florataxon.aspx?flora_id=1&taxon_id=210001863). Broadest above the middle, rounded projecting lobes, deep recesses, small basal ears and a short stalk. | 80–115 × 42–66 |
| Fir | [Abies alba, International Dendrology Society](https://www.treesandshrubsonline.org/articles/abies/abies-alba/). One flattened needle of a lateral shoot, twisted at its base with a shallow notch at the tip. | 17–29 × 1.6–2.5 |
| Beech | [Fagus sylvatica, International Dendrology Society](https://www.treesandshrubsonline.org/articles/fagus/fagus-sylvatica/). Rounded base, oval outline, pointed apex and five to eight lateral vein pairs. | 56–81 × 29–40 |
| Birch | [Betula pendula, International Dendrology Society](https://www.treesandshrubsonline.org/articles/betula/betula-pendula/). Triangular blade with two orders of teeth, a long point and a stalk a quarter to a third of blade length. | 50–71 × 38–58 |
| Willow | [Salix babylonica, International Dendrology Society](https://www.treesandshrubsonline.org/articles/salix/salix-babylonica/). Narrow lanceolate blade with a fine serration, tapered base and extended point. | 78–100 × 13–19 |

## Predeclared check

Keep the same dimensions, attachment and organ seed across three levels.
Spend 2–6 triangles far away, 12–32 for a whole tree and at most
16,000 for one selected leaf. Compare projected area against inspection
geometry across 32 seeds per asset. Seek lower mean absolute relative
error at the middle level than at the far level on every species.
Check the close silhouettes, vein relief, finite unit normals, winding,
UV bounds and deterministic indexed buffers. Report the cost and any
regressions. A denser sample of the same model cannot establish botanical
accuracy or the frame cost of a full canopy.

## Result on 26 December 2026

Run `node --test assets/procedural/trees/web/leaves.test.mjs` from the
repository root. The [oracle](../assets/procedural/trees/web/leaves.test.mjs)
uses Three r187 in Node 26.12.0 on Linux x86-64, Core i5-1335U.
Eight tests passed. This is an object-space check without a render
target. In the front projection, sum the signed XY triangle areas.
For each seed 0 through 31, divide that area by the same seed's
inspection area and take the absolute difference from one.
The errors below are means. Triangle counts and buffer bytes are
maxima over these seeds, in order of increasing detail.

| Asset | Far error | Middle error | Triangles | Attribute and index bytes |
|---|---:|---:|---:|---:|
| Oak | 3.61% | 1.33% | 6 / 32 / 11,460 | 388 / 1,600 / 328,888 |
| Fir | 5.28% | 1.11% | 5 / 24 / 852 | 338 / 1,068 / 25,748 |
| Beech | 3.51% | 2.25% | 6 / 32 / 11,652 | 388 / 1,336 / 334,396 |
| Birch | 7.93% | 0.08% | 6 / 32 / 11,588 | 388 / 1,336 / 332,560 |
| Willow | 5.88% | 2.31% | 6 / 32 / 13,060 | 388 / 1,336 / 374,788 |

The initial straight-sided oak cut too much area between lobe tips.
Moving the sampled sinuses 18% towards their neighbouring widths
keeps the coarse lobes legible while reducing the loss. Strongly
arched vein rows also reversed some faces near deep sinuses and
sharp teeth. Reducing the longitudinal offset on oak and birch
removed these inversions in the test. The needle needs two additional
tip samples at the middle level to retain both shoulders of its notch.

The middle level improves the mean area error on each asset.
Matching area can still hide a wrong edge, especially on the smooth
birch approximation. The inspection check on seed 1253 follows the
mesh boundary and tests the actual rib relief. There is no independent
scan or comparison against another renderer. A single sheet has no
separate underside pigment, stomatal bands or edge thickness.
The reported dimensions apply before the whole-tree asset scales
instances for coverage. Transition visibility and the cost of drawing
the full crown remain separate measurements.
