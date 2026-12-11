<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Opening the Grenelle door while a visitor pushes against it

Two authenticated visitors join the same region from separate Chromium tabs. The walker reaches the mapped passage using keyboard controls. From the street, the walker holds the forward key against the closed leaf. A second visitor clicks the ordinary door button. The walker crosses and the operator closes the door. From the courtyard, the walker repeats the push. This time a two-second network outage isolates the walker while the operator opens the door. The walker keeps the key down through recovery and the return crossing. The operator makes the fourth and final change from their admission point. The shared door allows that player to operate it at a distance.

Each process runs on the same host. Both gateway addresses receive the S5 profile with 40 ± 10 ms one-way delay, 2% random loss on the QUIC UDP path and a 20 Mbit/s asset lane. During the second push a Linux input filter drops packets in both directions at the walker's gateway address. The operator uses the other address. Its session stays active and its durable open decision is read from the journal while the filter is installed. The receipts include kernel packet counters, the actual outage interval and both transport admissions as seen by the region. The two-second interruption in this experiment is a packet blackout. [Network fixture](../courtyard_door_network.py)

## Measuring a correction

The page and optional worker record the foot and door revision when each numbered input is first predicted. The region independently logs every consumed fixed substep with that input number, the actual leaf pose and the resulting foot. Every public WalkPose acknowledgement is checked against the same regional input when it arrives. The region normally consumes two substeps before publishing and clients can receive fewer updates. The second browser also records the positions it receives for the walker. Each local input that is simulated again after an acknowledgement retains its original door revision. The capture records which revision was actually passed to each replay. [First predictions and acknowledgement replay](route/door-network-observer.mjs) · [Stream from a replacement worker](route/check-door-observer-replacement.mjs)

**Original prediction error** is the horizontal distance from the foot recorded when the command was first issued to the foot that the region eventually calculated for that same command. It includes substeps between public acknowledgements. **Current prediction error** compares the local foot immediately before or after reconciliation to the eventual regional position at the local head sequence. During a queue backlog the head can be many commands ahead of the incoming acknowledgement. Neither quantity measures a rendered camera or a reference device's display latency.

For sustained agreement on newly predicted movement, take the first public acknowledgement in the final run of at least four distinct moving inputs covering at least 100 ms in which every original prediction is within 10 mm of its regional foot. The comparison starts once both the prediction and the regional simulation used the open state and the walker has received the revision. A cell with insufficient observations is reported as unqualified. The clocks used for cross-process times share the local host, and the outage receipt brackets its monotonic-to-wall-clock conversion. [Position and timing reduction](../check-door-network-trace.py) · [Reconciliation at the same head sequence](../check-door-reconciliation.py)


## Observations on Grenelle

The four trials used the same published manifest `2c4c9aab…` and the regional binary `68e69bc1…`. Across them the walker held eight uninterrupted key presses. The region consumed 1,101 moving inputs during these intervals. The walker's SDK received acknowledgements at 504 of those exact input numbers. Every received foot matched its separately logged regional position. The two clients saw the same door advance from revision 0 to 4. Both crossings completed in every visit.

| Predictor and transport | Moving inputs / public ACKs | Maximum original error, street / courtyard | Walker observed opening after network returned | Fresh moving predictions settled after network returned |
| --- | ---: | ---: | ---: | ---: |
| Page / WebSocket | 276 / 140 | 39.7 / 93.3 cm | 0.58 s | 1.84 s |
| Worker / WebSocket | 239 / 120 | 88.7 / 93.3 cm | 0.47 s | 1.53 s |
| Page / WebTransport | 274 / 120 | 11.7 / 70.0 cm | 2.15 s | 14.89 s |
| Worker / WebTransport | 312 / 124 | 42.0 / 93.3 cm | 1.96 s | 15.58 s |

The initial street push used ordinary S5 delay. The courtyard push included a measured outage of 2.03–2.04 s. For example, in the worker/WebTransport run the operator observed the new revision 86 ms after the durable decision. The cut walker saw it 1.96 s after the filter was removed. In the same run, on the earlier street crossing, the second browser first received a numbered position on the far side 2.05 s after the open decision, by which time the operator had closed the door again. Door state, remote walker position and the local correction each have their own arrival time. Each table row represents one visit on the shared host.

