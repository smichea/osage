---
type: Algorithm
title: Continuous municipal walker input
description: Pace numbered WebSocket steps independently of municipal camera refreshes.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-steps.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, movement]
sources:
  - id: authority
    title: Paris fixed-step authority
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk_steps.rs
  - id: check
    title: Deterministic clock and grant check
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-steps.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-19T04:11:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A held key should keep the [live camera](../modules/paris-city-live.md)
moving between renders. A late render must not produce an unbounded
burst of delayed walking after key release.

# Idea

Use the regional authority's overlapping numbered prefixes[^authority]
with a smaller continuous input window than the explicit button.

# Method

Shift-click requests the running variant of the same 24-input
forward batch. At 60 Hz this covers up to 1.6 m at 4 m/s.
Use ordinary clicks for the last few metres of a guided leg.

Record elapsed time from the transition to a nonzero direction.
On a timer, consume whole 60 Hz intervals. Extend the pending
prefix up to six steps. Discard excess whole intervals while
retaining fractional time. Send from the first unapplied sequence.
Retain each numbered direction, bearing and pace until acknowledged.

# Invariants

Ignore regressing acknowledgments within a grant. Clear the held
keys and pending prefix on grant change. A blur, key release,
hidden document or graphics loss stops new movement but preserves
outstanding commands. A separate button can offer 24 steps only
when idle.

# Cost

At most six continuous commands per offer and up to 100 ms of
outstanding simulation. The nominal remaining stride length on
flat ground is at most 14 cm walking or 40 cm running. This does
not bound input event delivery time, visual delay or network delay.

# Failure modes

A saturated window discards movement time. The WebSocket transport
is ordered. The sender does not recover dropped datagrams or
predict the result of a command.

# Alternatives

The detailed player predicts locally and maintains up to 48
inputs. The D-693 button alone needs repeated activation.

# Oracle

Run `node visit/route/check-city-steps.mjs` from worlds/ville-paris
to check elapsed time, overlap, diagonal running and grant resets[^check].
The browser check measures displacement from the last received
position at each stop until all numbered steps have been applied.

# Reuse

Only use this sender with an ordered session and the Paris
fixed-step player component. Do not mix independent producers
for one grant.

[^authority]: The first accepted value for a step is retained.
[^check]: Synthetic clock stalls deliberately exceed the input window.
