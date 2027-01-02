<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Sound recipes, 2 January 2027

Before implementation. [ZzFX](https://github.com/KilledByAPixel/ZzFX)
demonstrates small parameter sets for browser effects. The
[Sound Design Toolkit](https://github.com/SkAT-VG/SDT) and the existing
[contact model](../crates/osage-sound-voices/src/contact.rs) motivate
damped modes for a struck bar. [Godot's randomizer](https://docs.godotengine.org/en/stable/classes/class_audiostreamrandomizer.html)
and [Amplitude](https://amplitudeaudiosdk.com/) separate sound content
from performance parameters.

The closest baseline here is a recorded Osage voice. It already mixes
layers and follows speed, but requires external clips, and a contact
or a continuously running emitter. Target an editable procedural preset
under 1 KiB, triggered without a collision on an existing positional
emitter. Compare the same scene with a simple reference voice. Prepare
mono samples before playback. No parsing, synthesis or allocation in
the recipe block mixer. Keep the existing spatial path and a 128-frame
budget at 48 kHz (2.67 ms for the whole scene). Check both ears, bounded
gain, silence before/after, transposition, repeatability, native and web
block cost and preparation cost. Resampling one cached take couples
duration to pitch and is not a substitute for a live contact solver.

## Local measurements

On Linux x86-64 in release mode, with one stationary emitter two metres
left and one metre ahead, the seven factory definitions took 243 to 366
UTF-8 bytes each. A further case included four PCM samples. For 3,000
blocks per case, the native 99th percentiles for the eight recipes were
11.04 to 11.96 microseconds. The silent reference tone took 12.53 to 22.02
microseconds at the 99th percentile on the same order of load. Treat this
as a check against the block budget, not a speedup measurement. In Chrome
the WebAssembly renderer took 10 to 25 microseconds at the 99th percentile,
with a 30 microsecond reference. No recipe block exceeded 2.67 ms in this
run. A first native run during parallel builds did see six over-budget
blocks on the PCM case, with five on its reference.

Setup is separate. The longest measured preparation was 14.24 ms native
and 12.98 ms web. Avoid re-preparing at trigger time. Maximum absolute
difference between Museeka and native mono samples was 2.99e-8 or less.
A live AudioWorklet played the motor loop, accepted a rate change then
stopped. Its coarse millisecond clock counted 396 blocks, 13 ms total
and zero definite overruns. This measures neither physical output latency
nor device underruns. Recheck dense scenes and low-end hardware separately.

Reproduce with the Museeka script scripts/check-osage.mjs after building
the recipe example in release mode and osage-sound-web for
wasm32-unknown-unknown. The script renders every factory preset from
the editor's own definitions and compares each frame with native output.
