---
type: Algorithm
title: Specular sky and ground on a standard material
description: Approximate a rough reflection of two constant hemispheres using the existing physical material response.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-gloss.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [materials, lighting, rendering, web]
sources:
  - id: design
    title: D-1229, Approximate rough sky reflections on selected faces
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1229--approximate-rough-sky-reflections-on-selected-faces
  - id: pmrem
    title: Three.js r187, PMREMGenerator
    resource: https://github.com/mrdoob/three.js/blob/r187/src/extras/PMREMGenerator.js
  - id: reflection
    title: Three.js r187, environment reflection direction
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/envmap_physical_pars_fragment.glsl.js
  - id: brdf
    title: Three.js r187, physical indirect lighting
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_physical_pars_fragment.glsl.js
  - id: polygon
    title: Osage D-715, Integrating an aperture clipped at the receiver horizon
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/paris-passage-skin.md
  - id: shelter
    title: Osage D-1229, Uniform sky attenuation on painted supports
    resource: https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1228-to-d-1230--shared-daylight-materials
  - id: ellipse
    title: D-1235, Approximate rough sky openings without angles
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1235--approximate-rough-sky-openings-without-angles
  - id: ggx
    title: Eric Heitz, Sampling the GGX Distribution of Visible Normals
    resource: https://jcgt.org/published/0007/04/01/
  - id: test
    title: Uniform lifecycle, masking and GGX integration
    resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-gloss.test.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-26T15:30:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Beneath a roof, painted edges can receive little direct sunlight.
Three.js hemisphere lights supply diffuse irradiance. With no
environment map, the standard material lacks the corresponding
specular sky response[^brdf]. The [ground visibility field](sky-visibility.md)
measures diffuse shelter on nearly horizontal surfaces.

# Idea

Approximate a filtered environment made of two constant radiances
above and below a level horizon[^design]. Use the existing specular
response of the material, including its view dependence and dielectric
or metallic reflectance. Keep the diffuse input unchanged.

# Method

Let r be the shader's final perceptual roughness and a = r².
Reflect the negative view direction about the shading normal.
Mix this reflection towards the normal by a² as in the environment
reader[^reflection]. Let h be the world Y component of the normalized
result. A transition width w = 2a/(1+a) approaches twice the GGX
slope scale for a smooth finish and one for a rough finish. Use
the following approximation to the fraction of light from the sky.

~~~text
f = 0.5 + 0.5 h / sqrt(h² + w² (1 − h²))
~~~

At maximum roughness this gives the cosine-weighted fraction
(1+h)/2. At the horizon the two colours contribute equally.
The shader multiplies through by the direction length and 1+a to
avoid an extra normalization and division. Bound the square root
argument below by 10⁻⁸ and clamp the fraction to [0,1].

Interpolate from ground to sky by f in the open. Under a roof keep
the ground weight 1 − f and replace the sky weight by the visible
part of f. The roof itself contributes zero radiance. Add the result
before the standard indirect specular evaluation. An optional scalar
vertex attribute modulates this contribution after interpolation and
clamping.

## Optional strip roof

Take the long axis in the horizontal XZ plane and rotate it a quarter
turn for the transverse axis. Transform each vertex into world space,
including any batch and instance transforms. Project the displacement
from the first station along both axes. Add each segment's rise times
the clamped fraction along that segment to the initial roof elevation.
Pass the signed transverse position u and height to the roof g to the
fragment. The interpolation is exact within each linear segment.

At this point consider the roof an infinitely long level strip with
half-width b. For each of the two signs s = ±1 let e = b − su be the
distance to that edge. Use coordinates along, up and across the roof.
The visible directions through this side satisfy two hemisphere tests.
The direction has positive dot product with both world up and the
edge normal (0,−e,sg).

Let d = (x,y,z) be the unit lobe axis from the reflection calculation.
The approximation f above is exactly the projected area of the sky
for a cosine distribution about d, stretched by the matrix
A = wI + (1−w)ddᵀ. A hemisphere of inward normal n becomes a
hemisphere of normal An in cosine space. For each side, intersect the
transformed sky and edge hemispheres with the cosine hemisphere.
Each bounding arc contributes its length times the dot product of
its unit inward normal with d, divided by 2π[^polygon]. Both sky arcs
together cover π and contribute f − ½. Use the following other two
arc lengths for each side.

