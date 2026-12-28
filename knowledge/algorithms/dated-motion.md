---
type: Algorithm
title: Dated movement of a shared platform
description: Choose a supported translation for one group of anchors and retain the evidence for its effect on perception.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/dated_motion.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, motion, history, perception]
sources:
  - id: gtfs
    title: GTFS Schedule reference
    resource: https://gtfs.org/documentation/schedule/reference/
  - id: ogc
    title: OGC Moving Features Encoding Extension JSON
    resource: https://docs.ogc.org/is/19-045r3/19-045r3.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T12:12:07Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A witness on deck can approach or move away from a visible marker.
The identity of a vessel does not establish a trajectory. Discarding
an unsupported curve could leave a stationary deck and permit a
sighting for which the drawing provides no evidence.

# Idea

Separate the date of service from the path[^gtfs]. Choose among
paths for the same stable group before interpolating its positions
at simulation ticks[^ogc]. A [dated reading](dated-proposals.md)
must cover every required motion group.

# Method

Declare each track once in `motion`. Its anchors are the members
shared by every alternative. Each additional `motion_alternatives`
row names the track and either gives another translation or declares
the group absent. All candidates, including the first, provide their
own complete evidence. No candidate inherits another's citations.

Validate every reference and key interval. Check that the members
are distinct across tracks and known in the manual or site anchor
catalogue. Room centres and terrain columns stay fixed. Select
exactly one candidate whose entire support is active. An absence
requires every member to be inactive. Record it in the dependency
map. A selected translation requires every member to be active.

Build [moving frames](moving-anchors.md) once with the selected
translations. Check displacement bounds against the chosen base
positions. When a sighting occurs or a radius test allows a message,
keep both endpoints' motion evidence in the author's
[causal record](scenario-supports.md). The receiver learns only
the perceived or communicated value.

# Invariants

* A constant curve is an explicit stationary hypothesis. Neither
  a missing curve nor a missing member can establish it.
* A motion alternative never reassigns members or adds a travel link.
* Period and catalogue revision choose the available tracks. A
  transport delay cannot retroactively change the speaker's position.

# Cost

With alternatives, construction indexes tracks and known anchor IDs.
For A known anchors, T tracks, V alternatives, K keys and E references
the pass takes O((A + T + V) log(A + T + 2) + K) plus E catalogue
and slice lookups on valid input with unique members. Temporary
storage is O(A + T + V) plus selected curves and citations. Without
alternatives, borrow the original tracks directly. The frames retain
only the active tracks. A position query still performs indexed
lookups and a binary search. Each successful sight or radius-based
send adds two track lookups and copies the relevant citation IDs.

# Failure modes

A partially missing group blocks both translation and absence.
Support conflicts need an evidence choice or narrower intervals.
The bounds check uses the positions in the chosen reading. Other
readings can fail later if their coordinates would overflow. Only
translation is modelled. Rotation, changing membership, trajectories
across a calendar boundary and automatic detection of boarding
remain outside this method. A separate [boarding condition](boarding.md)
can restrict an existing link using the selected translation.

# Alternatives

Build separate settings when the membership changes. Reuse
[dated barriers](dated-barriers.md) for a manual panel. Its absence
cannot substitute for evidence about a moving platform.

# Oracle

Run `cargo test -p osage-scenario --test dated_motion`. Four
date and revision combinations compare 108 positions and eight
nine-tick runs against separately compiled single paths. When the
vessel approaches, a witness reports the marker and a listener
learns about it at tick 4 or 7. A receding vessel keeps it out of
range. The later catalogue revises the second path to a constant
one. Other checks exercise group absence, malformed inactive paths,
approval, coordinate overflow, extraction, saving and reloading.
All geometry and timings are invented. The test measures no historical
accuracy or physical transport performance.

# Reuse

Select the whole setting again when a trajectory changes.
Inspect `Frames::tracks` or `Frames::track_for` for the chosen path
and compare reviews before committing an interpretation.

[^gtfs]: GTFS Schedule links services and optional shapes to trips.
[^ogc]: OGC Moving Features describes interpolation between dated positions.
