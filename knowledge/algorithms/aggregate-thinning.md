---
type: Algorithm
title: Aggregate thinning
description: Choose nested subsets of foliage, enlarge the retained pieces and keep the previous mesh if a crown would disappear.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/lod.rs
licence: MIT OR Apache-2.0
status: draft
tags: [level-of-detail, vegetation, geometry]
sources:
  - id: cook
    resource: https://doi.org/10.1145/1276377.1276476
    title: "Robert L. Cook, John Halstead, Maxwell Planck, David Ryu, Stochastic Simplification of Aggregate Detail, SIGGRAPH 2007"
  - id: own
    resource: "osage's own design and measurements, 2026-11-11"
    title: osage design
generated: { by: "OpenAI/Codex", at: "2026-12-28T12:34:21Z" }
---

# Problem

A tree from a scan library is half a million triangles of needles or leaves. Seen from fifty metres it needs a fraction of them. Simplifying it like a solid — merging nearby vertices, collapsing edges — merges each needle into nothing: the crown goes bare and speckled, and the tree reads as a wire sculpture.

# Idea

Keep each small piece with probability `k` and grow retained
pieces by `1/√k` around their own centres. Under uniform sampling,
each retained area is multiplied by `1/k`, preserving the sum in
expectation[^cook]. Overlap and orientation still determine
how much sky the crown hides.

# Method

1. Assign [piece labels](/algorithms/piece-labels.md) in first-vertex order across texture seams. Share the labels, bounds and seeded values between the two extractions. Start each extraction from the source mesh.
2. Keep pieces spanning at least 10% of the mesh's longest side intact. Require at least 64 smaller pieces with three or more vertices and nonzero extent. Copies of an unused position cannot contribute to that count (D-1121).
3. Compare a hash of the piece number and the seed with `k`. Use the same seed at both levels to take nested subsets.
4. For a selected small piece with box centre `c`, move each position `p` to `c + (p − c)/√k`. Retain normals, texture coordinates, vertex colours and tangents.
5. Renumber selected vertices in order. All corners of a triangle belong to the same piece. Check that at least one retained triangle belongs to a small piece.
6. If the selection has no small triangles, keep the preceding mesh handle. Skip any remaining coarser selection. Reserve vertex clustering for meshes unsuitable for thinning.

A scatter can bypass both thinning and clustering on structural material slots with `KeepGeometry` (D-1261). Those primitives retain one level until the last distance fade.

An unprotected aggregate requests 15% and 3% subsets, starting at 4% and 15%
of its visible distance[^own]. The handle fallback in D-1120
preserves those distances. Direct callers of `lod::thin` receive
`None` if no small triangle survives.

# Invariants

With a fixed seed the surviving pieces are repeatable. A coarser
level can reuse the same mesh. A surviving trunk alone cannot
validate a crown. Neither the sampled count nor projected area is
guaranteed for an individual tree.

# Cost

The loader computes the labels once per mesh and scans the vertices
and triangles for each density. On 28 December 2026 on a Core
i5-1335U, the [preparation comparison](https://github.com/smichea/osage/blob/main/research/25-aggregate-levels.md)
found a median 65.4% saving on 19 large two-level aggregates.
This CPU measurement has no drawing resolution. A fallback reuses
the preceding mesh. It can cost more triangles per draw than a
trunk alone.

For the kart race view at T3 settings on Iris Xe at 2560 × 1440 on
11 November 2026, the [render bench](/oracles/render-bench.md)
measured about 127 ms per frame with vertex clustering, 165 ms
with levels kept at 20% and 4% from 6% and 25% of the distance and
126 ms with the current fractions. Those frame times precede the
preparation change.

# Failure modes

- A tree whose needles are modelled joined to their twig has few small pieces and many large ones: the large ones are kept whole and the level stays heavy (a Poly Haven pine sapling goes from 142 000 triangles to 43 000 and 24 000, not to 3 % of it).
- Disconnected structural pieces such as branch tubes may pass the small-piece test. Enlarging one about its centre moves its attachment point. Keeping its original mesh avoids detachment at the full geometry cost.
- Grown pieces become visible as such up close: long needles look like strands. The levels must start where a piece is about a pixel.
- Thinning keeps the crown's coverage, not its shade: Cook et al. also adjust the colour of the kept pieces, which this does not.

# Alternatives

Vertex clustering (the same module, for solid things); error-driven edge collapse, which keeps a silhouette but not a crown's transparency; impostors — a tree rendered beforehand from several sides into a texture and drawn as a card — far cheaper beyond a hundred metres, at the price of a texture per tree.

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

# Reuse

Engine-independent: any mesh of many small pieces — grass, leaves, hair cards, gravel — in any renderer.

[^cook]: Cook et al. 2007
[^own]: osage design
