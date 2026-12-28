---
type: Algorithm
title: Correcting a predicted remote root
description: Reconcile a remote walker's displayed translation at packet arrival while preserving the original pose history.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/native/src/remote_motion.rs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, timing]
sources:
  - id: decision
    title: D-520 and D-521, remote presentation delay and correction
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md
  - id: kart
    title: Kart visual prediction error
    resource: https://github.com/smichea/osage/blob/main/worlds/kart/native/src/predict.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T12:27:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [native Paris buffer](../modules/paris-native.md) used the median packet interval plus 15 ms. A smaller delay helps users see a more recent root. When a remote walker reverses direction, replacing a predicted step with a newly known segment can produce a large jump.

# Idea

Use a quarter of the 100 ms prediction allowance during a typical sample gap. Apply the first 5.5 cm of a prediction correction immediately. Spread the remainder over 50 ms, keeping the corrected pose separate from all samples.[^decision]

# Method

Estimate the median server interval over at most five accepted gaps, ignoring intervals outside 5 to 750 ms. After three gaps target the median minus 25 ms within 100 to 340 ms. Limit change to 250 ms per second.

D-522 reserves one second of extra buffering when an advancing server tick arrives over 100 ms later than expected from the session’s least delayed packet. Each current track slews toward the 340 ms ceiling. Keep updating its ordinary target from the observed intervals. After the reserved second, slew back toward that target even if no further packet arrives. A later qualifying packet extends the reserve. A reordered older tick cannot trigger it. This timing rule assumes stable local and server clocks.

D-537 uses the last two accepted samples to choose a stopping profile.
On an interval over 340 ms, integrate constant deceleration to rest.
For t seconds beyond the newest sample, capped at 0.2, multiply the
estimated velocity by t × (1 − t / 0.4). This reaches the same
endpoint as projecting for 100 ms at constant velocity. Limit the
resulting offset to 0.5 m. Shorter intervals keep the original abrupt
stop after 100 ms. Orientation stays fixed during prediction. A delayed
turn or stop can still cause an incorrect prediction and a correction.

Before appending a sample, check whether the intended presentation time lies beyond the previous sample and is covered by the new segment. With at least two older samples, evaluate the previous displayed translation at receipt, including any active correction. Append the sample and evaluate the new segment at the same time. For a difference vector of length d between 0.055 and 0.5 m, store the old minus new translation multiplied by (d − 0.055) / d. Fade this offset linearly to zero in server time. Clamp extrapolated travel to 0.5 m from the last sample.

D-547 copies the current track when an accepted remote State first
supplies [certified coordinates](remote-translation-check.md). Process
full transforms first. On the additional track accept finite points
with advancing applied sequences. Ignore duplicate or older samples.
Use finite braking even on short prediction intervals, restoring the
full track's delay after each push. Only take translation from this
track. A new entry or leave clears the supplemental history.

# Invariants

Display offsets cannot modify authoritative samples, tick acceptance, local prediction or orientation. Rejected packets leave the correction alone. Clear it on a confirmed stationary segment, a server gap over 750 ms or an update older than the current presentation instant. A scope exit drops the entire track.

# Cost

One optional timestamp and vector per track for correction, plus the reserve deadline. A qualifying delayed packet visits every current track once. A predicted arrival requires two extra lookups in the bounded 32-sample history. Each corrected draw uses a vector scale and addition, plus a distance clamp if predicting.

The optional translation track adds up to 32 samples and a second
display lookup per eligible actor. Each update copies the delay state
with up to five intervals.

# Failure modes

A silent stop can still cause overshoot. Large discontinuities over 0.5 m are not blended. The tuning trades a small increase in held frames under loss for lower current error. The gate measures large root steps at 60 Hz. It does not bound every individual step, skin displacement or foot contact.

# Alternatives

The previous buffer reduces prediction opportunities by adding delay. The kart predictor fades its display error exponentially.[^kart] Fading the entire discrepancy for 100 ms cost too much current accuracy in the crowded replay.

# Oracle

The [crowd playout oracle](../oracles/paris-district-playout.md) compares the original adaptive, fixed and current strategies on the same samples. Unit tests cover reversal, late arrival, exact expiry, stop, prediction limits, heading, sparse intervals and re-entry.

A [test-only variant](../oracles/paris-district-playout.md#separate-clock-replay) keeps the Transform timing history independent of supplemental acknowledgement coordinates. It also brakes on short extrapolations. The controlled comparison measures both changes separately. The [native trial](../oracles/paris-district-playout.md#certified-native-playback-d-547) uses the per-State publication check.

# Reuse

Use this for replicated walkers with absolute server times and an independent local predictor. Recalibrate on faster actors and other render rates before extending it.

[^decision]: See the predeclared replay targets and the two correction trials.
[^kart]: See the separate error vector in the kart client.
