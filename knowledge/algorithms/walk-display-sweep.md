---
type: Algorithm
title: Checking capsule clearance between displayed positions
description: Sweep a separate shape from the last displayed position during walking correction.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walker.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, collision, prediction]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#clearance-during-display-recovery
    title: Clearance during display recovery
generated: { by: "OpenAI/Codex", at: "2026-12-15T15:39:40Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A physical capsule can clear a corner before a delayed display catches up. Adding the remaining correction to each new step can then move the displayed capsule through the corner[^replay].

# Idea

Check the whole line between consecutive displayed positions, using the existing collision world and a separate query shape.

# Method

During [handoff recovery](walk-handoff-display.md), cast an upright capsule from the previous displayed feet toward the proposed display point. Exclude the walker body and its own collider. Keep the centre at the usual height. Increase the radius by 3 mm and shorten the half segment by 13 mm so the supporting plane has 10 mm of clearance.

When the cast hits, stop 1 mm before contact. Also remove the component of the displacement along the hit normal. Cast this tangent from the original point and shorten it on contact. Select the endpoint closer to the desired display point. Both candidates use a single straight segment from the last display point. A slide starting at the collision point could leave a chord through the corner.

When a [hinged door](hinged-door-contact.md) is present, shorten the selected straight segment with the shared WebAssembly panel sweep. Use a 303 mm radius for display and the latest accepted panel revision, even if a replayed input used a different pose. Without a current snapshot, take the nearer of the two possible stops. A region without the door component skips this check. Preserve support metadata from the proposed point.

For a positive display interval, save the selected point and rebase the visual offset when clipped. A zero-time probe may query clearance without consuming the result. Retire the sweep after expiry when less than 1 mm of correction remains. A hard reset starts a new path.

The experimental [panel view](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#opt-in-panel-view) keeps the last drawn foot separately after the correction sweep retires. While the local door is closed, sweep a proposed displacement of at most one metre within the same page predictor. Leave the predictor and its offset untouched. Release on opening and start a fresh path on predictor replacement.

# Invariants

Collision queries leave the simulated body and its input history unchanged. The sweep cannot read or alter another session's commands.

# Cost

One cached capsule and up to two shape casts per active display call. A displacement below a micrometre skips the Rapier casts. The optional door test adds one panel sweep, or two with an unknown pose. When the page consumes a swept Worker point, it repeats just the panel test with the latest page replica. This covers the [second closure during a rendering pause](../oracles/door-recovery.md#closing-again-before-resumption).

# Failure modes

The leaf switches between discrete poses. A closure can itself overlap the displayed capsule. A step into the panel stops and the view can move away or resume after reopening. The check does not model intermediate swing angles. A closed panel can hold the view away from the simulated walker indefinitely. Slopes and low ceilings need separate coverage.

# Alternatives

Using only the correction limit can leave a clear physical path but an obstructed display path. Checking only the endpoints can miss penetration between frames.

# Oracle

Run the [Grenelle door checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/worker.md#display-recovery-at-the-door) with the mapped contact mesh. The signed distance from the closed plane must stay positive after subtracting the physical capsule radius and half the leaf thickness. Also test closure on an already overlapping display.

Run the [Chromium clearance replay](../oracles/walk-browser-loopback.md#clearance-while-moving-again). Compare the full physical trace and every numbered send against the same replay without the extra casts. Use an independent analytic distance to the wall and corner.

# Reuse

For a delayed view of a moving capsule in a collision scene with the same coordinate system.

[^replay]: [Clearance during display recovery](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#clearance-during-display-recovery).