~~~text
q = sz
p = gq − ey
L² = (1−w²)p² + w²(g²+e²)
edge arc = atan2(|x| L, −gy − eq)
cosine arc = atan2(|x| g, e(x²+z²) + gyq)
contribution = ((p/L) × edge arc + cosine arc) / (2π)
~~~

Add both contributions to f − ½ and clamp to [0,f]. Bound |x| below
by 10⁻⁵ to avoid coincident arc endpoints. Use at least 1 cm clearance
for the angle calculation. Blend back to the full sky with a smooth
cubic over the first 2 cm above the underside.

## Elliptic approximation

The light option[^ellipse] estimates each opening without tracing
the bounding arcs. In cosine space let U and V be the projections
of the transformed unit sky and edge normals onto the lobe axis.
Let c be the dot product between these normals. With the above
symbols and K² = (1 − w²)y² + w²,

~~~text
U = y/K
V = p/L
c = ((1 − w²)yp − w²e)/(KL)
S = (U + V)/2
B = sqrt((1 − c)/2)
J = 1 − B
~~~

For the wedge, let P₊ and P₋ be the weights in the forward and
backward cosine hemispheres. The signed projected area P₊ − P₋
is S. Approximate the square of E = P₊ + P₋ by interpolating
its squared values along three orthogonal axes, weighted by the
squared direction cosines of the lobe.

On the bisector of the two normals the entire opening faces
forward, giving E = √(1 − B²). On their difference each half
projects equally and E = J. On the common intersection line
each hemisphere sees the same azimuthal fraction. There
E = 2 acos(B)/π. Approximate this last square by J² + .8 BJ.
It preserves both endpoints and rounds the coefficient 8/π²
near B = 1. The squared projection along the intersection is
the squared axial cosine after inverse stretch. After substitution,

~~~text
H = .4 w²x² / (w²x² + y² + z²)
E ≈ sqrt(J² + 2B (S²/(1+B) + HJ))
P₊ ≈ (S + min(E, 1 − |U−V|/2))/2
~~~

The cap limits each opening to the smaller of its two hemispheres.
Sum both sides and use the same clamp and clearance fade as for
the arcs. The shader reuses the unnormalised ray and the horizon
inverse length.

# Invariants

Use an opaque MeshStandardMaterial with no assigned environment.
An active scene environment disables the approximation in the shader.
The ordinary lights, material properties and geometry stay unchanged.
A lighting update changes the two RGB uniforms in place. The mask
choice, roof quality and segment count determine the program variant.
A cached lighting copy sees the same
uniforms. Releasing a compiled source clears its renderer programs
before reuse and sets both shared radiances to zero.

# Cost

Two RGB uniforms, reflection and vector arithmetic, one inverse
square root and the existing BRDF lookup. The masked path adds one
scalar vertex input and one interpolated scalar. No additional
texture, draw or render target is needed.

The strip adds six scalar uniform components and three per segment,
one clamped ramp per segment per vertex, and two interpolated scalars.
Below the roof the full variant evaluates four arctangents, two edge
lengths and a direction normalization. The light variant uses two
edge inverse square roots, four square roots and three scalar divisions
in addition to the reflection. The shader skips masked-out fragments
and requires no per-placement roof values. Device timings are open.

# Failure modes

A uniform sky omits neighbouring walls, local lights and the solar
disc. The strip omits roof ends, protruding beams, self-occlusion
and re-emission from the underside. Clamp station heights beyond
the two ends. A triangle spanning a change of grade interpolates
through it. A local level strip can produce large errors on smooth
finishes when a ray nearly grazes a tilted roof. Use this model for
rough paint. The approximation supplies the radiance term only.
It omits the environment's irradiance-dependent multiple scattering.
Low roughness makes a horizon sharper and more sensitive to motion.

# Alternatives

A prefiltered mipmapped radiance environment map (PMREM)[^pmrem]
preserves directional detail and is the quality reference. It needs a
capture or source map, preparation, storage and filtered sampling.
A linear sky blend spreads a glossy reflection too broadly.
A sharp hemisphere step ignores roughness.

For a long roof, D-1229[^shelter] scaled the entire sky by .45.
A [diffuse field](sky-visibility.md) can distinguish positions
under a roof but lacks reflection direction and roughness.
Three.js r187's area-light integrator[^brdf] transforms an emitter
to cosine space and estimates clipping by a sphere. Osage's
[passage aperture](paris-passage-skin.md)[^polygon] sums the clipped
arc contributions directly, preserving the visible shape of a long
narrow opening. Reuse this stronger geometric reference for an
isotropic lobe with the existing horizon width. Compare the
result with the sphere approximation for the same transformed
openings and independently with sampled GGX radiance.

