---
type: Algorithm
title: Exposure while entering the Grenelle passage
description: Adapt the live municipal camera to estimated daylight at the accepted walker position.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-exposure.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
sources:
  - id: curves
    title: Three.js linear and Reinhard tone curves
    resource: https://github.com/mrdoob/three.js/blob/dev/src/renderers/shaders/ShaderChunk/tonemapping_pars_fragment.glsl.js
  - id: clock
    title: Three.js exponential damping
    resource: https://github.com/mrdoob/three.js/blob/dev/src/math/MathUtils.js
  - id: test
    title: Synthetic meter and time checks
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-exposure.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-19T03:10:32Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

D-717 darkens the ceiling of a covered entrance. A global increase
in fixed exposure can clip the bright courtyard at the far end.

# Idea

Use the [passage daylight](paris-city-passage-light.md) estimate
at the eye's floor projection as a local meter. Work in stops as in
[post-processing](../techniques/post-processing.md). Compress bright
colours using a rational curve related to Reinhard[^curves].

# Method

Estimate the green response of the paving using the open or closed
panel, the two opening factors and the mean enclosure bounce. Take
half the negative base-two logarithm, cap at two stops and fade at
the sides and ends. Approach the target with exponential damping[^clock]
at rates of 2 per second when entering the dark and 5 when returning
to daylight. Settle within 0.002 stops. Reduced motion uses the target
immediately. D-719 holds the preceding meter reading over each
elapsed interval. After an idle minute the first new target has
no effect until time advances again. Clear the elapsed-time
reference after suspension.

D-727 uses the [courtyard sky field](paris-court-sky.md) when
the conservative sunlight bound is active. Match its bilinear
texel centres and edge fade on the CPU. Apply the same half-log
rule to the sky fraction plus mixed bounce. Blend targets in stops
over the last three metres of the passage. While in that lane,
sample at least 1.4 m beyond the oblique exit to avoid a transient
street reading. Beyond this point follow the projected eye position.
A lateral move into the courtyard can leave the passage lane while
remaining inside the shaded field. Above the passage headroom the
meter still returns zero. Old inventories keep the D-719 behaviour.

For linear colour x with largest component m below one and gain g
above one, return g x / (1 + (g − 1) m). Leave other colours alone.
Wrap the existing material shader hooks. Apply the curve at the final
tone mapping stage so linear reflection targets retain scene lighting.

# Invariants

At one times gain the curve is identity. Unit white is fixed. Each
pixel uses a single RGB scale. The effect belongs to the live host.
The normal replay and default live view retain fixed exposure.

# Cost

No extra draw or full-screen buffer. The effect adds material work
and requests new frames while exposure settles, even at rest. The
staged municipal observer also visits visible atlas materials each
paint. Court metering reads four bytes from the existing tile per
eligible paint. Device time remains unmeasured.

# Failure modes

The floor estimate ignores gaze direction, a crowd filling the view
and off-axis openings. Rates and the two-stop cap are artistic.
An accurate camera model would need measured luminance and response.

# Alternatives

Linear gain can clip highlights. Standard Reinhard compresses the
unity reference. Histogram metering could follow the actual image
but requires a reduction and temporal history.

# Oracle

The simulated clock[^test] compares 15, 30, 60 and 120 Hz, checks
idle entry and exit, suspension, reduced motion and a return to unity. In the 640 × 304
street view, compare a fixed open pose at adapted gain and at unity.
Count newly saturated channels. Measure the 95th minus 5th percentile
green code in the ceiling patch at x 305–334 and y 30–89 from the
top left. Check the same draw and triangle counts.

For D-719 the remote operator leaves the door open and disconnects.
With D-720 and `OSAGE_CITY_DOOR_UI=1` the municipal visitor opens
the door instead and the remote observer disconnects.
The municipal visitor turns with the arrow controls and takes three
outward and 21 inward batches. Check each accepted pose with the
Python municipal projection. Compare an adapted and unity frame at
the street, centre and court. The settling clock starts at the first
zero exposure target beyond the centre and stops on the first observed
settled paint for the legacy inventory. For shaded inventories
measure settling from receipt of the final batch instead. Compare
the green channel in the central fifth of the bottom 12 percent of
the image with and without adaptation. In the 640 × 304 trial the
median rose from 38 to 73 and the 95th minus 5th percentile range
from 12 to 19. No additional channels clipped. The browser
timestamps include scheduling delays.

# Reuse

Select `exposure=passage` on a live [city camera](../modules/paris-city-live.md)
with the dressed inventory and connected recipe. Run
`node worlds/ville-paris/visit/route/check-city-exposure.mjs`
and set `OSAGE_CITY_EXPOSURE=1` on the dressed door peer test.
Set `OSAGE_CITY_EYE_WALK=1` for the moving eye. This includes the
stationary test. An optional `OSAGE_CITY_EYE_CAPTURE` names a new
PNG file for the view from near the midpoint.

[^curves]: The installed Three.js tone mapping chunk supplies the reference curves.
[^clock]: MathUtils.damp advances by elapsed seconds.
[^test]: The test uses a synthetic rectangular passage and two constant textures.
