---
type: Algorithm
title: CPU visibility from a fixed scene sample
description: Clip opaque triangles and resolve their visible colours in Blood independently of the world and presentation host.
resource: https://github.com/smichea/osage/blob/main/tools/blood-pilot/frame/pixels.blood
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, visibility, procedural, rasterization]
sources:
  - id: survey
    title: Rendering control before the frame trial
    resource: https://github.com/smichea/osage/blob/main/research/21-blood.md#rendering-control-before-the-frame-trial
  - id: edges
    title: Fabian Giesen, Triangle rasterization in practice
    resource: https://fgiesen.wordpress.com/2013/02/08/triangle-rasterization-in-practice/
  - id: reference
    title: TinyRenderer
    resource: https://github.com/ssloy/tinyrenderer
generated: { by: "OpenAI/Codex", at: "2026-12-28T09:05:23Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Can a second renderer turn the same visible geometry into pixels
without asking for world history or constructing a host mesh each frame?[^survey]

# Idea

Separate the visible snapshot from its presentation.[^reference] Give the renderer
a camera and two caller-owned outputs, RGB and reciprocal depth.

# Method

1. Clip each triangle to forward depth z ≥ 0.25 m in camera space.
   Interpolate both position and colour at edge crossings. An intersected
   face yields at most four vertices. Split a quadrilateral along a diagonal.
2. Project by the focal length divided by z. Carry 1/z and colour/z.
   Intersect the projected bounding box with the viewport.
3. At each pixel centre evaluate the signed edge functions divided by the
   signed projected area.[^edges] Accept either winding when all weights are
   nonnegative. Skip degenerate faces.
4. Interpolate reciprocal depth. If it exceeds the stored value, divide
   the interpolated colour/z by it and write the new colour and depth.

# Invariants

Positive depths are in front of the camera. Clear depth is zero. At
equal depth the first fragment wins. No camera choice mutates the input.

# Cost

One float and three bytes per pixel, plus inputs. Work scales with the
sum of projected bounding box areas. On an i5-1335U on 28 December 2026
the full 1920 × 1080 fixture including shading took a median 931.60 ms
over 96 native calls. See the [reproduction](https://github.com/smichea/osage/blob/main/tools/blood-pilot/frame/README.md).

# Failure modes

Trusted finite inputs only. Floating edge ties can differ across hosts.
The implementation has no top-left fill convention, transparency or
multisampling. Lighting uses display-space approximations.

# Alternatives

The [native renderer](../modules/osage-render.md) is the reference for
an interactive client. This control trades throughput and material
fidelity for independence from a graphics device and a host scene graph.

# Oracle

With the offline pilot prepared, run `bash tools/blood-pilot/frame/build.sh`
then `python3 tools/blood-pilot/frame/render.py --start 66 > /dev/null`.
Check near clipping, both draw orders, short-buffer rejection, invalid
phase rejection and a repeated first-frame digest. The [measured control](https://github.com/smichea/osage/blob/main/research/21-blood.md#first-pixels)
establishes local repeatability. A GPU comparison at matched quality is open.

# Reuse

Feed camera-space triangles to the same visibility test from other
generators. Keep Pinewood sampling and shading in the fixture.

[^survey]: The Blood pilot defines the reference, comparison and limits of the CPU control.
[^reference]: TinyRenderer demonstrates the input and image boundary for a software renderer.
[^edges]: Giesen describes pixel coverage and a bounded search using edge equations.
