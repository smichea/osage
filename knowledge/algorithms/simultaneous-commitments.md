---
type: Algorithm
title: Simultaneous facts and ordered prerequisites
description: Preserve deterministic journal order without treating peers in one phase as predecessors.
resource: https://github.com/smichea/osage/blob/main/crates/osage-mission/src/lib.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, chronology, replay]
sources:
  - id: simpy
    title: SimPy time and scheduling
    resource: https://simpy.readthedocs.io/en/latest/topical_guides/time_and_scheduling.html
  - id: spiel
    title: OpenSpiel concepts
    resource: https://openspiel.readthedocs.io/en/latest/concepts.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T10:01:57Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Two people can arrive together. Sorting their receipts by actor ID
makes replay deterministic. It cannot establish who arrived first.

# Idea

Keep deterministic ordering[^simpy] and declare indivisible groups of
accepted facts, as in a transition with joint moves[^spiel]. Require
a strictly earlier group for every prerequisite.

# Method

The first event of a group omits `simultaneous_with`. Every further
member names the first ID and has the same tick. Validate continuity
against the previous event before recording any cursor change. Group
leaders cannot be reused after another group begins. IDs may have gaps.

For candidate E let F be its group's first ID. A prerequisite holds if
its first witness has ID less than F. A subsequent witness cannot make
this predicate true if its first witness was already too late. Keep the
first witness in both the [mission](../modules/osage-mission.md) and
the [diagnosis](objective-diagnosis.md). After accepting all evidence
through the inclusive frontier, expire windows with no future tick.

# Invariants

A lone event keeps ordinary sequential semantics. Independent goals
can share an event. No two peers can satisfy an ordered pair. An
arrival can still enable an offer and acceptance in later groups of
that tick. The entire tick must be supplied before sealing it.

# Cost

One optional ID per event. Constant work per group link and dependency
check. The cursor stores no group history. The scenario adapter queues
accepted transfers until all offers are recorded, proportional to
accepted offers. Checks use the same pre-transfer custody snapshot.

# Failure modes

The emitter defines the phases. Unmarked facts are sequential even if
they share a timestamp. An incorrect grouping can hide a real order.
A wildcard objective can have several equivalent witnesses. The first
one in journal order supplies its explanation.

# Alternatives

A tick-only comparison loses valid ordered handovers. A total order
alone let a change to the numbering of a population change a verdict.

# Oracle

`cargo test -p osage-mission` compares 64 verb assignments and all
32 partitions into consecutive groups for six facts, including gaps
and ID zero. A direct scan of earlier groups checks 2,048 verdicts
and all recorded misses. Invalid groups leave the cursor unchanged.
Verify one-tick windows at both integer limits. In
`cargo test -p osage-scenario --test scheduling` swap the required
order of two simultaneous arrivals, check both offers and acceptances
and restart a tick before the tie.

# Reuse

Use `Event::first_id` on validated journal rows. Group only accepted
facts that have no internal precedence. Leave the field absent for a
world that adjudicates every action in sequence.

[^simpy]: SimPy documents deterministic processing order at equal times.
[^spiel]: OpenSpiel distinguishes simultaneous and sequential decisions.
