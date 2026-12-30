---
type: Algorithm
title: Aggregate thinning
description: Draw a crown with fewer, larger leaves as it draws away — in two steps of nested subsets, or piece by piece, so that nothing jumps and as much of the sky stays hidden.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/lod.rs
licence: MIT OR Apache-2.0
status: draft
tags: [level-of-detail, vegetation, geometry]
sources:
  - id: cook
    resource: https://doi.org/10.1145/1276377.1276476
    title: "Robert L. Cook, John Halstead, Maxwell Planck, David Ryu, Stochastic Simplification of Aggregate Detail, SIGGRAPH 2007"
  - id: remolar
    resource: https://doi.org/10.2312/egs.20021034
    title: "Inmaculada Remolar, Miguel Chover, Oscar Belmonte, José Ribelles, Cristina Rebollo, Geometric Simplification of Foliage, Eurographics 2002, short presentations"
  - id: nanite
    resource: https://dev.epicgames.com/documentation/unreal-engine/nanite-foliage
    title: "Epic Games, Nanite Foliage"
  - id: origin
    resource: https://github.com/bevyengine/bevy/issues/27204
    title: "Bevy, Directional light shadows resolve VisibilityRange from the wrong camera, 2026-12-25"
  - id: own
    resource: "osage's own design and measurements, 2026-11-11 and 2026-12-26 to 2026-12-30"
    title: osage design
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-30T04:57:10Z" }
---

# Problem

A tree from a scan library is half a million triangles of needles or leaves. Seen from fifty metres it needs a fraction of them. Simplifying it like a solid — merging nearby vertices, collapsing edges — merges each needle into nothing: the crown goes bare and speckled, and the tree reads as a wire sculpture.

# Idea

Keep each small piece with probability `k` and grow retained
pieces by `1/√k` around their own centres. Under uniform sampling,
each retained area is multiplied by `1/k`, preserving the sum in
expectation[^cook]. Overlap and orientation still determine
how much sky the crown hides.

There are two ways to use it.

- **In two steps.** A mesh gives way to a coarser one through a dithered
  fade. The material needs to know nothing of it. The steps show: most of
  the pieces go in one fade.
- **Piece by piece**, for a crown drawn with
  [leaf light](/algorithms/leaf-light.md). Every piece has a rank. It
  shrinks away on its own at the distance that its rank gives, and the
  others grow meanwhile. A coarser mesh then takes over where it shows the
  same thing.

# Method

## In two steps

1. Assign [piece labels](/algorithms/piece-labels.md) in first-vertex order across texture seams. Share the labels, bounds and seeded values between the two extractions. Start each extraction from the source mesh.
2. Keep pieces spanning at least 10% of the mesh's longest side intact. Require at least 64 smaller pieces with three or more vertices and nonzero extent. Copies of an unused position cannot contribute to that count (D-1121).
3. Compare a hash of the piece number and the seed with `k`. Use the same seed at both levels to take nested subsets.
4. For a selected small piece with box centre `c`, move each position `p` to `c + (p − c)/√k`. Retain normals, texture coordinates, vertex colours and tangents.
5. Renumber selected vertices in order. All corners of a triangle belong to the same piece. Check that at least one retained triangle belongs to a small piece.
6. If the selection has no small triangles, keep the preceding mesh handle. Skip any remaining coarser selection. Reserve vertex clustering for meshes unsuitable for thinning.

An unprotected aggregate requests 15% and 3% subsets, starting at 4% and 15%
of its visible distance[^own]. Each fades in over the last tenth of that: the
first from 18 to 20 m, in a scatter seen up to 500 m. The handle fallback in
D-1120 preserves those distances. Direct callers of `lod::thin` receive
`None` if no small triangle survives.

## Piece by piece

In osage a `Leaf` beside a scatter asks for this, where the scatter has
levels of detail and is seen up to a distance. Every mesh of its model with
64 small pieces or more then thins so, twigs as well as leaves. Without a
`Leaf` or the `LeafPlugin`, at T4 and under traced light, the two steps
above stay. They also stay for what is lit as the ground it grows from, and
for a part whose material leaf light cannot draw, such as a blended one.

1. Find the pieces by the same [labels](/algorithms/piece-labels.md) and
   the same limits as in two steps. Those above 10% of the mesh's longest
   side stay as they are. Count the small ones as the `n = (Σa)² / Σa²`
   equal ones that they amount to, with `a` the area of each: ten large
   leaves among a hundred crumbs are ten. If `n` is under 64, thin in two
   steps or not at all. The next two steps put the small ones in the order
   in which they leave.
