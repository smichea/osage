---
type: Module
title: Native Paris contact captions
description: Drive step and impact captions and optional playback from replicated poses and contacts.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/native/src/net/contacts.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, accessibility, replication]
generated: { by: "OpenAI/Codex", at: "2026-12-16T19:11:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Show a nearby player step or vehicle contact on the walking HUD even when the visitor has no audio device.

# Concepts

The [snapshot cursor](../algorithms/road-impact-snapshots.md) accepts fresh strikes once per walker. The latest accepted point supplies a caption. The whole accepted batch goes to [native playback](paris-road-native-audio.md) when enabled.

# Architecture

With [regional footfalls](../algorithms/replicated-footfalls.md), advance the per-player tick cursor before range and freshness checks. Admission is silent. Accept the first copy within three region ticks.

For older regions each remote player has a stride accumulator. Use horizontal travel on accepted SDK transforms, before smoothing. Every 0.75 m yields one crossing. Coalesce multiple crossings in a packet and keep the remainder. Estimate pace at the welcome tick rate (30 Hz by default) and clamp speed to 0.2–5 m/s. Place the sound 8 cm above the feet when the player is within 12 m of the eye.

The interactive online client with road-animation installs one listener resource. The SDK replica feeds it before walking. The HUD samples the corrected eye position and heading after walking. Audio submission uses the resulting camera in PostUpdate.

# Interfaces

Observe entity entry, transforms, controller changes and limb changes with network receipt times. Reset on welcome and disconnect. Read caption once per frame with a monotonic timestamp. Only the optional road-audio build with the playback flag opens a sink.

# Invariants

Advance the cursor even for a packet older than 100 ms. Drop expired points at HUD presentation too. Hold one impact caption for 1.8 seconds from first display. An impact preempts steps. Steps can replace each other after 500 ms and expire after 1.1 seconds. An overlapping snapshot cannot renew it. Reset drops pending and displayed text.

Only walkers with another nonempty controller identity can step. Exclude passers-by. Entry, ownership changes, displacements over 3 m and gaps over ten ticks establish silent baselines. Leave drops the stride. Consume crossings outside the radius without replaying them later.

# Knowledge

Use the [browser sectors](paris-sound-cues.md) and geometric distance from the corrected eye. A turn after the strike leaves the original bearing unchanged.

# Reuse

The [contact tests](../oracles/pedestrian-impact.md#native-captions) use SDK messages and exercise the muted path without a window or device.

# Limits

The caption describes the last accepted impact in a frame. It gives no direction within half a metre horizontally. Only the last eligible step in a frame can reach the HUD. Smaller corrections within the travel limits can contribute to the stride.
