---
type: Algorithm
title: Timedemo bench
description: A benchmark that draws the same frames on every machine by stepping a deterministic simulation once per frame and drawing off screen.
resource: https://github.com/smichea/osage/blob/main/worlds/kart/native/src/bench.rs
licence: MIT OR Apache-2.0
status: draft
tags: [benchmark, rendering, determinism]
sources:
  - id: own
    resource: "osage's own design and measurements, 2026-11-09 and 2026-11-10"
    title: osage design
  - id: time
    title: Bevy manual time updates
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_time/src/lib.rs
generated: { by: "OpenAI/Codex", at: "2026-12-20T04:07:25Z" }
---

# Problem

To say that a rendering change is faster or slower, or that a tier holds its budget, two runs must draw the same thing — on different machines, at different speeds, on different screens.

# Idea

Take time away from the machine. The simulation advances one fixed step per drawn frame, so frame 900 shows the same karts in the same places everywhere; frames are drawn as fast as the machine can and each one is timed[^own].

# Method

1. **No server, no input:** the karts on the grid are raced by the world's AI drivers ([osage-kart-racecraft](/modules/kart-racecraft.md)) with the world's physics, both deterministic: temperaments drawn from their places, slower towards the front, and the followed kart, last and fastest, works its way through (version `kart-lap/3`; version 2 had a plain autopilot that moved aside for a kart ahead, version 1 let the followed kart run into the karts ahead).
2. **One step per frame:** the benchmark uses Bevy manual durations[^time]. Keep the clock at zero while loading and then advance by 1/60 s per draw.
3. **Off screen at a fixed size:** the scene is drawn into a picture of the tier's resolution and only shown in the window ([resolution and upscaling](/techniques/resolution-and-upscaling.md)); vertical sync is off.
4. **Shaders and content first:** pipelines are compiled synchronously, so that the first frames are complete; the stall this causes is reported apart as the worst warm-up frame. Require three consecutive draws with the circuit built and nothing waiting. Hold the chase camera, vehicle animation, particle emission and particle prewarm counters during loading. Some of these advance even at zero delta. Draw three fixed steps on the grid, with the last as numbered frame one. Start driving on the next update.
5. **Paced by the GPU:** with a window, drawing waits for the screen and the screen for the GPU. Without one (`--headless`), nothing would stop the processor from queuing frames far ahead of the GPU and then stalling until all are drawn — frames of a few milliseconds, then one of seconds, with only the mean meaningful. The render thread therefore keeps one frame in flight, as a window does: once it has handed frame N to the GPU, it waits until frame N − 1 is done (waiting for frame N itself would leave the GPU idle while N + 1 is prepared: 26 ms at T2 on the Iris Xe against 18).
6. **Timing:** the time between the ends of consecutive frames. The first 120 frames are warm-up. Frames around a screenshot are skipped, because reading the picture back and encoding it is not rendering.
7. **Screenshots** of the picture at four fixed frames.
8. **Report:** tier, sky, commit, GPU, driver, CPU, output size and size drawn, mean, median, 95th and 99th percentiles, worst frame, the numbers of the three slowest frames (where a stall is, to replay it), share of frames over the tier's budget.
9. Nothing in the scene uses a random number generator; particles and scenery use repeatable arithmetic.
10. **In grid order, and proved** (D-116): the karts are stepped and knocked in the order of their places on the grid, never in the order the engine happens to keep their entities in (which changed when a tier added components to them: T4's race had drifted from T3's). The report carries `race`, a hash (FNV-1a) of every kart's place and heading at the last step: this checks the final kart positions and headings.
11. **Camera history (D-814).** Fold the main camera's transform
and projection into `camera_path` on every numbered frame using
FNV-1a over the two column-major matrices in little-endian float32.
Report `loading_frames` separately from the fixed `grid_steps`.
The camera fingerprint covers the main world. It cannot detect
a rendering difference downstream of extraction.
12. **Driver animation (D-816).** Assign each benchmark kart a
`RigSeed` from its grid slot. This fixes the phases of driver
vibration and reaction animations even when entity allocation
changes. Live karts retain the entity-derived fallback.

# Invariants

The target is the same scene at frame N for a given commit and tier.
Check the images separately from the race fingerprint. The latter
covers kart poses and cannot establish camera equality.

# Cost

2400 frames: 40 s of race, in the time the machine needs to draw them.

# Failure modes

- On 2026-12-20 two runs of the same local T2 executable at 320 by
  180 with SwiftShader and 160 frames both reported race
  `83767d38d5178525`. All four captures differed. At frame 20 the
  framing visibly shifted and 41,158 RGB pixels differed. At frame
  140 the mean absolute channel difference had fallen from 31.30 to
  0.36 code values. The second run overlapped other software rendering.
  The chase camera can ease towards the grid before the race starts.
  The controlled delay test below reproduced this type of drift. A third run without concurrent browser checks matched
  all four initial images byte for byte. Exclude the mismatched pair
  from performance comparisons.

- Other programs running skew the times; a comparison is valid only between runs made back to back.
- A window manager or a display scale factor changes the size drawn if the scene is drawn into the window: hence the off-screen picture.
- Drawing while shaders still compile, or while models still load, gives empty first frames and screenshots that differ by machine speed.
- Without a window and without pacing, a GPU-bound scene gives a bimodal series (seen at T3 on the Iris Xe, 2026-11-11: median 16 ms, 95th percentile 1.5 s, mean 145 ms); paced, the same run gives about 150 ms at every percentile.

# Alternatives

Timing a recorded play session depends on the network and on frame rate. Timing with vertical sync on measures the display.

# Oracle

Run `cargo test -p osage-kart-native bench_camera_tests` for
a schedule test with immediate, delayed and interrupted readiness.
The untimed control reproduces the former camera drift. Compare
two fresh receipts with [the render bench](/oracles/render-bench.md).
The fixed lead changes the framing of older runs, which lack
camera fingerprints.

The D-814 test reproduced a frame-20 camera difference by advancing
the old clock for 17 additional loading frames. With the new clock,
all 160 samples matched under zero, one and 17 extra waits and a
readiness interruption. The first paired 160-frame software runs
had identical camera and race fingerprints but different PNGs.
Test the driver phase separately with
`cargo test -p osage-kart-native grid_phase_is_independent_of_entity_allocation`.

After D-816, two consecutive 160-frame T2 SwiftShader runs at
320 by 180 produced byte-identical PNGs at frames 20, 60, 100 and
140. Both reported three loading frames, three grid steps, race
`83767d38d5178525` and camera path `c00181e31951d56e`. Only the
schedule test forced different loading delays. These short software
runs timed 34 frames each and missed the tier budget. They establish
a local repeatability check, not a performance result.

# Reuse

Any engine with a deterministic simulation can do the same; the list above is the recipe.

[^own]: osage design

[^time]: [Bevy time system](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_time/src/lib.rs).
