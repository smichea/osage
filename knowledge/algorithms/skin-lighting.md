---
type: Algorithm
title: Scene lighting for distant walkers
description: Relight captured walking poses with the current scene lights and camera orientation.
resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-lighting.ts
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [animation, rendering, browser, skinning]
sources:
  - id: geopostors
    title: Geopostors, a real-time geometry and impostor crowd rendering system
    resource: https://ics-websites.science.uu.nl/docs/vakken/mcrws/papers_new/Dobbyn%20et%20al%20-%202005%20-%20Geopostors.pdf#page=3
  - id: oct
    title: Octahedron normal vector encoding
    resource: https://knarkowicz.wordpress.com/2014/04/16/octahedron-normal-vector-encoding/
  - id: surface
    title: Three.js RenderTarget
    resource: https://threejs.org/docs/pages/RenderTarget.html
  - id: standard
    title: Three.js MeshStandardMaterial
    resource: https://threejs.org/docs/pages/MeshStandardMaterial.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T17:34:54Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A moving sun illuminates both sides of a street in turn. A fixed
colour on a distant person ignores this change. Switching to geometry
can then change the apparent lighting at the same time as the detail.

# Idea

Store the surface before lighting, as in animated Geopostors[^geopostors].
Share a capture between different light directions. Evaluate the same
standard lighting model[^standard] at display time on both sides of
the distance threshold.

# Method

Render the [posed views](skin-impostors.md) once with two colour
attachments[^surface]. The first stores sRGB base colour and opaque
coverage. After the material's maps and face orientation have affected
the normal, project it onto the unit octahedron[^oct]. Store its two
coordinates in the second, linear attachment, with roughness and
metalness in the other two channels. Both targets start at transparent
black. Retain the separate depth texture for occlusion when requested.

After filtering, discard coverage below one half. Divide both samples
by the surviving coverage. Decode the normal and rotate it from the
orthographic capture to the current camera using the upright card's
axes in view space. Supply this normal and the material factors before
the standard fragment shader evaluates the lights. A changed light
requires no new capture.

# Invariants

Only the temporary capture materials receive the second output. Live
lighting takes an empty array of capture lights. The instance transform
must be rigid and the group untransformed. Lighting does not change
cell selection, depth, coverage, pose time or simulation.

# Cost

Four additional bytes per atlas texel, one additional filtered sample
and standard fragment lighting. The 23 by 23 grid of 60-texel cells
takes 22,852,800 bytes including the depth allocation. The T1 crowd
with two levels of nearby geometry uses 31,360,288 bytes for targets
and poses before driver overhead. A slower render can reduce the
number of optional upgrades under the [frame budget](skin-crowd.md).

# Failure modes

A filtered encoded direction can cross a fold or mix unrelated surfaces.
Highlights are approximate. Derivatives use the reconstructed normal
and local light distances use the plane. The single view omits hidden
layers. Use ordinary opaque standard materials. The capture rejects
physical extensions, per-material environment maps, emission, light
maps and ambient occlusion maps. No shadow or point-light fidelity
claim follows from the daylight test. Shader hooks depend on Three.js
r187 chunks. Rebuild after a material or binding change or context loss.

# Alternatives

Use a frozen colour for constant lighting symmetric about the vertical.
Choose full geometry for nearby bodies, complex materials and close
interaction. Denser view sampling would require more capture space.

# Oracle

The [daylight comparison](../oracles/walking-crowd.md#changing-daylight-20-december-2026)
checks colour, response, silhouette agreement, texture release and
control timing against the same inputs.

# Reuse

Set `relight: true` and `lights: []` in the sheet or crowd options.
Attach the group to the lit scene and update its camera and light
sources as usual. Leave relighting off to use a fixed capture.

[^geopostors]: [Geopostors, a real-time geometry and impostor crowd rendering system](https://ics-websites.science.uu.nl/docs/vakken/mcrws/papers_new/Dobbyn%20et%20al%20-%202005%20-%20Geopostors.pdf#page=3).
[^oct]: [Octahedron normal vector encoding](https://knarkowicz.wordpress.com/2014/04/16/octahedron-normal-vector-encoding/).
[^surface]: [Three.js RenderTarget](https://threejs.org/docs/pages/RenderTarget.html).
[^standard]: [Three.js MeshStandardMaterial](https://threejs.org/docs/pages/MeshStandardMaterial.html).
