---
type: Algorithm
title: A shared byte budget for procedural textures
description: Allocate visible detail across finishes while reserving space for atomic texture replacement.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-budget.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod, memory]
sources:
  - id: pool
    resource: https://docs.o3de.org/docs/api/gems/atom/class_a_z_1_1_r_p_i_1_1_streaming_image_pool
    title: Open 3D Engine streaming image pool
  - id: control
    resource: https://docs.o3de.org/docs/api/gems/atom/class_a_z_1_1_r_p_i_1_1_streaming_image_controller
    title: Open 3D Engine streaming image controller
  - id: priorities
    resource: https://dev.epicgames.com/documentation/en-us/unreal-engine/texture-streaming-overview-for-unreal-engine
    title: Texture streaming overview
generated: { by: "OpenAI/Codex", at: "2026-12-25T22:24:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A per-tile limit cannot bound a room with many different finishes.
A replacement briefly needs two complete textures per channel.
A priority based only on submission order can strand a blurred
foreground surface behind a sharper distant one.

# Idea

Use one ceiling for a pool[^pool] and make one controller[^control]
responsible for all grants. Separate the ideal size, retention and
load order[^priorities]. Account for one overlapping replacement
even after the nominal steady allocation has been chosen.

# Method

Aggregate requests across users of each [shared finish](surface-stream.md).
With a finite byte limit, ignore isolated dips by taking the larger
of the last two demands. Disable that history if the hold is one
frame. A missing request contributes zero. Count idle frames from
actual submissions.

For views that [limit growth during movement](surface-stream.md),
clamp ideal widths before making the list of grants. This keeps
ineligible refinements from displacing existing textures. The
projection used to score eligible levels remains unchanged.

A finish can receive 64², 128², 256² and 512² up to its requested
size and the local ceiling. Rank visible bases first. Protect
recently granted bases during the hold interval, then rank
visible refinements and finally other idle choices. A base held
for an offscreen surface still yields to an incoming visible
base. Idle priority decreases with frames since last use. For a
projected width `p` and cap `c`, use `p` below the cap and
`c × (1 + 0.5 × (1 − c/p))` above it. This saturates at 1.5 times
the cap even for an infinite projection. Divide by the candidate
width. Multiply by 1.125 for a previously granted level while the
view is changing. Break ties with the stable recipe key. Once
the entire pool has identical raw requests for the hold interval,
use the ideal widths and remove the retention advantage.
The `protectBases: false` control lets extra visible detail
displace every idle base before the end of the hold interval
and disables the following check.

When visible bases alone exceed the ceiling, all granted levels
are 64² and cost the same. Remember the last admitted finish and
the first denied one if both received a nonzero raw request.
When the same pair reverses across the same boundary, keep the
previous choice through two losses. Use the regular order on
the third. When the holder recovers in rank, clear the loss
count unless the same waiting finish is still strictly larger
in raw pixels. This lets a larger request win despite brief
recoveries due to retention. Skip the wait if either request disappears,
the new winner requests at least twice the current holder's raw
width, the view has settled or the hold interval is one update.
A different pair follows the ordinary priorities immediately.
This check uses the previous plan independently of worker progress.
See [D-1194](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1194--keep-the-last-visible-texture-base-through-a-short-reversal)
and [D-1197](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1197--count-losses-while-the-same-raw-request-stays-ahead).

The [stream's optional refinement wait](surface-stream.md)
does not enter this ranking. Waiting CPU work needs a new grant
before occupying any texture bytes.

Walk the ordered choices. A larger level requires its predecessor.
Charge the difference between the two chains and update the
overlap reserve. Skip a grant if it would exceed the ceiling.
Service evictions and reductions before applying growth. A forced
reduction that loses visible detail raises the mip floor gradually.
A CPU reduction can proceed while an unrelated worker is busy.
Rebind plain materials if a base loses its place.

# Invariants

The nominal chain cost at width `n` is `(4n² − 1)/3` times the
texel size. Use four bytes for colour or six for colour plus
relief by default. With a [colour plane](surface-plane.md)
use two bytes for colour or four with relief. Each plan
reserves the largest half-width chain among granted sizes above
64². For a reduction, the replacement fits the current reserve.
For a doubling, the old chain fits the new reserve. Initial bases
have no predecessor. Reclaim before growth and stage one replacement
at a time. These conditions bound the old and new texture data
even between the two plane uploads. Subtract the entire fixed
reservation from future grants. Reclaim under the old ceiling.
Upload a waiting fixed map only when current storage plus its
bytes and the current overlap reserve fit. Finish or discard
any partially uploaded colour and relief pair first. Select new
replacements after processing that frame's demand, so a queued
promotion cannot precede a newly required reduction.

Charge a [provisional atlas](surface-preview.md) at reservation
time, even when its backing store is temporarily on the worker.
The worker transfers the same array back. Per-finish scalar
metadata is outside the nominal texture ceiling.

# Cost

For F finishes, sort at most 4F choices and scan the users and
finishes. Temporary plan storage is linear in F. The boundary
check reads two sorted choices in constant time. The stream
keeps no boundary state if all registered bases fit.
`pool.usage`
reports current nominal texture data and CPU level arrays held by
the pool, counting shared mip buffers once. Pending fixed maps
count towards CPU arrays on admission. The limit covers live
texture data including uploads in progress. Worker copies, driver
padding, deferred frees, all other assets and JS objects require
separate allowances.

# Failure modes

A ceiling below one base per visible finish requires untextured
fallbacks. A stable tie can keep the same finish on fallback until
the view changes. A larger budget can also promote one finish at
the expense of two others. The worst visible demand per texel can
improve even if two surfaces lose detail. Repeated turns cause
repeated uploads. Work can
remain pending through a fade. The projected width is conservative
and ignores occlusion. Holding prior choices while moving can
temporarily reduce detail on a newly visible object. A sustained
loss of rank can delay a replacement by two more updates.
A slight raw advantage that never overcomes the retention
bonus can still leave the waiting finish untextured during
motion. Several surfaces
crossing the boundary together can still cause repeated evictions.

# Alternatives

A uniform cap needs no priority sort. A frozen first allocation
saves transfers on subsequent turns. Both can lose foreground
detail. See [D-1044](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1044--budget-procedural-textures-across-a-view)
and the two subsequent corrections.

# Oracle

[Surface budgets](../oracles/surface-budgets.md) instruments actual
plane submissions, checks a one-byte boundary and an alternating
view, and compares twelve finishes on a turn and return.

The [settled comparison](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-budget.test.mjs)
enumerates complete plans for four groups of three visible finishes.
It sums the actual mip squares and allows one overlap chain for
replacement. At each feasible byte threshold and just below it,
compare the count of bases and, when all fit, the largest ratio
of requested pixels to granted width. This excludes movement,
failed recipes, retained hidden bases and fixed reservations.
The [stream checks](surface-stream.md#oracle) also cover a brief
priority reversal under pressure, sustained loss, immediate cuts,
acquisition order and a one-byte shortfall at the third base.

# Reuse

Set `maxBytes` on [the pool](surface-stream.md). Submit every
visible user's demand even on its plain fallback. Keep a single
pool per renderer and budget. A zero ceiling leaves all surfaces
on fallback. Omitting it keeps independent per-tile limits.

[^pool]: [StreamingImagePool](https://docs.o3de.org/docs/api/gems/atom/class_a_z_1_1_r_p_i_1_1_streaming_image_pool).
[^control]: [StreamingImageController](https://docs.o3de.org/docs/api/gems/atom/class_a_z_1_1_r_p_i_1_1_streaming_image_controller).
[^priorities]: [Texture streaming overview](https://dev.epicgames.com/documentation/en-us/unreal-engine/texture-streaming-overview-for-unreal-engine).
