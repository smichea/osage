---
type: Algorithm
title: Tyre scrub from lateral work
description: Drive a single continuous tyre sound from lateral power at four loaded wheel contacts.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle.rs
licence: MIT OR Apache-2.0
status: draft
tags: [physics, audio, paris, road]
sources:
  - id: foley
    title: FoleyAutomatic, van den Doel, Kry and Pai (2001)
    resource: https://doi.org/10.1145/383259.383322
  - id: kart
    title: Osage kart sound
    resource: https://github.com/smichea/osage/blob/main/worlds/kart/components/sound/src/lib.rs
generated: { by: "OpenAI/Codex", at: "2026-12-16T20:31:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two cars at the same speed can have different tyre slip. Rolling gain
by itself leaves a sideways slide indistinguishable from normal motion.

# Idea

Use the power dissipated at each contact as the excitation[^foley].
Shape a separate noise stream with a narrow band as in the kart[^kart].
Mix it inside the existing [car voice](../modules/osage-sound-voices.md).

# Method

Use the tangent across the steered wheel, normalised in the road plane.
Project the applied tyre force after the friction circle clamp and the
current point velocity onto that tangent. Take the positive part of
their negated product in watts. Sum over the loaded wheels. The force
solver predicts a velocity including gravity. The acoustic calculation
uses the actual velocity to leave static support silent.

The [Paris step renderer](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle/impact/sound.rs)
updates one persistent source per completed tick. At 48 kHz one 60 Hz
step produces 800 mono samples. The amplitude target is the square root
of the ratio to 40 kW, capped at one. Ease toward it per sample with
a 15 ms time constant. Use a seeded 1.2 kHz band with Q 14 before the
existing limiter. After release below 0.00001 reset the filter and stop
generating noise. The band and reference power are pilot choices.

# Invariants

A missing or unloaded wheel contributes zero. Negative or nonfinite
input requests silence. The base engine and tyre noise keep their
random streams when scrub starts or ends. Rolling gain still comes
from the surface. Its friction limits the applied scrub power.

# Cost

Two scalar projections per loaded contact. One resonant band per
active vehicle and one extra noise generator, with no voice slot
per wheel.

# Failure modes

There is no wheel spin state for longitudinal lock or slip. A fixed
band cannot represent individual tread resonances. The limiter can
compress high-power slides. Callers must feed all steps in order.

# Alternatives

A speed and slip control can drive the [kart](../modules/kart-sound.md)
when applied forces are unavailable. A discrete impact cannot describe
how excitation falls as a tyre regains grip.

# Oracle

The [steering trial](../oracles/paris-tunnel-drive.md#lateral-tyre-scrub-comparison-plan-2026-12-16)
compares the same poses with and without lateral excitation.

# Reuse

Pass dissipated lateral watts to Car::set_lateral_power_w before
rendering each interval. Submit zero to release the sound.

[^foley]: [FoleyAutomatic](https://doi.org/10.1145/383259.383322).
[^kart]: [Kart synthesizer](https://github.com/smichea/osage/blob/main/worlds/kart/components/sound/src/lib.rs).
