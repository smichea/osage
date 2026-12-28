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

## Comparing the default packet directly with the paced suffix

`--default-paced` runs sixteen authenticated visits. For each page/worker and WebSocket/WebTransport combination, the walker first uses the default sender and then the paced suffix (AB). A fresh pair repeats them in reverse order (BA). The operator always uses the ordinary sender. The default walker opens the ordinary URL without a `walk-send` parameter. All cells share the frozen served application, worker, server, manifest, driver and four auditors. Each physical approach has the same 90 s per-waypoint deadline.

```sh
out="$bench/grenelle-default-paced-repeat"
python3 worlds/ville-paris/check-door-resend-matrix.py "$built" "$server" "$manifest" "$out" --default-paced
python3 worlds/ville-paris/summarize-door-resend.py "$out" "$out/comparison.json"
```

The fixed two-second window measures bytes offered by the walking client at the browser transport API. In `suffix-admission.json`, the prefix-locked population contains commands still unapplied when the filter was removed whose sequence also needed a later cumulative acknowledgement to enter the first packet. The admission oracle compares the arrival in the regional FIFO with delivery of that acknowledgement. It records overlapping clock bounds separately. Each successful visit also records the operator's four durable revisions, the two gateway sessions, travel through both sides, and the public acknowledgements actually received by the walker. The per-attempt wall times and file hashes are in `paired-trials.json`; a failed first attempt stays in a separate directory even after a successful retry.

### Direct default-to-paced results on the mapped courtyard

Each row reads default → paced. AB ran the default first and BA ran the paced sender first. Both times start at confirmed filter removal. The final column counts commands that certainly reached the regional FIFO before their prefix acknowledgement, out of all commands still unapplied and blocked by the first-packet window at restoration. A dash means that population was empty.

| Predictor / transport / order | Walking bytes in first 2 s of outage | Last old move applied (s) | Sustained agreement (s) | Early FIFO / eligible |
|---|---:|---:|---:|---:|
| Page / WS / AB | 29,820 → 38,099 | 0.95 → 0.55 | 1.19 → 0.93 | 0/24 → 24/24 |
| Page / WS / BA | 25,564 → 30,692 | 1.09 → 0.62 | 1.39 → 0.99 | 0/24 → 24/24 |
| Page / WT / AB | 20,832 → 30,281 | 0.00 → 0.60 | 8.27 → 5.92 | — → 24/24 |
| Page / WT / BA | 24,056 → 32,255 | 0.00 → 0.86 | 3.04 → 5.57 | — → 24/24 |
| Worker / WS / AB | 35,964 → 44,455 | 1.30 → 0.82 | 1.54 → 1.10 | 0/24 → 24/24 |
| Worker / WS / BA | 36,708 → 44,679 | 1.00 → 1.27 | 1.28 → 1.60 | 0/24 → 11/24 |
| Worker / WT / AB | 37,256 → 44,167 | 6.26 → 0.68 | 12.68 → 4.94 | 0/24 → 20/24 |
| Worker / WT / BA | 36,960 → 45,203 | 2.93 → 2.42 | 8.57 → 8.91 | 0/24 → 17/24 |

Across the sixteen qualified visits, the oracles matched 4,297 moving inputs to the regional steps and 2,022 to exact public acknowledgements. The walker blackouts lasted 2.031–2.064 s. Both visitors kept their distinct sessions, crossed or operated the same door (1035), and observed the final closed revision 4. One additional page/WebSocket attempt ended after 33.66 s during a local SDK module import, before the measured presses. Its receipt remains in `page-websocket-ab-single-attempt-1/`. The immediate retry used the same stage.

The paced sender offered 18.6–45.4% more walking bytes during the fixed outage window in every pair. The regional FIFO admitted 168 of 192 eligible commands before the prefix acknowledgement, 23 after, and one within overlapping clock bounds. In the controls, all 144 eligible commands arrived after that acknowledgement. The paced sender immediately offered 820 changed suffixes, skipped 1,484 identical offers and repeated 287 at the retry interval. The observation interval straddled the 100 ms boundary in 43 decisions.

Keep single-packet resend as the default. The paced sender reached sustained agreement earlier in five of eight pairs. Page/WebSocket improved in both orders; each of the other three predictor/transport combinations changed direction in reverse order. Earlier FIFO admission alone did not predict the sign of the recovery time. Each comparison uses one traversal per arm and order with independently realized S5 loss. Local raw evidence and the paired table are in `bench/out/agent-roadmap/grenelle-default-paced/` (`paired-trials.json`, `comparison.json` and `final-verification.log`). [Comparison tool](../summarize-door-resend.py) · [Regional admission oracle](../check-door-suffix-admission.py)

## Retry the oldest packet less often when the worker is full

The `paced-full-prefix` option retains a single walking packet of up to 24 inputs. On its first send with all 48 prediction slots occupied, the worker offers that prefix immediately. Under continuous saturation it offers an identical prefix again when at least 50 ms have elapsed. A changed prefix becomes eligible immediately. Below saturation it keeps offering the oldest pending packet on every send call. This experiment follows the [analysis of regional FIFO occupancy and missing inputs](door-fifo-wait.md).

Four complete visits used worker bundle `a044802e…`, the same Grenelle manifest `2c4c9aab…` and the same regional executable `68e69bc1…`. The operator used the ordinary sender throughout. Each visit reached all ten approach waypoints on its first attempt with a 90 s limit per waypoint. WebSocket ran default then candidate. WebTransport ran candidate then default. The same predictor call and native writer observers covered both arms.

| Worker transport and sender | API bytes in first 2 s of blackout | Batches in 2 s | Restore to authoritative crossing | Restore to sustained agreement | Matched public ACKs |
| --- | ---: | ---: | ---: | ---: | ---: |
| WebSocket default | 36,652 | 119 | 812 ms | 1,438 ms | 137 |
| WebSocket paced full prefix | 14,476 | 47 | 629 ms | 1,210 ms | 139 |
| WebTransport default | 36,344 | 118 | 2,153 ms | 15,339 ms | 130 |
| WebTransport paced full prefix | 12,936 | 42 | 251 ms | 8,237 ms | 128 |

The candidate reduced offered walking bytes by 60.5% and 64.4% respectively in the fixed blackout window. For the WebSocket default the host-to-worker clock brackets include 36,344–36,652 bytes. The other three counts are exact across their clock brackets. Each page crossed from both sides, observed the four durable revisions on the same door and retained the authenticated walker session. All 534 public ACKs for the 1,165 observed moving inputs matched the corresponding authoritative positions. In each cell the server admitted all 24 inputs beyond the first prefix after the browser received an ACK advancing that prefix.

During the armed interval the WebSocket candidate suppressed 92 identical full-prefix calls and retried 35 times. The WebTransport candidate suppressed 195 and retried 72 times. The oracle brackets the actual policy check between independent call entry and either native write or return. Seven WebSocket and thirteen WebTransport calls straddled the timer boundary within measurement precision. The oracle rejects early retransmission and late suppression when the bracket distinguishes them.

The total walking API bytes per visit were 1,403,827 default and 1,422,732 paced on WebSocket, and 2,138,817 default and 1,770,895 paced on WebTransport. These totals include approaches of different durations. Only one pair per transport ran with this configuration. Its fixed-window savings and two successful recovery paths support a counterbalanced repeat before changing the ordinary sender. The elapsed times alone do not isolate a latency improvement caused by pacing.

To reproduce, give the runner the two release bundles built from the candidate source. It stages both once and every browser reports the SHA of its parsed prediction script. The same server and manifest arguments from the earlier procedure apply. The archived result directory is `bench/out/agent-roadmap/grenelle-full-prefix-worker`, with matrix SHA-256 `e8afdc5883cfab1ae7261ad809a237e5a2b26933b587f911b20f95094266d342` and comparison SHA-256 `6bc1ceda4f14d6e8db519c68f95d9b9d797b597775bc530e17837b52ddf98d1d`.

```sh
out="$bench/grenelle-full-prefix-worker-repeat"
python3 worlds/ville-paris/check-door-resend-matrix.py "$built" "$server" "$manifest" "$out" \
    --full-prefix --worker-bundles "$bench/grenelle-full-prefix-worker"
python3 worlds/ville-paris/summarize-door-resend.py "$out" "$out/comparison.json"
python3 worlds/ville-paris/test-door-walk-bytes.py
```

## Full-prefix pacing in both orders

The balanced campaign reuses the four verified worker visits above and adds twelve serial visits from the same frozen server, application, worker bundles and measurement scripts. Each predictor/transport combination ran once in each order. AB runs the ordinary sender first and BA runs the candidate first. The arrows in the table always read **ordinary → paced**.

| Predictor, transport, order | Walking API bytes in first 2 s of blackout | Restore to crossing, s | Restore to sustained agreement, s | Whole visit, s | Whole-visit walking API bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Worker WS AB | 36,652 → 14,476 | 0.812 → 0.629 | 1.438 → 1.210 | 156.3 → 159.5 | 1,403,827 → 1,422,732 |
| Worker WS BA | 36,344 → 13,552 | 0.624 → 0.760 | 1.313 → 1.407 | 151.0 → 152.5 | 1,444,076 → 1,416,286 |
| Worker WT AB | 37,268 → 16,016 | 3.427 → 1.970 | 11.497 → 11.731 | 273.1 → 178.0 | 3,559,650 → 1,748,368 |
| Worker WT BA | 36,344 → 12,936 | 2.153 → 0.251 | 15.339 → 8.237 | 187.2 → 176.7 | 2,138,817 → 1,770,895 |
| Page WS AB | 27,412 → 6,199 | 0.562 → 0.783 | 1.354 → 0.723 | 150.0 → 158.2 | 1,158,783 → 1,095,879 |
| Page WS BA | 27,940 → 12,320 | 0.308 → 1.039 | 1.235 → 1.605 | 150.5 → 154.3 | 1,137,585 → 1,118,513 |
| Page WT AB | 27,688 → 13,512 | 0.515 → 0.958 | 6.131 → 7.549 | 166.1 → 215.2 | 1,361,103 → 1,913,844 |
| Page WT BA | 30,800 → 12,628 | 3.601 → 2.799 | 8.872 → 14.938 | 285.3 → 209.8 | 3,200,971 → 1,721,444 |

Sixteen visits completed in seventeen attempts. Each observed the four durable door changes on both authenticated connections. Across 4,526 moving inputs, all 2,087 received movement ACKs matched the authoritative foot for that sequence. The first Page WT BA ordinary visit expired at the third approach waypoint, 4.76 m short, after 260.3 s and 2,164 executed inputs. Its raw receipt is retained under `page-webtransport-ba-single-attempt-1`. Its adjacent repeat used the same bytes and 90 s waypoint deadline. Whole-visit time includes the approach and the two door pushes.

### What pacing changed at the candidate's own send times

One page WS AB visit offered 6,199 bytes with the option selected. The predictor reached 48 pending inputs only once in the armed trace and never repeated that full prefix. The ordinary policy would have offered exactly the same 6,199 bytes on its call and ACK schedule. Consequently the 77.4% difference between these two visits cannot be attributed to pacing.

In the other seven candidate recordings, serialize the ordinary prefix at each actual call omitted while that exact prefix was full. The previous offer of those input numbers was observed on the same connection, actor, generation and transport lane. All observed offers of those numbers had the same serialized length, 308 bytes for every omitted call in these recordings. The reducer rejects inconsistent lengths, a missing preceding offer, an early repeat, a certainly overdue omission or a changed prefix whose first offer was skipped. The bounds include call entry/return and the measured predictor-to-kernel clock offset. They agree on every omitted call in this two-second window.

| Candidate | Full calls / identical repeats, entire armed trace | Suppressed calls in 2 s | Extra API bytes under ordinary policy, same calls | Modeled ordinary API bytes in 2 s |
| --- | ---: | ---: | ---: | ---: |
| Worker WS AB | 128 / 127 | 74 | 22,792 | 37,268 |
| Worker WS BA | 131 / 130 | 73 | 22,484 | 36,036 |
| Worker WT AB | 351 / 349 | 69 | 21,252 | 37,268 |
| Worker WT BA | 269 / 267 | 78 | 24,024 | 36,960 |
| Page WS AB | 1 / 0 | 0 | 0 | 6,199 |
| Page WS BA | 91 / 90 | 42 | 12,936 | 25,256 |
| Page WT AB | 149 / 146 | 40 | 12,320 | 25,524–25,832 |
| Page WT BA | 323 / 315 | 47 | 14,476 | 27,104 |

The fixed-schedule total was **423 omitted calls and 130,284 application bytes**. This calculation holds the observed ACK progress and browser scheduling fixed. It does not predict how the added offers would change delivery, congestion or the eventual trajectory. Across the seven pairs that exercised suppression, the candidate offered 51.2–64.4% fewer bytes than its separately run counterpart during the blackout. Sustained agreement occurred earlier in two pairs and later in five. Page WT BA took 6.066 s longer to reach agreement despite crossing 0.802 s earlier. Whole-visit offered bytes fell in six of the eight pairs. Retain the option for bandwidth-sensitive trials and the ordinary sender as the default.

The archive `bench/out/agent-roadmap/grenelle-full-prefix-balanced` records the original worker anchor, all subsequent attempts, the raw driver traces, the equal-sequence position checks, and the paired comparison. The index SHA-256 is `cf0fee74b58261cd5b1d528bf6b4e39bbe717feec0a901b35395f421b3042e9c`. The comparison SHA-256 is `3c15ac8bef93f9b08880d810baf85cd2f891c219b64cf1a532e2db0c8603b7f4`. [Candidate schedule replay](../door_full_prefix_cost.py) · [Cadence, cost and edge controls](../test-door-walk-bytes.py)

```sh
anchor="$bench/grenelle-full-prefix-worker"
out="$bench/grenelle-full-prefix-balanced-repeat"
python3 worlds/ville-paris/check-door-resend-matrix.py "$built" "$server" "$manifest" "$out" \
    --full-prefix --full-prefix-anchor "$anchor" --worker-bundles "$anchor"
python3 worlds/ville-paris/summarize-door-resend.py "$out" "$out/comparison.json"
python3 worlds/ville-paris/test-door-walk-bytes.py
```

## Crossings and the first presented pose

Use a page visit with a frame timeline, default motion quality and ordinary retries. The observer records the callback order at each movement step, acknowledgement and draw. This works without changing the walking clock, deferring repeats or setting a resume threshold. Run with the local built SDK, a Paris server, the content-addressed door manifest and a fresh trial directory.

```sh
w=worlds/ville-paris
unset OSAGE_DOOR_DEFER_REPEATS OSAGE_DOOR_RESUME_AT OSAGE_DOOR_CLOCK
export TMPDIR=/var/tmp OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1
export OSAGE_DOOR_MOTION_QUALITY=default OSAGE_S5_APPROACH_MS=200000
export RUST_LOG=info,osage_input_timing=trace
python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$trial" --collision page --s5 webtransport
python3 "$w/check-door-crossing-return.py" "$manifest" "$trial" > "$trial.json"
```

The [crossing checker](../check-door-crossing-return.py) reruns input reconciliation, packet accounting and Chromium frame linkage. Match the journal hash, door identity, epoch, operator and four accepted mutations to both visitors' states. Verify the street and courtyard contact on opposite sides, then keep three distinct observations per crossing.

* The first regional input beyond the open panel defines the authoritative crossing.
* The first accepted acknowledgement covering that input may skip straight to a later sequence. Compare its position with the exact regional substep. Keep the latest accepted sequence at the following draw separately.
* The first drawn camera across the plane can lead or follow the acknowledgement. Check the two adjacent feet within the leaf width. Require presentation feedback and compare the camera eye with the drawn foot plus the 1.65 m eye height.

For network restoration convert Chromium presentation feedback to the host clock using the timeline spread and the browser clock brackets. Require an unambiguous transition from before to after removal of the loss rule. The first presented image may already have been submitted before removal. Also report the first draw after an accepted movement acknowledgement and the first after one observing revision 3. This measures a continuing session in a single region.

Use `--allow-deferred` only for separately labelled captures with repeat pressure control. A single-packet sender can still defer retries. Five older WebTransport page traces in `bench/out/agent-roadmap/door-recovery-stages/inbox-cutoff/private-page-*/trial` used that combination and private opening notices. They are diagnostic controls. In all five the first newly presented image still had an acknowledgement from revision 2. In capture `aWLTll`, the first presented pose followed restoration by 2.86–6.55 ms. The first draw after an accepted acknowledgement with the reopened replica appeared at 747.86–751.54 ms. The return crossing was acknowledged at input 5484. The following draw already covered 5490, yet the camera crossed on the next draw at 990.41–994.09 ms.

### Ordinary WebTransport crossing

The local Chromium trial in `bench/out/agent-roadmap/crossing-return-LoEZxM/ordinary3-wt` used the ordinary single-packet sender, no repeat deferral and no private opening notice. The network filter interrupted both directions for 2,044.47 ms. Both visitors saw revisions 0 through 4 in order. All 68 street and 65 courtyard movement acknowledgements in the two measured presses matched the regional position within 0.1 mm. The independent camera trace contained 635 draws. The replay is `verified.json` in the parent directory.

| Event after restoration | Time in ms | Evidence |
| --- | ---: | --- |
| First presentation | 43.44–45.46 | Draw 282, still at the closed face, latest ACK 5654 |
| First draw after a new accepted ACK | 2,171.78–2,173.80 | Draw 327, ACK 5662, local revision 2 |
| First draw after an ACK seeing revision 3 | 2,240.84–2,242.86 | Draw 329, ACK 5664 already followed by 5666 |
| First camera across the plane | 2,488.44–2,490.46 | Draw 336, latest ACK 5666, camera foot 0.350 m from that ACK |
| Regional crossing | 3,189.93 | Input 5680, region tick 6728 |
| Accepted crossing ACK | 7,843.81–7,845.45 | Input 5680 |
| First draw after that ACK | 8,051.96–8,053.98 | Draw 482, latest ACK 5682 |

The first open-replica draw still referenced a position computed with the closed panel. On the way in, the camera crossed 479–482 ms before regional input 5449. On the way back, it crossed 699–702 ms before regional input 5680. The return ACK arrived about 4.65 s after regional application. These measurements separate prediction, application and browser receipt. One software-rendered trial cannot localize the delay to a particular network or scheduling stage.

A staging attempt exhausted the temporary directory quota. A second attempt reached the door but the observer required the experimental walking clock and missed the first draw. Both attempts are excluded. Frame capture now activates directly from the requested timeline. Eleven altered records failed checks for revision, acceptance, identity, feet, camera, presentation linkage, clock ambiguity or door geometry.

For WebTransport the checker joins the crossing ACK to the recorded datagram read by index, connection, lane, actor, session, packet tick and preparation timestamp. On the way in, input 5449 took 9.76 ms from regional application to packet preparation. The browser requested read 369 another 1,064.19–1,065.83 ms later. The read took 0.40 ms and the callback followed in 0.90 ms.

On return, input 5680 took 3.31 ms from application to preparation. The browser issued read 1383 another 4,645.07–4,646.71 ms later. That read took 5.00 ms and the callback followed in 0.50 ms. The interval before the request can include sender scheduling, network delivery, queued datagrams and work on the page. The trace has no browser arrival timestamp for the individual datagram. Avoid assigning the whole interval to any one stage.

### Ordinary transport comparison

Repeat the ordinary capture above in a fresh directory with `--s5 websocket`. Replay both directories together. The comparison checks the manifest, server, profile, launcher, network helper, probe, browser and served assets. Each run keeps its own clock bounds.

```sh
runs=bench/out/agent-roadmap/crossing-return-LoEZxM
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/ordinary3-wt" \
  --compare "$runs/ordinary-ws" > "$runs/transport-comparison.json"
python3 "$w/test-door-crossing-return.py"
```

Both local Chromium runs reproduced four durable revisions. The table uses the same SDK dispatch point on both transports. A negative camera offset means the first presented camera across the plane preceded the regional crossing. All times are milliseconds.

| Transport | From | Positions checked | Preparation to SDK dispatch | Camera minus regional crossing |
| --- | --- | ---: | ---: | ---: |
| WebSocket | Street | 63 | 148.38–151.58 | 567.31–570.87 |
| WebTransport | Street | 68 | 1064.69–1066.33 | −481.48 to −479.46 |
| WebSocket | Courtyard | 79 | 128.97–132.18 | 398.17–401.74 |
| WebTransport | Courtyard | 65 | 4650.27–4651.91 | −701.49 to −699.47 |

On WebSocket the region applied the return crossing 893.52 ms after restoration and the page accepted the covering ACK at 1030.97–1034.18 ms. Main-thread tasks occupied 44.83–56.02 ms between packet preparation and dispatch.

On WebTransport, 68 earlier reads completed between preparation and the request on entry. On return, 226 completed, including two packets prepared later than the crossing packet. Earlier reads were outstanding for 4400.57–4402.21 ms in total. The gaps between them totalled 244.50 ms. Chromium main-thread tasks occupied 204.89–244.50 ms in those gaps and another 1943.56–2488.69 ms while reads were outstanding. Adding all page work to read time would count that overlap twice.

A read remains outstanding until its JavaScript callback runs. The count measures consumption order. The trace cannot establish how many datagrams were already buffered or when each arrived. One software-rendered run per transport cannot establish a typical latency or isolate a transport effect.

### Eight outstanding reads at the crossing

Use the ordinary WebTransport setup above for both runs. Leave `OSAGE_DOOR_READ_AHEAD` unset for the serial reference. Enable the [bounded reader](../../../knowledge/algorithms/datagram-read-ahead.md) only for the second capture. The SDK keeps up to eight reads outstanding on the walker datagram lane. The operator stays on its usual reader.

