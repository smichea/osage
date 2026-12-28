---
type: Algorithm
title: Dates in a mission question
description: Check the entire civil period of a reading against an author's requested window and bind that check to the saved review.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/questions/dates.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, history, provenance]
sources:
  - id: sutime
    title: SUTime
    resource: https://aclanthology.org/L12-1122/
  - id: duckling
    title: Duckling
    resource: https://github.com/meta/duckling
  - id: edtf
    title: Library of Congress Extended Date Time Format
    resource: https://www.loc.gov/standards/datetime/edtf.html
  - id: nasa
    title: NASA dating conventions
    resource: https://eclipse.gsfc.nasa.gov/SEhelp/dates.html
  - id: decision
    title: Osage D-1023
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1023--keep-the-requested-date-when-reviewing-a-mission
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:03:19Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two commanders meet twice. A [match on their names](question-cues.md)
opens both interpretations. The author asks for 333 BCE. An earlier
version allowed choosing the encounter in 331 BCE. Giving a specific
day in a year covered by an exercise could likewise hide a gap in
the dating of that exercise.

# Idea

Recognize one absolute expression with deterministic rules[^sutime]
and retain its granularity.[^duckling] Compare the entire source
period with the requested window on the source calendar. Keep
both dates. Leave the choice to the author.[^decision]

# Method

1. Reuse the cue tokens with half-open byte ranges in the original
   UTF-8 string. A numeric expression needs one supported reading.
   Recognize a year, month and year, or full date. Named months
   support French and English. The numeric forms use year first.
   Preserve reduced precision as in the EDTF examples.[^edtf]
2. Translate an explicit year y BCE to 1 − y in astronomical
   numbering.[^nasa] Reject civil year zero and out-of-range values.
   Two endpoints can share a trailing era. In French the first
   day of a short range can inherit the second day's month and year.
   Preserve strict before and after operators.
3. Validate with [Period::bounds](../modules/osage-history.md)
   in the supplied calendar. For a closed range take the first day
   of its first endpoint and the last day of its second. This is
   an author filter with inclusive endpoints. A statement about
   uncertain [assertion boundaries](uncertain-boundaries.md) has
   its own semantics.
4. Save `Recipe::requested_date` with the normalized window and
   calendar and include it in each setting's review binding.
   The original words and byte range belong to the editor.
5. For each reading use its explicit `when` or the setting date.
   Validate both endpoints, even for an open boundary. Compare
   source days [a,b] with request [l,h]. The reading fits when
   l ≤ a and b ≤ h. It is disjoint when b < l or a > h.
   All other intersections are partial. A request before a period
   needs b strictly earlier than its first day. A request after it
   needs a strictly later than its last day.
6. Recheck at [history resolution and expansion](experience-library.md).
   Reject a disjoint or partial reading. Check [places and episodes](question-subjects.md)
   against this same reading. Compatible readings still require
   evidence, construction, fresh selection and a reason.

# Invariants

* No parsing of an assertion's descriptive text or an event's label.
  No implicit time zone, reference date or calendar conversion.
* No change to a source's precision, unresolved questions or
  previous evidence decisions. All alternatives stay visible.
* Replacing even a compatible restriction invalidates a reviewed
  setting. An older recipe with no date keeps its original binding.
  Replacing the complete review and its inputs remains outside the
  protection afforded by a local review.
* The request contributes no facts, perceptions or runtime state.
  Choosing the same reading and inputs yields the same private run.

# Cost

The date rule scans the question tokens with bounded lookahead and
a fixed vocabulary. Time is linear in text length, including the
shared tokenization. A standalone call stores the tokens. A proposal
reuses them and stores one constant-size window. Date comparison
uses a bounded number of integer operations per reading. Full
product binding and world construction have their own costs.

# Failure modes

A question containing a number outside this grammar can require
manual clarification. Locale-dependent numeric order, alternatives,
relative time and qualified dates need explicit author decisions.
The guard recognises only some modifiers. Unrecognised prose can
miss a constraint or associate a date with the wrong event. The
rule cannot establish which account is historically accurate.
Inspect the normalized reading and keep hypotheses distinct.

# Alternatives

SUTime and Duckling support much richer temporal expressions.
No direct accuracy comparison was made with either. A year filter
loses information near strict boundaries and accepts other days in
the same year. An overlap check also accepts dates finer than the
source can justify. A [structured plan](dated-proposals.md) can
instead test several independent hypotheses.

# Oracle

Run `cargo test -p osage-scenario --test dated_questions -- --nocapture`.
Build independent lists of every day, month and year in three-year
intervals centred on astronomical years 0 and 1500 in both calendars.
Enumerate requested years, months, first and last days and bounded
ranges. Compare each reading with explicit day membership.

| Check on 2,015,316 reading and window pairs | Extra admissions | Missed compatible readings |
| --- | ---: | ---: |
| Compare only year numbers, retaining the operator | 307,806 | 157,869 |
| Accept any overlap | 2,588 | 0 |
| Check the entire period | 0 | 0 |

There were 543,024 complete fits, 2,588 partial overlaps and
1,469,704 disjoint periods. Five formerly accepted incorrect
choices now fail. All seven compatible builds across the five
supplied questions preserve their respective archive bytes. Check
the [two-process example](https://github.com/smichea/osage/blob/main/design/16-experience-library.md#ask-for-a-date-or-a-range)
with reading 2, a missing restriction, a wider range or a changed
calendar. Each attempt must fail before writing a selection.

An additional inspector check uses all twelve months in 1500,
1582, 1600, 1900 and 2000. Use the Gregorian score and Julian
shipboard drafts. For each combination generate the first day,
last day and one beyond it, in French, English and year-first
numeric order. Compare the printed date before any world checks.
The 720 valid inputs retained the expected civil day. All 360
out-of-month inputs failed. The five original unfiltered recipes
also reloaded, since the former workflow saved no question dates.

For cost, add `--release` and filter on `five_dated_questions`.
Across 21 alternating samples of 5,000 dated questions on one
development machine during a workspace build, min/median/max
were 4,155/7,051/13,728 µs for cue matching and
2,385/4,237/11,352 µs for date parsing alone. Each measurement
includes tokenization. They measure different operations and
cannot be added to predict the latency of a full proposal.

# Reuse

Call `questions::parse_date` for the normalized restriction and
original span, and `DateConstraint::classify` for one period in
the same calendar. Use `Index::propose` for a source-bound request.
Review through the library before approving a selection. Use
`requested_date: None` in a Rust recipe literal without a date filter.

[^sutime]: Chang and Manning describe deterministic temporal tagging.
[^duckling]: Compare the public time rules and grain in the examples.
[^edtf]: Level 0 records differing precision on dates and interval endpoints.
[^nasa]: See the relationship between BCE and astronomical year numbers.
[^decision]: Problem reproduction, method selection and test targets recorded before implementation.
