---
type: Module
title: Stereo contact bank
description: Render bounded material impacts on independent paths in native and WebAssembly clients.
resource: https://github.com/smichea/osage/blob/main/crates/osage-sound/src/contacts.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [sound, contact, spatial-audio]
generated: { by: "OpenAI/Codex", at: "2026-12-16T19:11:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Render independent material strikes in the same stereo frame on a native output stream and a browser worklet.

# Concepts

SpeakerPath measures a source in listener coordinates, with positive X to the right and negative Z forward. Each contact owns its delay, pan, attenuation, three-band transmission and a seeded impact or footstep voice.

# Architecture

The producer selects the material pair and builds the contact. The consumer waits the requested offset plus propagation time, renders through the transmission filter and adds to the output. Fixed contacts last one second and fade over their final 480 frames. The [moving listener bank](../algorithms/moving-footsteps.md) renders a numbered step into its own one-second history and reads the samples at the changing propagation delay.

# Interfaces

MovingStep::numbered keeps the handle used for listener updates separate from the step number used for left and right variation in [regional footfalls](../algorithms/replicated-footfalls.md).

Construct a SpeakerPath from three energy fractions and a relative point in metres. Call Contact::new with the seed, mixed material parameters, normalized strength, offset in frames and path. Contact::step starts a numbered heel on the supplied surface. The shared numbered_step function selects the same gait and foot in the browser. Bank and StepBank are separate specializations of Voices. Each accepts up to eight sounding or waiting voices. Bank::mix adds them to 128 stereo frames at 48 kHz.

# Invariants

A full bank refuses the next strike. Later listener updates cannot move the source. Clearing the bank discards both active and waiting voices.

# Knowledge

Use the [sound engine](osage-sound.md) speaker model for direction and the same speed of sound for arrival. The distance law caps amplitude at the one-metre value.

# Reuse

[Native Paris](paris-road-native-audio.md) and [Web Audio](paris-road-web-audio.md) supply the same material parameters and seed for each strike.

# Limits

Bank and StepBank keep fixed paths. MovingSteps accepts up to eight MovingStep values and takes later updates by ID. Route changes arrive at block boundaries. The caller owns occlusion, session boundaries and the relationship between presentation time and the first block.
