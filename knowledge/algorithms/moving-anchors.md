---
type: Algorithm
title: Moving anchors
description: Translate groups of anchors at any tick and test inclusive spatial range.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/frames.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [geometry, simulation, authority]
sources:
  - id: weather
    title: Osage regional weather curve
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/regional-weather.js
generated: { by: "OpenAI/Codex", at: "2026-12-20T19:23:33Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A witness on deck approaches a shore while remaining at a fixed distance
from the mast. A late query must recover both distances at the same tick.

# Idea

Seek a keyed curve directly as in the regional weather reader[^weather].
Share a single translation among all anchors on board.
Round the displacement once before adding it to each initial position.

# Method

Require a nonempty horizon and strictly increasing keys from tick zero
through the final included tick. Check each anchor against the minimum
and maximum displacement along each axis. Reject any sum outside signed
64-bit centimetres. All intermediate displacements lie within these bounds.

Use binary search to find an exact key or the adjacent pair.
For offsets x and y at ticks a and b, compute
`((b - t) * x + (t - a) * y) / (b - a)` per axis.
Use signed 128-bit arithmetic and round ties away from zero.
The weights sum to at most 2⁶⁴ − 2, leaving room for half the denominator
as a rounding adjustment.

Subtract each squared coordinate difference from the squared radius.
Use unsigned 128-bit values and reject on underflow.
This avoids adding three squares whose sum can exceed the type.

# Invariants

Every active anchor belongs to at most one track.
Unassigned anchors remain fixed. Key poses are exact.
Between keys the error per axis is at most half a centimetre relative
to the linear path. Members retain their exact relative positions.
A distance equal to the radius qualifies.

# Cost

For A active anchors, K keys and E evidence references across all
tracks, storage is O(A + K + E). Construction takes
O(A log(A + 1) + K + E) for valid inputs.
A moving query takes O(log(A + 1) + log(k + 1)) for k keys on its track.
A single position or distance query never allocates or iterates over
elapsed ticks. The separate [contact search](contact-windows.md) can
return multiple ranges and needs an explicit work limit.

# Failure modes

Construction rejects unknown or inactive anchors, duplicate assignments,
duplicate track IDs, missing members or evidence, invalid coverage and
coordinate overflow. Unknown anchors and out-of-period ticks yield no
position and fail the range test. The caller validates evidence IDs.
Translation cannot model rotation, occlusion or the right to cross a link.

# Alternatives

The [weather curve](paris-weather.md) uses floating-point interpolation
after reducing the tick to a cyclic phase. D-862 keeps direct access and
requires exact poses over the full integer domain without repetition.
A sample per tick would trade memory for faster indexing.

# Oracle

Run `cargo test -p osage-world-build frames::tests`.
The [tests](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/frames.rs)
matched all 3,564 queries against exhaustive nearest-integer selection
for endpoint offsets from −4 to 4 and spans from one through eight ticks.
They also cover full-width coordinates, extreme ticks, exact distance
boundaries and malformed tracks. No runtime comparison was made.

# Reuse

Build `Frames` from the active space and the same duration used for routing.
Use `position` for locations and `within` for witness range at a shared tick.
Use `contact` for all ticks of guaranteed centre proximity in a finite
visit. Use `track_for` for the selected track and its evidence. For alternative
journeys, [select a dated trajectory](dated-motion.md) before building.
Keep person presence, line of sight and passage rules separate.

For [walking positions](scenario-bodies.md) between two absolute
points use `frames::interpolate_cm`. Round distance from the first
point on each axis, with half-centimetre ties toward the second.
This keeps the local path unchanged when the drawing moves to the
other side of zero. The displacement keys above retain their own
signed rounding.

[^weather]: [Regional tick interpolation](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/regional-weather.js).