The 26 December 2026 target is RMS visible sky weight error under
.03 and at least a twofold reduction against the .45 factor on
long horizontal strips, including near the edge. Verify symmetry
and separated ground, diffuse and mask paths. Use a static
piecewise grade for local clearance, no extra textures, draw
calls or per-instance streams. Compare the effect of replacing
graded rays by a level section separately. A narrow or steep roof
can require a full directional capture.

# Oracle

Run `node --test crates/osage-hologram/web/sky-gloss.test.mjs`[^test].
The CPU reference integrates GGX reflected directions for the
prefilter's coincident normal and view[^ggx]. Sample the polar
cosine z by the inverse distribution used by the PMREM. For each
ring take the fraction of its azimuth above the horizon and weight
by z. Compare the normalized sum against the formula at 13 roughness
values from 0.045 through 1 with a denser band near the horizon.
Over 1,664 points the sky fraction RMS error is 0.00434 or less
and the peak is below 0.00963. A linear mixture gives RMS 0.13451.
The calculation excludes finite cube resolution, mip interpolation
and final shading. The tests also check the standard shader template,
mask selection, invalid updates, shared uniforms and repeated removal.

A separate WebGL2 SwiftShader check used 2,048 normals on dielectric
paint (#647787, roughness 0.48). Bake a 1024 × 512 two-colour map
(#d7e9ff above, #a39e92 below, converted to linear RGB and scaled by
1.32/π) with r187's PMREM generator. Keep the matching hemisphere
light as the sole diffuse source by restoring indirect diffuse after
the PMREM specular calculation. The linear luminance RMS error
against that reference fell from 0.02528 to 0.000244. The peak
was 0.000516 or less. Excluded pixels stayed identical. This
measures one synthetic environment and finish. It says nothing
about frame pacing or reflections of nearby structures.

## Roof comparison

The same Node oracle samples 8,192 GGX rays per lobe with the above
polar distribution and golden-angle azimuth. Intersect each upward
ray with an infinite 7.6 m wide strip. Use seven positions spanning
3 cm to 4 m of clearance, including a point outside the edge,
seven vertical direction cosines, twelve azimuths and 13 roughness
values. Compare 7,644 lobes with and without a 2% longitudinal grade.
For the slope the ray intersects the inclined plane. A ray that
never reaches the plane sees the sky.

| Roughness | Roof | RMS sky weight error | Signed error range |
|---|---|---:|---:|
| .045 to 1 | Level | .00343 | −.01549 to +.01704 |
| .045 to 1 | Grade 2% | .02833 | −.74483 to +.90285 |
| .42 to .54 by .01 | Level | .00475 | −.01599 to +.01711 |
| .42 to .54 by .01 | Grade 2% | .00861 | −.03132 to +.03650 |

On the level strip across the wide roughness range the .45 factor
gave .23464 RMS. The clipped sphere approximation[^brdf] gave
.03284 using the same two transformed openings. Each opening's vector
form factor is half the sum of its two unit inward normals.
The lower bound max(0, sky fraction + edge fraction − 1) per side
gave .06673. It drops the entire axial reflection at the horizon.
The largest graded error occurred at roughness .045 and direction
cosine y = .05. At .48 the maximum graded error was .03136.
These comparisons use numerical quadrature on the ideal strip.
They exclude the actual beam geometry and finite roof ends.

A separate WebGL2 check on Chromium 155 SwiftShader, Three.js r187,
read the added radiance into a 64 × 32 float target. Encode the sky
in red and the ground in green. Sweep 64 azimuths and 32 positive
normal depths under an orthographic eye. Set every eighth mask to
zero. Use one and ten segments on plain, instanced and batched meshes
at all 13 paint roughness values. Across these 78 charts, absolute
error against the CPU formula stayed below 4.40 × 10⁻⁷ for sky and
10⁻⁷ for ground. Excluded cells stayed at zero. This checks shader
arithmetic separately from the GGX comparison.

## Finite structure

A separate CPU check used the graded S6 geometry[^shelter] and the
fixed [lighting envelope](../modules/viaduct-profiles.md). Take the
first, middle and last column pairs (indices 0, 1, 38, 39, 76 and 77).
At local heights .6, 2, 3.5 and 4.4 m, offset each centre .32 m in
each of the four horizontal directions parallel or perpendicular
to the deck. Increase the longitudinal offset to .40 m at 4.4 m.
At each point aim the lobe outward and again at 45° from
outward. Use vertical direction cosines 0, .3 and
.8, taking the horizontal azimuth step from along the strip towards
the transverse direction. Trace 4,096 GGX rays per lobe at roughness
.48 with two-sided triangle intersections. Compare the 3.8 m
half-width strip with clearance from the actual local elevation.

| Blockers | Triangles | Arc RMS | Ellipse RMS | Sphere RMS | .45 RMS |
|---|---:|---:|---:|---:|---:|
| Finite deck | 84 | .05709 | .05580 | .05695 | .27580 |
| Add beam geometry | 6,348 | .06694 | .06824 | .07580 | .27467 |
| Full fixed envelope | 23,748 | .07331 | .07572 | .08447 | .27461 |

With the full envelope the arcs gave mean signed error +.01722.
95 of the 576 absolute errors increased against the .45 factor.
Near the end the missing opening gave an error of −.32522.
At the upper trim the missed occlusion gave +.26784. The infinite
model omits both features. These isolated lobes measure visible
sky weight in the space around each support. They do not measure
the final shading on the surface.

For the ellipse the bias was +.02419. It lost to the constant
in 100 of 576 cases. On the central pair against the deck alone
RMS was .01246 against .00636 for the arcs. Finite ends and
trim matter more than this approximation in the full envelope.

On the 7,644 paint lobes the ellipse gave horizontal RMS .00951,
against .03129 for the sphere. With a 2% grade the ellipse gave
RMS .01182 and peak .05222. A second distribution of 8,192
poses and 16,384 rays per pose gave .00862 against .02840
on the horizontal strip. This distribution also informed design.
The 2% grade peak reached .90449 on the broad roughness sweep.
Stay within the tested rough paint range. Repeating the WebGL
comparison for the 13 paint roughnesses gave maximum error
below 4.4 × 10⁻⁷ against each corresponding scalar expression.

# Reuse

Call `useSkyGloss(material, {sky, ground, intensity})` before making
lighting variants. Supply two linear Three.js colours and a finite
nonnegative scale. For uniform hemispheres matching a HemisphereLight,
start with its two colours and its intensity divided by π. Set
`masked: true` only if every geometry has a scalar `osageSkyGloss`
attribute. Use zero for excluded faces and one for painted faces.
Separate vertices across a discontinuity. A normalized byte suffices.
The masked paint grain hook shares the same attribute and varying
in either installation order.

For shelter, supply `shelter: {halfWidth, centres}` once at installation.
Use a positive half-width and 2 to 17 Three.js Vector3 centres of the
underside in local world metres. Keep the centres within 1 mm of
one straight XZ axis in strictly increasing order along that axis.
Split triangles at changes of grade. Provide full sky radiance.
The binding snapshots the station values. Omit the shelter from
lighting updates or repeat the same object.
Use `shelter.quality: 'light'` for the elliptic approximation or
the default `'full'` for arcs. Changing quality requires a new
binding. For both, keep the same ground term and update the
unobstructed sky colour.

Keep the returned function. Between frames call its
`update({sky, ground, intensity})` method with all three values.
Release hooks in reverse installation order. Discard cached variants
before installing a different binding.

[^design]: [Comparison and constraints](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1229--approximate-rough-sky-reflections-on-selected-faces).
[^ellipse]: [Comparison for rough paint](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1235--approximate-rough-sky-openings-without-angles).
[^pmrem]: [Three.js r187 PMREM generator](https://github.com/mrdoob/three.js/blob/r187/src/extras/PMREMGenerator.js).
[^reflection]: [Environment sampling](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/envmap_physical_pars_fragment.glsl.js).
[^brdf]: [Physical lighting](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_physical_pars_fragment.glsl.js).
[^polygon]: [Clipping the aperture before integration](paris-passage-skin.md).
[^shelter]: [Graded bridge trial](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1228-to-d-1230--shared-daylight-materials).
[^ggx]: [Visible normal sampling](https://jcgt.org/published/0007/04/01/).
[^test]: [Node oracle](https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/sky-gloss.test.mjs).
