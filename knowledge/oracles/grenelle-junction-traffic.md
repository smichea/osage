---
type: Attested Computation
title: Grenelle junction and bridge approach evidence
description: Check incident road axes, connector coverage and later direction evidence against the archived bridge control.
status: draft
tags: [oracle, paris, geometry, roads]
runtime: shell
parameters:
  - { name: manifest, type: path, required: true }
  - { name: height_receipt, type: path, required: true }
  - { name: recent_roads, type: path, required: false }
  - { name: recent_sha256, type: string, required: false }
  - { name: include_connectors, type: boolean, required: false }
  - { name: approach_map, type: path, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-junction-traffic.py
  receipt: [sources, nodes, bridge_deck, bridge_approaches, shared_axes]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_junction_traffic.py
generated: { by: "OpenAI/Codex", at: "2026-12-16T11:07:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Use the [local acquisition commands](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/junction-traffic.md#preparing-the-expanded-request-offline).
Keep the original single-feature bridge response beside the height
receipt. Its digest and ordered coordinates identify the traffic
entrance used by the [vehicle control](grenelle-road-braking.md).

# Computation

Check the visit and contact hashes. Inventory every incident endpoint
and trace the [two geometric chains](../algorithms/junction-approaches.md).
The expanded request adds three links to the nine incident axes.
Keep later attributes separate. Translate only identical or exactly
reversed XY sequences. Compare direction at each endpoint and along
each candidate traversal.

# Checks

The initial uncovered lengths were 20.592 m and 37.289 m. The
archived test compares 700 interior samples against the original
mesh query. Synthetic response checks cover both consistent and
opposed directions. Missing connectors remain unknown. No source
in the control establishes turning permissions or signal timing.
