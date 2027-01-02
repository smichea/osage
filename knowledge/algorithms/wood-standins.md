---
type: Algorithm
title: Directional pages and persistent tree shadows
description: Select a bounded group of directions and keep tree shadows through colour handoffs.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/src/pages.rs
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, streaming, rendering, shadows]
sources:
  - id: views
    title: Osage holographic textures, experiments eleven and twelve
    resource: https://github.com/smichea/osage/blob/main/research/09-holographic-textures.md
  - id: windows
    title: Native hologram view windows, D-1113 to D-1119
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/hologram-window.md
  - id: cards
    title: Osage shadow replacement
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/shadow-replacement.md
  - id: visibility
    title: Bevy 0.20.1, camera visibility classes
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_camera/src/visibility/mod.rs
  - id: lighting
    title: Bevy 0.20.1, light culling
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_light/src/lib.rs
  - id: pbr
    title: Bevy 0.20.1, PBR lighting and shadow lookup
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/pbr_functions.wesl
  - id: retention
    title: Paris encoded page cache
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/paris-page-cache.md
  - id: leaf
    title: Measured leaf reflection and diffuse transmission
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/leaf-light.md
  - id: route
    title: Directional tree pages on a moving route, 2 January 2027
    resource: https://github.com/smichea/osage/blob/main/research/wood-pages.md
