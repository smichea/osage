---
type: Algorithm
title: Geometry hysteresis across resolution changes
description: Keep the choices of many fixed pixel grids with one distance per camera and placement.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/instance-detail.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, geometry, lod, resolution]
sources:
  - id: decision
    title: Carry camera motion through a change in resolution
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1185--carry-camera-motion-through-a-change-in-resolution
  - id: step
    title: Spread simplifications while keeping the camera history
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1190--spread-simplifications-while-keeping-the-camera-history
  - id: lod
    title: Three.js r187 distance thresholds
    resource: https://github.com/mrdoob/three.js/blob/r187/src/objects/LOD.js
  - id: presentation
    title: Advance detail once for a presented view
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1195--advance-detail-once-for-a-presented-view
  - id: reset
    title: Invalidate stepped density on a display resize
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1198--invalidate-stepped-density-on-a-display-resize
generated: { by: "OpenAI/Codex", at: "2026-12-25T22:22:10Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A camera drawing at 50% may accept coarser geometry than it
would at 65%. The [ordinary selector](instance-detail.md)
can keep that choice indefinitely after the increase.
Resetting on growth can erase a legitimate choice made during
an approach. A dormant selector per grid misses movements that
occur while another grid is drawing.

# Idea

Consider an ordinary selector[^lod] at each possible fixed
effective focal length. A single distance can describe all
the boundaries crossed during motion. Advance that distance
once per placement. Query it at the actual focal length[^decision].

# Method

Use `poseRetention: true` in `instanceDetail`. Let f be the
focal length in pixels including any horizontal mean factor.
Write the projected size of an omitted feature of length a as
a f / d. In perspective divide the near side distance of the
sphere by the placement scale, the parent scale and the view
magnification factor. Use a factor of one for radial or mean
projection. In orthographic projection d is the reciprocal of
the combined scale.

Let R be the exit to entry ratio and H the previous retained
distance. Initially H is zero. Set H to max(d, min(H, R d)).
Use the largest level for which a f / H is within the pixel
budget P. Compare a f to P H directly so rounding depends
only on the retained distance at fixed f. A zero scale in
a valid view gives infinite distance and accepts every
omission. Reset to zero and select the source on an invalid
view or near-plane crossing.

To spread simplifications, optionally set `densityStep` to
a finite S greater than one[^step]. Keep the previous actual
focal length and the focal length F used for selection in
each camera. Start at F = f. If f grows, even part way back,
set F = f immediately. Otherwise use F = max(f, previous F / S).
Compare a F to P H. Advance H from the pose exactly as before.
Clear both focal lengths if f is nonpositive or nonfinite.

For multiple submissions of one view, use a shared
`presentationDensity(S, projection)` in place of the local
`densityStep`[^presentation]. The caller supplies the full
camera and physical grid before rendering any tile. Compute
F once from that lens. Use the same reading for all participating
batches on the declared grid or integer tiles of that grid,
regardless of order. An independently projected tile can round
to the other side of a threshold. The complete lens determines
the choice even at that boundary. The pose calculation and the
assignment of geometry IDs still run on each submission.

Other cameras, grids outside the declared dimensions and
submissions outside the callback use their actual focal length.
Only a successful presentation updates the pair of scalars
stored per camera, even if a particular batch is culled. A
false return or exception discards the step. The per-placement
distances still reflect any poses that the batch observed.

When the physical display dimensions change, call
`presentation.reset(camera)` between presentations[^reset].
This deletes the density pair for that camera alone. The next
presentation starts at its exact focal length. All retained
distances survive. Keep the pair when only the resolution of
the moving view changes on a fixed display.

# Invariants

At a fixed effective focal length write b = a f / P.
The ordinary test accepts the omission when d ≥ b or when
it was already accepted and R d ≥ b. If the previous
acceptance is H ≥ b, the new one is precisely
max(d, min(H, R d)) ≥ b. Starting from the source proves
this for all positive boundaries by induction. Ordered features
give nested decisions, so one distance covers every level.
The distance update is idempotent at a fixed pose. Mirrors
use their own camera histories and shadows leave both untouched.

F ≥ f, so a stepped read can only add detail relative to the
same pose history read at f. At S = 1.15 a drop from full
size reaches 65% on the fourth draw or 50% on the fifth.
The choices then agree even if the camera kept moving.

# Cost

One double per placement per live camera instead of one or
four bytes for a level ID. The clamp and scale calculation
run once per placement. There is one search over levels and
one batched draw list regardless of the number of grids.
Stepping uses two scalars per camera and at most one division
per batch for the step. It can submit extra triangles during
the decline.

# Failure modes

The effective focal length is factored out completely. True
changes in density, including lens zoom, can still alternate
across a boundary. The default read follows drops immediately.
A step can still switch a group of equal distances together.
A small rebound can release several pending simplifications.
Reading 65% directly after full size can therefore give more
detail than reading 65% after a 50% draw. Keep the default
in comparisons that require identical inputs in both orders.
The local step advances at each draw even at a fixed pose.
Use a presentation for adjacent tiles or repeated passes.
Changing camera pose, zoom or source grid during a presentation
violates the shared lens assumption. Use view offsets in
physical source pixels. Rounding independent logical crops
can create inconsistent pixel densities.
Neither mode allows `holdOnResize` or `refreshOnGrowth`.
When changing lens, the reference holds effective focal
length fixed for the history and uses each pose's geometric
factor. Use static placements and independent camera objects.
Roundoff can affect comparisons at exact thresholds. A culled
batch observes only poses at which its colour callback runs.

# Alternatives

Keep ordinary hysteresis on a single grid. Use the independent
[resize controls](instance-detail.md#method) for a one-draw
delay, a gradual release or immediate refresh after a large
increase. The ordinary step with refresh limits new omissions
while retaining level IDs. The D-1190 comparison[^step]
tests whether stepping the focal length can lower the peak
number of changes while retaining the fixed-grid reference
on growth. Running every fixed-grid selector at every pose
spends one traversal per grid.

# Oracle

Run `node --test crates/osage-hologram/web/instance-detail.test.mjs`.
Compare seven parallel histories through changing parent scale,
turns, approaches, near crossings and reversals. Check gradual
increases, thresholds crossed only on an absent grid,
collapsed placements and an exactly representable boundary.
Compare the stepped read to the default on turns and approaches
in all three perspective modes. Require equal choices on growth
and convergence and no coarser choice during a decline. In the
five-placement radial test the step spreads four omissions
over four draws. Eight equal placements still switch together.
Resize one of two cameras during an approach. Check that the
new grid still sees an earlier omission within its retention
band and the other camera continues its gradual decline.
Return a rejected promise and check for a synchronous error,
no unhandled rejection and an unchanged next step.
The [moving S6 comparison](../oracles/viaduct-motion.md#moving-resolution-change)
checks placement IDs and actual submissions before reading the
images of profile changes.
The [viewport check](../oracles/render-modules.md#motion-viewport)
repeats submissions under the real renderer and tests the
first moving views after supersampling.

# Reuse

Use for a row of posts, trees or other repeated geometry
on a view whose resolution follows available rendering time.
Keep the pixel budget and the omission lengths in the same
units across changes to the viewport.

```js
const presentation = presentationDensity(1.15, 'radial');
const options = {projection: 'radial', poseRetention: true, presentation};
const batch = instanceDetail(renderer, levels, placements, material, options);
scene.add(batch);
presentation.draw(camera, width, height, () => renderer.render(scene, camera));
```

Keep the callback synchronous. A promise result raises a
`TypeError`. The presentation handles any rejection but cannot
cancel work the callback has already started. Set tile offsets
inside the callback and restore the complete lens before the
next presentation. Nested draws and resets during a draw
raise an error on the same presentation object.

[^decision]: Osage D-1185 and the preceding S6 order experiment.
[^step]: Osage D-1190 compares the two stepped selectors and the default pose read.
[^presentation]: Osage D-1195 compares a logical view with the Three.js r187 render counter.
[^reset]: Osage D-1198 separates display resizing from the motion resolution budget.
[^lod]: Distance hysteresis in the Three.js object selector.
