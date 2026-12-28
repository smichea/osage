---
type: Algorithm
title: Boarding a moving platform
description: Admit only crossings that keep their two endpoints in guaranteed range through arrival.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/boarding.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [geometry, authoring, motion, navigation]
sources:
  - id: gtfs
    title: GTFS Schedule reference
    resource: https://gtfs.org/documentation/schedule/reference/
generated: { by: "OpenAI/Codex", at: "2026-12-20T12:11:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A vessel comes close twice. A brief first approach can be enough
for a message and too short for a person to finish boarding.
Selecting another track can change this without moving the quay.

# Idea

Attach a distance condition to an authorized directed link.
Reuse the selected [trajectory](dated-motion.md), the [uncertainty
of the drawing](place-binding.md) and [contact windows](contact-windows.md).
A service schedule[^gtfs] and a physical opportunity must both allow
the same trip if the author supplies both.

# Method

Use the active topology before assigning starting positions. Require
distinct endpoints and active evidence for the rule. For permitted
gap R and radial errors a and b, query the centres with radius
R − a − b. If the result would be negative, no tick has guaranteed
contact. Include both endpoint and motion claims with the link.

In a half-open range [s, e) of guaranteed contact the last possible
arrival is e − 1. Use [s, e − 1) as the traversal window and intersect
with the link's [openings](scheduled-links.md). Drop single-tick
encounters. Apply [civil access](civil-access.md) before the final
assignment and mandatory trips. Inspect the total effect through
the immutable selected space.

# Invariants

A completed trip has contact from departure through arrival including
both endpoint ticks. Only the occupied ticks need to be open in the
timetable. A pass in one direction grants no return link. The
condition yields neither an observation nor private knowledge of the
timetable. Unknown links and exhaustion of the work budget stop
the reading, with no partially compiled access.

# Cost

One bounded proximity query per supplied rule. Additional storage
is linear in the resulting intervals, support IDs and rules.
A live journey uses the ordinary earliest-arrival search.

# Failure modes

One additional centimetre of uncertainty can invalidate an otherwise
usable approach. Absence of a guaranteed window is not proof of
physical impossibility. Only discrete distances are checked. The
author remains responsible for admissible motion, transfer mechanism,
speed and hazards. A fixed link may remain in the drawing while
access is closed.

# Alternatives

Use the explicit openings alone if no physical contact is required.
A dispatch on a short appearance can use the radius predicate at
one tick without permitting a traveller to cross.

# Oracle

`cargo test -p osage-scenario --test boarding` compares 3,120
departures over two paths, 13 distances and six travel durations
to a per-tick range check. The first-day control waits nine ticks
and arrives at tick 13. Adding ten ticks to message latency allows
arrival at tick 14, exactly too late. One more tick misses the
passage entirely. A change of date yields arrival at 6. The test
replays every cut, checks evidence and binding, verifies 18 delays
and changes the feasible initial slot by combining restrictions.

# Reuse

Set `boarding` in the setting. Use the [ferry control](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/data/ferry.json)
as an example. Inspect `Program::boarding`, `Reconstruction::boarding`
and `Space::links` only from the author side.

[^gtfs]: GTFS schedule reference for trips and service times.
