<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 35 — Cost of the opaque pass at fixed poses

## Question

28 December 2026. R11. The [native diagnostic](22-indexed-draws.md)
leaves the largest opaque pass above the entire 16.7 ms
target at T2. [Sharing ground noise calculations](24-ground-programs.md)
and [partitioning trees](28-spatial-batches.md) do not recover
that gap. Before choosing where to reduce work, measure the
response to screen area at two fixed poses and isolate the
cost of major lighting options. A fall in opaque time with
fewer pixels still leaves other passes, CPU work and possible
waits before presentation. Keep the scene readable.

Use the same release as the second arm of D-1276, with the
original all-assets T2 scene and no test instrumentation.
On the local Iris Xe, run the existing Bevy bench off screen
at a fixed camera over the starting straight, looking along
the road, and again looking into the first bend. Hold the
poses, aspect ratio, sun, material content, population and
the simulation step fixed. The same six karts continue
moving. Request 320 frames per process including 120 warm-up
frames. The fixed poses and short counts make these
diagnostics, outside the full-lap oracle.

Use the output-size option to obtain three internal sizes
with the same 0.85 scale. Read them from each receipt. Try
the sequence forwards and backwards. Record the mean GPU
time for the opaque pass and the other major passes, frame
time statistics, entity counts, pose and race digests. Check
what remains at one ninth of the pixel count. Keep load
records. A scene at 640×360 output is only a way to control
shading cost here.

At the original output size also omit the sky, shadows or
both to identify their contribution. Those controls can
change illumination. Use them to prioritise further work.
Check the full moving-camera run separately and retain the
existing defaults pending evidence on cost, image quality
and response.

## Fixed-view measurements

The controls use 2,287 meshes, the same race digest
`34307432c1d0d9a1`, and camera digests `21670d8a36586b25`
on the straight and `bbbd2b5e7fe93525` in the bend.
Use `--camera 0,2.4,-5,0,1.0,12` and
`--camera -1,2.6,58,-16,1.2,78`. Request output sizes
1920×1080, 1280×720 and 640×360. Run the straight in that
order, the bend in reverse and then repeat all six in
reverse order. The table gives the means of the two
observations per cell. The p95 and p99 columns are means
of the individual run quantiles in milliseconds. No
distribution has been reconstructed from the summaries.

| View | Internal size | Opaque | FXAA | Bloom | Frame mean | p95 | p99 |
|---|---|---:|---:|---:|---:|---:|---:|
| Straight | 1632×918 | 21.94 | 1.59 | 1.20 | 33.82 | 41.60 | 45.81 |
| Straight | 1088×612 | 10.64 | 0.58 | 0.75 | 20.31 | 26.54 | 28.03 |
| Straight | 544×306 | 5.07 | 0.15 | 0.57 | 18.98 | 24.72 | 29.35 |
| Bend | 1632×918 | 16.33 | 1.28 | 1.04 | 25.52 | 32.28 | 35.36 |
| Bend | 1088×612 | 8.54 | 0.49 | 0.69 | 16.28 | 20.86 | 24.02 |
| Bend | 544×306 | 3.71 | 0.13 | 0.57 | 15.70 | 19.91 | 22.72 |

The opaque pass responds strongly to area. The smallest
size still misses the p95 target on both repetitions of both
poses. At 544×306 the individual p95 values range from
20.07 to 29.37 ms on the straight and 18.07 to 21.74 ms
in the bend. The first runs overlapped a low-priority CPU
image comparison. Even on this host a frame can spend longer
outside that pass than inside it.

| At 1632×918 | Straight opaque | Straight p95 | Bend opaque | Bend p95 |
|---|---:|---:|---:|---:|
| No shadows | 19.35 | 31.30 | 15.84 | 27.19 |
| No atmosphere | 19.48 | 37.33 | 15.70 | 30.66 |
| Neither | 18.17 | 27.96 | 14.56 | 24.70 |
| Full control repeated | 19.63 | 35.55 | 16.60 | 31.08 |

Removing the atmosphere also changes the sun setup. Those
are intentionally different pictures with one observation
per treatment. On the straight the opaque pass alone
remains above 16.7 ms even without either technique. Giving
up shadows and sky does not suffice.

## Next comparison

