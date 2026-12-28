---
type: Algorithm
title: Pursuing a personal commitment
description: Bind a player's chosen destination to one obligation and recheck the character's evidence before acting.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/travel.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, control, mission, replay]
sources:
  - id: jason
    title: Jason introduction to BDI
    resource: https://jason-lang.github.io/jason/tutorials/hello-bdi/readme.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:13:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A player may visit a lender without returning a book. Another player
may wish to return it even if research has higher automatic priority.
A destination alone gives no basis for distinguishing their intentions.

# Idea

Use the distinction between beliefs and intentions[^jason]. Bind a
player's instruction to a destination and an optional goal in that
role's [agenda](private-agenda.md). Require the same private support
as for autonomous pursuit. Let the controller select the commitment.

# Method

The [region host](../modules/scenario-host.md) accepts free travel
through `order`. For `pursue`, bind the role from an active seat.
Check the requested goal's response in the current cut using the
same evaluation as the [briefing](role-briefing.md), including
any [personal travel estimate](personal-travel-time.md). Cache each
accepted request ID with the complete order for this assignment.
A retry must match the destination, purpose and any [wait to replace](replace-wait.md).
An identical request
returns the pending acknowledgment or cached result.

At the next simulation tick, after delivery, sight and personal checks,
evaluate the specified goal again. Reject an unsupported response or
a different target with `UnsupportedGoal`. A later report agreeing with
the response may change the evidence without changing the choice.
Rejecting a stale choice leaves that tick's perceptions intact.

On success use the usual movement checks. Attach the supporting proposal
to the private attempt. A location goal can complete on the spot.
For a [linked intention](personal-contingencies.md), only a
currently active goal is eligible. A timely result can enable a
later commitment. The role may queue it after the result commits.
A handover applies the same [first contact](recipient-wait.md) and
[standing offer](standing-offers.md) rules as automatic travel.
The player's acknowledgment confirms the instruction.
Later acceptance, refusal or lost contact determines the outcome.

# Invariants

Only the host assigns a player to a role. A routine visit has no
selected goal. A guessed number or a different destination cannot retire
an obligation. No implicit priority change, new arrival or privileged
access to a recipient's terms follows from choosing a goal. Request IDs
belong to one seat and expire with it. A replay uses the recorded
instruction and recomputes its evidence.

# Cost

Each of the two checks evaluates one goal. It needs one ordered goal
lookup, resolution of a topic and the associated checks and origin
requirements. Travel memory can add a scan of the last K journeys.
No search over other goals is required. The request cache
adds one optional goal per order. A free trip skips both evaluations.

# Failure modes

A goal open at submission can be too late at execution. The estimate
can also be wrong about an available route. The host must authorize the
world action before calling either method. A raw scenario frame is
already an authorized simulation input and has no session identifier.

# Alternatives

Keep ordinary movement when the purpose has no effect. Choosing the
highest-ranked commitment from the matching destination would attribute
a motive without the player's instruction.

# Oracle

`cargo test -p osage-scenario --test commitments` compares free and
deliberate visits. Both reach the same place at tick 5. Only one
causes an offer, accepted at 6. Restore both histories at all nine cuts,
using the parent before the fork. Check an on-site return, an absent
recipient, a wrong destination, missing evidence and late orders.

`cargo test -p osage-server --lib scenario::` exercises both request
types under the same ID. It verifies agreement, new conflict before
execution, release, completed retries and the on-site acknowledgment.

# Reuse

Call `ScenarioHost::pursue(action, destination, goal)` for a deliberate
choice. For an authorized simulation, use `Order::pursue(actor, target, goal)`
or `Order::travel(actor, target)`. Existing JSON without `pursue`
retains its free-travel meaning.

[^jason]: Jason distinguishes goals, beliefs and plans.
