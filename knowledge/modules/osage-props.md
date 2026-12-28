---
type: Module
title: osage-props
description: Models of the asset manifest placed many times, drawn in batches, each set seen up to its own distance.
resource: https://github.com/smichea/osage/tree/main/crates/osage-props
licence: MIT OR Apache-2.0
status: draft
tags: [content, gltf, instancing, scenery]
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-28T22:27:00Z" }
---

# Purpose

Put a model of the asset manifest (a glTF file) at hundreds or thousands of places — tyres in a wall, tufts of grass, pines — at little cost, and without each game writing its own loader.

# Concepts

- **Scatter:** one model and the places it stands; how far it is seen; whether it casts shadows.
- **Use:** the whole model at each place, or one of its **variants**: libraries such as Poly Haven lay several plants or rocks side by side in one file, each a top-level node.
- **Waiting:** the number of scatters, carpets and woods whose model is still loading, and of scatters being made ready.
- **Carpet:** a model laid around the camera in a grid of cells and moved with it, where the world says it grows: grass as seen up close.
- **Woods:** a model at many places always far from the camera, drawn as crossed cards showing pictures of it ([tree cards](/algorithms/tree-cards.md)); the number of trees is logged at `debug`.
- **Tint:** a plain colour instead of a model's colour texture, for tiny things whose texture is an atlas on black.
- **Lit as the ground:** grass whose normals all point up, both faces drawn and neither turned over, so that it is lit as the ground it grows from: upright blades lit by their own normals came out darker than the meadow and read as dark leaves scattered on it.
- **Opaque:** a model's blended materials drawn opaque, for leaves modelled as geometry whose texture has no transparency: blending sorts and costs, and leaves showed the sky through them.
- **Levels of detail:** for dense models seen far, two coarser meshes made from each mesh — by [thinning](/algorithms/aggregate-thinning.md) for foliage, by vertex clustering for solid things — the scatter's places drawing the whole mesh near, then the coarser ones, fading from one to the next.
- **Leaf:** says that light comes through the leaves of the scatter beside it. A mesh takes a [leaf's light](/algorithms/leaf-light.md) if its texture cuts it out, or if it is made of many small sheets (pieces open at their edges, as leaves, needles and blades are). Twigs and trunk let nothing through. Where shadow maps are too coarse to tell one leaf from the next, all of them take the light that gets through [the crown's own shade](/algorithms/crown-shade.md). With levels of detail, leaves and twigs of many pieces then thin [piece by piece](/algorithms/aggregate-thinning.md) through four coarser meshes, with no fade between them; a fern or a small bush, of few pieces, keeps the two levels it had.
- **Pictures:** says that the model of the scatter beside it is drawn far off as [a picture of itself](/algorithms/crown-pictures.md), one square a place, from the distance at which a texel is as large as a pixel. `lines` tells how many lines the view has: fewer bring pictures nearer. Beside a `Leaf`, [leaves go one by one](/algorithms/crown-passage.md) while the picture comes; without one, or where no mesh of the model has enough pieces to thin, each pixel shows one or the other. A picture must be all there before the last tenth of `within`; if it cannot be, the scatter keeps its meshes.
- **Level:** beside each mesh and each picture placed, its number among those that show the same mesh at that place, from near to far, and how many they are, the picture included.

# Architecture

A Bevy plugin. Each frame it looks at scatters not yet placed whose model has loaded with all its textures. It walks the model's nodes, composing each node's place with those above it, and collects its meshes; with variants, each top-level node is brought to the origin (its offset dropped, its turn kept). Each glTF material is converted to a standard material once and shared. Every place then gets children with the shared meshes and materials, so that Bevy draws each mesh of the set in one batch. A distance limit becomes a visibility range that fades the set out over its last tenth. A carpet is a fixed pool of instances, one per cell of a square window around the camera; instance `i` always stands in the one cell of the window equal to `i` modulo the window's side, so that when the camera moves on, only the instances whose cell left the window move, to the cells that entered it. Where each stands in its cell, its turn and size come from a hash of the cell: the same camera path gives the same carpet. They fade out before the window's edge. With levels of detail, each mesh is also simplified twice, once per mesh and shared. A mesh of many small separate pieces (needles, leaves) is [thinned](/algorithms/aggregate-thinning.md): 15 % and 3 % of its pieces kept, grown to cover as much; the whole mesh is drawn up to 4 % of the scatter's distance, the first coarse one to 15 %, the second beyond. Any other mesh is clustered: its box is cut into cells of 2.5 % and 6 % of its size, the vertices of a cell merge at their mean, and triangles that collapse vanish; the whole mesh is drawn up to 15 % of the distance, the first coarse one to 45 %, the second beyond. Each level fades into the next (measured at T3 on the Iris Xe, 2026-11-11: the roadside with twice the trees went from about 125 to 81 ms with clustering; thinning the foliage costs the same and keeps the crowns full). The triangles of each level are logged at `debug`.

Beside a `Leaf`, each mesh is looked at once: whether its material is cut out or blended, how many small pieces it has, and whether a fifth of their edges border one triangle only. Leaves take `LeafMaterial`, the standard material extended with the light let through and with a vertex shader that thins, for the picture, the depth prepass and the shadows alike. Twigs of many pieces take it too, letting nothing through, so that they thin with their leaves, and so does the trunk, which stands in the same shade. Where a mesh thins, the model's own receives eight more bytes a vertex, and its coarser meshes are made once and shared by every scatter of it. If another scatter already shows that mesh, a copy takes the bytes: a mesh that is drawn does not change. A `Leaf` beside a model without leaves is told in a warning. A scatter lit as the ground takes neither a `Leaf` nor `Pictures`: its normals say nothing of its blades. Both are read once, when the model is placed: spawn them with the scatter.

