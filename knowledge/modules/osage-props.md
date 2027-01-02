---
type: Module
title: osage-props
description: Models of the asset manifest placed many times, drawn in batches, each set seen up to its own distance.
resource: https://github.com/smichea/osage/tree/main/crates/osage-props
licence: MIT OR Apache-2.0
status: draft
tags: [content, gltf, instancing, scenery]
generated: { by: "OpenAI/Codex", at: "2027-01-02T12:32:50Z" }
---

# Purpose

Put a model of the asset manifest (a glTF file) at hundreds or thousands of places — tyres in a wall, tufts of grass, pines — at little cost, and without each game writing its own loader.

# Concepts

- **Scatter:** one model and the places it stands; how far it is seen; whether it casts shadows.
- **Use:** the whole model at each place, or one of its **variants**: libraries such as Poly Haven lay several plants or rocks side by side in one file, each a top-level node.
- **Levels of detail:** for dense models seen far, two coarser meshes made from each mesh — by [thinning](/algorithms/aggregate-thinning.md) for foliage, by vertex clustering for solid things — the scatter's places drawing the whole mesh near, then the coarser ones, fading from one to the next.
- **KeepGeometry** preserves a set of original glTF material slots at full geometric detail at any distance: nothing coarser is made for them. They fade out where the scatter ends, and give way with the rest of the model to a picture of it, if it has one.
- **Leaf** says that [light comes through the leaves](/algorithms/leaf-light.md) of the scatter beside it. They are what the source glTF draws on both sides with a masked or blended material, or the one slot that `on_material` names. Twigs and trunk let nothing through. Where shadow maps are too coarse to tell one leaf from the next, or hold none of them because the scatter casts no shadow, all of them take the light that gets through [the crown's own shade](/algorithms/crown-shade.md). With levels of detail, leaves and twigs of many pieces then thin [piece by piece](/algorithms/aggregate-thinning.md) through up to four coarser meshes, fewer for a small plant, with no fade between them. A mesh of fewer than 64 small pieces, as a fern's, keeps the two levels it had.
- **Pictures** says that the model of the scatter beside it is drawn far off as [a picture of itself](/algorithms/crown-pictures.md), one square a place, from the distance at which a texel is as large as a pixel. `lines` tells how many lines the view has over an angle of 60°, 1 080 by default: fewer bring pictures nearer. `from` sets that distance itself, for a place as large as the model. Beside a `Leaf`, [leaves go one by one](/algorithms/crown-passage.md) while the picture comes. Without one, or where no mesh of the model has enough pieces to thin, each pixel shows one or the other. Without a `Leaf`, no light comes through the picture's leaves either. A picture must be all there before the last tenth of `within`: a place where it cannot be keeps its meshes.
- **Level:** on each mesh and each picture placed, its number among those that show the same mesh at that place, from near to far, and how many they are, the picture included.
- **Waiting:** the number of scatters, carpets and woods whose model is still loading, and of scatters being made ready.
- **Carpet:** a model laid around the camera in a grid of cells and moved with it, where the world says it grows: grass as seen up close.
- **WoodsCoverage** groups original placements by an optional replacement entity. Enable its shadow flag to keep the casters even when the replacement supplies colour. A renderer places `WoodReady` on the replacement with the identity of the prepared child. [Camera and sun handoff](/algorithms/wood-standins.md).
- **WoodShadowBudget** optionally limits extra positions and indices per stand for [opaque shadow strips](/algorithms/wood-shadow-strips.md). Without a usable budget, a shadowed stand retains its alpha-tested cards.
- **Woods:** a model at many places always far from the camera, drawn as crossed cards showing pictures of it ([tree cards](/algorithms/tree-cards.md)); the number of trees is logged at `debug`.
- **Cutout atlases** prepare [alpha-tested textures](/algorithms/cutout-atlas.md) from linear tiles at load. Both a single image and a complete grid are supported.
- **Filtered coverage** is an [optional correction](/algorithms/filtered-cutout.md) for lower alpha levels in RGBA8 pictures tested at 0.5. Call `FilteredCutout.apply(&mut image, tile_size)` for individual pictures before upload. The `apply_overlapping` variant adds opacity for layered masks. Attach `FilteredCutout` to `Woods` before planting to select this variant. Check the effect in motion as well as the visible area.
- **SpatialBatches** partitions original placement indices at load for [independent frustum culling](/algorithms/spatial-batches.md). Attach it to a `Woods` before planting to permit several child meshes. The parent controls visibility and lifetime. Explicit render layers and distance ranges keep a single mesh. Other generators can call `groups` with their own anchors.
- **Tint:** a plain colour instead of a model's colour texture, for tiny things whose texture is an atlas on black.
- **Lit as the ground:** grass whose normals all point up, both faces drawn and neither turned over, so that it is lit as the ground it grows from: upright blades lit by their own normals came out darker than the meadow and read as dark leaves scattered on it.
- **Opaque:** a model's blended materials drawn opaque, for leaves modelled as geometry whose texture has no transparency: blending sorts and costs, and leaves showed the sky through them.

# Architecture

A Bevy plugin. Each frame it looks at scatters not yet placed whose model has loaded with all its textures. It walks the model's nodes, composing each node's place with those above it, and collects its meshes; with variants, each top-level node is brought to the origin (its offset dropped, its turn kept). Each glTF material is converted to a standard material once and shared, except by a scatter that tints it, draws it opaque or lights it as the ground, which has its own. Every place then gets children with the shared meshes and materials, so that Bevy draws each mesh of the set in one batch. A distance limit becomes a visibility range that fades the set out over its last tenth. A carpet is a fixed pool of instances, one per cell of a square window around the camera; instance `i` always stands in the one cell of the window equal to `i` modulo the window's side, so that when the camera moves on, only the instances whose cell left the window move, to the cells that entered it. Where each stands in its cell, its turn and size come from a hash of the cell: the same camera path gives the same carpet. They fade out before the window's edge. When levels and a distance limit are set, unprotected meshes are simplified twice and shared. Protected primitives bypass this cache, so the same mesh can be thinned on another material or in a different scatter. A mesh of many small separate pieces (needles, leaves) is [thinned](/algorithms/aggregate-thinning.md): 15 % and 3 % of its pieces kept, grown to keep their total area; the whole mesh is drawn up to 4 % of the scatter's distance, the first coarse one to 15 %, the second beyond. Any other mesh is clustered: its box is cut into cells of 2.5 % and 6 % of its size, the vertices of a cell merge at their mean including linear RGBA when present, and triangles that collapse vanish; the whole mesh is drawn up to 15 % of the distance, the first coarse one to 45 %, the second beyond. Each level fades into the next (measured at T3 on the Iris Xe, 2026-11-11: the roadside with twice the trees went from about 125 to 81 ms with clustering; thinning the foliage costs the same and keeps the crowns full). The triangles of each level are logged at `debug`.

Beside a `Leaf`, the source glTF tells which of its meshes are leaves, before the scatter changes their colour or their opacity. The material as the scatter has it must then be opaque or masked, and lit, without metal, clear coat, transmission, anisotropy or a depth map. Any other stays standard: a blended source therefore needs `opaque`. Leaves take `LeafMaterial`, the standard material extended with the light let through and with a vertex shader that thins, in the main pass, the depth prepass and the shadow maps alike. Twigs of many pieces take it too, letting nothing through, so that they thin with their leaves. So does the trunk, which stands in the same shade and keeps its two clustered levels. A mesh whose pieces go one by one receives eight more bytes a vertex. If something already shows that mesh, a copy takes the bytes: a mesh that is drawn does not change. When a `Leaf` lights nothing, a warning tells why: it selects a slot that cannot be lit so, as a blended one without `opaque`; or it selects none, and the warning names the slot of a mesh made of many small sheets, open at their edges as leaves, needles and blades are, which `on_material` would select. A scatter lit as the ground takes neither a `Leaf` nor `Pictures`, and warns: its normals say nothing of its blades. Both are read once, when the model is placed: spawn them with the scatter.

`LeafLighting` tells whether the renderer can draw leaves and pictures, and rules both. With `LeafLighting::Standard`, or without `LeafPlugin`, nothing is prepared, and a scatter is drawn as if neither stood beside it. Carpets and crossed cards keep their own materials everywhere.

What a `Leaf` or `Pictures` needs (the order in which pieces go, coarser meshes, the crown's shade, 25 pictures) takes seconds for a tree of two million triangles. It is made from a copy of the model, one model after another and up to eight of its meshes and variants at once, on threads of the crate's own, a quarter of the processor's and at most four: Bevy compiles pipelines on its own pool of that size, and must not wait. The scatter counts as waiting meanwhile. What is ready is handed over some 2 MB a frame, one mesh or image at least, meshes first, then the places are filled.

Two such scatters share all of it, and their materials, when they want the same: the model, whole or by variants, with the same tint, opacity, `Leaf`, levels of detail, slots kept whole, `Pictures` and distance. Where their places are does not count; if one of the two casts no shadow, only their materials differ. Otherwise, two scatters of one model still share its meshes if they agree on having a `Leaf` and beside one on `opaque`, on levels of detail, on the slots kept whole and, where pieces go one by one for a picture alone, on having `Pictures`. All of it goes when the model does, as do the standard materials and coarser meshes made of the model. What is still being made of it then is finished and dropped, and the next model waits for that.

Beside each mesh it places, a scatter sets the box around it, found once. Bevy otherwise reads every vertex again for each entity placed.

The CPU [side views](/algorithms/indexed-views.md) for `Woods`
borrow the meshes, material attributes and readable texture bytes
for each variant. Only referenced vertices affect the fit. Each
view projects into a temporary buffer. The original source order
determines depth ties.

Automatic aggregate levels share the [piece labels](/algorithms/piece-labels.md),
bounds and seeded selection values for one preparation (D-1277).
Each level grows selected pieces from the source mesh. Only the
finished handles enter the cache shared between placements.
Thinning piece by piece starts from the same labels.

# Interfaces

`PropsPlugin`, `Scatter { model, places, using, within, shadows, lods, tint, opaque, lit_as_ground }`, `Use::{Whole, Variants}`, `Waiting`, `Level { index, of }`, `poly_haven(server, id)` (loads a Poly Haven model of the manifest's content, with 1k textures, and gives its handle; the manifest has `pine_tree_01` and `fir_tree_01` with 2k textures only: load them by their path), `lod::{simplify, thin, extent, sheets, Crown, Thinning, ATTRIBUTE_PIECE}`, `Carpet { model, using, spacing, radius, ground, tint, lit_as_ground }`, `Woods { model, using, places }`, `WoodsVariants(Vec<usize>)`, `SpatialBatches { target_size, max_groups }`, `FilteredCutout`, `cutout_atlas(tiles, tile_size, columns, cutoff)`, `impostor::{VIEWS, View, axes}`.

Three components may stand beside a `Scatter`. `Leaf::BROAD` or `Leaf::NEEDLE` selects the leaves by their material, or one slot with `Leaf::on_material(index)`. `Pictures { from, lines }` asks for pictures. `KeepGeometry(Vec<usize>)` keeps slots whole. Slots are zero-based material indices from the original glTF. For example, on a tree with trunk, branches and foliage in that order, `KeepGeometry(vec![0, 1])` retains both wood meshes while foliage follows the ordinary distance rules. This selection is independent of `Leaf::on_material(2)`.

`LeafPlugin` registers `LeafMaterial` and `PictureMaterial`, and may be added twice. `LeafLighting::{Forward, Standard}` is a resource that the renderer sets before models are placed.

`Leaf::through()` gives the light let through over the light reflected, for red, green and blue: 0.93, 0.93 and 0.13 for broad leaves, 0.56, 0.55 and 0.36 for needles. `Leaf::material(base)` makes a `LeafMaterial` for a mesh that is not scattered. That mesh needs no `TransmittedShadowReceiver`. The WESL function `osage_props::leaf_light::light_leaf` lights a leaf in a material of your own.

# Invariants

- Without a `Leaf` or `Pictures`, or where the renderer does not draw them, a scatter has standard materials, and each of its meshes two coarser ones at most.
- The shadow of a crown that thins is the crown's as seen, provided that shadow maps measure its distance from the eye. The camera of [osage-render](/modules/osage-render.md#limits) sees to it, but for only one view of a split screen. In another application, give the eye's camera Bevy's `ShadowLodOrigin` if a second one, for an interface, draws to the window: Bevy 0.20.1 may measure from that one otherwise ([aggregate thinning](/algorithms/aggregate-thinning.md)).
- Every mesh of every level of a scatter, with its material and its kind of visibility range (none, abrupt or fading), has one copy drawn for 90 frames once the scatter is placed, in front of the camera and too small to see, so that its pipeline is made then: a pipeline first needed mid-race stalled a bench lap by 0.75 s on the L4 (2026-11-11).
- The distance at which a picture begins goes with the size of its place, counted by eighths of an octave: places of every size share a few dozen visibility ranges. Bevy keeps each range that it meets for as long as the application runs, and has room for 65 535, or for 64 where shaders have few storage buffers, as in WebGL 2.
- A scatter is placed only once its model and textures have loaded and what it asks for is ready: nothing appears white first, and a benchmark can wait for `Waiting` to reach zero to draw the same frames at every run.
- A model that fails to load, or that lacks one of its textures, is skipped with a warning, never waited for forever: scatters, carpets and woods. Tested on a scatter with a lost texture.
- A textured piece without texture coordinates (a trunk of Poly Haven's `fir_tree_01`) is given coordinates wrapped round its vertical axis, rather than drawn white without its texture. Tested.
- A malformed model (a cycle of nodes, an index out of range) places what it can and never loops. In a scatter, nothing is made of a mesh with corners, or attributes, for vertices that it does not have, or given away to the graphics card. It is drawn as it is, up to where a picture takes over: that shows the rest of the model without it. The same goes for the shade and the pictures of a mesh with a vertex that is nowhere (infinite, or not a number), and it does not thin piece by piece. Tested.
- A carpet's window has exactly one instance per cell; moving one cell moves one row of instances; a place is the same at every call, inside its cell, and absent where the ground says nothing grows. Tested.
- A level that would discard the entire crown reuses the previous mesh handle, even if a large trunk survives. An unprotected solid mesh still uses clustering.
- A protected primitive has one level, with the original geometry, at any distance and during prewarming. Only a picture of the model takes its place. A missing slot or a primitive without a material cannot match.
- Clustering, cards and pictures carry linear vertex colour when present. Cards and pictures multiply it with the base factor and colour texture before applying the alpha mask.
- The two foliage levels use the same seed. Their selected pieces are nested. The requested fraction describes a sampling probability. An individual crown may retain a different fraction and cover a different area.
- Piece by piece, the order in which pieces go depends on the mesh alone, and a coarser mesh takes over where it shows the same pieces in the same places.

# Knowledge

- Algorithms: [light through a leaf](/algorithms/leaf-light.md), [a crown's own shade](/algorithms/crown-shade.md), [aggregate thinning](/algorithms/aggregate-thinning.md), [connected pieces](/algorithms/piece-labels.md), [crown pictures](/algorithms/crown-pictures.md), [from leaves to a picture](/algorithms/crown-passage.md), [tree cards](/algorithms/tree-cards.md), [indexed views](/algorithms/indexed-views.md), [cutout atlases](/algorithms/cutout-atlas.md), [filtered coverage](/algorithms/filtered-cutout.md), [spatial batches](/algorithms/spatial-batches.md).
- Used by [osage-kart-roadside](/modules/kart-roadside.md). No world puts a `Leaf` or `Pictures` beside a scatter yet.
- Oracles:
  - The crate's tests: node composition, variants at the origin, broken models, what is shared, what stays whole.
  - `repeated_pieces_share_mesh_and_image_entries` checks that repeated pieces keep their places and share the same entries. Only pictures require the normal texture in this fixture.
  - Run `cargo test --release -p osage-props --lib shared_tree_copy_cost -- --ignored --nocapture` alone to time the synchronous copy of a two-million-triangle mesh and two textures. Compare the first sample with subsequent allocations. The measurement excludes scene setup, background preparation, frame timing and release of the copy.
  - Its seven drawn tests, ignored unless asked for, since they need the driver that draws with the processor (SwiftShader, named by `VK_DRIVER_FILES`). Four are in `leaf_light` (`cargo test -p osage-props --test leaf_light -- --ignored`): [what they check](/algorithms/leaf-light.md#oracle) is the light on both sides of a sheet, each kind of light against the standard material, sheets that a skeleton or morph targets move, and thinning in every pass. Three are in the crate (`cargo test -p osage-props --lib -- --ignored`): a leaf takes [the shade that its crown tells](/algorithms/crown-shade.md#oracle), a crown keeps that shade where a cascade of the shadow map starts or ends, and [a picture](/algorithms/crown-pictures.md#oracle) shows each part where the meshes do.
  - Its example `crown`: one tree against the sun, from 50 m to 2 m, compared with the whole mesh. It draws with the processor or, told `hardware`, with a graphics card, which `timed=200` then times pass by pass. `sky=map cascades=4` gives the light of T3, `sky=air` Bevy's atmosphere and `smooth` the antialiasing of T3. `shadows=300` has the levels of detail of shadows measured from a point 300 m away in place of the eye. It stops at a shader that does not compile.
  - [The render bench](/oracles/render-bench.md).

# Reuse

Any Bevy app: give the asset server the manifest's content as its root, add `PropsPlugin` and spawn scatters. Add `LeafPlugin` for leaves and pictures. `Leaf::material` also serves a mesh of your own, moved by a skeleton or by morph targets as the standard material's. Permissive licence.

# Limits

Full structural geometry can dominate the cost of a distant model. Use the override selectively. Vertex clustering can merge UV seams and average colour across sharp boundaries; thinning cannot lighten a tree whose needles are joined to its twigs. An error-driven simplification would go further. Tree cards serve only trees that are always far, and let no light through: against the sun, a wood is darker than trees with a `Leaf` in front of it.

A `Leaf` goes by what the materials say. Leaves drawn opaque or on one side only need `on_material`: in the library, those of `pine_tree_01` (slot 2) and of `grass_bermuda_01` (slot 0). Stems in the same primitive as the leaves are lit as leaves. There are two sets of ratios, for broad leaves and for needles, and a world cannot give its own. Rectangular lamps, which Bevy draws with its feature `area_light_luts` only, shine through leaves but do not light pictures.

`Leaf` and `Pictures` are for T3 and below: traced light knows standard materials only. An Iris Xe is the only card that has timed them: with a `Leaf` alone a wood takes longer to draw than with neither, and with `Pictures` too it takes [less](/algorithms/crown-pictures.md#cost). Thinning piece by piece takes [more memory, and more triangles at middle distance](/algorithms/aggregate-thinning.md#cost).

A model, or a variant of it, whose colour texture the processor cannot read, compressed for graphics cards or held by a card alone, gets neither a picture nor its crown's own shade, with a warning. A model without a colour texture is pictured in its plain colour. `lines` is read once: a view that changes size later does not move the distance. The copy of a model is made in one frame, and a mesh is handed over in one, whatever its size. A model that is loaded again, as when its file changes, is not followed: what was made of it stays as it was.

A place whose scale differs from one axis to another stretches each part of a model along that part's own axes: it suits a model whose nodes are not turned.

What a skeleton or morph targets move is left out of a scatter or a carpet, with a warning. Placed without its skeleton, such a mesh stops the app under Bevy 0.20; without weights for its morph targets, it stops the pass that draws it. A wood shows it at rest.
