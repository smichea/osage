---
type: Attested Computation
title: Grenelle local footstep replay
description: Check the grounded S6 stride sequence, worklet samples and audible attack changes after tagging paving.
status: draft
tags: [oracle, paris, walking, sound]
runtime: shell
parameters:
  - { name: sound-wasm, type: path, required: true }
  - { name: report, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-sound-web/web/replay-footsteps.mjs
  receipt: [report_sha256, sound_sha256, worklet_sha256, mono_f32_sha256, windows, attacks, frames, peak, rate, p95_frames, max_frames]
attester:
  resource: https://github.com/smichea/osage/blob/main/tools/attest-city.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T04:45:26Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use the [paired S6 evidence](paris-s6-evidence.md) runner with
`--sound-wasm target/wasm32-unknown-unknown/release/osage_sound_web.wasm`.
Supply the traced physical browser eyes and their adjacent
`.xyz` and `.feet` files. Each foot record has three little-endian
binary64 coordinates and one little-endian unsigned 16-bit word.
The high bit marks grounded motion and the other bits index the
manifest's contact shapes. This adds 738,452 bytes per S6 trace.

Require the feet to coincide with the first-person eye minus its
height, including the 20 station supports. This particular route
has no first-person sweep offset. Recompute the horizontal distance
of each grounded arrival at 60 Hz. For each 0.75 m crossing check
the recorded ID, sample, speed and material against the support
record. The original controller supplies the per-step support and
grounded bits. This check does not solve collisions a second time.

The Node executor takes the sound Wasm and the camera JSON. It
runs the production AudioWorklet processor at 48 kHz, scheduling
each strike at the first whole 128-frame quantum at or after the
movement sample. A second Wasm instance renders the same command
through the material ABI. Compare the two worklet channels with
the direct output byte for byte. Require finite unclipped PCM,
one nonzero attack per event and silence after a half-second drain.
Record a mono digest and the per-event digest of the first 4,800
samples from the attack block. The paired attester discards the
individual hashes after comparing them.

# Results

D-826 and D-827, 2026-12-20. The legacy structural and dressed
manifests ceb4c074 and e82a87d2 produced 876 asphalt strikes.
The recooks 6535514c and 788e24d3 kept the same feet and eye
digests. Each changed exactly 197 attack windows on paving and
preserved all 679 asphalt windows. Replacing the first paving
event with asphalt was rejected at movement sample 2397.
Each track rendered 22,745,600 frames. Absolute peak amplitudes
were 0.944 and 0.918 respectively. The p95 and maximum wait
from simulated step to first nonzero sample were both 97 frames
(2.02 ms). This measures offline quantum alignment and synthesis.
It excludes browser message delivery, hardware latency, the rest
of the mix and human judgement.
