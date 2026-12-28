---
type: Algorithm
title: Resolving a repeated local hour
description: Translate local or UTC readings using the supplied offset changes for one Gregorian day.
resource: https://github.com/smichea/osage/blob/main/crates/osage-history/src/civil.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, time, provenance, replay]
sources:
  - id: iana
    title: IANA time-zone database
    resource: https://www.iana.org/time-zones
  - id: rfc
    title: RFC 9557, timestamps with additional information
    resource: https://www.rfc-editor.org/rfc/rfc9557.html
  - id: jiff
    title: Jiff AmbiguousZoned
    resource: https://docs.rs/jiff/latest/jiff/tz/struct.AmbiguousZoned.html
  - id: fold
    title: PEP 495, Local Time Disambiguation
    resource: https://peps.python.org/pep-0495/
generated: { by: "OpenAI/Codex", at: "2026-12-20T11:58:16Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A local label may have two readings or none at all. Picking one
implicitly can move a mission deadline by an hour. Recalculating
a saved scenario with the host's current rules can change a result.

# Idea

Pin a zone name, an edition and a strictly ordered offset table[^iana].
Resolve the offset in addition to the local label[^rfc]. Follow the
strict choice in Jiff[^jiff]. Reject a gap and leave a repeated hour
unresolved until the author supplies a matching offset.

# Method

Take an exact local Gregorian day D. Store the initial offset at
00:00 UTC on the preceding day and every offset change through the
end of the following UTC day. Reject offsets of magnitude one day or
more. For local second L measured from midnight on D and offset O
east of UTC, the only possible UTC second on that segment is L − O,
relative to 00:00 UTC on D. All such candidates lie within the three
UTC days. Retain the candidate if it belongs to that segment's half-open
interval. Enumerate valid offsets in UTC order. A provided offset must
match a candidate even when the reading is otherwise unambiguous.

For a UTC reading, use the first segment whose exclusive end is
greater than the requested second and add its offset. Require the
result to lie on D. A clock pins tick zero to a resolved candidate.
Intersect the occupied span with each segment and check the first
and last local second of each intersection. Within that segment
local seconds increase monotonically. A forward jump and later
return cannot hide an intervening change of day.

Divide elapsed ticks by the positive clock frequency to obtain
whole seconds and preserve the remainder for subsecond labels.
Map a civil cutoff to the first tick of its second, including a
tick beyond the requested duration. `tick_offset` retains the signed
difference for [passage intervals](civil-access.md) beginning before
the origin. `tick_of` rejects a negative result.

# Invariants

Every occupied tick resolves to exactly one label with an offset.
Neither gap normalization nor rounding to whole hours is permitted.
The inputs keep adjacent UTC dates, second precision and the rule
edition. A clock never interprets a historical calendar or a phrase
such as “at daybreak”.

# Cost

For K transitions, construction and storage are O(K + 1). Mapping
a local label takes O(K + 1) time with space for the matching offsets.
A UTC lookup or tick label uses O(log(K + 2)) time. No tick array is
allocated. The elapsed span fits three days even at the maximum
unsigned 32-bit frequency.

# Failure modes

The author is responsible for a complete and correct excerpt. The
resolver can validate order, bounds and consistency. It cannot certify
an edition or detect an omitted change. The representation excludes
leap seconds and runs crossing into another local day. Use relative
ticks for approximate dates and unverified time conventions.

# Alternatives

A fold flag[^fold] can index the earlier or later of two readings.
An explicit offset also tests consistency with the supplied excerpt.
A full time-zone library is preferable for recurring or multi-day
schedules.

# Oracle

`cargo test -p osage-history tests::civil` covers the two 2025
clock changes in Europe/Paris, subsecond phases, year boundaries,
a 30-minute shift, a sub-minute offset component, invalid inputs
and an intermediate day change.

On 2026-12-20 the independent Python zoneinfo check used the installed
Europe/Paris file from release 2026e. For each of 30 March and 26 October
2025, convert all 259,200 surrounding UTC seconds and group by second
of the selected local day. Compare every UTC result and every local
candidate list, including its order and offsets, with the Rust calls.

| Local date | No reading | One reading | Two readings | Mismatches |
| --- | ---: | ---: | ---: | ---: |
| 30 March | 3,600 | 82,800 | 0 | 0 |
| 26 October | 0 | 82,800 | 3,600 | 0 |

All 691,200 lookups agreed. No result for another zone or release
follows from these two cases.

# Reuse

Call `civil::Day::new`, then `resolve` or `civil::Clock::new`.
Use `clock.at(tick)` and `clock.tick_of(moment)` for a
[dated deadline](civil-deadlines.md). Preserve the excerpt with the
source version.

[^iana]: IANA time-zone database releases.
[^rfc]: RFC 9557 covers offsets and named zones.
[^jiff]: Jiff documents a rejecting disambiguation strategy.
[^fold]: PEP 495 defines folds and gaps.