```sh
OSAGE_DOOR_READ_AHEAD=1 python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$ahead" --collision page --s5 webtransport
python3 "$w/check-door-crossing-return.py" "$manifest" "$serial" --compare-ahead "$ahead" > "$runs/reader-comparison.json"
```

The checker requires an observed peak of one at each serial crossing and eight at each experimental crossing. It checks the connection, read indices, monotone request and completion timestamps, and space in the ring at each replacement. A trace with ambiguous request order cannot establish the partition. For each crossing, clip prior reads at the target request and merge overlapping intervals before intersecting them with page work. A request made before preparation has an empty pre-request window. Keep its signed lead and the full wait for its callback separately.

The completed count includes reactions strictly after preparation and through the request timestamp. Report timestamp ties and earlier reads still outstanding separately. Use preparation to SDK dispatch to compare the two modes. A request issued earlier can transfer time from the pre-request interval to its own wait.

The first attempt in `$runs/ahead-wt` stopped during a dynamic SDK import. The completed retry in `$runs/ahead2-wt` matched `$runs/ordinary3-wt` on all comparison fields. The replay in `reader-comparison.json` checked 79 street and 64 courtyard positions with read-ahead. Both crossings had seven earlier requests still outstanding and zero completion ties.

| Measure in ms | Serial | Eight reads |
| --- | ---: | ---: |
| Entry preparation to SDK dispatch | 1064.69–1066.33 | 115.48–119.17 |
| Return preparation to SDK dispatch | 4650.27–4651.91 | 2121.34–2125.02 |
| First draw after an ACK seeing revision 3, from restoration | 2240.84–2242.86 | 848.53–852.59 |
| Regional return crossing, from restoration | 3189.93 | 1721.36 |
| Return crossing ACK, from restoration | 7843.81–7845.45 | 3881.42–3885.11 |
| First camera across on return, from restoration | 2488.44–2490.46 | 4131.70–4135.77 |

With eight reads the browser requested entry read 206 about 27–30 ms before preparation. Return read 873 was requested 1872.94–1876.62 ms after preparation and waited a further 248.20 ms. During the pre-request interval 111 earlier reads completed. At least one was outstanding throughout. Page tasks occupied 999.29–1180.01 ms of this same interval.

The serial camera crossed by prediction while its latest confirmed position still referred to the closed door (input 5666). With eight reads, the first draw across the plane was also the first following the crossing ACK for input 6166. Draw 140 already included input 6168. Relative to restoration the camera crossed about 1.64 s later despite earlier ACK delivery. The runs have different regional crossing times and input histories. Keep the serial default pending a comparison of the prediction history and displayed motion during that interval.

### Prediction history at reopening

Re-run both comparisons above. The local reports are `history.json` for the reader pair and `history-ws.json` for the transport pair. Each ordinary visit with a full closed window spanning revision 3 and a recorded release has a `return_history`. Time zero here is the local observation of revision 3. Draw times refer to page callbacks. The presentation and restoration clocks remain separate in the crossing report.

[WalkPrediction](route/prediction.js) stops sampling at 48 pending inputs. The ordinary reader and sender settings keep the default release threshold of zero. An accepted ACK removes a prefix. Reconciliation starts at the regional foot and replays the remaining steps using each input's saved panel pose. A new replica alone does not replace those poses. The checker verifies each contiguous replay, the foot at both ends, and the original panel revision, state and epoch. It also matches each remaining input at the first reopened ACK to its eventual regional step. That last join uses hindsight and cannot authorize motion on the live page.

