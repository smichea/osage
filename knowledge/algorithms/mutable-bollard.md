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

A human player presents authenticated world identity, an addressed entity, expected revision zero, client incarnation and positive request ID using `paris.detach_bollard/1`. Authorize the first update from the region's own current player transform within three metres of the foot. Store the winning principal, incarnation and request ID alongside the object identity and the [public detachment event](../modules/paris-bollard-outbox.md) in the next journal image. Synchronize that file and atomically replace the journal, then synchronize the directory. Only afterwards update the geometry selector, publish detached revision one and return the reliable result. Failures before replacement leave the previous state and permit retry. A lost original reply can be recovered by the same authenticated principal after leaving or restarting. A competing key cannot detach an already-detached post. The bounded record represents a one-way change on one region.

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

In the two-client scoped journey, the traveler and the stationary witness each have a real player avatar and a separate WebSocket. The witness starts within three metres of the post and remains within 1 cm of its initial XZ at every observed batch. It receives a single snapshot at revision zero and one reliable change to revision one. The traveler receives one out-of-scope leave and one complete revision-one return snapshot per excursion. At each turning point the witness also loses sight of the traveler while keeping the post. On each return both actors and the post retain their IDs. After both clients disconnect and the regional process restarts, the original principal recovers its successful action result for the same post. The journal bytes stay identical throughout both walks and the restart. [Two-client SDK oracle](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/bollard_scope.rs)

| Visit and turning point | Excursions | Acknowledged running steps | Horizontal distance |
| --- | ---: | ---: | ---: |
| Flat control | 1 | 2,104 | 140.000 m |
| Original Grenelle walk grid, near the mapped door | 1 | 2,850 | 188.517 m |
| Extended Grenelle grid, door and Passy end of the bridge | 2 | 8,876 | 590.117 m |
| Extended grid with the courtyard, door, courtyard and Passy | 3 | 12,790 | 849.701 m |

Distances sum the horizontal displacements between observed batch endpoints. On extended manifest `aa2e9830`, traveler 1035 reached XZ (112.229, 88.220) on the cooked itinerary, returned to the departure point, then crossed the bridge to XZ (−55.752, −102.019) and returned to XZ (52.048, 66.604). Witness 1036 remained near post 1001. All 8,876 inputs were acknowledged in order on one connection. This exercise covers travel outside the doorway and across the river. The route geometry checker separately locates the river banks and evaluates courtyard coverage. [Mapped route coverage](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-s6-route-geometry.py)

The courtyard SDK trial follows `courtyard.route_xz` from the junction with the cooked route to the interior checkpoint of the mapped 30.58 m² courtyard. It exercises the authoritative walk grid, which does not sweep the passage walls. On manifest `efa73dc0`, the traveler reached XZ (132.924, 142.147) even though the independent Rapier capsule struck the passage wall at physics step 5,168. Removing just the passage collider allowed that control to finish. A successful server-side arrival on this manifest therefore validates the grid and replication only.

Manifest `ceb4c074` retains the identical walk-grid header, heights and approach stations. The revised contact object changes only `collider/courtyard-passage`. Repeating the full SDK trip reproduced the 12,790 acknowledged inputs, 849.701 m and all three return snapshots. The stationary witness retained post 1001 throughout and the winner recovered the same receipt after restart. On the corrected scene the independent browser capsule completed 8,726 physical steps with all 14 checkpoints reached. Removing the floor caused loss of support at step 2,477. The two-client SDK reading and the physical passage test exercise different failure modes. [Courtyard capsule oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-courtyard-motion.py)

```sh
OSAGE_BOLLARD_TEST_MANIFEST="$COURTYARD_OR_BRIDGE_MANIFEST" OSAGE_BOLLARD_CROSS_PASSY=1 \
  cargo test --offline -p osage-paris-server --test visit_region_ids bollard_leaves_interest -- --nocapture
```

The ordinary Chromium main-thread and worker controls load the same immutable mesh, activate the ordinary action and rebuild the fallen state after a new session. Run `python3 worlds/ville-paris/check-bollard-page.py BUILT_ROOT PARIS_SERVER BOLLARD_MANIFEST OUT`; repeat with `--walk-worker`. The worker physics witness hit the upright post at 0.962 m with its high ray, then passed above the fallen post. The low side ray first missed and then hit the fallen post at 0.962892 m, including after reloading. [Web page, framebuffer and worker procedures](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/bollard-page.md)

### Regional walking contact

Regional admission reads the cast-iron primitive's indexed triangles from the same hash-checked GLB and the road triangles from the matching contact object. Each durable pose has a fixed Rapier query scene. Near the footprints, the region sweeps a 0.30 m-radius player capsule against those triangles and observes the public revision after the preceding movement step. Patrolling bodies use their own declared radius. The existing walk grid still checks support and any new horizontal segment introduced by a collision slide. Visits without the furniture option retain their original grid. [Regional movement](https://github.com/smichea/osage/blob/main/worlds/paris/walk-motion/src/bollard.rs)

The public SDK trial takes 86 numbered forward steps from 1.00 m behind the pivot. On Grenelle, final longitudinal positions with the post upright, fallen and restored after a server restart were −0.355, −0.176 and −0.193 m through the pivot line. At a lateral offset of +0.70 m the results were +1.004, +0.863 and +0.864 m. The fallen foot is climbable on the flat control. The capsule geometry and controller settings are shared conventions across the two runtimes. The SDK measures server poses and does not establish bitwise equality with browser prediction. [Numbered-input test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/bollard_walk.rs)

### Native replay

The SDK test writes six `bollard_trace` lines, each containing the manifest SHA-256, the starting pose and four acknowledged poses after 24, 48, 72 and 86 inputs. The replay starts each batch from its real SDK pose and applies the original forward command at 60 Hz. For every input it records the original feet, the terrain-only candidate, the swept result and the final grid-checked position. This permits a native/Wasm comparison with identical geometry and inputs, separately from the complete browser predictor. [Native replay](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/bollard_replay.rs)

```sh
OSAGE_BOLLARD_TEST_MANIFEST="$BOLLARD_MANIFEST" cargo test --offline -p osage-paris-server \
  --test visit_region_ids public_steps_cross_the_two_footprints -- --nocapture > sdk.log 2>&1
cargo run --offline -p osage-paris-server --example bollard_replay -- "$BOLLARD_MANIFEST" sdk.log > native.json
node worlds/paris/walk-motion/check-wasm.mjs "$MOTION_WASM" "$BOLLARD_MANIFEST" native.json
```

On Grenelle, 285 of 516 steps entered the furniture query. For every step the swept result also passed the final terrain check. The native and release Wasm kernels agreed bit for bit on all 516 positions when given the recorded input to each sweep. Twenty-three of the 24 independently replayed batches reproduced the SDK endpoint exactly. The remaining 24-step batch ended 1.647 mm away. The fixed-step region can update support while waiting between input packets. Inserting two idle half-ticks at the start of that batch reproduced its recorded endpoint exactly. The receipt does not count intervening idle ticks. The historical JavaScript-only predictor diverged by up to 0.376 m on the fallen foot over the same 24 inputs. Restricting its scene to road and bollard, using the region's constant downward command and rounding the horizontal command to the same precision still left a 0.376 m maximum.

# Reuse

The browser receives the component and model independently of any action reply. Its reconstructed scene takes its placement and geometry from the replicated revision. A scoped client drops the entity on leaving its interest area and receives its complete current revision on return. [Ordinary browser trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/bollard-page.md)

[^q13]: [Q13 road vehicles, traffic and mutable props](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md).
