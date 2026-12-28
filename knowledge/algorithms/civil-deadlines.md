---
type: Algorithm
title: Civil deadlines in an elapsed mission
description: Intersect a relative objective window with the selected reading of a local hour.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/timing.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, time, mission, replay]
sources:
  - id: time
    title: Osage place and time comparison
    resource: https://github.com/smichea/osage/blob/main/research/16-place-time.md
  - id: mission
    title: Osage mission replay comparison
    resource: https://github.com/smichea/osage/blob/main/research/18-mission-replay.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:27:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A courier has a travel budget and must arrive before a named local
time. The same displayed start time can leave different durations
before the deadline. The deadline must not reveal the destination.

# Idea

Bind a [clock](civil-day.md) to one exact dated reading[^time]. Resolve the
civil condition before compiling the [mission](../modules/osage-mission.md)[^mission].
Use the earlier boundary to preserve the elapsed budget.

# Method

Require the day of the supplied table to match the Gregorian
[historical slice](../modules/osage-history.md). Validate the
assertions for the table and origin. Each optional cutoff must name a
different objective and have selected evidence. Resolve its instant
and compute the first tick of its second from the clock origin.
Intersect the original interval with the ticks preceding this limit.
Apply any [relative cutoff](relative-events.md) to the same window and
retain both sets of assertions.
Reject a malformed original window or an empty intersection.

The author sees the table edition, origin, offset, UTC reading,
civil limit, elapsed limit, original budget and effective end.
Validate prerequisites and producer presence against the effective
windows. A [comparison](proposal-changes.md) reports a changed
timeline separately from changed objective windows. Retain the
source excerpt and expression in the review binding.

# Invariants

A civil cutoff can only preserve or shorten a budget. A qualifying
event at the exact end is too late. Relative clocks work without
an excerpt. A named clock supplies no private evidence to an actor.
A source edit requires a new review even when the effective time
is unchanged.

# Cost

For G objectives, C cutoffs and K changes, build an ordered index
in O(G log(G + 2)) time. Each local cutoff checks up to K + 1
segments and uses ordered lookups. Storage is O(G + C + K) plus
the declared evidence. Mission evaluation uses its normal integer
tick bounds. No time-zone lookup is required by the simulation.

# Failure modes

A well-formed clock can still contain unsupported assumptions. The
author must assess the supplied rules, their edition and provenance.
A mission spanning another local date needs a separate resolution of
the dated world. Clocks do not supply calendar conversions.

# Alternatives

Keep relative ticks for “before the bell” or “at dawn” without a
defensible civil label. A single elapsed budget suffices for a
countdown whose origin has no bearing on the objective.

# Oracle

`cargo test -p osage-scenario --test civil_time` compares starts
at both readings of 02:29:35 on 26 October 2025 in Europe/Paris.
The second occurrence of 02:30:00 is 3,625 or 25 seconds away.
With a budget of 100 seconds the effective exclusive end is 100
or 25. An arrival at tick 25 succeeds only in the first case.
All other receipt fields agree through 130 commits. Equivalent UTC
expressions yield identical diagnoses, timelines and commits.

Further controls check a gap, missing and contradictory information,
a civil bound at three ticks per second, an inactive producer,
an impossible prerequisite, isolated date choices, source impact,
approval drift and archive compatibility.

# Reuse

Set `Reading::clock` or `PeriodDecisions::clock` to a
`CivilPlan`. Use `Program::timeline` for the author-side clock and
limits, and `Review::objectives` for the actual compiled windows.
The same table can govern [passages](civil-access.md) independently
of the mission's objectives.

[^time]: Independent civil time and source revision.
[^mission]: Objective windows over authoritative events.
