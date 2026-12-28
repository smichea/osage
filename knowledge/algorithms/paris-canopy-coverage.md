---
type: Algorithm
title: Paris canopy triangle selection
description: Preserve the trunk and select a fixed subset of branch and leaf triangles by marginal projected coverage.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/canopy-indices.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, rendering, vegetation]
sources:
  - id: greedy
    title: Maximum coverage problem
    resource: https://en.wikipedia.org/wiki/Maximum_coverage_problem
  - id: meshopt
    title: meshoptimizer simplifiers
    resource: https://github.com/zeux/meshoptimizer/tree/v1.1/js
  - id: masks
    title: Shared projected pixel masks
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/tree-masks.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:54:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Reduce the [island canopy](../modules/paris-city-canopy.md) at intermediate range without a second vertex stream or holes through the trunks.

# Idea

Treat each source triangle as a set of occupied pixel centres[^greedy]. Keep the trunk intact and maximise the remaining silhouette coverage using a fixed number of original faces.

# Method

Use the [tree reduction](grenelle-tree-reduction.md) 128-square masks[^masks] along three axes and at yaw 45 and 135 degrees. Store both directions of the face to pixel relation. For each of the 1,795 trunk triangles, subtract every newly covered sample from every incident face score. Continue with the highest remaining score, resolving ties by source order. When all samples are covered, fill by descending initial sample count. Emit in source order. Compare against clustering and edge collapse[^meshopt] on the same input and budget using the minimum axial intersection over union. Require the exact trunk prefix.

# Invariants

Check the visit's wood, leaf and wood colour runs before reduction. All 6,500 faces must use the existing vertices. The pilot test verifies every selected face and the ordered trunk prefix against the source.

# Cost

For F faces, K selections, P sample positions and H face-sample hits, the cook takes O(F K + H + P + F log F) time and O(F + H + P) space. A second uint16 index stream costs 39,000 bytes decoded.

# Failure modes

Five training masks can match perfectly while losing depth, colour and back faces. The first 5,000-face subset had visible trunk holes at the reverse turn despite 0.805 minimum IoU on four additional views. Closed trunks are now mandatory. Branches may still thin or disappear and changes of level are abrupt.

# Alternatives

At the 6,500 triangle budget clustering retained 5,987 faces and scored 0.658 minimum axial IoU. Collapse retained 6,497 and scored 0.611. The selected subset scores 1.0 on these training masks. These results concern one baked tree.

# Oracle

Run the canopy test and inspect the [replay](../modules/paris-city-replay.md) at reverse tick 180. The first four entries in the held array were used to review the earlier version. The last four use previously reserved yaw angles of 9, 11, 13 and 15 times pi/16. Their IoU spans 0.858 to 0.878. The minimum over all eight is 0.8405.

# Reuse

Use only with the pinned island model and its current material order. New species require new budgets, framing and tests.

[^greedy]: The greedy choice maximises newly covered elements in a finite universe.
[^meshopt]: The cook uses simplifySloppy and simplify with Prune and Permissive.
[^masks]: The original riverbank cook and the intermediate index cook share the rasteriser.
