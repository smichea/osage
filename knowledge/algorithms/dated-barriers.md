---
type: Algorithm
title: Dated manual sight barriers
description: Require an explicit supported absence before omitting a manually authored opaque panel.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/reconstruction.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, authoring, geometry, sight]
sources:
  - id: study
    title: Place and time research
    resource: https://github.com/smichea/osage/blob/main/research/16-place-time.md
  - id: decision
    title: D-922 manual barrier omissions
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T03:21:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A manual panel blocks a view in one year. Its only citation expires
before another reading. A missing record could reflect a gap in
coverage[^study]. Dropping the panel could let an observer report a
sighting that no available evidence justifies.

# Idea

Keep each manual barrier mandatory unless the author explicitly supplies
a separate absence record. Require one fully supported alternative in
each reading[^decision]. Resolve the choice once before building
[sight lines](sight-segment.md).

# Method

1. Obtain the [historical slice](../modules/osage-history.md) for the
   requested period and catalogue revision. A
   [presence assumption](uncertain-boundaries.md) can establish which
   claims apply. An explicit [shared change](shared-changes.md) may
   link the end of installation to the start of a removal record.
   The removal still needs its own evidence. Keep both the selected ID
   set and the complete catalogue of assertion IDs.
2. Reserve construction IDs before omitting any manual panel. Validate
   all manual bounds, IDs and nonempty support lists. Each omission
   rule names a unique manual panel and supplies nonempty evidence.
   Check the references on both alternatives against the full catalogue.
3. For each alternative, test whether every cited assertion is selected.
   Keep the panel if only its presence is supported. Omit it if only
   its absence is supported. Report a gap if neither holds or a conflict
   if both hold. A panel without an omission rule requires its ordinary
   evidence in every build.
4. Record the selected assertion IDs under `barriers[id]` for presence
   or `barrier_absences[id]` for absence. A review comparison reports
   the changed barrier and dependency keys. Only retained panels enter
   the final geometry.

# Invariants

A missing ID, empty list, unresolved choice or missing approval cannot
authorize an omission. Rules cannot remove generated terrain columns or
room walls. Selected absence applies to a whole historical reading.

# Cost

With B manual panels, R rules, E references on the alternatives and
C catalogue claims, the additional validation costs
O((B + R) log(B + R + 1) + E log(C + 1)) ordered work plus copying
manual evidence. Filtering the combined geometry checks each barrier
against at most R omitted IDs using an ordered map. Temporary space
includes one sorted manual drawing, rule indexes and a possible copy
of the combined drawing. Existing projects with no rules skip these
steps. Live ticks perform no additional checks.

# Failure modes

One rule expresses a conjunction. Disjoint hypotheses may require
separate settings. Authors remain responsible for the meaning of the
citations and the panel coordinates. An absence rule affects vision
only. A passage still requires its own access rules.

[Movement tracks](moving-anchors.md) remain mandatory for groups
present in the reading. [Alternative trajectories](dated-motion.md)
can document the absence of an entire group. Removing a
track when its position evidence expires could leave the ship's
anchors on a stationary deck. That changes range, visibility and
knowledge without a decision to hold the ship still.

# Alternatives

[Room construction](room-construction.md) retains a solid wall when
the doorway lacks support. [Dated terrain](dated-terrain.md) requires
one selected sample per address. The manual case reuses the explicit
coverage principle. Separate fixed drawings serve as a reference but
require maintaining two versions of otherwise shared geometry.

# Oracle

Run `cargo test -p osage-scenario --test dated_barriers`. On 2026-12-20
the [direct Rust controls](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/dated_barriers.rs)
matched all 48 commits across two dated builds and their fixed-drawing
references. A panel blocked the first sighting and the observer's relay.
The later reading allowed both. Other checks cover an intervening gap,
a conflict, unapproved evidence, invalid bounds, unknown and duplicate
IDs, a reserved column ID, extraction, catalogue revision and mandatory
motion. No build-time or runtime speedup was measured.

# Reuse

In a [scenario](../modules/osage-scenario.md) draft or library setting,
supply panel 700 with evidence `[10,90]`. Add
`"barrier_absences":[{"barrier":700,"evidence":[10,91]}]` beside
`barriers`. Assertion 10 is common support. The author declares 90 for
installation and 91 for removal. Inspect the selected assertions in
the review. Omit the field for mandatory panels.

[^study]: The historical study calls for surfacing gaps in expired coverage.
[^decision]: D-922 compares omission against mandatory panels and fixed drawings.
