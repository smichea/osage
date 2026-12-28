---
type: Algorithm
title: Predicting pending steps from an observed opening
description: Compare four speculative walking steps with the remaining input window during drain.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/replay-walk-frames.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing, browser]
sources:
  - id: frames
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Predicting pending steps from opening
generated: { by: "OpenAI/Codex", at: "2026-12-16T09:15:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During recovery the page can observe an open door while the last accepted pose still reports zero pending commands admitted. The region may already be walking or may remain stationary[^frames].

# Idea

Compare two offline predictions starting at observation. Four nominal steps fit inside 10 cm of a stationary anchor. The full pending window exposes the cost of assuming continued service.

# Method

Require the [admitted view](walk-drain-view.md) to accept the opening with an empty prefix. Reset its scratch capsule to the received foot after saving the confirmed path. Replay each pending command once against the open panel, recording intermediate feet. Index this separate path by whole 60 Hz intervals since observation on the browser clock. Clamp to the available commands and the chosen limit.

Each arm has its own [bounded capsule](walk-catchup-view.md). When a fresh pose invalidates the opening path, follow the timed admitted target from the preceding drawn foot. Continue under the same travel bound through return to ordinary walking.

For the [notification comparison](walk-notification-budget.md), branch from the four-step control just before each eligible draw. Give each branch only the first FIFO extension covering the restart command. Either keep counting 60 Hz intervals since observation, capped by that prefix, or aim directly for its endpoint. Apply the same travel limit in both cases. Retain the full trajectory through fresh pose receipt and return.

On each fresh draw compare the timed sequence with a carried goal. Hold the original notification tail or extend it to the latest confirmed admission. Paced travel caps the goal by the original applied number plus whole periods since observation. Direct travel uses the whole tail. Select the greater sequence, then subtract the latest applied number to index the newly reconciled path. Reject a fresh path whose admission falls short of the original notification.

For the [separate presentation replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#separate-preview-before-the-first-projection), check the preview index at panel observation against the last accepted closed pose. Exclude intervening accepted poses and draws using a notice. Start a fresh camera at the previous linked foot and sweep at observation. Verify the resulting foot against the original first projection. Then sweep toward the same target at the original projection timestamp. Grant each sweep its own four-step allowance only in this offline comparison.

For the [first extension replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-extension-at-evidence-receipt), start at the last preview foot. Use only the first arrived source and its own clock to select the target. Run a collision sweep at receipt and deduct its consumed whole steps, rounded up, from the following draw. Keep the recorded following target. Compare the resulting foot to the observed one and reject excess combined travel.

# Invariants

A missing admission hint cannot enable prediction. The local path neither advances admission nor modifies the sender, retained panel history or authoritative pose. The two arms use identical observation times and commands.

# Cost

At most 48 extra moves at observation and 49 stored feet. Each arm adds one collision world and bounded movement per draw.

# Failure modes

A long stall can leave a predicted foot ahead indefinitely. A fresh target behind that foot can cause a backward correction. The path limit bounds nominal speculative travel from the anchor. A preceding ordinary foot may already be displaced from it.

# Alternatives

Hold the received anchor until new admission arrives, or wait for the first accepted open pose before projecting.

# Oracle

The [frame replay](../oracles/walk-starts.md) preserves sender decisions. The [display audit](../oracles/walk-display-timeline.md) reconstructs the target index, measures stationary lead and checks signed correction and recorded error separately.

# Reuse

These controls assume a straight level approach with known movement direction, a single observed reopening and a draining controller. They do not model changes to packet delivery or drawing cost.

[^frames]: [Predicting pending steps from opening](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#predicting-pending-steps-from-opening).

If the accepted pose precedes a [late fill](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#filling-the-closed-window-after-an-accepted-pose),
keep the pose and its original ordinal. Derive the pending count from
the subsequent closed-panel commands. Check continuity, ownership,
unchanged applied sequence and the transition to draining at 48.
Replay the closed prefix before rebuilding the open path.
