---
type: Module
title: osage-world-build
description: Build spatial and population constraints from a dated selection and verify required travel.
resource: https://github.com/smichea/osage/tree/main/crates/osage-world-build
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, space, navigation]
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:49:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Construct authority-side physical facts shared by players and simulated
people. A location can exist while one traveller lacks access to it.

# Concepts

An anchor is a named position in a world-defined frame, expressed in
centimetres. A directed link takes a positive number of ticks. A person
has a starting anchor, a presence interval, passes and an optional
[size including the load](../algorithms/load-clearance.md). A trip
is an independent feasibility question from the starting anchor.

# Architecture

The author supplies a blueprint and two sets of evidence IDs. The full
catalogue detects mistakes. The selected set determines what can exist.
Build active topology first. Retain fixed placements, generate others
from eligible slots and find timed witnesses.
Moving anchor groups and sight tests consume that same geometry.

# Interfaces

A [dated grid](../algorithms/dated-terrain.md) produces travel links,
anchor heights and opaque columns in one frame. Reserve its ID ranges
even for the unavailable cells. `SightLines::occlusion` accepts a
bound on endpoint error. Keep `Uncertain` distinct from clear sight.
`SightLines::barriers` exposes the selected boxes to author review.

`build` returns an immutable `Space` or a typed error. Inspect excluded
features and mandatory witnesses. For a schedule derived from the
chosen map, call `prepare` first. Use `Construction::topology` to see
the selected links before placement. `restrict` intersects their
[openings](../algorithms/scheduled-links.md) with additional supported
hours. `populate` checks the resulting assignments and trips.
For a [paced population](../algorithms/door-pace.md) use
`populate_rooms(layout, ticks_per_second)`. Keep both results.
`Space::crossing_ticks` returns the actor's traversal duration
before checking access or reservations.
Use `Space::route` for one independent journey. With
[finite passages](../algorithms/passage-capacity.md), call
`Traffic::request` for actual admissions. The world owns the
calendar, the request order and the arrival callbacks.
`Frames` gives a position at a tick and `SightLines` tests a
finite segment in that frame. `Frames::contact` returns bounded
[proximity windows](../algorithms/contact-windows.md) between two
anchors. No renderer or mesh is needed.
Call `Space::scope` for the [construction needs](../algorithms/mission-scope.md)
of several travellers up to a horizon. Include explicit remote
dependencies separately from accessible locations.
Use [room construction](../algorithms/room-construction.md) for
a single-storey plan. `Layout::construct` returns the anchors, directed
links, [visual door paths](../algorithms/doorway-paths.md) and
static barriers for a selected set of claims. Each generated anchor
and link carries its clearance. Use `DoorPath::for_size` to fit a
[standing load](../algorithms/loaded-doorways.md). For an unpaced
population with an explicit `standing_gap_cm`, `Layout::standing`
can also compute the grid after population from the same selection. The resulting [places and aisles](../algorithms/standing-places.md)
depend on reachability over the whole stay. With
`separate_travellers`, construct `Traffic::with_standing` from this
same space and standing plan. It checks [moving people](../algorithms/concurrent-crossings.md)
across doors and observes any capacity limits. Its private
[departure index](../algorithms/departure-windows.md) is reusable
across runs of the same selected plan. Use
[`Standing::prepare_traffic`](../algorithms/traffic-preparation.md)
during loading to pay the construction cost before opening any
calendar. Inspection needs only the validated places and traces.

# Invariants

* Every anchor, link and resident names at least one assertion.
* Unknown support is an error. Inactive support removes optional geometry
  and affected links. Required travel and the cast must still be possible.
* A door can close at the instant a traveller finishes crossing.
  The traveller must still be present on arrival.
* The graph describes opportunities. Private policies cannot inspect it.

# Knowledge

Use [cast placement](../algorithms/cast-placement.md), the [timed path search](../algorithms/timed-routes.md),
[moving anchors](../algorithms/moving-anchors.md) with
[selected motion evidence](../algorithms/dated-motion.md) and
[finite sight segments](../algorithms/sight-segment.md).
Run `cargo test -p osage-world-build`.

# Reuse

Select IDs with [osage-history](osage-history.md) or an equivalent
catalogue. Share the physical result among all presentation tiers.
Keep the world-specific system of measurement in the frame revision.

# Limits

Openings and link travel times are explicit inputs. Moving a pair of
anchors apart does not update a link's travel duration. The author supplies the windows and can further constrain them
by [boarding distance](../algorithms/boarding.md) in a scenario. Passage limits apply during
whole traversals. Only the reserved room plan separates moving
squares from stationary ones. Concurrent moving squares can still
overlap. Continuous physics and rotating frames need another model.
