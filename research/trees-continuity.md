<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Distinguishing and switching trees in a fixed stand

## Prior comparison, 29 December 2026

R7 and R8. Before implementation, the [V6 study](trees-forest.md)
at fd22b2e has 75 pairs at 90 percent three-view mask IoU, six at
95 percent. They involve 121 profiles. Several pairs have the same
growth controls. The 2,000 placements depend on the crown radii so
even a small edit can change the entire planting. The resident
budget is one light and three reduced models. A reduced model has
2.5 percent of the original blade triangle budget. On every
replacement V6 can change all pixels of a visible crown in one draw.
V6 switches side directions at 45 degrees and switches to an
overhead view at a vertical direction cosine of 0.695.

Compare SamG-Coder and contributors' [ProcThreeTree near batches](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/forest/distance.js)
and [hemisphere capture](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/impostor.js).
Their multiple colour and depth views can reproduce parallax. A
capture grid of even nine texture pairs per model would be costly
for 2,000 distinct trees. Osage's [directional ring](../knowledge/algorithms/foliage-views.md)
interpolates adjacent views and its [shoot transitions](../knowledge/algorithms/tree-transition.md)
keep leaves attached to real branches. The latter requires matching
shoots in both levels. Here one endpoint is a flat projection.
[Three.js alpha hashing](https://threejs.org/docs/pages/Material.html#alphaHash)
suggests testing coverage instead of sorting transparent surfaces.
[Three.js LOD](https://threejs.org/docs/pages/LOD.html) provides
distance hysteresis. Keep our screen-space selection and use one
complementary screen threshold for the two representations.
For medium crowns compare the [existing direct reduction](../knowledge/algorithms/tree-level.md)
with larger leaf allocations. Use the actual light tree as the
geometric oracle. Approximate exposure using neighbouring foliage in
a coarse light-aligned grid, inspired by [ambient occlusion fields](https://developer.nvidia.com/gpugems/gpugems2/part-ii-shading-lighting-and-shadows/chapter-14-dynamic-ambient-occlusion-and).

## Experiment

* Keep the original seed, addresses, species, heights, variant
  parameters, placements and season support. Select the most
  connected collisions and test small changes to branch direction
  against all current spring masks. Aim to remove every pair at 95
  percent and reduce the count at 90 percent. Record every edit.
  Measure the original and new pairs under the identical V6 metric.
* Target at most one quarter of matched pixels changing hands per
  draw under regular motion, no missing owner at coincident samples,
  the same resident count and no extra atlas layers. Measure abrupt
  camera changes and steady frames separately. Preserve the economy
  tier. Quantify extra work at view boundaries.
* Compare reduced masks, triangle cost and canopy brightness on fixed
  profiles. Inspect the same cameras before and after the change.
  Keep light geometry, seasonal attachments and exports independent
  of shading. Separate software draw time from device evidence.

## Results at fixed placement

Run the [workshop comparison](../tools/asset-studio/forest/README.md#continuous-rendering-and-fixed-planting-comparison)
using the original V5 profiles and V6 placement. The renderer and
the workshop changes have separate oracles.

### Profile variation

A first spring-only pass changed 60 profiles. An independent
mask comparison found seven pairs at or above 90 percent in summer
and two in autumn. Expand selection to the worst matched-season
score. The original library has 84 distinct conflicting pairs across
the four states. Retain the order and match coordinates by ID.
Increase or decrease the progressive rotation at the primary axes
of 65 profiles. For one California fan palm vary the droop instead.
The radial crown responded weakly to a turn. In the final 66 edits
the spring mask area varied between 95.16 and 104.18 percent of
the original and the horizontal span between 95.39 and 102.96 percent.
The remaining 1,934 recipes and their cached views are unchanged.

Each row covers 1,999,000 distinct pairs. Count intersection over
union at half coverage over three 64-square local projections.
The two versions retain 2,000 distinct signatures in each season.

| Season | V6 at 90% | V7 at 90% | V6 at 95% | V7 at 95% |
| --- | ---: | ---: | ---: | ---: |
| Spring | 75 | 0 | 6 | 0 |
| Summer | 78 | 0 | 6 | 0 |
| Autumn | 76 | 0 | 6 | 0 |
| Winter | 72 | 0 | 6 | 0 |

An independent integer-mask calculation confirmed the original and
new comparisons. Maximum overlap went from 0.95612 to 0.89960.
The six spring pairs originally above 95 percent now range from
0.85208 to 0.87831. The median nearest profile barely changes.
At eight pixels overhead, spring masks have 736 distinguishable
shapes, up from 730. Front masks at 16 pixels go from 1,965 to
1,964. The method deliberately targets the tail at a specific scale.
A lower score cannot establish plant accuracy or distinct perception.

The 75 initial spring pairs all have lower overlap at both unused
seeds. At seed 3 the mean goes from 0.89008 to 0.83127, with the
count at 0.90 falling from 23 to zero. At seed 7 the mean goes
from 0.89431 to 0.82983, with the count falling from 28 to zero.
No full-catalogue claim follows for either seed.

### Reduced geometry

Retain the same generation seed and compare models against their
own light geometry in a shared bounding frame. Use a stratified
sample of 45 profiles, five per growth group including flowering
and terminal crowns. The reduced band keeps the 0.035 m stem
threshold. Average the individual intersection-over-union values.

| Blade share | Mean three-view IoU | Mean tree triangles | Improved over V6 |
| ---: | ---: | ---: | ---: |
| 0.025 | 0.68558 | 33,821 | Reference |
| 0.05 | 0.73362 | 50,267 | 44 of 45 |
| 0.08 | 0.76789 | 64,129 | 45 of 45 |
| 0.12 | 0.80342 | 77,609 | 45 of 45 |

Choose 0.08 as the first tested share that improves every sample.
The mean triangle cost rises 89.6 percent and the mean source array
size goes from 1.29 to 2.62 MB on the sample. Lower-cost tiers
remain available. The exposure grid tints fresh worker colours in
light space, leaving geometry unchanged. The overlap figures measure
geometry only. Occlusion, illumination and the visual quality of
the approximation need separate inspection.

### Handover

An early experiment used a persistent ordered mask between a vertical
and a horizontal plane. The aligned grid remained visible in the
foreground of the valley. The final path tilts a single quad and
interpolates premultiplied samples. It needs one to three texture
lookups and a larger quad near the transition. A single far pass
still uses 4,000 triangles for the entire plan and no new layers.

Only mesh admission and retirement use the ordered screen mask.
Observe a fixed spring cherry at 805 by 628, switch from Atlas to
Adaptatif in the middle view and read back every newly rendered
frame before presentation. Count pixels where any RGB channel
changes between consecutive frames. The first draw establishes
the unchanged projection. Direct replacement changed 21,024
pixels on one frame. V7 changed 5,302, 5,297, 5,312 and 5,321
pixels over four draws. The peak fraction of all changes is 25.06
percent. Differences from exactly 25 percent are expected on a
partial silhouette. Both rendering styles use the same V7 tree.
A subsequent middle-to-light swap decreased coverage in quarters
down to the card, then increased coverage in quarters to the new
mesh. These captures test a fixed tree and camera. Screen masks
can still become visible at low frame rates and the extra draws
can extend time to full detail.

### Settled browser comparison

Chromium 156, Linux, ANGLE SwiftShader, 805 by 628 drawing buffer.
Use the same V7 plan in both runs. Select the V6 or V7 renderer,
then run the local measurement. All 60 paired samples had equal
visible counts, resident IDs, levels, card counts and draw calls.
Each cell is a median of five synchronized draws after warmup in
milliseconds, with the old and new styles in that order. The
readback includes driver wait. Mesh construction and the fade are
outside these intervals.

| Camera | Economy | Atlas | Adaptive |
| --- | ---: | ---: | ---: |
| Plan | 156.0 / 164.5 | 174.4 / 263.3 | 307.5 / 464.7 |
| Valley | 221.2 / 203.3 | 192.2 / 300.0 | 316.7 / 601.8 |
| Stream | 266.6 / 268.9 | 262.9 / 400.2 | 358.5 / 526.4 |
| Specimen | 277.5 / 329.6 | 205.5 / 282.9 | 376.7 / 515.9 |

All four Atlas and adaptive medians regressed on the software path.
The adaptive valley went from 185,922 to 340,646 tree triangles
on the first frame. The V7 maximum estimated scene payload in this
run was 151.51 MiB, up from 145.56 MiB. Economy remains at 42.99
MiB with the same shader. Its timing varies even though the path
is unchanged. The runs used fixed order and few frames, so the
table is a local observation. JavaScript heap samples vary with
collection. The larger interactive viewport can admit other trees
and consume more memory. No physical GPU time, hardware memory
residency or interactive frame rate is established by these runs.
