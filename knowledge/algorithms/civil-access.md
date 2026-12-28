---
type: Algorithm
title: Civil access to a directed passage
description: Apply opening hours to this dated topology before assigning starting positions.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/timing.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, time, authoring, navigation]
sources:
  - id: day
    title: Osage place and time comparison
    resource: https://github.com/smichea/osage/blob/main/research/16-place-time.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:27:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A plan shows a passage. The people controlling it open and close it
at particular local times. Moving the origin of a mission can make
a different starting slot necessary even with the same map and goal.

# Idea

Pin the [civil day](civil-day.md) in the selected reading[^day].
Intersect the opening hours with the [existing access](scheduled-links.md)
on the constructed link. The [placement](cast-placement.md) and
[routing](timed-routes.md) checks then need only elapsed times.

# Method

Build the selected topology, including links generated from terrain
and floor plans. Require one rule per affected direction and separate
evidence for the link, clock and hours. Resolve both endpoints of
each civil interval with the same pinned table, including an explicit
offset during a repeated hour. Compare signed elapsed ticks before
clipping to the horizon. An interval beginning before zero can be
open at zero. Retain the instants for review even for an interval
outside the visit.

Take the union within a rule and intersect it with the existing
schedule. Add the supporting assertions to the resulting link.
An additional [event sequence](relative-events.md) can further
restrict those openings. Report civil endpoints and final usable openings. Place the cast and check
required trips only after compiling the access constraints. Role
perceptions never include this private timetable by default.

# Invariants

Changing an origin must update both the clock and the crossings.
A second interpretation of the same local hour can change a route
without changing the choice of destination. Neither an unselected
link nor an unsupported hour can be admitted to meet a travel goal.
A closing at the arrival tick allows the crossing. An objective
with an exclusive [deadline](civil-deadlines.md) at that tick fails.

# Cost

For K transitions resolve each local endpoint in O(K + 1) time.
An elapsed offset fits in i64 even at the largest u32 tick rate.
Add the per-link sorting, intersection and evidence costs once at
construction. The simulation makes no civil queries during travel.

# Failure modes

A rule applies to one active link on one exact Gregorian day. A
calendar gap, unknown link, duplicate rule or bad ordering blocks
that reading. An empty set closes the passage. Schedules carry no
implicit staff, locks, occlusion or recurring calendar.

# Alternatives

Use elapsed openings for periods without a reliable clock.
An explicit UTC expression can disambiguate a local hour.

# Oracle

`cargo test -p osage-scenario --test civil_time` covers an invented
gate with the same decision at tick 13 and arrivals at 25 and 42.
The second reading requires waiting until tick 30. A crossing
spanning a repeated hour agrees with the hand-converted tick
schedule and UTC version at three ticks per second. A generated
door check changes only the forward crossing while keeping the
return direction, pass and sight line. A second restriction can
make the mission's required trip impossible.

`cargo test -p osage-world-build build_access` removes one feasible
starting slot. The remaining one still satisfies the deadline.
`cargo test -p osage-history tests::civil` checks signed offsets
including u32::MAX ticks per second.

# Reuse

Set `CivilPlan::access` on a reading or period-specific choice.
Inspect `Timeline::access` and the selected `Space`. See the
[executable guide](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#when-a-passage-closes-and-reopens).

[^day]: Zoned local times and historical precision in the place study.
