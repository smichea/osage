---
type: Algorithm
title: Planning dated interpretations
description: Construct a finite set of independently validated alternatives from one question and keep failed periods visible.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/planning.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, provenance]
sources:
  - id: asam
    title: ASAM OpenSCENARIO DSL scenario abstraction
    resource: https://publications.pages.asam.net/standards/ASAM_OpenSCENARIO/ASAM_OpenSCENARIO_DSL/v2.0.0/conceptual-overview/scenario-abstraction.html
  - id: scenic
    title: Scenic scene generation
    resource: https://docs.scenic-lang.org/en/latest/modules/scenic.core.scenarios.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:27:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The author wants the same task and people at a place across several
dates. Handwriting one [library selection](experience-library.md) per
date repeats IDs and can silently omit an inconvenient period.

# Idea

Specialize a logical description over explicit parameter values[^asam].
Preserve rejected alternatives alongside the usable ones. The decision
to select a reading belongs to the author.

# Method

`Library::plan` checks the request, orders its distinct civil periods,
and uses the declared calendar. Apply common choices strictly. Add
each optional `decisions` list only to its exact requested period.
A year is distinct from a particular day in that year. Reject unknown
and repeated scopes. A bad choice affects only that period. Include
the local choices in the generated reading and its review binding.
A decision list can also include [presence assumptions](uncertain-boundaries.md).
Apply them before source choices and site selection. Each needs its
own matching period, approval and justification. Apply
[shared changes](shared-changes.md) in the selected setting. Remaining
ambiguity or inconsistent decisions leave the row in the failed candidates.
An explicitly supplied [clock](civil-deadlines.md) is scoped to the
same exact day. Reject an incompatible calendar or incomplete date
without discarding unrelated candidates. A [relative sequence](relative-events.md)
can constrain any one requested period without assigning it a civil
clock. Recheck all its citations and choices on that reading.
For each period select an approved
[place](place-binding.md) in the named setting. Use the actual identity
claim for the label. Include that claim and the optional drawing
assertion as evidence. Expand a single row with the pinned
population and mission. Resolve [dated actors](dated-actors.md) on
that reading before placement. Run the same static checks as compilation,
project the resulting data into a private `Review` and discard the
internal adapter. Include only valid rows in the proposed recipe.

`Plan::candidates` lists every requested period, including its error
when blocked. Use `Plan::choose` with an ID from this plan and a reason
to produce a separate selected recipe in memory. Across processes,
persist `Plan::proposal` and use `Library::choose` with that recipe
and the catalogue under review. Recheck before execution. Each generated row pins the typed reading, intent,
calendar, complete setting edition, population and mission.
A [question with a date](question-dates.md) can also constrain the
review of an existing source. In that case the requested period
enters the binding for the setting, along with any [place or episode](question-subjects.md)
restriction from the question. A history-only
lookup checks the setting independently. Full assembly also checks the
other two products. An edit within a pinned edition requires review
even when it affects only an unused sample. Other catalogue entries
are outside the pin. This detects drift in a local file, without
authenticating the author. Manual recipes have no earlier pin.

# Invariants

* No question implies a choice, time zone, place conversion or new evidence.
* Candidate numbers start at one in sorted period order. They are local
  to this question and change if an earlier period is inserted.
* A manual caption cannot replace a source date expression. Keep
  that expression only for the same period. Display the actual
  calendar, period and bound place independently.
* Reviews expose no writer or transition. The author's cast and
  [opening memories](private-prelude.md) stay private.
* Static validation cannot prove an objective feasible. Use a
  [bounded trial](mission-feasibility.md) on an approved build.

# Cost

Sorting D periods costs O(D log D). Each period requires an evidence
lookup and a separate cold check, with a second resolution inside
validation. Retained space includes the sum of all successful reviews.
Each includes the needed courses and traces. Building the
[pair tables](traffic-preparation.md) waits for selection.
Use small candidate sets.

# Failure modes

A missing map, unsupported precision, unresolved claim, incompatible
contract or unknown edition blocks that row. A request with no dates,
duplicate periods, missing intent or invalid revision fails as a whole.
A supplied edition can be wrong even if its internal constraints hold.

# Alternatives

Scenic supports constrained sampling with a rejection budget[^scenic].
Exhaustive enumeration here covers a finite author request. For
different products or competing source choices use an explicit recipe.

# Oracle

Run `cargo test -p osage-scenario --test planning`. Compare all 96
commits from the four generated crossings to independently authored
rows. Check invalid dates, site gaps, duplicate dates, unresolved
conflicts and a bad cast or mission. The request uses three product
references once, compared with twelve in the expanded example.
The shared catalogue must already exist.

# Reuse

Use `Draft::review` for direct sources and `Library::review` for a
specific recipe. Follow with [product comparison](proposal-changes.md).

[^asam]: ASAM OpenSCENARIO DSL distinguishes intent, logical ranges and concrete assignments.
[^scenic]: Scenic documents bounded scene generation.
