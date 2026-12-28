---
type: Algorithm
title: Passy facade reflections in car glass
description: Test the sky reflection against twelve streamed shop fronts in world space.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-body.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, reflection]
sources:
  - id: blocks
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy_blocks.py
    title: Passy building and shop layout
generated: { by: "OpenAI/Codex", at: "2026-12-20T02:00:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [daylight pane](road-glass.md) can reflect unobstructed sky
where a building behind the viewer should appear.

# Idea

Extend the [wet pavement method](passy-shop-mirror.md) to a finite
vertical span for each row. Reject rays over the eaves before
choosing the nearest hit.

# Method

Use the first door and bay count from the [shop geometry](passy-shops.md).
The rear panel runs in reverse order 14 m behind the row[^blocks]. Read its
full width, tangent, height and plaster colour. Require the projected
start to agree with the door row within 2 mm, the width within 1 cm
and the tangent dot product above 0.99999. A single bay's direction
can drift over the depth of the lot. Use the complete rear edge to
recover direction and divide its width by bay count for the pitch.

Reconstruct the world point from the camera and view vector. Test
the reflected world direction against the twelve vertical rectangles.
Ignore parallel and rear-facing rays. Use the closest positive hit
within the width and height. Project bays and 3.2 m storeys, with
wider shop windows, a first door and lower balcony sills. Apply the
[reflected wall lighting](passy-front-light.md) at the hit. Use the glass
Fresnel weight on the resulting colour. Only misses use the sky fade.

# Invariants

A missing or incompatible frontage page leaves the sky shader active.
Clear the count when the page leaves visibility. All cars share the
same shader. The pane shader owns no frontage textures.

# Cost

Each lot uses three vec4s. The page carries 576 extra bytes, copied
to a fixed 576-byte uniform staging array plus one integer count.
At most twelve plane tests per glass fragment. No extra scene pass.

# Failure modes

The [detail pass](passy-front-detail.md) adds balconies and
rooms with a further 96 bytes of indices. End walls, sloped roofs
and traffic remain absent from the glass reflection. Glass remains opaque. Paint
and reflected brightness are illustrative.

# Alternatives

Screen-space tracing lacks geometry behind the viewer. Per-pane
planar cameras would require more street passes.

# Oracle

The [Passy checks](../oracles/paris-city-passy.md#daylight-car-glazing)
compare shader distances with ray-triangle intersections and check
the lighting change at a fixed eye position. The CPU reference uses
the same recovered rectangles. It cannot certify survey accuracy.

# Reuse

Recompute frames after a layout change. Keep the sky fallback for
other inventories.

[^blocks]: [Authored Passy lots](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/passy_blocks.py).
