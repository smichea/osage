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
  - id: unity
    resource: https://github.com/TwoTailsGames/Unity-Built-in-Shaders
    title: "Unity Technologies, built-in shaders (MIT): CGIncludes/UnityBuiltin2xTreeLibrary.cginc, read in this mirror"
  - id: own
    resource: "osage's own design and measurements, 2026-12-27 to 2026-12-30"
    title: osage design
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-30T04:20:33Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A shadow map tells a leaf in the sun from the one behind it only where its texels are narrower than the gaps between leaves. In a game that ends with the first cascade, some ten metres off. Further, the slack that a lookup needs before a shadow starts is wider than the gaps, and the sun goes through the crown: it shines where it should be dark inside. A picture of a crown has no leaves to cast a shadow at all.

# Idea

At load, find which leaves each of a set of suns reaches, and keep the answer by place: in each cell of a grid over the crown, the share of the sun's light that gets to the leaves there, as a function of where the sun is. Read it where shadow maps are too coarse. Both the meshes and the pictures of a model read the same grid, so a tree sends the same light whichever shows it.

Two things make it right for what an eye sees, and not for the crown as a whole. A leaf counts by how much of it eyes see. And an eye that looks along the sun's rays sees the leaves that the sun reached, and no others: the hot spot of remote sensing.

# Method

At load, for each variant of a model, on background threads:

1. Take 25 directions of the upper half of the sphere (those of [crown pictures](/algorithms/crown-pictures.md)). Draw the depth of the model from each, 512 pixels a side. A point is reached from a direction if nothing in that depth stands more than two pixels before it: a leaf seen at a slant would otherwise shade itself.
2. Take up to 200 000 triangles, evenly. The model's materials tell [which are leaves](/algorithms/leaf-light.md); the rest is wood. For each, find the directions that reach it. Under the sun of direction `i`, it receives `fᵢ = |n·lᵢ|` times its area if it is a leaf, and `max(n·lᵢ, 0)` if it is wood. For wood take as outer normal the one that more directions reach: some models have branches inside out.
3. Weigh each triangle under each sun by what eyes see of it: `0.02 + Σⱼ eᵢⱼ fⱼ` over the directions `j` that reach it. `eᵢⱼ` is the share of direction `j` among the eyes, less near the sun, by `1 − exp(−angle/25°)`: those see lit leaves alone, which step 6 tells apart.
4. Cut the box around the model in 32³ cells. Share each triangle between the eight cells around it. In each cell and for each sun, the light that gets there over the light that would is a share `sᵢ`.
5. In each cell fit `s(l) = 1 / (1 + exp(−(a + b·l)))` to the 25 shares, by Newton's method, each share counted for its light. A small weight towards the whole model's own fit holds the cells that have few leaves, or that every sun reaches. Cells without leaves take the mean of their neighbours. Keep `a` and `b` in four bytes.
6. The hot spot. For an eye at the angle `θ` from the sun, multiply the odds against light, `exp(−(a + b·l))`, by `1 − exp(−θ/w)`. Find the width `w` that tells best the light of the leaves seen from each direction under the sun of each other. Then divide the odds of all the cells by the mean of that factor over the eyes (by `eᵢⱼ`) and the suns, so that the light over all the eyes stays nearly the same.

In the shader, for a leaf at `p` and a sun at `l`:

7. Read the cell, compute the share `s`. Look up the shadow map once and multiply: the shadow that other things cast on the crown stays. Look it up where the sun's ray leaves the crown's box, or where it crosses the plane through the box's middle that faces the sun, whichever is further: the crown's picture stands behind that plane in a shadow map.
8. On a mesh, tell by the shadow map's texels how much of the shade is the crown's to tell, `m`: all of it where they are wider than 8 cm, none where they are narrower than 4 cm, part of it between. This follows the renderer's own passage from one cascade to the next. Then look the map up from `m` of the way to where the ray leaves the crown, and multiply by `s` to the power `m`: light that crosses a crown crosses part of the leaves, then the rest, so the crown tells what stops the light up to that point and the map what does beyond it. One lookup serves all the way, where a mix of both answers takes two. `m` is 1 on a picture; and, however near, for a model placed so as to cast no shadow, since no map holds its leaves. Beyond the last cascade, and for a sun without shadow maps, the crown's shade stands alone.
9. Where the near plane of a cascade crosses the crown, look no further than that. Beyond it that cascade tells no shade, not even that of a hill behind the eye. But Bevy flattens what stands there on to the plane, so that it shades whatever is behind. So where the lookup of step 8 would go beyond, or the offset that a lookup gets would take it there, look from a hair before the plane, at `q`, or from half the way to it for a leaf that is nearer than that. Of the offset keep what goes across the rays, for a leaf or a trunk not to shade itself. Of two cascades that are blended, take the nearer plane.
   - Read the grid at `q` too. The map tells how much light the place gets there, `s̄(q)`, the share of step 5, without what step 6 does to it. So multiply what it tells by `s(p) / s̄(q)`: the crown tells what stops the light until the plane, and which of the leaves the eye sees; the map tells what stands beyond. Hold this to 1 in two parts: `s(p) / s(q)`, and the map's answer times `s(q) / s̄(q)`. Where `q` is out of the crown's box, the crown tells all of it: `s(p)`.
   - While a picture takes the place of the meshes, the map still holds the share `1 − f` of their leaves, those that have not gone. On the picture raise all that is told at `q` to that power. Once they have all gone `s(p)` stands alone, as it does for a model that casts no shadow.
   - If the crown's own picture stands beyond the plane, look where step 7 says all the same: that cascade then tells no shade, neither that of the crown's own square nor a hill's.
