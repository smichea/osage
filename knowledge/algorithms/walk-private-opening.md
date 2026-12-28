---
type: Algorithm
title: Publishing a private walking prefix in spatial Paris
description: Route an absolute admission update through a separate entity restricted to the current walking session.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/fixed_walk.rs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, browser, replication, timing]
sources:
  - id: trial
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Live private openings in spatial Paris
generated: { by: "OpenAI/Codex", at: "2026-12-14T12:09:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A public walker is visible to nearby players. They do not need the controlling session's input history. Ordinary pose delivery can also lag behind a recovered input queue[^trial].

# Idea

Attach a reliable component to a separate entity with a one-session [spatial audience](spatial-membership.md). Carry the public actor ID inside the value. Keep acknowledgement and presentation separate.

# Method

Record the system clock and inclusive input range when a valid packet extends an empty FIFO. Keep the first extension even if another packet arrives during the same update. After the panel pin, require an open physical leaf, an open replicated revision, a positive owner epoch and the same actor and controller. Publish the absolute value before either movement substep. Clear the component on closure. Retire the companion when the actor disappears or changes owner. Give the replacement a fresh empty admission.

# Invariants

The feature requires scoped replication and a local fixed walk. The actor remains public. Only the companion audience receives its state. The [independent stream](independent-component-stream.md) orders changes against the companion admission. The [presentation gate](walk-opening-notice.md) separately checks the actor and frozen window.

# Cost

One extra entity per controlled walker, one pass over companions and walkers per update and one record per qualifying refill. The region test's private update took 40 framed bytes with the fixture ordinals.

# Failure modes

A subscriber cannot override audience membership. An unscoped world would broadcast the change. Ignore snapshots as notifications. A delayed notice can outlive its frozen window. An early observed panel alone says nothing about the admitted sequence.

# Alternatives

Attach evidence to an ordinary state or wait for the next accepted pose.

# Oracle

Run the [publisher and browser checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-private-openings-in-spatial-paris). Match the SDK observations with the region's FIFO trace. Exercise a nearby player, observer, owner replacement and retransmission in the Rust harness.

# Reuse

Keep the spatial filter active through every enclosing world wrapper. Use a fresh companion on any grant change. A new component family requires its own schema and authority checks.

[^trial]: [Live private openings](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-private-openings-in-spatial-paris).
