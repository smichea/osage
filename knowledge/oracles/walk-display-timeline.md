---
type: Attested Computation
title: Aligning walking frames to Chromium tasks and displays
description: Compare held walking error against regional substeps using recorded frame starts, draw ends and browser display events.
status: draft
tags: [oracle, walking, timing]
runtime: shell
parameters:
  - { name: OSAGE_DOOR_TIMELINE, type: string, required: true }
  - { name: OSAGE_DOOR_PROJECTION_TIMER, type: string, required: false }
  - { name: OSAGE_DOOR_PAGE_WORK, type: string, required: false }
  - { name: OSAGE_DOOR_DRAW_STRIDE, type: string, required: false }
  - { name: OSAGE_DOOR_DRAW_TRIGGER, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/door-network-observer.mjs
  receipt: [steps, acks, replays, walkFrames, walkDisplays, timeline, events, marks, skippedDraws]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
generated: { by: "OpenAI/Codex", at: "2026-12-22T06:36:55Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

On a direct path extension, record the cumulative number of
single-body updates before the path builder releases its replay
walker. Keep this count separate from reconciliation updates.

Record a posted path request and its callback in `noticeTasks`
with the notice receipt, acceptance clock, next frame index and
proposed range. Only a completed extension produces a `posted`
path span. Keep stale callbacks distinct from outstanding requests.

Record path extensions on pose receipt with handler `ack`,
the reconciliation ordinal, applied sequence, admission limit,
next frame index and resulting foot. Start the interval after
reconciliation so its cost remains separately measurable.

Run the [traced page pair](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#chromium-tasks-and-display-events). Keep tracing off for ordinary visits. The observer retains timing metadata for selected event names and a numbered user timing mark after each measured frame. Reject reported buffer loss.

At a skipped open preview the frame observer samples loaded player translations without advancing the scene. Retain the tick and its original page receipt only when the current translation matches the baseline. This sample has no presentation time. See [operator positions at preview callbacks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#operator-positions-at-preview-callbacks).

For the [restart backlog](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#pending-images-before-restart-presentation), compare earlier display feedback directly with submission on the Chromium clock. Bound the completion timestamp with the page alignment and post-render mark. Merge overlapping prior swaps before measuring phase intersections. Timing overlap does not establish a causal delay.

Verify every recorded display before advancing submissions. Keep the same page alignment across the chain and retain serial compositor service. Reject a negative residual wait. See [earlier submission across restart images](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#earlier-submission-across-restart-images).

The [gap audit](../algorithms/walk-frame-gaps.md) checks mark order, count, thread and page boundaries. Subtract the Chromium monotonic timestamp from the paired page epoch timestamp in microseconds. Require an offset range at most one millisecond wide. Use the median offset for duration estimates. Count browser display events in each half-open interval between draw starts, allowing the full measured range of offsets. Require a single display thread. Keep page tasks only from the mark thread and use the union of complete task spans and walking intervals.

Check input digests from the position and wire reports. Sample from courtyard key down to the earliest compatible cut. For each page time use every regional foot compatible with the measured host clock bracket. Compare the drawn foot at draw starts and the foot held every millisecond. Repeat the latter using completed draws. For a display proxy, select the last completed draw at the latest browser display event. Widen both event and completion selection by the offset spread, excluding completions after the sample. Compute lower and upper nearest-rank p95 separately.

Set `OSAGE_DOOR_TIMELINE=frames` for the [submission join](../algorithms/walk-presented.md). Allow 600 ms after recording for final presentation feedback. Keep linked display times separate from the latest-completed proxy. Compare with an optimistic control that selects the following draw only if its mark already exists at the display slot. The control leaves future submissions and display timings unchanged.

For the [spaced draw pair](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#spacing-draws-in-the-test-tab), use `OSAGE_DOOR_DRAW_STRIDE=2` with frame reporting. The page observer intercepts only the successor scheduled by the walking frame between display sampling and frame recording. One callback records its timestamp and schedules the real frame on the next opportunity. The normal input timer continues throughout. Restore the original scheduler after recording.

For the [triggered draw experiment](walk-draw-trigger.md) use `--trigger-pairs` with the observation pair first. Only this comparison allows promoted intermediate callbacks.

Use `--cadence` on individual visit directories or `--stride-pairs` on ordinary and spaced pair directories. Check matched inputs, reversed clock order, actual skip stamps and complete compositor feedback. Project the presented foot along the requested door normal relative to the last draw before the trusted key press. Report latency to one millimetre, ten centimetres and half a metre. Keep both the complete pre-cut and initial 400 ms held errors to expose any influence of stationary time at the panel.

After the cut, score 1500 host milliseconds from filter removal. Record the time to the first regional step at least 1 mm horizontally from the last foot at removal. Score another 1000 host milliseconds from that movement. Hold the host sample fixed and subtract the compatible page clock offsets before selecting displayed feet. Reject windows extending beyond recorded service. An idle zero-error interval cannot qualify moving recovery.

For the [reversed scheduling repeat](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#reversing-the-scheduling-order), pass four pair directories to `--stride-orders` in chronological order on one boot. Alternate clock order across pairs, with spaced draws first and last. Check non-overlap on the local monotonic clock. The report always lists the ordinary measurement before the spaced measurement within each comparison.

Use the first gateway endpoint after filter removal to bound the time of compatible walking writes, including earlier duplicates. Restrict server connection counters to snapshots fully inside the wait. The inner span between two equal cumulative UDP receive counts bounds the quiet interval from below. Neither an increase nor a matching endpoint identifies a particular delivered write.

For each moving sample also hold the most recently completed predictor callback and the last finished drawing separately. Order step and pose callbacks by contiguous ordinal within one predictor generation, taking the recorded position after each callback. Use the same host interval and page clock bounds for all three histories, adding presentation uncertainty only to the displayed history. Each p95 describes a separate distribution. Project client minus regional displacement onto the approach normal to bound milliseconds of lead and lag beyond ten centimetres.

Compare presented onset with regional progress from the foot at the trusted press. Require less than one millimetre of regional drift across the possible press times. Follow the first forward sequence during the press through FIFO admission and application. The pending count after prediction includes unacknowledged inputs and can exceed the number waiting at the region.

At key press separate applied but unacknowledged, queued and unadmitted inputs. Check every FIFO transition inside the clock interval. At accepted pose completion project both client positions against the same possible regional positions. Split the displacement into the reset to the authoritative foot and the replay from there. Use the [historical replay bound](../algorithms/walk-replay-floor.md) to check which misses remain even with perfect prefix selection.

Use `--open-panel MANIFEST WASM` with the [independent replay](walk-starts.md) on the same visits. Verify each input digest and callback ordinal. The timed and advanced controls hold the original foot outside projected frames. For the [bounded control](../algorithms/walk-catchup-view.md), independently check elapsed travel, target distances, consecutive draw indices and exact return. Its intermediate feet fall outside the scope of the discrete replay floor. Compare the timed path at the midpoint clock estimate with a version advanced by the pre-cut median mark-to-display interval. Use full clock bounds for presentation. Count misses before the first projected presentation, in gaps, during projection and after it. The [replacement deadline](../algorithms/walk-replay-floor.md) also tests the last possible start for perfect correction. Compare its draw start with observation of the opening, pose preparation, the matching datagram read and accepted callback.

For the fixed-delay sweep, place every display a constant number of sixtieths after its draw start. Keep draws, service and recorded positions fixed until the selected event allows perfect correction. Separate the observed opening, instantaneous knowledge of admission, both events together, and the earliest recorded read conveying admission of the first moving input. Match that datagram part separately from the one used by the first eligible draw. For any compatible draw constrain the page clock offset by its duration on screen before testing admission against the host clock.

For the [notification budget](../algorithms/walk-notification-budget.md), check the queue configuration at both ends of each visit. Sweep a constant clock alignment over the moving second. Measure visibility at earlier stages separately from hypothetical later updates on the original timeline. Compare the first excess miss to the first display able to use both opening and notification. The optional stationary-foot diagnostic uses measured restart time to isolate the effect of smoothing a correction received while draining.

Check every draw between opening observation and the first accepted open pose against the previous accepted callback, admission and foot. Compare the time beyond 10 cm before the first fresh presentation using the same cutoff in both runs. The opening control also reports misses before its own earlier presentation.

For [local predictions](../algorithms/walk-local-opening.md), reconstruct the number of steps from the observed opening timestamp. Check each path step and each bounded draw. Measure signed displacement from a stationary anchor and report the gap to the first received pose separately from the anchor and timed target used at the next draw. For the stationary lower bound, keep pre-opening samples fixed. Until fresh presentation, count an unavoidable miss only when every compatible display misses even with an ideal point inside the stationary 10 cm disc. At exactly 20 cm separation the two discs still touch.

For the [bounded notification comparison](../algorithms/walk-notification-budget.md), reconstruct the two target sequences from the actual FIFO extension and the opening clock. Verify coverage of every early draw and score only feasible receipt slots. Count misses before and from the first fresh presentation separately. Report the last eligible draw meeting the early allowance and the last meeting the whole moving p95 goal. Neither implies monotonic improvement for earlier delivery.

Verify each carried sequence against the latest accepted foot, applied number, admission and elapsed periods. Split late misses by the phase of each compatible visible draw. Count the exact rejoin as ordinary. Bound each phase separately because uncertain display timing can move a miss between phases. Report the first fresh advance and the largest backward step through rejoin independently.

For [projection limits](../algorithms/walk-projection-limits.md), compare every bounded draw with its exact target and the confirmed prefix choices. Check the bounded count against the existing phase split. Use later FIFO evidence only to classify short paths. The held-prefix floor counts unambiguous samples under a single discrete choice per display.

For [cumulative admission](../algorithms/walk-cumulative-admission.md), use a single offset interval for all arrivals. Verify the tail at each draw against the pose and every delivered extension. Rebuild the confirmed path before scoring the original projection limits. Require every compatible interval to pass when counting a successful visit and delay.

For [early reach](../algorithms/walk-early-reach.md), retain fixed misses before the first usable display, including the interval between observation and admission. Compare the projected progress needed at each visible sample with the confirmed path and the three travel allowances. Check the original early count and require the simulated corrections to respect their lower bounds.

Check the [admission clock](../algorithms/walk-admission-clock.md) targets against the original host-minus-page midpoint and the delivered tail. Keep each complete arrival schedule for scoring. Compare the identities of passing visits at each delay and count first fresh reversals separately from later ones.

For [local timing](../algorithms/walk-receipt-clock.md), rebuild the early target from the first surviving delivery, with and without the recorded base delay. Verify each absolute target and compare the stale replay with its fixed-delay control. Keep the same pause durations for all three clocks.

For the [repeat sweep](../algorithms/walk-admission-repeat.md), resolve each profile or whole-millisecond range to its list of score indices. Check the upper moving p95 for every index. Check the inclusive ranges in `passing_ms` and the names in `passing_profiles`. The `third_` profiles retain the second extension and omit the third. Inspect all ranges because a later draw can change the first correction.

For [reserved copies](../algorithms/walk-admission-reserve.md), resolve the score indices under each plan and profile. Compare maximum lag duration and maximum moving p95 separately against the original sends for the same visit, delay pattern and loss window. Include copies that could find no replacement in the totals.

For the service pause diagnostic, compare the unchanged displayed trajectory with the delayed regional path. Measure maximum forward displacement and milliseconds over 10 cm ahead only before fresh presentation. Include both possible displays where the boundary is uncertain. Check zero delay against the original whole-second lead count.

With `OSAGE_DOOR_PROJECTION_TIMER=1`, require page work, frame
capture, frame opening and a full drain. Collect `projectionTimers`
before releasing the page. The [timer](../algorithms/walk-projection-timer.md)
observes the display and send hooks. Its timeout adds page work but
cannot submit a draw. Check the [receipt](walk-notice-draws.md)
against the captured calls and frames.

On delivery the observer emits a numeric projection frame mark.
Require one enclosing timer and task on the walking thread.
The [Chromium fixture](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-door-observer-replacement.mjs)
with `--projection` exercises script injection, a real timeout and
trace collection with synthetic frame work.

# Limits

Task durations include time off CPU. Incomplete spans at trace edges are excluded. The offset spread measures observed clock disagreement. A browser display event has no walking frame identity and cannot prove which canvas pixels reached the screen. The proxy also assumes no further composition delay.

# Checks

The [observer controls](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-door-network-observer.mjs) cover loss and metadata filtering. The [alignment controls](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-restart.mjs) cover clock disagreement, duplicate marks, multiple display threads, nested tasks and interval splits. The [held error controls](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-door-held.py) cover repeated timestamps and ambiguous display and service boundaries.

With frame tracing enabled the observer retains only numeric callback IDs from request, cancellation and dispatch events. The [restart dispatch check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#callback-dispatch-and-closed-sweep-reuse) requires a unique request in the previous callback on the same thread for each long interval in a closed replay pair. Older traces still supply task coverage and acknowledgement durations.

When recording the motion buffer, the observer also stores draw
entry and the ends of camera, audio, conditions, tag and district
work in `walkDisplays[].renderer.setup`. These boundaries use the
same page clock as renderer start. From D-1168 the conditions
interval includes the motion decision and any canvas resize,
before projecting detail. Earlier builds included them in
`motion_to_render`, the interval after district preparation.
Compare total setup across that change. Disabled stages still
have boundaries.
The observer adds clock reads, so short spans include probe overhead.

For a private scheduled WebTransport opening, set
`OSAGE_DOOR_ANIMATION=far-20hz-offscreen` to enable the existing
distance and frustum experiment on the walking page alone. The
observer records the URL selection in `animationMode`. During a
timed draw, `renderer.rigs` counts player and passer instances
separately. Each instance contributes its actual change in mixer
evaluations. A zero delta marks a deferred pose. Earlier traces can contain two evaluations
at a transition. The current rig counts active pose evaluations
and excludes clock advances with no active action.

For timed draws, `renderer.poseMs` accumulates page-clock durations
of active mixer updates separately for players and passers. Skipped
poses contribute zero. Clock advances with no active action remain
in the surrounding district interval. A short evaluation can also
measure zero at browser clock precision. Use the independent counts
to distinguish those cases.

`renderer.clipSwitch` counts clip activations including the first
and accumulates their duration. This covers the previous action's
stop, the inactive clock advance if needed, and the next action's
activation and phase assignment. It ends before pose evaluation.

For each active mixer update, `renderer.poseSamples` records the
clip name, action time in seconds immediately after the update,
body variant and elapsed milliseconds. Player and passer rows are
separate. No actor identifier is needed. A deferred pose produces
no row. Preserve sample order within each role and draw.
