---
type: Attested Computation
title: Scoring walking notice corrections across draws
description: Compare held walking positions at draw start and render completion with correction travel and first useful frame deadlines.
status: draft
tags: [walking, browser, timing, prediction]
runtime: shell
parameters:
  - { name: report, type: string, required: true }
  - { name: matrix, type: string, required: true }
  - { name: manifest, type: string, required: true }
  - { name: wasm, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-opening-notice.mjs
  receipt: [trace, read, steps, distance, draws, poseAccepted]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-notice-draws.py
generated: { by: "OpenAI/Codex", at: "2026-12-16T10:31:58Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

For `walk-path=direct`, require the cumulative update count to
equal each extension endpoint. Check the original collision
replay at every position. Match the ordinary prefix arm using
`--compare-path` before comparing restart timing.

Run `--compare-path-restarts MANIFEST WASM ROOT ROOT [ROOT ROOT]`
to require live post-join observations in each arm. Supply roots
in chronological order with archived control sources and timestamped
CPU samples. Match shared modules, check the direct adapter and
retain the [host activity around restart](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#strict-comparison-of-opening-path-updates).
Report direct minus prefix in each pair regardless of order. Use
opposite interval endpoints when subtracting uncertain quantities.
Count linked restart images strictly before key release in
`displays_before_key_up`. For the lower count require the latest
possible display to precede key-up. Bound the earliest display by
draw completion for the upper count. Include a caught image even
when it has no reserve displacement. When the transition is linked,
`resumed_pipeline.before_key_up` counts returning and joined
images separately from marked draws. CPU ranges describe the
observed samples only.

Use `--path-slots TRIAL MANIFEST WASM [CONTROL]` with the original
local archive for a changed walker. The [first notice window](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-extension-after-the-private-notice)
retains prior path work and excludes occupied page intervals
even if a pose subsequently admitted the target. For posted
construction, recompute the four-input limit from the acceptance
clock. Match each completed task with its path span before the
first consuming draw and verify every foot by collision replay.

For `walk-path=ack`, match each extension to a distinct accepted
pose between frames, require one admitted step under the frozen
head and verify the foot against the independent collision path.
Read observed step counts and durations in `opening.pose` from
`--path-slots`. The `pose_path` replay under projection preparation
estimates coverage on archived visits without charging the extra
work to the pose handler. Pin the optional sweep module whenever
it was served.

Read `projection_capacity.preparation` as a bound across adjacent
projected draws. Separate prior admission, exact pose-based
prediction and observed page room. The intersection counts
opportunities. The independent replay supplies ample idle time
and cannot measure callback delivery.

Use the [recorded draw commands](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#holding-notice-corrections-across-recorded-draws) with the [recovery report](walk-resumption.md). Rebuild the [notice](../algorithms/walk-opening-notice.md) on the original connection and validate the anchor and pending suffix. At each recorded draw select the latest accepted pose by ordinal. Project at the midpoint offset using only available evidence. Compare immediate placement with the [catch-up view](../algorithms/walk-catchup-view.md) at two travel budgets. Track rejoining after key release separately from the scoring window.

Use `--operator TRIAL` to compare [operator positions at preview callbacks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#operator-positions-at-preview-callbacks) against the last submitted foot. Separate a new tick from a change of position. Missing snapshots remain unknown. The receipt belongs to the sampled tick and intermediate updates may have been superseded.

For [operator error during restart](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#operator-error-during-restart), inspect `operator.restart_800ms.images`. Compare the same submitted position at receipt, entry, completion and display, retaining repeated ticks and clock bounds. Check the linked Chromium stage totals when available. The fresh-position controls score regional endpoints against the recorded display schedule and allow every endpoint pairing. They do not predict a new schedule.

The [bounded motion replay](../algorithms/walk-operator-motion.md) adds `motion` to each operator window. Compare all four candidates on the same linked image. Count newly missed targets separately from changes in mean distance and retain the stop after backward key release.

For [earlier presentation](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#remote-motion-and-earlier-presentation), compare each motion row with its `swap` and `completion` results. Require complete swap timing across the window. Inspect `swap_excluded` when unavailable. The restart-only `source_ages` list stops at the limit of regional history. Compare equal sets of image indices before pooling results.

Run `--operator-age TRIAL` for [publication and repeated draws](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#operator-publication-and-repeated-draws). Require a unique transform datagram and match the last regional foot through its tick. Separate distinct sources from submitted images. Use offer and pop only with matching gateway evidence. Negative intermediate read gaps indicate reordering. A missing read cannot prove that the server skipped publication.

Use `--operator-packets TRIAL` to match [construction and pending reads](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#operator-packet-construction-and-pending-reads) separately for submitted sources and intermediate reads. Keep preparation during the cut separate from preparation after restoration. The target request can start late while an earlier request is outstanding. See the [packetization bounds](datagram-packetization.md).

Run `--operator-replacements TRIAL` for the [delayed operator comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#replacing-delayed-operator-transforms). Check every accompanying transform and match local pose callbacks at the same read. Recompute baseline errors before substituting the last regional foot through the highest definite newer tick. Preserve repeated images, the original clock bounds and the recorded displays. A newer tick alone cannot establish motion or justify dropping a packet.

Match each trace to its actor and regional log. Sample every sixtieth of a second until the earliest possible key release. Compare the regional position with every potentially held draw under the clock bounds. Test start and render completion separately. For the optimistic floor keep only misses before the first informed draw, excluding the new position even on a tie. The floor assumes perfect subsequent movement. Render completion does not attest physical presentation.

For the [triggered draw comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#drawing-on-notice-receipt), insert one draw at the read and serialize subsequent rendering tasks. Independently verify the start and completion times. Compare zero, four milliseconds and the preceding render cost. For immediate targets sweep the same fixed positions across a quarter-millisecond grid. Report every shifted frame and separate the change in target lead from the redistribution of travel allowance.

With `--draws --browser`, use the optional `timing` receipt to [retime fixed paths](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#browser-tasks-and-presentation-opportunities) around recorded page work. Compare ordinary frame feedback separately from optimistic display opportunities. Keep one alignment shift across the visit and only the latest finished draw at each opportunity. A Node decode sample estimates overhead for the synthetic envelope.

Pass the original construction report after the browser replay to [audit earlier reads](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#earlier-datagram-reads). Recompute the queue and require its head to fit. Retain all matching offer numbers for each earlier read. Bound the additional display opportunities even for ambiguous delivery, with ties at either endpoint. Never use retrospective read order to choose a sender policy.

Use `--draws --browser --preview` for the [opening preview comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#preview-after-authoritative-opening). Replay the frozen commands with the closed panel before opening it. Audit preview draws against the observed revision and the stationary recorded foot. Compare ordinary linked displays with and without receipt, then sweep admitted lead on the triggered path. Compare each variant against the same presentation model.

Use `--writer` with the preview flags and pass the original construction report to the scorer. Recompute the queue selection and applied sequence before receipt for the [writer comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-fitting-writer-offer-and-visible-corrections). Keep the same admitted lead for missing and rejected notices. Bound the largest visible jump between consecutive surviving draws whose second display falls in the recovery window.

Supply the score trial root as a fourth input to compare [independent delivery](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#independent-delivery-and-the-first-excess-miss) with the last display opportunity before the first excess miss. Bound expiry by the first completed callback advancing the anchor. A null deadline means the fallback itself meets that bound. The two score trials provide a sensitivity comparison across workloads, without measuring independent walking delivery.

Use the [live private opening replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-private-openings-in-spatial-paris) with the observed listener time and a verified regional prefix. Compare the triggered projection to the unchanged fallback on the same recorded inputs and display opportunities.

Use `--observed` for the [live camera comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-camera-corrections). Join recorded camera feet to the same trace's animation marks. Require a presentation timestamp for each animation spanning the recovery window. An inline draw outside animation rendering can lack that link. Retain its cost and travel, exclude it from the linked score and report whether it was linked. Compare ordinary and corrected feet at identical linked times and report completions separately. Sum travel through the inline draw to the following animation to check the shared four-step budget.

For [scheduled correction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#correction-on-the-next-animation), require the receipt timestamp on exactly the first animation after the listener and require its presentation link. Split the delay at entry and render completion of the first linked frame. Check four steps across the scheduled correction alone or across the inline draw and the next animation. Score the pre-cut approach separately. For the post-presentation subset keep the original recovery grid and discard times at which an earlier frame could still be held.

When the first accepted advancing pose completes before the private listener, require the same actor, session, frozen sequence, epoch and revision, a draining window and no notice-triggered camera sample. Use the completed pose time and its callback ordinal to locate the first scheduled fallback. Report the signed notice lead. For the optimistic error floor, keep every earlier linked position fixed. From the last such foot, allow 10 cm per subsequent linked presentation toward each sampled regional position. Choose the most favourable position at each clock tie. Even mutually incompatible directions are allowed. A failed bound rules out the tested timing and travel combination. A passing bound gives no guarantee.

For the presentation delay sweep, retain linked frames only. Cap each timestamp at the earlier of recorded presentation and render completion plus the chosen delay. Keep the alignment uncertainty and the same regional samples. Report p95 and misses for zero through six 60 Hz intervals. Do not equate this with the draw-end series, which includes the unlinked inline draw.

Use `--compare-cameras` with at least one inline and one scheduled receipt. Check that the visits have distinct traces and match the region binary, manifest, S5 profile, launcher, network helper, sender query and served movement scripts. Match client and correction script hashes to the served log separately, since those scripts may differ between experiments. Report Chromium write warnings alongside the measurements. The comparison does not control machine load, receipt order or input timing.

The [first usable draw sweep](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-usable-draw-and-subsequent-cadence) uses the frozen regional path. At each candidate callback restrict host offsets by admission and require an observed opening. Start from the last displayed radius relative to the closed anchor. Advance by up to 10 cm per presentation, clipping to the farthest position in the delivered prefix through drain release. Only the first prefix moves earlier. Subsequent extensions retain their accepted callback times. The excess of regional distance over reachable radius bounds horizontal error below. Retain the most favourable display at ties. Compare recorded cadence with evenly spaced callbacks and presentations after the same first update. Report the first possible and first certain callback indices for hypothetical delivery delays. Keep the observed schedule distinct from the delay cap sweep.

For the [extra presentation comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#extra-presentation-at-receipt), use the verified inline cost. Serialize with surrounding frames and propagate delays across busy intervals. Require existing presentations to remain possible. Distinguish an unused display between consecutive linked frames, a hypothetical new event before buffer replacement and a separate submission that can outlive replacement. The earliest extra display must follow the preceding linked one. Charge both draws to a single four-step allowance, including when the queue drains between them. Endpoint sensitivities do not establish an independent browser presentation.

For the [closed-camera trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#holding-the-closed-camera), record omitted callbacks independently of camera samples. Check each callback against its two surrounding draws, the closed panel revision, the matching predictor ordinal and the frozen input window. At the observed opening and first accepted evidence, count completed linked frames whose presentations may still be pending under the measured alignment spread. Split time to the first linked animation into callback wait, work and presentation.

With preview pacing, require a preceding projected draw on the new revision at index zero through four, without a notice stamp. Reject a held callback after the first usable evidence. Report the count of open-panel holds separately from the total.

Use the [pose preparation replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#projecting-from-pose-preparation) on a scheduled return after a completed four-step preview. Rebuild the frozen path from the verified manifest and movement module. Match accepted poses by callback ordinal. Reproduce the recorded targets and collision feet through rejoining before comparing alternative clocks. Keep recorded ordinary positions outside the replay. The instant extension control uses regional FIFO changes only once certainly known under the clock bounds. It preserves pose receipt and the first private prefix.

The [extension delay sweep](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-preparation-clock-and-subsequent-admissions) adds only cumulative regional extensions of the same frozen queue. Never regress an already delivered pose tail. Compute whole-millisecond breakpoints at the earliest possible host time of each draw relative to each extension. Include the tied draw on the faster side. Keep the preparation clock, lead and first notice fixed. Replay through rejoining and compare the zero-delay case with the instantaneous control.

## First open frame

The [panel deadline](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-open-frame-relative-to-movement) is relative to the first applied restart command. Join the reliable stream change by door, epoch, revision and connection. Preserve the final chunk read, predictor observation, first open draw and presentation separately. The optional regional publication mark dates the discrete component update. Older captures have only the durable decision. Verify the region log and client hashes. Compute the first display deadline by sorting the per-sample latest starts for a camera with bounded travel. Give away pre-motion errors and allow perfect direction. The result can rule out a schedule but cannot certify it. If an advancing pose arrives first, replay from its next draw without applying a stale private receipt.

## Motion quality

The [motion comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#motion-quality-on-the-walking-page) arms both walkers with the same WebGL2 buffer observer. Change the existing checkbox in one visit. Verify actual drawing dimensions throughout and keep callback work and linked presentation time separate. Summarize draws by callback time, then score held positions on the regional grid. Approach errors use the signed projection onto the return heading to distinguish a camera ahead of the region from one behind. An ambiguous display may contribute to both upper counts. The delay sweep changes presentation timestamps only.

For the [idle draw check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#spacing-idle-draws-before-the-closed-approach), match each skipped callback to its previous idle refresh and an independent input ordinal. Confirm the empty pending window, closed panel, view angles and foot. Count held presentation intervals once per pair of draws, including multiple skipped callbacks. Report the first callback and first visible movement separately.

For a three-way comparison require identical page scripts, a captured setting for every visit and one visit each with spacing disabled, 50 ms and 100 ms. Check the interval against every audited callback. Historical captures without the setting used 100 ms when enabled. For adjacent renders during the closed stop, count changes of at least 1 mm in the same actor's horizontal position. Separate remote players and passers. Use the timed transform receipt and the Chromium presentation of the new feet. Preserve empty groups. A submitted mesh can still be occluded.

In the first 800 ms of restart, split each presentation interval above 33.3 ms into the wait from the preceding completion to callback entry, the new frame's work and the signed change in completion-to-display time. Where both Chromium pipelines are available, verify the sum of the signed changes at all six stages. A large absolute swap time shared by both frames contributes little to their spacing.

## Held opening preview

For the [reversed replay pair](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#preview-holds-relative-to-regional-restart), keep scripts, server, movement controls, network profile and resolution fixed. Require chronological non-overlap and reverse the two settings. Retain first-step timing and the earlier frames awaiting display. Compare skipped callbacks to the first applied restart step using the page clock bounds. Widen these bounds by Chromium alignment uncertainty only when comparing presentations. Count each held image once, including all its skipped callbacks. On the 60 Hz restart grid, a display boundary tie can show either image. Separately locate the first actual regional step beyond 10 cm of that preview. Report the time left at receipt and how late or early the next presentation was. No crossing yields no deadline.

For visible cadence count the full gap between presentations whenever it overlaps the 800 ms restart window for positive time. Keep a frame already on screen at restart and a frame still on screen at the end. Require linked consecutive draws covering both boundaries. Enumerate common clock offsets at each alignment boundary and between adjacent boundaries. Report every distinct frame range and retain the original callback-based summary for comparison.

For the [frozen refresh comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#frozen-refresh-intervals) keep closed sweep reuse enabled in both visits. Verify each captured hold against the page interval and measure receipt-to-display delay separately. Use the same operator setup in both visits. When the second player walks to the door, require a distinct actor, a consistent session and two trusted key gestures. Check submitted feet on return against regional positions of that player. Report consecutive changes at the stop, in the restart window and during the retreat separately. A mesh submission cannot prove pixel visibility.

For a moving operator, bracket the observation of the last closure with two linked displays. Report the first horizontal jump separately. When the client marks a closed return, require consecutive linked presentations from that observation to an exact join, with no projected index and at most four walking steps per draw. The `--closing-replay` option in `check-walk-starts.mjs` starts with the preceding returning foot, applies the recorded panel transition and sweeps toward successive ordinary feet. Unmarked historical samples give a counterfactual path. Marked samples must agree with the live camera within 0.1 mm. A late join alone cannot validate a restart reserve.

The moving-operator report also computes [restart eligibility](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#restart-eligibility-before-closure) from numbered inputs and acknowledgements. Use the display ordinal to count pending movement separately from the final neutral step. Bound first sampling by step completion and the next event or draw. With the latest possible sample and earliest draw, apply the two-step reserve clock and the acknowledgement floor. Sum the lengths of the most recent deferrable displacements, including the fractional last one, to bound the shift in any direction. Subtract this bound from the observed residual to obtain a minimum distance to the shifted target at that instant. This diagnostic uses page draws. It cannot certify presentation or replace the live restart check.

Use the [return travel replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#camera-travel-at-the-empty-window) to distinguish the camera gap when pending input reaches zero from later target motion. Recover the offset by ordinal, including resets above one metre, and verify ordinary draws and independent collision sweeps. Count the signed change in distance to each new target before subtracting the sweep's recovery. The optional time slots in the report revisit only the last recorded projected target. Keep the empty-window reference fixed when comparing schedules. Even slots with estimated work allowance need separate evidence of presentation.

For [open-panel travel limits](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#open-panel-travel-limits), repeat the collision sweeps with four through sixteen steps and verify the four-step join against the recording. Keep the closed-panel cap at four. Compute reserve offsets only after joining and before closure. Enumerate possible tick counts and sum the fractional pending movement vectors before taking their length. An empty opportunity window differs from a measured zero bound.

Score [travel limits at recorded presentation times](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#travel-limits-at-recorded-presentation-times) on the original recovery grid and a common extension past release. Verify the observed score first. Use the independent swept foot through the join, then the ordinary foot. Apply each possible pending displacement vector only in the open interval after the join. Keep the envelope of independent tick choices separate from the camera-only score. Include the handoff when measuring peak displacement.

Compare [camera joins and visible movement](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#camera-joins-and-visible-restart-movement) in `limits`, `projectionOnly` and `returnOnly`. Check the four-step controls agree. Inspect `reserve_window` for nonzero displacement and compare the presentation interval with key release. Distinguish an open callback from visible movement. Keep the independent live marker check.

Inspect [pending images before restart presentation](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#pending-images-before-restart-presentation) in `restart_pipeline`. Count a candidate draw once across the travel limits. Keep prior displays fixed for the ordered lower bound. Add measured swap duration separately only for serial swaps. Retain the sign of each time relative to key release.

Use `restart_chain` to compare recorded and advanced submissions without dropping images. Match each index to a definite reserve in the tested travel branch and require the upper display bound to precede release. See [earlier submission across restart images](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#earlier-submission-across-restart-images).

Locate [early misses](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#misses-before-the-first-projected-presentation) from the panel observation through the first projected presentation. Keep the private notice separate because a preview can precede it. Use page clock bounds for callback and draw events and include trace alignment uncertainty for compositor stages. Count ambiguous samples once in cumulative totals. The resize and renderer intervals are contained in the draw. For [earlier presentations](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#earlier-presentations-at-the-first-projection), count pending displays at the mark and submission on the same Chromium clock. Retain the signed difference to the previous presentation and count misses through that boundary independently.

For [scene changes in pending draws](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#scene-changes-in-pending-draws), compare each pending draw and the last two earlier draws with their immediate predecessors. Verify the closed revision and regional operator positions. Keep translation, acknowledgement, tick, camera, door corners and submitted rig changes separate. Compare skinning matrices only on consecutive draws of the same skeleton. Treat missing orientation or rig evidence as incomplete. A stationary foot can accompany a changing idle animation.

For [walker antialiasing](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#walker-webgl-antialiasing), compare the WebGL2 attributes and sample count on the default draw framebuffer at both ends of the route. Verify actual multisampling and reject context loss. Keep the operator context, motion settings, redraw policy and opening path mode fixed. Report live reserve acceptance separately from the timing comparison. Average the absolute durations of the Chromium stages over the trailing draws of each possible visible window. Require every trailing link and check the sum against mean completion-to-display time. Concurrent pipelines overlap, so the resulting latency cannot be added to the visible intervals.

When varying [operator antialiasing](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#moving-operator-webgl-antialiasing), require endpoint evidence for both browsers. Keep the walker at zero samples and the operator at full resolution. Compare operator render completions inside the common restart interval separately from walker presentation gaps. A lone operator draw supplies no interval. Compare the same 48 regional samples with the same linked feet held from local draw completion. Retain page clock uncertainty in both scores and apply Chromium trace alignment uncertainty only to recorded presentation times.

For [walker motion resolution](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#walker-motion-resolution), use `--compare-scale` with opposing ratios and an optional reversed repeat. An absent marker selects 0.65 and `50` selects 0.50. Check the actual drawing buffer against each floored dimension, validate the renderer resize and require reduced draws throughout the linked restart window. Hold the walker at zero samples and the operator at four. Keep the ratio fixed in other operator comparisons.

Read `travel_bound` for the [necessary peak travel](../algorithms/walk-restart-travel-bound.md) between linked frames. Compare `completed` and `displayed` independently. An impossible schedule has no finite peak and emits a null minimum. A finite result gives a lower bound only. Each schedule also reports `anchored` with the last position strictly before restart fixed separately for each offset.

Use `caps.recorded` and `caps.rows` for the [stationary prefix comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#restart-presentation-deadlines). Check `comparable` first. Count misses before the first changed foot separately from all misses on the 48-sample grid. The `frozen_deadlines` entries use linked frame indices. A negative margin means that completion or display was too late even if all later positions could be perfect. The bound fixes the stationary prefix through the last repeated foot. Earlier `travel_bound` results only pin the initial foot.

For [first visible movement stages](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-visible-movement-stages), use `first_motion` to map linked positions back to zero-based trace indices. Check the first changed foot and the first projected foot separately. The opening path duration belongs to callback preparation. The renderer call and setup belong to the subsequent draw. Thread-time bounds on setup include any resize. Never add nested stages twice. Keep signed callback entry and panel observation times. Use the smaller of the preceding display gap and the swap interval to bound how early this single frame could appear. The previous presentation is a limiting time when order binds.

For the [full restart at swap start](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#full-restart-at-swap-start), read `swap.comparable` before using its scores. Reject missing swap times, reordered frames, changes to the starting position or a schedule with no causal clock alignment. Compare all 48 samples to `caps.recorded` and the zero-delay control. Preserve the same stationary prefix in the necessary travel calculation.

Inspect [first incompatible samples](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-incompatible-restart-samples) in `swap.conflicts`. The `anchored` case fixes the stationary prefix, `free` releases its position and `cadence` also restores all transition opportunities. A null failure means the pair test cannot rule out the schedule. A null `shift_lower_m` means that shifting the starting foot alone cannot resolve the conflict. Proof edges name regional samples (−1 denotes the anchor) and source draw indices. When the first change is the first projected draw, `shared_preview` grants the full first allowance as soon as the panel could be observed. Retain the joint cap on that preview and the following draw.

Compare [separate preview opportunities](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#separate-preview-before-the-first-projection) using `preview_window` for the callback and presentation constraints and `preview_sweep` for the collision replay. Compare second travel to the third largest radial deficit after granting the shared preview. Read `panel.preview_extension` for the first verified evidence beyond four steps and the first projection targeting a later step. Measure its completion, swap and display against the third sample outside the four-step radius plus 10 cm.

Check [the extension at receipt](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-extension-at-evidence-receipt) by joining `extension_sweep` with `panel.preview_extension.window`. Keep the prior submission and display as separate lower bounds. Negative callback slack rules out insertion at that cost. Negative replacement margin means the candidate finishes after the preceding submission. A positive submission margin alone cannot establish a timely presentation.

For [open preview pacing](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#nearly-stationary-open-preview), use `--compare-preview` to oppose 33 and 150 ms with the same closed interval. Check every held foot against the collision path and reject an intervening accepted pose. Count actual skips independently of the setting. Measure operator displacement and end error over each full presentation interval, retaining missing observations when the actor was absent.

Run `--preview-pacing TRIAL MANIFEST WASM` for the [four preview settings](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#preview-interval-and-distance-replay). Exclude missing presentations, keep the measured times of surviving draws, and compare the first extension and operator error at replacement. The replay assumes a stable grant and uses camera rotation as a proxy for view input.

Compare [incremental opening paths](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#incremental-opening-path) against full replay on the same scripts. Check the original frozen head, contiguous step ranges, every computed three-dimensional foot and target availability. Separate notice construction from draw preparation. Time each extension before copying its evidence. Preserve the independent presentation and live restart checks.

The [slot check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#main-thread-and-presentation-checks-for-additional-draws) uses the 33.334 ms schedule with measured callback cost. Require both neighbouring Chromium pipelines. Report occupied proposals, ordering constraints and gaps with room for a delayed draw separately. Retain the original observed restart criteria.

For the [moving operator resolution comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#moving-operator-resolution), use opposite operator settings with the same walker, profile, scripts, renderer dimensions and frozen interval. Check operator WebGL dimensions on actual renders between trusted key events and verify full resolution after release. Count the walker's linked displays separately. A matched diagnostic pair does not establish a successful live restart.

For the [reversed operator pair](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#reversed-operator-resolution-pair), retain every tied maximum in each possible visible window. The window names the leading draws and the interval records name the following draws. Split the gap into callback wait, preparation, draw and signed change in completion-to-display time. Keep both absolute delays as well. Compare the end of the gap with the first observed reduced operator render after the retreat key press, allowing for Chromium clock alignment. The renderer hook timestamps completion of the call and cannot establish the start of competing work.

For the [fixed operator buffer](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#fixed-operator-drawing-buffer), pair a constant 0.65 renderer ratio with a constant 1 at the same CSS canvas and viewport size. Verify the setup before the route and the actual buffer throughout the recorded gestures. Require coverage from before the forward key to the end of the restart window, including a render within both clock bounds. Reject mixed fixed and adaptive pairs. Keep the operator render measurement distinct from the walker's linked presentation.

For each possible visible restart window, measure the elapsed and thread durations of the complete Chromium animation callback enclosing the trailing walking mark of each interval. Compute their difference per callback. Report only coverage counts if any thread duration is missing. A long elapsed interval can include descheduling or blocking. The trace alone cannot assign that difference to the GPU.

For the [reversed fixed pair](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#reversed-fixed-pair), bound the portion of a draw outside main-thread execution. Use the minimum intersection of the measured draw with its enclosing callback at the two clock alignment extremes. Spending the full callback CPU time in that intersection gives a lower bound on time outside thread execution. Spending the callback's full elapsed-minus-thread difference there and adding the uncovered part gives an upper bound. Keep totals per possible window and report the draw with the greatest lower bound. Only aggregate when all trailing callbacks have thread timings.

For [walker renderer timing](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#walker-renderer-timing), check that each timed WebGL renderer call falls within its draw and follows any pixel ratio change. Verify the resulting drawing buffer and the preceding ratio independently. Split resized and unchanged draws for the full capture and each visible restart window. Bound time outside thread execution within the renderer call using the enclosing callback. The renderer interval is already included in the draw.

The [key hold experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#holding-motion-resolution-during-a-walk) delays full-size restoration while walk input remains active. Require continuous reduced draws after the first reduced sample in each trusted pressure gesture. Verify full resolution after the final stop. Match the operator at default resolution across both arms and compare renderer timing and strict restart evidence independently. For each completed cycle, measure `after_resize_ms` from the end of the reduction call to the start of restoration.

Compare the [post-resize delay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#idle-delay-after-the-resize) against key hold alone. The ready option requires at least one complete cycle and at least 500 ms after every completed reduction paired with a restoration. Sum visible gaps across the window with the signed change in lag. Report the task union between animation callbacks only with complete dispatch coverage.

Use the [recorded presentation control](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#recorded-four-step-presentation-control)
to compare swap duration from first projection through last open draw
with the number of post-join reserve images visible before key release.
Report missing swap indices and suppress incomplete percentiles.
`--recorded-control` follows observed phases. Verify the four-step
setting independently against a matching `--travel-limits` replay.
A phase trace alone cannot verify the collision path.

For the [moving-operator control](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#current-four-step-control-under-load),
archive the served JavaScript modules and replay tools with
`--archive-control TRIAL DESTINATION` before they change. Verify the
network report against the position receipt and the served modules
against the recorded hashes. Supply that trusted local archive after
the Wasm path to `--travel-limits` and compare the complete output with
the current-source run. Record host activity separately.

For [matched four-step controls](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#matched-four-step-controls),
run `--compare-controls MANIFEST WASM EARLIER_ROOT LATER_ROOT` on trusted
archives. Compare swap quantiles and visible reserves alongside the same
48 restart samples in each visit. Host activity before and after each
visit cannot establish the load during it.

The [presentation delay comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#presentation-delay-at-restart)
pairs each displayed error with the error at the same regional sample
if each linked draw appeared at completion. Keep threshold ties and
uncertain samples separate. Check the anchored travel bound before
attributing residual misses to pacing. An optional timestamped vmstat
capture gives system-wide CPU idle around restart.

For the [earlier first projection](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#earlier-first-projection-at-four-steps),
check `projection_start` in the paired report. Replay the archived
four-step preview, then advance only its completion to isolate callback,
path and remaining work. Keep the second completion fixed. Attribute
later misses to the full range of linked draws allowed by clock bounds.

Run `--admission-travel TRIAL MANIFEST WASM` for the
[ordinary admission sweep](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#ordinary-admission-at-four-steps).
Check candidate targets against ordinary admission, compare the same 48
regional samples at completion and display, and verify the linked join.
For eligible earlier projections report the largest whole-ms delay after
observation with at most two misses under each error bound.

The [first draw budget](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-four-collision-steps-and-remaining-draw-work)
in `--compare-path` partitions observation to completion, separating
notice work from the callback wait and reporting deferred steps separately.
Use the 13 ms reference only in the context of the UFiBxs replay.

Use `--path-slots TRIAL MANIFEST WASM` to [bound deferred work](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#deferred-path-work-between-callbacks)
after ordinary admission. Preserve a common offset across Chromium tasks,
exclude known page activity and test the order of two chunks. Uncovered
time does not establish available CPU.

For the [idle path comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#idle-construction-of-admitted-path-steps),
compare `idle` against `prefix` using the same served modules. Count
requests, short budgets, stale requests and executed idle extensions
separately. Bind each extension to an accepted acknowledgement, the
inter-frame interval and the frozen command path. A request still
pending at the end of recording proves no completed work.

For a [pending idle request](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#pending-idle-request-and-ordered-presentation),
`--path-slots` measures each synchronous extension after admission and
compares moving fitting work with removing all pending work. Check the
ordered schedules separately. Hold pre-restart presentations fixed and
score both queued and newly completed draws at each pipeline stage.

For [submission evidence](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#submission-and-prior-compositor-work),
check both submission and display order. Report callback boundaries and
task overlap separately from earlier swaps. Replay from the previous
empty queue and bound the common swap cap in integer microseconds for
the affected sample, treating a deadline tie as uncertain.

For the [serial compositor replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#serial-compositor-replay-across-restart),
partition swap caps at changes of visible draw across all 48 samples.
Test both sides of clock ties. Separate the hypothetical first extension
covered by a private receipt from ordinary idle admission. Only advance
the mark if the entire batch fits one conservative gap.

For [submission after the animation callback](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#submission-after-the-animation-callback),
bind each mark to a unique animation callback on the page thread.
Compare callback-end and recorded submission delays, then advance only
the successors of misses at zero swap. Preserve submission order and
report these retrospective targets alongside the cap intervals.

For [successor arrivals](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#arrival-of-the-next-draw-after-a-zero-swap-miss),
use the serial grid at zero swap. Include each possible held draw
at a clock tie. Group its successor by index and match the actual
page callbacks. Report the task union, reconciliation work, frame
stages and deadline intervals. Charge compositor receipt and drawing
even for hypothetical submission at frame entry. Replay each removed
stage separately with later callbacks fixed. The off-CPU case uses
the lower bound derived from the enclosing callback's thread clock.

For [compositor costs](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#receipt-and-compositor-drawing-after-restart),
retain the preceding serial display and refresh floor for each
successor. Report the recorded wait separately. Recompute blocking
after receipt and charge only the extra spacing beyond drawing.
Compare local deadline intervals with the earlier schedule fixed,
then remove receipt, drawing or both across the selected successors
and propagate each change through the full swap cap sweep.

For captures with renderer setup boundaries, partition draw start
through renderer entry into adjacent intervals. Reject partial or
reversed boundaries. Older captures report only total setup time.

Read `savings.restart_setup` for all draws from the last display
strictly before restart through the first callback finishing at or
after 800 ms across clock alignments. Include both boundary frames.
Report each stage's median, nearest-rank p95, maximum, peak draw and
sum. Compute overall quantiles from per-draw sums. Require complete
coverage once any draw in this range carries setup boundaries.
This comparison does not require the serial compositor replay.

For captures with `animationMode`, inspect `restart_setup.rig_work`.
Counts sum actor appearances across draws, including repeated
actors. Only passers in the selected experiment can be eligible
for a deferred pose. The mixer can still evaluate an eligible
actor at its deadline or on a clip or speed transition.

For `poseMode=shared`, check `pose_sha256` against the served
`passer-pose.js` digest. Count actual shared evaluations and
report remaining passer evaluations as `mixer_passers`. Reject
shared work on players, outside the selected mode or above the
passer evaluation count. The query alone cannot establish usage.

Check `district_sha256` against the script actually served to both
clients. The reporter verifies the asset log against the network
receipt. Older rigs can evaluate two poses on a transition. With
the combined speed update and inactive clock advance, evaluations
should equal actor appearances minus deferred poses for each role.

For [district intervals](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#draw-spacing-and-the-50-ms-passer-deadline),
bound the time between clock reads with the tag and district
completion stamps. Keep uncertain and unpaired intervals separate.
An interval definitely longer than 50 ms cannot defer a passer.

When a restart contains pose durations, require coverage across
all bracketed draws and exactly one evaluation per non-deferred
appearance. In each interval group, `cost_ms` reports player and
passer pose time, their sum, the remaining district time and the
whole district interval. Bound the sum by the district span with
0.001 ms tolerance for conversion to epoch timestamps. Compute
quantiles from per-draw differences before aggregating. These are
wall times including possible interruptions.

When the observer times clip changes, `switch` is part of `other`.
The non-overlapping components are `active`, `switch` and
`residual`. The number of clip activations cannot exceed the number
of poses evaluated. A switch may take zero visible clock ticks.

For `restart_setup.clips` and each interval group's `clips`, check
that sample counts and time sums match the role counters. Group
passer updates within one draw by clip and exact action time,
without rounding. `any_body` counts repeats after the first such
update. `same_body` also requires the same body variant.
`repeated_ms` sums measured costs after the first update with all
three keys equal. It excludes players and is a retrospective cost,
not an attainable saving. Reset both sets at every draw.

If an advance in the successor replay shifts the final display
inside the 48-sample window, include the next recorded image with
no additional cut. Validate its serial pipeline and report its
index as `coverage_draw`. Require full coverage at both clock
extremes. Do not extend the pose statistics or the measured window.

The separate `all_draw_poses` section covers every recorded draw,
including those outside the restart brackets. The
[exact pose comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#exact-pose-matches-in-one-draw)
does not make a late join eligible for the strict restart check.

For `--compare-poses`, supply the manifest, collision Wasm and
chronological visit roots containing `trial/` and the before and
after vmstat samples. Record `vmstat -t 1` in `host-during.txt` to
cover the restart. Missing monitoring stays explicit. Compare
all served asset hashes except the optional joint player and
check its hash across shared runs. Require alternating modes,
strict restarts, identical display scores in both reconstructions
and complete playback coverage across all draws and the restart
window. Inspect the clip mix and host load alongside microseconds
per pose. Neither the per-pose cost nor total district time alone
establishes a presentation gain.

In `savings.free_passer_poses`, compare two serial compositor
replays with immediate submission and zero swap time. In the
second, advance each mark after the anchor by the measured active
passer pose time, rounded to microseconds and capped one microsecond
after the previous recorded mark. Keep player updates, clip changes,
other draw work, recorded feet and input timing fixed. Retain the
same receipt and compositor drawing costs. Include an unchanged
successor if the closing bracket moves into the sample window.
This sensitivity test cannot predict a changed callback cadence.

For each distinct successor of a zero-swap miss, inspect
`dispatch.input_window`. Match the previous and current draw
ordinals to predictor events. Include ignored acknowledgements
to preserve the observed order. The latest completion is a
conservative condition for repeating that input history. An
earlier projection may use a shorter history or a different clock.
Use the latest plausible completion under the measured clock
spread and clip to the gap between the two Chromium callbacks.
Subtract the union of main-thread RunTask spans, including partial
tasks at both ends. Uncovered time does not establish CPU availability.

In `post_input_path`, move only positive draw-time path costs
that fit one uninterrupted interval. Require the complete request
chain without intervening holds. Keep the recorded feet and all
other costs in the serial replay. Treat the result as sensitivity
to the timing of that work. A runtime change needs a separate
check of admission and projection at the proposed earlier time.

For [adjacent replay batches](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#adjacent-acknowledgements-and-repeated-steps),
`replay_overlap` checks the historical panel and scoped input for
every step. Compare only adjacent nonempty batches within one
successor interval and one live panel state. Retain intervening
observation types and distinguish exact foot suffixes from fixed
points already reused inside a batch. The last step interval ends
at acknowledgement completion. Equal coordinates do not prove
equal physics state or permit dropping intermediate sends.

Use `--compare-collisions` with the same arguments as
`--compare-poses` to invoke the [walking replay](walk-starts.md)
on the nonempty acknowledgements inside the successor intervals.
Require unique confirmation sequences, matching trace and network
hashes, the same reuse setting and equal moving, stationary and
reused step counts in both runs. Keep offline costs separate from
the original browser intervals.

For `--compare-kinematics`, hold passer playback and all served
assets fixed and alternate the replay mode in chronological order.
Require actual [kinematic commits](../algorithms/walk-kinematic-replay.md)
on the experimental visit. Reject markers on fixed points, single
remaining inputs or a different acknowledgement. `other` includes
ordinary moves and neutral commands that did not move the body.
The confirmation replay checks the selected per-step markers.

For the [first resumed input](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-resumed-input-and-first-reserve-display),
read `live_restart.resumed_pipeline`. The first draw whose ordinal
covers the new step may precede the first marked reserve draw.
Report both and count a shared draw only once. Measure display
and submission relative to step completion with the alignment
spread. Count pending images on the Chromium clock. Split the
wait for compositor drawing at the previous display. Keep the
original deadline and input history when comparing a change to
one submission with a change across the serial chain. A short
horizontal chord cannot prove that dropping a draw is safe.

For the [swap replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#swap-limits-before-the-first-resumed-input),
read each candidate's `swaps`. Keep receipt times fixed. Compare
the final image with a cap on the whole chain. Find the shortest
trailing sequence with the full saving by binary search. An
unchanged prefix can only delay the next draw. A suffix of zero
means that the cap made no difference.

Run `--presentation-coverage ROOT ROOT` before
`--compare-presentation MANIFEST WASM ROOT ROOT`. Require alternating
sync and desync requests on matching builds, unchanged playback
and replay modes, and an actual matching WebGL attribute on the
same live, non-multisampled default framebuffer at both observations.
Coverage reports all marks, linked displays and complete pipelines.
It cannot authorize a timing comparison for a visit with missing
feedback in a scored window. Keep the strict visit checks.

For the [opaque buffer comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#opaque-walking-buffer),
use `--opaque-coverage ROOT ROOT` and
`--compare-opaque MANIFEST WASM ROOT ROOT`. Hold presentation
synchronous. Check that the walker actually obtained an alpha
channel for sync and none for opaque. Check the same dimensions,
zero translucent pixels on one whole default-buffer read before
recording, and a solid color background with color clearing on
every measured scene render. The alpha read in the control is
essential because an opaque context reports full alpha by design.
Neither the single read nor the background check establishes
pixel equivalence across moving scenes. Require a complete chain
for every mark before comparing the visits. For each candidate,
`recent_service` reports up to four recorded compositor draws
and swaps through that image, stopping at the idle boundary.

Read [the transition](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#from-resumed-input-to-the-first-reserve)
between the first input and reserve in `resumed_pipeline.transition`.
Require linked displays in order, even between the two scored draws.
Use the Chromium clock for intervals and retain the page clock
spread for display time relative to the step. Compare horizontal
travel to the previous displayed foot and the gap to the current
ordinary prediction. Only a joined draw confirms the camera has
reached that prediction. The regional score uses a different target.

For [return gap accounting](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#target-movement-during-camera-return),
hold the previous displayed foot fixed while replacing its ordinary
target. Record the signed change in distance. Hold the new target
fixed to measure progress from the previous to the current foot.
The two displacements can differ from their effects on the gap.
Apply the four-step cap to the opaque comparison and preserve the
recorded allowance for older visits.

For [ordinary target attribution](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#numbered-steps-behind-ordinary-target-jumps),
read `transition[].target_sources` on timer-instrumented visits.
Separate new steps from net displacement after reconciliation.
Apply the measured display decay to the previous offset minus the
net correction. Verify the three-dimensional sum before interpreting
the signed horizontal projections. A stationary target has no
projection axis. For more than four new steps, inspect
`between_batches`. Compare the best contiguous task gap between
send completion and the next step timer with the measured callback
and its nested renderer time. A page gap cannot certify presentation.

For the [projection deficit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#projection-deficit-before-resumed-commands),
use the archived travel control and replayed path. Keep the final
path index distinct from the ordinary predicted foot. The direct
distance minus all recorded allowances and per-draw tolerances
bounds the ordinary gap from below. Extra draws are a geometric
lower bound. It confers no time slot or clearance.

For [joint capacity](../algorithms/walk-projection-capacity.md),
read `projection_capacity` under `--travel-limits` on visits with a
measured target or ordinary gap of at least 0.1 mm and frame tracing. Compare the archived
33.334 ms proposals with the search using a 16.667 ms minimum.
Use `guarded` for one schedule across alignments and `best` for
a single favourable shift shared by all gaps. The threshold is
for callback count. Inspect its collision replay and require a
positive `display_lead_us` to count feedback before release.

Read `movement.completed` and `movement.presented` separately. The
latter filters inserted displays only. For each of `target` and
`ordinary`, `max_work_permille` gives the highest successful fraction
or null. On failure inspect the closest horizontal gap and the cost
of that schedule in `work_permille`.
Inspect `visible` on that same schedule. It selects the last original
or inserted presentation strictly before release. Compare its
`target_gap_m` and `ordinary_gap_m` with the corresponding replay
distances. A null value means no earlier displayed foot was found.
This comparison does not optimise the visible position.

For a direct optimisation compare `movement.visible` with
`movement.full_cost`. Both minimise the horizontal gap to each
destination at the last display strictly before release. The second
keeps the original copy cost. Read `control` for the unmodified foot
at the same clock shift, `visible` for the chosen displayed foot and
`gain_m` for the reduction in that destination's gap. These groups
are absent when there is no visible original at any tested shift.

Read `projection_capacity.dispatch` for one-shot decisions. Compare
the refresh timer with a timer after the next prediction send call.
The reserve variants require the measured draw cost to fit two
thirds of a refresh interval. Each copy still costs its full
duration. A stale timer can be cancelled. A conflict consumes the
attempt. Check `conflicts` before interpreting a display lead or
gain. Only timely conflict-free attempts receive a collision replay.
Use `windows_us` to check timer tolerance. Each inclusive pair gives
the possible start offsets relative to the attempted copy. An empty
list means that no start in that gap would have worked.

Require `projection_capacity.dispatch_events` to equal the ordered
records from the [JavaScript event consumer](../algorithms/walk-projection-timer.md).
Check cancellation time, due and delivery times, measured cost, frame
index and the entire cadence evidence on veto or dispatch. An empty
list means no ticket reached cancellation or delivery.

For an opt-in page trace check `projection_capacity.observed_timer`.
Match every request to the first eligible send. Check cancellations
against the next frame or release and reconstruct both wake budgets
from the last completed send cycle. Require the served timer hash
to match the local source. Preserve it in the control archive.

Compare the [two occupancy bounds](../algorithms/walk-projection-capacity.md)
in `observed_timer.comparison`. Match the complete ordered receipt
against sampled host delays before page occupancy. A cancellation
inside a handler is compared at handler entry after validation.
An empty list excludes only the sampled delays.

Read `projection_capacity.scheduler` for delayed timer replay.
Compare every ordered record against the gap oracle before reporting
counts. `cancellations` counts individual tickets, while the
`cancelled` outcome counts runs ending without delivery after at
least one cancellation. Inspect `unsafe` for dispatched conflicts
or late displays. `cadence_unsafe` scores the send test alone.
`rejected_fit` counts vetoes that could have fit. A positive display
lead cannot rule out interference with page work.

Compare `send_cadence` with `send_reserve`. A veto spends the one
attempt without drawing. Inspect the last three completion intervals,
the remaining budget after timer delay, and the pending count at the
last send. A passing candidate must keep the original slot, conflict
classification and replay result. The count search tests at least
one copy even if the geometric lower bound is zero.

Compare `free_passers` with `possibly_short` and `short`. The latter
two require a fully refreshed, eligible group and check the lower
and upper bounds on pose age respectively, allowing 1 µs for timing
conversion. A changed clip or speed can still force an update.
Each optimistic slot reports the single-copy budget at the earliest
possible clock read (`at_entry`) and the saving needed with fresh
poses (`fresh_poses.saving_needed_us`). Check the reported start
and clock shift for each budget independently.

## Pending images during return

When the first input draw is returning, inspect
`live_restart.resumed_pipeline.return_queue`. Require zero recorded
gain through the reserve image. Compare the active and waiting swaps
separately before capping both. Count presentations before release at
both clock bounds. The straight-line gap in `reach` credits every
callback its full movement allowance. A positive gap rules out a join
on that callback even with immediate presentation. A zero gap still
requires a collision-checked replay.

When the window [fills after the accepted pose](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#filling-the-closed-window-after-an-accepted-pose),
compare the ordinal, time and counts from the Python proof with the
independent path replay. Reject missing or mismatched evidence and
position errors of 0.1 mm or greater. A verified fill does not replace
missing post-join presentations.
