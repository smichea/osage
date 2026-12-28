---
type: Attested Computation
title: Replaying fractional walking starts
description: Compare first offers and predicted travel under two clocks with a shared browser callback schedule.
status: draft
tags: [oracle, walking, timing, prediction]
runtime: shell
parameters:
  - { name: manifest, type: string, required: true }
  - { name: wasm, type: string, required: true }
  - { name: runs, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-starts.mjs
  receipt: [trace_sha256, credit_ms, first_advance_ms, frame, partial]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/summarize-door-admission.py
generated: { by: "OpenAI/Codex", at: "2026-12-16T10:09:55Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

For `--opening-commits`, alternate the ordinary and direct path
walkers over the recorded extension boundaries. Require exact
positions against the archive and independent full path, equal
contact metadata between arms and one direct update per moving
input. Report twenty pairs after four warmups. The [paired CPU
costs](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#direct-commits-for-the-isolated-opening-path)
exclude walker construction and browser presentation.

For a nonempty preparation schedule, also replay one continuous
path from the first projected draw. Apply intervening accepted
poses in ordinal order, extending by one admitted input per pose.
Reveal the next target after that work. Count the synchronous
suffix and any unused tail. Compare every foot with full replay.
This holds the archive clocks fixed.

When `--projection-slots` includes preparation cases, reconstruct
the recorded prefix and use a generous synthetic idle deadline.
Check the new points and next camera foot against the ordinary
replay and archive, including synchronous fallback on a miss.

First validate the four [walking visits](walk-resumption.md) with `--partial-matrix`. Run the [replay command](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#replaying-the-same-first-22-steps) on the same directory. Check the manifest, contact assets and WebAssembly hash. For each fractional start, preserve the initial foot, heading, panel state and [clock credit](../algorithms/walk-second-step.md). Reserve the same interval callbacks and first frame boundaries for both policies.

Compare the source, cumulative count and time of every observed batch through the first half metre. A timer that consumed no step is absent from the capture. Reject gaps reaching the stall clamp. If a frame supplied step 1, bound an earlier silent timer by frame completion and the next observed interval. The fixed schedule excludes feedback from rendering cost, network delivery and reconciliation. Compare every simulated foot across policies and report the maximum distance from recorded steps separately.


With `--refill`, consume the [shifted packet report](walk-feedback.md). Reconcile the original head while the extra input is pending. Check that the input retains its recorded panel pose across a later door update. Compare its resulting foot to the same movement sampled under the new revision and to the recorded regional successor. This comparison isolates one step from the same starting foot.

With `--credit`, check the [elapsed service trajectory](../algorithms/walk-service-credit.md) against the captured manifest, WebAssembly and input trace. Reset the walker once at the recorded foot immediately before the return. Execute every numbered movement through the held interval against the projected regional panel revision. Track the horizontal deviation from the original foot at each sequence. Require both closed and open steps, less than one millimetre of maximum deviation and compliance with the elapsed budget plus two stored steps.

With `--frames`, use the six inbox visits and the original regional movement timeline. The [draw replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/replay-walk-frames.mjs) starts at saturation and checks the production sender through key release. Reconcile in ordinal order and compare every numbered prefix and suppression with the original writer. Use a second capsule for the [admission-bounded view](../algorithms/walk-drain-view.md). Sweep the measured offset interval in microseconds at every draw. Keep the offset fixed when comparing adjacent draws. Report movement and position error during drain and after sampling resumes.

The page observer stores `walkDisplays` alongside `walkFrames`. Check the predictor ordinal, elapsed seconds passed to display and returned foot. For earlier traces estimate the decay interval from consecutive draw starts and identify the estimate in the report.

For [phase attribution](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#where-the-recorded-frame-errors-occur), separate waiting, first use, updates, intervening draws and release. A perfect replacement on eligible draws leaves all other errors fixed. With the correction limit, subtract cumulative allowed displacement from the distance between the last fixed foot and the regional target. Clamp at zero. This yields a lower bound even with a perfectly known target.

Use the [restart audit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/replay-walk-restart.mjs) in the same frame run. Join the first covering sample cycle to gateway bounds, admission and the physical substep. Find the first pending foot within 10 cm of a leading draw. Compare the [streaming restart view](../algorithms/walk-restart-view.md) to the complete-history calculation through the final moving acknowledgement. Include neutral draws after key release when checking travel.

For the [first pose deadline](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#waiting-for-the-first-usable-open-pose), join each waiting draw to its observed revision and last admission hint. Match the walker callback to the exact datagram read, counting sibling reads separately. Sweep earlier presentation of the first accepted path only after preparation and reliable opening. Retain the actual first drawn path if multiple callbacks precede that draw. Compare the first displacement and combined recovery p95 at each candidate. Subtract the required advance with processing preserved from the packetization interval. This bounds timing under fixed delivery elsewhere and cannot predict transport feedback.

## Second-part deadlines

Use [the six visits](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#recovery-deadlines-for-the-recorded-second-part) with `--pose-deadlines` and the regenerated `credit-pose.json` reports. Require one matching second offer from the [packetization bounds](datagram-packetization.md). Join its tick, preparation time, sequence and read index to the first qualifying acknowledgement. Compare the first regional movement tick with the publication tick and check whether a newer pose was applied by the first active draw.

In `pose_deadline`, keep the measured pre-cut sample p95 separate from the projected recovery p95. Select the latest candidate draw with an upper recovery bound of 10 cm or less. Repeat with first-draw displacement at most one walking step beyond elapsed travel. Subtract the required advance from both queue bounds while preserving processing time. A negative upper residual is short. A nonnegative lower residual is covered. A straddling interval is uncertain. A missing candidate establishes neither an available budget nor a feasible change to transport.

The same command includes [approach draws](../algorithms/walk-approach-draws.md) in `approach_draws.events` and `approach_draws.confirmed`. Compare each series against its own zero-period control. The requested delay is in 60 Hz periods. Use `contact_ms`, `onset_ms`, `max_hidden` and `max_jump_m` alongside the p95 error. The first two times are relative to the return key press.

With `--presentation`, pass a single visit as the third positional argument. Verify the served predictor, walker, manifest and Wasm against the local inputs. Use recorded display intervals, check the original feet after restoration and preserve every send decision from saturation through key release. Export the draw and pose ordinals, admitted path and timed foot of each eligible draw to the [display audit](walk-display-timeline.md). The path uses a separate capsule with the open panel. The recorded predictor retains its original collision history. A third capsule exports [bounded corrections](../algorithms/walk-catchup-view.md) through the return to ordinary motion.

The opening comparison prepares the last accepted closed pose under the observed open panel. Verify the controller, epoch and revision transition. Record early draw and pose ordinals until the next accepted pose. The two bounded trajectories have separate collision worlds.

When admission equals application, also export the [local opening path](../algorithms/walk-local-opening.md) and draw histories limited to four steps and the full pending window. Keep these paths separate from the confirmed trajectory.

Pass `--admission-tail=N` with `--presentation` to enumerate [notification trajectories](../algorithms/walk-local-opening.md). Require the tail inside the numbered pending window. Each branch copies the four-step history up to its draw. Branches share a scratch capsule reset to each preceding foot, independently of the sender and baseline controls.

For the two carry variants of each notification mode, export the absolute target command on every fresh projected draw. The held variant keeps the notified tail, while the extending variant uses each newly accepted admission. Retain the original timed target as a lower bound on sequence.

Pass `--admission-schedules` as a JSON array of receipt schedules for the [cumulative controls](../algorithms/walk-cumulative-admission.md). Each pair gives a draw index and an absolute tail as a decimal string. Branches export the target sequence, cumulative cursor and only the extra path positions after each pose admission. Verify stale and duplicate updates with the synthetic frame replay.

Check the [early travel variants](../algorithms/walk-early-reach.md) against identical receipt schedules. Both variants use the direct target before fresh receipt and the same pose-age rule thereafter.

Pass `--admission-us` with the first regional admission timestamp to enable [service estimates](../algorithms/walk-admission-clock.md). Verify the absolute target on every early draw and exercise duplicate tails, clock boundaries and delayed first delivery.

For the [receipt clock](../algorithms/walk-receipt-clock.md), `--receipt-schedules` carries a JSON array of event lists ordered by arrival. Each event gives the first eligible draw and decimal tail string. The first event also carries the page receipt time in microseconds. An empty list keeps the opening estimate until a fresh pose. Read the one-way allowance from the recorded profile.

Pass `--repeat-schedules` as arrays of draw and tail pairs to replay the [first admission repeat](../algorithms/walk-admission-repeat.md). Each history uses the original regional timestamp after delivery. Verify that receiving both copies leaves the same targets and paths as receiving one at the same draw.

The same replay also accepts [reserved copies](../algorithms/walk-admission-reserve.md) after the equal-count schedules. Preserve the ordering of both groups so each report resolves its own score indices.

Use `--opening-path` with the manifest, served collision WebAssembly and visit directory for a [frozen open-panel path](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#admission-evidence-at-the-opening). Rebuild the pending inputs from the last accepted pose completed strictly before replica opening. Check the actor, generation, owner, closed revision, session, input order, head, asset hashes and served predictor. Move an independent walker against revision 3. Export every prefix position with its anchor ordinal. Regional feet enter only during scoring.

The same option replays fresh movement from the first accepted empty window at the frozen head. Require an open revision, stable identity, ordered callbacks and agreement with the recorded predictor within 0.1 mm. Export the raw position and four [restart views](../algorithms/walk-restart-view.md) at callbacks and intervening pacing boundaries through key release. The first command must appear in full.

For the closed approach, replay from the last empty window before the return press. Preserve an intervening neutral command and verify every reconstructed foot against the recorded prediction. For the open return, verify that no moving command follows key release. Continue sampling with the same panel until all four views coincide with the raw foot within one micrometre. Report the first permanent coincidence after release for each reserve, with zero for an already settled view.

For the [joint revision replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#opening-revision-with-first-admission), add `--anchor-before=MS` to `--opening-path`. Supply a browser timestamp derived from first regional admission minus the upper clock offset. Export a second path anchored strictly before both that time and local opening. Require every replayed step to precede the anchor in callback order and finish no later than the anchor. Compare the overlapping suffix only after replay.

The [linked restart comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#restart-reserve-on-displayed-frames) uses `--restart-displays` to replace the synthetic sample clock with recorded draw starts after the camera joins ordinary motion. Feed fresh steps from the empty window to the four restart views. Require the exact event ordinal and the same open panel. Apply the reserve to the recorded displayed position so it retains the predictor's existing offset. The scorer holds each result through its original linked presentation interval and stops at key release.

For the [live restart](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-two-step-restart-reserve), extend the linked replay until the first caught neutral draw. Validate the served module hash, recorded sample clocks and stop markers. Compare the two-step foot to each live display within 0.1 mm. Measure presentation of that final draw separately from regional application and acknowledgement of the stop. Use `--approach-displays` for the preceding closed approach. It uses the actual draw ordinals and retains the prior displayed foot through the first new presentation.

In the [closed approach trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#live-closed-approach-reserve), require a contiguous set of marked return draws. The first moving command follows a confirmed empty window. Four near-stationary collision sweeps and the linked final ordinary foot must precede the cut, with the key still held. Compare reserve two at the recorded timestamps and keep the unmodified foot on unmarked draws.

For a [serial confirmation](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#confirmation-replay-and-the-next-serial-request), pass the capture folder followed by `--confirmation-replay SEQ`. Check the recorded walker, predictor, door motion and Wasm hashes. Replay the accepted forward batch for that sequence both ways. Require identical positions, contacts and correction offset. Test invalidation on a changed panel, direction, reset, neutral or new batch whenever reuse is possible. Keep zero eligible moves as a valid control.

For a full closed history drain, pass the ordered nonempty acknowledgement sequences as a comma-separated list to `--confirmation-replay`. Check the returned sequence list against the request. Retain the invalidation checks on the first eligible batch and report the reuse count for each batch independently.

For [ordinary admission](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#ordinary-admission-at-four-steps),
`--admission-travel` advances the target only as far as the accepted
ordinary pose allows, preserving any existing private lead. Rebuild the
frozen path and sweep at most four steps per draw through the join.

Use `--opening-cost` to [time the first four steps](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-four-collision-steps-and-remaining-draw-work)
on the same frozen inputs as the full path. Alternate builder order and
validate every position after extension. These Node timings exclude
walker construction and browser rendering.

On a prefix capture, `--opening-cost` also splits each
[deferred batch](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#deferred-path-work-between-callbacks)
into at most four steps per call, checks every foot against the frozen
path and reports each chunk's elapsed time in Node.

For the [collision stage comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#collision-stages-on-moving-replay-steps),
append `--collision-stages --kinematic` after the confirmation
sequence list. Instrument only the synchronous prediction move.
Time outer Rapier calls once and restore the original methods in
a finally block. The experiment requires one kinematic body.
Apply the next translation, propagate collider positions and refresh
scene queries. Preserve the character sweep, support ray, historical
door and reset. Compare every position with the trace, and compare
support, corrections and four ordinary moves after each batch with
the unmodified full simulation. The latter four moves are synthetic.
Alternate order, discard three rounds and retain nine. Report median
wall microseconds per step separately for each category. Include
instrumentation overhead in the interpretation.

Use `--kinematic-terrain` after the manifest and Wasm paths to
compare two independent walkers at local and district coordinates.
Run the [experimental update](../algorithms/walk-kinematic-replay.md)
only on the candidate during designated moves. Check every returned
field, body position and commit count. Require uphill and downhill
travel, an unsupported fall followed by a grounded landing, a fixed
wall and a movable wall that changes position, disappears and
returns. Compare six ordinary steps before resetting both walkers
and twenty more after the reset.

With the integrated walker, `--kinematic` times the candidate
through the same option used by the browser. Direct body placement
and collider and query refresh calls contribute to `reset`. A full
world step contributes to `physics`. The timing wrapper restores
the original Rapier methods. Verify each recorded commit against
the candidate as well as comparing contacts to ordinary playback.

For [projection capacity](../algorithms/walk-projection-capacity.md),
the notice oracle supplies `--projection-slots` with proposed starts
and costs. Match the archived walker and its dependencies to the
served hashes. Rebuild the opening path with the recorded commands.
Use an empty schedule to check the original feet. Insert only
sweeps toward the last selected point between original callbacks
and before release. Check final distances to that path point and
to the recorded ordinary prediction separately. With optional
`profiles`, search subsets of each supplied schedule at fixed cost
and alignment. Verify that every inserted presentation in the
deadline test has positive lead. Replay the selected subsets at
their scheduled times and compare the full foot with the search.
Return the recomputed original feet alongside inserted feet so the
notice oracle can match both to their display times.

For profiles with a last visible index, stop the search at that
index and score the foot after any visible copies. Include an empty
schedule for every distinct cutoff. Continue the chosen trajectory
through the late originals and verify its final foot in a timestamped
replay. Check the unmodified prefix against the recorded foot.

For a dispatch attempt require a strictly positive display lead.
Replay the supplied single slot and return every original projected
foot as well as the inserted foot. This lets the timing oracle score
the exact dispatch without selecting a better slot afterwards.

For a projection event clock, reconstruct draw and send events from
the original trace. Give the [timer](../algorithms/walk-projection-timer.md)
the selected path point and current foot only after a draw completes.
Return the ordered decision records independently of the proposed
collision schedules. Stage the current timer with the measurement
scripts when using a saved control.

For a supplied list of wake delays, create a separate scheduler per
delay. Reconstruct the frozen command head, predictor queue, selected
target and projected feet. Keep one grant and open panel throughout
the verified interval. Send all decision records to the notice
oracle for exact comparison, including early cancellation and later
replacement within a single run.

For a saved control, verify the network receipt and archived file
digests. Stage its served browser modules with current measurement
scripts in a temporary directory. Use the current idle helper for
hypothetical preparation only when the visit predates that module.
Keep archived tools and browser modules untouched.

Use `--return-slots` on a single linked trial for the
[return insertion replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#return-callbacks-before-key-release).
Check served hashes before reconstructing the projection. Read page
availability, serial display margin and collision results separately.
Each alternative starts from the original prefix. A join on an
inserted sweep refers to the known target of that sweep. It cannot
establish a live join or a visible frame on its own.

Match each gap's following image to `bounds.targets` by index. For
[visible returns](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#reach-of-existing-visible-return-draws)
compare the remaining chord after crediting all draws from the start
of projection, from the last held point and from the start of return.
Keep uncertain presentations separate. A held point requires a
repeated path index and at most 0.1 mm of horizontal motion.

The [held preview audit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#evidence-available-at-a-held-preview)
matches the frozen command range with the private wire report. Compare
the notice-only target at receipt with the actual next draw. Inspect
`preview.targets` for the latest necessary extension draw. A null
deadline with `impossible` means even the full projected travel is
insufficient. Compare `preview.dispatch` only for unique task matches.

For a traced [private opening](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#independent-opening-read-and-listener-clocks),
inspect `preview.independent`. The read is the final application chunk
on the independent stream. Compare its clock with the latest necessary
draw before assigning any delay to decoding or listener dispatch.

Use `--opening-reads` on one visit to match each private delivery
to its framed byte range and measure page work before the read.
Require both network and position reports. This check is independent
of a complete marked walking restart.

For a [late fill](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#filling-the-closed-window-after-an-accepted-pose)
check the accepted foot against closed collision replay. Compare
the predicted position after the original prefix and before and after
every later step. The opening report records the maximum error in
`fill.max_error_m`. Keep the original anchor ordinal separate from
the step that filled the window.
