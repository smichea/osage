---
type: Algorithm
title: Pairing a private walking sample with a public pose
description: Apply movement acknowledgements immediately and match optional queue feedback in either arrival order.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/shared.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#private-samples-in-the-shared-session
    title: Private samples in the shared session
generated: { by: "OpenAI/Codex", at: "2026-12-15T05:44:25Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A private queue sample can arrive before or after a public pose. Waiting for both would stall movement acknowledgements on private packet loss.

# Idea

Deliver the public pose immediately. Store one candidate on each side under the current controller and reliable regional decision[^replay].

# Method

For a walking-only visit require explicit caller opt-in, a non-observer player, the controller and walking components, and two distinct matching component types for the authority decision and sample. Keep the other visit modes independent of this optional pair.

Open the pair on an accepted home decision. Replace it on every accepted change or entry and discard it on removal or controller loss. Keep the public tick and applied count only for an accepted pose event. Decode the [private sample](walk-private-advisory.md) on the admitted companion. Check actor, session, generation, envelope tick and tail range. Require the same tick and applied count on both sides. Consume each tick once. After a match, suppress a duplicate public notification only if its tick equals the consumed tick and the decoded pose equals the previous pose. A correction at the same tick must still reach prediction. A private datagram received before the companion entry has no admitted entity and cannot match a subsequent pose.

The [predictor](exact-client-prediction.md) checks the original grant and entry object, current epoch, applied count and actual pending range again. The cursor can shift a saturated send. The next send still retries the prefix.

# Invariants

Only the public pose retires commands and reconciles geometry. The sample cannot bind a controller, change the replay base or replace a cursor for the same applied count.

# Cost

Two candidates and a consumed tick per active decision. The listener scans the current SDK events.

# Failure modes

A newer candidate can displace an unmatched one. A missing, malformed or obsolete sample leaves ordinary prefix retries available. The simulated connection establishes no live recipient guarantees.

# Alternatives

The local fixed walker can include a tail in its public pose. Regional walkers have observers who should only receive the public movement.

# Oracle

Run the [shared listener replay](../oracles/walk-private-feedback.md) with the Rust sender log. Compare both arrival orders and check actual encoded intents. The [Chromium trial](../oracles/walk-browser-loopback.md) uses the same test-only decision and sample schemas from `walk-fixture-schemas.js`. Require the ten incomplete walking-only offers in `check-shared.mjs` to fail before subscription. They cover opt-out, observer status, missing components, incompatible message types and a reused ID.

# Reuse

For optional feedback paired with independently useful public state where only the latest observation matters.

[^replay]: [Private samples in the shared session](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#private-samples-in-the-shared-session).
