# 14 — Gaze tracking: open-source algorithms for a gaze-driven crosshair

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

Survey date: **2026-12-07**, revised the same day after a second pass (see [Revision](#revision-of-2026-12-07-second-pass)). Question: to move a crosshair on the screen to where the user looks, which open-source gaze-estimation algorithms exist, how do they work, how accurate and how cheap are they, and what can osage borrow from them? This is a dated snapshot of the state of the art, not a decision: the direction osage takes is recorded in the [decision log](../design/decisions.md) when it is taken.

Short answer: **a webcam's gaze designates, it does not aim.** The validated floor for an ordinary webcam on a desktop screen is about 2° in the wild, the published open systems are at 3–8°, and no shipped product found locks a crosshair to raw gaze — even with infrared trackers. What the sources support is a hybrid: gaze picks a region or a target, head or mouse refines, a button confirms.

Method. Nothing here was measured by osage: every figure is the one its source reports, under the conditions that source states, and figures are not comparable across papers unless the protocol matches (dataset, calibration budget, viewing distance). The first pass worked from arXiv abstracts and repository metadata; the second pass re-read the body of the papers, the licence files and the registries. *Unverified* marks what was seen only through a search summary, a secondary source or an unreachable page. *Inference* marks reasoning of this note — including every centimetre-to-degree conversion — rather than a statement of a source.

## Revision of 2026-12-07 (second pass)

The first version of this note cited sources that all exist — its eleven arXiv identifiers, its crate versions and licences are right — but drew conclusions its sources do not support. What this revision changes:

- **Accuracy.** "~2 cm, i.e. ~2° at arm's length" read phone and tablet results (GazeCapture, held at about 25–40 cm) as desktop results. On webcams the same papers report 4.6–8.7 cm. The "~1°" working target is below every validated webcam result.
- **"Accuracy is no longer the bottleneck"** is withdrawn: the cited papers say the opposite.
- **Classification.** Pupil, PyGaze and optimeyes are not pupil–corneal-reflection (PCCR) implementations; WebGazer regresses on eye-patch pixels, not on landmarks.
- **"Differential gaze"** ([2610.11036](https://arxiv.org/abs/2610.11036)) was misread: the model predicts displacement from labelled anchor frames, offline; it is not a frame-to-frame update and the paper has no drift analysis.
- **MediaPipe** does give a gaze-related signal (the `eyeLook*` blendshapes); its accuracy is unpublished.
- **Smaller points:** L2CS-Net's robustness to glasses and blur is not in its paper; WebEyeTrack's "k < 9" is a typo for k ≤ 9; OpenXR exposes a gaze *pose* to applications; "few-shot removes the calibration burden" overstated — it reduces it to a handful of labelled samples.
- **Added:** validation studies and the accuracy floor, the models and calibration methods the first pass missed, head pose as a pointer, dataset licence terms, synthetic data, interaction design, filtering and latency, runtime constraints, privacy and fairness.
- **The sketch** is reordered into phases that start with the measurement oracle and a hybrid pointer, and defer training a network.

## The experience osage wants

A pointer driven by where the user looks, on any client: the browser client (three.js) and the native client (Bevy) ([README](../README.md)). The accessible input is the ordinary webcam — no special hardware — so the algorithm is *remote* gaze estimation from a face video. Two defaults follow from the engine's rules: camera frames stay on the device (a mechanism, not a policy — [AGENTS.md](../AGENTS.md) rule 5), and the algorithm must scale down to old hardware (goal G2, [research/00](00-synthesis.md)).

The first version of this note stated the experience as "a crosshair that sits where the user looks". The sections on [accuracy](#what-a-webcam-reaches) and [interaction](#interaction-nobody-ships-a-gaze-locked-crosshair) show why that wording should not be taken literally.

A headset with built-in eye tracking is a second path, native only: see [Runtimes](#runtimes).

## What a webcam reaches

**Phone figures are not desktop figures.** GazeCapture is a dataset of phones and tablets whose paper fixes no viewing distance ([PDF 1606.05814](https://arxiv.org/pdf/1606.05814)). At 30 cm, 1 cm subtends about 1.9°; at 60 cm, about 0.95° (*inference*, plain trigonometry). iTracker's 1.71 cm and WebEyeTrack's 2.32 cm on GazeCapture are therefore roughly 3–4.5°, not 2°. A later smartphone study converts prior phone work to 2.44–3° ([Valliappan et al., Nature Communications 2020](https://www.nature.com/articles/s41467-020-18360-5)), and FAZE reports 3.18° on GazeCapture after personalization ([1905.01941](https://arxiv.org/abs/1905.01941)).

**On webcams the open systems are at several centimetres.** WebEyeTrack's own Table 1 reports 4.56 cm on MPIIFaceGaze (laptop webcams), 7.53 cm on EyeDiap, and on Eye of the Typer — twenty-minute webcam sessions with a Tobii reference — 7.24 cm at the start and 8.72 cm at the end, against 7.79 and 11.62 cm for WebGazer ([2508.19544, HTML](https://arxiv.org/html/2508.19544)). The 2026 MobileNet model reports 46.3 mm uncalibrated and 29.7 mm after five calibration points on its authors' benchmark ([2603.26945, HTML](https://arxiv.org/html/2603.26945)).

**Validation studies put the floor near 2°.**

| Study | Conditions | Accuracy |
| --- | --- | --- |
| [Kaduk et al.](https://pmc.ncbi.nlm.nih.gov/articles/PMC11289017/) (Labvanced vs EyeLink 1000) | lab, 19 participants without glasses, 60 cm, calibration of about five minutes (~120 points), virtual chin rest | 1.45° (EyeLink: 0.91°) |
| [2611.04946](https://arxiv.org/abs/2611.04946) (Chiasm, proprietary; authors affiliated with the vendor) | online, N = 505, free viewing distance | 2.39 cm, ≈ 2.28° at an assumed 60 cm |
| same paper, same protocol, 101 participants per group | Chiasm vs WebGazer | 2.18 cm vs 4.51 cm |
| [Saxena et al.](https://link.springer.com/article/10.3758/s13428-023-02190-6) (abstract only read) | 65 participants at home | 2.4° |
| [Zhang, Sugano, Bulling, CHI 2019](https://arxiv.org/pdf/1901.10906) | 20 participants, 30–180 cm, 60 calibration samples | appearance-based 2.3–3.1°; model-based 3.8–12.1°; Tobii EyeX 1.2° at 50 cm |

In the Chiasm study, three minutes of a task that encourages head movement cost a further 0.59 cm, and glasses lowered accuracy on every validation block. Whether Chiasm processes frames off the device is *unverified*.

**Why.** The offset between the optical and the visual axis (angle kappa) is person-specific, of the order of 5°, and invisible in the image ([Kar & Corcoran, 1708.01817](https://arxiv.org/pdf/1708.01817)). On academic benchmarks, person-independent models have plateaued near 3.7–4.0° within-dataset on MPIIFaceGaze and 5–7° cross-dataset ([Cheng et al., review and benchmark](https://arxiv.org/abs/2104.12668)); calibrated results on MPIIGaze cluster between 2.7° and 3.2° with 9–16 samples.

**Engineering target** (*inference*): ≤ 2° median after a short calibration with a still head, degrading towards 2.5–3° with head movement and glasses. No validated webcam system reaches 1° with a free head.

## Algorithm lines

### 1. Infrared and near-eye trackers (context, not the webcam path)

Pupil–corneal reflection (PCCR) is the classical hardware method: an infrared lamp makes a glint on the cornea, and the pupil-to-glint vector, calibrated per user, gives the gaze. It reaches sub-degree accuracy and needs infrared illumination and a camera that sees the eye large. The first version of this note listed three "open PCCR implementations"; none is one:

- **Pupil** ([pupil-labs/pupil](https://github.com/pupil-labs/pupil), LGPL-3.0) is a head-mounted tracker using dark-pupil detection and a glint-free 3D eye model — its paper says the algorithm "does not depend on the corneal reflection" ([1405.0006](https://arxiv.org/abs/1405.0006)). The repository's default branch last changed on 2025-05-30; the 2026-11-16 push is a bot branch.
- **PyGaze** ([esdalmaijer/PyGaze](https://github.com/esdalmaijer/PyGaze), GPL-3.0) is an experiment-programming layer over vendor trackers.
- **optimeyes** ([LukeAllen/optimeyes](https://github.com/LukeAllen/optimeyes), MIT) uses Haar cascades, gradient-based pupil centres relative to a face reference point and a least-squares screen mapping — no infrared, no glint, head held still.

### 2. Appearance-based models

A network maps the image of the eyes or the face to a gaze direction or a screen point.

- **iTracker / GazeCapture** ([1606.05814](https://arxiv.org/abs/1606.05814), 2016): 1450+ people, ~2.5M phone and tablet frames; 1.71 cm on a phone without calibration, 1.34 cm with; 2.53 / 2.12 cm on a tablet.
- **Full-face gaze / MPIIFaceGaze** ([1611.08860](https://arxiv.org/abs/1611.08860)), **AFF-Net** — 1.62 cm on phones and 2.30 cm on tablets on GazeCapture without calibration ([2103.11119](https://arxiv.org/abs/2103.11119)), so WebEyeTrack's 2.32 cm is not a frontier — and **EFE**, which predicts a 3D origin and direction from the raw frame and intersects the screen plane ([2305.05526](https://arxiv.org/abs/2305.05526)).
- **L2CS-Net** ([2203.03339](https://arxiv.org/abs/2203.03339), 2022; [code](https://github.com/Ahmednull/L2CS-Net), MIT): a ResNet-50 with per-angle classification and regression. Its weights are trained on Gaze360 and carry no stated licence.
- **UniGaze** ([2502.02307](https://arxiv.org/abs/2502.02307), 2025): masked-autoencoder pre-training on face images; UniGaze-H is a ViT-H. Code and weights are non-commercial ([licence](https://raw.githubusercontent.com/ut-vision/UniGaze/main/LICENSE.txt)). Its own ablation shows generic large backbones do worse than a ResNet-50.
- **Open-domain lightweight model** ([2603.26945](https://arxiv.org/abs/2603.26945), 2026): a 3.8M-parameter MobileNet "competitive with" the 632M-parameter UniGaze-H on the authors' benchmark, through augmentation (glasses, masks, lighting) and multi-task objectives. Its repository has no licence (*unverified*).

Capacity is not the lever (*inference*): small models match large ones, and what separates real-time systems is training data and calibration. For a screen point, three shapes exist: direct 2D regressors (simple, tied to the training device), 3D direction plus projection (device-independent, needs camera-to-screen geometry), and the middle way of [Cheng et al., CVPR 2025](https://arxiv.org/abs/2502.04074) — six learnable screen-pose parameters fitted from 10 labelled looks: 56.7 mm on MPIIGaze against 56.6 mm with a known pose (43.4 against 39.4 mm on EVE). That answers the first version's open question on screen geometry.

### 3. Landmark and geometric methods

Geometry yields good features and a poor estimator at webcam range.

- **Pure eye models, person-independent:** EyeTab back-projects the limbus ellipse — 6.88° on a tablet ([Wood & Bulling, ETRA 2014](https://perceptualui.org/publications/wood14_etra/)); OpenFace 2.0 casts a ray to an eyeball sphere — 9.10° on MPIIGaze, research-only licence ([paper](https://par.nsf.gov/servlets/purl/10099458)); OpenFace 3.0 moved to a learned model ([2506.02891](https://arxiv.org/abs/2506.02891)).
- **GazeML** ([Park et al., ETRA 2018, 1805.04771](https://arxiv.org/abs/1805.04771)) trains an eye-landmark detector on synthetic images only; landmarks normalised by eye width fed to an SVR reach 4.6° on MPIIGaze with 20 personal samples (4.9° with pupil-centre-minus-eye-corner vectors alone).
- **"Is Geometry Enough?"** ([2603.24724](https://arxiv.org/abs/2603.24724), 2026; code [LandmarkGaze](https://github.com/daniele-agostinelli/LandmarkGaze), no licence): landmark models are about twice worse than a ResNet18 within-domain (8.91° against 3.76° on GazeGene) and "comparable" cross-domain at 14–21° ([HTML](https://arxiv.org/html/2603.24724)). The first version read this as "geometry is enough"; the paper's own answer is narrower.
- **EMC-Gaze** ([2603.12388](https://arxiv.org/abs/2603.12388), 2026): landmark-only, with an encoder meta-trained *through* a closed-form ridge calibrator. After a 9-point calibration at about 100 cm: 5.79° overall, 2.92° with a still head (Elastic Net on the same landmarks: 4.45°). 944,423 parameters, 4.76 MB as ONNX, 12.58 ms per sample in Chromium with ONNX Runtime Web.
- **WebGazer.js** ([brownhci/WebGazer](https://github.com/brownhci/WebGazer), GPL-3.0-or-later): client-side, ridge regression, Kalman filter, self-calibration from clicks and cursor. It does *not* regress on landmarks: FaceMesh only locates two eye patches, and the regression runs on their pixels reduced to 10×6 greyscale ([src/util.mjs](https://github.com/brownhci/WebGazer/blob/master/src/util.mjs)). Official maintenance ended 2026-02-24; no successor is named.
- **Metric distance from the iris:** the horizontal iris diameter, 11.7 ± 0.5 mm, gives the distance to the camera with 4.3 % mean relative error by Google's own evaluation ([MediaPipe Iris](https://research.google/blog/mediapipe-iris-real-time-iris-tracking-depth-estimation/)).
- **MediaPipe `eyeLook*` blendshapes:** eight of the 52 blendshapes are per-eye look coefficients ([graph source](https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/cc/vision/face_landmarker/face_blendshapes_graph.cc)). No published accuracy was found for them as a gaze signal; it has to be measured.

The value of geometry (*inference*) is to supply eye-in-head features without training, which a small calibrated regressor absorbs together with kappa and the screen pose in one calibration.

### 4. Personalization and calibration

Inter-person anatomy limits person-independent models, so every system that works calibrates. The ladder, from the sources:

- **A constant offset first.** Looking at a single target and averaging the error over 1, 4, 8, 16 frames takes MPIIGaze from 4.5° to 3.7°, 3.2°, 3.0°, 2.9°, with forward passes only; multi-point calibration adds about 0.2° ([Chen & Shi, WACV 2020, 1905.04451](https://arxiv.org/abs/1905.04451)).
- **Richer schemes are dangerous with few samples.** In the same study, linear adaptation with 4–16 samples is *worse* than no calibration.
- **Person codes.** Six per-person values fitted by BFGS on a frozen network: 2.70° at k = 9 ([SPAZE, 1807.00664](https://arxiv.org/abs/1807.00664)), better than FAZE's 3.14°, whose adaptation takes 1000 gradient steps ([1905.01941](https://arxiv.org/abs/1905.01941)).
- **Regression on embeddings pays with about 100 samples**: 1.92 → 0.46 cm on a phone ([Google Research](https://research.google/blog/accelerating-eye-movement-research-for-wellness-and-accessibility/)).
- **WebEyeTrack** ([2508.19544](https://arxiv.org/abs/2508.19544); [code](https://github.com/RedForestAi/WebEyeTrack), MIT): a small CNN with model-based head pose and on-device few-shot learning from k ≤ 9 samples, in TF.js. Its README lists training on MPIIFaceGaze, EyeDiap, GazeCapture and Eye of the Typer; no weight licence is stated.
- **Anchors during the session.** [2610.11036](https://arxiv.org/abs/2610.11036) predicts displacement from 20 labelled anchor frames spread over a recording, evaluated offline with a 195 Hz machine-vision camera at 86 cm (1.780° → 1.616°). The usable lesson (*inference*): recurring calibration moments during use beat a frozen absolute regression.
- **Implicit calibration.** PACE collects pairs from ordinary mouse and keyboard interaction, with a validation layer that rejects those where gaze and cursor do not coincide: 2.56° ([record](https://ira.lib.polyu.edu.hk/handle/10397/64378)). EVE's GazeRefineNet corrects the person's offset from the screen content without labels: 3.48° → 2.49° ([2007.13120](https://arxiv.org/abs/2007.13120)). A game engine is the most favourable case (*inference*): it knows where its targets are.
- **Clicks alone do not stop drift.** WebEyeTrack reports that WebGazer's click self-calibration fails during uninterrupted tasks.

### 5. Head pose as a pointer

The first version treated head pose only as a correction of gaze. It is also a pointer. With dedicated sensors, head pointing is more exact and more tiring than gaze: 2.47 bits/s against 2.13 for gaze and 3.24 for the mouse, error rate 0.26 % against 1.53 % ([Hansen et al., ETRA 2018](https://www.yorku.ca/mack/etra2018.html)). The best design combines them: in "Look and Lean", gaze gives the coarse jump and a small head movement refines the cursor linearly, which cuts mean distance to target from 20.3 px to 8.0 px — on an infrared Tobii T60 ([Špakov, Isokoski, Majaranta, ETRA 2014](https://homepages.tuni.fi/oleg.spakov/publications/Spakov_ETRA_14a.pdf)). A webcam head pointer is not automatically good: the one ISO 9241-9 study found on a laptop webcam measures 0.65–0.85 bits/s against 2.30 for a touchpad ([Hassan, Magee, MacKenzie, HCII 2019](https://www.yorku.ca/mack/hcii2019.html)). With a single webcam, head and gaze come from the same landmarks and pose error leaks into gaze, hence an explicit eye-in-head decomposition. No study compares a webcam head pointer with a webcam gaze pointer directly; osage has to measure it.

## Open systems one can study

No recognised successor to WebGazer exists at the end of 2026.

| System | Licence | State | Published accuracy |
| --- | --- | --- | --- |
| [WebEyeTrack](https://github.com/RedForestAi/WebEyeTrack) | MIT (weights: none stated) | npm 0.0.2, little adoption | see above |
| [EyeGestures](https://github.com/NativeSensors/EyeGestures) | GPL-3.0 | active | none |
| [EyeTrax](https://github.com/ck-zhang/EyeTrax) | MIT | active | none |
| [GazeFollower](https://github.com/GanchengZhu/GazeFollower) | CC BY-NC-SA | active | *unverified* |
| [UnitEye](https://github.com/wgnrto/uniteye) (game-engine plug-in) | GPL-3.0, non-commercial weights | — | ~2.5 cm at 60 cm, sample size not stated |
| [OpenSeeFace](https://github.com/emilianavt/OpenSeeFace) | BSD-2-Clause, code and models | active | none; 66 landmarks, no iris |

"Maintained" does not mean "validated": none of the active open projects publishes an accuracy figure. No Rust crate for webcam gaze estimation and no Bevy plug-in was found on [crates.io](https://crates.io/search?q=gaze).

## Datasets and their licences

Every real-image gaze dataset read is non-commercial, and three name trained models explicitly.

| Dataset | Content | Licence read | Can back shipped weights? |
| --- | --- | --- | --- |
| GazeCapture ([1606.05814](https://arxiv.org/abs/1606.05814)) | 1474 subjects, phones and tablets, 2D point | research licence | No — names "models trained on dataset" ([LICENSE](https://raw.githubusercontent.com/CSAILVision/GazeCapture/master/LICENSE.md)) |
| Gaze360 ([1910.10088](https://arxiv.org/abs/1910.10088)) | 238 subjects, 3D direction | same text | No ([LICENSE](https://raw.githubusercontent.com/erkil1452/gaze360/master/LICENSE.md)) |
| ETH-XGaze ([2007.15837](https://arxiv.org/abs/2007.15837)) | 110 subjects, extreme poses | CC BY-NC-SA 4.0 + terms | No — commercial training and redistribution of parameters prohibited ([registration page](https://xgaze.ait.ethz.ch/)) |
| MPIIGaze / MPIIFaceGaze ([1711.09017](https://arxiv.org/abs/1711.09017)) | 15 subjects, laptops | CC BY-NC-SA 4.0 | No ([page](https://www.collaborative-ai.org/research/datasets/MPIIFaceGaze/)) |
| EVE ([2007.13120](https://arxiv.org/abs/2007.13120)) | 54 subjects, 4 views + screen | CC BY-NC-SA 4.0 + no distribution | No |
| RT-GENE, EYEDIAP, Columbia | lab | non-commercial | No |
| GazeGene (synthetic) | ~1M MetaHuman images | CC BY-NC-SA 4.0 + terms | No |
| UT Multiview, TabletGaze, Eye of the Typer | — | *unverified* | treat as all rights reserved |

No face-image gaze dataset under CC0 or CC BY was found (absence after a limited search, not proof of absence). The consequence goes beyond copyright (*inference*; fact-finding, not legal advice): whether weights are a derivative work is unsettled, but whoever downloads GazeCapture, Gaze360 or ETH-XGaze accepts a contract that restricts what they do with trained models. An MIT licence on a repository does not clean its weights. osage's rule that every shipped asset has a recorded source and licence ([CONTRIBUTING](../CONTRIBUTING.md#clean-sources), [manifest](../assets/manifest.toml)) cannot honestly record L2CS-Net's, WebEyeTrack's or UniGaze's weights — or a model distilled from them — as permissive. The defensible routes are three: data collected with a consent that covers training and release of weights, synthetic data from a generator whose licence covers its outputs, or written permission. These datasets remain usable as evaluation benches, by someone entitled to hold them, to produce a number and not an asset.

**Synthetic data.** Ready-made synthetic sets are non-commercial (GazeGene, FaceSynthetics, DigiFace-1M). [UnityEyes 2](https://github.com/alexanderdsmith/UnityEyes2) (ETRA 2025, MIT) renders the eye region only. Permissive building blocks for a full-face pipeline exist — Google's [GNM Head](https://github.com/google/GNM) (Apache-2.0, articulated eyeballs), FLAME 2023 Open (CC BY 4.0, *unverified*), MakeHuman CC0 assets — but no gaze dataset built on them was found. The synthetic-to-real gap is only quantified for the eye-crop era, about 8–11° on MPIIGaze (*unverified*), and calibration does not repair a domain gap.

## Interaction: nobody ships a gaze-locked crosshair

This was the first version's blind spot. The authors of MAGIC pointing (Zhai, Morimoto, Ihde, CHI 1999; [slides](https://www.cs.princeton.edu/courses/archive/fall08/cos436/Zhai/magic.pdf)) already list the problems of pointing with the eyes: imprecision of about 1° even with hardware, unintended selections (the "Midas touch"), and loading a perceptual organ with a motor task. Stellmach and Dachselt add that jitter can be filtered but the offset problem remains, and that every hybrid they test beats a plain gaze cursor — "gaze suggests, touch confirms" ([CHI 2012](https://mt.inf.tu-dresden.de/cnt/uploads/2012/12/2012-CHI-GazeSupportedSelection.pdf)). Tobii's public design guide for "Aim at gaze", written for infrared trackers, triggers aiming on a button and says the crosshair "does not constantly follow your gaze point but rather snaps to valid targets" ([guide](https://developer.tobii.com/pc-gaming/design-guidelines/explored-features/aim-at-gaze/)). Shipped games use gaze as a hint consumed on a button, as a slow camera modifier, or as an attention signal for the interface; visionOS draws a hover effect on the object, not a pointer; the one widely released webcam eye mechanic found uses blinks only ([Before Your Eyes](https://gamedeveloper.com/design/gone-before-you-blink-the-webcam-driven-gameplay-of-before-your-eyes)). Studies of gaze aiming in shooters find it worse than or equal to the mouse ([Velloso et al., CHI PLAY 2015](https://eprints.lancs.ac.uk/id/eprint/77353)).

The orders of magnitude explain the consensus. With consumer infrared trackers and 80 participants, Feit et al. (CHI 2017) recommend targets of 1.9 × 2.35 cm with filtering for robust interaction by 75 % of users, and find more than a sixfold variation between users (read from the [authors' slides](https://www.slideshare.net/slideshow/toward-everyday-gaze-input-accuracy-and-precision-of-eye-tracking-and-implications-for-design/75976708)). Extrapolating their sizing rule to webcam error (*inference*) gives targets of 6–14°: a 24-inch screen at 60 cm holds a grid of roughly 8 × 4 down to 3 × 2 reliably separable regions, and a 2–5° offset moves a raw crosshair by 76–189 pixels at 1080p. A webcam chooses *which region, or which of a few sparse targets* — not *where on the target*.

Designs that tolerate 2–5° (*inference*; none was tested with webcam-grade gaze): snapping to the most likely object when targets are spaced more than about twice the error, gaze warp with manual finish (MAGIC), gaze plus head refinement, a slow camera offset, gaze-aware interface over large zones, and selection by smooth pursuit, which correlates the eye's trajectory with moving objects without calibration ([Vidal et al., 2013](https://www.unibw.de/usable-security-and-privacy/publikationen/pdf/vidal2013chi.pdf/@@download/file/vidal2013chi.pdf)). A hybrid design also produces its own calibration samples: each confirmed selection is one.

## Filtering and latency

The first version named a Kalman filter and the [1 € filter](https://doi.org/10.1145/2207676.2208639) (Casiez, Roussel, Vogel, CHI 2012). The reference comparison on 60 Hz tracker data ranks Kalman and Savitzky–Golay among the worst and concludes that the key requirement is detecting the state of the signal, the rest can be simple: filters that suspend smoothing when a saccade starts have minimal delay ([Špakov, ETRA 2012](https://homepages.tuni.fi/oleg.spakov/publications/Spakov_ETRA_12.pdf)). Feit et al. recommend a weighted average with saccade detection and outlier correction. The Chiasm study gives the opposite warning: its authors read WebGazer's low sample-to-sample noise as over-smoothing, not stability. Uncertainty-weighted filtering, which the first version proposed, is evaluated by no source: [2607.20072](https://arxiv.org/abs/2607.20072) uses uncertainty to reject unreliable frames, and gaze uncertainty heads are often over-confident before probability calibration ([2501.14894](https://arxiv.org/abs/2501.14894)). No filter comparison exists on webcam-grade gaze.

A baseline filter follows (*inference*): reject invalid samples (blink, low landmark confidence) and hold the last output marked stale; an outlier gate; two states — long kernel during a fixation, flush and jump beyond a threshold; an adaptive threshold from recent noise. With about 1° of noise, that threshold cannot go below 3–4°, so small saccades are invisible — another reason fine aiming cannot come from webcam gaze.

Latency: 50–70 ms in total is reported as tolerable for foveated rendering and 80–150 ms as clearly harmful ([Albert et al., 2017](https://research.nvidia.com/publication/2017-09_latency-requirements-foveated-rendering-virtual-reality)). No source gives the threshold for a visible gaze pointer, nor a controlled measurement of webcam capture latency. A 30 fps camera sees a saccade as a jump of one or two frames, so saccade landing prediction is not practical at that rate (*inference*).

## Runtimes

**Browser.** [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker) (`@mediapipe/tasks-vision`, Apache-2.0) gives 478 3D landmarks including the iris, 52 blendshapes and a 4×4 head transform; its tasks run synchronously and belong in a Web Worker. TensorFlow.js has had no release since 4.22.0 in October 2024 ([releases](https://github.com/tensorflow/tfjs/releases)), which rules it out as a new dependency — and with it on-device back-propagation in the browser, since ONNX Runtime's training packages are deprecated (*unverified*). For a regressor of a few megabytes, `onnxruntime-web` on its WebAssembly provider is the sensible default; WebNN ships by default in no browser.

**Native Rust.** Face Landmarker has no official Rust API and no proven crate. The clean path (*inference*) is to convert the FaceMesh V2 weights to ONNX — the [model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf) states Apache-2.0 — recording source, converter version and output hash, and to rewrite in Rust the logic that lives in the graph and not in the weights: detector decoding, rotated region of interest, tracking loop with fallback to the detector, temporal smoothing, head transform. This is the largest work item of the whole pipeline. For inference, [ort](https://crates.io/crates/ort) (2.0.0-rc.15, wraps ONNX Runtime 1.31, MIT OR Apache-2.0) is the most complete, but has no stable 2.x and its default `download-binaries` feature fetches a prebuilt binary at build time, which `cargo deny` does not see. [tract](https://github.com/sonos/tract) (0.23.11) and [rten](https://github.com/robertknight/rten) (0.28.0), both MIT OR Apache-2.0, add only Rust code and compile to `wasm32`, which makes one implementation for both clients realistic. Whether they load the converted MediaPipe graphs is untested. "One model, two runtimes" guarantees identical weights, not identical results: preprocessing differs, hence a parity test between clients.

**Headsets.** The OpenXR [`XR_EXT_eye_gaze_interaction`](https://registry.khronos.org/OpenXR/specs/1.1/man/html/XR_EXT_eye_gaze_interaction.html) extension exposes a gaze pose to applications through the action system; most runtimes with eye-tracking hardware support it. WebXR has no eye-tracking API and visionOS does not pass gaze to applications, so the headset path is native only, behind the same interface as a webcam tracker: a timestamped ray and a validity flag.

## Privacy and fairness

"Frames stay on the device" is not the whole of it. The OpenXR specification itself calls eye data sensitive personal information. Video is not special-category biometric data under [EDPB Guidelines 3/2019](https://www.edpb.europa.eu/sites/default/files/files/file1/edpb_guidelines_201903_video_devices_en_0.pdf) unless processed to identify uniquely, but a gaze stream reveals identity, health and traits by inference ([Liebling & Preibusch, 2014](https://www.microsoft.com/en-us/research/wp-content/uploads/2016/02/eyetracking-privacy-cameraready.pdf)). On visionOS the application does not learn where the user looks until an explicit gesture ([Apple](https://www.apple.com/legal/privacy/data/en/eyes-hands)). For an engine that provides mechanisms (*inference*): a world receives coarse derived events rather than a raw gaze stream, every gaze-driven function has a path without gaze, and the client declares whether gaze assistance is active. A 2026 study documents accuracy gaps between ethnic groups of 0.85–1.54° within Gaze360 ([2604.10707](https://arxiv.org/abs/2604.10707)); glasses degrade every system measured.

## What the state of the art says about osage's pointer

1. **Accuracy is still the bottleneck, and calibration is the main lever on it.** A validated webcam system is at about 2°; open ones at 3–8°. Most of the calibration gain is a constant per-person offset.
2. **Head movement is a major error source for browser trackers, not the only one.** Image resolution of the eye, kappa and drift within a session matter as much; WebEyeTrack's error still grows by a fifth over twenty minutes with head-pose modelling.
3. **Small models are enough in capacity** — which does not make them accurate enough: parity between small and large holds at 3–5 cm.
4. **Sessions drift.** Recurring calibration during use, from events the application owns, is what the sources support; a frame-to-frame differential model is not.
5. **The browser pattern is proven for feasibility and privacy**, not for crosshair accuracy.
6. **Robustness is a training-time problem** (augmentation, auxiliary objectives) — and training data with usable terms is what is missing.
7. **The interaction decides.** With 2–5° of error the question is not "which algorithm puts a crosshair where the user looks" but "what can a coarse, slow, biased signal decide, and what finishes the gesture".

## A roadmap for osage — a sketch, not a decision

The first version proposed seven steps: landmarks and eye crops, head pose, a hybrid regressor with a differential output, few-shot personalization with click self-calibration, Kalman or 1 € smoothing weighted by uncertainty, screen mapping, and one model on two runtimes. The shape is the one WebEyeTrack, UnitEye, EyeTrax and EMC-Gaze adopted; the order was wrong — it began with a model's architecture, reached measurement last, and never questioned the interaction.

| First-version step | Verdict | Revision |
| --- | --- | --- |
| 1. MediaPipe landmarks + eye crops | keep in the browser; redo natively | Web Worker; measure `eyeLook*` and landmark loss; ONNX conversion and graph rewrite for Rust |
| 2. Head pose | keep and widen | eye-in-head decomposition; distance from the iris; the head is also a relative pointer |
| 3. Hybrid regressor, "differential" output | defer; drop the differential wording | start from geometric features and a calibrated regressor; an own network only with own data |
| 4. Few-shot + click self-calibration | right priority, wrong mechanism | closed form: one-point offset, then affine or person code at ~9 points, ridge beyond ~100; validated implicit samples |
| 5. Kalman or 1 €, uncertainty-weighted | replace | two-state filter gated by fixation detection, outlier rejection |
| 6. Screen mapping by camera-to-screen geometry | under-specified | merge into step 4: screen pose learned from the same ~10 looks |
| 7. Two runtimes, one model | holds for the regressor only | `onnxruntime-web` on WebAssembly, not TF.js; `tract` or `rten` natively; parity test |

Revised phases:

| Phase | Build | Measure | Decision on exit |
| --- | --- | --- | --- |
| 0. Measurement bench | dot-target task in two blocks in the browser client; timestamped log; latency rig; three baselines without gaze weights | accuracy, precision (filter on and off), data loss, drift, latency, per slice | do the baselines reach 2–3° with a still head? does the CPU cost hold on the lowest tier? |
| 1. Hybrid pointer | gaze designates a region or a target, head or mouse refines, a button confirms; closed-form calibration ladder; two-state filter | selection success and time against mouse and head alone; drift over twenty minutes; calibration failure rate | does gaze add something head alone does not? |
| 2. Native parity | documented ONNX conversion of FaceMesh V2; landmark pipeline in Rust; `tract` or `rten`; OpenXR gaze behind the same interface | numerical parity browser–native on identical frames; per-frame budget | compile that Rust pipeline to `wasm32`, or keep MediaPipe in the browser |
| 3. Learned model (conditional) | synthetic pipeline on permissive building blocks and own consented collection; small network meta-trained through the ridge | gain on the phase 0 oracle; slices for glasses, device, demographics | does the gain justify the cost of the data and its governance? |

**Phase 0 baselines** need no gaze weights and so raise no licence question: head pose alone as a relative pointer; the `eyeLook*` blendshapes through a ridge; eye-in-head geometric features (iris centre minus eye corner, normalised by eye width, plus pose) through a ridge or an Elastic Net. Calibration budgets to report: zero, one point, nine points, about a hundred frames.

**Closed-form personalization** needs no training framework on the client, is re-implemented identically in TypeScript and Rust, and leaves the shipped asset's hash intact — the per-user state is a small local matrix (*inference*).

**Drop:** the gaze-locked crosshair as the first experience; TensorFlow.js as a new dependency; on-device gradient adaptation; Kalman as the default smoother; the "differential update" as worded; any reuse or distillation of weights trained on research-only data. **Defer:** shared screens, uncertainty-weighted filtering, GPU delegates and WebNN, saccade landing prediction, refinement from screen content until the plain offset is exploited.

**Risks.** The accuracy floor: if the phase 0 baselines stay above 3–4° with a free head, gaze reduces to a region and attention signal and the head carries the pointing — acceptable only if the interaction was designed for it. Licences: the shortcut through existing "MIT" weights is tempting and incompatible with the asset manifest. The native port, heavier than the rest of the pipeline. Latency, measured by nobody for this pipeline. Glasses and landmark loss, drift within a session, and fairness across groups.

**Oracle.** The repository's rule is that work is proven by an oracle. For gaze it is a measurement, reported after the minimal guideline of [Dunn et al.](https://par.nsf.gov/servlets/purl/10504457): accuracy as median distance to target in centimetres and degrees, precision as standard deviation and sample-to-sample RMS, data loss, drift between two validation blocks separated by head movement, end-to-end latency on the lowest-end client, at a stated or estimated viewing distance, on a stated set of users. A dot-target protocol without a reference tracker is accepted practice; it measures the tracker's error plus the participant's fixation error, so an upper bound. A second, *task* oracle is needed: selection success and time for the hybrid interaction, against the mouse and against head alone — the interaction, not the angle, decides whether the experience is good. Measuring with a real webcam, and with participants beyond the author, needs the responsible person's approval ([AGENTS.md](../AGENTS.md) rule 6).

## Open questions

- **Which interaction does gaze serve** in a world — target designation, camera, interface, attention — and what does the world server receive?
- **The fallback** when calibration does not reach a usable accuracy, which with a sixfold variation between users is a normal outcome.
- **The end-to-end latency budget** for a visible pointer; no source gives it.
- **Training data,** if phase 3 is reached: own collection under consent, a synthetic pipeline, or neither.
- **Who may hold the evaluation datasets** used as benches.
- **Shared screens** — several viewers, one pointer — remain out of scope.

## Sources

Read on 2026-12-07; the second pass read paper bodies, licence files and registries.

- Eye Tracking for Everyone (GazeCapture, iTracker) — arXiv 1606.05814
- It's Written All Over Your Face (full-face gaze, MPIIFaceGaze) — arXiv 1611.08860
- MPIIGaze — arXiv 1711.09017 · ETH-XGaze — arXiv 2007.15837 · Gaze360 — arXiv 1910.10088 · EVE and GazeRefineNet — arXiv 2007.13120
- AFF-Net — arXiv 2103.11119 · EFE — arXiv 2305.05526 · L2CS-Net — arXiv 2203.03339 · UniGaze — arXiv 2502.02307
- Real-time Appearance-based Gaze Estimation for Open Domains — arXiv 2603.26945
- Appearance-based Gaze Estimation With Deep Learning: A Review and Benchmark — arXiv 2104.12668
- 3D Prior is All You Need: Cross-Task Few-shot 2D Gaze Estimation (CVPR 2025) — arXiv 2502.04074
- Is Geometry Enough? An Evaluation of Landmark-Based Gaze Estimation — arXiv 2603.24724
- Deployment-Oriented Session-wise Meta-Calibration for Landmark-Based Webcam Gaze Tracking (EMC-Gaze) — arXiv 2603.12388
- Learning to Find Eye Region Landmarks for Remote Gaze Estimation in Unconstrained Settings (GazeML) — arXiv 1805.04771
- EyeTab — Wood & Bulling, ETRA 2014 · OpenFace 2.0 — Baltrušaitis et al., FG 2018 · OpenFace 3.0 — arXiv 2506.02891
- WEBEYETRACK — arXiv 2508.19544 · Few-Shot Adaptive Gaze Estimation (FAZE) — arXiv 1905.01941 · SPAZE — arXiv 1807.00664
- Offset Calibration for Appearance-Based Gaze Estimation via Gaze Decomposition — arXiv 1905.04451
- Adapting Appearance-Based Gaze Estimation to Narrow-Range, Long-Duration Screen Viewing — arXiv 2610.11036
- Factor-Informed Uncertainty Distillation for Gaze Estimation — arXiv 2607.20072 · uncertainty calibration — arXiv 2501.14894
- Evaluation of Appearance-Based Methods and Implications for Gaze-Based Applications — Zhang, Sugano, Bulling, CHI 2019, arXiv 1901.10906
- How Well Does Webcam Eye Tracking Work "in the Wild"? A Large-Scale Validation of Chiasm and a Comparison with WebGazer — arXiv 2611.04946
- Kaduk et al., webcam eye tracking against EyeLink 1000 — Behavior Research Methods · Saxena et al. — Behavior Research Methods (abstract only) · Valliappan et al. — Nature Communications 2020
- A Review and Analysis of Eye-Gaze Estimation Systems (kappa) — Kar & Corcoran, arXiv 1708.01817
- Pupil — arXiv 1405.0006; github.com/pupil-labs/pupil · PyGaze — github.com/esdalmaijer/PyGaze · optimeyes — github.com/LukeAllen/optimeyes
- WebGazer.js — github.com/brownhci/WebGazer · WebEyeTrack, EyeGestures, EyeTrax, GazeFollower, UnitEye, OpenSeeFace — repositories linked above
- MAGIC pointing — Zhai, Morimoto, Ihde, CHI 1999 (authors' slides read) · Look & Touch — Stellmach & Dachselt, CHI 2012 · Tobii "Aim at gaze" public design guideline
- Toward Everyday Gaze Input — Feit et al., CHI 2017 (authors' slides read) · Pursuits — Vidal et al., UbiComp 2013 · Velloso et al., CHI PLAY 2015
- Hansen et al., ETRA 2018 · Look and Lean — Špakov, Isokoski, Majaranta, ETRA 2014 · Hassan, Magee, MacKenzie, HCII 2019
- Comparison of Eye Movement Filters Used in HCI — Špakov, ETRA 2012 · The 1 € Filter — Casiez, Roussel, Vogel, CHI 2012, doi:10.1145/2207676.2208639
- Latency Requirements for Foveated Rendering in Virtual Reality — Albert et al., 2017 (abstract page read)
- Eye tracking minimal reporting guideline — Dunn et al., Behavior Research Methods
- Dataset licences — the licence files and pages linked in the table · EDPB Guidelines 3/2019 · Liebling & Preibusch, 2014 · fairness study — arXiv 2604.10707
- MediaPipe Face Landmarker and Iris — Google documentation, model card and blog · UnityEyes 2 · GNM Head
- OpenXR XR_EXT_eye_gaze_interaction — Khronos registry
- ort, tract, rten — crates.io and repositories · onnxruntime-web · TensorFlow.js releases

*Unverified:* every centimetre-to-degree conversion (geometry at an assumed distance, not a measurement); whether Chiasm processes frames off the device; the licences of UT Multiview, TabletGaze and Eye of the Typer; the accuracy GazeFollower reports; the licence of FLAME 2023 Open and of the BlazeFace detector bundled with Face Landmarker; the deprecation of ONNX Runtime's training packages; the absence of a licence on the 2603.26945 repository; the synthetic-to-real figures; population statistics of the kappa angle beyond its order of magnitude. Absences reported here — no measurement of `eyeLook*`, no filter comparison on webcam gaze, no head-against-gaze comparison on one webcam, no permissively licensed gaze image dataset — follow a limited number of searches and are not proof of absence.
