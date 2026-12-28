---
type: Attested Computation
title: Reversible capsule approaches to the Grenelle survey anchors
description: Check the published walk to quay approach with the browser capsule and the static server grid.
status: draft
tags: [oracle, paris, geometry, walking]
runtime: shell
parameters:
  - { name: manifest, type: path, required: true }
  - { name: cache, type: path, required: true }
  - { name: out, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/quay_acquisition.py
  receipt: [transitions, grid_sha256, contact_sha256]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_quay_acquisition.py
generated: { by: "OpenAI/Codex", at: "2026-12-16T02:12:41Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Run the [acquisition worksheet with --walk-access](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md#reversible-capsule-approaches).
The local [Node replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-quay-access.mjs)
receives verified route and contact JSON, a start at server cell height,
a horizontal target and an optional turn tick on standard input.

# Computation

Use WalkPrediction.move at 60 Hz with full forward or backward input.
Compare a constant heading with steering towards the destination at
each tick. Record ground contact, supporting mesh and position. Check
the server grid at each sample and along each intervening segment.
Repeat the clear outbound prefix exactly, then reverse without a reset.
Require a supported return within one nominal stride of the start.

# Limits

The upper chord loses the 3×3 grid condition before the capsule loses
support. The lower chord ends on the road deck. This local static
replay excludes network correction, dynamic objects and the unsurveyed
descent. A candidate tie records an approach on the cooked model.
