---
type: Technique
title: Resolution and upscaling
description: The scene is drawn into a picture whose size the tier decides, then stretched to the window under a sharp interface.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/resolution.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
tiers: [T1, T2, T3, T4]
status: draft
tags: [rendering, resolution, upscaling]
sources:
  - id: own
    resource: "osage's own design, 2026-11-10, from measurements on an integrated GPU"
    title: osage design
  - id: bevy
    resource: https://docs.rs/bevy/0.20.1/bevy/
    title: Bevy 0.20 documentation
generated: { by: "OpenAI/Codex", at: "2026-12-28T13:41:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# What it does

Separates the number of pixels the scene costs from the number of pixels of the window.

# How

Osage[^own] combines a Bevy camera drawing to an image with an
interface node showing the image[^bevy].

1. Use the fixed output size when supplied, otherwise the physical size of the primary window. Keep the last size if either dimension is zero or the window is unavailable.
2. Multiply both dimensions by `min(1, tier_max_height / output_height) × tier_render_scale × pace_scale`. Round each result to the nearest pixel with a minimum of eight. Omitting upscaling sets the tier scale to one. The height cap and the [pacing scale](frame-pacing.md) still apply.
3. Resize at startup and in First. Replace the image contents under the same handle. When a marker or target is added, direct a marked camera on the primary window to the picture. Check cameras that predate the picture in PostStartup. Keep explicit image and secondary window targets.
4. Before Bevy computes the view in PostUpdate, signal a projection change on target edits and for cameras using a resized picture. Bevy 0.20.1 does not refresh its target information for a target component change alone. The resize event reaches the camera system one frame later.
   Compare the loaded image extent with the camera's physical target size even for explicit image targets. After the camera update the [temporal pass](post-processing.md) sees the resolved size and viewport on this frame.
5. A second camera draws the interface. Its bottom node stretches the picture to fill the window using the standard image sampler, normally bilinear. Text and gauges retain the full window resolution.
6. With `AreaUpscalingPlugin` and upscaling enabled, replace just this image node's drawing component with a UI material. Its [area filter](../algorithms/area-reconstruction.md) integrates a limited slope over each output pixel in linear light. Bind a linear sampler explicitly and invalidate the material binding on the same update as each texture replacement. A renderer-free app keeps the image node.

# Settings per tier

| Tier | Tallest picture | Render scale |
|---|---|---|
| T1 | 720 lines | 1 |
| T2 | 1080 lines | 0.85 |
| T3 | 1440 lines | 1 |
| T4 | 2160 lines | 1 |

# Cost

On the Intel Iris Xe (Raptor Lake-P, Mesa 26.2), 1920×1080, 2026-11-10, under load, a 1080p output took 23.2 ms drawn at full size and 18.0 ms drawn at 1632×918, measured back to back with `--without upscaling`. On a high-density laptop screen (2880×1620), omitting the height cap would more than double the pixels of a 1080p picture.

The target check visits each marked camera once per update. A resize
may cause another projection calculation when the asset event arrives.
The check leaves the projection untouched on a quiet frame.
The optional material uses four loads and four filtered reads
for an enlarged pixel. It shares the scene texture and needs
no extra full-screen pass. Native size and reduction use a
single filtered read. No tier enables this material by default.

# Limits

Bilinear stretching softens the picture. The optional material
works on opaque pictures and uses no previous frames. Image
quality on a software adapter leaves real frame times open.
The application chooses split viewport rectangles. Changes after the
camera pass can wait until the next update. At admission an explicit
primary window is indistinguishable from the default. The application
can switch back to that window later. Writing the same target each
frame also forces a new projection calculation.

# Oracle

Run `cargo test -p osage-render resolution::tests` for the
[camera checks](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#native-camera-target-at-admission)
with the Bevy camera system and a window entity. They cover the first
update, resizing a shared or explicit image, lens aspect, two views, separate targets, history resets and the
full-resolution interface. [The render bench](../oracles/render-bench.md)
reports both the output size and the size drawn.

Run `cargo test -p osage-render --test area` for the integrated
mean, bounds and linear ramp. On a Vulkan CPU adapter include
the ignored software check. It compares a changing sRGB picture
with explicit double-precision integrals, returns to an earlier
size, switches to the original sampler and back, and checks a
one-pixel interface mark throughout.

# Reuse

Two cameras and a shared texture let the application vary the cost
of drawing the world while keeping text sharp.

[^own]: osage design
[^bevy]: Bevy 0.20 documentation
