<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Age, directional growth and seasonal leaves

## Review before implementation, 30 December 2026

Reuse the [growth](trees-growth.md), [frond](trees-fronds.md) and
[bloom](trees-bloom.md) comparisons of ProcThreeTree 2.31.0 growth,
phenology and alternate space colonisation. The local V7 library is
the paired geometry control. V9 still uses these 2,000 identities.
264 have a flowering calendar. The remaining 1,736 have static leaves.
A new branch competition solver could change path identities and
invalidate exact LOD support. Uniform scaling would move old wounds.

Use optional artistic maturity and a directional bias on the existing
branch scaffold. Change expansion, branching angles, stem girth, blade
size and seasonal colour or retention with stable slots. Preserve
specified growth height, aspect of terminal crowns, root locations,
flower attribution, bloom schedule, seed, planting and previous schema
outputs. Apply the variation before geometry and projection generation.
Do not infer real botanical ages, calendars or measured phenology.
Test all 2,000 identities and all seasons. Aim for distinct projections
and recipes, fewer near-identical silhouettes on the original stand,
no unsupported organs and no extra resident atlas memory. Measure
storage and bake costs, include counterexamples and retain older inputs.

## Resolving the calendar

An initial classification by type would give 433 evergreen broadleaf
profiles a bare winter and keep the leaves on 18 deciduous conifers.
The pilot includes explicit habit tags for 1,475 of the 1,736
non-flowering entries. Match source revision, name and numeric ID.
Use these tags, including 18 semi-evergreen profiles. For missing
tags retain foliage on terminal and conifer models and use partial
winter cover on broadleaf models. Mark these choices as inferred.
Keep the separate 264 bloom calendars intact. The previous spring
set already has zero pairs above 90 percent. Compare the median and
tail of each profile's nearest overlap and retain the zero count.

## Implementation and checks

Use `osage.tree/6` inside `osage.tree-library/5`. The optional
[life program](../knowledge/algorithms/tree-life.md) acts before
geometry generation and uses no extra shader or per-instance stream.
A flowering entry keeps one unmodified calendar. The other crowns
use the existing per-slot season ranks. Evergreen non-flowering
trees share one set of views between four palettes. Age is a unit
slider. It changes girth at fixed height without advancing a wound
date. Base position and yaw stay fixed. Root lengths can change
with girth. The editor removes the entire block for comparison.

A first trial also scaled the vertical arch on willow. The same
shoot then had 24 or 25 slots as a function of age. Apply its
directional gain to horizontal extension after solving clearance.
In all eight habits the regression test now retains paths, seeds,
slot counts, supporting points and target height across the age
extremes. Calendar tests cover the reduced, resident, transitional
and static export paths. Both GLB encodings omit empty winter leaves.

Follow the [reproduction steps](../tools/asset-studio/forest/README.md)
with the V7 stand and ProcThreeTree pilot at revision
514ea2f9926d839d377fef7f5620336e8c9c1f63. There are 784 deciduous,
924 evergreen and 292 semi-evergreen profiles, including the
unchanged flowering calendars. Seed 1253 gave 2,000 distinct
skeletons with 8,027,282 axes and 37,438,765 knots in aggregate.
The largest blade count was 178,560. All 8,000 seasonal workshop
recipes round-tripped. Dropping the new block and the source label
recovered every earlier profile including the terminal controls.
No conflict corrections were needed.

## Paired masks

Use the three orthographic planes from each local light model,
normalized by its own span, 64 pixels on a side. Mark pixels with
at least two of four covered subsamples. Sum intersections and
unions across all three views. Exclude self and keep the maximum
intersection over union per tree. The table shows the upper
median, 95th percentile and global maximum of these nearest
matches. Each seasonal pass checks 1,999,000 distinct pairs.

| Collection | Season | Median | P95 | Maximum | At least 90% |
| --- | --- | ---: | ---: | ---: | ---: |
| V7 | Spring | 83.02% | 88.87% | 89.96% | 0 |
| V11 | Spring | 78.01% | 84.19% | 87.73% | 0 |
| V11 | Summer | 78.17% | 84.44% | 87.77% | 0 |
| V11 | Autumn | 76.93% | 83.55% | 87.73% | 0 |
| V11 | Winter | 64.14% | 81.09% | 87.73% | 0 |

Spring nearest overlap fell for 1,909 trees and rose for 91. The
result combines the new geometry and seasonal thinning. It does
not isolate the contribution of each control. All 24,000 seasonal
views were nonempty. All 784 deciduous profiles lost visible
leaves in winter. Spring had 2,000 distinct three-plane masks at
64, 32 and 16 pixels. At eight pixels there were 1,973 distinct
triples and one empty overhead mask. Similarity can rise at other
seeds or in a particular view. The study measures geometric
variety on this stand and makes no botanical accuracy claim.

## Cost

There are 5,417 baked states, up from 2,792. Packed source storage
rose from 34,308,096 to 66,564,096 bytes. The standalone forest grew
from 15,483,985 to 24,654,607 bytes with scripts and compressed
data. Only one season is resident in the projection arrays.
The [V10 renderer](trees-sparse-draw.md) retained its 50,331,640
byte budget across seasons. The camera exercise covered 84
positions. Each spring light model was generated separately.
Summing their triangles gives 456,898,079 against 473,913,689 for
V7. The renderer never needs all these meshes at once. The V10
performance comparison used V7 inputs throughout. Its times cannot
be transferred to V11 without new measurements.

The final three-worker bake pass generated 1,311 profiles in 514
seconds under concurrent software drawing. It reused 689 previously
baked rows after checking their identity and resolved DNA. The
willow fix invalidated the whole willow subset. These timings
exclude the earlier passes and do not predict a clean rebuild.
The editor exported an autumn oak in 10,263,076 bytes and a bare
winter oak in 8,710,828 bytes using instanced GLB. The original
planting and identifiers matched the earlier forest export.