10. A leaf that [thinning](/algorithms/aggregate-thinning.md) has made larger is lit from where it stood before it grew: it stands for leaves that were in the shade.

# Invariants

- The light that all the eyes get from each sun stays that of the model for a hot spot up to 40° wide: tested to 5% on a ball of leaves turned every way. A wider one gives them a little more, the more so the darker the place: by calculation 8% at 80°, the widest it may be, where a twentieth of the light gets in.
- An eye that looks along the sun's rays gets all of the light.
- Four bytes a cell: 131 kB for each variant of a model, whatever its triangles.
- Without shadow maps the crown keeps its own shade, as when [frame pacing](/techniques/frame-pacing.md) turns them off on a slow machine.
- No pass, and one shadow lookup for each sun as before, wherever the shade comes from.
- What the shadow map holds shades a crown whoever tells the crown's shade: a hill behind the eye, a wall before the crown or beyond it. One case was seen to let some sun through: the picture of a crown that a cascade starts in, and whose leaves are far from the middle of its box, kept up to 3% of it for a metre of the eye's way.
- A crown has the same shade of its own wherever shadow maps too coarse for its leaves start and end: tested to 1% on its picture, and to 5% on its meshes and on a picture that takes their place.
- A model that casts no shadow (`Scatter::shadows`) is in the shade of its own leaves all the same, near by as far off.

# Cost