The distinction between old inputs and the current foot affects the next development decision. During the four courtyard crossings the region consumed 260 moving inputs against the open leaf. The walker received 115 acknowledgements at those exact numbers. Among these, 74 original predictions differed from authority by more than 10 mm. Immediately after replay, 23 local head positions still differed by more than 10 mm from the regional position for that head sequence. Using the newest replicated pose unconditionally for every replay would also have chosen the wrong panel state for 27 distinct commands on the WebTransport page and 24 in its worker.

Across 961 accepted acknowledgements, five measurements put a local head more than a metre from the older acknowledged foot. All five local heads agreed with the region to within 0.22 mm after replay when paired with the same head sequence. Across the four visits, selecting the newly observed open pose only in cases where the acknowledged input also used the open leaf would have selected the correct leaf in 1,777 recorded replay evaluations. WalkPose currently carries the input number and foot coordinates. This comparison used regional trace information unavailable in the client. It classifies leaf choices, without simulating a new predictor or proving behavior under a second toggle while commands are in flight.

The sender repeats up to the oldest 24 inputs within a pending window of 48. In the worker/WebTransport run there were 2.39 s between regional applications 6034 and 6035. Input 6035 could first enter that 24-input packet after the browser received an acknowledgement covering 6011. Its first sufficient acknowledgement arrived only 61 ms before the region applied 6035. In the page/WebTransport visit, 77 ms separated first eligibility and application of input 5911. To test that dependency, compare the present sender with delivery of a second bounded packet when more than 24 inputs are pending. Exercise loss and reversed packet order, retain the first accepted value for each number, and measure total bytes as well as restoration time. [Browser sender](route/prediction.js) · [Regional admission](../../paris/world/src/walk_steps.rs)

The local outputs include `queue-after-cut.json` for the release, admission and acknowledgement times, `reconciliation.json` in each trial for the two input indices at reconciliation, and `positions-par-commande.png` for the original prediction and regional foot at every plotted input. A negative control changed one replayed revision and a second moved a public foot by 15 cm. The raw-trace checker rejected each altered capture.

## Following a stalled input through the gateway

One additional worker/WebTransport visit enabled `osage_input_timing=trace` on the same regional binary. It is separate from the four table rows. During recovery there was a 1.761 s gap between consumption of inputs 6080 and 6081. The region recorded 103 walking substeps for this actor with an empty queue. The gateway continued receiving packets ending at 6080, including 157 such messages in the measured interval. Input 6081 was still outside the oldest 24 until a sufficient acknowledgement reached the client. That acknowledgement finished reconciliation 5.224 s after the network returned. Messages ending at 6082 appeared at the gateway at 5.266 and 5.278 s. The region admitted the new inputs at 5.295 s and consumed 6081 about 1.2 ms after admission. The gateway log is stamped after inbox dequeue. It establishes when a message became visible there, without separating client scheduling, transport retransmission and prior queuing.

Another gap in the same visit persisted for 1.387 s after input 6068 was eligible for transmission. The first matching gateway observation preceded regional admission by 0.98–26.84 ms, depending on which duplicate supplied the message. Its consumption followed admission by 1.55 ms. Capturing the client send timestamp in the next experiment would narrow the interval before gateway delivery.

The per-message evidence is in `worker-webtransport-ingress/queue-ingress.json`. To repeat the diagnostic, set `RUST_LOG=info,osage_input_timing=trace` when invoking the worker/WebTransport visit in a fresh directory. The two-packet admission regression exercises the existing regional receiver with packets delivered in reverse order, a retry after the missing prefix, and a conflicting duplicate. [Regional receiver and regression](../../paris/world/src/walk_steps.rs)

## Reproduce the four visits

Build the Paris server and the ordinary hosted page, worker and motion Wasm as in the [walking-contact trial](door-contact.md). Each run uses a fresh output directory, two real logins and a fresh door journal. Run these commands on Linux with the local Chromium, networking tools and user namespaces available.

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
manifest="$bench/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json"
for mode in page worker; do
  for transport in websocket webtransport; do
    trial="$bench/grenelle-door-network-repeat/$mode-$transport"
    python3 worlds/ville-paris/check-courtyard-door.py "$built" "$built/target/debug/paris-server" \
      "$manifest" "$trial" --collision "$mode" --s5 "$transport" || exit 1
    python3 worlds/ville-paris/check-door-network-trace.py "$manifest" "$trial" "$trial/audit.json" || exit 1
    python3 worlds/ville-paris/check-door-reconciliation.py "$trial" || exit 1
  done
