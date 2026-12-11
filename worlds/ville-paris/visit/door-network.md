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
