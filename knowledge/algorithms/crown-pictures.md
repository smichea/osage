---
type: Algorithm
title: Crown pictures
description: Show a far tree as a picture of itself made at load from 25 sides, that hides as much of the sky and sends as much light as its leaves do, wherever the eye and the sun are.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/pictures.rs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, impostor, level-of-detail, lighting]
sources:
  - id: bruneton
    resource: https://doi.org/10.1111/j.1467-8659.2012.03016.x
    title: "Eric Bruneton, Fabrice Neyret, Real-time Realistic Rendering and Lighting of Forests, Computer Graphics Forum 31, 2012"
  - id: knyazikhin
    resource: https://sites.bu.edu/cliveg/files/2019/11/Chap-02.pdf
    title: "Yuri Knyazikhin, Ranga Myneni, Pauline Stenberg, Boston University notes on radiation in canopies, chapter 2: the area scattering phase function"
  - id: ross
    resource: https://doi.org/10.1007/978-94-009-8647-3
    title: "Juhan Ross, The radiation regime and architecture of plant stands, 1981; known through the notes above"
  - id: shirley
    resource: https://doi.org/10.1080/10867651.1997.10487479
    title: "Peter Shirley, Kenneth Chiu, A Low Distortion Map Between Disk and Square, Journal of Graphics Tools 2(3), 1997"
  - id: shepard
    resource: https://doi.org/10.1145/800186.810616
    title: "Donald Shepard, A two-dimensional interpolation function for irregularly-spaced data, ACM National Conference, 1968"
  - id: karis
    resource: https://www.unrealengine.com/en-US/blog/physically-based-shading-on-mobile
    title: "Brian Karis, Physically Based Shading on Mobile, 2014"
  - id: jimenez
    resource: https://www.iryoku.com/next-generation-post-processing-in-call-of-duty-advanced-warfare/
    title: "Jorge Jimenez, Next Generation Post Processing in Call of Duty: Advanced Warfare, SIGGRAPH 2014 course: interleaved gradient noise"
  - id: wolfe
    resource: https://blog.demofox.org/2017/10/31/animating-noise-for-integration-over-time/
    title: "Alan Wolfe, Animating Noise For Integration Over Time, 2017"
  - id: castano
    resource: https://www.ludicon.com/castano/blog/articles/computing-alpha-mipmaps/
    title: "Ignacio Castaño, Computing Alpha Mipmaps, 2010"
  - id: flora
    resource: https://github.com/bevy-coven/bevy_flora
    title: "bevy_flora, impostors of trees for Bevy 0.20 (MIT OR Apache-2.0)"
  - id: boimp
    resource: https://github.com/robtfm/boimp
    title: "boimp, impostors for Bevy with a ring of views (MIT OR Apache-2.0)"
  - id: farthing
    resource: https://github.com/Azazel-Labs/farthing
    title: "farthing, relief-marched octahedral impostors and surfels, with measurements on foliage (MIT-0)"
  - id: own
    resource: "osage's own design and measurements, 2026-12-27 to 2026-12-30"
    title: osage design
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-30T04:57:10Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A hundred metres off, a crown of thirty thousand leaves covers a few hundred pixels. Thinned, it still draws tens of thousands of triangles, and at one sample a pixel it shimmers. Impostors cost two triangles, but they usually hide more or less of the sky than the tree, keep the light of one sun or need a cut-out whose edge crawls, and they show that they are flat when the eye moves.

What has to stay, from any side and under any sun, is how much of the sky the crown hides and how much light it sends.

# Idea

Draw the model at load from 25 sides. In each texel keep only what does not depend on the sun: the mean colour of the leaves seen there, and the share of the texel that they hide, as it is. Shares averaged over texels stay shares, so the crown hides as much at any distance.

