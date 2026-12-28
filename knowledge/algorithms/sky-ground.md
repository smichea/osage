---
type: Algorithm
title: Fine sky visibility at ground contacts
description: Resolve low obstacles on a finer floor while counting overlap with the canopy once.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-visibility.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, lighting, occlusion]
sources:
  - id: union
    title: Kontkanen and Laine, Ambient Occlusion Fields, 2005, section 4.3
    resource: https://research.nvidia.com/sites/default/files/publications/kontkanen2005i3d_paper.pdf
  - id: texels
    title: McGraw and Sowers, Hardware Accelerated Per-Texel Ambient Occlusion Mapping, 2008
    resource: https://web.ics.purdue.edu/~tmcgraw/papers/mcgraw-ao-2008.pdf
  - id: field
    title: Osage volume construction and worker admission
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-volume.mjs
  - id: light
    title: Osage WebGL material integration
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-volume-light.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-26T18:00:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [sky volume](sky-volume.md) serves moving receivers at several
heights. A metre between samples can spread the dark interior of a
solid across exposed paving. The first map already sees the trunk.
Attenuating that result again by an independent ambient occlusion
factor loses directions shared by the trunk and the crown[^union].

# Idea

Store finer visibility per texel[^texels] on the level floor only.
Keep the direction of each ray until high and low blockers have
been combined. Reuse the volume's high projections. The camera has
no bearing on this calculation.

# Method

Split opaque triangles by minimum vertex elevation above the floor.
A triangle touching the threshold belongs entirely to the low set.
Use n subdivisions per horizontal interval. The fine plane has
W = (X − 1)n + 1 columns and D = (Z − 1)n + 1 rows. Its corners
coincide with those of the first XZ plane of the volume.

For each upper direction project the high triangles onto the volume.
Keep the lowest binary hit mask H before adding the low triangles.
Rasterise the low set again on the fine plane to get the binary
mask L. Each direction has weight w equal to its vertical numerator
in the [angular sequence](sky-volume.md). Let B be interpolation
on the four adjacent coarse samples. At a fine node the visible
fraction for that direction is (1 − L)(1 − B(H)). A covered low
ray contributes nothing, even where the high mask is also full.
Complete the ordinary volume masks with the low triangles.

For sparse contacts sum wH on the coarse grid. Accumulate
w(1 − B(H)) at fine nodes only when L is set. At the end subtract
the interpolated coarse sum and the local sum from the total weight.
Use integer bilinear weights with denominator n² until the last
division. At 512 directions the total weight is 131,072. Even at
n = 32 the scaled sum is at most 134,217,728. Store visible sky
rounded to the nearest byte, rounding half upwards.

Transfer both textures in a single worker reply[^field]. In the
material hook[^light] replace only the upper diffuse loss at the
floor. For normal y component t and visibility V, that loss is
(1 + t)(1 − V)/2. Blend back into the regular volume with smooth
steps over the outer horizontal cell, a vertical distance of one
volume interval divided by n, and t decreasing from one to 0.9.
Apply the global fade once.

# Invariants

The three volume blocks, direct lighting, lower hemisphere, shadow
passes and simulation stay unchanged. Choose zero normal displacement
for floor receivers. Share the same field and presentation weight
between all views. Admit a complete worker reply on a frame boundary.
Release both textures and undo all material hooks on disposal.

# Cost

One R8 texture of W × D bytes and one extra bilinear read on each
enrolled floor fragment. The fine grid has at most 2,048 samples
per axis, 262,144 nodes and 33,554,432 node-direction pairs.
Require distinct fine steps in shader precision on all three axes.
Reserve projection work for one
additional layer even when only a few triangles are low. Temporary
typed arrays add five bytes per fine node for hits and loss, four
bytes per coarse ground node for the angular sum, 72 bytes per low
triangle and an eight-byte zero. Work depends on projected area.

# Failure modes

A high blocker close to the split still uses coarse visibility.
Edges under a fine interval can blur. An open mesh can admit light
through its lower rim. The map assumes a single horizontal receiver.
Rebuild after moving blockers. Normal maps can change the blend
with the volume. This calculation omits coloured transmission.

# Alternatives

Use the [graded surface](sky-visibility.md) for a sloping receiver.
Resolve all blockers at the fine spacing for an independent spatial
control. [Screen-space occlusion](../techniques/ambient-occlusion.md)
can respond to motion but has only camera-visible geometry.

# Oracle

Run `node --test crates/osage-hologram/web/sky-volume.test.mjs`.
The tests cover a vertical wall, overlap, a closed roof, the last
sample, non-power-of-two weights, admission and release. Run
[checkSkyVolume](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/check-sky-volume.mjs)
in WebGL2 for prepared and streamed values. Compare
[independent rays and measured pixels](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#fine-floor-visibility-under-four-trees)
before choosing a spacing.

# Reuse

Pass `ground: {subdivisions: 16, height: 2}` with the volume
request to split at two metres above the bottom plane. Select
`layer.apply(material, {ground: true})` on the floor only.
Omit the ground request and receiver switch for the ordinary volume.
Use the same explicit enrollment with `streamSkyVolume` and
`skyVolumeLight`.

[^union]: [Combining occlusion fields](https://research.nvidia.com/sites/default/files/publications/kontkanen2005i3d_paper.pdf#page=5).
[^texels]: [Per-texel visibility](https://web.ics.purdue.edu/~tmcgraw/papers/mcgraw-ao-2008.pdf).
[^field]: [Volume and worker contract](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-volume.mjs).
[^light]: [Material hook](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-volume-light.mjs).
