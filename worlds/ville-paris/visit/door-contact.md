<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Walking against the courtyard door

For movement under latency and packet loss, the [two-visitor S5 trial](door-network.md) pairs pre-correction positions with both the regional substeps and the acknowledgements each browser actually receives.

The live trial uses the populated courtyard manifest and the fixed-step Paris region. A signed-in visitor walks from the bridge to the passage using the ordinary keyboard controls. A second signed-in visitor observes the same panel and its revisions. Run each movement predictor against a fresh region and journal.

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
manifest="$bench/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json"
for mode in page worker; do
  python3 worlds/ville-paris/check-courtyard-door.py "$built" \
    "$built/target/debug/paris-server" "$manifest" \
    "$bench/grenelle-door-collision/$mode" --collision "$mode"
done
```

The probe derives the horizontal axes from the four corners of each authored door pose. Across the interior of a panel face the centre of a visitor with a 0.30 m capsule should stop 0.3225 m from the centre plane of the 0.045 m leaf. The test pairs each dated regional acknowledgement with the position the predictor actually produced for that sequence, before reconciliation. For the worker it observes the running production bundle through the debugger, then removes its breakpoint before recording. No replacement worker or simulated network messages are used.

The visitor pushes toward the closed street face, opens the door and crosses the threshold. From inside, the visitor pushes sideways onto the open leaf, returns to the middle of the passage, closes the door and pushes back toward the street. In the final stage the visitor reopens the door, stops inside the future closing volume and closes it. Before closing, the probe releases the controls and waits for a real region acknowledgement of four new zero-input steps. It records the stationary position across the state change and requires a keyboard step out to free space on both the predictor and the authority. The authenticated reader independently confirms revisions 0 through 4. The final journal records exactly four accepted requests from one writer.

`door-contact.json` preserves the matched sequence numbers, raw three-dimensional predicted and confirmed positions, distances in the panel's horizontal basis and the stationary/escape samples. `door-states.json` binds the observations to the durable journal, manifest, actual movement Wasm and parsed prediction script. The scope is a rigid leaf at its two authored endpoint poses. The measurements concern the visitor's capsule in an authenticated shared visit. [Live audio during opening, crossing and closing](live-courtyard-audio.md)

## First regional build

| Prediction path | Matched input/ACK pairs, street / open leaf / court | Terminal centre-to-plane distance, same order | Greatest horizontal difference over the three approaches |
| --- | ---: | --- | ---: |
| Page | 60 / 60 / 60 | 0.322502 / 0.322499 / 0.322501 m | 1.31 mm |
| Worker | 60 / 61 / 61 | 0.322502 / 0.322505 / 0.322501 m | 4.09 mm |

The last predicted and acknowledged coordinates agreed in each pair of terminal observations. Closing on a stationary actor at 0.086396 m (page) or 0.089213 m (worker) from the plane preserved its position. Keyboard movement then reached 0.692944 m and 0.719091 m on that same side. Each run had two authenticated sessions and the same logical door across all five revisions. On the earlier regional binary the visitor continued from −0.648 m to +2.176 m during the closed-door push; the oracle rejected that control.

The three trials are in `bench/out/agent-roadmap/grenelle-door-collision/`, under `browser-page/`, `browser-worker-final/` and `prior-region-page/`. Both positive trials used regional binary SHA-256 `7b7dcc5d149c1f2c993102bbbc90d6d025e92bfefe6c44b38e4edcd6ff729920` and movement Wasm `3a0565ad67af6b887bbf473f1166d15c91e32ba43b65fe684b8a87016ec506b6`. The running worker's script matched the HTTP body's SHA-256 `776d9878894fa7016a796c4136ccbbb3081d29fa9f9773002bb6c661e81826ff`. The `door-states.json` digests were `d348d965619b9d7586a9e364fac6079714134aae9ef607b492a62ec6b1ea28ef` for the page and `200c22bb3f44dc5ba949348aa805681e1c2038fb21ac640d46cf804bb5d0c97d` for the worker.

## Qualified regional build

After the regional journal and contention fixes, the same browser steps ran on the frozen `paris-door-qualified` binary, SHA-256 `b45129f4ab3132ef9fc2d302908cb7378104fd5dcc17ca7fd313d97a262fa23f`. Both positive runs used the same movement Wasm and parsed prediction scripts as the first build. An independent reader received revisions 0 through 4, and each final journal contained the four operations.

| Prediction path | Matched input/ACK pairs, street / open leaf / court | Terminal distance, same order | Greatest horizontal difference |
| --- | ---: | --- | ---: |
| Page | 60 / 56 / 61 | 0.322495 / 0.322504 / 0.322497 m | 3.19 mm |
| Worker | 61 / 60 / 60 | 0.322499 / 0.322499 / 0.322498 m | 6.23 mm |

Closing on the resting actor preserved its position 0.093230 m (page) and 0.109722 m (worker) from the plane. Voluntary movement away from the sheet reached 0.746436 m and 0.646284 m. The receipts in `bench/out/agent-roadmap/grenelle-door-collision/qual-page/` and `qual-worker-2/` have `door-states.json` SHA-256 digests `b45dcecf8ac1d04e0e36993a74c36b99cefc3c90fb809343b6754e58f4457100` and `31d49c60cdbc2d1e7d4960af3277096bf89a9ec8311b3845218b20e8f7839ee4`.

The diagnostic in `qual-worker/` completed all three wall pushes. It correctly refused to certify the stationary close. The probe had started its observation while the final key release was still in flight: the regional response for earlier inputs 7033–7035 advanced the actor by 0.070 m, while the predictor's idle steps 7054 onward already stood at the destination. The repeat records an acknowledged idle sequence before issuing the close. The separate live audio measurements used the first regional binary, as identified in their own receipt.

## Operating the door from the second visitor

Use the same built assets and manifest as above. Rebuild the [walking Worker](route/worker.md#reproduce) for the checkout under test. Run each mode with an empty output directory.

```sh
for mode in page worker; do
  python3 worlds/ville-paris/check-courtyard-door.py "$built" \
    "$built/target/debug/paris-server" "$manifest" \
    "$bench/grenelle-door-operator/$mode" --collision "$mode" --observed-recovery || exit 1
