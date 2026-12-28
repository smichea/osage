---
type: Module
title: Paris road impact sound
description: Capture one replayable onset per vehicle and pedestrian contact episode.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/sound.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, traffic, contact]
generated: { by: "OpenAI/Codex", at: "2026-12-16T12:48:59Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Turn a measured contact between the suspended chassis and the articulated actor into a timed source for a listener or a replay.

# Concepts

An episode spans all limbs of the actor touching the same car. It can include multiple simultaneous contacts and brief gaps. The first loaded substep supplies a single cue.

# Architecture

The [road impact scene](paris-road-impact.md) saves the incoming velocities before each solve and reads the native anchors afterwards. Episodes tracks support across public ticks. The source uses the existing modal impact voice from [osage-sound-voices](osage-sound-voices.md).

# Interfaces

Read RoadImpact::impact_cue once after each 60 Hz step. Add stable vehicle and actor IDs in ImpactRecord. Store or transmit the record with the scene's material references. Call strike with the chassis and actor materials and render the returned RoadStrike from the beginning of that tick. Supply consecutive mono blocks at 48 kHz. The point_m field locates the emitter in world metres.

The [nearby replica](../algorithms/road-impact-snapshots.md) decodes StrikeEvent with the same seed inputs, world point and work proxy. The caller supplies the same materials as for a local strike.

# Invariants

Reading a cue does not consume it. The next tick clears it. One voice takes one strike even when the onset falls exactly at an output block boundary.

# Knowledge

[Grouping impact contacts](../algorithms/road-impact-onset.md) explains the episode boundary and the relationship between motion and amplitude.

# Reuse

Both explicit drops and automatic patrol activation use the same scene. A replay needs the same material pair and stable IDs.

# Limits

The source represents pressure at one metre. The host owns propagation, listener movement, voice limits and playback. The record contains onset data only. It cannot reconstruct the full later force history.