Find the light when the picture is drawn. A texel holds many leaves turned every way. What they send on the mean depends on the angle between the eye and the sun alone, and is known in closed form. How much of the sun gets to them, [the crown's own shade](/algorithms/crown-shade.md) tells.

# Method

## At load

1. Take 25 directions on the upper half of the sphere: 16 on the horizon, 22.5° apart, 8 at 45°, one from above. They are the points of a 5 × 5 square laid on the half sphere, ring by ring[^shirley]; three of them surround any direction.
2. Draw the model from each at 512² points, first surface seen, with the material's own cut-out, or cut at one half if the material is blended. Fit each picture to what that side sees of the model, its width and its height apart, and leave a 64th empty along each edge. Two sides of the horizon across from one another take one drawing.
3. Average four by four, to 128² texels, then down to one. Keep the colour multiplied by the share hidden, in 8 bits of sRGB, and the share. Never cut the share and never scale it back[^castano].
4. At 32² texels keep two more things: how far what is seen stands before or behind the model's middle, and how much of it is leaves rather than wood. Where nothing is seen, take both from the texels that show something, each counted by what it hides over the fourth power of how far it is[^shepard]. A ray that looks past a branch from another side then goes on past it.
5. Of all the wood seen, and of all the leaves, keep the mean roughness, the light mirrored by one that faces the eye, how far the relief leans, and how much more of them lies flat than if they were turned every way.

Leaves are told from wood as for [the light on the meshes](/algorithms/leaf-light.md): they are the material that is named, or else each one that the model gives as seen from both sides, and as cut out or blended by its alpha.

## When it is drawn

One square a tree, turned to the eye in the model's own frame: where a place stretches the model, more along one axis than another, it stretches the square and the eye's rays with it. For each corner:

6. Find the three sides around the way to the eye and the share of each: its barycentric coordinate, squared, over the sum of the squares. The nearest counts for more, since two pictures laid over one another are a blur. Then divide each by the cosine between it and the eye: seen at a slant, a picture shows what it hides narrower than it is.
7. For each of the three, find where the eye's ray meets the plane of the picture, and how far it goes on across it for each metre of depth. Both are fractions, over the cosine `r·t` of the ray `r` and the side's direction `t`. Rays that meet leave the square each its own way, and only the numerators and the cosine change evenly across it: send those.

For each pixel:

8. Divide what step 7 sends by its cosine. In each picture follow the ray: read how far the leaves stand, go there along the ray, read again, up to three times or until the place moves by less than a 128th of the picture. If a step goes back on the last one, take a share of it: `s/(1 + min(s/l, 1))`, for a step of length `s` after one of `l` the other way. Beside a trunk the ray hops between the trunk and the air next to it; undamped, a tree seen from between two rows of sides has two trunks.
9. A ray that ends outside a picture learns nothing there, not even that nothing is hidden. Leave that picture out and share its weight between the others.
10. Sum the colours, the shares hidden and the shares of leaves. Read the first two half a size finer than the one whose texels are as large as a pixel: read between texels, a picture is softer than what a pixel sees of it.
11. For a sun at the angle `γ` from the eye, leaves turned every way reflect, of the light that a sheet facing the sun would,

    `E(γ) = 2/(3π) · (sin γ + (π − γ) cos γ)`

    and let through `E(π − γ)`. This is Ross's function for leaves turned every way[^ross][^knyazikhin], for the leaves an eye sees. Wood reflects `E(γ)` and lets nothing through. What is reflected takes the colour `b` seen in the pictures, and what comes through `min(b·t, 1 − b)`, with the `t` of [light through a leaf](/algorithms/leaf-light.md) for each colour. If sheets of normal `n` are `1 + λ·P₂(n·up)` times as many as if they were turned every way, both integrals stay closed. `P₂` is Legendre's second polynomial, and `λ` five times its mean over the area of these sheets: one for the leaves, one for the wood.
12. Add what they mirror. As many are turned as a mirror should be, whatever the angle: a quarter of Fresnel's reflectance for light that falls at `γ/2` from the sheet's normal, that is `(π − γ)/2` from its edge. Rough facets hide one another near the edge, which takes some of it, and relief gives some back. Fresnel's term rises towards the edge as far as the renderer lets it: Bevy stops it at 49.5 times what is mirrored face to face, and never above 1. The needles of the library's four conifers mirror next to nothing face to face, and so next to nothing from their edge.
13. Multiply by the crown's own shade and by the shadow map, read where the sun's ray leaves the crown. Take the sun as the renderer gives it to a white sheet that faces it, so that the atmosphere, cloud textures and lamps' fall-off count as they do for meshes.
14. Add the sky's light on both sides. For what an even sky gives by mirroring, use the one slant at which a single sheet mirrors as much as all of them[^karis].
15. Lay the picture over what is behind it by the share it hides, colours already multiplied. If the camera blends each frame with those before it, draw or drop each pixel instead, against a noise[^jimenez] that moves by the golden ratio each frame[^wolfe]: such a camera must know how all it sees moves.

In a shadow map the tree is its picture from the sun, drawn or dropped by the same noise, which stands still there. It is put behind the middle of the crown's box, by 0.15 of how far the box reaches from there, so that step 13 finds the shade of other things and not its own. It goes back along the light's own rays, for the shadow that a lamp casts of it to keep its size.

Pictures begin where a texel is as large as a pixel. Count a texel as a 124th, the empty edges left out, of the model's height, or of twice its reach from the upright line through its middle if that is more. For `tree_small_02` at twice its size, 9 m tall, it is a 124th of 10.1 m: pictures begin at 76 m with 1 080 lines over 60°, and at 51 m with 720. The [passage](/algorithms/crown-passage.md) from the meshes takes a tenth of that distance. A tree that begins to fade out of sight before the end of it keeps its meshes.

# Invariants

- What a picture hides, summed over its texels, is the same at each of its sizes.
- On each of the 25 sides, a picture read back shows the model where it stands, to 5% of what it covers. Tested on each side with a lopsided model.
- A part of a dense crown shows where its mesh does, for an eye as near as pictures start and between the sides: to a third of a texel on the mean and under two at most. Tested from six places.
- Turning the head changes nothing but the pixels it falls on: a picture depends on where the eye is, not on where it looks.
- Two triangles a tree, whatever the model.
- Without a sun, a picture sends the light of the sky that the crown does, to 5%: ×0.96 of it for `tree_small_02` at 60 m.

# Cost

For each variant of a model 2.2 MB of colours, 51 kB of distances and 131 kB of shade. For each pixel of a tree, up to three times three reads of distances and one of colours, one read of the shade, and one lookup of the shadow map for each sun. A shadow map takes the same reads of distances and colours for each of its own pixels, and so does the pass before the picture where pictures are drawn as a noise.

At load, `tree_small_02` (2.06 million triangles) takes 3.3 to 3.4 s on three background threads, a quarter of the machine's: its coarser meshes, its shade and its pictures (two runs on 2026-12-30, on an i5-1335U). The tree is placed when all of them are there. Of the main thread it takes one copy of the model, 0.21 to 0.30 s for 124 MB of meshes and 38 MB of textures, then at most 0.2 ms for each mesh it hands over, and 0.2 ms to place the tree. Meshes go over until 2 MB are spent in a frame, one at least. Bevy sends each mesh to the graphics card by itself in the next frame: the longest took 0.55 s, for the 132 MB of all the leaves, as the model did when it loaded. The times of the main thread were taken on 2026-12-28 on the same machine, with a software renderer, while other work kept the processor busy (load 19 on 12 threads): a quiet machine takes less.

A scatter with neither a `Leaf` nor `Pictures` still makes its two coarser meshes on the main thread. Those of this tree held it for 0.91 to 0.96 s, on the same machine and the same day, quieter (load 4). That work has since been [shortened](/algorithms/aggregate-thinning.md#cost), and was not timed again for this tree.

Scatters that ask for the same model, leaves, pictures and distance share all that is made, and their materials, wherever they stand. Another tint takes pictures of its own, and shares the coarser meshes. A scatter that casts no shadow has materials of its own, and shares all the rest.

An Iris Xe drew a grove of `tree_small_02` at twice its size on 2026-12-30, by the code here: one tree for 12 m by 12 m, some 860 up to 200 m from the first, at T2's settings. Milliseconds of the card for a frame, medians of three rounds of 80 frames[^own]:

| The eye, from the first tree | 14 m, 720 lines | 30 m, 720 lines | 14 m, 1 080 lines | 30 m, 1 080 lines |
|---|---|---|---|---|
| Two coarser meshes, no `Leaf` | 177 | 192 | 190 | 189 |
| `Leaf`: thinned piece by piece | 199 | 209 | 214 | 218 |
| `Leaf` and `Pictures` | 137 | 128 | 141 | 171 |
| Pictures alone | | 5 | | 8 |
| Crossed cards alone | | 7 | | 10 |

Within a round, by the median of the three, a `Leaf` alone takes ×1.09 to 1.14 of the first row, and with `Pictures` ×0.72 to 0.95. At T3's settings, 720 lines, one round gave ×1.10 and 1.17, then ×0.76 and 0.75. Two thirds of what is left with pictures goes to the shadow maps, where the near trees are drawn again for each cascade. So pictures from 25 m on, half as far, gain little more: 117 and 126 ms with 720 lines.

In the kart's bench at T3's settings, 1 280 × 720, the same card takes 87 to 98 ms a frame with a `Leaf` and `Pictures` beside its trees and bushes, for 126 to 135 without and 136 to 143 with a `Leaf` alone. These are four, four and three runs, in a copy: the kart asks for neither yet.

Dense woods far off are another matter. The kart's at T2, some 20 000 trees as crossed cards, make its frame last 31 ms at 1 632 × 918; as pictures in the same places, 67 ms (two runs of each, on 2026-12-29 and 30). Pictures laid over one another write no depth: each is shaded in full, however many stand before it.

# Failure modes

- **Between the rows of sides.** From the horizon to the next row there are 45°. An eye 20 to 30° above a tree sees ghosts of its low branches: from 23 to 32° up, at two turns, a picture hides ×0.96 to 1.00 and ×0.89 to 0.91 of the sky, and sends ×0.88 to 0.95 of the light. A fourth row at 20° (49 sides) would halve that error, by calculation[^own], for twice the memory and twice that part of the load. It was neither drawn nor kept: walkers see trees from below 10°.
- **From below the horizon** a tree shows its side as from the horizon.
- **Leaves that are not turned every way in one place**, such as palms, or fir branches that all lie flat: `λ` tells the whole model only.
- **Leaves that the model gives as opaque, or as seen from one side**, as some scanned plants do. Unless their material is named they count as wood: no light comes through them, in the pictures as on the meshes.
- **Thin parts far apart in depth.** The ray finds what a picture shows in three steps, which is enough among the leaves of a crown. Before or behind a thin part that stands alone, and near the edge of a ball, it can end 1.3 to 1.5 texels aside, and show 0.7 to 1.07 of the light there.
- **What sticks out between two rows of sides** is cut where none of the three pictures holds it: by calculation 1% of most trees, and 5% of a box.
- **A place that stretches the model.** The picture is stretched too, and hides as much as the meshes to 4%. But leaves are lit as they lie in the model, and a tree pressed flat has flatter ones. At 1.5 times the width and 0.7 times the height, under a high sun, it sends ×0.80 and ×0.73 of the reference's light; at 0.7, 1.3 and 1.5 times its three sizes, ×1.02 and ×1.00.
- **Haze.** Under Bevy's atmosphere the air between the eye and a thing is added to what depth tells. Pictures laid over write none, so a camera that does not blend its frames, as at T2, sees them without that haze. By calculation they lack about 10% of the blue at 150 m, a third at 500 m and two thirds at 1 km. Distance fog does reach them.
- **Movement.** Pictures are of the model at rest. In osage, what a skeleton or morph targets move is left out of a model that is placed many times, with a warning.
- **Rectangular lamps and irradiance volumes** do not light a picture. Suns, point lamps, spots, environment maps and the ambient light do.
- **Two cameras at once.** Whether pictures are laid over or drawn as a noise is one setting for all of them: beside a camera that blends its frames, one that does not sees crowns as a still grain. In osage a camera counts as one that blends if Bevy jitters it, as its temporal antialiasing does.
- **Order.** Laid over one another, crowns must be drawn from far to near, and write no depth.
- **Ambient occlusion computed from the screen**, as at T3, darkens the leaves of the meshes and not a picture, which is flat. Where the tree above gives way to its picture, under the sky's light alone, the picture sends ×1.11 of the thinned meshes' light with 720 lines and ×1.03 with 1 440, for ×0.95 and ×0.93 without occlusion. With the sun high, behind the eye or on the side as well, it sends ×1.07 and ×1.03 on the mean. A dark conifer in front of the sky shows it most: ×1.14 on one in the kart. The Iris Xe drew this on 2026-12-30.
- **What the closed form leaves out.** Bevy's diffuse lobe is not exactly Lambert's, and normal maps lean the leaves: 1 to 3%[^own].
- **Sparkles.** A crown drawn with many samples has a few very bright pixels. A picture spreads their light evenly.
- **Few glossy leaves.** What a small bush mirrors depends on how the few leaves that shine are turned, which a picture does not tell. That of `shrub_02` sends 17 to 24% less light than the bush with a high sun behind it, and up to 12% more with the sun behind the eye.
- **Textures that the processor cannot read**: compressed for graphics cards, or held by the card alone. A variant that takes its colour from one gets neither a picture nor [a shade of its own](/algorithms/crown-shade.md), and a warning. Its meshes stay. Where a texture is lost, osage places nothing of the model, and warns.

# Alternatives

- **Z-fields**[^bruneton]: 181 views of 256² with the nearest and the farthest depth, blended three by three, with one density of leaves for the shade: the reference among published methods, and the source of steps 8 and 13. 45 MB a model, against 2.4 here.
- **Octahedral impostors** in open renderers. Those of bevy_flora[^flora] have eight sides at one height and show the nearest, with raw shares as here, and no depth: the view jumps every 45°. boimp[^boimp] has a ring of views with one step of depth, five bits for the share hidden and no smaller sizes. farthing[^farthing] marches the relief in 21 steps and cuts at one half. bevy_flora lets light through its leaves, and dims the sun by one number a texel, wherever it stands; the two others do neither.
- **Surfels**: on farthing's bush, 3 000 of them match its smallest impostor for a quarter of the memory, at 3 000 squares a plant[^farthing].
- **Crossed cards** ([tree cards](/algorithms/tree-cards.md)): 12 triangles, no search, and no light through the leaves. Those of `tree_small_02` hide ×1.21 to 1.40 as much sky as the tree, from 60 to 250 m. Most of that excess comes from three pictures that fill one another's gaps, by calculation[^own], and their optional [filtered coverage](/algorithms/filtered-cutout.md) does not take it away. They serve woods beyond the land that is walked.
- **[Directional foliage views](/algorithms/foliage-views.md)**, osage's own for the browser: twelve sides on the horizon, the two nearest blended, 1 MB a model. No search in depth, and no view from above.
- **[A shared forest atlas](/algorithms/tree-forest.md)**, osage's own for the browser: three views of each tree, two from the sides and one from above, 12 kB in all as baked and 17 to 67 kB on the graphics card, with one light factor in each texel and coverage cut by a test. It serves stands of thousands of generated trees that all differ. The pictures here serve models placed many times, under any sun.
- **Volumes and voxels**: not tried. They cost a march through the crown, or many fragments a pixel.

# Oracle

`cargo test -p osage-props --lib -- pictures sides` checks: the closed forms against sums over 40 000 leaves, for sheets lying flat, upright and turned every way; what pictures read back on each side and between sides; that a picture hides as much as the model; that a tree seen from between its sides has one trunk; and that pictures need no `Leaf` beside them.

`cargo test -p osage-props --lib -- --ignored`, with `VK_DRIVER_FILES` set to SwiftShader's driver, draws a black ball of 4 m with six coloured knobs, as meshes and as its picture, from 40 m away and from 3 to 70° up. On the mean a knob shows 0.31 of a texel from where the meshes have it. Divided at the corners of the square, in place of each pixel, step 7 puts it 0.71 away, and the test fails.

Where a cascade of the shadow map starts or ends in a crown, [another drawn test](/algorithms/crown-shade.md#oracle) holds the light of pictures and of meshes to what they send without shadow maps.

`crown walk` draws `tree_small_02`, and `crown compare` sets what it drew against the whole mesh at sixteen samples a pixel.

Both ways have 720 lines and sixteen samples a pixel, as the reference; the last row has one. The eye is 60 m away. The tree is turned by 0, 30 and 90°, which is on a side or 7.5° from one.

| | Thinned meshes | Pictures |
|---|---|---|
| Sky hidden, over the reference's | ×1.000, 1.003, 0.990 | ×0.983, 1.010, 0.995 |
| Outline off: missing and extra cover, over the reference's | 0.23, 0.27, 0.31 | 0.15, 0.21, 0.17 |
| Difference from the reference pixel by pixel, under four suns | 0.045 to 0.074 | 0.034 to 0.055 |
| Light, over the reference's, mean of the three turns: sun high, behind the eye, on the side, low (the least and the most at one turn) | ×0.99, 1.00, 0.97, 0.98 (0.89–1.14) | ×0.98, 1.01, 0.96, 1.01 (0.94–1.14) |
| Light under Bevy's atmosphere, over the whole mesh's, same suns, mean of the three turns | ×0.97, 0.98, 0.98, 0.96 | ×0.97, 0.98, 0.97, 0.99 |
| Pixels that change by over 16 levels in 255 when the eye comes 20 cm nearer, over those covered, from 62 to 56 m, high sun | 0.28 | 0.004 (0.001 down to 58.4 m, before the trunk comes in) |

The last two rows were worked out from the frames that `crown walk` keeps, by programs that are not in the repository. `crown compare` does not know the sky of an atmosphere, and [counts no pixels that change](/algorithms/crown-passage.md#oracle).

Turned all the way round by steps of 4°, at one sample a pixel, over the reference at sixteen:

| | Two coarser meshes, without a `Leaf` | Thinned meshes | Pictures |
|---|---|---|---|
| Sky hidden: mean, least and most | ×1.05 (1.02–1.08) | ×0.99 (0.96–1.02) | ×1.00 (0.94–1.02) |
| Its error, root mean square | 5.1% | 1.9% | 1.8% |
| Light sent for the sky hidden, high sun | ×0.71 (0.60–0.83) | ×0.99 (0.91–1.06) | ×0.95 (0.90–1.04) |

Between two sides a picture hides as much as in front of one, to 1%.

Other plants at twice their size, each where its picture begins with 720 lines, over the reference, turned by 0, 30 and 90°:

| Plant, eye at | Sky hidden | Light, high sun behind it | Light, sun behind the eye |
|---|---|---|---|
| `island_tree_01`, 52 m | ×0.99, 0.98, 1.00 | ×1.00, 1.04, 0.97 | ×1.03, 1.00, 0.97 |
| `island_tree_02`, 59 m | ×1.00, 1.00, 1.00 | ×0.96, 1.00, 1.03 | ×1.05, 1.10, 1.00 |
| `fir_sapling_medium`, 89 m | ×1.00, 0.99, 0.99 | ×0.99, 1.02, 1.03 | ×1.01, 1.05, 1.03 |
| `shrub_02`, 19 m | ×0.98, 1.00, 0.97 | ×0.80, 0.76, 0.83 | ×1.12, 1.09, 0.97 |
| `pine_sapling_small`, 11 m | ×1.02, 0.93, 1.01 | ×0.94, 0.88, 0.88 | ×0.86, 0.93, 0.95 |

From above, against the thinned meshes, a picture hides ×0.99 of the sky at 58° up and ×1.00 at 70°. With no sun and a lamp 8 m up, 8 m from the trunk, it sends ×1.04 of their light, and ×1.15 of the part that comes from the lamp.

The three tables were drawn by an integrated graphics card (Intel's Iris Xe) on 2026-12-30, by the code here, and their references the day before. What is told of a picture between two sides, from above and under a lamp was drawn by the processor (SwiftShader) on 2026-12-28, on the branch where this code was written. That renderer had given the same means as the tables, to 0.04.

# Reuse

Any renderer that draws a textured square: the pictures are plain textures, the light a short function. It serves whatever is made of many parts turned every way: trees, bushes, ivy, reeds.

In osage, put a `Pictures` beside a `Scatter` ([osage-props](/modules/osage-props.md)). It is told how many lines the view has, 1 080 by default, or from what distance to begin, and keeps to that once the model is placed. It needs no `Leaf`. With one, light comes through the leaves of the picture as through those of the meshes, and they go one by one while it comes. It shows the whole model: parts that `KeepGeometry` keeps whole at any distance give way to it like the others. What is lit as the ground it grows from gets no picture, and a warning.

The app needs `LeafPlugin`, which [osage-render](/modules/osage-render.md) adds at T1 to T3. At T3, whose camera blends its frames, pictures are the noise of step 15. At T4 and under traced light none are made, and the meshes stay.

[^bruneton]: Bruneton and Neyret 2012
[^knyazikhin]: Knyazikhin, Myneni and Stenberg
[^ross]: Ross 1981
[^shirley]: Shirley and Chiu 1997
[^shepard]: Shepard 1968
[^karis]: Karis 2014
[^jimenez]: Jimenez 2014
[^wolfe]: Wolfe 2017
[^castano]: Castaño 2010
[^flora]: bevy_flora
[^boimp]: boimp
[^farthing]: farthing
[^own]: osage design
