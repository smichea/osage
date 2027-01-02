---
type: Algorithm
title: Progressive surface textures
description: Share a seeded finish across views and change its resident resolution without moving its pattern.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-stream.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, procedural, textures, rendering, lod]
sources:
  - id: wicked
    resource: https://wickedengine.net/category/devblog/2024/06/02/texture-streaming/index.html
    title: Texture Streaming in Wicked Engine
  - id: webgl
    resource: https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/texParameter
    title: WebGL texture parameters
  - id: three
    resource: https://threejs.org/docs/pages/WebGLRenderer.html
    title: Three.js WebGLRenderer
  - id: transfer
    resource: https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects
    title: Transferable objects
  - id: motion
    resource: https://cesium.com/learn/cesiumjs/ref-doc/Cesium3DTileset.html#foveatedTimeDelay
    title: Delaying requests in a moving view
generated: { by: "OpenAI/Codex", at: "2027-01-02T02:45:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A finish can span many objects and appear at two different scales
in one frame. A full bake delays the first textured draw. Replacing
a coarse texture abruptly can make fine lines pop into view.

# Idea

Share the [seeded pyramid](surface-pyramid.md) by version, room,
material and surface. Following Wicked Engine[^wicked], keep the
small levels available, reveal newly resident detail gradually and
wait before releasing detail. Generate a missing level from its
parent on demand.

# Method

Use local bounding spheres and physical tile dimensions in
[`surfaceView`](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-view.mjs).
In each colour view reject spheres outside its frustum. For perspective
divide the larger focal length in pixels by the nearest possible
depth. Multiply by the maximum length scale, the longer tile side
and the factor `sqrt(1 + slope²)` from the perspective derivative.
Bound scale by the square root of the largest absolute row sum
of the Gram matrix, shared with the [grid test](projected-cell.md).
Bound slope by the radial distance of the centre plus the radius,
divided by that depth. A near-plane intersection requests the cap.
For orthographic views the focal scale already gives pixels per
unit. Divide long walls into short bounds to limit overestimation.

Consume the maximum demand across users and cameras on the next
`advance()`. Begin with 64² through 1². Double until there is 15%
headroom or the cap is reached. In the default per-tile mode
demote only after 24 consecutive
requests below 37.5% of the current width. Missing submissions
count as zero. Demotion reuses the resident CPU levels. For a finite
`maxBytes`, use the [pool allocation](surface-budget.md) to
choose retained detail and count overlap across all finishes.
Under pressure this can demote a visible finish earlier. Raise
the minimum mip gradually before replacing it when the detail
loss would be visible. Count consecutive missing requests separately
from requests for less detail. Completing a smaller upload resets
the latter counter. It cannot extend the finite pool's hold on a
hidden texture, even when another surface is moving.

With `protectBases` and a hold above one update, track the two
finishes on either side of the final visible base grant when
space runs short. The [budget check](surface-budget.md#method)
can defer the first two losses of rank for the same pair.
Retain the loss count on recovery only if the waiting finish
is still larger in raw pixels. Clear
this history when capacity in bases changes or either finish
is released. All uploads still require a current grant.

To defer expensive promotions in a moving view[^motion], set
the largest new width for the next update. Restrict each ideal
width to the greater of this limit and the resident width
before assigning memory. Clamp both to the profile cap. Drop
incompatible worker jobs and discard obsolete partial uploads.
Ordinary reductions, demand history, fades and idle eviction
remain active. Recompute the limits on each advance.

With a finite pool and `holdRefinements:true`, keep a single
outstanding CPU refinement across a dip while the resident
parent still has its grant. Require raw demand of at least
37.5% of the child's width, enough room for both chains, no
other required changes and no waiting fixed upload. The
growth cap still applies. Stop waiting at the hold interval
or when the view settles. While waiting, keep the same worker
or its returned packet. Only schedule that packet for upload
if the allocator grants the child again. Drop the wait on
competing demand. On return, let a new base or higher-ranked
refinement go first. Cancel and dispose any incomplete GPU
pair immediately. If the grant disappears between the colour
and relief uploads, its finished CPU octave can use the same
bounded wait. Upload colour again before relief after a fresh
grant. The default is off.

One worker generates one packet at a time. Clone the parent,
keeping it valid for context restoration. Transfer the child's
buffers back[^transfer]. Prepare one plane per update using
`initTexture`[^three]. Swap only when all required planes are
ready. For growth, lower `TEXTURE_MIN_LOD`[^webgl] from one to
zero in six equal steps and restore the WebGL default. This fades
the new mip with the existing trilinear sampler.

With `fadeBase:true` the first completed 64² map starts at a
minimum level of two (16²) with zero height. Let `t` go from
zero to one in `fadeFrames` displayed updates. Add `2*(1-t)²`
to the existing growth or reduction floor and publish `t` as
`current.reliefScale`. A higher initial floor made the last
visible change on limestone larger. A linear increase of height
alone left the colour cut on enamel. See the [entry comparison](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#first-map-transitions-in-webgl).

Keep the remaining steps per resident finish. An upload or a new
user of an existing finish inherits the current progress. Only a
fresh residency starts over. The initial ramp does not hold up
other uploads. An immediate promotion adds one to the floor on
the new double-width chain, keeping the previous sampling range.
If the renderer temporarily loses a texture handle, keep changing
height and retry any outstanding reset when the handles return.
Select the texture unit explicitly before binding through Three's
state cache. A binding cache hit can leave another unit active.

An unbound, immutable byte texture with one level can join the
same queue. Deduplicate by texture identity, reserve the allocation
and replan before uploading. Keep one upload slot per update for
the whole pool. The [static lighting](box-pages.md) can arrive
after a view already has fine material textures.

An optional `advance({admitFixed})` asks for permission to submit
a prepared fixed map. The pool checks its own memory limit first.
Just before `initTexture` it offers the byte count recorded at
`pin`. Only a literal `true` admits the map. A refusal keeps it
pending and allows a smaller map later in the queue to pass.
An exception goes to `onError` and counts as a refusal. The pool
retains one fixed upload slot per update. The predicate applies
only to this call and leaves generated surface planes alone.

During an update a nested `advance()` on the same pool returns
`false`. Each new reservation gets a sequence number. Stop at
the first reservation made during the scan, even if the predicate
removed and reinserted the same map. Recheck ownership after
admission and after submission to avoid publishing a disposed map.

A [room preview](surface-preview.md) can reserve its single map
before the serial worker fills it. Let a pending job finish,
then give the preview the next free worker slot. Keep other
ready fixed uploads eligible. Release cancels an active preview.
Failure drops the reservation and leaves the tint available.

# Invariants

Check each returned level before creating textures. Colour and
relief require Uint8Array views of exactly four and two bytes
per texel respectively. A packed plane takes two or four bytes
per texel. Reject a wider element type even at the right length.

Every exposed chain reaches 1². The same colour and relief levels
become visible together. An undelivered job cannot overwrite another
recipe. Dropping one user leaves the maps alive for all others.
At most one worker packet and one staged upload set exist per
pool. CPU demotion can proceed while an unrelated job is pending.

# Cost

The optional wait scans pending work and live texture bytes
on a dip. It can retain the child CPU buffer until the next
grant or expiry. It adds no GPU reservation. Worker execution
and transfer to the CPU can still be wasted on long dips.
For a separate colour and relief promotion from 128² to 256²,
the retained child adds 393,216 CPU bytes. A new complete pair
overlaps the resident pair at a nominal peak of 655,356 GPU bytes.

Per update, scan users and referenced finishes. Each colour view
tests its submitted bounds. Storage grows with the sum of resident
texel counts and one replacement. Growth from 256² to 512² holds
up to 2,621,436 nominal texture bytes for the old and new pairs.
By default the CPU retains both maps even with a colour-only GPU
budget. In [packed mode](surface-plane.md) the CPU retains only
the requested layout plus mean values. For detailed surfaces the
same replacement needs 1,747,624 nominal texture bytes. The two
roles share an upload, a mip floor and one disposal.
Frequent changes cost more uploads than one fixed allocation.

The fixed upload scan visits the pending maps in insertion order.
With a finite ceiling it measures resident textures and the largest
replacement once, at the first ready map. The work is linear in
the fixed maps and material entries, apart from callbacks. With
an unlimited ceiling the scan skips both measurements. A memory
refusal stops the scan. A caller refusal lets a later map try.

# Failure modes

The projection assumes rigid or orthogonally scaled transforms in
metres. It cannot see occlusion or arbitrary UV distortion. Recheck
the bound for shear. A pending upload or ongoing fade can delay
work on other recipes. The optional pool ceiling covers nominal
texture data. Other pools, CPU buffers and driver overhead are
separate. Without that ceiling the caller must limit active finishes.
Deferred work can concentrate large uploads after the camera stops.
A growth limit does not constrain fixed maps or guarantee a time
budget. A continuously restricted view can stay at reduced detail.

A timeout or invalid base or refinement packet gets one retry
after 30 updates. If
that also fails, stop growth. An upload failure also blocks new
uploads for that entry. Release and reacquire to reset it, or
leave it idle for a complete hold interval with a finite pool.
Fading relies on the r187 WebGL state cache and texture handles.
Without handles at publication the mip range switches immediately.
Relief can still rise gradually. Recheck after renderer upgrades.

# Alternatives

A fixed bake avoids repeated uploads. Baking every requested
resolution independently repeats work on the coarse levels.
GPU feedback can measure actual sampled mips. The current bound
requires no feedback buffer. See [D-1043](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1043--refine-shared-procedural-textures-on-demand).

For fixed uploads, compare with the serial pool at `4d65dc10`
using Three.js 0.187.0[^three] (2 January 2027). Retaining coarse
levels[^wicked] helps when changing detail. A pinned preview has
one level, so its whole padded image must fit. The existing pool
limits residency and sends at most one fixed map per update. Two
pools can still submit two images in one frame. The target is zero
fixed submissions over a shared byte allowance, while a smaller
map that fits can still pass. Keep automatic order when the caller
supplies no allowance. Measure submissions and fallback visibility
separately from frame time.

Compare a scan that totals resident bytes before each offer with
a single snapshot at the first offer. The former sees a release
immediately but visits every resident for every refusal. The latter
targets linear work even if the caller refuses every map. It may
defer use of newly freed space by one update. It is safe only if
the same pool cannot upload or grow another resident during a scan.

# Oracle

Run `node --test crates/osage-procedural/web/surface-admission.test.mjs`.
Offer a padded 800-byte preview with 799 bytes available. Its tint
must stay usable without submitting the texture. With 800 bytes,
check one submission, including when the callback tries to advance
the same pool. Also check two pools sharing one allowance, errors,
cancellation and automatic order when no predicate is supplied.

The 25 admission tests passed on 2 January 2027. For a local
stress check, pin 4,096 eight-byte maps with a 32,768-byte
ceiling. Refuse every offer and check that there are no uploads.
An earlier implementation that recounted the pool before each
offer took 100.66 ms per update. The single count took 1.15 ms
(Node 26.12.0, medians of 11 alternating pairs after three warm
updates each on the i5-1335U). This compares two versions of
the admission feature under concurrent work. It measures CPU
scan time with a mock renderer. It does not measure gameplay.

Run `node --test crates/osage-procedural/web/surface-stream.test.mjs`.
On 25 December 2026 the Node 26.12.0 worker and upload simulation
on an i5-1335U used two version 2 limestone finishes in room 127,
surface keys 1 and 2. Allow one detailed 64² base (32,766 bytes
for separate maps or 21,844 packed), hold 24, fade the base over
six updates and deliver work at the next update. Warm up at
50 and 40 px for 32 updates. Then exchange widths every two
updates for 60, starting at 50 and 40. Compare `protectBases`
off and on. Both finishes remain visible, so idle priority
does not affect the control.

With either layout the count of updates with nonzero relief
rose from 3 to 60. Worker requests fell from 29 to zero and
uploads from 28 to zero. Sum the raw width of the finish with
resident maps on each update. This rose from 140 to 2,700
for separate maps and from 1,260 to 2,700 packed. Exchanging
widths every six updates instead delayed each switch and
reduced those sums from 2,010 to 1,830 and 2,460 to 2,280.
These are residency counts and demand proxies. The simulation
does not measure shaded pixels or frame time.

With the same warm-up, change A to 40 px and repeat 50, 44,
44 px for B. Although B remains larger, A wins back the slot
on the third update. Clearing the counter there used to
deny B all 60 updates. Now A yields on the fifth update and
B appears on the sixth when packed, seventh with separate
maps. Ending the cycle at 40 or 39 instead of 44 keeps the
original maps for all 60 updates with no new uploads.

The interrupted pair test runs ten cycles of two updates at
120 projected pixels and two at 97.5 with a delayed worker.
Check the first publication, packet count, uploads, live bytes,
expiry, release, a new base, a neighbouring shrink and a lower cap.

The stream test alternates projected widths of 112 and 110
with a four-update worker. Check publication, expiry, loss of a
grant, worker cancellation and peak storage. Versioned limestone
users must never share height parents.

[Surface budgets](../oracles/surface-budgets.md) checks packet
equality, lifetimes, memory, first draw, fixed image controls,
transitions, reflection and return to the original view.

# Reuse

For a packed opaque source, `surfaceVariants(source,recipe,detailed)`
in the same module links a family of lighting materials. Start
from an unbound standard source. Clone its material properties,
forward its program key and invoke its compile hook with the
copy as receiver. Call `include(copy)` before its first draw.
The group supplies the decoder, metric relief in detailed mode,
and a one-texel estimate outside the stream budget (two bytes
for colour or four with relief). The source keeps its own tint.

Call `update(handle.current)` on every changed advance, including
fades on the same texture and eviction to an empty handle.
The group updates the material and its last compiled sampler
slots together. A hidden copy can otherwise retain the CPU
mip chain until next drawn. Disposing a copy removes it from
the group. Dispose all copies, then the group, then release
the handle. Detachment restores the source and drops its
compiled plane decoder. Never share a group across recipes
or incompatible packed layouts.

For aggregate on a continuous projection, the optional fourth
argument `{varyAggregate:true}` enables [shared offsets](aggregate-projection.md)
on the source and all copies. Keep one unwrapped UV frame
across mesh cuts and lighting changes.

Create one `surfaceStream(renderer,options)` per renderer and budget.
The optional positive integer `maxAnisotropy` defaults to four.
Limit each uploaded map to the lesser of the request and device
capability. Unsupported hardware uses one. A higher limit can
increase internal texture reads on oblique surfaces.
Call `acquire(recipe)` for each user. Call `advance()` once before
the frame, then rebind all consumers if it reports a change. Submit
`handle.request(pixels)` from every colour view. Keep the fallback
whenever `handle.current` is missing, including after eviction.
Continue submitting visible demand on the fallback. Detach materials
before `release()`.

The default first map is immediate. To use `fadeBase`, set each
source material's `bumpScale` to its [nominal height](surface-relief.md)
times `handle.current.reliefScale` on every change, including
updates where the texture object is unchanged. Sync any lighting
variants afterwards. Zero `fadeFrames` disables both transitions.
After a successful minimum mip change the stream records the
floor in `relief.userData.osageMipFloor` when relief is present.
The [limestone option](surface-relief.md#optional-limestone-joints)
uses this value for both packed and separate textures.
The first-map ramp uses the existing textures and uniform, with
up to six additional updates at the default length. Reflections
can require redrawing on those updates.
During a turn `advance({maxGrowthSize:256})` permits growth to
256² and allows useful 512² maps to remain. Choose a supported
size from 64, 128, 256 and 512. Resume `advance()` to restore
normal growth. Use a single choice for all views of a pool.

For an R8, RG8 or RGBA8 Three.js DataTexture with tightly packed
bytes and no mip generation, use `pool.pin(map, minFreeBytes)`.
The optional minimum guards admission when a caller wants room
for base levels. Bind the returned handle's `current` when ready.
`pool.pending` reports a worker job or staged work waiting for
upload. A fade or the hold interval can continue independently.
Detach and dispose fixed maps to cancel or release them. The pool
disposes any remaining pinned maps on shutdown. A
[box light stream](box-entry.md) restores source meshes on
map disposal. Its transition can outlast the pool's last upload.
Dispose the pool on exit. The [river bank](river-masonry.md) shows
the lifecycle for a single shared wall finish.

For a shared upload allowance, pass the same `admitFixed(bytes)`
function to every participating pool each frame. Deduct the cost
when returning `true` and reset the allowance at the next frame.
With 31 bytes left, a 32-byte map waits while an 8-byte map can
upload. A map larger than every allowance stays pending. A plain
`advance()` restores automatic uploads.

Admission reserves the cost of an attempt. A cancelled or failed
upload gives no refund. A renderer error disposes that reservation
and consumes the update's upload slot. Check the handle to know
whether a texture became current. The charge counts texel data
including padding. Driver memory, bus traffic and frame time need
separate measurements.

[^wicked]: [Wicked Engine texture streaming](https://wickedengine.net/category/devblog/2024/06/02/texture-streaming/index.html).
[^webgl]: [WebGL texture parameters](https://developer.mozilla.org/en-US/docs/Web/API/WebGLRenderingContext/texParameter).
[^three]: [WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html).
[^transfer]: [Transferable objects](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects).
[^motion]: [Cesium camera motion and delayed tile requests](https://cesium.com/learn/cesiumjs/ref-doc/Cesium3DTileset.html#foveatedTimeDelay).
