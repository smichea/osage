---
type: Algorithm
title: Comparing alternative builds
description: Locate changes in evidence, geometry, access, starting knowledge and objectives before choosing an interpretation.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/planning/changes.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, geometry]
sources:
  - id: usd
    title: OpenUSD ObjectsChanged
    resource: https://openusd.org/release/api/class_usd_notice_1_1_objects_changed.html
  - id: sky
    title: Bazel Skyframe
    resource: https://bazel.build/reference/skyframe
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:27:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A revised period can alter visibility, travel times and what an actor
could know. An editor needs the specific changed products even when
both candidate worlds have the same endpoints.

# Idea

Separate structural edits from changed properties[^usd]. Compare
complete [private reviews](dated-proposals.md) by product identity.
Showing an effect is a weaker operation than invalidating a cache,
which needs complete dependency tracking[^sky].

# Method

Reject differing contracts, durations or tick frequencies. Compare
resolved [civil clocks](civil-deadlines.md), [access hours](civil-access.md)
and cutoffs together with any [relative sequence](relative-events.md)
as one timeline. Compare [boarding conditions](boarding.md)
separately from changed links and trajectories. Compare [standing
grids](standing-places.md) by room and aisle courses by actor and
directed link. A different drawing can leave the access table intact.
Report a change to [traveller separation](concurrent-crossings.md)
independently. The same geometry can lead to different waits.
Compare the resulting objective windows separately. Index selected inputs
by stable typed keys. For each category, report added, removed and
modified keys. A modified field includes changes to supporting
assertions. Compare [presence assumptions](uncertain-boundaries.md)
by assertion ID, including exclusions. A new justification counts as
a change even if the same source remains selected. Compare
[shared changes](shared-changes.md) by transition ID and the resulting
`implied` states by assertion ID. An edit to the feasible limits counts
even when an assertion remains present.
Compare [dated actor selections](dated-actors.md) by actor ID.
An explicit absence has its own edition and support. Report changes
to the resulting positions and private states independently.
Compare [earlier conversations](earlier-speech.md) by event ID,
including outcome, form, interpretation and assertions. Compare
[earlier lessons](learned-words.md) by the first sound in each
scene, independently of admitted observations. Two failed
exchanges can have different causes and leave the same opening mind.
Compare local frame and site metadata separately from
individual points. Expose changed cells, opaque barriers, links,
assignments, private minds, mission rules and the order in which the
objective results appear in a receipt.

Flatten [possible arrivals](mission-scope.md) by actor and anchor.
For each changed pair return both earliest ticks. An absent value
means the pair does not occur inside that build's reachable scope.

# Invariants

* Inputs remain unchanged. Identical reviews yield empty edits.
* Reversing the comparison exchanges additions with removals and
  swaps the two arrival times.
* A possible arrival from spawn conveys no report or authority.
* Two direct drafts rely on the caller's common ID convention.
  A direct draft and a library review cannot be compared here.

# Cost

For a total of N indexed products and arrival pairs, ordered map
comparison costs O(N log N) plus the cost of comparing the values.
Space for temporary indexes and differences is O(N).

# Failure modes

A merged or renumbered feature may look like deletion plus addition.
A grid change can invalidate the meaning of unchanged cell indexes.
Private states can be sensitive. The report omits editorial metadata
and cannot establish model identity, causation or exact replay.

# Alternatives

[Source impact](evidence-lineage.md) follows references on a single
build. The scenario run comparison operates on committed prefixes of
one package. Neither compares cold construction results across dates.

# Oracle

Run `cargo test -p osage-scenario --test planning`. Compare all 16
ordered pairs of four ground conditions, including self comparisons.
The rough crossing and road reach anchor 2 from spawn at 7 and 4.
Water and a ridge admit identical travel yet barrier 301 differs.
Check room openings, identical spaces under different missions,
initial belief changes, a deadline edit and incompatible namespaces.

# Reuse

Call `Review::changes_to` on authorized review values. Follow the
returned keys to either review to read the values and their support.

[^usd]: OpenUSD distinguishes resynchronization from information changes.
[^sky]: Skyframe documents dependency registration for incremental builds.
