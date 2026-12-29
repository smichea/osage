---
type: Algorithm
title: Separating similar tree silhouettes across seasons
description: Find overlapping normalized crown masks and adjust a single control on a deterministic subset of profiles while replaying the original planting.
resource: https://github.com/smichea/osage/blob/main/tools/asset-studio/forest/diversify.mjs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [vegetation, procedural, validation]
sources:
  - id: prior
    title: A web forest with distinct procedural trees
    resource: https://github.com/smichea/osage/blob/main/research/trees-forest.md
  - id: study
    title: Distinguishing and switching trees in a fixed stand
    resource: https://github.com/smichea/osage/blob/main/research/trees-continuity.md
generated: { by: "OpenAI/Codex", at: "2026-12-29T22:18:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Related input profiles can recover nearly identical outlines even
with different heights and colours.[^prior] Changing their bounds can
also reorder every placement in a seeded forest.

# Idea

Describe each profile by the normalized coverage of its actual light
geometry. Group the similar pairs across seasons. Try to resolve the
most pairs with each change, retaining the existing recipe format.

# Method

1. Read the three planes from the [forest atlas](tree-forest.md) for
   each state. In each occupied texel read bits four and five and add
   one. Mark a pixel occupied at two or more of the four subsamples.
   Concatenate the planes in a bit set and record its population.
2. Count the bits in the intersection of each pair. Divide by the
   sum of populations less the intersection. Take the maximum across
   matching seasons, using the single frame for year-round profiles.
3. At 0.90 or above link the pair once. Pick the profile incident to
   the most unresolved links, breaking ties by larger library index.
   Skip any profile already attempted in this run.
4. Try increasing and decreasing the progressive turn of primary
   axes. For fan palms vary the fall of outer fronds. Test absolute
   steps 0.045, 0.075, 0.11, 0.15 and 0.19 within the existing input
   bounds. Bake each candidate in every season.
5. Reject a spring span change above 12 percent or a three-plane area
   change above 14 percent. Require the largest score against every
   other live profile in every season to be below 0.89. At the first
   feasible magnitude take the better sign. Update the masks and
   remove the corresponding links.
6. Write a new library, cache and edit ledger. Join the former XYZ
   and yaw by ID. Recompute the nearest-neighbour statistics.

# Invariants

Every accepted change affects one control. The seed, IDs, order,
height, stem diameter controls, primary counts, placement and
flowering program are conserved. A successful edit introduces no
new links under the tested metric. Unresolved pairs remain visible.

# Cost

For N profiles, S seasons and W words per signature the initial
comparison takes O(N²SW) and stores O(NSW) words plus the links.
Each trial adds up to S bakes and O(NSW) comparisons.

# Failure modes

High overlap can reflect genuinely similar forms. The artistic
threshold does not measure taxonomic accuracy or perceived similarity
at every distance. Small masks can still coincide. The greedy search
may miss a smaller edit set and there may be no feasible candidate.

# Alternatives

Different seeds preserve all DNA controls but change the scaffold
and attachment addresses. A joint optimization could vary more
controls at the expense of harder attribution.

# Oracle

Reproduce the [fixed-stand comparison](https://github.com/smichea/osage/blob/main/research/trees-continuity.md).[^study]
Check the old and new mask scores and the complete location join.
Repeat the initial spring pairs at held-out seeds.

# Reuse

Supply a validated library and its previous bake to the workshop
command. Use separate input and output directories. Pass the original
plan as the last argument to the measurement and build commands.

[^prior]: V6 at seed 1253 recorded 75 similar pairs in spring.
[^study]: Four seasons and two additional spring seeds.
