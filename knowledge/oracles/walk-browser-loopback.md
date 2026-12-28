---
type: Attested Computation
title: Numbered walking steps from Chromium to Paris and back
description: Drive a live Paris home from a browser through a WebSocket and either regional link, including a busy journal and an empty queue.
status: draft
tags: [oracle, walking, replication, browser]
runtime: shell
parameters:
  - { name: OSAGE_PARIS_WORLD_TEST, type: string, required: true }
  - { name: OSAGE_SERVER_TEST, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/outbox/advisory/authority/live/browser.rs
  receipt: [observed, clearance, controls, delays, clocks, timed, nodelay, long, tcp, direction, delayed, applied, tails, rejected, x, privateTicks, successor, nextTails, correction, sweeps]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-live-walk-browser.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-15T07:14:03Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use a Linux user and network namespace with only loopback, Chromium, Node and the installed workspace dependencies. Run from the repository root. The two environment variables point to the Rust library test executables. The runner bundles a test-only browser entry in memory and starts the ignored server test on an ephemeral port. It uses a temporary Chromium profile and software rendering.

```sh
test_binary() {
  cargo test --offline -p "$1" --lib --no-run --message-format=json |
    python3 -c 'import json,sys; print(next(m["executable"] for m in map(json.loads,sys.stdin) if m.get("executable") and m["target"]["name"] == sys.argv[1]))' "$2"
}
export OSAGE_PARIS_WORLD_TEST=$(test_binary osage-world-paris osage_world_paris)
export OSAGE_SERVER_TEST=$(test_binary osage-server osage_server)
test -x "$OSAGE_PARIS_WORLD_TEST" && test -x "$OSAGE_SERVER_TEST" &&
  unshare -Urn sh -ec 'ip link set lo up; exec node worlds/ville-paris/visit/route/check-live-walk-browser.mjs'
```

For each direction and immediate or delayed callback schedule, replay the same numbered inputs over an in-process link and loopback TCP. Require eight short runs, four live boundary runs, four timed runs and eight independently clocked runs. One Chromium page opens two independent `joinVisit` sessions through the SDK WebSocket connector before movement begins. The binary Welcome supplies Paris descriptors, component IDs and the test identity. The SDK replica learns the scene manifest and controller from the world and actor entries. WalkPrediction sends through the visit and the [shared listener](../algorithms/walk-sample-pairing.md) pairs the resulting frames. Paris supplies its descriptors and verifies the decoded packets against a second walker that receives the same commands directly. Require identical poses and private samples across links. Compare input bytes except for timed successor and live corner prefixes, whose lengths depend on acknowledgement delivery. Compare the browser reports with the server receipts and check the sign of the displacement from x = 0.15.

At ticks 17 through 21 expect applied sequences 2, 4, 6, 8 and 10. Contend the [journal transaction](../algorithms/walk-advisory-dispatch.md) at the first private handoff. In the immediate schedule expect private cursors only at ticks 18, 19 and 21, with tails 6, 8 and 12. The browser retries the outstanding pair at tick 20, observes an empty queue and sends a fresh batch at tick 21.

At ticks 17 through 20 the server reads the next binary Intent before consuming the current private verdict. The browser reconciles the public pose immediately and sends the next packet without a tick barrier. The socket remains ordered. In delayed runs the browser holds the tick 19 callback until the queue drains at tick 20. It holds the tick 21 callback until Paris has changed the controller from session 7 to 10 and the browser has consumed the permission leave. Require both callbacks to fail without changing the execution cursor or retained steps. The only accepted private tail in these runs is 6.

After permission loss the test server removes the controller component from the former player’s replica. Require the visit grant to disappear, a send to fail locally and the SDK to close with a normal Goodbye. Keep both sockets open through tick 24. Compare the public pose bytes received on both sessions at every tick from 17 through 24. Require private State frames only on session 7 at ticks 18, 19 and 21 and session 10 at ticks 22 and 23.

Session 10 learns the controller at applied sequence 10 and receives generation 4 at snapshot tick 21. Send backward steps 11 through 14. Paris has already accepted forward steps 11 and 12. Compare each saved checkpoint with a reference that receives only the new suffix. Require applied sequences 12, 14 and 16 and private tails 14 and 16. Both SDK sessions must close normally.

Match the browser reports with the server schedule over a separate HTTP channel. The test assigns a fixed player identity and separate companions. The permission leave comes from the spatial fixture after the saved controller change. Each session uses an independent Rapier capsule from the visit's `createWalker` on a flat road with 8 mm clearance. Paris uses its walk grid. Authentication, pixel rendering and production input pacing remain outside the trial. The short runs use no obstacles.

At step 12 compare both predicted endpoints with the same public pose. The former player's two queued steps should miss by less than 10 mm in space and 2 mm along z. For the successor, reversing two 1.4 m/s steps at 60 Hz predicts a signed z error of 4 × 1.4 / 60 metres. Require agreement within 2 mm both at step 12 and in the position change after replay through step 14. Check continuity of `display(0)` across every successor acknowledgement. Advance two synthetic 60 Hz frames per tick and continue after the queue drains to 24 frames in total. The distance from the displayed point to the current prediction must decrease to less than 1 mm. Compare the full measurement traces across regional links and callback schedules for each direction.

## Live boundary at 22 steps

Repeat the positive direction with each link and both callback schedules. In these four runs send 24 forward steps at tick 21. Replace the controller after two steps. The new session retries the remaining 22 backwards and then resends the unexecuted suffix after each pose. Compare Paris with a walker retrying the original forward inputs. Require equal pose bytes on both sockets through tick 32, no successor samples and no dispatch approval on ticks 22–31 while the inherited suffix drains. At tick 32 the queue is empty.

Use independent successor capsules in the same visit. Require equal predicted positions at every acknowledgement. In this preloaded trial only the main prediction sends inputs. Use Chromium animation timestamps to update its display on each frame and send the next retry after at least 30 ms. The second prediction consumes the same poses but skips display updates until the last frame. Require the same total elapsed time, less than 300 mm per continuous frame, and one reset at applied sequence 32 on the paused display. Its displacement on resumption should match 22 × 2 × 1.4 / 60 metres within 2 mm. Record intervals and displacements in `correction.frames`, the total in `correction.pause` and discontinuities in `correction.resets`. This pauses the display function only. The browser event loop keeps running.

## Observed recovery

Run the six saved queue lengths with forward and backward prediction. Deliver the public poses as soon as the corresponding commands exist, in a burst after all commands, or just the final pose. The predictor receives no inherited count or end sequence. Compare numbered offers, physical replay, stationary frames, displacement at acknowledgement and residual after 60 frames. For matching commands require identical displays. For opposing commands with delayed updates require a peak physical separation of twice the distance walked. Record the number of frames until the separation stays below 1 mm.

In the eight clocked visits also run the candidate alongside full prediction from sequence zero. Require zero additional lag within 0.1 micrometres even with 24 outstanding commands. The four live corner visits below exercise an actual replacement.

## Live corner after replacement

Continue the four preloaded boundary runs through tick 53. Move the corner right by four strides in both the Paris grid and the browser to account for the original lateral movement. Start two full predictions with observed recovery at applied sequence 10. The control bypasses the display cast. Feed them the same reverse prediction and public acknowledgements through sequence 32. Resume with 24 steps right and 18 forward, using animation timestamps to schedule 60 Hz inputs. Send one growing prefix per new step from the swept prediction. Stop generating at 24 unconfirmed steps until a pose advances the window. Count those frames in `corner.blockedFrames`.

Paris seals two offers per tick. Verify every decoded direction and compare each checkpoint to a second walker receiving only the two fresh inputs. Deliver each public pose to the old session immediately. On the successor socket send individually or release four poses together and flush the remainder at tick 53. Require equal pose bytes on both sockets through sequence 74. Reconstruct the outgoing prefix lengths and the number of replayed movements from the generated input count at each acknowledgement. Check each physical movement against the unswept replica, including replay. Require over 2 mm of swept display clearance along each segment, penetration in the control, less than 1 mm of immediate displacement on acknowledgement and less than 1 mm remaining after the queue drains.

## Timed inputs and delayed public delivery

For the four timed runs, schedule one step per 1/60 s of elapsed browser time and send each growing prefix through the SDK. At tick 21 deliberately collect 24 forward offers before advancing Paris. This models an interruption before intake. After replacement the successor uses the default sender. Seal every pair of its 22 reverse offers in order. Check each decoded sequence and direction. Compare every saved checkpoint against the walker retaining the original commands.

On each regional link deliver public poses either promptly or in a burst to the successor at tick 32. Keep the former controller's public updates and private callbacks prompt in both cases. Record elapsed milliseconds and pending counts for both senders, the frame index of each acknowledgement, display resets and frame displacements. Prompt delivery should keep the peak below 22. Withholding must reach 22. A separate capsule predicting the same timed inputs but receiving only the final pose should reset by about 1.027 m. Require the same reset in the live path if no display interval separates the eleven acknowledgements.

Repeat the command with `OSAGE_BROWSER_NODELAY=1` to mirror the gateway's optional TCP_NODELAY setting on both WebSocket connections. The regional link selection is independent. The test clock drives individual sends. It does not simulate keyboard events or combine overdue steps as a busy client timer can.

## Independently clocked intake

The final eight visits use the outgoing session and stop on controller removal after Paris saves session 10 as the successor. Each visit uses the default prediction sender on an interval with 60 Hz simulation credit, a 100 ms elapsed-time cap and one send per wakeup with due input. Stop generating after 24 forward steps. The gateway closes batches on its own 30 Hz timer and advances Paris even with empty batches. Each saved image must consume at most two available commands, retain the accepted tail, and match the actual public pose when execution advances. Check that replacement leaves the saved image intact.

Cross both regional links with two independent switches. Hold incoming offers until the final one, or pass them through at every tick. Hold outgoing poses until replacement, or deliver them as execution advances. Compare browser acknowledgements with every change of the saved execution cursor. The server history records tick, elapsed microseconds, last received sequence, admitted tail and applied sequence. The browser records elapsed milliseconds, pending count and generated sequence at each send. Verify that delayed public delivery alone can fill the browser history to 24 while Paris continues executing inputs. A held input batch must leave 22 at replacement. This trial uses one local gateway timer and a Paris subprocess. It bypasses the private writer and stops before the successor sends any input.

## Longer inherited queues

The same command runs the ignored Paris test `browser_inherited_queues`. It seals one or two forward packets, executes two steps, replaces the controller and retries the remaining 2, 20, 21, 22, 24 or 46 steps in reverse, up to 24 per packet. Require a constant accepted tail, unchanged pending inputs, forward travel and no eligible private dispatch until the inherited queue drains.

The runner serves those saved public poses to Chromium over local HTTP for a separate replay. Predict the reverse inputs using the visit capsule. Reconcile every pose with two 60 Hz display intervals between ticks, every pose without intervening display time, then only the final pose. Record the signed endpoint error, peak retained display offset and discontinuities at reconciliation. Check all 18 schedules. With no decay expect the first reset at 22 opposed steps and a second at 44 in the longest burst. With one final pose expect a single reset for queues of 22 or more. Regular display should keep the offset under 290 mm. These schedules simulate timing and do not induce transport loss.

## Intake duration and replacement time

The runner also collects `browser_intake_delay` checkpoints before starting the live trials. Compare the default browser sender with every simulated packet's first and last sequence, and check the transition to neutral inputs. Hold the first 1 through 30 steps until a single intake tick. Offset the phase for odd counts. Repeat holds of 22, 23, 24 and 30 with another 1, 4, 11 or 12 ticks before replacement. In those extra ticks generate two walking inputs, two neutral inputs, or no inputs. Give the sender the saved public pose after each tick. Require 78 reports.

Paris must save the ordered suffix, preserve it across the controller change and execute it despite reversed retries. Record the former player's local count separately from the committed queue depth and its number of forward steps. The successor predicts a reverse step per inherited command and receives one final acknowledgement. Its expected separation in metres is (depth + forward count) × 1.4 / 60. Compare the measured signed error and the discontinuity at reconciliation within 3 mm. A separation above one metre should reset the offset. The initial counts measure generated steps at the cutoff. Their duration at 60 Hz includes the interval before the first offer and does not measure network latency.

## Display response at replacement

Run independent full and [bounded predictions](../algorithms/walk-handoff-display.md) on the same road. Keep the first 8 or 20 pending steps for display until the first 22 steps have executed. Apply the same window regardless of the actual inherited queue. Compare every numbered offer and physical endpoint in the 78 intake histories. Require continuity at the single final acknowledgement, under 190 mm movement per synthetic 60 Hz frame and less than 1 mm remaining after 36 settling frames. Count stationary frames while the successor asks to move.

Replay matching forward inputs with public acknowledgements every two steps or only at step 22. Measure the greatest displacement between full and bounded displays. In the live independent-clock trials also start two bounded predictions on the empty initial queue. Advance the display once per generated step. Compare physical positions after every acknowledgement and check the visible lag for prompt and fully held histories. These comparisons use simulated display intervals, independent of the browser frame clock. Exercise invalid windows, replay, expiry, full queues and large sequence numbers with `node --test worlds/ville-paris/visit/route/check-walk-send-window.mjs`.

## Live display comparison

For each timed replacement, use full prediction and two independent 20-step predictions on the same public poses. Apply the 180 mm correction limit and the display sweep to one of the latter. Apply the limit until sequence 32. Send the correction-limited candidate's packets through the SDK after comparing every actor, first sequence and input with the default sender. Require identical physical positions on each step and after each acknowledgement. Check the continuity of the bounded display at every reconciliation.

Record animation frame intervals, both distances travelled, the number of inputs generated since the preceding frame and separation of the two display points. Count stationary frames only when at least one new step was generated. Follow both trajectories for another 600 ms after the final acknowledgement. Require less than 1 mm remaining on both. When the peak pending count stays within the prefix, require full prediction and the uncapped prefix to coincide throughout. Compare the maximum distances in `correction.displays` with and without TCP_NODELAY. Browser scheduling can change the number of frames during a burst.

In the preloaded 22-step trial also pause the bounded display alongside the full one. Check both the instantaneous reset and the displacement at the first resumed frame. The former should be zero. The remaining distance to the physical endpoint should be the initial separation multiplied by exp(−12 × elapsed seconds). The frame movement plus that remainder should account for the entire correction. The test suspends calls to the display function while the session continues receiving poses.

## Resuming a paused display

Compare the existing 20-step display with a second 20-step display that limits the correction vector to 180 mm per frame. Both receive the same live poses during the pause. Record elapsed milliseconds since resumption, corrected travel, remaining error and control error in `correction.resume`. Require 180 mm on the first update, then follow real animation intervals until the error first falls below 1 mm. Check the smaller of ordinary decay and the distance limit at each update. Verify that the limit has expired by the end of the trial.

In the timed comparisons require the full and 20-step targets to agree with at most 20 pending inputs. Require the two 20-step displays to agree until the correction limit or a ground contact intervenes. A delayed animation callback can accumulate corrections from several prompt acknowledgements. In each timed frame record the separation from the target before decay and the movement due to decay in columns 8 and 9. Verify the movement against the smaller of 180 mm and ordinary exponential decay over that interval. Verify travel plus remaining distance equals the initial separation before the collision sweep. Record the distance between proposed and displayed points in column 10. Only the flat road can shorten the step here. Check that the proposal or starting point approaches the floor and that the displayed feet stay at or above −18.1 mm, accounting for the −8 mm floor and 10 mm of vertical clearance. The three entries in `correction.displays` are full prediction, the 20-step target and the 20-step target with the correction limit. The limit covers offset decay only. The test with new physical movement in `check-walk-send-window.mjs` exercises that distinction and the same suite checks repeated gaps at 15, 30, 60 and 120 Hz.

## Clearance while moving again

The runner uses `check-handoff-clearance.mjs` to replay the first and last public poses from the 22-step Paris history. Use the same 20-step target and 180 mm correction limit in both trials. Enable [display collision queries](../algorithms/walk-display-sweep.md) only in the candidate. Start moving right after 0, 2 or 6 input intervals, then turn forward after 24 rightward commands. Simulate 42 new inputs at 60 Hz. Keep the 18 baseline trials without further public poses. Observe one second of display updates at 30, 60 and 120 Hz after a 700 ms display gap. The scene has a flat road plus a wall or an outside corner. Paris uses a grid with the same corner for the 22-step history. The straight wall is local to the browser.

For all 54 combinations, require identical physical positions and numbered offers. Check clearance along the complete segment between each pair of physical positions and each pair of display points. For a solid quarter plane, evaluate both endpoints, the crossings of the two boundary planes and the projection of the corner onto the segment. Subtract the 300 mm capsule radius from the minimum distance. Require more than 2 mm of display clearance, more than 5 mm of physical clearance and less than 1 mm of remaining error. Require the unswept control to penetrate the corner by over 100 mm on immediate movement. Check that the straight wall response is unchanged.

For the other 36 trials, continue the same Paris session through 21 ticks. Check each published pose against the saved position and applied sequence (26 through 66). Feed these poses to the browser one input late, individually or in groups of four or eight. Also test keeping only the newest pose in each group of eight. Flush the last group at input 42.

Count actual calls to the physical walker during reconciliation. Expect 20, 80, 148 and 2 replayed inputs respectively. Check the first sequence and every direction in each outgoing prefix. Require less than 1 mm of immediate display displacement at each acknowledgement, an empty queue after the last pose and agreement with its position. The runner schedules these deliveries locally. Paris receives each new pair once.
