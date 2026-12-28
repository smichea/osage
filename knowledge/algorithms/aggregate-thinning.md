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
    resource: "osage's own design and measurements, 2026-11-11 and 2026-12-26"
    title: osage design
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-28T22:27:00Z" }
---

# Problem

A tree from a scan library is half a million triangles of needles or leaves. Seen from fifty metres it needs a fraction of them. Simplifying it like a solid — merging nearby vertices, collapsing edges — merges each needle into nothing: the crown goes bare and speckled, and the tree reads as a wire sculpture.

# Idea

Keep each small piece with probability `k` and grow retained
pieces by `1/√k` around their own centres. Under uniform sampling,
each retained area is multiplied by `1/k`, preserving the sum in
expectation[^cook]. Overlap and orientation still determine
how much sky the crown hides.

Two ways follow. **In two steps**, a mesh gives way to a coarser one
through a dithered fade. **Piece by piece**, for a crown drawn with
[leaf light](/algorithms/leaf-light.md): every piece has a rank, shrinks
away on its own at the distance the rank gives, and the others grow
meanwhile. A coarser mesh then takes over where it shows the same thing.

# Method

## In two steps

1. Weld coincident positions across texture seams and join the corners of each triangle with a union–find. Each connected set is a piece.
2. Keep pieces spanning at least 10% of the mesh's longest side intact. Require at least 64 smaller pieces with three or more vertices and nonzero extent. Copies of an unused position cannot contribute to that count (D-1121).
3. Compare a hash of the piece number and the seed with `k`. Use the same seed at both levels to take nested subsets.
4. For a selected small piece with box centre `c`, move each position `p` to `c + (p − c)/√k`. Retain normals, texture coordinates and tangents.
5. Renumber selected vertices in order. All corners of a triangle belong to the same piece. Check that at least one retained triangle belongs to a small piece.
6. If the selection has no small triangles, keep the preceding mesh handle. Skip any remaining coarser selection. Reserve vertex clustering for meshes unsuitable for thinning.

A scatter requests 15% and 3% subsets, starting at 4% and 15%
of its visible distance[^own]. The handle fallback in D-1120
preserves those distances. Direct callers of `lod::thin` receive
`None` if no small triangle survives.

## Piece by piece

1. Find the pieces as above and put the small ones in the order they
   leave. Follow Morton's curve through the crown, laid in a cube, and cut
   it in runs of about 64 pieces. Every run keeps the same share of its own
   area at any time, so no branch thins before another, whatever its pieces;
   a draw by lot leaves some bare. Within a run the pieces leave by the van
   der Corput sequence, which spreads those left along it. A long piece
   leaves sooner, when the share comes to the square of its length over a
   tenth of the mesh's: grown as the others are, it would stick out of the
   crown.
2. The rank `r` of a piece is the area of all that leave after it, over
   the area of all. The pieces of rank below `u` hold the share `u` of the
   area, whatever their sizes. Write into each vertex its piece's rank and
   centre, told in the mesh's box: 8 bytes.
3. At `d` metres from the eye a share `u = max((s/d)², least)` of the
   area is left, about as many pieces to a pixel at any distance. The first
   piece is gone at `s`, and began to shrink at `√(1 − φ)·s`. The
   vertex shader scales a piece about its centre by
   `√clamp((u − r)/(φu), 0, 1) · m^(−β/2)`. The first factor shrinks it
   to nothing over the last `φ` = 25% of the share that keeps it. In the
   second, `m` is the mean area left before growth: with
   `w = min(u − φu, 1)` and `v = min(u, 1)`,
   `m = w + (v − w)(2u − w − v) / (2φu)`.
4. Find `β` at load. With `β` = 1 the area stays the same, but fewer and
   larger pieces overlap less and hide more sky. Project the crown along
   the three axes of its box, 384² rays each, and look for the `β` with
   which a tenth of the area hides as much as all: four evaluations of a
   secant. Leaves of the library's `tree_small_02` get 0.89, its twigs 0.97.
5. Make coarser meshes of the pieces of rank below 0.4, 0.16, 0.064 and
   0.02, each grown as it is where it takes over: where `u` is that share.
   There the finer mesh has shrunk every other piece to nothing. The
   ranges are abrupt and need no dither.
6. Shadows run the same vertex shader with the place their levels of
   detail are measured from, which must be the eye's, so that the shade
   thins as the crown does. In Bevy 0.20 that is the camera that draws to
   the window: if another one does, for an interface, mark the eye's with
   `ShadowLodOrigin`[^origin].
7. Light a grown piece where it stood before it grew: it stands for others
   that were deeper in the crown.

