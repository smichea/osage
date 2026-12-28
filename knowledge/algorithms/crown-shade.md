---
type: Algorithm
title: A crown's own shade
description: Tell how much of the sun gets to a leaf inside its crown from four numbers in each cell of a small grid, where shadow maps are too coarse to tell one leaf from the next.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/shade.rs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, lighting, shadows, level-of-detail]
sources:
  - id: boulanger
    resource: https://doi.org/10.1111/j.1467-8659.2008.01257.x
    title: "Kévin Boulanger, Kadi Bouatouch, Sumanta Pattanaik, Rendering Trees with Indirect Lighting in Real Time, Computer Graphics Forum 27, 2008; read as chapter 5 of Boulanger's thesis"
  - id: bruneton
    resource: https://doi.org/10.1111/j.1467-8659.2012.03016.x
    title: "Eric Bruneton, Fabrice Neyret, Real-time Realistic Rendering and Lighting of Forests, Computer Graphics Forum 31, 2012"
  - id: franzke
    resource: https://www.p1xelcoder.com/resources/SG_2005_Real-Time_Rendering_of_Billboard_Plants_in_a_Dynamic_Lighting_Environment.pdf
    title: "Oliver Franzke, Oliver Deussen, Real-Time Rendering of Billboard Plants in a Dynamic Lighting Environment, SIGGRAPH 2005 sketch"
  - id: zhou
    resource: https://doi.org/10.1145/3708343
    title: "Yang Zhou, Tao Huang, Ravi Ramamoorthi, Pradeep Sen, Ling-Qi Yan, Appearance-Preserving Scene Aggregation for Level-of-Detail Rendering, ACM Transactions on Graphics 44, 2025"
  - id: meyer
    resource: https://doi.org/10.2312/EGWR/EGWR01/183-196
    title: "Alexandre Meyer, Fabrice Neyret, Pierre Poulin, Interactive Rendering of Trees with Shading and Shadows, Eurographics Workshop on Rendering, 2001"
  - id: own
    resource: "osage's own design and measurements, 2026-12-27 and 2026-12-28"
    title: osage design
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-28T22:27:00Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A shadow map tells a leaf in the sun from the one behind it only where its texels are narrower than the gaps between leaves. In a game that ends with the first cascade, some ten metres off. Further, the slack that a lookup needs before a shadow starts is wider than the gaps, and the sun goes through the crown: it shines where it should be dark inside. A picture of a crown has no leaves to cast a shadow at all.

# Idea

At load, find which leaves each of a set of suns reaches, and keep the answer by place: in each cell of a grid over the crown, the share of the sun's light that gets to the leaves there, as a function of where the sun is. Read it where shadow maps are too coarse. Both the meshes and the pictures of a model read the same grid, so a tree sends the same light whichever shows it.

Two things make it right for what an eye sees, and not for the crown as a whole. A leaf counts by how much of it eyes see. And an eye that looks along the sun's rays sees the leaves that the sun reached, and no others: the hot spot of remote sensing.

# Method

At load, for one model:

1. Take 25 directions of the upper half of the sphere (those of [crown pictures](/algorithms/crown-pictures.md)). Draw the depth of the model from each, 512 pixels a side. A point is reached from a direction if nothing in that depth stands more than two pixels before it: a leaf seen at a slant would otherwise shade itself.
2. Take up to 200 000 triangles, evenly. For each, find the directions that reach it. Under the sun of direction `i`, it receives `fᵢ = |n·lᵢ|` times its area if it is a leaf, and `max(n·lᵢ, 0)` if it is wood. For wood take as outer normal the one that more directions reach: some models have branches inside out.
3. Weigh each triangle under each sun by what eyes see of it: `0.02 + Σⱼ eᵢⱼ fⱼ` over the directions `j` that reach it. `eᵢⱼ` is the share of direction `j` among the eyes, less near the sun, by `1 − exp(−angle/25°)`: those see lit leaves alone, which step 6 tells apart.
4. Cut the box around the model in 32³ cells. Share each triangle between the eight cells around it. In each cell and for each sun, the light that gets there over the light that would is a share `sᵢ`.
5. In each cell fit `s(l) = 1 / (1 + exp(−(a + b·l)))` to the 25 shares, by Newton's method, each share counted for its light. A small weight towards the whole model's own fit holds the cells that have few leaves, or that every sun reaches. Cells without leaves take the mean of their neighbours. Keep `a` and `b` in four bytes.
6. The hot spot. For an eye at the angle `θ` from the sun, multiply the odds against light, `exp(−(a + b·l))`, by `1 − exp(−θ/w)`. Find the width `w` that tells best the light of the leaves seen from each direction under the sun of each other. Then divide the odds of all the cells by the mean of that factor over the eyes (by `eᵢⱼ`) and the suns, so that the light over all the eyes stays nearly the same.

