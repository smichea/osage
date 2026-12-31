---
type: Algorithm
title: Maturity and seasonal tree profiles
description: Direct existing branch families into a preferred sector and apply one seasonal calendar without changing their supporting knots.
resource: https://github.com/smichea/osage/blob/main/assets/procedural/trees/web/life.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [procedural, vegetation, rendering, geometry]
sources:
  - id: pilot
    title: ProcThreeTree 2.31.0 growth rules
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/grow.js
  - id: calendar
    title: ProcThreeTree phenology
    resource: https://github.com/SamG-Coder/ProcThreeTree/blob/514ea2f9926d839d377fef7f5620336e8c9c1f63/src/phenology.js
  - id: study
    title: Osage paired silhouettes and seasonal projections
    resource: https://github.com/smichea/osage/blob/main/research/trees-character.md
generated: { by: "OpenAI/Codex", at: "2026-12-30T10:31:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two close relatives may have the same regular distribution of limbs.
The earlier [growth](tree-growth.md) program controls size and
insertion but gives seasonal changes only to flowering profiles.

# Idea

Apply one continuous angular displacement and a radial gain at each
primary insertion. Reuse the [flowering crown](tree-bloom.md) slot
ordering for seasonal thinning. Resolve the calendar at the asset boundary.

# Method

1. Draw four unit controls independently of catalogue order. Match
   external traits to the attributed revision, number, type and name.
   Preserve a distinction between explicit and inferred habits.[^pilot]
2. Multiply stem radius by 0.76 plus half the maturity. For a tier
   fraction t let b equal asymmetry times (1 − 0.35 t). Let d equal
   the bearing in radians minus the branch angle. Turn the primary
   by 0.38 b sin(d) and scale reach by (0.78 + 0.41 maturity) times
   (1 + 0.38 b cos(d)). Grow descendants from the displaced knots.
   On willow apply the gain after solving the rise and bow.
3. Scale blade size by 0.79 plus 0.42 times vigour. For flowering
   crowns the bloom block owns season, leaf habit and autumn colour.
   Otherwise these live in the life block. A calendar has four
   artistic settings.[^calendar] Use a stable per-slot rank to retain
   88 percent in spring, all in summer and 74 percent in autumn on
   shedding trees. Winter retention is zero or 42 percent. Evergreen
   colour can change with a single shared projection triple.
4. Compare triples of coverage masks in all corresponding seasons.
   Try bounded life edits for close pairs, preserving original fields.
   Keep only candidates passing the area, radius and overlap tests.[^study]

# Invariants

Positive reach, one calendar, unchanged branch counts and addresses
for a fixed growth program. All levels use the same skeleton. An
empty deciduous winter exports only the wood unless flowers are
present. Earlier recipes have no life block and keep their own version.

# Cost

Constant work per primary and blade, plus a linear seasonal mask and
compaction when leaves fall. Store one to four baked triples per tree.
Only one season occupies the projection arrays at a time.

# Failure modes

The seasonal choices are illustrative. The treatment omits weather,
competition and biological time. A large sector bias can put branches
through their neighbours. Equal-scale silhouettes ignore real height,
inter-tree overlap, parallax and colour.

# Alternatives

Space colonisation can respond to neighbours but changes path identity.
Changing colour alone keeps a full winter canopy.

# Oracle

Run `node --test --test-isolation=none assets/procedural/trees/web/tree-life.test.mjs tools/asset-studio/trees/{recipe,glb}.test.mjs`.
Check the [whole stand](https://github.com/smichea/osage/blob/main/tools/asset-studio/forest/README.md)
for skeleton identity, projection masks, seasons and restoration.

# Reuse

Pass a life block to `treeDNA` with growth parameters. Use
`inSeason(dna,season)` for a new season and `projectionSeasons(dna)`
for baking. Keep the original source identity separate from edits.
Use [tree export](tree-export.md) to freeze a static level.

[^pilot]: SamG-Coder and contributors, MIT. Each form has its own deterministic stream.
[^calendar]: Only a source tag or explicit bloom input determines a described calendar.
[^study]: The offline comparison uses seed 1253 and a fixed planting.
