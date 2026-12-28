---
type: Algorithm
title: From a crown's leaves to its picture
description: Change a tree from meshes to a picture of itself while its leaves go one by one, with an opacity that keeps the sky it hides the same all the way.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/passing.wesl
licence: MIT OR Apache-2.0
status: draft
tags: [level-of-detail, vegetation, impostor]
sources:
  - id: bevy
    resource: https://docs.rs/bevy_camera/0.20.1/src/bevy_camera/visibility/range.rs.html
    title: "Bevy 0.20.1, visibility ranges and their ordered dithering (MIT OR Apache-2.0)"
  - id: giegl
    resource: https://doi.org/10.1111/j.1467-8659.2007.00943.x
    title: "Markus Giegl, Michael Wimmer, Unpopping: Solving the Image-Space Blend Problem for Smooth Discrete LOD Transitions, Computer Graphics Forum 26, 2007"
  - id: scherzer
    resource: https://www.cg.tuwien.ac.at/research/publications/2008/SCHERZER-2008-FSR/
    title: "Daniel Scherzer, Michael Wimmer, Frame Sequential Interpolation for Discrete Level-of-Detail Rendering, 2008"
  - id: cook
    resource: https://doi.org/10.1145/1276377.1276476
    title: "Robert L. Cook, John Halstead, Maxwell Planck, David Ryu, Stochastic Simplification of Aggregate Detail, SIGGRAPH 2007"
  - id: own
    resource: "osage's own design and measurements, 2026-12-28"
    title: osage design
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-28T22:27:00Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Somewhere on the way to a tree its [picture](/algorithms/crown-pictures.md) gives way to its meshes. Done at once, every pixel of the crown changes in one frame. Done by a grid that gives each pixel to one or the other, the grid shows: it is four pixels wide, stays on the screen while the crown moves under it, and a crown is a hundred pixels tall. Fading one in while the other fades out lets the sky through half way, since the two do not hide the same places.

# Idea

Let the leaves of the mesh go one by one, by the order that [thinning](/algorithms/aggregate-thinning.md) already gives them, and let the picture come as fast as they leave. Light that crosses a crown crosses part of the leaves, then the rest: what gets through is the product of the two. So if the leaves left would let `(1 − h)^(1−f)` through and the picture lets `(1 − h)^f`, both together let `1 − h` through at any `f`, as the whole crown does.

# Method

Take a band of distance from the eye, `[d, 1.1 d]`, where `d` is where a texel of the picture is as large as a pixel. Let `f` go from 0 to 1 across it, with the distance of the place where the tree stands, the same for all that shows it.

1. **Meshes.** A piece of rank `r` stays while `r` is under the share kept, and shrinks to nothing about its centre over the last quarter of that share. Take the share at which the pieces have `1 − f` times the area that thinning leaves them there. Where the crown has thinned that is `u(1 − f)`, with `u` the share that thinning keeps. Where it was still whole it is `8(1 − f)/7` once `f` is over 1/8, and a root before: one that had not begun to thin must lose leaves from the first step on, and as many. The others do not grow: the picture makes up for those that go.
2. **Picture.** Where it hides the share `h` of a pixel, draw it with the opacity `h/c · (1 − (1 − c)^f)`, with `c = min(h, 0.98)`. Where nothing gets through it would otherwise be there all at once.
3. **Wood.** A mesh that is one large piece, a trunk, has no rank. It stays whole across the band, then goes pixel by pixel over half as long again, behind a picture that already shows it. A large branch in a mesh that thins goes last: it shrinks about its centre over the last quarter of the band.
4. **Shadows** do the same in the sun's maps, with the distance from the eye and not from the sun. What goes pixel by pixel does not: a trunk, or a model left to the renderer's grid, casts its whole shadow until it is gone.
5. **Places of other sizes** change at other distances. Give each a band by its size, rounded to an eighth of an octave: a forest then needs a few dozen bands and not one a tree.

A model whose leaves cannot go one by one falls back on the renderer's grid.

# Invariants

- For leaves strewn at random, the sky hidden stays the same across the band. Tested to 5%, with leaves that shrink as they go and a picture of sixteen times as many, for crowns that had thinned, were about to, or were whole.
- At `f` = 0 the picture draws nothing; at `f` = 1 it is the picture, to the bit, and no leaf is left.
- Nothing depends on where the eye looks: turning the head on the spot changes no leaf.
- The band is a place in the world, not a time: walking back undoes it, and standing still in it shows nothing that moves.

# Cost

Both are drawn across the band: a square, and the meshes of that distance, of which fewer and fewer leaves are left. For the tree measured below, seen up to 500 m, they are 168 000 triangles of leaves and twigs, and 28 000 of trunk with 720 lines or 1 000 with 1 080. No pass, no buffer. Bevy keeps each range of distances that it meets as long as the application runs, and has room for 65 535 of them: hence the eighths of an octave.

# Failure modes

- **Leaves in clumps** share the same pixels more than leaves strewn at random. The crown then hides up to 4% too much on the way, on the tree measured below.
- **Parts that stand away from the model's origin** measure their distance from their own place, and change sooner or later than the picture by as much. The band is a tenth of the distance where the picture begins: a part half the model's size away is late by two thirds of a band with 1 080 lines, by a whole one with 720. A model whose one node stands aside is better scattered as a variant, which brings it to the origin.
- **A model of few pieces** (a fern) has few to take away, and they are large.
- Under a camera that blends each frame with those before, the picture is a noise of pixels, and the change is only as smooth as that noise is blended.

