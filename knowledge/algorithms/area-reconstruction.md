---
type: Algorithm
title: Reconstructing overlapping pixel areas
description: Enlarge a scene using limited slopes and overlapping intervals while preserving each channel's mean before rounding.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/spatial-resolve.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, resolution, upscaling]
sources:
  - id: design
    title: D-1278 on overlapping pixel areas
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1278--integrate-limited-slopes-over-overlapping-pixels
  - id: filters
    title: Pharr, Jakob and Humphreys on image reconstruction
    resource: https://pbr-book.org/4ed/Sampling_and_Reconstruction/Image_Reconstruction
  - id: slopes
    title: MPI-AMRVAC on minmod and monotonised central slopes
    resource: https://amrvac.org/md_doc_2limiter.html
  - id: study
    title: Integral, bound and comparison with spatial and temporal reconstruction
    resource: https://github.com/smichea/osage/blob/main/research/26-spatial-reconstruction.md
generated: { by: "OpenAI/Codex", at: "2026-12-28T13:40:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

When a renderer shades fewer pixels, a narrow line can appear to
change brightness as it crosses the grid. Even a monotone curve
through the pixel centres can vary the integrated colour. A fixed
eye, a velocity buffer or preceding images may be unavailable.

# Idea

Treat a source pixel as an average. Use the fraction of each
source cell covered by the output pixel and the integral of a
local slope. Spread the footprint slightly so the result remains
smooth near an exact twofold enlargement.[^filters] Limit each
axis before adding it, leaving the other axis enough contrast
to stay inside the local range.[^design]

# Method

1. Use source pixel widths as units. For each axis take two
   intervals of output width `s`, centred on either side of the
   output centre by `3 min(s,1−s)/8`. They cover at most the two
   source cells whose centres bracket the output centre. Average
   the two intervals with equal weights.
2. For each source cell compute the fraction of the interval
   it covers and that fraction times the signed distance from
   its centre to the overlap midpoint. Average both quantities
   over the two intervals. These give a weight and a first moment
   per cell. Repeat the boundary texels outside the image.
3. Use the weights on the two axes to obtain the inner four
   texels' mean. For each column also compute its mean down the
   two rows. Include the two outer columns using a filtered read
   for each, at the same transverse weights. Repeat for rows.
4. In a column take the changes from the preceding column and
   to the next. Opposing signs give zero slope. Otherwise let
   `k` be the smaller absolute change. Take their signed average
   and limit its magnitude to `k + max(0,k−g)`.[^slopes] Here
   `g` is twice the larger absolute vertical moment times the
   absolute vertical change within the column. Exchange the
   axes for a row.
5. Add each column's slope times its horizontal moment and
   each row's slope times its vertical moment to the mean.
   Apply independently per colour channel.

# Invariants

For any one output row the slope within a given source column is
constant. Its positive and negative moments cancel when summed
over the row. At the edges the slope of the repeated cell is
zero. The analogous statement holds for columns. Each channel
retains its average before rounding. The opposing bounds keep
the value within the nearest four samples.[^study] Constants
and interior linear ramps are exact in real arithmetic.

# Cost

Four texel loads and four linear samples per enlarged pixel.
Both footprints share them. No intermediate image or history
is needed by the kernel. A native-size or smaller output uses
the ordinary filtered sample. The web pass still pays for the
[framebuffer copy](spatial-resolve.md).

# Failure modes

A directly rendered small image can miss whole features.
The filter cannot recover these. The native sRGB picture is
read in linear light. WebGL uses resolved display codes. A
conserved mean in one space can change in another, and 8-bit
rounding and sampler precision affect both. Use opaque scenes
with a linear sampler and clamped edges.

# Alternatives

Bilinear interpolation costs one read. [Limited Hermite](limited-hermite.md)
uses eight and its adaptive variant retains an advantage on
the two tested oblique bands. The [turn filter](turn-resolve.md)
can use one previous raw image when the eye stays fixed.
The comparison tests all three against the same source pixels.[^study]

# Oracle

Use the [render module checks](../oracles/render-modules.md) for
the scalar WebGL comparison, moving rails, oblique bands and
two turns. Check the [native presentation](../techniques/resolution-and-upscaling.md)
on a software Vulkan adapter. Require a bounded output, at most
half the limited Hermite swing on the axial rail and a 3% reduction
in pooled RGB RMS against bilinear on each turn and scale. The
[study](https://github.com/smichea/osage/blob/main/research/26-spatial-reconstruction.md)
records the costs and limitations.

# Reuse

Select `area` in the WebGL spatial pass or add
`resolution::AreaUpscalingPlugin` in the native renderer.
Draw text and controls afterwards at full size.

[^design]: Osage D-1278.
[^filters]: Image Reconstruction, fourth edition of Physically Based Rendering.
[^slopes]: MPI-AMRVAC slope limiter documentation.
[^study]: Osage comparison of spatial reconstruction methods.
