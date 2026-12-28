---
type: Attested Computation
title: Compare municipal shadows with an animated outfit
description: Measure the direct shadow on a flat receiver against a skinned silhouette.
status: draft
tags: [oracle, paris, animation]
runtime: shell
parameters:
  - { name: manifest, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-passy-walker-sun.mjs
  receipt: [base, fitted, reduction, regressions]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-passy-walker-sun.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:05:59Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

From worlds/ville-paris run `node visit/route/check-passy-walker-sun.mjs MANIFEST --fit`
with the pinned Passy visit. Omit --fit to check the installed
[dimensions](../algorithms/municipal-walker-sun.md) alone.

# Computation

Use the local dressed rig at 1 and 4 m/s in two headings. Warm up
one stride and sample the next at eight equal travel intervals.
Render the full skinned triangles with an opaque white override
at 320 × 320 along the normalized (−5, 8, 3) axis. Each pixel
spans one centimetre. Render the Passy shadow hook on a plane
and classify linear light below half the unoccluded level.

# Attestation

D-802 and D-803 used only the first walk for calibration. On its
screen-space masks the best common scale was 1.0 at 82.74% IoU.
Separate radii gave 84.74% and extending the head as well gave
85.38%. The actual shader includes edge filtering.

| Speed (m/s) | Heading (rad) | Original mean IoU | Fitted mean IoU |
| ---: | ---: | ---: | ---: |
| 1 | 0 | 82.73% | 85.35% |
| 1 | 1.57 | 78.24% | 80.74% |
| 4 | 0 | 79.26% | 81.26% |
| 4 | 1.57 | 76.70% | 79.90% |

Require over 10% lower mean 1 − IoU across the last 24 poses.
Measured 11.70%. Jog phase 2 at heading zero regressed from
76.73% to 76.54%. Check one receiver draw, both packed rows,
unchanged input and exact restoration after clearing. The
[street test](paris-city-passy.md#municipal-walker-shadows)
covers the actual crossing materials. This test isolates one
outfit and excludes screen-space motion and temporal stability.

## District motion

Add `--district --fit` to reproduce D-804 and D-805. Publish
synthetic regional player rows to the district renderer at 30 Hz.
Use a near perspective viewer for detail and admission. Keep the
orthographic light camera centred on the rendered root. Warm up
one cycle and score one more, including the loop boundary. The
two meshes and five hair styles give 640 transitions over ten
walks at 0.979 m/s and ten runs at 3.975 m/s. Clothing colour
does not alter the silhouette.

For each pixel subtract the previous binary mask from the current
mask. Sum the absolute differences between predicted and reference
changes and divide by the sum of absolute reference changes.
A wrong transition direction contributes two. The ratio can
exceed one. Average the ratios with equal weight per sequence.

| Body and motion | Physical IoU | Shared fit | Body fit | Physical error | Shared error | Body error |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 walk | 82.73% | 85.03% | 85.03% | 1.384 | 1.245 | 1.245 |
| 0 run | 76.87% | 80.53% | 80.53% | 1.068 | 0.995 | 0.995 |
| 1 walk | 77.49% | 78.26% | 81.56% | 1.459 | 1.422 | 1.356 |
| 1 run | 74.99% | 77.56% | 79.24% | 1.135 | 1.112 | 0.980 |

Fit body 1 only on walk ticks 40 through 75 at intervals of
five with hair 2. Exclude that whole sequence from validation.
Require a higher mean IoU and lower transition error on its
remaining nine sequences. IoU rose from 77.88% to 80.26% and
error fell from 1.250 to 1.147. Every body 0 frame matched
the shared fit byte for byte. Swap the depth order of two
different bodies, then remove each in turn. Check the packed
pelvis radii and zeroed unused rows after each update.

These measurements isolate articulation. They do not measure
visual flicker during camera motion, network jitter or light changes.

## Camera coverage

D-806 in --district places a stationary dressed rig in a group
translated by (1, 0, −1), rotated 0.72 radians around Y and scaled
by 0.97 horizontally. Retain the local ranking eye. Move the
municipal camera while holding a copy of the active pose as a
forced control. Compare the same world frustum with and without
the [shadow sweep](../algorithms/municipal-walker-sun.md#camera-coverage).
Require the whole RGBA image to match the forced control in every
view and one ground draw. Count recovered red samples darker by
at least two levels at 320 × 320.

All eleven top-down windows and nine perspective views matched.
For a window 1.8 m wide, offsets 2.16, 2.20, 2.25 and 2.30 m
along the ground shadow recovered 1,195, 723, 275 and 9 samples.
At 1.65 m eye height and 64 degrees field of view, yaw angles
32, 32.25, 32.5 and 33 degrees recovered 113, 96, 78 and 44
samples. Reject windows 3 m toward the light and 11 m away.
With two more distant visible rigs the nearer offscreen rig
lost its slot. The conservative sweep can still admit actors
hidden by buildings. This isolates camera selection on a flat
plane at fixed sun and pose.

## Municipal crowd

D-807 extends --district to sixteen dressed actors spaced 2 m
apart on a four by four grid. Draw their shadows in a 10 m
orthographic window at 320 × 320. Keep the receiver and directional
light fixed. Compare the shared texture against the componentwise
minimum of sixteen individual uniform casts. The two programs need
distinct material cache keys. The first run reused the uniform
program and failed the empty-frame comparison.

After separating keys each actor darkened 644 to 699 red samples
by more than two levels. The texture path matched every reference
byte with one receiver draw. Restricting the count to two omitted
9,361 darkened samples. An unchanged selection left the texture
version unchanged. Removing the first actor matched a fresh
minimum over the other fifteen. Clearing all actors restored every
byte and disposal released the texture once. The two-slot ranking
test also checks stable row ownership when distance order changes.

The [detailed route tests](grenelle-route-geometry.md#passy-joint-transfers)
cover uploads deferred across draws. The [live crossing](paris-city-passy.md#municipal-walker-shadows)
checks actual municipal receiver bindings. For a populated bridge
use the D-700 patrol visit and inventory with OSAGE_CITY_SHADE=project,
OSAGE_CITY_FACADES=1 and OSAGE_CITY_BRIDGE_PATROLS=1. The ordinary
Passy start failed the positive coverage check with zero nearby
casters. The patrol fixture admitted five, changing 102 pixels
under the bridge shadow and 128 with the static map disabled.
Calls and triangle counts stayed fixed. Hardware cost remains
unmeasured.
