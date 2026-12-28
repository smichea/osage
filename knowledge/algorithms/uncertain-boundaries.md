---
type: Algorithm
title: Uncertain boundaries in a dated world
description: Determine whether an assertion covers a requested civil period when its start or end is known only to a month or year.
resource: https://github.com/smichea/osage/blob/main/crates/osage-history/src/validity.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, provenance, authoring]
sources:
  - id: edtf
    title: Library of Congress EDTF Level 0
    resource: https://www.loc.gov/standards/datetime/
  - id: ohm
    title: OpenHistoricalMap start date
    resource: https://wiki.openstreetmap.org/wiki/OpenHistoricalMap/Tags/Key/start_date
  - id: xtdb
    title: Time in XTDB
    resource: https://docs.xtdb.com/about/time-in-xtdb.html
  - id: decision
    title: Osage D-1018
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1018--keep-the-precision-of-uncertain-boundaries-in-a-dated-world
generated: { by: "OpenAI/Codex", at: "2026-12-21T03:21:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A plan changed in July. Which drawing applies on 15 July?
Choosing the first day can make a building appear weeks early.
When the question covers all of July, using a different possible
drawing each day can conceal a gap in the evidence.

# Idea

Keep the source's date precision[^edtf][^ohm] and the independent
catalogue revision[^xtdb]. In [Osage history](../modules/osage-history.md)
a requested month includes all its days. A month at an interval
boundary denotes one unknown day. Classify **all** nonempty intervals
consistent with the bounds before asking for an assumption[^decision].

# Method

1. Expand the request to inclusive civil days F through L in one
   calendar. Expand the start to A through B and the exclusive end to
   C through D. A missing end stays open. Reject an invalid date or
   a finite D no later than A. The widest interval begins at A and
   excludes D. If it misses the request, return `Absent`.
2. That widest interval can cover the request exactly when A is no
   later than F and D is later than L or open. For a day x, a feasible
   start after x requires B later than x and either an open end or
   the next civil day after x strictly before D. The initial check
   already guarantees A precedes D. A feasible end by x requires a
   finite C no later than x and A strictly before x. These two tests
   discard impossible pairs even when both boundaries fall in July.
3. Return `Certain` if coverage is possible and neither starting after
   F nor ending by L is possible. An interval can miss the whole
   request only by starting after L or ending by F. If no interval
   can cover or miss it, return `Partial` and ask for a narrower period.
   Otherwise return `Uncertain` with the two feasibility flags.
4. For an active claim still uncertain after any
   [shared changes](shared-changes.md), `resolve_with` requires an approved
   `Presence` with the assertion ID, identical period, feasible state
   and a reason. Check source admission for either state. Save the
   original bounds alongside the decision. Include the claim in the
   normal conflict check only when present. Check required properties
   after selection. Compare assumptions separately in the
   [review](proposal-changes.md).

# Invariants

One interval must witness the chosen state for the whole request.
A March start with an open end can cover March if it falls on day
one. It can never miss March entirely. No exact start is written back.
The source retains its status. An assumption makes the dated use
synthetic for [evidence dependencies](evidence-lineage.md).
A catalogue correction cannot be moved in time by a presence decision.

# Cost

Constant time and storage per classification, including the limits of
the signed year range. For n independent assertions and k decisions, resolving the
slice uses O((n + k) log(n + k + 1)) ordered-map work and linear
storage plus retained text. The runtime consumes the compiled result.

# Failure modes

A gap still blocks a required property. Excluding one of two drawings
does not establish the other unless a declared relationship forces
that consequence. Boundaries are independent by default. Seasons,
intraday events and probabilities need additional information.
A feasible reading can still be historically wrong.

# Alternatives

Using only exact civil days works for a precise catalogue. Substituting
either boundary extreme silently narrows the evidence. Enumerating all
start and end pairs checks the same semantics in work proportional to
the product of the two widths. Use that approach as the reference.

# Oracle

Run `cargo test -p osage-history --lib -- --nocapture` and
`cargo test -p osage-scenario --test site_editions -- --nocapture`.
The [daily reference](https://github.com/smichea/osage/blob/main/crates/osage-history/src/tests/validity.rs)
indexes valid civil days for six years in both calendars. It enumerates
every nonempty pairing for the chosen boundaries and counts intersecting
days. All 116,424 cases agreed, including 50,400 invalid intervals and
8,304 ambiguous results. On the same valid inputs, first-day and last-day
substitution gave 5,628 and 4,536 false definite answers respectively.
Each also rejected 9,324 valid cases. These counts describe the fixed
test matrix. They give no estimate of real catalogue error rates.

In the [drawing test](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/site_editions.rs),
the two readings for the same day put a marker one centimetre apart.
The report arrives at tick 8 in one run and expires in the other.
Changing only the rationale keeps the geometry and invalidates the
previous approval and saved history.

# Reuse

Ask about a road opening, a vessel refit or a change of map edition.
Keep unapproved alternatives visible to authors. Recompile a chosen
interpretation without giving characters the author's knowledge.

[^edtf]: Level 0 distinguishes dates expressed to a year, month or day.
[^ohm]: Mapping practice illustrates retaining the precision of source dates.
[^xtdb]: XTDB distinguishes valid time and system time.
[^decision]: Osage specifies the possible civil days and the review contract.