done
```

The walker selects `walk-recovery=observed` and follows the original route from the bridge. Only the second authenticated visitor operates the door. The two tabs use distinct SDK sessions on one local WebSocket server. The first draw of each revision records the Three.js leaf angle, hinge, camera position and latest replicated walker pose. Match these records to the writer's accepted requests and durable journal entries by revision. Require the two clients to see the same owner epoch and state. The camera must be within 60 mm of the confirmed feet plus 1.65 m at each stationary toggle. The draw timestamp follows the renderer call and does not measure screen presentation.

The two runs under `bench/out/agent-roadmap/door-service-7Eh94t/` used manifest `2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432`. The table lists the four revisions in order, opening and closing twice.

| Predictor | Matched steps on street / open leaf / court | Applied sequence on first draw | Replica to first draw (ms) | Operator receipt minus walker replica (ms) |
|---|---|---|---|---|
| Page | 59 / 60 / 60 | 5743 / 6321 / 6555 / 6677 | 76.7 / 53.4 / 30.1 / 52.6 | 34.8 / 14.7 / 36.3 / 10.8 |
| Worker | 55 / 61 / 59 | 5993 / 6701 / 6965 / 7121 | 95.3 / 120.7 / 47.4 / 26.3 | −7.8 / 19.3 / 16.0 / 27.2 |

The writer's receipt preceded the walker's replica once and followed it seven times. Neither callback order is required. The camera error stayed below 0.001 mm in all eight stationary observations. Rechecking the serialized traces rejected independent changes to the request ID, component revision, leaf angle and camera coordinates in each mode. The captured files are `door-recovery.json`, `door-states.json`, `door-contact.json` and `journal.json`. These first runs used the separate post-run audit `recovery-audit.json`. The runner now includes the audit under `observed_recovery` in `door-states.json`.

The earliest action occurred thousands of steps after admission. This establishes normal contact and replication with the option enabled. The initial 48-step window had already elapsed. These runs cannot establish the behaviour of a large correction during a service-driven close.

## Starting at the threshold

The [first-history check](../../../knowledge/oracles/door-recovery.md#first-history-against-paris) combines the Paris service and a second visitor with a controlled interruption of walking offers in the browser. The temporary manifest `4f16a842ef53e43024b5872611a11bfa8e82a307c3fa3210cd938c58a7bb0b7e` changes the arrival and removes patrols. A courtyard passer can otherwise occupy the intended arrival and send the walker to another spiral candidate. Check the actual spawn before opening the door.

The walker started at −340 mm along the leaf normal. The operator closed at applied sequence zero with the display at +780 mm after 48 pending steps. On ordinary retransmission, Paris stopped the walker at −322.50 mm. The correction held the display at +325.51 mm until the operator reopened the door. Each run ended with a fourth action closing the door. All sixteen actions matched the operator's journal.

| Predictor | First positive confirmation | First active correction | Minimum clearance (mm) | Hold sampled (ms) | Time to within 1 mm after opening (ms) |
|---|---:|---:|---:|---:|---:|
| Page | 2 | 22 | 3.005 | 311.9 | 507.2 |
| Worker | 2 | 18 | 3.005 | 305.6 | 498.2 |
| Page | 48 | 48 | 3.006 | 311.1 | 481.6 |
| Worker | 48 | 48 | 3.006 | 312.7 | 529.0 |

The first two runs delivered intermediate confirmations. The last two dropped volatile snapshots until step 48. Activation is the first successful recovery decision in each predictor. Timing varies with the browser frame schedule. The page samples the latest display at animation frames. These runs leave the rendered camera and the effect of an actual transport interruption unmeasured.

## Rendering the first correction

Run the [threshold check](../../../knowledge/oracles/door-recovery.md#camera-during-the-first-history) with `--render`. The real visit loaded the district and rendered the replicated leaf in Chromium with SwiftShader. The in-memory test bundle faces the doorway, skips idle steps before the first key press and records the camera world matrix after each draw. The same browser gate controls delivery as above.

The first Worker trace exposed a failure with intermediate confirmations. The camera followed the predicted display exactly, but the display reached +235.81 mm while the door was closed, 86.69 mm inside the physical clearance. Small corrections decayed before the 180 mm trigger. By step 32 the sweep started inside the leaf's exclusion zone. The deterministic two-step replay in `check-door-motion.mjs` reproduced a full crossing. With the new trigger for a closed door and open history, that replay held at 325.50 mm on both sides.

| Predictor | First confirmation / activation | Draws | Closed draws | Hold (ms) | First open draw to convergence (ms) |
|---|---:|---:|---:|---:|---:|
| Page | 2 / 2 | 33 | 8 | 427.4 | 1270.0 |
| Worker | 2 / 2 | 33 | 8 | 308.2 | 660.1 |
| Page | 48 / 48 | 41 | 13 | 591.9 | 798.5 |
| Worker | 48 / 48 | 28 | 9 | 427.4 | 554.6 |

All 135 camera translations matched displayed feet plus 1.65 m. Minimum clearance during revision 2 was 3.006 mm. Changing eye error, leaf angle, clearance or draw calls independently in each trace caused sixteen rejections. Frame intervals vary with software rendering. A Worker can publish multiple updates between renders, so the 180 mm limit on one prediction update does not bound movement between rendered images.

Taking absolute differences along the panel normal from each rendered image to the next, including the first image of revision 3, the page peaked at 180.0 mm in both runs. The Worker peaked at 309.0 mm with intermediate confirmations and 365.6 mm with grouped delivery. These are observed image-to-image distances during reopening, without a deliberate rendering pause.

## Reading one correction per frame

Run the [rendering pause trial](../../../knowledge/oracles/door-recovery.md#rendering-pause) with and without `--pause`. At reopening, the page skips its animation loop for at least 650 ms while the simulation and session continue. Each comparison uses neutral input during correction. The peak is the maximum absolute difference in camera position along the door normal between consecutive images through revision 3, including the transition from revision 2.

Before the change the Worker received `poseRead` as soon as its message reached the page. During pauses of 656.8 and 665.7 ms it spent nearly the entire 648 mm offset. Both first reopened images already met the 1 mm convergence criterion. The ordinary page took one correction step when drawing resumed. Returning the Worker acknowledgement when the frame reads the swept point preserves that same limit across a rendering pause.

| Predictor | First confirmed step | Pause after change (ms) | Steps confirmed in pause | Peak before → after (mm) | First open draw to convergence after change (ms) |
|---|---:|---:|---:|---:|---:|
| Page | 2 | none | — | 180.0 → 180.0 | 761.7 |
| Worker | 2 | none | — | 309.0 → 180.0 | 1156.0 |
| Page | 48 | none | — | 180.0 → 180.0 | 764.0 |
| Worker | 48 | none | — | 365.6 → 180.0 | 828.3 |
| Page | 2 | 662.0 | 38 | 180.0 → 180.0 | 613.7 |
| Worker | 2 | 1593.0 | 92 | 648.0 → 180.0 | 1066.0 |
| Page | 48 | 652.6 | 38 | 180.0 → 180.0 | 837.9 |
| Worker | 48 | 818.7 | 42 | 648.0 → 180.0 | 1240.0 |

The eight corrected runs contained 299 draws. The verifier rejected both original paused Worker traces and twelve altered pause records. SwiftShader scheduling determined when a frame could resume, so the actual pauses differed. Settling times exclude the pause. The comparison measures a stationary correction in the opt-in mode. Fresh walking input can add movement. A door closing again while a swept point is still unread remains a separate case.

## Closing again with an unread Worker pose

Run the [second closure trial](../../../knowledge/oracles/door-recovery.md#closing-again-before-resumption) with `--render --reclose`. During the pause the operator closes the door again. The first failing Worker run held a camera station of +325.51 mm before the pause, then drew the unread +145.51 mm point against the closed leaf. Its 180 mm correction was within the frame limit but crossed the clearance boundary.

The page now checks the unread segment against its current leaf before consuming a swept pose. If the leaf shortens that segment, the page returns the displayed point to the Worker. Only the visual correction changes. A second set of trials lets the camera advance during revision 3 before pausing, so the leaf closes over an already overlapping capsule. These runs test holding that position until the next opening.

| Predictor | First confirmation | Pre-pause station (mm) | Unread offer (mm) | Pause (ms) | Steps confirmed | Revision 5 to convergence (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Worker | 2 | 325.50 | 145.50 | 663.6 | 40 | 597.0 |
| Page | 2 | 325.51 | — | 663.5 | 38 | 626.0 |
| Worker | 48 | 325.51 | 145.51 | 652.5 | 40 | 642.4 |
| Page | 48 | 325.51 | — | 664.3 | 42 | 563.6 |
| Worker | 2 | 145.51 | −34.49 | 660.9 | 40 | 555.9 |
| Page | 2 | 145.50 | — | 662.7 | 38 | 516.5 |
| Worker | 48 | 145.51 | −34.49 | 661.0 | 40 | 599.7 |
| Page | 48 | 145.51 | — | 663.9 | 40 | 528.9 |

The eight corrected traces contained 427 draws. During revision 4 the largest change from the last pre-pause station was under 0.002 mm. All 48 actions matched the service journals. Replaying the original failure, moving either the first or last resumed station by 5 mm in each trace and removing the offered movement in each Worker trace produced 21 rejections. These runs use neutral commands during recovery and browser-controlled delivery over loopback WebSocket.

## Interrupting the walker's WebSocket

The [S5 threshold runner](../../../knowledge/oracles/door-recovery.md#s5-websocket-interruption) moves the interruption into the kernel. Both WebSocket clients reach one Paris gateway through a 40 ms one-way delay with 10 ms jitter. Only the walker loses packets in both directions. The outage covers all 48 predicted inputs and the operator's confirmed close. It lasts at least two seconds and depends on the rendering and action schedule. The page and Worker leave the SDK transport running.

| Predictor | Second closure | Outage (ms) | Dropped to / from gateway | Restore to first regional step (ms) | Close delivery to first positive pose (ms) | First open draw to convergence (ms) |
|---|---|---:|---:|---:|---:|---:|
| Worker | none | 3631 | 16 / 5 | 1115.5 | 187.3 | 626 |
| Page | none | 4391 | 9 / 5 | 292.4 | 29.1 | 550 |
| Worker | outside | 4133 | 16 / 5 | 760.0 | 302.1 | 610 |
| Page | outside | 5002 | 10 / 5 | 4705.0 | 559.9 | 541 |
| Worker | overlapping | 3598 | 16 / 5 | 1172.0 | 189.8 | 605 |
| Page | overlapping | 4016 | 11 / 4 | 445.9 | 46.7 | 487 |

The six runs recorded 517 draws and 288 regional steps in the first histories. Two consecutive 24-command SDK offers carried forward motion along the threshold normal. For each controlled actor the fixed-walk trace recorded sequences 1 through 48 exactly once in order with the panel closed. Every regional foot matched the confirmed contact within 1 mm. Both predictors started correction at sequence 2. Minimum clearance across revision 2 draws ranged from 2.999 to 3.005 mm. During the second closure the pre-pause position held within 1 mm even when the panel overlapped the capsule.

The first closed image of the ordinary page run already showed sequence 24. Delivery of revision 2 preceded the first positive pose by 29.1 ms. The test checks the actual door callback at sequence zero, then compares the first closed draw to the last open one. Requiring a separate zero-sequence image incorrectly rejected an earlier run at sequence 6. Eighteen altered browser receipts and 24 regional log fixtures with missing, duplicated, open-panel or premature steps were rejected.

The first regional step followed removal of the loss rule by 292.4–4705.0 ms. This includes TCP recovery and service scheduling. The measurements do not separate those costs. Settling times begin at the first draw of the final opening. They exclude the network interruption and the wait for the first command. The local receipts are `ordinary.jsonl` and `full-reclose.jsonl` under `bench/out/agent-roadmap/threshold-s5-TMQEmC/`.

## Interrupting WebTransport at the threshold

The [S5 WebTransport trial](../../../knowledge/oracles/door-recovery.md#s5-webtransport-interruption) uses the same fixed walker, camera and two-packet sender as the WebSocket trial. The UDP queue adds 2% random loss. Both visitors reported WebTransport. The parent now restores the walker path once the two-second minimum has elapsed and the journal contains revision 2. Earlier runs waited for the operator's rendering loop to process the receipt. Two failed approaches recorded a new session 3 and actor 1006 instead of session 1 and actor 1004. Skipping intermediate approach draws did not prevent that replacement. The final runs draw the entire approach. A replaced actor fails the continuity check.

Times below are milliseconds from removal of the loss rule. The pairs refer to packet endpoints 24 and 48. Gateway times measure the first observed arrival for each endpoint. Admission measures the first queue extension covering that command. An early suffix can be discarded until a prefix arrives.

| Predictor | Second closure | Outage (ms) | Full SDK offers | Gateway arrivals | First gateway (ms) | First admission (ms) | First applied step (ms) |
|---|---|---:|---|---|---|---|---:|
| Worker | none | 2077 | 162 / 138 | 89 / 112 | 923 / 906 | 971 / 972 | 979 |
| Page | none | 4388 | 206 / 182 | 129 / 145 | 136 / 138 | 138 / 172 | 141 |
| Worker | outside | 2025 | 106 / 82 | 34 / 73 | 110 / 107 | 122 / 122 | 123 |
| Page | outside | 5351 | 288 / 265 | 94 / 98 | 892 / 893 | 921 / 921 | 925 |
| Worker | overlapping | 2037 | 152 / 128 | 86 / 118 | 772 / 772 | 786 / 787 | 788 |
| Page | overlapping | 4717 | 226 / 218 | 58 / 56 | 664 / 665 | 696 / 696 | 699 |

The SDK counts stop at the snapshot requested by the first acknowledgement. The gateway counts include later packets through the tick containing command 48. The trace cannot identify which copy of a repeated offer reached the gateway. In two Worker runs endpoint 48 arrived first. All six histories applied steps 1–48 exactly once in order. The first public acknowledgement and recovery activation were at step 2 throughout. The 359 rendered images held 2.998–3.005 mm minimum clearance during revision 2. The largest displacement during the second closure was under 0.005 mm, including overlap. Convergence after the final opening took 535–888 ms.

Two fresh WebSocket controls using the journal trigger applied the first step after 484 and 4973 ms. These small samples have different outage durations and rendering schedules. They do not establish which transport is faster. Local receipts are `standard.jsonl`, `standard-reclose.jsonl` and `ws.jsonl` in `bench/out/agent-roadmap/threshold-quic-tSyrWE/`. The directory also retains two failed traces for investigating session replacement.

## Arriving after session replacement

A 13 s WebTransport cut expired the walker while a second visitor closed the door. In both initial runs the replacement capsule penetrated the closed leaf by 257 mm. The first image agreed with the server. Admission had accepted supported ground without checking the door.

After checking the current leaf at each candidate, both the page and Worker first displayed the new grant at station +1.608 m with the closed leaf at revision 2. Each new actor started at input zero and stayed within 1 mm of its grant for 48 neutral steps despite the held forward key. A fresh reverse command moved the actor. These runs check replacement, separately from delivery of pending steps to a retained session.

### Reopening during the outage

The operator committed revisions 2 and 3 before restoration in both WebTransport runs. The first replacement image showed revision 3 at −90°. The server chose station −0.065 m again. This time the capsule cleared the open leaf by 1.403 m. Checking against revision 2 would have rejected the same candidate.

| Door at replacement | Predictor | Cut (ms) | Idle frames through acknowledgement 48 | First step after restoration (ms) |
|---|---|---:|---:|---:|
| Closed | Worker | 13031 | 11 | 1889 |
| Closed | Page | 13048 | 13 | 1308 |
| Reopened | Worker | 13048 | 12 | 1086 |
| Reopened | Page | 13044 | 14 | 1553 |

Replaying the four receipts checked all 50 frames against the grant within 1 mm and all 192 neutral steps had been checked at the region. The verifier rejected both original overlaps and five changes to each passing receipt individually (reused grant, non-neutral history, invisible leaf, stale revision, 10 mm final drift). Local receipts are `first.jsonl`, `fixed.jsonl` and `open.jsonl` in `bench/out/agent-roadmap/threshold-replacement-NKd7q2/`.

### Grant loss in the shorter control

The two-second minimum does not bound the outage. The gate waits for a predicted approach and a durable closure. In the first two repeats, one Worker retained the session and two trials timed out awaiting contact at station +1.608 m. Those two timeouts lacked grant records.

A third run recorded actor transitions and the actual cut on failure. The Worker retained actor 1004 across 2,400 ms and passed all 48 steps with 47 draws. The page lost its grant while waiting for the replicated closure. Its cut lasted 6,036 ms and the revocation occurred 8,981 ms after the initial grant. These durations use different origins. The evidence does not establish a transport timeout threshold or a predictor effect. The retained-session command exited nonzero. See `retained3.jsonl` and `retained3.log` beside the replacement receipts.

### Matched WebTransport outages

The [independent predictor runs](../../../knowledge/oracles/door-recovery.md#matching-outage-durations) alternated the order of the page and Worker. The actual cuts differed by at most 40 ms per pair. Each cell gives the cut duration followed by the outcome and its delay from restoration, all in ms. For a retained grant the event is application of step 1. For a failed run it is the browser's revocation callback.

| Pair | First | Page | Worker |
|---|---|---|---|
| 1 | Worker | 6044 revoked +571 | 6067 revoked +1138 |
| 2 | Page | 6049 applied +878 | 6060 revoked +806 |
| 3 | Worker | 6038 revoked +604 | 6035 revoked +790 |
| 4 | Page | 6040 revoked +587 | 6079 revoked +871 |
| 5 | Worker | 5046 revoked +2394 | 5035 applied +937 |
| 6 | Page | 5067 applied +1047 | 5031 applied +958 |

Eight retention commands failed, seven of eight around 6 s and one of four around 5 s. All four retained runs passed the contact oracle across 192 regional steps and 232 draws. The same duration can yield either outcome. These observations cannot establish a timeout threshold or a predictor advantage.

In pair 4 Chromium rejected the walker's WebTransport closed promise with WebTransportError at +574 ms on the page and +859 ms in the Worker. Explicit client close calls came later at +588 and +860 ms. No walker input was observed at the gateway by the failure report. In pair 6 the gateway instead saw the first post-cut input at +1019 and +932 ms. This orders the callbacks without identifying why the browser lost the connection.

Local files are `equal1` through `equal6` with `-page` and `-worker` suffixes in `bench/out/agent-roadmap/threshold-replacement-NKd7q2/`. For pair 1 the failed grant timeline was taken from the browser error and aligned with the unfinished cut. Structured reports start at pair 2. Gateway observations start at pair 3 and both browser contexts report transport events from pair 4.

### Following spontaneous reconnection

The [follow mode](../../../knowledge/oracles/door-recovery.md#following-spontaneous-reconnection) keeps the operator connected and the door closed at revision 2. Unlike the deliberate 13 s replacement, the initial forward key is released as soon as the 48-step history fills. A retained session still has to apply that history. If the browser loses the transport first, the new actor must start at zero and send 48 neutral steps.

Five replacements passed. The times below are milliseconds from network restoration, except for cut duration. Frames count the new actor's first image through the first displayed acknowledgement covering step 48.

| Run | Predictor | Cut | Revocation | New grant | First image | First regional step | Frames |
|---|---|---:|---:|---:|---:|---:|---:|
| 1 | Worker | 6034 | 744 | 3048 | 3093 | 3129 | 19 |
| 1 | Page | 6038 | 580 | 3126 | 3207 | 3220 | 21 |
| 3 | Page | 5043 | 1651 | 3421 | 3493 | 3564 | 16 |
| 4 | Worker | 6049 | 680 | 2779 | 2846 | 2882 | 24 |
| 4 | Page | 6041 | 660 | 2413 | 2443 | 2501 | 28 |

The original gateway session departed before the new grant. No old input reached the gateway. All 108 replacement frames and 240 regional steps agreed with the fresh grant within 1 mm. Each new capsule cleared the leaf by 1.286 m. In run 4 a forward keydown on the first frame without a grant remained unconsumed. Camera translation stayed fixed across all 50 Worker and 37 page waiting frames. After acknowledgement 48 the test released that key and requested reverse movement. The Worker moved 163 mm and the page 93 mm.

Two Worker runs retained their grants at 5033 and 5048 ms. Both passed the original 48-step contact test. The page cut paired with the first reached 5262 ms, outside the 100 ms tolerance. Discard that page trial. Its rejection exposed a cleanup race. The runner now gives Node a chance to close its children before removing temporary files. A separate 2000 ms target rejected a 4768 ms cut and left no browser or temporary profile.

Local receipts are `follow1` through `follow4` in `bench/out/agent-roadmap/threshold-replacement-NKd7q2/`. Run 1's transport ordering was checked offline against its recorded events. Later runs checked it inline. Only run 4 includes the keydown during the wait.

### Matching connection attempts to grants

Repeat the [recovery trials](../../../knowledge/oracles/door-recovery.md#identifying-the-successful-connection)
with the isolated S5 runner and WebTransport. Use `--predictor worker --follow`
with `--cut-ms` 4000, 5000 or 6000. Use `--predictor page --replace --reopen`
for the deliberate 13 s outage. Below, times other than the cut duration
are milliseconds from restoration. The join and input columns refer to
the session carrying the final grant. Receipts are under
`bench/out/agent-roadmap/threshold-attempts-*/result.jsonl`, using the
local Paris server with digest prefix `82c749640f`.

| Run | Predictor | Cut ms | Outcome | Attempt | Ready | Joined | Grant | First input |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| c1qY1m | Worker | 4055 | Retained | 1 | −8987 | −8921 | −6562 | 977 |
| 4rNTVi | Worker | 5047 | Replaced | 2 | 3638 | 3707 | 4193 | 4282 |
| Ksem9f | Worker | 6048 | Replaced | 2 | 2445 | 2547 | 2825 | 2898 |
| 9iNWSp | Page | 13059 | Replaced | 3 | 1437 | 1500 | 1781 | 1867 |

On the page, attempt 2 failed 1,176 ms before restoration. Attempt 3
started 1,007 ms before restoration and became ready afterwards. The
new grant therefore used the third attempt. A Worker-local counter in
an earlier probe restarted at one on replacement. The page now numbers
all attempts across Worker lifetimes. Exclude that preliminary probe
and the 2,000 ms page trial that lasted 4,494 ms.

The retained history reached 48 applied commands. The three fresh
sessions each completed 48 neutral steps, two against a closed door
and one after reopening. Rechecking the four receipts reproduced all
connection numbers and offsets. These runs exercise a single regional
server and do not establish recovery across a change of authority.

### Door transfer during walker loss

Add `--transfer-door` to the isolated WebTransport S5 runner with
`--follow` or `--replace`. Use a fresh journal and ledger for each
trial. After the operator opens the door, start a second Paris process
named `bank` on loopback. Keep both clients on `courtyard` and enable
the same-host door action relay on both regions. Drop walker traffic
only. After the operator closes the door, transfer ownership at epoch 1
while the walker is still cut off. Retry only a destination that has
yet to acknowledge the snapshot. Check the entire door record and
manifest across transfer, including identity and receipt history.

The operator waits for replicated epoch 2 before requesting the next
edit. Require revisions 1 and 2 in the source log, 3 and 4 in the
destination log and all walking steps at the original gateway. Compare
the region and epoch on all four confirmations with the rendered
sequence. A retained stream can carry the prior closure before the
transferred state arrives. Count such frames separately and reject
them at or after acknowledgement of step 48. A replacement must
observe the transferred owner from its first closed or reopened frame.
Reject any subsequent reversal of revision or authority. On a frame check failure, retain standard error for the ordered `failed_authority_frames` tuples (time, revision, owner, epoch, applied sequence).

The local receipts are `bench/out/agent-roadmap/threshold-attempts-*/result.jsonl`.
Transfer time is the observation of the committed record relative to
the beginning of loss. First step is measured from restoration.

| Run | Predictor and flags | Cut ms | Transfer ms | Granted attempt | First step ms | Result |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| QDM2WF | Worker follow 4000 | 4038 | 2115 | 1 | 1280 | Retained |
| YvKXhY | Worker follow 4500 | 4537 | 3489 | 1 | 1332 | Retained |
| QTrxtU | Worker follow 6500 | 6541 | 1833 | 2 | 3017 | Replaced, closed |
| aG1x5N | Page replace and reopen | 13046 | 2388 | 3 | 1227 | Replaced, open |

Door 1003 kept its identity. The two retained sessions applied 48
commands each. The two fresh sessions each applied 48 neutral steps.
The final frame checker replayed all four receipts with zero pending
source closures. A preliminary 4 s run failed a stricter assertion
requiring epoch 2 on every frame from revision 2. Its frame sequence
was unavailable after failure, so the cause is unresolved. The
source-closure case is covered by a synthetic control. The exercise
transfers the door only. Walker authority remains at the source.
