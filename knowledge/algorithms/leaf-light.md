---
type: Algorithm
title: Leaf light
description: Light a leaf by what the side facing the eye reflects and by what comes through from the other side, so that a crown against the sun is not black; one sun shadow lookup, as an opaque sheet has.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/leaf_light.wesl
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, lighting, transmission, shadows]
sources:
  - id: habel
    resource: https://cg.tuwien.ac.at/research/publications/2007/Habel_2007_RTT
    title: "Ralf Habel, Alexander Kusternig, Michael Wimmer, Physically Based Real-Time Translucency for Leaves, EGSR 2007"
  - id: majasalmi
    resource: https://gmd.copernicus.org/articles/12/3923/2019/
    title: "Titta Majasalmi, Ryan M. Bright, Evaluation of leaf-level optical properties employed in land surface models, Geoscientific Model Development 12, 2019"
  - id: gltf
    resource: https://github.com/KhronosGroup/glTF/blob/main/extensions/2.0/Khronos/KHR_materials_diffuse_transmission/README.md
    title: "Khronos Group, KHR_materials_diffuse_transmission"
  - id: wyman
    resource: https://research.nvidia.com/publication/2013-07_simple-analytic-approximations-cie-xyz-color-matching-functions
    title: "Chris Wyman, Peter-Pike Sloan, Peter Shirley, Simple Analytic Approximations to the CIE XYZ Color Matching Functions, JCGT 2(2), 2013"
  - id: bevy
    resource: https://github.com/bevyengine/bevy/pull/26770
    title: "Bevy, Fix back-face shading of double-sided materials with tangents and no normal map, merged 2026-12-08"
  - id: epic
    resource: https://dev.epicgames.com/documentation/unreal-engine/shading-models-in-unreal-engine
    title: "Epic Games, Shading models in Unreal Engine: Two Sided Foliage"
  - id: filter
    resource: https://jcgt.org/published/0010/02/02/
    title: "Yusuke Tokuyoshi, Anton S. Kaplanyan, Stable Geometric Specular Antialiasing with Projected-Space NDF Filtering, JCGT 10(2), 2021"
  - id: swiftshader
    resource: https://github.com/google/swiftshader/blob/master/src/Pipeline/SpirvShaderControlFlow.cpp
    title: "SwiftShader, src/Pipeline/SpirvShaderControlFlow.cpp, read 2026-12-28"
  - id: own
    resource: "osage's own design and measurements, 2026-12-28"
    title: osage design