A scatter sets `s` so that the first coarser mesh takes over at 4% of its
visible distance, as in two steps: 12.65 m for one seen up to 500 m, whose
crowns are whole up to 10.95 m. Ray tracing and anything else that reads a
mesh without the shader finds pieces already grown.

# Invariants

With a fixed seed the surviving pieces are repeatable. A coarser
level can reuse the same mesh. A surviving trunk alone cannot
validate a crown. In two steps, neither the sampled count nor projected
area is guaranteed for an individual tree.

Piece by piece:

- The piece of rank 0 never leaves, so a crown never empties, until a
  [picture of the model](/algorithms/crown-passage.md) takes over or the
  scatter ends: over the last tenth of its distance every piece shrinks to
  nothing.
- Before the first piece shrinks, every vertex is the model's own, to the
  bit.
- By a hundredth of the distance no piece changes by more than a tenth of
  the others' area.
- Where a coarser mesh takes over, both show the same pieces in the same
  places, to a tenth of a millimetre.
- Pieces above 10% of the mesh's size are neither moved nor removed before
  that. The others may outgrow that size: over nine meshes of the library
  the longest piece is, on average, 1.0 times as long with 40% of the area
  left, 1.2 times with 16% and 1.9 times with 2%. The twigs of
  `tree_small_02`, long for the most part, reach 2.8 times.

# Cost

Linear in the mesh's size, once per mesh at load: well under a second for a 700 000-triangle tree in a release build. A fallback reuses the preceding mesh without allocating another. It can cost more triangles per draw than a trunk alone. Measured at T3 on the Iris Xe at 2560×1440, 2026-11-11, the kart circuit's race view: about 127 ms per frame with vertex clustering, 165 ms with levels kept at 20 % and 4 % from 6 % and 25 % of the distance, 126 ms with the levels above ([the render bench](/oracles/render-bench.md)).

Piece by piece, `tree_small_02` (1.94 million triangles of leaves, 95 000 of twigs) gets the meshes below: triangles drawn from each distance on, for a scatter within 500 m. The last columns are means over trees spread evenly on the ground. The trunk, 28 293 triangles up to 75 m either way, is not counted.

| | 20 m | 32 m | 50 m | 75 m | 89 m | 20 to 32 m | 20 to 50 m | 20 to 80 m | 0 to 500 m |
|---|---|---|---|---|---|---|---|---|---|
| Two steps | 315 000 | 315 000 | 315 000 | 74 000 | 74 000 | 315 000 | 315 000 | 284 000 | 83 000 |
| Piece by piece | 835 000 | 354 000 | 168 000 | 168 000 | 70 000 | 817 000 | 492 000 | 281 000 | 79 000 |

So the budget is the same over the whole distance, spent nearer the eye, where thinning used to show. A place with many trees between 20 and 50 m draws 1.6 times as many. Along a road, where trees do not grow in number with the distance, it is 1.2 times as many from 20 to 80 m.

