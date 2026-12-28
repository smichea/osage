<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Missions at a place and time

Research proposal, 2026-12-20. No scenario format or protocol is adopted
by this study. Its purpose is to identify shared engine work that a
second world can use without adopting the first world's rules.

Start with the [authoring modules and their contracts](14-experience-compiler.md).
This companion note explains how their products interact at runtime.
The [implementation guide](15-authoring-prototype.md) covers the
current single-authority prototype and the limits of its controls.

## What should remain the same when a player changes one decision?

A mission starts with a dated environment, an initial population,
world rules and an objective. To repeat it, preserve the observations
and decisions that led to the point of interest. To explore an
alternative, change one cause and compute the consequences again.
The first useful comparison is the earliest divergent observation or
action, even if both players ultimately succeed.

Read the three investigations together.

| Question | Deliverable | Consumer |
| --- | --- | --- |
| [What could exist there?](../research/16-place-time.md) | Dated geometry, traversability, conditions and evidence gaps | Simulation and perception |
| [Who knows what?](../research/17-human-decisions.md) | Private beliefs, motives, communication and proposed actions | World arbitration |
| [What counts as success, and what can change?](../research/18-mission-replay.md) | Objective, deadlines, checkpoints, inputs and interventions | World rules and repeatable comparisons |

Use the [ODD protocol](https://www.jasss.org/23/2/7.html) as a review
checklist for model purpose, entities, update order, initialization and
observations. Use the [W3C provenance model](https://www.w3.org/TR/prov-dm/)
to distinguish a source, a reconstruction derived from it and the
activity that produced the reconstruction. Neither supplies a game
runtime. A model can be replayed perfectly while its historical assumptions
or account of human behaviour are wrong.

## Shared engine boundary

The existing [world module API](../crates/osage-world-module-api/src/lib.rs)
has a region tick, receive/world/replicate phases, stable replicated IDs
and authenticated session actions. The proposed changes fit inside
that boundary. Keep the date represented by the simulation separate
from the machine's wall clock and from the date of the archive revision.
A reconstruction of 1900 can use a survey digitised in 2026. A person
in 1900 must not thereby know what happened in 1901.

| Proposed shared mechanism | Choice left to each world |
| --- | --- |
| Resolve dated facts by place, valid interval, source revision and evidence status | Which evidence and reconstructions are admissible |
| Execute ordered integer ticks, publish observations, schedule decisions and arbitrate competing requests | What can be perceived, whom to trust, goals and admissible actions |
| Snapshot public and private state, restore pending work and record external replies | What constitutes a mission, a deadline, an intervention or a win |
| Adapt rendering, texture and local pose costs to the device | Art direction and acceptable visual simplifications |

Give each scenario revision a stable reference. At minimum it pins the
coordinate frame, spatial scope, time origin, time zone rules, ticks
per second, evidence cutoff, content revisions, world module version,
population initialization, decision policies, random streams and
objective revision. A checkpoint also needs the ordered event cursor,
pending messages, timers, actor memories, ongoing actions and unresolved
requests. A list of transforms cannot restore those causes.

The current replication stream serves viewers. Hidden knowledge,
future outcomes and unobserved evidence must stay outside the normal
client payload. Simulated people submit internal proposals. They must
never impersonate an authenticated user, agent or device.

## One authoritative step

1. Admit ordered external inputs, facts effective now and messages due
   for delivery. Resolve the world state used for this observation step.
2. Derive each person's observations from that same state. Include when
   the event occurred, when it became known and how it reached them.
3. Update private beliefs. Compute intentions from those beliefs and
   goals. Use stable IDs and work limits independent of frame time.
4. Let the world arbitrate conflicting actions. Commit movement,
   interactions and objective updates. Queue the consequences for the
   next observation phase. Record the reasons for rejected proposals.
5. Save the authoritative result and publish each viewer's permitted
   subset. A low-tier client may reuse a visual pose. It may not postpone
   a communication, a collision or a deadline.

For exact reproduction, keep external results as data associated with
their original request and input revision. This applies to model calls
and live feeds. For a variation, reuse a result only when its causal
inputs still match. Otherwise obtain a newly recorded result or mark
that branch unresolved. [Temporal's replay guidance](https://docs.temporal.io/workflow-definition)
is a useful precedent for isolating external calls from deterministic
execution. Replaying a mission never reissues a physical command or
sends a real message.
