---
type: Algorithm
title: Closed-form gaze calibration
description: Fits one person's map from what is read of their eyes to a point of the screen, as a ridge regression solved in one step from a few looks at known targets.
resource: https://github.com/smichea/osage/blob/main/packages/gaze/src/ridge.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [gaze, calibration, regression]
sources:
  - id: survey
    resource: https://github.com/smichea/osage/blob/main/research/14-gaze-tracking.md
    title: "osage research 14: gaze tracking, open-source algorithms for a gaze-driven crosshair"
  - id: park
    resource: https://arxiv.org/abs/1805.04771
    title: "Park et al., Learning to Find Eye Region Landmarks for Remote Gaze Estimation in Unconstrained Settings, ETRA 2018"
  - id: offset
    resource: https://arxiv.org/abs/1905.04451
    title: "Chen and Shi, Offset Calibration for Appearance-Based Gaze Estimation via Gaze Decomposition, WACV 2020"
  - id: emc
    resource: https://arxiv.org/abs/2603.12388
    title: "Zhang, Deployment-Oriented Session-wise Meta-Calibration for Landmark-Based Webcam Gaze Tracking, 2026"
  - id: own
    resource: "osage's own design, 2026-12-08"
    title: osage design
generated: { by: "claude-code/claude-fable-5-2", at: "2026-12-07T23:26:00Z" }
---

# Problem

Where the iris sits in the eye does not say where a person looks until it is known for that person: the line of sight is off the eye's axis by an angle of its own, the screen and the camera are wherever they are, and the person sits as they sit. A game cannot ask its player to train a network. It needs a calibration from a few looks, computed at once, alike in a browser and in a native client[^survey].

# Idea

Read each frame into a few numbers that describe the eye in the head, not the eye in the picture[^park]. Then fit a straight map from those numbers to the screen for this person, with a penalty that keeps the map tame when the looks are few (ridge regression)[^emc]. The whole of a calibration is one small linear solve[^own].

# Method

1. **Features of one eye.** Take the two corners of the eye, `a` and `b`, and the iris centre `c`, in the picture, with x scaled by the picture's width over its height. With `w = |b − a|`, `u = (b − a)/w` and `m = (a + b)/2`: along = `(c − m)·u / w`, across = `(c − m)·u⊥ / w`, lid = distance between the upper and lower lid, over `w`. Moving or turning the face in the picture's plane leaves the three unchanged.
2. **Features of a frame.** Both eyes' three numbers, then three products of the two eyes' means (along², along·across, across²): a look far to the side is not a straight line of the offset. An estimator may add the head: its forward axis, its roll, its place.
3. **Samples.** While the person looks at a target, pair each frame's features with the target's place on the screen. Leave out the first half second of each target, when the eye is still on its way, and the frames that cannot be read.
4. **Fit.** Centre each feature and divide it by its spread; centre the targets. Solve `(ZᵀZ + λ·n·I) W = Zᵀ(Y − ȳ)` by Cholesky, in 64-bit sums, with `n` the number of samples. A point is then `ȳ + Wᵀz`. A feature may be given a floor under its spread: one that hardly moved in the samples (the head of a person who sat still) is then divided by the floor, keeps a small `z`, and `λ` holds its weight near nought; without the floor its jitter is brought to unit spread like a signal, and the fit answers wildly the day the feature moves.
5. **λ.** Choose it among five values from 10⁻⁴ to 1 by leaving out one target at a time: the value whose fits miss the left-out targets least, each target weighing the same.
6. **One target.** A model of another day is moved by a constant: the mean of what it misses on a few frames of one known target. Most of what calibration gains is such a constant[^offset].

# Invariants

- A feature that never moved gets a weight of zero; two features that say the same do not break the solve.
- The model is a few dozen numbers and survives being written as JSON.
- The same samples give the same model on every machine: sums are in 64 bits and in the samples' order.

# Cost

For `f` features and `n` samples: `n·f²` to build the system and `f³` to solve it, five times the number of targets when λ is chosen. With 15 features and 500 samples, well under a millisecond a fit. Applying a model is `f` multiplications a frame.

# Failure modes

- A calibration made with a still head has not seen what a moved head does. Head features are then fitted to noise, and the map is wrong once the head moves. Calibrating while the head moves, or leaving the head out, are the two ways round.
- Fewer than three targets say too little: the fit is refused.
- A straight map cannot follow the eye to the edge of a wide screen as well as near its middle.

# Alternatives

Adapting a network by gradient steps needs a training framework on the client and thousands of steps[^survey]. A model of the eyeball fitted to the landmarks needs no calibration targets but is several degrees worse at webcam range[^survey]. A support-vector regression on the same features is what the landmark method above used[^park].

# Oracle

[The gaze bench](/oracles/gaze-bench.md) scores this calibration at 5, 9 and 13 targets for every estimator, and from an earlier session with none and with one.

# Reuse

Anything that turns a few per-user samples into a map: a head pointer, a controller's dead zone, a tablet's pen.

[^survey]: osage research 14: gaze tracking, open-source algorithms for a gaze-driven crosshair
[^park]: Park et al., Learning to Find Eye Region Landmarks for Remote Gaze Estimation in Unconstrained Settings, ETRA 2018
[^offset]: Chen and Shi, Offset Calibration for Appearance-Based Gaze Estimation via Gaze Decomposition, WACV 2020
[^emc]: Zhang, Deployment-Oriented Session-wise Meta-Calibration for Landmark-Based Webcam Gaze Tracking, 2026
[^own]: osage design
