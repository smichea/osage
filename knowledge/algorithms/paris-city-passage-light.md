---
type: Algorithm
title: Daylight at both ends of a covered passage
description: Share a projected solid angle table between the municipal paving, walls and ceiling.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-passage-light.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, lighting]
sources:
  - id: view
    title: Howell, Catalog of Selected Configuration Factors
    resource: https://www.thermalradiation.net/On-line%20appxs%20text%209-27-2024.pdf#page=152
  - id: test
    title: Independent aperture quadrature
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-passage-light.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-19T03:05:49Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The municipal sun illuminates paving through the building roof.
Closing the panel should reduce light on the other side.

# Idea

Use the [Passy window integral](passy-shop-light.md) for a diffuse
opening perpendicular to each receiving plane[^view]. A quarter
turn exchanges the horizontal and vertical spans for side walls.

# Method

Measure depth from the door centre in the projected visit frame.
The two room bounds supply street and court distances. Tabulate
the fraction of hemispherical diffuse irradiance at 193 depths
and 65 transverse positions. Store twice each factor in RG8.
Red covers floor and ceiling, green covers walls. Each receiver
samples both ends at texel-centred coordinates. The replicated
panel gates only the term from the opposite side. With no panel
in scope, both terms remain visible.

D-717 uses the scene's existing indirect diffuse response as the
reference. On first page binding, average the opaque paving and
lining texels after sRGB decoding. Weight the two reflectances
by area, counting the ceiling as lining. Let p be the fraction
of enclosure area occupied by openings and rho the mean solid
reflectance in one channel. Under uniform mixing the reflected
fraction B satisfies B = rho × (p + (1 − p) × B), so use
B = rho × p / (1 − rho × (1 − p)). A closed panel divides the
volume into two enclosures with a lining-coloured cap on each.
For a clamped visible fraction F the response multiplier is
F + (1 − F) × B. It stays between zero and one.

D-724 adds relief in the longitudinal direction. The two maps in
[courtyard dressing](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/courtyard_dressing.py)
share a four by four staggered pattern. Increasing U points toward
the courtyard. In a repeating RG8 tile, the two texels inside a
vertical joint on each side encode opposite slopes. Red values
above 128 favour the street opening. Multiply the street and court
terms by 1 + slope and 1 − slope before clamping their sum. The
green channel scales the result after bounce, including grain and
joint shading. Use full modulation on setts and only directional
relief on the pale lime joints. Grain can lift the final response above one.
The exposure meter uses the smooth response.

Fade back to the exterior Lambert result over 60 cm
at the ends and beside the lining. Only the two textured materials
of the [courtyard page](paris-city-courtyard.md) receive this effect.

The optional [courtyard sky field](paris-court-sky.md) in the
inventory controls live paving illumination beyond the passage.
It adds a separate 4 KiB texture when the sun is occluded.

# Invariants

The optional [live exposure meter](paris-city-exposure.md) reuses the
analytic floor response and the same panel and bounce state.

The table depends on the opening dimensions. Both materials share
the live camera's table and gate across page eviction. Abort releases
the table and the shared relief texture. The other city materials and replay keep their lighting.

# Cost

Two 256 × 256 colour reductions on first binding and three linear
RGB uniforms. The table uses 25,090 bytes of base texels per connected live visit with the page
enabled. Two bilinear aperture samples per covered fragment.
Relief adds a trilinear sample per mapped fragment and a 256-square
tile with 174,762 bytes of texels including mip levels. The base
CPU array holds 131,072 bytes. The stationary
open view retained 30 calls and 56,817 triangles with the effect on
and off in the direct render.

# Failure modes

Both apertures are rectangular approximations. The wall ends are
oblique in the source. Solar shafts, the leaf thickness, fittings,
moving occluders and spatially varying bounce are outside this model.
Door light changes discretely. Characters use a [separate integral](paris-passage-skin.md) for arbitrary normals.

# Alternatives

The [island stone](cygnes-stone.md) uses three height samples
to perturb the normal for standard lights. In the covered area
the Lambert result is replaced, so that method would leave the
aperture response unchanged. The signed gain approximates a bevel
under axial light. It ignores transverse slopes and self-shadowing.

The local Three.js LTC path supports general area lights with physical
materials. The two fixed apertures permit a shared table on Lambert
materials. See the [earlier comparison](../modules/grenelle-passy-weather.md#shop-light-comparison).

# Oracle

Compare bilinear reconstruction against independent 384 by 384 area
quadrature[^test] at 80 points. The D-714 maximum absolute error was
0.000951. The live test checks the gate at four revisions. With the
leaf open it also switches to closed-panel lighting and compares the
result with the normal render and the original Lambert materials.

Check black and white limits and compare the mixed enclosure
solution with 120 successive reflections in each channel. Maximum
difference on the synthetic cases was 2.78 × 10⁻¹⁷. The actual
open passage has reflected fractions (0.094, 0.056, 0.033).
This validates the balance arithmetic under the mixing assumption.

The relief test checks the staggered tile across the wrap,
including both sides of each vertical joint. Mean signed red bias
was −0.00188 codes and mean sett modulation was 0.95084 before
mip generation. Rebinding two pages shared both textures and abort
released each once. Applying full or quarter joint shading to lime
reduced the ceiling exposure contrast pairs to 5/5 and 7/7. Keeping
only directional relief there restored the baseline 7/8. The open
gate view gained at least two green codes on 2,427 pixels and lost
at least two on 6,968 against zero relief at unity exposure, without
new clipping. The change is subtle on the walls in the moving view.

# Reuse

Run `node worlds/ville-paris/visit/route/check-city-passage-light.mjs`.
Use the connected D-713 browser check for direct pixel comparisons.

[^view]: Configuration factors for diffuse receivers.
[^test]: The test integrates incidence cosines over the emitting area.
