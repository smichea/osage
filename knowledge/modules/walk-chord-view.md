---
type: Module
title: Paris return camera chord cap
description: Limit horizontal travel from the last displayed foot toward the ordinary walking view.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-chord-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [paris, walking, browser, collision]
generated: { by: "OpenAI/Codex", at: "2026-12-15T18:48:56Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Test a 10 cm horizontal cap per page draw on the return from the courtyard.

# Concepts

The last displayed foot can lag the ordinary smoothed prediction. Each draw spends one displacement allowance. A delay between callbacks earns no extra allowance.

# Architecture

The page dynamically imports the view for `walk-display=chord` with a replicated door and no private opening view or worker. It passes the ordinary position to the camera filter after prediction. One record holds the displayed foot, predictor, grant, panel and catch-up state.

# Interfaces

For the [live confirmed panel release](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#live-confirmed-panel-release), construct `WalkPanelRelease` from the closed corners. Call `accept(predictor, pose, grant)` after reconciliation and `draw(predictor, target, input, grant)` on the page. The closed leaf guards the previous displayed foot. A consecutive outward opening during drain starts a 10 cm cap. The current confirmed pose can increase one crossing step to at most 25 cm. Reset on a changed predictor, grant or panel. Once drain finishes and the foot rejoins its target, stop limiting steps.

With `walk-display=project`, construct `WalkPanelRelease` with the second argument `project`. Keep two accepted receipts under one predictor, grant and open replica. The [three-step projection](../algorithms/admitted-display-projection.md) requires an outward draw and outward pending commands throughout the chosen prefix. Stop projecting on release, reversal, drain completion or lost eligibility. Record the decision separately from the cap and sweep. The default release mode has no projection marker.

Construct `WalkChordView` from the closed panel corners. Call `draw` with the predictor, ordinary foot, held input and grant. The test observer records both feet and whether the cap was active.

Pass the display mode as the second constructor argument. Both `expiring` and `combined` need the shared clock. Call `accept` after reconciliation with the predictor, pose, server preparation time in microseconds, local Unix milliseconds and grant. Supply local Unix milliseconds as the fifth argument to `draw`. This experiment assumes a shared clock.

An explicit empty admission cursor can limit forward travel to the confirmed foot during drain. Never pull the view backwards to that foot. Check age at receipt and on every draw against the frozen pending count divided by 60 Hz. Equality still qualifies. Supersession, a backward clock step, expiry, a panel change, loss of forward input or drain release ends the hold. The ordinary chord cap can still finish catching up.

With `walk-display=combined`, the [selective rule](../algorithms/camera-jump-bound.md) can spend up to 15 cm on an outward draw after a clipped forward target or when confirmed progress reaches 15 cm. Measure progress along the unit outward normal. The latest accepted position limits the extension, except while a fresh cursor covers all frozen inputs. Drain release ends that exception. A held target that is reached clears the clipping flag. The observer records the chosen budget and clipping flag before the sweep.

# Invariants

Entry requires a consecutive opening in the same epoch near the threshold with forward movement toward the street. Grant or predictor replacement discards history. A reversal or closure cancels pacing while the return segment still uses the [display sweep](../algorithms/walk-display-sweep.md). The filter leaves simulated movement, packet queues and admission unchanged.

# Knowledge

The [jump bound](../algorithms/camera-jump-bound.md) supplies the fixed-callback comparison. The [clearance check](../oracles/paced-camera-clearance.md) verifies the rendered camera and collisions.

# Reuse

Use with an ordinary page predictor providing the current door panel and a display-only scene sweep.

# Limits

The view can continue catching up after input release. It can delay crossing under slow rendering. A collision can legitimately change the path from the unconstrained replay, which fails the exact comparison for that trial.
