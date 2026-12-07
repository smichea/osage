# 14 — Gaze tracking: open-source algorithms for a gaze-driven crosshair

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

Survey date: **2026-12-07**. Question: to move a crosshair on the screen to where the user looks, which open-source gaze-estimation algorithms exist, how do they work, how accurate and how cheap are they, and what can osage borrow from them to build a better one? This is a dated snapshot of the state of the art, not a decision: the direction osage takes is recorded in the [decision log](../design/decisions.md) when it is taken.

Method: every algorithmic claim below was checked on the survey date against a primary source — the paper (arXiv), the code repository, or the official documentation; the sources are listed at the end. Items marked *unverified* could not be confirmed from a primary source. Accuracy figures are those the authors report; they are not comparable across papers unless the protocol matches (dataset, calibration budget, screen distance).

## The experience osage wants

A crosshair that sits where the user looks, on any client: the browser client (three.js) and the native client (Bevy) ([README](../README.md)). The accessible input is the ordinary webcam — no special hardware — so the algorithm is *remote* (appearance-based) gaze estimation from a face video. Two defaults follow from the engine's rules: camera frames stay on the device (a mechanism, not a policy — [AGENTS.md](../AGENTS.md) rule 5), and the algorithm must scale down to old hardware (goal G2, [research/00](00-synthesis.md)).

