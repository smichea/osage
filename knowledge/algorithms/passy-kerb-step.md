---
type: Algorithm
title: Crossing a raised kerb at Passy
description: Sweep a capsule over a kerb and account for the foot radius on the server grid.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walker.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, prediction]
sources:
  - id: rapier
    title: Rapier character controller
    url: https://rapier.rs/docs/user_guides/javascript/character_controller/
generated: { by: "OpenAI/Codex", at: "2026-12-17T20:27:33Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A pedestrian can stand with the lower hemisphere touching a raised
edge before the foot axis has passed over it. Interpolated cell
heights put the feet too low during part of this transition.

# Idea

Use the original vertical faces to find the full kerbs. In the
browser test the complete clearance path. On the server compute the
lowest foot placement that clears a finite flat strip.

# Method

Extract the 15 cm inner edges from the S6 kerb batch. The grid
header's optional raised_strips array records the XZ start and end,
width, base and top in metres. From start to end with unit direction
(u,v), the strip extends along (v,−u). Clamp both local coordinates
to the rectangle. For distance d to the closest point and pedestrian
radius r, the contribution is top + sqrt(r² − d²) − r when d ≤ r.
Take the maximum with supported ground within the height band.

The browser checks for an avenue surface under the destination within
39 cm of an edge. Once both feet and target are on the pavement, limit
the assist to the 23 cm lip. Require controller grounding or existing
avenue support. Sweep up by at most 17 cm, test the horizontal step
with the controller margin around the capsule, then sweep down to
the surface and restore clearance. If the centre ray misses the lip,
use a short downward capsule cast to identify contact. Keep ordinary
controller motion if any phase fails.

The opt-in `pairedKerbs` trial groups vertical triangles by the
oriented lower edge, exact height pair and diagonal. Reverse the upper
edge to obtain the same orientation. Require exactly one face per
level, with the opposite corner at the corresponding endpoint. This
preserves the original 157 strips across an intervening taper and
recovers four more. The test writes these strips into a temporary grid
header for comparison. The default exporter still uses face order. The optional
`passy_access.py --paired-kerbs` exporter independently indexes each
3D diagonal by sorted endpoint coordinates and checks the two directed
edges are reversed, with matching horizontal spans. This also rejects
a duplicated triangle or two incompatible windings.

The optional `--tapered` export also includes two [sloping edges](sloping-kerb-contact.md).
The browser option `taperedKerbs` includes the shared-diagonal pass and
extends the existing capsule queries to those transitions.

# Invariants

No strip fills a missing cell. The horizontal displacement is the
input stride and all scene colliders participate in the sweeps.
The raised crossing does not change the mesh or stored grid heights.

# Cost

Linear over 157 strips by default or 161 in the D-618 trial.
Pairing takes expected linear time and linear temporary storage in the face count. Narrow queries add a
destination ray and up to three shape casts near a qualifying edge.

# Failure modes

The height and mesh layout checks apply to this particular street.
A low ceiling can prevent the lift. The grid cannot represent a
second floor or enforce headroom. Restrict reuse to unobstructed
authored server surfaces.

# Alternatives

The [autostep trial](../modules/grenelle-passy-access.md#kerb-comparison)
compares the built-in controller[^rapier] and the existing setup.
The [height comparison](../modules/paris-street-barriers.md#kerb-height-comparison)
records the grid baseline.

# Oracle

[Passy kerb crossings](../oracles/grenelle-route-geometry.md#passy-kerb-crossings)
compare both directions, speeds and repeated server placements.

# Reuse

Carry the same finite strip description into a new street only after
checking its winding, height band, width and clearance.

[^rapier]: [Rapier autostep](https://rapier.rs/docs/user_guides/javascript/character_controller/).
