---
type: Algorithm
title: Light through a leaf
description: Light a leaf by what the side facing the eye reflects and by what comes through from the other side, with a ratio for each colour, so that a crown against the sun is not black; each light is added once, with one shadow lookup, as on an opaque sheet.
resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/leaf_light.wesl
licence: MIT OR Apache-2.0
status: draft
tags: [vegetation, lighting, transmission, shadows, rendering]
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
  - id: lighting
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_pbr/src/render/pbr_functions.wesl
    title: "Bevy 0.20.1, forward material lighting and transmitted shadows"
  - id: winding
    resource: https://github.com/bevyengine/bevy/pull/26770
    title: "Bevy, Fix back-face shading of double-sided materials with tangents and no normal map, merged 2026-12-08"
  - id: settings
    resource: https://github.com/smichea/osage/blob/main/crates/osage-props/src/leaf.rs
    title: "osage, leaf material and pipeline specialisation"
  - id: comparison
    resource: https://github.com/smichea/osage/blob/main/crates/osage-props/tests/leaf_light.rs
    title: "osage, matched sheets under direct light, colour by colour"
  - id: readback
    resource: https://github.com/smichea/osage/blob/main/crates/osage-props/tests/support/mod.rs
    title: "osage, software view and readback of a moving pose"
  - id: epic
    resource: https://dev.epicgames.com/documentation/unreal-engine/shading-models-in-unreal-engine
    title: "Epic Games, Shading models in Unreal Engine: Two Sided Foliage"
  - id: filter
    resource: https://jcgt.org/published/0010/02/02/
    title: "Yusuke Tokuyoshi, Anton S. Kaplanyan, Stable Geometric Specular Antialiasing with Projected-Space NDF Filtering, JCGT 10(2), 2021"
  - id: own
    resource: "osage's own design and measurements, 2026-12-26 to 2026-12-30"
    title: osage design
