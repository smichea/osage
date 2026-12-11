---
type: Algorithm
title: Persisting the Grenelle bollard's detachment
description: Recover one region-owned prop and its sole successful operation on the original durable entity.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/bollard.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, replication, persistence]
sources:
  - id: q13
    title: Road vehicles, traffic and mutable props
    url: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
generated: { by: "OpenAI/Codex", at: "2026-12-11T16:25:00Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

After a player detaches a post, leaving the street, reconnecting or restarting the owning region must preserve that physical change.[^q13]

# Idea

A mapped visit can enable one authored post with `--visit-bollard-store PATH --entity-id-ledger LEDGER`. The optional roles `bollard` and `bollardModel` identify the recipe and immutable GLB. Its foot is the origin of the replicated transform. The model is authored by the Osage contributors, 1.08 m high in its upright orientation. The fixed placement of the fallen model is authored in the recipe. [Model source](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/furniture/bollard.sculta) · [Bundle cooker](https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-bollard.py)

# Method

Hold an exclusive lifetime journal lock. Under this lease reserve an ID in the durable regional ledger, then store the ID, ledger namespace and canonical file paths, and the manifest digest before spawning the entity. Recovery requires that identity to be in a preceding reservation. A failed first save can consume an unused number; a later admission observes either a saved identity or an unpublished reservation. The simulation publishes `paris.bollard/1` with the model hash, anchored state and revision zero. Spatial visits expose it to nearby sessions using the player's existing interest anchor.

A human player presents authenticated world identity, an addressed entity, expected revision zero, client incarnation and positive request ID using `paris.detach_bollard/1`. Authorize the first update from the region's own current player transform within three metres of the foot. Store just the single winning principal, incarnation and request ID alongside the object identity in the next journal image. Synchronize that file and atomically replace the journal, then synchronize the directory. Only afterwards update the geometry selector, publish detached revision one and return the reliable result. Failures before replacement leave the previous state and permit retry. A lost original reply can be recovered by the same authenticated principal after leaving or restarting. A competing key cannot detach an already-detached post. The bounded record represents a one-way change on one region.

# Invariants

Revision zero has no winner; revision one has exactly one winner. The stable ID and whole-visit manifest binding are identical in both states.

# Cost

A single prop holds one durable winner and one model reference. The first detach writes and synchronizes one small JSON record; an exact retry only reads memory. Membership and distance checks use the current region's walker entities.

# Failure modes

A copied journal at a new path, a mismatched manifest, an independent ledger or a number beyond the preceding reservation fails admission. A local save error before replacement produces an indeterminate response that can be retried. The recovered pose is selected before the region announces readiness.

# Alternatives

The shared door journal supports ownership epochs and transfers. This bollard has one lifetime lease on one host. The second region cannot independently open the same journal.

# Oracle

`cargo test --offline -p osage-paris-server --test visit_region_ids bollard -- --nocapture` exercises the authenticated SDK, a lost reply, competing and stale operations, journal write failure, re-entry and process restart. Set `OSAGE_BOLLARD_TEST_MANIFEST` to a cooked Grenelle bollard manifest to use the real placement. The smoke test keeps a second reader alive during the commit, discards the issuer's reply and kills the process. Returning clients must observe the same ID, model and revision, and replay must leave the journal bytes identical. [Durable SDK trial](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/bollard.rs) · [Walking out of scope and back](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/bollard_scope.rs)

On the cooked Grenelle route, player 1035 sent 1,096 numbered running steps over the same WebSocket. Bollard 1001 left its interest set at observed XZ (97.276, 104.266) and re-entered at (95.865, 105.020). The reliable re-entry snapshot carried detached revision one, with identical journal bytes before and after the walk. The flat fixture exercised the same two edges over 528 steps.

The ordinary Chromium main-thread and worker controls load the same immutable mesh, activate the ordinary action and rebuild the fallen state after a new session. Run `python3 worlds/ville-paris/check-bollard-page.py BUILT_ROOT PARIS_SERVER BOLLARD_MANIFEST OUT`; repeat with `--walk-worker`. The worker physics witness hit the upright post at 0.962 m with its high ray, then passed above the fallen post. The low side ray first missed and then hit the fallen post at 0.962892 m, including after reloading. [Web page, framebuffer and worker procedures](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/bollard-page.md)

### Regional walking contact

Regional admission reads the cast-iron primitive's indexed triangles from the same hash-checked GLB and the road triangles from the matching contact object. Each durable pose has a fixed Rapier query scene. Near the footprints, the region sweeps a 0.30 m-radius player capsule against those triangles and observes the public revision after the preceding movement step. Patrolling bodies use their own declared radius. The existing walk grid still checks support and any new horizontal segment introduced by a collision slide. Visits without the furniture option retain their original grid. [Regional movement](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk/bollard.rs)

The public SDK trial takes 86 numbered forward steps from 1.00 m behind the pivot. On Grenelle, final longitudinal positions with the post upright, fallen and restored after a server restart were −0.355, −0.176 and −0.193 m through the pivot line. At a lateral offset of +0.70 m the results were +1.004, +0.863 and +0.864 m. The fallen foot is climbable on the flat control. The capsule geometry and controller settings are shared conventions across the two runtimes. The SDK measures server poses and does not establish bitwise equality with browser prediction. [Numbered-input test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/bollard_walk.rs)

# Reuse

The browser receives the component and model independently of any action reply. Its reconstructed scene takes its placement and geometry from the replicated revision. A scoped client drops the entity on leaving its interest area and receives its complete current revision on return. [Ordinary browser trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/bollard-page.md)

[^q13]: [Q13 road vehicles, traffic and mutable props](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md).
