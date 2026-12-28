---
type: Module
title: Paris vehicle and impact sound in Web Audio
description: Translate near walker onsets to bounded material voices on the remote audio graph.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-audio.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, webassembly, audio, replication]
generated: { by: "OpenAI/Codex", at: "2026-12-19T05:04:37Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Play a moving vehicle and nearby chassis and patrol contacts on shared visits when the listener enables sound.

# Concepts

The [six-tick history](../algorithms/road-impact-snapshots.md) carries solved impacts. One contact identifies the vehicle, walker, chassis tick and substep. The body part also contributes to the synthesis seed. Keep integer identifiers as BigInt.

# Architecture

The shared visit builds one receiver per welcome. It checks each changed detail entity after applying the envelope to the SDK world. The page measures the listener-relative point and optional courtyard transmission. The [browser sound engine](osage-sound-web.md) mixes the contact alongside the remote walking source. Each impact holds its initial path. [Grounded steps](../algorithms/moving-footsteps.md) follow camera and door changes independently.

A visit declaring roadVehicle selects the road role when enabling sound.
The [regional vehicle](paris-physical-visit.md) supplies a solver tick,
speed, lateral power and wet flag. The shared session checks the authored
vehicle key before passing the control to the page. Divide the speed
change by the elapsed solver time, including missed steps. Pose updates
move the path without refreshing the receipt time. The page subtracts
elapsed time from the 100 ms lifetime. The worklet preserves the earlier
deadline when the same tick returns. An explicit leave stops only the car.
On a camera change the next fresh control uses the new listener pose.

An older regional schema without wallPowerW supplies zero [body scrape](../algorithms/wall-scrape.md). Keep the original receipt time on duplicate updates for either friction component.

# Interfaces

roadFootfalls decodes [regional footfalls](../algorithms/replicated-footfalls.md) once per player and tick. The shared visit uses remoteWalker to exclude the local player and passers-by. The [Chromium replay](../oracles/pedestrian-impact.md#regional-footfalls) exercises this check on the second player’s complete feed. The client skips pose inference when this receiver is present.

roadAudio returns an event handler when the welcome includes the impact component and schema. The visit's onRoadImpact callback receives accepted strikes and a reset on disconnect. The remote audio facade accepts the seed name, clock, mixed material, strength, frame offset and listener path.

# Invariants

Check the whole batch before advancing the cursor. A repeated snapshot or re-entry of the same walker cannot replay an accepted tick. Consume snapshots during mute and deliver accepted onsets to [sound captions](paris-sound-cues.md) independently of audio playback. Reset the remote graph on disconnect or suspension. Drop worklet messages more than 100 ms old on the audio clock.

# Knowledge

Anchor the first new tick to the next quantum. Each additional tick in the batch adds 800 frames. Each solver interval adds 100 frames. The renderer adds the propagation delay and pans with its speaker model. The remote graph requests 128/48000 seconds of base latency. The [caption and software output trial](../oracles/pedestrian-impact.md#impact-caption-and-software-output) checks this independently of command timing. Browsers can round the hint or ignore it.

The municipal [Passy selector](../algorithms/passy-motor.md) keeps
one reader per regional vehicle. Solver acceleration and receipt
expiry are independent across the seven followers and the lead.
The convoy bank keeps two motors active with six grounded steps.
The detailed visit continues using the single-car road bank.

# Reuse

The [offline tests](../oracles/pedestrian-impact.md#web-audio) use the built descriptor set, the shipped worklet and the WebAssembly engine.

The visit selects the nearby banks for impacts and remote steps. The
optional courtyard source uses only the fixed bank. Combined with the
local dry bank this reserves [32 voices](../oracles/pedestrian-impact.md#s6-browser-voice-budget)
across the three audio graphs.

# Limits

Eight simultaneous impact voices. Drop a new strike if the bank is full. A fixed steel plate and soft sole pair follows the replay fixture. The listener path is sampled at onset. A late packet cannot recover the original presentation time.

## Continuous car comparison plan, 2026-12-16

Use the [native vehicle](paris-road-native-audio.md#native-vehicle-checks)
as the numerical reference. Its [two-tap path](../algorithms/moving-footsteps.md)
preserves arrival frames while the camera turns. Share the same Rust car
and propagation code in WebAssembly. Reconstructing speed from sparse
browser poses would miss lateral work. Compare the PCM for the same
seed, power, surface and listener path, including a 480-frame delay.
Verify that camera changes cannot extend a stale control. The current
browser has no continuous car and all 32 slots are reserved. On visits
with a road vehicle reserve one of the eight moving slots for the car.
This keeps the reservation local to one graph and preserves all impacts
and local steps. Compare overload counts with the existing four banks,
including after a reset.

The [software trial](../oracles/pedestrian-impact.md#continuous-car-in-web-audio)
compares the native samples with both Node and Chromium. The road role
keeps one fewer simultaneous remote footstep even while the car is out
of range. Vehicle sound uses the listener path at playback time.
Continuous Doppler, late tunnel reflections and a device comparison
remain open.

## Island motor

In the [local crossing](../algorithms/island-traffic.md) the car
occupies the existing road voice only between launch and arrival.
Use seed 4 in this offline graph. Publish controller speed,
acceleration and the chassis position at each 60 Hz step. Idle
steps keep the car alive while the visitor blocks the crossing.
Rain and night rain select the wet tyre surface. The lane has
no solver for slip or wall contact, so both work inputs are zero.

The walking camera updates the listener path while the control
retains its step time and 100 ms expiry. Stop the car on arrival.
The sound switch and page lifecycle own the graph. The local
visit uses a direct path without regional door transmission.
See the [offline and browser checks](../oracles/pedestrian-impact.md#island-motor).