generated: { by: "OpenAI/Codex", at: "2027-01-02T11:17:27Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Seen against the sun, a leaf glows, yellower than with the sun behind you: it lets through nearly as much red and green as it reflects, and little blue. Lit as an opaque sheet it is black, and a crown between the eye and the sun becomes a hole cut in the sky.

Models of leaves are single sheets, half of them turned away from any eye. On a mesh with tangents, Bevy 0.20.1 does not turn the normal that offsets shadow lookups on that half, with a normal map or without[^lighting]. The lookup starts beneath the leaf, in the leaf's own shadow: a leaf in full sun is black when seen from its back, and Bevy's diffuse transmission fails on the same half.

Without a normal map the shading normal stays turned away too, and the back of a leaf takes the light of the wrong side. [Frame pacing](/techniques/frame-pacing.md) brings this second case about when it takes the map away to save work. Upstream has mended it since[^winding].

# Idea

Give the leaf a second Lambertian lobe turned away from the eye, as in glTF's diffuse transmission[^gltf]. It takes the light of the far side and shows it on the near one. The near side keeps the artist's colour. What comes through is told for each colour, and held for each colour to what the leaf does not reflect.

A sun, a lamp or a spot is on one side or the other, so for each of them one lobe only is not zero. One sum over the lights is enough, and one shadow lookup for each, which starts on the side where the light is.

# Method

Once, when the model is placed:

1. Choose the leaves by the model's own materials, before anything makes them opaque. They are what is drawn from both sides and cut out or blended by its alpha. Or they are the one material that is named by its index: this replaces the rule, and nothing else is taken if it does not fit. As it is drawn, the material must be opaque or cut out, lit, not metallic, and without transmission, clear coat, anisotropy or a parallax map. Grass lit as the ground keeps its upright normals and does without this light.
2. Draw the leaves from both sides, forward. Give the wood that bears them the same material with nothing let through, seen from the sides it had. Twigs then thin with the leaves, and all stands in the same shade.
3. A normal map serves only a mesh that has texture coordinates and tangents. Where one of the three is missing, leave the map and the tangents out of the vertex and fragment programs alike[^settings]: Bevy then turns the shading normal on a back. Where all three are there, keep them: Bevy turns the mapped normal.

For a fragment whose shading normal `N` faces the eye, with base colour `b` and `t` the light let through over the light reflected, by colour:

4. Turn the geometric normal, by which shadow lookups are offset, to the side the eye sees, out of the leaf. The winding tells that side, corrected by the sign of the model matrix's determinant.
5. Take the colour let through as `min(b·t, 1 − b)`.
6. For each sun, and each lamp or spot near, tell the side by `N·L`. Where the light is on the side that the eye sees, add what the standard material does with it, highlight included. Where it is behind, add its Lambertian light on `−N` with the colour let through; if `t` is zero (wood), pass on to the next light. Either way look its shadow up once, offset on the side of the sheet where it is: that of the geometric normal, since a relief may lean the other way. Contact shadows count on the near side only: what the picture holds stands before the leaf, not behind it.
7. Where the shadow map is too coarse to tell leaves apart, or holds none of them, take the sun's shade from [the crown itself](/algorithms/crown-shade.md), and from the map only what other things cast.
8. Rectangular lamps, which cast no shadow, and light from all around (irradiance volumes, environment maps, ambient light) are on both sides. Add them as the standard material does, then their diffuse light on `−N` with the colour let through, dimmed by the same ambient occlusion. A lightmap tells the near side only.
9. Fog and display as usual.

`Leaf` gives `t` for red, green and blue: 0.93, 0.93 and 0.13 for broad leaves, 0.56, 0.55 and 0.36 for conifers' needles. By luminance a broad leaf lets through 0.90 of what it reflects, needles 0.55. They come from the mean spectra of 54 samples of deciduous trees and 18 of evergreen conifers[^majasalmi], traced from the published figure, one point every 3 nm, and turned to linear sRGB under daylight with fitted colour matching functions[^wyman]. Over the visible band the traced curves of broad leaves have the means that the paper prints: 0.080 reflected and 0.058 let through, for 0.08 and 0.06. Blue is the least sure: 0.07 to 0.16 from a light of 5 000 K to one of 8 000 K. Species differ much, and a model's texture may hold some light let through already. The shader takes any `t`; a `Leaf` has these two.

# Invariants

- A leaf is as bright whichever of its faces the model calls the front, before the sun and against it.
- For a colour up to one, its two diffuse lobes never give back more light than they receive, in red, green or blue: `b + min(b·t, 1 − b) ≤ 1`. Above one it lets nothing through. Highlights come on top, as on the standard material.
- One shadow lookup for each sun, lamp or spot that has a shadow map, as on an opaque sheet, whichever side it is on and whoever tells the crown's shade; none for one behind wood.
- With `t` = 0, where the shadow map tells the shade, the result is the standard material's, seen from the right side.
- The mask, the texture coordinates, the vertex colours and the motion vectors are the standard material's. So is the geometry, but where [thinning](/algorithms/aggregate-thinning.md) has pieces go one by one.
- All the levels of detail of a mesh, and the copy drawn early for its pipeline, share the choice of what is leaves.
- The material is made from the glTF source, not from a standard one that [frame pacing](/techniques/frame-pacing.md) may have taken maps from. Pacing takes the maps of leaves and gives them back as it does for other materials.
- Without its plugin, at T4 or under traced light, every piece keeps its standard material, and nothing is prepared.

# Cost

One more Lambertian term, one more ambient term and a few branches per fragment; where the shadow map is coarse, also what [the crown's own shade](/algorithms/crown-shade.md) costs. No pass, and no texture but the grid of that shade. The leaves are drawn forward: the deferred buffers have no room for a second lobe. When pacing takes the normal map away or gives it back, the leaves may need another pipeline.

Where an environment map lights the scene, as at T3, each fragment of a leaf reads it a second time, for the far side, as with Bevy's transmission.

One `tree_small_02` at twice its size, its whole mesh, was drawn by an Iris Xe on 2026-12-30, by the code here: milliseconds of the card for the main pass and, in brackets, for the whole frame. Each is the median of three rounds of 80 frames[^own]. The same frame took up to a quarter more or less from one round to another, so compare ways within a column, not milliseconds.

| | 14 m | 6 m | 2 m |
|---|---|---|---|
| T2's light, 720 lines: standard material | 6.0 (15.4) | 9.1 (19.2) | 11.8 (21.9) |
| Bevy's transmission | 6.6 (16.7) | 9.8 (20.2) | 12.5 (22.7) |
| Leaf light | 6.6 (16.8) | 10.8 (21.3) | 13.8 (23.8) |
| T2's light, 1 080 lines: standard material | 8.1 (18.2) | 13.6 (23.0) | 17.6 (27.4) |
| Bevy's transmission | 7.5 (16.0) | 14.8 (24.5) | 17.6 (27.7) |
| Leaf light | 8.5 (17.7) | 16.0 (26.6) | 19.9 (29.7) |
| T3's light, 720 lines: standard material | 5.7 (34.3) | 8.9 (34.0) | 10.5 (32.5) |
| Bevy's transmission | 6.4 (33.3) | 12.1 (32.8) | 16.8 (42.2) |
| Leaf light | 6.6 (33.8) | 11.1 (33.7) | 14.5 (38.4) |

Within a round, the main pass of the leaf light takes ×1.0 to 1.2 of the standard material's at T2, by the median of the three, and ×1.2 to 1.4 at T3. Bevy's transmission takes ×1.0 to 1.1 and ×1.1 to 1.6. That card's driver (Mesa 26.2.5) builds the pixel shader of the leaves in 3 081 instructions at T2, for 2 814 with the standard material and 4 543 with Bevy's transmission; at T3 in 5 567, for 3 945 and 7 063. At T2 it runs out of registers, as the two others do not: 17 are written out to memory and 22 read back. What a wood costs is told with the [crown pictures](/algorithms/crown-pictures.md#cost).

# Failure modes

- Stems in the same material as the leaves are lit as leaves. A material that is named is drawn from both sides, even if the model drew one.
- A `Leaf` that selects nothing lets no light through, and warns. Some models mark their leaves as opaque: in the library `pine_tree_01` needs `on_material(2)`, and `grass_bermuda_01` `on_material(0)`.
- A lightmap tells what falls on the near side only: nothing of it comes through a leaf.
- Contact shadows darken the near side only, and the less of a sun's light the more the crown tells its shade.
- Two sets of ratios tell neither one species from another nor how light spreads inside a leaf.
- At one sample a pixel thin needles still break up: this changes what a leaf sends, not its outline.
- Light does not pass from leaf to leaf. Deep in a crown the ambient light alone fills in.
- A leaf that [thinning](/algorithms/aggregate-thinning.md) has made larger is lit where it stood before it grew. It may show the light of a place some centimetres away.
- Smaller sizes of a texture mix what lies between the leaves into their colour. That of `tree_small_02` is dark there: by calculation, the leaves' mean luminance goes from 0.141 at full size, 1 024 texels a side, to 0.113 after five halvings and 0.073 after seven. The models of this library are read at full size only. Before a texture gets smaller sizes, spread the leaves' colour over what lies between them[^own].
- Highlights sparkle. On the walk below, at one sample a pixel, the pixels brighter than the sky hold 11 to 19% of the thinned crown's light under the high sun, and 28 to 35% under the low one. With sixteen samples that light spreads into a sheen: such pixels hold 4 to 14%, and 21 to 26%. By an earlier measurement, whose raw output was not kept, highlights make about a fifth of the change from one frame to the next, and the outline half of it[^own]: measure that again before relying on it.

# Alternatives

- **Bevy's diffuse transmission** (`StandardMaterial::diffuse_transmission` with `TransmittedShadowReceiver`)[^lighting]: the strongest baseline, and most of the way with no shader at all. On the walk below, from 10 to 2 m, the same leaves with one ratio of 0.91, which lets as much light through a green leaf, get 66 to 70% of the light that the leaf light adds, and no more of the crown is dark: 21 to 29%, where 50 to 61% is without either. The crown keeps 14 to 18% less light, since up to 0.20.1 the leaves turned away from the eye shade themselves from the sun. At 14 m it sends 5% more: nothing stops the sun there, where the shadow map is too coarse. One ratio serves the three colours, and both shadows are always looked up. Ambient occlusion does not dim what comes through.
- **The first version here** ([D-1250](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1250--let-light-through-foliage-without-changing-the-mesh), 2026-12-26): Bevy's transmission with the geometric normal turned on a leaf's back, one grey ratio, 0.75 for broad leaves and 0.5 for needles, held by the brightest colour, and both shadows looked up. On the same walk, from 10 to 2 m under the high sun, it gave 81 to 82% of the light that this one adds, and as much of the crown was dark, to half a point. That is about what the ratios give: 0.75 over 0.90. The two were compared on 2026-12-27, by SwiftShader, before the crown had its own shade[^own]. The [measurements published with it](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#two-sided-leaf-light-at-fixed-geometry) are of that version, not of this one.
- **Filament** tells the fraction let through, `t/(1 + t)`, in place of the ratio, and looks up a lamp's shadow only if the lamp is before the surface. Its source was [read](https://github.com/smichea/osage/blob/main/research/20-rendering-software.md#keeping-a-lit-crown-legible-through-movement), not run.
- **Habel et al.**[^habel]: a normal map for each face, one thickness map, and light spread inside the leaf. Finer up close. It needs textures that the library's models do not have.
- **Two Sided Foliage**[^epic]: a subsurface colour for the light let through. The same idea, in a proprietary engine.
- **Widening highlights by the change of the normal across a pixel**[^filter]: tried, not kept. With the usual threshold (0.18) the sparkles fell to about the reference's level, the change from frame to frame by 14% and the difference from the reference by 7 to 11%, but the crown lost 17 to 20% of its light, which the reference keeps. With 0.05 it lost 9 to 11%, for 8% less change[^own]. The raw output behind these figures was not kept: measure again before relying on them.

# Oracle

`cargo test -p osage-props --test leaf_light -- --ignored`, with `VK_DRIVER_FILES` set to SwiftShader's driver, runs four tests[^comparison]. All passed on 2026-12-30.

Synchronous compilation still depends on shader assets loading. On a cold start the first picture of the opaque control could be entirely black. The software view now holds the first pose for up to twelve updates, until the pipeline cache is nonempty and every pipeline has been built[^readback]. An incomplete cache fails the test. The previous pose and the capture keep their original frame numbers so that the movement and noise comparisons are unchanged. The view requests one picture and never retries on the basis of its colour. Run the cases serially with `--test-threads=1` after `--ignored` to limit concurrent software rendering.

1. **Both faces.** Pairs of one sheet, as modelled and turned round, of four kinds: with tangents alone, with a flat normal map as well, without tangents, and bright (0.8) with holes cut by a mask. The sun is before them, then behind. The eye is at 6 and at 40 m, each in its own shadow cascade, without and with a pass that draws depth and normals first. For red, green and blue each, both faces must be as bright, to 2%; the light reflected must be that of an opaque sheet, to 2%; and the light let through over the light reflected must be `t`, or `(1 − b)/b` where that is less, to 0.03. On the bright sheet that limit is 0.25, and only the blue of a broad leaf, 0.13, stays under it. The holes must stay black. A wall behind a sheet must hold back all but 2% of what comes through, from the sun, then from a lamp alone.
2. **Each light.** A sheet that shines, with a relief, an occlusion texture and a bar before it, under a sun, a lamp, a spot, a lightmap, an irradiance volume and an environment map, one at a time, on the eye's side. Each pixel must be the standard material's, to 0.4% of the brightest, without contact shadows and with them. From behind, what a sun, a lamp or a spot sends through must be `t/0.75` of what Bevy's transmission does at 0.75. Under light from all around the leaf must be `1 + t` times as bright as an opaque sheet. Both hold to 0.01.
3. **Movement.** The leaf's vertex programs are its own. A sheet moved by a skeleton, by morph targets and by both must be, with its shadow on a wall, the standard material's to 2%, in every pixel: drawn alone, after depth and normals, and blurred by the motion vectors of a frame in which the sheet, its joints and its weights all move.
4. **Thinning.** A crown of 400 sheets that the shader thins, against one whose sheets have beforehand the size that [the law](/algorithms/aggregate-thinning.md) gives them: from the whole mesh and from a coarser one, with the shadow on a wall, alone, after a depth pass and blurred by movement. At most 0.5% of the pixels may differ. None did.

Seven lines of the shaders behind the last three were each broken on purpose on 2026-12-29: the test meant for it failed every time.

`crown sides` (an example of osage-props) draws one leaf as modelled and turned round, before the sun and against it, with a flat normal map and without any. No other light falls on it. Both of its faces must be as bright. Luminance at 6 m; at 40 m, in a further shadow cascade, the leaf light gives the same to 0.0001:

| | Sun before: as modelled | turned round | Sun behind: as modelled | turned round |
|---|---|---|---|---|
| Standard material | 0.1063 | 0.0000 | 0.0000 | 0.0000 |
| Bevy 0.20.1's transmission | 0.1063 | 0.0000 | 0.0962 | 0.0000 |
| Leaf light | 0.1063 | 0.1060 | 0.0962 | 0.0965 |
| Standard material, no map | 0.1061 | 0.0000 | 0.0000 | 0.0609 |
| Bevy's transmission, no map | 0.1061 | 0.0964 | 0.0964 | 0.0683 |
| Leaf light, no map | 0.1061 | 0.1061 | 0.0964 | 0.0964 |

`crown walk` and `crown compare` draw one tree of the library, at twice its size (9 m tall for `tree_small_02`), on the way from 50 m to 2 m, the eye on the crown, with a fixed exposure. The reference is the whole mesh with the same leaf light, at sixteen samples a pixel and with shadow maps of 2.3 cm a texel at most, which tell its leaves apart: it tells whether thinning, one sample a pixel and [the crown's own shade](/algorithms/crown-shade.md) keep the light, not whether the light is right. At 720 lines, the mean luminance of the crown, and the part of it under a twentieth of the sky behind:

| Sun behind the tree | Eye at | Light: before | with leaf light | reference | Dark: before | with leaf light | reference |
|---|---|---|---|---|---|---|---|
| High | 50 m | 0.0296 | 0.0420 | 0.0442 | 43% | 20% | 10% |
| | 32 m | 0.0293 | 0.0427 | 0.0446 | 42% | 19% | 11% |
| | 22 m | 0.0306 | 0.0447 | 0.0454 | 44% | 20% | 12% |
| | 14 m | 0.0311 | 0.0479 | 0.0485 | 48% | 20% | 13% |
| Low | 50 m | 0.0339 | 0.0498 | 0.0455 | 48% | 21% | 10% |
| | 32 m | 0.0241 | 0.0506 | 0.0434 | 45% | 20% | 11% |
| | 22 m | 0.0459 | 0.0488 | 0.0437 | 46% | 20% | 12% |
| | 14 m | 0.0417 | 0.0528 | 0.0498 | 48% | 21% | 13% |

"Before" is a scatter without `Leaf`; "with leaf light" is also thinned piece by piece, and the crown itself gives the sun's shade where the maps are too coarse. With those maps alone, of 18 cm a texel, the sun gets through: on 2026-12-26, before the crown had its own shade, it sent 0.060 to 0.062 under the high sun, and 0.057 to 0.074 under the low one. Under the low sun a few highlights, pixels brighter than the sky, hold up to 66% of the light before and 35% after. At one sample a pixel the figures vary with them, as those of the whole mesh do (0.0453 to 0.0535): read the dark part there. Closer, where every way draws the whole mesh, the crown's light goes from 0.0250 to 0.0480 at 10 m and from 0.0177 to 0.0370 at 2 m, under the high sun. What stays darker than the reference comes from drawing one sample a pixel: the whole mesh drawn so has the same dark part, 18 to 21%. Smoothed as at T3, the eye still, less of it is left: 8% at 22 m and 10% at 14 m, where 18 and 20% is without the leaf light. That tells the two apart, not how far either is from the reference: the smoothing mixes some sky into the pixels at an edge.

Other plants, high sun, before and after: the needles of `fir_sapling_medium` at 14 m, light 0.0064 to 0.0205, dark part 93 to 30%; `island_tree_01` at 14 m, 0.0171 to 0.0295 and 70 to 30%; the bush `shrub_02` at 3 m, 0.0486 to 0.1156 and 24 to 0.1%.

With the lighting of T3 (`sky=map cascades=4`: an environment map in place of the even light of the sky, ambient occlusion, soft shadows) and a high sun, the gain is alike at the two places tried. At 14 m the crown's light goes from 0.0278 to 0.0539 and its dark part from 45 to 16%; at 6 m, from 0.0234 to 0.0456 and from 57 to 22%.

Six frames of a sidestep at walking pace (1.4 m/s, 60 frames a second), 30 m away, tell how much the crown flickers: the change of its light from one frame to the next, averaged over its pixels.

| Sun, lines | Before | With leaf light | Whole mesh, same light |
|---|---|---|---|
| High, 720 | 0.067 | 0.065 | 0.071 |
| Low, 720 | 0.076 | 0.080 | 0.090 |
| High, 1080 | 0.067 | 0.066 | 0.070 |
| Low, 1080 | 0.080 | 0.080 | 0.085 |
| High, 720, smoothed as at T3 | 0.019 | 0.017 | 0.016 |
| Low, 720, smoothed as at T3 | 0.017 | 0.018 | 0.016 |

At one sample a pixel a lit crown flickers no more than a black one under the high sun, and up to 6% more under the low one. With the temporal antialiasing of T3 (`smooth`) it flickers less under the high sun, by 9 and 12% in two runs, and as much under the low one, to 5%, which is how far two runs of the same way differ. FXAA, at the tiers below, was not tried.

All these pictures, and those of `crown sides`, were drawn by an integrated graphics card (Intel's Iris Xe) on 2026-12-29 and 30, by the code here, but for the crown lit by the shadow maps alone, drawn by the processor (SwiftShader) on 2026-12-26. On 2026-12-28 that renderer had given the same light for the two ways of the first table under the high sun, to 3.3%, and the same dark part under both suns, to 1.3 points. Under the low sun a few sparkles move the light by up to 21% from one to the other. The pictures are without the bloom and the motion blur of the engine's tiers and, but for the last two rows, without their antialiasing.

# Reuse

The steps serve any forward renderer. In osage, put a `Leaf` beside a [scatter](/modules/osage-props.md) when it is spawned: `Leaf::BROAD`, or `Leaf::NEEDLE` for a conifer. `Leaf::BROAD.on_material(index)` names the one material that is leaves, by its place in the glTF file, from 0. Leaves that the model blends also need the scatter's `opaque`. [Aggregate thinning](/algorithms/aggregate-thinning.md) piece by piece comes with it, where the scatter has levels of detail and is seen up to a distance. The [renderer](/modules/osage-render.md) registers the material at T1 to T3. Another Bevy app adds `LeafPlugin`.

For a mesh of your own, `Leaf::BROAD.material(base)` makes the material. It needs no `TransmittedShadowReceiver`. The mesh may be moved by a skeleton or by morph targets. A scatter leaves such meshes out.

`osage_props::leaf_light::light_leaf(pbr_input, through, within, cells, between)` is a WESL function for any Bevy material with a `PbrInput` whose two normals are on the side the eye sees. `within` tells where the leaf is in its crown, whose shade `cells` holds and `between` samples; `leaf_shade::outside()` says that no shade is known. [Pictures](/algorithms/crown-pictures.md) hold many leaves in a texel and light them by a sum over all their directions.

[^habel]: Habel et al. 2007
[^majasalmi]: Majasalmi and Bright 2019, figure 3
[^gltf]: Khronos Group
[^wyman]: Wyman et al. 2013
[^lighting]: Bevy 0.20.1
[^winding]: Bevy pull request 26770
[^settings]: osage, leaf.rs
[^comparison]: osage, the leaf_light test
[^readback]: osage, the software view used by leaf_light and the crown tests
[^epic]: Epic Games
[^filter]: Tokuyoshi and Kaplanyan 2021
[^own]: osage design