| Visit | Pending at first ACK observing revision 3 | Of those, sampled closed and applied open | Empty window (ms) | Next sampled input (ms) | First draw across (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Serial WebTransport | 2 | 0 | 86.9 | 110.8 | 347.0 |
| Eight reads | 38 | 36 | 4405.6 | 4450.7 | 3408.5 |
| WebSocket | 34 | 34 | 1039.6 | 1086.1 | 618.3 |

The serial reader released at input 5666. Draw 336 included new prediction through input 5681. The confirmed foot was still 32.25 cm short of the plane while the camera foot was 2.74 cm beyond it.

With eight reads the input head stayed at 6188 across 19 accepted ACKs. At 2236.1 ms ACK 6164 left 24 recorded closed steps. Both the regional and replayed feet were 4.26 cm short of the plane. At 3367.1 ms ACK 6166 placed the regional foot 0.41 cm beyond it. Replaying the 22 remaining inputs from that new starting point put the predicted foot 51.72 cm beyond the plane. Draw 140 already included ACK 6168 and showed the smoothed foot 26.57 cm beyond it. The camera crossed before sampling resumed. WebSocket also crossed during drain. These visits differ in how many closed steps remained when the opening became visible. A comparison of reader speeds alone cannot explain the camera timing.

### Movement evidence during drain

Re-run the reader and transport comparisons to obtain `return_history.movement` (local files `motion.json` and `motion-ws.json`). Take the last accepted closed foot before the local revision 3 observation as the reference. A movement ACK must be accepted with the reopened replica and show more than 0.1 mm of forward displacement along the doorway normal. Include observations through the first ACK covering the regional crossing. The page can see the foot and replica, while the regional log provides an independent check of the panel and substep.

Readiness is the end of reconciliation. A negative draw difference means the camera crossed before that ACK was available. Presentation feedback and the ACK use the same page clock after timeline alignment. Packet age uses the host clock interval. All times below are milliseconds.

| Visit | First movement ACK | Ready after local opening | Packet age at readiness | Crossing draw minus readiness | Crossing presentation minus readiness |
| --- | ---: | ---: | ---: | ---: | ---: |
| Serial WebTransport | 5668 | 5573.1 | 4618.12–4619.76 | −5226.1 | −5120.67 to −5120.29 |
| Eight reads | 6154 | 2139.6 | 2139.01–2142.69 | 1268.9 | 1477.78–1478.16 |
| WebSocket | 5982 | 11.7 | 2420.25–2423.45 | 606.6 | 853.22–853.58 |

Each first ACK advanced 4.67 cm. Only the latter two arrived during drain. Of 21 movement ACKs, only WebSocket input 5992 was within 100 ms of preparation at readiness. At draw 137 its packet age was 85.21–88.42 ms. None of the three visits carried an admission hint.

The replay checks every draw through crossing that still uses a movement ACK. Allow zero extra steps after drain release, for an absent admission hint, or if any possible age falls outside 0–100 ms. Otherwise cap the whole 60 Hz steps at the lower age bound by the admitted count. This gives an upper limit of six steps before checking collisions. No display or command is modified.

For the admission control keep the serial reader and ordinary retries. Use the same environment as the ordinary WebTransport capture and a fresh output directory.

```sh
unset OSAGE_DOOR_READ_AHEAD
python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$hint" --collision page --s5 webtransport --walk-admission-hint
python3 "$w/check-door-crossing-return.py" "$manifest" "$serial" --compare-admission "$hint" > "$runs/admit-motion.json"
```

The `hint-wt` capture matched 38 street and 45 courtyard positions. The byte checker verified the received admission tails against the regional record. At the first confirmed advance, ACK 5714, the region had admitted another 22 steps. Reconciliation completed 4374.5 ms after local reopening. Packet age was already 4406.48–4409.16 ms. Draw 344 crossed 293.7 ms after readiness and appeared 412.66–413.05 ms after readiness. All six movement ACKs carried positive admission counts, from 8 to 22 steps. None of their nine draws through the crossing qualified for projection. The window emptied at 9669.5 ms.

A hint can establish which steps the server has admitted. It cannot establish that their starting pose is recent. These are individual software-rendered visits with different pending histories. The next timing comparison should locate the delay for the first confirmed movement, including time before the browser requests its datagram.

### First movement delivery

The same reports link the first movement ACK to its packet and the first subsequent draw even when the camera crossed earlier. The last column gives the ACK still current at that draw. All durations are milliseconds.

| Visit | Step to preparation | Earlier reads completed | Preparation to request | Target read wait | Preparation to SDK dispatch | Movement ACK → ACK at next draw |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Serial | 4.73 | 224 | 4601.42–4603.06 | 0.20 | 4601.82–4603.46 | 5668 → 5668 at draw 478 |
| Eight reads | 3.97 | 132 | 2031.51–2035.19 | 87.30 | 2119.21–2122.89 | 6154 → 6164 at draw 126 |
| WebSocket | 28.11 | — | — | — | 2409.65–2412.85 | 5982 → 5985 at draw 133 |
| Serial with hint | 3.55 | 279 | 4386.38–4389.06 | 0.60 | 4387.18–4389.86 | 5714 → 5714 at draw 336 |

All four SDK dispatches reached the ACK callback within 1.3 ms. In both serial trials the next draw retained that ACK. In the other two visits later ACKs had already replaced it. In each WebTransport trial most of the packet age accumulated before the request. The observations cannot distinguish a packet waiting to be sent from a packet already available at the receiver. A paired trace of gateway dequeue and transport packet construction is needed to separate those stages.

### From gateway dequeue to QUIC construction

Use the same manifest, server, S5 profile, page instrumentation and ordinary retries as the admission control. Enable mirror events, datagram offers and the independent timer on the region. Run the two visits sequentially, with fresh output directories. The local pair uses `sender-wt` and `sender-short-wt` under `$runs`.

```sh
unset OSAGE_DOOR_READ_AHEAD OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE
export OSAGE_TRACE_MIRROR_SOURCE=paris.door/1
export RUST_LOG=info,osage_mirror_queue=trace,osage_datagram_queue=trace,osage_input_cutoff=trace,osage_datagram_clock=trace,osage_input_timing=trace
python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$base" --collision page --s5 webtransport --walk-admission-hint
OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE=1 python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$short" --collision page --s5 webtransport --walk-admission-hint
python3 "$w/check-door-crossing-return.py" "$manifest" "$base" --compare-short "$short" > "$runs/buffer-comparison.json"
```

Check the measured empty payload space in each visit. Both visitors use the serial reader. Match the first movement ACK and both crossing ACKs to the [packetization replay](../../../knowledge/oracles/datagram-packetization.md). Join session, tick, preparation time, read index and fragment size. Keep equal-size candidates. The earliest possible construction rank subtracts the upper bound on older discards from the first candidate's accepted rank. The latest uses the last candidate's accepted rank. A counter below the earliest rank rules out construction before that sample began. A counter at or above the latest rank proves construction by the end of that sample. Intersect these limits with the offer bounds and exclude intervals of unchanged counts.

The pending count refers to the counter sample before the first matching offer. It excludes previously constructed frames and allows for discarded offers. Construction marks the inclusion of a DATAGRAM frame in a QUIC packet. The trace does not timestamp physical transmission or arrival in Chromium. A negative construction-to-request delay means the page was already waiting for the packet.

### Send buffer and the first visible crossing

Both local S5 visits passed all four door revisions and both crossings. The default run verified 61 street and 63 courtyard positions. The short run verified 46 and 69. The replay matched 8,242 offers and 65,089 timer observations for the default run and 7,638 offers and 59,674 observations for the short run. Each movement and return packet below matched a unique fragment.

| Buffer and event | Tick | Preparation to dequeue (ms) | Dequeue to construction (ms) | Construction to request (ms) | Construction to read completion (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 MiB first movement | 4907 | 10.613 | 2232.27–2258.90 | 23.61–54.71 | 26.21–57.31 |
| 1 MiB return | 4913 | 3.558 | 2283.05–2290.67 | −13.08 to −0.99 | 39.82–51.91 |
| 8 KiB first movement | 4760 | 0.304 | 106.45–110.17 | 34.94–41.31 | 57.24–63.61 |
| 8 KiB return | 4765 | 0.276 | 97.66–99.26 | 48.49–52.73 | 48.69–52.93 |

At the default first movement offer, the frame counter left 121 older datagrams pending with no possible earlier discard. A separate FIFO fit to the space readings found 121 records using 33 bytes of overhead each. In the short run the counter alone allowed 6–236 records because it included possible discards. The subsequent space reading fit six pending records using the same overhead. At least 110 datagrams offered during the outage had been discarded by the first restored sample in the short run. The default lower bound was zero.

| Return event after restoration (ms) | 1 MiB | 8 KiB |
| --- | ---: | ---: |
| Regional crossing | 640.22 | 428.26 |
| Crossing ACK | 3008.90–3013.37 | 582.65–585.30 |
| First presentation across the plane | 3497.62–3502.47 | 766.18–769.18 |

Most of the first movement delay in the default visit occurred on the sender after dequeue. In the short visit the first movement ACK still finished reconciliation with a packet 193.42–196.06 ms old. Neither visit qualified for projection. The different regional crossing times and the short run's discarded fragments limit what this single pair establishes. Keep the default unchanged while checking the delivery of other state fragments under the smaller buffer.

### Split publications and visitor positions

Repeat the `--compare-short` replay above and inspect `visits.*.split_delivery`. The local report is `$runs/split-final.json`. Count publications whose first datagram offer started in the first second after restoration. Require at least two fragments and successful offers for every part. Match multiplicity by tick, preparation time and size. Resolve the two actors from gateway inputs for the recorded sessions. Inspect actual transform IDs in the walker's datagram reads. A publication can deliver both visitors and still miss other state.

| Buffer | Deadline from first offer | Complete | Partial | Unseen | Both visitors received |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 MiB | 100, 250 and 1000 ms | 0 | 0 | 26 | 0 |
| 8 KiB | 100 ms | 1–2 | 1–2 | 26 | 1–2 |
| 8 KiB | 250 and 1000 ms | 14 | 13 | 2 | 21 |

At 100 ms the clock endpoints give either two complete and one partial publication or one complete and two partial publications. At 250 ms seven partial publications contained both positions and six contained neither. In every observed case the two transforms shared a fragment. A read establishes receipt of the component IDs. It does not establish that the renderer displayed both visitors.

At a common cutoff 2500 ms after restoration the default run had received seven complete publications and no partial ones. The short run still had 14 complete, 13 partial and two unseen. By the last recorded read the default run had received all 26 complete publications. The short counts stayed unchanged. Recording ended about 10.04 s and 2.93 s after restoration respectively, so an unseen fragment cannot be classified as permanently lost.

The operator's SDK independently observed a walker pose beyond the doorway about 729 ms after restoration with the default buffer and 480 ms with the short buffer. Both arrived before the door closed again. These approximate local timestamps use the operator page clock. The replay verifies the position against the regional input sequence.

The 60 Hz replay compares the predictor foot after each completed callback with the simultaneous regional foot. In the first second, the default predictor trailed by more than 10 cm in 30 of 60 samples and never led by that amount. Its p95 horizontal error was 35.0 cm. The short predictor trailed in 12 samples and led in 24, with a 56.0 cm p95. All 24 leading samples were exactly 24 inputs ahead of regional application.

Until key release, p95 was 55.99 cm over 492 samples and 55.95 cm over 116 samples respectively. The first ACK in the final run of position agreement within 1 cm came about 8.03 s and 1.80 s after restoration. This agreement check compares matching sequence numbers over at least four ACKs spanning 100 ms. It can coexist with a large simultaneous error. Faster delivery in this pair did not improve first-second position accuracy.

### The 24-input lead and the presented camera

Re-run `--compare-short` and inspect `split_delivery.first_second.lead_24` in each visit (local replay `$runs/lead-final.json`). At each 60 Hz sample keep every predictor callback that could be the latest under the observed clock bounds. Select a forward lead over 10 cm with exactly 24 inputs between the regional and predicted heads. Require the number of certain and possible samples to agree with the independent held-position replay.

For each outstanding sequence, separate admission, definite gateway receipt, ambiguous receipt and absence of a possible receipt. A gateway endpoint can correspond to several earlier writes. Bound first receipt using all compatible ranges. Count distinct inputs offered by the browser separately. A write call cannot establish transmission or identify which retry arrived. For the camera, align Chromium presentation feedback with the host sample, retain both sides of any uncertain frame boundary and check the recorded eye against the drawn foot. Report signed displacement along the return direction and absolute horizontal error separately.

The default visit had no qualifying first-second samples. The short visit had 24 certain samples from 600.00 to 983.33 ms after restoration. Regional application held at 6135 while the predicted head stayed at 6159. Every one of the 24 pending commands was still upstream of gateway receipt throughout this interval. In the first four samples ACK 6134 reported admission through 6135 and 23 commands had entered a write call. In the next 20 samples ACK 6135 reported the same admission tail and all 24 had entered write calls.

| Inputs | First browser offer (ms) | First gateway receipt (ms) | Regional admission (ms) |
| --- | ---: | ---: | ---: |
| 6136–6146 | 126.25–128.90 | 1151.18 | 1159.95 |
| 6147–6148 | 465.35–468.00 | 1242.81 | 1260.59 |
| 6149–6156 | 546.35–549.00 | 1261.23 | 1294.16 |
| 6157–6158 | 590.45–593.10 | 1295.02 | 1327.18 |
| 6159 | 661.75–664.40 | 1299.95 | 1327.23 |

Draw 142 was still 30.46 cm behind the regional foot at 600 ms. At 766.67 ms either draw 145 or 146 could have been on screen, spanning 13.4 cm behind to 17.9 cm ahead. Draw 151 was 53.64 cm ahead at 983.33 ms. All 24 samples exceeded 10 cm of horizontal error even though the direction changed. The 24-input lead therefore describes the predictor. The presented camera lagged during the first part of that lead.

### Limiting the displayed foot during drain

Re-run `--compare-short` above. The local report `$runs/camera-gates.json` contains a `camera_replay` for each visit. Keep the original write, reconciliation and Chromium presentation times. For each draw use the last accepted ACK by callback ordinal during the observed revision 3 opening, stopping as soon as the full input history drains. Only limit forward displacement along the return normal. Leave a camera already behind the limit alone.

Use the ACK foot as the limit when the packet is older than 100 ms or the age interval crosses the budget. Otherwise use the foot after the largest whole number of 60 Hz replay steps supported by the lower age bound, capped by the admitted suffix. Those positions come from the verified replay under the saved panel poses. This comparison never updates the original prediction, freezes inputs or recomputes commands.

* `recorded` keeps the originally drawn foot.
* `limited` applies the limit on each eligible draw, including a hold at the confirmed foot for stale packets.
* `fresh` leaves the recorded foot unchanged unless the full packet age interval at draw time falls within 0–100 ms.
* `window` applies the limit only when the upper packet age at reconciliation completion fits the nominal duration of the pending inputs at 60 Hz. Keep that decision until the next accepted ACK. This estimates whether the hint is still useful. It does not extend the 100 ms projection budget.

Score the last presented foot at 60 Hz from restoration to the earliest possible key release, including both candidate frames at uncertain presentation boundaries. Measure horizontal jumps between consecutive presentations over the same interval. The error concerns the displayed camera, so it can differ from the predictor error above.

| Buffer and replay | Changed draws | First-second p95 (cm) | Held p95 (cm) | Samples over 10 cm | Largest jump (cm) | Jumps over 10 cm |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 MiB recorded | 0 | 34.99 | 55.99 | 319–320 / 492 | 65.50 | 6 |
| 1 MiB limited | 17 | 34.99 | 55.99 | 460 / 492 | 27.99 | 9 |
| 1 MiB fresh or window | 0 | 34.99 | 55.99 | 319–320 / 492 | 65.50 | 6 |
| 8 KiB recorded | 0 | 49.67 | 55.26 | 71 / 116 | 31.36 | 2 |
| 8 KiB limited | 24 | 30.52 | 37.33 | 53–54 / 116 | 21.00 | 3 |
| 8 KiB fresh | 2 | 49.67 | 55.26 | 71 / 116 | 31.36 | 2 |
| 8 KiB window | 23 | 30.52 | 37.33 | 53–54 / 116 | 21.00 | 3 |

All replays first crossed on draw 88 at 3497.62–3502.47 ms with the default buffer and draw 146 at 766.18–769.18 ms with the short buffer. With the window check, the short run's largest jump moved to draw 168. Draw 167 held ACK 6149. Draw 168 used ACK 6153 and another five admitted steps. The net advance of nine inputs was about 21 cm. The window check avoided the default run's stale holds but increased the number of large jumps in the short run. Retain the existing live display. These substitutions assume unchanged frame timing and do not test a newly rendered scene.

### Pacing the return from a held camera

Use the same `--compare-short` command. The local report `$runs/camera-entry.json` includes three more paths under `camera_replay`. Start from the pending-duration check (`window`). After a held draw, advance toward the current target at up to twice the walking speed of 1.4 m/s, with an additional distance cap per draw. Use the elapsed time between draw callbacks. Never spend a later presentation timestamp to choose an earlier position. Carry residual distance until the camera catches up, even if the input history empties first. Drop the correction on closure or reversal. This interpolates between camera targets and makes no additional prediction.

The two-step cap follows the [split queue replay](route/walk-split-queue.mjs). The four-step cap permits 9.33 cm at most during catch-up. The entry variant also limits the first draw changed by the admission check. Measure lag relative to the window target. The release draw is the first draw after the ACK that empties the input history.

| Short buffer replay | Jump at draw 168 | Largest jump | Jumps over 10 cm | Held error p95 | Lag at release | Extra presentation time after release |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Window | 21.00 cm | 21.00 cm | 3 | 37.33 cm | 0 | 0 |
| Two steps | 4.67 cm | 11.09 cm | 1 | 41.99 cm | 13.99 cm | 424.89 ms |
| Four steps | 9.33 cm | 11.09 cm | 1 | 37.33 cm | 0 | 0 |
| Four steps including entry | 9.33 cm | 9.59 cm | 0 | 37.33 cm | 0 | 0 |

With entry pacing, only draws 146, 166, 168 and 169 moved relative to the window target. Lag peaked at 11.66 cm on draw 168 and cleared by draw 170, before release draw 171. The largest remaining jump was on unchanged draw 144. The visible crossing remained draw 146 at 766.18–769.18 ms after restoration. The number of held samples over 10 cm of error rose from 53–54 to 55–56 of 116. The default capture had no qualifying hold and all three replays left it unchanged.

This is an offline straight doorway traversal. Interpolated positions have not been checked against the collision world. Before any live trial, verify the displayed segment and capsule clearance against the recorded panel and contact geometry, including the first changed draw and any residual motion after release.

### Paced camera clearance

Run the [clearance check](route/check-paced-camera.mjs) through the paired replay with the same WebAssembly kernel that Chromium received. The two directories below are the local serial buffer controls.

```sh
runs=bench/out/agent-roadmap/crossing-return-LoEZxM
wasm=target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
python3 worlds/ville-paris/check-door-crossing-return.py "$manifest" "$runs/sender-wt" \
  --compare-short "$runs/sender-short-wt" --clearance-wasm "$wasm" > "$runs/camera-clearance.json"
```

The Python replay passes the original and alternative coordinates directly to Node. Check the manifest, contact mesh, route, door, acoustic corner recipe, browser trace, walker and panel sources, Rapier browser asset and kernel by SHA-256. Start with the chord into the first draw after revision 3. Require the displayed panel corners to match the open leaf on each destination draw. Continue through one draw after release or final catch-up, whichever is later. Reject a closure in that interval.

Sweep the page display capsule against the contact mesh and the WebAssembly door. Independently query both endpoints and each moving chord in a second Rapier world containing the contact triangles and a cuboid at the recorded open leaf. The display capsule has a 303 mm radius, a 557 mm half segment and a centre 870 mm above the foot. This preserves the page's 3 mm side margin and 10 mm floor allowance. Check a blocked closed crossing, an open crossing, a downward floor collision and static overlap with the floor and leaf. Require the original walker body to stay fixed.

All five paths passed in each visit. The default run covered draws 70–106 with 37 segments per path. The short run covered draws 138–172 with 35 segments per path, except for two-step pacing which needed 47 segments through draw 184. Four-step entry pacing changed 24 short-run destinations and crossed on draw 146. No sweep shortened a segment and no endpoint overlapped a collider. The checks cover these recorded open intervals. They do not establish clearance during a new closure or a change of direction.

### Paced page experiment

Use `walk-display=paced` on a same-host page with a replicated door, without
the worker or private opening view. The experiment assumes the browser and
region share a Unix clock. A pose must arrive within the duration of its
remaining input history. During drain, the controller retains the first six
actual replay feet. Only a straight return toward the street after a single
opening in the same epoch qualifies. A draw can use at most the admitted
whole steps through 100 ms. Older draws use the acknowledged foot.

The first limited frame and subsequent catch-up use at most four walking
steps and twice walking speed over elapsed draw time. Every adjusted segment
uses the current mesh and panel, including the return to ordinary display
after a reversal or closure. A clipped return is checked again on the next
draw. The sender and physical position continue using ordinary prediction.
The boundary tests use a controlled sweep. The recorded clearance figures
above describe offline replay.

For a live comparison use the same frame and region tracing setup as the
send buffer comparison, with the short queue in both runs. The environment
switch applies only to the WebTransport walker page. Run sequentially.

```sh
unset OSAGE_DOOR_PACED_CAMERA OSAGE_DOOR_READ_AHEAD OSAGE_DOOR_DEFER_REPEATS OSAGE_DOOR_RESUME_AT OSAGE_DOOR_CLOCK
export OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE=1 OSAGE_DOOR_MOTION_QUALITY=default
export OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1 OSAGE_S5_APPROACH_MS=200000
OSAGE_DOOR_PACED_CAMERA=1 python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$runs/paced-page-wt" --collision page --s5 webtransport --walk-admission-hint
python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$runs/paced-control-wt" --collision page --s5 webtransport --walk-admission-hint
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/paced-control-wt" \
  --compare-paced "$runs/paced-page-wt" --clearance-wasm "$wasm" > "$runs/camera-live.json"
```

The observer saves the ordinary foot before applying the view and pairs the
displayed foot with the renderer eye on the same callback. The simultaneous
ordinary path uses the paced visit's actual timestamps. A separate control
visit can experience different delivery and presentation times. Compare
the full 48 commands held against revision 2, including heading, and require
the same served assets apart from the hashed view module.

### Live paced return

The local S5 pair under `crossing-return-LoEZxM` used software Chromium and
an 8 KiB send queue. Both visits completed four revisions and two crossings.
The 48 closed inputs matched at [Stroll](../../paris/world/proto/paris/v1/paris.proto)
precision. The maximum absolute difference in JavaScript headings before
float conversion was 4.44 × 10⁻¹⁶ radians.

| Path | Held samples at 60 Hz | Ahead / behind by >10 cm | p95 error | Largest jump | Jumps >10 cm | Return presentation after restoration |
|---|---:|---:|---:|---:|---:|---:|
| Separate ordinary visit | 306 | 104–105 / 25 | 56.0 cm | 35.3 cm | 9 | 2585–2596 ms |
| Ordinary on paced callbacks | 113 | 0 / 28 | 24.3 cm | 30.8 cm | 2 | 1312–1315 ms |
| Rendered paced view | 113 | 0 / 44 | 24.7–28.0 cm | 10.8 cm | 1 | 1312–1315 ms |

Only the last two rows isolate the display change on identical callbacks.
Pacing changed draws 158–165, crossed on draw 158 with either path and
caught up by release on draw 167. The largest remaining jump was on
draw 138, before pacing changed any foot. The regional walker had crossed
180–183 ms before the paced presentation. Both paths already trailed the
region. Smoothing reduced the jump while adding 16 samples of lag over
10 cm. Keep the experiment disabled by default.

The live clearance check passed 33 segments on the control and 35 on
each path of the paced visit. The separate control's hypothetical two-step
replay lacked a complete open interval through catch-up. Its clearance
remains unverified. Use `--compare-short` for the five-path offline check
on the original buffer pair. The live comparison checks the measured
control and both simultaneous page paths.

### Catch-up to confirmed movement

Repeat both comparisons above with `--clearance-wasm`. The local reports
`camera-covered-live.json` and `camera-covered-short.json` include two new
offline paths for each trace. On the paced page both start with the captured
ordinary foot. The browser, sender and regional simulation are unchanged.

* `confirmed` keeps the four-step entry rule. While delaying forward
  movement, it can spend more than the draw budget to reach the latest
  acknowledged foot up to the current target. A confirmed step can shorten
  an existing delay even after the receipt window becomes too short to
  start another hold. Applying the receipt gate to both operations left the
  control replay behind until closure, with no complete open interval for
  the clearance check.
* `covered` uses that same floor. If the admitted steps at 60 Hz span the
  full possible age of the packet at draw time, it smooths toward the
  existing ordinary foot. It still charges the first changed draw. This
  target can include unacknowledged movement. The check provides a duration
  estimate only. It never simulates extra steps or extends the 100 ms
  projection horizon.

Counts below are samples at 60 Hz during the held return. Ahead and behind
use the signed door normal with a 10 cm threshold. Error is horizontal.

| Visit and path | Ahead | Behind | p95 error (cm) | Peak jump (cm) | Crossing after restoration (ms) |
|---|---:|---:|---:|---:|---:|
| Ordinary control, recorded | 104–105 | 25 | 56.0 | 35.3 | 2585–2596 |
| Ordinary control, either replay | 20–21 | 76–77 | 39.7–42.0 | 28.0 | 2585–2596 |
| Paced page, recorded | 0 | 44 | 24.7–28.0 | 10.8 | 1312–1315 |
| Paced page, confirmed | 0 | 42 | 24.7–27.3 | 10.8 | 1312–1315 |
| Paced page, covered | 0 | 40 | 24.3 | 10.8 | 1312–1315 |
| Earlier default queue, all three | 96 | 223–224 | 56.0 | 65.5 | 3498–3502 |
| Earlier short queue, recorded | 41–42 | 29–30 | 55.3 | 31.4 | 766–769 |
| Earlier short queue, confirmed | 0 | 55–56 | 37.3 | 14.0 | 766–769 |
| Earlier short queue, covered | 0 | 53–54 | 37.3 | 14.0 | 766–769 |

Both replays kept the crossing draw in all four traces. Each cleared
33 + 35 + 37 + 35 segments through catch-up against the contact mesh
and open panel. On the paced page, coverage switched targets on draws
158–165. The simultaneous ordinary path still had only 28 delayed samples.
On the earlier short queue, both new rules reintroduced two jumps over
10 cm compared with zero for four-step entry. Keep both rules offline.

### Minimum lag under a jump limit

The two clearance commands also produce `camera_replay.bounded`. The local
reports are `camera-limit-live.json` and `camera-limit-short.json`. Use the
ordinary camera on every trace, including the ordinary foot captured before
the paced page adjustment. Fix the last closed foot and allow one 10 cm
horizontal jump per draw from reopening through the last open draw.

The [jump bound](../../../knowledge/algorithms/camera-jump-bound.md) gives
two lower bounds on samples more than 10 cm behind the region. The first
allows moving ahead of the ordinary target. The second requires staying
at or behind it along the unit street normal. Count additional lag using
the same plausible visible frame for both tests. Each range covers clock
uncertainty per sample. Independent endpoints need not occur together.

A candidate path clips each ordinary chord to 10 cm from the previous
displayed foot. Its late flags match the second bound for every sample
and possible draw on all four traces. The mesh and open panel checks
passed 196 segments through the last open draws. This proves attainment
for the lag count on those schedules. It provides no guarantee about lead
or a subsequent closure.

| Visit | Ordinary late | Jump only lower bound | Minimum with ordinary ceiling | Added late | Crossing draw, ordinary → clipped | Necessary budget for no added lag |
|---|---:|---:|---:|---:|---:|---:|
| Ordinary control | 25 | 15–16 | 27–28 | 2–3 | 138 → 140 | 12.20 cm |
| Paced page callbacks | 28 | 15 | 36 | 8 | 158 → 158 | 22.66 cm |
| Earlier default queue | 223–224 | 27–28 | 295 | 71–72 | 88 → 89 | 58.94 cm |
| Earlier short queue | 29–30 | 10–12 | 29–30 | 0 | 146 → 146 | 6.10 cm |

The final column gives rounded necessary budgets under the ordinary
ceiling. It covers every plausible presentation at which the ordinary
path stayed within the lag tolerance. It does not impose a crossing time.
On the control, crossing on draw 138 requires over 21.785 cm because
draw 137 is still that far inside the courtyard. On the paced callbacks,
draws 157–158 determine the lag budget. The recorded paced page had 44
late samples, eight above the attainable 36. Clipping still leaves
84–86 samples ahead on the control. A universal 10 cm cap would delay
two crossings and cannot recover time already lost before presentation.

### Motion available before the critical draw

Repeat both comparisons with clearance. The local reports
`camera-packets-live.json` and `camera-packets-short.json` add
`camera_replay.early`. Select the critical draw from the largest necessary
jump for avoiding additional lag. Each earlier draw uses the latest accepted
ACK by predictor ordinal in the same open revision, before drain release.
Count a useful confirmed gain above 0.1 mm over the ordinary view. A projected
gain must also beat the confirmed foot, using whole admitted steps from the
saved replay within 100 ms. The offline camera moves at most 10 cm per draw
toward the furthest of those three targets. It never uses the critical draw
to choose when to start moving.

| Visit | Critical draw | First moving seq → seq at next draw | Earlier draws with open ACK | Confirmed gains | Last moving seq and age on previous draw | Late samples, clipped ordinary → early |
|---|---:|---|---:|---:|---|---|
| Ordinary control | 138 | 6170 → 6170 | 3 | 3 | 6176 at 165–175 ms | 27–28 → 25 |
| Paced callbacks | 158 | 5960 → 5964 | 21 | 15 | 5968 at 913–916 ms | 36 → 36 |
| Earlier default queue | 88 | 6119 → 6121 | 18 | 3 | 6129 at 2322–2327 ms | 295 → 295 |
| Earlier short queue | 146 | 6124 → 6124 | 3 | 3 | 6132 at 159–162 ms | 29–30 → 26–27 |

None of the 45 earlier draws with a qualifying ACK had a fresh pose.
Consequently none could project admitted motion. On the paced visit the
last confirmed foot remained 4.26 cm inside the courtyard with no admitted
tail. The first covering crossing packet carried sequence 5970. By draw
158 sequence 5972 was current, with four usable replay steps. The early
path still crossed on draw 158. It recovered one draw on the control
(140 → 139) and the default queue (89 → 88), retaining draw 146 on the
short queue. All 196 open segments passed clearance. The control still had
87–89 samples ahead by more than 10 cm.

For each first crossing packet below, times are milliseconds relative to
the preceding camera callback, including clock and callback uncertainty.
Positive means later. Subtract the measured read wait from read completion
to locate the browser request.

| Visit | Crossing seq / packet tick | Construction | Read requested | Read completed |
|---|---|---:|---:|---:|
| Ordinary control | 6182 / 4823 | +6.1 to +18.2 | +51.3 to +51.4 | +51.5 to +51.6 |
| Paced callbacks | 5970 / 4658 | −17.3 to −12.9 | +26.3 to +26.4 | +28.8 to +28.9 |
| Earlier default queue | 6131 / 4913 | +12.2 to +24.3 | +11.2 | +64.1 |
| Earlier short queue | 6134 / 4765 | −29.7 to −25.5 | +23.0 | +23.2 |

No crossing read completed before the critical draw's predecessor. Only
two packets had been constructed in time. Construction establishes an
earliest possible opportunity. The trace cannot show when a packet was
available inside Chromium. The page and transport remain unchanged.

### Instant reads at packet construction

Run the same two comparisons with clearance. The local reports
`camera-preparation-live.json` and `camera-preparation-short.json` store
`camera_replay.early.instant_reads`. For each accepted ACK in the full
drain through release, rejoin its recorded walker datagram to the offer
queue and independent QUIC frame counter. The four histories contribute
15, 14, 19 and 16 packets respectively. Rejected repeats cannot refresh
the pose clock.

Allow the page to use any of those packets immediately after construction.
The optimistic calculation uses the earliest possible construction and the
latest possible callback. It may spend whole admitted steps only during the
intersection of the callback interval, packet availability and the first
100 ms after preparation. The conservative calculation requires construction
before the earliest callback and freshness over the entire interval.
Both allow stale confirmed positions and preserve the ordinary camera
as a possible target. A third calculation moves availability to preparation,
removing even the measured sender delay.

Select the furthest eligible position along the street normal from the
ordinary foot, confirmed poses and saved replay prefixes. Start at the last
closed foot and advance the upper bound by at most 10 cm per draw. The
critical target is the minimum station needed to avoid adding lag over
10 cm on that draw for any plausible presentation. Positions below are
centimetres along the normal, positive toward the street.

| Visit | Draw | Critical target | Prior draw at construction | Critical draw at construction | Remaining gap | Gap at preparation |
|---|---:|---:|---:|---:|---:|---:|
| Ordinary control | 138 | −9.59 | −13.59 | −3.59 | 0 | 0 |
| Paced callbacks | 158 | 18.40 | 2.74 | 12.74 | 5.66 | 3.33 |
| Earlier default queue | 88 | 48.73 | −4.26 | 5.74 | 42.99 | 14.99 |
| Earlier short queue | 146 | −4.92 | 2.74 | 12.74 | 0 | 0 |

Both construction calculations agree on the prior and critical positions.
On draw 157, tick 4658 permits one step beyond sequence 5970. At preparation
tick 4659 already confirms sequence 5972, reaching 5.08 cm. Neither position
can cover the distance to 18.40 cm in one 10 cm jump. On the control,
meeting the lag target still leaves the camera inside the courtyard.

These are upper bounds for fixed callbacks, commands and accepted packets.
They allow choosing among packets independently on each draw and omit lateral
travel, collision, decoding and transport. A positive gap rules out a reader
timing fix alone in this model. Zero only means this particular deadline
does not rule one out. The earlier measured-path clearance checks still
apply to their own paths. No browser option or sender setting changed.

### Regional progress during a held image

Repeat both comparisons above. The local reports `camera-replacement-live.json`
and `camera-replacement-short.json` add `early.regional_progress` and
`early.replacement` under `camera_replay`. Select the first 60 Hz sample
that sets the critical target on the critical draw. Match the last consumed
regional input at each callback, at the end of the page's draw call, at
Chromium presentation and at the selected sample. Include clock uncertainty
and constrain presentation to precede or coincide with that sample.
The end of the JavaScript call does not establish GPU completion.

Retain the optimistic preparation targets. At every callback also allow the
latest regional position immediately, including steps skipped between
publications. Keep the 10 cm limit per draw. The incremental improvement
measures the benefit of access to unpublished positions under that limit.
The table reports centimetres along the street normal. Each pair of clock
endpoints selected the same step at the listed stages.

| Visit | Previous callback | Critical callback | Draw returned | Presented | Critical sample | Reach at critical draw | Remaining gap |
|---|---:|---:|---:|---:|---:|---:|---:|
| Ordinary control | 0.41 | 0.41 | 0.41 | 0.41 | 0.41 | 10.41 | 0 |
| Paced callbacks | 5.08 | 14.41 | 14.41 | 23.74 | 28.40 | 15.08 | 3.33 |
| Earlier default queue | 23.74 | 28.40 | 37.74 | 58.73 | 58.73 | 33.74 | 14.99 |
| Earlier short queue | 5.08 | 5.08 | 5.08 | 5.08 | 5.08 | 15.08 | 0 |

Immediate preparation closes 2.33 cm of the paced deficit and 28.00 cm
on the default queue compared with availability at construction. Immediate
regional steps help earlier draws but close no further gap at the critical
draw. These are differences between nested upper bounds on fixed traces.

On the paced visit, the region advances 9.33 cm during the 67–69 ms
between callbacks, another 9.33 cm before presentation and 4.67 cm while
the image is visible. The 15.08 cm upper bound would be within tolerance
at presentation. It falls short at the sample 19–22 ms later. One more
10 cm draw could cover the difference in principle. Draw 159 returned
54–57 ms before that sample and appeared 15–18 ms after it. Its actual
foot was still at 5.08 cm, like draw 158. Earlier presentation alone would
therefore leave the recorded camera behind.

On the earlier default queue the callbacks are 249 ms apart. The region
advances 4.67 cm between callbacks, 9.33 cm during the draw call and
21.00 cm from its return to presentation. The 14.99 cm residual requires
at least two further draws. Draw 89 returned 139–143 ms before the sample
but appeared 117–122 ms after it. Draw 90 began 1.6–6.1 ms after the
sample. Even instantaneous presentation of every completed draw cannot
supply the second jump on this schedule. The recorded camera exceeded the
10 cm budget, so its original foot cannot serve as a bounded replacement.

### Immediate presentation after draw return

Repeat both comparisons above. The local reports `camera-return-live.json`
and `camera-return-short.json` contain `camera_replay.early.at_return`.
Keep the recorded positions and separately replay the ordinary path clipped
to 10 cm per open draw. Sample the full held interval from restoration
at 60 Hz. At each sample compare the last Chromium presentation with
the latest draw whose JavaScript call has returned. This assumes zero
remaining GPU and compositor time. It does not change callbacks, the
simulation, or the camera target.

Intersect the two schedules at the same possible browser time. Each frame
owns its left endpoint and excludes the next frame's start. Apply timeline
alignment uncertainty only to measured presentation. Report counts that
hold at every or at any possible alignment for each sample. Range endpoints
need not sum. Late and ahead mean more than 10 cm on the corresponding
side of the regional foot along the door normal. A recovery ends inside
that tolerance. An overshoot changes a late sample to one too far ahead.

| Visit and path | Samples | Late, measured → immediate | Recovered | Overshot | Ahead, measured → immediate |
|---|---:|---|---:|---:|---|
| Control, recorded | 306 | 25 → 17–18 | 0 | 7–8 | 104–105 → 127–129 |
| Control, clipped | 306 | 27–28 → 19–20 | 5–7 | 1–3 | 84–86 → 119–121 |
| Paced, recorded | 113 | 44 → 24–26 | 18–20 | 0 | 0 → 0 |
| Paced, clipped | 113 | 36 → 20–21 | 14–15 | 1 | 0 → 1 |
| Earlier default, recorded | 492 | 223–224 → 169–170 | 25–28 | 27–28 | 96 → 125–126 |
| Earlier default, clipped | 492 | 295 → 233–235 | 60–62 | 0 | 53–54 → 67 |
| Earlier short, recorded | 116 | 29–30 → 19 | 2 | 8–9 | 41–42 → 51 |
| Earlier short, clipped | 116 | 29–30 → 19 | 8–9 | 1–3 | 36 → 44–45 |

No new late samples appeared. For each sample still late, first separate
those before the opening and those with no newer completed draw. Otherwise
start at the measured position and allow 10 cm for each later completed
draw. If that still falls short, more draws or a different starting
position are necessary. If it suffices in one dimension, the recorded
targets still need to change. This test ignores lateral movement and
collisions and establishes only a necessary condition.

| Visit and path | Before opening | No newer draw | Too few draws | Budget sufficient, position still late |
|---|---:|---:|---:|---:|
| Control, recorded | 1–2 | 0 | 2–7 | 9–14 |
| Control, clipped | 1–2 | 0 | 2–7 | 10–17 |
| Paced, recorded | 1–2 | 0 | 0–2 | 22–23 |
| Paced, clipped | 1–2 | 0 | 0–1 | 18–19 |
| Earlier default, recorded | 3 | 0 | 104–111 | 56–62 |
| Earlier default, clipped | 3 | 6 | 152–161 | 65–72 |
| Earlier short, recorded | 0 | 0 | 4–5 | 14–15 |
| Earlier short, clipped | 0 | 0 | 4–5 | 14–15 |

The paced visit benefits most consistently from an earlier presentation.
On the control, all removed late samples on the recorded path overshoot.
A timing change alone cannot address both behaviours. These are fixed
software Chromium traces. A faster renderer could also change the callback
schedule and packet processing.

### Live 10 cm return cap

Use `walk-display=chord` on a page with the replicated door and ordinary
prediction. The [camera module](../../../knowledge/modules/walk-chord-view.md)
starts on a consecutive opening in the same epoch with forward movement
from the courtyard near the threshold. It clips each horizontal chord from
the last displayed foot toward the ordinary foot to 10 cm, interpolating
height by the same fraction. Sweep against the contact scene and current
panel. Continue through drain release and any remaining catch-up on key
release. On reversal or closure cancel pacing and check the return segment
against current geometry until clear. A new grant drops the previous view.
The ordinary predictor, sender and regional step timing remain unchanged.

Use the same region tracing and page instrumentation as the paced page
experiment. The launcher applies the switch only to the WebTransport
walker. The check requires a full 48-command closed window, ordinary
retries, an active correction, the served page and module hashes and a
match within one micrometre on every captured foot. Verify the eye against
the renderer and sweep all three paths through the last open draw.

```sh
OSAGE_DOOR_PACED_CAMERA=chord OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE=1 \
  python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$runs/chord-page-wt" --collision page --s5 webtransport --walk-admission-hint
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/chord-page-wt" \
  --check-chord --clearance-wasm "$wasm" > "$runs/camera-chord.json"
```

The local software Chromium S5 visit verified 63 and 57 acknowledged
positions across two crossings and four revisions. All 283 camera feet
matched the independent clipped replay exactly. The recorded, ordinary
and replayed paths each cleared 67 open segments on draws 189–255. The
first correction changed draws 195–202. The camera had already caught
up by drain release on draw 239. A separate correction on draw 244 ended
on 245.

| Path on the same callbacks | Largest jump | Jumps over 10 cm | Ahead / behind by >10 cm | p95 error | Crossing draw |
|---|---:|---:|---:|---:|---:|
| Ordinary | 37.01 cm | 4 | 87 / 23 | 55.98 cm | 195 |
| Live cap | 10.00 cm | 0 | 80 / 25–26 | 55.98 cm | 196 |

The cap delays the crossing by 38.70 ms. Across 254 held samples the
horizontal error exceeds 10 cm on 105–106 samples versus 110 for ordinary.
The cap limits sudden movement while the long lead persists. Keep it
opt-in. Immediate presentation would add 17 samples ahead and recover
only four delayed samples into tolerance on this visit.

### Holding on an empty admission tail

Repeat the two clearance comparisons and the single chord check above.
The local reports `camera-tail-live.json`, `camera-tail-short.json` and
`camera-tail-chord.json` compare three offline policies. Each starts at
the last closed foot and limits every open chord to 10 cm. Use the
ordinary view as the target even when replaying a paced or clipped visit.

* `empty` limits forward travel when the current accepted ACK explicitly
  reports an admitted cursor equal to its applied sequence during drain.
  Stop at the confirmed foot or stay at the displayed foot if already
  further forward. A missing cursor, a nonempty tail or release removes
  the hold. A retreat always follows the ordinary target under the cap.
* `empty_received` additionally requires the upper age at ACK completion
  to fit within the remaining input count divided by 60 Hz. That decision
  applies through the next accepted update.
* `empty_expiring` checks the same age budget again on each draw. Repeated
  draws cannot restart the timer. The budget limits how long the camera
  may wait. None of the three variants projects new steps.

Report the first match with ordinary at or after drain release separately
from any subsequent jump. The complete segment check continues through
the last open frame. Counts refer to 60 Hz samples during the held return.

| Visit | Cap alone, ahead / behind >10 cm | Empty, ahead / behind | Receipt gate, ahead / behind | Expiring, ahead / behind | Expiring p95 error | Crossing after restoration, all capped paths |
|---|---|---|---|---|---:|---:|
| Ordinary control | 84–86 / 27–28 | 0–1 / 84–86 | 0–1 / 84–86 | 72–75 / 27–28 | 55.97 cm | 2672–2682 ms |
| Paced callbacks | 0 / 36 | 0 / 36 | 0 / 36 | 0 / 36 | 24.27 cm | 1312–1315 ms |
| Earlier default queue | 53–54 / 295 | 33 / 408–409 | 53–54 / 295 | 53–54 / 295 | 55.99 cm | 3617–3622 ms |
| Earlier short queue | 36 / 29–30 | 0 / 51–52 | 0 / 51–52 | 22 / 29–30 | 37.24 cm | 766–769 ms |
| Live chord callbacks | 80 / 25–26 | 0 / 43–45 | 0 / 43–45 | 62 / 25–26 | 55.98 cm | 2333–2336 ms |

All three variants kept the capped crossing draw and peak displacement
at or below 10 cm. Each cleared 263 segments across the five visits.
The unrestricted hold needed 827 ms after release to catch up on the
control and 1,963 ms on the earlier default queue. Two ACKs in that
default trace were already over two seconds old at receipt. The receipt
gate rejected both but kept the control's 827 ms lag. All other paths
matched ordinary on the release draw. No path retained lag at closure.

Expiry constrained the target on six control draws, six earlier short
queue draws and nine live chord draws. It reduced lead without increasing
late counts against the simple cap on these traces. The earlier short
queue's p95 error fell from 55.26 to 37.24 cm. The other four p95 values
stayed unchanged. These results depend on the recorded callback schedule
and the measured clock bounds. They do not predict a gain on every visit.

### Live per-draw expiry

Use `walk-display=expiring` only when the server and page share a clock.
This uses the same opening, sweep and 10 cm cap as the chord experiment.
During drain an accepted pose with an explicit admission cursor equal to
the applied sequence can restrict forward travel. Pick the farther of
the confirmed and last displayed feet along the outward normal, only
when both trail the ordinary target. Check the age since preparation
at receipt and again before each draw. The inclusive budget is the
pending count at receipt divided by 60 Hz. A newer accepted pose
supersedes the previous hint even when the new cursor is absent.

Keep the S5 tracing settings from the live cap trial. Use a fresh trial
directory for each visit.

```sh
OSAGE_DOOR_PACED_CAMERA=expiring OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE=1 \
  python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$runs/expiry-page-wt" --collision page --s5 webtransport --walk-admission-hint
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/expiry-page-wt" \
  --check-expiring --clearance-wasm "$wasm" > "$runs/camera-expiry.json"
```

The live check requires each decision to fall between callback entry
and rendering. It compares every hold and camera foot with a shared-clock
replay at that decision time. It also reports the maximum discrepancy
from the conservative replay at render start. Check the recorded,
ordinary, bounded and three empty-tail paths through the last open draw.

To recheck a trial recorded with earlier code, pass `--chord-sources`
with a directory containing the matching `client.js` and
`walk-chord-view.js`. Both files must match the served hashes.
The clearance check separately runs the current page filter against
the frozen return input through release using the upper clock bound.
On the archived simple-cap visit this reproduced the nine expected
holds on draws 196–204 and matched the independent expiring path through
draw 239. Those nine holds are counterfactual.

The first live expiry visit had 210 draws. All matched both replays.
No target needed a hold. The six paths each cleared 38 segments.
The simple cap and expiring view both cut the peak from 25.25 to
10 cm and crossed on the ordinary draw 163. Across 125 samples the
count behind by over 10 cm rose from 58–59 to 64–66. No path led by
over 10 cm. The p95 error remained 30.33 cm.

The second visit (`expiry2-page-wt`) held on draws 136–142. All 203
draws matched the decision-time and conservative replays exactly.
All six paths cleared 54 segments each. The camera matched ordinary
at drain release on draw 165. Both visits verified the full 48-command
return window and the final closed revision.

| Second visit, 117 samples | Peak jump | Ahead / behind by >10 cm | p95 error | Crossing draw |
|---|---:|---:|---:|---:|
| Ordinary | 25.15 cm | 38 / 27 | 54.27 cm | 136 |
| Simple cap replay | 10 cm | 33 / 29 | 54.27 cm | 137 |
| Live expiry | 10 cm | 22 / 29 | 35.33 cm | 137 |

Expiry removed eleven leading samples relative to the simple cap.
Both capped paths crossed 37.51 ms after ordinary. Only one of the
two visits exercised the hold. Keep this option experimental, especially
while the cap adds delay when the ordinary view already trails the region.

### Catching up on confirmed or admitted motion

Repeat the two paired clearance runs, the archived chord check and the
two live expiry checks above. The reports here use `catch-local-{live,short,chord,expiry,expiry2}.json`.
Each replay keeps the ordinary targets, open interval, presentation
schedule and collision geometry of that visit. All changes are offline.

For each draw, take the latest accepted ACK by callback ordinal. Require
the same open revision and owner epoch. Use the actual decision timestamp
where recorded and draw start elsewhere. Evaluate empty-tail expiry on
the shared clock, including equality at the pending-duration deadline.
Use the regional timeline and presentation times only to score the paths.

* `catch_15` and `catch_20` allow a longer forward chord when the
  confirmed foot is more than 10 cm ahead of the last displayed foot.
  Limit its horizontal length to that outward distance and the selected
  15 or 20 cm ceiling. The ordinary target still bounds travel.
* `catch_admitted` uses the 15 cm rule. While draining, when the
  unexpired cursor covers the entire pending window, use the distance
  to the ordinary foot instead. This can spend distance before the
  server applies those commands. Partial and missing hints grant no
  such extension. Release ends this exception.
* All three retain the 10 cm allowance when the special condition
  fails. Each draw spends its own allowance once. The clearance check
  independently verifies the evidence for every longer chord.

The projected 10 cm bound and the clipped path agreed on every candidate
for all seven visits. On the first expiry visit the extra lag arose on
draws 164–166, with 6–7 affected samples. The confirmed foot was too
close to the displayed foot to justify longer chords there. Full admission
allowed 15 cm on 164 and 165. On the second visit the two extra samples
both came from draw 136. Confirmation alone covered the extension.
The per-draw counts can overlap under clock uncertainty.

Each count below measures held samples more than 10 cm behind the
region. The last two columns give jumps above 10 cm and time gained
at crossing in milliseconds, in the same order as the three alternatives.
The reference is the expiring 10 cm replay.

| Visit | Reference | Confirmed 15 | Confirmed 20 | Admitted 15 | Jumps | Earlier crossing (ms) |
|---|---:|---:|---:|---:|---|---|
| Ordinary control | 27–28 | 25 | 25 | 25 | 1 / 1 / 1 | 41.86 / 41.86 / 41.86 |
| Paced callbacks | 36 | 36 | 36 | 34–35 | 1 / 1 / 3 | 0 / 0 / 0 |
| Earlier default queue | 295 | 295 | 295 | 295 | 1 / 1 / 1 | 119.32 / 119.32 / 119.32 |
| Earlier short queue | 29–30 | 29–30 | 29–30 | 29–30 | 1 / 1 / 1 | 0 / 0 / 0 |
| Live chord callbacks | 25–26 | 25–26 | 23 | 25–26 | 2 / 1 / 2 | 0 / 38.70 / 0 |
| First expiry visit | 64–66 | 64–66 | 64–66 | 60–62 | 1 / 1 / 3 | 0 / 0 / 0 |
| Second expiry visit | 29 | 27 | 27 | 27 | 1 / 1 / 1 | 0 / 37.51 / 0 |

All three paths matched ordinary at release and the last open draw.
Each cleared 355 segments. The leading sample counts and upper p95
errors stayed unchanged. The 20 cm ceiling recovered the ordinary
crossing on the live chord and second expiry callbacks. Admitted 15
reduced lag on four visits at the cost of twelve jumps over 10 cm
across the seven visits. It also spent a longer chord on the earlier
short queue with no change in lag or crossing. Test a more selective
trigger before enabling any of these rules on the page.

### Selecting longer camera steps

Repeat the seven catch-up replays with the same commands and store the
five reports as `trigger-{live,short,chord,expiry,expiry2}.json`.
Compare three restrictions on the admitted 15 cm rule. Each still needs
current permission for the extra distance. All start with a 10 cm budget.

* `catch_repeat` requires the previous forward draw to have stopped
  short of its target because of its own distance budget. Evaluate this
  after applying the empty-tail hold. Reaching a held foot, reversing
  or reaching the ordinary target clears the flag.
* `catch_gap` requires the last applied foot to be at least 15 cm ahead
  of the displayed foot along the outward normal. Even a complete
  admission cursor cannot establish this gap on its own.
* `catch_either` allows the extension when either test passes. Both
  tests use the history of this path, so the resulting jumps can differ
  from the union of the two separate lists.

The JavaScript clearance check reconstructs each target and budget from
the captured callbacks and ACKs. It checks every foot against the Python
path within 10 nanometres, including draws where no extension was taken.

Each cell gives the number of held samples more than 10 cm behind
the region, followed by the number of jumps above 10 cm.

| Visit | Admitted 15 | Repeat | Confirmed gap | Either |
|---|---|---|---|---|
| Ordinary control | 25 / 1 | 27–28 / 1 | 25 / 1 | 25 / 1 |
| Paced callbacks | 34–35 / 3 | 34–35 / 2 | 36 / 1 | 34–35 / 3 |
| Earlier default queue | 295 / 1 | 295 / 0 | 295 / 0 | 295 / 0 |
| Earlier short queue | 29–30 / 1 | 29–30 / 0 | 29–30 / 0 | 29–30 / 0 |
| Live chord callbacks | 25–26 / 2 | 25–26 / 1 | 25–26 / 1 | 25–26 / 2 |
| First expiry visit | 60–62 / 3 | 60–62 / 2 | 64–66 / 1 | 60–62 / 3 |
| Second expiry visit | 27 / 1 | 29 / 1 | 27 / 1 | 27 / 1 |
| Total jumps | 12 | 7 | 5 | 10 |

The combined rule retained all four reductions in late samples.
Each individual test lost two of them. All three restrictions removed
the 11.09 cm jump on draw 146 of the earlier short queue without a
timing penalty. They also removed the 12.95 cm jump on draw 88 of the
earlier default queue. That put the crossing back on draw 89, losing
119.32 ms against admitted 15. The other six crossing times matched
admitted 15, including its 41.86 ms gain on the ordinary control.

All three paths cleared 355 segments each, matched ordinary at release
and closure, and left lead counts and p95 error unchanged on each visit.
The earlier default queue still had 295 late samples in every variant.
These fixed-schedule results do not establish how a live page would
change delivery or presentation timing. Keep page defaults unchanged.

### Live selective catch-up

Select `walk-display=combined` for the WebTransport walker on the same
host as the region. Use the same S5 tracing and short queue settings as
the expiry trials. Leave the operator and default walker unchanged.

```sh
OSAGE_DOOR_PACED_CAMERA=combined OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE=1 \
  python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$runs/combined-page-wt" --collision page --s5 webtransport --walk-admission-hint
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/combined-page-wt" \
  --check-combined --clearance-wasm "$wasm" > "$runs/camera-combined.json"
```

Record the decision time, empty-tail hold, horizontal budget and whether
that budget clipped a forward target. A confirmed gap of at least 15 cm
or a preceding clipped forward draw can enable a longer chord. Limit
that extension to current confirmed progress, except when the whole
frozen queue is admitted and the shared-clock deadline still holds.
Missing permission leaves the 10 cm cap. Continue sweeping each step
against the contact scene and the current leaf.

Check the live eye against the recorded foot and compare every decision
with the independent selective replay. Compare ordinary and admitted 15
using the same callbacks. For an older expiry capture use the archived
`client.js` and `walk-chord-view.js` with `--chord-sources`. The current
combined view can then be exercised off screen through release.

The archived first expiry trial reproduced longer steps on draws 148,
164 and 165 with the current combined module. In the new software
Chromium visit, all 179 captured feet matched the selective replay
exactly. Both crossings verified 52 and 49 acknowledged positions
respectively. The full 48-command return window and four revisions
were present. All twelve paths cleared 40 open segments each.

| Path, 113 samples | Peak step | Steps over 10 cm | Samples behind by over 10 cm |
|---|---:|---:|---:|
| Ordinary | 25.22 cm | 3 | 67–69 |
| Simple cap | 10 cm | 0 | 74–75 |
| Admitted 15 | 15 cm | 3 | 73–74 |
| Live combined | 15 cm | 2 | 74–75 |

All four crossed on draw 137, 1,312–1,317 ms after restoration. None
led by over 10 cm. The p95 error remained 46.66 cm. The combined rule
skipped the extension on 137 and spent 15 cm on 138 and 139. On 139
the latest ACK had applied 6007 and admitted all commands through 6015.
Its age rose from 115 to 174 ms on draw 140, exceeding the 133.33 ms
budget for eight commands. The cap returned to 10 cm. No empty-tail
hold was needed. The camera matched ordinary on drain release at 142,
then corrected again on 143–144 and caught up on 145.

The additional motion bought no reduction in late samples against
the simple cap on this visit. Admitted 15 recovered one sample but
still trailed ordinary. Keep both options experimental. A large part
of the delay already exists in the ordinary view before any cap.

### Where the ordinary view falls behind

Run the clearance comparisons and live view checks above. The eight
visits are in `delay-{live,short,chord,expiry,expiry2,combined}.json`.
Use the recorded ordinary foot before any experimental camera filter.
For each 60 Hz regional sample from restoration to the earliest possible
key release, find the last presented image, the last completed draw
and the last completed predictor event at one possible browser instant.
The intersection uses the measured clock bounds and presentation spread.
On a timestamp tie, the last completed event in callback order wins.

For a visible foot more than 10 cm behind the region, inspect the
following positions in order. Count the first one within 10 cm along
the outward normal. Stop separately if it overshoots by more than 10 cm.

1. `presentation` uses the ordinary foot of the last returned draw.
2. `smoothing` uses the predictor position at that draw's ordinal,
   before applying the display offset.
3. `draw_wait` uses the latest completed predictor event, including
   events that have yet to appear in a draw.
4. If prediction still trails, `stale_pose` counts cases where the
   latest accepted regional foot also trails. `prediction_only` counts
   the rest. A trailing pose alone cannot identify a network bottleneck.

Intervals count samples meeting a condition under all or any feasible
alignments. Different upper bounds can include the same sample.
The independent `unsmoothed` comparison removes only the offset on the
original presented draw. The `returned` comparison changes only the
presentation time. Neither schedules a new draw.

| Visit | Visible late | Presentation | Smoothing | Draw wait | Both pose and prediction still late | New lead at immediate presentation |
|---|---:|---:|---:|---:|---:|---:|
| Ordinary control | 25 | 0 | 0 | 0 | 16–17 | 22–25 |
| Paced callbacks | 28 | 5–6 | 6–7 | 2 | 9 | 7 |
| Earlier default queue | 223–224 | 25–28 | 0 | 1–2 | 152 | 29–30 |
| Earlier short queue | 29–30 | 2 | 6 | 1 | 12 | 9–10 |
| Live chord callbacks | 23 | 0 | 0 | 0 | 16 | 17 |
| First expiry visit | 58–59 | 24–25 | 0 | 4 | 28 | 0 |
| Second expiry visit | 27 | 2 | 0 | 0 | 20 | 9–12 |
| Combined visit | 67–69 | 30–33 | 9–10 | 2 | 18–19 | 3 |

Across 1,636 samples, 480–485 ordinary positions were late. The
first three stages recovered 88–96, 21–23 and 10–11 samples respectively.
The table omits overshoots from those recoveries. In every case that
remained late, the accepted pose also trailed the region. The earlier
default queue alone accounted for 152 of these 271–273 cases. Durations
vary across visits, so the pooled counts weight longer stalls more.

Immediate presentation has the largest measured recovery opportunity
on the combined visit. It would also introduce 96–104 new leading samples
across the eight visits, including 29–30 on the earlier default queue.
Removing only smoothing at the original presentation times would
recover 30–34 samples and introduce twelve leading samples. Neither
change resolves the largest residual. Prioritize tracing the missing
progress through regional publication, delivery and browser acceptance
on the default queue, with the short queue as a control. Keep the
ordinary camera and presentation policy unchanged.

### Following late positions through the sender

Use the paired `--compare-short` clearance command above. Each visit's
`residual_packets` report covers the `stale_pose` samples left by the
ordinary delay comparison. For each deadline, walk back from the
regional foot through the uninterrupted sequence of steps within 10 cm
along the outward normal. Match the first step to its tick and find
that tick's last step. Several commands can share a tick. Check the
session's state preparation, gateway offer and pop for that tick.

Separately find the first accepted position covering the required
progress. Flag a position beyond the far edge of the tolerance.
Check the actor, session, applied sequence, regional foot and state
tick against the browser callback and its exact datagram read. Use the
matching QUIC offers and sampled counters to bound construction. Keep
the earliest and latest possible times when identical fragments could
match. The read request can precede construction.

Each row contains signed offsets in milliseconds from the sample
deadline. Negative values precede the deadline. Counts are by sample,
so a single packet can contribute to many deadlines. A missing stage
has no offset. Earlier states may have been combined or discarded.
The accepted packet need not come from the first qualifying tick.

The paired receipt `residual-final-short.json` covers all 152 and 12
residual samples under both clock extremes. The final step of the
first qualifying tick stayed in range for every sample. The accepted
position came from that same tick on 146 and six samples respectively.
All other accepted positions came from later ticks and stayed in range.

| Milestone reached by deadline | Default 1 MiB | Short 8 KiB |
|---|---:|---:|
| Regional step, tick end, state preparation, gateway offer and pop | 152 | 12 |
| Eventually accepted state prepared | 152 | 10 |
| Accepted state popped and fragment offered to QUIC | 152 | 9 |
| QUIC construction | 0 | 5 |
| Browser read requested | 0 | 2 |
| Read complete and SDK dispatch | 0 | 1–2 |
| Browser prediction accepted the pose | 0 | 0 |

Eight distinct delivered fragments cover the default samples and two
cover the short samples. The interval from QUIC offer to construction
was bounded by 2,151–2,291 ms on the default visit and 40–110 ms on the
short visit. Even the earliest possible default construction missed
its sample deadline by over 996 ms. Faster browser acceptance alone
could not have recovered these default samples. On the short visit,
five samples already had a constructed packet by the deadline.

The two visits differ in timing and residual sample count. These
intervals identify where the qualifying fragments waited. They cannot
establish the effect of changing queue capacity across workloads.
Keep the short queue experimental pending a check of the traffic
ahead of these eight fragments and the effect on other readers.

### Traffic ahead of the late fragments

The same `--compare-short` check writes `sender_backlog` for both
sessions (`backlog-final-short.json`). Count distinct walker reads
once. Keep all candidate offers when equal sizes prevent identification.
In these visits each of the ten reads matched one second fragment.

Reconstruct the successful offers still queued at the pre-offer space
reading using the [pending suffix](../../../knowledge/algorithms/datagram-pending-suffix.md).
Both sessions fit 33 bytes of accounting per record. The frame counter
is read before free space, so use the next counter as an upper bound
on construction at that snapshot. Subtract construction from total
removals and enforce monotonic cumulative discard bounds. Exclude
uniquely delivered records from the possible eviction count. These
are retrospective bounds under FIFO removal.

Measure pauses between the end of the target offer and its earliest
possible construction. Equal frame counters prove no DATAGRAM
construction from the end of the earlier read to the beginning of the
later one. Sum only proven intervals of at least 1/30 s. The same pause
can affect several fragments. Do not sum durations across rows or
interpret a flat DATAGRAM counter as a complete stop in UDP traffic.

| Read | Pending records | Offered before restoration | Pending records later discarded | Proven pauses ≥ 1/30 s | Total proven ms in those pauses |
|---|---:|---:|---:|---:|---:|
| Default 765 | 121 | 98 | 0 | 23 | 1,622 |
| Default 767 | 123 | 98 | 0 | 23 | 1,622 |
| Default 771 | 123 | 94 | 0 | 25 | 1,640 |
| Default 773 | 127 | 94 | 0 | 25 | 1,610 |
| Default 777 | 122 | 87 | 0 | 26 | 1,645 |
| Default 779 | 124 | 87 | 0 | 25 | 1,589 |
| Default 830 | 105 | 16 | 0 | 24 | 1,633 |
| Default 833 | 102 | 9 | 0 | 24 | 1,667 |
| Short 492 | 6 | 0 | 0 | 1 | 66 |
| Short 494 | 6 | 0 | 0–2 | 1 | 40 |

Every suffix included exactly one earlier fragment of the same tick.
All other pending records were older states. The default queue built
all 102–127 predecessors before each target. On the short queue, 230
previous discards had already accumulated by both target snapshots.
The remaining six records preceded read 492 through construction.
Four to six preceded read 494 through construction.

Compare the first and last offer snapshots in the first second after
restoration. All space readings in this window were exact.

| Session | Offers | Peak observed pending | Construction counter increase | Discards |
|---|---:|---:|---:|---:|
| Default walker | 52 | 127 | 30 | 0 |
| Default operator | 52 | 1 | 50 | 0 |
| Short walker | 58 | 7 | 35 | 21–22 |
| Short operator | 58 | 1 | 56 | 0 |

The operator used the same initial capacity as the walker in each
visit. Its SDK received the walker across the doorway before reclosure
at about 729 and 480 ms respectively. There is no comparable queue
buildup on this peer. The two runs cannot establish a latency benefit
for arbitrary readers. The short queue trades backlog for evictions,
including incomplete split states. Keep the default until the contents
and replacement coverage of those discarded states are understood.

### Evictions and the next visitor positions

Repeat the paired short-buffer check. In `coverage-final-short.json`
the `eviction_coverage` section tracks **which offers were removed**
during the first second after restoration. Start with the exact pending
suffix at the first pre-offer reading. At each enqueue allow construction
before or after the write, subject to the observed frame counters, timer
bounds and next exact space reading. Reject any order evicting a uniquely
received fragment. Use the existing oldest-first finite queue model and
retain every distinct compatible list of victims and causing offers.

The earlier snapshot comparison stopped immediately before the final
offer. The replay includes that enqueue and checks the next transition
without counting its losses. On the short visit this resolves the
earlier 21–22 range to 22 before offer 7202. That offer evicted 7195
from tick 4778. The result is 23 evictions during the full second.
The default visit had zero. Both counts are conditional on the fitted
queue model.

For each victim, look for the walker and operator transform IDs in
other fragments of the same publication. Separately find the first
browser read carrying each ID at a strictly newer state tick. Read order
matters because later ticks can arrive first. Bracket elapsed time with
the start and end of the enqueue and the measured clock offsets.

Each run had one compatible eviction list. Six short-queue victims
were already queued at restoration. The other 17 match exactly the
17 unobserved offers among 58 sent in the first second. All 52 default
offers in that interval were eventually observed.

| Short-queue publications with new offers | Ticks | Evicted fragments | Visitor IDs observed on that tick |
|---|---:|---:|---|
| First fragment evicted | 7 | 7 | Both |
| Second fragment evicted | 6 | 6 | Neither |
| Both fragments evicted | 2 | 4 | Neither |

For ticks 4754, 4761, 4766, 4771, 4773, 4774, 4776 and 4777,
neither visitor appeared in a same-tick read. Both IDs reappeared
together in newer reads 45.26–91.84 ms after the corresponding
evictions, or 176.06–224.93 ms after original state preparation.
Across all victims including the older queue, eleven ticks lacked both
IDs and the corresponding delays from eviction were 44.46–107.50 ms.

A later transform proves another observation of the visitor. The
capture does not identify every component of an evicted fragment or
show that the newer read carried equivalent changes. Use sender-side
field evidence before treating a fragment as safe to drop. The default
capacity and scheduling policy remain unchanged.

### Component replacement after eviction

Use the S5 page setup with the normal reader and camera. Enable the
short queue and per-connection field trace for this visit only.

```sh
(
  unset OSAGE_DOOR_PACED_CAMERA OSAGE_DOOR_READ_AHEAD OSAGE_DOOR_CLOCK OSAGE_DOOR_DEFER_REPEATS OSAGE_DOOR_RESUME_AT
  export OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_MOTION_QUALITY=default OSAGE_DOOR_PAGE_WORK=1
  export OSAGE_TRACE_MIRROR_SOURCE=paris.door/1 OSAGE_S5_APPROACH_MS=200000
  export OSAGE_TRACE_DATAGRAM_FIELDS=1 OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE=1
  export RUST_LOG=info,osage_datagram_fields=trace,osage_datagram_values=trace,osage_mirror_queue=trace,osage_datagram_queue=trace,osage_input_cutoff=trace,osage_datagram_clock=trace,osage_input_timing=trace
  python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$runs/fields-page-wt" \
    --collision page --s5 webtransport --walk-admission-hint &&
  python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/fields-page-wt" \
    --check-fields > "$runs/fields.json"
)
```

The [field comparison](../../../knowledge/algorithms/datagram-field-replacement.md)
checks every walker state offer and matches each decoded state read.
The first visit overlapped a Rust test build. The repeat ran without
that build. Both clients confirmed closed revision 4 in each visit.
The visits differed in timing and cannot isolate a build effect.

| Walker connection | First visit | Repeat |
| --- | ---: | ---: |
| Offers checked across visit | 7412 | 7248 |
| State reads matched | 710 | 813 |
| Packet constructions between first-second offer samples | 0 | 53 |
| Evictions during first second | 57 | 10 |
| Of those, offered before restoration | 7 | 6 |
| Repeated / superseded / absent field occurrences | 119 / 904 / 0 | 29 / 166 / 0 |
| Delay from eviction to next walker transform, ms | 1087–2057 | 56–138 |

Each interval admitted one eviction order. All visitor transforms and
walk poses in the evicted fragments repeated byte for byte. All changed
values were transforms of other entities. On the first visit a single
accepted callback at tick 4612 covered 29 evicted walker poses. On the
repeat, tick 4562 advanced the applied sequence from 6163 to 6181 for
three earlier poses. Tick 4564 repeated 6181 for the remaining pose
and the browser ignored it.

The separate `first_second_fields` report follows offers made during
that second through departure. On the first visit, 50 of 57 offers
were evicted within the second and the last seven afterwards. By
1128.74 ms all had left the queue. Their 1035 field occurrences had
115 repeated and 920 changed replacements. On the repeat, four of
58 offers were evicted, with eight repeated and 76 changed values.
By 1007.04 ms all had left. Neither visit had an unread offer outside
the inferred evictions in this group.

These captures leave open what happens when the walker advances
during eviction. Test a changing pose and a newly applied sequence
before changing the default queue or scheduling policy.

### Evicted poses during active walking

The outage itself includes the last inputs in flight to the region.
Replay from the first offer after cut installation up to the last
enqueue before restoration. Use the same short-queue field capture
as above. The stricter check requires motion during a victim tick.

```sh
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/fields2-page-wt" \
  --check-moving-fields > "$runs/moving.json"
```

Both modes report `outage_fields.resumed_motion`. Count a match only
for a certain eviction with a changed walker transform and walk pose
in the same offer, replaced together in the same read. Require that
read to supply the first accepted sequence after restoration. Infer
the regional sequence from the last input consumed through each tick.
The displacement compares horizontal feet at consecutive tick ends.
The first draw after acceptance must still have that sequence as its
latest acknowledgement for the stricter check to pass.

The first visit had 112 certain outage evictions. Four changed pairs
led to sequence 6021, all from stationary ticks. The repeat had 107
certain outage evictions. Four changed pairs led to sequence 6181.

| Repeat offer | Tick | Regional sequence | Travel in tick | Distance to resumed position |
| ---: | ---: | ---: | ---: | ---: |
| 6674 | 4504 | 6171 | 0 cm | 14.00 cm |
| 6678 | 4506 | 6175 | 0 cm | 14.00 cm |
| 6680 | 4507 | 6177 | 4.67 cm | 9.33 cm |
| 6682 | 4508 | 6179 | 4.67 cm | 4.67 cm |

Read 659 at packet tick 4562 advanced the walker from sequence 6163
to 6181 about 144–148 ms after restoration. Draw 131 presented
393–397 ms after restoration with 6181 still current. The drawn foot
was 7.68 cm from that regional position. The local door revision was
still 2 at acceptance while the region had already opened the door.
The evidence establishes recovery of a newer position. It leaves the
visual effect of skipping intermediate positions unresolved.

### The last closed frame and the first open frame

A newer regional position can reach the predictor while the local
door is still closed. Use the same short-queue captures as above.
The optional WebAssembly replay verifies the served walker, panel
module and kernel hashes against the visit.

```sh
wasm=target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/fields-page-wt" \
  --check-fields --clearance-wasm "$wasm" > "$runs/transition.json"
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/fields2-page-wt" \
  --check-moving-fields --clearance-wasm "$wasm" > "$runs/transition2.json"
```

Check the four renderer corners against the authored hinge, dimensions
and angle for each revision. Measure horizontal signed distance to the
oriented rectangle, including its ends, less the 30 cm physical radius.
Check that the capsule centre is within the panel height. Allow 2 mm
numerical tolerance. Verify that the camera is 1.65 m above the drawn
foot and that Chromium supplied presentation feedback for every draw
from the preceding frame through both events.

| Measured interval or position | First visit | Repeat |
| --- | ---: | ---: |
| Resumed callback duration | 34.9 ms | 10.6 ms |
| Callback completion to resumed draw start | 13.2 ms | 19.5 ms |
| Callback completion to local opening | 54.0 ms | 46.4 ms |
| Last closed draw | 145 | 131 |
| Last closed signed clearance | −1.28 cm | −6.32 cm |
| Local opening to first open draw start | 46.6 ms | 24.1 ms |
| Local opening to renderer start | 68.3 ms | 33.4 ms |
| Open renderer duration | 11.5 ms | 5.5 ms |
| Renderer end to presentation | 187.5–187.9 ms | 206.2–206.7 ms |
| Local opening to open presentation | 267.3–267.7 ms | 245.1–245.6 ms |
| First open signed clearance | 53.01 cm | 66.33 cm |

The final interval after rendering includes all remaining work through
compositor presentation. It cannot isolate GPU time. Both negative
clearances describe the displayed capsule. Regional motion already
used the open revision. Replaying a closed-panel sweep from the last
displayed foot held both overlapping frames at contact and left the
first open foot unchanged.

#### Opt-in panel view

Run the short-queue field recipe with `OSAGE_DOOR_PACED_CAMERA=panel`
on the capture command and a fresh `panel-page-wt` folder. This sets
`walk-display=panel` on the walking page. The view clips the proposed
foot against the locally closed leaf only within one predictor and
for displacements up to one metre. The simulation and reconciliation
target remain unchanged. Opening immediately releases this constraint.

```sh
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/panel-page-wt" \
  --check-panel --clearance-wasm "$wasm" > "$runs/panel.json"
```

The check requires an overlapping closed target, a clear displayed
foot throughout the bracket and a matching WebAssembly replay. A
capture with no conflicting target cannot establish prevention.

The first panel visit held about 3 mm of clearance, but its targets
were already at contact. The strict check rejected that visit. A
second capture in `panel2-page-wt` passed the same check. Both clients
confirmed closed revision 4. The replay matched the displayed feet
within 1 µm and left the simulated body at its original position.

| Draw | Local revision | Target clearance | Display clearance |
| ---: | ---: | ---: | ---: |
| 131 | 2 | 0.00 cm | 0.30 cm |
| 132 | 2 | −8.85 cm | 0.30 cm |
| 133 | 2 | −11.68 cm | 0.30 cm |
| 134 | 3 | 62.30 cm | 62.30 cm |

The resumed callback took 28.5 ms. The local opening followed its
completion by 75.2 ms. The first open draw began 36.1 ms after the
local opening and appeared 200.3–200.8 ms after it. The displayed
step at release was 13.26 cm while the target moved 1.27 cm. On the
two ordinary traces the same offline sweep increased the opening
steps from 0.66 and 3.46 cm to 1.95 and 9.78 cm respectively. These
are single transitions with different timing. Keep the guard opt-in
while testing a bounded release against both clearance and lag.

### Bounded release after panel contact

Replay both panel visits with the same draw and presentation times.
The first visit supplies a control with no overlapping target. Use
the stricter prevention check on the second.

```sh
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/panel-page-wt" \
  --check-fields --clearance-wasm "$wasm" > "$runs/confirmed1.json"
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/panel2-page-wt" \
  --check-panel --clearance-wasm "$wasm" > "$runs/confirmed2.json"
```

Start at the last closed foot. Clip each horizontal step toward the
ordinary open target until the last closed input is acknowledged.
Finish any outstanding correction before releasing the limit.
The optional crossing exception uses the latest accepted position
available at draw start for this open revision and owner epoch.
Allow extra travel only along the current chord to the nearest of
the target, the confirmed station and 1 cm beyond the plane. Keep
the 10 cm budget if that point lies beyond the exception ceiling.
Stop offering the exception after crossing.

Each cell gives the first visit followed by the second. Stable match
is elapsed presentation time from the first open frame until the
last correction has cleared. Delay is relative to each recorded
crossing. Lag measures horizontal separation from the ordinary target.

| Limit | Peak step (cm) | Peak lag (cm) | Stable match (ms) | Crossing delay (ms) |
| --- | ---: | ---: | ---: | ---: |
| Recorded | 37.36 / 32.68 | 0 / 0 | 0 / 0 | 0 / 0 |
| 8 cm | 8 / 8 | 42.09 / 38.62 | 640 / 678 | 88 / 64 |
| 10 cm | 10 / 10 | 36.09 / 32.62 | 542 / 595 | 88 / 64 |
| 12 cm | 12 / 12 | 30.09 / 26.62 | 467 / 496 | 43 / 0 |
| 15 cm | 15 / 15 | 22.36 / 20.61 | 428 / 440 | 43 / 0 |
| 10 cm, crossing up to 15 cm | 12.74 / 11.78 | 33.35 / 30.85 | 506 / 544 | 43 / 0 |
| 10 cm, crossing up to 25 cm | 22.15 / 11.78 | 23.94 / 30.85 | 467 / 544 | 0 / 0 |

The last variant retained draws 159 and 138. The preceding feet
were 21.74 and 11.36 cm short of the plane. The accepted feet were
about 4.1 mm beyond it. On the second visit the first open step fell
from 13.26 to 10 cm. The target matched after 53 ms and diverged
again at crossing, so first match understates recovery time.

The independent JavaScript check reconstructed each decision.
For every path, 38 and 31 segments respectively passed the open
panel and scene sweeps, including stationary capsule checks. These
are offline results. A live trial still needs to check the timing
and the effect of release on later input and presentation.

### Live confirmed panel release

Use the short-queue field recipe with `OSAGE_DOOR_PACED_CAMERA=release`
on the capture command and a fresh `release-page-wt` folder. This selects
`walk-display=release` for the walking page. The camera keeps the
closed-panel guard and applies the 10 cm limit on an outward opening
while draining. An extra step up to 25 cm requires a confirmed crossing
on this predictor, grant and open panel. Measure the required chord
to the nearer of the target, confirmed station and 1 cm beyond the
threshold. Sweep from the last displayed foot. Finish catching up
after drain before retiring the cap.

```sh
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/release-page-wt" \
  --check-release --clearance-wasm "$wasm" > "$runs/live-release.json"
```

The observer records the ordinary target, displayed foot, active flag
and budget. Reconstruct the path from the last closed foot and the
ordinary targets. Check every open foot to 1 µm through the closing
revision, including all frames after the last correction. Verify the
active interval and budgets separately, and check the recorded camera
and all six alternatives against the scene and panel. The strict check
requires an actual enlarged crossing step. Use `--check-fields` with
the same kernel for a visit that never needed one.

For archived panel captures add `--chord-sources` with a directory
containing the served `client.js` and, for release captures,
`walk-chord-view.js`. The checker verifies their recorded hashes.

Use `--check-release-view` with the same kernel to check the camera
independently of FIFO reconstruction. It still requires a single
sender, short buffer, matching client and kernel, complete input
history, rendered panels, a confirmed crossing exception and the
clearance checks. The report explicitly omits eviction analysis.

On the first release visit, draw 200 used a 14.01 cm step in place
of a 31.58 cm target step. Both paths crossed at that draw. The
largest lag was 17.57 cm. Draw 206 regained the target for the rest
of the opening, 380.47 ms after the first open presentation. All
73 open draws matched and 56 recorded segments passed the clearance
check. The last closed target overlapped by 6.52 cm while the display
kept a 3 mm margin.

The full queue check failed on this visit. Offer 4315 at tick 3332
showed 2154 occupied bytes. The closest FIFO suffix under the fitted
33 byte charge had 2096 bytes. No eviction identities can be
certified from that prefix.

A second Chromium visit in `release2-page-wt` passed the full
`--check-release` check, including 23 certain first-second evictions.
Both clients confirmed closed revision 4 on each visit.

| Live release measurement | First visit | Second visit |
| --- | ---: | ---: |
| Open draws matched | 73 | 41 |
| Recorded segments checked for clearance | 56 | 31 |
| Peak ordinary target step | 31.58 cm | 29.99 cm |
| Peak displayed step | 14.01 cm | 10.49 cm |
| Enlarged step and crossing draw | 200 | 146 |
| Added crossing delay against same-frame target | 0 ms | 0 ms |
| Peak horizontal lag from target | 17.57 cm | 25.95 cm |
| Stable match after first open presentation | 380.47 ms | 354.46 ms |
| Last closed target penetration | 6.52 cm | 16.29 cm |
| Last closed display clearance | 3.00 mm | 3.01 mm |

On the second visit the first match at draw 145 lasted only one
frame. The camera caught up for good at draw 152. The count of
held-input samples over 10 cm behind the region was unchanged from
the target on both schedules (20 and 41–43). The local target can
itself lead the region. Same-frame comparisons do not estimate the
effect of this extra camera work on frame scheduling. The release
remains opt-in.

### Confirmed travel after crossing

Run the [live release checks](#live-confirmed-panel-release) on the
two original schedules. Use `--check-release-view` on the first
capture because the queue prefix failed, and `--check-release` on
the second. The new paths are offline comparisons. All start with
the same confirmed crossing and use the same presentation timestamps.

Each later draw normally has 10 cm of horizontal travel. Test 15 cm
and 20 cm ceilings for extra progress up to the latest accepted
station on the current open leaf and owner epoch. The chord budget
uses the fraction of travel along the doorway normal. As a sensitivity
check only, allow 15 cm without that confirmation.

For an optimistic upper bound on progress, start at the actual crossing
station. At each subsequent draw take the greater of the previous bound
plus 10 cm and the latest eligible confirmed station. Even an unlimited
extra step to that station cannot advance farther under this rule.
Subtract the result from the target station and clamp at zero to bound
horizontal lag from below.

| Metric | First visit | Second visit |
| --- | ---: | ---: |
| Critical draw | 200 | 147 |
| Minimum possible peak lag from crossing | 17.57 cm | 25.95 cm |
| Observed peak lag | 17.57 cm | 25.95 cm |
| Peak step under either confirmed ceiling | 14.01 cm | 10.49 cm |
| Stable match under either confirmed ceiling | 380 ms | 354 ms |
| Unconfirmed 15 cm peak lag | 17.57 cm | 20.95 cm |
| Unconfirmed 15 cm stable match | 284 ms | 278 ms |
| Held samples over 10 cm ahead, confirmed | 81–82 of 257 | 37–38 of 111 |
| Held samples over 10 cm ahead, unconfirmed | 84 of 257 | 38–39 of 111 |
| Held samples over 10 cm behind, all three | 20 of 257 | 41–43 of 111 |

The confirmed variants never enlarged a post-crossing step. The
unconfirmed variant used three extra allowances on each schedule.
All retained the crossing draw, and the 56 and 31 segments per path
passed the independent capsule and panel checks. Faster target
matching can increase the time spent ahead of the region.

Both crossing callbacks had 24 pending inputs and an admission cursor
equal to the applied sequence. The next regional input was consumed
892–897 ms and 161–166 ms respectively after the presentation that
regained the target for good. A faster return of that next position
alone could not have reduced either measured peak.

The input gap starts when the region consumes the crossing sequence.
It ends when the next input enters its queue. Use the existing range
matcher for repeated datagrams. The gateway evidence identifies
coverage of the input without identifying which retry arrived.

| Refill evidence | First visit | Second visit |
| --- | ---: | ---: |
| Crossing → next input | 5927 → 5928 | 6004 → 6005 |
| Empty regional queue | 1306.8 ms | 667.8 ms |
| First covering offer relative to empty | −162 to −158 ms | −103 to −98 ms |
| First gateway receipt relative to empty | 1289.0 ms | 649.4 ms |
| Gateway receipt to admission | 17.8 ms | 18.4 ms |
| Admission to application | 1.2 ms | 4.1 ms |
| Covering offers before receipt | 68 | 35 |
| Offers with nonpositive desired size | 68 | 35 |
| Write promises fulfilled before earliest receipt | 8 | 7 |
| Median write settlement | 950.8 ms | 440.1 ms |

The write queue signalled pressure on every covering offer. All
observed promises eventually fulfilled. Settlement does not prove
delivery. The gap includes the outbound transport and the network.
Test a change to repeat scheduling separately from camera changes.

### Deferring repeated prefixes during live release

Keep the short queue, admission hint, page predictor and live release
camera. Repeat the capture recipe with `OSAGE_DOOR_DEFER_REPEATS=1`
in addition to `OSAGE_DOOR_PACED_CAMERA=release`. Leave send-on-pose,
bounded retry, private opening and early resume off. The writer defers
an unchanged prefix when desired size is nonpositive. A new endpoint
remains eligible. Use a fresh folder per visit.

```sh
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/release2-page-wt" \
  --compare-release-pressure "$runs/defer-release-page-wt" \
  --clearance-wasm "$wasm" > "$runs/pressure-pair1.json"
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/release-page-wt" \
  --compare-release-pressure "$runs/defer-release2-page-wt" \
  --clearance-wasm "$wasm" > "$runs/pressure-pair2.json"
```

Match the server, manifest, launcher, browser, served assets, network
profile, tracing settings and 48 encoded inputs. Reconstruct each
call while the head stays fixed and commands are pending. Count wire
bytes offered to the browser, including repeats. For each command
bracket the first covering gateway receipt, then record queue admission
and application relative to restoration. Subtract the ordinary upper
bound from the deferred lower bound and vice versa for time differences.

Inspect the input after the actual regional crossing and command 25
separately. The latter is the first command beyond the initial
24-command prefix. Count empty intervals between successive commands
of the window and clip them at restoration for the post-cut total.
The comparison covers input delivery and the camera. It makes no
claim about output eviction identities.

Both comparisons matched all 48 inputs with zero heading difference.
The ordinary captures preceded the deferred captures. Both visitors
confirmed closed revision 4 each time. The first ordinary capture in
chronological order is the second pair's control. Its previously
reported output FIFO discrepancy still applies.

| Measure | Pair 1 ordinary | Pair 1 deferred | Pair 2 ordinary | Pair 2 deferred |
| --- | ---: | ---: | ---: | ---: |
| Calls with the head frozen | 146 | 102 | 261 | 117 |
| Datagram offers | 146 | 31 | 261 | 36 |
| Offered bytes | 42083 | 7296 | 78113 | 8374 |
| Command 25 at gateway after restoration (ms) | 1028 | 117 | 3383 | 189 |
| Command 48 applied after restoration (ms) | 1427 | 715 | 3783 | 770 |
| Empty after restoration within window (ms) | 1014 | 135 | 3255 | 192 |
| Crossing command within window | 24 | 26 | 24 | 24 |
| Next admission relative to crossing (ms) | 668 | −214 | 1307 | −170 |
| First far-side presentation after restoration (ms) | 681–685 | 651–655 | 2277–2280 | 616–619 |
| Peak displayed step (cm) | 10.49 | 12.62 | 14.01 | 13.13 |
| Peak target lag (cm) | 25.95 | 17.94 | 17.57 | 18.50 |
| Stable match after first open frame (ms) | 354 | 495 | 380 | 489 |
| Stable match after restoration (ms) | 885–890 | 874–877 | 2506–2509 | 811–814 |
| Recorded clearance segments | 31 | 15 | 56 | 21 |

The next input was already admitted at both deferred crossings.
Neither deferred queue emptied again before command 48. All four
camera paths retained the target crossing draw and passed clearance.
Stable match took longer relative to the first open frame in both
deferred captures. Earlier visible opening more than offset that
difference relative to restoration. Bytes fell by 83% and 89% while
the observed windows also shortened. These two pairs cannot isolate
the effect of repeat scheduling from varying transport and rendering
conditions. Keep the default unchanged and reverse capture order
before drawing conclusions about the timing effect.

### One second after restoration

Capture the deferred arm first and the ordinary arm second. Use the
same settings as the previous pair, then run the checks with the
ordinary folder first regardless of capture order.

```sh
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/release4-page-wt" \
  --compare-release-pressure "$runs/defer-release3-page-wt" \
  --clearance-wasm "$wasm" > "$runs/equal3.json"
```

Re-run the two preceding comparisons for the earlier schedules.
The report checks that probe intervals do not overlap and records
their chronological order. Each arm uses the half-open second from
network restoration with forward input still held. Count every
walking offer in that second, including commands sampled after the
initial window drained. Use [shared offset bounds](../../../knowledge/algorithms/clock-window-totals.md)
for event counts. Outstanding writes describe tracked browser promises
immediately before each boundary. Count settlements taking over 100 ms
among offers in the window, even when they settle outside it.

Integrate empty time from regional admission and application snapshots.
An idle step means an actual service opportunity found no command.
Count presented frames separately from the 60 samples of the visible
camera. A held frame can contribute several samples. Renderer completion
to presentation includes all intervening work. Target lag measures the
distance between the displayed foot and the proposal on that same
frame. Regional lead and lag use the region's position at sample time.

All three pairs matched the 48 frozen inputs with zero heading
difference. Pairs 1 and 2 follow the order of the commands above.
Pair 3 reversed capture order. Its first ordinary visit
(`release3-page-wt`) failed the packet timing check. Raw browser receipt
times preceded host preparation by about half a second on some packets.
The cause remains unknown. Keep that trace excluded and pair the same
deferred visit with the next ordinary visit (`release4-page-wt`).

Each cell gives ordinary / deferred, regardless of capture order.

| First second | Pair 1 | Pair 2 | Pair 3 |
| --- | ---: | ---: | ---: |
| Outstanding writes at restoration | 79 / 1 | 81 / 1 | 74 / 1 |
| Offers | 45 / 37 | 47 / 40 | 41 / 38 |
| Offered bytes | 13860 / 7369 | 14476 / 8196 | 12628 / 8104 |
| Offers pending over 100 ms | 45 / 0 | 47 / 0 | 41 / 0 |
| Regional queue empty (ms) | 967 / 356 | 1000 / 410 | 964 / 360 |
| Idle service steps | 56 / 18 | 58 / 18 | 54 / 21 |
| Applied commands | 4 / 42 | 0 / 40 | 4 / 39 |
| Presented frames | 22 / 20 | 23 / 28 | 18 / 25 |
| Frames presented over 100 ms after rendering | 17 / 19–20 | 23 / 13 | 17 / 15 |
| Samples over 10 cm from target | 15–18 / 11 | 0 / 6 | 0 / 10 |
| Samples over 10 cm behind region | 41–42 / 41 | 0 / 34–35 | 17 / 41 |

Offered bytes fell by 47%, 43% and 36% on equal windows. Each deferred
visit started the window with only one outstanding write. The difference
in pressure was already present during the cut. In the reversed pair
the first far-side frame appeared 657–661 ms after restoration with
deferral and 1375–1378 ms with ordinary scheduling.

Camera lag depends on how far the reference has moved. In pair 2 the
ordinary region applied no commands in this second, so zero lag samples
above threshold coincided with no progress. Repeat the comparison
relative to visible opening while keeping the restoration baseline.
One reversed pair leaves run-to-run variation unresolved. Keep the
default unchanged.

### Movement after the first visible opening

Use the same three `--compare-release-pressure` commands. Each visit
includes an `opening_window` alongside `pressure_second`. The report
subtracts independent bounds in `opening_deferred_minus_ordinary`.

Start on presentation of the first frame showing the open leaf. All
six visits held forward for another 800 ms. Some released before a
full second, so use 48 samples at 60 Hz starting with that frame.
Measure displacement along the outward door normal from the first
frame to the image visible at 800 ms. Measure regional displacement
between those same instants. Count commands applied after the initial
position through the endpoint. The endpoint contributes to displacement
only, never to the lag counts.

Presentation timestamps share a compositor offset. It cancels when
choosing the visible frame relative to the first open frame. For the
region, combine compositor and host clock uncertainty and move the
entire grid together. Check both offset limits and each offset where
a regional step changes a sampled position. Reject incomplete coverage
or an early key release.

Each cell gives ordinary / deferred.

| First 800 ms from visible opening | Pair 1 | Pair 2 | Pair 3 |
| --- | ---: | ---: | ---: |
| Visible progress (cm) | 79 / 121 | 81 / 113 | 37 / 91 |
| Regional progress (cm) | 42 / 84–86 | 0 / 89 | 42 / 68–70 |
| Commands applied | 18 / 36–37 | 0 / 38 | 18 / 29–30 |
| Samples over 10 cm ahead of region | 36 / 0 | 34 / 0 | 0 / 0 |
| Samples over 10 cm behind region | 10 / 32–33 | 10 / 29 | 20 / 33 |
| Peak lag behind region (cm) | 23 / 56 | 25 / 45 | 33 / 57 |
| Samples over 10 cm from proposal | 9 / 11 | 8 / 5 | 3 / 10 |
| Both proposal and display behind region by over 10 cm | 10 / 27–28 | 10 / 24 | 19 / 29 |
| Display alone behind region by over 10 cm | 0 / 5 | 0 / 5 | 1 / 4 |

In each deferred visit both positions advanced farther during this
window. The displayed foot still spent more samples behind the region.
Of 94–95 delayed samples across the three deferred visits, 80–81
already had a delayed proposal on the presented frame. In all six
visits the proposal alone never trailed by over 10 cm.

These counts compare positions at presentation sample time. They
include the age of a held image. A delayed proposal here could have
been current when drawn. Compare predictor state at draw, renderer
return and presentation before changing pacing. Preserve the existing
settings while checking that distinction.

### When the proposal falls behind

Read the `lag_` fields of `opening_window.regional` in the same three
comparisons. For every sample where both displayed and proposed feet
trail the region by over 10 cm, work back from the sample to the
last checkpoint within threshold or ahead. Assign the sample to the
next checkpoint. Count predictor lag when the raw position at the
draw ordinal was already behind and every later checkpoint stayed
behind. Compare the proposal with regional positions at draw,
renderer entry, renderer return, presentation and sample time.
A held image can cross the threshold between consecutive samples.

Use [paired clock intervals](../../../knowledge/algorithms/paired-clock-cells.md)
for browser and compositor times. The six counts sum to the joint
count for each feasible alignment. Separate upper bounds need not
sum to the joint upper bound. Each cell gives ordinary / deferred.

| First checkpoint of sustained lag | Pair 1 | Pair 2 | Pair 3 |
| --- | ---: | ---: | ---: |
| Raw predictor at draw | 0 / 17 | 3 / 13 | 0 / 18 |
| Proposal at draw | 10 / 0 | 3 / 0 | 8 / 2 |
| Renderer entry | 0 / 0–2 | 0–4 / 0 | 0 / 0 |
| Renderer return | 0 / 0–2 | 0–4 / 0 | 0 / 0 |
| Presentation | 0 / 6 | 0 / 10 | 6 / 9 |
| Held frame | 0 / 2–3 | 0 / 1 | 5 / 0 |

Across the three deferred visits, 48 jointly delayed samples were
already behind at the raw predictor. Another 25 crossed the threshold
between renderer return and presentation. These are sample counts.
Several samples can come from the same draw or acknowledgement.

Within the 48, the browser replica at the latest accepted reconciliation
still showed a closed leaf for 9, 4 and 7 samples respectively. It showed
an open leaf with a positive replay count for 8, 9 and 11. The ordinary
visits had one closed and two open samples in this subset, all in
pair 2. A positive replay count records work at acknowledgement time.
It does not establish how far those commands moved the foot or how
many steps followed before the draw.

Next, group these samples by draw and accepted sequence. Compare the
acknowledged foot, replay endpoint and subsequent predictor steps
against regional travel through the draw. Keep the default unchanged.

### Replayed movement at delayed draws

Inspect `opening_window.predictor_groups` in the same comparisons.
Group only the samples classified as predictor lag. Use the accepted
sequence at the draw ordinal to identify a reconciliation. Count each
replayed input once per reconciliation, even when several frames used
the result. The same input can be replayed again on a later receipt.
Group sample counts use a common clock alignment. Position ranges for
a draw cover alignments where it contributes a delayed sample.

Check the replay chain from the acknowledged foot through the pending
head, including each command's original leaf revision. Count moves
larger than 0.1 mm. Track later commands separately through the draw.
Measure outward travel from the acknowledged position on both sides.
Limit regional prefix travel to commands already applied at the draw
and present in the replay. The full regional travel also includes
any later inputs.

| Deferred visits | Pair 1 | Pair 2 | Pair 3 |
| --- | ---: | ---: | ---: |
| Predictor-late samples | 17 | 13 | 18 |
| Distinct draws | 6 | 6 | 7 |
| Distinct accepted sequences | 4 | 3 | 4 |
| Replayed commands | 114 | 94 | 138 |
| Regional steps through draw | 6–12 | 5–10 | 6–14 |
| Regional travel through draw (cm) | 14–28 | 12–23 | 14–33 |

All 346 replay evaluations retained the closed leaf. None moved the
foot above the tolerance. No new input step followed reconciliation
before these draws. The regional prefix covered all regional progress
through each draw. The ordinary arm contributed two draws in pair 2,
each 14 cm behind with six regional steps. Its 66 replay evaluations
also retained the closed leaf without measurable movement.

The [observer](route/door-network-observer.mjs) records the local
replica at reconciliation in the acknowledgement's `open` field.
Compare it with `regional_anchor_panel` at the acknowledged sequence.
The three deferred reconciliations with a closed local replica had
regional states closed, open and open respectively. All 346 subsequent
numbered commands in their respective replay batches and the other
eight batches were applied against an open regional leaf.

For the 12 deferred draws with an open replica at reconciliation,
compare two diagnostic endpoints. Both use recorded regional positions,
including positions unavailable at draw time. Positive lag means
behind the region. The existing 100 ms freshness gate selected zero
steps on every such draw. The youngest packet spanned 98.37–100.86 ms.
Selecting the full pending head instead would put the reference
33–63 cm ahead. The single ordinary draw with an open replica in this
subset also failed freshness and the full reference led by 61 cm.

Neither endpoint simulates client motion. Evaluate a bounded display
projection with client observations on the whole opening interval,
including draws already ahead. Keep prediction and defaults unchanged.

### Short projections from confirmed motion

Use the same three `--compare-release-pressure` commands and read
`camera_replay.panel_release`. Keep the recorded `cross_25` path and
compare three [display targets](../../../knowledge/algorithms/admitted-display-projection.md).
All use the latest two accepted positions at the draw ordinal with
matching open replica revision and owner epoch. Require outward travel
and an admitted pending prefix. Use the confirmed foot alone for
`project_0`. For `project_3` and `project_6`, extrapolate by at most
three and six admitted steps, respectively. Cap the speed at 1.4 m/s.
Stop a projection from the near side just before the plane. Keep a
farther original proposal. Stop projecting once the frozen head drains.

These are offline changes to the display target only. The original
camera guard still limits chords and permits a single confirmed
crossing boost. JavaScript reconstructs targets independently and
checks the paths against the recorded contact mesh and panel.
Use the same 48 samples per visit as the opening comparison. A
recovery moves a sample from over 10 cm behind to within 10 cm in
either direction. A new lead crosses 10 cm ahead from any position
at or below that threshold. Use the same offset for both positions.

| Across six visits | Confirmed only | Three steps | Six steps |
| --- | ---: | ---: | ---: |
| Replaced proposals | 11 | 25 | 36 |
| Draws changed by over 1 µm | 36 | 48 | 55 |
| Recovered samples in deferred pairs 1 / 2 / 3 | 2 / 1 / 2 | 2–3 / 5 / 2 | 2–3 / 5 / 2 |
| Recovered samples in ordinary visits | 0 | 0 | 0 |
| New leads / new lags | 0 / 0 | 0 / 0 | 0 / 0 |
| Segments passing clearance | 171 | 171 | 171 |

All three variants kept the recorded crossing draw in every visit.
Peak release steps fell from 12.62, 13.13 and 11.86 cm to 10 cm
in the deferred visits. In ordinary pair 2 the peak fell from 14.01
to 11.69 cm. The other ordinary peaks stayed unchanged. Existing leads
in ordinary pairs 1 and 2 persisted for 36 and 34 samples respectively.

The three-step projection recovered 9–10 of the 94–95 delayed deferred
samples. Four of the additional recoveries beyond the confirmed-only
control came from pair 2. Peak deferred lag still reached 57.44 cm.
Six steps changed more proposals with the same threshold counts.
Use three steps for an opt-in trial. Test stops, direction changes and
loss of the open replica before live use. The replays hold input,
callbacks and presentation times fixed. Keep defaults unchanged.

### Live three-step projection

On a page visit with a replicated door, select `walk-display=project`.
For a two-client capture use the release settings with
`OSAGE_DOOR_PACED_CAMERA=project`. Only the walker uses this view.
Keep admission hints enabled. An eligible prefix must consist of
outward walking commands. A stop, reversal, changed replica, new grant
or completed drain ends projection. Keep the ordinary predictor,
input history and original panel targets for comparison.

For a deferred capture, run the following command. Use
`--check-project` for ordinary repeat scheduling.

```sh
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/defer-project-page-wt" \
  --check-project-deferred --clearance-wasm "$wasm" > "$runs/project-live.json"
```

Check every projection decision against the accepted receipts, the
release allowance and the recorded feet. The crossing can now use a
regular 10 cm chord. A boost is optional. This check covers the
camera and input path and omits the separate eviction reconstruction.
For pre-projection pairs add `--chord-sources "$runs/sources-pre-project"`
to the comparison commands. Both archived files must match the served
digests. Compare like camera modes within a network pair.

Use the following comparison for matched projected visits. The
`effect` field counts changed draws from first opening through the
last open frame, including changes while catching up to the ordinary
proposal. Count changed samples separately on the 800 ms grid.
`beyond_confirmed` compares the same path with the confirmed-only
control. Use the crossing draw of the unprojected replay to split
samples before crossing.

```sh
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/project-page-wt" \
  --compare-release-pressure "$runs/defer-project-page-wt" \
  --clearance-wasm "$wasm" > "$runs/project-pair.json"
```

One local Chromium pair ran deferred first. Both visits reached closed
revision 4 and matched all 48 numbered inputs with zero heading delta.
The recorded projected foot agreed with the independent replay on
every open draw. Compare each visit with its own unprojected replay.

| Live measurement | Ordinary | Deferred |
| --- | ---: | ---: |
| Open draws checked | 47 | 25 |
| Crossing draw | 153 | 182 |
| Only projected draw | 162 | 187 |
| Horizontal change (mm) | 3.79 | 3.88 |
| Changed samples among first 48 | 0 | 2 |
| Samples behind by over 10 cm with either camera | 18 | 44 |
| Samples ahead by over 10 cm with either camera | 0 | 0 |
| Regional inputs applied in 800 ms | 8 | 36 |
| First far-side frame after restoration (ms) | 1180–1183 | 2534–2536 |
| Projected segments passing clearance | 31 | 13 |

Both changes came after crossing. Neither recovered a delayed sample.
All 11 ordinary and seven deferred predictor-late samples still had
a closed local replica at the latest accepted reconciliation. In the
deferred visit 19 jointly delayed samples first crossed the threshold
between renderer return and presentation. The three-step experiment
cannot act on the earlier closed receipts. Keep it opt-in. The longer
time from restoration to crossing in this deferred visit calls for
checking the return path through the first locally open receipt and
presentation before attributing the difference to send timing.

### From restoration to the first open pose

Read `opening_delivery` from each visit in the four paired comparisons.
Use the archived camera sources for pairs 1–3. Pair 4 uses the live
projection. The revision 3 decision preceded restoration by 1.88–1.95 s
in each visit. The walker already had a reliable read outstanding.
The read timestamp marks completion of the chunk containing the door
change. It does not measure when the bytes reached the machine.

Match entity, epoch, revision and connection before joining the read
to the SDK component and the predictor replica. Then locate the first
accepted position with both the local and regional door open. Verify
its packet against the datagram read. Use the callback ordinal to
identify the first draw incorporating that reconciliation. A newer
position already superseded it in three visits. Presentation times
share the compositor offset, so it cancels between two frames.

All times are milliseconds, rounded outwards. The first column of
times starts at restoration. The next two intervals both start at
the predictor replica change and can overlap. The final column starts
at the accepted pose callback and ends at presentation of its first
draw.

| Pair and scheduling | Reliable read | Replica to first open image | Replica to pose | Pose to image |
| --- | ---: | ---: | ---: | ---: |
| 1 ordinary | 350–355 | 179–180 | 154–155 | 174–176 |
| 1 deferred | 160–164 | 217–218 | 193–194 | 158–159 |
| 2 ordinary | 1961–1964 | 163–165 | 86 | 152–153 |
| 2 deferred | 201–205 | 120–121 | 146–147 | 117–119 |
| 3 ordinary | 403–407 | 221–222 | 153–154 | 162–163 |
| 3 deferred | 152–156 | 159–160 | 143–144 | 177–178 |
| 4 ordinary | 124–128 | 179–180 | 181–182 | 169–170 |
| 4 deferred | 2095–2099 | 146–147 | 233–234 | 203–205 |

Read completion to replica change took 0.3–2.4 ms. In ordinary pair 2
and deferred pair 4 the delay was already present at the stream read.
Main-thread tasks covered 827–986 ms and 1008–1166 ms of the wait
respectively. The first datagram read followed restoration by
1879–1883 ms and 2000–2004 ms, preceding the reliable change read by
81.6 and 94.9 ms.

The [connection counters](door-fifo-wait.md#traffic-at-the-ends-of-udp-silence)
in `opening_delivery.udp_gap` bracket the first UDP output increase
after restoration at 1845–1847 ms and 1969–1971 ms on these two visits.
Each had one inbound UDP increment and no transport ACK increment
during the output gap. At both ends of each gap the offer snapshots
bracketed two outgoing PING increments and two UDP transmissions.
The gaps lasted 1972–1973 ms and 2052–2057 ms rounded to the nearest
millisecond. The preceding intervals were 979–986 ms and 1022–1030 ms.

On the other six visits output increased within 270 ms. In ordinary
pair 4 the first browser datagram read even preceded the first
post-restoration output increase. A datagram already in flight is
possible. Match packet offers before inferring which output arrived.
The counters cover the whole connection. They establish neither a
specific timer firing nor delivery of a particular door frame.
Neither scheduling arm consistently avoided a long wait.

### First restored state and the last UDP output before restoration

Run the four paired comparisons above. Inspect
`opening_delivery.udp_gap.restored_states` alongside `next_us` and
`next_increase_us.ack_rx`. Times use microseconds from cut removal.
The clock bracket includes uncertainty in the removal operation.

Match the first restored read and any subsequent candidates preceding
the next UDP output to accepted offers on the same connection. Require
the same tick, preparation timestamp, payload size and encoded
transform set. Keep all matching offer numbers. Do not assign an
ambiguous fragment to the most convenient offer.

As in [the earlier cut comparison](door-fifo-wait.md#crossing-the-cut-in-flight),
isolate the final output step only when every matching offer observed
the UDP count immediately before that step and the latest possible
read precedes the earliest next output. The step may include several
datagrams. Test the read separately against the first increase in
received transport ACK frames. Overlapping bounds leave order unresolved.
A strict ordering cannot identify the packet acknowledged by a frame.

Use `udp_gap.first_pose` to match the first accepted walking position
after restoration to its datagram index. Keep the sequence advance
separate from movement time. An old position can retire inputs the
browser still considers pending.

Times below are milliseconds from the end of removal, rounded to the
nearest millisecond. Offer numbers are local to the walker's connection.
The ACK column refers to the first transport ACK counter increase.

| Pair and scheduling | Offer | Tick | Next UDP output | First read | ACK | Newly confirmed inputs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 ordinary | 6726 | 4522 | 216–221 | 267–271 | 308–310 | 20 |
| 1 deferred | 6604 | 4486 | 32–34 | 61–65 | 110–116 | 12 |
| 2 ordinary | 6642 | 4495 | 1846 | 1879–1882 | 1918–1921 | 14 |
| 2 deferred | 6838 | 4630 | 81–84 | 121–123 | 160–162 | 12 |
| 3 ordinary | 6704 | 4543 | 269–270 | 340–343 | 354–356 | 20 |
| 3 deferred | 6616 | 4497 | 31–34 | 74–77 | 100–102 | 9 |
| 4 ordinary | 6624 | 4491 | 61–75 | 24–27 | 61–75 | 14 |
| 4 deferred | 7020 | 4703 | 1969–1971 | 2001–2003 | 2034–2036 | 22 |

Only ordinary pair 4 isolated an output before removal completed.
Offer 6624 sampled count 7692. The last increment to 7694 occurred
7.319–10.104 ms before completion. The 647-byte read finished at
24.334–27.407 ms, before both the next output and the first transport
ACK increment. The removal window extended from −17.879 to +0.002 ms.
The counter increment fell inside that window. The trace cannot
locate it relative to the instant the filter stopped dropping packets.

All eight first reads preceded the transport ACK increment. In the
other seven visits the first matching offer already observed the UDP
count at removal, excluding the previous output step. Three deferred
offers preceded restoration despite that later transmission. An early
offer alone cannot identify a datagram in flight.

Each first read delivered the first accepted walking position. It
confirmed 9–22 inputs through a step executed 1.76–1.94 seconds before
restoration. The local replica still showed revision 2 on every such
callback. The regional step had used the open leaf in seven visits
and the closed leaf in deferred pair 1.

Join the next sequence to `refill_window.rows` by number. Its regional
application followed the first callback by 54–137 ms across all eight
visits. In ordinary pair 4 the callback confirmed sequence 5940 and
the region applied 5941 about 82 ms after restoration. Deferred pair 4
confirmed 6055 and applied 6056 about 2153 ms after restoration.
Trace the repeated command writes and gateway arrivals before assigning
this difference to the browser or transport.

### Which write carried the next command?

Read `next_command` from the same four pair reports. Start at the
sequence following the first resumed position. Use the frozen input
window to bound its first gateway arrival. Keep every gateway record
inside those bounds that could contain the command. Each visit here
yielded one record with an exact gateway time.

The gateway logs the last input number. For each record retain every
preceding write that covers the next command and ends at that number.
Check its sender cycle and datagram promise. Classify a pre-callback
write by whether its promise had settled or was still outstanding at
callback entry. Put writes strictly after callback completion in a
separate group. Keep timestamp ties and overlapping writes separate.
Promise settlement cannot establish packet delivery. The optional
`nominal_30ms` calculation assumes at least 30 ms to reach the gateway
under the nominal delay profile. Keep the unconstrained candidates
for attribution.

Times below are milliseconds rounded to one decimal place. The
first interval starts when reconciliation finished. The three count
columns cover only matching writes.

| Pair and scheduling | Next input | Packet end | Settled | Outstanding | After callback | To gateway | To admission | To application |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 ordinary | 6001 | 6004 | 20 | 89 | 0 | 39.7–43.6 | 27.5 | 1.7 |
| 1 deferred | 5973 | 5984 | 12 | 1 | 0 | 32.0–35.1 | 21.1 | 0.4 |
| 2 ordinary | 5918 | 5927 | 13 | 177 | 0 | 40.5–43.3 | 5.3 | 1.5 |
| 2 deferred | 5910 | 5933 | 0 | 0 | 2 | 51.1–53.5 | 3.6 | 1.2 |
| 3 ordinary | 5976 | 5979 | 18 | 90 | 0 | 52.9–55.4 | 36.1 | 1.8 |
| 3 deferred | 5884 | 5907 | 0 | 0 | 2 | 42.8–46.0 | 11.4 | 1.7 |
| 4 ordinary | 5941 | 5950 | 14 | 73 | 0 | 40.9–44.0 | 2.0 | 1.6 |
| 4 deferred | 6056 | 6079 | 0 | 0 | 2 | 68.0–70.5 | 10.9 | 1.8 |

All four ordinary visits and deferred pair 1 require a write made
before the callback. Both settled and outstanding promises remain
possible in each. The other three deferred visits require a new
24-command prefix starting at the next input. Each had two matching
attempts. The first started 21.6, 1.4 and 25.3 ms after callback
completion respectively. Only the first in each pair fits the nominal
30 ms assumption. The gateway trace alone leaves both attempts possible.

### From the next command to presentation

Read `command_confirmation` in the same four pair reports. Start
at the regional substep executing `next_command.seq`. Locate the
first state carrying the walker's pose component from that tick
onward. Match its preparation timestamp to the mirror offer, pop
and outgoing fragment. The encoded roster identifies the component.
Only a decoded receipt supplies the acknowledged sequence.

Find the first accepted cumulative position covering the command.
Match its packet to the datagram read, transform set and unique
accepted fragment. Check the acknowledged position against the
regional position at its own sequence. A later regional tick can
carry a newer cumulative position. Use the first draw whose ordinal
includes the callback and retain the latest accepted position at
that draw. Presentation marks when that image reached the compositor
feedback timestamp. It cannot establish that the camera has caught
up with the regional position.

The clock bounds apply jointly to browser events. Durations between
callback, draw and renderer return use the same clock. Presentation
adds the compositor uncertainty. The total starts at application
of the original command, even when confirmation skips ahead.

Each sequence triple lists the command, the first cumulative
confirmation and the latest confirmation at draw. Old and new refer
to the matching input ranges in the preceding table. Times are in
milliseconds rounded to the nearest millisecond. Preparation starts
with the application substep. Extra wait runs between preparation of
the first pose publication and preparation of the confirming packet.
The offer column starts when the server offers the confirming fragment.
The total also includes packet preparation to offer and browser read
to callback.

| Visit | Range | Sequences | Preparation | Extra wait | Offer to read | Callback to image | Total |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 ordinary | Old | 6001 / 6002 / 6004 | 10 | 0 | 141–145 | 175 | 333–338 |
| 1 deferred | Old | 5973 / 5980 / 5980 | 11 | 106 | 100–103 | 158–159 | 378–382 |
| 2 ordinary | Old | 5918 / 5919 / 5919 | 11 | 0 | 84–87 | 152–153 | 250–253 |
| 2 deferred | New | 5910 / 5911 / 5913 | 4 | 0 | 149–151 | 118 | 273–276 |
| 3 ordinary | Old | 5976 / 5977 / 5977 | 11 | 0 | 97–100 | 162 | 273–276 |
| 3 deferred | New | 5884 / 5885 / 5885 | 11 | 0 | 137–140 | 177–178 | 329–332 |
| 4 ordinary | Old | 5941 / 5946 / 5946 | 8 | 99 | 117–120 | 169–170 | 396–400 |
| 4 deferred | New | 6056 / 6059 / 6061 | 6 | 34 | 134–137 | 204 | 381–384 |

All eight first publications carried the walker pose in the command's
own tick. Five supplied the first covering confirmation. A newer
confirmation had arrived by draw in three visits. Application to
presentation ranged from 250 to 400 ms for older ranges and 273 to
384 ms for refreshed ranges. The small groups overlap and differ in
send scheduling. They cannot isolate the effect of refreshing the
input range.

In every visit the covering callback also supplied the first accepted
position observed with the local door open. Of the six earlier pose
offers in the three delayed confirmations, four arrived after the
confirming fragment. Deferred pair 1 read offers 6622 and 6620
14.7 and 14.9 ms later. Ordinary pair 4 read 6640 14.3 ms later.
Deferred pair 4 read 7038 23.6 ms later.

The remaining two pose fragments, 6618 in deferred pair 1 and 6638
in ordinary pair 4, were absent from the browser trace. The browser
did read a different fragment from each of those ticks. A sibling
read cannot prove that the pose fragment left the sender. Check the
send buffer and packet construction bounds before attributing either
absence to loss.

### Sender exits before delayed confirmations

For each of the three visits with multiple pose offers, follow the
pose through the first exact space reading whose FIFO head has passed
it. Replay the intervening enqueues, allowing construction on either
side of each space reading. Keep every compatible construction rank
and check the next reading for consistency. The two missing poses
have no compatible rank. Under the fitted FIFO model both were
evicted, 6618 by the space reading before 6626 and 6638 before 6646.

| Visit | Pose offer | Constructed frame rank | Enqueue call to construction (ms) | Browser order |
| --- | ---: | ---: | ---: | --- |
| Deferred 1 | 6620 | 6426 | 97.0–98.4 | late |
| Deferred 1 | 6622 | 6428 | 50.8–52.2 | late |
| Deferred 1 | 6624 | 6430 | 38.7–40.1 | confirming |
| Ordinary 4 | 6640 | 6382 | 122.2–125.8 | late |
| Ordinary 4 | 6642 | 6384 | 58.7–62.3 | confirming |
| Deferred 4 | 7038 | 6708 | 87.7–91.8 | late |
| Deferred 4 | 7040 | 6710 | 57.3–61.3 | confirming |

Bounds round outwards. Within each visit the late frames were built
before the confirming frame. All share one construction interval per
visit, 1.268, 3.491 and 3.974 ms wide respectively. A shared interval
does not identify a UDP datagram. The reversal lies between frame
construction and the browser read. Compare UDP output counters and
outstanding browser read requests to narrow that interval.

### UDP counters and browser requests for late poses

In the same four release comparisons, inspect `sender.counter_window`
and `after_confirmation` on each late publication. The stats snapshots
bracketing frame construction were identical for the late poses and
the confirming pose within each visit. The UDP counter advanced from
7858 to 7864 in deferred pair 1, 7700 to 7704 in ordinary pair 4 and
8014 to 8018 in deferred pair 4. Each increment matched the number
of constructed frames in that interval. Individual UDP output order
and browser transport arrival times remain unknown.

Measure from completion of the confirming read. Subtract the union of
intervening outstanding reads before the target request. Intersect
the remaining gaps with main-thread tasks using both clock margins.
All durations below are in milliseconds, rounded to the nearest tenth.

| Late offer | Request after confirmation | Intervening reads | No read pending | Main thread busy in gaps | Target wait |
| --- | ---: | ---: | ---: | ---: | ---: |
| 6620 | 14.9 | 2 | 14.6 | 14.0–14.6 | 0.0 |
| 6622 | 14.7 | 1 | 14.4 | 14.0–14.4 | 0.0 |
| 6640 | 13.8 | 0 | 13.8 | 13.7–13.8 | 0.5 |
| 7038 | 23.2 | 0 | 23.2 | 23.2–23.2 | 0.4 |

A zero wait means the request and completion share a timestamp.
These gaps explain most of the observed spacing between reads.
The reason for the reversed order remains open.

Each visit had a single outstanding read at most. In visit order the
first new read request followed the confirming read by 14.1, 13.8
and 23.2 ms. The accepted confirmation callback ran entirely inside
that gap, taking 11.5, 12.5 and 19.3 ms to reconcile 28, 28 and 22
pending inputs respectively. Check the cost of replay across all
eight visits before choosing a change to the reader or predictor.

### Confirmation replay and the next serial request

Read `command_confirmation.work` in the four paired reports.
Match the first covering acknowledgement after resumption to the
triggering datagram, each original input and the next request on
the same serial reader. Measure the callback from reconciliation
entry through return. The observer stamps each replay just before
the move. The first-to-last span excludes the final move and includes
observer work between calls.

| Pair and sender | Steps | Eligible for reuse | First to last start (ms) | Callback (ms) | Read to next request (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 ordinary | 26 | 25 | 13.4 | 13.9 | 15.0 |
| 1 deferred | 28 | 27 | 11.1 | 11.5 | 14.1 |
| 2 ordinary | 32 | 31 | 15.2 | 15.6 | 16.7 |
| 2 deferred | 34 | 33 | 14.2 | 14.7 | 15.6 |
| 3 ordinary | 26 | 25 | 13.8 | 14.5 | 15.9 |
| 3 deferred | 37 | 36 | 15.7 | 16.4 | 17.6 |
| 4 ordinary | 28 | 27 | 11.9 | 12.5 | 13.8 |
| 4 deferred | 22 | 0 | 18.8 | 19.3 | 23.2 |

The callbacks occupied 118.4 of 131.9 ms combined. All 233 moves
used the recorded closed panel despite the current open revision.
In seven visits the first collision left the grounded foot fixed.
Replaying the following 204 moves with [closed sweep reuse](door-fifo-wait.md#callback-dispatch-and-closed-sweep-reuse)
preserved every recorded foot, the ordinary contact results and the
correction offset. Deferred pair 4 moved 51.3 cm during replay and
had no eligible move. Its callback took the longest despite having
the fewest steps. No capture enabled reuse. These times do not
measure the savings.

For a matched trial keep the deferred page walker, projected camera
and serial reader in both visits. Set `OSAGE_DOOR_REUSE_CLOSED=1`
only for the candidate. Use `--check-project-deferred` with
`--clearance-wasm` on each visit and check `reuse_enabled`, `eligible`
and `reused`. A visit with no eligible move cannot demonstrate
savings. Compare the next request and first linked presentation
separately. The ordinary versus deferred pressure comparison rejects
this option to keep the two experiments separate.

### Closed sweep reuse with the projected camera

Use the [short queue capture](#component-replacement-after-eviction)
with `OSAGE_DOOR_PACED_CAMERA=project`, `OSAGE_DOOR_DEFER_REPEATS=1`
and `OSAGE_DOOR_MOTION_QUALITY=default` for both visits. Keep serial
reads, the same local server and the same page build. Set
`OSAGE_DOOR_REUSE_CLOSED=1` for the candidate only. The first
argument after the manifest is always the control even if the
candidate ran first.

```sh
python3 "$w/check-door-crossing-return.py" "$manifest" "$runs/plain-projected1" \
  --compare-project-reuse "$runs/reuse-projected1" \
  --clearance-wasm "$wasm" > "$runs/paired-reuse1.json"
```

Check the same 48 commands at wire precision. For every accepted
callback from the open replica through the empty history, validate
the recorded positions and count hits by replaying the original
commands with and without reuse. Compare callbacks only when the
remaining input count, stationary count and eligible count all
match. Keep every unmatched callback in its own visit history.
A pair with zero eligible moves is a control for moving work.

Each matched row gives control then candidate. The next draw may
already include a newer acknowledgement. Check `superseded` before
attributing its display delay to one callback. A missing compositor
link leaves the delay unknown. In `opening_window.first_advances`,
measure the first presented displacement of at least one nominal
walking step (1.4/60 m) and 10 cm along the return normal from the
first open frame. Use all presentations through 800 ms including
brief advances between grid samples. The common compositor offset
cancels. An unreached threshold stays null.

Two local Chromium pairs ran in opposite orders. All four visits
reached closed revision 4. In both pairs the control released the
key too soon for the full 800 ms opening check. The guaranteed holds
after the first open presentation were 709.0 and 795.2 ms, rounding
down. Keep both full-window failures. For these captures only, use
`--compare-reuse-drain` with the same arguments to check the closed
input drain, camera path and linked presentations without reporting
an 800 ms score. The shorter report stops counting advances at the
earlier of guaranteed release and 800 ms.

| Pair and setting | Reused / eligible after opening | First step (ms) | First 10 cm (ms) |
| --- | ---: | ---: | ---: |
| 1 control | 0 / 87 | 79.0 | 79.0 |
| 1 reuse | 54 / 54 | 42.5 | 180.3 |
| 2 control | 0 / 27 | 39.6 | 124.0 |
| 2 reuse | 87 / 87 | 75.1 | 204.9 |

Pair 1 had no equal nonempty suffix lengths. The control's first
covering receipt came before the local opening. Its closed replay
is outside the table. Pair 2 matched eight suffixes. Seven were
moving with no eligible sweep. The stationary 28-input replay took
11.9 ms in the control and 1.0 ms with 27 hits. Read completion to
next request took 12.9 and 2.1 ms. Neither confirmation was superseded
at the next draw. Callback entry to presentation took 142.8–143.3
and 133.9–134.4 ms respectively. The two pairs used different wire
headings, so do not pool their suffixes. The shorter callback did
not produce an earlier 10 cm advance in these visits.

For a separate full-window pair, set
`OSAGE_DOOR_PROJECT_HOLD_MS=1200` on both captures. Keep the original
0.72 m crossing requirement and maintain the trusted key press until
at least 1200 ms after the walker observes revision 3. Check both
receipts for the same requested minimum. The full 800 ms check still
starts at presentation and can fail independently of this setting.

Both extended pairs with shortest-turn aiming passed the individual
opening grids but failed the input match. The two controls sent a
heading near 2.419166 rad and both candidates sent a heading near
−3.864834 rad. A shortest turn starting on opposite sides of a
half-turn can end one winding apart. A 0.004 rad pointer increment
does not divide a turn exactly. Do not wrap these traces into a match.

The extended capture now aims at the absolute heading of the return
normal using the same pointer drags. Require the recorded heading
target to match the normal and every one of the 48 inputs to be
within half a pointer increment (plus 0.000001 rad). Still require
the two sets of wire inputs to agree exactly. Ordinary captures keep
shortest-turn aiming.

The absolute-heading pair ran reuse first. Both visitors reached
closed revision 4 in each capture. All 48 commands matched with
zero heading delta. Both 800 ms grids passed the timing checks.
Repeat the full command above with `plain-projected5` as control and
`reuse-projected5` as candidate.

| From the first open frame unless specified | Control | Reuse |
| --- | ---: | ---: |
| Stationary batches before drain | 2 | 3 |
| Stationary inputs replayed | 54 | 96 |
| Reused / eligible | 0 / 52 | 93 / 93 |
| Total stationary callback time (ms) | 27.8 | 7.6 |
| Total stationary read to next request (ms) | 31.9 | 18.6 |
| First step (ms) | 54.3 | 125.7 |
| First 10 cm (ms) | 103.6 | 205.4 |
| Samples behind the region by over 10 cm out of 48 | 21 | 29 |
| Samples ahead of the region by over 10 cm out of 48 | 0 | 0 |

All 93 reuse decisions matched the independent physics replay.
The four equal suffixes were moving with zero reuse. Stationary
batch sizes differed, and one candidate receipt had already been
superseded by its next draw. The opening itself appeared 199.8–200.3
ms after local observation in the control and 152.3–152.7 ms in the
candidate. The different time origins and schedules preclude
attributing the visible lag to sweep reuse alone. Keep it opt-in.
Separate the regional position at first open presentation, the next
moving confirmation and the camera's response to that confirmation.

### Regional movement and the first visible ten centimetres

Read `opening_distance` from the projected reuse comparison. Use the
return normal and the last regional foot with the panel closed as a
common spatial reference. Locate the first 10 and 20 cm advances from
that foot and the first 10 cm from the first open frame. The latter
reproduces the camera metric above. All three are measured within
each visit, with restoration as time zero.

For each distance use the first regional step reaching it, the first
accepted position covering that step and distance, and the first open
presentation reaching the distance within the held window. Report the
callback's local revision. The region may have moved during the cut.
The first open presentation can already meet a threshold. A negative
callback-to-draw interval means the callback came later. Use ordinal
order to resolve ties. The camera can advance independently of a new
confirmation.

Use the host offset only for host-to-page comparisons and the
compositor uncertainty only for presentation. Two presentation times
share an offset. Do not combine independent extrema of differences
that use the same timestamp. Leave a missing regional transition or
a threshold outside the 48-command history unresolved.

In the absolute-heading pair the last closed foot was 32.25 cm
inside the doorway in both visits. Eight open steps had executed
before restoration in the control and four with reuse. The region
passed 10 cm during the interruption in the control and after
restoration in the candidate. At the first open presentation the
display had advanced 9.7 / 8.3 cm while the region had advanced
46.7–49.0 / 32.7 cm. Advancing another 10 cm from the image selected
regional step 6141 in the control and 6150 with reuse. The same
20 cm physical threshold selected 6141 and 6151. The next displayed
feet cleared both thresholds in each visit.

| At 20 cm from the last closed position, ms | Control | Reuse |
| --- | ---: | ---: |
| Regional step to first open image | 192.8–196.1 | 89.3–92.0 |
| First open image to visible threshold | 103.6 | 205.4 |
| Regional step to covering callback | 140.3–143.2 | 175.6–177.9 |
| Callback relative to first open image | −52.9 to −52.5 | 85.9–86.3 |
| Callback to draw | 17.6 | 4.8 |
| Draw to end of rendering | 10.3 | 12.5 |
| End of rendering to presentation | 128.2–128.6 | 101.9–102.2 |
| Regional step to visible threshold | 296.4–299.6 | 294.8–297.4 |

Rows round to the nearest tenth. The 101.9 ms difference measured
from the first open frame coincided with that frame arriving
100.8–106.8 ms earlier relative to the regional threshold with reuse.
The end-to-end difference at the common position spans −4.9 to
+1.1 ms. The candidate waited longer for the covering callback
and less after it. Both draws had the relevant confirmation.
The two earlier short holds also showed an earlier opening relative
to the regional 20 cm step with reuse. Their regional-to-display
times were 341–346 / 284–289 ms and 337–341 / 236–241 ms respectively
(approximate). They still lack a full 800 ms control window.
These three pairs cannot isolate a causal effect of collision reuse.

### Delivery of the twenty centimetre confirmation

Inspect `opening_distance.twenty_cm_from_closed.delivery` on a serial
reader. Match the threshold step, the later applied sequence covered
by the receipt and the encoded pose fragment. Check the browser read
against the packet index, preparation time, tick, session and actor.
Bracket construction with the sender counters. For reads requested
before construction count only the remaining wait. Partition the
interval before the request into earlier pending reads and reader
gaps. Page task time can overlap either part.

In the full absolute-heading pair, each covering pose was the
647-byte second fragment of the first publication in the regional
step's tick. No intervening pose was skipped. Offer 6818 completed
after a sibling read in the control. Offer 6894 had no recorded
sibling read in the candidate. The preceding read in the latter
case covered the previous tick.

| Interval, ms | Control | Reuse |
| --- | ---: | ---: |
| Threshold application to covered application | 4.6 | 2.7 |
| Covered application to preparation | 3.4 | 2.6 |
| Preparation to enqueue call | 2.0 | 1.9 |
| Enqueue call to construction | 91.6–97.7 | 114.1–115.9 |
| Construction to preceding read completion | 30.5–39.5 | 41.6–45.7 |
| Preceding completion to target request | 1.0 | 6.8 |
| Target request to read completion | 0.5 | 1.5 |
| Read completion to callback | 0.6 | 2.6 |

Values round to the nearest tenth. The candidate reached construction
13.5–21.6 ms later relative to regional application. Construction to
read took 8.9–22.1 ms longer. The preceding read was already pending
at construction in both visits. Main-thread work overlapped
3.9–14.4 / 31.3–34.3 ms of that pending time. This does not date
arrival at the browser transport. The 6.8 ms gap before the candidate
request accounted for only part of the difference.

The two intervals share a construction instant, so calculate the
overall delay from the endpoints. Callback entry was 32.4–37.7 ms
later and callback to presentation was 36.5–37.4 ms shorter. These
changes nearly cancelled at the common position. The short pairs
also differed in construction delay and reader order. In the first,
the reuse visit read an earlier pose after the confirming one. In
the second, the control requested its target before construction.
Keep the option experimental. Check frame service and pending older
records during the enqueue wait before changing the queue.

### Queue service at twenty centimetres

Read `removal` and `service` under the 20 cm delivery. Fit the
pending suffix at the pre-offer space reading. Follow the confirming
fragment through the first exact head past it, retaining the older
victims and their displacing offers for each surviving rank. A
space reading follows the frame counter and precedes the enqueue
call. Keep those observations separate. A failed prefix fit leaves
`unresolved_service` on this additional diagnostic. In the older
ordinary release pair 2, offer 4315 still differs from the nearest
suffix by 58 bytes. The full eviction audit still requires a fit.

Use consecutive joint stats snapshots to bracket each increase in
the constructed frame count. During a plateau, only the time between
the earliest read end and the latest read start proves an absence of
construction. Clip that span at the enqueue call. Count UDP and
transport ACK changes separately inside the plateau and across its
exit. The final counter jump can include younger frames.

| Absolute-heading pair | Control | Reuse |
| --- | ---: | ---: |
| Older records at space reading | 7 | 6 |
| Occupied bytes including record charges | 7,704 | 6,288 |
| Older records constructed | 6 | 5 |
| Constructed frame increments through final jump | 4, 5 | 2, 1, 1, 1, 2 |
| Target position in final jump (one-based) | 3 | 1 |
| Longest proven pause (ms) | 67.468 | 63.579 |
| Sum of proven pauses (ms) | 79.269 | 103.000 |
| Enqueue call to construction (ms) | 91.599–97.739 | 114.068–115.871 |

The control's offer 6818 displaced 6811. The fitted order constructed
6812 through 6817 before 6818. With reuse, 6888 through 6892 were
constructed ahead of 6894. Offer 6900 displaced 6893, the same-tick
sibling missing from the browser trace. The smaller observed backlog
therefore still incurred a longer wait.

In both visits the UDP output count stayed flat during every observed
construction plateau and rose by the same amount as the frame count
across each jump. That cannot assign a frame to an individual UDP
datagram. Each jump also included an increase in received transport
ACKs. One ACK increment occurred while the candidate's frame count
stayed at 6564. A single shared observation gap cannot order ACK
processing and frame construction or establish the cause of the
pause. Check the content of older constructed fragments before
estimating what a more recent pose could have replaced.

### Earlier fragments at twenty centimetres

In the two full holds, the browser read all eleven older constructed
records. Five 1,383-byte siblings carried 24 transforms (1003–1026)
absent from the confirmation. Each of the six 647-byte records shared
its twelve component keys with the confirmation. Only the operator's
transform and WalkPose were unchanged. Eight passer transforms and
both walker components differed.

For each possible FIFO fit, exchange the target with one older record
of equal length and identical component keys only if construction of
the older record began provably after enqueue returned. Hold frame
opportunities fixed. Subtract the two construction time brackets,
respecting rank order. Count accepted sequences in the original
construction positions passed, including the exchanged record.

| Target offer | Earlier offer | Possible construction advance (ms) | Accepted sequences passed | Latest at next draw |
| --- | --- | ---: | --- | --- |
| 6818 (control) | 6812 or 6814 | 67.468–85.938 | none | none |
| 6818 | 6816 | 0–6.140 | none | none |
| 6894 (reuse) | 6888 | 92.244–96.833 | 6148, 6150 | 6148 |
| 6894 | 6890 | 79.870–84.526 | 6148, 6150 | 6148 |
| 6894 | 6892 | 9.567–14.768 | 6150 | none |

Offer 6888 itself produced an ignored callback. The intervening
sequence 6148 was still current at draw 178. Sequence 6152 had
superseded 6150 by draw 180. Callback status alone therefore misses
some exposure. Read order also differs from construction order.
The browser read 6816 after 6818 and had already seen newer values
for all twelve keys.

These are offline construction bounds. They establish neither a
delivery gain nor which poses would appear after a real exchange.
Nine of ten visits across five paired reports admitted a FIFO fit.
In the remaining ordinary visit, offer 4315 had 2,154 occupied bytes
against a nearest suffix of 2,096. Leave its exchange estimate unknown.

### Choosing a fragment at enqueue

For the recorded 20 cm acknowledgement, refit record overhead and
pending count using only offers through its space reading. Select the
oldest or newest pending fragment with a strictly earlier tick, equal
length and the same component keys. A third rule takes the newest
match only if every intervening pending record is disjoint from the
target. The selection sees neither frame opportunities nor browser
receipts. The choice of which confirmation to study remains retrospective.

Score each choice against each surviving order. Keep an evicted choice
as such. For every position passed, compare changed non-visitor
transforms against all reads through the first following draw.
An equal-time read can leave the result uncertain. A latest tick at
the reader gives no proof the renderer applied that transform.
For walker poses use accepted callback order at the next draw.

The ordinary pressure trial illustrates why the intervening records
matter. The newest match 6640 preceded a 761-byte fragment 6642.
At draw 137 the latter still supplied the latest read for eight
passers and the latest accepted walker sequence 5946. The guard
declines this exchange despite its 68.4–74.6 ms construction estimate.

| Rule (nine fitted visits) | Declined | Evicted | Available | Positive lower bound | Latest passer update passed (visits) | Latest walker pose passed (visits) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Oldest | 0 | 3 | 6 | 4 | 4 | 2 |
| Newest | 0 | 2 | 7 | 3 | 1 | 1 |
| Guarded | 1 | 2 | 6 | 2 | 0 | 0 |

The two positive guarded intervals were 10.07–15.10 ms (6752) and
9.57–14.77 ms (6892). Both passed an accepted walker sequence
(6070 and 6150 respectively) already superseded by its next draw.
The other four intervals included zero. Check all walker updates
across the recovery window before considering a live change. A rule
applied repeatedly could select the same position more than once.

### Repeated exchanges during recovery

Apply the guarded choice to each walker WalkPose offered in the first
second after restoration. Enqueue normally, including any capacity
evictions. Immediately exchange with the last surviving slot that
shares a component only if the keys and byte length match and its
occupant has an earlier tick. If that slot has already left the FIFO,
every older slot has also left. Stop exchanging at one second and
continue the replay until the last affected slot has left.

Each exchange preserves slot costs and keys. Enumerate the original
construction and eviction orders compatible with measured counters,
free space and confirmed reads. For each order, carry a permutation
of payloads across the same slots. The trial uses the same service
opportunities. Browser evidence constrains only the original order.
In the report, each swap records the earlier slot, incoming offer
and displaced occupant. A changed victim at one enqueue need not
change the eventual set of losses.

For example, the full control exchanges 6794 with 6796. Offer 6798
then takes slot 6796, displacing 6794 again. A later eviction of slot
6810 loses 6812 instead. It was the oldest compatible candidate in
the isolated 20 cm comparison. Treating every exchange independently
would miss that change.

Nine fitted visits cover 270 walker updates. Eight have one exchange
history each. The archived deferred visit has two compatible histories
with identical changes to the victim set. Count that visit once.

| First-second choices followed through removal | Total |
| --- | ---: |
| Exchanges | 231–232 |
| Exchanges using a previously exchanged slot | 210–211 |
| Evictions with a different victim | 123 |
| Newly evicted offers across six visits | 22 |
| Originally evicted offers spared | 22 |
| Newly evicted offers originally read | 21 |
| Originally accepted walker callbacks among those reads | 7 |
| Still latest at the next draw | 4 |

The two short controls lose sequences 5914 and 5916 (draws 159
and 164) and 6131 (draw 122). The full control loses the accepted
6140 at draw 153. Sequence 6140 also appears in an ignored callback.
Follow individual offers even when sequence numbers repeat.

Keep repeated exchange disabled. The original callbacks show which
updates are at risk. They cannot establish how the browser would
respond to the spared offers. Next test restricting exchanges to
admissions with enough remaining space for the next update, using
only earlier observed update sizes to estimate the reserve.

### Reserving space before exchange

Estimate one update from the total charged bytes of the previous
distinct tick on this connection. Hold the estimate constant across
all fragments of the current tick. After ordinary admission, allow
exchange only when free space is at least one or two such updates.
If the previous tick is unknown, decline. No buffer space is actually
withheld from admission.

Branch all three rules together at each feasible construction count.
The archived deferred visit has three joint histories, two of which
coincide for the original rule. Compare final construction ranks only
when the same payload reaches construction in both layouts. Number
surviving slots from the frame count at the initial space reading.
For each rank, bound construction between the latest sample start
below the rank and earliest sample end at or above it. A move across
overlapping intervals can have zero minimum duration. Count a payload
moved repeatedly only at its final position.

| Nine fitted visits | No reserve | One update | Two updates |
| --- | ---: | ---: | ---: |
| Exchanges | 231–232 | 46–47 | 14–15 |
| Newly evicted offers | 22 | 2 | 0 |
| Originally accepted among newly evicted | 7 | 2 | 0 |
| Still latest at next draw among newly evicted | 4 | 1 | 0 |
| Earlier construction rank | 97–98 | 44–45 | 14–15 |
| Advance bounded above zero | 63–64 | 28–29 | 10–11 |
| Advance at least 10 ms | 50–51 | 21–22 | 8–9 |
| Later construction rank | 10 | 24 | 10 |
| Delay bounded above zero | 9 | 18 | 7 |
| Delay at least 10 ms | 9 | 12 | 5 |

Only four visits retained exchanges with the two-update reserve.
Neither full hold did. No eviction changed under that rule in these
traces. A longer service interruption can exhaust any finite reserve.

Of the five delays bounded below by 10 ms, four or five affect
callbacks still current at the next recorded draw. In the second
short reuse visit, offer 6754 (sequence 6072) moves back by
94.438–100.246 ms while 6756, 6758 and 6760 advance. Even a single
exchange in the first short control delays sequence 5950 by
31.080–35.843 ms to advance 5952 by the same amount. Both sequences
were current at their respective next draws.

These are construction shifts under fixed service, not predicted
display times. Equal sequence numbers can also mask replacement by
a later copy. The two-update reserve does not justify changing the
sender. Check how often newly constructed records carry a repeat of
the same encoded walker state while another component changes before
considering suppression of repeated work.

### Repeated walker state after restoration

Compare each offered WalkPose in the first second with the preceding
WalkPose on the same connection. Start before restoration so a run
can cross the outage. Compare the walker transform independently.
For other components, keep the last offered value per entity and
type across fragment boundaries. Match browser reads by tick,
preparation time, length and transform roster. Keep send order
separate from read order and report no component fingerprints.

This comparison needs no FIFO fit, so it covers all ten visits.
Each had 30 walker offers. Of 300 offers, 203 repeated both the
encoded WalkPose and the walker transform. All 203 carried changed
non-visitor transforms, ranging from eight to fifteen per fragment.
None repeated the entire component map of the previous pose offer.

| Browser observation for a repeat | Offers |
| --- | ---: |
| No matching read | 145 |
| Read without walker callback | 10 |
| Ignored walker callback | 46 |
| Accepted walker callback | 2 |

For 56 of the 58 reads, the browser had already read an earlier
offer in the same run. Both remaining reads produced accepted
callbacks. In the first short control the run began with offer
6532 and offer 6650 confirmed sequence 5914. In the full control
the run began with 6688 and offer 6802 confirmed 6140. No earlier
offer in either run appeared in the read trace. Both confirmations
were still current at the next draw. An unobserved read alone
cannot identify a queue eviction.

At the next draw following each of the 58 reads, 33 fragments still
provided the latest received tick for at least one changed passer
transform. Together they accounted for 264 such observations. This
included both accepted fragments and 31 of the 46 ignored ones.
No comparison was tied or missing a draw. Reader freshness does
not prove visual use. Dropping whole fragments on the basis of
pose equality would also discard these passer updates.

### Periodic walker refresh

Keep the recorded fragments and all non-walker values. Start a run
at offset zero when either the walker transform or WalkPose changes.
Always keep that first pair. Continue counting across restoration.
For period N and phase P retain repeated pairs at offsets congruent
to P modulo N. Each phase applies to all ten visits together.

Charge the encoded repeated values including tags and length prefixes.
Recompute the outer state length delimiter after removal. Across
607,702 bytes offered during the ten first seconds, suppressing all
203 repeated pairs would remove 18,067 bytes (2.97%). Omitting only
their transforms would remove 11,571 bytes (1.90%). These are
application payload ceilings at fixed fragmentation. Transport costs,
queue effects and changes to browser read order are outside the model.

| Period in pair offers | Pairs omitted | Pair bytes removed | Phases removing an accepted copy |
| --- | ---: | ---: | ---: |
| 2 | 100–103 | 8,900–9,167 | 1 of 2 |
| 3 | 134–137 | 11,926–12,193 | 3 of 3 |
| 4 | 148–155 | 13,172–13,795 | 4 of 4 |
| 8 | 172–182 | 15,308–16,198 | 8 of 8 |

Offsets 59 and 57 supplied the two accepted repeats. Only the odd
phase at period two preserves both. Reversing the phase removes
both. Some schedules retain a later read in the same pose run, but
that observation cannot guarantee another accepted callback. The
search for a later read is limited to the first-second offer cohort.

The [shared visit fixture](route/check-shared.mjs) accepts a WalkPose
without an accompanying transform. The SDK tracks component ticks
separately. Omitting a transform can leave its tick behind, so test
late arrivals against the original per-component history before
changing the writer. Keep ordinary publication enabled.

### Transform omission and late reads

Hold browser read order fixed. Apply the SDK's component tick check
independently to the walker's transform and WalkPose. Older ticks
lose and equal ticks can correct a value. Omit only the transform
on the selected first-second offers. Follow later reads through the
end of the trace. Compare the latest encoded transform at each draw,
flagging equal timestamps separately. This models a continuously
present actor on one public lane. The original pose event order
matched all 131 recorded first-second callbacks across ten visits,
including ignored confirmations. All schedules preserved that order.

| Transform omission | Extra late updates admitted | Draws with older tick | Draws with different value |
| --- | ---: | ---: | ---: |
| All repeated pairs' transforms | 0 | 53 | 9 |
| Period 2, phase 0 | 7 | 39 | 5 |
| Period 2, phase 1 | 2 | 14 | 0 |
| Period 3, all phases | 1–6 | 29–41 | 3–7 |
| Period 4, all phases | 1–5 | 32–47 | 3–8 |
| Period 8, all phases | 0–3 | 39–53 | 3–9 |

No draw was tied and every final value matched. Omitting all repeats
left offer 6522 current at draws 159–163 in the first short control
and 6670 at draws 153–156 in the full control. The odd phase of
period two admitted late offers 6864 and 6742 in the second short
pair. The replica state at draw time does not establish a visible
camera change. The controlled visit uses the atomic pose for walking.

The [SDK regression](route/check-shared.mjs) starts at tick 10,
loses tick 12, receives its repeated transform at 13 in the control
only, then receives 11 and 14. Both replicas emit pose changes at
10, 13 and 14. Only the trial accepts the old transform at 11.
Retain the existing publication defaults. None of the tested
schedules preserved both the transform values at draws and the
set of rejected late updates.
