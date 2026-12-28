---
type: Algorithm
title: Grouping impact contacts
description: Combine simultaneous limb contacts and suppress repeated onsets during support.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/sound.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, sound, physics, contact]
sources:
  - id: q12
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery
    title: Articulated contact, ragdoll and recovery
generated: { by: "OpenAI/Codex", at: "2026-12-16T12:48:59Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A single landing can produce many loaded points, followed by alternating loaded and unloaded support. The observer needs one cue for the episode [^q12].

# Idea

Use active solver contacts to keep the episode open. Require positive impulse to start its voice.

# Method

Before integration, save each body's orientation, local mass centre, linear velocity and angular velocity. For each solved anchor, rotate its offset from that centre into world space. Add angular velocity crossed with the offset to the incoming linear velocity. Project the chassis velocity minus the limb velocity onto the chassis outward normal and clamp at zero.

At the first positive reaction sum the normal impulses and tangential impulse magnitudes across the actor. Place the source at the normal-impulse weighted mean of the chassis anchors. Retain the strongest witness for feature and part attribution. Sum half the product of normal impulse and closing speed at each point to estimate work W in joules. Use the [city contact](city-contact-sound.md) strength √(W / (W + 25 J)).

Keep the episode open during zero-impulse support. Rearm only after eight consecutive 480 Hz intervals without a solver contact between the hull and any limb. This one-tick gap is a debounce choice for the regional pilot. At 48 kHz the end of substep k is sample 100k relative to the start of the public tick.

# Invariants

Two onsets cannot occur in the same eight-substep tick. Changing which limb supports the actor does not rearm the cue. A predicted collision alone is silent.

# Cost

One velocity snapshot per body and a linear scan of the current contacts. The episode state has constant size.

# Failure modes

A rebound with a shorter clear interval merges into the first episode. Work is an onset proxy, not a measure of radiated sound energy. Earlier internal CCD contacts may be unavailable to the substep observer.

# Alternatives

Using every positive impulse as an onset repeats the source throughout sustained contact. Using one cue per limb duplicates simultaneous impacts.

# Oracle

The [impact trials](../oracles/pedestrian-impact.md#impact-sound) compare the event clock with solver support and exercise split-block playback.

# Reuse

[Paris road impact sound](../modules/paris-impact-sound.md) exposes the record and source.

[^q12]: [Articulated contact, ragdoll and recovery](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q12--articulated-contact-ragdoll-and-recovery).
