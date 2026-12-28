---
type: Algorithm
title: Receiving impact sounds over volatile snapshots
description: Repeat recent impacts for nearby listeners and play each episode once.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/animation/replica.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, sound, physics, contact]
sources:
  - id: q12
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery
    title: Articulated contact, ragdoll and recovery
generated: { by: "OpenAI/Codex", at: "2026-12-16T14:02:38Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A 30 Hz region can publish after two solver steps. A single per-step sound slot loses a first-step onset. A client may also sample state less frequently than the region publishes [^q12].

# Idea

Attach a short history to the nearby skeleton. Keep one position in the solver timeline for each walker across frames and changes of detail entity.

# Method

The [driver](../modules/paris-physical-visit.md) binds the replicated car ID when the sweep transfers ownership. Append each [episode](road-impact-onset.md) to the walker's history and remove entries older than five ticks. Publish this list in Limbs. The walker ID comes from the same message.

StrikeCursor checks the walker, ordered ticks, age, body index, substep and finite position and work before advancing. Return only events later than the previous snapshot time. Take the maximum snapshot time even on out-of-order delivery. Reset cursors on a new visit.

# Invariants

A full tick of separation is necessary to rearm the contact detector. One car owns the walker. At most one episode can start per walker per tick. The visit, vehicle, walker, tick and substep identify a strike. A malformed batch leaves the cursor unchanged.

# Cost

At most six onsets per detailed pose, one integer time per walker on the receiver. Distant root traffic is unchanged.

# Failure modes

A gap longer than the retained history can lose an event. Entering detail range can expose the preceding 100 ms. A receiver must avoid playing stale poses after a long application stall.

# Alternatives

Reliable independent events would require their own audience and lifetime rules.

# Oracle

The [driver trials](../oracles/pedestrian-impact.md#visit-driver) compare reconstructed mono samples to the full contact record.

# Reuse

Call StrikeCursor::read on each nearby Limbs message. StrikeEvent::strike uses the same material pair and substep delay as ImpactRecord::strike.

[^q12]: [Articulated contact, ragdoll and recovery](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery).
