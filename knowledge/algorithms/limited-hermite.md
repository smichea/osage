---
type: Algorithm
title: Limiting the brightness change of moving lines
description: Reconstruct a reduced display image using limited Hermite tangents and an optional shared colour weight.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/spatial-resolve.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, resolution, upscaling]
sources:
  - id: pchip
    title: SciPy piecewise cubic Hermite interpolation
    resource: https://docs.scipy.org/doc/scipy/reference/generated/scipy.interpolate.PchipInterpolator.html
  - id: hyman
    title: QuantLib cubic interpolation and Hyman filtering
    resource: https://github.com/lballabio/QuantLib/blob/master/ql/math/interpolations/cubicinterpolation.hpp
  - id: easu
    title: FidelityFX FSR 1 edge adaptive spatial upsampling
    resource: https://github.com/GPUOpen-Effects/FidelityFX-FSR/blob/master/ffx-fsr/ffx_fsr1.h
  - id: glsl
    title: OpenGL ES Shading Language 3.00, sections 8.8 and 8.13
    resource: https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf
generated: { by: "OpenAI/Codex", at: "2026-12-22T06:17:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A thin line moving by a fraction of a pixel can pulse even when
the source keeps the same total contrast. Clipping a cubic to
the four nearest values suppresses overshoot, but it can remove
negative lobes without removing the corresponding positive area.

# Idea

Limit each tangent before interpolation[^hyman]. On a unit
interval the integral of a Hermite cubic equals the endpoint
mean plus one twelfth of the left tangent minus one twelfth of
the right. Adjacent intervals share their tangent. These terms
cancel along a complete line with equal end tangents.

# Method

Use the [fixed canvas pass](spatial-resolve.md). Bilinearly
interpolate the four central values. Along X, interpolate each
column at the current Y. Read the two outer columns with linear
filtering. For each of the two central samples, take its left
and right first differences. If signs disagree set the tangent
to zero. Otherwise limit their mean to three times the smaller
absolute difference with its sign.

Let t be the horizontal phase, s = 1 − t, d the central
difference between samples and m and n the two tangents.
Add `ts((t−s)d + sm − tn)` to the bilinear value. Apply the
same correction along Y. This gives the `hermite` estimate.

For `adaptive`, compute an alternative using 1.5 times the
corrections with unlimited centred tangents. Limit its difference
from the Hermite result to one central range per channel.
Let X sum the two horizontal absolute differences over RGB and
Y sum the vertical ones. Use a single blend weight
`2 min(X,Y) / max(X+Y, 1e-6)` times `16 tx (1−tx) ty (1−ty)`
in normalised display values. This vanishes on a cell edge or
a purely axial gradient. In both methods clamp to the central
range per channel[^easu].

The experimental `hermiteFlat` uses the ordinary Hermite rule.
If the minimum and maximum of the central four samples are equal
in every channel, the final clamp has only one possible value.
Return it immediately. Use explicit level zero on the four outer
lookups after the branch. Implicit derivatives may be undefined
there[^glsl]. Require the exact comparison even near a plateau.

# Invariants

Read only the current frame. The decision vanishes at cell
edges, so only the shared one-dimensional interpolant remains.
Preserve constant colours and interior affine ramps in exact
arithmetic. The area argument is one-dimensional and continuous.

# Cost

Four nearest reads and four linear reads per output pixel.
The adaptive option adds two unlimited corrections, RGB
reductions, a division and a clamp. No additional image storage.
The flat-cell experiment skips four linear reads where its test
succeeds. The extra comparison and divergent execution can cost
more than the saved reads. Count the [opportunities](resolution-errors.md)
separately from elapsed time.

# Failure modes

A finite output grid, oblique contours, a clipped channel or
the source sampling pattern can still change brightness or hue.
The shared weight does not make the tangents or output clamp
colour-preserving. Neither method restores unsampled geometry.

# Alternatives

PCHIP uses a weighted harmonic mean[^pchip]. The bounded cubic
is cheaper on the software adapter. A stronger cubic can keep
more oblique contrast while increasing the axial brightness swing.
The full EASU directional filter remains a separate comparison.

# Oracle

```sh
python3 worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-reconstruct "$LIVE/receipt.json"
```

Compare against scalar coefficients, box-integrated strips,
a one-code source change and two shaded colour pairs. Compare
pooled and per-view error against a full-size display at three
resolutions. Check the [measurements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#moving-lines-and-colour-d-1100-to-d-1106)
before selecting a filter.
The [oblique scale check](../oracles/render-modules.md) compares
adaptive Hermite, bounded cubic and bilinear at matched phases.
Check the peak and area changes separately. Lower spatial RMS
can coincide with larger changes in peak contrast.
The [captured grid control](../oracles/render-modules.md#captured-grids)
requires the flat-cell shortcut to reproduce every RGBA byte.

# Reuse

Select `spatialResolve(renderer, 'hermite')` or
`spatialResolve(renderer, 'adaptive')` on an opaque WebGL2
display. Keep a working ordinary draw for unsupported states.

[^pchip]: [SciPy PCHIP](https://docs.scipy.org/doc/scipy/reference/generated/scipy.interpolate.PchipInterpolator.html).
[^hyman]: [Hyman filter in QuantLib](https://github.com/lballabio/QuantLib/blob/master/ql/math/interpolations/cubicinterpolation.hpp).
[^easu]: [EASU neighbourhood limits](https://github.com/GPUOpen-Effects/FidelityFX-FSR/blob/master/ffx-fsr/ffx_fsr1.h).
[^glsl]: [GLSL ES 3.00](https://registry.khronos.org/OpenGL/specs/es/3.0/GLSL_ES_Specification_3.00.pdf).
