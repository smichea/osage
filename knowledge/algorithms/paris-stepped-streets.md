---
type: Algorithm
title: Checking stepped streets in the Paris visit
description: Connect measured grade intervals at oriented kerbs and check a continuous rounded-foot path.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_kerbs.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: replay
    title: Paris street replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs
  - id: contact
    title: Finite street support
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk/street.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T23:54:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A continuous surface grade excludes a real step. Treating every
vertical discontinuity as traversable would also connect unrelated
floors. The same issue arises when sampling misses a hole.

# Idea

Retain the complete [interval audit](../modules/paris-street-support.md).
Allow a directed transfer at an independently identified step.
Test an explicit foot path against the original mesh.[^replay]

# Method

Skip axes already covered by the sensitivity audit. Intersect each
remaining chord with the finite inner edges of the tapered export.
Require a transverse crossing interior to both segments. The sign of
the determinant identifies the pavement side. Match both incident
avenue spans at that station within 10 nm and their respective base
and top heights within 1 mm. Add a directed point window. Reuse
earliest arrival, first with ordinary seams and then with the 10 µm
sensitivity allowance for other seams. Report the actual transfers.

On a complete witness, subdivide the grade at most every 20 mm.
Raise the reference feet to clear finite lips and [sloping edges](sloping-kerb-contact.md)
using the lower hemisphere of radius 300 mm.[^contact] Preserve bends
and each incident grade endpoint. Compare exported strips and edges
with an independent extraction from the visit contact mesh. Require
the [sweep cover](paris-sweep-cover.md), [triangle separation](paris-grade-clearance.md)
and bidirectional controller replay before counting a physical witness.

D-626 resolves the selected survey chain in traversal order before
building any intervals. This preserves incoming heights at junctions
and tests each direction from a single start. The report lists each
link lacking affirmative pedestrian evidence, reversing both order
and required direction for the return. Missing evidence is distinct
from a prohibition.

D-627 keeps every original grade endpoint and each raised sample plus
its neighbours. Remaining points lie on one unchanged affine span.
Rebuild the longer chords only inside that span. Recheck both static
oracles on the resulting path under the original 16,384 query limit.

# Invariants

A missing floor span cannot be replaced by an edge. Stepped profiles
have their own report and replay groups. The continuous nearest query
rejects this report. Source permissions remain unchanged.

# Cost

For C chords and K strips the intersection scan costs O(CK). Each
crossing scans the incident span inventory. The candidate height
calculation scans strips and sloping edges per sample. Compaction still evaluates every sample. It uses scratch space
proportional to the longest input span in samples. Only complete
candidates undergo static checks and replay.

# Failure modes

The scope is the Passy 15 cm lip with a 23 cm pavement strip.
Grazing, endpoint and ambiguous corner cases can be missed. Chords
between samples can cut through geometry. Independent continuous
checks can reject them even if individual samples are clear. A
sensitivity witness retains its numerical seam and cannot certify
a strict route or pedestrian access.

# Alternatives

[Partial profiles](paris-street-fragments.md) stop at a grade break.
The continuous audit remains the default for nearest queries.

# Oracle

Run `OSAGE_TAPERED_VISIT="$MANIFEST" python3 -m unittest test_city_kerbs`
from worlds/ville-paris. The D-623 visit has 22 continuous axes including
sensitivity, one stepped sensitivity witness and 50 other exclusions.
On TRONROUT0000000000193212 the transfers occur at 14.009 and 19.282 m.
Both static checks pass over 1,247 dense segments or 213 compact ones. Each direction takes
1,055 controller ticks with less than 4 mm lateral and 12 mm vertical
error. The ordinary grade remains disconnected at the kerbs.

For chains append `--kerbs --between START END` to the city_walk
command with the D-623 visit. Inspect the stepped sensitivity group.
The D-626 and D-627 results below use the same directory.

| Node pair | Scene length (m) | Dense segments | Compact segments | Compact cover queries |
| --- | ---: | ---: | ---: | ---: |
| 11 to 31 | 186.462 | 9,366 | 258 | 399 |
| 4 to 31 | 293.509 | 14,758 | 327 | 468 |
| 4 to 35 | 400.122 | 20,125 | 388 | 749 |

All compact chains pass both directions with identical controller
reports to the dense controls. The 11 to 31 run needs tracking in
both directions and 4 to 31 needs it on return. The longest chain
passes directly. Its dense cover exhausted the budget at 325.989 m.
The long-chain test checks reconstruction of all 20,126 source
samples to within 1 nm. The routes overlap and none establishes
pedestrian permission.

On the D-660 terminal island fixture, 26 of the 48 exclusions
from continuous search have no projected interval and 21 have
partial coverage. The remaining 24.618 m axis 20–14 has complete
projection and two steps at 14.009 and 19.282 m. The revised deck
admits the strict horizontal gap bound. All eight grid schedules
passed separately with peak horizontal error 6.88 mm and vertical
disagreement 14.26 mm. This result grants no continuous edge.
Run `test_city_walk.WalkTests.test_island_exclusions` with the
same environment as the [island replay](../modules/paris-street-prediction.md).

With D-668, `--allow-kerbs` scans all 73 axes again and builds a
separate `osage.paris.grid-kerbs/1` inventory. Only 20–14 qualifies
on the terminal island fixture. Both endpoint holds, a strict profile
with actual steps, local checks and eight schedules are required.
A stepped replay cannot supply a continuous nearest-point witness.
Search retains the original continuous profile for chains without
a crossing. On a mixed chain recompute the rounded profile over
the entire geometry and reject a sensitivity-only connection.

# Reuse

Require the measured orientation, cross section and controller for the
new surface. Test reversed edges, invalid levels, holes and unrelated
floors before using another visit.

[^replay]: [Offline street replay](../modules/paris-city-walk.md).
[^contact]: [Passy foot support](passy-kerb-step.md).