The tree's meshes go from 148 to 234 MB, in the processor's memory and in the graphics card's: the coarser meshes hold 0.70× the finest one, instead of 0.19×, and each vertex takes 8 bytes more. Vertex compression, which Bevy has, would bring them to about 138 MB. It waits for this module, [traced light](/techniques/ray-traced-light.md) and [tree cards](/algorithms/tree-cards.md) to read compressed vertices; a crown's meshes can be compressed once its coarser ones are made. Making the meshes takes about 3 s of one thread for this tree on a busy machine, as before: a faster hash pays for the calibration. With a `Leaf` that is done [in the background](/algorithms/crown-pictures.md#cost).

# Failure modes

- A tree whose needles are modelled joined to their twig has few small pieces and many large ones: the large ones are kept whole and the level stays heavy (a Poly Haven pine sapling goes from 142 000 triangles to 43 000 and 24 000, not to 3 % of it).
- Grown pieces become visible as such up close: long needles look like strands. The levels must start where a piece is about a pixel.
- A piece grows about its centre, so its base leaves what held it. For
  `tree_small_02` at twice its size, seen at 720p over a field of 60°, the
  base of a middling leaf moves by 0.8, 1.2 and 1.4 pixels at 20, 32 and
  50 m, against 2.1, 1.3 and 0.8 in two steps; that of a middling twig by 5,
  8 and 9 pixels, against 12, 7 and 5. These come from the sizes of all the
  pieces: the longest leave first, so those left move less. Growing a piece
  from where it is attached would avoid it, but a scanned model does not say
  where that is. Twigs can be kept as they are, at their full cost.
- Thinning keeps the crown's coverage, not its shade: Cook et al. also adjust the colour of the kept pieces, which this does not.
- In two steps, both meshes cast their whole shadow while one fades into the other: Bevy fades them in the picture, not in the shadow maps. Under `tree_small_02` and a high sun the shade reaches 6% more than the whole mesh's where the fade begins, and falls back at once where it ends, 2 m closer. Piece by piece there is one mesh at a time, and the shade stays within 1.5% of the whole mesh's.
- Piece by piece a crown thins from 11 m on, where two steps draw it whole up to 18 m. Between the two its outline differs from the whole mesh's where it did not before.
- A shadow map given another place than the eye's to measure from draws another share of the crown than the picture does, or none of it[^origin].
- `m` has to be written as that product. Written as the difference of two
  squares it comes from, it is no longer 1 where nothing thins if a graphics
  card fuses one square with the subtraction, as many do: in 32 bits, −400
  at 10 m for a mesh told not to thin (`s` = 1 000 km), whose leaves are
  then lost. The product is exactly 1 there, however its operations are
  fused. Drawn by the processor the two forms agree: only a card would show
  it.
- `β` is found once, for a tenth of the area, and used for any share. It serves a crown whose leaves are spread alike everywhere.

# Alternatives

The leaves' area kept by the choice of survivors goes back to Cook et al.[^cook], after leaf collapse, which replaces two leaves by one of about their area[^remolar]. Nanite used to give the area it removed back to the triangles that remained; Nanite Foliage now turns distant foliage into voxels, which was not tried here[^nanite]. These keep the area; the calibration above keeps what it hides. In this repository, [area-stratified foliage](/algorithms/grenelle-leaf-patches.md) replaces a crown by a fixed budget of squares of equal area, baked offline: one level, for trees across a river.

One sequence for the whole crown, in place of runs of 64 pieces, was tried first. It let a part made of long pieces thin before the others: with 2% of its area left, a pine sapling kept 2.2 times its share in the top fifth of its height and half of it just below. In runs it keeps 1.1 and 0.9 times its share.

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
that the longest go first; that no piece jumps; that a coarser mesh shows
the same pieces in the same places as the finer one it replaces, and takes
over where they are; that the pieces left are spread as all of them are, and
that a branch of long leaves keeps as much as one of short leaves. On a
crown of 6 000 leaves in
100 tufts, half to a twentieth of the leaves hide as much of the sky as
all, to 3%; at the same area a twentieth would hide over 1.2 times as much.

The pictures come from `crown walk` ([leaf light](/algorithms/leaf-light.md)
has the scene). For `tree_small_02`, drawn at twice its size (9 m tall): the
sky the crown hides, over what the reference's hides, and how far its outline
is from the reference's — the coverage that differs, missing and extra
together, over the reference's coverage. First against the whole mesh with
the same leaf light at sixteen samples a pixel; the others have 720 lines and
one sample a pixel.

| Eye at | Hidden: two steps | piece by piece | whole mesh | Outline off: two steps | piece by piece | whole mesh |
|---|---|---|---|---|---|---|
| 50 m | ×1.054 | ×1.001 | ×1.009 | 0.32 | 0.35 | 0.25 |
| 32 m | ×1.052 | ×1.001 | ×1.004 | 0.31 | 0.31 | 0.22 |
| 22 m | ×1.051 | ×1.005 | ×1.002 | 0.31 | 0.28 | 0.20 |
| 14 m | ×1.001 | ×0.996 | ×1.001 | 0.18 | 0.22 | 0.18 |

Then against the whole mesh at one sample a pixel, too:

| Eye at | Hidden: two steps | piece by piece | Outline off: two steps | piece by piece |
|---|---|---|---|---|
| 100 m | ×1.168 | ×1.018 | 0.43 | 0.43 |
| 75 m | ×1.111 | ×0.948 | 0.42 | 0.38 |
| 20 m | ×1.050 | ×1.001 | 0.31 | 0.26 |
| 18 m | ×1.004 | ×0.995 | 0.02 | 0.24 |
| 14 m | ×1.000 | ×0.994 | 0 | 0.17 |
| 10 m and closer | ×1.000 | ×1.000 | 0 | 0 |

Where the first coarser mesh takes over, at 20 m, the same frame drawn with
it and with the whole mesh differs by 48 pixels of 921 600 at most, four of
them by more than one level in 255.

Two steps draw the whole mesh up to 18 m, and 15% of the leaves at 50 m,
where piece by piece draws 6% of their area: there the outline is a little
worse, for about half the triangles. At 22 m it is a little better, for 2.7
times as many.

# Reuse

Engine-independent: any mesh of many small pieces — grass, leaves, hair cards, gravel — in any renderer.

[^cook]: Cook et al. 2007
[^remolar]: Remolar et al. 2002
[^nanite]: Epic Games
[^origin]: Bevy issue 27204
[^own]: osage design
