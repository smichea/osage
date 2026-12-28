---
type: Algorithm
title: Pacing a straight walking approach and restart
description: Pace the first straight return after saturation while retaining the original sender, acknowledgements and accumulated travel.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-restart-view.js
licence: MIT OR Apache-2.0
status: draft
tags: [walking, browser, timing, prediction]
sources:
  - id: restart
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: The first steps after drain release
generated: { by: "OpenAI/Codex", at: "2026-12-14T10:52:10Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A timer can sample several new commands immediately after the final acknowledgement of a saturated input window. The predicted foot can lead the region while these commands travel, wait for admission or await service[^restart].

# Idea

Show the first movement immediately. Use elapsed time since that input to pace subsequent displayed steps independently of the sender. Keep the existing correction offset.

# Method

Start after a full drain on an observed open door. Store the applied sequence, predictor identity and immutable panel pose. After each numbered step check continuity and retain the four most recent horizontal movement deltas. Count full 60 Hz intervals since the first fresh forward step using integer sixtieths of a microsecond.

For a reserve of one to four steps and elapsed interval count `n`, the target count is the greater of `1 + n/2` and `1 + n - reserve`. Show the first step immediately. Add half a stride per interval until the reserve is accumulated, then add a full stride. The default reserve of one recovers the original one-and-a-half steps at the second draw and two at the third. Always include acknowledged commands and never withhold more than four steps. Subtract the unshown suffix from the ordinary display, using half of its oldest delta for a fractional suffix. Continue the clock when movement stops.

For the optional closed approach, start immediately before the first movement with a stable closed panel. Allow zero pending commands or a single neutral command. Use the numbered head as the starting sequence so acknowledgement of the neutral adds no movement credit. Changing the panel invalidates the view in either mode.

# Invariants

Only the returned point changes. No input, acknowledgement, collision state or correction offset changes. The view falls back to the ordinary display on a turn, an unsupported input, a new grant, a panel replacement, a clock reversal, a sequence gap or another drain.

# Cost

Four delta pairs and a fixed number of scalar fields per view. At most four subtractions per horizontal axis per draw.

# Failure modes

Each view assumes one straight movement under a stable panel. A delayed second step may produce a repeated point. Large batches or an early acknowledgement can force catch-up. A changed panel immediately removes the adjustment. Check displacement across that transition before any live use.

# Alternatives

Normal prediction keeps every new step visible. A clock starting with one step of credit preserves more of the lead. Holding full steps can introduce stationary draws. The half-step ramp slows initial movement and postpones the last visible step. The [drain view](walk-drain-view.md) handles the preceding interval while sampling is suspended.

# Oracle

The [frame replay](../oracles/walk-starts.md) compares a streaming view with an independent calculation over complete histories and checks final travel. The [transport matrix](../oracles/walk-transport.md) checks independent delivery. [Boundary tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-restart.mjs) cover timing, bursts, acknowledgements and invalidation.

The [recovery replay](../oracles/walk-resumption.md) also samples the view against raw prediction on a fixed host clock. A batch can advance the predictor faster than elapsed time. The reserve therefore bounds the delay in the pacing schedule while the four stored deltas bound the actual withheld movement. Measure the gap at key release separately from first-step latency.

# Reuse

Require an empty window at open restart or the neutral allowance on closed approach. Use one monotonic clock for draws and movement, a stable panel and the same controller. Call the sampler only for newly numbered commands. The [live trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-two-step-restart-reserve) uses `WalkRestartReserve` on the page with scheduled opening draws and motion quality enabled. Arm on the exact frozen head at the empty acknowledgement. Collect fresh commands before rejoining but keep the opening view in control until its joined draw. Apply the reserve to the ordinary display on following draws. Cancel it on a changed grant, predictor, panel, disabled motion option or invalid input. A neutral stop ends the reserve once the paced foot reaches the ordinary display. The camera can finish before the stop acknowledgement.

The [live closed approach](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-closed-approach-reserve) has a separate instance. Arm at the threshold from stable grounded idle with an empty window. The motion option and the same closed panel must remain active. While the key stays held, finish after four horizontal steps below 0.1 mm and a remaining gap below 0.1 mm. Pass the displayed position to the opening view so its next collision sweep starts from the actual previous camera foot.

[^restart]: [First movement after drain release](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#the-first-steps-after-drain-release).