In the shader, for a leaf at `p` and a sun at `l`:

7. Read the cell, compute the share. Look up the shadow map once and multiply: the shadow that other things cast on the crown stays. Look it up where the sun's ray leaves the crown's box, or where it crosses the plane through the box's middle that faces the sun, whichever is further: the crown's picture stands behind that plane in a shadow map.
8. On a mesh, use this where a texel of the shadow map is wider than 8 cm, the shadow map alone where it is narrower than 4 cm, and a mix between. On a picture, always.
9. A leaf that [thinning](/algorithms/aggregate-thinning.md) has made larger is lit from where it stood before it grew: it stands for leaves that were in the shade.

# Invariants

- The light that all the eyes get from each sun stays that of the model for a hot spot up to 40° wide: tested to 5% on a ball of leaves turned every way. A wider one gives them a little more, the more so the darker the place: by calculation 8% at 80°, the widest it may be, where a twentieth of the light gets in.
- An eye that looks along the sun's rays gets all of the light.
- Four bytes a cell: 131 kB for each variant of a model, whatever its triangles.
- Without shadow maps the crown keeps its own shade.
- No pass, and one shadow lookup for each sun as before; two where the map and the crown's shade are mixed. On a mesh near a lamp, one more where the crown tells its shade: the standard material then looks up the suns' shadows too, and what it finds is multiplied by zero.

# Cost

One read of a 32³ texture, and two exponentials and an arc cosine for each sun: for each pixel of a picture, where lamps near count as suns, and for each pixel of leaves or wood where the shadow map of some sun is coarse or missing. Nearer, only the test of how coarse it is. At load it shares the depth pictures of [crown pictures](/algorithms/crown-pictures.md); the shade takes the smaller part of the preparation, on background threads. No graphics card was timed.

# Failure modes

- **Long thin models.** Four numbers tell a function that goes one way across the sphere. A hedge of 6 × 1.5 × 1 m lets in much less light along its length than across: told 0.31 for a true 0.10 with the sun along it. The flat `shrub_04` is told 0.65 for 0.42[^own].
- **Shade between branches.** A cell of a tree 6 m tall is 20 cm wide: the shade of one branch on the next is told, that of one leaf on the next is not. Near by, that is the shadow map's part. Dense needles show it: 89 m off under a high sun, `fir_sapling_medium` sends 7 to 11% more light than with shadow maps of 0.6 cm a texel, and 9 to 10% of it is dark where 23 to 25% is.
- **Movement.** The grid is made for the model at rest. Leaves that sway keep the light of where they stood.
- A pixel far off holds sunlit and dark leaves, as many as in the crown: its light is right, and it lacks the darkest and the brightest pixels of a crown drawn with many samples.

# Alternatives

Compared on 112 pairs of an eye and a sun at which nothing had been fitted, against the lit leaves counted one by one. Each method drew its constants from the same model. "Light" is the error of the whole crown's light, root mean square, over the light: first with the sun within 60° of the eye, then further. "By place" is the error for each place of the picture, in the same order[^own].

| | `shrub_02` | `tree_small_02` | `island_tree_01` | `island_tree_02` | `fir_sapling_medium` |
|---|---|---|---|---|---|
| All lit (no shade) | .23 / .24 | .85 / 1.44 | .85 / 1.30 | .75 / 1.12 | .76 / 1.09 |
| Depth in an ellipsoid, one number a tree | .066 / .056 | .159 / .119 | .185 / .136 | .157 / .105 | .183 / .137 |
| One share a cell | .053 / .045 | .208 / .126 | .173 / .132 | .197 / .118 | .134 / .080 |
| Depth along eight directions a cell[^boulanger] | .074 / .073 | .286 / .217 | .254 / .194 | .179 / .117 | .185 / .120 |
| Constant and vector a cell | .040 / .038 | .099 / .062 | .069 / .043 | .048 / .047 | .070 / .049 |
| Logistic function, no hot spot | .041 / .040 | .091 / .057 | .066 / .041 | .046 / .047 | .067 / .049 |
| This one | .040 / .040 | **.049** / .058 | **.038** / .042 | **.034** / .046 | **.039** / .048 |
| By place: constant and vector | .178 / .176 | .254 / .306 | .230 / .262 | .210 / .243 | .252 / .290 |
| By place: this one | .171 / .172 | .235 / .299 | .218 / .257 | .204 / .239 | .243 / .286 |

