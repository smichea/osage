---
type: Algorithm
title: Lateral pressure during a recovery turn
description: Plan a periodic pelvis shift from the support intervals of both shoes.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/cygnes-legs.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, animation, recovery]
sources:
  - id: pendulum
    title: Linear inverted pendulum model
    resource: https://scaron.info/robotics/linear-inverted-pendulum-model.html
  - id: tracking
    title: Open walking controller
    resource: https://github.com/jrl-umi3218/lipm_walking_controller
generated: { by: "OpenAI/Codex", at: "2026-12-18T05:14:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a [recovery turn](recovery-pivot.md), a stationary supporting
shoe can be far from the projected pelvis. A rapid lateral sway can
put the estimated pressure outside the shoe on the opposite side.

# Idea

Use the lateral component of the inverted pendulum model [^pendulum]
reviewed for [foot transfer](rise-transfer.md). The regular pivot
cadence gives a short, repeating sequence of support intervals.

# Method

Make a plan for each turn direction at the first idle sample.
Use the shoe vertices within 9 mm of each sole minimum. Project them
onto the actor's lateral axis at eight angles spaced 8° apart.
Each planted shoe keeps its touchdown heading. Include both shoes
at samples 0 and 4. Inset each interval by up to 12 mm.

Use a 30 Hz clock. For pelvis height h above the landing, set
k = 900 h / 9.81, a = 1 + 2k and b = k cos(8°). Let u be the
initial lateral offset of the pelvis from the root. The predicted
lateral pressure coordinate at sample i is

    (a - 2b) u + a d[i] - b (d[i-1] + d[i+1])

where d is the lateral correction. Indices wrap at eight. The cosine
accounts for the turn between successive lateral axes. Keep d[0]
zero to preserve the starting pose. If a coordinate misses its
interval, project the free offsets along the row normal onto the
nearest boundary. Stop after a sweep with all corrections below
0.1 mm of pressure error or after 256 sweeps.

Interpolate offsets with a periodic Catmull-Rom spline in yaw.
Limit the shift to 12 mm. Apply the existing spine roll and leg
reach correction while keeping both ankle targets.

# Invariants

Only the display skeleton moves. The plan repeats after 64°.
No solver state passes between characters.

# Cost

Two eight-sample plans per pivot, at most 4,096 row evaluations
in total and one four-point interpolation per draw.

# Failure modes

The pelvis is a point mass at fixed height in the predictor.
Idle motion, uneven timing and the other body segments can change
the result. This checks only one dimension. Projection may leave
residual errors for incompatible constraints or at the sweep limit.

The [full segment check](pivot-trunk.md) finds planar misses even when this lateral proxy passes.

# Alternatives

A full tracking controller [^tracking] needs a dynamic model.
Independent swings pinned at every handoff reduced single-support
error while increasing the miss at double support.

# Oracle

See the [lateral pressure replay](../oracles/pedestrian-impact.md#lateral-pivot-pressure).

# Reuse

Recompute the sample spacing and response for other turn rates.
Check both single and double support against the resulting skin.

[^pendulum]: [Linear inverted pendulum model](https://scaron.info/robotics/linear-inverted-pendulum-model.html).
[^tracking]: [LIPM walking controller](https://github.com/jrl-umi3218/lipm_walking_controller).
