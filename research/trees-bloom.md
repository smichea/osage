<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Flowering crowns on the existing woody scaffold

## Design review before implementation

Osage at c043b20 has 264 Flowering entries in the 2,000-profile
workshop library. All have a measured growth target and an addressed
woody skeleton. All 264 render summer leaves only. The existing
[distance planner](../crates/osage-procedural/web/arbor.mjs) already
preserves the path to each chosen leaf during a staggered transition.

The stronger flower reference is SamG-Coder and contributors,
[ProcThreeTree 2.31.0](https://github.com/SamG-Coder/ProcThreeTree/tree/514ea2f9926d839d377fef7f5620336e8c9c1f63),
MIT. Its [head descriptions](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/tree-flowers.js)
resolve directly for 87 of 115 distinct names via native rules.
Its [geometry](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/tree-flower-geometry.js)
supports detailed and reduced sprays and painted cards. Its
[regional calendars](https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/phenology.js)
match only eight of the names. The other names need an explicit
seasonal convention. These are artistic presets. They must carry
credits and distinguish direct descriptions from inferred forms.

Compare three options. Colouring leaves is cheap but loses the
silhouette of individual flowers and prevents independent leaf fall.
Independent sprays require a second path budget to preserve support
under pruning. Instead use the same insertion slots across mesh
budgets. Select heads before leaf thinning and reuse the distance
planner's order and cut points. Use an opaque instanced geometry per
flowering crown with indexed vertex colour for both glTF encodings.
It trades species-specific stamens, compound sprays and day-by-day
timing for a bounded, editable, offline asset with no new textures.

## Acceptance criteria

At seed 1253 require a nonempty peak bloom on all 264 profiles, zero
heads at zero density or outside peak season, and leafless deciduous
winters. Preserve wood, joint addresses, all identifiers and the other
1,736 profiles, including fitted terminal crowns. Require deterministic
nested density, matching light and fine attachments, correct distance
transitions and static GLB round trips. Limit each static tree to one
extra draw and at most 4,096 flower instances. Compare light triangle
counts in all four seasons with the same trees in V4. Inspect the
rendered output and exercise the offline workshop. This is a geometry
and catalogue oracle. It cannot establish botanical fidelity or a
frame rate for 2,000 simultaneously visible trees.

## First measurement and revised light budget

The first light heads used a two-by-two grid per petal and ten
triangles per raceme floret. The measured median of per-profile
triangle changes at peak was +29.625%, reaching +144.84% on one
profile. Try a three-triangle folded outline for open petals, two
trapezoids for bells and four facets per floret. Target a median
increase under 10% at the same head counts and addresses. Keep
the fine geometry for inspection. Check a matched render before
accepting the coarser margins.

## Mapping

The input contains the source revision and a list of observations
keyed by numeric source ID and checked against the name. For the
87 directly resolved heads, retain the native colour, compress
frequency and size and map poses to up, out or down. Open petals
become cups for magnolias. Combine pea and floret heads in one
raceme program. Approximate puffs with brushes and veils with cups.
A head with no description uses a silhouette hint and the tip
colour, with trait colours for three green-tipped sources. Keep
`flowerSource` in the catalogue and recipe provenance. Most single
head instances stand for many real flowers.

The eight calendar matches use the season of maximum opening in
the unshifted year and their recorded autumn colour. Split the year
at days 60, 152, 244 and 335. Otherwise prefer an explicit season
trait, then summer for evergreens and spring for the rest. The
20 names with no explicit leaf habit use a semi-persistent default.
These conventions do not account for climate or hemisphere.

## Measurement

With the two native catalogues, run
`node tools/asset-studio/trees/measure-bloom.mjs v4.json v5.json 1253`.
It compares every unchanged record and the underlying woody DNA of
the others. For each of the 264 flowering entries it builds the
original and four light trees, and compares actual wood position
and index buffers. This is a serial, one-tree-at-a-time measurement.

| Light mesh at seed 1253 | Minimum triangles | Median | Maximum |
|---|---:|---:|---:|
| V4 | 121,302 | 271,929 | 473,370 |
| V5 at each profile's peak | 155,698 | 276,723.5 | 495,892 |
| Spring | 151,482 | 265,120 | 449,536 |
| Summer | 121,302 | 287,436 | 495,892 |
| Autumn | 105,318 | 239,312 | 449,536 |
| Winter | 60,822 | 120,264 | 449,536 |

All 1,056 seasonal builds preserved wood. The peak contained 2,298
to 3,932 heads with a median of 2,898. The other three seasons had
zero heads. All 151 deciduous profiles lost all blades in winter.
There were 198 profiles based on explicit heads and 66 inferred.
All 1,736 unaffected records matched. The independent catalogue
check found 2,000 distinct float32 skeletons at seed 1253.

The median of the individual percentage changes from V4 at peak
fell to +4.34% after simplifying light flowers. Each of the 1,056
head and blade counts matched the first pass. The range was −36.30%
to +60.97%. Increases affected 157 profiles. The worst relative
cost was tg2086-narrow. The cherry control tg0006-base retained
3,273 pink heads at 259,607 triangles, down from 374,162 in the
first pass. In the matched renders the pink crown remains readable.
The simpler angular silhouettes are visible on exposed trumpet
flowers. Fine geometry keeps the folded petal grid.

Run the tree-bloom, recipe and glb Node tests for density, zero
cover, attachment, transition and encoding checks. The leaf mask
adds a temporary compaction pass even in winter. Distant heads drop
out with their supports and retain their physical size. There is
no independent screen-space error bound for colour or coverage.