The strongest of the others is a constant and a vector for each place, as Unity's tree shader keeps them at each vertex, or two bands of spherical harmonics as Franzke and Deussen keep them on billboards[^franzke]. This one takes as much memory. On trees it divides the error by 1.4 to 2 where the sun is behind the eye, and changes little elsewhere. The hot spot does that; the logistic function alone brings next to nothing. Place by place it is 3 to 7% better with the sun within 60° of the eye, 1 to 2% further.

- **Eight depths a leaf**[^boulanger] was made for light from everywhere, with a leaf density that is even over the crown. Its paper gives 7.5% of error for the direct sun against Monte Carlo, on its own trees. Fitted here to share a cell's leaves, it is darker than the truth by 6 to 28%.
- **Depth from the point where the ray enters the crown**[^bruneton], with one density for the tree, and a hot spot that ends as an exponential. The way to look up the shadow map at the edge of the crown comes from there, and the shape of the hot spot.
- **Visibility by direction in each voxel**[^zhou], in wavelets: the closest in idea, for pictures made offline. A forest takes 5 GB.
- **Cube maps of visibility at the corners of each branch's box**[^meyer]: 48 MB for a thousand trees, and models made of repeated branches.
- **A finer cascade**: 4 cm of texel over 80 m would take some twenty times the memory of the second cascade at T2 (18.5 cm over 60°), and as much drawing.

# Oracle

`cargo test -p osage-props --lib shade` checks a ball of leaves turned every way: over 75% of the light on the sun's side, under 25% on the other, the light over all the eyes to 5% for three widths of the hot spot; that wood finds its outer side; and that an eye along the rays sees lit leaves.

`crown walk` draws the tree at sixteen samples a pixel, 60 m off, turned by 0, 30 and 90°, under four suns. The reference is the whole mesh with shadow maps of 0.4 cm a texel. The shadow maps under test have texels of 27 cm.

The light that the crown sends, over the reference's: the mean of the three turns, and the least and the most of them.

| Sun | Whole mesh: map alone | with this shade | Thinned: map alone | with this shade | Its picture |
|---|---|---|---|---|---|
| High, behind the tree | ×1.44 | ×1.00 (0.99–1.01) | ×1.43 | ×0.99 (0.96–1.01) | ×0.98 (0.95–1.02) |
| Behind the eye | ×1.28 | ×1.03 (1.01–1.05) | ×1.29 | ×1.01 (1.00–1.02) | ×1.03 (0.95–1.09) |
| On the side | ×1.28 | ×0.99 (0.95–1.05) | ×1.27 | ×0.98 (0.94–1.03) | ×0.97 (0.95–1.00) |
| Low, behind the tree | ×1.46 | ×1.02 (0.97–1.09) | ×1.46 | ×1.01 (0.95–1.10) | ×1.05 (1.01–1.12) |

Drawn by the processor (SwiftShader), 720 lines, 2026-12-28.

T2's second cascade has finer texels, 18.5 cm. With 20 cm the thinned crown still sends, by the map alone, ×1.37, 1.23, 1.24 and 1.38 under the same four suns.

# Reuse

Engine-independent: a grid of four bytes a cell, a formula of two lines, one more texture for the material. It serves any aggregate that light gets into: hedges, bushes, ivy, hay. In osage every scatter with a `Leaf` gets it at load, and so do the pictures of one with `Pictures`, unless it is lit as the ground or the processor cannot read its colour texture ([osage-props](/modules/osage-props.md)).

[^boulanger]: Boulanger et al. 2008
[^bruneton]: Bruneton and Neyret 2012
[^franzke]: Franzke and Deussen 2005
[^zhou]: Zhou et al. 2025
[^meyer]: Meyer et al. 2001
[^own]: osage design
