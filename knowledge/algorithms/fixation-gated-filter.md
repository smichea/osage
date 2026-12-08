---
type: Algorithm
title: Filter with two states
description: Steadies a stream of gaze points by averaging while the eye rests and forgetting at once when it jumps, so that the pointer is still on a target and prompt between targets.
resource: https://github.com/smichea/osage/blob/main/packages/gaze/src/filter.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [gaze, filter, signal]
sources:
  - id: spakov
    resource: https://homepages.tuni.fi/oleg.spakov/publications/Spakov_ETRA_12.pdf
    title: "Špakov, Comparison of Eye Movement Filters Used in HCI, ETRA 2012"
  - id: survey
    resource: https://github.com/smichea/osage/blob/main/research/14-gaze-tracking.md
    title: "osage research 14: gaze tracking, open-source algorithms for a gaze-driven crosshair"
  - id: own
    resource: "osage's own design, 2026-12-08"
    title: osage design
generated: { by: "claude-code/claude-fable-5-2", at: "2026-12-07T23:26:00Z" }
---

# Problem

A gaze estimated from a webcam shakes by a centimetre or more from frame to frame. Averaging steadies it and makes it late: after the eye jumps to another target, an average is still on its way for as long as it is. A filter that is steady enough is too slow, and one that is quick enough shakes.

# Idea

The eye does two things: it rests, and it jumps. What matters is to tell which, and the smoothing itself can stay simple[^spakov]. While the eye rests, average over a long window. When it jumps, forget the window and start again where it landed[^survey].

# Method

Keep the samples of the present rest, the present answer, and an estimate of the noise: a running mean of the squared distance from each resting sample to the answer.

1. **Threshold.** A jump is a distance from the answer greater than `max(minJump, noiseGain · √noise)`: never less than a floor, and more when the tracker is noisy.
2. **A near sample** joins the rest. Drop the samples older than the window. The answer is their mean weighted by a triangle: the newest weighs most, a sample at the window's end nothing. Update the noise.
3. **A far sample** is held back, and the answer does not move: one frame may be a landmark gone wrong.
4. **A second far sample, near the first,** is the eye elsewhere: the rest becomes those two samples, and the answer their mean. The jump is followed one frame late.
5. **A far sample followed by a near one** was an outlier: it is dropped.
6. **A frame that cannot be read** gives the last answer again, marked stale. After half a second of those, everything is forgotten, and the next sample starts a new rest.

The bench uses a window of 400 ms, a floor of 1.5 cm on the screen and a gain of 3.5[^own].

# Invariants

- The answer never moves on a single far sample.
- A stale answer is told apart from a fresh one: what shows it decides whether to hide the pointer.
- The noise estimate outlives a jump: it is the tracker's, not the place's.

# Cost

A few dozen samples kept, and a loop over them a frame.

# Failure modes

- A jump shorter than the threshold is taken for noise and averaged in: the answer slides to the new place over the window. With a webcam's noise the threshold is several degrees, so small jumps are not seen.
- The eye following a moving thing is neither resting nor jumping; the filter lags it by about a third of the window.
- At 30 frames a second the one frame of doubt is 33 ms of lateness on every jump.

# Alternatives

A Kalman filter with a constant-velocity model ranks among the worst in the comparison this follows[^spakov]. The 1 € filter trades shake against lateness with speed, on two settings that depend on the signal's unit[^survey]. Neither tells a jump from noise.

# Oracle

[The gaze bench](/oracles/gaze-bench.md) reports precision with the filter off and on for every estimator, and the tests of the package check that a rest is steadied, a jump followed within two frames, and one wild sample ignored.

# Reuse

Any pointer driven by a noisy estimate of something that rests and jumps: a head pointer, a hand tracked by a camera.

[^spakov]: Špakov, Comparison of Eye Movement Filters Used in HCI, ETRA 2012
[^survey]: osage research 14: gaze tracking, open-source algorithms for a gaze-driven crosshair
[^own]: osage design