generated: { by: "OpenAI/Codex", at: "2027-01-02T09:28:10Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A view-dependent plot can span hundreds of images. Loading every
direction first consumes several gigabytes. Substituting on directory
discovery leaves a hole on a slow or failed transfer. A camera ray
can hit a branch metres behind the bounding box. Sampling the sun's
shadow there requires the branch position. A box-shaped caster would
also obscure the spaces between trees.[^views]

# Idea

Keep a playable set of [tree cards](tree-cards.md). Admit a small set
of relevant plots and only one independently usable directional page
per plot. Change camera visibility when the replacement has a prepared
draw. Keep the same casters in the light's view.[^cards]

# Method

1. Associate each original placement index with an optional plot
   entity. Keep that index through partitioning so the atlas variant
   and vertices are unchanged. Build the atlas once per wood. Keep
   unmanaged trees in their own groups.
2. Cull cheap plot bounds against the active world view. Rank the
   survivors by distance divided by radius, weighted toward the
   centre of the view. A small retention advantage
   reduces oscillation. Bound the count and divide the texture
   allowance among slots before admission.
   Read the largest advertised `level=WIDTH` within the client's
   preference from the plot directory. Check that the corresponding
   `wWIDTH/stream.json` has that width. With no suitable offer the
   base pack passes through the same admission checks. A change of
   preference cancels the outstanding read and drops remote indices.
3. Transform the eye into the capture frame. For offset `(x,y,z)`
   from the photographed centre use `atan2(x,z)` for azimuth and
   `atan2(y,hypot(x,z))` for elevation. Beyond either end of an axis
   allow only half its sample interval, at most three degrees.
   Outside that support stop requesting images and withdraw the
   page. The centre test cannot guarantee support for every ray
   across a large stand. Round each grid index within the bounds.
   Select the rectangle containing that sample,
   clipped at the final column and row. A camera inside the proxy
   box keeps the cards. When the current block would need reduction
   after transfer, keep a usable resident copy and defer a new read
   until the same camera has stayed within 20 cm and about one
   degree of an anchor for 400 ms. Use elapsed real time. These
   thresholds are experimental. Metadata and compact blocks that fit
   can arrive while the player moves.
4. Read a local rectangle of PNG triplets or one independently
   decodable packed block. For lit blocks check all four series and
   their transfer sizes first. Read depth, mask, albedo and normals.
   Skip the redundant prelit picture. Check dimensions and actual
   frame counts and apply the mask to depth. Undo alternating row
   order. When reducing, select the same nearest covered texel for
   all three planes. The [offline packer](/modules/osage-hologram-stream.md)
   uses the same rule before encoding the optional level. Build
   contiguous arrays on a worker.[^windows]
5. Check continuing interest between reads and decodes. A turn can
   invalidate the request while one series is still in flight. Give
   complete, decoded blocks priority in the encoded cache. On explicit
   cancellation only, keep whole file responses in spare bytes at the
   eviction end of the queue. Resume by reading the missing files.
   Decode and check the assembled block again before use. Discard the
   group on any transport or decoding error. Share a retry deadline across siblings when
   the directory is unavailable. Double its delay from two seconds
   to a maximum of 32 seconds. Move a hit to the newest position after validating
   it again. Use the live index identity and block coordinates as key.
   A new scene at the same address gets a different identity.[^retention]
6. After the first usable index, prepare the page material
   at most once per reader. Reuse the mesh layout, lighting
   and shadow reception of a real stand. Submit one zero-area triangle
   with a two-layer, one-pixel array for up to 90 frames. The primer
   requests no pictures and carries no stand identity. It cannot
   withdraw the base. Camera specialization may still need compilation.
   Recheck the plot, current view, budget and page on return. The
   render phase must report the designated child with a nonempty
   draw range and compiled pipeline. Match the entity generations
   and material again in the main world. Keep the last completed
   observation across overlapping simulation and render updates.
   A completed view missing that item revokes its coverage. Withdraw the cards from
   the mesh camera class only while this signal holds. Leave their
   visibility to the sun intact.[^visibility][^lighting]
7. For a lit masked depth hit, rotate the centre-relative point
   `h` by the same yaw as the normal and add the world-space centre.
   Use this position for lighting and update the perspective view
   vector toward the eye. Keep the old position on a miss and
   the orthographic view vector for parallel rays.[^pbr]
8. For lit, masked depth pages, turn an interpolated normal toward
   the eye. Unlike an individual [leaf](leaf-light.md), a plot also
   contains wood. Keep one opaque lighting response.[^leaf] Project
   the hit into the current view, reject points outside its depth
   range and use clip `z / w` for the fragment depth test against
   opaque objects. On a miss use the interpolated box depth. Keep
   the other materials on their original pipeline.

# Invariants

Only a complete triplet can replace a group. A failed request,
unsupported input or stale child cannot retire it. The bounding
volume never casts a shadow. The light's layer mask is unchanged.
These choices affect presentation only.

# Cost

One full RGBA triplet costs `12 * width * height` bytes per sample.
A 100-view 2048 by 1160 plot would need 2,850,816,000 decoded bytes
before temporary arrays. Eight such views, reduced by two on both
axes, need 57,016,320 resident bytes. Count the original samples
while preparing them. The texture allowance covers final arrays.
Allow for the worker, decoder scratch, meshes, cards, command
queues, encoded cache and transient GPU copies separately. A cap on the final
arrays alone cannot establish a process memory ceiling.

# Failure modes

A single rectangle samples fewer directions than the complete
angular footprint. Edge clamping, a view change during a read or
a poor match between proxy and photographed trees can be visible.
Card shadows approximate foliage. [Opaque strips](wood-shadow-strips.md)
can lower the cost of many overlapping masks at a grazing angle at
the expense of fine gaps. The reconstructed surface for a received
shadow is sensitive to errors in the depth plane. For an original
capture, use the [precise depth check](/modules/osage-hologram-stream.md)
when the larger files fit the transfer budget.
The combined texture lacks a wood mask. Applying needle transmission
to the whole stand made the trunks too bright at low sun. Keeping
one opaque response also loses light through real needles. Writing
fragment depth can limit early rejection. Transparent plots still
sort as entities. Compare the midday and low sun runs.[^route]
The phase observation does not prove actual pixels or presentation.
File sizes and decoded dimensions do not establish authenticity.
The source needs a trusted publisher and versioned data for use
outside a controlled trial. Multiple independent world cameras
currently fall back to the base.

# Alternatives

A complete [sliding window](hologram-window.md) can preserve the
full footprint at higher source residency. Full nearby meshes give
the light better geometry when affordable. A separate photograph
from the sun would require coverage of its path. The available
camera grid cannot supply all these directions.

# Oracle

Run the `osage-props` coverage tests, the `osage-hologram` page and
phase tests and the `osage-hologram-stream` transport tests. Compare
the same fixed and moving native views with no pages, delayed pages
and available pages. Check silhouettes and ground shadows at matching
times, the route and camera hashes, transferred bytes, peak memory,
frame distribution and input response. A fixed camera and a
preinstalled directory cannot certify cold online entry.
Include shader preparation in cold measurements. Record the first
read, prepared draw, acknowledgement and visible change separately.
Compare asynchronous play with the synchronous benchmark under the
same camera poses and cache conditions.

# Reuse

Use for fixed groups of foliage with an available simpler representation
and independently addressable images. Keep the page selector separate
from the engine's choice of simulation or world authority.

[^views]: The capture grid and masked ray define the coordinate frame.
[^windows]: The existing depth-aware reduction is the resampling baseline.
[^cards]: The browser precedent separates colour and shadow coverage.
[^visibility]: Mesh class membership controls the camera lists.
[^lighting]: Sun culling tests inherited visibility, bounds and caster exclusion.
[^pbr]: Directional shadow selection uses the world-space shading point.
[^retention]: The Paris reader also checks digests. These legacy view packs only carry structural declarations.
[^leaf]: D-1250 gives the underlying ratios and the single-sum leaf alternative.
[^route]: The local comparison measures lighting and transfer costs on a repeatable route.
