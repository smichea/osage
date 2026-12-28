---
type: Algorithm
title: Passy motor selection
description: Route two continuous motors from eight regional vehicles with bounded switching loss.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-footsteps.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, audio, traffic]
sources:
  - id: path
    resource: https://github.com/smichea/osage/blob/main/crates/osage-sound/src/contacts.rs
    title: SpeakerPath distance and transmission
generated: { by: "OpenAI/Codex", at: "2026-12-19T05:13:02Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The lead parks over 50 m from the first crossing. Seven regional
followers can be closer. The [road bank](../modules/paris-road-web-audio.md)
has one continuous motor slot. The municipal convoy trades a
second footstep for a second motor so the two nearest passing
cars can keep sounding as they exchange rank.

# Idea

Rank equal sources by middle-band transmission and distance as in
[sound ways](sound-ways.md). Keep a nearly tied incumbent to avoid
restarting the synthesizer on small changes in position.

# Method

Keep separate solver histories by entity. On a vehicle, listener or
door update, coalesce synchronous changes into one microtask. For each
fresh pose in regional interest, compute the listener-relative path[^path].
Divide its middle-band energy by squared distance floored at one square
metre. Double the score of each incumbent for selection only.
Rank by this priority with incumbents first at equality and new
arrivals in slot order. Keep the top two. Assign each surviving
identity its previous worklet lane before filling vacancies.
A rank reversal leaves both synthesizers and delay lines running.
Send each complete three-band path and motor control to its lane.

# Invariants

Ignore mismatched identities, future receipts, ages of 100 ms or more,
invalid positions and paths beyond 686 m. A pose update cannot renew
a motor receipt. Removal frees its history. The worklet can expire a
voice independently of new packets.

# Cost

Up to eight path queries per selection. Six moving footstep slots
remain available with traffic enabled. The second motor adds
192,512 bytes of mono history after removing one step history.

# Failure modes

On replacement the [outgoing delay line](motor-handoff.md)
can cover the new arrival only while the old lease lasts. Engine power, masking and perceptual
loudness are absent from this ranking. Without passage data a direct
path can pass through buildings.

# Alternatives

Following the lead ignores nearer cars. Taking the instantaneous
maximum can alternate every update. Mixing all eight would consume
the moving bank.

# Oracle

On 60 alternating distances of 5 and 5.15 m, check-city-footsteps.mjs
measures zero switches against 59 and a peak proxy loss of 0.257 dB.
The half-energy rule bounds that loss at 3.011 dB. The same
switch counts apply at the two-voice boundary with a third car.
In check-road-audio.mjs two sources pass on opposite sides over
41 updates. The single-winner control has 672 silent frames at
the switch. The two-lane result matches the float32 sum of two
independent single-car renders for all 41,984 stereo frames. Check the
[regional convoy](../oracles/paris-city-passy.md) for stereo output.

# Reuse

Use with an equal-power source model and one or two available lanes.

[^path]: The [SpeakerPath implementation](https://github.com/smichea/osage/blob/main/crates/osage-sound/src/contacts.rs) supplies the distance and transmission model.
