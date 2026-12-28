---
type: Module
title: osage-history
description: Resolve dated authoring claims and their provenance independently of simulation time.
resource: https://github.com/smichea/osage/tree/main/crates/osage-history
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, provenance, authoring]
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:27:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Select a reproducible reading of a dated catalogue for the
[experience compiler](https://github.com/smichea/osage/blob/main/design/14-experience-compiler.md).
Keep source revisions and authored decisions available for inspection.

# Concepts

The effective year, month or day describes the world. The catalogue revision describes
what the authoring system knew. Neither is a simulation tick or an
actor's observation. Use one declared proleptic Julian or Gregorian
calendar throughout the input. Year zero represents 1 BCE.

# Architecture

Compute the first and last included day once in the declared calendar.
Index the catalogue. At the requested revision, solve any
[shared changes](../algorithms/shared-changes.md) before filtering.
Skip disjoint claims and group those covering both endpoints by
subject and property.
When every feasible interval overlaps only part of the request, use a
narrower period. For [uncertain boundaries](../algorithms/uncertain-boundaries.md),
report which whole-period assumptions are feasible. Ordered maps and sets stabilize the result
and diagnostics under reordering. Resolve a singleton automatically.
Require exactly one justified choice for a contested group, even if
two sources give the same string. Complexity is O(n log n) for n
input records and references plus the cost of copying selected data.

# Interfaces

Use [`civil::Day`](../algorithms/civil-day.md) for a separate, pinned
offset excerpt on an exact Gregorian day. A `civil::Clock` maps elapsed
ticks to local and UTC labels. It never changes catalogue membership.
For elapsed constraints without a clock conversion, use a
[relative sequence](../algorithms/relative-events.md). Resolve the
source and then any explicit choices with `relative::Sequence::resolve`.
The caller checks the returned references against the historical slice.

Use [place binding](../algorithms/place-binding.md) when a reading
needs coordinate evidence. `place::resolve` binds a stable ID to one
dated local site. The optional `edition_assertion` can select a new
drawing while retaining the same place identity. `place::classify` distinguishes a proven range
verdict from a threshold crossed by the uncertainty region.

`lineage::Lineage::build` checks [documentary families](../algorithms/evidence-lineage.md)
and a graph of requirements on selected claims. Query the roots of a
claim or ask which claims would be affected by changing an origin.

Deserialize a `History` with `calendar`, `date`, `revision` and `assertions`.
The `date` field accepts a `Period` such as `{"year":1500}` or
`{"year":1500,"month":2}`. Adding `"day":29` to the latter is valid
in the Julian calendar only. Use `Period::from(date)` for an exact Rust
`Date`. `Period::bounds(calendar)` returns the first and last included
days and rejects invalid periods. The [author's date check](../algorithms/question-dates.md)
compares both endpoints. Optional fields are `original_expression`,
`choices` and `required`. Call `resolve(&history)`. A successful
`WorldSlice` carries selected claims keyed by ID, missing requested
properties in `gaps`, and both `choices` and `alternatives` keyed by
the chosen ID. Look up the other IDs in the pinned input catalogue.
The slice retains the input period and its precision. An error returns
ordered diagnostics and no partial slice. `PartialCoverage` identifies
the assertion, its validity bounds and the requested period.

Both `valid_from` and an optional `valid_until` use `Period`. A coarse
boundary denotes one unknown day inside that period.
`Assertion::coverage` tests validity alone. `UncertainCoverage` in
the resolver requires an approved decision through
`resolve_with(&history, &presence)`. Inspect `WorldSlice::assumptions`
for both inclusions and exclusions. `dated_status` qualifies a selected
claim for this reading without rewriting its source.

An optional `History::transitions` list names assertions starting or
ending together. Each transition has its own ID, approval, rationale
and revision range. See `WorldSlice::transitions` for the earliest
and latest feasible dates and `WorldSlice::implied` for consequences
of the links. A decision and a consequence retain separate records.

# Invariants

Both assertion ranges include the lower bound and exclude the upper bound.
Missing upper bounds mean open-ended. Dates and interval order must
be valid even for inactive entries. IDs are unique. Approved sources
must state a locator, revision and rights. Inferences require a
rationale. Inventions require explicit approval and a rationale.
An attached source always undergoes the same admission checks on
selection. Choosing an assertion cannot override missing rights.

# Knowledge

The [place and time study](https://github.com/smichea/osage/blob/main/research/16-place-time.md)
compares CityGML and XTDB with single snapshots and covers
OpenHistoricalMap's precision conventions. Run
`cargo test -p osage-history` to exercise a late correction, calendar
boundaries, conflicting alternatives, provenance and explicit gaps.
The [daily membership check](https://github.com/smichea/osage/blob/main/crates/osage-history/src/tests.rs)
matched all 2,892 interval cases across six years in both calendars,
including the smallest and largest representable years.

# Reuse

Keep the input catalogue with each package revision. A compiler can
reject a gap that blocks a mission, or leave nonessential properties
unknown. Keep source records and editorial choices private to authoring.

# Limits

Boundaries of different assertions are independent by default. Adjacent claims
are never joined to supply coverage. The clock accepts one supplied
zone excerpt for an exact local day. Cross-calendar conversion,
multi-day schedules, rights adjudication and verification of historical
truth remain outside this module.
The caller supplies stable IDs and an approved scope of use.