2. Follow Morton's curve, which takes the bits of the three coordinates in
   turn, through the crown laid in a cube: neighbours on it are mostly
   neighbours in the crown. Number the small pieces along it from 0, and
   cut the row in runs of about 64. Give each piece two numbers from 0
   to 1. One is the van der Corput number of its place in the row: the bits
   of that place read backwards, as a fraction. The other is
   `(l / 0.1 L)²`, with `l` the longest side of the piece and `L` that of
   the mesh. Sort each run by the larger of the two, then by the first. The
   last in that order goes first. The van der Corput number spreads the
   pieces left along the run. The other has long pieces go sooner: grown as
   the others are, they would stick out of the crown.
3. Every run is to keep the same share of its own area at any time, so that
   no branch thins before another, whatever its pieces. A draw by lot
   leaves some bare. So give each piece `(a + q·p) / A`, where `A` is the
   area of its run, `a` that of the pieces of the run that go after it, `p`
   its own, and `q` the van der Corput number of the run's place among the
   runs. Sort the pieces of all runs by it: the highest goes first. Without
   `q` all runs would lose a piece at once.
4. The rank `r` of a piece is the area of the small pieces that go after
   it, over the area of all of them. The pieces of rank below `u` hold the
   share `u` of the area, whatever their sizes. Write into each vertex its
   piece's rank and centre, the centre told in the mesh's box, on 16 bits
   each: 8 bytes. Rank 1 is for the pieces that stay.
5. At `d` metres from the eye to the mesh's own origin, by which its levels
   change too, a share `u = max((s/d)², least)` of the area is left, about
   as many pieces to a pixel at any distance. The first piece is gone at
   `s`, and began to shrink at `√(1 − φ)·s`. The vertex shader scales a
   piece about its centre by `√clamp((u − r)/(φu), 0, 1) · m^(−β/2)`. The
   first factor shrinks it to nothing over the last `φ` = 25% of the share
   that keeps it. In the second, `m` is the mean area left before growth:
   with `w = min(u − φu, 1)` and `v = min(u, 1)`,
   `m = w + (v − w)(2u − w − v) / (2φu)`.
6. Find `β` at load. With `β` = 1 the area stays the same, but fewer and
   larger pieces overlap less and hide more sky. Project the small pieces
   along the three axes of the crown's box, 384² rays each, and look for
   the `β` with which a tenth of the area, or `least` if that is more,
   hides as much as all: four evaluations of a secant. Leaves of the library's `tree_small_02` get
   0.89, its twigs 0.97.
7. Make coarser meshes of the pieces of rank below 0.4, 0.16, 0.064 and
   0.02, each with those that stay. The last share is also `least`, unless
   `24/n` is more, with the `n` of step 1. Then `least` is `24/n`, and the
   coarser meshes are one of that share and those of the shares of which
   seven tenths are above it. A mesh takes over where `u` is its share:
   there the finer one has shrunk every other piece to nothing. Grow its
   pieces beforehand by the `m^(−β/2)` of that share, and have the shader
   divide its scale by as much. The ranges are abrupt and need no dither.
8. Thin the crown by the same function in the vertex shader of the shadow
   maps, and of a pass that draws depth first. A shadow map measures `d`
   from the place that its levels of detail are chosen from. That must be
   the eye's, so that the shade thins as the crown does. Bevy 0.20 takes
   the entity marked `ShadowLodOrigin`, or else a camera that draws to the
   window, which may be an interface's[^origin]. Mark the eye's, as osage's
   `OsageCamera` is.
9. Light a grown piece where it stood before it grew: it stands for others
   that were deeper in the crown.

A scatter sets `s` so that 40% of the area is left at 4% of its visible
distance, where the first coarser mesh takes over as in two steps: 12.65 m
for one seen up to 500 m, whose crowns are whole up to 10.95 m. If `least`
is over 0.28 there is one coarser mesh, which takes over a little further.
Anything that reads a coarser mesh without the shader finds its pieces
already grown.

## Parts kept whole

A scatter can bypass thinning and clustering on structural material slots with `KeepGeometry` (D-1261). Nothing coarser is made of those primitives, whichever way the others thin. They retain one level until the last distance fade, or until a [picture of the model](/algorithms/crown-pictures.md) takes over.