A headset with built-in eye tracking is a second path: the [OpenXR `XR_EXT_eye_gaze_interaction`](https://registry.khronos.org/OpenXR/specs/1.1/man/html/XR_EXT_eye_gaze_interaction.html) instance extension exposes gaze direction to any OpenXR runtime, so osage's native client can consume it where a headset provides it and fall back to the webcam elsewhere. This survey focuses on the webcam path, the one that reaches "any client".

## Two families, five algorithm lines

Gaze estimation splits into **hardware** tracking (infrared illumination plus a camera close to the eye, pupil–corneal reflection) and **remote** tracking (an ordinary webcam, the face at arm's length). osage's first experience is remote. Within remote, the open-source landscape has five lines, oldest to newest:

1. **Pupil–corneal reflection (PCCR) + geometric calibration** — the classical method, open-sourced by the eye-tracker vendors.
2. **Appearance-based deep learning (CNN)** — the accuracy frontier, from GazeCapture to 2026's lightweight models.
3. **Landmark / geometric regression** — the lightweight, interpretable, privacy-friendly line.
4. **Hybrid + personalization** — the current frontier for screen use: a small network adapted per user with a few calibration samples.
5. **Hardware / standard paths** — OpenXR and open hardware, for completeness.

### 1. PCCR + geometric calibration

**How it works.** An infrared lamp makes a glint on the cornea; the pupil is a dark blob. The vector between pupil centre and glint, plus eye geometry, gives the gaze direction. Because that vector maps to a screen point differently for every eye and camera, the device is *calibrated*: the user looks at known points and a polynomial or elliptical model is fitted from those samples.

**Open implementations.**

- **Pupil Labs** ([pupil-labs/pupil](https://github.com/pupil-labs/pupil), LGPL-3.0, active — last push 2026-11-16, ~1.7k stars): an open-source eye-tracking platform; the Pupil Core hardware is open and hackable, the software is Python + C++. The reference open hardware tracker.
- **PyGaze** ([esdalmaijer/PyGaze](https://github.com/esdalmaijer/PyGaze), ~770 stars): a cross-platform Python toolbox for eye-tracking experiments, driving commercial and open trackers.
- **optimeyes** ([LukeAllen/optimeyes](https://github.com/LukeAllen/optimeyes), MIT, ~190 stars): webcam pupil tracking and gaze estimation in Python + OpenCV — a PCCR-style approach on an ordinary webcam.

**Strengths.** Sub-degree accuracy with the right hardware; interpretable; no training data.
**Limits.** Needs infrared illumination and a near-eye camera (hardware); sensitive to lighting and to per-user calibration; the geometric model is per-user. At webcam arm's length the pupil and glint are a few pixels, which is why the remote line moved to appearance and landmark methods.

### 2. Appearance-based deep learning (CNN)

**How it works.** A convolutional network maps the appearance of the eyes (and often the face) to a gaze direction or a screen point, learned from large labelled datasets. No geometric model, no per-user calibration in principle.

**Milestones.**

- **iTracker / GazeCapture** — ["Eye Tracking for Everyone"](https://arxiv.org/abs/1606.05814) (Krafka et al., 2016): GazeCapture is the first large-scale dataset, 1450+ people, ~2.5M frames. iTracker, a CNN, reaches **1.71 cm** prediction error on a phone without calibration and **1.34 cm** with calibration (2.53 / 2.12 cm on a tablet), at 10–15 fps on a modern mobile device. Code, data and models: gazecapture.csail.mit.edu.
- **L2CS-Net** — ["L2CS-Net: Fine-Grained Gaze Estimation in Unconstrained Environments"](https://arxiv.org/abs/2203.03339) (2022): a fine-grained model robust to occlusions (glasses, motion blur); the official PyTorch implementation ([Ahmednull/L2CS-Net](https://github.com/Ahmednull/L2CS-Net), ~540 stars) is a common base for deployment, including OpenCV DNN ports.
- **Open-domain lightweight model** — ["Real-time Appearance-based Gaze Estimation for Open Domains"](https://arxiv.org/abs/2603.26945) (2026): a MobileNet-based model that matches the state-of-the-art UniGaze-H while using **less than 1% of its parameters**, by augmenting eyeglasses, masks and lighting and reformulating gaze as multi-task learning (supervised contrastive, discretised label classification, eye-region segmentation). The key result for osage: accuracy no longer requires a big model.

**Strengths.** The best accuracy on unconstrained video; no per-user geometric model; runs on commodity hardware.
**Limits.** Needs large labelled datasets to train; inter-person anatomy limits a person-independent model (hence personalization, §4); a black box; reported errors are in centimetres on a screen at a fixed distance, so they bundle gaze angle and head pose.

### 3. Landmark / geometric regression

**How it works.** Detect facial landmarks (eye corners, iris centre, eyelid contours), normalise them, and regress gaze from the sparse geometry — no pixel appearance.

**Milestones.**

- **"Is Geometry Enough? An Evaluation of Landmark-Based Gaze Estimation"** ([arXiv 2603.24724](https://arxiv.org/abs/2603.24724), 2026; code [daniele-agostinelli/LandmarkGaze](https://github.com/daniele-agostinelli/LandmarkGaze)): a standardised pipeline over Gaze360, ETH-XGaze and GazeGene, training XGBoost, a holistic MLP and a siamese MLP (binocular geometry). Finding: landmark models are *worse within-domain* (landmark-detector noise) but their **cross-domain generalisation is comparable to a ResNet18 baseline**. The authors conclude that "sparse geometric features encode sufficient information for robust gaze estimation, paving the way for efficient, interpretable, and privacy-friendly edge applications."
- **WebGazer.js** ([brownhci/WebGazer](https://github.com/brownhci/WebGazer)): a browser library that infers gaze from an ordinary webcam. It runs entirely client-side, uses TensorFlow.js FaceMesh features, and trains a **ridge regression** (`src/ridgeReg.mjs`, `src/ridgeWeightedReg.mjs`) from eye features to screen position, **self-calibrating from the visitor's clicks and cursor trail**; a **Kalman filter** smooths the output. Open source since 2016; official maintenance ended 2026-02-24, community support continues.

**Strengths.** Lightweight (runs where a CNN struggles); interpretable; privacy-friendly (geometry, not pixels); WebGazer proves the browser + self-calibration pattern works.
**Limits.** Accuracy below the CNN frontier within-domain; depends on the landmark detector's quality; WebGazer is no longer maintained.

### 4. Hybrid + personalization — the frontier for a screen crosshair

**How it works.** Combine a compact appearance/geometry model with **per-user adaptation**: a few calibration samples personalise the model, and the model is corrected for head pose and for the narrow range of a screen task.

**Milestones.**

- **WebEyeTrack** — ["WEBEYETRACK: Scalable Eye-Tracking for the Browser via On-Device Few-Shot Personalization"](https://arxiv.org/abs/2508.19544) (2025; code [RedForestAi/WebEyeTrack](https://github.com/RedForestAi/WebEyeTrack), npm + PyPI): a lightweight CNN predicting the (x,y) screen gaze point, with **model-based head-pose estimation** and **on-device few-shot learning from as few as nine calibration samples (k < 9)**. It reports **2.32 cm** error on GazeCapture and **2.4 ms** inference on an iPhone 14, with Python (TF/Keras) and JavaScript/TypeScript (TF.js) versions. The closest published system to osage's target: browser, webcam, few-shot, real-time.
- **Few-Shot Adaptive Gaze Estimation** ([arXiv 1905.01941](https://arxiv.org/abs/1905.01941), ICCV 2019): personalising a gaze network from few calibration samples, because inter-person anatomy limits person-independent models.
- **Long-duration screen viewing is a distinct regime** — ["Adapting Appearance-Based Gaze Estimation to Narrow-Range, Long-Duration Screen Viewing"](https://arxiv.org/abs/2610.11036) (2026): on 140 long recordings with synchronized eye tracking, gaze stays near screen centre, head motion is limited and **calibration drift accumulates**. A proposed **differential-gaze model** was the only static method that significantly beat a per-recording mean-gaze baseline, and it agreed best with reference fixations and saccades. Lesson: for a crosshair used for minutes, model the *change* in gaze, not the absolute angle, and handle drift.

**Strengths.** Where accuracy meets usability: few-shot personalization removes the per-user calibration burden; head-pose awareness removes the main error source; differential modelling suits long screen sessions.
**Limits.** Few-shot adaptation needs a calibration moment; the published numbers are still ~2 cm, i.e. ~2° at arm's length (*unverified* conversion — see Open questions).

### 5. Hardware / standard paths (for headsets)

- **OpenXR `XR_EXT_eye_gaze_interaction`** (Khronos, [registry](https://registry.khronos.org/OpenXR/specs/1.1/man/html/XR_EXT_eye_gaze_interaction.html)): an instance extension exposing gaze direction and sample time to any OpenXR application. osage's native client can read headset gaze through it where available.
- **Pupil Labs** (§1): open hardware for research and prototyping.

These matter to osage's mixed-world goal (G6), but the webcam path is what reaches every client, so the algorithm work below targets it.

## Datasets behind the methods

| Dataset | Source | What it gives |
| --- | --- | --- |
| GazeCapture | [arXiv 1606.05814](https://arxiv.org/abs/1606.05814) | 1450+ people, ~2.5M phone frames; the benchmark iTracker and WebEyeTrack report on |
| MPIIGaze | [arXiv 1711.09017](https://arxiv.org/abs/1711.09017) | real-world laptop gaze + a deep appearance-based baseline |
| ETH-XGaze | [arXiv 2007.15837](https://arxiv.org/abs/2007.15837) | extreme head pose and gaze variation |
| Gaze360 | [arXiv 1910.10088](https://arxiv.org/abs/1910.10088) | physically unconstrained gaze in the wild |

Training osage's own model on these raises data-terms questions; the maintainer's direction for this survey is to draw inspiration from the state of the art rather than reuse code or data, so the terms are noted here as an open question, not settled.

## What the state of the art says about osage's crosshair

Reading the five lines together, for a webcam crosshair that must work on any client:

1. **Accuracy is no longer the bottleneck — personalization is.** A person-independent model is limited by eye anatomy ([1905.01941](https://arxiv.org/abs/1905.01941)); the systems that feel good adapt per user with a handful of samples (WebEyeTrack, k < 9). osage should treat calibration as part of the experience, not an obstacle.
2. **Head pose is the main error source.** WebEyeTrack's head-pose estimation and the narrow-range paper's drift analysis point the same way: a crosshair must be head-pose-aware and drift-corrected.
3. **Small models are enough.** <1% of UniGaze-H's parameters match it ([2603.26945](https://arxiv.org/abs/2603.26945)); landmark geometry matches a ResNet18 cross-domain ([2603.24724](https://arxiv.org/abs/2603.24724)). This fits osage's "any hardware" goal and the browser client.
4. **Long screen sessions are a different regime.** Model differential gaze and drift, not absolute angle ([2610.11036](https://arxiv.org/abs/2610.11036)).
5. **The browser pattern is proven.** WebGazer (client-side, self-calibrating) and WebEyeTrack (TF.js, few-shot) show a webcam crosshair can run entirely on the client — which is also osage's privacy default.
6. **Robustness is a training-time problem.** Glasses, masks and lighting are handled by augmentation and multi-task objectives ([2603.26945](https://arxiv.org/abs/2603.26945)), not by a smarter inference.

## A better algorithm for osage — a sketch, not a decision

No single published system does all of this; the opportunity is to combine the proven parts into one pipeline that fits osage's clients and rules. Sketch:

1. **Landmarks + eye crops.** Run [MediaPipe Face Landmarker](https://developers.google.com/mediapipe/solutions/vision/face_landmarker) (478 3D landmarks including the iris, 52 blendshapes, Apache-2.0, runs on Web/Android/iOS/Python/Flutter) for geometry, and crop the eye region for appearance. MediaPipe gives no gaze direction itself — that is the part osage computes.
2. **Head pose.** Estimate head pose from the landmarks (or model-based, as WebEyeTrack does) and feed it to the regressor, so gaze is predicted relative to the head, not the camera.
3. **Hybrid regressor.** A MobileNet-scale network on the eye crop plus the normalised landmark geometry, in the spirit of [2603.24724](https://arxiv.org/abs/2603.24724) (geometry is enough) and [2603.26945](https://arxiv.org/abs/2603.26945) (small model, robust augmentation). Predict a *differential* gaze update, per [2610.11036](https://arxiv.org/abs/2610.11036).
4. **Few-shot personalization + self-calibration.** Adapt on-device from ~9 calibration samples (WebEyeTrack) and keep adapting from the user's clicks and fixations (WebGazer's self-calibration), so drift is corrected continuously.
5. **Smoothing with uncertainty.** A Kalman filter (WebGazer) or the [1 € filter](https://doi.org/10.1145/2207676.2208639) (Casiez et al., CHI 2012) for the crosshair, weighted by the model's uncertainty — uncertainty distillation is an active topic ([arXiv 2607.20072](https://arxiv.org/abs/2607.20072)).
6. **Screen mapping.** Map gaze angle to a screen point with the camera-to-screen geometry; this is where a dedicated calibration (screen distance, camera intrinsics) earns its accuracy.
7. **Two runtimes, one model.** Browser: TensorFlow.js / WebGPU or ONNX-web. Native Rust: [ort](https://crates.io/crates/ort) (ONNX Runtime 1.31 wrapper, MIT OR Apache-2.0, 2.0.0-rc active 2026-10) or [tract-onnx](https://crates.io/crates/tract-onnx) (pure Rust, MIT OR Apache-2.0, 0.23 active 2026-11). Export one model, run it on both.

**Oracle.** The repo's rule is that work is proven by an oracle. For gaze, the oracle is a measurement: crosshair error in centimetres and degrees against a ground truth (a synchronized eye tracker, or a calibrated dot-target task), at a stated screen distance, on a stated set of users, plus a latency budget on the lowest-end client. That number — not a demo — is what "better" means here.

## Open questions

- **Accuracy target.** What crosshair error feels "on target"? A UI target of ~2–4° of visual angle suggests ~1° accuracy; the published webcam systems are ~1.3–2.3 cm (*unverified* degree conversion — at a 57 cm viewing distance, 1 cm ≈ 1°, since tan(1°)·57 cm ≈ 1.0 cm).
- **Training data.** Whether osage trains on GazeCapture/MPIIGaze/ETH-XGaze/Gaze360 or collects its own; the terms of each are an open question.
- **Screen geometry.** How to get camera-to-screen geometry without dedicated hardware (screen distance, intrinsics), and how much of the error that removes.
- **Shared screens.** Multiple viewers, one crosshair — out of scope for the first experience, but it shapes the data model.
- **Headset gaze.** Whether the native client should also consume OpenXR eye gaze, and how the two sources merge.

## Sources

Checked on 2026-12-07 against the paper, repository or documentation named.

- Eye Tracking for Everyone (GazeCapture, iTracker) — arXiv 1606.05814; gazecapture.csail.mit.edu
- L2CS-Net: Fine-Grained Gaze Estimation in Unconstrained Environments — arXiv 2203.03339; github.com/Ahmednull/L2CS-Net
- Real-time Appearance-based Gaze Estimation for Open Domains — arXiv 2603.26945
- Is Geometry Enough? An Evaluation of Landmark-Based Gaze Estimation — arXiv 2603.24724; github.com/daniele-agostinelli/LandmarkGaze
- Adapting Appearance-Based Gaze Estimation to Narrow-Range, Long-Duration Screen Viewing — arXiv 2610.11036
- WEBEYETRACK: Scalable Eye-Tracking for the Browser via On-Device Few-Shot Personalization — arXiv 2508.19544; github.com/RedForestAi/WebEyeTrack
- Few-Shot Adaptive Gaze Estimation — arXiv 1905.01941
- MPIIGaze: Real-World Dataset and Deep Appearance-Based Gaze Estimation — arXiv 1711.09017
- ETH-XGaze — arXiv 2007.15837
- Gaze360: Physically Unconstrained Gaze Estimation in the Wild — arXiv 1910.10088
- Factor-Informed Uncertainty Distillation for Gaze Estimation — arXiv 2607.20072
- WebGazer.js — github.com/brownhci/WebGazer (ridge regression + Kalman, self-calibration; maintenance ended 2026-02-24)
- Pupil Labs Pupil — github.com/pupil-labs/pupil (LGPL-3.0, active)
- PyGaze — github.com/esdalmaijer/PyGaze
- optimeyes — github.com/LukeAllen/optimeyes (MIT)
- MediaPipe Face Landmarker — developers.google.com/mediapipe/solutions/vision/face_landmarker (478 landmarks, iris, blendshapes)
- OpenXR XR_EXT_eye_gaze_interaction — registry.khronos.org/OpenXR/specs/1.1/man/html/XR_EXT_eye_gaze_interaction.html
- ort (Rust, ONNX Runtime) — crates.io/crates/ort (MIT OR Apache-2.0)
- tract-onnx (Rust, pure) — crates.io/crates/tract-onnx (MIT OR Apache-2.0)
- The 1 € Filter — Casiez et al., CHI 2012, doi:10.1145/2207676.2208639

*Unverified:* the degree conversions (cm → degrees at a given distance) are geometric approximations, not measured values; commercial eye-tracker accuracy figures were not checked against a primary source here.
