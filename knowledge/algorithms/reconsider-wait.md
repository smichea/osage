---
type: Algorithm
title: Reconsider an intention on new evidence
description: Re-evaluate the current response on a correction while still at the original departure point.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/travel.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, simulation, perception, control]
sources:
  - id: bdi
    title: Jason drop_intention
    resource: https://jason-lang.github.io/api/jason/stdlib/drop_intention.html
  - id: study
    title: Private decision study
    resource: https://github.com/smichea/osage/blob/main/research/17-human-decisions.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T12:23:16Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A passenger intends to board after hearing directions. The attendant
spots a different landing and sends a correction. The passenger
could change plans while waiting but cannot undo departure. A
priority timer alone should never invent a reason to redirect.

# Idea

Attach an optional interruption policy to an individual. Preserve
the distinction between the pending question, current response
and physical commitment[^bdi]. Keep movement permission outside the
decision[^study].

# Method

Require selected evidence for `reconsider_wait` on a mobile member.
For a response supported by a personal proposal whose first crossing
starts later, remember its topic. Collect only newly admitted reports
on that topic before departure. Use the same admission checks for
personal sightings. Process all of this tick's inputs before deciding.

During manual control retain the pending set for release. At an
autonomous decision, take the set once. Evaluate the original goal's
[response](private-agenda.md) or the single-topic policy against
the person's current evidence. Require direct support from the new
set and a different target. A changed response triggers a conditional
[replacement](replace-wait.md). It can fail. The author sees the new
evidence, prior intention and the policy's supporting assertions.

# Invariants

A free player trip has no attributed motive. A chosen lower-priority
goal retains its identity when control returns to the simulation.
No alteration of the physical schedule creates private evidence.
An equally ranked dispute without a selected response, an unheard
correction or an unchanged destination cannot restart the wait.
No fresh autonomous action can interrupt a controller.

# Cost

Only supported preparations for delayed departures need the extra
record. Storage per pending decision is linear in received IDs on
the selected topic. Each insertion is logarithmic. A nonempty review
evaluates one response and checks its support. A changed target
requires the usual physical search.

# Failure modes

The policy requires direct support for the new target. A changed
opinion about a third party alone cannot redirect a journey. An
unavailable alternative leaves the original trip scheduled. Reports
after departure can still affect later decisions under the ordinary
role policy. The model does not establish how any real person behaves.

# Alternatives

Omit the policy to leave corrections pending until arrival. Use an
explicit player replacement to change a trip without a new report.

# Oracle

`cargo test -p osage-scenario --test waiting` varies the delivery
tick from 4 through 19 and restores all 21 cuts per case. Before
departure at 10 the corrected destination can replace the original
trip. At 10 and later all commits agree with the baseline. Additional
controls cover ignored, missed, superseded, disputed and untrusted
messages, an inaccessible replacement, deliberately chosen goals,
a manual pause, release and contact with a previous controller.

# Reuse

Set `member.reconsider_wait.evidence` to selected assertion IDs.
See the [quay example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#when-a-passenger-changes-plans-on-the-quay).
Retain `Attempt::replaced` and the [support graph](scenario-supports.md)
only in the private record.

[^bdi]: Jason operations on intentions.
[^study]: Osage comparison of human decision models.
