---
type: Algorithm
title: Sweeping a walking capsule against a hinged door
description: Constrain a proposed ground step using the same finite leaf and capsule in native and browser prediction.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/walk-motion/src/door.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, paris, prediction, collision]
sources:
  - id: geometry
    title: Authored hinge, opening and frame
    url: https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-door-acoustics.py
generated: { by: "OpenAI/Codex", at: "2026-12-15T09:03:09Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

An upright walking capsule can meet the face, edge or tip of a hinged panel during a single input. The flat walk grid alone cannot express the change in panel position when a visitor opens the door. A regional result that clips a different part of the stride will repeatedly correct its client.

# Idea

The door has a finite width in local +X, height in +Y, thickness along Z and a hinge at the bottom of its pivot edge. Choose the rotation of the closed frame or add the opening angle. The visit supplies the pivot and both rotations.[^geometry]

# Method

For admission, transform the vertical capsule axis to leaf coordinates. Sum the squared gaps to the finite box on each axis and compare with the squared radius. Tangency is allowed. This checks rounded ends even with zero displacement.

Transform both endpoints of the foot's proposed movement into that frame. A capsule of height H and radius r has a vertical spine from foot + r to foot + H − r. Its distance from the box equals the distance of a sphere at the foot from the box extended vertically to [r − H, panel height − r].

The solver splits a movement segment where it crosses a face plane of the extended box. Between two such crossings the squared distance to the box is a quadratic. If the minimum enters the squared radius, the smaller root gives the first contact. Pure tangency permits the step. The result lies on the ground proposal, so clipping cannot introduce a new lateral movement into a building. Unobstructed movement preserves the input coordinates exactly.

# Invariants

A state change may leave the capsule already inside the new panel. A stationary walker stays still. A stride which increases penetration is stopped. A stride tangent to the nearest surface, or leading away from it, may proceed. There is no instantaneous displacement on closure.

On the shared operator clock, a committed open or close first applies at the released ceiling plus one. Regions pin the applicable pose for both 60 Hz walking substeps. A routed action can return its durable receipt while both worlds still show the old revision. If a clocked region cannot read a busy transaction, it clips against both possible leaf poses. The home region seals that choice with the numbered inputs for replay. [Tick history and pinning](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/physical.rs)

The [exclusive event log](paris-door-events.md#physical-release-comparison)
retains the first eligible collision tick across a server restart.
Several changes for one release use the final pose at that tick.

# Cost

Two precomputed yaw rotations suffice per door. A step outside the expanded leaf bounds exits after a slab test. At most six interior breaks divide a nearby stride into seven intervals. The kernel uses fixed-size storage.

# Failure modes

This tests two published leaf poses. Continuous rotation would also need the motion between them. A stale revision can produce an incorrect correction even when the geometry is identical. Static scene geometry still determines the permissible ground proposal.

A door journal binds its timing mode at admission. Two clocked members must use the same canonical clock file. Equal numeric ceilings in different files may subsequently diverge. An autonomous region uses its latest certified pose during contention and has no shared effective tick. The clocked result below requires the physical visit, shared door journal and shared operator clock. [Admission checks](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/door/physical.rs)

# Alternatives

A physics-engine convex cast also finds the first hit. A per-cell occupancy mask cannot represent the panel thickness, a rounded end cap or both poses at this resolution.

# Oracle

The [replicated door trial](../oracles/door-recovery.md) checks the page and walking Worker during scope loss. Each keeps the last accepted revision for the current door entity while its pose is unknown. A lower revision, conflicting flag at the same revision or older owner epoch cannot restore it. A matching snapshot restores the pose. A distinct entity begins a new history. The Worker records revisions before loading the mesh.

The native tests cover both faces, the rotated leaf, cap height, a rounded corner, overlap after closure and 512 independent convex shape casts. The largest permitted difference against the convex solver is 4 mm. [Shared implementation and tests](https://github.com/smichea/osage/blob/main/worlds/paris/walk-motion/src/door.rs)

Two independent Paris server processes ran the unchanged Grenelle visit `2c4c9aab…` with server `b45129f4…`. Authenticated WebSocket players 1035 and 1098 followed nine waypoints to door 1034, one player per region. At tick 997 both stopped 0.322494 m from the plane. Six further forward inputs advanced the input counters to 1798 at tick 1000 with unchanged positions. With the ceiling held at 1000, B's player received A's durable open receipt (revision 1, owner epoch 1). The journal recorded its effective tick as 1001. Both SDK worlds kept revision 0 and the same positions during the frozen observation. At the single release to 1001 both published revision 1, applied inputs 1799 and 1800, and moved 0.046670 m toward the opening. This measures the first two unobstructed substeps. The trace ends 0.275824 m short of the plane.

Three fresh two-process admission trials exercised autonomous A with clocked B, clocked A with autonomous B, and A/B using separate files both set to 100. In each case B exited before its gateway became ready, the door journal's SHA-256 remained identical, and A admitted another authenticated SDK session. The earlier server `7b7dcc5d…` reproduced the first failure mode: B modified A's journal and A exited. Run `python3 verify.py` in `bench/out/agent-roadmap/grenelle-door-collision/clock-guard` for the archived checks. The accompanying README reproduces each case using the pinned executables and separate loopback namespaces.

A separate Linux SDK test transfers one walker between regions while its home is at 104 and the ceiling has already reached 106. The fixture waits for B's durable checkpoint acknowledgement at 104 and suspends the local B process before releasing the ceiling. The operator waits 250 ms, opens the door and commits the transfer before B resumes. This keeps the operator delay outside the independent replica's 100 ms publication budget. Otherwise the destination may legitimately remove its unconfirmed actor during the wait. The new owner still stops the walker at z = 0.522500 m at ticks 105 and 106 after the open receipt. At 107 both connections report z = 0.475833 m. Run `cargo test -p osage-paris-server --test visit_region_ids the_new_walker_owner_applies_the_door_revision_at_its_original_tick -- --nocapture`. [Transfer fixture and assertions](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/walker_clock_boundary.rs)

The delayed two-client trial opens the door while walking inputs are in flight. The server logs the actual panel and foot for every numbered fixed substep. Each browser records its original prediction and each replay. Compare positions at equal command numbers to distinguish an old prediction from the local foot after reconciliation. In the four S5 visits all 1,101 moving commands were accounted for, including substeps between the 504 published acknowledgements received for those inputs. [S5 procedure and measurements](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md)

A sixteen-visit replay follows the exact walker from packet arrival to FIFO admission, application and the delivered pose ACK. One missing prefix held an empty queue for eight observed substeps. [FIFO and recovery timing](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md)

# Reuse

Supply the hinge, leaf dimensions and frame angles in the same coordinate system as the foot positions. Pass the durable state applicable to the movement being evaluated, including during replay. The native and Wasm callers use the same solver. [Wasm interface](https://github.com/smichea/osage/blob/main/worlds/paris/walk-motion/src/web.rs)

[^geometry]: [Courtyard door authoring](https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-door-acoustics.py).

For the optional [closed sweep experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#callback-dispatch-and-closed-sweep-reuse), only a clipped step that called reset and returned grounded at exactly the input foot can seed reuse. Retain the reset feet object, closed panel identity, displacement and contact until the next movement in the same synchronous reconciliation. A reset replaces the feet object. A different panel, displacement or fall speed requires a fresh sweep. The paired replay checks the complete contact against ordinary collision processing.
