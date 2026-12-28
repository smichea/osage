---
type: Algorithm
title: Yielding a stationary draw for a door action
description: Give a pending action label one paint opportunity without changing the walking deadlines or predicting the door pose.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/door-motion.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, browser, timing]
sources:
  - id: presentation
    title: Optimize Interaction to Next Paint
    resource: https://web.dev/articles/optimize-inp
generated: { by: "OpenAI/Codex", at: "2026-12-16T20:17:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A scene draw can delay presentation of a changed button label even
when the request has already reached its owner.[^presentation]

# Idea

At a stationary threshold give the browser a single animation callback
without submitting another copy of the scene.

# Method

Send the action first. On a trusted click with a pending request and
no held keys, remember the replicated revision and view angles.
Consume that request on the next animation callback. Only yield the
draw if the revision and angles match and the user is still at the
threshold, with no keys held, in a visible walking view. The callback
still checks the walking deadlines and schedules its successor.

# Invariants

A changed door revision takes precedence. The renderer never infers
the panel angle from a button press. Clear the request on context loss.
A missed opportunity cannot delay a later frame.

# Cost

One short record per eligible click. A yield also defers other visible
changes in the scene by one animation callback.

# Failure modes

The compositor may have outstanding work. The button can already have
its next label before any text is presented. A stationary camera does
not imply that other actors have stopped.

# Alternatives

[Measuring page activity](walk-frame-gaps.md) can identify other
opportunities to present the scene. Continuous idle throttling also
affects intervals with no interaction.

# Oracle

The [two-tab comparison](../oracles/door-recovery.md#rendering-the-pending-action)
pairs accepted revisions with button paints and panel submissions.
The motion tests check consumption, interruption and context reset.

# Reuse

Keep the request local to the view. Sample input and scene revision
again at the callback.

[^presentation]: [Interaction presentation delay](https://web.dev/articles/optimize-inp).
