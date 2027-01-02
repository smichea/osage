---
type: Algorithm
title: Tree cards
description: Woods drawn as crossed cards with side views baked from the original geometry and materials.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/impostor.rs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, impostors, level-of-detail, rasterisation]
sources:
  - id: gltf
    resource: https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#meshes
    title: "Khronos, glTF 2.0 Specification, Meshes and Materials"
  - id: castano
    resource: http://the-witness.net/news/2010/09/computing-alpha-mipmaps/
    title: "Ignacio Castaño, Computing alpha mipmaps, 2010"
  - id: own
    resource: "osage's own design and measurements, 2026-11-11"
    title: osage design
  - id: batches
    resource: https://github.com/smichea/osage/blob/main/research/28-spatial-batches.md
    title: "D-1281 spatial batch comparison, 2026-12-28"
generated: { by: "OpenAI/Codex", at: "2027-01-02T04:06:15Z" }
---

# Problem

A circuit in the countryside is ringed by woods. A modelled tree is hundreds of thousands of triangles; even thinned to its coarsest level it is thousands, and a few hundred of them fill the horizon with a sparse grove at a cost that matters. Seen from more than a hundred metres, a tree covers a few dozen pixels.

# Idea

Draw a tree that is always far as a picture of itself. Crossed cards — flat quads through the trunk, each turned to its own direction — are the oldest trick for it; here each card shows the real model seen from its side, so the woods match the trees near the track. The pictures are made at load from the model, so no artist draws them and any tree of the library can become woods.

# Method

1. **Surfaces.** For each variant borrow the mesh attributes, indices and readable base texture. Keep placement, material factor and alpha cut. Prepare [indexed orthographic views](/algorithms/indexed-views.md) in the original face order.
2. **Views.** For `k` in `0..3`, look from `(sin θ, 0, cos θ)` with `θ = kπ/3`, right `(cos θ, 0, −sin θ)`. Fit an orthographic square to the tree: its side the larger of its width along the right and its height, centred on its width, its foot at the bottom.
3. **Raster.** Draw every triangle into a square twice as fine as the picture: for each pixel centre inside it (nonnegative barycentric weights), interpolate depth, texture coordinates and linear vertex RGBA. Multiply vertex RGBA (white when absent) by the material colour and the linear texture sample[^gltf]. Apply the mask to the product before updating depth. Opaque samples ignore alpha. Keep the nearest surviving sample. Darken each pixel by up to 45 % with its depth into the crown: light reaches the inside of a tree less.
4. **Average.** Resolve each 2 × 2 footprint into one texel. Weight colour by coverage and use that coverage for alpha.
5. **Atlas.** Pass views as columns and variants as rows to the [cutout atlas builder](/algorithms/cutout-atlas.md). Fill transparent pixels with the mean colour to reduce dark fringes. Halve the dimensions and rescale alpha by bisection at each level to approach the top level's coverage.[^castano] The discrete counts at small levels can miss the target.
   Optional [filtered cutout coverage](/algorithms/filtered-cutout.md) rebuilds lower alpha levels per picture after the atlas is complete. The crossed cards use `apply_overlapping` to increase the calibrated alpha by one eighth on each sampled reduction. For these 256² views the last sampled level is 6. The material still tests at 0.5.
6. **Cards.** For each place and view, put a quad through the trunk, facing the view direction. Its size and texture coordinates select that variant's view. Wind each face counter-clockwise from its own side. Normals lean up and out from the trunk. Test alpha at 0.5. Shadow casting defaults to off. With [directional replacements](wood-standins.md), opt into casting and preserve the card silhouettes or their [opaque approximation](wood-shadow-strips.md) while a ready plot takes over camera colour.
7. **Batches.** By default the entire set shares one mesh. Optional [spatial batches](/algorithms/spatial-batches.md) keep each placement intact. Look up the original variant index before selecting an atlas row. Meshes share the same atlas and material.

The Kart meadow reconstruction on 28 December 2026 has 20,462 placements outside the 35 m clearance, or 245,544 triangles. The [comparison](https://github.com/smichea/osage/blob/main/research/28-spatial-batches.md) gives the generator inputs and the limits of this reconstruction.[^batches]

# Invariants

A white vertex colour gives the same picture as a mesh without colours. A masked front sample leaves the rear surface visible when its combined alpha fails. The picture fits the model and preserves its offset from the trunk. Each place gets two faces per view. Repartitioning must preserve all vertex attributes and ordered triangles after remapping. Narrow indices are used only for groups whose complete vertex count fits.

# Cost

D-1283 projects each vertex once per view, or uses the original face order when the corner list is smaller. Each mesh needs one temporary position buffer in that view. UV, RGBA and index values stay in the original buffers. The [view study](https://github.com/smichea/osage/blob/main/research/30-indexed-views.md) compares storage and preparation time against expanded triangles.

Original benchmark before vertex tint support. At load, a fraction of a second per model in a release build (700 000 triangles, three views of 512² before averaging). At draw, each placement has 24 vertices and 12 triangles. Measured at T3 on the Iris Xe at 2560×1440, 2026-11-11: replacing 700 modelled trees of the far woods by some 18 000 cards took the race view from 128 to 115 ms and the wide view over the meadows from 113 to 98 ms ([the render bench](/oracles/render-bench.md)).[^own]

# Failure modes

- Restoring the passing area of a small mask can increase the variation in visible pixel count during sideways motion. The filtered correction is off by default.
- Up close, a card is a card: woods must stay far from every camera (here, from the track).
- Seen from above, cards thin to lines: fine from a kart, not from a helicopter. A view from above would be a fourth card, lying flat.
- Card normals cannot reproduce the lighting of individual leaves. With casting off, the crown has only its baked internal darkening. With casting on, the crossed planes also shadow each other. Dense overlapping stands can become very dark even at noon. Compare [the two types of caster](wood-shadow-strips.md) with the same placement, camera and sun before choosing a representation.
- A texture the processor cannot read (compressed, or kept only on the GPU) leaves only the material factor and any vertex tint.

# Alternatives

[Crown pictures](/algorithms/crown-pictures.md): one square a tree, 25 sides blended by where the eye is, lit as leaves are and hiding as much of the sky as the tree does; they need a shader of their own, and three textures for each variant of a model: 2.4 MB in all, against 1 MB a variant in the atlas of these cards. Cards serve woods beyond the land that is walked. Pictures serve the trees that one walks up to, whose meshes give way to them. The filtered coverage of step 5 has no part in pictures: it corrects alpha for a test at 0.5, and pictures keep the share that each texel hides without ever cutting it.

Octahedral impostors (many views, chosen per pixel by the view direction; no visible crossing, a larger atlas and a custom shader); billboards turned to the camera (one card, rotating, needing a shader or a per-frame update); rendering the pictures on the GPU (faster, but a render pass to schedule at load).

# Oracle

The tests of `impostor.rs`, `impostor/bake.rs` and of [osage-kart-roadside](/modules/kart-roadside.md)'s woods; [the render bench](/oracles/render-bench.md) screenshots.

# Reuse

Engine-independent: any model of many leaves seen from afar — trees, bushes, reeds.

[^gltf]: Khronos, glTF 2.0, COLOR_0 as a linear multiplier
[^castano]: Castaño, alpha mipmaps
[^own]: osage design
[^batches]: D-1281 spatial batch comparison
