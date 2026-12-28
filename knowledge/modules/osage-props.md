---
type: Module
title: osage-props
description: Models of the asset manifest placed many times, drawn in batches, each set seen up to its own distance.
resource: https://github.com/smichea/osage/tree/main/crates/osage-props
licence: MIT OR Apache-2.0
status: draft
tags: [content, gltf, instancing, scenery]
generated: { by: "OpenAI/Codex", at: "2026-12-28T19:46:38Z" }
---

# Purpose

Put a model of the asset manifest (a glTF file) at hundreds or thousands of places — tyres in a wall, tufts of grass, pines — at little cost, and without each game writing its own loader.

# Concepts

- **Scatter:** one model and the places it stands; how far it is seen; whether it casts shadows.
- **KeepGeometry** preserves a set of original glTF material slots at full geometric detail through the final distance fade.
- **Leaf** selects [two-sided diffuse transmission](/algorithms/leaf-light.md) for a plant's foliage slots. The standard material still draws its wood.
- **Use:** the whole model at each place, or one of its **variants**: libraries such as Poly Haven lay several plants or rocks side by side in one file, each a top-level node.
- **Waiting:** the number of scatters whose model is still loading.
- **Carpet:** a model laid around the camera in a grid of cells and moved with it, where the world says it grows: grass as seen up close.
- **Woods:** a model at many places always far from the camera, drawn as crossed cards showing pictures of it ([tree cards](/algorithms/tree-cards.md)); the number of trees is logged at `debug`.
- **Cutout atlases** prepare [alpha-tested textures](/algorithms/cutout-atlas.md) from linear tiles at load. Both a single image and a complete grid are supported.
- **Filtered coverage** is an [optional correction](/algorithms/filtered-cutout.md) for lower alpha levels in RGBA8 pictures tested at 0.5. Call `FilteredCutout.apply(&mut image, tile_size)` for individual pictures before upload. The `apply_overlapping` variant adds opacity for layered masks. Attach `FilteredCutout` to `Woods` before planting to select this variant. Check the effect in motion as well as the visible area.
- **SpatialBatches** partitions original placement indices at load for [independent frustum culling](/algorithms/spatial-batches.md). Attach it to a `Woods` before planting to permit several child meshes. The parent controls visibility and lifetime. Explicit render layers and distance ranges keep a single mesh. Other generators can call `groups` with their own anchors.
- **Tint:** a plain colour instead of a model's colour texture, for tiny things whose texture is an atlas on black.
- **Lit as the ground:** grass whose normals all point up, both faces drawn and neither turned over, so that it is lit as the ground it grows from: upright blades lit by their own normals came out darker than the meadow and read as dark leaves scattered on it.
- **Opaque:** a model's blended materials drawn opaque, for leaves modelled as geometry whose texture has no transparency: blending sorts and costs, and leaves showed the sky through them.
- **Levels of detail:** for dense models seen far, two coarser meshes made from each mesh — by [thinning](/algorithms/aggregate-thinning.md) for foliage, by vertex clustering for solid things — the scatter's places drawing the whole mesh near, then the coarser ones, fading from one to the next.

# Architecture

When placing a scatter with `Leaf`, select two-sided masks and
blends on the source glTF, or one explicit material index.
Only opaque or masked lit sheets qualify after the scatter's
colour and opacity changes. Share a separate handle per source,
leaf setting and opacity override unless tinted. Each level and
prewarming copy receives the same material and shadow flags.
Use standard materials when `LeafPlugin` is absent or the renderer
requests `LeafLighting::Standard`. Other placements, carpets and
crossed cards retain their original material paths.

The CPU [side views](/algorithms/indexed-views.md) for `Woods`
borrow the meshes, material attributes and readable texture bytes
for each variant. Only referenced vertices affect the fit. Each
view projects into a temporary buffer. The original source order
determines depth ties.

Automatic aggregate levels share the [piece labels](/algorithms/piece-labels.md),
bounds and seeded selection values for one preparation (D-1277).
Each level grows selected pieces from the source mesh. Only the
finished handles enter the cache shared between placements.

