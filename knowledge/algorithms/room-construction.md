---
type: Algorithm
title: Room construction from shared walls
description: Derive opaque panels, interior anchors and timed links from one approved rectangular floor plan.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, geometry, navigation, provenance]
sources:
  - id: opening
    title: IfcOpenShell semantic openings
    resource: https://docs.ifcopenshell.org/autoapi/ifcopenshell/api/feature/add_feature/index.html
  - id: indoor
    title: OGC IndoorGML indoor navigation module
    resource: https://docs.ogc.org/is/14-005r5/14-005r5.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:32:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Editing route links and opaque panels separately can leave a passage
through a sealed partition. A change of historical evidence should
update both from the same declarations.

# Idea

Attach each opening to its host wall as in IfcOpenShell[^opening].
Follow IndoorGML's thin door model[^indoor] by treating a passage along
a shared boundary as a transition. A room asserts four closed walls.
An admitted opening modifies one of them.

# Method

Use a single floor and ceiling, absolute centimetres and Z up.
For each non-overlapping rectangle, require an interior anchor and wall
IDs ordered by minimum X, maximum X, minimum Y and maximum Y. Each room ID
is its anchor ID. Group sides by wall ID, recording their plane, span
and owner on each side. Neighbours must agree on the entire shared side
and its ID. Check all declarations before filtering by evidence.

Keep a room when all its assertions are selected. Omit a wall with no
remaining owner. Emit a closed plane from floor to ceiling whenever
one owner remains or no admitted opening exists. Otherwise cut the wall
at the opening's absolute coordinates along the other horizontal axis.
The low end retains the wall ID. Emit a second panel at the high end
and a lintel between them above the opening. Use the two supplied
fragment IDs. Panel edges block sight, including the lintel's bottom.

Emit two directed links with the specified pass, duration and schedule.
Copy an optional [passage limit](passage-capacity.md) to both links
with the same resource ID.
The first goes toward increasing coordinate along the wall normal axis.
Assign the union of both rooms' and the opening's evidence to these
links and all three panels. Generate the [visual path](doorway-paths.md)
for each directed link from the opening and both room anchors.
Derive [clearances](load-clearance.md) from both rooms and the opening.
Record unsupported visual crossings separately from logical access.
A [sized crossing](loaded-doorways.md) can need two turns.
Sort each output collection by ID. When the author supplies
`standing_gap_cm`, [reserve places](standing-places.md) after
population and scheduling. Use the resulting actor-specific
endpoints and courses for display in those rooms. For a person
with a [declared walking speed](door-pace.md), the specified
duration becomes a lower bound. Build their standing plan and
space together with `Construction::populate_rooms`.

# Invariants

A missing room or opening never authorizes a crossing. A retained room
has a wall at each boundary, including the side of an excluded neighbour.
Passes and opening hours constrain travel only. An opaque moving door
would require separate state. Moving a static opening can change a
direct sight line while leaving the rooms connected.

# Cost

For R rooms and D doors, pairwise overlap checks take O(R²) time.
Ordered indexing and output sorting add O((R + D) log(R + D + 1)).
Storage is O(R + D) plus evidence. These bounds exclude selection,
sorting and copying of assertion IDs.

# Failure modes

Reject overlapping rooms, partial shared sides, contradictory IDs,
empty support, outside anchors, external openings, duplicate cutouts
and schedules too short for a crossing. Supports must cover a closed
shell for the fallback wall to be meaningful. The input has no stairs,
windows, wall thickness, swinging leaves or physical door animation.
The output contains vertical panels only. Link times are authored.

# Alternatives

IfcOpenShell supports solid subtraction for general building geometry.
D-878 restricts construction to one rectangular opening per shared
wall. The local baseline used separately authored [timed routes](timed-routes.md)
and [sight barriers](sight-segment.md). Joint generation removes the
second edit when withdrawing an opening.

# Oracle

Run `cargo test -p osage-world-build rooms::tests`.
The [tests](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/rooms/tests.rs)
place endpoints at equal distances from the partition. Its crossing is
their midpoint. All 13,122 sight queries agreed with direct membership
of the doubled midpoint in the opening across both wall orientations.
All eight evidence selections preserved the expected walls and passages.
The controls also exercise permissions, waits, exact closing time,
22 malformed layouts, extreme coordinates and input permutation.
No runtime improvement was measured.

# Reuse

Call `Layout::construct` with the selected assertion IDs. Check all
references against the full catalogue first. Reserve IDs against
other parts of the blueprint and keep generated room anchors fixed.
Merge the resulting anchors and links before [building the space](../modules/osage-world-build.md).
Include its panels when constructing `SightLines`. Retain the
`door_paths` map alongside the final graph for body projection.

[^opening]: [IfcOpenShell feature API](https://docs.ifcopenshell.org/autoapi/ifcopenshell/api/feature/add_feature/index.html).
[^indoor]: [IndoorGML, connection boundaries and thin doors](https://docs.ogc.org/is/14-005r5/14-005r5.html).