One read of a 32³ texture for each pixel of leaves, wood or pictures, near or far. Then two exponentials, an arc cosine and a power for each sun whose shadow map is coarse or missing there, and on a picture for each lamp near by too. A second read, for the few crowns that a near plane crosses, with one exponential and two powers more. At load it shares its depth drawings with the [crown pictures](/algorithms/crown-pictures.md), where the model has some. Where it has none, they are made for the shade alone. For `tree_small_02` (2.06 million triangles), on three background threads of an i5-1335U on 2026-12-30, the drawings took 1.2 s, the shade 0.5 to 0.6 s and the pictures 0.4 to 0.5 s, of [3.3 to 3.4 s](/algorithms/crown-pictures.md#cost) in all. Each of these times is logged at `debug`.

In the grove timed with the [crown pictures](/algorithms/crown-pictures.md#cost), thinned piece by piece, at T2's settings with 720 lines, reading the shade added no more than 3% to the main pass of an Iris Xe: ×0.99 to 1.03 in two rounds of two places, on 2026-12-30, each main pass counted against the shadow maps of its own frame[^own].

# Failure modes

- **Long thin models.** Four numbers tell a function that goes one way across the sphere. A hedge of 6 × 1.5 × 1 m, with 4 m² of leaves to the cubic metre, lets in much less light along its length than across: told 0.31 for a true 0.10 with the sun along it, and 0.32 for 0.26 with the sun 20° from there. `shrub_04`, four times as long as it is deep, is told 0.65 for 0.42 with the sun along it. A port of steps 1 to 5 to Python, which is not in the repository, gave these figures on 2026-12-29[^own].
- **Shade between branches.** A cell of a tree 6 m tall is 20 cm wide: the shade of one branch on the next is told, that of one leaf on the next is not. Near by, that is the shadow map's part. Dense needles show it: 89 m off under a high sun, `fir_sapling_medium` sends 7 to 11% more light than with shadow maps of 0.6 cm a texel, and 9 to 10% of it is dark where 23 to 25% is.
- **A crown that turns into its picture just where a cascade ends**, for an eye that looks at the sun to within some 5°. The shadow map there lacks the leaves that have gone, and those that are left are lit through the gaps: the whole crown sent up to ×1.14 of its light, for a metre of the eye's way. No mesh knows whether a picture comes after it, or a coarser mesh whose leaves the map holds.
- **Movement.** The grid is made for the model at rest. A leaf that is moved reads the shade of the place it has come to, in a crown that has not moved. In osage, what a skeleton or morph targets move is left out of a model that is placed many times, with a warning.
- **Textures that the processor cannot read**, compressed for graphics cards or held by a card alone. A variant that takes its colour from one gets no grid, and a warning. Its shade is then the shadow map's, however coarse.
- **Lamps.** On a mesh the grid tells the shade of suns alone: a lamp gets through the crown as far as its own shadow map lets it. On a picture the lamps near count as suns.
- A pixel far off holds sunlit and dark leaves, as many as in the crown: its light is right, and it lacks the darkest and the brightest pixels of a crown drawn with many samples.

# Alternatives

Compared on 112 pairs of an eye and a sun at which nothing had been fitted, against the lit leaves counted one by one. Each method drew its constants from the same model. "Light" is the error of the whole crown's light, root mean square, over the light: first with the sun within 60° of the eye, then further. "By place" is the error for each place of the picture, in the same order[^own]. The program that compared them is not in the repository.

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

The strongest of the others is a constant and a vector for each place, as Unity's tree shader keeps them at each vertex[^unity], or two bands of spherical harmonics as Franzke and Deussen keep them on billboards[^franzke]. This one takes as much memory. On trees it divides the error by 1.4 to 2 where the sun is behind the eye, and changes little elsewhere. The hot spot does that; the logistic function alone brings next to nothing. Place by place it is 3 to 7% better with the sun within 60° of the eye, 1 to 2% further.

- **Eight depths a leaf**[^boulanger] was made for light from everywhere, with a leaf density that is even over the crown. Its paper gives 7.5% of error for the direct sun against Monte Carlo, on its own trees. Fitted here to share a cell's leaves, it is darker than the truth by 6 to 28%.
- **Depth from the point where the ray enters the crown**[^bruneton], with one density for the tree, and a hot spot that ends as an exponential. The way to look up the shadow map at the edge of the crown comes from there, and the shape of the hot spot.
- **Visibility by direction in each voxel**[^zhou], in wavelets: the closest in idea, for pictures made offline. A forest takes 5 GB.
- **Cube maps of visibility at the corners of each branch's box**[^meyer]: 48 MB for a thousand trees, and models made of repeated branches.
- **[Exposure from the insertions of a crown](/algorithms/canopy-light.md)**, osage's own for generated trees in the browser: how many leaves stand towards one sun, found where each is attached, and painted into its tint when the tree is built. Nothing to read when it is drawn. A sun that moves needs the tree built anew, and there is no hot spot. It was not run here.
- **A finer cascade**: 4 cm of texel over 80 m would take some twenty times the memory of the second cascade at T2, whose texels are 18.5 cm for a view of 60°, and twenty times as many texels to fill.

# Oracle

`cargo test -p osage-props --lib shade` checks a ball of leaves turned every way: over 75% of the light on the sun's side, under 25% on the other, the light over all the eyes to 5% for three widths of the hot spot; that wood finds its outer side; that an eye along the rays sees lit leaves; and that a leaf alone is lit.

With `-- --ignored`, and `VK_DRIVER_FILES` set to SwiftShader's driver, it also draws a leaf in a crown whose cells all tell the same, turned and at twice its size. Under four suns, before the leaf and behind it, without shadow maps and with one of 16 cm a texel, the leaf must get the share that the formula tells, to 0.01. A board in the crown must change nothing. One before the crown must leave the leaf dark, and so must one behind the eye, from where the sun's ray leaves the crown beyond the near plane of the map. Eight centimetres past the start of a second cascade, whose texels are ten times as wide, the leaf must not stand in its own shadow; nor one and two centimetres past it when it is turned 46° from the sun, where the first cascade tells nearly all of the shade; nor three millimetres past it. All of it passed on 2026-12-30. The board behind the eye let the sun through with the lookup let beyond that plane. The leaf stood in its own shadow with the lookup brought back behind it and, aslant, kept .74 and .94 of its light with no offset across the rays. Three millimetres past the start it kept .003 with the lookup brought to a hair before the plane, which is behind the leaf there.

Another drawn test looks at crowns of 4 m where one of two cascades starts or ends, whose texels are 11 and 22 cm wide, for an eye that looks straight away from the sun, at five distances, then at it, at seven. Most stand 36° aside. A picture that takes the place of leaves which still cast their shadow is drawn where it does: at four distances near by, and at four far off. Each crown must send the light that it does without shadow maps; and, seen away from the sun, with a hill behind the eye at most 4% of what it does without the hill. On 2026-12-30:

| | Light, over that without shadow maps | Tested to | By two earlier rules |
|---|---|---|---|
| Leaves | ×0.97 to 1.04 | 5% | ×1.02 to 1.43; ×0.97 to 1.03 |
| Leaves 4° aside, away from the sun | ×0.98 to 1.01 | 5% | ×0.98 to 1.07; ×0.94 to 1.01 |
| Leaves that cast no shadow | ×1.00 | 1% | ×1.19 to 2.05; ×1.00 to 1.60 |
| Picture | ×1.00 | 1% | ×1.00; ×1.00 |
| Picture of a lopsided crown | ×1.00 | 1% | ×0.73 to 1.00; ×1.00 |
| Picture that takes the place of the leaves near by | ×0.97 to 1.00 | 5% | ×0.81 to 0.98; ×0.97 to 1.00 |
| The same far off | ×0.99 to 1.04 | 5% | ×0.83 to 1.00; ×0.99 to 1.04 |
| The same near by, for leaves that cast no shadow | ×1.00 | 1% | not drawn |
| What a hill leaves of it, at most | 3% of the lopsided one, none of the others | 4% | 6%, and 1 to 2% of the others; as now |

The first of the earlier rules lowered `m` to as much of the way as lies before the plane, and left Bevy's offset. It let more light in for two reasons: the box is longer than the crown, so that less of the way than of the leaves lies before the plane; and what stands within the offset, 0.3 to 0.6 m, was told by neither. It let less in on pictures: the crown's own square could stand nearer the sun than the place looked up from, and a picture took all of its shade from the grid while the map still held some of the leaves. The second divided by `s(q)`, hot spot included, and told a crown that casts no shadow as if the map held it.

`crown walk` draws the tree at sixteen samples a pixel, 60 m off, turned by 0, 30 and 90°, under four suns. The reference is the whole mesh with shadow maps of 0.4 cm a texel. The shadow maps under test have texels of 27 cm.

The light that the crown sends, over the reference's: the mean of the three turns, and the least and the most of them.

| Sun | Whole mesh: map alone | with this shade | Thinned: map alone | with this shade | Its picture |
|---|---|---|---|---|---|
| High, behind the tree | ×1.44 | ×1.00 (1.00–1.01) | ×1.44 | ×0.99 (0.96–1.01) | ×0.98 (0.96–1.02) |
| Behind the eye | ×1.29 | ×1.03 (1.01–1.05) | ×1.28 | ×1.00 (1.00–1.00) | ×1.01 (0.94–1.07) |
| On the side | ×1.28 | ×0.99 (0.95–1.05) | ×1.26 | ×0.97 (0.94–1.03) | ×0.96 (0.94–0.99) |
| Low, behind the tree | ×1.48 | ×1.03 (0.96–1.12) | ×1.42 | ×0.98 (0.89–1.14) | ×1.01 (0.94–1.14) |

T2's second cascade has finer texels, 18.5 cm. With 20 cm the thinned crown still sends, by the map alone, ×1.37, 1.23, 1.24 and 1.38 under the same four suns (drawn by the processor on 2026-12-28).

The table was drawn by an integrated graphics card (Intel's Iris Xe) with 720 lines: the shade told by the crown on 2026-12-30, by the code here; the references and "map alone", where nothing is asked of the crown, the day before. SwiftShader had given the same on 2026-12-28, to 0.04[^own].

# Reuse

Engine-independent: a grid of four bytes a cell, a formula of two lines, one more texture for the material. It serves any aggregate that light gets into: hedges, bushes, ivy, hay. In osage it needs no setting: a [scatter](/modules/osage-props.md) that has a `Leaf` or `Pictures` beside it gets its grid at load, once for all the scatters that show the model the same way. Beside a `Leaf`, the leaves, the wood that bears them and the pictures all read it. Beside `Pictures` alone, only the pictures do.

No grid is made for what is lit as the ground it grows from, nor without `LeafPlugin`, nor at T4 or under traced light.

[^boulanger]: Boulanger et al. 2008
[^bruneton]: Bruneton and Neyret 2012
[^franzke]: Franzke and Deussen 2005
[^zhou]: Zhou et al. 2025
[^meyer]: Meyer et al. 2001
[^unity]: Unity Technologies, built-in shaders
[^own]: osage design
