---
type: Module
title: osage-mission
description: Evaluate authored objectives against ordered accepted events with strict deadlines and per-objective evidence.
resource: https://github.com/smichea/osage/tree/main/crates/osage-mission
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, mission, replay]
generated: { by: "OpenAI/Codex", at: "2026-12-20T10:03:16Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Evaluate a mission from an accepted event history. Let authors specify
what counts as evidence. Leave authorization, journal capture, scoring
and the interpretation of a refusal or abandonment to the caller.

# Concepts

An `Emitter` identifies an actor able to produce a verb. An `Event`
records an accepted fact with a unique ordered ID, tick, verb, actor,
place and optional recipient and object. An optional `simultaneous_with`
links a further member to the first ID of its
[simultaneous group](../algorithms/simultaneous-commitments.md). An `Objective` requires one
verb and may constrain the other fields. An omitted filter is a
wildcard. Each ID and tick is an unsigned 64-bit integer.

# Architecture

Resolve references into author-order indices. Propagate earliest ticks
from roots through a dependency graph. At a join use the maximum of
the prerequisites' earliest ticks and the objective start. Multiple
commits can share a tick. Reject cycles and any earliest tick reaching
the exclusive deadline. This establishes necessary timing constraints.
The world still has to check location access, travel times and consent.

Scan the caller's accepted prefix in order. An eligible witness must
belong to a group strictly after every prerequisite's group. Matching is monotonic, so
keeping the first witness suffices for this predicate language.
The independent cold evaluator rescans the supplied prefix on every
call. The incremental cursor first validates the entire new batch,
then applies its witnesses and finally expires unsatisfied objectives.
This ordering permits a batch to span a deadline. An event before
the deadline can still qualify even when the batch ends after it.

For B new events, M objectives, D dependency edges and C catalog
entries, worst-case cursor work is O(B × (M + D + log(C + 1)) + M).
Catalog checks visit each new event once. A second pass matches the
same events. Expiry and returning the owned result cost O(M) even
when B is zero. One immutable plan shared across mission handles
and cursors holds O(M + D + C) entries. Each cursor retains M outcomes,
a tick frontier and the last ID. Cloning copies those outcomes and
shares the plan. No old events are retained. The borrowed input,
returned M outcomes and external journal have separate lifetimes.

# Interfaces

Call `Mission::diagnose` for an [author's explanation of misses](../algorithms/objective-diagnosis.md)
over the complete accepted prefix. The report lists each candidate's
timing and prerequisites missing at that event. A late commitment
can transfer an object without meeting the deadline.

`Mission::compile(start, end, objectives, actors, objects, places, emitters)`
returns a checked mission or a diagnostic. Input records reject unknown
fields on deserialization. The objective's optional `after` list names
prerequisites, all required. The objective interval must lie inside the
mission interval. The event producer supplies accepted events only.
Use `Objective::accepts_fields` to check a more specific producer's
verb, actor, recipient and object before linking. The
[scenario compiler](osage-scenario.md) repeats this signature check
for each event. Time and place are checked separately.

`mission.evaluate(events, now)` consumes a history through `now` inclusive
and returns one `Outcome` per objective in author order. Its `Status`
is `Met { event, tick }`, `Pending` or `Expired`. A final query may run
after the mission has ended. An unmet objective expires as soon as
the last tick in its window is sealed, including for a one-tick
window. An empty objective list yields an empty
result while retaining event validation.

`mission.progress()` creates a `Progress` cursor. Call
`progress.advance(new_events, now)` with all unprocessed commits
through `now` inclusive. The first call can cover any prefix. Subsequent
calls require strictly increasing `now` and every new event must be
later than the previous sealed tick. Group all events at a given tick
in one batch. An empty batch advances deadlines. Failed calls leave
the cursor unchanged, allowing a corrected batch at the same tick.

# Invariants

- Intervals include their starting tick and exclude the ending tick.
- Event IDs must strictly increase, allowing gaps. Ticks never decrease.
- Independent objectives may share evidence. A dependent objective cannot
  reuse its prerequisite's event or a peer in the same group.
- Consecutive members of a group share one tick and the same first ID.
  The caller seals complete ticks. No later batch can extend a group.
- A missed deadline leaves other objectives evaluable through their
  own deadlines. A successful witness remains available after expiry.

# Knowledge

The [mission history review](https://github.com/smichea/osage/blob/main/research/18-mission-replay.md)
motivates separating accepted facts from actions and observations.
The [ordered door decisions](../algorithms/paris-door-events.md) give
an example of several commits at a single tick.

Run `cargo test -p osage-mission`. The D-858 CPU control compared 448
prefixes against an independent ordered-pair search with zero mismatches.
It also rejected invalid references, missing emitters, cyclic or
temporally impossible dependencies and malformed event histories.

D-861 compared 256 histories at 21 tick cuts each and in a single
batch per history against the cold evaluator. All 5,632 comparisons
matched. A 1,024-tick test with one event per tick compared the same
outcomes while supplying 1,024 events to the cursor versus 524,800
across the cold prefixes. This counts event validations, without a
timing claim. Further cases check atomic failures, forks and expiry
on ticks with no events.

# Reuse

Supply new actor, object, location and emitter catalogs when compiling
a different world revision. Evaluate each branch from its own accepted
prefix. Clone an existing cursor at a sealed tick to fork. For a cut
within a tick restore the preceding cursor and supply the selected
part of that tick together with its replacement continuation.

# Limits

Keep hidden evidence behind the world's access controls. This
module cannot detect missing commits or prove a journal's provenance.