done
```

The raw trials live in `bench/out/agent-roadmap/grenelle-door-network/`. In each directory, `network-trace.json` contains the predictor events, `network-client.json` the two tabs' controls and state histories, `region.log` the consumed inputs and durable decisions, and `network.json` the gateway, packet and timing evidence. The capture uses software rendering on a shared machine.

## Comparing one and two packets per send

The default browser repeats up to 24 consecutive pending steps. With `walk-send=two-packets`, the same sender offers a second packet for steps 25 through 48 whenever its queue has that many entries. It retries the oldest packet first. The operator uses the default sender throughout. The page and dedicated worker use the same movement code and the region uses the same FIFO in both arms.

The paired runner freezes the served application, worker, Wasm, observer and region before the first visit. It runs each page/worker and WebSocket/WebTransport pair sequentially, alternating which arm goes first across pairs. The network delay and loss settings are identical, with a fresh random realization for each visit. Each measurement on a given combination comes from one traversal. The recorder observes a native write per offered buffer, so a second offer also produces another instrumentation event.

Using the build and manifest variables above, run the matrix into a fresh directory on the same Linux host. The archived region used for both arms has SHA-256 `68e69bc155b94c1287d5e3a64432c3b7c0f96dee398cdf9c58ada1e8407cfbe0`. With a new build, set `server` to the locally built executable and retain its recorded digest.

```sh
server="$bench/grenelle-door-network/paris-door-network"
out="$bench/grenelle-door-resend-repeat"
python3 worlds/ville-paris/check-door-resend-matrix.py "$built" "$server" "$manifest" "$out"
python3 worlds/ville-paris/summarize-door-resend.py "$out" "$out/comparison.json"
```

For each arm, `walk-bytes.json` measures the serialized movement offered to the browser transport API. Its two-second window starts at confirmed filter installation. The count includes repeated inputs, protobuf envelopes and application stream framing. `network.json` carries independent IP counters in each direction on the gateway port. It also covers messages for other purposes and transport retransmission. `positions-and-latency.json` matches the two uninterrupted crossings to regional inputs and public acknowledgements. Sustained agreement uses the 10 mm criterion defined above. An empty agreement time means the captured acknowledgements did not qualify.

### Results on the mapped courtyard

Each arrow goes from one packet to the two-packet option. Both times start at confirmed network restoration. The first column of times ends when the region consumes the last moving command created before restoration. The second ends when fresh moving predictions reach sustained agreement at the same command number.

| Predictor and transport | Last old move applied (s) | Sustained agreement (s) | First two seconds of outage (walking bytes) | Whole captured visit (walking bytes) |
|---|---:|---:|---:|---:|
| Page / WebSocket | 1.03 → 1.20 | 1.34 → 1.47 | 31,724 → 50,152 | 1,230,697 → 1,351,311 |
| Page / WebTransport | 2.49 → 2.17 | 6.11 → 13.44 | 29,740 → 50,574 | 1,480,657 → 6,220,106 |
| Worker / WebSocket | 1.25 → 2.74 | 1.58 → 3.03 | 34,804 → 69,347 | 1,321,765 → 1,695,030 |
| Worker / WebTransport | 5.80 → 0.54 | 11.50 → 4.08 | 36,168 → 69,619 | 1,898,681 → 2,458,028 |

All eight qualified visits crossed from both sides with the key held. The region applied 2,226 moving inputs across the measured presses, including 1,035 with an exact public acknowledgement. Each visit retained both identities and completed four durable door changes. The walker blackout lasted 2.036–2.053 s.

For each variant, 24 inputs per configuration still needed an acknowledgement to become eligible for the original 24-input packet. The second packet offered all 96 before that acknowledgement. Of those, the region admitted 62 before it, compared with zero in the single-packet controls. In the fixed two-second windows the controls offered 24 distinct numbers and the candidates offered 48. The cost increased by 58–99% in those windows. Full-visit counts also include the approach. On page/WebTransport the control ran for 126.8 s and the candidate for 294.0 s, as measured between the first and last browser offers.

The captured series had 15 attempts. The four WebSocket runs used a 30 s approach deadline. After four WebTransport approaches timed out before the measured crossing, both WebTransport pairs were qualified with a 90 s approach deadline. An earlier page/WebTransport candidate that completed under the original deadline reached sustained agreement in 5.19 s. Its qualified counterpart took 13.44 s. One worker/WebTransport visit completed without native write instrumentation, and another was stopped during the approach while the probe was being fixed. The corrected worker probe checks a real Hello and walking intent before departure. Each pair used matching driver code, the same movement binary and the same geometry.

Keep the original sender as the default. With two packets the worker/WebTransport visit stabilized 7.42 s sooner, while the other three pairs stabilized later. The next experiment should test whether spacing retries of an unchanged suffix can preserve early admission with fewer offered bytes. Repeat paired trials in both orders per transport, beginning with the two WebTransport predictors. Compare fixed-duration bytes, time to apply the last old move and sustained agreement after restoration. Retain the FIFO, door-state and identity checks.

The raw attempts, write receipts, equal-input positions and kernel counts live in `bench/out/agent-roadmap/grenelle-door-resend/`. The qualified pairs are in `comparison.json`, the chronological attempts in `attempt-order.json` and the gateway/FIFO timing in `backlog-comparison.json`. [Paired runner](../check-door-resend-matrix.py) · [Native byte accounting](../check-door-walk-bytes.py) · [Comparison](../summarize-door-resend.py)

## Spacing retries of an unchanged second packet

With `walk-send=paced-suffix`, each send still offers the oldest pending packet first. The browser immediately offers the second packet when its first or last sequence changes. For an identical range it waits at least 100 ms since the previous offer. This interval uses the predictor's monotonic clock. Both experimental senders use the same 48-step queue and emit at most 24 steps per packet.

Run the following commands with the same build, region and manifest as the experiment above. The driver freezes the application and alternates the order on each WebTransport predictor. The page and worker each run immediate → paced, then paced → immediate. The native-write oracle pairs each predictor call with its serialized buffers and checks both endpoints and the retry interval. The opaque interval between the actual prefix write and the suffix write or return can straddle a deadline. The receipt records these ambiguous cases and its 0.2 ms clock tolerance.

```sh
out="$bench/grenelle-paced-suffix-repeat"
python3 worlds/ville-paris/check-door-resend-matrix.py "$built" "$server" "$manifest" "$out" --paced-suffix
python3 worlds/ville-paris/summarize-door-resend.py "$out" "$out/comparison.json"
```

### WebTransport results in both orders

Each row reads immediate → paced, including rows where the paced sender ran first. Times start at confirmed filter removal. A zero for the last old move means the region had already consumed every observed moving input from before restoration.

| Predictor and actual order | Walking bytes in first 2 s of outage | Of which suffix bytes | Last old move applied (s) | Sustained agreement (s) |
|---|---:|---:|---:|---:|
| Page, immediate first | 59,534 → 26,702 | 28,734 → 5,226 | 2.59 → 0.78 | 11.43 → 4.22 |
| Page, paced first | 50,637 → 32,599 | 22,653 → 6,459 | 2.56 → 2.75 | 11.33 → 10.97 |
| Worker, immediate first | 72,568 → 39,604 | 36,224 → 2,952 | 2.02 → 0.00 | 9.09 → 6.80 |
| Worker, paced first | 67,599 → 45,311 | 30,847 → 8,363 | 0.62 → 0.83 | 5.62 → 6.07 |

All eight attempts completed both crossings with the same door ID and four durable changes. The oracles matched 2,316 moving inputs to regional simulation and 1,048 of those inputs to exact public acknowledgements. Cut durations ranged from 2.033 to 2.061 seconds. Across the instrumented phases of the four paced visits, the predictor immediately offered all 430 changed ranges, skipped 1,881 unchanged repetitions and retried 348. The timing intervals straddled the 100 ms boundary in 60 decisions. These counts refer to application write offers. The number of distinct sequences offered over a two-second interval can exceed the instantaneous 48-input bound as acknowledgements move the window.

In the two paced page visits, all 24 affected commands still awaiting regional consumption at restoration entered the FIFO before the cumulative acknowledgement needed by the first packet alone. In the paced worker visit that ran first, 18 of 24 certainly preceded that acknowledgement and six timing intervals overlapped it. In the other paced worker visit, none of the affected inputs still awaited regional application at restoration. A post-restoration lead cannot be measured there. [Input admission oracle](../check-door-suffix-admission.py)

The paced sender reduced offered walking bytes by 33.0–55.1% in both orders on both predictors compared with unconditional second-packet retries. The worker's sustained agreement was 2.29 s earlier in one order and 0.45 s later in the other. Keep pacing available for experiments. Compare it directly with the default single packet on both transports before changing the default. The paired measurements, attempt order, source hashes and per-command timing bounds are under `bench/out/agent-roadmap/grenelle-paced-suffix/` in `comparison.json`, `paired-trials.json` and `overview-suffix-fifo.json`.