A picture shows the whole model, so it replaces the kept parts too. Beside a `Leaf`, the leaves and twigs of a kept mesh go [one by one](/algorithms/crown-passage.md) while it comes, by their ranks, if the mesh has 64 small pieces or more. Before that none of them thins: their `s` is 1 000 km. A trunk, and leaves of fewer pieces, have no ranks. Where another mesh of the model goes one by one, they stay whole until the picture is all there, then go by the renderer's dither, over half as long again. In a model where none does, as without a `Leaf`, every part goes by that dither while the picture comes.

# Invariants

In two steps, the surviving pieces are repeatable with a fixed seed.
A coarser level can reuse the same mesh. A surviving trunk alone
cannot validate a crown. Neither the sampled count nor projected
area is guaranteed for an individual tree.

Piece by piece:

- The order in which pieces leave comes from the mesh alone, without a seed.
- The pieces of rank below `least` never leave, until a picture of the model
  takes over or the scatter ends: over the last tenth of its distance every
  piece shrinks to nothing. Until then the pieces above 10% of the mesh's
  size are neither moved nor removed.
- Before the first piece shrinks, every vertex is the model's own, to the
  bit.
- As a crown thins, no piece loses more than a tenth of its full area while
  the distance changes by 1%. It goes faster only in the end, over the last
  tenth of the scatter's distance or while a picture comes.
- Where a coarser mesh takes over, both show the same pieces in the same
  places: to a tenth of a millimetre, in the test's crown 10 m wide.
- Small pieces may outgrow 10% of the mesh's size. Over 18 meshes that thin,
  from nine models of the library, the longest piece is on average 1.0
  times that size with 40% of the area left, 1.2 times with 16% and 1.6
  times in the last mesh. There the twigs of `island_tree_01` reach 2.7
  times. This was measured in the meshes that the code makes, on
  30 December 2026.

# Cost

