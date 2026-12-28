---
type: Algorithm
title: Independent paths for overlapping footsteps
description: Keep each emitted heel and sole at the ground contact as the listener moves.
resource: https://github.com/smichea/osage/blob/main/crates/osage-sound/src/contacts/moving.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [sound, footsteps, spatial-audio]
sources:
  - id: faust
    title: Faust delays library, fdelay and sdelay
    resource: https://faustlibraries.grame.fr/libs/delays/
  - id: iir
    title: JUCE DSP IIR Filter, snapToZero
    resource: https://docs.juce.com/master/classjuce_1_1dsp_1_1IIR_1_1Filter.html
  - id: web
    title: Osage remote walking source
    resource: https://github.com/smichea/osage/blob/main/crates/osage-sound-web/src/remote.rs
generated: { by: "OpenAI/Codex", at: "2026-12-19T05:13:02Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fixed native path leaves the sole on the wrong side after a head turn.
The original web source can move but its one history and filter move all
overlapping heels together. A heel stays where the walker struck the ground.

# Idea

Review on 2026-12-16. Faust documents fractional delay interpolation and
smooth changes between integer delays.[^faust] A continuously moving fractional
read position models pitch shifts but changes the existing attack samples.
Use the Osage web two-tap crossfade as the numerical baseline for a single
moving step.[^web] Improve source isolation while preserving its 128-frame
transition and the static arrival clock. Retain the single-source renderer
for the stationary courtyard demonstration.

# Method

Store a dry history per numbered contact. Read old and new propagation
delays at the same output frame. Ramp between them over one block, blend
old and new material responses on a transmission change, and interpolate
stereo gains. Only the matching contact receives a path update.

A [continuous vehicle](../modules/paris-road-native-audio.md) uses the
same two taps, filters and stereo ramp. Reserve the maximum propagation
time plus one incoming block in a circular history. Write the new block
before reading either tap. A frame counter gates reads before the start
of the stream. Once two laps have elapsed, subtract one lap to keep a
complete history addressable without overflowing the counter.
On a [motor handoff](motor-handoff.md), take_pending transfers
the remaining samples and transmission state into caller storage
and retires the old stream.

# Invariants

A new heel never retargets a previous heel. A reset discards every history.
No allocations in the mix loop. Keep eight step slots independent of impacts.

# Cost

Eight one-second mono histories at 48 kHz cost 1,536,000 bytes. Keep
route evaluation outside the audio callback. One continuous source
adds 96,128 mono samples (384,512 bytes) at 48 kHz.

# Failure modes

A sudden large delay jump can produce two arrivals during a transition.
This method does not simulate continuous Doppler shift.

# Alternatives

[City impact playback](city-contact-sound.md) can solve arrival using a
known camera trajectory. Live walking does not supply future poses.

# Oracle

The continuous_delay_wrap_and_reset test checks the two-second delay
over three laps and silence on reset. Run cargo test -p osage-sound
continuous_delay_wrap_and_reset.

Require static onset at frame 480 for 3.43 m. Compare a moving step
against the web baseline within 1e-5 per channel sample. Compare two
overlapping steps against separately rendered references and turn the
listener while the sole is still sounding.

# Reuse

[Stereo contact bank](../modules/osage-contact-bank.md)

[^faust]: https://faustlibraries.grame.fr/libs/delays/

[^web]: https://github.com/smichea/osage/blob/main/crates/osage-sound-web/src/remote.rs

## Filter tail comparison

Review on 2026-12-16. The unmodified three-band history can leave
subnormal feedback long after the voice stops. Eight simultaneous
filtered steps took 2.99 to 10.88 seconds to render 380 blocks in the
first WebAssembly trial. JUCE documents clearing tiny recursive filter
states with snapToZero.[^iir] Prefer a local state cleanup over changing
the floating-point environment of an audio host. Every 128 samples per
filter, clear state values below 1e-24. Count samples across calls so
packet boundaries have no effect. Require less than 1e-7 peak change
and less than one second for the same eight-step workload.

[^iir]: https://docs.juce.com/master/classjuce_1_1dsp_1_1IIR_1_1Filter.html

## Local timing and waveform check

On 2026-12-16 Node 26.12 ran four alternating comparisons of two release
WebAssembly modules. Each trial rendered 380 blocks (1.0133 s) at 48 kHz,
including stereo copies. Each contact was 3.43 m ahead, walking speed
1.4 m/s, with either unit energy or timber coefficients. Times in ms
include the first iteration. Other builds were running concurrently.

| Steps | Material | Before state cleanup | After state cleanup |
| ---: | --- | --- | --- |
| 1 | Clear | 4.15, 2.93, 1.62, 1.31 | 3.53, 1.58, 1.57, 1.37 |
| 8 | Clear | 6.60, 5.72, 5.79, 5.86 | 6.06, 6.10, 5.97, 5.63 |
| 1 | Timber | 285.50, 724.82, 361.94, 355.42 | 4.17, 9.36, 9.42, 8.21 |
| 8 | Timber | 5230.92, 5560.50, 2274.05, 2416.94 | 45.78, 58.27, 28.77, 29.35 |

The maximum absolute sample change was 1.10e-24 with timber and zero
on clear paths. There is no consistent speedup on clear paths. These
are bulk render times, which cannot establish the deadline for each
audio callback. The numerical references are local Osage implementations.
There is no head-to-head performance claim against Faust or JUCE.

Build the reference with the periodic state cleanup in Transmission::apply
omitted, preserving the rest of the implementation, then build the current
module with the same toolchain. Pass the reference first. A single argument
runs only the current timing and signal sanity checks.

```sh
cargo build --release --target wasm32-unknown-unknown -p osage-sound-web
node crates/osage-sound-web/web/check-ground-steps.mjs "$reference" target/wasm32-unknown-unknown/release/osage_sound_web.wasm
```

[Listener motion and isolated voices](../oracles/pedestrian-impact.md#moving-listener-and-grounded-footsteps)
