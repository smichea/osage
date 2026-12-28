---
type: Attested Computation
title: Live Grenelle material crossings
description: Detect footfalls from recorded PCM and verify their support, waveform and software timing on both browser predictors.
status: draft
tags: [oracle, paris, walking, sound]
runtime: shell
parameters:
  - { name: folder, type: path, required: true }
  - { name: build, type: path, required: true }
  - { name: manifest, type: path, required: true }
  - { name: mode, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-material-recording.mjs
  receipt: [receipt, wav, material, mode, attacks, paving, asphalt, frames, min_opposite_rms, software_output_ms]
attester:
  resource: https://github.com/smichea/osage/blob/main/tools/attest-city.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T04:54:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use the [recording recipe](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/footstep-materials.md#paired-city-check)
on both variants of the [offline trial](paris-s6-footsteps.md).
Each isolated browser crosses from the bridge to the quay, walks
onto the paving, stops, then returns. The server confirms movement.
The foot contact for local audio comes from the predictor.

Decode the mono float32 WAV from the independent stereo tap.
Detect an attack above 1e-6 absolute amplitude, collecting the next
16,384 frames as one walking strike. The sole can follow a quiet
gap longer than 100 ms. Reject overlapping reference windows,
mismatched voice samples and any nonzero sample between windows.
Check both travel directions, the supporting triangle beneath
each foot, the material and an opposite-material control.
Require one movement event, worklet receipt and detected onset
per ID. Compare intervals against event timestamps within 35 ms.
Recompute the onset times using the callback clock and browser
output timestamps. Validate the rest interval and its fixed pose.

The [city attester](paris-s6-evidence.md) verifies all four visits
against the trial's respective tagged revisions. It checks matching
probe hashes, server build, browser, client, worklet, movement and
sound kernels. Worker runs require the matching worker bundle.
The harness supplies the clocks and observed solver positions.
Navigation marks are preserved as observations. This test assumes
separated walking strikes. It cannot grade running, overlapping
voices, physical device delay or the entire S6 circuit.

# Results

D-828 and D-829, 2026-12-20. Chromium 155 with SwiftShader and
muted output. The original gap detector split the 17th heel and
sole in the initial main-thread trial on 6535514c. Their separation
was 4,852 frames from the last audible heel sample. The independent
voice render matched all 41 windows. An injection in the gap
failed at strike 17, even with updated WAV hashes. Injections
before the first strike and after the last also failed.

Each of the four fresh trials detected 24 asphalt and 17 paving
strikes. All 2,686,976 comparison samples were exact. The four
tapes held 4,788,224 frames including silence.

| Manifest prefix | Predictor | Software output p95 (ms) | Maximum (ms) |
| --- | --- | ---: | ---: |
| 6535514c | Main | 40.58 | 42.71 |
| 6535514c | Worker | 40.80 | 42.43 |
| 788e24d3 | Main | 41.19 | 41.31 |
| 788e24d3 | Worker | 41.64 | 42.00 |