Take [application CPU samples](https://man7.org/linux/man-pages/man2/perf_event_open.2.html)
only in the measured part of the benchmark. Keep the CPU
clock restricted to its own threads and user space. Record
wall times of the main and rendering worlds separately.
Look for presentation work that remains at low resolution.
Check that the simulation, input sequence and camera stay
fixed before measuring a remedy. Thread samples are useful
for locating work. They do not measure scheduling delays,
device execution or end-to-end response.

### Where the CPU is active

Use three diagnostic runs on the Iris Xe with the candidate
through D-1287 and fixed T2 settings. Restrict the process
to the same ten logical CPUs as before. Linux user-space
clock interrupts every 2,000,003 ns on each existing thread
of the application sample the current instruction. Resolve
only symbols in the local executable. Exclude startup and
the first 120 frames of the 780. There were no reported
ring errors. As usual the timing summary excludes frames
around image capture, leaving 648, 648 and 646 timed
updates respectively. Record the latest
GPU and render clock values at each measured main update.

| Pose and internal size | Samples | Wall mean / p95 | Main mean | Render mean | GPU mean |
|---|---:|---:|---:|---:|---:|
| Straight 544×306 | 12,955 | 17.24 / 22.11 | 9.23 | 8.62 | 6.55 |
| Bend 544×306 | 11,536 | 15.48 / 21.48 | 8.68 | 7.78 | 5.08 |
| Race 1632×918 | 14,118 | 33.92 / 39.98 | 10.06 | 9.52 | 26.06 |

Times in milliseconds. These spans can overlap. Some arrive
late or repeat. Adding the columns or subtracting them from
wall time would not measure idle time. All three report the
same race checksum, `a49808942c21e415`. Each view has a
different camera path.

Of the 8,676 samples inside the application binary in the
first run, 2,189 have a leading ECS symbol, 817 animation,
and 1,200 one of the concurrent queue, async task, async
executor or Bevy task crates. The corresponding counts on
the bend are 1,998, 736 and 1,205 out of 7,928. The single
most frequent symbol is the lookup of animation curve
evaluators. Inlining and the lack of call stacks limit
attribution. These percentages exclude external libraries
and time asleep.

### Isolate scheduling before changing quality

The [native Bevy pipeline](https://docs.rs/bevy/latest/bevy/render/pipelined_rendering/struct.PipelinedRenderingPlugin.html)
overlaps the main and rendering worlds between extractions.
[Task pool options](https://docs.rs/bevy/latest/bevy/app/struct.TaskPoolOptions.html)
control the global workers. The compute pool here has four.
In [Bevy's executor selection](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_ecs/src/schedule/executor/mod.rs)
the default native multithreaded build can run independent
systems concurrently. A sequential executor for a schedule
still permits parallel loops inside a system. D-128 found
high variance in the parallel path on constrained cloud CPUs.
The local GPU is a different constraint.

Keep the pipelined default as primary control. Measure
time waiting for previous GPU work separately and compare
one change at a time on the same small straight. Dispatch
the render schedule, the graph or extraction sequentially.
Compare combinations where justified. Check global pool
sizes and a serial pipeline as diagnostics. Avoid changing
the authoritative schedule, clipping motion, dropping draws
or submitting work farther ahead for a timing win. Repeat
a promising result in both orders at a second pose and
on the full trajectory. Require lower tail times at fixed
scene, no sustained full-size regression and inspect pixels
before retaining any change to the shared renderer. These
benchmarks cannot establish input-to-photon latency.

## Complete T2 trajectory through D-1287

Alternate A, B, B, A at 1920×1080 with the original 0.85
setting. A is the published `672137f` release. B includes
the local changes through D-1287. Its Git tree is
`1a31e33f405feebee44edb74c4957bd04a65f3db`. Both run
offline without a window or CPU profiling. There are 2,400
frames including the warm-up and captures, 2,264 timed
in each run. All use internal 1632×918, 2,287 meshes, the
same race digest `2a62476cae77818b` and the same camera
digest `06abb83af23a03c0`. Keep the effects present.

| Run | Opaque mean | Mean | p50 | p95 | p99 | Worst | Above 16.67 ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| A1 | 20.89 | 32.21 | 31.62 | 38.84 | 52.65 | 225.33 | 99.56% |
| B1 | 21.80 | 33.99 | 33.99 | 41.14 | 44.52 | 67.31 | 99.73% |
| B2 | 20.94 | 31.41 | 31.34 | 39.14 | 42.92 | 62.96 | 99.56% |
| A2 | 21.39 | 32.55 | 32.44 | 40.91 | 43.95 | 47.75 | 99.78% |

All four receipts fail the mean time check. Both B receipts
also identify the work as uncommitted. Neither mean nor p95
improves consistently in the two orders. The overall mean of
the means goes from 32.38 to 32.70 ms. Most new mechanisms
are optional and inactive here. This comparison covers the
combined defaults, not each option in isolation.

The comparator reports different bytes on frames 300 and
2,100 between A and B. Frames 900 and 1,500 are identical.
At 2,100 the smoke near the lower edge is visibly displaced.
Both repeats of each build match exactly on that frame,
with 139,351 pixels differing by more than one code between
builds. Frame 300 differs even across runs of A. There are
three pixels differing by more than one code between the two
A captures, eleven between the B captures and 348,890 to
348,894 between builds.

Keep B and restore the old particle consumer and emitter call
sites in an isolated diagnostic. Replay the 2,400 frames.
The camera and simulation digests match. Frames 900, 1,500
and 2,100 now match both A captures exactly. Frame 300
differs above one code at four pixels against A1 and seven
against A2, RGB RMS 0.00795 and 0.02169. This localises the
large image differences to [the new visual variation](34-particle-variation.md).
It does not explain the smaller repeat differences. This
additional run is a picture check.

## Dispatch and prior-frame wait

On the same executable for every setting, time entry to
exit of the existing off-screen fence, including its
callback registration, polling and short sleeps. Read its
latest sample at the end of each main update. The renderer
still waits for the previous submission. No profiling
interrupts in these runs.

In 440-frame screens at 544×306 on the straight, four
controls span 14.58–16.72 ms mean and 18.87–21.10 ms p95.
Changing the global compute pool to one, two or six workers
gives 31.43, 22.08 or 24.33 ms p95. Disabling the pipeline
gives 23.44. Giving the render graph, extraction or the
render schedule a sequential executor individually gives
22.18, 25.20 or 20.12. All three sequential give 20.76.
Only the render schedule alone merits a further test here.

Repeat in both orders, 720 frames including warm-up, first
the straight, then the bend in reverse treatment order and
finally a moving camera at full T2 output. A uses the
standard four compute workers. B changes only the executor
of `bevy::render::Render`. Both keep the same pool, task
parallelism within systems and pipeline. For each pose
the race and camera signatures agree. Each row gives the
two individual results, paired within the same order.

| Pose | A mean | B mean | A p95 | B p95 | A wait mean | B wait mean |
|---|---:|---:|---:|---:|---:|---:|
| Straight | 16.43 / 16.66 | 14.95 / 14.80 | 21.38 / 21.22 | 19.97 / 19.60 | 0.02 / 0.01 | 0.06 / 0.09 |
| Bend | 16.31 / 18.27 | 16.37 / 16.62 | 21.84 / 23.56 | 21.89 / 22.28 | 0.01 / 0.01 | 0.01 / 0.01 |
| Race | 32.70 / 30.36 | 29.55 / 28.26 | 40.98 / 36.67 | 36.40 / 33.75 | 17.40 / 17.93 | 16.89 / 17.12 |

Waiting for the previous frame is negligible on the small
views. At full output, the main update can overlap that
wait. In the first pair on the bend the p95 is marginally
higher. GPU timings also move, even at unchanged settings.
Repeat on the complete moving path before deciding on an
option. Keep the four-worker default.

## Next GPU comparison

Use the unmodified ground source from D-1276 as the primary
control in one release executable. At the two fixed poses
remove a single part of the material, or replace its
forward lighting with unlit output for a cost bound.
Measure the repeated-grain alternative, pavement detail,
cloud and clump arithmetic, and the complete material.
Compare the existing [Bevy shadow filters](https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_light/src/lib.rs)
with the material unchanged. Keep the load guard,
simulation, camera, sample count and other passes.
These images intentionally differ. They identify where
to investigate, without treating disabled features as
an acceptable improvement.

### Partial fixed-pose measurements

The first shader replacements ran before embedded assets finished
loading and could leave the original shader active. Exclude those
runs. With the live shader and four ground materials checked, the
straight-pose control ranged from 27.46 to 36.26 ms mean frame time.
A single unlit run reached 24.26 ms. The two-pose series stopped
before completion. The variation in the control and the loss of
lighting both prevent treating this as a production gain. No
scheduling or lighting default changed as a result of this probe.
