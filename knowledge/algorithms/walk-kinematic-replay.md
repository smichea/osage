---
type: Algorithm
title: Updating one kinematic walker during prediction replay
description: Commit a swept capsule position and refresh scene queries between buffered inputs.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walker.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, collision, prediction]
sources:
  - id: stages
    title: Collision stages on moving replay steps
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
generated: { by: "OpenAI/Codex", at: "2026-12-16T07:27:33Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During reconciliation, a walker can repeat dozens of collision
sweeps before the next image. Advancing the entire physics world
after each sweep accounts for part of that cost.[^stages]

# Idea

In a scene with one position-controlled kinematic body and
standalone colliders, apply the selected position directly. Keep
the collision geometry current for the next sweep.

# Method

Reset the walker to the acknowledged position. Replay each pending
command against its original panel pose. Run the existing character
controller and any slope retries. Set the next kinematic translation
and copy it to the body, propagate the change to attached colliders
and refresh scene queries. Count this update on the current replay
batch. Retain the grounded check, fall speed, support ray and
[door contact](hinged-door-contact.md). A clipped move can still
reset the walker. A reused fixed point skips the update.

The optional [opening path](walk-catchup-view.md) also uses this
operation on an independent static walker. Reset the batch for
each frozen path. Only an open panel can select direct placement
on this walker. Keep the primary predictor and camera independent.

# Invariants

During reconciliation the opt-in page walker uses this path for
closed history. The predictor creates a batch for more than one
pending input when closed-door reuse is enabled. Ordinary predictor motion and
single remaining predictor inputs use the normal world step.
Worlds with additional bodies always retain that step.

# Cost

Each eligible movement performs one translation and a collider and
scene query refresh. The sweep and support queries still run.
Measure wall time separately from the original browser trace.

# Failure modes

Direct placement does not integrate other bodies or reproduce
solver events. A scene relying on those effects needs a full step.
Stale scene queries can hide a moved obstacle or an updated support.
Matching positions alone does not establish matching contact state.

# Alternatives

Advance the world after every command. Reuse an existing fixed
point only for the same closed-panel sweep in a synchronous batch.

# Oracle

Use the [walking replay](../oracles/walk-starts.md) on synthetic
terrain and recorded acknowledgements. Compare positions, contact
metadata, correction offsets and ordinary movement after replay.
Check the [browser trace](../oracles/walk-notice-draws.md) for
actual commits and reuse counts.

# Reuse

Limit this experiment to a single kinematic walker whose controller
determines displacement and whose other colliders are placed explicitly.

[^stages]: [Moving replay steps](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#collision-stages-on-moving-replay-steps).
