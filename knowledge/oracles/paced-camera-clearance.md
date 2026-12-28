---
type: Attested Computation
title: Paced camera clearance
description: Sweep the recorded and paced return paths against the contact mesh and the open door through drain release.
status: draft
tags: [walking, browser, recovery, collision]
runtime: shell
parameters:
  - { name: manifest, type: string, required: true }
  - { name: wasm, type: string, required: true }
  - { name: trace, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-crossing-return.py
  receipt: [paths, assets, manifest, trace, scores]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-paced-camera.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-15T18:48:56Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use the [paired replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#paced-camera-clearance) with `--compare-short` and `--clearance-wasm`. The [crossing oracle](door-crossing-return.md) supplies the alternative feet on stdin. Verify the manifest and trace hashes, collision assets, kernel and page sources. Compare the recorded path with the captured display samples.

With `--compare-paced`, the walker page records both the ordinary prediction and the displayed foot. Match both arrays to the trace and check both paths through the later of crossing, release and catch-up. Check the single recorded control path. Check the confirmed and covered replays on both visits and the earlier buffer pair. Reserve the original five offline paths for the buffer pair because simulated catch-up can extend past closure.

For the [jump bound](../algorithms/camera-jump-bound.md), start at the last closed foot and verify the full open interval. Reject a chord over 10 cm or progress past the ordinary target along the door normal.

The early motion path uses the greater of ordinary, confirmed and fresh admitted progress. Check that target and the same jump budget over every open segment.

For the [live chord cap](../modules/walk-chord-view.md), check recorded, ordinary and clipped paths through the last open draw. Apply the 10 cm budget to recorded and clipped positions. The ordinary path provides the uncapped comparison.

Include the three empty admission paths in both paired comparisons and the single chord check. Enforce the 10 cm horizontal cap and ordinary progress ceiling through the last open draw even when the path still trails the ordinary foot at release. Apply the same checks to the live expiring view and the simple cap replayed on its callbacks.

Run the current page filter on the frozen forward input through release at the upper clock bound. Require the same held draws and feet as the independent expiring replay, including on archived simple-cap captures.

Also run the combined page filter through release on the shared clock. Check every position, hold and longer jump against the selective replay. On combined visits apply its independent budget reconstruction to the rendered path through the last open draw.

For each offline catch-up path independently reconstruct the target and budget on every open draw. Find the latest accepted ACK by ordinal, validate the epoch, revision and time, and apply the empty-tail hold. Track whether the previous forward target was clipped and measure the confirmed gap separately. Only an unexpired full tail before release can substitute ordinary progress on paths allowing admission. Compare the resulting 3D foot and exact list of jumps above 10 cm with the Python report.

For each path, check the crossing index against the closed doorway plane. Match the rendered corners to the open panel from the first draw after reopening through the first draw after both release and catch-up. Reject a missing catch-up or early closure.

Run the [display sweep](../algorithms/walk-display-sweep.md) on every chord. A second Rapier world checks the same capsule against the triangles and a box derived from the open leaf. Include stationary endpoints because the live sweep skips negligible movement and the panel kernel permits escape from an overlap. Check the leaf and floor with deliberate intersections. Verify that testing the display path leaves the walking body unchanged.

Report the checked range and segment counts for each path. The evidence covers fixed frame times and one open interval. A live camera must recheck the current scene and panel as it moves.

The [panel release check](door-crossing-return.md) uses the last guarded foot and the ordinary open targets. Recompute each alternative from its own preceding point. After catch-up compare to the ordinary target even when the displayed trial still has a correction. Check the recorded path separately.

For the post-crossing paths, recompute the maximum fraction along each chord using the last eligible position at draw start. Check the extra allowances independently for 15 and 20 cm limits. The unconfirmed 15 cm comparison uses only the target. All paths undergo the same capsule and panel checks.

For live [admitted display projection](../algorithms/admitted-display-projection.md), use the reconstructed three-step path at the opening transition. Independently rebuild the projected targets for all three limits and check the same chord, panel and mesh constraints on each path.
