<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# 26 — Reconstructing the scene from a smaller picture

## Plan before implementation, 28 December 2026

R11 and R13. The [native presentation pass](../knowledge/techniques/resolution-and-upscaling.md)
stretches the scene behind a full-size interface. T2 first draws 85%
of each output dimension. A frame budget can reduce the size further.
The [native diagnostics](22-indexed-draws.md#independent-native-tier-diagnostic)
leave little room for extra pixel cost. A sharper default also has to
keep fine detail stable when the camera moves.

### Controls

- The native control is one hardware bilinear lookup. Compare with
  remapping the interpolation fraction by a cubic smoothstep and by
  the quintic fade discussed in [Perlin Noise Experiments](https://blog.demofox.org/2021/04/11/perlin-noise-experiments/).
  They pull the result towards the closest centre and flatten a ramp
  near samples. None uses information outside the current cell.
- [Sigg and Hadwiger](https://developer.nvidia.com/gpugems/gpugems2/part-iii-high-quality-rendering/chapter-20-fast-third-order-texture-filtering)
  combine weights in hardware linear samples for higher-order
  reconstruction. A single bilinear sample can only express separable,
  nonnegative weights on four neighbours.
- The [local display comparison](../design/07-city-scale-quality.md#moving-lines-and-colour-d-1100-to-d-1106)
  favoured limited Hermite over the bounded cubic on pooled scene
  error at 65%. It uses outer neighbours to follow ramps while
  controlling ringing. Include [limited Hermite](../knowledge/algorithms/limited-hermite.md)
  as a higher-cost quality reference and check oblique lines
  separately from axial ones. The web filter operates on display
  values. A native sRGB texture view filters in linear light.
- [FidelityFX FSR 1](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/super-resolution-spatial/)
  reconstructs edges from gradients before a sharpening stage.
  [Snapdragon GSR 1](https://github.com/SnapdragonGameStudios/snapdragon-gsr/blob/main/sgsr/v1/README.md)
  combines enlargement and sharpening in one pass. One pass can
  read many texels. These are references for edge handling. Neither
  fits a single filtered read. No ranking against either is intended.
- Temporal methods also use other frames. See the [earlier review](20-rendering-software.md)
  and [the local turn filter](../knowledge/algorithms/turn-resolve.md).
  The present experiment assumes a single image without depth,
  jitter control, history or velocity.

### Hypothesis and oracle

Treat an antialiased pixel as a box average. A step at an unknown
point between samples has an exact average over an output pixel.
Choose the weight of the two source averages to minimise integrated
squared error over edge positions at each output phase and scale.
Apply the weights independently on the two axes. This is a model of
axial edges. A smooth ramp and an oblique line can prefer different
weights.

Check the result against numerical integration. Require symmetry,
monotonicity, constant colour, no extrapolation, unchanged aligned
centres and exact identity at native size. Keep the existing single
filtered read with no extra intermediate texture. Aim for at least
5% lower RMS error than bilinear for random-phase axial steps at
85%. Test 65% and 50%, fine moving strips, oblique contours, a ramp
and recorded views. Compare RGB differences and changes between
frames at the same sample positions. Report any regressions.

Use the observations to decide whether the method warrants an engine
option. Keep the existing presentation as the default. Check actual
shader output, resizing, nonintegral scale and independent UI drawing
before offering a native option. Software timings do not qualify a
hardware tier or demonstrate input response.

## One lookup, result

Let the source pixel width be one and the output pixel width be
`s` in (0, 1]. For an edge at `e`, a pixel at `x` of width `w`
has value `clamp(0.5 + (x−e)/w, 0, 1)`. Write `b,c` for the
two adjacent source values at 0 and 1 and `g` for the desired
output at phase `t`. Projecting `g−b` on `c−b` gives the
least-squares interpolation weight over all edge positions. The
difference `c−b` is triangular, with squared integral 2/3.

On the left half, `x = min(t, 1−t)` and
`y = max(0, x−(1−s)/2)`. Integrating the three linear ramps gives
`clamp(3x(x+1)/4 + (s²−1)/16 − y³/(2s), 0, 1/2)`.
Reflect the result on the right half. The numerical fit used
256 midpoint phases and 4,096 midpoint edge positions from −0.5
to 1.5. The largest disagreement in weight was below 0.00000003.

| Width | Bilinear RMS | Smoothstep | Quintic | Projected | Limited Hermite |
|---|---:|---:|---:|---:|---:|
| 0.85 | 0.124246 | 0.125343 | 0.130772 | 0.123114 | 0.085847 |
| 0.65 | 0.151943 | 0.150783 | 0.154401 | 0.149895 | 0.113632 |
| 0.50 | 0.174117 | 0.171966 | 0.174617 | 0.171542 | 0.137234 |

Even the best weight for this model saved only 0.91% at 85%.
Peak error increased from 0.289 to 0.294. On a linear ramp it
introduced 0.029 RMS error per unit slope. Reject this approach
before shader integration. Further tests use the stronger alternatives.

## Neighbour information, plan before implementation

The local [fixed canvas pass](../knowledge/algorithms/spatial-resolve.md)
already has a five-lookup normalised cross approximation and an
eight-read bounded kernel. The local eight-read limited Hermite
is the strongest measured spatial control. [AMD CAS](https://gpuopen.com/manuals/fidelityfx_sdk/techniques/contrast-adaptive-sharpening/)
uses local contrast to choose sharpening. [PCHIP](https://docs.scipy.org/doc/scipy/reference/generated/scipy.interpolate.PchipInterpolator.html)
uses adjacent slopes to prevent new extrema.

Compare two further possibilities. In a five-sample cross, take
the centre and four one-texel offsets at the same fractional
phase. Half the centred second difference times `t(1−t)`,
subtracted from the bilinear centre, gives the one-dimensional
Catmull–Rom result. Limit the correction with nearby slopes and
measure the effect on moving lines. With the full eight reads,
try using the difference between the two outer slopes. On an
isolated box-filtered step one outer slope is zero. The other
measures how much of the edge fell into the adjacent cell. Use
that residual to estimate coverage on the central interval.
Limit each axis to the central values, preserve linear ramps and
check the two-dimensional result against the four inner samples.

The five-read target is to recover at least half the Hermite
improvement over bilinear while using three fewer reads. At eight
reads seek lower axial RMS than Hermite and at least 3% lower
pooled error on recorded views than bilinear, without a worse
moving-line contrast swing than Hermite. Measure what fails as
well as what passes. A read count supplies no execution time.

### Point reconstruction results

Use the [moving-line inputs](../design/07-city-scale-quality.md#moving-lines-and-colour-d-1100-to-d-1106)
in a scalar double-precision implementation. Round samples and
reconstructed values to 8-bit codes. The axial strip is one source
texel wide, with values 61 to 194, from 657 to 1,011 pixels over
256 phases. Measure the span of the area error after subtracting
the quantised source area. The first oblique strip has normal
(1, 0.375). Compare against exact box coverage on a fixed band
for 33 phases from 96 × 64 to 149 × 99. Report RMS error and the
RMS of its change over time.

| Method | Step RMS at 85% | Axial area swing | Oblique RMS | Change |
|---|---:|---:|---:|---:|
| Bilinear | 0.12425 | 0.19056 | 15.072 | 1.523 |
| Normalised cross | 0.10390 | 0.03909 | 12.865 | 1.450 |
| Axial cubic | 0.10390 | 0.03909 | 13.005 | 1.453 |
| Limited axial cubic | 0.10355 | 0.21499 | 14.668 | 1.593 |
| Double correction, limited | 0.08721 | 0.23942 | 14.468 | 1.684 |
| Limited Hermite | 0.08585 | 0.03909 | 13.082 | 1.477 |
| Outer slope difference | 0.03062 | 0.19056 | 11.321 | 1.639 |

Both unbounded crosses overshot the bright step by ten codes.
Limiting each axial correction to the smaller adjacent change,
or zero where the slopes differ in sign, removed that overshoot.
It also increased area variation. The eight-read slope difference
gave the best isolated step. For increasing central values, retain
the positive parts of the two outer slopes. Subtract the right
one from the left to get `d`. Add `t max(d,0) + (1−t) min(d,0)`
to the linear result, clipping to the two endpoints. Reverse signs
for a decreasing step. Its axial swing was nearly five times that
of Hermite. Reject these variants as a general screen filter.

## Integrating the output footprint, plan before implementation

The [ESMF conservative methods](https://earthsystemmodeling.org/regrid/)
weight source cells by overlap and optionally use their gradients.
[MPI-AMRVAC](https://amrvac.org/md_doc_2limiter.html) and
[Clawpack](https://www.clawpack.org/pyclaw/evolve/limiters.html)
document minmod and monotonised central slope limiters. These methods
are designed for cell averages. The objective here is to retain the
integrated brightness of thin geometry across noninteger scale changes.

At enlargement each output footprint overlaps at most two source
cells on each axis. Integrate their linear reconstructions exactly
over the covered intervals. Estimate the two horizontal slopes after
weighting rows by vertical overlap. Exchange the axes for vertical
slopes. This permits four centre reads and four filtered outer reads,
the same count as the limited Hermite control. Test minmod first.
It bounds each slope by the central difference, so each axial
correction can use at most half the available contrast. Also compare
the less restrictive central limiter and first-order overlap alone.

Require at most half the axial area swing of limited Hermite,
no overshoot, an exact continuous ramp in the interior, and lower
step RMS than bilinear. Check both oblique bands and 2D integrated
error before quantisation. Keep the earlier 3% scene target and
report remaining tradeoffs relative to Hermite before choosing
any application.

### Preliminary observations and a further control

The monotonised central slope gave an axial area swing of 0.00977
against 0.03909 for Hermite. The oblique RMS errors were 12.664
and 12.124 against 13.082 and 13.094. A final clamp kept each
channel inside the inner range. That clamp can change the total.
For example, take a central source cell at 0.75 with left and top
neighbours at zero and the other central values at one. With pixel
width 0.1 and phase 0.45 in both directions, the two slopes of 0.5
give 1.20 before clipping. At 85% initial recorded-image controls
also showed changes in integrated brightness before quantisation.

Test a bound on each slope before integration. Keep the four inner
values and four outer samples. For a horizontal slope, the vertical
difference of the two values in its own column bounds the contribution
the other axis can make there. Reserve part of the range for it.
Make the reserve independent of horizontal phase so the slope stays
constant across each source cell on a row. Do the converse for
vertical slopes. This retains the integral even on an oblique line.

Use the central limiter as the starting point. For adjacent changes
of the same sign let `k` be the smaller magnitude. Replace its
`2k` limit by `k + max(0, k−g)`. Use zero slope on a sign reversal.
For the left and right overlaps on the *other* axis, let `w` be
their fractions of the output interval, and `o` their centroid
offsets from their respective source cell centres. Let `g` be the
absolute difference in that column or row times `2 max(w |o|)`.
This vanishes at aligned centres. The formula needs no division by
contrast or adaptive branch. Test the bound without a final clamp.
Require exact area in real arithmetic, no departure from the inner
range at challenging scales, and compare the price in quality against
both minmod and clipped central slopes.

### Integral and range

Use the mean of the four values with the product of the overlap
fractions, plus the first moments times limited slopes. A first
moment is the integral of the offset from a source cell centre
divided by the output pixel width. For each output row a given
source column has one horizontal slope. The transverse weights and
reserve stay fixed. Its first moments summed across the row are
zero because the output intervals partition the source column.
The same reasoning applies to rows in a column. This preserves
the mean of each channel before rounding. Filtering linear values
and filtering display codes preserve different means.

Here is the bound for a single channel. Let `U` be the largest of
the inner four values, `C` the overlap mean and `Q=U−C`. Let the
lower of the two column means have weight `w`, absolute horizontal
moment `m`, and gap `n` to the other mean. Write `X=2mn`. Since
`2m≤w`, `X≤Q`. The higher column's horizontal term cannot raise
the result because the slope keeps the sign of the central
difference or vanishes. The total horizontal correction `H` is at
most `m(n+max(0,n−g))` using the reserve `g` in the lower column.

Define `Y` as for `X`, using the lower row instead. Expand the row
difference as the weighted sum of the signed differences in each
column. In each column twice the absolute moment of the lower row
times the signed difference is at most that column's deficit to
`U`. This holds for a positive difference by the row weight bound
and for a negative one by sign. In the lower column this product
is also at most `g` and the deficit is at least `n`. Consequently
`Q−Y≥w max(0,n−g)≥2H−X`. Exchange the axes to obtain
`Q−X≥2V−Y` for the vertical correction `V`. Adding the inequalities
gives `H+V≤Q`. Negating the input gives the lower bound. Equal
means give a zero correction on that axis. Edge replication covers
the one-row and one-column cases.

In a million scalar trials the unlimited central variant left the
inner range 2,559 times, by up to 0.20. With the reserve there were
zero violations, including 0.9975 in the 1.20 example. The maximum
absolute change of mean across 512 random grids was 1.56×10⁻¹⁵
with the reserve, 0.0000974 with the final clamp and 0.00463 for
limited Hermite. Check this property before quantisation. Actual
8-bit readbacks have both sampler precision and rounding error.

### The box model on rendered images

Use 18 recorded 1280×720 views of two turns on the S6 crossing.
First integrate the full images over each lower-resolution pixel
in linear light and quantise the source to 8-bit sRGB. Reconstruct
in linear light and compare the resulting sRGB codes to the originals.
Pool over all RGB samples before taking a square root.

| Width | Bilinear | Hermite | Minmod | Clipped central | With reserve |
|---|---:|---:|---:|---:|---:|
| 0.85 | 3.6354 | 3.0903 | 3.2035 | 3.0863 | 3.0945 |
| 0.65 | 4.4658 | 3.9368 | 3.9211 | 3.7912 | 3.8053 |
| 0.50 | 5.2371 | 4.5962 | 4.6035 | 4.4092 | 4.4623 |

The box model with the reserve improved on bilinear in all 54
comparisons. Hermite retained a small advantage at 85%. Check
the assumption of a box average separately by drawing the scene
again from each camera at each of the smaller sizes. In an initial
return turn in WebGL at 50%, the filter increased RMS relative to
bilinear. At exactly two output pixels per source pixel the overlap
of each output interval is confined to one source cell. A flat
slope near an extremum can replicate a whole cell. Real MSAA,
texture and geometry selection, shading and output encoding can
all depart from the average of a larger image.

### Overlapping footprints, plan before implementation

[Pharr, Jakob and Humphreys, Image Reconstruction](https://pbr-book.org/4ed/Sampling_and_Reconstruction/Image_Reconstruction)
compare the aliasing and blur of box, triangle and wider filters.
Here a wider footprint should reduce dependence on the exact
alignment of cell boundaries. Preserve the same eight reads,
non-negative weights, exact integrated mean, ramp response and
inner bounds. Keep Hermite, adaptive Hermite and the one-frame
box model as controls. Include the turn pass with history as
a separate point of reference when drawing the route.

Test equal contributions from two intervals per axis, each with
the output pixel width `s`, centred a distance `d` to either side
of the output centre. Average their weights and moments **before**
choosing any slope. Use `2d≤min(s,1−s)` so the two intervals overlap
or touch and fit in two source cells. Compare fixed fractions of
this maximum shift to a smooth choice `2d=s(1−s)`. Check edge
replication and conservation on arbitrary grids. Seek the original
3% pooled RMS improvement at each width on directly rasterised
inputs, retain the axial swing limit and report the cost on the
synthetic box model. Use the return turn for development and
check the outward turn separately.

### Choosing the overlap

Keep the 9 directly rendered return views and their 27 reduced
inputs. Read the actual resolved grids before the display pass.
The table is a double-precision calculation in display values
with 8-bit output. The columns vary the shift as a fraction of
`min(s,1−s)/2`. The last column uses `s(1−s)/2`.

| Width | Linear | Hermite | No shift | ¼ | ½ | ¾ | Full | Smooth |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 0.85 | 3.6395 | 3.5097 | 3.4910 | 3.4895 | 3.4888 | 3.4878 | 3.4866 | 3.4872 |
| 0.65 | 4.3804 | 4.2059 | 4.2141 | 4.2080 | 4.1981 | 4.1916 | 4.1953 | 4.1937 |
| 0.50 | 5.2353 | 5.0108 | 5.3347 | 5.1310 | 5.0171 | 4.9920 | 5.0501 | 5.0171 |

Use three quarters. At 85% the difference from a full shift is
small and at 65% and 50% the three-quarter choice gave the lowest
error in this set. This is a fixed engineering choice from one
turn. An optimum for all sources is unknown. The scalar output on
isolated steps was 0.083739, 0.109352 and 0.134565 RMS respectively.
The zero-shift model gave 0.083095, 0.105795 and 0.127853.
Repeating the linear-light reduction of the 18 archived views gave
3.1079, 3.8879 and 4.6318, improving on bilinear by 14.51%,
12.94% and 11.56%. The more accurate box assumption favours
narrower weights, including limited Hermite at 85% and 50%.

For an output pixel at phase `t` between adjacent source centres
set `d = 3 min(s,1−s)/8`. Let `a` and `b` denote
`clamp(0.5+(t−0.5±d)/s,0,1)`, minus then plus. The mass of the
second cell is `w = (a+b)/2`. The absolute first moments are

```text
trim = d(b−a)/2 + s(a(1−a)+b(1−b))/4
m = (1−w)t − trim
n = w(1−t) − trim
```

These follow from integrating each interval independently and
averaging. The signed moments are `m` and `−n`. The difference
`m−n=t−w` restores a constant slope. Both moments have the
required sign. The combined kernel is symmetric and nonincreasing with distance to
`t` because `2d≤s`. Pairing offsets of opposite sign inside
each source cell then gives `m,n≥0` for every phase. The bound
above still applies because the magnitude of an offset within
a cell cannot exceed one half. Each shifted grid covers every
interior cell. At the ends the missing interval of one grid
is compensated by the repeated boundary value on the other,
where the axial slope is zero. Across the same million scalar
trials there were no range violations. The largest mean error
on 512 grids was 2.0×10⁻¹⁵.

### Independent shader checks

The WebGL check integrates the two intervals in edge coordinates,
independently of the closed form. At a 1.25 pixel ratio, including
a nested target and 65% source dimensions, the largest difference
on the four scalar signals was zero codes on Chromium SwiftShader.
For the 657 to 1,011 strip, the grey rail's integrated area swing
was 0.19056 linear, 0.03909 Hermite and 0.01466 with overlap. At
393 output rows for 256 input phases the values were 0.19056,
0.04398 and 0.01517. There was no step overshoot. For slopes
0.375 and 0.875 the respective RMS values were 13.0694 and
12.8325, against 13.0821 and 13.0938 for Hermite and 12.5059 and
11.9637 for adaptive Hermite. Adaptive Hermite also retained the
lowest change in oblique error. The interior plane stayed within
0.5 code of its analytic value.

The Bevy test changes the sRGB scene image under one handle and
draws a one-pixel interface mark at (2,3) on a 150×100 target.
Check each resized frame against double-precision intersections,
sRGB decoding and re-encoding. For sizes 96×64, 127×84, 75×50,
150×100, 149×99, 11×8 and 96×64 the respective counts differing by
one code were 17, 34, 30, 0, 28, 74 and 17 out of 44,997 channel
values per picture on the Vulkan CPU adapter. None differed by
more. The mark stayed at the same pixel. Disabling and restoring
the material at fixed size returned exactly to the first image.
This checks rebinding and sampling with synchronous compilation.
It does not measure asynchronous shader warm-up.

### Direct raster check

Use the [directional tree turn](../knowledge/oracles/render-modules.md)
at 1280×720 with the same four-sample WebGL canvas. Use the
`courtyard-passy` receipt from the graded route, manifest
`6a9de9a95b1faec19c62ed3e9e76efccdb9cedc31bbfb15a5f41b5b663bd482e`
and receipt SHA-256
`87ac026a7a8c72740a66607fbb150cb2b8c7a03ad4f4b584452ffdf7d327b742`.
For each of two turns use nine poses and a direct full-size render
per pose. Compare filters on the *same* resolved source at each
scale. All 54 source and reference hash pairs matched between the
zero-shift run, the raw source capture and the selected WebGL
variant. The archived full images used for the earlier reduction
study differ from this revision's direct renders. They are a
separate control.

| Source | Linear | Hermite | Adaptive | No shift | Overlap | Turn with history |
|---|---:|---:|---:|---:|---:|---:|
| 1088×612 | 3.6916 | 3.5272 | 3.5335 | 3.5015 | 3.4987 | 3.4368 |
| 832×468 | 4.4939 | 4.2727 | 4.2782 | 4.2728 | 4.2507 | 4.1782 |
| 640×360 | 5.4151 | 5.1297 | 5.1359 | 5.4594 | 5.1104 | 5.0127 |

This table uses RGB code RMS. The new spatial method improved
on bilinear by 5.23%, 5.41% and 5.63%. It also had lower RMS
than both Hermite options on each of the 54 views. On the outward
turn alone the reductions relative to bilinear were 6.23%, 6.42%
and 6.50%. The temporal method remained stronger
on both fixed-eye turns. The spatial result needs neither a
camera restriction nor retained history.

| Source width | Edge RMS linear / Hermite / overlap | Motion RMS linear / Hermite / overlap |
|---|---|---|
| 1088 | 15.0781 / 14.4993 / 14.3798 | 5.0353 / 4.7918 / 4.7549 |
| 832 | 18.0192 / 17.3098 / 17.2333 | 6.0918 / 5.7935 / 5.7606 |
| 640 | 21.0866 / 20.3621 / 20.2617 | 7.2520 / 6.8895 / 6.8675 |

An edge has a change of at least 24 in any reference channel
against a left or upper neighbour. Motion uses the change in
signed reconstruction error at the same display coordinate on
successive poses, reset for each grid and direction. There was
no observed excursion outside the four inner texels. These are
colour errors. They do not measure perceived sharpness, latency,
frame pacing or motion-compensated stability.

Replaying the raw WebGL inputs in a scalar linear-light model,
with output conversion back to sRGB, gave 3.5719 / 4.3266 /
5.2081 against 3.8115 / 4.6364 / 5.5912 for linear interpolation
and 3.5835 / 4.3436 / 5.2015 for limited Hermite. At half size
the latter retains a small advantage in this colour space. The
sources still came from WebGL. Use native scene measurements for
native tier decisions.

### Fixed scale at three output sizes

The separate `--bridge-reconstruct` run on Chromium SwiftShader used a
65% scale and four samples. The nine views at each size include five
positions of a translating eye (1 cm steps), the outward direction,
the post, the foot and sunset. Use all nine for spatial errors and
the four differences of the translation for motion. Values are RGB
code RMS, in the order bilinear / limited Hermite / overlap.

| Output | All pixels | Edges | Motion |
|---|---|---|---|
| 1280×720 | 4.4509 / 4.2112 / 4.1900 | 17.3019 / 16.4919 / 16.4157 | 3.1736 / 3.0928 / 3.0752 |
| 1920×1080 | 4.1407 / 3.9352 / 3.9182 | 18.1527 / 17.3665 / 17.2988 | 3.0423 / 2.9134 / 2.8930 |
| 2560×1440 | 3.9279 / 3.7484 / 3.7337 | 18.5554 / 17.8448 / 17.7834 | 2.9282 / 2.7964 / 2.7775 |

Overlap had lower spatial error on all 27 views than both controls.
The overall reduction against bilinear was 5.86%, 5.37% and 4.94%.
Against limited Hermite it was 0.50%, 0.43% and 0.39%. There were
no excursions. The cost of the full-screen operation matters. Median
times for 24 software draws with a one-pixel synchronising read were
32 / 101 / 109 ms, 85 / 266 / 282 ms and 128 / 492 / 468 ms in the
same method order. Concurrent load varied considerably. These are CPU
software renderings and the small advantage in RGB error alone does
not justify a default change. Local rows are in
`bench/out/reconstruction-20261228/reconstruct/reconstruct.profiles.json`.

Repeating the 27 views with a full scene draw for the area filter
in the timing rotation reproduced all recorded view metrics exactly.
The separate movement check selected `walk-reconstruct=area`. Two
successive gestures kept the 717 × 420 canvas at the same pixel
ratio, copied the 466 × 273 scene during movement and restored
native drawing each time. The selection is explicit. The timing
and movement rows are in the neighbouring `reconstruct-area/` folder.

### Reproduction and scope

```sh
cargo test -p osage-render --test area
# On a CPU Vulkan implementation with a CPU-only ICD selected
cargo test -p osage-render --test area -- --ignored --test-threads=1 --nocapture
node --test crates/osage-hologram/web/*.test.mjs
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$TREES" --bridge-turn-trees "$RECEIPT"
python3 -B worlds/ville-paris/check-courtyard-motion.py "$BUILT" "$MANIFEST" "$OUT" --bridge-reconstruct "$RECEIPT"
```

The first browser path compares the three scales and writes
`turn-trees.profiles.json`. The second includes scalar, line and
oblique checks and uses the fixed scale above. For each width in
the first test divide summed `energy` by three
times the number of full-size pixels over the 18 frames. Use
`edgeEnergy` with three times the sum of `edges` and `delta`
with 16 full frames. Take the square root in each case.

The native filter shares the existing interface draw. The web
filter shares the fixed-canvas copy and full-screen triangle.
Both use four inner loads, four filtered reads and the overlap
and slope arithmetic. Bilinear uses one read. Keep these options
explicit until a representative device comparison includes
timings, transitions and the cost of the display pass at native
output resolution.
