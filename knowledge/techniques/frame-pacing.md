---
type: Technique
title: Holding a frame rate
description: Given the frame rate a person wants, the picture climbs down a ladder of cheaper pictures until frames come at that rate, and back up when there is room.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/pace.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
tiers: [T1, T2, T3, T4]
status: draft
tags: [rendering, frame-rate, dynamic-resolution]
sources:
  - id: drei
    title: Drei PerformanceMonitor
    resource: https://github.com/pmndrs/drei/blob/master/src/core/PerformanceMonitor.tsx
  - id: filament
    title: Filament FrameRateOptions
    resource: https://github.com/google/filament/blob/main/filament/include/filament/Renderer.h
  - id: diagnostics
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_diagnostic/src/diagnostic.rs
    title: Bevy diagnostic averages
  - id: own
    resource: "osage's own design, 2026-11-12, after the kart ran slowly on an Intel HD Graphics 630 at T1"
    title: osage design
generated: { by: "OpenAI/Codex", at: "2026-12-26T20:22:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# What it does

A tier fits a class of hardware; this fits the machine actually there, and the part of the world it is drawing. The application names a frame rate (`FrameTarget`); without one nothing changes, as in the bench.

# How

An arrangement of osage's own[^own]:

1. The rate aimed at is the target, never above the screen's refresh rate (the primary screen's, or where none is named, as on Wayland, the fastest screen's): with vertical sync no more can come.
2. The rate is the median of the last 30 frames, so that one slow frame (a shader compiled, a texture uploaded) moves nothing; after a change it waits 1.5 s before judging again.
3. Under 92 % of the aim, one rung down the ladder; under 60 %, two.
4. At 97% or above for four seconds, try one rung up. Undo a failed trial by exactly one step, even at half refresh. Double the wait on failure up to 64 seconds. Judge a trial for at least three seconds and 120 samples before confirming it.

D-1112 to D-1117 replace the two fixed buckets of D-853. Store
one bit per frame above 1.5 target intervals. Require seven misses
in the last 120, including two in the last 30 and two in either
of the oldest groups of 30. Wait at least 90 samples. Leaving
a group between witnesses keeps a single short burst from
qualifying. Dense recent misses reset headroom while a cheaper
picture can still be tested.

When the median holds, try up to two cheaper steps. Compare
the worst count over any 60 consecutive frames on the previous
setting with the same statistic after 120 samples on the new
setting. A quarter fewer misses earns another two-step allowance.
If recurring misses persist without this relief, roll back and
suppress further reductions for misses alone for 64 seconds.
A slow median still wins. Recovery can proceed during that delay.
Reject an upward trial if recurring misses reach at least 8/7 of
the earlier count. A clean baseline therefore rejects recurrence.

Nonpositive and nonfinite durations or targets are ignored. A gap
of at least one second or an explicit `Governor::suspend()` clears
the observations and the hold on further cuts. It preserves the
wait before a trial up. A provisional cut
without 120 samples showing relief is undone. Changing the target
also resets that wait to four seconds. Disabling adaptation with `FrameTarget(None)`
restores the full picture and continues to report a rolling median.

The ladder, from the tier's own picture, gives up one more thing at each rung and never takes one back on the way down:

1. picture size 100, 90, 80 %;
2. the costly screen effects off (ambient occlusion, contact shadows, motion blur, bloom), kept on the camera aside and put back;
3. 70 %, then the sun's shadows off;
4. the light from the sky (an environment map, from the panorama or the atmosphere) traded for a constant light of its colour, the one lower tiers have;
5. the computed atmosphere traded for a sky of one colour and a haze 3 km deep, and the sun given what it brings through a clear day's air (Bevy otherwise takes the air's share itself). A photographed sky is cheap already, so it stays;
6. the materials' detail textures (normal, roughness and metal, occlusion, depth maps) taken out and kept aside, their base colour kept;
7. 55, 45, 33 %.

The size is a share of what [resolution](/techniques/resolution-and-upscaling.md) would draw. The sky light goes before the atmosphere, since it is computed from it.

The sun's shadows are turned back on in `Update`, before Bevy works out the cascades and what each sees (`PostUpdate`). Turned on later in the frame, the light reached the renderer with cascades but nothing seen in them, and Bevy 0.20 panicked ("Failed to get directional light visible entities for cascade").

## Applying a change to the scene

D-1128 to D-1138. The governor decides in Last. At rung 3
or cheaper, hold any active bloom, motion blur, ambient occlusion
and contact shadows on each marked camera. A camera created after
Update may still receive its tier settings on the following frame.
Capture the latest value of each effect when deferred commands
apply. Restore only missing effects on recovery or loss of the
camera marker. Antialiasing and required prepasses stay in place.
The [post-processing plugin](post-processing.md) adjusts the
shutter when a blur first returns.

At rung 5, after the tier configures the [sun](sun-shadows.md),
remember only enabled raster shadow maps. Apply the cut to
the current light when queued commands run. Traced setup clears
any switch saved before it configured the light. Restore maps on
recovery or loss of the sun marker. Discard both the shadow
flag and the old intensity if the light component goes away
or is replaced.

At rung 6, trade [map lighting](sky-light.md) for a constant.
Remember the atmosphere producer where it owns the map. A new
camera map replaces the saved one while the constant is active.
Keep the substitute until Update after the recovery decision,
when a changed sky can refresh the map before extraction. A
[photograph](panorama.md) supplies the substitute's colour and
brightness. Below T3 the panorama plugin already supplies this
light and retains control of it.

