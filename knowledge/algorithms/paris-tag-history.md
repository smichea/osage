---
type: Algorithm
title: Historical visibility in the Paris tag game
description: Resolves a sporting tag against player avatars and course volumes at the actual region tick displayed by the client.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/tag_geometry.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, region, world-action, history]
sources:
  - id: q15
    title: Q15 — One authoritative answer to a shared interaction
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
generated: { by: "openai-codex/gpt-6", at: "2026-12-11T05:04:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A player selects another avatar while a course obstacle is moving. The region may receive the action after both players and the obstacle have moved.[^q15]

# Idea

Keep completed region poses in a short, tick-indexed history. Reconstruct all participants in one coordinate frame at one instant.

# Method

The optional Paris plugin records each player avatar's replicated ID, owner session and feet after the region's walking systems. Register a static or moving course box with its half extents and a root transform. Update moving volumes before `TagGeometrySet`. The snapshot copies box centres, orientations and scaled extents. Each frame receives Bevy's elapsed real time sampled at the beginning of the update. This clock captures inter-update stalls. It cannot distinguish two times inside a single update. The region harness advances that same clock by a manual duration.

A request names an exact recorded tick. Its session must have owned its actor at that tick, and the supplied origin must lie within 0.25 m of the actor's eyes. The query starts at those historic eyes and uses a finite direction of length 1 ± 0.001. A player is selectable within a game box of width 0.40 m and height 1.85 m measured from its feet. Select the nearest eligible surface within 100 m, excluding the player who acted. At equal distance choose the smaller replicated avatar ID. An opaque course volume at or before that surface gives a blocked result. With no visible avatar and no intervening course volume the result is a miss.

# Invariants

Every pose and volume in one selection comes from the same exact tick. A view 200 ms old remains eligible. An older view expires. A future or unavailable frame cannot select an avatar. A client origin within tolerance never shifts the actual selection line. Only player-owned walking actors enter the target list. Departures take effect in their published tick even though the region physically despawns their entities in its later replication phase.

# Cost

Memory scales with the number of sampled actors and volumes times the number of ticks in 200 ms. A secondary cap retains at most 64 snapshots. A selection scans one frame's avatars and blockers. This test does not measure a network action's end-to-end latency.

# Failure modes

The world author supplies root-space game volumes and must schedule their movement before capture. Visual scenery and decorative passers have no implicit tag volume. A malformed registered box invalidates the frame's geometry. A restarted region starts with empty history. This implementation covers one region.

# Alternatives

A larger virtual course could index its shapes spatially. An interaction requiring fractional-tick client poses would require a separate interpolation and time contract.

# Oracle

`cargo test -p osage-world-paris --lib tag_geometry` runs a synthetic, asset-free 100 m course. It checks the first avatar, an occluder, a translated and rotated occluder, moving players, invalid origins and directions, disconnection, range, time boundaries and deterministic ties. The integration test `cargo test -p osage-paris-server --test tag_history` admits two players with the real region harness, positions their avatars on a synthetic 100 m strip, then resolves the open, obscured and departed cases at ticks read from the observing player’s SDK replica.

The live three-session [S5 wire oracle](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md) records the replicated gate and both avatars at one tick, then checks the real action, repeat and lost-reply recovery on the published Grenelle visit. Its optional WebTransport trace pairs a selection with the QUIC packet carrying its request, the corresponding ACK and the send-side STREAM ranges at both endpoints. The receipt identifies intervals suitable for the RTT-plus-two-ticks comparison. The synthetic playground runs the same sessions with a stationary or moving player and compares exact-tick replicated poses at the three clients.

# Reuse

Install `TagGeometry` with the sporting action, and read `TagHistory` from a handler ordered after `TagGeometrySet` in the world phase. Persistent outcomes, replay suppression and network delivery belong to the caller.

[^q15]: Osage, [Q15 and the S4 sporting scenario](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q15--one-authoritative-answer-to-a-shared-interaction).
