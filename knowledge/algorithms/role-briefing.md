---
type: Algorithm
title: Current information for a role
description: Project active accounts and personal commitments at the current cut for one authorized controller.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/briefing.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, observation, memory, control]
sources:
  - id: spiel
    title: OpenSpiel concepts
    resource: https://openspiel.readthedocs.io/en/latest/concepts.html
  - id: jason
    title: Jason 3.3.0 messages
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A person taking over a role needs to know what they heard and what they
intended to do. A query for an unknown topic cannot discover a dispute.
An author's causal explanation would reveal private upstream evidence.

# Idea

Project only the role's present information state[^spiel]. Keep each
visible source with its claims[^jason]. Show a response the person could
support given what they know, even when the path is actually blocked.

# Method

Use the [decision memory](decision-memory.md) revision pass over
delivered observations. For each topic and source take the greatest
delivered revision, including any earlier ceiling retained after
compaction. Remove expired rows only after computing the maximum.
Sort and deduplicate the remaining claims by topic, immediate
source, value and optional [cited name](citing-an-account.md).
Two active answers from one source survive a tie. A wire reader
that omits citations receives one copy per topic, source and value.

Inspect pending goals whose intervals contain the current tick. Include
the person's own local goal number, question, deadline, duration estimate
and counts of their [personal checks](personal-checks.md). Evaluate each
goal with the same response table, time budget and [stated origin](stated-origins.md)
rules used by the [agenda](private-agenda.md). Return a suggested target
or a reason for waiting. For a role with [travel memory](personal-travel-time.md)
show its resulting duration even when it makes the trip too late.
Keep the past journeys and their evidence out of the briefing.
Leave priority arbitration to the controller.

# Invariants

A future observation, future goal and a superseded claim cannot appear.
A [conditional goal](personal-contingencies.md) appears only after
activation and within its own window. Activation can appear in the
post-action view in time to prepare a choice for the next tick.
An admitted [outcome memory](outcome-memories.md) also appears
in that view as a self-attributed claim. The active role receives
the meaning without the mapping, support or observation ID.
No report ID, revision, global objective, source document, undisclosed
origin, alternate response table, private path query or unreceived claim
is returned. A disagreement remains visible after a preference. Reading
the current cut neither advances the simulation nor consumes an action.
The [host](../modules/scenario-host.md) requires an active seat and
derives the actor from the session.

# Cost

For R retained reports and S topic and source pairs the revision scan
uses O(R log(S + 2)) time and O(S) entries. For A active rows, sorting
uses O(A log(A + 2)) time and the vector takes O(A) space. Add one
agenda evaluation per open goal and a scan of its personal comparisons.
A supported response can also scan K recent journeys. A full history
requires locating the prefix by time. Live travel memory is bounded
by K. An unrequested briefing has no scheduled work.

# Failure modes

The counts describe the listener's own comparisons. Their value as a
guide to future reports is unmeasured. An actor can have an open
commitment but already expect to finish too late. Returned information
must be kept private to the assigned player. An owner that retains a
previous briefing after release must discard its copy.

# Alternatives

`belief` remains cheaper when a single topic is sufficient. The
author's [support graph](scenario-supports.md) explains rejected
communications and other actors' decisions outside this restricted view.

# Oracle

`cargo test -p osage-minds` compares the active rows to a separate
pairwise scan and to belief resolution for 11 cuts and three topics.
It tests hidden goal mappings, completed commitments and compaction.

`cargo test -p osage-scenario --test personal_checks` reconstructs
the 131 cuts of a two-guide exercise. A person behind a sight limit
has the same accounts as a person who never saw the traveller leave.
Changing the hidden objective leaves these views unchanged. The
[server](../modules/scenario-host.md) tests pending seats, release,
reassignment and a late arrival at 1, 30 and 60 region updates per
second.

# Reuse

Call `ScenarioHost::briefing(session)` in a world that authorizes this
view for its active player. An editor with its own authorization may
use `osage_scenario::role_briefing` at a restored cut. A separate world
can call `Mind::briefing` with that person's agenda and requirements.

[^spiel]: OpenSpiel distinguishes a player's observations from full states.
[^jason]: Jason represents a report with its source.