At rung 7, cameras with an [atmosphere](sky-and-sun.md) keep
existing fog. Where there was none, add temporary haze. Release
the global clear colour and the sun limit as soon as the last
affected view leaves. Check the sun limit on new lights too.
Restore global settings only while the scene still uses the
corresponding substitute.

At rung 8, save the normal, metallic-roughness, occlusion and
depth maps by asset ID for standard materials and the standard
base of [ground](ground-variation.md) and
[leaf materials](../algorithms/leaf-light.md). Keep colour
inputs. Process added and modified materials when asset events
arrive and forget removed or unused assets before reading the
latest values. Save replacements per channel. On return, fill
only channels the application has left empty.

# Settings per tier

The same ladder at every tier; a rung changes nothing when the tier does not have what it gives up: below T3 there is no light from the sky to trade, at T1 no effects and no atmosphere.

# Cost

The median uses a 30-element stack buffer. On the tested x86-64
build the governor grew from 80 to 128 bytes excluding the
unchanged deque allocation. The 120 bits fit in a u128. A
worst-count comparison scans at most 61 starts, including when
a trial sees recurring misses. A resolution change replaces one
output image and can also affect Bevy's intermediate textures.
The first texture cut inspects each material. Only assets with
detail maps need a write. Each asset family has an ordered map
of saved handles. Held frames check asset events and recovery
visits saved IDs. Each lookup in the ordered map costs logarithmic
time in the number of saved materials. Saved handles retain
texture memory.
Each draw update checks the relevant camera and light components.
Steady suppression causes no recurring snapshot writes. A cut
removes the four effects as one bundle. Recovery can reinsert
up to four components per camera. Saved map handles keep the
original image assets alive. A changed clear sky can require a
pair of new cubemaps on recovery.

# Limits

The global ambient, sun and clear colour are shared by all
cameras. The technique expects one lighting policy per scene.
An edit equal to a global substitute or the sun cap is
indistinguishable from leaving it alone. Removing an effect
already absent during a cut cannot cancel its restoration.
Commands arriving after the relevant budget check can take
another frame. Asset readiness on the GPU is separate.
Untracked asset changes send no event. A missing channel while
suppressed cannot request deletion of its stored map. Custom
extensions beyond the ground and leaf extensions are outside
the texture pass.

Presented intervals cannot identify the cause of a stall.
Drei[^drei] counts crossings of bounds on averaged rates.
Filament[^filament] can use filtered GPU time. The comparison
here is with the earlier Osage controller. The probe can miss
a benefit that first appears after three or more steps, and its
observations can include setup work. Results depend on the trace,
particularly on periods longer than the observation history.
The one-second pause heuristic cannot distinguish a sustained
one frame per second from repeated suspensions.

Measured on the Intel Iris Xe (Mesa 26.2), 2026-11-12, kart at T4 aiming at 60: the rate stayed near 45 whatever the size, so what bounds it there is not the pixels; hence the rungs for the sky light, the atmosphere and textures. The ladder does not yet reach scenery (how far and how much is drawn). Texture memory is not lowered: the detail textures stay loaded, only no longer read.

# Oracle

Its unit tests run machines of known speed through it: a fast one keeps the full picture, a slow one climbs down to the rate, a single long frame changes nothing, with vertical sync it settles without hunting, and room brings the picture back; the ladder only gives up more going down, and detail textures come back as they were. In a game, every change is logged (`pace: … rung …`).

Run `cargo test -p osage-render pace::tests`. Compared with the old
median alone, D-853 lowers quality after 1.65 seconds on a synthetic
60 Hz trace where one frame in ten lasts two intervals. The median-only
controller stayed at full quality for the full 108 samples. On an
already reduced rung a ten-second pause previously triggered a trial
upgrade. The new controller holds quality until fresh evidence arrives.
Unlike the moving average and exponential smoothing in Bevy
diagnostics[^diagnostics], the median rejects single spikes while
the separate miss count identifies recurring stalls.

The [native checks](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#native-quality-trials-and-hologram-windows)
also sweep the phase of a periodic burst, reopen a trial after a
pause, exercise a half-refresh cliff and check unresponsive work.
These are synthetic frame intervals. They cannot establish GPU
throughput or input latency.

The same command includes the [camera and light checks](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#camera-and-lighting-changes-under-load).
One test uses the real Bevy scheduling and a manual clock, creates
a second camera during a cut and runs a failed recovery followed by
a successful one. Other tests change the budget directly to
isolate replacement, removal and restoration. They inspect main
world components without drawing to a display.

The [shadow and material checks](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#shadow-and-material-recovery)
use the same command. They exercise replacement of a light,
tracked texture edits, removal and reuse of the same material
ID, ground colour inputs and the number of modification events.
The leaf check loads a new material during the reduction, restores
its normal map twice and keeps the base texture and transmission.

# Reuse

A median of frame times, a ladder, and trials up that back off: any engine with dynamic resolution can use it.

[^own]: osage design

[^diagnostics]: Bevy 0.20.1 exposes average and smoothed diagnostics.

[^drei]: PerformanceMonitor records the fraction of averaged rates outside its bounds.
[^filament]: FrameRateOptions can filter GPU frame times for dynamic resolution.