# Alternatives

- **Bevy's grid**[^bevy] is the strongest baseline: it keeps the sky hidden to the pixel at each of its seventeen steps, and changes fewer pixels a frame than the leaves do. What it cannot hide is itself, unless each frame is blended with those before: see its column in the table below.
- **At once**: nothing to pay, and one frame that changes everything.
- **One whole, the other laid over it**[^giegl], or both in alternate frames[^scherzer]: made for walls. A crown would hide the union of the two, 30 to 70% more than either half way if their holes do not match, and 20% more on this tree, by calculation[^own].
- **Dissolving one while the other fades in**: 20% less on this tree half way, by calculation[^own].
- **Fewer leaves and no picture**[^cook]: what the meshes do before the band. It ends with leaves larger than what they stand for.
- **Whole shoots, one at a time**, as osage's trees for the browser change from one mesh to the next: for trees generated with their branches known.

# Oracle

`cargo test -p osage-props --lib a_crown_hides_as_much_while_its_picture_comes` strews leaves at random and checks the sky hidden at seven steps.

`crown walk` walks to the tree by steps of 20 cm. Between each frame and the next, over the band:

| Lines of the view, way | Pixels that change by over 16 levels in 255, over those covered: high sun, low | Mean change, levels: high, low | The grid, levels: mean, worst | Sky hidden, over a straight way from one to the other |
|---|---|---|---|---|
| 720: two coarser meshes that fade, as without a `Leaf` | 0.27, 0.20 | 20, 18 | 0.5, 2.7 | |
| 720: thinned meshes all the way | 0.32, 0.28 | 21, 20 | 0.2, 1.8 | ×0.989 to 1.013 |
| 720: leaf by leaf | 0.24, 0.23 | 16, 16 | 0.4, 2.1 | ×0.988 to 1.029 |
| 720: Bevy's grid | 0.21, 0.19 | 14, 14 | 9.7, 13.5 | ×0.985 to 1.003 |
| 720: at once, in its one frame | 0.99, 1.00 | 55, 55 | | |
| 1080: thinned meshes all the way | 0.21, 0.20 | 15, 15 | 0.4, 2.0 | ×0.990 to 1.015 |
| 1080: leaf by leaf | 0.15, 0.15 | 11, 11 | 1.0, 2.2 | ×0.989 to 1.036 |
| 1080: Bevy's grid | 0.13, 0.13 | 10, 10 | 9.8, 13.5 | ×0.993 to 1.017 |
| 1080: at once, in its one frame | 1.04, 1.10 | 59, 62 | | |

The band goes from 55.9 to 50.8 m with 720 lines and from 83.8 to 76.2 m with 1 080, for `tree_small_02` at twice its size. The grid: how far the sixteen pixels of a square of four by four differ, on the mean over the crown, once what is around each is taken away; the worse of the two suns. Without any grid it still reads up to 2.7, by the leaves alone. Before the band, from 62 to 56 m, 0.4% of the pixels change, by 2 levels on the mean: 0.1% down to 58.4 m, where the picture stands alone, and 0.8% from there on, while the trunk comes in.

At a walking pace, 2.3 cm aside in a frame, with 720 lines, high sun and low. Here a change is the mean of the three channels, over every pixel that the tree touches. Measured as above, by the channel that changes most and over the area covered, the figures are 1.5 to 1.9 times as high:

| | Pixels that change by over 16 levels in 255 | Mean change, levels |
|---|---|---|
| In the middle of the band, 53.3 m: thinned meshes | 0.29, 0.26 | 21, 21 |
| Leaf by leaf | 0.22, 0.22 | 14, 14 |
| Bevy's grid | 0.17, 0.15 | 13, 13 |
| At 60 m: thinned meshes | 0.28, 0.26 | 21, 21 |
| The picture alone | 0.05, 0.05 | 5, 4 |

With the lighting and the smoothing of T3, at the same pace and in the middle of the band, the leaves that go change the crown less than thinned meshes do: by 1.6 and 1.5 levels a frame on the way to the tree, high sun and low, for 1.8 and 1.7, and by 4.3 and 4.2 on the way past it, for 4.4 and 4.9. Bevy's grid changes it no more there: by 1.6 and 4.0 under the high sun. What speaks against it is its mark, 1.3 levels, where leaf by leaf leaves none.

Frame by frame against the whole mesh at sixteen samples a pixel, from 62 to 46 m with 720 lines and a high sun, through picture, passage and meshes alike, the crown hides ×0.98 to 1.02 of the sky and sends ×0.94 to 1.02 of the light. The two coarser meshes without a `Leaf` hide ×1.03 to 1.07 and send ×0.69 to 0.84.

# Reuse

Any renderer where the pieces of a crown have a rank in their vertices. The formula of step 2 serves wherever something made of many small parts takes the place of something that hides as much: grass and its ground cover, rain, crowds.

[^bevy]: Bevy 0.20.1
[^giegl]: Giegl and Wimmer 2007
[^scherzer]: Scherzer and Wimmer 2008
[^cook]: Cook et al. 2007
[^own]: osage design