generated: { by: "claude-code/claude-opus-5-6", at: "2026-12-28T22:27:00Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Seen against the sun, a leaf glows, yellower than under it: it lets through nearly as much red and green as it reflects, and little blue. Lit as an opaque sheet it is black, and a crown between the eye and the sun becomes a hole cut in the sky.

Models of leaves are single sheets, half of them turned away from any eye. On a mesh with tangents, Bevy 0.20.1 does not turn the normal that offsets shadow lookups on that half. The lookup starts beneath the leaf, in the leaf's own shadow: a leaf in full sun is black when seen from its back, and Bevy's diffuse transmission fails on the same half. Without a normal map the shading normal stays turned away too, and the back of a leaf takes the light of the wrong side. Upstream has mended this second case since[^bevy].

# Idea

Give the leaf a second Lambertian lobe turned away from the eye, as in glTF's diffuse transmission[^gltf]. It takes the light of the far side and shows it on the near one. A given light is on one side or the other, so for each light one lobe only is not zero, and one shadow lookup is enough.

# Method

For a fragment whose shading normal `N` faces the eye, with base colour `b` and `t` the light let through over the light reflected, by colour:

1. Turn both normals to the side the eye sees, told by the winding: the shading normal, and the geometric one that shadow lookups are offset by, out of the leaf.
2. Light the near side as the standard material does. If no directional light is on that side and no lamp is near, skip its shadow lookups: they would multiply zero.
3. If `t` is zero (a twig), skip the next step.
4. Take the colour let through as `min(b·t, 1 − b)`. For each directional light with `N·L < 0`, add its Lambertian light on `−N`, times the shadow looked up with the offset on that side. Do the same for the lamps and spots near. Add the ambient light and the environment map's diffuse light on `−N`.
5. Where the shadow map is too coarse to tell leaves apart, take the sun's shade from [the crown itself](/algorithms/crown-shade.md) on both sides, and from the map only what other things cast.
6. Sum both sides, then fog and display as usual.

The library gives `t` for red, green and blue: 0.93, 0.93 and 0.13 for broad leaves, 0.56, 0.55 and 0.36 for conifers' needles. By luminance a broad leaf lets through 0.90 of what it reflects, needles 0.55. They come from the mean spectra of 54 samples of deciduous trees and 18 of evergreen conifers[^majasalmi], traced from the published figure, one point every 3 nm, and turned to linear sRGB under daylight with fitted colour matching functions[^wyman]. Over the visible band the traced curves of broad leaves have the means that the paper prints: 0.080 reflected and 0.058 let through, for 0.08 and 0.06. Blue is the least sure: 0.07 to 0.16 from a light of 5 000 K to one of 8 000 K. Species differ much, and a model's texture may hold some light let through already: a `Leaf` takes any other `t`.

# Invariants

- A leaf is as bright whichever of its faces the model calls the front, before the sun and against it.
- It never gives back more light than it receives: `b + min(b·t, 1 − b) ≤ 1`.
- As many sun shadow lookups as an opaque sheet with one sun: one. One more where the map and the crown's own shade are mixed, and one more where a lamp is near, unless the map tells the shade and the sun is on the side the eye sees: three at most.
- With `t` = 0, where the shadow map tells the shade, the result is the standard material's, seen from the right side.

# Cost

One more Lambertian term, one more ambient term and a few branches per fragment; where the shadow map is coarse, also what [the crown's own shade](/algorithms/crown-shade.md) costs. No pass. The leaves are drawn forward: the deferred buffers have no room for a second lobe.

Drawn by the processor and counted in its instructions, which a busy machine does not change, for pictures of the whole `tree_small_02` with 720 lines, of which the crown covers 18 and 33%:

| Work, over the standard material's | At 6 m | At 2 m |
|---|---|---|
| Bevy's transmission | ×1.26 | ×1.32 |
| Leaf light | ×1.58 | ×1.71 |
| Leaf light, thinned piece by piece | ×1.72 | ×1.82 |

This renderer runs both sides of every branch, and every loop once at least, for each pixel[^swiftshader]: the counts tell how much code there is, not how much of it a pixel needs. A graphics card can skip the rest: the shadow map of a sun on the other side, the crown's shade near by, lamps that are not there. The vertex shader that thins runs on two million triangles, in the picture and in the shadow maps. The sky was even and the shadows hard. Where an environment map lights the scene, as at T3, each fragment of a leaf reads it a second time, for the far side, as with Bevy's transmission: not counted. No graphics card was timed[^own].

# Failure modes

- Rectangular lamps do not shine through leaves. Suns, lamps, spots, ambient light and environment maps do.
- Light does not pass from leaf to leaf. Deep in a crown the ambient light alone fills in.
- Not for traced light (T4). [Ray-traced light](/techniques/ray-traced-light.md) takes standard materials drawn deferred: leaves with this one would be out of its scene. Give leaves this light up to T3 only, or a stand-in as the ground has.
- On a slow machine, frame pacing takes the normal, roughness and occlusion maps out of standard materials. It has to know this material to do the same.
- A leaf that [thinning](/algorithms/aggregate-thinning.md) has made larger is lit where it stood before it grew. It may show the light of a place some centimetres away.
- Smaller sizes of a texture mix what lies between the leaves into their colour. That of `tree_small_02` is dark there: the leaves' mean colour goes from 0.141 to 0.113 at the fifth size and to 0.073 at the seventh. The models of this library are read at full size only. Before a texture gets smaller sizes, spread the leaves' colour over what lies between them[^own].
- Highlights sparkle. At one sample a pixel, a quarter of the crown's light comes from a fortieth of its pixels; with sixteen samples it spreads into a sheen[^own]. They make about a fifth of the change from one frame to the next, and the outline half of it.

# Alternatives

- **Bevy's diffuse transmission** (`StandardMaterial::diffuse_transmission` with `TransmittedShadowReceiver`): the strongest baseline, and most of the way with no shader at all. On the walk below, from 10 to 2 m, the same leaves with one ratio of 0.91, which lets as much light through a green leaf, get 66 to 74% of the light that the leaf light adds, and no more of the crown is dark: 21 to 29%, where 50 to 61% is without either. The crown keeps 12 to 16% less light, since up to 0.20.1 the leaves turned away from the eye shade themselves from the sun. At 14 m it sends 8% more: nothing stops the sun there, where the shadow map is too coarse. One ratio serves the three colours, and both shadows are always looked up.
- **Habel et al.**[^habel]: a normal map for each face, one thickness map, and light spread inside the leaf. Finer up close. It needs textures that the library's models do not have.
- **Two Sided Foliage**[^epic]: a subsurface colour for the light let through. The same idea, in a proprietary engine.
- **Widening highlights by the change of the normal across a pixel**[^filter]: tried, not kept. With the usual threshold (0.18) the sparkles fell to about the reference's level, the change from frame to frame by 14% and the difference from the reference by 7 to 11%, but the crown lost 17 to 20% of its light, which the reference keeps. With 0.05 it lost 9 to 11%, for 8% less change[^own].

# Oracle

`crown sides` (an example of osage-props) draws one leaf as modelled and turned round, before the sun and against it, with a flat normal map and without any. No other light falls on it. Both of its faces must be as bright. Luminance at 6 m; at 40 m, in a further shadow cascade, the leaf light gives the same to 0.0001:

| | Sun before: as modelled | turned round | Sun behind: as modelled | turned round |
|---|---|---|---|---|
| Standard material | 0.1063 | 0.0000 | 0.0000 | 0.0000 |
| Bevy 0.20.1's transmission | 0.1063 | 0.0000 | 0.0963 | 0.0000 |
| Leaf light | 0.1063 | 0.1060 | 0.0963 | 0.0965 |
| Standard material, no map | 0.1061 | 0.0000 | 0.0000 | 0.0609 |
| Bevy's transmission, no map | 0.1061 | 0.0964 | 0.0964 | 0.0683 |
| Leaf light, no map | 0.1061 | 0.1061 | 0.0965 | 0.0965 |

`crown walk` and `crown compare` draw one tree of the library, at twice its size (9 m tall for `tree_small_02`), on the way from 50 m to 2 m, the eye on the crown, with a fixed exposure. The reference is the whole mesh with the same leaf light, at sixteen samples a pixel and with shadow maps of 2.3 cm a texel at most, which tell its leaves apart: it tells whether thinning, one sample a pixel and [the crown's own shade](/algorithms/crown-shade.md) keep the light, not whether the light is right. At 720 lines, the mean luminance of the crown, and the part of it under a twentieth of the sky behind:

| Sun behind the tree | Eye at | Light: before | with leaf light | reference | Dark: before | with leaf light | reference |
|---|---|---|---|---|---|---|---|
| High | 50 m | 0.0299 | 0.0423 | 0.0440 | 42% | 19% | 10% |
| | 32 m | 0.0303 | 0.0428 | 0.0447 | 42% | 19% | 11% |
| | 22 m | 0.0315 | 0.0447 | 0.0458 | 43% | 20% | 12% |
| | 14 m | 0.0312 | 0.0477 | 0.0492 | 47% | 20% | 13% |
| Low | 50 m | 0.0338 | 0.0578 | 0.0444 | 47% | 21% | 10% |
| | 32 m | 0.0275 | 0.0476 | 0.0434 | 45% | 20% | 11% |
| | 22 m | 0.0445 | 0.0472 | 0.0418 | 46% | 21% | 12% |
| | 14 m | 0.0530 | 0.0514 | 0.0468 | 48% | 21% | 13% |

"Before" is a scatter without `Leaf`; "with leaf light" is also thinned piece by piece, and the crown itself gives the sun's shade where the maps are too coarse. With those maps alone, of 18 cm a texel, the sun gets through: the same crown would send 0.060 to 0.062 under the high sun, and 0.057 to 0.074 under the low one. Under the low sun a few highlights hold up to 71% of the light before and 41% after. At one sample a pixel the figures vary with them, as those of the whole mesh do (0.0422 to 0.0560): read the dark part there. Closer, where every way draws the whole mesh, the crown's light goes from 0.0254 to 0.0472 at 10 m and from 0.0176 to 0.0359 at 2 m, under the high sun. What stays darker than the reference comes from drawing one sample a pixel: the whole mesh drawn so has the same dark part, 20 to 25%. Smoothed as at T3, the eye still, less of it is left: 8% at 22 m and 10% at 14 m, where 17 and 19% is without the leaf light. That tells the two apart, not how far either is from the reference: the smoothing mixes some sky into the pixels at an edge.

Other plants, high sun, before and after: the needles of `fir_sapling_medium` at 14 m, light 0.0064 to 0.0201, dark part 93 to 30%; `island_tree_01` at 14 m, 0.0172 to 0.0290 and 70 to 30%; the bush `shrub_02` at 3 m, 0.0484 to 0.1150 and 24 to 0.1%.

With the lighting of T3 (`sky=map cascades=4`: an environment map in place of the even light of the sky, ambient occlusion, soft shadows) and a high sun, the gain is alike at the two places tried. At 14 m the crown's light goes from 0.0274 to 0.0554 and its dark part from 45 to 17%; at 6 m, from 0.0226 to 0.0437 and from 57 to 22%.

Six frames of a sidestep at walking pace (1.4 m/s, 60 frames a second), 30 m away, tell how much the crown flickers: the change of its light from one frame to the next, averaged over its pixels.

| Sun, lines | Before | With leaf light | Whole mesh, same light |
|---|---|---|---|
| High, 720 | 0.066 | 0.065 | 0.072 |
| Low, 720 | 0.076 | 0.087 | 0.084 |
| High, 1080 | 0.067 | 0.066 | 0.070 |
| Low, 1080 | 0.082 | 0.083 | 0.084 |
| High, 720, smoothed as at T3 | 0.019 | 0.017 | 0.016 |
| Low, 720, smoothed as at T3 | 0.018 | 0.017 | 0.016 |

At one sample a pixel a lit crown flickers no more than a black one under the high sun, and up to 14% more under the low one; the temporal antialiasing of T3 (`smooth`) takes the difference away. FXAA, at the tiers below, was not tried.

These are pictures drawn by the processor (SwiftShader), without the bloom and the motion blur of the engine's tiers and, but for the last two rows, without their antialiasing. No graphics card was timed.

# Reuse

`osage_props::leaf_light::light_leaf(pbr_input, through, within)` is a WESL function for any Bevy material with a `PbrInput`. `within` tells where the leaf is in its crown, or that no shade is known. [Pictures](/algorithms/crown-pictures.md) hold many leaves in a texel and light them by a sum over all their directions. In a scatter, put a `Leaf` beside it ([osage-props](/modules/osage-props.md)). [Aggregate thinning](/algorithms/aggregate-thinning.md) piece by piece comes with it, where the scatter has levels of detail and is seen up to a distance.

[^habel]: Habel et al. 2007
[^majasalmi]: Majasalmi and Bright 2019, figure 3
[^wyman]: Wyman et al. 2013
[^gltf]: Khronos Group
[^bevy]: Bevy pull request 26770
[^epic]: Epic Games
[^filter]: Tokuyoshi and Kaplanyan 2021
[^swiftshader]: SwiftShader
[^own]: osage design