A Bevy plugin. Each frame it looks at scatters not yet placed whose model has loaded with all its textures. It walks the model's nodes, composing each node's place with those above it, and collects its meshes; with variants, each top-level node is brought to the origin (its offset dropped, its turn kept). Each glTF material is converted to a standard material once and shared. Every place then gets children with the shared meshes and materials, so that Bevy draws each mesh of the set in one batch. A distance limit becomes a visibility range that fades the set out over its last tenth. A carpet is a fixed pool of instances, one per cell of a square window around the camera; instance `i` always stands in the one cell of the window equal to `i` modulo the window's side, so that when the camera moves on, only the instances whose cell left the window move, to the cells that entered it. Where each stands in its cell, its turn and size come from a hash of the cell: the same camera path gives the same carpet. They fade out before the window's edge. When levels and a distance limit are set, unprotected meshes are simplified twice and shared. Protected primitives bypass this cache, so the same mesh can be thinned on another material or in a different scatter. A mesh of many small separate pieces (needles, leaves) is [thinned](/algorithms/aggregate-thinning.md): 15 % and 3 % of its pieces kept, grown to cover as much; the whole mesh is drawn up to 4 % of the scatter's distance, the first coarse one to 15 %, the second beyond. Any other mesh is clustered: its box is cut into cells of 2.5 % and 6 % of its size, the vertices of a cell merge at their mean including linear RGBA when present, and triangles that collapse vanish; the whole mesh is drawn up to 15 % of the distance, the first coarse one to 45 %, the second beyond. Each level fades into the next (measured at T3 on the Iris Xe, 2026-11-11: the roadside with twice the trees went from about 125 to 81 ms with clustering; thinning the foliage costs the same and keeps the crowns full). The triangles of each level are logged at `debug`.

# Interfaces

`Leaf::{BROAD, NEEDLE}`, `Leaf::on_material(index)`, `LeafPlugin`,
`LeafLighting`, `LeafMaterial` and `Leaf::material(base)`.

`KeepGeometry(Vec<usize>)` takes zero-based material indices from the original glTF. For example, on a tree with trunk, branches and foliage in that order, `KeepGeometry(vec![0, 1])` retains both wood meshes while foliage follows the ordinary distance rules. This selection is independent of `Leaf::on_material(2)`.

`PropsPlugin`, `Scatter { model, places, using, within, shadows, lods, tint, opaque, lit_as_ground }`, `Use::{Whole, Variants}`, `Waiting`, `poly_haven(server, id)` (the path of a Poly Haven model in the manifest's content), `lod::{simplify, thin, extent}`, `Carpet { model, using, spacing, radius, ground, tint, lit_as_ground }`, `Woods { model, using, places }`, `WoodsVariants(Vec<usize>)`, `SpatialBatches { target_size, max_groups }`, `cutout_atlas(tiles, tile_size, columns, cutoff)`, `impostor::{VIEWS, View, axes}`.

# Invariants

- Every mesh of every level of a scatter, with its material and its kind of visibility range, is drawn once at the start, in front of the camera and too small to see, so that its pipeline is made then: a pipeline first needed mid-race stalled a bench lap by 0.75 s on the L4 (2026-11-11).
- A scatter is placed only once its model and textures have loaded: nothing appears white first, and a benchmark can wait for `Waiting` to reach zero to draw the same frames at every run.
- A model that fails to load is skipped with a warning, never waited for forever.
- A textured piece without texture coordinates (a trunk of Poly Haven's `fir_tree_01`) is given coordinates wrapped round its vertical axis, rather than drawn white without its texture. Tested.
- A malformed model (a cycle of nodes, an index out of range) places what it can and never loops.
- A carpet's window has exactly one instance per cell; moving one cell moves one row of instances; a place is the same at every call, inside its cell, and absent where the ground says nothing grows. Tested.
- A level that would discard the entire crown reuses the previous mesh handle, even if a large trunk survives. An unprotected solid mesh still uses clustering.
- A protected primitive has one level with the original geometry, including during prewarming. A missing slot or a primitive without a material cannot match.
- Both clustering and card generation carry linear vertex colour when present. Cards multiply it with the base factor and colour texture before applying the alpha mask.
- Foliage levels use the same seed. Their selected pieces are nested. The requested fraction describes a sampling probability. An individual crown may retain a different fraction and cover a different area.

# Knowledge

- Algorithms: [aggregate thinning](/algorithms/aggregate-thinning.md), [tree cards](/algorithms/tree-cards.md).
- Used by [osage-kart-roadside](/modules/kart-roadside.md).
- Oracle: the crate's tests (node composition, variants at the origin, broken models) and [the render bench](/oracles/render-bench.md).

# Reuse

Any Bevy app: give the asset server the manifest's content as its root and spawn scatters. Permissive licence.

# Limits

Full structural geometry can dominate the cost of a distant model. Use the override selectively. Vertex clustering can merge UV seams and average colour across sharp boundaries; thinning cannot lighten a tree whose needles are joined to its twigs. An error-driven simplification would go further; tree cards serve only trees that are always far. Skinned and animated models are drawn in their rest pose.