What a `Leaf` or `Pictures` needs — ranks, coarser meshes, the crown's shade, 25 pictures — takes seconds for a tree of two million triangles. It is made from a copy of the model on threads of the crate's own, a quarter of the processor's and at most four: Bevy compiles pipelines on its own pool of that size, and must not wait. The scatter counts as waiting meanwhile. What is ready is handed over some 2 MB of meshes a frame, one mesh at least, images last, then the places are filled. Two scatters of a model with the same wants share it all. Two that differ share the meshes if they agree on `Leaf` and on levels of detail and, for a `Leaf` without levels, on `Pictures`. It goes when the model does, as do the materials made of its own, and what is still being made of it is dropped.

# Interfaces

`PropsPlugin`, `Scatter { model, places, using, within, shadows, lods, tint, opaque, lit_as_ground }`, `Use::{Whole, Variants}`, `Waiting`, `poly_haven(server, id)` (loads a Poly Haven model of the manifest's content, with 1k textures, and gives its handle), `Leaf { through }` with `Leaf::{BROAD, NEEDLE}` and `Pictures { from, lines }` (components beside a `Scatter`), `Level { index, of }`, `LeafMaterial`, `PictureMaterial`, the WESL function `osage_props::leaf_light::light_leaf`, `lod::{simplify, thin, extent, sheets, Crown, Thinning}`, `Carpet { model, using, spacing, radius, ground, tint, lit_as_ground }`, `Woods { model, using, places }`, `WoodsVariants` (beside a `Woods`: the original number of each place, where a wood is split into groups), `impostor::{VIEWS, View, axes}`.

# Invariants

- Without a `Leaf` or `Pictures`, a scatter is drawn as it was before leaves had a material of their own.
- The shadow of a crown that thins is the crown's as seen, provided that Bevy measures its distance from the eye. With a second camera, for an interface, the eye's must have a `ShadowLodOrigin`: Bevy 0.20.1 takes the window's camera otherwise ([aggregate thinning](/algorithms/aggregate-thinning.md)).
- Every mesh of every level of a scatter, with its material and its kind of visibility range (fading or abrupt: two pipelines), has one copy drawn for 90 frames once the scatter is placed, in front of the camera and too small to see, so that its pipeline is made then: a pipeline first needed mid-race stalled a bench lap by 0.75 s on the L4 (2026-11-11).
- Places of every size share a few dozen visibility ranges: sizes count by eighths of an octave. Bevy keeps each range for as long as the application runs, and has room for 65 535.
- A scatter is placed only once its model and textures have loaded and what it wants is ready: nothing appears white first, and a benchmark can wait for `Waiting` to reach zero to draw the same frames at every run.
- A model that fails to load, or one of its textures, is skipped with a warning, never waited for forever: scatters, carpets and woods. Tested with a lost texture.
- A textured piece without texture coordinates (a trunk of Poly Haven's `fir_tree_01`) is given coordinates wrapped round its vertical axis, rather than drawn white without its texture. Tested.
- A malformed model (a cycle of nodes, a child that is none of them) places what it can and never loops. Of a mesh with corners, or attributes, for vertices that it does not have, or given away to the graphics card, no level, shade or picture is made: it is drawn as it is. Tested.
- A carpet's window has exactly one instance per cell; moving one cell moves one row of instances; a place is the same at every call, inside its cell, and absent where the ground says nothing grows. Tested.
- A level that would discard the entire crown reuses the previous mesh handle, even if a large trunk survives. A solid mesh still uses clustering.
- Foliage levels use the same seed. Their selected pieces are nested. The requested fraction describes a sampling probability. An individual crown may retain a different fraction and cover a different area.

# Knowledge

- Algorithms: [leaf light](/algorithms/leaf-light.md), [a crown's own shade](/algorithms/crown-shade.md), [aggregate thinning](/algorithms/aggregate-thinning.md), [crown pictures](/algorithms/crown-pictures.md), [from leaves to a picture](/algorithms/crown-passage.md), [tree cards](/algorithms/tree-cards.md).
- Used by [osage-kart-roadside](/modules/kart-roadside.md).
- Oracle: the crate's tests (node composition, variants at the origin, broken models), its example `crown` (one tree against the sun, from 50 m to 2 m, drawn by the processor and compared with the whole mesh; `sky=map` for the light of T3, `sky=air` for Bevy's atmosphere, `smooth` for the antialiasing of T3, `shadows=300` for shadows measured from elsewhere; it stops at a shader that does not compile) and [the render bench](/oracles/render-bench.md).

# Reuse

Any Bevy app: give the asset server the manifest's content as its root and spawn scatters. Permissive licence.

# Limits

Vertex clustering is coarse; thinning cannot lighten a tree whose needles are joined to its twigs. An error-driven simplification would go further; tree cards serve only trees that are always far, and let no light through: a wood that stands behind them against the sun is darker than the trees in front. `Leaf` and `Pictures` are for T3 and below: traced light knows standard materials only. Where the processor cannot read a model's colour texture, one compressed for graphics cards, neither its picture nor its crown's own shade is made, with a warning; a model without a colour texture is pictured in its plain colour. The copy of a model is made in one frame, and a mesh is handed over in one, whatever its size. Places scaled more along one axis than another are shown by their mesh as they should be, not by their picture. What a skeleton or morph targets move is left out of a scatter or a carpet, with a warning: at joints that nothing moves Bevy 0.20 stops the app, and at morph targets that nothing weighs, the pass that draws them. A wood shows it at rest.
