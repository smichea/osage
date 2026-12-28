---
type: Algorithm
title: Capsule tracking along street grades
description: Compare fixed shape casts, waypoint pursuit and short lookahead.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: walker
    title: Visit character controller
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walker.js
  - id: island
    title: Cygnes physical replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-cygnes-access.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:37:38Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A supported centreline can hit walls or overhead obstacles. A fixed path can also intersect a slope that the character controller can climb.

# Idea

Report an exact prescribed capsule path test separately from a pair of physical controller replays. Compare direct pursuit[^island] with a short lookahead on tracking failures.

# Method

Use the visit's 0.30 m radius, 0.57 m half segment and 8 mm skin.[^walker] Check initial overlap and cast the capsule between consecutive witness points. For each controller direction reset once at the start. Walk at 1.4 m/s in 60 Hz ticks toward successive source bends. Require support on an allowed floor, clearance and grade error within 90 mm, and lateral error and waypoint distance within 25 mm. A segment receives its nominal stride count plus 120 ticks.

On a lateral failure or stall only, retry from the start with a target one body diameter ahead of the closest point on the current chord. Stop the target at the next bend. Keep both runs. The combined count requires a clear fixed cast and a successful replay in each direction.

D-615 adds a separate precision attempt only for an axis with a static witness whose diameter retry still fails laterally or stalls. Aim one nominal stride (1.4/60 m) ahead of the clamped projection, stopping at the bend. The vector to that point includes the cross-track correction. Cap its magnitude at the same stride. Each attempt starts at the same endpoint. Connector chords and continuous stop trials keep their original rules.

# Invariants

Both tracking retries use the same body, thresholds and movement API. No intermediate reset or change to the live guide occurs. Stations are measured from the first source endpoint even on reverse replay.

# Cost

The Passy inventory took 147,109 direct movement ticks and 22,253 extra retry ticks, excluding resets and initial grounding. The offline driver holds two static collision worlds until the Node process ends.

# Failure modes

A shorter lookahead can make the path sensitive to small changes in contact response. A startup ray can miss support at the edge of a deck. A slope can contact the lower hemisphere despite an uninterrupted floor profile. Lateral failure measures adherence to a prescribed path. It does not prove a wall exists.

# Alternatives

[Photo steering](cygnes-photo-steering.md) bounds heading changes. This test permits horizontal controller input in any direction and measures contact response. The fixed cast does not use controller sliding.

# Oracle

On the [street replay](../modules/paris-city-walk.md), 14 of 15 strict axes cleared the fixed cast. Ten passed both directions and the fixed cast under direct pursuit. With retries that count rose to 13. On ten sensitivity-only axes it rose from five to six. Seven of nine failed directions retried successfully.

The three-link island return exceeded the lateral threshold at 25.030 mm under direct pursuit. Tracking completed with 6.520 mm maximum error. The fixed path still hit the road at 5.270 m, so the chain fails the combined gate. The fixture checks a 55 cm opening, a 1.65 m ceiling, an initial overlap and a clear corridor. Only the clear corridor passes.

On strict axis TRONROUT0000000000193962 the forward diameter retry exceeded the lateral bound at station 125.996 m with 27.232 mm error. Single-stride pursuit completed after 5,674 ticks with maximum lateral error 3.821 mm and maximum grade error 47.131 mm. Reverse travel already passed. On sensitivity-only TRONROUT0000000000193201 the new reverse attempt lost floor support at tick 102, leaving that axis incomplete.

# Reuse

Keep these tests independent of character animation. Recompute the witnesses and rerun the controller when contact geometry changes.

[^walker]: The controller provides the capsule dimensions, movement, height and support observations.
[^island]: The existing island replay steers toward successive route points at the same fixed walking speed.