In two steps, the loader computes the labels once per mesh and scans
the vertices and triangles for each density. On 28 December 2026 on a Core
i5-1335U, the [preparation comparison](https://github.com/smichea/osage/blob/main/research/25-aggregate-levels.md)
found a median 65.4% saving on 19 large two-level aggregates.
This CPU measurement has no drawing resolution. A fallback reuses
the preceding mesh. It can cost more triangles per draw than a
trunk alone.

For the kart race view at T3 settings on Iris Xe at 2560 × 1440 on
11 November 2026, the [render bench](/oracles/render-bench.md)
measured about 127 ms per frame with vertex clustering, 165 ms
with levels kept at 20% and 4% from 6% and 25% of the distance and
126 ms with the current fractions, in two steps. Those frame times
precede the preparation change.

Piece by piece, on 30 December 2026, the same card took ×1.09 to
1.14 of the time of two steps for a frame of the
[grove timed with the crown pictures](/algorithms/crown-pictures.md#cost),
the shadow maps above all. With pictures of its far trees it took
less than in two steps.

Piece by piece, `tree_small_02` (1.94 million triangles of leaves, 95 000 of twigs) gets the meshes below: triangles drawn from each distance on, for a scatter seen up to 500 m. The last columns are means over trees spread evenly on the ground. The trunk, 28 293 triangles up to 75 m either way, is not counted. The counts are those that the code told on 30 December 2026.

| | 20 m | 32 m | 50 m | 75 m | 89 m | 20 to 32 m | 20 to 50 m | 20 to 80 m | 0 to 500 m |
|---|---|---|---|---|---|---|---|---|---|
| Two steps | 315 000 | 315 000 | 315 000 | 74 000 | 74 000 | 315 000 | 315 000 | 284 000 | 83 000 |
| Piece by piece | 835 000 | 354 000 | 176 000 | 167 000 | 74 000 | 817 000 | 492 000 | 281 000 | 83 000 |

So the budget is the same over the whole distance, spent nearer the eye, where thinning used to show. A place with many trees between 20 and 50 m draws 1.6 times as many. Along a road, where trees do not grow in number with the distance, it is 1.2 times as many from 20 to 80 m.

By calculation, the tree's meshes go from 148 to 233 MB, in the processor's memory and in the graphics card's: the coarser meshes hold 0.69× the finest one, instead of 0.19×, and each vertex takes 8 bytes more. Vertex compression, which Bevy has, would bring them to about 138 MB. It waits for this module, [traced light](/techniques/ray-traced-light.md), [tree cards](/algorithms/tree-cards.md) and [crown pictures](/algorithms/crown-pictures.md) to read compressed vertices; a crown's meshes can be compressed once its coarser ones and its pictures are made.

On the branch where this code was written, making the meshes took about 3 s of one thread for this tree, on a busy i5-1335U on 26 and 27 December 2026. The code here finds the pieces in another way and has not been timed. Beside a `Leaf` the work is done [in the background](/algorithms/crown-pictures.md#cost).

# Failure modes

- A tree whose needles are modelled joined to their twig has large pieces, which are kept whole, and the level stays heavy. In a Poly Haven pine sapling of 142 000 triangles, 35 of the 9 115 pieces are large and hold 20 000. Two steps bring it to 38 000 and 23 000, not to 3% of it. Piece by piece its last mesh has 24 000.
- Disconnected structural pieces such as branch tubes may pass the
  small-piece test. A piece grows about its centre, so its base leaves what
  held it. For `tree_small_02` at twice its size, seen at 720p over a field
  of 60°, the base of a leaf of median length moves by 0.8, 1.2 and 1.4
  pixels at 20, 32 and 50 m, against 2.1, 1.3 and 0.8 in two steps; that of
  such a twig by 5, 8 and 9 pixels, against 12, 7 and 5. This is computed
  from the lengths of all the pieces. Piece by piece those left move less,
  since the longest go first. Growing a piece from where it is attached would
  avoid it, but a scanned model does not say where that is. Keeping the
  original mesh with `KeepGeometry` avoids it at the full geometry cost.
- Grown pieces become visible as such up close: long needles look like strands. The levels must start where a piece is about a pixel wide.
- A plant of few pieces cannot thin far. With 2% of its area, a bush of `shrub_02` that has 138 small pieces kept five, up to 35% of its size long. In the kart's bench, on 29 December 2026, they showed as a few pale strokes. It now keeps 33, of 16% at most, and 5 600 of its 9 200 triangles instead of 4 600. The other three bushes of that model have fewer than 64 small pieces, and are simplified as solid things are.
- Thinning keeps the crown's coverage, not its contrast: where a pixel is the mean of several pieces, fewer of them even out less. Cook et al. also adjust the colour of the kept pieces for that, which this does not.
- In two steps, both meshes cast their whole shadow while one fades into the other: Bevy fades them in the picture, not in the shadow maps. Under `tree_small_02` and a high sun, on the way to the tree, the shade reaches 6% more than the whole mesh's where the fade begins, and falls back at once where it ends, 2 m closer. Piece by piece there is one mesh at a time, and the shade stays within 1.5% of the whole mesh's.
- Piece by piece, in a scatter seen up to 500 m, a crown thins from 11 m on, where two steps draw it whole up to 18 m. Between the two its outline differs from the whole mesh's where it did not before.
- A shadow map given another place than the eye's to measure from draws another share of the crown than the picture does, or none of it[^origin]. Bevy 0.20 has one such place for all eyes. On a split screen it is the first of the marked cameras in Bevy's own order of entities, normally the one spawned last, and the shade in the other views is wrong in this way.
- `m` has to be written as that product. Written as the difference of two
  squares it comes from, it is no longer 1 where nothing thins if a graphics
  card fuses one square with the subtraction, as many do: in 32 bits, −400
  at 10 m for a mesh told not to thin (`s` = 1 000 km), whose leaves are
  then lost. The product is exactly 1 there, however its operations are
  fused. Drawn by the processor the two forms agree: only a card would show
  it.
- `β` is found once, for one share of the area, and used for any other. It serves a crown whose leaves are spread alike everywhere.

# Alternatives

Growing the pieces left, to keep the area of all, goes back to Cook et al.[^cook] and, before them, to leaf collapse, which replaces two leaves by one of about their area[^remolar]. Nanite used to give the area it removed back to the triangles that remained; Nanite Foliage now turns distant foliage into voxels, which was not tried here[^nanite]. These keep the area; the calibration above keeps what it hides. In this repository, [area-stratified foliage](/algorithms/grenelle-leaf-patches.md) replaces a crown by a fixed budget of squares of equal area, baked offline: one level, for trees on a river bank. Trees generated for the browser change [a whole shoot at a time](/algorithms/tree-transition.md), which stays on its branch: the model has to say where its shoots are.

One sequence for the whole crown, in place of runs of 64 pieces, was tried first. It let a part made of long pieces thin before the others: with 2% of its area left, the library's `pine_sapling_small_c` kept 2.2 times its share in the top fifth of its height and half of it just below. In runs it keeps 1.1 and 0.9 times its share. Both were computed again from the model on 29 December 2026.

Vertex clustering (the same module, for solid things); error-driven edge collapse, which keeps a silhouette but not a crown's transparency; impostors — a tree rendered beforehand from several sides into a texture and drawn as a card — far cheaper beyond a hundred metres, at the price of a texture per tree. [Crown pictures](/algorithms/crown-pictures.md) are such impostors, and take over from a thinned crown by [the order in which its pieces leave](/algorithms/crown-passage.md).

# Oracle

Run `cargo test -p osage-props --lib`. For a grid of 64 small
squares, with and without a trunk, the scatter seed keeps seven
at the middle level and would keep zero at the last. Check that
both levels use one handle. With the trunk this draws 16 triangles
at distance, up from two bare trunk triangles and below 130 at full
detail. Other checks count both seeded subsets on 2,500 pieces, keep the
source at both levels if the first selection is empty and distinguish
a solid with coincident unused vertices from an aggregate.
These are geometry checks, without a claim about screen coverage.

Piece by piece, the tests check that the area stays the same at any
distance with `β` = 1, with leaves of one length and with leaves of two;
that the longest go first; that no piece jumps; that where a coarser mesh
takes over, it shows the same pieces in the same places as the finer one;
that the pieces left are spread as all of them are, and that a branch of
long leaves keeps as much as one of short leaves. On a crown of 6 000 leaves
in 100 tufts, half to a twentieth of the leaves hide as much of the sky as
all, to 3%; at the same area a twentieth would hide over 1.2 times as much.
Another test checks that a part kept whole beside a `Leaf` has one mesh at
any distance, and that its vertices are told their ranks only if a picture
is to come. Two more check how many leaves are left at the least, for crowns
of 70 to 3 200, and that crumbs among them change nothing.

The pictures come from `crown walk`, an example of osage-props;
[leaf light](/algorithms/leaf-light.md) has the scene. Its ways
`solid-levels`, `leaf-levels` and `leaf` are two steps, piece by piece and
the whole mesh. The tables are for `tree_small_02`, drawn at twice its size
(9 m tall). They give the sky the crown hides, over what the reference's
hides, and how far its outline is from the reference's. That is the coverage
that differs, missing and extra together, over the reference's coverage.
First against the whole mesh with the same leaf light at sixteen samples a
pixel. The three ways compared have 720 lines and one sample a pixel.

| Eye at | Hidden: two steps | piece by piece | whole mesh | Outline off: two steps | piece by piece | whole mesh |
|---|---|---|---|---|---|---|
| 50 m | ×1.058 | ×1.004 | ×1.007 | 0.32 | 0.35 | 0.25 |
| 32 m | ×1.051 | ×1.000 | ×1.004 | 0.31 | 0.31 | 0.22 |
| 22 m | ×1.051 | ×1.003 | ×0.997 | 0.31 | 0.28 | 0.20 |
| 14 m | ×1.000 | ×0.996 | ×1.000 | 0.18 | 0.22 | 0.18 |

Then against the whole mesh at one sample a pixel, too:

| Eye at | Hidden: two steps | piece by piece | Outline off: two steps | piece by piece |
|---|---|---|---|---|
| 100 m | ×1.176 | ×1.025 | 0.43 | 0.45 |
| 75 m | ×1.127 | ×0.960 | 0.45 | 0.38 |
| 20 m | ×1.053 | ×1.002 | 0.31 | 0.25 |
| 18 m | ×1.005 | ×0.996 | 0.02 | 0.24 |
| 14 m | ×1.000 | ×0.996 | 0 | 0.17 |
| 10 m and closer | ×1.000 | ×1.000 | 0 | 0 |

Where the first coarser mesh takes over, at 20 m, the same frame drawn with
it and with the finest mesh, which the shader alone then thins, differs by
48 pixels of 921 600 at most. Four of them at most differ by more than one
level in 255.

Two steps draw the whole mesh up to 18 m, and 15% of the leaves at 50 m,
where piece by piece draws 6% of their area: there the outline is a little
worse, for about half the triangles. At 22 m it is a little better, for 2.7
times as many.

Both tables were drawn by an integrated graphics card (Intel's Iris Xe) on
30 December 2026, by the code here, and the reference at sixteen samples
the day before. What is told of the frame at 20 m was drawn by the
processor (SwiftShader) the days before that, by the branch this code
comes from[^own].

# Reuse

Engine-independent: any mesh of many small pieces — grass, leaves, hair cards, gravel — in any renderer. Piece by piece also needs a vertex shader of its own, in the picture and in the shadow maps.

[^cook]: Cook et al. 2007
[^remolar]: Remolar et al. 2002
[^nanite]: Epic Games
[^origin]: Bevy issue 27204
[^own]: osage design
