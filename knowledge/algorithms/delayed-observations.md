---
type: Algorithm
title: Decisions on delayed observations
description: Test a strategy under a fixed feedback delay and bracket a mission's tolerance.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/strategy.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, replay]
sources:
  - id: queue
    title: Gymnasium DelayObservation
    resource: https://github.com/Farama-Foundation/Gymnasium/blob/v1.2.3/gymnasium/wrappers/stateful_observation.py
  - id: shield
    title: Safety Shielding under Delayed Observation
    resource: https://arxiv.org/abs/2307.02164
generated: { by: "OpenAI/Codex", at: "2026-12-20T13:57:26Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A role can receive a fact before its controller can use it. A mission
can work when a player reacts on the next step and become impossible
when the same feedback has to wait. Altering the original dispatch
would also alter the private world state.

# Idea

Delay complete [participant feedback](participant-strategy.md)
records[^queue]. Require a single strategy for every build. With
perfect recall and the same actions, a shorter delay can emulate
a longer one by ignoring newer information[^shield]. This orders
feasibility by delay.

# Method

One observation from commit t is available just after commit t + d.
The earliest order that uses it is at t + d + 1. Return no record
during the first d steps. An acknowledgement, including a refusal,
is delayed along with the rest of the feedback.

During [search](common-strategy.md) keep one vector per model.
At each accepted transition truncate this model's vector to the
depth of the parent. Read the due entry and append the current
observation if it could arrive before the horizon. Each world
occurs in exactly one child of a given action. Earlier entries
survive when exploring a sibling. Delay zero uses the current
observation directly. Replay verifies the same plan with a FIFO.

For a maximum over 0 through C, try zero and use the initial
[witness margin](strategy-margin.md) to choose further probes.
Verify the proposed boundary through the authority. If a replacement
plan still works at a longer delay, try C and bisect the remaining
interval. Stop when the cap works, zero fails, a witness is immediately
followed by a contradiction or a probe is unresolved.

# Invariants

No queue changes an authority input, clock or private deadline.
The goal test uses the real commit, immediately. Only observations
can distinguish two paths. A probe that exhausts the remaining
budget records unknown and establishes no bound. The complete search
uses one total transition allowance. Replaying a witness is a separate
check. A witness at a delay applies to all shorter delays by emulation.
It must be fed the observation schedule for which it was built.

# Cost

For W models and horizon H, the extra vectors store at most
W × max(0, H − d) observations. The zero-delay case stores none.
Each due observation is cloned once. The normal policy retains its
own output. FIFO replay buffers only the pending records, capped by
H even for extreme delays. For cap C the number of probes is
O(1 + log(C + 1)). Each probe can itself be exponentially expensive.

# Failure modes

A larger delay could help in a different model where observation
changes the world, memories expire at the controller, messages are
dropped or actions use a different clock. The inference does not
cover those settings. No simulated limit is a measured network,
human or rendering latency.

# Alternatives

[The comparison](https://github.com/smichea/osage/blob/main/research/18-mission-replay.md#how-late-can-a-participant-learn-the-answer)
includes explicit delay queues and delay-resilient safety games.
An exhaustive trial of every integer delay supplies a direct control.

# Oracle

Run `cargo test --offline -p osage-run strategy`. With a required
wait between two binary choices, all 32,768 three-world experiments
agree with the eight complete policy tables at each of three delays.
16,872 admit a strategy at zero and one. At two, only the 13,560
with a common fixed sequence still work. Every witness replays with
an independent queue in all three worlds.

Run `cargo test --offline -p osage-scenario --test strategy -- --nocapture`.
The two desks give the same maximum of eight ticks as all 130 trials.
One fewer attempt than required leaves an open bound. Separate cases
cover no solution, success through the cap, a zero margin, and an
alternative strategy that can gain eight ticks by waiting.

Run `cargo test --offline -p osage-server --lib scenario::tests::strategy`.
Across four region and scenario clock ratios, 32 histories with fixed
orders, two message timings and four delays match fresh direct runs.
Eight further trials use the actual feedback stream at the eight-tick
limit to choose the desk. Both arrival times and all commits match.

# Reuse

Use `osage_run::strategy::delayed` for one model family.
Use `Study::tolerance` for an authoring budget and explicit cap.
Read both bounds and `complete()`. Pass the witness delay back to
`Study::replay` as `Information::Delayed(d)`.

[^queue]: Gymnasium 1.2.3 observation wrappers.
[^shield]: Cano Córdoba and coauthors, strategies with delayed observation.
