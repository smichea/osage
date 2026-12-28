---
type: Algorithm
title: Seine mirror reuse during a short step
description: Translate the cached planar projection to preserve the direction of distant reflections during a small horizontal movement.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, reflection]
sources:
  - id: mirror
    resource: https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Reflector.js
    title: Three.js r187 Reflector
generated: { by: "OpenAI/Codex", at: "2026-12-19T23:23:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fresh [river reflection](../modules/grenelle-river-light.md) can double the draw count even for a small walking step.

# Idea

At fixed view orientation a distant object projects in nearly the same direction from two nearby eyes. Shift the sampled point by the eye displacement to retain that direction.

# Method

Keep the last full reflected projection[^mirror] and its eye A. For current eye B and water point P, project P + A − B with the cached matrix. Relative to A this yields P − B. On a horizontal water plane the reflected eye has the same horizontal displacement as the real eye. In the rotated proxy the second coordinate is negative world Z. Copy the full matrix before each translation to avoid accumulating offsets.

# Invariants

Night, simulated twilight, rainy night and manual daytime rain allow this path.
In simulated hours the [mirror](../modules/grenelle-river-light.md)
also checks the difference in night weight since the cached pass. Require equal height and lens, unchanged basis within 1e-10 per component, eye at least four metres above the water and less than 25 mm of horizontal displacement from A. Retain the dirty flag and quarter-second age checks. Refresh the first repeated displaced pose so that stopping does not lock in an approximation. Returning directly to A restores the original matrix.

In manual daytime rain, also project A − B onto the backward unit axis
of the camera (the third column of its world matrix). Require an absolute
value below 3 mm. Motion towards the reflected bank can shift high
contrast boundaries even at fixed orientation. Regional weather and
sun presets still refresh on every camera change.

# Cost

One matrix multiplication per qualifying frame. Keep the existing colour target and slope texture. A full pass is still needed on turns, fast travel and height changes.

# Failure modes

Nearby banks, occlusions and moving objects can disagree with the previous frame. Display errors at individual high-contrast pixels can be large despite low mean error. Reduced motion freezes wave time. The distance cap still applies.

# Alternatives

Refreshing on every transform preserves nearby parallax. Reusing the
old matrix without translation leaves the reflection fixed on the
river plane. The deck comparison rejected this second method.
Depth-aware reprojection would need additional data and a way to
cover previously hidden surfaces.

The daytime rain trial uses a 7 m feature height H and camera height E
above water as a second control. For a flat mirror, similar triangles
put the specular point a fraction H/(H+E) of the way from the feature
towards the camera in plan. Multiplying the shift by this fraction
preserves the projection at that height. One height cannot fit the
island wall and the distant skyline together.

# Oracle

The [moving comparison](../oracles/grenelle-route-geometry.md#night-mirror-motion-results) tests both an unchanged lookup and translated sampling against forced refreshes at the same poses. It also checks guard conditions and submissions. The [daytime rain trial](../oracles/grenelle-route-geometry.md#daytime-rain-mirror-motion) adds a height control and tests the optical axis limit in four diagonal directions.

# Reuse

Derive the proxy axes from the water orientation before applying the translation to another plane. Repeat the error test for near objects and other focal lengths.

[^mirror]: [Three.js Reflector](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Reflector.js).
