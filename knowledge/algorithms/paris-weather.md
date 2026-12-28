---
type: Algorithm
title: Paris regional shower and surface drying
description: Seek a closed weather curve from the latest replicated region tick.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/regional-weather.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, weather, replication]
sources:
  - id: openmw
    title: OpenMW weather record proposal
    resource: https://github.com/OpenMW/openmw/blob/master/docs/openmw-stage1.md
  - id: shelter
    title: QuickRender3D environment and rain shelter
    resource: https://quickrender3d-2dfe6b.gitlab.io/environment/
generated: { by: "OpenAI/Codex", at: "2026-12-20T01:38:18Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A client that joins after the last rain should still see wet paving.
Time since page load and a local rain switch cannot determine that state.

# Idea

The OpenMW proposal[^openmw] describes authored weather records and
transitions. Keep a single deterministic episode in the [Paris
world](../modules/paris-world.md). Specify wetness independently of
precipitation, then combine with the local shelter field[^shelter].

# Method

Manifest-backed visits publish eight keys and a region tick frequency
in paris.v1.World. One 120 s period includes 15 s of dry daylight.
Cloud builds to full by 25 s. Rain reaches 12 mm/h at 35 s and stops
at 55 s. Wetness reaches one at 45 s, remains there through 55 s,
then falls to 0.75 at 70 s and zero at 120 s. Wind peaks at
(1.5, −0.5) m/s on the horizontal world axes.

Expose the region tick frequency alongside the original tick for
[Passy trading hours](passy-hours.md). The clock uses a separate
period from the shower.

Take the maximum of the world entry snapshot tick and the current
SDK state tick. Reduce this integer modulo the final key tick before
converting to a number. Find the first key strictly after that phase.
Linearly interpolate all fields and renormalize the sun vector.
The reference episode keeps the sun direction fixed. Blend the day
and rain light palettes by cloud fraction. Use the phase in seconds
for falling drops and splash rings. Derive periodSeconds from the last
key tick and frequency locally. The [river slopes](grenelle-river-slopes.md)
use it to close the wave cycle. Even with animation frozen, the mirror
compares the current weather phase with the phase of its last refresh. The wind at peak rain drives the
[projected rain columns](grenelle-rain-cover.md) throughout the episode,
including the shelter footprint while drying.
Interpolate exposed colour and roughness by wetness. Restore dry
values under shelter. The detailed Passy avenue uses the same wetness curve.

For [regional Passy vehicles](../modules/passy-drive.md), reduce
the 64-bit region tick modulo the episode before interpolation.
Apply the result w to both physics steps of that release. The
friction circle radius at each loaded wheel is its normal load
multiplied by `(1 − w) × 0.85 + w × 0.48`. These are [pilot endpoints](../oracles/grenelle-road-braking.md#intermediate-grip).
The rolling sound keeps its two presets and selects wet when
w ≥ 0.5. This includes part of the drying interval. Manual
camera weather does not change server physics. The [municipal avenue](passy-avenue-film.md)
reads wetness from the latest replicated tick on live visits.
For [visible drops](passy-shower.md) use the rain rate and episode
seconds independently of the surface sample.

# Invariants

Keys start at zero and end at the initial values with strictly
increasing tick offsets. Keep tick arithmetic in bigint through
the modulo. A new connection gets its own sampler. Hold the last
displayed frame during a disconnect. Legacy visits without the
extension retain the original selector. A manual preset takes
precedence until regional weather is selected again.

# Cost

The clock reuses existing state updates. One linear scan over eight
keys per observed tick when enabled. The browser reuses the rain
geometry and wet material variants. The Passy queue finds the
key interval by binary search once per region tick and writes
the resulting wetness once per physical vehicle.

# Failure modes

A client without new regional state holds the last sample. Independent
regions can have different tick origins. This accelerated cycle has
no fluid transport, evaporation model or gust response.
The light presets are illustrative. Only the regional Passy queue
couples its tyres and rolling controls to the episode. Fixed bridge
admissions retain their chosen surface.

# Alternatives

Transmitting a sample every tick supports unpredictable changes but
increases traffic. Integrating local history would require a late-join
checkpoint and an ordering rule for corrections.

# Oracle

[Regional shower replay](../oracles/grenelle-route-geometry.md#regional-shower-replay)
checks the encoded world, large ticks, skipped phases, manual overrides
and two visible patches. The [regional grip check](../oracles/paris-city-passy.md#regional-grip)
compares all server rolling controls and the SDK observations with
the same cycle.

# Reuse

Select **Météo du monde** or supply `condition=world` on a live Paris
visit that advertises the keys. The [road finish](../modules/grenelle-road-finish.md)
keeps its texture inputs during the cycle.

[^openmw]: [OpenMW stage 1 proposal](https://github.com/OpenMW/openmw/blob/master/docs/openmw-stage1.md).
[^shelter]: [QuickRender3D environment](https://quickrender3d-2dfe6b.gitlab.io/environment/).
