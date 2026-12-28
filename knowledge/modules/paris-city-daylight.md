---
type: Module
title: Paris daylight panorama
description: Prepare a verified sky photograph and align the stationary bridge light with its sun.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_daylight.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, panorama, daylight]
sources:
  - id: panorama
    resource: https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky
    title: Kloofendal 48d Partly Cloudy Puresky by Greg Zaal and Jarod Guest
  - id: sphere
    resource: https://github.com/mrdoob/three.js/blob/r187/src/geometries/SphereGeometry.js
    title: Three.js sphere coordinates
  - id: tone
    resource: "ACM Transactions on Graphics, volume 21, issue 3, 2002, pages 267–276"
    title: Photographic Tone Reproduction for Digital Images, Reinhard et al.
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:17:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Replace the flat sky of the [municipal replay](paris-city-replay.md)
with one local CC0 panorama[^panorama]. Align the sun in the photograph
with the direction used for lighting and the [bridge shadow](../algorithms/paris-bridge-shadow.md).

# Concepts

The [native panorama](../techniques/panorama.md) estimates absolute
illumination from the bright disc. The browser pilot uses its direction
only. A small display image can travel independently of scene geometry.

# Architecture

Verify the [complete sky set](paris-polyhaven.md) before conversion or cache lookup.
Box-filter linear radiance to 1024 by 512 with ImageMagick HDRI.
Find the brightest upper pixel. Within 2.5 degrees, integrate directions
weighted by luminance above the mean of the surrounding ring out to
5 degrees. Weight both regions by the sine of the polar angle.
The search spans all longitudes to preserve the panorama seam.

For the display image reduce the original to 2048 by 1024 and apply
a per-channel shoulder[^tone] of 4x/(1+4x) before conversion to sRGB.
Publish one JPEG by digest. On load, verify the object and dimensions.
Map the panorama onto a camera-centred inward sphere. In the Three.js
frame[^sphere], the equator at u=0 points toward negative X and at
u=0.25 toward positive Z. Rotate around Y to retain the original sun
azimuth and rotate the measured direction by exactly the same amount.
Use this light for the whole replay. Dispose of the bitmap, material,
mesh geometry and texture on shutdown.

D-684 trims the dome in [city replay](paris-city-replay.md). A
level centred camera with 64 degrees vertical field of view sees
at most 32 degrees of latitude in either direction. At each side
of the viewport the vertical reach is smaller. Round outwards to
nine rows per hemisphere at 3.75 degrees per row and restore the
original full-sphere UVs. The mirror eye below the water can only
see geometry above the surface through its oblique near plane.
Restrict that draw to the first nine rows. Reset the draw range
for the direct view. Revisit these bounds before allowing pitch,
roll, asymmetric projection or a changing vertical field of view.

# Interfaces

Add `--daylight` to `city_inventory.py`. The optional daylight field
contains the source digest, unit sun direction and image record.
The local host serves the registered object. The canvas exposes
skyBytes separately from atlas transfers. Other inventories retain
their original background and light.

Use `--overcast` to include daylight and a second verified sky.
Only live visits fetch the latter, reported as overcastBytes.
The [cloud blend](../algorithms/paris-overcast.md) changes both
light intensities while preserving the original solar axis.

For a pinned visit in the same store, run
`python3 city_inventory.py VISIT STORE --refresh-daylight INVENTORY --overcast`.
Choose `--daylight` instead to return to the clear sky alone.
Both full builds and refreshes use the [local action cache
scheme](../algorithms/paris-finish-cache.md). Each key covers the
module bytecode, Python and platform, ImageMagick version output,
source path and digest, width and exposure. The private sibling
directory holds checksummed records for the image digest and
optional sun vector. Every hit checks the source licence and bytes,
public image digest and size bound, and clear sun direction.
The cache assumes trusted local writers. A miss converts only that
panorama. Set `OSAGE_SKYLINE_VISIT` to the matching visit alongside
`OSAGE_DAYLIGHT_INVENTORY` for `Inventory.test_daylight_refresh`.

# Invariants

The source is fixed. Reject missing or mismatched content, a panorama
without a distinct upper sun in the clear image and non-unit or downward light vectors.
The background follows the eye without rotating with the camera.
Changing the inventory does not alter physical motion.

# Knowledge

Set `OSAGE_DAYLIGHT_INVENTORY` to the new inventory. Run
`python3 -m unittest test_city_inventory.Inventory.test_daylight test_city_inventory.Inventory.test_sun_direction`
from worlds/ville-paris. The tests check a disc centred on the
longitude seam, reject flat lighting and recook the exact object.
The pilot measures 47.87 degrees elevation and transfers 163,564
bytes. One 2048 by 1024 RGBA base level uses 8 MiB before mipmaps.
The original dome added 9,024 triangles per call. D-684 submits
3,456 direct and 1,728 reflected triangles. The browser test checks
the sky patch, transfer count, asphalt lighting and four crossings.

# Reuse

Keep the sky resource separate from the bridge material budget.
Check the untextured control to expose any shadow stripes.

# Limits

The photograph is illustrative. Its location and lighting do not
establish Paris weather or date. Direct and hemisphere intensities
retain the replay presets. The JPEG cannot provide HDR reflections.
The cook requires ImageMagick with HDRI support.

[^panorama]: [Registered source](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky).
[^sphere]: [Three.js sphere mapping](https://github.com/mrdoob/three.js/blob/r187/src/geometries/SphereGeometry.js).
[^tone]: Reinhard et al., Photographic Tone Reproduction for Digital Images, 2002.
