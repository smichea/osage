<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 31 — Silhouettes under filtered alpha tests

## Question and baseline, 28 December 2026

A tiny opaque shape in a larger transparent image appears in
many renderers, including the side views produced by
[osage-props](../knowledge/algorithms/tree-cards.md). Inspect the
shared alpha-tested texture preparation. Keep the same geometry,
UVs, base level, RGB bytes at every level, alpha cutoff, texture
storage and draw cost. Can a better choice of **lower-level
alpha bytes** reduce the change of apparent area with distance
while retaining the original shape?

In [D-1282](29-alpha-textures.md) a single scale for the entire
atlas aims at the proportion of passing texels at their centres.
Actual sampling interpolates neighbouring texels before the
test and can mix tiles or levels. In three current 256² tile
sets 14.45%, 16.46% and 27.59% of base texels pass. At the
level with one texel per tile, 22.22%, 22.22% and 33.33% pass
respectively. In the last 1×1 **atlas** texel all three pass.
An individual tile can behave very differently from the average.
Measure filtered area and position before choosing a correction.

## Comparison before implementation

- [Castaño, Computing Alpha Mipmaps](https://www.ludicon.com/castano/blog/articles/computing-alpha-mipmaps/)
  targets coverage with a threshold or scale. The
  [runtime discussion](https://www.ludicon.com/castano/blog/2026/02/runtime-mipmap-generation/)
  distinguishes colour weighting from coverage and considers
  precomputed scales where the content is known. In Osage
  generated pictures can depend on the object instance. A
  texture prepared at load still needs an affordable computation.
- [NVIDIA Texture Tools](https://github.com/castano/nvidia-texture-tools/blob/master/src/nvimage/FloatImage.cpp)
  samples a 4×4 grid inside bilinear cells. Microsoft's open
  [DirectXTex implementation](https://github.com/microsoft/DirectXTex/blob/main/DirectXTex/DirectXTexMipmaps.cpp)
  tests clamped, scaled corners on an 8×8 grid with up to ten
  search iterations in [0, 4]. Use a strong control of this
  family with separate scales for each tile, byte quantisation,
  half texels at the edges, inclusive comparison at one half
  and the nearest measured coverage. Also test a shared scale.
  These are adaptations to the Osage sampler. Neither library
  is linked.
- The [existing sampled histogram](../knowledge/algorithms/cutout-mipmaps.md)
  in the city loader samples a 2×2 subgrid, finds a related byte
  threshold and remaps alpha on either side while protecting
  already dense masks. Include a corresponding control. Keep
  sampler-specific decisions local to the image.
- [Lisyarus compares heuristics and distance fields](https://lisyarus.github.io/blog/posts/exploring-ways-to-mipmap-alpha-tested-textures.html).
  Global coverage can hide loss of thin features. [Alpha
  distribution](https://www.cemyuksel.com/research/alphadistribution/)
  and [hashed testing](https://casual-effects.com/research/Wyman2017Hashed/Wyman2017Hashed.pdf)
  address fractional opacity differently. Here the original
  images are already baked. Keep the base level intact and
  avoid per-fragment noise or a new shader.

## Candidates

Compare the existing atlas, an ordinary uncorrected box pyramid
and the filtered controls above. Study which levels and which
tiles cause the largest errors. Start with adjusting each tile
from the same uncorrected alpha pyramid so errors in an early
decision cannot compound. Consider the actual neighbours at tile
edges. Include a cheaper estimate of bilinear area by integrating
one coordinate exactly along a few evenly spaced strips. A
constant or entirely passing cell needs no integration. Allow
a correction in either direction and evaluate ties after byte
rounding. Analyse shape against the original before retaining
any lower-error scale. Consider local adjustment only if a
single scale cannot retain the shape.

## Oracle

Freeze the [same nine models and thirteen variants](30-indexed-views.md).
Use the 21 views of the three tree sets for exploration and hold
back the other 18 views. The latter include hard outlines,
transparency and very different area fractions. Include empty,
opaque and repeated synthetic patterns, narrow strokes, holes
and adjacent tiles with unequal density.

1. For a frontal card compare passing area against the filtered
   base silhouette under continuous subpixel translation. Use
   independent fine samples of the UV domain. Measure the
   symmetric difference against the reference as well as the
   absolute error in passing fraction. Equal weight per tile
   and projected size. Test integral and intermediate levels
   with linear filtering within and between levels, clamping
   only at the outer edge of the atlas.
2. Start at 128 pixels across and halve down to four, sampling
   intermediate sizes at quarter-level intervals. Report the
   two- and one-pixel extremes separately. A uniform 1×1 mask
   cannot represent partial coverage with a fixed cutoff. Also
   measure changes in signed area error between adjacent scales
   and changes under fractional translations at fixed scale.
3. Aim to reduce mean absolute area error by one third against
   D-1282 on the tree set. Seek lower symmetric difference and
   no increase in mean absolute successive error changes. Compare
   gains, regressions, CPU preparation time and memory with the
   strongest sampled baseline and report results separately on
   the held-out models. Inspect the distribution and the worst
   tile. A win at one grid resolution is insufficient.
4. Before integration, check actual filtered images offscreen on
   a software adapter. Include oblique views, foreground overlap
   and motion. Distinguish the effect of geometry, filtering
   and quantisation. Keep any change optional while device
   timing and the high-level scene comparison are outstanding.
   Do not change the simulation, existing materials or content.

## Initial control and refinement plan

The first evaluation used 337² sample centres per tile,
independent of the coverage search. For each of 21 tiles and
21 sizes, threshold the original base and the candidate
trilinear result at half opacity. The area metric is the
absolute difference of their passing fractions. The shape
metric is the fraction passing on exactly one side. Distance
change measures absolute change in signed area error over 20
quarter-level steps. At each size also evaluate 32 phases of
an output pixel grid. Offset X by 1/32 and Y by 5/32 pixel per
step, wrapping over a pixel. Record the mean absolute change
in passing pixels divided by the projected square area,
including the wrap. This is a translation proxy. A wholly
missing image would score zero on this last measure.

All values are percentage points of the square. For all
alternatives to D-1282, average the unmodified base alpha
bytes into each level and round once. The city histogram
control uses the existing 2×2 sample weights and protected
threshold remap. For 8×8 use the best of up to ten scales,
starting at 1 with [0, 4] as the search interval. Round and
clamp each alpha byte before interpolation. Evaluate a full
atlas, then independent pictures clamped to their edges, then
the full sampler while changing just one picture in row order.
The last case includes the current neighbours.

| Method | Area error | Shape error | Distance change | Translation change | Worst area error |
|---|---:|---:|---:|---:|---:|
| D-1282 | 2.128 | 7.363 | 0.473 | 0.675 | 11.191 |
| Plain box | 4.619 | 7.663 | 0.650 | 0.418 | 18.613 |
| City histogram | 1.493 | 7.236 | 0.325 | 0.690 | 11.191 |
| 8×8 atlas | 1.005 | 7.324 | 0.286 | 0.709 | 11.191 |
| 8×8 per tile | 0.169 | 7.316 | 0.131 | 0.743 | 1.478 |
| 8×8 with neighbours | 0.151 | 7.318 | 0.132 | 0.740 | 1.308 |

At 4.76 pixels across the fourth fir picture has zero
passing area in D-1282 against 11.19% in the reference.
At four pixels the 8×8 neighbour control lowers average area
error from 6.119 to 0.174 points. Its shape error rises from
13.232 to 13.712 and its translation change from 2.139 to
2.660. Restoring area alone can round off the wrong parts of
the silhouette. The cost of the 8×8 control also matters on
generated models.

### Further comparisons before implementation

1. [RunDev on threshold area](https://rundev.me/blog/thresholding-with-anti-aliasing/)
   compares line samples and analytic thresholding. The
   [HPG discussion of bilinear isocontours](https://www.highperformancegraphics.org/wp-content/uploads/2018/Papers-Session2/HPG2018_FastMethodToCalculateVolumetricDivergence.pdf)
   also derives the area under a hyperbola. Use the exact
   area as another control. Cut a bilinear cell into horizontal
   strips wherever either side meets the threshold. In a
   partially covered strip the positive width is a ratio of
   linear functions. Check the logarithmic integral against
   dense samples, uniform, linear, saddle and borderline cases.
   Compare with cheaper one-dimensional sampling and a small
   regular grid.
2. [Nehab and Hoppe on orthogonal projection](https://hhoppe.com/filteringtr.pdf)
   describe least-squares approximation with a reconstruction
   basis. The plain box ignores subsequent bilinear filtering.
   Compare a modest high-frequency correction or a fitted
   bilinear field with filtered coverage correction alone.
   Require improved contours after thresholding. A better
   continuous fit can still produce a worse binary mask.
3. Compare stopping the sampler at four, eight and sixteen
   texels per tile. The fixed tail loses shape information.
   Use the same cap on the original chain and the stronger
   control. A cap may increase aliasing, so include translation
   changes and actual filtered views. Keep storage unchanged.
4. Choose against the initial three sets. Recheck at another
   sampling density and phase. Avoid calibrating parameters
   on the other six models. Distinguish the trade between
   scale stability and translation changes, including at the
   smallest sizes.

### Area and contour cost

Use corner values relative to the cutoff. Split a cell where
either left or right edge crosses zero. Within one strip with
opposite edge signs, let p be the positive endpoint and w the
distance between the two edge values. The fraction passing
on a horizontal line is p / w. Both p and w are linear in the
vertical coordinate. Order the ends so w₀ ≤ w₁. The mean is
a weighted average of p₀/w₀ and p₁/w₁. With r = w₀/w₁,
the weight on the second ratio is (1 − r + r log r)/(1 − r)².
Use one half at equal widths, only the second ratio at w₀ = 0
and a short series near equal widths. Full or empty strips
have no division. Split the outer half cells before evaluation.

On 50,000 deterministic signed corner tuples the analytic
estimate differed from integration with 4,096 horizontal
midpoints by 0.000000023 in mean area and 0.000048828 at most.
The four-line estimate along the stronger gradient differed
from the integral by 0.003960 on average and 0.116581 at most.
Also check axis swaps, reflection, complements away from a
constant cutoff, linear functions, a saddle and a corner with
area (1 + log(1/2))/2. See `math.log`.

A first pine trial finds a trade. With per-tile correction,
clamping at sixteen texels reduces shape disagreement to
6.195 points against 7.367 for D-1282. Translation changes
increase from 0.649 to 1.142. Least squares on the full chain
also improves contours and increases translation changes.
Smoothing does the reverse. Include these trade-offs when
comparing cheaper alternatives.

### Cost refinement before implementation

Consider a 2×2 subgrid histogram within each tile at large
sizes. Accumulate exact integer numerators under bilinear
weights (9, 3, 3, 1) / 16. Choose the closest attainable
fraction, allowing correction in either direction. A direct
scale can miss due to rounding and saturation, so compare
with an endpoint-preserving remap. For smaller tiles compare
the exact or four-line estimator after quantisation, including
the neighbours. Check boundary cases using different split
sizes. Keep the highest level untouched.

Try a modest sharpening of large masks and keep a plain box
or a smoother estimate near the four-texel lower limit.
Compare these with the simpler unsharpened choices. Test
whether keeping the last reliable level prevents disappearance
in the two smallest cases, and measure its cost in apparent
motion. Select a path using the same area, shape and motion
criteria as before. Seek at least half the preparation time
of 8×8 per-tile correction. Keep the simple option when the
difference is small.

### Translation at a few pixels

The 2×2 histogram for tiles of 32 texels or wider and analytic
integration below that produced 0.147 points of area error,
7.318 shape disagreement and 0.133 distance change. Translation
changes remained at 0.745. The four-line substitute reached
0.143, 7.320, 0.134 and 0.737. The histogram alone had a
worst area error of 3.274 points. Keeping the last four-texel
tile for smaller sizes avoids the 1×1 atlas case and keeps
these regular-range results unchanged. A sharper filter at
32 texels and above and mild smoothing below 16 reduced
translation changes to 0.712 at the cost of more changes of
which samples pass during a change of scale. This is still
above the 0.675 of the original.

[Wyman and McGuire](https://cwyman.org/papers/tvcg17_hashedAlphaExtended.pdf)
discuss preserving distant details and how the test interacts
with temporal sampling. Here the test stays fixed, with no
history buffer. Compare the nearest match to continuous area
against minimising the squared error of the number of pixel
centres passing for a range of offsets. At 4×4 and 8×8 the
offset distribution is small enough to evaluate when preparing
the texture. Use a regular two-dimensional grid of offsets,
distinct from the translation path used to score the result.
Bound or penalise changes of mean area. Consider both the scale
of a tile and the choice between the plain and a mildly filtered
version. Keep the uncorrected shape as a candidate. Reject
sacrificing coverage to reduce flicker by hiding an object.

## Software view plan before implementation

Measure single-sample alpha masks in a Bevy 3D view using Mesa
software Vulkan. Include frontal, oblique and sheared quads and
multiple fractional translations. Test linear mip filtering
and the existing anisotropy limit of four separately. Compare
with the same poses and the base texture sampled without
minification. Inspect total visible area averaged over phases,
per-pixel disagreement and change in the passing count. Compare
with D-1282 and the strong 8×8 correction. Finally use the [grouped
placements](28-spatial-batches.md) in a perspective view where
quads and objects can overlap. Compare with a higher-resolution
control, including the cost of the new preparation. No physical
adapter or playable session is part of this test.

### Choice for independent checks

Use a regular 2×2 histogram for the base and tile sides of at
least 32 texels. Scale from the closest count, with a fourfold
upper limit. On 16, 8 and 4 use four lines parallel to the
dominant gradient in each mixed cell, including the actual
neighbours. Keep the four-texel picture for more distant views.
This is the simple candidate. It uses no additional sharpening,
blur, noise, geometry, material or shader.

| Three sets, 337² samples | Area error | Shape error | Distance change | Translation change |
|---|---:|---:|---:|---:|
| Uncorrected box | 4.619 | 7.663 | 0.650 | 0.418 |
| D-1282 | 2.128 | 7.363 | 0.473 | 0.675 |
| D-1282, stop at 8 | 1.594 | 7.192 | 0.206 | 0.793 |
| 8×8 with neighbours | 0.151 | 7.318 | 0.132 | 0.740 |
| 8×8 with neighbours, stop at 8 | 0.091 | 7.091 | 0.069 | 0.824 |
| 8×8 with neighbours, stop at 16 | 0.051 | 6.303 | 0.032 | 1.102 |
| Analytic at every level | 0.139 | 7.318 | 0.131 | 0.741 |
| Least squares and analytic | 0.145 | 6.907 | 0.148 | 0.805 |
| 2×2 histogram only | 0.283 | 7.314 | 0.172 | 0.743 |
| Large histogram, small analytic | 0.147 | 7.318 | 0.133 | 0.745 |
| **Large histogram, four lines** | **0.143** | **7.320** | **0.134** | **0.737** |
| Sharpen near, soften far, analytic | 0.145 | 7.219 | 0.132 | 0.712 |
| Coarse scale and filter from offset variance | 0.161 | 7.401 | 0.129 | 0.701 |

Least squares uses linear hats at texel centres, end extension
and separable tridiagonal solves. The right-hand side integrates
the piecewise constant source against each hat. The coarse
variance control uses the squared error of the mean plus one
quarter of the variance over 8² offsets per pixel at the two
smallest levels. It chooses between the original box and two
blends with the four direct neighbours. It did not deliver the
desired improvement in shape. Sharpening is competitive on this
set. It modifies the local shape of every tile before scaling
and creates a second trade between coarse and fine masks.

### First software views

For each of 21 tiles, use heights of 4, 4.75, 6, 8, 11, 16, 23,
32, 45 and 64 pixels. Apply horizontal scale and shear pairs
(1, 0), (0.6, 0.15) and (0.25, −0.2). Draw all 630 cases at
16 subpixel offsets. The reference samples the original base
level at the same offsets. Its foreground agreed with an
independent CPU projection at 21,530,634 of 21,530,880 samples,
including the two smaller heights of two and three pixels and
the blank margins. The intersection over union of foreground
was 0.999687. Every arm repeated the first image exactly.
Use a white unlit alpha-masked material, no multisampling,
orthographic projection and Bevy 0.20.1 on llvmpipe.

Average absolute area error after averaging the sixteen phases
of each case, per-pixel disagreement and change in the passing
count between phases, as percentage points of projected area.
The last column counts cases with some reference pixels and
no surviving pixels in any of the sixteen phases.

| Anisotropy limit | Method | Area error | Disagreement | Count change | Absent |
|---|---|---:|---:|---:|---:|
| 1 | D-1282 | 4.839 | 11.287 | 1.053 | 95 |
| 1 | D-1282, stop at 4 | 3.459 | 10.253 | 1.511 | 36 |
| 1 | 8×8 with neighbours | 2.361 | 11.862 | 1.424 | 37 |
| 1 | Large histogram, four lines | 0.745 | 10.434 | 1.861 | 0 |
| 1 | Sharpen near, soften far | 0.752 | 10.466 | 1.809 | 0 |
| 4 | D-1282 | 2.757 | 8.843 | 1.622 | 21 |
| 4 | D-1282, stop at 4 | 2.754 | 8.840 | 1.617 | 21 |
| 4 | 8×8 with neighbours | 0.780 | 8.839 | 1.908 | 0 |
| 4 | Large histogram, four lines | 0.778 | 8.846 | 1.888 | 0 |
| 4 | Sharpen near, soften far | 0.785 | 8.808 | 1.909 | 0 |

With the current anisotropy limit, both corrections reduce the
area error and retain all cases over the sequence. Disagreement
is similar. A nearly blank picture has little count variation,
so report the increase directly. The four-line path still lost
all foreground on 4.93% of individual frames, against 10.51%
for D-1282. Retaining a sequence does not ensure every frame
has a visible pixel. Prefer the simple candidate to extra
smoothing or variance control for now.

Repeat with the same four-texel cap on the strong 8×8 control.
Check a different sample density and more intermediate scales,
then the held-out six models. Do not select or tune a different
policy from those six. Keep any addition opt-in, especially
given the higher motion measure and the limits of an opaque
single-sample mask. Local measurements are in
`bench/out/filtered-masks-20261228/` under `first`, `refine`,
`quick`, `phase` and `views1`.

## Independent scale and translation checks

Repeat the frontal comparison at 523² samples per picture with
coordinates (i + 0.367) / 523 on each axis. Use 41 sizes at
eighth-level intervals from 128 to four pixels across, the
same 32 translations per size and the same bounds on both
corrections. In the following tables all errors and changes
are percentage points. The held-out group comprises the last
six models in [the view study](30-indexed-views.md), with
one variant and three views each. Keep the candidate fixed.

| Set | Method | Area error | Shape error | Distance change | Translation change | 95th area error | Worst area error |
|---|---|---:|---:|---:|---:|---:|---:|
| Trees, 861 cases | D-1282 | 2.080 | 7.334 | 0.240 | 0.657 | 5.660 | 11.205 |
| Trees | 8×8, stop at 4 | 0.155 | 7.286 | 0.072 | 0.716 | 0.696 | 1.616 |
| Trees | Histogram and four lines | 0.145 | 7.287 | 0.072 | 0.715 | 0.566 | 1.306 |
| Other, 738 cases | D-1282 | 1.247 | 2.294 | 0.149 | 1.083 | 5.256 | 22.313 |
| Other | Box | 1.255 | 2.131 | 0.118 | 0.928 | 4.473 | 10.510 |
| Other | City histogram | 0.853 | 2.101 | 0.102 | 1.070 | 3.298 | 10.510 |
| Other | 8×8, stop at 4 | 0.130 | 2.246 | 0.050 | 1.076 | 0.472 | 2.989 |
| Other | Histogram and four lines | 0.129 | 2.248 | 0.048 | 1.083 | 0.427 | 1.519 |

The 95th percentile uses linear interpolation between sorted
cases. The area target is met in each group. On trees the
worst area error moves from a missing fir to a pine view
with 10.70% passing against 12.00% in the reference. The
95th percentile of shape disagreement **increases** from
12.712 to 13.149 points. Changes in passing count during
translation increase for the pine and fir. The broadleaf
improves from 0.897 to 0.861 points.

In the second group a tyre view at four pixels has 76.95%
passing against 54.64% in the reference with D-1282.
The largest remaining area error is the loss of a sparse
shrub with a target of 1.519%. On the fine UV grid D-1282
loses all passing samples at ten tree cases and sixty other
cases. The two corrected methods lose zero and 56 respectively.
The rock, barrier and dandelion each show more shape error
with the chosen correction. A city histogram gives the best
average shape result on this second set.

### Below four pixels

Here continuous UV area and the actual number of output pixels
diverge. Report absolute error at each translated pixel grid
against the original fraction, averaged over 32 offsets, and
the mean absolute change between offsets. A cap cannot restore
fractional coverage to a single binary pixel.

| Set | Width | D-1282 error | Corrected error | D-1282 change | Corrected change |
|---|---:|---:|---:|---:|---:|
| Trees | 2 | 13.983 | 12.300 | 3.125 | 5.580 |
| Trees | 1 | 22.539 | 24.981 | 5.655 | 12.500 |
| Other | 2 | 16.098 | 9.107 | 3.646 | 7.292 |
| Other | 1 | 29.652 | 25.132 | 1.736 | 15.625 |

At one pixel all 21 corrected tree views alternate between
empty and full over these offsets. The original does so in
five cases. See local `verify`, `held` and `extra` under the
measurement directory.

### Repeated rendering with the capped control

The second orthographic grid adds the six held-out models
and gives both corrections the same cap. Use a 3120×801
target with 80 columns per picture. Use heights 4, 4.75,
6, 8, 11, 16, 23, 32, 45 and 64 pixels. At each height
use horizontal factors 1, 0.6 and 0.25 and shears 0, 0.15
and −0.2 respectively. For frame j from 0 to 15 offset X by
(j + 0.125) / 16 − 0.5 and Y by ((3j + 5) mod 16 + 0.375)
/ 16 − 0.5 pixels. The independent projection differed at
388 out of 39,985,920 sample positions including margins
and the additional heights of two and three pixels. Foreground
intersection over union was 0.999819. Small differences from
the first three-model run reflect different grid coordinates.

| Set | Anisotropy | Method | Area error | Disagreement | Count change | Absent |
|---|---:|---|---:|---:|---:|---:|
| Trees, 630 cases | 1 | D-1282 | 4.833 | 11.284 | 1.053 | 95 |
| Trees | 1 | 8×8 | 0.742 | 10.428 | 1.855 | 0 |
| Trees | 1 | Histogram and four lines | 0.748 | 10.430 | 1.861 | 0 |
| Trees | 4 | D-1282 | 2.759 | 8.838 | 1.616 | 21 |
| Trees | 4 | 8×8 | 0.779 | 8.834 | 1.910 | 0 |
| Trees | 4 | Histogram and four lines | 0.778 | 8.841 | 1.891 | 0 |
| Other, 540 cases | 1 | D-1282 | 4.891 | 6.382 | 1.744 | 93 |
| Other | 1 | 8×8 | 0.535 | 4.265 | 2.040 | 67 |
| Other | 1 | Histogram and four lines | 0.497 | 4.264 | 2.050 | 67 |
| Other | 4 | D-1282 | 1.995 | 3.208 | 1.923 | 58 |
| Other | 4 | 8×8 | 0.455 | 3.132 | 2.085 | 48 |
| Other | 4 | Histogram and four lines | 0.455 | 3.139 | 2.088 | 48 |

For all 1,170 cases with anisotropy four, mean area error
fell from 2.407 to 0.629 points. Fully absent cases fell from
79 to 48. Phases with no foreground fell from 14.99% to
11.03%, counting every case including an empty reference.
The mean count change increased from 1.757 to 1.982 points.
At two and three pixels, the 126 tree cases have 67 complete
losses for D-1282 and zero for either correction. However, the
mean count change increases from 3.571 to 8.368 points with
four lines. See `views2-sets.txt` and `alignment-all.txt`.

### Preparation cost

On a Core i5-1335U, reuse the 39 linear views from D-1283.
Rebuild all nine atlases with the same production builder.
Then either stop or apply one calibration. For the 8×8
control use the same Rust reduction, tile traversal, byte
tables, search depth and cap. Replace the base and candidate
estimators with dense 8×8 tests. Verify the complete output
of each invocation against independently prepared bytes.
Read the original assets through the loader with and without
the optional correction as a separate test. Both runs retained
the original geometry. All nine default images matched D-1283
and the optional images matched the intended calibration.

Use one warm-up per mode and input. For each of twelve
subsequent rounds rotate the three modes and reverse the
order every third round. Pin to CPU 2. Sum each set within
a round, then take medians separately. Count peak additional
requested heap above the input buffers, retaining the output
during calibration. Tables on the stack are separate, including
4,081 machine-word counters. Local rows in `final.csv`.
The timings cover atlas preparation only.

| Set | Mode | Extra thread CPU ms | Total thread CPU ms | Elapsed ms | Peak MB |
|---|---|---:|---:|---:|---:|
| Trees | D-1282 | — | 104.27 | 111.16 | 5.57 |
| Trees | 8×8 | 275.10 | 378.92 | 418.19 | 5.57 |
| Trees | Histogram and four lines | 51.39 | 155.97 | 164.85 | 5.57 |
| Other | D-1282 | — | 110.32 | 120.21 | 1.85 |
| Other | 8×8 | 138.69 | 243.31 | 308.21 | 1.85 |
| Other | Histogram and four lines | 40.99 | 148.23 | 170.00 | 1.85 |

Calibration took 81% and 70% less CPU time than 8×8 for
the two sets. The corresponding savings for the whole
operation were 59% and 39%. Relative to the standard path,
total CPU time increased by 50% and 34%. Calibration alone
requested up to 589,952 bytes for a 3×3 atlas and 196,640
bytes for a 3×1 atlas. Both fit below the earlier preparation
peak. There is no change in texture size or the number of
shader reads. A different last level can still affect texture
cache behaviour.

## Perspective control, lit overlapping surfaces

Use the [fixed reconstruction](28-spatial-batches.md) and its
original card positions, UVs and normals. Use all 65 groups,
a half-opacity test with anisotropy up to four, the same
directional light and a contrasting constant background.
Keep the camera, near and far planes, material and geometry
identical. Use Bevy on llvmpipe without multisampling or
tone mapping. Compare the 640×360 output with 2560×1440
at the original texture level, anisotropy one. Average the
4×4 block of foreground indicators and the linear intensities
decoded from the rendered sRGB bytes. The reference measures
this geometry at a finer sampling rate. It does not test the
cards against the original three-dimensional trees.

Use the 14 poses in D-1281. Each unmodified 640×360 result
matched the corresponding single-mesh control byte for byte.
Every series repeated pose zero exactly. For motion use the
eight consecutive poses 900–907 inclusive. The following
values are multiplied by 100. Area is the absolute error of
total foreground as a share of the whole frame. Disagreement
is the mean absolute difference from fractional foreground.
RGB is root mean square linear intensity error. Motion uses
the same two image errors after differencing consecutive
frames, with the lights and camera sequence unchanged.

| Method | Area | Disagreement | RGB | Motion, mask | Motion, RGB |
|---|---:|---:|---:|---:|---:|
| D-1282 | 0.0560 | 0.7656 | 3.6408 | 1.0409 | 5.0877 |
| 8×8, stop at 4 | 0.2164 | 0.7992 | 3.7707 | 1.0934 | 5.2546 |
| Histogram and four lines | 0.2087 | 0.7967 | 3.7616 | 1.0900 | 5.2452 |
| Sharpen near, soften far | 0.1785 | 0.7914 | 3.7404 | 1.0898 | 5.2367 |

All three corrections increase RGB and disagreement on each
of the 14 poses. The four-line path changes the mean signed
area bias from +0.0457 points to −0.2087. This reverses the
ranking from the single-picture tests. A small screen-wide
error can hide a large relative difference at a sparse edge.
Local evidence is in `high.log`, `low.log` and `perspective.csv`.

### Overlap diagnosis before further changes

At a given sample the union of binary masks passes exactly
when the maximum interpolated opacity passes the common test.
This differs from resolving independent partial coverages by
multiplying their transmittances. Compare these quantities
diagnostically using the same sampler, fixed geometry and
the reference above. Count the contributing layers. Include
the existing correction, the four-texel cap on its own and
D-1282. Inspect disagreement separately for missed and excess
coverage in areas with one and several layers. Check parity
of thresholded samples against the lit images before drawing
conclusions from this simplified pass.

Keep the per-picture experiment fixed. A control on the
existing levels can help distinguish loss from the coarse
sampler limit, an opacity scale and the binary test itself.
Do not promote a setting for intersecting surfaces on the
strength of isolated tests. Any follow-up that uses the
first 14 poses to choose a parameter needs disjoint poses
for evaluation.

### The price of overlap

Pack the alpha bytes of three atlases in the RGB channels
of one linear RGBA8 image. Draw the original oriented triangles
through wgpu on llvmpipe without depth rejection. For each pixel
record maxima relative to the threshold, counts and accumulated
opacity in three RGBA16F targets. Count layers with original
interpolated opacity at least 1/8 for **both** classifications.
This grouping is a diagnostic of substantial contributions.
There may be further faint contributors to the same pixel.

Across all 21 poses the binary masks derived from the maxima
differed from the lit Bevy readbacks by zero pixels for D-1282,
three for four lines and two for the sharpened control, out of
4,838,400 pixels per mode. Clamping D-1282 at level 6 changes
only 56 decisions. The lower alpha values, rather than the
sampler cap, account for most of the differences here.

| Contributing layers | Pixels at 14 poses | D-1282 disagreement | Four-line disagreement |
|---|---:|---:|---:|
| 0 | 2,438,844 | 0.010 | 0.010 |
| 1 | 39,877 | 18.436 | 17.515 |
| 2 | 39,894 | 16.153 | 16.559 |
| 3–4 | 62,978 | 9.778 | 10.709 |
| 5–8 | 89,329 | 3.685 | 4.268 |
| More than 8 | 554,678 | 0.218 | 0.236 |

Using the product of transmittances as in the background term
of [McGuire and Bavoil](https://jcgt.org/published/0002/02/09/)
gives a useful comparison. It assumes independence. It cannot
reproduce correlated occlusion or the colours of the frontmost
surface. With the new bytes, the maximum alpha has 6.266 points
RMS error against fractional coverage and the product model
3.209. Thresholding a mixture with one quarter of the latter
reduces binary disagreement from 0.7967 to 0.7005 points.
The extra pass and storage have a cost. Keep this as a diagnostic.

### Follow-up before implementation

A small lift to the sampled alpha is a simpler control. On
the 14 exploratory poses, a multiplier of 1.04, 1.08 or 1.12
on the filtered result gives 0.7676, 0.7487 or 0.7372 points
disagreement with the four-line treatment. D-1282 with the
same multipliers gives 0.7568, 0.7532 and 0.7542 points.
The 1.12 case with four lines has +0.0495 points of bias,
comparable to +0.0457 for unmodified D-1282. The
[directional foliage study](../knowledge/algorithms/foliage-views.md)
also considers a lower cutoff or a modest opacity lift on
small views. A lift before filtering will behave differently
because of saturation.

Try a 9/8 multiplier on the **stored lower alpha levels** of
the four-line correction, with rounding, saturation and the same
cap. Leave the base, all RGB, sampler cost and half-opacity test
intact. Compare with the same treatment on the capped D-1282
chain, the unmodified D-1282 and the unboosted correction.
Do not change the calibration of independent masks. As a second
control include a smaller 1.08 lift on capped D-1282.

Use the 12 poses numbered 75 + 200 i for i from zero through
eleven. Use 1275–1282 inclusive for motion. These 19 poses
are disjoint from the initial study. Retain the same camera
path, lighting, reference sampling and full-frame metrics.
Seek reduced mask, RGB and motion error on this second set.
Do not adopt a correction on isolated coverage or binary
disagreement alone. A lift would remain specific to content
that deliberately uses overlapping surfaces.

### Independent local adapter check

Replay the same five treatments on Intel Iris Xe off screen,
using the same 19 held-out poses and a reference redrawn on
this adapter. Repeat the first frame within every series.
Check agreement of the direction of changes in visible area,
disagreement, RGB error and error between successive frames.
Use the same 640×360 and 2560×1440 targets. The two adapters
can use different filters and arithmetic. Judge each relative
to its own reference. This check is for image quality only.

Extend this check to 1280×720 and 1920×1080 with the
same poses, treatments and camera matrices, using a common
3840×2160 reference. This gives 3×3 and 2×2 samples per
pixel respectively. At 720p also compare against the
2560×1440 reference to assess sampling sensitivity. Judge
each improvement against its own unmodified baseline. The
different sample counts preclude comparing the absolute
errors at different resolutions as a convergence test.

### Held-out Iris Xe results

All 19 disjoint poses were rendered for every arm on Intel
Iris Xe, Vulkan, Mesa 26.2.5. The first frame at each size
and in every treatment repeated byte for byte. The high
images were rendered separately, with the original base
texture. The first two metrics below are mean absolute area
error and per-pixel disagreement in percentage points on the
twelve fixed poses. RGB is RMS error in linear light times
100. The last two columns measure change of error over the
seven adjacent pairs. Lower is better in every column.

| Size | Reference | Treatment | Area | Disagreement | RGB | Mask change | RGB change |
|---|---:|---|---:|---:|---:|---:|---:|
| 640×360 | 4×4 | D-1282 | 0.0557 | 0.7600 | 3.5165 | 1.1326 | 5.6492 |
| 640×360 | 4×4 | D-1282 × 1.08 | 0.1760 | 0.7458 | 3.4705 | 1.1220 | 5.6220 |
| 640×360 | 4×4 | D-1282 × 9/8 | 0.2391 | 0.7462 | 3.4767 | 1.1256 | 5.6423 |
| 640×360 | 4×4 | Four lines | 0.2301 | 0.7891 | 3.6314 | 1.1847 | 5.8146 |
| 640×360 | 4×4 | Four lines × 9/8 | 0.0270 | 0.7274 | 3.4084 | 1.1063 | 5.5725 |
| 1280×720 | 2×2 | D-1282 | 0.0431 | 0.4845 | 3.2601 | 0.8069 | 5.3783 |
| 1280×720 | 2×2 | Four lines × 9/8 | 0.0166 | 0.4761 | 3.2228 | 0.8027 | 5.3529 |
| 1280×720 | 3×3 | D-1282 | 0.0431 | 0.4902 | 2.9863 | 0.8065 | 4.9267 |
| 1280×720 | 3×3 | Four lines × 9/8 | 0.0162 | 0.4815 | 2.9430 | 0.8017 | 4.8952 |
| 1920×1080 | 2×2 | D-1282 | 0.0244 | 0.3662 | 2.8817 | 0.6234 | 4.7890 |
| 1920×1080 | 2×2 | D-1282 × 1.08 | 0.0572 | 0.3656 | 2.8890 | 0.6200 | 4.7960 |
| 1920×1080 | 2×2 | D-1282 × 9/8 | 0.0745 | 0.3670 | 2.9024 | 0.6201 | 4.8128 |
| 1920×1080 | 2×2 | Four lines | 0.0585 | 0.3770 | 2.9307 | 0.6412 | 4.8604 |
| 1920×1080 | 2×2 | Four lines × 9/8 | 0.0106 | 0.3633 | 2.8648 | 0.6227 | 4.7763 |

At 1080p the combined version beats the original on both
disagreement and RGB on all twelve stills and on RGB change
on all seven steps. One step loses on mask change. Increasing
the original lower alphas alone gives lower mask change on
average at this resolution, but worse RGB change and a larger
area bias. The advantage of the combined treatment over the
original is small at 1080p. These images do not establish an
improvement at every distance, on a different material or
in a scene with different overdraw.

Use a separate preparation path for overlapping cutouts in
the next check. Keep `FilteredCutout.apply` unchanged for
individual pictures. On the opt-in crossed cards and only
after an entire level has been calibrated, multiply its
stored alpha by 9/8, round to the nearest byte with half
rounded up and saturate. Performing this during each tile
would change later neighbours' calibration. Leave the base
and levels beyond the sampling limit alone. Verify the
resulting bytes against the independent postprocessing
used in this study and keep the unfiltered default.

### Independent sampler and integration

Repeat the 19 held-out poses on Mesa Lavapipe at 640×360
against its own 2560×1440 picture. Use the same lighting,
draw order, masks and 4×4 resolve. Keep the two simple
multipliers as controls. The input and first-frame repeat
checks apply to all five treatments. The measurement and
rendering passes were separate.

| Treatment | Area | Disagreement | RGB | Mask change | RGB change |
|---|---:|---:|---:|---:|---:|
| D-1282 | 0.0652 | 0.7552 | 3.5617 | 1.1300 | 5.7699 |
| D-1282 × 1.08 | 0.1922 | 0.7451 | 3.5302 | 1.1227 | 5.7515 |
| D-1282 × 9/8 | 0.2550 | 0.7467 | 3.5400 | 1.1282 | 5.7711 |
| Four lines | 0.2034 | 0.7814 | 3.6712 | 1.1780 | 5.9331 |
| Four lines × 9/8 | 0.0382 | 0.7251 | 3.4704 | 1.1070 | 5.7158 |

Compared with D-1282, the combined treatment reduced
disagreement and RGB error at all twelve fixed poses.
Area improved at eight. Mask and RGB change improved at
every step. The simple multipliers cost less to apply but
had larger area errors. The evidence supports a separate
opt-in preset for crossed masks. It does not identify a
universal multiplier or predict an effect on frame time.

In the loader, `FilteredCutout` on `Woods` selects
`apply_overlapping`. On all nine models its card buffers
were unchanged and its complete texture bytes matched the
independently lifted images. Loading without the component
matched D-1282 byte for byte for both geometry and pictures.
Unit tests also cover the order of the adjustment, repetition
and rejection before mutation.

In a new run with one warm-up and twelve measured rotations,
the median thread CPU cost of preparing the three tree
atlases from their already rendered tiles was 159.20 ms for
D-1282, 523.05 ms with the 8×8 control and 224.58 ms with
the overlapping preset. The corresponding peak requested
allocation was 5.57 MB in all three cases. Across the six
other inputs the totals were 166.67, 349.61 and 222.48 ms
with a peak of 1.85 MB. The calibration itself took 65.86
and 56.07 ms for the two groups. Machine load differed
between studies. Compare arms within a run. Keep this
additional work outside frame delivery.
