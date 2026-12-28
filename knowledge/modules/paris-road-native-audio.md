---
type: Module
title: Native Paris road audio
description: Receive replicated patrol contacts and render them relative to the walking camera.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/native/src/net/audio.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, sound, replication]
generated: { by: "OpenAI/Codex", at: "2026-12-16T21:06:31Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Play a moving vehicle, nearby player footsteps and the chassis and patrol contacts of a connected Paris visit with the native camera as the listener.

# Concepts

The [contact listener](paris-native-contacts.md) shares one [snapshot cursor](../algorithms/road-impact-snapshots.md) per walker between captions and audio. Contact locations arrive in world metres. The walking camera defines the listener frame after movement and visual corrections.

# Architecture

The network thread timestamps delivery. The replica applies each message and decodes entering or changed detail. PostUpdate transforms each accepted source to camera coordinates and creates a [material voice](osage-contact-bank.md). Two bounded channels send prepared voices to a stereo rodio source. The mixer drains at most eight entries per voice channel per 128-frame block. A third bounded channel carries up to sixteen path updates per block. The producer uses the audio frame counter to retire the tracked ground positions. Steps and impacts have separate eight-voice banks, giving 16 simultaneous contact voices. One continuous vehicle brings the native total to 17. A full step bank cannot displace an impact.

A single latest-value slot carries the camera-relative vehicle path and
the original receive timestamp. The mixer tries the lock once per block
and can reuse a fresh prior control if the scene thread is writing.
One persistent car drives a [circular delay line](../algorithms/moving-footsteps.md).
Recompute acceleration from the difference in solver ticks, including
skipped steps. Ignore repeated or older steps. Only a new control
refreshes the 100 ms lifetime. Leaving the region or losing the camera
clears the slot.

RoadSound field 5 carries the [wall sliding proxy](../algorithms/wall-scrape.md) in watts. Reject negative or nonfinite values. The native trial writes dry, wet, tyre slip and body scrape in that order.

# Interfaces

Build paris with the road-audio feature, which includes road-animation. The --road-audio flag requests a device for an interactive gateway visit. The CLI rejects offline, film and shot modes with this flag. No output opens by default.

# Invariants

Reset on welcome and disconnect. A visit counter invalidates queued contacts and clears the previous bank at the next block. Drop data older than 100 ms at receipt by the replica or mixer. A missing or ambiguous camera discards the frame's strikes.

# Knowledge

Use the same named seed, steel plate, soft sole, work proxy and substep delay as the [browser](paris-road-web-audio.md).

# Reuse

The [native source trial](../oracles/pedestrian-impact.md#native-audio) consumes stereo frames directly without opening a device.

# Limits

For [regional footfalls](../algorithms/replicated-footfalls.md), use the captured surface and sequence. Older visits use limestone paving. Each heel and sole remains at its own ground point as the [listener moves](../algorithms/moving-footsteps.md). The [passage graph](../algorithms/paris-passage-routing.md) selects the filter, bearing and distance on each camera update for steps and at onset for impacts. Missing geometry falls back to the direct path. The [courtyard arrival replay](../oracles/pedestrian-impact.md#connected-courtyard-arrival) exercises one door and an unobstructed exit. Delivery time excludes the network transit before the client receives a message.

## Continuous vehicle comparison plan, 2026-12-16

The [kart voice](kart-sound.md) follows live slip control and keeps its
filters between commands. In Paris the discrete vehicle marker only
identifies the chassis. Inferring scrub from the transform would confuse
a rolling turn with a lateral slide. Reuse the [D-283 car](../algorithms/tyre-scrub.md)
and publish a volatile control on that chassis with the solver tick,
speed, lateral power and wet flag. A newer control supersedes a lost one.
Use the [moving speaker taps](../algorithms/moving-footsteps.md) with
a bounded ring and the passage route. Compare with the silent vehicle
in the current native receiver. Keep one persistent car within the
32-voice budget, no additional events on an absent vehicle, and the same
impact and step slots. Test the regional SDK on public and nearby
visits, dry and wet output, steering, delay, duplicate controls, expiry,
leave and reset. Verify the stereo source without opening an output device.


## Native vehicle checks

The SDK test supplies a moving car 3.43 m to the right. First energy
arrives at frame 480 at 48 kHz. Turning the camera reverses the dominant
channel. A position update and a 0.5 m/s change over six solver steps
give 5 m/s² and preserve the ongoing signal. Identical dry trials match
sample for sample. The wet flag and 8 kW of lateral work per second
each change the output in isolation. Expiry, leave and visit reset
produce silence on the next block. This test uses synthetic SDK messages.
The separate server test received a peak sampled speed of 2.4000087 m/s
and final solver step 360 on both public and nearby connections. The
vehicle-free control advertised no road sound type. Repeating the
[Grenelle deck crossings](../oracles/grenelle-road-braking.md) with
the extra component preserved 630 distinct nearby poses on dry asphalt
and 631 on wet asphalt. The maximum pose lag stayed at three region
ticks. Each public reader matched 636 dry and 637 wet reference poses.
The deck comparison checks pose delivery under load, not audio timing.

```sh
cargo test --release -p osage-paris-server --features road-animation --test visit_region_ids road_vehicle_visit -- --nocapture
cargo test --release -p osage-paris-native --features road-audio --bin paris continuous_car_follows_sdk_camera_and_visit
```

The test measures simulated arrival time. Device latency, real-time
callback headroom, Doppler accuracy and external listening comparisons
remain unmeasured. A 100 ms gap cuts the delayed history, including any
sound still travelling. There is one car per configured visit.
