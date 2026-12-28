---
type: Technique
title: Sun shadows
description: Cascaded shadow maps for the sun, with cascades, reach and resolution chosen per tier from measurements, and from T3 edges that soften with distance as a real sun's do.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/shadows.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
tiers: [T1, T2, T3, T4]
status: draft
tags: [rendering, shadows]
sources:
  - id: csm
    resource: https://developer.download.nvidia.com/SDK/10.5/opengl/src/cascaded_shadow_maps/doc/cascaded_shadow_maps.pdf
    title: "Rouslan Dimitrov, Cascaded Shadow Maps, NVIDIA, 2007"
  - id: bevy
    resource: https://docs.rs/bevy/0.20.1/bevy/
    title: Bevy 0.20 documentation
  - id: contacts
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/contact_shadows.rs
    title: Bevy 0.20.1 camera settings and depth prepass requirement
  - id: directional
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/pbr_functions.wesl#L607-L613
    title: Bevy 0.20.1 contact visibility for directional lights
  - id: pcss
    resource: https://developer.download.nvidia.com/shaderlibrary/docs/shadow_PCSS.pdf
    title: "Randima Fernando, Percentage-Closer Soft Shadows, NVIDIA, 2005"
generated: { by: "OpenAI/Codex", at: "2026-12-26T19:08:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# What it does

Gives every object a shadow from the sun, sharp near the camera and coarser far away.

# How

Cascaded shadow maps[^csm] split the view into slices by distance.
The renderer draws each slice from the sun into a square depth map.
Near slices cover little ground, so their shadows are sharp. Bevy
provides the cascades[^bevy]. Osage chooses their count, reach and
resolution. From T3, percentage-closer soft shadows[^pcss] search
for nearby blockers. The blur grows with the gap between the blocker
and receiver and the angular size of the light. TAA smooths the noise.
Bevy's temporal shadow filter hung the Intel Iris Xe (Mesa) a few
hundred frames into a lap, so the default filter stays.

An optional short ray march through the visible depth buffer can
catch small shadows that a coarse map misses.

# Settings per tier

These settings describe the raster tier before [frame pacing](frame-pacing.md).
From T3 the raster camera has `ContactShadows`. The solar ray
march is opt-in. Set `DirectionalLight.contact_shadows_enabled`
when spawning the sun to test it. The tier setup clears the flag
on T1, T2 and traced suns. Other directional lights retain their
own configuration.
Bevy adds the required depth prepass with the camera component[^contacts].
Its default ray marches 16 steps over 30 cm with 10 cm thickness.
The directional shader also requires an enabled light and a shadow
receiver[^directional]. The camera component alone cannot
activate Bevy's ray march on the default sun.

For one shadow-mapped sun, [forward ground](../algorithms/solar-contact.md)
can use the same camera budget with a finite segment test. It
requires explicit enrollment on the material. Enabling native
contacts on the light bypasses the extra material test. Both
paths stop when pacing removes the camera component.

At rung 3 the pacing system saves and removes the camera component.
The sun keeps its flag. Restoring the component at rung 2 enables
the ray march again. A depth prepass can remain for other effects.
At rung 5 the pacing system disables enabled maps after the tier
configures new suns in Update. On recovery or removal of the sun
marker it restores the switch before Bevy builds the cascades.
Replacing the light discards the saved switch. The cut checks
the live light when the command applies. Traced setup clears
any earlier saved switch and keeps raster maps disabled.
In-place assignment of the same
disabled value during a cut cannot signal a change of ownership.

| Tier | Cascades | Reach | Map size | Contact shadows | Soft shadows |
|---|---|---|---|---|---|
| T1 | 2 | 60 m | 1024 | no | no |
| T2 | 2 | 80 m | 1024 | no | no |
| T3 | 4 | 200 m | 2048 | opt-in | light size 1.0 |
| T4 | 4 | 300 m | 4096 | opt-in | light size 1.0 |

The light size was chosen by eye against long evening shadows on the kart circuit (fence posts): 1.0 softens them as they lengthen; 4.0 blurred them away.

The first cascade always ends 12 m from the camera.

# Cost

On the Intel Iris Xe (Raptor Lake-P, Mesa 26.2), 1920×1080, 2026-11-10, first scene: two cascades of 1024 over 80 m cost 2.6 ms; three of 2048 over 120 m, 4.7 ms. With the scenery (about 3 000 objects) the T2 setting costs 2.3 ms at 1632×918. Each object is drawn once more per cascade: the cost follows the number of objects within reach as much as the map size. Soft shadows at T3 cost about 3 % of the frame on the Iris Xe at 2560×1440 (kart circuit, evening start view, 2026-11-11: 119 ms without, 123 ms with).

# Limits

Below T3, shadows have hard edges. The cascades stop at the tier's
maximum distance, which shows on hills.
Contact rays can only find blockers present in the camera depth buffer.
In the [software comparison](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#solar-contacts-on-the-native-renderer),
the default march darkened 235 pixels on bare ground beyond its
30 cm reach. Neither thinner depth intervals nor fewer steps removed
all false hits. Their location changes with the noise phase. D-1242
keeps the light flag off by default. Hardware cost remains unmeasured.
In an [isolated shader test](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#first-sample-along-the-solar-ray)
a minimum first sample of a quarter step left one or two distant
errors per view. Clear rays near the boxes still darkened. The
installed shader keeps the original stepping.

# Oracle

Run `cargo test -p osage-render pace::tests::lighting` for the
shadow switch on raster and traced suns, including replacement,
unmarking and quiet updates. Check the sun flag, camera settings
and depth prepass with only the shadow technique installed. Check
late additions during an effects cut and recovery. These tests
inspect settings before rendering.

[The render bench](/oracles/render-bench.md), with and without `--without shadows`.

# Reuse

The table and its method: start from the budget, measure each candidate setting on the weakest hardware of the tier, keep the best that fits.

[^csm]: Cascaded Shadow Maps
[^bevy]: Bevy 0.20 documentation
[^contacts]: Bevy 0.20.1 camera contact settings and required components.
[^directional]: Bevy 0.20.1 directional light evaluation.
[^pcss]: Percentage-Closer Soft Shadows
