---
type: Attested Computation
title: Replicated Grenelle door during walking recovery
description: Check the replicated door and walking grants in Chromium with page and Worker prediction over WebSocket and WebTransport.
status: draft
tags: [oracle, walking, collision, replication, browser]
runtime: shell
parameters:
  - { name: OSAGE_SERVER_TEST, type: string, required: true }
  - { name: manifest, type: string, required: true }
  - { name: wasm, type: string, required: true }
  - { name: descriptors, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/door-recovery-browser.js
  receipt: [manifest, rows]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-door-recovery.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-16T20:21:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use the server library test executable from the [walking loopback check](walk-browser-loopback.md). The runner needs Chromium, the compiled TypeScript SDK, the cooked Grenelle door manifest and Paris movement WebAssembly. From the repository root run the following in a disposable local network namespace.

```sh
manifest=bench/out/agent-roadmap/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json
wasm=target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
descriptors=$(mktemp)
protoc -I worlds/paris/world/proto -I spec/proto --include_imports \
  --descriptor_set_out="$descriptors" paris/v1/paris.proto paris/v1/opening.proto
unshare -Urn sh -ec 'ip link set lo up; exec node "$@"' sh \
  worlds/ville-paris/visit/route/check-door-recovery.mjs "$manifest" "$wasm" "$descriptors"
rm -f "$descriptors"
```

The runner verifies the manifest and contact assets, builds a page entry and the production Worker, and starts the ignored Rust test `outbox::door_recovery_loopback`. It supplies scripted Protobuf messages to the WebSocket server. The page uses the visit SDK and the same [door motion](../algorithms/hinged-door-contact.md) as the Worker. Neither the Paris simulation clock nor the rendered scene is part of this test.

For each sign, start at the rotated threshold with sequence 10. Require actual input packets 11–34 and 35–58 with the expected heading and direction. Close the leaf and confirm the opposite endpoint at 58. Sample the displayed station along the doorway normal through loss of scope, an obsolete open snapshot and recovery of the closed revision. Revision zero in the receipt denotes no visible door. Require the sequence 0, 1, 2, 0, 2, 3. Check that the [swept display](../algorithms/walk-display-sweep.md) stays over 2 mm clear and holds the same station within 1 mm. After a fresh opening, require convergence to the confirmed feet within 1 mm. Record elapsed animation time from observing the opening.

## Second visitor on the mapped route

The [two-visitor service check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-contact.md#operating-the-door-from-the-second-visitor) adds a fixed-walk Paris server, durable journal and rendered page. Run both collision modes with `--observed-recovery`. Only the other visitor may submit actions. Check each receipt, replicated component on both sockets and first rendered hinge against the matching journal entry. Compare the drawn eye with the confirmed position plus the camera height. The operator and walker can receive messages in either order. The long approach exercises ordinary walking after the recovery window.

## First history against Paris

From the repository root, set `manifest` and `wasm` as above and supply a directory containing the Paris server and development issuer binaries.

```sh
unshare -Urn sh -ec 'ip link set lo up; exec node "$@"' sh \
  worlds/ville-paris/visit/route/check-threshold.mjs "$manifest" "$wasm" target/debug
```

[The runner](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-threshold.mjs) creates a disposable store with a new hashed walk header and manifest. It compensates for the first arrival spiral offset and disables patrols so a passer cannot displace the arrival. Require the first confirmed station to be −340 mm within 1 mm. Each trial starts a fresh fixed-walk region and two WebSocket visitors.

[The browser](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/threshold-browser.js) predicts 48 forward steps through the open door. [The test gate](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/threshold-gate.js) drops walking offers until the operator's close is confirmed on both replicas. Ordinary repeats carry the same steps to Paris. In two runs, discard volatile state until the controlled pose reaches step 48. In two others, deliver intermediate confirmations as received. Observe the first successful recovery decision inside each predictor. Require contact on the predicted side for 300 ms, then convergence within 1 mm after reopening. Verify the four operator actions in the region journal. The Worker can continue sending neutral commands during the hold. These are animation-frame samples of the display coordinates. Rendering and real network loss remain separate checks.

## Camera during the first history

Append `--render` to the first-history command. The runner serves the staged manifest, hashed objects and visit HTML. It bundles the visit client with a test heading and observers at the walking callback and after rendering. The [test driver](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/threshold-camera.js) waits for the full visual scene and presses W. Idle commands before this input are suppressed in the test. The browser uses SwiftShader and audio is disabled.

[Check each draw](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/threshold-draws.mjs) for nonzero render calls, a visible leaf at the expected angle, ordered revisions and camera world translation within one micrometre of the swept feet plus eye height. Require clearance throughout the closed revision, including draws before the first positive confirmation. Require 300 ms of stable contact after the 48th step and convergence before closing again. Keep the emitted JSON lines for replay. See the [rendered measurements](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-contact.md#rendering-the-first-correction).

## Rendering pause

Compare `--render` with `--render --pause`. At revision 3 the latter skips the visit animation loop for at least 650 ms while the browser keeps servicing messages and timers. Require the applied sequence to advance during the gap and the first reopening draw to follow it. Recompute the maximum displacement along the door normal for consecutive draws through reopening, starting with the last closed image. With neutral input the bound is 180 mm plus 0.01 mm for rounding. Measure settling from the first reopened image. A single jump to the target would give zero elapsed time and still fail the displacement check.

Run `node --test worlds/ville-paris/visit/route/check-walk-display-credit.mjs` to check the [Worker display consumption](../algorithms/walk-handoff-display.md#worker-display-consumption) independently of rendering. It covers duplicate reads, ordinary delivery, a lost grant, a delayed pose from a different actor and replacement of a connection.

## Closing again before resumption

Run the first-history command with `--render --reclose`. It includes a rendering pause. Each of the four delivery and prediction combinations runs twice. The first run pauses outside the panel. The second draws part of the correction so the closing panel overlaps the view. For the Worker require a pending swept point at least 1 mm farther through the doorway. The operator closes again at revision 4 while the page is paused. Revision 3 need not appear on screen if the pause precedes its first draw.

Require the first resumed frame and every draw during at least 300 ms of revision 4 to stay within 1 mm of the pre-pause station. The overlap case must neither eject the camera nor advance it through the panel. Reopen at revision 5, require convergence to the confirmed feet, and restore the closed door at revision 6. Check all six writes in the region journal. The 180 mm limit on reopening applies to both open intervals. The [measured traces](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-contact.md#closing-again-with-an-unread-worker-pose) exercise only the observed recovery option.

## S5 WebSocket interruption

From the repository root, use the same manifest, motion module and binary directory as the first-history check. The [S5 runner](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-threshold-s5.py) creates its own Linux user and network namespaces. It needs `unshare`, `tc`, `ip` and `nft`. Capture each command's standard output in a fresh JSON Lines file and check its exit status.

```sh
python3 worlds/ville-paris/check-threshold-s5.py "$manifest" "$wasm" target/debug
python3 worlds/ville-paris/check-threshold-s5.py "$manifest" "$wasm" target/debug --reclose
```

The test reserves the first history by skipping idle steps before W. It observes the two 24-step offers after sending and leaves SDK delivery intact. Both WebSocket paths use the S5 game queue with 40 ms delay and 10 ms jitter. The browser assets stay on a separate local port. After the initial open, block only the walker's gateway traffic in both directions. Keep the interruption for at least two seconds and through the operator's confirmed close. Require measured drops in both directions, continuing operator traffic, a journal transition from open to closed and a regional decision inside the interruption.

Match the offered actor to the region trace. Require steps 1 through 48 in order after the interruption and before the next opening, all on the closed panel within 1 mm of the public contact. The log reports step numbers and coordinates. Command directions are checked in the SDK offers. The close must reach the walker before its first positive acknowledgement. A backlog can deliver several poses before the next animation frame. Check continuity into the first closed draw and clearance throughout. See the [S5 measurements](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-contact.md#interrupting-the-walkers-websocket).

## S5 WebTransport interruption

Add `--transport webtransport` to both S5 commands for QUIC. The default remains WebSocket. Use a short temporary directory path such as `TMPDIR=/var/tmp` for Chromium's local socket. Set `OSAGE_CHROMIUM_LOG=1` for browser diagnostics on standard error. Both visitors must report the selected transport. WebTransport uses a separate UDP queue with 40 ms delay, 10 ms jitter and 2% random loss. The discovery request uses HTTP. Drop only the walker's UDP game packets during the outage. With either transport the parent restores delivery from the durable closed revision after the minimum interval, independently of when the rendering thread processes the action receipt.

The [offer observer](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/threshold-gate.js) timestamps full 1–24 and 25–48 offers after the SDK call until the first positive acknowledgement triggers a snapshot. The gateway trace supplies the last sequence only. Count arrivals by endpoint through the fixed tick containing step 48. A sliding offer may share that endpoint. The observation intervals differ, so dividing arrivals by sends does not give a loss rate. Reuse the [regional queue reconstruction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-fifo-wait.py) to time first admission and application independently. Require the original actor, repeated offers, both gateway endpoints before their corresponding admissions and an unbroken history of two substeps per tick. See the [WebTransport comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-contact.md#interrupting-webtransport-at-the-threshold).

## WebTransport session replacement

Run the S5 check with a fresh server and a cut long enough for the walker's session to expire.

```sh
TMPDIR=/var/tmp python3 worlds/ville-paris/check-threshold-s5.py "$manifest" "$wasm" target/debug --transport webtransport --replace
```

Hold forward through the outage while the operator closes the door. Require revocation before the new grant and check the first rendered feet against the grant and the finite closed leaf at revision 2. Match the new session and actor at ingress. Verify that inputs 1 through 48 are neutral and keep the actor within 1 mm of the new grant at the region. Release forward and request reverse motion to prove control resumed.

Add `--reopen` to the replacement command for a second durable decision during the cut. Require revision 3 and the open angle on every replacement frame through the first acknowledgement covering step 48. The new capsule must clear the open leaf and intersect the counterfactual closed leaf. A stale closed pose would reject this candidate. Both variants check every idle frame against the grant and require the region to use the corresponding pose on all 48 steps.

In the shorter S5 trials a revoked grant invalidates the run. The browser reports the transition immediately and the runner prints the unfinished cut to standard error. Keep these trials separate from the deliberate replacements.

## Matching outage durations

Run each predictor independently so a revocation on the first cannot cancel observation of the second. Use a fresh output directory for each pair and reverse the order on alternate pairs.

```sh
out=$(mktemp -d)
for predictor in worker page
do
  status=0
  TMPDIR=/var/tmp python3 worlds/ville-paris/check-threshold-s5.py "$manifest" "$wasm" target/debug \
    --transport webtransport --cut-ms 6000 --predictor "$predictor" \
    >"$out/$predictor.jsonl" 2>"$out/$predictor.log" || status=$?
  printf '%s %s\n' "$predictor" "$status"
done
```

The runner rejects a deviation over 100 ms from the target. Check the actual difference between runs as well. A late door commit can extend the cut. For a retained session use the network record on standard output. For a revoked grant the command still fails. Read `unfinished_cut` on standard error and require a structured revocation before classifying it. Other failures provide no evidence of grant loss.

The browser adds its time origin to monotonic grant timestamps. Reject a discrepancy over 5 ms against the browser wall clock or between elapsed wall time and the host monotonic interval. The grant and gateway offsets are relative to removal of the loss rules. Subtract `restored_ms` from the transport event timestamps for the same origin. A missing gateway event means it had not been observed at sampling time. A transport rejection alone does not identify a QUIC timeout.

## Following spontaneous reconnection

Add `--follow` to the matched commands above. This WebTransport mode requires an explicit cut below 10 s. The approach releases forward after filling the original history, as in the retained control. Wait for either revocation or the first acknowledgement. A retained session must still pass every original contact, input and rendering check. A new session must pass the closed-door replacement checks.

On loss, require the original transport to end after restoration, before a client close. Match the gateway departure, a fresh connection attempt and the new grant. While waiting for that grant, send a cancelable forward keydown on the first unowned draw. Require an unconsumed event and less than 1 mm of camera movement through the wait. Keep the key down through 48 neutral steps on the fresh actor. Then release it and verify an intentional reverse movement. Never count an unmatched cut or an incomplete connection as a pass. The ordinary short-cut check still fails on any revocation.

## Identifying the successful connection

Run both `--follow` and `--replace` as above. The threshold gate
observes the walker's WebTransport creation, readiness, failure and
closure. Each transport has a transient identifier. The observing
page assigns consecutive numbers across Worker restarts and writes
only those numbers to the receipt. An event from a previous connection
keeps its number even if delivered after the next creation.

Inspect `network.connections.offsets_ms` relative to restoration.
Require one live ready connection at each grant, a matching gateway
join and fresh input on the final session. Reject an unfinished earlier
attempt or a departure of the final session. Use the existing five
millisecond allowance around clock boundaries. The replacement check
records `fresh_gateway_offsets_ms` separately from the original session.
See the [local trials](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-contact.md#matching-connection-attempts-to-grants).
Run the negative controls with
`python3 -m unittest discover -s worlds/ville-paris -p test_threshold_s5.py`.

## Transferring the door during loss

Use the [two-region trials](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-contact.md#door-transfer-during-walker-loss)
with `--transfer-door`. Inspect the original and destination decisions
in `network.transfer`, the four confirmed owner epochs in `changes`
and the rendered revision and epoch sequence in `authority`. Validate
the static door independently of the walker's connection number. Run
`node --test worlds/ville-paris/visit/route/test-threshold-transfer.mjs`
for retained closure, replacement and rollback controls.

## Transferring the walker before closing the door

Add `--transfer-walker` to `--transfer-door`. The two regions share
the operator tick file and durable walker journal. The test pauses
ticket release to capture the original actor, acknowledge the source
boundary and confirm the first target tick before the browser holds
forward. The gateway stays at the source. Compare the decoded target
image with the initial grant. After the last edit, hold the clock
again and check both regional completion marks.

For retained connections compare original gateway arrivals with
destination substeps. The sealed batch bypasses the ordinary queue
trace. `observed_tail_ms` is the first target substep exposing the
numbered input in its applied or pending range. It bounds admission
from above. For replacements verify retirement of the original actor
one tick after its final confirmation, with no inherited motion on
the new grant. [Walker procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-handoff.md#browser-outage-during-handoff)

With `--queued-walker`, pause the shared tick writer after opening.
Wait for the home gateway to see both packet tails before cutting the
walker connection. Compare checkpoint field 10 with the remaining
browser strides at applied counts 2, 4, 6 and 48. Check every
regional position within 1 mm and require closure after the last
stride. The first restored acknowledgement may precede the replicated
closure. Check the retained camera on the far side of the panel.
For a new grant, exclude only the original session's pre-cut inputs
from the post-outage lifecycle check.

Add `--close-pending` to change the closure point to the first
confirmed target tick. Require revision 2 in the panel timeline for
the very next tick before releasing it. Match that tick to step 7
and the identity to the transferred door. All 42 remaining commands
must be consumed without advancing into the closed leaf. On a
retained grant, check the held camera at the far face and its
return to the original side after reopening. Both queue variants
can acknowledge step 48 before the door transfer. Reject a source
closure after any later acknowledgement, any epoch reversal, or
any source closure on a replacement grant.

With `--reopen-pending` added to the pending closure trial, transfer
the closed door after step 12. Check the original actor's position
and remaining strides at steps 12 and 18. Require the bank's opening
to take effect at step 19 and exactly 30 further strides before the
queue empties. A retained browser can skip drawing revision 2 during
loss. A source closure after acknowledgement 12 is stale in this
variant. [Procedure and observations](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-handoff.md#reopening-with-30-strides-pending)

Use `--distinct-headings` with `--queued-walker` to distinguish all
48 movement commands. A test hook offsets the heading before local
prediction. Decode both original SDK offers and check each heading
against its index. For every completed tick compare the exact
pending suffix, position, actor, applied sequence and rotation with
the browser commands. Reversing the next two pending strides must
fail at that checkpoint, including when both are blocked by the door.
[Distinct heading trials](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-handoff.md#distinguishing-the-pending-strides)

The distinct reopening trial records the durable panel timeline.
Use the [single-region control](threshold-control.md) to compare the
browser commands with an independent run on one courtyard simulator.

## Gateway timing on replacement

`network.replacement_inputs` gives host millisecond offsets relative
to completion of the loss rule installation. Compare the last allowed
preloaded input, loss of the original browser grant, session departure
at the home gateway, restoration, new grant and first fresh input.
The two rule updates are intervals. An input trace is recorded by the
gateway task after receiving a message. Its timestamp alone cannot
identify when the packet traversed the network.

Reject every gateway input outside the fresh actor and session except
the original actor on session 1 strictly before the cut in a queued
trial. On failure, stderr retains `rejected_gateway_inputs` with
each input's actor, session, last sequence and signed times relative
to the cut, restoration, grant loss, departure and new grant.
`--pause-source` is a negative control for queued `--replace`
trials. It holds the disposable source process across installation,
then resumes it while loss is active. Require the diagnostic and a
nonzero exit. A timeout or an unrelated failure proves nothing about
the cutoff. [Results](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-handoff.md#gateway-inputs-around-the-cut)

## Door action timing plan, 2026-12-16

The existing two-tab courtyard oracle checks authority, the rendered
panel and the final button state. A fast receipt can replace pending
feedback before it reaches a frame. [W3C Event Timing](https://www.w3.org/TR/event-timing/)
measures the next paint for an input, with a reporting threshold and
rounded durations. [Element Timing](https://developer.mozilla.org/en-US/docs/Web/API/PerformanceElementTiming)
can identify which text actually rendered in Chromium. Use separate
text elements for the pending and ready button labels. Compare their
render times to the trusted click timestamp and the existing SDK
delivery record for the same accepted revision. Require visible area
and a rendered final action. Never count the synchronous DOM mutation
as a paint. Retain the two-client scene and journal checks. These are
browser timestamps, short of a physical input and display recording.

Run the [ordinary courtyard trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-door.md#see-the-same-door-change-in-two-tabs)
and use a fresh output directory. The initial inline text probe saw
no paints. A standalone Chromium check identified a separate layout
box as necessary for the text. With inline-block spans Chromium
155.0.8059.84 under SwiftShader reported the following at 480 × 360
CSS pixels on 2026-12-16. Each delay begins at the trusted click,
including dispatch time. The SDK timestamp follows decoding.

| Revision | Result at SDK (ms) | First button text paint (ms) | Visible label | Area (px) |
| --- | ---: | ---: | --- | --- |
| 1 | 79.0 | 670.5 | Fermer la porte | 102 × 16 |
| 2 | 68.9 | 801.9 | Ouvrir la porte | 95 × 16 |

Both receipts preceded the next reported label paint. Neither pending
span registered a paint. The two tabs saw the same entity 1035 and
revisions 0, 1, 2. The journal check matches each operation to the
writer's receipt and desired state. The independent Python check also
recomputes the delays from the raw timeline. Its SHA-256 for
`door-timing.json` was
`59d1094f1a5f646829eaba8ef2197dd8fb51c09d0b46bcb2ca759c913d1f1e4e`.
These two samples cover the button. The disabled style, threshold
sentence and 3D leaf could change on other frames. This does not
establish the first changed screen pixel or a common-PC distribution.

## Rendering the pending action

Review on 2026-12-16. [Interaction presentation delay](https://web.dev/articles/optimize-inp)
includes work before the browser can paint the new state. The existing
[closed-panel spacing experiment](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md)
holds full scene draws for 50 or 100 ms while idle and can delay
unrelated animations. A [WebGL fence](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)
can identify unfinished rendering work but cannot identify which button
label was painted. Compare the ordinary D-280 path to yielding only
the first stationary animation callback following an accepted local
submission. Keep the network send synchronous, run due walking deadlines
and resume immediately on motion. Measure both label paints, authority
and the first changed panel submission. Check the two replicated histories,
geometry and journal. Losing a scene callback is a cost even if latency
falls. A queued frame may still delay the label.

Use the ordinary courtyard command above with `--button-timing` and a
fresh directory. The first two operations retain their original
framebuffer inspections. At the same threshold the writer then makes
40 further trusted clicks. The observer remains in the same session.
Before each click the test has seen the preceding result, the replicated
revision on both clients, the changed mesh angle and the visible next
action. Wait an additional 250 ms between repeated trials.

The writer's test harness gates the [one-shot request](../algorithms/door-feedback.md)
in blocks of eight clicks, with the sequence A B B A B A A B. A
suppresses the request and B allows it. Each group contains ten
openings and ten closings. Keep clicks where a changed revision
overtakes the request. Count rendered scene submissions before the
first animation callback registered by the capture-phase click
listener. Record the first submission with the correct angle and
revision separately from visible text. The submission time does not
show when that panel first appeared on the display. The Python check
matches the raw timings against all 42 accepted journal entries.
The comparison uses the middle pair for the median and the nineteenth
ordered sample for p95 in each group.

On 2026-12-16 Chromium 155.0.8059.84 with SwiftShader confirmed all
42 revisions of entity 1035 on both clients. The SHA-256 of
`door-timing.json` in `grenelle-two-client/geometry/q18/door-paired.j0Unkd`
was `abdf2d9499ce56fcbea748961f8adc37a86ecdc041217b7a348d769d6b302382`.

| Click to event (ms) | A median | B median | A p95 | B p95 | A worst | B worst |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First painted button label | 469.7 | 405.0 | 559.9 | 459.5 | 566.4 | 482.6 |
| Decoded authority | 62.0 | 46.4 | 82.0 | 86.1 | 104.4 | 97.3 |
| Changed panel submission | 165.9 | 144.3 | 200.4 | 188.6 | 212.7 | 222.1 |

The first callback saw no scene submission on 14 of 20 B clicks and
zero of 20 A clicks. Neither group had a reported pending paint. The
first measured text already gave the next action. Pairing openings
and closings separately within each four consecutive trials, B had
earlier text in 17 of 20 pairs. The median paired difference was
−76.2 ms. Authority p95 and the worst panel submission rose. Keep
the single callback limit. These measurements share one local
session and can include effects of the preceding trial. Timing
variation in delivery and presentation prevents attributing the
full difference to the change.
