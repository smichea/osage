<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->

# Where the walker waits after the S5 door blackout

The default and paced-suffix comparison produced sixteen complete visits on one local Linux host, with a single actor and a separate door operator per visit. In every visit the walker's regional input FIFO was empty at both ends of the clock bracket for filter removal. The queue only began to fill again after connectivity returned. Across the sixteen recordings, the target command used to establish sustained agreement spent **1.218–9.153 ms** in this FIFO. It had zero or one unconsumed predecessor when admitted. The total wait behind those predecessors was **17.498 ms**, with a maximum of 2.233 ms per visit. [Route, input policies and original position oracle](door-network.md)

## Measuring occupied and empty time

Start at the bracket for Linux filter removal. Identify the first input number in the terminal run of at least four delivered movement ACKs spanning at least 100 ms with original predictions within 10 mm of the authoritative foot. Both sides must already have observed the open panel for the input. End at the actual public ACK for that input. The last three supporting ACKs validate the run retrospectively. Sum each time interval between regional observations according to whether at least one command was ready at its beginning. Stop integrating the queue when the region applies the target. The last column measures the interval from this application to the public ACK.

| Transport | Visits | Restoration to agreement, s | FIFO empty, s | FIFO occupied, s | Application to public ACK, s |
| --- | ---: | ---: | ---: | ---: | ---: |
| WebSocket | 8 | 9.994–10.193 | 4.696–4.821 | 4.389 | 0.909–0.983 |
| WebTransport | 8 | 57.886–58.238 | 31.595–31.733 | 3.157 | 23.133–23.348 |
| Both | 16 | 67.880–68.432 | 36.291–36.554 | 7.546 | 24.043–24.331 |

The occupied interval includes **7.151 s** at a depth of at least two. The 7.546 s accounts for **11.0–11.1%** of the cumulative interval from restoration to agreement. All that work was admitted after restoration. This upper bound on time spent with a runnable queue includes orderly simulation of required fixed substeps. Its elimination would require a separate experiment preserving the trajectory and clock. The empty interval includes both loss and ordinary gaps between inputs. The public ACK interval includes regional publication, network delivery and browser processing. These traces cannot separate those contributions.

The oracle rebuilds admissions and consumption for the exact walker from ordered regional events. It requires two observed substeps per tick with continuous ticks, a strictly consecutive applied sequence, a 48-step queue bound and admissions of at most 24 new inputs. It checks the actor, authenticated session, predictor generation, visited manifest, transport and hashes of the sources. The time intervals cover the kernel's filter-removal bracket and the measured difference between the predictor and local host clocks, including the gateway timestamp tolerance of 1 ms.

## Which missing prefix held up the FIFO?

The gateway records a packet's last sequence. It can receive several offers with that endpoint. For every dequeue, the oracle retains all previously possible serialized ranges with that endpoint, using the clock bounds. A later number provides evidence of a gap only when **every** possible range starts past the next admissible number. A blocked substep additionally requires an actual empty regional substep with that head, after this dequeue and before any compatible gateway arrival covering the missing number. This defines the first measurable wait at the server. It leaves ambiguous duplicates and unsampled time unassigned.

Seven distinct future ranges arrived ahead of the queue tail. In six, the gateway had already dequeued an offer containing the needed prefix and the next substep consumed it. The seventh occurred in the worker WebTransport paced-suffix BA visit. The gateway saw 6207–6217 while the empty FIFO needed 6199.

| Event | Time after the future range reached the gateway |
| --- | ---: |
| First recorded empty substep waiting for 6199 | 26.095 ms |
| First possible and certain arrival covering 6199 | 155.797 ms |
| Input 6199 admitted | 157.491 ms |
| Input 6217 admitted | 157.605 ms |
| Input 6199 applied | 159.043 ms |
| Input 6217 applied | 462.110 ms |

Eight empty fixed substeps observed a missing prefix over a bounded **129.702 ms**. The FIFO admitted 6217 just 0.114 ms after 6199. Buffering the future range would still require 6199 and there is no observed fixed substep between those admissions. The log lacks per-datagram identifiers and reasons for rejected input. It cannot identify which retransmission provided a successful admission or establish the counterfactual gain of a reorder buffer.

## Offered suffix bytes and next test

From filter removal to that same public ACK, the eight paced visits offered **59,447** bytes in the second packet of their predictor calls, including 6,149 bytes on WebSocket and 53,298 bytes on WebTransport. Their first packets accounted for **406,389–409,161** additional bytes. The default visits offered zero second packets. These are byte counts at the actual browser API. Differences in recovery duration, ACK progression, packetization and retransmissions prevent treating the difference between separate visits' total bytes as the causal marginal cost.

A narrow follow-up is to reduce redundant offers of an unchanged *first* packet while the 48-step client window is completely full. Keep the first full-window offer and any changed prefix immediately eligible, never skip simulation substeps, and test a bounded retry interval across both transports with the same two-second blackout. Judge the admitted range, agreement and all exact-position ACKs alongside offered bytes. This experiment can reduce traffic regardless of whether a future packet arrives first.

## Reproduction

Run the reducer against the archived sixteen-cell matrix and its established positional and byte reports. It writes the timing of each positive or ambiguous observation with host clock bounds, the duration partitions, sequence numbers, counts and raw input digests.

```sh
r=../osage/bench/out/agent-roadmap/grenelle-default-paced
python3 worlds/ville-paris/test-door-fifo-wait.py
python3 worlds/ville-paris/check-door-fifo-wait.py "$r" "$r/fifo-wait.json"
```

The tests include conflicting packet ranges with the same endpoint, loss of a regional substep, invented commands, an inverted clock, an already-applied target and an apparent gap that was covered before the idle substep. Substituting a changed network receipt for one archived visit also fails its hash check. [FIFO reducer](../check-door-fifo-wait.py) · [Adversarial inputs](../test-door-fifo-wait.py)

## Was any part of a repeated full prefix still missing?

On a complete `full-prefix-balanced` matrix, the same reducer also follows the 24 commands in each repeated prefix while the predictor's 48-command window is full. It counts a call only if the generation and oldest pending sequence match the immediately preceding full call. The first window covers calls whose entire clock interval lies inside the first two seconds of the cut. The second covers calls wholly between confirmed filter removal and the earliest bound on the first sustained acknowledgement.

For each sequence, the gateway's earliest compatible dequeue gives a lower bound on arrival. A dequeue that certainly covers the sequence or its admission to the regional FIFO supplies an upper bound. The clock bounds determine whether it was already applied, already present in the FIFO or gateway, definitely absent, or ambiguous. For a suppressed call with a definitely missing member, the reducer follows the oldest such member. It credits an earlier transmission only when the upper bound on arrival precedes every later or clock-overlapping native write that could contain it. A lower bound above 50 ms means the command was still missing one retry interval later under the observed schedule. A counterfactual packet could encounter different network conditions.

The sixteen qualified visits had an empty regional input FIFO when the link returned. During the two-second cut the guard suppressed 423 full prefixes. The head had already been applied in every case. All 24 commands had been applied in 42 cases. In each of the other 381, at least one command remained absent from the gateway for another 50 ms under the recorded schedule.

Between restoration and sustained agreement, the guard suppressed 542 repeated calls. Every head had already been applied. All 24 commands were already at the gateway for 389 calls, including 371 where all had been applied. In the remaining 153 calls a later member was provably missing. These repeated observations covered only six distinct visit/sequence pairs. In 142 calls the member remained missing for at least another 50 ms. In five calls (two distinct visit/sequence pairs), an earlier transmission provably supplied the missing member before any possible subsequent write. The captures do not identify which copy delivered a command. [Paired byte and positional measurements](door-network.md#full-prefix-pacing-in-both-orders)

```sh
r=bench/out/agent-roadmap/grenelle-full-prefix-balanced
python3 worlds/ville-paris/check-door-fifo-wait.py "$r" "$r/fifo-wait.json"
```

### What could a FIFO hint in an already delivered pose tell the browser?

The optional `--admission-hints` reduction samples the contiguous FIFO tail **at the exact application substep of each pose actually accepted by the predictor**. Every send uses the latest applied number already observed in its own actor, session, realm and generation. The reducer excludes unresolved callback ordering from the policy replay and carries prior sends across both measurement windows. Running it on the archived sixteen visits leaves the offered packets and delivery schedules fixed.

In the eight ordinary visits, 337 of 1,034 repeated full-window calls between restoration and sustained agreement could shift the start of the packet using that pose. Only two of those calls would start exactly at the first member of the old prefix that was provably still missing at the gateway. All 337 pose receipts were at least 50 ms old by the time of the call.

| Shifted calls on the recorded schedule | Ordinary sender, cut / recovery | Paced sender, cut / recovery |
| --- | ---: | ---: |
| Use each pose hint once | 7 / 0 | 7 / 0 |
| Alternate the indicated range with the ordinary prefix | 305 / 167 | 308 / 151 |

The alternating policy can reach later commands in seven of eight recovery visits in each arm. A fresh prefix is immediately eligible on the following call with the same pose. These counts select an experiment. Actual application times, delivered bytes and recovery under a changed sending schedule require a live trial.

```sh
r=bench/out/agent-roadmap/grenelle-full-prefix-balanced
python3 worlds/ville-paris/check-door-fifo-wait.py "$r" "$r/received-fifo-tails.json" --admission-hints
```

### Live FIFO hints on the mapped courtyard

The local fixed server can publish the contiguous tail of its input queue in the same pose as the applied command and coordinates. It samples all five fields at the same substep. The opt-in browser sender alternates between the next command after that tail and the ordinary oldest packet when its 48-command window is full. Only the applied sequence releases history.

In a WebSocket control with two substeps per externally released tick, both real servers executed all 50 commands once and the public SDK observed the same 25 positions. The candidate sent inputs 1–24 and received a pose at input 2 with 24 admitted. The probe deliberately omitted the first shifted offer, 25–48, before it reached the socket. The next offer, 3–26, advanced admission to 26. A further offer from the old pose extended it to 48. The ordinary server omitted field 5 throughout. A separate run killed the server with 48 inputs pending at the predictor, including 22 admitted and unexecuted in the region. Restarting with the same entity ledger yielded a new actor which began at input 1. A submission targeting the retired actor changed none of the new actor's 50 authoritative positions or 25 public poses. [Executable SDK trial](route/check-walk-admission-wire.mjs)

| Chromium path and sender | Walking bytes offered during the two-second cut | Shifted writes during recording | Restored link to crossing | Restored link to sustained agreement |
| --- | ---: | ---: | ---: | ---: |
| Page, WebSocket, ordinary | 19,468 | 0 | 0.304 s | No qualifying sample |
| Page, WebSocket, alternating | 22,472 | 37 | 2.545 s | 3.265 s |
| Worker, WebTransport, ordinary | 36,960 | 0 | 1.463 s | 8.638 s |
| Worker, WebTransport, alternating | 33,700 | 53 | 0.399 s | 6.779 s |

All four live visits crossed the courtyard in both directions and restored the fourth durable door revision. Both arms used the same server executable with hints enabled. The packet audit checked 574 accepted pose callbacks in the two candidate visits against the actual regional FIFO tail, and verified the starting sequence and length of all 90 shifted writes. The regional position check also covered the four runs' 496 movement acknowledgements during the two door presses. The candidate ran before its ordinary control on both paths. These individual visits give opposite crossing and byte differences. Retain the page control with its missing agreement observation in any comparison.

The locally frozen pilot executable predates a subsequent fix for a duplicate at the maximum representable sequence number. The live pilot used ordinary sequence numbers. Its binary digest, both served application digests and individual traces are in `bench/out/agent-roadmap/grenelle-admission-hint/`. Use a fresh directory per run. With the ordinary Worker bundle rebuilt, repeat either browser path with `--walk-send admitted-prefix` for the candidate or `--walk-admission-hint` for the ordinary control.

```sh
node worlds/ville-paris/visit/route/check-walk-admission-wire.mjs "$server" "$manifest" "$fresh_wire"
RUST_LOG=info,osage_input_timing=trace python3 worlds/ville-paris/check-courtyard-door.py \
  "$built" "$server" "$manifest" "$fresh_visit" --collision worker --s5 webtransport --walk-send admitted-prefix
python3 worlds/ville-paris/check-door-network-trace.py "$manifest" "$fresh_visit" "$fresh_visit/positions-and-latency.json"
python3 worlds/ville-paris/check-door-walk-bytes.py "$fresh_visit" "$fresh_visit/walk-bytes.json"
```

## Alternating FIFO hints in both orders

Sixteen Chromium visits ran in eight matched pairs. The page and Worker each used WebSocket and WebTransport in both orders. AB runs the ordinary prefix first and BA runs the alternating sender first. All sixteen first attempts finished both crossings with the same surviving sessions and the four durable door revisions. Both arms received hints from the same server and used the same assets and mapped manifest within each pair. The two client lanes ran concurrently on a shared machine.

Times start at restoration of the two-second network cut. Crossing is the region's first entry into the courtyard. Agreement starts at the first ACK of the final run within 1 cm spanning at least 100 ms and four distinct inputs. Each table entry gives ordinary / alternating values. Cut bytes are application payloads offered during the first two seconds of the cut.

| Client / transport / order | Cut bytes | Shifted writes in the candidate | Crossing (s) | Agreement (s) |
|---|---:|---:|---|---|
| Page / WS / AB | 19,576 / 24,520 | 0 | 0.285 / 1.168 | 1.763 / 1.952 |
| Page / WS / BA | 26,132 / 21,688 | 3 | 2.577 / 1.319 | 3.341 / 1.903 |
| Page / WT / AB | 28,952 / 26,640 | 41 | 3.958 / 0.479 | 14.188 / 6.866 |
| Page / WT / BA | 23,100 / 26,664 | 42 | 4.520 / 0.509 | 15.563 / 9.339 |
| Worker / WS / AB | 36,960 / 35,100 | 58 | 0.851 / 0.399 | 1.426 / 1.489 |
| Worker / WS / BA | 36,960 / 28,952 | 53 | 0.837 / 0.327 | 1.453 / 1.274 |
| Worker / WT / AB | 37,268 / 36,036 | 57 | 1.560 / 0.201 | 3.695 / 7.347 |
| Worker / WT / BA | 32,956 / 30,492 | 0 | 1.929 / 2.304 | 8.457 / unobserved |

The candidate crossed earlier in six of eight pairs. Sustained agreement arrived earlier in four of seven pairs with agreement in both arms and later in three. The eighth candidate crossed, then had no eligible open-door ACK after the walker observed the opening. Its agreement time is unknown. In two candidates the received hint never shifted a write. Across all visits the reducers verified 5,533 pose callbacks and 2,130 ACKs during the two door approaches. The sender offered 241,904 B across the eight ordinary cuts and 230,092 B across the eight candidate cuts. Different numbers of calls and different loss histories also contribute to this difference.

In all sixteen visits the first packet to replenish the empty regional queue after restoration was an ordinary prefix. Later, nine extensions admitted 93 commands attributable to shifted offers. Keep the ordinary sender as default. Both orders favoured the candidate for crossing and for agreement on page WebTransport. The [command-aligned replay](#page-webtransport-from-refill-to-agreement) measures the position cost. [Ingress attribution](door-hinted-ingress.md)

The local raw data are under `bench/out/agent-roadmap/grenelle-admission-balanced/`. The reducer checks both clocks for order, verifies all four durable revisions, reconstructs the actual walking writes and recomputes agreement from the received poses. From the repository root, with the server and manifest used above

```sh
python3 worlds/ville-paris/summarize-door-admission.py "$matrix" "$server" "$manifest" "$matrix/comparison.json"
```

## Page WebTransport from refill to agreement

Replay of the same sixteen visits aligns each return walk at offset zero, the first command the region executed after restoration. The queue must have been empty at restoration. The physical step for each consecutive input must occur after admission and the preceding dequeue, and before its own dequeue marker. The trace stops before the physical panel closes again, even if inputs from the sustained press arrive later.

The four intervals below add up to the earlier agreement measurement, subject to rounding. Refill ends at the first new FIFO admission. Dispatch ends at the physical step for that command. Execution ends at the physical step corresponding to the first ACK in the sustained run. The final interval includes publication, delivery and browser processing. Times use the same local wall clocks and restoration estimate as the position report.

| Order and sender | Refill (ms) | Dispatch (ms) | Execution (ms) | Final ACK delay (ms) | Agreement offset | Peak error (cm) |
|---|---:|---:|---:|---:|---:|---:|
| AB ordinary | 1943.6 | 1.3 | 7410.3 | 4832.9 | 25 | 56.0 |
| AB alternating | 306.0 | 2.1 | 4377.4 | 2180.4 | 36 | 88.7 |
| BA ordinary | 4311.0 | 1.6 | 6505.8 | 4744.4 | 25 | 56.0 |
| BA alternating | 303.7 | 1.8 | 5774.8 | 3259.1 | 42 | 95.7 |

Peak error compares each original prediction with the regional foot for that input through the agreement offset, including inputs skipped by cumulative ACKs. Without agreement the report keeps the observed open interval and leaves the target and both target-dependent durations null. This comparison measures historical prediction error. A camera correction or a displayed position needs a separate observation.

Both ordinary visits reached their peak at offset 23. The alternating visits peaked at offsets 34 and 40. In all four cases the peak was the last prediction made with closed revision 2. The next input used revision 3 and was within 1 mm of the regional foot. Its successor received the first ACK of the sustained run. Faster recovery in elapsed time therefore coexisted with more stale inputs and larger errors in both alternating visits. The first refill itself came from an ordinary packet in every case. The two orders have different loss histories and cannot establish a causal benefit from shifting a packet.

The FIFO was empty for 7.030 and 6.128 s of the ordinary execution intervals, and 3.881 and 5.236 s of the alternating intervals. The reducer sums positive gaps from the dequeue marker of one command to the admission of the next. In all four visits the longest gap ended with admission of the first command predicted against revision 3. The clock bounds from the walking-byte receipt place the previous ACK inside that gap. The following prediction and the ACK share a browser clock.

| Order and sender | Longest empty gap (ms) | Part before the previous ACK (ms, rounded outwards) | ACK to next prediction (ms) |
|---|---:|---:|---:|
| AB ordinary | 5221.4 | 5112–5116 | 57.9 |
| AB alternating | 2011.9 | 1921–1925 | 13.6 |
| BA ordinary | 6127.9 | 6030–6033 | 15.3 |
| BA alternating | 2554.2 | 2511–2514 | 0.5 |

At least 95.5% of each longest gap elapsed before the browser recorded the previous ACK, using the unrounded lower clock bounds. The measurement cannot distinguish late publication from time spent in transport or waiting for the browser callback. A follow-up should trace that pose from regional publication to the page by actor, session and applied sequence.

### Replay the archived capture

The capture drivers have changed since these visits. Supply their original source directory to check the four recorded hashes while running the current reducers. The server and addressed manifest are the ones used during capture. The replay reads the raw local files without starting a browser or server.

```sh
d=bench/out/agent-roadmap
out=$d/door-recovery-stages
mkdir -p "$out"
git archive 4b32b29 worlds/ville-paris/{check-courtyard-door.py,courtyard_door_network.py,visit/route/check-courtyard-door.mjs,visit/route/check-s5.py} | tar -x -C "$out"
python3 worlds/ville-paris/test-door-admission-matrix.py
python3 worlds/ville-paris/summarize-door-admission.py "$d/grenelle-admission-balanced" \
  "$d/grenelle-admission-hint/paris-server-final" \
  "$d/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json" \
  "$out/recovery.json" --capture-root "$out/worlds/ville-paris"
```

## Joining regional state to page reconciliation

The page observer records the SDK's entry into synchronous dispatch of a decoded state. During reconciliation it looks up the controlled actor and negotiated walk pose type in that same envelope. Exactly one component must match and its applied sequence, position and FIFO hint must equal the pose being reconciled. The envelope is discarded on return from dispatch. The observer retains the session, state tick, server preparation time and browser dispatch time with the ACK. This distinguishes repeated publications of an unchanged pose.

The single-visit replay uses the same server, manifest, input, door history, position and reconciliation checks as the matrix. It selects the first accepted ACK for each acknowledged input executed while the door remains open after restoration. The gateway's existing mirror queue probe logs state packets when a reliable schema is selected. Selecting the door schema enables the state timestamps. The join requires the same session, tick and preparation timestamp on both the successful offer and the writer's pop. The consumer may pop before the producer returns from the send.

The injected WebTransport observer timestamps the call to the native reader and the first promise reaction registered on its result. The SDK awaits the original promise. The observer separately reassembles frames on the bidirectional stream and reads each datagram as one envelope. It records the read completing the pose by state tick, server preparation timestamp and actor. The connection must match the one carrying the walking inputs. The observer keeps at most 256 recent component timestamps and writes no network payloads to the receipt.

The last stale ACK refers to the last acknowledged input whose **original prediction** used revision 2. Its regional foot can already reflect the open panel. The pop-to-read interval includes the writer, transport and browser scheduling. The request may predate the pop, so the report clips the elapsed portion before the request at zero. The full read duration can overlap server work. Read completion to SDK dispatch includes the test observer's decoding as well as the SDK's. The host-minus-browser bounds come from the same visit's clock samples. Read completion, SDK dispatch and reconciliation share one browser clock. Run this from the repository root with a fresh trial directory.

```sh
d=bench/out/agent-roadmap
trial=$d/door-recovery-stages/reader-ordinary
server=$d/grenelle-admission-hint/paris-server-final
manifest=$d/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json
world=worlds/ville-paris
RUST_LOG=info,osage_input_timing=trace,osage_mirror_queue=trace \
  OSAGE_TRACE_MIRROR_SOURCE=paris.door/1 OSAGE_S5_APPROACH_MS=90000 \
  python3 "$world/check-courtyard-door.py" "$PWD" \
    "$server" "$manifest" "$trial" --collision page --s5 webtransport --walk-admission-hint
python3 "$world/check-door-network-trace.py" "$manifest" "$trial" "$trial/positions-and-latency.json"
python3 "$world/check-door-walk-bytes.py" "$trial" "$trial/walk-bytes.json"
python3 "$world/check-door-reconciliation.py" "$trial"
python3 "$world/summarize-door-admission.py" --page-publication "$trial" "$server" "$manifest" "$trial/publication.json"
```

### Comparing one and eight pending reads

Build the current SDK and server before the two visits. The new server must expose the DATAGRAM frame counters described below. With the manifest above, the [paired launcher](../check-door-resend-matrix.py) freezes the application, observers, SDK and server in a temporary directory, runs the two arms sequentially and writes `reader-pair.json` after both pass. It preserves a failed first attempt and allows one retry per arm. Supply `ordinary` instead of `ahead` for the reverse order, using a fresh directory.

```sh
npm run build -w @osage/sdk
cargo build -p osage-paris-server --bin paris-server
server=target/debug/paris-server
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" \
  "$d/door-recovery-stages/frozen" --reader-pair ahead
```

For manual trials use the same build, manifest, frozen server and approach limits for both. Repeat the commands above with `trial=$d/door-recovery-stages/reader-ahead` and `OSAGE_DOOR_READ_AHEAD=1` on the launcher. This sets `walk-read=ahead` on the walking page. The operator retains the ordinary reader. Each arm requires a new output directory.

```sh
python3 "$world/summarize-door-admission.py" --reader-pair "$d/door-recovery-stages" \
  "$server" "$manifest" "$d/door-recovery-stages/reader-pair.json"
```

The [SDK reader](../../../packages/sdk-ts/src/session.ts) requests one datagram by default. In the experiment a ring holds eight read promises and issues one replacement before dispatching each packet. Reads are consumed in issue order. Reliable streams use the same code in both arms. The [injected reader observer](route/door-network-writes.mjs) counts native read requests awaiting settlement. The paired replay requires observed peaks of one and eight, disjoint visits on both clocks and equal served assets, profile, server, manifest and sender. For a missed crossing retain the failed attempt separately. A timeout gives no agreement duration.

In a preliminary ordinary run before adding the read observer, the last acknowledged input predicted with the closed panel was 6205. Its step and publication were both at tick 8250. Preparation took 3.313 ms, the offer started 2.722 ms later and the writer popped the state after another 0.145 ms. SDK dispatch came 3787.9–3790.9 ms after the pop. Reconciliation began 0.5 ms later. A subsequent instrumented run exceeded the 14 s crossing limit. Its last accepted input, 6117, came from a datagram whose read was requested roughly 5.6 s after state preparation. A repeat exceeded the 90 s approach limit. Neither incomplete visit counts as a paired result. The local pilot receipts are under `bench/out/agent-roadmap/door-recovery-stages/{live-page,read-page,read-repeat}`.


The first manual eight-read visit finished both crossings and all four revisions. Its regional wall clock regressed by 503.874 ms between ticks 3753 and 3754 on the approach. The FIFO audit rejected that recording before attribution. The read observer recorded a peak of eight. Keep the discarded trial separate from qualified timing results.

### Pending reads on the mapped return walk

The ordinary sender used the same FIFO hint and browser build in both arms. The launcher verified the assets served to both tabs, the four durable door revisions and both physical crossings. Each tick in the table comes from the actual delivered envelope. The SDK can first receive a repeated publication of an earlier step.

| First arm | Pending reads | Accepted return ACKs | Crossing (s) | Agreement (s) | Peak error (cm) | Last stale input | Step tick | State tick |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Eight | 8 | 26 | 0.402 | 6.550 | 88.6 | 5988 | 5385 | 5386 |
| Eight | 1 | 28 | 2.197 | 13.556 | 91.0 | 5998 | 4991 | 4991 |
| One | 1 | 20 | 1.083 | 7.763 | 56.0 | 5865 | 6264 | 6264 |
| One | 8 | 22 | 0.247 | 7.105 | 88.6 | 5956 | 5427 | 5427 |

In this first pair, the last stale ACK was also the ACK for the step immediately preceding the longest empty interval. With eight pending reads, the gateway popped that state 39.753 ms after the physical step. The browser requested its read another 1637.3–1639.6 ms later. The read took 134.5 ms, followed by 0.3 ms to SDK dispatch and 0.2 ms to reconciliation. With one pending read, the gateway popped the state after 13.601 ms. The request followed 3556.4–3559.6 ms later, the read took 27.0 ms and dispatch and reconciliation added 0.2 and 0.6 ms respectively. The two arms finished on their first attempts. [Reader and clock checks](../summarize-door-admission.py) · Local receipt at `bench/out/agent-roadmap/door-recovery-stages/frozen-local/reader-pair.json`.

In the reverse pair the browser requested the last stale pose 3445.9–3447.8 ms after dequeue with one pending read and 1977.3–1980.1 ms after dequeue with eight. Both matched the ACK for the step preceding the longest gap. Those reads took 1.1 and 122.8 ms respectively. Both arms passed on the first attempt. The two launchers recorded identical server, manifest, probe, audit and asset hashes. The reverse receipt is at `bench/out/agent-roadmap/door-recovery-stages/frozen-reverse/reader-pair.json`.

Read-ahead crossed earlier and reached sustained agreement earlier in both orders. The measured agreement gain varied from 0.658 to 7.005 s. In the reverse pair the peak historical error increased by 32.7 cm. The two ordinary visits themselves differed by 5.793 s in agreement time. The machine was compiling Rust concurrently. These observations justify keeping read-ahead experimental. They do not establish an effect size or separate datagrams already waiting in Chromium from delivery and scheduling delays before a request. Further measurements should include the page's main-thread activity over the request gaps and the same-time position error.

### Feet at the same instant and page activity

Replay both pairs with the current `--reader-pair` reducer. The local reports including these measurements are `activity.json` in the two pair directories. The table counts calls to the page predictor's send method from the gateway pop of the last stale state until the corresponding browser read request. The largest gap includes both endpoints and uses the earliest possible start. These are calls from the walking timer. A call may send no bytes.

| First arm | Pending reads | Calls before read | Maximum gap (ms) | Samples above 10 cm | Samples |
|---|---:|---:|---:|---:|---:|
| Eight | 8 | 56 | 85.3 | 255–257 | 399 |
| Eight | 1 | 142–143 | 73.2 | 458–459 | 820 |
| One | 1 | 164 | 61.8 | 404 | 486 |
| One | 8 | 85 | 86.7 | 295 | 438 |

The walking timer continued to run during each interval. The observations exclude a single continuous main-thread stall lasting the entire gap. They leave open how Chromium schedules delivery, how long datagrams wait at each end and how much work earlier state updates cause.

At 60 Hz from restoration until the earliest possible key release, compare the region's latest executed numbered foot with the latest completed browser step or reconciliation. Hold each horizontal position until the next sample from the same source. For each host time consider every browser completion consistent with the clock bounds, including ties. Take p95 separately over the lower and upper distances. Both bounds gave **55.99 cm** in every arm, well above the 10 cm goal. This metric measures the predictor head before camera smoothing. The historical error column above compares matching input numbers instead. Shorter recovery can reduce the number of samples in the interval without improving its p95.

### Datagrams completed before a pose request

Run the paired launcher above with a fresh output directory. The page observer buffers the size, connection, request and first promise reaction of every WebTransport datagram during recording. It adds the tick and preparation stamp for state messages and exports the metadata once at the end. The trace contains no datagram payloads. A pose callback references the exact read index. The [reducer](../summarize-door-admission.py) checks the sequence and joins each state fragment to the gateway pop by session, tick and preparation time. Multiple fragments can share a pop. An older tick counts once in `older_ticks` and each fragment counts in `older`.

For each pose, `prior_datagrams` evaluates the two host clock offsets separately. Each window runs from gateway dequeue to the browser's read request, with zero duration for an early request. Count completions in that half-open window. A completion at the request timestamp is excluded at the browser clock's resolution. To compute `no_pending_read_ms`, clip earlier reads to the window and subtract the duration of their union, including reads still pending at its end. Summing individual durations would double count concurrent requests. The two sets of latency percentiles describe the two endpoint populations, which can differ.

A short interval without pending reads limits the time that dispatch of earlier packets could have left the reader idle. A pending promise includes time waiting for the browser to schedule its reaction. Neither timestamp identifies arrival at the network interface or in Chromium's internal queue. Older receipts without read indices can still be replayed with matching capture drivers. The paired launcher requires the new metadata for fresh trials.

The first local run (`door-recovery-stages/drain`) completed only the eight-read arm. Its 98 earlier datagrams covered 50 distinct ticks. All 98 left the gateway queue **after** restoration, from 428 to 2,090 ms after the cut ended. The page maintained outstanding reads throughout the 1,516–1,519 ms window. The first single-read attempt changed walking sessions before the approach. In the second attempt the browser missed the 14 s return crossing deadline. The region passed 72 cm on input 5632 (72.73 cm), then reached 121.72 cm on input 5653. The last browser check still reported input 5629 (65.73 cm), in a state prepared about 5.2 s earlier. These figures come from the incomplete run's `region.log`, door normal in `network-progress.json`, `network-trace.json` and final snapshot in `network-probe.log`. Neither failure qualifies for the paired comparison.

The reverse run completed both arms on their first attempts. Replay the local receipt as follows, using the paths defined above.

```sh
pair="$d/door-recovery-stages/drain-reverse"
python3 "$world/summarize-door-admission.py" --reader-pair "$pair" "$server" "$manifest" "$pair/replay.json"
cmp "$pair/reader-pair.json" "$pair/replay.json"
```

| Pending reads | Last stale request window (ms) | No pending read (ms) | Completions | Older fragments / ticks | Completed bytes | Agreement after restoration (s) |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 4,285–4,287 | 201.3 | 208 | 207 / 105 | 211,684 | 14.758 |
| 8 | 2,119–2,120 | 0.0 | 113 | 113 / 57 | 114,443 | 7.123 |

One fragment in the single-read window shared the target tick. All older fragments left the gateway queue after restoration, at 2,202–5,728 ms with one read and 557–2,474 ms with eight. The page completed about 48.5 and 53.3 datagrams per second respectively. Median time from gateway pop to completion for older fragments was 3,706–3,708 ms and 2,020–2,021 ms respectively. The reader had at least one request pending for 95.3% and 100% of the windows. The simultaneous horizontal p95 stayed at 55.99 cm for both visits. Keep one read by default. To localize the remaining delay, measure the transport send queue and browser delivery separately. The page timer and request gaps alone cannot distinguish the two.

### Time waiting for QUIC packet construction

The paired launcher enables `osage_datagram_queue=trace` in the [WebTransport writer](../../../crates/osage-server/src/webtransport.rs). Each offer carries the number of DATAGRAM frames already constructed by Quinn. Failed calls remain in the trace and never advance the accepted count. A successful call can still lead to eviction. The [packetization oracle](../../../knowledge/oracles/datagram-packetization.md) bounds discards using the later counters and uniquely matched browser reads. Equal-sized fragments of a state remain candidates together. Stream callbacks keep their existing timing.

The first sample whose start falls on or after each cut boundary delimits the counter interval. In the single-read visit the last sample before the cut had one pending datagram. Between the two boundary samples Quinn accepted 96 and constructed six frames. At the first sample after restoration, 20.7 ms after the boundary, 90 were still waiting. With eight reads the corresponding counts were one, 116 and four, with 109–112 waiting 3.4 ms after restoration.

| Pending reads | Accepted pose callbacks measured | Minimum share waiting for packet construction | Last stale send to packet (ms) | Packet to page read (ms) | Gateway pop to page read (ms) |
|---:|---:|---:|---:|---:|---:|
| 1 | 17 | 90.56% | 1,705–1,746 | 133–177 | 1,879–1,883 |
| 8 | 25 | 91.07% | 4,109–4,318 | 45–257 | 4,363–4,366 |

The minimum divides the lower bound on time waiting for packet construction by the upper bound on the whole pop-to-read interval for each measured callback, then takes the smallest ratio in the visit. The table rounds the shares down. The last three columns refer to the final acknowledgement of an input predicted against revision 2. The remaining delay after packet construction includes socket scheduling, network transit and browser dispatch. The bounds on consecutive stages need not add up because they share an uncertain boundary.

Both visits crossed and recorded four durable revisions. Only the eight-read visit observed sustained agreement before release (15.516 s after restoration). The simultaneous horizontal p95 was 55.99 cm in both visits. The host was linking Rust tests throughout the visits. The evidence localizes a delay in these runs without isolating an effect of read depth.

The original reducer rejected the first eight-read attempt after two failed sends on the last tick before disconnect. Its automatic retry supplies the paired row above. Replaying the original attempt separately with accepted numbering gives 111–116 pending at the first sample after restoration and 2,117–2,261 ms waiting for construction out of 2,292–2,295 ms for the last stale state. Keep this as a separate observation.

Recreate the local report with the instrumented binary and the completed trial logs. The launcher froze its reducer before the failed-send accounting and backlog analysis were added. The original `reader-pair.json` remains alongside the updated report.

```sh
pair=$d/door-recovery-stages/quic
server=$d/door-recovery-stages/quic-probe
python3 "$world/summarize-door-admission.py" --reader-pair "$pair" "$server" "$manifest" "$pair/replay.json"
cmp "$pair/packetization-pair.json" "$pair/replay.json"
```

### Comparing datagram send buffers

Build the current server and SDK as above. The paired launcher runs the mapped courtyard with the ordinary page reader, FIFO hints and the same frozen server in both arms. One server process uses Quinn's default 1 MiB send buffer. The other sets `OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE=1` for an 8 KiB send buffer per connection. This fits roughly four two-fragment updates at the observed payload sizes. The setting affects both the operator and walker. The launcher clears an inherited experiment flag in the control. Neither arm changes the read depth, the door action stream or the application protocol.

```sh
pair=$d/door-recovery-stages/queue-run
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$pair" --queue-pair short
python3 "$world/summarize-door-admission.py" --queue-pair "$pair" "$server" "$manifest" "$pair/replay.json"
cmp "$pair/queue-pair.json" "$pair/replay.json"
```

For the reverse order, choose a fresh directory and use `--queue-pair default`. The [reducer](../summarize-door-admission.py) identifies each arm by the space available for the first payload on the walking connection. Both measurements must leave the same per-record reservation. Quinn samples free space after the cumulative frame counter and before each send. If the measured occupied memory is smaller than the target payload plus the younger payloads already offered and uniquely confirmed by browser reads, a delivered target must have left the queue by then. Saturated space readings cannot give this bound.

For offers between the two outage boundary samples, take the accepted count. Allow all frames constructed through the counter sample following the first restored offer to belong to this cohort. Also allow as many of its smallest payloads as can fit in the observed memory at restoration. The positive remainder is a lower bound on datagrams discarded before packet construction. This accounts for a counter change between the counter and space samples. It does not assign a cause to individual losses.

Check every state split across multiple datagrams whose first send starts in the first second after restoration. Count fragments by tick, preparation time and the multiplicity of each payload length. Reject unaccounted reads, stream fallback for these fragments and incomplete observation windows. For both endpoint clock offsets, count complete, partial and unseen ticks at 250 ms and 1 s from the first send. These deadlines measure transport delivery. The same-time foot error, two crossings, four durable revisions and convergence checks remain separate.

### Two send buffer pairs in opposite orders

The local directories are `bench/out/agent-roadmap/door-recovery-stages/short-first` and `short-reverse`. The two launches froze identical server, manifest, probe and served asset hashes. Each visit passed on its first attempt, reached both crossings and recorded all four revisions. The reducer gained new measurements between launches. Replay the raw logs with the same current reducer and `short-server` in the parent directory. The tables use these common replays (`queue-replay.json`). The machine compiled Rust concurrently.

| First arm | Buffer | Last stale pop to read (ms) | Crossing after restoration (s) | Agreement after restoration (s) | Historical maximum (cm) | Same-time p95 (cm) |
|---|---:|---:|---:|---:|---:|---:|
| Short | 8 KiB | 56–60 | 0.524 | 1.870 | 95.65 | 55.98 |
| Short | 1 MiB | 2,500–2,503 | 1.948 | 8.174 | 79.32 | 55.99 |
| Default | 1 MiB | 2,232–2,236 | 1.083 | 6.746 | 79.32 | 55.99 |
| Default | 8 KiB | 36–41 | 0.204 | 1.617 | 93.32 | 55.97 |

Both initial payload budgets were 32 bytes below their configured capacities. The short queue discarded at least 94 and 105 accepted datagrams from the respective cut intervals by the first restored sample. The reverse short visit also had two refused offers on the final tick of the connection. Those do not count as accepted datagrams.

| First arm | Buffer | Complete / partial / unseen split ticks | Samples above 10 cm | Ahead over 10 cm | Behind over 10 cm | Ahead over 10 cm with exactly 24 inputs of lead |
|---|---:|---:|---:|---:|---:|---:|
| Short | 8 KiB | 24 / 3 / 2 | 74 of 119 | 58 | 16 | 35 |
| Short | 1 MiB | 0 / 0 / 25 | 349–350 of 505 | 129–130 | 220 | 89 |
| Default | 1 MiB | 0 / 0 / 30 | 315–316 of 425 | 131–132 | 184 | 74–75 |
| Default | 8 KiB | 20 / 10 / 0 | 78–79 of 104 | 65–66 | 13 | 37 |

Split counts agreed at both deadlines and both clock offsets. An unseen tick may arrive later. For signed errors project the simultaneous browser and regional feet onto the return direction, opposite the door normal. Use the predicted input head after replay and the last executed regional sequence. The lower count requires every possible browser callback at that instant to satisfy the condition. The upper count requires any one. At 1.4 m/s, 24 unobstructed 60 Hz steps span 56 cm. This explains why reducing the number of large errors can leave the recovery p95 almost unchanged.

### Command covering the longest empty input interval

The [input audit](../summarize-door-admission.py) reuses the [FIFO endpoint reconstruction](../check-door-fifo-wait.py). Each gateway log gives the last sequence of a received batch. Keep all earlier browser offers that could match this endpoint. Bound first arrival using the union and intersection of their command ranges and the regional admission timestamp. Count covering writes before this bracket. The count cannot identify which copy arrived.

| First arm | Buffer | Command | First offer relative to empty FIFO (ms) | First gateway receipt relative to empty FIFO (ms) | Covering writes before receipt | Receipt to admission (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Short | 8 KiB | 6220 | −351 to −348 | 624.7 | 34 | 16.2 |
| Short | 1 MiB | 6025 | 2,517–2,520 | 2,553.0 | 3 | 13.4 |
| Default | 1 MiB | 5990 | 2,281–2,285 | 2,325.9 | 4 | 30.6 |
| Default | 8 KiB | 6490 | −224 to −219 | 731.3 | 43 | 16.2 |

The control browser first offered the missing input long after the region ran out. In both short visits the first offer preceded exhaustion. The remaining gap includes the browser's outgoing queue and transport to the gateway. Keep the 8 KiB setting experimental. Partial states, larger historical corrections and the missed 10 cm target all matter alongside earlier agreement.

### Browser write pressure

A separate pair (`short-pressure`, short first) adds a [page observer](route/door-network-writes.mjs) on the original WebTransport datagram writer. During recording it samples `desiredSize` immediately before each call and timestamps the first reaction to its original promise. The test exports only the metadata at the end and joins by realm, connection and offer ID. A fulfilled promise can precede network delivery. Its latency includes browser scheduling. Rejections and outstanding promises are accounted for separately.

| Buffer | Missing command | Offers before gateway | Nonpositive desired size | Fulfilled before earliest possible receipt | Median / p95 fulfillment (ms) | Agreement (s) |
|---|---:|---:|---:|---:|---:|---:|
| 8 KiB | 6121 | 43 | 43 | 3 | 782.5 / 1,019.6 | 2.484 |
| 1 MiB | 6243 | 2 | 0 | 2 | 16.65 / 27.9 | 7.620 |

In this pair all the measured promises eventually fulfilled. With 8 KiB the first covering offer preceded exhaustion by 345–348 ms. The gateway saw a covering packet 717 ms after exhaustion and the region admitted the input 12 ms later. With 1 MiB the browser first offered it 2,222–2,224 ms after exhaustion. The corresponding gateway observation came at 2,266 ms. The two measurements select different commands at different points in recovery. They cannot establish that the smaller server buffer caused browser write pressure.

Both visits crossed and recorded four durable revisions on the first attempt. The short visit crossed at 653 ms and the control at 615 ms after restoration. The simultaneous p95 remained 55.98 and 55.99 cm respectively. Of 30 split states in the short visit, 11 were complete, 15 partial and four unseen at both deadlines. All 29 in the control were unseen at both deadlines. The next comparison should keep the server setting fixed and test whether deferring redundant writes during backpressure shortens the empty input interval without losing commands.

### Deferring repeated walking writes

The experimental page option `walk-pressure=defer` checks the current WebTransport datagram writer capacity. Every prefix that exposes a new sequence number goes out immediately. When the end is unchanged, a nonpositive capacity defers the retry until a later send call. An acknowledgement can shorten that prefix while leaving its end unchanged. The predictor retains all unapplied commands. The ordinary sender remains the default.

Use a fresh directory per order with the same server and SDK as the buffer pairs.

```sh
pair=$d/door-recovery-stages/repeat-run
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$pair" --repeat-pair defer
python3 "$world/summarize-door-admission.py" --repeat-pair "$pair" "$server" "$manifest" "$pair/replay.json"
```

Use `--repeat-pair ordinary` to reverse the order. Both arms use the short server buffer, a single browser read, FIFO hints and a single prefix per write. Both keep recording for 2.2 seconds after the final close to cover the split-state deadlines. The [wire replay](../check-door-walk-bytes.py) starts from native writes during the approach, then checks every send call against its preceding offer, pending count and writer capacity. A missing new prefix, an unnecessary blocked retry or a missing retry after capacity returns fails the replay.

For each native write, join its realm, connection and offer ID to the independent writer sample. In the deferred arm the sample must agree with the capacity logged at call entry. The paired replay also checks the browser sequence against the regional FIFO reconstruction. Every movement through the last nonzero input must reach an applied substep. It reports any trailing idle commands still outstanding at the end of the regional log.

The replay counts samples more than 10 cm behind along the return direction before the browser finishes processing its first accepted open pose at revision 3. It also counts samples more than 10 cm ahead after that callback. The lower bound requires the entire clock interval on the corresponding side and all eligible heads over threshold. The upper bound allows ties and any eligible head. These counts locate the errors in time. They do not establish which event caused them.

### Repeated writes in opposite orders

Use the current reducer on both local capture directories under `bench/out/agent-roadmap/door-recovery-stages`. The table uses `replay.json` in each directory. The host also ran workspace checks during collection.

| First arm | Sender | Cut packets | Cut bytes | Longest empty FIFO (ms) | Crossing (s) | Agreement (s) | Same-time p95 (cm) |
|---|---|---:|---:|---:|---:|---:|---:|
| Defer | Defer | 15 | 4,584 | 132 | 0.285 | 0.855 | 23.33 |
| Defer | Ordinary | 91 | 27,836 | 606 | 0.394 | 1.718 | 55.97 |
| Ordinary | Ordinary | 94 | 28,364 | 1,433 | 2.125 | 4.360 | 55.97 |
| Ordinary | Defer | 20 | 5,608 | 197 | 2.118 | 2.868 | 23.33–25.65 |

The two launches (`repeat-first` and `repeat-reverse`) used identical served assets, probes, server and manifest. The analysis scripts evolved between launches. Each visit passed on its first attempt with both crossings and all four revisions. The region applied every recorded step, including trailing idle steps. The first pair recorded 677 steps with deferral and 694 without. The reverse pair recorded 677 ordinary and 632 deferred steps.

The two deferred visits skipped 72 and 168 repeated offers during recording. Their first offers of the command that ended the longest empty interval came 76–79 ms and 142–145 ms **after** exhaustion. The preceding ACK arrived 52–54 ms and 129–132 ms after exhaustion. The predictor then sampled again after 23.7 ms and 12.4 ms respectively. The ordinary visits had already offered their missing commands 178–182 ms and 280–283 ms **before** exhaustion. All 32 and 65 possibly preceding offers in the ordinary visits saw nonpositive capacity. None of the two and three corresponding offers with deferral did.

| First arm | Sender | Samples held | Behind before open ACK | Ahead after open ACK | Ahead at exactly 24 inputs | Complete / partial / unseen split ticks at 1 s |
|---|---|---:|---:|---:|---:|---:|
| Defer | Defer | 63 | 14 | 14 | 0 | 26 / 2 / 1 |
| Defer | Ordinary | 118 | 8–9 | 50–51 | 24 | 17 / 9 / 3 |
| Ordinary | Ordinary | 264 | 13 | 117–118 | 81–82 | 0 / 0 / 30 |
| Ordinary | Defer | 180 | 6 | 15–17 | 0 | 0 / 0 / 30 |

All directional columns count samples more than 10 cm from the regional foot along the return direction. The split counts were identical at 250 ms and 1 s at both clock endpoints. The reverse pair had no observed fragments at either deadline and crossed only 7 ms apart. Both comparisons reduced cut traffic and time to agreement with deferral. These four local visits cannot establish a dependable crossing gain or meet the 10 cm goal.

The saturated predictor stops sampling until all 48 steps are acknowledged. With deferral the longest empty interval now includes waiting for the last ACK. Test resuming sampling when the remaining window fits in one packet. Check whether earlier offers keep the FIFO fed and whether the extra predictions increase same-time lead. Retain the full-drain control, the 48-step ceiling and the split-state checks.

### Resuming after saturation

The page predictor can now resume sampling when its pending list shrinks to 24 inputs or fewer. Set `walk-pressure=defer&walk-resume=24` to try it. The comparison uses `walk-resume=0` for the usual full drain. Both arms use a single read, an 8 KiB send buffer and deferred repeats. The oldest 24 inputs still go first. If exactly 24 inputs remain when sampling restarts, the first fresh input needs a further acknowledgement to fit into the outgoing packet.

```sh
pair=$d/door-recovery-stages/resume-run
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$pair" --resume-pair half
python3 "$world/summarize-door-admission.py" --resume-pair "$pair" "$server" "$manifest" "$pair/replay.json"
```

Use a fresh directory and `--resume-pair empty` for the reverse order. The observer records the pending count and drain flag after each new input and pose callback. A shared counter orders the events even on a clock tie. The reducer reconstructs the pending range from the original input numbers and the cumulative poses. It requires a stop at 48, checks that only an accepted pose reaching the chosen threshold releases the stop and verifies that the page samples a fresh input.

A second saturation can occur while sending neutral inputs after key release. If the recording ends during this later drain, the report preserves the pending count. This exception requires all 48 inputs to be neutral, saturation after key release and a completed earlier restart. An unfinished drain while moving fails the audit.

The report identifies the stop spanning network restoration. For the first new input, subtract the time at which the region applied the final pre-stop command from the sampling time, first native offer and FIFO admission. A negative admission time means the new command was already waiting. Count scheduled substeps that found no command separately. The pre-cut horizontal measurement starts at the latest possible instant of the return key press and ends at cut installation. Recovery starts at restoration and ends at the earliest possible release. Both use the same held-foot comparison at 60 Hz.

### Two restart thresholds in opposite orders

The two local pairs used the same server, manifest, scenario, probes and served files. The host was also running Rust builds and tests. The analysis changed during capture. Use the same reducer for both pairs. The local reports are `resume-first/replay.json` and `resume-reverse/replay.json` under `bench/out/agent-roadmap/door-recovery-stages`.

| First threshold | Threshold | Remaining at restart | First fresh admission relative to old tail (ms) | Idle substeps | Crossing (s) | Agreement (s) | Before cut p95 (cm) | Recovery p95 (cm) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 24 | 24 | 21 | −68 | 0 | 2.295 | 2.837 | 27.95–27.97 | 27.99 |
| 24 | 0 | 0 | +190 | 10 | 2.085 | 2.763 | 58.30–58.32 | 23.33 |
| 0 | 0 | 0 | +225 | 10 | 2.744 | 3.613 | 48.96–51.21 | 27.99 |
| 0 | 24 | 23 | −234 | 0 | 0.398 | 0.986 | 32.65–32.66 | 48.98 |

The first threshold-zero attempt in the reverse pair crossed at 0.629 s and reached agreement at 1.303 s. The original reducer rejected its second saturation, 1.98 s after release, and the launcher retained it as `resume-empty-attempt-1` before retrying. All 48 commands in that later window were neutral. The page still had 28 pending when recording ended. The regional log showed that it applied all inputs through 6797. The updated replay (`resume-reverse/empty-first.json`) measured an eight-substep pause, a fresh admission 156 ms after the old tail, 54.51–55.96 cm before the cut and 27.98–28.00 cm in recovery. Both controls support the same conclusion about the effect on the queue.

Each of the five visits crossed both ways and confirmed all four revisions. The region applied every recorded input. For split ticks at one second the four table rows had 0/0/30, 0/0/29, 0/0/27 and 22/6/2 complete/partial/unseen. The retained first attempt had 10/12/7. This difference in delivery limits what these pairs can say about crossing and agreement times.

Resuming with up to 24 inputs eliminated the empty interval through agreement in both trials. The simultaneous p95 rose in both pairs and missed 10 cm. Keep the usual full drain. The two thresholds only differ after saturation, so the pre-cut differences also show how much these local trials can vary.

### Comparing the same time and the same command

For each candidate browser head at a 60 Hz sample, also look up the regional foot after its exact sequence number was applied. A pose callback can replay many inputs. Its head is the last input replayed. Pair each time-based distance with the corresponding command-based distance before taking bounds across tied callbacks. The second comparison uses future information and cannot drive the live client.

| First threshold | Threshold | Before cut over 10 cm / samples | Recovery over 10 cm only at the same time | Recovery over 10 cm in both comparisons | Recovery samples |
|---|---:|---:|---:|---:|---:|
| 24 | 24 | 49 / 90 | 26 | 22 | 178 |
| 24 | 0 | 74 / 125 | 21 | 19 | 180 |
| 0 | 0 | 58–59 / 169 | 32–35 | 16 | 228 |
| 0 | 24 | 38 / 89 | 36 | 16–18 | 65 |

All pre-cut samples above 10 cm were ahead along the return direction and within 10 cm when aligned by input. The first reverse control gave 64 such samples out of 128, then 29 time-only and 38 joint exceedances in 93 recovery samples. In recovery the counts of time-only exceedances matched the counts ahead. The counts above 10 cm by both measures matched the counts behind.

At the return key press the four table rows had 11, 24, 19 and 12 earlier neutral commands still awaiting application, including 7, 14, 15 and 8 already in the regional FIFO. The first forward command then spent 77, 236, 190 and 53 ms respectively in that FIFO. The retained control had 23 outstanding, 16 queued and a 136 ms wait. The [confirmed standstill option](route/prediction.md#numbering-input-at-a-confirmed-standstill) can test how much these queued inputs contribute to the pre-cut lead.

### Confirmed standstill before the return press

Hold the full-drain rule, repeat deferral, short buffer and single read fixed. The treatment sets `confirmed-idle=1` on the walking page. The control continuously numbers neutral inputs. Both record the predictor setting on each step and pose. The reducer rejects a change of setting during capture or a pair with a different threshold.

```sh
pair=$d/door-recovery-stages/idle-run
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$pair" --idle-pair confirmed
python3 "$world/summarize-door-admission.py" --idle-pair "$pair" "$server" "$manifest" "$pair/replay.json"
```

Use a new directory and `--idle-pair continuous` to reverse the order. The `return_start` receipt counts numbered steps and send calls in the last 500 ms before the return key press. A send call with no pending step gives evidence that the timer ran even when there was no packet. A change of heading can wake the predictor before forward motion. Count the contiguous run of neutral inputs before the first forward command. Include only inputs completed before key-down in the backlog. Compare their regional admission and application times with both bounds of the key press. Measure the first forward command from key-down to sampling, from key-down to regional application and from FIFO admission to application.

### Standstill pairs in opposite orders

Both launches used identical probes, served assets, manifest and server. All four visits passed on their first attempt and applied every recorded input. The first pair overlapped workspace tests. Replay the two directories `idle-first` and `idle-reverse` with the same current reducer. Each table row refers to its local `replay.json`.

| First mode | Mode | Neutral steps in last 500 ms | Unapplied at key-down | Queued at key-down | Key to first application (ms) | First FIFO wait (ms) | Before cut p95 (cm) | Recovery p95 (cm) |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Confirmed | Confirmed | 12 | 2 | 2 | 116–118 | 2.3 | 16.3 | 28.0 |
| Confirmed | Continuous | 26 | 6 | 6 | 118–123 | 1.7 | 28.0 | 28.0 |
| Continuous | Continuous | 22 | 7 | 2–6 | 109–112 | 7.5 | 18.7–21.0 | 28.0 |
| Continuous | Confirmed | 16 | 3 | 3 | 84–87 | 2.5 | 16.3 | 28.0 |

The final half-second included no moving steps. All send calls had pending inputs. The page turns to face the return passage before pressing forward. In the confirmed visits, count the contiguous neutral steps at the first forward command's heading by scanning backwards from that command. Their first timestamps precede the key by 221 ms and 208 ms, with 12 and 13 such steps respectively. This exercise includes a recent heading change. The earlier standstill trial held a fixed heading for longer.

Agreement took 2.971, 0.992, 1.361 and 1.227 s in table order. Complete/partial/unseen counts for split ticks at one second were 0/0/30, 18/10/1, 15/11/3 and 14/11/4. The first pair in particular saw large differences in state delivery. Continuous input already had a 1.7 ms FIFO wait in its first visit. The smaller number of pending inputs alone cannot explain every difference in position.

Across both restart pairs, the retained retry evidence and both standstill pairs the regional logs accounted for all 6,856 recorded commands. All nine visits had zero pre-cut samples above 10 cm in both the time and command comparisons. After restoration each visit still had at least 16 such samples. Keep the 10 cm time-based goal. Next, hold the turn-to-key interval fixed across modes and compare immediate movement with a settled heading. Record the start of the final heading, the key event, timer activity, FIFO residence and both position comparisons.

### Timed turn and first movement batch

The usual camera controller waits 240 ms after each pointer drag, checks the rendered camera and crosses the browser debugging connection again before pressing forward. The timed variant aims 0.2 rad short on the return trip. After the usual focus and marker operations, it drags the captured pointer 50 pixels horizontally on the canvas. The page uses 0.004 rad per pixel. The controller schedules the forward key from the start of this drag. Neither the drag nor the release acknowledgement sets the key deadline.

Use the same server, manifest and built root as for the standstill pairs. Choose a new parent directory for a fresh matrix.

```sh
runs=$d/door-recovery-stages
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/turn-now" --idle-pair confirmed --turn-ms 0
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/turn-settled" --idle-pair continuous --turn-ms 1000
python3 "$world/summarize-door-admission.py" --turn-matrix "$runs" "$server" "$manifest" "$runs/turn-matrix.json"
```

The [reducer](../summarize-door-admission.py) checks for one trusted 50-pixel drag, a trusted press on the walk canvas and a change of −0.2 rad between the previous numbered heading and the first forward command. Any intervening commands must be neutral at the new heading. The CDP issue interval must match the target within one 60 Hz interval. Report the browser event timestamps and the actual handler interval separately. The two pairs must use opposite orders, the same served assets and the same server, manifest and network profile. These are matched dispatch targets. Browser scheduling can still change the time available for neutral inputs.

Find the first send call whose predicted head reaches the first forward sequence. The preceding head must be the immediate predecessor. The new head counts all inputs sampled during this timer callback even if the outgoing packet contains an older prefix. Check that the corresponding steps were consecutive, used the same heading and fit between the key press and the send call. Measure the horizontal displacement between the first step's starting foot and the final step's ending foot.

The timer reads the keyboard before entering the first step. Subtract the time from the key listener to that step entry from the simulated duration of the batch. Allow another 0.2 ms for timestamp quantization and clamp at zero. The remainder is a lower bound on time that the page carried into the movement from before the key press. It can include a fraction of a step left by a previous timer call. A zero lower bound cannot establish that the actual carry was zero.

### Timed departures with continuous and confirmed idle

All four visits passed on the first attempt. The region applied all 2,177 recorded commands. The local receipt is `bench/out/agent-roadmap/door-recovery-stages/turn-matrix.json`. Read each pair in launch order. The interval column uses the browser handlers. The two issue intervals within a pair differed by less than 0.14 ms. Browser event timestamp intervals differed by at most 0.2 ms.

| Target (ms) | Idle | Handler interval (ms) | Neutral steps after turn | First batch (steps) | Prior time lower bound (ms) | First displacement (cm) | Neutral unapplied at key | First FIFO wait (ms) | Key to application (ms) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 | Confirmed | 0.9 | 0 | 6 | 60.5 | 13.9 | 1–2 | 3.5 | 98–101 |
| 0 | Continuous | 1.3 | 0 | 5 | 55.7 | 11.6 | 15–16 | 171.3 | 263–266 |
| 1000 | Continuous | 1001.1 | 63 | 3 | 21.3 | 7.0 | 9 | 71.2 | 151–154 |
| 1000 | Confirmed | 1005.8 | 9 | 5 | 38.8 | 11.6 | 0 | 2.6 | 103–105 |

| Target (ms) | Idle | Before cut p95 (cm) | Recovery p95 (cm) | Crossing (s) | Agreement (s) | Complete / partial / unseen at 1 s |
|---:|---|---:|---:|---:|---:|---:|
| 0 | Confirmed | 18.7–21.0 | 23.3–25.7 | 2.236 | 3.007 | 0 / 0 / 30 |
| 0 | Continuous | 44.3 | 28.0 | 1.859 | 2.711 | 0 / 0 / 30 |
| 1000 | Continuous | 23.3 | 23.3 | 0.368 | 0.879 | 25 / 4 / 1 |
| 1000 | Confirmed | 18.6 | 23.3–25.7 | 2.206 | 2.910 | 0 / 0 / 30 |

Crossing, agreement and the split-state deadline are relative to restoration. With confirmed idle and the longer interval the FIFO was empty at the press. The very first callback still moved more than 10 cm. All four visits also had at least 16 pre-cut samples above 10 cm after the first 15 samples. Each of these errors fell within 10 cm when aligned by command. The first movement alone cannot account for the entire interval.

### Comparing positions at the admitted tail

Use the regional FIFO trace to find the last command admitted by each pre-cut sample time, including equal timestamps. For each eligible browser head take the earlier sequence of this tail and the head. Compare the predicted foot with the regional foot after that sequence eventually ran. This preserves the effect of commands still outside the FIFO. It uses future physical positions and cannot substitute for the live metric. It does not simulate changing the regional step rate.

Among samples over 10 cm at the same time, count those within tolerance at this intermediate sequence in `before_cut.over_10_cm_cleared_by_fifo`. Count those still over in `over_10_cm_remaining_after_fifo`. A lower bound requires every eligible head to qualify. Upper bounds can overlap across categories. In table order the counts within tolerance were 19–20, 47–49, 33–34 and 17–19. The counts still over were 8–9, 16–18, 5 and 9–11. The admitted queue accounts for part of the observed lead in all four visits. Aligning with the complete predicted head was necessary to bring every sample within tolerance.

### Capping time carried into a new movement

Use `walk-clock=bounded` to cap prior time at one interval on the page. The default uses the ordinary clock. Both clock arms use confirmed idle, deferred repeats, the full drain rule, one outstanding read and an 8 KiB server buffer. Use the same timed gesture for both conditions.

```sh
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/clock-now" --clock-pair bounded --turn-ms 0
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/clock-settled" --clock-pair ordinary --turn-ms 1000
python3 "$world/summarize-door-admission.py" --clock-matrix "$runs" "$server" "$manifest" "$runs/clock-matrix.json"
```

The [clock calculation](../../../knowledge/algorithms/bounded-walk-start.md) moves the previous timer sample forward only when a neutral movement vector becomes nonzero. The replay rejects a lower bound above one interval on the bounded arm. A stall between key-down and the next callback can still produce several steps. Compare the first displacement, the timing of regional application and both p95 intervals before drawing a conclusion.

### Clock pairs in opposite orders

All four visits passed on the first attempt. The region applied all 1,667 recorded commands. The local receipt is `bench/out/agent-roadmap/door-recovery-stages/clock-matrix.json`. Both matrices were replayed with the same reducer. Compare arms within each matrix. The clock trials include a new page build with the optional clock and a probe that records the selected mode. This is a local Chromium software-rendering run, with one visit per combination.

| Target (ms) | Clock | Handler interval (ms) | Neutral steps after turn | Key to step entry (ms) | Prior time lower bound (ms) | Steps | Displacement (cm) | First FIFO wait (ms) | Key to application (ms) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 | Bounded | 1.6 | 0 | 64.3 | 2.2 | 4 | 9.3 | 1.4 | 118–121 |
| 0 | Ordinary | 0.8 | 0 | 39.6 | 26.9 | 4 | 9.3 | 1.5 | 125–127 |
| 1000 | Ordinary | 1000.4 | 9 | 44.0 | 5.8 | 3 | 7.0 | 1.9 | 94–96 |
| 1000 | Bounded | 1003.1 | 22 | 67.3 | 15.8 | 5 | 11.7 | 2.7 | 140–143 |

| Target (ms) | Clock | Before cut p95 (cm) | Recovery p95 (cm) | Crossing (s) | Agreement (s) | Complete / partial / unseen at 1 s |
|---:|---|---:|---:|---:|---:|---:|
| 0 | Bounded | 16.3 | 44.3–49.0 | 0.380 | 1.108 | 26 / 3 / 1 |
| 0 | Ordinary | 18.7 | 35.0 | 2.187 | 2.891 | 0 / 0 / 30 |
| 1000 | Ordinary | 11.7 | 28.0 | 0.325 | 1.095 | 11 / 16 / 2 |
| 1000 | Bounded | 18.6 | 28.0 | 1.876 | 2.766 | 0 / 0 / 29 |

No neutral command was outstanding at any press. In the immediate pair both callbacks integrated four steps. In the settled pair the bounded visit waited long enough after the press to integrate five steps including the allowed prior interval. The pre-cut p95 change reversed sign. In both pairs the first visit received more complete split states and reached agreement sooner. The clock effect on recovery cannot be isolated from this variation.

In table order, 23–24, 21, 10–12 and 32–33 pre-cut errors fell within tolerance at the admitted tail. Another 5–6, 10, 2 and 15 remained above 10 cm there. All were within tolerance at the complete predicted head. During recovery at least 13 samples per visit exceeded 10 cm even at the complete head.

Keep the ordinary clock and full drain as defaults. Next measure the interval between consecutive movement callbacks, the number of steps per callback and the progression of the admitted and applied sequences during sustained motion. Compare the share of samples over 10 cm immediately after a multi-step callback with the share later in the same interval. Keep the 60 Hz denominator and the clock bounds. A smaller initial displacement alone would leave both later lead and recovery errors untested.

### Sustained movement and regional queue reports

Replay the eight timed visits using `--turn-matrix` and `--clock-matrix` above. The updated receipts are `turn-cadence.json` and `clock-cadence.json` in the same local directory. Group consecutive forward inputs by the predicted head at successive send calls. Skip calls with no new inputs. Record the time from the final step of one batch to the final step of the next. Include the last batch if its first step could have completed before filter installation. Each visit has one departure batch. The remaining 398 batches contained one, two, three, four or five steps on 254, 107, 28, 8 and 1 occasions respectively. The median interval was 21.7 ms and the range was 2.8–85.6 ms.

Keep the original 60 Hz samples and candidate heads. In `before_cut.cadence.groups` classify a head as waiting for the first step, part of the departure, partway through a subsequent batch, or at the end of a subsequent batch. For completed batches split the time at one 60 Hz interval after the last step. Replaying a pose leaves this timestamp unchanged. Bound each candidate's age using the clock bracket, its own completion and the next distinct completion time. Count the sample as certain only if all candidates and ages qualify. Possible counts for neighbouring groups can overlap. Sum the `all` group across visits to recover the denominator.

| Phase | Samples | Over 10 cm | Over 10 cm with at least five older movement inputs unapplied |
|---|---:|---:|---:|
| Waiting | 24–25 | 0 | 0 |
| Departure | 10–11 | 5 | 0 |
| Partial later batch | 4–35 | 2–18 | 2–15 |
| Single step, first interval | 212–243 | 102–122 | 94–111 |
| Single step, later | 109–149 | 53–71 | 46–61 |
| Multiple steps, first interval | 117–150 | 55–76 | 47–58 |
| Multiple steps, later | 69–91 | 23–33 | 13–18 |
| All | 619 | 277–282 | 228–234 |

For multiple steps, dividing opposite count bounds gives conservative error shares of 36.7–65.0% immediately and 25.3–47.8% later. These overlap. The later samples also favour longer intervals. The last column excludes neutral commands and the entire current batch. Five straight steps at 1.4 m/s cover 11.7 cm on level ground. Among the 619 samples, 254–259 exceeded 10 cm with older movement already queued and 231–239 exceeded it with older movement still outside the queue. These sets can overlap.

Use the latest accepted pose by callback ordinal before a batch. Ignore an admission cursor outside the applied-to-predicted range at pose receipt. For the 398 subsequent batches, count those with at least two steps and an applied sequence newer than at the previous batch. In 60 of these the reported depth was at least four. At the first step of those 60 the real queue was never empty and contained at least three commands in 54 cases. Bound occupancy by counting regional admissions and applications at opposite ends of the clock bracket. This retrospective selection motivates testing four as a threshold. It cannot predict occupancy under a changed clock.

### Testing a queue report on the walking clock

The optional [page pacer](../../../knowledge/algorithms/walk-queue-pacing.md) requires two successive moving timer samples, a newly advanced applied sequence, at least four reported queued commands and two or more steps due. It discards one elapsed interval before assigning sequence numbers. No reduction occurs during drain. A fresh report here means that the sequence advanced since the last send call. An old packet can still carry such a report.

Use the clock pair conditions above with a new pair of output directories. Both arms use confirmed idle and the ordinary start rule. The paced page uses `walk-clock=paced`.

```sh
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/pace-now" --pace-pair paced --turn-ms 0
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/pace-settled" --pace-pair ordinary --turn-ms 1000
python3 "$world/summarize-door-admission.py" --pace-matrix "$runs" "$server" "$manifest" "$runs/pace-matrix.json"
```

For every pre-cut movement batch verify the reported queue depth using the last accepted pose in browser callback order. Compare the applied sequence with the preceding send call. Check the decision against the observed count of due intervals and the actual number of newly numbered steps. A report that could only have become valid after additional commands were generated is unusable.

The first contact is the first regional step after the return press within 12 mm of the closed face. Project travel from the regional foot just before the first forward input onto the return direction. Divide by the interval from key-down to contact at both clock offsets. This effective speed includes starting latency and excludes the scripted wait against the door. The return distance varies because the outbound press ends on a browser observation. Report distance, elapsed time and speed together.

### Queue pacing in opposite orders

All four visits passed on their first attempt. The region applied all 1,651 numbered inputs. Replay both pairs with the current reducer for `bench/out/agent-roadmap/door-recovery-stages/pace-matrix.json`. Read the rows in launch order. The `travel.half_meter` measurement ends at the first regional step whose projected travel reaches 50 cm. All four visits reached this mark on step 22.

| Target (ms) | Clock | Handler interval (ms) | Removed through 50 cm / contact | Key to first application (ms) | First application to 50 cm (ms) | Key to 50 cm (ms) | Travel to contact (cm) | Key to contact (ms) | Effective speed (m/s) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 0 | Paced | 2.2 | 2 / 2 | 111–113 | 337.7 | 448–450 | 67.7 | 581–583 | 1.16 |
| 0 | Ordinary | 1.0 | 0 / 0 | 135–137 | 336.0 | 470–473 | 77.0 | 675–678 | 1.14 |
| 1000 | Ordinary | 1006.9 | 0 / 0 | 89–91 | 341.2 | 430–432 | 91.0 | 729–731 | 1.24–1.25 |
| 1000 | Paced | 1009.6 | 2 / 6 | 174–177 | 336.0 | 510–513 | 67.7 | 643–646 | 1.05 |

| Target (ms) | Clock | Before cut p95 (cm) | Recovery p95 (cm) | Crossing (s) | Agreement (s) | Complete / partial / unseen at 1 s |
|---:|---|---:|---:|---:|---:|---:|
| 0 | Paced | 18.6 | 28.0 | 2.211 | 3.139 | 0 / 0 / 29 |
| 0 | Ordinary | 23.3 | 28.0 | 2.144 | 3.098 | 0 / 0 / 30 |
| 1000 | Ordinary | 16.3 | 28.0 | 2.189 | 2.991 | 0 / 0 / 30 |
| 1000 | Paced | 23.3–25.6 | 32.7 | 2.142 | 2.807 | 0 / 0 / 30 |

All eight reductions occurred with at least two commands in the regional queue. The first reduction came after 14 forward commands in the immediate visit and 17 in the settled visit. Both paced visits removed two intervals before 50 cm. From the first regional movement the four visits reached that mark within a 5.2 ms range. Most of the difference from key-down was already present before the first reduction. The pace option also ran on the outbound walk. The approach, initial position and scheduler differed across visits. A single visit per combination cannot isolate a speed penalty or prove a gain.

Keep pacing experimental. In table order the first forward sample completed 32.7, 60.0, 31.5 and 74.6 ms after key-down. Its FIFO wait was only 1.5, 1.9, 3.0 and 2.3 ms. Next separate key handling, first sample, native write, gateway arrival and admission for the first 22 inputs. Compare those delays with the same-time error over the common distance. Preserve the full pre-cut and recovery intervals and the split-state counts.

### From the key to the first half metre

Replay the twelve timed visits with the three matrix commands above. Local receipts are `turn-stages.json`, `clock-stages.json` and `pace-stages.json` in the same directory. The first 50 cm took 22 forward commands in every visit. Under `travel.half_meter.stages`, join each completed browser step to the first native datagram write whose decoded sequence range covers it. Join the write promise by realm, connection and write ID. Promise settlement can occur after gateway processing. It measures browser scheduling as well as transport pressure and does not establish delivery.

The [gateway](../../../crates/osage-server/src/gateway.rs) logs the last sequence after dequeuing a client intent. Several writes can have this endpoint. Retain every range offered by the earliest possible browser time at that observation. Its union gives possible receipt and its intersection gives certain receipt. Clip the latest receipt time at regional admission and bound offer-to-gateway time over both browser clock offsets. The elapsed time includes any retries and gateway scheduling. Do not assign receipt to a particular write. Measure FIFO residence from admission to the regional application trace.

Evaluate the held feet on the original 60 Hz grid from the latest possible key-down up to the physical step reaching 50 cm, excluding that step. Keep the whole pre-cut and recovery metrics alongside this shorter interval. All delays below refer to the first forward command, in milliseconds. The final column is the same-time p95 over the common distance.

| Pair and target (ms) | Mode | Key to sample | Sample to offer | Offer to gateway | Gateway to FIFO | FIFO | 50 cm p95 (cm) |
|---|---|---:|---:|---:|---:|---:|---:|
| Idle 0 | Confirmed | 40.1 | 14.2 | 34.3–36.9 | 6.2 | 3.5 | 21.0 |
| Idle 0 | Continuous | 28.1 | 4.7 | 31.2–33.9 | 28.1 | 171.3 | 44.3 |
| Idle 1000 | Continuous | 29.2 | 1.9 | 46.8–49.9 | 2.0 | 71.2 | 23.3 |
| Idle 1000 | Confirmed | 45.0 | 3.6 | 43.8–45.9 | 8.2 | 2.6 | 18.6 |
| Clock 0 | Bounded | 65.0 | 5.0 | 37.6–41.1 | 8.7 | 1.4 | 16.3–18.6 |
| Clock 0 | Ordinary | 40.2 | 4.2 | 45.4–47.6 | 33.9 | 1.5 | 18.7 |
| Clock 1000 | Ordinary | 44.8 | 1.3 | 31.9–33.7 | 13.8 | 1.9 | 11.7 |
| Clock 1000 | Bounded | 69.5 | 5.8 | 29.9–32.9 | 31.9 | 2.7 | 18.7 |
| Pace 0 | Paced | 32.7 | 1.8 | 45.3–47.3 | 29.4 | 1.5 | 18.6 |
| Pace 0 | Ordinary | 60.0 | 14.9 | 32.6–35.4 | 25.1 | 1.9 | 23.3 |
| Pace 1000 | Ordinary | 31.5 | 1.4 | 48.1–50.3 | 4.6 | 3.0 | 16.3 |
| Pace 1000 | Paced | 74.6 | 21.0 | 49.2–52.2 | 27.0 | 2.3 | 25.6 |

Across 264 commands there were 169 distinct first writes within visits. All their promises fulfilled. Weighting each command equally, median sample-to-offer time was 1.0 ms, offer-to-gateway 39.7–42.2 ms, gateway-to-admission 17.1 ms and FIFO residence 67.8 ms. The latter includes commands waiting behind earlier movement. In the ten confirmed-idle visits the first command itself waited at most 3.6 ms in the FIFO. Over the common distance 286–291 of 349 samples exceeded 10 cm. A quicker first sample can help responsiveness while leaving a substantial position error.

### Checking for a due step in the key handler

Both arms retain at most one interval of prior time and use confirmed idle. The bounded arm samples on the next timer. The wake arm runs the same movement loop at the neutral-to-moving transition. If less than one interval is available the timer gets the remainder. The ordinary page and Worker defaults are unchanged.

```sh
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/wake-now" --wake-pair wake --turn-ms 0
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/wake-settled" --wake-pair bounded --turn-ms 1000
python3 "$world/summarize-door-admission.py" --wake-matrix "$runs" "$server" "$manifest" "$runs/wake-matrix.json"
```

Record the trusted key at document capture and again when it bubbles back after the canvas handler. The interval includes synchronous listener work. A forward step completed strictly before bubbling proves that prediction advanced within dispatch. A timestamp tie is inconclusive. The reducer checks for a single step in a confirmed synchronous departure and applies the same one-interval carry bound to both arms.

### Wake trial replay and retained attempts

The first launcher had a reporting defect. The array of outgoing command timings overwrote the incoming callback array in the returned report. The launcher detected the missing `lane` field after each immediate visit. Its frozen analysis ran each arm twice and reported failure for all four attempts. Keep the original failed reports. The corrected reducer reads the raw traces again, checks pose lanes, packetization and datagram history separately from movement steps and verifies write pressure at refill. A regression test substitutes the movement array for the callbacks and requires rejection.

The replay uses `wake-now/replay.json` for the two final attempts and `wake-now/retained.json` for the two first attempts. To reproduce the first-attempt comparison from the same directory, use the following command after defining the variables above. All four visits used the same frozen clients and server. The first attempts and retries were interleaved by arm.

```sh
python3 - "$world" "$runs/wake-now" "$server" "$manifest" <<'PY'
from pathlib import Path
import json
import runpy
import sys

world, visits, server, manifest = map(Path, sys.argv[1:])
audit = runpy.run_path(str(world / "summarize-door-admission.py"))
arms = [audit["page_publication"](visits / f"wake-{arm}-attempt-1", server, manifest, world, split_at_open=True)
        for arm in ("bounded", "wake")]
pair = audit["compare_transports"](*arms, kind="wake")
(visits / "retained.json").write_text(json.dumps(pair, indent=2, allow_nan=False) + "\n")
PY
python3 "$world/summarize-door-admission.py" --wake-pair "$runs/wake-now" "$server" "$manifest" "$runs/wake-now/replay.json"
```

Count empty regional substeps between the first and twenty-second movement commands. Ignore empty slots before the first movement. On the immediate wake retry three slots were empty before command 2 and one before command 11. The bounded retry had two before command 7. Both first attempts had zero. The first wake attempt spent 46.5 ms between the gateway and FIFO admission compared with 1.6 ms on its retry.

### Wake and bounded starts in opposite orders

The corrected launcher completed both settled visits on their first attempts. The common `wake-matrix.json` replay compares the final immediate attempts and the settled pair in opposite orders. The first two rows below preserve the earlier immediate observations. All 2,492 commands across the six raw captures reached regional application. These local software-rendered visits have different scheduling and delivery histories. The two immediate comparisons share a launch order and are not independent replications in opposite orders.

| Target and attempt | Clock | Dispatch (ms) | First batch steps | Key to sample (ms) | Key to application (ms) | Empty substeps | Key to 50 cm (ms) |
|---|---|---:|---:|---:|---:|---:|---:|
| 0 first | Wake | 2.0 | 1 | 1.0 | 97–100 | 0 | 442–444 |
| 0 first | Bounded | 0.2 | 2 | 21.0 | 92–94 | 0 | 428–431 |
| 0 retry | Wake | 1.4 | 1 | 0.7 | 43–47 | 4 | 449–453 |
| 0 retry | Bounded | 0.1 | 3 | 44.7 | 93–94 | 2 | 464–466 |
| 1000 first | Bounded | 0.2 | 3 | 44.9 | 120–123 | 0 | 459–462 |
| 1000 first | Wake | 2.2 | 1 | 1.1 | 44–46 | 3 | 444–447 |

| Target and attempt | Clock | 50 cm p95 (cm) | Before cut p95 (cm) | Recovery p95 (cm) | Crossing (s) | Agreement (s) | Complete / partial / unseen at 1 s |
|---|---|---:|---:|---:|---:|---:|---:|
| 0 first | Wake | 11.7 | 11.6–11.7 | 28.0–30.3 | 2.391 | 3.134 | 0 / 0 / 30 |
| 0 first | Bounded | 11.7–14.0 | 11.7 | 32.7 | 0.529 | 1.293 | 8 / 15 / 7 |
| 0 retry | Wake | 14.0 | 14.0 | 32.7–37.3 | 0.433 | 1.223 | 21 / 9 / 0 |
| 0 retry | Bounded | 16.3 | 16.3 | 23.3 | 2.261 | 3.127 | 0 / 0 / 30 |
| 1000 first | Bounded | 16.3 | 16.3 | 30.3–32.7 | 0.531 | 1.193 | 21 / 5 / 3 |
| 1000 first | Wake | 11.7 | 11.7 | 32.7 | 2.032 | 2.872 | 0 / 0 / 30 |

All three wake visits completed one step during the key dispatch. The first native offer began 1.0–1.5 ms after key-down. The second sample completed at 37.7, 41.9 and 40.9 ms and the second regional application occurred at 101–104, 107–111 and 108–111 ms respectively. The two fastest first applications both left three empty substeps before the second. On the first immediate attempt the first application was later than the bounded control even though its browser sample was earlier. A faster key handler alone cannot ensure earlier regional service. The 10 cm target remains open and recovery did not improve consistently.

Keep wake optional. Next test scheduling the following sample at the first elapsed 60 Hz deadline after a synchronous start. Record actual wake-up times and suppress duplicate work if the regular timer already consumed that interval. Check the first two offers, empty substeps, input count and physical travel together with both error intervals.

### Second-step deadline comparison

Both arms use confirmed idle, full drain and a synchronous [wake start](#checking-for-a-due-step-in-the-key-handler) when a full step is due. The deadline arm adds one timeout for the next interval. The callback uses the same elapsed time accumulator as the periodic timer. An early timeout waits out the remaining fraction. If the periodic timer consumes the interval first, cancel the timeout. The default clock is unchanged.

```sh
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/deadline-now" --deadline-pair deadline --turn-ms 0
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/deadline-settled" --deadline-pair wake --turn-ms 1000
python3 "$world/summarize-door-admission.py" --deadline-matrix "$runs" "$server" "$manifest" "$runs/deadline-matrix.json"
```

Record the source and entry timestamp of the timer that produced each send. The first step in a batch must start at or after that timestamp. Check that the deadline was armed only on a synchronous start in the treatment arm. The second sample can come from the regular timer in either arm. A synchronous first step leaves no accumulated time. The second batch therefore needs at least one elapsed interval per step, allowing 0.2 ms for timestamp quantization. Compare the times from key-down to both native write offers, the empty regional slots before step 2 and through step 22, the time to 50 cm and both position error intervals.

### Which timer ran first?

The four local Chromium visits passed on their first attempts. All 1,646 recorded commands reached the region. The receipt is `bench/out/agent-roadmap/door-recovery-stages/deadline-matrix.json`. Replaying the previous wake matrix with the same reducer preserved every field apart from the analysis hashes.

The periodic timer produced step 2 on all eight starts, including all four with the extra timeout armed. In launch order the outbound interval from the synchronous sample to the second timer was 62.6, 39.4, 68.9 and 53.9 ms. These are separate street-side observations. The tables cover the timed courtyard return. All four returns consumed one step in the key handler and reached 50 cm on step 22.

| Target (ms) | Option | Turn to key (ms) | Time between timers (ms) | Key to step 2 completion (ms) | Key to offers 1 / 2 (ms) | Key to application 2 (ms) | Empty slots before 2 / through 22 | Key to 50 cm (ms) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 0 | Deadline | 2.7 | 25.0 | 25.8 | 1.6 / 26.2 | 120–122 | 1 / 1 | 461–464 |
| 0 | Wake | 2.8 | 47.8 | 48.6 | 6.4 / 49.4 | 115–119 | 1 / 4 | 495–499 |
| 1000 | Wake | 1031.8 | 97.9 | 98.7 | 1.8 / 100.5 | 155–158 | 5 / 6 | 493–496 |
| 1000 | Deadline | 1006.3 | 38.1 | 38.8 | 1.8 / 39.4 | 87–90 | 1 / 3 | 460–463 |

| Target (ms) | Option | 50 cm p95 (cm) | Before cut p95 (cm) | Recovery p95 (cm) | Crossing (s) | Agreement (s) | Complete / partial / unseen at 1 s |
|---:|---|---:|---:|---:|---:|---:|---:|
| 0 | Deadline | 14.0 | 14.0 | 44.3 | 0.550 | 1.249 | 22 / 5 / 3 |
| 0 | Wake | 21.0–23.3 | 21.0 | 32.7 | 2.335 | 3.098 | 0 / 0 / 30 |
| 1000 | Wake | 21.0 | 21.0 | 28.0 | 0.458 | 1.307 | 19 / 8 / 2 |
| 1000 | Deadline | 14.0 | 14.0 | 37.3 | 0.367 | 1.212 | 15 / 12 / 3 |

The two deadline visits reached 50 cm earlier but had larger recovery errors. The extra callback never supplied a movement step. The immediate deadline visit offered command 2 about 23 ms earlier than its control, then waited 43.8 ms from gateway to FIFO compared with 23.8 ms in the control. Its second application came later. The settled pair also differed by 25.5 ms in actual turn-to-key time. Keep the ordinary clock. These visits exercise cancellation. The timer fixture and synthetic replay cover the case where the timeout wins.

Next measure what occupies the page between the synchronous step and the next interval. Record entry and exit times of actual frame callbacks and compare them with the first due time. Count opportunities at frame boundaries while the second step is due and still unsampled. Keep the 60 Hz grid, both native offers, regional service slots, physical travel and recovery checks.

### Frame boundaries and the second walking step

Use the same timed visits with `walk-clock=wake` as control and `walk-clock=frame` as the experiment. After the keyboard handler consumes a full interval, the frame arm remembers when the next one will be due. At frame entry before computing the displayed pose, and again after drawing and scheduling the next frame, it checks whether that time has arrived. If so, it calls the same elapsed-time loop as the periodic timer. The first call consuming a step clears the pending check. A stop, actor change, suspension or abort also clears it. An exit sample can advance the network offer while leaving the pose already drawn unchanged.

```sh
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/frame-now" --frame-pair frame --turn-ms 0
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/frame-settled" --frame-pair wake --turn-ms 1000
python3 "$world/summarize-door-admission.py" --frame-matrix "$runs" "$server" "$manifest" "$runs/frame-matrix.json"
```

The [injected observer](route/door-network-observer.mjs) records five timestamps per active page frame on both arms. These mark entry, the start and end of `draw()`, the exit check and the end of the callback body. Use the same monotonic clock as prediction. The callback timestamp supplied by the browser refers to the animation timeline and cannot locate the actual start of JavaScript execution. Durations measure elapsed time inside the page callback, including any synchronous waits. They do not measure GPU execution or scanout.

Check both `outbound_deadline.frames` and `deadline.frames` in the receipt. Require ordered, non-overlapping frames covering each synchronous start and its second timer sample. Sum callback and draw time clipped to that interval. Repeat for the overdue portion starting one 60 Hz interval after the synchronous sample. A frame sample must correspond to an observed entry or exit check. List earlier boundaries only when they are at least 0.2 ms past the due time and more than 0.2 ms before the second timer. A start without a full interval of credit has no synchronous first step and no pending check.

For the first 50 cm, inspect each movement batch after the one containing step 2. Require consecutive send calls. In `travel.half_meter.frame_slots` record at most one earlier boundary per batch, taking the earliest eligible one. Require a whole interval since the preceding timer sample, plus the same 0.2 ms guard at both ends. This is conservative because a carried fraction can make a step due sooner. These observations identify opportunities in the original schedule. They do not predict the schedule after moving work into a frame.

### Frame coverage on two departures per visit

All four visits passed on the first attempt. The region applied all 1,671 inputs. The shared replay is `bench/out/agent-roadmap/door-recovery-stages/frame-matrix.json`. The previous deadline matrix reproduced the same results after excluding the updated analysis hashes and the new send call index.

For a synchronous start measure the wait from the key handler's timer sample to the timer producing step 2. Otherwise measure from the end of key dispatch to the first regular timer that produced movement. In this second case the unobserved fraction means that a full interval after dispatch is the latest possible due time. The reported overdue duration is a lower bound. Keep both cases separate. All times in the first table are milliseconds. An earlier entry or exit is reported as the time it preceded the timer. The entry and exit can belong to the same frame.

| Turn target | Mode | Leg | Step | Wait | Overdue | Overdue in frame | Overdue in draw | Earlier entry / exit |
|---:|---|---|---:|---:|---:|---:|---:|---|
| 0 | Frame | Street | 1 | 52.8 | 36.1 | 0 | 0 | None |
| 0 | Frame | Return | 2 | 17.8 | 1.1 | 0.1 | 0 | None |
| 0 | Wake | Street | 1 | 68.2 | 51.5 | 20.1 | 20.1 | 23.7 / 3.6 |
| 0 | Wake | Return | 2 | 32.0 | 15.3 | 10.0 | 10.0 | 13.2 / 3.2 |
| 1000 | Wake | Street | 2 | 52.8 | 36.1 | 0 | 0 | None |
| 1000 | Wake | Return | 2 | 36.8 | 20.1 | 13.6 | 13.5 | 15.9 / 2.3 |
| 1000 | Frame | Street | 1 | 51.0 | 34.3 | 0 | 0 | None |
| 1000 | Frame | Return | 1 | 36.8 | 20.1 | 9.8 | 9.7 | 13.1 / 3.3 |

The frame check advanced the second step at entry on the immediate return. The other three frame starts lacked a full step in the key handler, leaving the check inactive. In the settled return the first two commands shared a single native offer. The table below measures elapsed time from the return key press. Every visit reached 50 cm at command 22.

| Target (ms) | Mode | Native offers 1 / 2 (ms) | Application 2 (ms) | Empty slots before 2 / through 22 | Time to 50 cm (ms) | Earlier boundaries / later batches |
|---:|---|---:|---:|---:|---:|---:|
| 0 | Frame | 5.6 / 19.3 | 118–120 | 1 / 1 | 454–456 | 5 / 20 |
| 0 | Wake | 1.2 / 34.7 | 103–105 | 1 / 2 | 442–444 | 6 / 15 |
| 1000 | Wake | 1.6 / 38.3 | 87–89 | 1 / 2 | 426–427 | 7 / 16 |
| 1000 | Frame | 39.9 / 39.9 | 100–103 | 0 / 0 | 433–436 | 6 / 17 |

| Target (ms) | Mode | 50 cm p95 (cm) | Before cut p95 (cm) | Recovery p95 (cm) | Crossing (s) | Agreement (s) | Complete / partial / unseen at 1 s |
|---:|---|---:|---:|---:|---:|---:|---:|
| 0 | Frame | 14.0 | 14.0 | 32.7 | 2.349 | 3.161 | 0 / 0 / 30 |
| 0 | Wake | 14.0 | 14.0 | 39.7 | 0.455 | 1.219 | 24 / 5 / 1 |
| 1000 | Wake | 11.6 | 11.6 | 39.6 | 0.335 | 0.987 | 29 / 1 / 0 |
| 1000 | Frame | 11.7 | 11.7 | 51.3 | 0.331 | 0.978 | 27 / 2 / 1 |

On the immediate return the second native offer preceded the control by 15.4 ms. Its offer-to-gateway interval was 68.8–70.9 ms compared with 37.2–39.3 ms for the control. The earlier offer did not deliver earlier regional application. These software-rendered visits also differed in state delivery after the outage. Keep the ordinary clock. Of 68 later movement batches, 24 had an earlier boundary, nine at entry and fifteen at exit. Only one of the four treatment starts exercised the mechanism. Next test carrying a partial interval into the first frame check. Preserve the fraction, consume elapsed time once and record the actual credit at the key. Retain the full travel and recovery checks.

### Carrying a partial interval into the first frame check

Both arms keep a single periodic timer. A full interval at the key produces a synchronous step and enables a check for step 2 in both arms. With less than a full interval the frame control waits for the timer. The partial arm schedules a check for step 1 at the first frame boundary after the missing fraction elapses. No additional timeout is created. The first call consuming an interval clears the check.

```sh
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/partial-now" --partial-pair partial --turn-ms 0
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/partial-settled" --partial-pair frame --turn-ms 1000
python3 "$world/summarize-door-admission.py" --partial-matrix "$runs" "$server" "$manifest" "$runs/partial-matrix.json"
```

These captures record the previous timer time, fractional remainder, key sample time, retained time and requested frame deadline. Match exactly one sample between document capture and bubbling of each trusted movement key. In milliseconds, the retained time equals the previous remainder plus the elapsed time since the preceding sample, capped at 1000/60. Check the calculation and deadline to 0.002 ms to allow for conversion to Unix time. If the key handler consumed a step, another full interval is required. Otherwise the wait equals one interval minus retained time. The frame option stores no deadline in this latter case.

For every movement batch in the measured interval, verify that its cumulative simulated duration fits in the retained time plus time since the key sample. A long pause can lose time to the ordinary stall clamp. Allow 0.2 ms for timestamp quantization. Measure frame overlap from the recorded key sample and the actual due time, including on partial starts. The earlier frame-only captures retain the conservative bound from key bubbling.

### Partial starts in opposite orders

Four local software-rendered Chromium visits ran in the order below. The ignored report is `bench/out/agent-roadmap/door-recovery-stages/partial-matrix.json`. Each start shows retained milliseconds, first sample source and milliseconds from key capture to sample completion. Full means one 60 Hz interval.

| Turn target (ms) | Clock | Street start | Return start |
| ---: | --- | --- | --- |
| 0 | Partial | Full / key / 1.3 | Full / key / 1.0 |
| 0 | Frame | 4.23 / interval / 26.4 | Full / key / 1.1 |
| 1000 | Frame | 8.97 / interval / 53.0 | Full / key / 0.8 |
| 1000 | Partial | Full / key / 4.5 | 8.43 / frame exit / 18.4 |

On the last return the missing 8.23 ms elapsed during drawing. The exit check ran 9.4 ms overdue. The periodic timer sampled again 8.7 ms later. The region applied the two commands 80.6–83.4 and 81.8–84.6 ms after the key with no intervening idle slot. All returns reached 50 cm on step 22.

| Turn (ms) | Clock | Return key to native offers 1 / 2 (ms) | Idle slots before 2 / through 22 | Key to 50 cm (ms) |
| ---: | --- | --- | --- | --- |
| 0 | Partial | 1.4 / 21.1 | 0 / 3 | 464.7–467.1 |
| 0 | Frame | 2.1 / 35.1 | 3 / 3 | 465.2–467.6 |
| 1000 | Frame | 1.3 / 18.3 | 1 / 3 | 461.9–464.6 |
| 1000 | Partial | 19.8 / 27.3 | 0 / 2 | 453.0–455.8 |

| Turn (ms) | Clock | Same-time p95 at 50 cm / before cut / recovery (cm) | Restoration to crossing / agreement (s) | Complete / partial / unseen at 1 s |
| ---: | --- | --- | --- | --- |
| 0 | Partial | 14.0 / 14.0 / 30.3–32.7 | 0.540 / 1.294 | 12 / 15 / 2 |
| 0 | Frame | 14.0 / 14.0 / 51.3 | 0.411 / 1.094 | 28 / 2 / 0 |
| 1000 | Frame | 14.0 / 14.0 / 23.3 | 2.271 / 3.138 | 0 / 0 / 29 |
| 1000 | Partial | 16.3 / 16.3 / 28.0 | 2.209 / 3.101 | 0 / 0 / 29 |

All 1,587 commands reached application. No pair had fractional credit on the same leg in both arms. Only one treatment start used the new check. The live differences cannot establish a speedup and every pre-cut p95 exceeded 10 cm. Keep the ordinary clock.

The [Rapier fixture](route/check-shared.mjs) replays the immediate frame control's street start with identical rounded callback times and initial credit in both arms. The first offer to the simulated session moved from 25.7 to 21.7 ms. Both produced the same five cumulative command prefixes and final feet within 0.000001 m. This 4.0 ms difference measures local scheduling only. Reprocessing the previous frame matrix reproduced every field except the reducer hash.

### Replaying the same first 22 steps

After the partial matrix passes, run the [paired replay](route/check-walk-starts.mjs) from the repository root.

```sh
node worlds/ville-paris/visit/route/check-walk-starts.mjs "$manifest" \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm "$runs" \
  > "$runs/partial-starts.json"
```

The two predictions start from the same recorded foot on the manifest's contact mesh with the recorded door state and the served collision kernel. Hold the input and camera heading fixed. Ignore acknowledgements and network traffic. Check every batch against the original clock's recorded source, timer time and cumulative command count. Include the whole batch containing step 22. In the settled street capture this includes step 23. Compare the simulated feet after every step and check the first 50 cm crossing against recorded movement.

Times below are milliseconds from the key handler's clock sample. Each cell gives frame / partial. A simulated offer uses the timestamp of the callback that produces it. Commands in a shared batch have the same timestamp. The earlier five-step example used rounded times relative to key capture.

| Turn target (ms) and leg | Offer covering 1 | Offer covering 2 | Offer crossing 50 cm | Offer count | Max distance from recorded foot (mm) |
| --- | --- | --- | --- | --- | ---: |
| 0 street | 25.5 / 21.5 | 34.5 / 34.5 | 374.8 / 374.8 | 20 / 20 | 0.48 |
| 1000 street | 52.2 / 52.2 | 52.2 / 52.2 | 376.4 / 376.4 | 16 / 16 | 0.16 |
| 1000 return | 26.3 / 17.6 | 26.3 / 26.3 | 370.0 / 370.0 | 17 / 18 | 8.87 |

The captures contain timer samples that consumed an interval. A timer that did no work after the return frame could have supplied step 1 in the control. It could run no earlier than frame completion at 21.0 ms. The next observed timer ran at 26.3 ms. Under fixed callback timing this bounds the first advance to 3.4–8.7 ms. Both street starts were captured on the control, so any earlier interval callback was already too early for step 1.

All three runs reached 50 cm at step 22 with identical simulated feet under both policies. No advance survived to step 2. Keep the ordinary clock. The replay measures local scheduling only. In particular it excludes server corrections and changes in callback duration when work moves between callbacks.

In the same four live returns, 57–59 of 112 first-half-metre samples exceeded 10 cm. Comparing each browser head to the eventual regional foot at the admitted tail, capped at that head, brought 40–42 samples within 10 cm. This diagnostic assumes immediate service of all queued inputs. Next bound the effect of just one or two queued steps at each sample and retain the distance to the actual regional foot as the acceptance measure.

### How far can one or two admitted steps close the gap?

The admission reducer now reports `extra_service` under `travel.half_meter.same_time` and `before_cut`. For each possible browser head at a 60 Hz sample, start at the actual applied sequence. Look ahead by up to one or two commands, stopping at the earlier of the admitted tail and that head. Never rewind the region. Use the resulting recorded foot to compute horizontal distance. Bound threshold counts and p95 over the same ties as the original measurement. Each sample starts afresh. No additional application persists into the next sample.

On the [same visits](#partial-starts-in-opposite-orders), counts above 10 cm out of 28 samples per return were as follows. The last column gives the diagnostic p95 with up to two extra commands.

| Turn target (ms) | Clock | Actual | One | Two | Two-step p95 (cm) |
| ---: | --- | ---: | ---: | ---: | ---: |
| 0 | Partial | 10–11 | 10 | 6 | 11.7 |
| 0 | Frame | 22 | 16–17 | 5–6 | 11.6–11.7 |
| 1000 | Frame | 12 | 9 | 5 | 11.7 |
| 1000 | Partial | 13–14 | 6–9 | 3–4 | 11.7 |

The counts fall from 57–59 to 41–45 and 19–21 out of 112. Even with two additional steps each visit exceeds the 10 cm p95 goal. The same holds over the longer pre-cut intervals with 23–26 exceedances out of 282. The local replay in `partial-service.json` reproduced every prior field except the reducer hash. These estimates leave the real service rate and the acceptance measurements unchanged.

### Locating the remaining commands

For each candidate browser position still over 10 cm away after the two-step estimate, scan the subsequent recorded regional feet through that browser head. Stop at the first one within 10 cm. Use the same sample timestamp to locate its command. The first possible covering gateway dequeue and the first certain one bound receipt. FIFO admission also bounds receipt from above. Count a category as certain only when all candidates at that instant agree. The receipt of a later command does not prove that the entire intervening prefix was available.

| Turn target (ms) | Clock | Already admitted | At gateway awaiting admission | Before gateway dequeue |
| ---: | --- | ---: | ---: | ---: |
| 0 | Partial | 1 | 4 | 1 |
| 0 | Frame | 0 | 5 | 0–1 |
| 1000 | Frame | 0 | 4 | 1 |
| 1000 | Partial | 2 | 0–1 | 1 |

Every residual candidate had a matching step. None had indeterminate gateway coverage. Of 19–21 samples, three required further service of an already admitted command. Another 13–14 had gateway coverage without admission and 3–4 still lacked gateway coverage. The last category can include browser scheduling and transport time. These counts describe the location of the matching command. They do not measure how many samples a scheduling change can fix.

Next reconstruct the contiguous prefix at the gateway and the regional input cutoffs surrounding each sample. Check whether an earlier service slot actually existed before changing admission timing.

The [gateway](../../../crates/osage-server/src/gateway.rs) logs the endpoint before sending to the region. The [region](../../../crates/osage-server/src/region.rs) drains its inbox with `try_iter()` once per tick, then the [world](../../paris/world/src/lib.rs) logs successful queue operations and both fixed substeps. These three events leave the exact end of the inbox drain unobserved. Bound the cutoff from the surrounding events or record it directly in a fresh trial.

### Regional cutoffs and ordered walking service

Replay both sets of four visits with the same archived server and manifest. The local reports are ignored.

```sh
runs=bench/out/agent-roadmap/door-recovery-stages
for pair in frame partial; do
  python3 worlds/ville-paris/summarize-door-admission.py "--$pair-matrix" \
    "$runs" "$runs/short-server" "$manifest" "$runs/$pair-slots.json"
done
```

The [FIFO reconstruction](../check-door-fifo-wait.py) brackets the inbox cutoff between the previous tick's second service record and this tick's first admission or service record. Reject a queue operation after the first slot in a tick. The two slots share the same cutoff. The [admission reducer](../summarize-door-admission.py) reports `travel.half_meter.service_window`. Each row includes the admitted tail, the contiguous gateway prefix bounds and the applied sequence after each simulated slot. Compute prefix arrival by taking the latest receipt required through each sequence. Retain all possible earlier writes with a matching packet endpoint. Actual admission proves gateway coverage even if the exact packet remains ambiguous.

Keep commands preceding the return in their recorded slots. Include empty slots after the last such command, including idle time before the key. Each scenario spends at most one command per slot. The cutoff scenario uses the latest possible cutoff and earliest compatible coverage. The substep scenario allows arrivals through each individual slot's completion record, even when it would be too late to execute the command. Neither scenario increases regional capacity.

Use the same 60 Hz samples through the measured half metre for every scenario. Include later commands if the simulated crossing is earlier. Reuse the recorded regional foot for each sequence. The service record immediately follows the motion record for a busy slot. Using service timestamps throughout reproduced all eight threshold counts. Seven p95 intervals matched exactly. The settled frame arm of the frame matrix differed by less than 0.035 mm. The prior measurements, including recovery and split states, reproduced exactly apart from the reducer hash and the additional diagnostics.

| Matrix | Turn (ms) | Clock | Steps advanced at cutoff | Steps advanced by substep | Substep gain at 50 cm (ms) |
| --- | ---: | --- | --- | --- | ---: |
| Frame | 0 | Frame | 1 | 1–5 | 0 |
| Frame | 0 | Wake | None | 13–22 | 3.2 |
| Frame | 1000 | Wake | None | None | 0 |
| Frame | 1000 | Frame | None | None | 0 |
| Partial | 0 | Partial | None | 9–10 | 0 |
| Partial | 0 | Frame | None | None | 0 |
| Partial | 1000 | Frame | None | 8–19 | 0 |
| Partial | 1000 | Partial | None | 8 | 0 |

Step numbers are relative to the return press. The 13–14 gateway-covered residual samples in the partial matrix never yielded an earlier crossing. In that matrix the upper gateway prefix equalled the admitted tail at every cutoff. Allowing later receipt into the second slot advanced some commands, but subsequent gaps absorbed all gains by step 22.

### Sensitivity to earlier gateway receipt

Keep both slots at their original timestamps. Move each earliest compatible gateway receipt forward by 5, 10, 15 or 20 ms, bounded by the first native offer at the early clock offset. Recompute the contiguous prefix before spending any slot. These shifts can exceed what S5 allows. The low-delay column uses the earlier of the observed bound and 30 ms after the offer, from the [configured 40 ms delay with 10 ms variation](route/check-s5.py). The instant column makes every offered command immediately available. This removes even the effects of loss before successful delivery.

All entries are upper bounds of the sampled p95 in cm under the indicated fixed schedule. The optimistic receipt times, fixed browser feedback and recorded physical positions make these sensitivity estimates. They provide no live acceptance evidence.

| Matrix | Turn (ms) | Clock | Recorded | Substep | 5 ms | 10 ms | 15 ms | 20 ms | Low delay | Instant |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | 0 | Frame | 14.0 | 14.0 | 14.0 | 11.7 | 9.3 | 9.3 | 9.3 | 9.3 |
| Frame | 0 | Wake | 14.0 | 11.7 | 11.7 | 11.7 | 9.3 | 9.3 | 11.7 | 9.3 |
| Frame | 1000 | Wake | 11.6 | 11.6 | 11.6 | 11.6 | 11.6 | 9.3 | 11.6 | 7.0 |
| Frame | 1000 | Frame | 11.7 | 11.7 | 11.7 | 11.7 | 11.7 | 7.0 | 11.7 | 7.0 |
| Partial | 0 | Partial | 14.0 | 14.0 | 14.0 | 11.7 | 11.7 | 11.7 | 14.0 | 9.3 |
| Partial | 0 | Frame | 14.0 | 14.0 | 14.0 | 11.7 | 11.7 | 11.7 | 11.7 | 7.0 |
| Partial | 1000 | Frame | 14.0 | 11.7 | 11.7 | 11.7 | 11.7 | 9.3 | 9.3 | 7.0 |
| Partial | 1000 | Partial | 16.3 | 16.3 | 16.3 | 16.3 | 16.3 | 14.0 | 14.0 | 9.3 |

Only two of eight returns meet 10 cm under low delay. Retain the current inbox schedule and ordinary client clock. Next compare the clustered service slots with the same two opportunities spaced across a tick. Preserve command order and count. Measure both the delay to the first application and the time to 50 cm, since moving the second slot later can delay a command already in the queue.

### Spacing the two service slots

Run the two [ordered service replays](#regional-cutoffs-and-ordered-walking-service) with the updated reducer. Write to `frame-spacing.json` and `partial-spacing.json` to retain the earlier reports. Matching all original fields except the reducer hash and the new `travel.half_meter.spacing` field includes checking the split-state counts and both recovery deadlines.

The replay retains the first slot and puts the second halfway between consecutive first-slot completion timestamps. The midpoint uses hindsight. It preserves two opportunities per measured regional tick including tick jitter. Begin after the last command preceding the return, leaving that command in its recorded slot. Reject a missing following tick. Reuse the same browser candidates and the same three intervals through the recorded 50 cm crossing, before disconnection and from restoration to the earliest key release.

With unchanged admissions the second slot sees the same tail as the first. With a refresh it may take the next sequence at the gateway, never skipping a missing predecessor. The certain schedule requires confirmed coverage strictly before the opportunity. The possible schedule accepts earliest coverage at or before it. Both produced identical results in all eight visits. The gateway trace precedes forwarding and validation. These are projections with frozen feedback, physical positions and state delivery.

Times are changes in milliseconds from recorded service. Negative values mean earlier execution. Spacing alone left all first applications unchanged. Turn is the dispatch target in milliseconds.

| Matrix | Turn | Clock | Spaced 50 cm | Refresh first | Refresh 50 cm |
| --- | ---: | --- | ---: | ---: | ---: |
| Frame | 0 | Wake | +13.9 | 0 | −3.2 |
| Frame | 0 | Frame | 0 | −19.0 | −16.9 |
| Frame | 1000 | Wake | +13.5 | 0 | −2.5 |
| Frame | 1000 | Frame | +15.5 | 0 | +15.5 |
| Partial | 0 | Partial | 0 | −18.3 | −16.6 |
| Partial | 0 | Frame | 0 | −16.7 | −16.7 |
| Partial | 1000 | Partial | +15.5 | −16.7 | +15.5 |
| Partial | 1000 | Frame | 0 | −14.8 | 0 |

### Deferring only an empty slot

Keep both observed slots when a command is waiting. When slot two would be empty, check again at a fixed delay from the first completion, no earlier than the original second completion. Cancel if the next tick's first opportunity has arrived. This rule spends the empty slot once. The reducer checks that no previously executed command is delayed or dropped. A separate schedule uses the observed preparation timestamp of the walker's state as the deadline and skips ticks with no observed preparation. It allows zero time for validation and movement.

The last column counts new inputs consumed after that tick's state was prepared, out of all inputs consumed on an additional read. Every such read in this set had a matching preparation record. The other columns count samples above 10 cm with the original clock uncertainty. The first 50 cm are part of the pre-cut interval.

| Schedule | First 50 cm / 219 | Pre-cut / 574 | Recovery / 928 | After preparation / additional reads yielding movement |
| --- | ---: | ---: | ---: | ---: |
| Recorded | 114–121 | 170–179 | 293–295 | — |
| Spaced | 131–135 | 200–205 | 301–309 | — |
| Spaced with refresh | 96–102 | 140–151 | 288–296 | 48 / 49 |
| Empty at 8 ms | 81–88 | 120–131 | 280–283 | 13 / 24 |
| Empty at 12 ms | 80–87 | 118–129 | 281–284 | 26 / 31 |
| Empty at 16 ms | 77–83 | 110–122 | 279–282 | 47 / 48 |
| Empty at 20 ms | 57–65 | 77–92 | 279–282 | 63 / 63 |
| Empty at 24 ms | 61–68 | 82–96 | 274–275 | 80 / 80 |
| Empty at 28 ms | 63–71 | 86–100 | 280–281 | 87 / 87 |
| Empty at preparation | 94–100 | 144–153 | 283–286 | 0 / 23 |

At 20 ms all eight simulated crossings advanced by 1.2–32.9 ms. Every extra command missed the existing publication. Only the settled frame arm of the frame matrix had a pre-cut p95 under 10 cm (9.3 cm). Under the preparation deadline two first steps advanced, by 34.0 and 25.3 ms. One crossing advanced by 3.2 ms. Pre-cut p95 remained 11.6–16.3 cm. No schedule met the 10 cm upper p95 target on all visits.

The settled wake arm in the frame matrix moved sequence 5781 across the revision 3 opening in every schedule with a refresh. Its recorded open-door foot cannot establish closed-door contact. Treat its projected recovery as timing evidence only. The reducer lists each affected sequence in `revision_changes`. The original state fragment counts remain live evidence for the recorded schedules only.

Keep the [two interleaved steps](../../paris/world/src/fixed_walk.rs) and the ordinary browser clock. Before testing a delayed slot in a server, measure the earliest later publication that could carry its acknowledgement. Check feedback age, door revision and pending input limits against the original receiver timeline. A change that advances the physical foot may still delay reconciliation.

### From an earlier step to a received acknowledgement

Replay the [20 ms empty-slot schedule](#deferring-only-an-empty-slot) on the same captured clocks. The [reducer](../summarize-door-admission.py) joins the projected application time to the earliest walker state prepared at or after it, then to the first recorded walker pose callback with an eligible preparation time. A different fragment of the same state cannot stand in for the pose. A repeated pose can become useful if the applied sequence advances. Compare that candidate with the first accepted cumulative acknowledgement covering the sequence. Preserve the ordinal order of callbacks that share a browser timestamp.

```sh
runs=bench/out/agent-roadmap/door-recovery-stages
for pair in frame partial; do
  python3 worlds/ville-paris/summarize-door-admission.py "--$pair-matrix" \
    "$runs" "$runs/short-server" "$manifest" "$runs/$pair-feedback.json"
done
node worlds/ville-paris/visit/route/check-walk-feedback.mjs "$runs" > "$runs/feedback-js.json"
```

The two gateway receipt bounds produced identical results in every arm. Removing the new feedback and window reports and the reducer hash reproduced both spacing matrices, including their split-state counts and recovery measurements.

For all **63 commands** that used an otherwise empty second slot, the first eligible state and first covering callback stayed the same. Median application advanced by 13.98 ms. The median wait from this projected execution to preparation was 20.75 ms. In 56 cases the callback came from that first eligible state. Seven required a later state. The median age of the applied command at receipt rose from 68.45–70.27 to 82.01–84.38 ms because the command executed earlier. The recorded pending count at that callback ranged from 5 to 41 with a median of 8. Six callbacks occurred during drain. No command in this group crossed a door revision.

The changed service head also advanced 727 subsequent commands. Of those, 345 could enter an earlier state and 289 could reach an earlier pose callback under frozen delivery. In each of those 289 cases the candidate covered one more command than the observed pose at that instant. Sequence 5781 in the settled wake run still crosses the door opening in the service projection. Its physical position remains unverified. These counts span the full replay, including the portion where the original sending pattern would change.

| Matrix | Turn (ms) | Clock | Empty slots used | Later commands advanced | Earlier state | Earlier callback | First prefix length, observed / projected | Pending at observed saturation, projected |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | 0 | Wake | 9 | 111 | 53 | 45 | 9 / 8 | 47 |
| Frame | 0 | Frame | 3 | 67 | 33 | 29 | 8 / 7 | 47 |
| Frame | 1000 | Wake | 18 | 105 | 46 | 36 | 9 / 8 | 47 |
| Frame | 1000 | Frame | 7 | 101 | 48 | 42 | 9 / 8 | 47 |
| Partial | 0 | Partial | 8 | 71 | 33 | 24 | 9 / 8 | 48 |
| Partial | 0 | Frame | 4 | 68 | 33 | 30 | 9 / 8 | 47 |
| Partial | 1000 | Partial | 9 | 107 | 51 | 42 | 10 / 9 | 47 |
| Partial | 1000 | Frame | 5 | 97 | 48 | 41 | 10 / 9 | 47 |

The [JavaScript control](route/check-walk-feedback.mjs) uses the production predictor with fixed geometry and the recorded numbered inputs. It verifies the first affected native write against the actual sender, then calls the same sender with projected acknowledgements and observed writer capacity. Every first changed prefix dropped one already covered command and retained the last sequence. The first changed send marks a feedback dependency. Subsequent packet sizes, retries, loss and timing cannot be assumed unchanged in a live visit.

With the captured receiver schedule, seven predictors could accept one more held forward input when the observed history filled. The eighth was already full. After that test input all sixteen predictors held exactly 48 pending commands. The projection stops at that boundary. In particular a command carried across the outage can appear to gain seconds of acknowledgement time when one packet moves ahead of the cut. The fixed packet history cannot establish that gain.

Keep both existing regional steps. Next check whether the changed outgoing prefixes preserve coverage through the last pre-cut packet. Replay the 24-command sender limit, repeat suppression and the actual packet endpoints, stopping at the first new or missing endpoint or changed drain decision. Keep the original first-half-metre, pre-cut, recovery and split-state measures as acceptance gates.

### Packet coverage before the cut

The same [sender replay](route/check-walk-feedback.mjs) now retains a separate simulated session for each predictor after the first changed prefix. Match every send to its numbered batch, recorded applied cursor and pending count. Supply the original writer capacity. Check the original packet against the captured native write, including suppression when the writer is full. For definite pre-cut writes compare the inputs retained in the projected prefix with the corresponding recorded inputs. Both endpoints must agree at the end of the range. Only a command covered by the projected cumulative acknowledgement may disappear from the front.

A write is definitely before the cut when its latest possible host time precedes installation. Treat a clock bracket touching installation as uncertain. Follow the first differing endpoint only as far as the call that would change, then stop comparing writes. The separate history check continues with the frozen receiver schedule to the first saturation.

| Matrix | Turn (ms) | Clock | Definite pre-cut writes | Shorter | Uncertain at cut | First changed end after cut (ms) |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| Frame | 0 | Wake | 48 | 46 | 1 | 261.6–263.7 |
| Frame | 0 | Frame | 52 | 51 | 0 | 257.2–259.2 |
| Frame | 1000 | Wake | 47 | 26 | 0 | 216.5–218.4 |
| Frame | 1000 | Frame | 50 | 43 | 0 | 284.3–286.9 |
| Partial | 0 | Partial | 38 | 12 | 1 | None before saturation |
| Partial | 0 | Frame | 46 | 46 | 0 | 248.6–251.0 |
| Partial | 1000 | Partial | 38 | 36 | 0 | 235.5–238.3 |
| Partial | 1000 | Frame | 38 | 36 | 0 | 242.9–245.6 |

All 357 definite pre-cut writes kept the same final command. Of these, 296 dropped a redundant leading command and eight occurred with nonpositive writer capacity. Two other writes straddled the cut within clock uncertainty. Six first differences shifted a 24-command range forward by one. In the immediate frame-matrix wake run the original sender suppressed a repeat while the projected sender had a new endpoint to offer. Its time is the send call time because no original native write exists.

The first changed endpoints fall inside the outage in all seven cases. This does not establish that the changed ranges would all be lost. An offer can remain buffered until restoration. Next compare the shifted 24-command ranges with the first post-restoration gateway dequeues and the first missing sequence, including the extra input at saturation. Preserve ambiguous packet identities when several writes have the same endpoint.

### Refill with the shifted 24-command ranges

Run the [feedback replay](#from-an-earlier-step-to-a-received-acknowledgement) first. The [FIFO audit](../check-door-fifo-wait.py) invokes the production predictor replay with `--refill`. It keeps both sender sessions and the observed writer pressure through the original drain release. When seven predictors can take one more held step, that step sits behind 47 pending commands and cannot change the first 24 on the saturating call. Freeze subsequent acknowledgements at the observed cursor. At the original release, those seven predictors still need one acknowledgement.

```sh
runs=bench/out/agent-roadmap/door-recovery-stages
python3 worlds/ville-paris/check-door-fifo-wait.py "$runs" "$runs/refill-matrix.json" --refill
node worlds/ville-paris/visit/route/check-walk-starts.mjs "$manifest" \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm "$runs" --refill \
  > "$runs/refill-contact.json"
```

All eight recorded queues were empty throughout the filter-removal bracket. For each gateway dequeue before the earliest original release time, retain every earlier compatible native write with the recorded last sequence, including the 1 ms timestamp tolerance. Substitute its projected range from the same send call. An omitted repeat adds no coverage. An additional projected offer with no original write has no observed delivery to reuse. There was one such offer in the immediate frame-matrix wake run. Reject a gap at the current tail instead of buffering a future range. Propagate alternatives separately. These are bounds under fixed delivery, with no change to the recorded server or network.

Of 259 dequeues, 103 had multiple possible projected ranges. Every interpretation of the first dequeue covered the command needed at restoration. The table gives the next missing sequence after that dequeue. The final column measures how much earlier the full projected history was covered at the gateway than the lower bound on the first idle slot's input cutoff. The one visit with no extra step serves as a control.

| Matrix | Turn (ms) | Clock | Needed | Matching writes | First missing | Lead (ms) |
| --- | ---: | --- | ---: | ---: | --- | ---: |
| Frame | 0 | Wake | 5741 | 12 | 5760–5761 | 152.2 |
| Frame | 0 | Frame | 5757 | 3 | 5781 | 96.3 |
| Frame | 1000 | Wake | 5782 | 3 | 5806 | 222.4 |
| Frame | 1000 | Frame | 5680 | 9 | 5699–5700 | 243.5 |
| Partial | 0 | Partial | 5650 | 2 | 5674 | 126.7 |
| Partial | 0 | Frame | 5639 | 3 | 5663 | 240.8 or unresolved |
| Partial | 1000 | Partial | 5662 | 4 | 5686 | 160.0 |
| Partial | 1000 | Frame | 5726 | 3 | 5750 | 208.0 |

The immediate partial-matrix frame run is sensitive to packet identity. Only cycle 385 could supply the first dequeue ending at 5680. Its projected packet still ended at 5680. Later retries with the same original endpoint would extend through 5681. The conservative envelope keeps cycle 385 eligible for later observations. In a separate sensitivity check assume distinct writes for distinct dequeues. Once the number of receipts equals the number of eligible writes for an endpoint, remove that entire group from later choices. The first receipt uses up cycle 385, so the second necessarily covers 5681 under this assumption. Do not select a unique retry among the remaining alternatives.

### Extra step, door pose and drain release

Gateway coverage alone cannot prove admission. If the extra step can consume the first recorded idle slot after the original head, six of the seven extra steps fit in slot two of the original final tick. The first eligible pose callback for each would be the original release callback. In the ambiguous case above the idle opportunity was slot one of tick 4436. The original release used tick 4435. The next eligible pose callback followed 59.1 ms later, after three recorded movement inputs. Changing the release would invalidate those inputs as a fixed schedule.

All seven held inputs have the same direction and heading as the first movement sampled after the original release. The hypothetical extra input retains closed revision 2 during replay. The region was on open revision 3 at the idle slot and both bounding recorded positions. The [Rapier comparison](route/check-walk-starts.mjs) verifies the trace, manifest, collision mesh and served WebAssembly kernel. From the same authoritative foot, replaying the held step with its original panel and sampling the resumed step with the open panel gave identical horizontal positions. Maximum horizontal correction to the recorded next regional foot was 0.043 mm. This local result does not resolve an earlier contact change at sequence 5781 or establish a live crossing gain.

### Calls before the first restored packet

Count actual calls and native writes separately between restoration and the first gateway dequeue, bounding membership with the filter and browser clocks. Check repeat suppression against the previously offered endpoint, current pending count, 24-command limit and writer capacity.

| Matrix | Turn (ms) | Clock | First dequeue after restoration (ms) | Send calls | Suppressed repeats | Native writes |
| --- | ---: | --- | --- | --- | --- | --- |
| Frame | 0 | Wake | 218–237 | 11 | 10 | 1 |
| Frame | 0 | Frame | 2134–2151 | 103–104 | 98–99 | 5 |
| Frame | 1000 | Wake | 107–123 | 4–5 | 1–2 | 3 |
| Frame | 1000 | Frame | 93–108 | 4 | 3 | 1 |
| Partial | 0 | Partial | 315–327 | 11–12 | 8–9 | 3 |
| Partial | 0 | Frame | 191–214 | 7 | 4 | 3 |
| Partial | 1000 | Partial | 1975–1989 | 88–89 | 83–84 | 5 |
| Partial | 1000 | Frame | 2052–2068 | 92–93 | 89 | 3–4 |

Three of eight returns waited roughly two seconds before the first gateway dequeue. None lacked the first needed command in that packet. Keep the paired regional steps and existing repeat policy. Next join the pending native write promises at restoration to later capacity changes and the first pose and gateway receipts. Separate the wait before a fresh offer from its subsequent transport interval. The fixed delivery projection cannot predict how sending more repeats would change congestion, split states or agreement.

### Writer capacity and the first restored pose

Run the two archived matrix analyses with the same server and manifest as above. Read `refill_writer` under each turn and arm.

```sh
python3 "$world/summarize-door-admission.py" --frame-matrix "$runs" "$server" "$manifest" "$runs/frame-writer.json"
python3 "$world/summarize-door-admission.py" --partial-matrix "$runs" "$server" "$manifest" "$runs/partial-writer.json"
```

Use the filter removal bracket and the host minus predictor clock interval widened by 1 ms at each end. Join each native walk write to its sender cycle and to the promise with the same realm, connection and write ID. Count pending writes both definitely and possibly spanning removal. Bound the first positive desired size sampled by a sender call and the first native offer independently. A new endpoint can bypass repeat suppression even with nonpositive capacity, as in the immediate Partial matrix Frame run. Every run had exactly one pending promise throughout removal.

The pose is the first accepted acknowledgement after the input window entered drain. Check its read index, tick and preparation stamp against the recorded browser read and bound its QUIC construction as for other delivered states. A pose prepared before removal may still reach the page after removal. Gateway times refer to the first input dequeue after the cut, including commands already covered by the region. The previous range projection also examines later dequeues that extend the tail.

For the server counter, start at the first sample taken entirely after removal. Bound the first subsequent increase in DATAGRAM frames between the start of the last unchanged sample and the send timestamp of the first increased sample. Count unchanged samples including the baseline. The first second column gives a lower bound on frames constructed from that baseline through the last sample definitely within one second. A zero alone cannot prove a stall. The interval before the baseline remains unobserved.

Times in milliseconds relative to removal, rounded to the nearest millisecond. Promise duration uses the browser clock alone and refers to the first definitely restored offer.

| Matrix | Turn | Clock | Positive capacity | Offer | Promise duration | Counter advance | Unchanged samples | First second frames ≥ | Pose received | Gateway |
| --- | ---: | --- | --- | --- | ---: | --- | ---: | ---: | --- | --- |
| Frame | 0 | Wake | 138–161 | 138–161 | 80 | 123–179 | 8 | 47 | 189–212 | 218–237 |
| Frame | 0 | Frame | 39–60 | 39–61 | 1848 | 1981–2034 | 120 | 0 | 2059–2081 | 2134–2151 |
| Frame | 1000 | Wake | 55–74 | 55–74 | 20 | 8–57 | 2 | 59 | 32–52 | 107–123 |
| Frame | 1000 | Frame | 70–90 | 71–90 | 1 | 69–112 | 4 | 58 | 52–72 | 93–108 |
| Partial | 0 | Partial | 157–173 | 157–173 | 108 | 134–188 | 9 | 35 | 191–207 | 315–327 |
| Partial | 0 | Frame | 145–173 | 11–39 | 128 | 3–58 | 2 | 57 | −6–22 | 191–214 |
| Partial | 1000 | Partial | 241–260 | 241–260 | 1680 | 1836–1876 | 108 | 0 | 1895–1914 | 1975–1989 |
| Partial | 1000 | Frame | 146–166 | 146–166 | 1845 | 1943–1990 | 116 | 0 | 1977–1998 | 2052–2068 |

In the three slow runs the first restored write repeated the previous endpoint. Its promise remained pending for 1680–1848 ms. The server sampled its baseline within 44 ms, continued offering states and saw no further construction until at least 1835 ms after removal. After applying the pose the browser offered a changed endpoint within 19.4 ms. The first gateway dequeue followed that offer by 33–53 ms, with three or four compatible writes per endpoint. Keep this signed time difference separate from latency. In the immediate Frame matrix Wake run the dequeue preceded the changed endpoint. The endpoint interval includes all compatible earlier writes, even those settled before removal.

The two directions show concurrent delays. Promise settlement cannot establish delivery and the frame counter cannot establish UDP transmission or the reason for the pause. Keep the existing repeat policy and paired regional steps. The next measurement needs connection-level UDP send and receive counts, loss, round-trip time and congestion window alongside the existing counter samples during the same two-second cut.

### Connection traffic during restoration

Build the instrumented server and use a fresh output directory. The two-second S5 filter, paired regional steps, short DATAGRAM buffer, deferred repeats and empty-window restart remain unchanged. The two pairs reverse clock order. Use the same frozen application and manifest for both.

```sh
runs="$d/door-recovery-stages/path-stats"
mkdir -p "$runs"
cargo build --offline -p osage-paris-server --bin paris-server
server="$runs/paris-server"
strip --strip-debug -o "$server" target/debug/paris-server
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/frame-now" --frame-pair frame --turn-ms 0
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/frame-settled" --frame-pair wake --turn-ms 1000
python3 "$world/summarize-door-admission.py" --frame-matrix "$runs" "$server" "$manifest" "$runs/frame-matrix.json"
```

The existing trace samples one Quinn statistics snapshot per state fragment before the server offers it. The trace adds no polling loop. The counters cover the whole connection. UDP counts include control and stream traffic. QUIC packets can share a UDP datagram. ACK and PING count frames. Loss records when the sender declared loss. RTT and congestion window are instantaneous estimates in microseconds and bytes. A transmit count describes Quinn's output and cannot establish socket acceptance, network delivery or the time the browser processed a packet.

Read `quic_backlog.last_before_cut.path` and `quic_backlog.first_after_restore.path` for context at the original midpoint estimates. For conservative timing use `refill_writer.server_progress.path`. Its baseline is the first sample definitely after removal. `while_flat` ends at the last unchanged DATAGRAM sample. It excludes any increments first observed alongside the DATAGRAM increase. `first_second_lower` ends at the last sample definitely within one second. `first_advance_ms` brackets each counter's first increment relative to filter removal. A null means there was no later observed increment. Two increments in the same sampling interval have unknown order. Check the baseline against the earlier snapshots because packets may already have arrived by the first definite sample.

The four local Chromium visits in `bench/out/agent-roadmap/door-recovery-stages/path-stats` passed on the first attempt. The original matrix records connection counters. The common replay with PING intervals is `frame-ping.json`. All times below are milliseconds from removal unless indicated otherwise. Intervals are rounded to the nearest millisecond. UDP and ACK columns locate the first increase after the baseline. Loss and congestion counts are increases in the observed portion of the first second.

| Turn | Clock | UDP received | UDP sent | ACK received | UDP sent / received in first second | Losses / congestion events | RTT at baseline (ms) | Window at baseline (bytes) |
| ---: | --- | --- | --- | --- | --- | --- | ---: | ---: |
| 0 | Frame | 64–114 | 64–114 | 64–114 | 46 / 69 | 17 / 7 | 74.6 | 6421 |
| 0 | Wake | 175–239 | 1961–2025 | 2068–2115 | 0 / 1 | 0 / 0 | 80.0 | 5403 |
| 1000 | Wake | 186–242 | 1967–2019 | 2035–2084 | 0 / 1 | 0 / 0 | 78.8 | 9387 |
| 1000 | Frame | 89–133 | 58–104 | 119–177 | 46 / 54 | 15 / 6 | 83.0 | 6624 |

In both slow runs 118 successive state offers saw the same DATAGRAM counter. Exactly one inbound UDP datagram was counted during this interval. No ACK was counted on receipt, no packet was declared lost and RTT and congestion window stayed at their baseline values through the first DATAGRAM increase. At that increase the server recorded two more UDP datagrams sent, two PING frames, one ACK frame sent and one DATAGRAM frame. The first received ACK and loss count increase came later. A low declared loss count during a pause cannot establish a loss-free path.

The region and browser still completed the crossing and reached sustained agreement. Travel is measured through contact. The three horizontal errors are simultaneous p95 values in centimetres. The final column counts complete, partial and unseen split states by the one-second deadline.

| Turn | Clock | Travel (m) | First 50 cm | Before cut | Recovery | Crossing (ms) | Agreement (ms) | Split states |
| ---: | --- | ---: | --- | --- | --- | ---: | ---: | --- |
| 0 | Frame | 0.630 | 16.3 | 16.3 | 35.0 | 334 | 1135 | 19 / 8 / 3 |
| 0 | Wake | 0.723 | 11.7–14.0 | 11.7 | 23.3 | 2358 | 3097 | 0 / 0 / 30 |
| 1000 | Wake | 0.817 | 14.0 | 14.0 | 28.0 | 2328 | 3247 | 0 / 0 / 30 |
| 1000 | Frame | 0.793 | 14.0–16.3 | 12.5–14.0 | 32.6 | 382 | 1202 | 22 / 6 / 1 |

All four visits exceeded the 10 cm p95 target. The two slow returns lost visibility of all 30 split states by one second. The earlier immediate Frame visit also had a slow return. Keep both clock arms experimental and retain the paired regional steps and current repeat policy.

Use `ping_intervals` for the PING increases observed from the last sample preceding the estimated installation time through the first restored DATAGRAM increase. Each row groups all increments observed between two samples. Compute gaps on the host clock so that the removal uncertainty cancels. Every row below corresponds to two more PING frames and two more UDP datagrams in the sample interval. The first interval of the settled Wake visit had no DATAGRAM increment. Each other interval had one. The counters cannot assign frames to individual packets.

| Turn | Clock | First to second gap | Second to third gap | Third to fourth gap | Fourth relative to removal | Fourth to fifth gap |
| ---: | --- | --- | --- | --- | --- | --- |
| 0 | Frame | 233–302 | 512–573 | 1041–1102 | −32 to +18 | — |
| 0 | Wake | 229–305 | 465–547 | 1015–1084 | −115 to −63 | 2047–2117 |
| 1000 | Wake | 237–286 | 472–535 | 1008–1076 | −81 to −27 | 2013–2082 |
| 1000 | Frame | 234–300 | 530–612 | 1078–1150 | +58 to +104 | — |

The fourth increase fell entirely inside the cut in both slow visits. In the two fast visits it overlapped removal or followed it. The gaps approximately doubled. The trace has no timer events and cannot prove which timer fired. Group future recovery measurements by the timing of the fourth increase relative to removal, keeping the uncertain group separate. Preserve the two-second outage.

Before the cut, every sample definitely above 10 cm placed the page ahead of the region. There were 23, 15, 26–27 and 22–23 such samples in table order, allowing for clock uncertainty. Replaying all commands already in the regional FIFO at each sample still leaves 3, 2–3, 8–10 and 3–5 over the limit. Next separate commands still on the way to the gateway from commands between gateway dequeue and admission at those remaining samples. Keep the actual physical positions and simultaneous error as the acceptance measure.

### Remaining error through the full approach

Replay both earlier matrices with their archived server and the new Frame matrix with its instrumented server. Save the reports separately.

```sh
parent="$d/door-recovery-stages"
runs="$parent/path-stats"
for kind in frame partial; do
  python3 "$world/summarize-door-admission.py" --"$kind"-matrix "$parent" "$parent/short-server" "$manifest" "$runs/$kind-residual.json"
done
python3 "$world/summarize-door-admission.py" --frame-matrix "$runs" "$runs/paris-server" "$manifest" "$runs/path-residual.json"
```

For each 60 Hz sample from the return key through installation, retain each possible page head and position together. In `before_cut.after_fifo` require both the original horizontal error and the error against the eventual admitted tail, capped at that head, to exceed 10 cm. Search beyond the tail through that head for the first recorded foot within 10 cm. At the sample time check whether a gateway packet covering the matching command was already dequeued. Count a category in the lower bound when all candidate heads qualify and in the upper bound when any does. These are counts of samples. Several samples can require the same command. Compare separately with `after_two_steps`, where additional admitted commands can still be waiting.

| Four visits each | Remaining above 10 cm | Gateway covered, awaiting admission | Before gateway dequeue |
| --- | ---: | ---: | ---: |
| Frame, earlier server | 28–35 | 27–34 | 1 |
| Partial, earlier server | 18–21 | 15–17 | 3–4 |
| Frame, connection counters | 16–21 | 15–18 | 1–3 |
| Total | 62–77 | 57–69 | 5–8 |

Every residual candidate had a later matching foot and unambiguous gateway coverage. All prior metrics reproduced exactly after excluding analysis hashes and the additional fields. The full FIFO projection is a diagnostic only. A matching command can arrive after the current tick's inbox cutoff or lack an earlier command in the contiguous prefix. Record the actual regional inbox cutoff and compare the eligible prefix at that instant with the sample-time prefix before changing service.

### Observing the final inbox poll

The in-process [regional receiver](../../../crates/osage-server/src/region.rs) consumes gateway messages until its iterator first reports an empty channel. The paired launcher enables `osage_input_cutoff=trace`. It records the tick, owner session, actor and sequence of each forwarded intent. Two host timestamps surround the final empty poll. The receiver can pick up new messages while processing earlier ones. No input payload, new network message or change to regional service is needed.

Use the current application and manifest. Run the same two pairs in opposite orders as above with the new server, collecting the results under `inbox-cutoff`.

```sh
runs="$d/door-recovery-stages/inbox-cutoff"
mkdir -p "$runs"
cargo build --offline -p osage-paris-server --bin paris-server
server="$runs/paris-server"
strip --strip-debug -o "$server" target/debug/paris-server
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/frame-now" --frame-pair frame --turn-ms 0
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/frame-settled" --frame-pair wake --turn-ms 1000
python3 "$world/summarize-door-admission.py" --frame-matrix "$runs" "$server" "$manifest" "$runs/frame-matrix.json"
```

Check the narrower poll interval against the previous service bracket and require both recorded slots. Match the intent stream to the ordered gateway endpoints for the same actor and session. Replay each packet through the actual batch with the 48-command limit, rejecting gaps and retaining alternatives for indistinguishable writes. The final admitted tail must be reachable. Use the measured bracket for the first half metre service replay. Old captures without the trace keep the wide bracket.

For each residual pre-cut sample, select the last closed batch. Report samples overlapping a poll separately. From the actual admitted tail, replay just the remaining gateway packets in order, first through the poll and then through the sample. A gateway log precedes the send into the regional channel, so this continuation is an optimistic availability estimate. Never recover a rejected packet after filling its gap. Keep each page head tied to its first matching foot through all three checks.

- `fits_pair` checks the prefix at sample time and limits movement to two commands beyond the batch's initial applied head.
- `fits_before_preparation` additionally limits receipt to the tick's state preparation time. It assigns no lower bound without that timestamp.
- `fits_slots` spends each original service opportunity only if it completed by the sample and had a contiguous command available by completion. A late packet cannot spend an earlier idle slot. This still ignores execution time.

These checks restart at the recorded batch for each sample. They cannot establish an improvement to a complete walk or to later feedback.

The common replay of the four accepted visits covered 12,344 walking ticks and 17,960 owner intents through the pre-cut observation windows. Each batch reached its observed admission tail. The table counts residual samples with the same lower and upper tie rules as the full approach. A prefix present by cutoff includes the actual admitted tail and any continuation already dequeued at the gateway. Later means that it first became available after the poll but by the sample. Missing means that even the optimistic sample-time prefix fell short. All samples had a preparation timestamp. No residual overlapped a poll.

| Turn (ms) | Clock | Ticks | Intents | Longest poll (µs) | Residual | By cutoff | Later | Missing | Fits pair | By preparation | In original slots |
| ---: | --- | ---: | ---: | ---: | --- | --- | --- | --- | --- | --- | --- |
| 0 | Frame | 3068 | 4454 | 51 | 4–5 | 0 | 4–5 | 0 | 1–3 | 1–3 | 0–1 |
| 0 | Wake | 3039 | 4400 | 2595 | 4 | 1 | 3 | 0 | 1 | 1 | 0 |
| 1000 | Wake | 3093 | 4512 | 117 | 6–7 | 0 | 5–6 | 1 | 1 | 0 | 0 |
| 1000 | Frame | 3144 | 4594 | 126 | 3–6 | 0 | 2–3 | 1–3 | 0 | 0 | 0 |

In the immediate Wake visit the gateway covered command 5570 by the cutoff at tick 4310. The region had applied 5565 and admitted through 5569. Even two more steps could only reach 5567. In the immediate Frame visit tick 4362 began at 5598. A later receipt made 5602 available by the first completion. The pair could reach 5600, sufficient for only one of the two possible page heads. The other needed 5601. Across all four visits, the half-metre replay advanced no command at the measured cutoff.

Every fourth PING increase fell before restoration. All four visits had slow recovery and no split state visible at the one-second deadline. Errors below are horizontal p95 in cm. PING and crossing times are in milliseconds relative to removal. Agreement is the time to sustained agreement in milliseconds. Use the same path counter and split-state definitions as above.

| Turn (ms) | Clock | Travel (m) | First 50 cm | Before cut | Recovery | Fourth PING interval | Crossing | Agreement | Complete / partial / unseen |
| ---: | --- | ---: | --- | --- | --- | --- | ---: | ---: | --- |
| 0 | Frame | 0.723 | 11.7 | 11.7 | 32.7 | −307 to −252 | 1876 | 2770 | 0 / 0 / 29 |
| 0 | Wake | 0.607 | 18.6–18.7 | 16.3 | 25.6 | −117 to −75 | 2400 | 3234 | 0 / 0 / 30 |
| 1000 | Wake | 0.700 | 14.0–16.3 | 14.0 | 30.3 | −170 to −119 | 2190 | 2949 | 0 / 0 / 30 |
| 1000 | Frame | 0.863 | 14.0 | 14.0 | 30.3 | −65 to −18 | 2324 | 3026 | 0 / 0 / 30 |

The first settled Wake attempt is preserved as `frame-settled/frame-wake-attempt-1`. Its outbound key preceded the first recorded frame entry by 45.2 ms. The frame coverage check rejected it and the retry passed. The original matrix used the same outbound procedure for each arm. The subsequent [test driver](route/check-door-network.mjs) waits for one completed recorded frame before initiating the outbound walk in the Wake, Frame and Partial clock experiments. The replay compares its recorded end with the browser trace and the first trusted key time. The timed return still starts without this wait.

Run the settled pair alone with the revised driver to check the extra receipt.

```sh
python3 "$world/check-door-resend-matrix.py" "$PWD" "$server" "$manifest" "$runs/guard/frame-settled" --frame-pair wake --turn-ms 1000
python3 "$world/summarize-door-admission.py" --frame-pair "$runs/guard/frame-settled" "$server" "$manifest" "$runs/guard/rechecked.json"
```

Both visits passed on their first attempt. The first recorded frame ended 512.1 ms before the outbound key in Wake and 110.8 ms before it in Frame. These intervals include setup and aiming. The pre-cut horizontal p95 remained 14.0 and 16.3 cm respectively. Of 7–10 and 7 residual samples, only one Wake sample and no Frame sample could reach the necessary command in the two original service slots. Keep this verification pair separate from the four-visit matrix.

In the original matrix 79–82 pre-cut samples exceeded 10 cm. The 17–22 remaining after the full admission projection explain only part of that total. The measured cutoffs give little support for reading the gateway again in the same tick. Next replay the entire approach with a single persistent applied head, sweeping the phase of the paired regional tick over one period. Keep gateway receipts fixed, respect packet order, reject gaps and retain two steps per tick. Compare the gain available from phase alone with the physical travel, first movement latency and the original simultaneous error. Report changes in feedback timing before considering a live scheduling change.

### Shifting the phase of paired regional ticks

Use `phase_sweep` from the measured inbox replays. The common local reports are `inbox-cutoff/phase-final.json` and `inbox-cutoff/guard/phase-final.json`. To regenerate them, use the same matrix and pair commands above with these output paths.

Anchor the replay at the last complete pair ending at least 250 ms before the latest possible return key time. Seed the applied head, admitted tail and processed gateway count from that batch. Keep the resulting queue across ticks through cut installation. At each tick use the two original opportunities, shifted together with the final inbox poll. Use the movement timestamp for a busy slot and its service record for an idle one. Preserve the observed timing variation. The recorded schedule must reproduce every movement timestamp and sequence, the first half metre and the pre-cut sample counts and p95 intervals.

Sweep 16 offsets from zero to 31.25 ms in steps of 1/16 of a nominal 30 Hz tick. The two projections keep the gateway and browser clocks fixed. The original processed count proves availability for a later poll. Beyond that count use the gateway as an optimistic substitute for immediate channel delivery. In `early`, include receipts through the upper poll bound and use the smallest compatible first sequence. In `late`, include receipts strictly before the lower bound and use the largest compatible first sequence. Process a receipt only once, reject gaps and commands beyond the 48-step limit, and apply at most one command per slot. Zero offset under this assumption is separate from the recorded control.

The two projections agreed for all six visits. Every offset reached the original contact command before the cut and preserved the distance at installation. No replayed movement crossed a door revision boundary. Even the lowest p95 over all offsets and clock bounds was 11.65 cm. On the original 281 samples the offset minimizing the upper count above 10 cm was +29.17 ms, reducing 79–82 to 66–71. The verification pair at that same offset had 54–55 out of 154 samples above 10 cm. The table uses upper p95 in cm and elapsed milliseconds from the latest possible return key to the first physical step. Changed states count different applied heads or admission tails on ticks prepared before the cut under both schedules. The final column restricts those changes to ticks with an accepted pose in the recorded browser trace.

| Turn (ms) | Clock | Recorded p95 | Lowest upper p95 | +29.17 ms p95 | First step recorded / shifted | Changed states | With accepted pose |
| ---: | --- | ---: | ---: | ---: | --- | ---: | ---: |
| 0 | Frame | 11.7 | 11.7 | 14.0 | 56.8 / 51.8 | 35 | 34 |
| 0 | Wake | 16.3 | 11.7 | 11.7 | 62.8 / 60.7 | 36 | 22 |
| 1000 | Wake | 14.0 | 11.7 | 11.7 | 61.9 / 59.4 | 33 | 31 |
| 1000 | Frame | 14.0 | 14.0 | 14.0 | 58.1 / 53.8 | 35 | 34 |
| 1000 (verification) | Wake | 14.0 | 11.7 | 14.0 | 68.4 / 64.6 | 38 | 36 |
| 1000 (verification) | Frame | 16.3 | 14.0 | 16.3 | 120.1 / 115.8 | 33 | 25 |

The selected offset worsened the immediate Frame visit. It also shifted one preparation past installation in five visits. Feedback could change both later sends and browser motion. Keep the current paired schedule. The next comparison should separate service rate from packet availability. Replay an elapsed-time budget of one movement step per 1/60 s, capped at two, spending only when a contiguous input is available. Retain the original publication clock and flag moves across revisions and changed acknowledgements before any live experiment.

### Walking service with elapsed simulation credit

Reuse the four inbox captures and the separate guard pair. Keep the paired schedule in the live region. These commands exercise the offline model, the browser sender and the physical walker on the same recordings.

```sh
runs="$d/door-recovery-stages/inbox-cutoff"
server="$runs/paris-server"
route="$world/visit/route"
wasm=target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
python3 "$world/summarize-door-admission.py" --frame-matrix "$runs" "$server" "$manifest" "$runs/credit.json"
python3 "$world/summarize-door-admission.py" --frame-pair "$runs/guard/frame-settled" "$server" "$manifest" "$runs/guard/credit.json"
node "$route/check-walk-feedback.mjs" "$runs" --credit >"$runs/credit-feedback.json"
node "$route/check-walk-starts.mjs" "$manifest" "$wasm" "$runs" --credit >"$runs/credit-contacts.json"
```

Start at the phase sweep anchor with zero stored credit. Accrue one step per 1/60 s and carry at most two. Spend due credit before processing each packet and again on admission if the contiguous queue now has work. Stop strictly before key release. Compare availability at the recorded regional extensions with optimistic availability at gateway receipt. Add a uniform delay after gateway receipt to test sensitivity. Both choices of first sequence for repeated endpoints agreed. No packet was rejected, no command changed door revision and all schedules preserved travel at cut installation, contact and crossing.

The table gives upper horizontal p95 in cm. Recorded, regional, gateway and delay columns cover the approach before cut installation. The half metre uses gateway timing. Recovery compares the recorded schedule with the zero-delay gateway projection.

| Turn (ms) | Clock | Recorded | Regional | Gateway | Half metre | +4 ms | +8 ms | +12 ms | +16 ms | Recovery recorded / gateway |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 0 | Frame | 11.7 | 11.6 | 9.3 | 9.3 | 9.3 | 9.3 | 11.6 | 11.6 | 32.7 / 32.7 |
| 0 | Wake | 16.3 | 14.0 | 9.3 | 9.3 | 9.3 | 11.7 | 11.7 | 11.7 | 25.6 / 25.7 |
| 1000 | Frame | 14.0 | 11.7 | 9.3 | 11.7 | 9.3 | 9.3 | 11.7 | 14.0 | 30.3 / 28.0 |
| 1000 | Wake | 14.0 | 11.7 | 9.3 | 9.3 | 9.3 | 9.3 | 9.3 | 10.2 | 30.3 / 32.7 |
| 1000 guard | Frame | 16.3 | 14.0 | 9.3 | 9.3 | 9.3 | 11.7 | 11.7 | 11.7 | 25.7 / 30.3 |
| 1000 guard | Wake | 14.0 | 11.7 | 9.3 | 9.3 | 9.3 | 9.3 | 11.6 | 11.6 | 32.7 / 32.6 |

At gateway receipt, 2–5 of 435 pre-cut samples exceeded 10 cm across the two sets, down from 136–141. The settled Frame first half metre still spans 9.3–11.7 cm under clock uncertainty. All six pre-cut p95 bounds also passed at 1, 2 and 4 ms added delay. Two failed at 8 ms. The recorded regional extensions already arrive too late for this scheduling change alone to meet the goal.

Times below compare recorded / gateway in ms. Measure the first physical step and contact from the latest possible return key press and crossing from restoration. Count changes to either cursor at the original state preparation time, then restrict to originally accepted pose ticks. Split counts refer to changed ticks among split states in the first second after restoration. Shorter writes count only definite pre-cut writes from the first forward command.

| Turn (ms) | Clock | First step | Contact | Crossing | Changed states | With accepted pose | Changed split | Shorter writes |
| ---: | --- | --- | --- | --- | ---: | ---: | --- | --- |
| 0 | Frame | 57 / 41 | 602 / 564 | 1876 / 1863 | 53 | 41 | 0/29 | 44/51 |
| 0 | Wake | 63 / 49 | 539 / 496 | 2400 / 2379 | 54 | 34 | 0/30 | 37/51 |
| 1000 | Frame | 58 / 43 | 701 / 673 | 2324 / 2282 | 58 | 53 | 0/30 | 45/59 |
| 1000 | Wake | 62 / 38 | 580 / 562 | 2190 / 2142 | 52 | 45 | 0/30 | 38/51 |
| 1000 guard | Frame | 120 / 93 | 669 / 626 | 2092 / 2058 | 62 | 42 | 0/29 | 47/52 |
| 1000 guard | Wake | 68 / 46 | 777 / 733 | 475 / 468 | 42 | 37 | 4/30 | 51/62 |

The continuous Rapier and WebAssembly replay starts from one regional foot per visit. Over 415 closed-door and 325 open-door steps the largest horizontal deviation was 0.358 mm or less. The sender replay isolates acknowledgements with fixed commands and callback order. It shortened 262 of 326 definite pre-cut writes, preserving overlapping commands. The first changed final sequence in each visit appeared 135–272 ms after estimated cut installation. Subsequent gateway arrivals remain fixed in the timing model.

Of 998 recovery samples, the browser was over 10 cm ahead in 128–132 recorded samples and 63–65 projected samples. The count behind rose from 114 to 126, including an increase from 44 to 56 before the first accepted open pose. Only guard Wake changed split cursors. Its recorded receipts were 23 complete, five partial and two unseen. All split states in the other visits were unseen. Delivery of changed payloads and agreement after restoration remain unmeasured.

Next exercise the Rust authority queue in isolation against these receipts. Measure occupancy and service deadlines, and follow changed sender endpoints through the first refill without assigning a recorded delivery to a different offer.

### Checking the Rust authority queue

Regenerate both credit reports and run both Node checks above. Each report now includes integer deadlines and the queue depth immediately before each admission. Run the synthetic boundary case and the local capture test together from the repository root.

```sh
OSAGE_CREDIT_RUNS="$PWD/$runs" cargo test --offline --workspace --exclude osage-client --lib walk_steps::credit -- --include-ignored --nocapture
```

The [Rust replay](../../../knowledge/oracles/walk-authority-credit.md) rebuilds the captured strides and calls the existing authority's receive and single-step methods on a flat grid. It tracks the next deadline independently of the Python credit accumulator. There are 84 cases across six visits, seven delays and two bounds per endpoint. They exercise 8,406 packet receipts and 10,684 movement deadlines, counting repeated scenarios. Peak occupancy after admission stayed constant across the delays and bounds within each visit. The queue was empty just before each first refill.

The sender check continues from the first changed endpoint through that refill. Hold the original callback order and writer capacity samples fixed. Fill the projected history with the held forward command before the next acknowledgement. The additional commands remain beyond all prefixes used here. On the recorded gateway clock, the next receipt after the first changed endpoint is the refill. Check every original write with the right endpoint early enough to explain that receipt, including settled retries. Compare the projected range at the same sender cycle. No delivery time is assigned to a changed offer.

| Turn (ms) | Clock | Peak queued | Extra held steps | Next needed | Refill end | Candidates | Identical | Shorter with same end | Changed end |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | Frame | 24 | 2 | 5641 | 5664 | 4 | 4 | 0 | 0 |
| 0 | Wake | 24 | 3 | 5621 | 5644 | 2 | 2 | 0 | 0 |
| 1000 | Frame | 20 | 1 | 5739 | 5757 | 13 | 0 | 1 | 12 |
| 1000 | Wake | 24 | 1 | 5634 | 5657 | 4 | 4 | 0 | 0 |
| 1000 guard | Frame | 20 | 3 | 5622 | 5631 | 11 | 0 | 1 | 10 |
| 1000 guard | Wake | 24 | 2 | 5802 | 5825 | 3 | 3 | 0 | 0 |

All 37 projected ranges cover the next needed command. In the two settled Frame visits none of the original candidates retains its full range. The changed endpoints advance to 5758 in the matrix and 5633 or 5634 in the guard pair. The original visits reached agreement 1.15–3.23 s after restoration. The original split receipts and continuous physical replay above remain the controls. The new queue test cannot establish when a changed datagram reaches the region or when the page agrees again.

Keep the live paired schedule. The next experiment needs independent delivery for projected offers and a return path for acknowledgements so that altered packet ranges can change the next callback and drain decision.

### Walking with independent simulated delivery

Use the credit reports and assets above. Run the [transport oracle](../../../knowledge/oracles/walk-transport.md) from the repository root with absolute paths so the child process can resolve them from the world crate.

```sh
export OSAGE_CREDIT_RUNS="$(realpath "$runs")"
export OSAGE_WALK_MANIFEST="$(realpath "$manifest")"
export OSAGE_WALK_WASM="$(realpath "$wasm")"
cargo test --offline --workspace --exclude osage-client --lib walk_steps::credit -- --include-ignored --nocapture
```

The test writes `transport.json` in the capture directory. The six starts supply the initial regional foot, forward heading, actor, door geometry and physical checks. Reset numbering and start with empty queues. Use the actual browser sender, Rapier contact mesh and Wasm leaf against a Rust authority on a flat patch at the starting height with the same leaf. In each of 72 cases the first near-contact position and travel at the closed leaf matched the capture within 1 mm. These checks distinguish the original 12 mm contact tolerance from the subsequent stop at the panel.

Time is integer in units of 1/60 ms. Sample forward at 60 Hz through 4 s, then keep offering the pending prefix through 5.5 s. Compare two service opportunities at each 30 Hz publication with the elapsed 60 Hz budget capped at two steps. The sender sees positive writer capacity. Each offer has its own delivery decision. Add seven times the one-based offer number modulo 11 ms to the one-way base delay and drop every seventeenth offer. Interrupt both directions at 1.1 s, discard traffic in flight and restore at 2.5 s. Open the authority door at 1.8 s. Deliver the reliable revision independently at restoration plus the base delay and 4 ms.

Publish two datagrams per tick. For part one or two, add (three times the tick plus seven times the part number) modulo 13 ms to the base delay. Lose the first part every eleventh tick and the second every thirteenth tick. Place the walking pose in each part in separate runs. Each component is complete in its own datagram, as in [the server splitter](../../../crates/osage-server/src/webtransport.rs). At a time tie the pre-scheduled publication precedes a new packet receipt. Count the first 30 publications from restoration. Each run saw 24 complete and six partial ticks. Three of the partial ticks delivered a walking pose. No state sent during the outage arrived. The offer times and ranges differed between service modes in all 36 comparisons.

Sample horizontal error every millisecond before interruption and from restoration to key release. The table gives p95 ranges in cm over six starts and both pose placements. The recovery column uses the production predictor with its original per-input panel history. Three independent views change only the presented foot while draining after receipt of the opening. Hold uses the latest authoritative pose. Full replays every outstanding command with the open panel. Timed replays at most the admitted prefix and at most one step per complete 1/60 s since pose preparation. Refresh each view at pose receipts and input ticks. No view changes sender history or the authority. The last two columns separate the timed view during drain from normal prediction after release of the input window.

| Base delay (ms) | Service | Before | Recovery | Hold | Full | Timed | Timed during drain | After drain |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 | Paired | 7.0 | 58.3–63.0 | 9.3 | 91.0 | 9.3 | 2.3 | 9.3 |
| 20 | Credit | 4.7 | 60.6 | 9.3 | 93.3 | 4.7 | 2.3–2.4 | 4.7 |
| 40 | Paired | 11.7 | 53.6 | 11.7 | 91.0 | 11.7 | 4.7–9.3 | 11.7 |
| 40 | Credit | 7.0 | 51.3 | 11.7 | 88.6 | 7.0–9.3 | 7.0–11.7 | 7.0 |
| 80 | Paired | 16.3 | 42.0–46.6 | 18.7 | 88.6 | 18.7 | 9.3–14.0 | 18.7 |
| 80 | Credit | 14.0 | 42.0 | 16.3–18.7 | 84.0 | 14.0 | 11.7–16.3 | 14.0 |

The walker crossed 225–333 ms after restoration and resumed sampling 789–856 ms after restoration. All 141–153 generated commands per run were applied. A matching pose with an empty history arrived 53–222 ms after key release. With the original predictor all 72 recovery p95 values exceeded 10 cm. The timed view met 10 cm in 36 cases. Perturbing pose age by −20, −10, −1, +1, +10 or +20 ms left the same overall pass set. At 40 ms the credit schedule passed all twelve full recovery intervals but missed the target during drain alone for one pose placement.

These results depend on synthetic delivery, regular sampling and a known preparation clock. They do not measure writer backpressure, live wakeup cost or visible frame pacing. Keep the paired live service. Next test an admission-bounded view on captured pose and frame times, including missing admission hints, closure and authority changes. Measure frame-to-frame displacement as well as time-aligned error, and retain the uninterrupted sender as a control.

### Projecting admitted inputs on recorded frames

Regenerate both credit reports with the commands in [the elapsed service section](#walking-service-with-elapsed-simulation-credit). Use their `recorded_path` timelines for the comparison. Every movement time and foot comes from the original regional log, including both substeps of a tick.

```sh
node --test "$route/check-walk-drain-view.mjs" "$route/check-door-network-observer.mjs"
node "$route/check-walk-starts.mjs" "$manifest" "$wasm" "$runs" --frames >"$runs/frame-view.json"
```

The [view](../../../knowledge/algorithms/walk-drain-view.md) runs only in the offline replays. Reconstruct the 48 pending commands at saturation, the production predictor, each accepted or ignored pose and the original door observation through key release. Verify the input window, every sent prefix and every deferred call. The six traces reproduced the captured horizontal foot after every numbered step and pose callback, with 1,174 sender calls and 304 writes. None changed its sampled command range. The independent capsule prepared 82 paths against the observed opening under the original owner epoch. Reject missing or inconsistent admission, stale poses, a changed controller, missing panel history, closure, another revision or an authority change.

Use the actual draw starts from restoration through key release. The six captures predate display sampling. Estimate the decay of the predictor's correction offset from draw-start intervals, beginning with zero offset at saturation, more than 1.3 s before restoration. The page observer now copies the display interval, returned foot and predictor event ordinal into `walkDisplays`. On captures with this field the replay uses the recorded interval and checks the returned foot within 1 mm. These positions describe the point supplied to drawing. They do not measure screen presentation.

For each draw sample every integer microsecond in the outward-rounded host-minus-browser clock interval. Use that same offset for pose age, the regional foot and both ends of a displacement. Keep the per-draw minimum and maximum, then take the nearest-rank p95 of each series. This encloses the sampled offsets and can be wider than a single constant-offset result. Only include draws definitely at or after restoration. Of 417 draws, 362 occurred while draining and 55 after sampling resumed. The timed view was eligible on 103 draws. It returns to the ordinary display immediately on release.

The table reports horizontal p95 in cm. Physical uses the predictor before display smoothing. Display estimates the point drawn. Timed shows as many admitted steps as elapsed pose age permits. Limited also caps displacement at one correction step beyond nominal travel on each eligible draw. The last two columns use the ordinary display after release and the timed view over the entire recovery respectively.

| Turn (ms) | Clock | Drain draws / eligible | Physical | Display | Timed | Limited | After drain | Timed overall |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | Frame | 64 / 19 | 30.3 | 27.5 | 14.0 | 14.0 | 11.6 | 14.0 |
| 0 | Wake | 74 / 16 | 25.7 | 29.4 | 7.0 | 14.0 | 16.3 | 16.3 |
| 1000 | Frame | 76 / 19 | 35.0 | 21.4 | 7.0–9.3 | 14.0 | 11.6 | 11.6 |
| 1000 | Wake | 68 / 18 | 35.0 | 23.3 | 9.3 | 16.3 | 11.6 | 9.3–11.6 |
| 1000 guard | Frame | 52 / 14 | 25.7 | 32.2 | 14.0 | 16.3 | 16.3 | 16.3 |
| 1000 guard | Wake | 28 / 17 | 35.0 | 28.8 | 16.3–18.7 | 18.7 | 9.2 | 16.3–18.7 |

For the displacement control, allow one 1.4 m/s step per started 1/60 s of draw spacing. Report the maximum movement in cm and, separately, the maximum excess beyond that allowance. The maxima can come from different frames. The limited control interpolates on the straight level return only. It never writes to the predictor or carries a correction into a new authority or panel state.

| Turn (ms) | Clock | Display max | Timed max | Limited max | Display excess | Timed excess | Limited excess |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | Frame | 24.2 | 28.0 | 16.3 | 19.6 | 18.7 | 2.3 |
| 0 | Wake | 21.1 | 28.0 | 11.7 | 16.4 | 18.6 | 2.3 |
| 1000 | Frame | 29.5 | 32.7 | 11.7 | 22.5 | 23.3 | 2.3 |
| 1000 | Wake | 47.1 | 32.7 | 14.0 | 37.8 | 23.3 | 2.3 |
| 1000 guard | Frame | 33.8 | 23.3 | 14.0 | 22.1 | 16.3 | 2.3 |
| 1000 guard | Wake | 30.8 | 32.7 | 14.0 | 23.8 | 21.0 | 2.3 |

The timed view met 10 cm during drain on three visits and on no complete recovery under the upper clock bound. The limited view missed on all six drains. Its maximum excess after release was 0.3 cm including the transition. Keep the browser and live service unchanged. Separate waiting for the first usable open pose from corrections between later poses and from prediction lead once sampling resumes before choosing another display rule.

### Where the recorded frame errors occur

On the same six visits, split the timed results at the first eligible draw and the acknowledgement that releases the window. An updated draw uses a different accepted path from the previous eligible draw. An intervening draw reuses the same path. Count directional errors along the held input heading and take the largest displacement beyond nominal travel for each group.

| Draws | Count | Over 10 cm | Ahead over 10 cm | Behind over 10 cm | Max excess (cm) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Waiting for the first usable path | 259 | 15 | 0 | 15 | 0.0 |
| First eligible draw | 6 | 0 | 0 | 0 | 23.3 |
| Updated path | 57 | 2 | 0 | 2 | 11.7 |
| Between updates | 40 | 2 | 0 | 2 | 0.0 |
| After release | 55 | 25–27 | 25–27 | 0 | 0.3 |

Give every eligible draw zero error to obtain an optimistic lower bound on errors outside the projection. With the one-step correction limit, also accumulate the allowed displacement from the last unchanged foot through each eligible draw. The positive remainder of the distance from that foot to the current regional position after subtracting this budget bounds the error from below. This allows perfect knowledge of the destination and ignores intervening collisions. The first eligible draw in every visit is already beyond 10 cm under that limit.

| Turn (ms) | Clock | Allowed over 10 cm at p95 | Outside projection | Lower bound with displacement limit |
| ---: | --- | ---: | ---: | ---: |
| 0 | Frame | 3 | 4 | 6 |
| 0 | Wake | 4 | 14 | 16–17 |
| 1000 | Frame | 4 | 5–6 | 7–8 |
| 1000 | Wake | 3 | 3–4 | 6–7 |
| 1000 guard | Frame | 3 | 12 | 15 |
| 1000 guard | Wake | 1 | 2 | 5 |

In five visits the fixed draws alone exceed the p95 allowance at both clock bounds. The sixth depends on clock alignment. Any further comparison must include the first newly sampled inputs after release. Preserve current local control and measure how much of the observed lead comes from bursts of input, waiting for admission and waiting for regional service.

### The first steps after drain release

Regenerate the two credit reports and run the [recorded frame check](#projecting-admitted-inputs-on-recorded-frames). The reducer includes `restart_timeline` and the frame replay writes a `restart` report for each visit. The [transport matrix](#walking-with-independent-simulated-delivery) also checks the streaming implementation.

```sh
node --test "$route/check-walk-restart.mjs"
node "$route/check-walk-starts.mjs" "$manifest" "$wasm" "$runs" --frames >"$runs/frame-view.json"
```

Trace all 107 fresh moving commands through the last forward input. Check that the first covering offer belongs to the cycle that sampled each command. Keep both possible and certain gateway reception times across compatible offers. These bounds coincided on every fresh command. Use the door movement time for application. The input queue confirmation followed it by 19–93 microseconds. Across commands, sample completion to first offer took 0.2–9.0 ms, offer to gateway 30.4–52.4 ms including clock uncertainty, gateway to admission 1.2–35.3 ms and admission to movement 0.9–72.9 ms.

For each leading draw find the first sampled regional successor that would bring the displayed foot within 10 cm. Locate that command at the draw timestamp for every clock offset. A waiting command could still need another service opportunity even if its packet arrived immediately. The categories describe location and do not establish the gain from removing a delay.

| Turn (ms) | Clock | New commands | First batch | First sample / draw after drain (ms) | In transit | At gateway | Admitted |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | Frame | 19 | 2 | 24 / 33 | 0 | 1 | 1 |
| 0 | Wake | 26 | 3 | 46 / 54 | 1 | 4 | 6 |
| 1000 | Frame | 14 | 1 | 28 / 41 | 0 | 0 | 2–3 |
| 1000 | Wake | 12 | 2 | 16 / 34 | 0 | 1 | 0–1 |
| 1000 guard | Frame | 25 | 3 | 30 / 44 | 1 | 2 | 6 |
| 1000 guard | Wake | 11 | 1 | 17 / 44 | 0 | 0 | 0 |

All 25–27 necessary commands had been offered. Of the 27 possibly leading draws, nine followed a multi-command sampling cycle. On 25 the local count exceeded one immediate step plus the whole 60 Hz intervals since the first fresh sample. This includes the accumulated effect of earlier bursts.

For the [restart view](../../../knowledge/algorithms/walk-restart-view.md), use a display cursor with a floor at the acknowledged count and at the sampled count minus four. Never exceed the number of sampled steps. Show the first step immediately and count elapsed time from that sample. With one initial step of credit, 6–10 resumed draws still exceeded 10 cm. Holding back one interval brought that count to zero. Holding back two or three intervals also passed but repeated the displayed sequence on five draws each. At a regular 60 Hz, holding one interval repeats the first position once. Showing half the second stride on that interval gives two successive half-strides at the same final time.

The streaming view keeps only four movement deltas and removes the deferred portion from the smoothed point. The full-history replay independently checks each resulting position within one micrometre. It also checks 43 additional sender calls and their writes from key release through the last moving acknowledgement. The table shows p95 horizontal error in cm and times relative to key release. Combined uses the timed drain view followed by the split second stride. The first draw with movement is unchanged. The last displayed movement reaches the same final foot within 0.55 mm before the last moving acknowledgement in each case.

| Turn (ms) | Clock | Ordinary after drain | Restart after drain | Combined recovery | Last movement drawn (ms) | Last movement acknowledged (ms) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 0 | Frame | 11.6 | 7.0 | 14.0 | 33 | 230 |
| 0 | Wake | 16.3 | 9.3 | 9.3 | 55 | 199 |
| 1000 | Frame | 11.6 | 9.3 | 7.0–9.3 | 48 | 156 |
| 1000 | Wake | 11.6 | 7.0 | 9.3 | 81 | 152 |
| 1000 guard | Frame | 16.3 | 9.3 | 14.0 | 4 | 141 |
| 1000 guard | Wake | 9.2 | 4.6 | 16.3–18.7 | 31 | 139 |

All 55 resumed draws met 10 cm. Three complete recoveries met that target. The original sender, physical samples and acknowledgement sequence stayed unchanged. Retain the draw-start approximation for the historical display clock. These results concern a straight, level passage with a stable open revision and contain no live presentation measurement.

In the 72 independent simulations all original offer digests, travel, split receipts and agreement times stayed identical. At 40 ms base delay, the combined recovery p95 was 9.3 cm with paired service and 7.0 cm with elapsed credit. At 80 ms it remained 16.3 and 11.7 cm respectively. Keep the live schedule unchanged. The remaining recorded misses occur during drain, where the wait for a usable pose and the size of the first correction constrain presentation.

## Waiting for the first usable open pose

Run the same six `--frames` visits. In `arrival.draws`, keep each draw through first use, with the reliable revision, applied sequence, last callback and hint, matching walker read and other reads from its split tick. Timestamps named `stamp` are predictor Unix microseconds. The callback identifies the walker read retrospectively by connection, tick, preparation time and read index. A different part of the tick supplies no walker evidence.

Of 259 waiting draws, 30 already had the reliable open revision. The last hint before saturation covered one or two pending steps, all before the first regional open step. Every callback from saturation until the first usable pose reported admission equal to its applied sequence, still short of that step. Three draws had another part of the first useful tick. Zero had the walker datagram. Reading it took place 153–299 ms after the open observation. Processing then took 14.9–25.8 ms without an intervening draw. Immediate processing would leave all six first corrections unchanged.

Sweep hypothetical earlier receipt at each draw after both the reliable observation and pose preparation across the entire clock interval. Use only the first pose's projected path until the original first eligible draw. Resume the recorded projection there, including two visits where a second accepted update already superseded the first. Keep regional service, subsequent delivery, the sender and the bounded restart fixed. The earliest candidates ignore transport time and give optimistic limits. The table selects the **latest** draw reaching 10 cm combined p95 over every sampled offset for each remaining miss.

| Visit | Original first jump / p95 (cm) | Read advance with instant processing (ms) | Advance keeping processing (ms) | Remaining send to packet interval (ms) | Earlier jump / excess / p95 (cm) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0 Frame | 28.0 / 14.0 | 21.7 | 47.5 | 16.9–59.8 | 21.0 / 14.0 / 9.3 |
| 1000 guard Frame | 23.3 / 14.0 | 69.9 | 84.8 | 9.5–27.0 | 14.0 / 9.3 / 9.3 |
| 1000 guard Wake | 32.7 / 16.3–18.7 | 54.7 | 74.7 | 24.7–60.1 | 21.0 / 14.0 / 9.3 |

The last column still exceeds one extra walking step on every selected draw. Guard Frame needs two draws of advance. Correcting just one draw earlier leaves 11.7 cm p95. The other part of the split tick had arrived by the selected draw in both Frame cases, and was absent in guard Wake.

Subtract the required advance including processing from both bounds of the measured send to packet interval. Positive residuals show sufficient elapsed time in that interval under fixed downstream delays. They do not establish that the queue can be shortened by this much, or that reordered delivery preserves later receipts. These are offline deadlines using historical draw starts. Keep live service paired.

## Serving the walker before other components

Use the [independent delivery command](#walking-with-independent-simulated-delivery). Keep its 72 unqueued results in `transport.json`. The additional `transport-queue.json` contains 192 runs over six starting feet, two placements of the pose, both service schedules, two delays and four transmission orders or loss controls.

At restoration, hold the first outbound state for five 60 Hz intervals (83.3 ms). This synthetic backlog is near the largest required advance above. Thereafter give each 30 Hz publication two consecutive slots, each large enough for either datagram. Allow a simultaneous publication into the queue before dispatch. Drain the tail after the last publication. Use representative sizes from the six traces. Each run offers 91 walker parts of 647 bytes and 91 other parts of 1,383 bytes, totalling 184,730 bytes after restoration. These sizes describe the state stream only. Recompute client input packets from actual acknowledgements.

Compare FIFO with the [oldest pending walker pose first](../../../knowledge/algorithms/walk-split-queue.md). Jitter and losses follow the original slot, so a change of order can displace a loss. Repeat priority with losses pinned to the original component. In the bounded variant, give the oldest waiting part precedence when its age reaches eight slots (133.3 ms). Keep the reliable revision independent in every run.

Measure the combined timed drain and bounded restart view at 60 Hz from restoration to key release, including samples tied with a receipt after processing all events at that time. In a separate display control permit one extra step of correction beyond one step of walking per draw, starting from the last visible foot before restoration. Check the limit through 5.5 seconds and require agreement within 1 mm at the end. Use straight level travel and exact pose age. This schedule differs from the earlier millisecond sampling and the historical browser draw clock.

Each row covers twelve runs. The first pose must acknowledge a regional step taken after restoration and be accepted while the observed panel is open. The next columns give horizontal recovery p95 before and after the correction limit. The final column counts limited runs within 10 cm.

| Delay (ms) | Service | Order | First pose (ms) | Drawn (cm) | Limited (cm) | Pass |
| ---: | --- | --- | ---: | ---: | ---: | ---: |
| 40 | paired | FIFO | 218–230 | 14.0 | 18.7 | 0 |
| 40 | paired | priority | 158 | 9.3 | 9.3 | 12 |
| 40 | paired | priority, fixed loss | 158–181 | 9.3 | 9.3–14.0 | 6 |
| 40 | paired | bounded | 158 | 9.3 | 9.3 | 12 |
| 40 | credit | FIFO | 218–230 | 18.7 | 23.3 | 0 |
| 40 | credit | priority | 158 | 9.3 | 14.0 | 0 |
| 40 | credit | priority, fixed loss | 158–181 | 9.3–11.7 | 14.0–16.3 | 0 |
| 40 | credit | bounded | 158 | 9.3 | 14.0 | 0 |
| 80 | paired | FIFO | 270–317 | 18.7–23.3 | 23.3–28.0 | 0 |
| 80 | paired | priority | 221 | 16.3 | 16.3 | 0 |
| 80 | paired | priority, fixed loss | 221–234 | 16.3 | 16.3–18.7 | 0 |
| 80 | paired | bounded | 270 | 18.7 | 23.3 | 0 |
| 80 | credit | FIFO | 270–317 | 18.7–25.7 | 23.3–30.3 | 0 |
| 80 | credit | priority | 221 | 14.0 | 16.3 | 0 |
| 80 | credit | priority, fixed loss | 221–234 | 14.0–16.3 | 16.3–18.7 | 0 |
| 80 | credit | bounded | 270 | 18.7 | 23.3 | 0 |

FIFO waits were 83.3 or 100 ms depending on placement. Priority reduced pose wait p95 to 16.7 ms and raised sibling wait p95 to 183.3 ms. The age limit gave 50 and 133.3 ms respectively. All schedules lost 16 datagrams. FIFO and fixed loss lost nine poses and seven siblings or the reverse. Priority and bounded service lost eight of each. In the first 30 ticks strict priority delivered 25 complete and five partial ticks with two partial pose receipts, compared with 24, six and three for FIFO.

Restoration starts at tick 75. At 40 ms with paired service, strict priority lost its first pose at tick 79. Pinning losses to the first part dropped tick 77, delaying the first usable pose from 158 to 181 ms and raising limited p95 to 14.0 cm. With the pose in the second part the first loss was tick 78 and all six starts passed. The bounded schedule also lost tick 78. At 80 ms that schedule first delivered a usable pose at 270 ms, 49 ms behind strict priority.

All 144 reordered runs changed the input offer digest relative to their FIFO control. For paired service at 40 ms, FIFO generated 142–143 commands, strict priority 148 and bounded priority 144. Sampling resumed at 892–916, 807 and 869 ms respectively. Final agreement followed release by 199–210, 114 and 199 ms. Every command was applied. All 72 original reports remained byte-identical.

Keep live service paired. The bounded schedule retains the 40 ms result for this loss phase while reducing the delay imposed on other state. Test sensitivity to individual losses near the first moving pose. A slot can carry either part regardless of size, with no serialization or congestion feedback. These timings do not establish achievable queue savings on a live connection.

## Moving one pose loss across restoration

Keep the three exported paths from [independent delivery](#walking-with-independent-simulated-delivery) and its original `transport-queue.json`. Use the live paired service schedule inside the offline authority. From the repository root run

```sh
OSAGE_WALK_LOSS_SWEEP=1 cargo test --offline --workspace --exclude osage-client --lib walk_steps::credit -- --include-ignored --nocapture
OSAGE_WALK_LOSS_SWEEP=latest cargo test --offline --workspace --exclude osage-client --lib walk_steps::credit -- --include-ignored --nocapture
node worlds/ville-paris/visit/route/check-walk-loss.mjs "$OSAGE_CREDIT_RUNS" > "$OSAGE_CREDIT_RUNS/transport-loss-summary.json"
```

The first invocation writes `transport-loss.json` for strict and bounded priority. The second writes `transport-latest.json` for bounded priority with replacement. Each policy covers six starts, both walker placements, 40 and 80 ms one-way base delay, and nine loss cases. Pin losses to their original components except for the walker over publications 75–82. Deliver every transmitted pose in this interval for the control. Then lose one selected pose in each separate run. Jitter remains attached to the transmission slot. Recompute the sender, admission and movement on every run.

The replacement control retains only the newest pending cumulative pose. The simulated part contains no other components. Never apply this assumption to an unexamined split datagram. In the five-slot initial backlog, ticks 75 and 76 are superseded before dispatch. Their 1,294 bytes remain in offered totals and two slots go unused. A loss selected on either superseded tick has no packet to drop. The other 91 parts remain scheduled and keep their original losses.

The error interval contains 90 draws. At most four may exceed 10 cm for nearest-rank p95 to pass. Freeze all draws before the first received moving pose. For each later draw, subtract the cumulative reach at two steps per draw from the distance between that last fixed foot and the regional target. Clamp at zero. A floor above target rules out any display-only correction starting at this receipt under the same travel allowance.

The sender offered its first recovery packet at restoration. It reached the authority after 45 or 85 ms. Service waited another 21.7 or 15 ms respectively. The regional step and publication coincided at tick 77 (66.7 ms after restoration) or 78 (100 ms). Losing this publication adds 33.3 ms before another moving pose is published. The queue delay of that replacement can differ. The following table compares the control with loss of that first moving publication. Each row represents twelve runs. All times are milliseconds. Misses count draws over 10 cm before receipt, during the remaining drain and after sampling resumes, using the original one-step restart reserve.

| Delay | Queue policy | Lost tick | Queue | Return | Receipt | First draw | Misses by phase | Floor / measured p95 (cm) |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 40 | strict | none | 50 | 41 | 157.7 | 166.7 | 2 / 1 / 0 | 9.3 / 9.3 |
| 40 | strict | 77 | 33.3 | 48 | 181.3 | 183.3 | 3 / 2 / 0 | 14.0 / 14.0 |
| 40 | bounded | none | 50 | 41 | 157.7 | 166.7 | 2 / 1 / 0 | 9.3 / 9.3 |
| 40 | bounded | 77 | 50 | 44 | 194.0 | 200.0 | 4 / 3 / 0 | 14.0 / 14.0 |
| 40 | replacement | none | 16.7 | 51 | 134.3 | 150.0 | 1 / 0 / 0 | 9.3 / 9.3 |
| 40 | replacement | 77 | 0 | 45 | 145.0 | 150.0 | 1 / 0 / 0 | 9.3 / 9.3 |
| 80 | strict | none | 33.3 | 88 | 221.3 | 233.3 | 4 / 3 / 34 | 14.0 / 16.3 |
| 80 | strict | 78 | 16.7 | 84 | 234.0 | 250.0 | 5 / 4 / 34 | 18.7 / 18.7 |
| 80 | bounded | none | 50 | 84 | 234.0 | 250.0 | 5 / 4 / 30 | 18.7 / 18.7 |
| 80 | bounded | 78 | 50 | 87 | 270.3 | 283.3 | 7 / 6 / 30 | 23.3 / 23.3 |
| 80 | replacement | none | 0 | 85 | 185.0 | 200.0 | 2 / 1 / 34 | 9.3 / 16.3 |
| 80 | replacement | 78 | 0 | 88 | 221.3 | 233.3 | 4 / 3 / 34 | 14.0 / 16.3 |

At 40 ms strict and bounded priority each passed 96 of 108 runs, missing only when tick 77 was lost. Replacement passed all 108. Maximum sibling queue wait was 183.3, 133.3 and 116.7 ms respectively. At 80 ms all runs missed with the original restart reserve. Under replacement, loss of tick 78 alone made seven misses unavoidable. Without that loss just three were unavoidable. Most excess errors came after drain release.

### Restart after replacing queued poses

Compare the [restart view](../../../knowledge/algorithms/walk-restart-view.md) with one through four steps of reserve on the same packet history. Show the first step immediately, then advance by half a stride per interval until the reserve is accumulated. Continue at full speed. Always show acknowledged movement. Retain the same two-step maximum travel per draw. The table gives results for the 108 replacement runs per delay. The last column measures when the displayed foot first comes within 1 mm of the final region position after key release.

| Reserve (steps) | 40 ms passes | 80 ms passes | 80 ms p95 (cm) | Resumed misses per 80 ms run | Final foot after release (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 108 | 0 | 16.3 | 34 | unmeasured |
| 2 | 108 | 0 | 14.0 | 32 | 33.3 |
| 3 | 108 | 0 | 11.7–14.0 | 15 | 50.0 |
| 4 | 108 | 96 | 9.3–14.0 | 0 | 66.7 |

All larger reserves retained the first movement and reached the final foot by the original acknowledgement. Four steps slow the first eight intervals after the initial step. Keep the one-step default. The remaining twelve misses with four steps all lost tick 78 and reached the 14.0 cm floor. Further changes after restart cannot recover those draws.

The 24 strict runs with the original first loss matched the earlier fixed-loss results, including the offer digests. The 432 strict and bounded runs reproduced byte for byte. The 216 replacement runs retained all original metrics when adding the reserve comparisons. The schedules assume one selected early walker loss, fixed later component losses and no extra bytes for other content in a walker datagram. These results establish neither a live replacement rule nor an acceptable delay for stopping.

## Reusing a superseded pose

Use the paths exported for [independent delivery](#walking-with-independent-simulated-delivery). Run the paired service schedule with replacement and the eight-slot bound. From the repository root run

```sh
for mode in single repeat align jitter; do
  OSAGE_WALK_LOSS_SWEEP="$mode" cargo test --offline --workspace --exclude osage-client --lib walk_steps::credit -- --include-ignored --nocapture || break
done
node worlds/ville-paris/visit/route/check-walk-repeat.mjs "$OSAGE_CREDIT_RUNS" > "$OSAGE_CREDIT_RUNS/transport-repeat-summary.json"
```

The [queue](../../../knowledge/algorithms/walk-split-queue.md) compares publication history available at the sender. After two stationary publications, mark movement when the applied sequence advances and the horizontal foot moves more than 1 mm. At most once per queue, keep a copy for the immediately following slot if an earlier superseded walker part has freed enough payload budget. Cancel it for a newer walker pose or a sibling at its age limit. This decision uses neither delivery feedback nor a forecast of the next loss. The receiver reconciles a tick only once. If only the copy arrives, compute pose age from the original publication.

Place losses on transmission slots rather than individual components. The first six slots after the backlog are 155–160, starting 83.3 ms after restoration and spaced by 1/60 s. Use a control without loss in these slots, six single losses and five adjacent pairs. Keep the ordinary slot loss pattern afterwards. Compare the same occupied slots and separately count losses at the tail if the extra transmission leaves fewer idle slots. Recompute client offers and all later regional steps. Each of the three schedules covers twelve loss patterns, two delays, six starts and both pose placements. The 156 additional jitter runs lose slot 156 at 80 ms and vary just the copy's return jitter in millisecond steps from 0 to 12.

The `single` control sends each surviving pose once. The `repeat` treatment permits a copy and continues to serve the freshest pending pose up to the eight-slot limit. The `align` treatment also serves a sibling in the first available odd slot after the copy. The next publication can then replace the queued walker part. This treatment uses the known alternating slot phase of the experiment.

At 40 ms the first moving pose is tick 77 in slot 155. A fresher pose becomes available in slot 156, cancelling the copy. At 80 ms the first moving pose is tick 78 in slot 156. Slot 157 carries its copy. The original part of tick 75 for the other components must then leave at its deadline in slot 158. With alignment, slot 159 carries the other part of tick 76. Tick 80 supersedes the pending walker pose of tick 79. This restores the original schedule from slot 159 onward.

The original 182 slots allow 184,730 bytes of state payload. The control transmits 183,436 bytes including lost parts. Repeating at 80 ms uses 184,083 bytes. Alignment reduces this to 183,436 by omitting one more cumulative pose. These totals exclude input and transport headers. Every run retains all 91 sibling transmissions.

When only slot 156 is lost at 80 ms, the copy leaves 116.7 ms after restoration. With the ordinary 1 ms slot jitter it arrives at 197.7 ms and can affect the draw at 200 ms. Jitter from 0 to 3 ms preserved that draw in all twelve trials per setting. With 4–12 ms the first correction moved to 216.7 ms. Three waiting draws and two subsequent draws were then unavoidably over 10 cm. Combined p95 with four steps of restart reserve rose from 9.3 to 14.0 cm. These are deterministic clock offsets, with no browser callback cost.

Each row below covers 144 trials including the no-loss control. Use one step of restart reserve at 40 ms and four at 80 ms. At 80 ms no trial met 10 cm with smaller reserves. A delayed sibling is counted against the same publication in the single-send control. Agreement requires an empty input history and final foot error under 1 mm.

| Delay (ms) | Schedule | Within 10 cm | Delayed siblings per trial | Changed input offer digests | Agreement after release (ms) |
| ---: | --- | ---: | ---: | ---: | ---: |
| 40 | all three, each | 132 | 0 | 0 | 113.7 |
| 80 | single | 108 | 0 | 0 | 213.3 |
| 80 | repeat | 132 | 91 | 144 | 239.0 |
| 80 | align | 132 | 1 | 108 | 213.3 |

At 40 ms all single losses passed. Losing both slots 155 and 156 removed the first two moving poses and gave 14.0 cm p95. At 80 ms the single-send misses were slot 156 alone and the pairs 155–156 and 156–157. In each repeat treatment the copy delivered the first usable pose in 24 trials. In 84 others it arrived after an accepted original and was ignored. The remaining 36 lost the copy. Neither treatment reconciled the same tick twice.

The repeat displaced every sibling by one slot, moved losses between components and exposed an extra lost tail slot. With no early loss the sibling loss count rose from seven to eight. Alignment delayed only the sibling from tick 75. It preserved the original occupied slot count and all later sibling dispatch times. A loss can still move to or from the delayed sibling. The first six slots determine these early losses and provide no estimate of their frequency on a live path.

The remaining 80 ms misses all lost slots 156 and 157 together. Without a repeat the next moving receipt was at 221.3 ms and p95 was 14.0 cm. Repetition delayed the next receipt to 234.0 ms and alignment to 257.7 ms. Both reached 18.7 cm p95. The improvement in the number of passes comes with worse errors in this burst case. Keep the paired live service unchanged.

The [server splitter](../../../crates/osage-server/src/webtransport.rs) packs components in order up to the size limit. A walker part in this simulation stands for an independently replaceable value. Its 647-byte allowance does not prove a real datagram contains only a walker. Before using these savings, exercise the encoder with mixed components and count the bytes and slots that can actually be recovered without losing unrelated updates.

## A repeat in encoded Paris state

Run the [encoder test](../../paris/server/tests/walk_split_budget.rs) with the local manifest whose SHA-256 is `2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432`. The test verifies both walk assets. Omit `--include-ignored` for the self-contained controls.

```sh
export OSAGE_WALK_MANIFEST="$PWD/bench/out/agent-roadmap/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json"
cargo test --offline --workspace --exclude osage-client --test walk_split_budget -- --include-ignored --nocapture
node --test worlds/ville-paris/visit/route/check-walk-send-window.mjs
```

One player with admission hints sends 24 commands, waits two regional ticks after application and restarts with two commands. Compare three windows ending at movement onset, continued motion and restart. Re-encode the two preceding states without just this player's walking acknowledgements, assuming both states are still held. Count bytes inside encoded server messages, before QUIC framing. Check ordered unrelated updates, oversized stream fallback, tick, preparation time and every datagram limit after each split.

With 0, 16, 24, 32 or 48 patrols on flat ground at 1200 and 1410 bytes, none of the 30 windows freed a slot. The two removals saved 48–50 bytes. A separate copy cost 37 bytes and another slot. A copy in a sibling cost 24 bytes where a sibling existed. The exact-fit control did free a slot when the removed value occupied a whole datagram alone after a full first part.

With 32 Grenelle patrols the two removals saved 58 bytes and freed zero slots. A standalone copy cost 42 bytes. A 29-byte copy fit in the second part at all 211 limits from 1200 to 1410 in all three windows. The first part carried the original. At a 1383-byte limit the two parts measured 1331 and 574 bytes. This fixture uses one player, low counters and no door.

The six historical frame and wake traces carried parts of 1383 and 647 bytes. In the admission matrix, `repeat_window` uses the first regional movement tick, regardless of which pose the browser received first. All parts of both preceding ticks had already returned successfully from the QUIC send call. The last return preceded movement by 17.139–27.922 ms. The application could reclaim zero bytes from these ticks at movement time. This timing says nothing about wire departure or delivery.

Delivering either part alone to the Rust SDK recovered the same pose. Delivering both in either order emitted two change events. In the [prediction control](route/check-walk-send-window.mjs), a second identical callback after a targeted offer preserved the predicted position, pending commands and unconditional recovery prefix. It did not trigger an extra pacing adjustment. This calls the predictor directly without a browser transport.

### Paying in advance with an idle reminder

Omitting the second of two identical acknowledgements before restart saves enough to copy the next moving pose in this fixture. A changed admission hint disqualifies a reminder even at the same foot position. In natural order the copy fit directly at all 211 Grenelle limits. In a control with the pose sorted last, only 105 limits allowed direct insertion. Splitting again with the copy first covered the other 106 by shifting unrelated values across the cut, changing their exposure to loss.

On flat ground with 32 patrols and a 1200-byte limit, keep unrelated components in their original slots. Start the SDK at applied command 22. Send command 24's final pose, two idle reminders and the restart at 26, with two parts each. Compare the original with exchanging just the last reminder for a restart copy. Replay all 256 loss masks in slot order with the same losses on both schedules.

* Before restart, 32 masks leave the modified receiver at 22 instead of 24. Both earlier reports were lost and the omitted reminder would have arrived.
* After restart, 64 masks advance further with the copy. Eight still lag at 22 instead of 24 because both restart parts were also lost. These counts describe the mask space and carry no probability weights.

Keep the paired service unchanged. A useful next control keeps all reminders and charges the extra encoded bytes explicitly. Check whether a copy that fits without moving any other component arrives in time under a byte rate limit, including correlated losses.

### Charging a copy against the byte rate

The same Grenelle test keeps all reminders. Start with an empty FIFO at preparation of the first moving state. Offer three consecutive moving ticks at 30 Hz with a 1383-byte limit. Add the pose only to the second part of the first tick. Keep every other value in place. Serialize the actual messages in order, even when lost. Count a success if any moving pose reaches the receiver within 100 ms of the first preparation. This synthetic deadline isolates the final 100 ms of the earlier draw budget. It does not include restoration backlog, QUIC overhead, client processing or rendering.

For each rate and one-way propagation time, test the same 48 cases for both schedules. Use 0 through 3 ms of common extra delay with no loss, each single loss and each adjacent pair across six sends. At 80 ms propagation the second moving tick is already too late. For an isolated loss of the first part, the 1934-byte pair needs at least 96,700 bytes/s with zero jitter or 113,765 bytes/s with 3 ms. Check the two thresholds and one byte/s below each with integer clocks.

| Payload rate (bytes/s) | Extra delay of second part (µs, rounded up) | Extra delay of next tick (µs) | Misses at 40 ms, original → copy | Misses at 80 ms, original → copy |
|---:|---:|---:|---:|---:|
| 57,150 | 508 | 508 | 0 → 1 | 48 → 48 |
| 60,000 | 484 | 0 | 0 → 0 | 48 → 48 |
| 80,000 | 363 | 0 | 0 → 0 | 8 → 8 |
| 96,000 | 303 | 0 | 0 → 0 | 8 → 8 |
| 98,000 | 296 | 0 | 0 → 0 | 8 → 7 |
| 100,000 | 290 | 0 | 0 → 0 | 8 → 7 |
| 120,000 | 242 | 0 | 0 → 0 | 8 → 4 |

At 57,150 bytes/s the baseline consumes a full tick. Losing both first parts at 40 ms propagation and 3 ms jitter leaves the next pose just inside the deadline without the copy and just outside with it. At 120,000 bytes/s all four remaining 80 ms misses lose the original and copy together. The sender would need a causal estimate of available capacity and current queue delay before using such a threshold.

### A queued pair under changing service rates

Run the [same Grenelle test](#a-repeat-in-encoded-paris-state) and inspect the `FIFO` lines. The [byte queue](../../../knowledge/algorithms/walk-byte-service.md) retains all reminders. Start with each integer backlog from 0 to 1905 bytes, the original pair size. Use every combination of prior and subsequent payload rates from 45, 60, 90, 120, 150 and 180 kB/s (decimal). Change rate at publication or 10 ms later and resume the prior rate after one tick. Keep the 12 loss masks and four jitter values above. These 6,587,136 cases per propagation time include repeated constant-rate controls and carry no frequency weighting.

Choose once before varying the rate change, jitter or losses. The sender knows the simulated backlog, prior busy rate, propagation and current pair. The **fits** arm reserves 3 ms of jitter and requires the enlarged pair to drain by the next publication and arrive by 100 ms. **Prior** also skips a copy if the next ordinary pose should arrive by the deadline, estimating its size from the current first part. **Reserve** applies that rule using 75% of the prior rate.

| Propagation | Arm | Copies | Movement misses | Recovered | Newly missed | Sibling late | Later parts late |
|---|---|---:|---:|---:|---:|---:|---:|
| 40 ms | Paired | 0 | 365,076 | 0 | 0 | 0 | 0 |
| 40 ms | Always | 6,587,136 | 246,857 | 119,597 | 1,378 | 10,179 | 33,111 |
| 40 ms | Fits | 3,946,752 | 359,146 | 6,488 | 558 | 0 | 0 |
| 40 ms | Prior or reserve | 0 | 365,076 | 0 | 0 | 0 | 0 |
| 80 ms | Paired | 0 | 4,491,756 | 0 | 0 | 0 | 0 |
| 80 ms | Always | 6,587,136 | 4,389,190 | 102,566 | 0 | 38,925 | 29,612 |
| 80 ms | Fits or prior | 1,066,176 | 4,447,798 | 43,958 | 0 | 10,998 | 1,827 |
| 80 ms | Reserve | 208,512 | 4,479,669 | 12,087 | 0 | 2,097 | 0 |

Movement misses use the first preparation as origin. The last two columns count delivered datagrams crossing 100 ms of age from their own preparation relative to paired service. Each carries unrelated values. All new movement misses occurred under adjacent losses. Always copying delayed the enlarged sibling and the next tick by up to 645 µs each, rounded up. At 80 ms the reserve arm reduced the maximum next-tick delay to 162 µs.

The reserve still fails when service drops from 180 to 120 kB/s immediately. At 80 ms propagation and 3 ms jitter the path can serve 2040 bytes. The enlarged 1934-byte pair fits with 106 bytes queued. With 107 queued the original pair still fits but the enlarged sibling misses by one byte. Nine of the twelve loss masks deliver that sibling. The [boundary test](../../paris/server/tests/walk_split_budget/service.rs) checks both cases.

### Space before the first movement offer

The admission reports now expose `repeat_window[].before_first_offer`. Use the first part's pre-offer snapshot only. On the first moving tick the six recorded 2030-byte pairs had these margins before record overhead.

| Trace | Available bytes | Change from empty, bytes consumed | Available minus payload, bytes |
|---|---:|---:|---:|
| Now, frame | 5384 | 2776 | 3354 |
| Now, wake | 1872 | 6288 | −158 |
| Settled, frame | 1078 | 7082 | −952 |
| Settled, wake | 1192 | 6968 | −838 |
| Guard, frame | 3288 | 4872 | 1258 |
| Guard, wake | 5384 | 2776 | 3354 |

In three visits even the original pair exceeded the space reported before its first offer. Space can change between calls. All six changes from empty exceed the simulated backlog range, but include internal record costs. They cannot be treated as payload bytes waiting for the link. The reported congestion window and RTT also do not establish the previous busy rate or one-way propagation. Keep paired service. A useful next replay must distinguish pending payload from record costs and allow packet construction or eviction between offers.

### Reconstructing the pending payload

Use the same admission matrix and guard pair reports. The [suffix check](../../../knowledge/algorithms/datagram-pending-suffix.md) estimates a record charge separately on each connection. A charge of 33 bytes matched every positive-space sample through the first movement offer in each trace, including changes in fragment sizes. The first columns use only past observations. The last two use later samples through the first offer of the following tick and its next counter reading.

| Trace | Prefix samples | Pending records | Pending payload (bytes) | Removed records | Minimum discarded |
|---|---:|---:|---:|---:|---:|
| Now, frame | 6603 | 3 | 2677 | 2 | 0 |
| Now, wake | 6583 | 6 | 6090 | 3 | 1 |
| Settled, frame | 6769 | 7 | 6851 | 5 | 2 |
| Settled, wake | 6645 | 7 | 6737 | 4 | 2 |
| Guard, frame | 6609 | 5 | 4707 | 0 | 0 |
| Guard, wake | 6523 | 3 | 2677 | 0 | 0 |

All six fitted payloads exceed the one-pair sweep. Without eviction, even the smallest prefix plus the first 1383-byte fragment requires 4060 bytes of service. At the maximum tested 180,000 bytes/s only 3600 bytes fit in the 20 ms left by 80 ms propagation. This bound applies to the simulated service model. The recordings do not establish that propagation delay or rate. In the three negative-margin traces at least one removal cannot be explained by packet construction under the fitted model. The data do not identify individual discarded packets.

Keep the live service unchanged. Replay these pending suffixes with finite record space, including removal between the two offers. Check whether a copy displaces an older component even when the new pair reaches its deadline.

### Eviction through the first empty queue

Run the [Grenelle encoder test](#a-repeat-in-encoded-paris-state) and regenerate the two admission reports with the original local inputs. From the repository root, with the paths used for the earlier credit replay, run

```sh
python3 worlds/ville-paris/summarize-door-admission.py --frame-matrix "$runs" "$server" "$manifest" "$runs/credit-eviction.json"
python3 worlds/ville-paris/summarize-door-admission.py --frame-pair "$runs/guard/frame-settled" "$server" "$manifest" "$runs/guard/credit-eviction.json"
python3 worlds/ville-paris/test-door-admission-matrix.py
```

All four first-movement acknowledgements with a browser read index point to the 647-byte second part. The other two ticks have no such acknowledgement. Model second-part placement in all six visits. The earlier single-player fixture put the pose first. With two players, remap the identifiers to the frame-now visitor's width, use the observed foot and cursors and place the target pose last. At a 1383-byte limit the encoder produced 1378 and 617 bytes. Prepending the 32-byte copy changed them to 1353 and 674. One 57-byte update for another entity moved to the second part.

Use these deltas as a sensitivity check on the historical 1383 and 647 bytes. Simply adding 32 bytes to the first would exceed the assumed 1410-byte limit by five. Moving 57 bytes across the cut produces 1358 and 704. Neither the displaced component nor the negotiated size limit can be recovered from the queue logs alone.

The [finite replay](../../../knowledge/algorithms/datagram-finite-replay.md) starts at the fitted suffix. Charge 33 bytes per record against 8192 bytes and evict whole oldest records when needed. Allow construction before and after each enqueue, consistent with the separate counter and space readings. Exclude original evictions contradicted by unique browser receipts. Apply the same construction opportunities to the trial. The guarded variant copies only if both enlarged records fit together at the first pre-offer snapshot. The margin below includes both record charges.

| Trace | Offers to empty | Margin (bytes) | Guard copies | Moving part evicted in both layouts | Effect of unconditional copy at construction |
|---|---:|---:|---|---|---|
| Now, frame | 134 | 3288 | Yes | Neither | Unchanged |
| Now, wake | 148 | −224 | No | Neither | Unchanged |
| Settled, frame | 8 | −1018 | No | First | Shifted update survives |
| Settled, wake | 56 | −904 | No | First | Shifted update survives |
| Guard, frame | 82 | 1192 | Yes | Neither | Unchanged |
| Guard, wake | 20 | 3288 | Yes | Second | Pose survives, shifted update lost |

All compatible histories agreed on these masks. No record changed eviction status through the first empty queue. The changed membership of the two parts still matters. The guarded variant retained the one walker gain and the one loss of a shifted component, while skipping both cases that saved that component. A surviving record here reached packet construction. This does not predict arrival or the draw deadline. Keep paired service unchanged.

The next comparison can reverse the order of the two intact offers when the second contains the pose. This preserves membership and payload size. It can change which record is evicted. Check both effects against the same admissible construction schedules.

### Reversing the two intact offers

Regenerate the [admission reports](#eviction-through-the-first-empty-queue) and inspect `finite_replay.reverse` and `finite_replay.reverse_fixed_bytes`. The [Rust SDK check](../../paris/server/tests/walk_split_budget.rs) decodes the same two buffers in both orders. The pose event changes receipt order. The tick, preparation time and final component bytes agree when both arrive.

Keep the second-part placement hypothesis from the four observed acknowledgements. Offer the 647-byte record first and the 1383-byte record second for the first moving tick only. Neither record gains or loses components. Keep original identities throughout, including records already queued. Enumerate the same admissible construction schedules as the [copy replay](../../../knowledge/algorithms/datagram-finite-replay.md). A separate check permits reversal only when the room before the first offer covers the two intact records including both charges.

The first control allows either size at every construction opportunity. Count opportunities from the frame counter just before the first space reading. The sibling is the original 1383-byte record. A dash means eviction before construction.

| Trace | Room after pair (bytes) | Pose rank, original → reversed | Sibling rank, original → reversed | Pose advance at construction (ms) |
|---|---:|---|---|---|
| Now, frame | 3320 | 5 → 4 | 4 → 5 | 0–42.878 |
| Now, wake | −192 | 5 → 4 | 4 → 5 | 0–42.841 |
| Settled, frame | −986 | 5 → — | — → 5 | Lost |
| Settled, wake | −872 | 3 → — | — → 3 | Lost |
| Guard, frame | 1224 | 5 → 4 | 4 → 5 | 40.785–95.660 |
| Guard, wake | 3320 | — → 4 | 4 → — | Recovered |

No other record changed construction rank or eviction status in this control. The room check selects Now frame and both Guard visits. It avoids both pose losses but still exchanges a sibling for the recovered pose. In Guard frame the fourth construction falls 20.272–57.611 ms after preparation and the fifth 98.396–115.932 ms after preparation. In both Now visits the counter sample containing both constructions gives no positive lower bound on their separation.

The second control limits each opportunity to the payload bytes actually constructed there in the original schedule. Unused room expires. A larger head waits and blocks later records. This tests sensitivity to size. The recordings do not establish this ceiling. Count changes through the first original empty snapshot. Extra and spared evictions concern distinct record identities. A change in one direction does not cancel one in the other direction.

| Trace | Extra evictions | Spared evictions | Other records changing rank | Still pending in trial |
|---|---:|---:|---:|---:|
| Now, frame | 1–5 | 0 | 0–4 | 0 |
| Now, wake | 1 | 0 | 0 | 0 |
| Settled, frame | 1 | 1 | 4 | 2 |
| Settled, wake | 3–5 | 1 | 1–4 | 0 |
| Guard, frame | 1–4 | 0 | 0–4 | 0 |
| Guard, wake | 1 | 1 | 0 | 0 |

The pose outcomes agree with the first control. In Now frame and Guard frame the sibling waits until opportunity 6. In Now wake it is evicted. Settled frame is a partial comparison because two records are still queued. Ranges cover all compatible histories. Neither control measures delivery or predicts a draw. Keep the existing paired order.

A useful next control can carry unused room only between consecutive opportunities within a bounded time. Here the smaller first record leaves 736 bytes that would cover the larger second record. Use the counter brackets to distinguish certain, impossible and ambiguous reuse and retain all pending records until the comparison drains.

### How long the reversed pair needs spare capacity

Regenerate the [admission reports](#eviction-through-the-first-empty-queue). The [finite replay](../../../knowledge/algorithms/datagram-finite-replay.md) now reports `reverse_hold` beside `reverse_fixed_bytes`. Keep the original payload ceiling for each construction opportunity. Only sending the 647-byte pose in the original 1383-byte slot can leave 736 bytes for the larger record. Spend them only at the immediately following opportunity for the same pair, provided the larger record is at the head. An intervening enqueue can evict it. Other records cannot use the spare bytes.

Use an inclusive lifetime in integer microseconds. If the two constructions share a counter interval, zero separation remains possible. Zero lifetime therefore differs from the control that always discards unused capacity. The report lists every interval of lifetimes yielding the same possible cases. Use the indices in `profiles[].cases` to retain the joint outcomes, including the records pending at the original drain.

| Visit | Gap consistent with counters | Extra evictions if expired | Extra evictions if reused | Still pending |
|---|---:|---:|---:|---:|
| Now, frame | 0–42.878 ms | 1–5 | 0 | 0 |
| Now, wake | 0–42.841 ms | 1 | 0 | 0 |
| Settled, frame | Unavailable | 1 under either policy | — | 2 |
| Settled, wake | Unavailable | 3–5 under either policy | — | 0 |
| Guard, frame | 40.785–95.660 ms | 1–4 | 0 | 0 |
| Guard, wake | Unavailable | 1 under either policy | — | 0 |

In the three eligible visits the fourth opportunity carries the pose. Reuse at the fifth returns the sibling to the original pose slot and prevents subsequent displacement. One 30 Hz tick cannot guarantee reuse in either Now visit and is too short in Guard frame. A 50 ms lifetime covers both Now visits and leaves Guard frame ambiguous. At 95.660 ms all three qualify. In the other three visits one of the moving parts is evicted before the exchange can complete. At least one extra eviction remains in each, regardless of lifetime.

These bounds describe an offline service model. They do not establish that the transport can transfer unused payload capacity. Retain the original paired order. For further walking work, compare recovery deadlines with the observed second-part pose placement before considering any additional transmission.

### Recovery deadlines for the recorded second part

Use the inbox fixtures, server, manifest, WebAssembly and route from [elapsed simulation credit](#walking-service-with-elapsed-simulation-credit). Keep the original paired order. Use the same input trace, position samples and regional path as the frame replay.

```sh
python3 "$world/summarize-door-admission.py" --frame-matrix "$runs" "$server" "$manifest" "$runs/credit-pose.json"
python3 "$world/summarize-door-admission.py" --frame-pair "$runs/guard/frame-settled" "$server" "$manifest" "$runs/guard/credit-pose.json"
node "$route/check-walk-starts.mjs" "$manifest" "$wasm" "$runs" --pose-deadlines >"$runs/frame-pose.json"
node --test "$route/check-walk-drain-view.mjs"
```

All six first usable acknowledgements matched one 647-byte second offer by tick, preparation time, payload size and browser read index. Two arrived on a later publication than the first moving tick. In Settled wake and Settled frame a newer accepted pose had already replaced that acknowledgement by the first eligible draw. The browser timestamps below refer to the first qualifying receipt, even in those two visits.

| Visit | Ticks after first movement | Send to construction (ms) | Construction to read (ms) | Read to callback (ms) | Callback to eligible draw (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Now wake | 0 | 63.6–134.2 | 0–70.6 | 16.5 | 30.7 |
| Now frame | 0 | 64.4–107.3 | 34.1–78.9 | 25.8 | 3.7 |
| Settled wake | 0 | 103.0–136.1 | 20.7–57.5 | 17.7 | 25.8 |
| Settled frame | 2 | 24.9–59.7 | 30.0–67.6 | 19.1 | 18.1 |
| Guard wake | 1 | 99.4–134.8 | 13.9–51.6 | 20.0 | 3.6 |
| Guard frame | 0 | 94.3–111.8 | 31.1–50.7 | 14.9 | 1.4 |

Construction time is bounded using transport counters and confirmed deliveries. Its uncertainty affects adjacent intervals in opposite directions. Do not sum their upper bounds. The [deadline replay](../../../knowledge/oracles/walk-starts.md#second-part-deadlines) grades the original time-aligned horizontal samples before the cut separately from the projected drain and half-step restart after restoration. These two populations use different sampling events. A visit passes a phase only when its upper p95 bound is at most 10 cm.

| Visit | Before cut p95 (cm) | Recovery p95 (cm) | Advance needed for recovery (ms) | Advance with first correction within one extra step (ms) |
| --- | ---: | ---: | ---: | --- |
| Now wake | 16.33 | 9.31–9.32 | 0 | 85.8, uncertain |
| Now frame | 11.66 | 14.00 | 47.5 | 125.4, short |
| Settled wake | 13.98 | 9.33 | 0 | 171.5, short |
| Settled frame | 13.99–14.00 | 7.00–9.30 | 0 | No candidate |
| Guard wake | 13.99 | 16.33–18.66 | 74.7 | No candidate |
| Guard frame | 16.32 | 14.00 | 84.8 | 107.8, uncertain |

The lower queue bound covers the required advance in all three recovery misses if only the p95 target matters. None has a guaranteed queue budget for the additional first-correction limit. The earlier draw changes only the presentation of the first accepted path. It leaves processing duration, subsequent updates, physical steps and sender decisions fixed. The model establishes no way to recover that time in service. No visit passed the pre-cut target. Keep the paired order and address the lead before interruption separately.

### Recorded draws before the interruption

Run the same `--pose-deadlines` command and inspect `approach_draws`. For the return key press through the last draw strictly before the interruption across the measured clock range, use the completed predictor events at each recorded draw start. All six captures predate `walkDisplays`. This estimates the selected physical foot at a draw and excludes smoothing and screen presentation. It weights draws equally, unlike the numbered samples in the preceding table.

The [bounded approach replay](../../../knowledge/algorithms/walk-approach-draws.md) keeps the first movement visible and hides at most four commands. Try delays from zero to six 60 Hz periods. The event control always presents the latest accepted correction including all pending steps replayed at that callback. The second control resets an independent WebAssembly walker to the confirmed foot, replays the pending path against the same panel and selects a prefix. Its full path must reproduce the recorded predictor within one millimetre. Check first contact using the regional travel audit's 12 mm clearance tolerance.

| Visit | Draws | Zero delay p95 (cm) | Four periods, events (cm) | Four periods, confirmed prefix (cm) | Extra time to contact (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Now wake | 26 | 18.65 | 16.32 | 9.32 | 100.2 |
| Now frame | 27 | 13.99 | 11.66 | 6.99 | 89.3 |
| Settled wake | 24 | 11.66 | 11.66 | 4.66 | 52.3 |
| Settled frame | 29 | 14.00 | 13.99 | 7.00 | 40.9 |
| Guard wake | 32 | 16.31 | 13.99 | 6.98 | 82.7 |
| Guard frame | 21 | 16.32 | 13.99 | 6.99 | 60.1 |

The table uses upper p95 bounds. No event delay passed 10 cm. Rebuilding the prefix passed in four visits at two periods, five at three and all six at four. The first movement draw stayed unchanged. Contact can slip by more than the nominal 66.7 ms because the next draw can be later. The test stops at interruption while the key is held. It cannot establish release latency on an uninterrupted walk. Keep this offline and test contact and release before any live change.

### Uninterrupted contact, release and reversal

Reuse the six trace starts, their manifest and their motion Wasm. With the [transport oracle](../../../knowledge/oracles/walk-transport.md) inputs available, run from the repository root.

```sh
export OSAGE_CREDIT_RUNS="$PWD"/bench/out/agent-roadmap/door-recovery-stages/inbox-cutoff
export OSAGE_WALK_MANIFEST="$(realpath bench/out/agent-roadmap/grenelle-door-acoustics/store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json)"
export OSAGE_WALK_WASM="$PWD"/target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
OSAGE_WALK_TURNS=1 cargo test --offline --workspace --exclude osage-client --lib \
  walk_steps::credit::transport::walking_transport -- --ignored --exact --nocapture
```

Read `transport-turns.json` in the input directory. Cross the starts with 20, 40 and 80 ms one-way latency plus deterministic jitter. Drop every 17th input packet and every 13th pose. Simulate regular 60 Hz draws and paired service at 30 Hz without interruption. Release after 20 forward commands, reverse after 20 in free space or reverse after 65 against the closed door. Both reversals add 18 backward commands. Continue sending pending inputs after release.

All views share the same sender and Rust queue per path. [Prefix selection](../../../knowledge/algorithms/walk-turn-prefix.md) uses a separate capsule. Hold hides up to four commands. Flush shows the whole prefix on the first backward command and at release. Progressive drains two per release draw and skips a stationary tail on reversal. Vary its reserve from one through four steps. Adaptive starts with three and builds up to four only after skipping a stationary tail. Acknowledgements take priority throughout.

For a pass, horizontal error p95 must stay within 10 cm separately on approach and on the backward input interval when present. The table gives passes out of 18 and worst segment p95 in cm. Turn delays count draws until visible backward motion from the first backward command. Settlement counts draws after the first released draw to permanent agreement within 1 mm. Jump measures movement on that first released draw.

| View | Release | Free turn | Door turn | Turn delay free / door | Settlement | Worst release jump (cm) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Immediate | 6 / 16.32 | 6 / 16.37 | 6 / 18.66 | 0 / 0 | 0 | 0.03 |
| Hold | 18 / 6.99 | 18 / 7.03 | 18 / 9.33 | 4 / 4 | 3 | 2.36 |
| Flush | 18 / 6.99 | 12 / 11.66 | 18 / 9.33 | 5 / 0 | 0 | 9.35 |
| Progressive 1 | 12 / 13.99 | 12 / 14.03 | 6 / 16.33 | 1 / 0 | 0 | 2.36 |
| Progressive 2 | 12 / 11.66 | 12 / 11.70 | 12 / 14.00 | 2 / 0 | 0 | 4.69 |
| Progressive 3 | 18 / 9.33 | 18 / 9.37 | 12 / 11.66 | 3 / 0 | 1 | 4.69 |
| Progressive 4 | 18 / 6.99 | 18 / 7.03 | 18 / 9.33 | 4 / 0 | 1 | 4.69 |
| Adaptive | 18 / 9.33 | 18 / 9.37 | 18 / 9.33 | 3 / 0 | 1 | 4.69 |

Three steps failed only on the six returns from the door at 80 ms. This motivated the adaptive variant, evaluated on those same paths. Adaptive reaches the door three draws later than immediate on all 18 approaches, measured within 1 mm of peak regional progress. Reversal at the panel benefits from repeated feet at the same position. In free space, flushing can still show forward movement on the reversal draw. The worst movement over any draw was 4.76 cm with four steps and 4.69 cm with adaptive. These synthetic paths omit irregular draws, live smoothing and user reactions. Keep paired service and test the adaptive rule on independent timings before changing the view.

### Holding the last foot between irregular draws

Use the three exports in [the uninterrupted experiment](#uninterrupted-contact-release-and-reversal) and run from the repository root.

```sh
OSAGE_WALK_TURNS=recorded cargo test --offline --workspace --exclude osage-client --lib \
  walk_steps::credit::transport::walking_transport -- --ignored --exact --nocapture
```

The [replay](route/replay-walk-turns.mjs) writes `transport-recorded.json` and `transport-draws.json` in the input directory. Use the same six verified trace files and door. With zero-based start index i in traversal order, move the initial foot back by 12 + 3i cm. Use 24 + i forward commands in free space or 54 + i at the door. For reversals add 29 − i backward commands. Keep 20, 40 and 80 ms one-way latency, jitter, losses, paired service and sampling unchanged. These are new synthetic paths on the original geometry.

Each of the 54 simulations has one offer digest and one complete regional history. Compare regular draws with four timing windows per path. Start at frame indices floor(q × frame count / 4) for q from zero to three. Align the first draw start with the first sampled command and retain recorded gaps to 1/60 ms precision. At a delayed reversal test the hidden **forward** tail only. Count reserve growth from the first backward command even if several commands fit between draws.

At each draw compare with the current regional foot. Separately sample the last displayed foot against the region every millisecond from the first command until the first release interval begins. Apply both regional moves at a paired tick before measuring. Require nearest-rank p95 at most 10 cm separately on approach and return. A path passes all windows only if every timing window passes. Contact requires a draw within 1 mm of peak regional progress before reversal. Count all draws including the settlement tail. The regular control has one window.

| Adaptive view | Draws | Draw passes | Held passes | Paths passing every held window / 54 | Worst held p95 (cm) | Contacts | Largest jump (cm) | Latest backward motion (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Regular | 5193 | 54/54 | 54/54 | 54 | 9.35 | 18/18 | 4.78 | 50.0 |
| Recorded | 7671 | 215/216 | 172/216 | 13 | 23.33 | 69/72 | 25.67 | 300.2 |
| Fill to 66.7 ms | 8598 | 216/216 | 213/216 | 51 | 11.66 | 72/72 | 9.46 | 141.4 |
| Fill to 50 ms | 9741 | 216/216 | 216/216 | 54 | 9.34 | 72/72 | 7.13 | 116.5 |
| Fill to 41.7 ms | 11559 | 216/216 | 216/216 | 54 | 9.34 | 72/72 | 7.13 | 103.4 |
| Fill to 33.3 ms | 14244 | 216/216 | 216/216 | 54 | 9.34 | 72/72 | 4.80 | 99.8 |

Recorded held passes by window were 13, 51, 54 and 54 out of 54. The first window included a 186.6 ms draw gap. A four-step progressive reserve passed all 216 draw checks but only 165 held checks. As another control, estimate lag from the latest accepted pose as twice its tick capped at the final command count, less the applied sequence. Start with three hidden steps before any pose. Subtract zero through three steps of lead from the estimate and clamp at zero. These controls passed 163, 151, 142 and 142 held checks respectively. This estimate assumes synchronized command and service origins.

The filled schedules insert draws into gaps and the tail while retaining every original timestamp. A 50 ms cap needed 2070 extra draws. It is the loosest passing cap tested. Added draws cost nothing in this simulation. The samples reuse six source captures and model a held foot without live smoothing, presentation latency or changes in user input.

Across the six full captures, count each adjacent pair once. For gaps over 50 ms between draw starts, split each interval using the [frame stamps](route/client.js) into draw duration, draw end to recorded end, recorded end to next entry and next entry to draw start. Totals were 8409.1, 61.1, 30318.8 and 11.3 ms. The interval from recorded end to next entry was largest in 476 of 501 gaps. It includes unmeasured browser and scheduling work. Attribute that interval before attempting a live cadence change.

### Page activity between draws

Reuse the three environment exports for [uninterrupted turns](#uninterrupted-contact-release-and-reversal). Run from the repository root.

```sh
OSAGE_WALK_TURNS=timers cargo test --offline --workspace --exclude osage-client --lib \
  walk_steps::credit::transport::walking_transport -- --ignored --exact --nocapture
```

The [gap audit](../../../knowledge/algorithms/walk-frame-gaps.md) writes per-visit spans and aggregated scores to `transport-gaps.json`. Read individual timing windows in `transport-timers.json`. Use the same 54 shifted paths and four recorded windows per path.

Among 501 draw-start intervals over 50 ms, the time from recorded end to the next entry totalled 30.319 s. The union of observed walking spans covered 6.983 s. Include each timer sample through send completion, steps and reconciliations, clipping at both frame boundaries. Synchronous replay steps are already inside reconciliation. The remaining 23.336 s can include other work or waits. In 58 gaps a single uncovered interval exceeded 50 ms. Even subtracting all covered time leaves 390 draw intervals above 50 ms.

460 gaps contained at least one complete interval sample through send, 380 contained a complete reconciliation and 38 contained neither. A timer invocation that returned before send has no sample. Count only the page clock, excluding transport writer promises and asynchronous read waits.

For each complete interval sample between frames, consider a draw at the observed send completion. Require the indicated time since the last retained or added draw. Use all gaps, keep every original draw and advance the same sampled command stream. The added draw cannot see a later callback. One simulation unit is 1/60 ms.

| Minimum elapsed (ms) | Extra draws | Held passes / 216 | Paths passing all four / 54 | Worst held p95 (cm) | Largest jump (cm) | Latest backward motion (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Recorded only | 0 | 172 | 13 | 23.33 | 25.67 | 300.2 |
| 50 | 1251 | 205 | 43 | 14.00 | 18.70 | 137.8 |
| 41.7 | 2016 | 207 | 45 | 14.00 | 14.03 | 122.9 |
| 33.3 | 3891 | 209 | 47 | 11.67 | 14.03 | 121.2 |
| 25 | 6147 | 212 | 50 | 11.66 | 14.00 | 121.2 |
| 16.7 | 8757 | 212 | 50 | 11.66 | 14.00 | 120.0 |

The adaptive view passed every draw check and showed contact on all 72 door approaches with each timer schedule. At 25 ms the four held misses were free reversals and releases at 20 ms one-way latency in the first windows of Now frame and Settled wake. In those windows the second original draw and the next eligible completion were 85.4 and 100.6 ms apart. At 16.7 ms another 2610 simulated draws bought no additional passes. These are optimistic observations with zero draw cost. A real extra draw might delay subsequent work or never reach the display. Keep the normal animation callback.

### Browser tasks during long gaps

Enable the optional [page observer](route/door-network-observer.mjs) on a fresh pair with the local inbox server and manifest from the uninterrupted experiment. The headless script uses SwiftShader and muted audio. Reuse the built visit application.

```sh
out=$(mktemp -d "$OSAGE_CREDIT_RUNS/page-work-XXXXXX")
OSAGE_DOOR_PAGE_WORK=1 python3 worlds/ville-paris/check-door-resend-matrix.py \
  "$PWD" "$OSAGE_CREDIT_RUNS/paris-server" "$OSAGE_WALK_MANIFEST" \
  "$out/frame-now" --frame-pair frame --turn-ms 0
node worlds/ville-paris/visit/route/walk-frame-gaps.mjs \
  "$out"/frame-now/{frame-frame,frame-wake}/network-trace.json >"$out/gaps.json"
```

Record long task and long animation frame timestamps on the page during the normal observation window. Drain queued entries before disconnecting. Retain the type and numeric timestamps only. Match the page time origin and intersect long tasks with the same intervals from recorded end to next entry. Compute the additional coverage as the duration of the union with walking spans less the original walking coverage. Measure the overlap of long animation frames from render start to end separately. A rendering phase can overlap tasks and does not identify CPU time.

Both WebTransport visits passed the paired capture checks, with 262 recorded frames each. Each row accumulates milliseconds across gaps over 50 ms.

| Start | Gaps | End to next entry | Walking union | Long tasks | Additional long task coverage | Long frame rendering overlap | Uncovered after walking and tasks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | 90 | 5248.4 | 1394.4 | 63.3 | 12.5 | 51.7 | 3841.5 |
| Wake | 59 | 3928.4 | 955.5 | 3.7 | 3.7 | 55.6 | 2969.2 |

The page reported three long tasks and 90 long animation frames in the first recording, one task and 72 long frames in the second. Reported long tasks added only 16.2 ms across 9176.8 ms between callbacks. In the longest gap of each visit (159.3 and 163.2 ms), five and seven complete interval calls respectively still ran. Short tasks, browser scheduling and compositor work remain unresolved. The runs used one order and the host also ran checks during approach. They establish no performance ranking between the two start modes. Capture a browser task and presentation timeline aligned to the same draw starts before considering extra rendering work.

### Chromium tasks and display events

For the [timeline oracle](../../../knowledge/oracles/walk-display-timeline.md), use the same local setup and fresh output directory. Both observations are opt-in. The application, service order and browser input handling remain unchanged.

```sh
out=$(mktemp -d "$OSAGE_CREDIT_RUNS/timeline-XXXXXX")
OSAGE_DOOR_TIMELINE=1 OSAGE_DOOR_PAGE_WORK=1 python3 worlds/ville-paris/check-door-resend-matrix.py \
  "$PWD" "$OSAGE_CREDIT_RUNS/paris-server" "$OSAGE_WALK_MANIFEST" \
  "$out/frame-now" --frame-pair frame --turn-ms 0
node worlds/ville-paris/visit/route/walk-frame-gaps.mjs \
  "$out"/frame-now/{frame-frame,frame-wake}/network-trace.json >"$out/gaps.json"
python3 worlds/ville-paris/check-door-held.py "$out"/frame-now/{frame-frame,frame-wake} >"$out/held.json"
```

Record a numbered user timing mark after each measured frame and store its page epoch timestamp. Use the paired trace timestamps to identify the page thread and align complete Chromium tasks with drawing. Use the median clock offset for durations and the observed offset range for display event counts. Each count covers a half-open interval from one draw start to the next. Trace arguments are discarded.

For gaps over 50 ms, measure from recorded end to next entry. Union the page thread's complete `RunTask` spans with walking spans. Timer and animation callbacks can be inside tasks. Count their overlap separately. Where one display event falls between the callbacks, split uncovered time there. A task records elapsed time including any descheduling. The remainder may include untraced work or waiting.

Both visits passed the paired WebTransport checks. The user timing offsets spanned 181 and 179 µs respectively. Of 260 and 265 recorded draw starts, 259 and 264 fell inside complete animation callback spans. The two remaining starts were 16 and 22 µs outside the nearest complete callback span, within the observed clock spread. The display counts between consecutive draw starts were 259 and 264 at both offset extremes.

| Start | Gaps | End to next entry (ms) | Walking (ms) | Additional main task coverage (ms) | Uncovered before display (ms) | Uncovered after display (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | 86 | 4903.5 | 1063.6 | 1335.3 | 2383.0 | 121.6 |
| Wake | 129 | 7079.0 | 1427.6 | 1679.7 | 3757.8 | 213.8 |

Each of the 215 long gaps contained one browser display event between callbacks. Of 6476.3 ms uncovered, 6140.9 ms (94.8%) preceded that event. This localizes the interval for a compositor and rendering investigation. It cannot distinguish work on another thread from browser scheduling or waiting.

Use the actual recorded display feet from courtyard key down to the earliest compatible cut. Sample the latest foot every millisecond and compare with every regional substep compatible with the host clock bracket from the wire audit. Measure the same path with three update times. Use draw start, draw end, then the most recent completed draw at each browser display event. Widen the last selection by the offset spread. The table shows nearest-rank horizontal error p95 in cm. The first error column samples only draw starts.

| Start | Draws / millisecond samples | At draws | Held from draw start | Held from draw end | Browser display proxy |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frame | 21 / 1088 | 16.30 | 13.97 | 11.64 | 9.30–9.31 |
| Wake | 22 / 1153 | 13.97 | 13.97 | 9.30–11.61 | 6.94–6.97 |

A later update can reduce apparent error when the predictor leads the region. The browser display proxy assumes the latest completed draw was presented. A display event carries no canvas frame identity. The two proxy results below 10 cm therefore cannot certify the live target. The pair used one order, tracing overhead and software rendering. Keep the existing presentation path until the submitted frame can be followed through composition.

### Following submitted walking frames

Run the [Chromium pair](#chromium-tasks-and-display-events) in another fresh directory with `OSAGE_DOOR_TIMELINE=frames` in place of `1`. Retain the same server, manifest, paired service and start order. Use the same two reduction commands. The trace now includes animation and compositor metadata and allows 600 ms after the last recorded draw for presentation feedback.

The [submission join](../../../knowledge/algorithms/walk-presented.md) matches the marked render to the animation identifier and its presentation timestamp. Check a browser display event at that timestamp. Select a fully presented reporter by the original begin-frame source and sequence. A partial update from another sequence may share the same presentation. Require a single submission whose four stages partition its duration. Keep unmatched marks in the denominator.

The mark follows the draw in the page callback. The first interval ends at compositor submission, the second at receipt and the third at compositor draw start. The last two span drawing until swap starts and swap until presentation. All durations include any intervening waits. Report per-frame median and nearest-rank p95 in milliseconds. Concurrent frames overlap.

| Start | Complete / marked | Mark to submission | Receipt | Wait for draw | Draw to swap | Swap to presentation | Mark to presentation |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | 265/265 | 25.7 / 79.5 | 0.6 / 2.0 | 38.4 / 91.0 | 2.6 / 6.0 | 37.0 / 88.6 | 104.6 / 255.0 |
| Wake | 267/267 | 26.8 / 80.4 | 0.5 / 1.2 | 38.6 / 93.7 | 2.0 / 6.3 | 36.8 / 90.3 | 105.8 / 266.0 |

No later walking mark existed at submission. By compositor draw start 523 of 532 frames had one newer mark. At presentation 519 had two newer marks, 11 had one and two had none. Counts use the trace clock, including marks tied at a stage boundary. They describe overlapping frame lifetimes. They cannot establish a particular queue capacity or isolate GPU execution time.

For the courtyard approach, score the foot belonging to the presented animation, held until the next linked presentation. Require contiguous recorded indices through the first presentation after the scoring window. Allow for observed clock spread when selecting the visible frame and the host clock bracket when selecting the regional foot. Compare the earlier proxy and an optimistic control using the next numbered mark if it already exists at the same presentation slot. The control assumes that future draws and slots are unchanged. Values below are nearest-rank p95 horizontal error in cm.

| Start | Millisecond samples | Held from draw start | Latest completed proxy | Linked presentation | One newer control |
| --- | ---: | ---: | ---: | ---: | ---: |
| Frame | 1062 | 9.33–10.20 | 4.67 | 14.00–14.01 | 7.02–7.03 |
| Wake | 1216 | 11.66 | 6.98–6.99 | 11.67 | 4.67–4.68 |

The proxy's compatible frame indices were disjoint from the linked indices at all 2278 samples. Both linked measurements miss the 10 cm target. Use linked feedback for further presentation comparisons. Test a reduced number of outstanding frames on the same local route and check cadence, error and motion onset together. This pair uses one order, headless SwiftShader and browser feedback. It does not measure physical scanout or establish the result on a reference laptop.

### Spacing draws in the test tab

Use the local inbox server and manifest from [the preceding trace](#following-submitted-walking-frames). Run both pairs from the same checkout. The candidate runs first with Wake then Frame. The control reverses that order.

```sh
out=$(mktemp -d "$OSAGE_CREDIT_RUNS/stride-XXXXXX")
export OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1
OSAGE_DOOR_DRAW_STRIDE=2 python3 worlds/ville-paris/check-door-resend-matrix.py \
  "$PWD" "$OSAGE_CREDIT_RUNS/paris-server" "$OSAGE_WALK_MANIFEST" \
  "$out/spaced" --frame-pair wake --turn-ms 0
OSAGE_DOOR_DRAW_STRIDE=1 python3 worlds/ville-paris/check-door-resend-matrix.py \
  "$PWD" "$OSAGE_CREDIT_RUNS/paris-server" "$OSAGE_WALK_MANIFEST" \
  "$out/ordinary" --frame-pair frame --turn-ms 0
python3 worlds/ville-paris/check-door-held.py --stride-pairs \
  "$out/ordinary" "$out/spaced" >"$out/stride.json"
```

The [test observer](route/door-network-observer.mjs) temporarily defers the next walking draw by one animation callback during recording. It leaves the separate input timer and paired regional service in place. The intermediate callback records a timestamp. Check exactly one such timestamp from each recorded frame end to the next entry, allowing a final one before recording ends. The scheduling change can affect prediction, smoothing and input timing indirectly through main thread availability.

The [comparison](check-door-held.py) requires the same served assets, server, manifest, scenario, observer and audit hashes. Require both clock modes in reverse order with complete presentation histories. Use the actual presentation interval for cadence. Measure from the trusted courtyard key press to the first presented foot at least 1 mm forward along the door normal relative to the last draw before the press. Repeat for 10 and 50 cm. Restrict approach intervals to consecutive presentations certainly inside the pre-cut window. Compare held error on the first 400 ms as well as over the full approach.

For recovery, first score 1500 ms from filter removal. If the region has yet to move, this window can report zero error throughout the wait. Measure the delay until a regional step moves at least 1 mm horizontally from the last foot at removal. Then score the first 1000 ms from that step. A 1500 ms moving window extended past the final recorded regional step in the spaced Frame visit (1381.6 ms available). Use the same shorter moving window throughout. Hold each host sample fixed and allow every compatible presentation under the clock bounds. Never extend the service history beyond its last trace.

All 1156 walking marks linked through submission to presentation on headless SwiftShader. At presentation, 533 of 567 ordinary frames had two newer marks. Among 589 spaced frames, 481 had one newer mark and 108 had none. The table gives milliseconds for median latency from mark to presentation, p95 presentation intervals and upper bounds on onset. Approach errors are the linked held p95 in cm.

| Clock | Scheduling | Median latency | Interval p95 whole / approach | Onset 1 mm / 10 cm / 50 cm | First 400 ms error | Full approach error |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Frame | Ordinary | 100.7 | 107.1 / 54.1 | 135.6 / 230.9 / 534.9 | 14.01 | 14.02 |
| Frame | Spaced | 53.7 | 94.7 / 59.5 | 107.5 / 197.0 / 460.0 | 7.00–7.01 | 4.68–7.00 |
| Wake | Ordinary | 115.0 | 101.0 / 52.7 | 158.8 / 248.1 / 523.6 | 14.01–14.02 | 11.69–14.01 |
| Wake | Spaced | 54.5 | 99.5 / 62.9 | 72.5 / 221.2 / 489.2 | 9.34 | 7.00 |

Whole-visit interval p95 improved in both comparisons while the approach interval p95 rose by 5.4 and 10.2 ms. The largest approach jumps grew from 7.0 to 9.3 cm and from 9.3 to 11.7 cm. Inspect both cadence and movement before adopting a lower submission rate.

After filter removal, report the first definitely subsequent walking offer and accepted pose, the first observed gateway input, first FIFO extension and first regional movement in milliseconds. Use the same actor and session throughout. The observations describe separate boundaries. Repeated offers cannot be assigned uniquely to a gateway receipt. The final column compares held p95 in cm from filter removal and from movement restart.

| Clock | Scheduling | Offer | Pose | Gateway | FIFO | Movement | Error at removal / restart |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | Ordinary | 163–164 | 89–90 | 212 | 223 | 224 | 50.87 / 51.08 |
| Frame | Spaced | 128–130 | 1831–1833 | 1897 | 1923 | 1924 | 0 / 39.01–39.57 |
| Wake | Ordinary | 188–192 | 1890–1893 | 2039 | 2057 | 2060 | 0 / 57.11 |
| Wake | Spaced | 54–56 | 2091–2093 | 2150 | 2169 | 2171 | 0 / 37.33–37.68 |

In the three idle windows the region stayed still for longer than the entire 1500 ms measurement. The first second of moving recovery missed 10 cm in all four runs. The long waits mostly preceded gateway observation. This single pair per setting cannot attribute the waits to scheduling. Both spaced visits ran first. Repeat with the scheduling order reversed and separate transport recovery from draw spacing. Keep ordinary scheduling as the default.

### Reversing the scheduling order

Keep `out` from the preceding experiment. Run the second comparison on the same host boot, reversing both the scheduling order and the clock order within each scheduling arm.

```sh
export OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1
OSAGE_DOOR_DRAW_STRIDE=1 python3 worlds/ville-paris/check-door-resend-matrix.py \
  "$PWD" "$OSAGE_CREDIT_RUNS/paris-server" "$OSAGE_WALK_MANIFEST" \
  "$out/ordinary-repeat" --frame-pair wake --turn-ms 0
OSAGE_DOOR_DRAW_STRIDE=2 python3 worlds/ville-paris/check-door-resend-matrix.py \
  "$PWD" "$OSAGE_CREDIT_RUNS/paris-server" "$OSAGE_WALK_MANIFEST" \
  "$out/spaced-repeat" --frame-pair frame --turn-ms 0
python3 worlds/ville-paris/check-door-held.py --stride-orders \
  "$out/spaced" "$out/ordinary" "$out/ordinary-repeat" "$out/spaced-repeat" \
  >"$out/orders.json"
```

Pass the four pairs in acquisition order. The audit checks matching inputs, alternating clock order and non-overlapping local monotonic trial intervals. Within each result it lists ordinary then spaced draws for the same clock. The receipts do not identify the host boot independently.

Measure the wait from filter removal to the first walking input logged at the gateway. Include every recorded offer for the same actor, session and final sequence that could precede this receipt. An offer can predate restoration. Bound the longest interval of unchanged cumulative UDP receive count on that connection using only snapshots entirely inside the wait. Take the inner edges of the two sampling intervals. A short lower bound can reflect sparse sampling. Control traffic also increments this counter.

For the first second of regional movement compare three client histories at the same host milliseconds. Hold the position after the last completed predictor step or pose callback, the foot at the end of the last finished draw, and the presented foot. For each history bound the time more than 10 cm ahead or behind along the courtyard approach direction. Count a definite lag only if every compatible position lags by more than 10 cm. Count a possible lag if any does. Horizontal error also includes lateral displacement. Differences of p95 values cannot isolate individual pipeline costs.

All 1128 marks in the repeat linked to presentation. The four new visits completed on their first attempts. The columns follow the earlier comparison, with regional onset added. Times are milliseconds. Error is in centimetres.

| Clock | Scheduling | Median mark to display | Interval p95 all / approach | Regional onset | Display onset / 10 cm / 50 cm upper | Initial 400 ms p95 | Full approach p95 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | Ordinary | 112.0 | 108.8 / 60.9 | 94–97 | 149.7 / 252.3 / 546.9 | 16.33 | 14.02 |
| Frame | Spaced | 56.0 | 90.6 / 68.0 | 431–434 | 134.6 / 176.8 / 482.7 | 37.31 | 46.65–48.97 |
| Wake | Ordinary | 97.7 | 108.4 / 51.9 | 51–54 | 161.1 / 262.5 / 546.3 | 16.33 | 14.01 |
| Wake | Spaced | 55.3 | 87.2 / 51.6 | 54–57 | 82.5 / 162.8 / 440.4 | 4.68 | 4.68 |

In the spaced Frame repeat, the predictor recorded its first forward step 24.6 ms after the trusted key press with 30 inputs pending after that step. The region admitted that sequence at 155–158 ms and applied it 276 ms later. The other seven first forward sequences waited 1.2–3.2 ms in the FIFO. Pending inputs include unacknowledged steps. The queue wait uses the actual admission and application of the same sequence. Keep this visit in the comparison. A faster display can show the walker well ahead of the region.

The following table covers both orders. A ran spaced first and B ran ordinary first. Times are milliseconds relative to filter removal except for the lower bound on the longest UDP pause and the duration from gateway input to movement. Offer bounds enclose all matching endpoints. The final three columns give horizontal p95 in cm over the same moving second.

| Order | Clock | Scheduling | Compatible offer | UDP pause ≥ | Gateway | To movement | Predictor | Completed | Presented |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | Frame | Ordinary | 163–192 | 57 | 212 | 12 | 27.99 | 37.08–37.33 | 51.08 |
| A | Frame | Spaced | 1855–1879 | 1817 | 1897 | 28 | 34.98 | 33.59–34.34 | 39.01–39.57 |
| A | Wake | Ordinary | 1991–2004 | 1681 | 2039 | 21 | 34.99–37.33 | 43.07–43.11 | 57.11 |
| A | Wake | Spaced | 2108–2142 | 1753 | 2150 | 21 | 34.98–37.31 | 32.66 | 37.33–37.68 |
| B | Frame | Ordinary | 68–198 | 71 | 207 | 18 | 32.66 | 40.76 | 51.91–52.92 |
| B | Frame | Spaced | 1839–1877 | 1744 | 1882 | 24 | 27.99–28.00 | 31.09 | 35.96–38.08 |
| B | Wake | Ordinary | −1803 to −6 | 0 | 104 | 6 | 37.31 | 39.63–39.99 | 49.32–50.85 |
| B | Wake | Spaced | 1757–1780 | 1611 | 1804 | 24 | 44.30 | 28.44 | 33.11–33.59 |

All five waits above 1.8 s had at least 1.61 s without a UDP receive increment. In the B ordinary Wake run all 13 compatible writes preceded restoration. The first definitely subsequent walking offer came at 159–162 ms, after the gateway observation. These measurements cannot identify a transport timer or assign the wait to draw scheduling.

The predictor spent at least 180 ms ahead by more than 10 cm and at least 196 ms behind by more than 10 cm in every moving second. The displayed foot lagged by more than 10 cm for at least 300 ms in each visit. Only the B spaced Wake display also led by more than 10 cm (102–112 ms). Spacing reduced moving p95 in all four comparisons but missed the target throughout. Keep ordinary scheduling. Next isolate the outstanding inputs at key press and follow the change in sign of the predictor error across accepted poses during restart.

### Following pending inputs and replay corrections

Rerun the preceding `--stride-orders` command on the same eight traces. Read `pending_at_press`, `restart_corrections`, `drain_draws` and `replay_floor` in each visit. All measurements here use the recorded Chromium frame schedule. The controls run offline.

Use the last completed predictor window strictly before the key press. Require the next callback to start later. Find every pending sequence among the recorded steps. Split these commands at the key press by regional admission and application times, checking queue depth at every transition within the clock bounds. Unadmitted inputs can still be waiting at the sender. All pending inputs in these visits were neutral.

During the moving second take accepted poses whose completion times lie entirely inside the window. Project the predictor foot just before and after each correction against the same possible regional feet at completion. Count a switch only when the client goes from more than 10 cm behind to more than 10 cm ahead across all compatible times. Each visit had exactly one such switch, while draining. It was also the largest absolute correction along the approach. Reset and replay are signed contributions to this displacement. The table uses centimetres and milliseconds from movement restart.

| Order | Clock | Scheduling | Applied / queued / unadmitted at press | Switch | Before | After | Reset + replay | Replayed steps |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | Frame | Ordinary | 10 / 3 / 0 | 385–387 | −32.66 | 25.65 | 9.33 + 48.98 | 21 |
| A | Frame | Spaced | 0 / 0 / 0 | 382–384 | −27.99 | 39.64 | 4.67 + 62.96 | 27 |
| A | Wake | Ordinary | 1 / 0 / 0 | 460–464 | −37.33 | 34.99 | 18.66 + 53.65 | 23 |
| A | Wake | Spaced | 0 / 0 / 0 | 354–356 | −23.33 | 41.97 | 4.67 + 60.64 | 26 |
| B | Frame | Ordinary | 6 / 0 / 0 | 395–398 | −32.66 | 41.98 | 9.33 + 65.30 | 28 |
| B | Frame | Spaced | 4 / 14 / 11 | 262–264 | −27.99 | 32.66 | 4.67 + 55.99 | 24 |
| B | Wake | Ordinary | 5 / 0 / 0 | 385–388 | −32.66 | 41.98 | 9.33 + 65.31 | 28 |
| B | Wake | Spaced | 0 / 0 / 0 | 302–305 | −18.66 to −16.33 | 48.97–51.30 | 4.67 + 62.96 | 27 |

In B spaced Frame the 29 pending neutral inputs spanned two headings and 25 still awaited execution. No other visit had more than three unexecuted at press. The switch during recovery also occurred on all three visits with an empty input window at press.

Use the callback ordinal at each draw. During drain, if the last accepted pose reported admission and the replica was open at that callback, replace the smoothed foot with the final replay position, the admitted prefix, or the admitted prefix capped at one step per complete sixtieth of a second since pose preparation. The timed control uses the midpoint of the measured clock interval at draw start. Retain the recorded display elsewhere, including after drain release. All replay steps use their original panel histories.

For the [optimistic bound](../../../knowledge/algorithms/walk-replay-floor.md), allow any blend of the recorded display and the entire current replay, including the anchor and unadmitted steps. Give the selector the regional position at every millisecond and allow a fresh choice even while one frame remains visible. Report the lower bound along the approach direction. The jump column covers consecutive draws throughout the recording, including switches back to the original display. The error columns cover the moving second. The last column counts at least how many milliseconds already exceeded 10 cm strictly before the earliest possible switch completion.

| Order | Clock | Scheduling | Full p95 cm | Admitted and timed p95 cm | Largest jump full / timed cm | Optimistic p95 cm | Earlier misses ms |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| A | Frame | Ordinary | 46.66 | 46.66 | 58.3 / 32.6 | 46.66 | 318 |
| A | Frame | Spaced | 32.66 | 32.66 | 67.6 / 28.0 | 32.66 | 315 |
| A | Wake | Ordinary | 51.32 | 51.32 | 72.3 / 37.3 | 51.32 | 393 |
| A | Wake | Spaced | 32.66 | 32.66 | 65.3 / 27.9 | 32.66 | 287 |
| B | Frame | Ordinary | 46.66–48.99 | 46.66–48.99 | 74.6 / 32.7 | 46.66 | 326 |
| B | Frame | Spaced | 33.59 | 33.59 | 60.7 / 41.8 | 33.59 | 262 |
| B | Wake | Ordinary | 46.66 | 46.66 | 74.6 / 32.7 | 46.66 | 321 |
| B | Wake | Spaced | 34.97 | 27.99–30.33 | 67.6 / 27.2 | 27.99 | 238 |

At most 50 of 1000 samples may exceed 10 cm. Historical prefix selection alone cannot reach this target on these draws. Next join the independent open-panel capsule to actual presentation feedback and measure how many misses already precede its first eligible display. Preserve the original sender and collision history.

### Presenting the independent open-panel capsule

Reuse the four chronological pair directories from [the reversed comparison](#reversing-the-scheduling-order) and the Wasm served during capture.

```sh
wasm=target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
python3 worlds/ville-paris/check-door-held.py --stride-orders \
  --open-panel "$OSAGE_WALK_MANIFEST" "$wasm" \
  "$out/spaced" "$out/ordinary" "$out/ordinary-repeat" "$out/spaced-repeat" \
  >"$out/open-panel.json"
```

The [independent replay](route/check-walk-starts.mjs) verifies the manifest, contact geometry, served walker, predictor and collision module. Reconstruct saturation, replay through key release and check the original command prefixes and suppressions. The eight captures reproduced 1350 send calls, 400 writes and the recorded horizontal predictor positions with zero measured drift. The [open-panel capsule](../../../knowledge/algorithms/walk-drain-view.md) prepared 105 paths and supplied 126 eligible draws. Bind each to its draw index, predictor ordinal and accepted pose ordinal. Keep every other displayed foot unchanged.

At draw start use the midpoint of the captured clock interval to estimate pose age. The timed view selects one admitted step per complete sixtieth of a second. The advanced view adds the median approach mark-to-presentation delay measured before the cut and uses the same admission cap. Score both on the recorded presentation slots over the full clock interval. These are offline estimates. The capture excludes the cost of running an extra walker in the page.

Times are milliseconds after regional movement restarts. Count misses above 10 cm before the first projected presentation using the original foot. No further misses occurred outside eligible frames during the moving second. Both views gave the same p95 within each visit. The last column gives the largest consecutive draw displacement in each variant over the recording.

| Order | Clock | Scheduling | First projected draw | First presentation | Earlier misses | Recorded p95 cm | Projected p95 cm | Jump cm timed / advanced |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | Frame | Ordinary | 223–225 | 310–311 | 242–244 | 51.08 | 37.33 | 32.6 / 51.3 |
| A | Frame | Spaced | 170–172 | 227–229 | 160–163 | 39.01–39.57 | 27.99 | 26.5 / 35.0 |
| A | Wake | Ordinary | 228–232 | 330–334 | 263–266 | 57.11 | 41.99 | 35.0 / 51.3 |
| A | Wake | Spaced | 228–230 | 281–284 | 214–217 | 37.33–37.68 | 32.66 | 35.0 / 44.3 |
| B | Frame | Ordinary | 236–238 | 349–352 | 280–283 | 51.91–52.92 | 41.99 | 35.0 / 51.3 |
| B | Frame | Spaced | 190–193 | 247–250 | 248–251 | 35.96–38.08 | 29.38–31.26 | 41.8 / 41.8 |
| B | Wake | Ordinary | 211–214 | 307–310 | 242–245 | 49.32–50.85 | 37.33 | 32.6 / 42.0 |
| B | Wake | Spaced | 187–190 | 235–238 | 171–175 | 33.11–33.59 | 27.99 | 30.3 / 37.3 |

Advancing the pose reduced the time over 10 cm on eligible frames in every visit. In B spaced Wake it removed all 81–114 such milliseconds. Even there the earlier misses alone exceeded the 50 ms budget. Advancing increased the largest jump in seven visits.

#### Last possible draw for a perfect correction

Give every draw from a chosen index onward a perfect position at every host millisecond. Keep the original display on all earlier draws. Use the [replacement deadline](../../../knowledge/algorithms/walk-replay-floor.md) to find the last index with at most 50 earlier misses. The conservative and optimistic indices agree except in A spaced Wake, where clock uncertainty allows one extra frame. Use the optimistic deadline throughout the table.

The first time column gives the latest draw start relative to regional movement. Other columns subtract event time from that draw start, in milliseconds. A negative margin means the event came too late. Opening is the reliable observation on the walker page. Gateway uses the first logged end reaching the first moving sequence. Admission follows that exact sequence in the regional FIFO. Preparation and read refer to the pose used at the first projected draw, matching its datagram part by connection, read index, tick and preparation time.

| Order | Clock | Scheduling | Latest draw | Opening | Gateway | Admission | Preparation | Read |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A | Frame | Ordinary | −29 to −27 | 6 | −17 to −15 | −27 to −26 | −106 to −104 | −227 |
| A | Frame | Spaced | 35–38 | 77 | 63–65 | 37–39 | 30–33 | −109 |
| A | Wake | Ordinary | −8 to −4 | 56 | 13–17 | −5 to −1 | −47 to −44 | −189 |
| A | Wake | Spaced | 38–40 | 14 | 59–61 | 39–42 | −33 to −31 | −165 |
| B | Frame | Ordinary | −15 to −13 | 136 | 2–5 | −14 to −11 | −65 to −63 | −227 |
| B | Frame | Spaced | −58 to −56 | −61 | −34 to −31 | −57 to −54 | −97 to −94 | −237 |
| B | Wake | Ordinary | −57 to −54 | −113 | −50 to −48 | −52 to −50 | −95 to −92 | −247 |
| B | Wake | Spaced | 40–43 | 56 | 64–66 | 47–50 | 6–9 | −125 |

Even counting ignored poses through the draw ordinal, the highest admission hint on the page fell one sequence short in seven cases and four short in B ordinary Wake. The first moving command had yet to enter the regional FIFO in five visits. In three of those the first matching gateway end also came later. Faster receipt of the recorded pose alone cannot close those gaps with the recorded presentation schedule. The budgets assume perfect corrections without a displacement limit. They cannot establish that an earlier drawing policy is safe or feasible.

Next separate the delay from draw to presentation from the wait for confirmed admission. Sweep shorter display delays with the same drawing opportunities and measure the remaining unavoidable misses under each evidence boundary. Keep the sender, controller history and regional service fixed.

#### Shortening presentation on fixed draws

Read `open_panel.deadline.fixed_delay` from the same command. Replace the measured presentation slots with the recorded draw starts plus zero to six sixtieths of a second. This synthetic clock can put a presentation before its draw finishes. It gives an optimistic limit at zero. Keep the original drawn foot until a qualifying event and allow perfect correction on every subsequent draw.

Test the reliable opening, instantaneous knowledge of regional admission, both together, and the earliest recorded read conveying admission of the first moving sequence. Include ignored callbacks and match the read by connection, lane, index, tick and preparation time. In three traces an earlier qualifying read was superseded before the first projected draw. The earliest read missed the optimistic deadline on the original schedule by 89–247 ms. No callback processing time is charged.

For a host sample t, delay d and page draw starts a and b, the earlier draw is visible for host-minus-page offsets in (t − d − b, t − d − a]. Intersect this with the measured clock range before testing admission. A draw can only use admission if its start plus that same offset reaches the host event. Bound misses separately at each sample. Columns give milliseconds above 10 cm in the moving second. The last three columns grant the page immediate knowledge of admission once the region accepts the input and also require the observed opening.

| Order | Clock | Scheduling | Earliest read, 0 ms | Both, 0 ms | Both, 16.7 ms | Both, 50 ms |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| A | Frame | Ordinary | 156–157 | 0 | 0 | 0 |
| A | Frame | Spaced | 104–106 | 0 | 0 | 19–21 |
| A | Wake | Ordinary | 161–164 | 0 | 0 | 5–8 |
| A | Wake | Spaced | 161–164 | 0 | 0 | 21–24 |
| B | Frame | Ordinary | 167–170 | 0 | 0 | 7–10 |
| B | Frame | Spaced | 158–160 | 34–37 | 60–66 | 117–120 |
| B | Wake | Ordinary | 147–150 | 0 | 13–16 | 47–50 |
| B | Wake | Spaced | 124–126 | 0 | 0 | 0 |

All eight exceed the 50 ms budget even with instant presentation when waiting for the recorded evidence. Immediate admission knowledge plus the observed opening would leave seven within budget at 50 ms presentation delay under perfect correction. The B spaced Frame run exceeds the allowance even at one sixtieth. Next bound the time available for a new admission notification, accounting for the one-way network profile and draw opportunities, before considering a change to the protocol.

### Admission notification budgets

Rerun the [independent capsule command](#presenting-the-independent-open-panel-capsule). Read `open_panel.deadline.notification` and the corresponding entry in each `fixed_delay` row. The [clock sweep](../../../knowledge/algorithms/walk-notification-budget.md) holds a single offset throughout the moving second. Check the profile against the WebTransport queue before and after the probe. Test delivery at 30, 40 and 50 ms from actual FIFO admission, using the 40 ms base and 10 ms jitter. These are successful delivery scenarios. They omit processing, congestion, loss and retries despite the configured 2% random loss.

Require both receipt and observation of the opening by the update time. Give all subsequent frames a perfect replacement. Use the first excess miss to identify the last usable update. The budget measures time available from admission to that update, including any processing. A negative budget means the required update preceded admission. A late opening rules out that alignment regardless of delivery. The earlier per-sample bound can combine offsets from different samples. Here each interval covers the possible budgets under constant alignments, including the measured Chromium spread.

Keep the update at draw start. In separate controls give the page immediate visibility at draw completion, compositor submission or the start of compositor drawing. The final column retains actual presentation. Entries are milliseconds and “late” refers to the opening. The preparation column measures the delay from admission to preparation of the earliest received pose conveying admission. It is separate from network travel.

| Order | Clock | Scheduling | Preparation | Completion | Submission | Compositor draw | Presentation |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| A | Frame | Ordinary | 78.5 | 94.9–96.4 | 49.8–51.3 | 12.4–13.9 | −27.2 to −25.7 |
| A | Frame | Spaced | 6.4 | 75.6–77.9 | 75.6–77.9 | 75.6–77.9 | 36.6–38.9 |
| A | Wake | Ordinary | 42.2 | 92.9–96.4 | 62.2–65.7 | 24.8–28.3 | −4.9 to −1.4 |
| A | Wake | Spaced | 43.5 | 87.5–90.1 | 87.5–90.1 | 39.9–88.4 | late or up to 40.8 |
| B | Frame | Ordinary | 51.2 | 64.8–67.5 | 64.8–67.5 | 26.6–29.3 | −14.1 to −11.4 |
| B | Frame | Spaced | 11.2 | late or up to 68.4 | late | late | late |
| B | Wake | Ordinary | 42.8 | 67.2–94.6 | 65.7–68.3 | late | late |
| B | Wake | Spaced | 13.9 | 82.2–85.2 | 82.2–85.2 | 82.2–85.2 | 47.1–50.1 |

At actual presentation, 40 ms fits all alignments only for B spaced Wake, leaving 7.1–10.1 ms for everything else. The 13.9 ms preparation delay of its first qualifying read already exceeds that remainder. A spaced Wake fits for some alignments. Six visits cannot fit even an immediate send at 40 ms. At 30 ms, two fit throughout and one sometimes. At 50 ms only B spaced Wake fits for some alignments. At synthetic visibility on submission, seven fit 40 ms throughout. At compositor draw start only two do.

#### Moving the update instead of the display

Use `late_update` with the original presentation schedule. Allow changes at increasingly late stages, sharing one Chromium offset between hypothetical compositor updates and their display. Keep the reliable opening on the page clock. These controls do not imply that a submitted frame is editable. The counts cover eight visits at 40 ms delivery.

| Last allowed update | Fits all alignments | Fits some only | Fits none |
| --- | ---: | ---: | ---: |
| Page draw completion | 2 | 1 | 5 |
| Submission | 2 | 1 | 5 |
| Compositor draw start | 5 | 1 | 2 |
| Swap start | 5 | 1 | 2 |
| Presentation | 7 | 0 | 1 |

In `correction_window`, find the 51st miss on the unmodified timeline and compare its time to the first display whose draw could use the notification. Permit a perfect replacement from that point. With 40 ms delivery the required advance was 51–53 ms, 32–35 ms, 69–73 ms and 0–35 ms for the four A rows in table order. For B it was 56–59 ms, 72–76 ms, 45–48 ms and zero. These are timing requirements. A replacement cannot be shown before it is drawn.

B spaced Frame reached its 51st miss at 50 ms from restart. The other seven reached it at 114–119 ms. During the cut the region moved eight steps with the door open, covering 18.66 cm. The other visits recorded zero horizontal movement above the 1 mm step threshold during the cut. In B spaced Frame the page accepted the corrected foot 80–83 ms before restart while its replica was still closed. The opening arrived after restart.

The `idle_anchor` diagnostic isolates this inherited error. For accepted poses completed certainly between restoration and restart while draining with equal admission and application cursors, hold the received foot without smoothing until the next accepted pose. This uses the measured restart time and can show a foot inconsistent with the local door. Keep it offline. In B spaced Frame it changed six draws and moved the 51st miss to 116 ms. The first draw with both the opening and the 40 ms notification still reached presentation at 122–126 ms, leaving 6–10 ms to recover. The other seven deadlines were unchanged.

A notification alone cannot meet this target on the recorded frames. Next measure the first draw triggered by the opening or a qualifying pose, including the existing main-thread work and compositor delay. Retain the outlying visit, the first visible jump and the original sender as controls.

### Drawing on opening and pose receipt

The ordinary walking page already requests a draw on every animation callback. For this test use the spaced schedule with its intermediate callback. Run the two trigger arms on the same local build with the same manifest, Wasm and server as the [spaced comparison](#spacing-draws-in-the-test-tab).

```sh
out=$(mktemp -d "$OSAGE_CREDIT_RUNS/trigger-XXXXXX")
export OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1 OSAGE_DOOR_DRAW_STRIDE=2
OSAGE_DOOR_DRAW_TRIGGER=promote python3 worlds/ville-paris/check-door-resend-matrix.py \
  "$PWD" "$OSAGE_CREDIT_RUNS/paris-server" "$OSAGE_WALK_MANIFEST" \
  "$out/promote" --frame-pair wake --turn-ms 0
OSAGE_DOOR_DRAW_TRIGGER=observe python3 worlds/ville-paris/check-door-resend-matrix.py \
  "$PWD" "$OSAGE_CREDIT_RUNS/paris-server" "$OSAGE_WALK_MANIFEST" \
  "$out/observe" --frame-pair frame --turn-ms 0
python3 worlds/ville-paris/check-door-held.py --trigger-pairs \
  --open-panel "$OSAGE_WALK_MANIFEST" "$wasm" \
  "$out/observe" "$out/promote" >"$out/triggers.json"
```

The [test scheduler](route/door-network-observer.mjs) records the first reliable observation of the open courtyard panel at revision three and the first accepted pose with the panel open, a draining predictor and a nonempty admitted prefix. The observation arm records unused opportunities. The promotion arm draws at the intermediate callback if either event is pending. A regular draw clears both requests. An extra draw keeps the next regular callback scheduled. No new input timer, admission message or transport change is involved.

The [trigger audit](../check-door-draw-trigger.py) reconstructs the events and requires a complete sequence of regular draws with either one skipped callback or one extra draw per gap. Verify the callback ordinal of the pose and measure the first presented change along the door normal relative to the draw preceding that callback. The projected comparison runs the independent capsule offline. Its first eligible draw can use an updated pose if further callbacks arrived before drawing.

For a control within each trace, replace every promoted visible foot by the preceding foot. Keep all later submissions, input decisions and display times fixed. This isolates the contribution of the extra sample. Running the browser without the draw may also change subsequent frame timing and smoothing. The two real scheduling arms are separate visits.

On the earlier four spaced traces the first intermediate callback after opening was free in every case. The B spaced Frame outlier had only 21–24 ms left between that callback and its 51st miss. Its first qualifying pose arrived after the intermediate callback in its gap. The next regular draw was already 140–143 ms beyond the deadline. None of the four archived pose opportunities could meet its deadline even with zero drawing and presentation cost. See `open_panel.available_slots` on those traces. This historical check assigns no presentation time to an unused callback.

#### Four triggered visits

All four visits completed on their first attempts. Promotion ran first in Wake then Frame order. Observation ran second in Frame then Wake order. All 1027 marked draws linked to presentation. The independent replay reproduced 561 calls and 195 writes from saturation through key release with zero measured horizontal predictor drift.

A free slot means the event preceded an intermediate callback. Only the promotion arm drew at those slots. Times are milliseconds. Main measures the union of main-thread task spans between the event timestamp and draw start, including time off CPU. Pose timing starts at the end of reconciliation. The display columns use the browser feedback for that draw.

| Clock | Arm | Event | Free slot | To draw | Main | Draw | End to display | Event to display |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| Frame | Observe | Opening | No | 1.4 | 1.4 | 17.0 | 54.4–54.8 | 72.8–73.2 |
| Frame | Observe | Pose | Yes | 7.9 | 7.7 | 12.4 | 42.8–43.2 | 63.1–63.5 |
| Frame | Promote | Opening | Yes | 8.3 | 3.0 | 37.4 | 39.8–40.2 | 85.5–85.9 |
| Frame | Promote | Pose | No | 16.7 | 16.6 | 13.7 | 39.9–40.3 | 70.3–70.7 |
| Wake | Observe | Opening | Yes | 20.9 | 14.6 | 40.4 | 61.1–61.5 | 122.4–122.8 |
| Wake | Observe | Pose | No | 5.6 | 5.4 | 15.0 | 65.8–66.2 | 86.4–86.8 |
| Wake | Promote | Opening | Yes | 2.1 | 2.0 | 12.2 | 72.9–73.3 | 87.2–87.6 |
| Wake | Promote | Pose | Yes | 3.1 | 2.3 | 12.5 | 41.4–41.8 | 57.0–57.4 |

Both promoted openings were visible before the following regular draw reached the display, by 34.6 ms on Frame and 32.0 ms on Wake. The respective foot changes were 2.77 cm and zero. Only Wake promoted the qualifying pose. Its extra draw appeared 44.77 ms before the next presentation. On the recorded foot the first millimetre moved from 101.8–102.2 ms in the held control to 57.0–57.4 ms after the pose. Ten centimetres still took 156.4–156.8 ms. The moving p95 fell from 37.33 to 36.81 cm within this trace. On Frame the held control and recording both scored 35.17–38.71 cm.

With the independent timed capsule the Wake promotion brought the 10 cm change forward by 44.77 ms and reduced moving p95 from 32.66 to 27.99 cm against its held control. The first jump was 27.99 cm. In all four visits at least 158 ms already missed 10 cm before the first eligible projection.

Restrict the jump comparison to transitions into, within and out of the projected frames. In each visit the first jump was largest. On Frame Promote the whole-recording maximum of 62.70 cm was outside these transitions. For the first draw allow nominal travel over the elapsed interval rounded up to whole steps plus one correction step. Select the greatest forward progress among actual admitted prefix positions within this horizontal limit. Zero steps selects the authoritative foot.

| Clock | Arm | First timed jump cm | Limit cm | Anchor distance cm | Reachable steps | Progress cm |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Frame | Observe | 30.31 | 9.33 | 9.33 | 0 | 9.33 |
| Frame | Promote | 31.71 | 11.67 | 10.72 | 0 | 10.72 |
| Wake | Observe | 37.31 | 11.67 | 18.66 | None | None |
| Wake | Promote | 27.99 | 9.33 | 4.67 | 2 | 9.33 |

Keep promotion test-only. Its contribution depends on the event arriving before a free slot, and only one of these two treatment visits promoted a pose. Next test a sequence of bounded advances from the last displayed foot, including the case where the new anchor is already out of reach. Measure the jump back to ordinary display and the moving error together. Keep the sender unchanged.

### Bounding successive projected draws

Repeat both comparisons with `check-door-held.py --open-panel MANIFEST WASM`, using `--trigger-pairs` for the four visits above and `--stride-orders` for the previous eight. Compare `open_panel.bounded` with `open_panel.timed`. The [catch-up capsule](../../../knowledge/algorithms/walk-catchup-view.md) starts at the preceding drawn foot. Each draw allows one 1.4/60 m step per elapsed 60 Hz interval rounded up, plus one correction step. Follow the timed target with collision checks. When projection ends, follow the ordinary foot under the same limit until they coincide. These intermediate positions can lie outside the discrete choices used by `open_panel.floor`.

| Clock | Arm | First jump cm | Largest through return cm | Draw reaching target | Return jump cm | Moving p95 cm |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Frame | Observe | 9.33 | 16.33 | 7 | 2.12 | 32.66 |
| Frame | Promote | 11.65 | 14.00 | 6 | 0.18 | 31.72–34.05 |
| Wake | Observe | 11.67 | 11.67 | 6 | 4.60 | 41.99–44.32 |
| Wake | Promote | 9.33 | 11.67 | 6 | 0.11 | 28.00 |

Wake Observe moved 11.67 cm toward a target 37.31 cm away even though the anchor itself was 18.66 cm away. On Wake Promote the first millimetre remained 44.77 ms earlier than holding the preceding foot on the extra draw. Reaching 10 cm now took until the next regular draw in both cases. This control holds the recorded schedule fixed.

Across all twelve visits the first exact match took five to seven projected draws, counting from one. Every visit rejoined on the first ordinary draw, with at most 6.74 cm of return travel. Synthetic tests cover a longer return and blocked movement. Moving p95 ranged from 27.99 to 44.34 cm. The first second already contained at least 158 ms beyond 10 cm before projected presentation in every visit. Even perfect tracking from that point would exceed the 50 ms allowance. Keep this offline. Next measure how much travel is possible starting when the opening alone becomes observable, using only the last pose and admission already received at that draw.

### Starting from the observed opening

Repeat the [two replay comparisons](#bounding-successive-projected-draws). Compare `open_panel.opening` with `open_panel.bounded`. When the closed replica observes revision 3, prepare a path from the latest accepted pose, using its own preparation timestamp and admission tail. Require the same controller and owner epoch. The first accepted open pose replaces that path. Carry the bounded capsule forward across this handoff and the return to ordinary walking. The original sender and both earlier controls retain their recorded inputs.

Check `early` against the callback ordinals and draw times. The twelve visits supplied 62 draws between observation and the first accepted open pose, three to nine per visit. Every earlier pose had equal admission and application cursors. Thus only its anchor was available. Ten visits had no measurable initial jump at 0.01 cm precision. The other two corrected residual displacement toward the last authoritative foot.

| Visit | Early draws | Initial jump cm | Moving p95 from fresh pose cm | Moving p95 from opening cm | Misses before fresh presentation ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| B spaced Frame | 3 | 4.60 | 31.33 | 30.33 | 248–251 |
| Frame Promote | 4 | 8.39 | 31.72–34.05 | 30.33–32.66 | 251–255 |

Across all twelve visits `opening.before_fresh_ms` matched `bounded.misses_ms.before` exactly. The other ten moving p95 intervals also stayed unchanged at the precision shown. Four visits already spent more than 50 ms beyond 10 cm before even the first opening draw reached presentation. The earliest case had zero such misses. Earlier observation can remove smoothing error but cannot establish that the region has begun spending pending inputs.

Keep the admitted path as a control. Next compare a separate local prediction starting at observation with the same travel limit. Measure how far it gets ahead if the region remains stationary, how much it falls behind on the recorded restart, and the correction when a fresh pose arrives. Keep speculative positions out of the sender and admission state.

### Predicting pending steps from opening

Repeat the [two replay comparisons](#bounding-successive-projected-draws) and compare `open_panel.opening`, `local_4` and `local_48`. With a confirmed empty prefix, [simulate pending commands](../../../knowledge/algorithms/walk-local-opening.md) from the last accepted anchor using the observed open panel. Count whole 60 Hz intervals since observation. Follow either up to four commands or the remaining window with the same bounded correction as before. Switch to the confirmed timed path on fresh pose receipt. Neither experiment changes the admission hint or sender. Both leave the original control reports unchanged.

The ranges below include both clock endpoints across twelve recorded moving seconds. Positive displacement follows the approach direction. For the stationary comparison, hold the region at the last confirmed foot. Measure peak forward displacement on the early draws and separately over the entire available path if no fresh pose ever arrives.

| Metric | Confirmed opening | Four steps | Remaining window |
| --- | ---: | ---: | ---: |
| Moving p95 cm | 27.99–44.34 | 18.66–35.02 | 14.00–28.00 |
| Behind by over 10 cm, ms | 368–721 | 287–721 | 134–721 |
| Ahead by over 10 cm, ms | 0 | 0 | 0–3 |
| Peak lead on early draws if stalled, cm | — | 9.30–9.33 | 13.99–44.32 |
| Peak path lead if stalled indefinitely, cm | — | 9.30–9.33 | 69.97–100.30 |
| First received anchor minus preceding draw, cm | — | −4.67 to +9.36 | −34.99 to −4.66 |
| First timed target minus preceding draw, cm | — | +16.33 to +28.00 | −11.67 to +18.66 |
| First actual replay advance after receipt, cm | — | +9.32 to +16.32 | −9.34 to +13.99 |

Both limits improved both moving p95 bounds on every visit. Neither met 10 cm. Four visits used a different anchor by the time the first fresh draw ran. The full window put the preceding foot ahead of the first received anchor on all twelve visits, yet only B ordinary Frame and Frame Observe moved backward on the next draw. Their timed targets had already advanced beyond the raw received foot. The stalled comparison isolates the risk of assuming service from the opening alone.

For `stalled_floor_ms`, leave the draws before observation unchanged. Until fresh presentation allow any foot within 10 cm of the stationary anchor. The two 10 cm discs around the anchor and moving foot are disjoint only beyond 20 cm. Give the candidate a new optimal point and the most favourable compatible display every millisecond, then perfect tracking from fresh presentation. This optimistic lower bound ignores travel, collision and frame holds.

This lower bound alone exceeded 50 ms in every visit, ranging from 98 ms on A spaced Frame to 271 ms on Wake Observe. On Frame Observe the four-step control already reached the 129 ms floor at the favourable clock endpoint. Extra tuning of the four-step limit cannot meet the moving goal while the stationary guarantee lasts until the first fresh presentation on these schedules.

Next combine the four-step lead with the [admission notification budgets](#admission-notification-budgets). Measure the last useful arrival at a recorded draw under bounded correction and compare it with delivery 30, 40 and 50 ms after admission. Restrict confirmed travel to the prefix actually known at the proposed notification. Keep both prediction and notification offline.

### Four steps with an admission notification

Repeat the [two replay comparisons](#bounding-successive-projected-draws). Under `open_panel.notified`, use the first regional FIFO extension covering the restart command. Match its applied head to the last accepted anchor. Keep the tail of that exact event even if another packet extends the queue at the same timestamp. The twelve prefixes contained 18 to 24 commands.

Start with the [four-step control](#predicting-pending-steps-from-opening). At each possible receipt draw after observed opening, branch from the preceding drawn foot. In `paced`, continue counting whole walking intervals from opening up to the notified prefix. In `direct`, immediately target its last foot. Both use the same collision checks and travel limit. At the first accepted open pose both return to the timed projection and later rejoin ordinary motion. These are offline successful deliveries without packet processing, loss or feedback into the sender.

For each [profile delay](#admission-notification-budgets), intersect the clock bracket with the offsets selecting each first eligible draw. Count equality as on time. Use the resulting interval for presentation uncertainty. The twelve visits produced 12, 13 and 14 possible trajectories respectively at 30, 40 and 50 ms for each mode. The table covers all compatible choices. Early and late misses count host milliseconds beyond 10 cm before and from the first fresh presentation, respectively. Their extrema can come from different visits. A reversal means a backward step over 1 mm at the first fresh draw.

| Mode | Delay ms | Moving p95 cm | Early misses ms | Late misses ms | Visits with reversal |
| --- | ---: | ---: | ---: | ---: | ---: |
| Paced | 30 | 14.00–28.00 | 0–280 | 81–479 | 2 |
| Paced | 40 | 14.00–28.00 | 11–280 | 81–479 | 2 |
| Paced | 50 | 14.00–28.00 | 11–280 | 81–479 | 2 |
| Direct | 30 | 14.00–25.67 | 38–228 | 52–479 | 6 |
| Direct | 40 | 14.00–25.67 | 11–228 | 52–479 | 6 |
| Direct | 50 | 14.00–25.67 | 11–228 | 52–479 | 6 |

Only Frame Observe stayed within 50 ms of early misses across the clock bounds at each tested delay in both modes. Its last usable early draw allowed 73.21–75.94 ms from admission. At that draw it still missed 159–196 ms after fresh presentation. Direct targeting at 30 ms also allowed up to 44 ms more than 10 cm ahead of the region. All other mode and delay combinations recorded zero such lead.

Across all 49 possible early receipt draws per mode, even outside the three delays, no draw met the whole moving goal. The best lower p95 bounds were 14.00 cm paced and 11.68 cm direct. Late misses alone consumed at least 81 ms paced and 52 ms direct. The previous report fields matched the original twelve replays exactly.

Keep notification offline. Next split late misses across the timed projection, bounded return and subsequent ordinary display. Test preserving the already confirmed tail across fresh pose receipt while new acknowledgements advance, without replaying an applied command twice. Check reversal, lead and the whole moving score together.

### Carrying admission across fresh poses

Repeat the [notification comparison](#four-steps-with-an-admission-notification). In `open_panel.notified`, the original modes resume the timed target on fresh receipt. The `_hold` variants keep the first confirmed tail as a separate goal. The `_extend` variants update that goal to the latest accepted admission. Paced travel counts walking periods since observed opening, measured from the original applied number and capped at the chosen tail. Direct travel aims at the chosen tail.

Choose the greater of this absolute goal and the ordinary timed projection sequence. Rebuild the path from the latest accepted foot. Subtract the current applied number to obtain the path index. Index zero is the accepted foot. Verify the absolute number even if two path points coincide. Require the admission to cover the original tail throughout this experiment. Keep the sender, bounded motion and return rule unchanged.

Across twelve visits at 30, 40 and 50 ms, the clock brackets gave 39 possible trajectories per mode. The table shows extrema across those trajectories. A passing case requires the upper p95 bound to meet 10 cm for every compatible receipt draw of one visit at one delay. Count a reversal if the first fresh draw moves backward by more than 1 mm for any compatible timing.

| Mode | Moving p95 cm | Late misses ms | Maximum time ahead over 10 cm, ms | First fresh reversals / 36 | Passing cases / 36 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Paced | 14.00–28.00 | 81–479 | 0 | 6 | 0 |
| Paced hold | 11.67–28.00 | 81–479 | 12 | 0 | 0 |
| Paced extend | 7.00–28.00 | 6–479 | 12 | 0 | 3 |
| Direct | 14.00–25.67 | 52–479 | 44 | 18 | 0 |
| Direct hold | 11.67–25.67 | 1–414 | 88 | 0 | 0 |
| Direct extend | 9.33–25.67 | 0–383 | 88 | 0 | 2 |

Lead is total time ahead in one moving second. All five passes came from Frame Observe. Paced extend reached 7.00–9.31 cm at 30 ms and 9.33 cm at both 40 and 50 ms. Direct extend passed at 40 and 50 ms. A later draw can still reverse. Across the four carry variants the largest backward move from fresh receipt through rejoining was 0.65 cm.

Split each late miss by the visible draw. The first draw exactly rejoining the ordinary foot counts as ordinary. In all six modes, across both the three delays and the 49 feasible receipt draws per mode, every late miss occurred during projection. Neither a bounded return nor ordinary display contributed any. The original reports matched the previous run after removing the new fields.

Keep these as offline controls. Next isolate projected misses by comparing the bounded foot, its target and the available confirmed path on the same display slots. Determine whether relaxing travel alone could help and where even the last confirmed command leaves the display behind. Preserve the lead and reversal measurements.

### Travel and admission gaps on projected draws

Repeat the [carry comparison](#carrying-admission-across-fresh-poses). Read `limits` on each notification slot and delivery choice. The [projection audit](../../../knowledge/algorithms/walk-projection-limits.md) keeps the same display times, receipt branch and clock uncertainty. Compare the bounded foot with its instantaneous target on fresh projected draws. Keep the actual earlier and return draws. Compare each miss with every position on the confirmed path available to that draw, including the accepted anchor.

* Travel accounts for a bounded miss when the instantaneous target passes.
* Selection accounts for a miss of both positions when another confirmed prefix passes.
* A short path leaves every confirmed position more than 10 cm behind along the approach.
* Count newly introduced misses separately when instantaneous replacement loses a passing sample.

No remaining miss needed the residual category in the delivery comparisons for the two extending modes. The instantaneous comparison ignores the travel cap at the transition into and out of projection. Its jump and reversal metrics include these transitions. The table covers the same 36 visit and delay cases per mode as the carry comparison.

| Extending mode | Instant p95 cm | Largest jump cm | Largest reversal cm | Maximum time ahead over 10 cm, ms | Introduced misses ms | Passing cases |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Paced | 9.32–28.00 | 18.68 | 0.65 | 12 | 0 | 3 |
| Direct | 11.67–25.67 | 32.58 | 0.65 | 95 | 0–95 | 0 |

Instantaneous replacement kept only the same three Frame Observe passes for paced travel. It lost both direct passes. Even an oracle allowed to choose one confirmed prefix per display, ignoring all ambiguous milliseconds, already missed more than 50 ms during projection on six visits at each delay. This bound applies to the discrete confirmed positions. A bounded intermediate foot can lie between them.

At 40 ms with paced extension, nine visits had a short path. For each such sample find the first later regional command within 10 cm of the recorded reference, through that sample. Compare its original FIFO admission with the bracketed browser draw time. The table shows selected visits in milliseconds. Each interval has its own clock bounds.

| Visit | Travel | Selection | Short path | Of short, admitted ≥40 ms before draw | Held prefix lower bound |
| --- | ---: | ---: | ---: | ---: | ---: |
| A ordinary Wake | 0 | 134 | 282–286 | 225–237 | 254 |
| B ordinary Frame | 10–16 | 0 | 254–257 | 236–242 | 236 |
| B ordinary Wake | 30–36 | 112–118 | 325–331 | 325–331 | 298 |
| Frame Observe | 0 | 6–12 | 0 | 0 | 0 |
| Wake Observe | 41–48 | 100–107 | 222–226 | 222–226 | 213 |

On seven of the nine visits every short-path sample had at least 40 ms of admission lead. On A ordinary Wake, 6–10 ms still required a command admitted after the draw. This retrospective test cannot establish when a notification would arrive or whether the same input would produce an identical local foot. The original reports matched the previous run after excluding the new diagnostics.

Keep the travel cap. Next replay cumulative notifications for later FIFO extensions at 30, 40 and 50 ms. Expose a tail only after its own notification reaches a draw, retain the applied cursor and verify that stale notifications cannot roll back progress. Compare the same late errors, lead and reversal measures.

### Cumulative admission during walking recovery

Repeat the [projection comparison](#travel-and-admission-gaps-on-projected-draws). Read `open_panel.cumulative`. Starting at the first admission covering the restart command, send a hypothetical cumulative tail on each FIFO extension through the original window end. Use one fixed successful delivery delay for all updates on a visit. Partition the page clock bracket at each arrival crossing a draw start. One offset selects all arrivals in a branch. Include receipt at equality. Conservatively allow both endpoints for presentation scoring. No new packets were sent.

The [cumulative replay](../../../knowledge/algorithms/walk-cumulative-admission.md) follows the greatest delivered tail or accepted pose admission. Preserve the region's applied number and the sender. Extend only the remaining path after the last confirmed command. Ignore stale and duplicate tails, reject commands beyond the window and check each target against the fresh applied cursor.

Compare paced and direct travel after the opening. The `_extend` variants continue the respective rule across fresh poses. The `_age` variants instead target whole 60 Hz periods since fresh pose preparation plus four steps, capped at the available prefix. The extra four steps represent 9.33 cm of nominal travel beyond the pose-age estimate. Keep the same bounded capsule in all four cases.

The three delays produced 14, 15 and 17 clock intervals across twelve visits respectively. Each branch extended the path on 4–16 fresh draws. Count a visit and delay as passing only when the upper moving p95 bound meets 10 cm on every compatible interval. Lead is the maximum time over 10 cm ahead in one moving second. The reversal column measures the largest backward displacement from the first fresh draw through rejoining.

| Mode | Moving p95 cm | Late misses ms | Lead ms | Reversal cm | Passes / 36 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Paced extend | 11.65–28.00 | 0–414 | 104 | 0.65 | 0 |
| Direct extend | 11.67–22.39 | 0–212 | 248 | 0.65 | 0 |
| Paced age | 6.98–28.00 | 0–152 | 0 | 2.34 | 3 |
| Direct age | 9.32–22.39 | 0–152 | 44 | 9.34 | 3 |

At 40 ms the number of visits with a short confirmed path fell from nine to two. A ordinary Wake still had up to 57 ms of short path and B ordinary Frame up to 18 ms. The original reports matched the previous run after excluding the cumulative results.

Both age variants passed only Frame Observe. At 30 ms paced age reached 6.98 cm and direct age reached 9.32–9.34 cm. Both reached 9.33 cm at 40 and 50 ms. At every delay the other eleven visits had already missed more than 50 ms before fresh presentation under every compatible interval. Late misses alone stayed within 50 ms on seven visits with paced age and ten with direct age at each delay.

Keep the experiment offline. Next measure the earliest feasible catch-up before fresh presentation from the first admission and observed opening. Compare the travel budget on each recorded draw with the distance needed to reach 10 cm at display time. Separate late evidence from insufficient travel and retain the pose-age control for the rest of the second.

### Early reach after opening and admission

Repeat the [cumulative comparison](#cumulative-admission-during-walking-recovery). Read `direct_age.reach` on each clock interval. Freeze the foot history through the draw preceding the first usable admission. That history includes up to four speculative steps at walking cadence after observing the opening. Until fresh presentation, [bound forward reach](../../../knowledge/algorithms/walk-early-reach.md) on each display by both the confirmed path and cumulative travel since that preceding foot. Ignore collisions and lateral error. Allow perfect tracking from fresh presentation.

Each draw reports the nominal travel budget, maximum confirmed progress and optimistic reach with zero, one or two additional steps per eligible draw. The required progress interval spans the host samples that could show this draw. Subtract 10 cm from regional progress to obtain the minimum forward distance needed. Negative requirements mean a stationary foot can already be sufficiently far forward. Count a forced miss only when every compatible display misses. The following counts require more than 50 forced milliseconds in every compatible notification schedule for that visit and delay.

| Delivery ms | Before first usable display | Original allowance | One extra step | Two extra steps |
| ---: | ---: | ---: | ---: | ---: |
| 30 | 7 | 11 | 8 | 7 |
| 40 | 8 | 11 | 9 | 8 |
| 50 | 9 | 11 | 10 | 9 |

At 40 ms A spaced Frame already missed 57–63 ms before usable evidence reached presentation. The first usable draw allowed 9.33 cm and required 4.00–8.67 cm. B spaced Wake instead missed 44–47 ms before usable presentation, with 8.66–13.33 cm needed on that first draw against the same 9.33 cm allowance. These counts depend on the fixed earlier movement.

Replay the additional steps through the actual capsule in `direct_plus_one_age` and `direct_plus_two_age`. Grant them only on early draws that already have both opening and admission. Restore the original limit on the first fresh draw and retain the pose-age rule. The audit checks the early lower bound separately on every branch.

| Extra steps | Passes / 36 | First fresh reversals / 36 | Maximum jump cm | Maximum time over 10 cm ahead, ms |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 3 | 1 | 14.00 | 44 |
| 1 | 3 | 16 | 16.32 | 83 |
| 2 | 0 | 29 | 18.66 | 110 |

One extra step gained A spaced Frame at 30 ms with a moving p95 of 9.34 cm, but lost Frame Observe at that delay. Only Frame Observe passed at 40 and 50 ms. Count a first fresh reversal when any compatible schedule steps backward by more than 1 mm. Retain the original travel allowance.

### Targeting four steps immediately on opening

In the same report compare `direct_open_age` with `direct_age`. While waiting for the first admission, target the fourth pending foot immediately after observing the opening, or the end of the pending path if shorter. Keep the original travel allowance. The ordinary four-step control waits for whole walking periods after observation. Once a notification is available, both aim at the confirmed tail until the first fresh pose. Recompute the reach bound from each variant's own preceding foot.

The largest measured displacement from the stationary anchor while waiting was 9.33 cm. This is specific to the captured approach. The early target can be speculative even if the commanded movement has stalled. The three visits below met the 10 cm moving p95 goal at every delay, including all compatible clock intervals.

| Visit | 30 ms p95 cm | 40 ms p95 cm | 50 ms p95 cm | Early misses at 40 ms, original → immediate |
| --- | ---: | ---: | ---: | ---: |
| A spaced Frame | 9.32 | 9.34 | 9.34 | 57–63 → 20–26 ms |
| B spaced Wake | 9.33 | 9.33 | 9.33 | 52–58 → 10–13 ms |
| Frame Observe | 9.32–9.34 | 9.33 | 9.33 | 11–15 → 11–15 ms |

Passes increased from 3 to 9 of 36. First fresh reversals increased from 1 to 8 cases. At 30 ms even the passing A spaced Frame and Frame Observe stepped back by 2.33 and 9.34 cm respectively. The maximum time over 10 cm ahead stayed at 44 ms. At 40 ms Wake Promote improved from 110–116 to 64–73 ms of early misses. Seven visits already exceeded 50 ms before usable evidence at this delay. With the original travel allowance the early lower bound still exceeded 50 ms on nine visits at each delay. The other replay reports matched the previous run.

Keep immediate targeting offline. Next test an admission-time estimate of service progress between first notification and fresh receipt. Cap the target at the admitted tail, retain the immediate four-step opening and measure whether the first fresh reversals can be removed without losing the nine passing cases.

### Estimating service after first admission

Repeat the [immediate opening comparison](#targeting-four-steps-immediately-on-opening). Under `open_panel.cumulative`, compare `direct_open_age` with `service_0_age`, `service_2_age`, `service_4_age` and `service_6_age`. All start by targeting up to four pending steps once the opening is observed. In the new arms the first hypothetical notification also carries its regional FIFO admission timestamp. Use that time only once the notification has reached a draw.

The [admission clock](../../../knowledge/algorithms/walk-admission-clock.md) counts whole 60 Hz intervals since admission, using the original host-minus-page midpoint. Add the chosen lead, keep at least the four initial steps, then cap at the delivered tail. Later notifications increase the ceiling without changing the time origin. Use the same travel allowance and fresh pose-age rule in every comparison. The Python audit independently checks each early absolute command number, including draws before receipt.

The table covers twelve visits at 30, 40 and 50 ms successful delivery. Score all 46 compatible schedule intervals. Require every interval to pass for a given visit and delay. Count a reversal if the first fresh draw steps backward over 1 mm for any interval. Time ahead is the maximum duration over 10 cm ahead during one moving second.

| Early goal | Moving p95 cm | Maximum time ahead ms | Largest jump cm | First fresh reversals / 36 | Passes / 36 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Delivered tail | 9.32–22.39 | 44 | 13.99 | 8 | 9 |
| Service + 0 | 14.00–28.00 | 0 | 16.34 | 0 | 0 |
| Service + 2 | 11.67–23.35 | 0 | 16.33 | 0 | 0 |
| Service + 4 | 7.01–22.39 | 0 | 16.34 | 0 | 9 |
| Service + 6 | 4.68–22.39 | 0 | 14.00 | 0 | 9 |

Both longer leads preserved all three delays for A spaced Frame, B spaced Wake and Frame Observe. Neither gained another visit. They eliminated first fresh reversals on these traces. Later steps still reversed by over 1 mm in 24 cases, with a maximum of 6.49 mm. The service comparison left the earlier replay reports unchanged.

### Pausing service after admission

Read `pause` on the same recorded branches. Delay regional movement by zero, two, four or six walking periods from restart. Hold the last accepted anchor during the pause and then shift the regional trajectory by the selected duration. Keep the notification times and page motion fixed. Stop scoring at the original first fresh presentation because a delayed region could send different poses. This is a sensitivity check on early lead. It does not simulate transport feedback or establish a whole-second p95 under a stall.

| Pause | Delivered tail | Service + 4 | Service + 6 |
| --- | ---: | ---: | ---: |
| 0 ms | 44 ms | 0 ms | 0 ms |
| 33.33 ms | 66 ms | 0 ms | 0 ms |
| 66.67 ms | 109 ms | 0 ms | 45 ms |
| 100 ms | 157 ms | 41 ms | 129 ms |

Entries give the largest upper bound on time over 10 cm ahead before fresh presentation. With a 100 ms pause the peak forward displacements were 30.31, 11.66 and 16.33 cm respectively. Across the 36 cases, a compatible schedule could exceed 50 ms ahead in 18, zero and 15 cases respectively. The four-step lead can still exceed 10 cm. Twelve cases allowed some early lead beyond that threshold under the longest pause.

Use service plus four as the offline reference. It preserved the same nine passes as plus six with less exposure to delayed progress, at the cost of a larger maximum jump. The remaining 27 cases still miss the moving goal. Next compare the timestamped estimate with a clock starting at local notification receipt, including jitter and stale or missing first notifications. Keep the original receipt schedules and pause checks for comparison.

### Starting the service clock at receipt

Repeat the [admission clock comparison](#estimating-service-after-first-admission) with the same twelve recordings. Under `open_panel.receipt`, `timestamp_age` uses the regional time of the first extension, assumed to be repeated on every cumulative update. The [local clock](../../../knowledge/algorithms/walk-receipt-clock.md) starts at the first surviving arrival. Use its elapsed time directly in `receipt_age` or add the profile's nominal 40 ms one-way delay in `receipt_base_age`. All three keep the four-step lead, delivered prefix cap, travel budget and fresh pose rule.

Alternate 30 and 50 ms delays starting at either extreme for the jitter trials. At 40 ms separately replay the first tail immediately after the second or drop the first update. Use arrival order and retain the greatest tail. Partition each visit at delivery boundaries and at whole 60 Hz periods since receipt for both local estimates. This gives 298 fixed-delay intervals, 196 alternating, 102 stale and 91 lost. A case passes only if moving p95 stays within 10 cm across all its intervals.

| Clock | Fixed passes / 36 | Alternating passes / 24 | Stale passes / 12 | Lost passes / 12 | Worst time over 10 cm ahead with 100 ms pause |
| --- | ---: | ---: | ---: | ---: | ---: |
| Regional admission | 9 | 6 | 3 | 0 | 41 ms |
| Local receipt | 1 | 1 | 0 | 0 | 0 ms |
| Local receipt + 40 ms | 9 | 6 | 3 | 0 | 61 ms |

The allowance preserved the regional clock's passing visits at every fixed delay and both alternating orders. These were A spaced Frame, B spaced Wake and Frame Observe. Without the allowance only Frame Observe passed when the first delay was 30 ms. Stale scores matched fixed 40 ms for every interval. Every earlier report matched the previous run.

No first fresh draw reversed by over 1 mm. Eight visits per profile still reversed later with each clock. No clock spent time over 10 cm ahead on the original timeline or before fresh presentation with two or four periods of simulated pause. The final column covers only the period up to the first fresh presentation, with six periods of pause and unchanged notification times.

After first loss every clock already missed at least 98 ms before fresh presentation, exceeding the 50 ms budget. Worst moving p95 reached 35.00 cm and time over 10 cm behind reached 478 ms. Even repeating the original timestamp on later updates left this gap. Keep the regional estimate as the offline reference. Next measure how soon a second copy would need to arrive and whether replacing a later update can recover the three passing visits at a fixed message count. These hypothetical updates have no effect on live traffic.

### Repeating the first admission

Repeat the [receipt clock comparison](#starting-the-service-clock-at-receipt). Inspect `open_panel.repeat` for the [copy schedules](../../../knowledge/algorithms/walk-admission-repeat.md). Repeat the first tail and its timestamp before the next extension. Use the regional clock with four steps of lead. Pay for the copy by omitting the second update, or the third in profiles beginning with `third_`. The other sends keep their timestamps. Each strategy sends 75 messages across twelve visits, counting the lost originals. No decision depends on knowing that a packet was lost.

At nominal 40 ms delivery, lose the first packet and omit the second update. Sweep the copy gap in whole milliseconds from zero up to the next extension, excluded. The zero gap represents two sends at the same instant. For each of 2,732 gaps across visits require moving p95 within 10 cm under every compatible clock interval. Resolve `sweep[].slots` against `scores`. The inclusive ranges in `passing_ms` preserve any gaps between successes.

| Visit | Passing copy gaps | First failing gap | Worst time outside 10 cm before fresh presentation at that gap |
| --- | ---: | ---: | ---: |
| A spaced Frame | 0–35 ms | 36 ms | 87 ms |
| B spaced Wake | 0–42 ms | 43 ms | 96 ms |
| Frame Observe | 0–33 ms | 34 ms | 64 ms |

At each boundary a compatible clock moved receipt to the next draw and raised worst moving p95 to 14.00 cm. No other visit passed at any gap. The common limit of 33 ms applies to this integer sweep with the original presentation schedule.

For the fixed policy send the copy after 16,667 microseconds. Use 30, 40 and 50 ms one-way delays, then alternate the extremes in both orders. Assign delays by transmission number before removing a lost first packet. In the slow-first profile the copy can arrive before the original. Each profile lists its score indices under `profiles`. Check the passing names in `passing_profiles`.

Both choices retained the same three passing visits across all five delay profiles, with and without first loss. That gives 9 of 36 fixed cases and 6 of 24 alternating cases for each choice and loss condition. With first loss at 40 ms the pass count rose from zero to three of twelve. No first fresh draw reversed by more than 1 mm. Eight visits per profile still reversed later. Simulated pauses of two and four periods yielded zero time over 10 cm ahead before fresh presentation. At six periods the maximum was 41 ms. The 644 distinct schedule and clock combinations include the sweep. Earlier reports, including stale updates, were unchanged.

For each of 60 visit and delay pairs compare the upper time over 10 cm behind against the original regional clock with all updates delivered. Use that same reference after loss to measure the remaining cost of recovery. The maximum increase compares paired observations. It can occur on a different visit from the maximum absolute duration.

| Omitted update | First packet | More time behind / 60 | Largest increase | Longest time behind | Moving p95 increased by over 1 mm / 60 |
| --- | --- | ---: | ---: | ---: | ---: |
| Second | Delivered | 25 | 124 ms | 422 ms | 4 |
| Third | Delivered | 17 | 122 ms | 400 ms | 0 |
| Second | Lost | 31 | 138 ms | 425 ms | 9 |
| Third | Lost | 25 | 163 ms | 403 ms | 4 |

Omitting the third update reduced the frequency of regressions but increased the worst paired penalty after loss. On B ordinary Wake at 50 ms it added 163 ms, including 122 ms of extra misses from fresh presentation onward. Even with successful first delivery that case added 122 ms while p95 changed by less than 0.1 mm.

Keep both comparisons offline. A future extension cannot fund a live repeat unless the sender can reserve capacity. Next test coalescing a pending extension when a newer tail is already available at send time. Account for visits without a replacement and for loss of both early sends. Retain the original traffic and timing controls.

### Reserving a repeat and coalescing later admissions

Repeat the [first admission experiment](#repeating-the-first-admission). Inspect `open_panel.reserve.plans` and resolve the indices under each plan's `profiles` against `open_panel.reserve.scores`. Use the same regional timestamp, four-step lead, 30/40/50 ms fixed delays and two alternating orders. Every delay pattern advances in send order even on loss.

The [reservation](../../../knowledge/algorithms/walk-admission-reserve.md) allows one extra message per visit. Send the initial tail immediately and repeat it after 16,667 microseconds unless a newer tail has already gone out. Under `original` send each extension once. The numeric plan keys give the maximum hold in microseconds on each extension after the copy. Zero disables waiting. If a newer extension arrives by the waiting one's deadline, transmit the newer prefix immediately and stop holding. Otherwise send at the deadline, including the final update. The sender never needs to know whether a packet arrived.

Count every transmission in `sends`, including lost messages. Each pair gives microseconds from first admission and an absolute tail. Compare delivery of all messages, loss at first admission and loss through 16,667 microseconds inclusive. Apply the same time window to both schedules. On these traces the latter window covers only one original message. It covers both early transmissions with the one-period repeat.

In `paired`, subtract the original schedule's upper error and lag from the candidate's upper values for the same visit, delay pattern and loss window. Lag counts milliseconds over 10 cm behind during the moving second. A positive delta means a regression. Require every compatible interval to pass the 10 cm moving p95 goal. Each condition has 60 cases across twelve visits.

| Maximum hold | Copies paid for / 12 | Total sends | More lag with intact delivery / 60 | Largest added lag intact | Largest added lag after first loss | Largest added lag after joint loss |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 0 | 87 | 1 | 5 ms | 0 ms | 118 ms |
| 16,667 µs | 2 | 85 | 15 | 73 ms | 12 ms | 164 ms |
| 33,334 µs | 7 | 80 | 23 | 75 ms | 22 ms | 164 ms |
| 50,000 µs | 8 | 79 | 25 | 144 ms | 41 ms | 239 ms |

The original 75 sends passed 15 cases intact and none under either loss window. Every hold retained 15 passes intact, recovered 15 after first loss and passed none after joint loss. The longest hold still spent four extra messages. Under joint loss it increased moving p95 by up to 9.33 cm relative to the original schedule with the same outage.

With zero hold the fixed-delay cases matched the original lag and p95 under intact and joint delivery conditions. With alternating delays, inserting a packet flips the subsequent delay order even if the packet is lost. After joint loss, the two affected comparisons changed lag by +118 and −118 ms. With only the first packet lost the zero-hold copy reduced lag in 55 cases, tied in five and lowered the worst moving p95 from 35.00 to 23.34 cm. No first fresh reversal exceeded 1 mm. The maximum time over 10 cm ahead during the six-period pause remained 41 ms.

#### Spacing the two sends across the same outage

Keep zero hold and the same 16,667 µs outage. Vary only the copy timer in `gap_17` through `gap_33`, in whole milliseconds. All timers fire after this outage. The second original extension came later than 33 ms on all twelve visits, so every timer consumed one additional message per visit. A longer outage can erase both early sends.

| Copy timer | Passes after outage / 60 | Passing visits with 50 ms copy delivery |
| --- | ---: | --- |
| 17–23 ms | 15 | A spaced Frame, B spaced Wake, Frame Observe |
| 24–25 ms | 13 | A spaced Frame, B spaced Wake |
| 26–32 ms | 11 | B spaced Wake |
| 33 ms | 9 | None |

Both fixed 50 ms and alternating fast-first take 50 ms to deliver the copy. They lose the same visit at each boundary. With intact delivery every gap retained 15 passes. Across 1,033 distinct histories and clock intervals for the reserve comparison, all earlier replay reports were preserved.

Use 20 ms as the offline reference, in the middle of the seven successful integer gaps. After the outage it reduced lag in 55 cases and tied in five against the matching original schedule. Worst moving p95 fell from 35.00 to 23.34 cm. Worst lag fell from 478 to 355 ms. With intact delivery the largest lag increase was 5 ms under alternating delays. The six-period service pause allowed at most 40 ms over 10 cm ahead after the outage. No first fresh reversal exceeded 1 mm.

This costs 87 hypothetical sends instead of 75 and still misses 45 of 60 cases. Keep live traffic unchanged. Next measure the sender's available dispatch times against the 17–23 ms interval, including timer delay and longer outages. Count extra messages and bytes separately before proposing a transport change.

### Dispatching the reserved copy

The [dispatch oracle](../../../knowledge/oracles/walk-admission-dispatch.md) reads individual visit directories from the [reserve comparison](#reserving-a-repeat-and-coalescing-later-admissions). Use the same twelve S5 WebTransport recordings, including both order controls and both trigger modes.

```sh
cargo build --offline -p osage-paris-server --example walk_admission_timer
python3 worlds/ville-paris/check-door-dispatch.py \
    target/debug/examples/walk_admission_timer \
    "$observe"/frame-{frame,wake} "$promote"/frame-{frame,wake} \
    "$spaced_a"/frame-{frame,wake} "$ordinary_a"/frame-{frame,wake} \
    "$ordinary_b"/frame-{frame,wake} "$spaced_b"/frame-{frame,wake}
```

All twelve restart sequences and all 75 extension times and tails matched the earlier replay. Use the first regional admission as the time origin. For that session compare the gateway's logged WebTransport state offers (`send_us`) with the inclusive 17–23 ms range, stopping eligibility at the next extension. There were zero offers in range. The first offer after admission came at 6.998–16.453 ms. The first at or after 20 ms came at 39.555–53.638 ms. Waiting for the next ordinary state offer misses this window.

Price one hypothetical cumulative notification per extension. The private fixture carries the restart sequence, cumulative tail and original admission time as unsigned protobuf integers. Give it a one-byte placeholder component identifier. Pack it alone for the recorded actor and tick in a state envelope with the extension time, using the server splitter at 1,200 bytes. A repeated buffer retains the original timestamps.

Every encoded envelope occupied 40 bytes. The 75 updates cost 3,000 bytes. A copy on each visit adds 480 bytes, bringing the total to 3,480. For scale, the session's recorded ordinary state offers totalled 730,202 bytes across the twelve one-second windows starting at first admission. Both accounting methods exclude transport headers, packetisation and retries. The hypothetical component has no registered identifier or live receiver. These counts establish neither delivery nor spare queue capacity.

#### Timer wake and writer availability

Run ten trials per visit and condition with two Tokio workers. Both tasks use a common monotonic clock. The timer task hands the already encoded copy to the receiving task through a one-shot channel. Timestamp wake before the handoff and dispatch immediately after receiving. No socket is opened. Count dispatches in the target range before the next extension. Intersect this condition with dispatch strictly after each simulated outage endpoint. These are timing opportunities, independent of movement accuracy or packet arrival.

First assume the bytes are ready at regional admission. Set a 20 ms deadline and make the receiver available immediately or withhold it through a 21 or 24 ms timer. Then use the recorded age at the first state offer as the starting age of admission. In this second group, compare deadlines at admission plus 19 or 20 ms with a fresh 20 ms timer starting at that offer. The recorded offset is supplied directly. No cross-host clock estimate is being tested.

The first run overlapped workspace linking. A second run followed the workspace tests. Both use the same twelve inputs. The host load was uncontrolled. Report nearest-rank p95 for elapsed time since admission in milliseconds. Each count is out of 120.

| Clock and receiver | During linking p95 | In range | After tests p95 | In range |
| --- | ---: | ---: | ---: | ---: |
| Admission + 20 ms, ready immediately | 21.80 | 120 | 21.40 | 120 |
| Admission + 20 ms, busy through 21 ms | 22.66 | 117 | 22.50 | 120 |
| Admission + 20 ms, busy through 24 ms | 25.72 | 0 | 25.56 | 0 |
| First offer available, admission + 19 ms deadline | 21.05 | 120 | 20.81 | 120 |
| First offer available, admission + 20 ms deadline | 22.30 | 116 | 21.86 | 120 |
| First offer available, offer + 20 ms deadline | 37.67 | 0 | 37.63 | 0 |

For the admission + 20 ms deadline armed at the first offer, wake p95 was 21.93 and 21.79 ms respectively. The maximum dispatch times were 25.68 and 22.00 ms. No next extension preempted the copy in these trials.

All in-range dispatches survived the original 16,667 µs outage by construction. With an outage through 20 ms inclusive, the 19 ms deadline left 91 and 79 useful opportunities. The admission + 20 ms deadline armed at the first offer retained 116 and 120. At 23, 25 and 33 ms no dispatch can both outlast the outage and meet the inclusive 23 ms cutoff. A late copy may still help a subset of visits, as the [integer sweep](#spacing-the-two-sends-across-the-same-outage) shows.

Keep admission + 20 ms as the offline reference. A timer starting a full 20 ms after the state offer missed every trial, and reusing an existing state offer could not meet the deadline. Next exercise the deadline against an actual local outbox with ordinary traffic, a draining session and cancellation on a newer tail. Measure queue delays and displaced state bytes. Keep the candidate off the live protocol until the receiver, clock assumptions and message budget have been checked.

### Dispatch at a local outbox

Save the [dispatch capture](#dispatching-the-reserved-copy) as `dispatch.json`. Run the [paired writer check](../../../knowledge/oracles/walk-admission-outbox.md) from the repository root.

```sh
export OSAGE_ADMISSION_CAPTURE="$(realpath dispatch.json)"
cargo test --offline -p osage-server --lib outbox::admission -- \
    --include-ignored --nocapture --test-threads=1 > outbox.log
python3 worlds/ville-paris/summarize-door-outbox.py dispatch.json outbox.log
python3 worlds/ville-paris/walk_admission_buffer.py dispatch.json
```

For each session replay the state offers in the first 100 ms after regional admission. These twelve visits each had three batches with two parts. Use the original ticks, preparation timestamps, offer offsets and encoded lengths. The payloads are synthetic. Each part uses a stable component key so that a newer tick can replace that part in a scoped queue. Verify every delivered ordinary buffer against the expected bytes after the server splitter.

Both local writers read the real gateway outbox. Both receive the initial notice after the first ordinary batch. Only the candidate retains an encoded copy. It checks ready messages before the 20 ms timer, cancels on a newer tail or session drain, and discards a late copy after 23 ms. Tests cover a ready deadline and a notice already dequeued before cancellation. This test writer does not open a transport connection.

Run five pairs per visit and condition with both queue types. Measure queue delay from the start of enqueue through encoding. Report the nearest-rank p95 of the paired differences for ordinary ticks present on both sides. Count a displaced tick only if the control delivered it and the candidate did not. The writer waits in the service trials only after it accepts a copy. The initial busy trials instead hold both writers before their first read.

One run during workspace compilation gave the following results. Each row represents 60 pairs. Times include scheduling noise. A positive service time is a simulated wait.

| Queue | Initial busy ms | Copy service ms | Copies dispatched | Paired added p95 ms | Additional ordinary bytes lost |
| --- | ---: | ---: | ---: | ---: | ---: |
| Public | 0 | 0 | 50 | 0.079 | 0 |
| Public | 0 | 10 | 57 | 0.068 | 0 |
| Public | 0 | 30 | 57 | 9.999 | 0 |
| Public | 0 | 60 | 52 | 39.561 | 0 |
| Scoped | 0 | 0 | 54 | 0.039 | 0 |
| Scoped | 0 | 10 | 55 | 0.015 | 0 |
| Scoped | 0 | 30 | 50 | 9.956 | 0 |
| Scoped | 0 | 60 | 49 | 29.181 | 85,235 |

Every initial wait of 24 or 55 ms expired the copy, with zero additional displaced bytes. At 55 ms the scoped controls already omitted 121,725 bytes through coalescing. With 60 ms of copy service the scoped candidate displaced 42 ordinary ticks. Only 138 of the 180 ticks remained paired for delay measurement in that condition.

### From the outbox to packet construction

The [buffer replay](../../../knowledge/algorithms/walk-admission-buffer.md) starts at the same first ordinary batch. Each of the twelve traces admitted a reconstructed pending suffix in an 8,192-byte buffer with 33 bytes of cost per record. Each standalone 40-byte notice therefore costs 73 bytes of queue space. Use the original state stream alone, with the initial notice immediately after the second part, and with an additional copy at 20 ms. Run to the first empty observation of the original queue, retaining any trial backlog.

The trace samples the construction counter before reading free space. Retain every compatible count at the space reading and at enqueue. Split service opportunities between the second part and the next counter around the timer. Compare one intact record per opportunity with a limit equal to the original record's byte cost. Both models hold service opportunities fixed. Neither can establish actual packet arrival.

Under FIFO service both models evicted the first notice and its copy in four visits. In the other eight, the earliest compatible construction of the initial notice was 76.041 ms after admission. The earliest copy was at 78.845 ms. Checking available room immediately before copying produced exactly the same outcomes. A later ordinary offer could still evict a notice.

With a record per opportunity, the initial notice displaced additional ordinary payloads in five to six visits and the copy in five to six, with up to 1,383 bytes at each comparison. With the byte limit the initial notice displaced up to 4,796 bytes and the copy caused no further ordinary evictions. Both controls can leave ordinary records pending at the original drain.

As a sensitivity check, construct a waiting notice before ordinary records, retain arrival order for eviction, and suppress the copy if the first notice is still pending. Both service models now admit a first construction by 23 ms in six visits, with no visit guaranteed to meet the deadline. The initial notice alone caused additional ordinary evictions in at least nine visits under record service and eleven under byte limits. The latter allowed up to 6,231 displaced bytes.

Keep these mechanisms offline. Next compare carrying admission evidence inside the existing second part with the standalone notice. Preserve both part limits and ordinary components. Check actual construction opportunities and evictions before counting any gain in displayed accuracy.

### Attaching the notice to the second state part

Reuse the [outbox experiment](#dispatch-at-a-local-outbox) and pass its log to the buffer replay.

```sh
python3 worlds/ville-paris/walk_admission_buffer.py dispatch.json --append-log outbox.log
```

Append the private notice to the ordinary values of the first batch. On all twelve traces the batch tick matched the admission tick and preparation followed admission by 5.319–15.349 ms. The two-part reconstruction kept its 1,383-byte limit. The first buffer remained byte-identical. Decoding the second and removing the final notice restored every field of the original second part. Its length rose from 647 to 673 bytes, an increase of 26 bytes. For twelve initial admissions that adds 312 bytes compared with 480 bytes for twelve standalone notices, without another record charge. This checks only the first notification per drain.

In the same run the immediate, zero-service copy dispatched in 57 public and 60 scoped trials out of 60 each. Neither queue displaced any ordinary bytes in those trials. The 60 ms copy wait displaced 55 ticks and 111,600 bytes on the scoped queue. The earlier 42-tick result therefore depends on scheduling.

Compare the original second part, the standalone initial notice and the enlarged second part under each compatible construction history. Count the original 647 bytes when the enlarged second part is lost or pending. Keep the two original part boundaries.

| Construction model | Enlarged part constructed | Enlarged part evicted | Visits with additional ordinary evictions | Largest additional eviction total per visit | Ordinary bytes still pending at control drain |
| --- | ---: | ---: | ---: | ---: | ---: |
| One record per opportunity | 8 | 4 | 0 | 0 | 0 |
| Original byte limit per opportunity | 8 | 4 | 6 | 4,796 | 0–2,030 |

With one record per opportunity the attachment retained the original construction rank in all eight surviving visits. The separate notice would have used the next opportunity. Under byte limits the enlarged part instead used that next opportunity, matching the standalone notice. The two ranks fell inside the same sampled interval in every surviving visit. Neither model established an earlier construction time. The earliest lower bound was 76.041 ms after admission. Neither approach restores the 23 ms target on these schedules.

Keep the protocol unchanged. Next bound the benefit of retiring superseded ordinary state before construction. Use the same opportunities and charge every removed part. Separate the visits with no early service from those where backlog is the obstacle. Require evidence that a replacement covers the older components before applying any such policy to a real queue.

### Retiring older state before construction

Use the same twelve dispatch captures and measured attachment sizes. Run the independent component check with the local Grenelle manifest used in the splitter study.

```sh
python3 worlds/ville-paris/walk_admission_buffer.py dispatch.json --append-log outbox.log --retirement
cargo test --offline -p osage-paris-server --test walk_split_budget -- --include-ignored --nocapture
```

At the first offer, let the sender retire up to *k* of the oldest records still waiting, after accounting for construction before the offer. Sweep from zero to the length of the initial suffix. Keep both new parts in order and append the 26-byte notice to the second. Treat the whole new batch as available for comparison. This is an optimistic experiment. The queue traces contain lengths, ticks and counters but lack the entity and component keys needed to authorize any removal. Zero retirement reproduces every attachment outcome above.

Removing the entire backlog cost 77 records across the twelve visits, or 75,214 payload bytes plus 2,541 bytes of queue charges. Each visit lost 4,707–6,878 payload bytes to retirement. A retired record that the control evicted counts once as retired and never as spared. The table counts additional evictions relative to the original ordinary stream.

| Service after full retirement | Constructed by control drain | Evicted | Additional payload evicted | Possibly constructed by 23 ms | Guaranteed by 23 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| One record per opportunity | 12 | 0 | 0 | 6 | 0 |
| Original byte limit | 10 | 2 | 2,030 | 2 | 0 |

Six visits had no construction between the second offer's counter and the next sample after 23 ms. Four visits offered two opportunities in that interval and two offered four. Only the four-opportunity visits admitted both parts under the byte limit. A 647-byte slot cannot carry the 673-byte attachment. Every relevant interval extends beyond the deadline.

For each visit the summary takes the smallest payload retired by any oldest-first prefix with a feasible lower bound by 23 ms. Across the six possible record cases the minima ranged from 4,697 to 6,737 bytes. Under byte limits the two minima were 6,075 bytes (Frame Promote) and 6,878 bytes (B spaced Wake). No prefix guaranteed the deadline. Construction still precedes delivery.

#### Coverage and loss

Use two visitors and 32 passers in a single uninterrupted session. Compare four older ticks against the fifth and repeat at restart. Split at 1,383 bytes. Every entity and component type in all eight older records appeared at a later tick in the new pair. Each new part alone covered four whole older records. This checks complete values with stable entity identities in the generated fixtures only.

Apply the same prefix to two Rust SDK replicas. Deliver the eight older records only to the control, then give both replicas the same subset of the new pair. Compare final component bytes by entity and name. Both windows gave the following counts.

| Fixture | Both parts | First only | Second only | Neither |
| --- | ---: | ---: | ---: | ---: |
| Generated street | 0 | 8 | 26 | 34 |
| Grenelle | 0 | 10 | 24 | 34 |

Leave the live queue unchanged. Even complete coverage before sending loses recovery opportunities when a part disappears. The next measurement needs a construction counter near 23 ms independent of ordinary offers, paired with an uninstrumented control to check whether sampling perturbs service.

### Sampling between ordinary offers

The [independent sampler](../../../knowledge/oracles/walk-datagram-clock.md) reads Quinn's cumulative DATAGRAM count on a 2 ms Tokio interval from Welcome until the writer exits. It skips missed ticks and brackets the stats call with host times. Only the selected visit in each pair enables the timer. Both arms retain the ordinary offer traces and the same server binary.

Use the local Grenelle manifest from the [encoder test](#a-repeat-in-encoded-paris-state). Start from the repository root with the visit bundles already built.

```sh
w=worlds/ville-paris
dir=$(mktemp -d "$OSAGE_CREDIT_RUNS/clock-XXXXXX")
cargo build --offline -p osage-paris-server --bin paris-server
strip --strip-debug -o "$dir/paris-server" target/debug/paris-server
export OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1
export OSAGE_DOOR_DRAW_STRIDE=2 OSAGE_DOOR_DRAW_TRIGGER=observe
for arm in frame wake
do
  python3 "$w/check-door-resend-matrix.py" "$PWD" "$dir/paris-server" "$OSAGE_WALK_MANIFEST" \
    "$dir/$arm" --frame-pair frame --turn-ms 0 --sample-clock "$arm"
done
python3 "$w/check-door-datagram-clock.py" "$dir/frame" "$dir/wake" > "$dir/results.json"
```

Anchor the restart at the regional admission containing the first command that moves the actor after restoration. This works even if the browser drained an earlier queue during the approach. Start the service interval when the second state send returns. If the return reaches or exceeds 23 ms, record the late pair separately. Compare the smallest and largest counter values read entirely inside the interval for a lower bound. Readings outside both ends give an upper bound.

For an additional check use every tick with an increasing admitted tail, anchored at its first extension. Count the construction opportunities since the second part's pre-offer counter. Only the deadline now needs bracketing. This measures a rank, which can include a frame constructed before the send returned. It gives no information about which payload arrived.

The first series overlapped workspace compilation. Both attempts at instrumented Wake failed the existing input-window audit. Their first recorded acknowledgement was already draining, with ten and eight pending commands. Keep those attempts outside the comparison. Repeat all four visits with the same binary after the workspace checks finish. The order was sampled Frame, ordinary Wake, ordinary Frame, sampled Wake. All four passed on the first attempt in the repeat.

| Visit | Second return (ms) | Constructions after return by 23 ms | First increase using offers (ms) | First increase with timer (ms) |
| --- | ---: | ---: | ---: | ---: |
| Sampled Frame | 16.300 | 0 | 37.942–74.932 | 44.134–46.828 |
| Ordinary Wake | 14.179 | 0–1 | 14.177–44.715 | — |
| Ordinary Frame | 8.317 | 0–3 | 8.313–41.372 | — |
| Sampled Wake | 5.557 | 0 | 42.602–74.890 | 47.970–50.646 |

Times are relative to admission. The first increase uses the last read start at the second pre-offer count and the first read end above it. The two sampled visits already showed no early service under offer-only tracing. Timer reads surrounded 23 ms at 22.352–24.651 ms on Frame and 21.606–24.148 ms on Wake. The timer gap p95 was 3.154 and 3.083 ms respectively. Neither restart could construct a new notice by the deadline on that schedule, even with no backlog. The controls remain ambiguous.

| Sampled visit | Admission ticks | Return at or after 23 ms | Eligible ticks | Exact rank using offers | Exact rank with timer | Proven service after return |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | 2,354 | 57 | 2,297 | 209 | 2,237 | 225 |
| Wake | 2,291 | 85 | 2,206 | 47 | 2,149 | 178 |

On the same sampled visits, exact ranks rose from 256 to 4,386 of 4,503 eligible ticks. A read immediately after a send can miss a construction between the send return and that read. The stricter lower bound therefore often remains zero.

| Clock | Preparation to return p95, control → sampled (ms) | First-part send interval p95 (ms) | Send duration p95 (µs) |
| --- | ---: | ---: | ---: |
| Frame | 3.251 → 2.868 | 41.620 → 41.161 | 13 → 13 |
| Wake | 2.371 → 2.271 | 40.347 → 40.865 | 14 → 14 |

The two interval shifts have opposite signs. One pair per clock cannot establish a negligible sampling effect. Keep sampling opt-in. Next compare the timing of incoming acknowledgements and outgoing UDP traffic with the first construction interval to locate the pause on the connection.

### Acknowledgements and UDP at the first construction

Repeat the [two frame pairs](#sampling-between-ordinary-offers) with the server that takes the DATAGRAM count, incoming ACK count, UDP counts in both directions, packet loss and congestion events from one stats snapshot. Keep the two offer-only controls. The 2 ms timer remains opt-in. The original reports can still be read without the additional fields.

```sh
python3 "$w/check-door-datagram-clock.py" "$dir/frame" "$dir/wake" --path > "$dir/path.json"
```

Use the [joint counter check](../../../knowledge/oracles/walk-datagram-clock.md). For each counter, measure the first increase from the reading immediately before the second state send. Express times relative to the regional admission. Counter changes can occur during that call. A received ACK can refer to an older packet, and an outgoing UDP datagram can carry control traffic alone.

All four visits passed on the first attempt. The two sampled restarts both reached 23 ms with zero new ACKs, outgoing UDP datagrams or constructed DATAGRAM frames. On Wake the server had received one UDP datagram by then. Neither control establishes a construction by the deadline.

| Visit | Second return (ms) | First UDP receive (ms) | First ACK, UDP send and construction (ms) | Constructed frames at first increase | Frames by 23 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sampled Frame | 16.746 | 41.385–43.647 | 41.385–43.647 | 3 | 0 |
| Ordinary Wake | 6.250 | 6.248–40.212 | 6.248–40.212 | 3 | 0–3 |
| Ordinary Frame | 7.292 | 7.290–43.737 | 7.290–43.737 | 4 | 0–4 |
| Sampled Wake | 9.076 | 19.422–21.586 | 79.811–82.631 | 6 | 0 |

The three increases in the shared column occupy the same interval on each visit. Their order is unresolved. On sampled Wake two UDP receives had already been recorded at the last unchanged construction count. The first higher reading added one receive, one ACK and six UDP sends. On sampled Frame the corresponding increases were one receive, one ACK and three sends. No loss or congestion-event counter changed through either first construction. The initial congestion windows were 2,904 and 5,051 bytes. Neither quantity establishes how much sending credit was available.

Relative to the controls the sampled p95 first-part interval shifted by +482 µs on Frame and −558 µs on Wake. Preparation to return shifted by −242 and −387 µs and send duration by +1 and 0 µs. The timer gap p95 reached 3.191 and 3.175 ms. Keep these timing comparisons descriptive.

#### Distinct increases after a pause

Across each sampled visit, count only the first extension of the input FIFO per tick. Exclude second returns at or beyond 23 ms. Group ticks waiting on the same initial construction count. Count one increase for the group even if several frames appear at once. For the subset with no construction through the deadline, require an upper bound of zero from the pre-offer reading. Count an ACK in the construction gap whenever the ACK count rises between the last unchanged and first higher DATAGRAM snapshots, including cases with earlier ACKs.

| Visit | Eligible ticks | Distinct increases | With ACK in gap | Ticks with no construction by 23 ms | Distinct increases for these ticks | With ACK in gap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Sampled Frame | 2,229 | 2,178 | 292 | 188 | 158 | 157 |
| Sampled Wake | 2,250 | 2,181 | 389 | 239 | 207 | 207 |

All 4,359 distinct increases shared a gap with outgoing UDP traffic. Among the 365 increases after a confirmed pause, 364 also shared a gap with a received ACK. The sole exception covered Frame ticks 4360 and 4361. Both started at construction count 6252. The increase to 6253 fell 82.730–84.439 ms after the recorded S5 cut installation. It occurred with two UDP sends and no new UDP receive.

These counts describe observed intervals. Grouping by counter removes repeated observations of a single increase, but neighbouring intervals still belong to the same connection. The association cannot establish why the sender waited. Next test whether reducing the ordinary bytes offered while the queue is occupied shortens the pause. Measure the effect on unrelated state freshness and retain a full-rate control.

### A smaller transform payload under pressure

Use the same local build, manifest, draw schedule and fresh output directory procedure as for [periodic sampling](#sampling-between-ordinary-offers). Replace the matrix loop and the analysis with the following commands. Both arms now enable the periodic sampler and the budget trace.

```sh
for arm in frame wake
do
  python3 "$w/check-door-resend-matrix.py" "$PWD" "$dir/paris-server" "$OSAGE_WALK_MANIFEST" \
    "$dir/$arm" --frame-pair frame --turn-ms 0 --pressure-arm "$arm"
done
python3 "$w/check-door-datagram-clock.py" "$dir/frame" "$dir/wake" --pressure --path > "$dir/budget.json"
```

The [writer experiment](../../../knowledge/algorithms/datagram-transform-pressure.md) reads free payload space once after splitting. Call a two-part batch pressured if its original payload exceeds that reading. The treatment omits transforms of one entity parity on those batches, alternating on each hit. Keep all other values and both envelopes in place. The walker’s transform participates in the experiment. Its walking pose carries the input acknowledgement separately. The control makes the same decisions with omission disabled. The pressure test excludes record charges, so a batch can still displace older state without triggering it.

All four S5 visits passed their first attempt. On the walking connection the two treatment visits triggered on 246 of 6,972 batches. They omitted 4,204 transforms. The 239,358 bytes saved represent 47.75% of the 501,264 original payload bytes on those batches and 1.69% of 14,169,489 original payload bytes over both visits. These are encoded bytes offered to the transport. Each comparison uses the unmodified encoding of the same batch.

| Input clock and budget | Pressured / total | Restart free bytes | Restart bytes | Frame count increase by 23 ms | Next space reading (ms) | Pending records then |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame full | 105 / 3,529 | 5,384 | 2,030 | 0 | 41.728 | 5 |
| Frame reduced | 121 / 3,508 | 498 | 1,061 | 8 | 43.877 | 3 |
| Wake full | 144 / 3,603 | 1,192 | 2,030 | 0 | 43.165 | 5 |
| Wake reduced | 125 / 3,464 | 192 | 1,061 | 0 | 55.118 | 11 |

Count increases from the pre-offer reading of the first part. For Frame reduced, the first increase after the second pre-offer reading was 14.284–16.679 ms after admission. The [FIFO suffix fit](../../../knowledge/algorithms/datagram-pending-suffix.md) at the next offer still contained three records with 1,708 payload bytes, including both new parts. All eight constructions therefore served older state under this model. The same test leaves both new parts waiting in every visit. No restart pair met the deadline.

The fit used a 33-byte charge on every connection. It treated three earlier zero-space readings on Frame reduced and four on Wake reduced as lower bounds on occupancy. Every positive sample required an exact suffix. Both restart offers had to succeed, with no younger offer before the measured snapshot.

#### Transform age at the browser

Record entity identifiers in decoded state fragments. Match the timestamp and byte count of each read to the corresponding offer. At every host millisecond, subtract the latest preparation time already received from the sample time. Late older packets cannot refresh a transform. Repeat for both browser clock offsets and report the two nearest-rank p95 values in milliseconds. This measures the age of received data. A stationary actor can remain correct with an old value.

All visits observed the same 36 entities other than the walker. The table covers the same 33 entities with at least ten transform receipts prepared in the second before the cut. The report also includes all 36. Anchor the first interval at cut installation and the recovery intervals at cut removal.

| Clock and budget | Last second before cut | 0–1 s after removal | 1–2 s after removal |
| --- | ---: | ---: | ---: |
| Frame full | 95.1–98.1 | 2,380.5–2,382.5 | 85.8–88.2 |
| Frame reduced | 86.5–89.0 | 2,212.6–2,215.6 | 92.2–95.0 |
| Wake full | 94.4–96.6 | 3,028.3 | 4,009.3 |
| Wake reduced | 87.9–90.8 | 2,534.7–2,537.7 | 166.4–169.0 |

Frame reduced had older frequent transforms in the second recovery interval. Wake full had a long restoration delay. Its restart state was prepared 1,996 ms after cut removal, compared with 535 ms on Wake reduced. With one pair per clock and different recovery schedules, the large Wake difference cannot be attributed to the budget. Retain the full-rate default. Next check whether applying a budget earlier, before the free space falls below a full pair, can bound the backlog without losing the last update of a sparse entity.

### An earlier trigger with deferred transforms

Reuse the build and environment from [periodic sampling](#sampling-between-ordinary-offers) with a fresh directory. Run both arms with the three-pair threshold. Only the treatment defers values.

```sh
for arm in frame wake
do
  python3 "$w/check-door-resend-matrix.py" "$PWD" "$dir/paris-server" "$OSAGE_WALK_MANIFEST" \
    "$dir/$arm" --frame-pair frame --turn-ms 0 --pressure-arm "$arm" --reserve-pairs 3
done
python3 "$w/check-door-datagram-clock.py" "$dir/frame" "$dir/wake" \
  --pressure --path --reserve-pairs 3 > "$dir/budget.json"
```

The [writer](../../../knowledge/algorithms/datagram-transform-pressure.md) acts when the current free payload space is strictly less than three times the encoded pair length. It keeps the alternating parity rule. A held value can be superseded only by a transform of the same entity in the next automatic state at a strictly later tick. The writer offers all remaining transforms at the original tick before the next delivery, including on a lifecycle boundary. It also flushes on a 40 ms receive timeout. A late task wake can extend this interval. This protects the last value from deliberate omission by the writer, while network loss remains possible.

All four visits completed on their first attempt. On the two treatment connections the budget deferred 6,430 transforms in 377 of 7,003 publications. The next state superseded 6,103 values. The writer offered the remaining 327 in 30 extra datagrams, including 18 timeout flushes. Charging the extra 18,837 bytes left 347,093 bytes saved out of 14,230,332 original bytes (2.44%). The longest time from the second send return to a restoration call was 43.859 ms.

| Visit | Queue occupancy p95 (bytes) | Pending records before restart | Pending payload (bytes) | First construction increase (ms) | Frames by 23 ms | Next space reading (ms) | Pending records then |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame full | 4,872 | 6 | 6,045 | 24.882–26.469 | 0 | 54.519 | 4 |
| Frame early | 1,522 | 12 | 6,366 | 23.109–24.714 | 0 | 48.038 | 6 |
| Wake full | 6,027 | 7 | 6,737 | 12.986–14.391 | 6 | 41.665 | 1 |
| Wake early | 2,771 | 11 | 5,450 | 86.977–89.035 | 0 | 47.253 | 13 |

Occupancy is the drop from the connection's initial free space at each budget decision, capped at 8,160 bytes. Use the 33-byte record charge and the [suffix fit](../../../knowledge/algorithms/datagram-pending-suffix.md) at the first restart offer and the first offer after the original pair. Count the first increase after the second pre-offer reading. Count frames by the deadline from the first pre-offer reading. Times are relative to admission.

Both treatment visits showed lower p95 occupancy but more records waiting at restart. Neither saw a construction by 23 ms. Wake full had six early constructions but still held the second part at the next reading. The FIFO fit therefore leaves the second part waiting beyond the deadline in all four visits.

| Visit | Age p95 before cut (ms) | 0–1 s after removal (ms) | 1–2 s after removal (ms) |
| --- | ---: | ---: | ---: |
| Frame full | 105.0–107.9 | 2,280.5–2,283.5 | 203.7–205.9 |
| Frame early | 104.0–105.9 | 2,129.5–2,131.5 | 95.6–98.6 |
| Wake full | 96.6–99.1 | 3,054.4 | 4,046.4–4,047.4 |
| Wake early | 86.8–89.8 | 3,045.8 | 3,831.8–3,833.8 |

Use the [same age measurement](#transform-age-at-the-browser) for 33 frequent entities other than the walker. Restoration timing varies across visits. Restart preparation on Wake came 2,063 ms after cut removal with full service and 1,879 ms with the earlier trigger. These pairs do not isolate the effect of the budget on freshness.

Limit the restoration comparison to original ticks between the lowest and highest browser reads. All six Frame restoration calls in that span occurred during the cut. None of their 72 values appeared in the browser trace. On Wake the writer made one call before the cut, five during and six after. The browser read 55 of 129 restored transforms from five publications. All 55 advanced the freshest preparation timestamp seen for their entity, including four updates for infrequent entities. A read does not prove that the SDK applied the update.

Keep the experiment disabled by default. Next test packing both reduced parts into one datagram when they fit. Track the cost of losing both parts together, the number of records ahead of the restart and the same freshness intervals.

### Packing reduced state under pressure

Use the same local build, manifest and page settings as the earlier trigger. Run the two pairs in fresh directories. Both arms enable the three-pair threshold, alternating transform reduction, deferred flush and counters. Both encode the candidate in component order with the original tick and preparation time. Only the selected arm sends it when it fits the connection limit. Restorations remain separate.

```sh
export OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1
export OSAGE_DOOR_DRAW_STRIDE=2 OSAGE_DOOR_DRAW_TRIGGER=observe
for arm in frame wake
do
  python3 "$w/check-door-resend-matrix.py" "$PWD" "$dir/paris-server" "$OSAGE_WALK_MANIFEST" \
    "$dir/$arm" --frame-pair frame --turn-ms 0 --pressure-arm "$arm" \
    --reserve-pairs 3 --compare-packing
done
python3 "$w/check-door-datagram-clock.py" "$dir/frame" "$dir/wake" \
  --pressure --path --reserve-pairs 3 --compare-packing > "$dir/budget.json"
```

All four visits completed on the first attempt. All 483 reduced pairs on the selected connections fit. Packing saved one record and 15 payload bytes each, or 7,245 bytes in total beyond thinning. Of 8,224 deferred values, newer states replaced 7,735 and the writer reoffered 489 in 37 datagrams. The separate controls had 354 reduced pairs. Different numbers of pressure events preclude treating the difference in total bytes as the effect of packing.

| Visit | Occupancy p95 (bytes) | Pending records at restart | Pending payload (bytes) | Primary send return (ms) | First construction increase (ms) | Next space reading (ms) | Pending then |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame separate | 1,017 | 10 | 5,295 | 11.447 | 49.089–50.288 | 41.634 | 12 |
| Frame packed | 2,154 | 5 | 5,230 | 15.960 | 70.454–72.223 | 49.366 | 6 |
| Wake separate | 2,096 | 0 | 0 | 9.643 | 75.532–79.527 | 37.482 | 2 |
| Wake packed | 3,175 | 5 | 5,168 | 16.687 | 86.804–89.623 | 57.067 | 6 |

Use the [same FIFO fit](../../../knowledge/algorithms/datagram-pending-suffix.md) with a 33-byte record charge. Times start at regional admission. Count from the final primary pre-offer reading to the first construction increase. In all four visits the counter stayed flat from the first pre-offer reading through 23 ms. The next space reading still included the entire restart publication. Wake separate started with full free space and sent an unreduced pair. An empty queue at restart was insufficient to meet this deadline.

Count reduced publications whose ticks fall between the lowest and highest browser read ticks. Group by host time of the first offer. Each cell gives complete / partial / absent primary reads, excluding later restoration. A packed publication cannot arrive partially. Some publications offered during the cut arrived after removal.

| Visit | Before cut | During cut | After removal |
| --- | ---: | ---: | ---: |
| Frame separate | 5 / 0 / 0 | 8 / 0 / 50 | 9 / 0 / 0 |
| Frame packed | 4 / 0 / 0 | 4 / 0 / 56 | 23 / 0 / 0 |
| Wake separate | 10 / 2 / 0 | 1 / 0 / 57 | 14 / 0 / 0 |
| Wake packed | 2 / 0 / 0 | 0 / 0 / 60 | 77 / 0 / 57 |

On Wake packed, the construction counter samples at offers spanned 1,878.807 ms without a construction increment starting at the first post-cut offer. Use the last positive free-space reading bracketed by unchanged construction counts. At 1,906.864 ms after removal, seven records remained. Under the fitted FIFO order, 54 accepted records offered after removal had already left the queue without construction. These include 50 of the 57 absent packed publications. The other seven absences remain unexplained. A missing read alone cannot establish network loss.

| Visit | Frequent transform age p95 before cut (ms) | 0–1 s after removal (ms) | 1–2 s after removal (ms) |
| --- | ---: | ---: | ---: |
| Frame separate | 104.3–107.3 | 351.8–360.8 | 95.6–98.2 |
| Frame packed | 158.6–160.1 | 2,276.1–2,278.1 | 165.2–166.2 |
| Wake separate | 90.6–93.6 | 2,307.8–2,310.8 | 86.8–89.8 |
| Wake packed | 139.9–141.6 | 3,052.0 | 4,042.0–4,043.0 |

The same 33 frequent entities were measured within each comparison. The packed visits already had older transforms before the cut. One visit per cell cannot isolate an effect of packing on freshness.

Take the first offer after cut removal as a separate baseline. On Wake packed that call began 29.241 ms after removal. The next UDP receive occurred at 208.493–208.789 ms. Both UDP transmission and DATAGRAM construction first increased at 1,936.870–1,939.321 ms. The ACK counter first advanced at 2,009.218–2,013.585 ms. These intervals include periodic samples. The other three visits showed construction within 210 ms of removal from their respective baselines.

Keep packing disabled by default. Next compare the timing of the last outbound packet before removal and the first subsequent transmission across repeated cuts. Check whether the long silent interval tracks the time since the last send and whether queued records survive it. The current counters cannot identify the timer that woke the sender.

### UDP silence across repeated cuts

Repeat the [packing comparison](#packing-reduced-state-under-pressure) in a second fresh directory using the same binary. Use `prior` for the first series and `dir` for the second. Both series completed all four visits on the first attempt. The [clock reducer](../../../knowledge/oracles/walk-datagram-clock.md) checks common inputs across both series and rejects repeated traces.

```sh
python3 "$w/check-door-datagram-clock.py" "$prior/frame" "$prior/wake" \
  --repeat "$dir/frame" "$dir/wake" --pressure --path --reserve-pairs 3 --compare-packing
```

Combine periodic and pre-offer counter samples on the walker connection. All eight visits had the same UDP transmit count immediately before and after the recorded removal time. Bracket the last send before removal and the first one after it from the surrounding changes in this count. These are connection observations. They cover all UDP transmissions, including packets without state. Times are milliseconds relative to removal. Subtract opposite endpoints to bound silence.

| Series | Visit | Last send | Next send | Silence |
| --- | --- | ---: | ---: | ---: |
| 1 | Frame separate | −21.1 to −18.2 | 56.1–58.6 | 74.3–79.6 |
| 1 | Frame packed | −1,052.1 to −1,050.9 | 99.3–101.3 | 1,150.2–1,153.4 |
| 1 | Wake separate | −958.5 to −956.2 | 208.4–209.6 | 1,164.6–1,168.1 |
| 1 | Wake packed | −122.6 to −121.2 | 1,936.9–1,939.3 | 2,058.1–2,061.9 |
| 2 | Frame separate | −36.8 to −34.4 | 51.3–53.6 | 85.7–90.4 |
| 2 | Frame packed | −196.8 to −194.4 | 1,763.5–1,765.1 | 1,957.9–1,961.9 |
| 2 | Wake separate | −992.4 to −989.9 | 64.3–65.8 | 1,054.2–1,058.2 |
| 2 | Wake packed | −939.3 to −937.9 | 233.1–234.4 | 1,170.9–1,173.7 |

Use the first and last positive space readings wholly inside the guaranteed silence. The DATAGRAM construction count remained constant through a read closing each interval. Under the [FIFO fit](../../../knowledge/algorithms/datagram-pending-suffix.md), count records still pending at the last snapshot over records present initially or accepted between snapshots. Group new offers by host send time. Include restoration calls. Check that the browser trace has enough unmatched offers of each identity to account for every inferred removal.

| Series | Visit | Snapshot window (ms) | Initial | Added before removal | Added after removal | Removed without construction |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Frame separate | −6.9 to 24.6 | 10/10 | 2/2 | 1/1 | 0 |
| 1 | Frame packed | −1,042.9 to 66.7 | 0/5 | 6/35 | 1/1 | 34 |
| 1 | Wake separate | −952.5 to 197.0 | 0/10 | 3/61 | 12/12 | 68 |
| 1 | Wake packed | −108.6 to 1,908.1 | 0/5 | 0/5 | 8/62 | 64 |
| 2 | Frame separate | −18.0 to 43.3 | 7/12 | 3/3 | 3/3 | 5 |
| 2 | Frame packed | −193.9 to 1,757.5 | 0/5 | 0/6 | 7/54 | 58 |
| 2 | Wake separate | −965.1 to 34.1 | 0/11 | 11/60 | 3/3 | 60 |
| 2 | Wake packed | −917.1 to 225.0 | 0/6 | 1/30 | 6/6 | 35 |

All six intervals exceeding one second lost every initially pending record under the fit. Only the two longest intervals also lost records added after removal, leaving 15 of 116 pending. In both, most of the silence followed removal. In the four intervals around one second, most preceded it. The two longest intervals occurred on different clocks, both with packing enabled. Two visits per cell leave the effect of packing uncertain.

The separate restart measurement still shows the last primary record pending beyond 23 ms in all eight visits. In the second Frame packed visit the counter advanced twice by the deadline, but the queue still held three records at 39.462 ms. The two constructions cannot establish service of the restart.

The final observed UDP counter step before removal contained two transmissions in every visit. Measure from the last transmission of the preceding observed step to the last transmission of this step. Divide the silence bounds by opposite endpoints of that earlier interval.

| Series | Visit | Preceding interval (ms) | Silence / preceding interval |
| --- | --- | ---: | ---: |
| 1 | Frame separate | 1,054.9–1,059.0 | 0.070–0.075 |
| 1 | Frame packed | 574.2–580.0 | 1.983–2.009 |
| 1 | Wake separate | 583.7–588.2 | 1.980–2.001 |
| 1 | Wake packed | 1,033.4–1,037.6 | 1.984–1.995 |
| 2 | Frame separate | 1,050.5–1,054.1 | 0.081–0.086 |
| 2 | Frame packed | 977.0–981.3 | 1.995–2.008 |
| 2 | Wake separate | 528.5–532.5 | 1.980–2.002 |
| 2 | Wake packed | 586.1–589.7 | 1.986–2.003 |

All six long silences were within 1.979 to 2.009 times the preceding interval. Both short silences followed a roughly one-second interval too. The counter alone cannot distinguish timer expiry from incoming traffic that prompted transmission. Next bracket inbound UDP, received ACKs and transmitted PING frames at both ends of each silence. Test whether a receive precedes early transmission in the two short cases and whether the same sequence occurs during the longer waits.

### Traffic at the ends of UDP silence

Use the same eight traces and command. Compare consecutive connection snapshots across the last outbound step before removal, inside the silent interval, and across the first outbound step after removal. Each entry step had two UDP sends, no UDP receive and no received ACK. The coarser offer samples around each entry step show one or two PING frames. No DATAGRAM construction increment occurred inside any of the eight intervals.

The table gives the first receive and first received ACK increases after the entry step, in milliseconds relative to removal. The exit step columns give UDP sends, UDP receives and received ACKs in the same sampling gap. Count PING frames separately between the surrounding offers. Those offer windows include two UDP transmissions each except for series 1 Frame separate, which has one.

| Series | Visit | First UDP receive | First ACK | Exit sends / receives / ACKs | PINGs around exit |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | Frame separate | 56.1–58.6 | 56.1–58.6 | 1 / 1 / 1 | 0 |
| 1 | Frame packed | 90.0–91.0 | 175.0–177.5 | 2 / 0 / 0 | 1 |
| 1 | Wake separate | 169.3–172.1 | 273.7–275.7 | 2 / 0 / 0 | 1 |
| 1 | Wake packed | 208.5–208.8 | 2,009.2–2,013.6 | 2 / 0 / 0 | 2 |
| 2 | Frame separate | 51.3–53.6 | 51.3–53.6 | 1 / 1 / 1 | 0 |
| 2 | Frame packed | 195.4–197.7 | 1,829.0–1,832.1 | 2 / 0 / 0 | 1 |
| 2 | Wake separate | 129.4–131.1 | 129.4–131.1 | 2 / 0 / 0 | 1 |
| 2 | Wake packed | 94.3–96.2 | 306.7–308.2 | 2 / 0 / 0 | 1 |

Both short intervals ended in the same observation gap as an ACK. The samples cannot order the receive and send inside that gap. All six long intervals ended before the next ACK. Five had one UDP receive without an ACK inside the silence. Series 2 Wake separate had none. In the two longest waits the UDP receive preceded the next transmission by over 1.5 seconds. Receiving a UDP datagram alone did not ensure prompt service.

The PING increments and near doubling are consistent with repeated probes. These counters do not identify a timer firing or the contents of individual packets. Next measure how the last pre-removal pair of sends overlaps the cut boundary in each direction. Check whether a send near removal could reach the browser in time to return the early ACK. Keep the network emulator timestamps distinct from the server counter samples.

### Crossing the cut in flight

Add `--cut-path` to the [repeated comparison](#udp-silence-across-repeated-cuts). Check the recorded hashes of the [emulator](route/check-s5.py) and [outage helper](../courtyard_door_network.py) against the local files, the UDP queue configuration before and after each visit and the packet drops in both directions. The helper deletes a single table covering both directions. The input filter runs after the loopback delay. Its deletion falls between invocation and completion. Convert both limits with the full uncertainty of the host clock anchor.

The table uses milliseconds relative to deletion completion. For the final two sends, add the configured 30–50 ms delay to the measured UDP step bounds. For the return direction subtract 30–50 ms from the first ACK observation bounds. This is a feasibility calculation under nominal delay. It omits scheduling delays, transport processing and packet loss. It does not impose a hard upper bound on delivery time.

| Series | Visit | Removal starts | Nominal input at browser | Candidate return send |
| --- | --- | ---: | ---: | ---: |
| 1 | Frame separate | −16.9 | 8.9 to 31.8 | 6.1 to 28.6 |
| 1 | Frame packed | −21.1 | −1,022.1 to −1,000.9 | 125.0 to 147.5 |
| 1 | Wake separate | −17.3 | −928.5 to −906.2 | 223.7 to 245.7 |
| 1 | Wake packed | −18.8 | −92.6 to −71.2 | 1,959.2 to 1,983.6 |
| 2 | Frame separate | −17.2 | −6.8 to 15.6 | 1.3 to 23.6 |
| 2 | Frame packed | −21.0 | −166.8 to −144.4 | 1,779.0 to 1,802.1 |
| 2 | Wake separate | −23.0 | −962.4 to −939.9 | 79.4 to 101.1 |
| 2 | Wake packed | −12.8 | −909.3 to −887.9 | 256.7 to 278.2 |

In the two short Frame intervals a forward arrival after removal can precede the candidate return send. In the six long intervals the nominal forward window ends while the cut is still installed. All eight nominal reverse sends are after removal.

Check the browser independently. Require every matching offer for the tick, preparation time, size and restoration flag to have sampled the UDP count immediately preceding the final step. Require the latest possible browser read, using both clock offsets, to precede the earliest next UDP transmission. This isolates the final step without relying on the nominal delay.

* Series 1 Frame separate read 699 and 362 bytes from tick 4419 at 34.269–36.926 and 37.668–40.326 ms.
* Series 2 Frame separate read 984 and 362 bytes from tick 4370 at 17.958–21.251 and 22.258–25.552 ms. The 984-byte read was a restoration.
* No other visit supplied such a witness.

Both short intervals therefore carried state across the boundary before the server transmitted again. A transport ACK can precede the application's read. The sampled counters cannot identify its acknowledged packet. Separate visits with and without state crossing the cut when evaluating restart latency. Next compare the age and usefulness of the first arriving state in those groups against the first fresh movement acknowledgement.

### First state and first confirmed movement

Use `--cut-path` on the same visits. The movement report joins application acknowledgements to recorded datagram reads by connection, read index, timestamp, tick and preparation time. Use the first accepted walking acknowledgement after removal, then the first accepted one covering the restart input identified from regional movement. These application observations are separate from transport ACKs. Times use the predictor clock bounds. Age is time from server preparation to the first browser state read. Application times are callback starts relative to cut removal.

| Series | Visit | State crossing witnessed | First read age (ms) | First accepted callback (ms) | Sequences advanced | Inputs replayed | First callback covering movement (ms) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Frame separate | yes | 280.0–282.7 | 38.0–40.6 | 6 | 42 | 210.4–213.0 |
| 1 | Frame packed | no | 285.8–287.4 | 146.4–148.0 | 22 | 26 | 384.8–386.4 |
| 1 | Wake separate | no | 253.3–256.2 | 246.2–249.1 | 5 | 43 | 489.2–492.1 |
| 1 | Wake packed | no | 232.2–234.0 | 1,979.4–1,981.2 | 14 | 34 | 2,359.2–2,361.0 |
| 2 | Frame separate | yes | 288.9–292.2 | 25.4–28.7 | 5 | 43 | 258.0–261.3 |
| 2 | Frame packed | no | 252.9–257.3 | 1,802.9–1,807.3 | 7 | 41 | 2,052.2–2,056.6 |
| 2 | Wake separate | no | 261.8–264.0 | 102.2–104.4 | 7 | 41 | 285.3–287.5 |
| 2 | Wake packed | no | 271.7–274.1 | 294.0–296.4 | 6 | 42 | 546.4–548.8 |

In every visit the first accepted callback used the tick of the first read, sometimes from another part. It advanced the applied sequence to exactly one before the first regional movement input and still carried door revision 2. The first acknowledgement covering movement carried revision 3. Crossing the cut advanced confirmation of older commands. Neither witnessed crossing confirmed movement in that first update. The two witnessed crossings were both Frame separate, so these captures cannot separate a clock effect from queue or path timing.

Next split the remaining wait at the first state prepared with the movement acknowledgement. Compare input arrival, regional application, gateway queue residence and browser processing across the same groups before changing the sender.

### Stages of the first confirmed movement

Use the same `--cut-path` report. The first column measures time from removal to the first logged gateway packet whose last sequence reaches the restart input. It need not be the packet that admitted that command. All remaining time columns measure consecutive stages in milliseconds. Use the actual movement step, then the state whose accepted acknowledgement first covered that step. Tick distance counts regional ticks between movement and this state. It does not count lost packets.

| Series | Visit | Gateway | Admission | Application | Preparation | Tick distance | Offer | Offer to read | Read to callback |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Frame separate | 77.514 | 4.292 | 1.339 | 7.913 | 0 | 2.193 | 116.818–119.475 | 0.3 |
| 1 | Frame packed | 183.400 | 1.869 | 1.829 | 12.577 | 0 | 1.541 | 183.085–184.670 | 0.5 |
| 1 | Wake separate | 342.484 | 13.466 | 2.599 | 33.915 | 1 | 1.022 | 95.214–98.138 | 0.5 |
| 1 | Wake packed | 2,040.298 | 23.623 | 1.216 | 93.616 | 2 | 1.626 | 197.982–199.813 | 0.8 |
| 2 | Frame separate | 159.133 | 4.490 | 2.482 | 6.699 | 0 | 2.371 | 81.783–85.076 | 1.0 |
| 2 | Frame packed | 1,856.419 | 27.028 | 2.928 | 5.147 | 0 | 4.811 | 155.143–159.576 | 0.7 |
| 2 | Wake separate | 137.963 | 28.325 | 1.029 | 2.655 | 0 | 3.259 | 111.722–113.925 | 0.3 |
| 2 | Wake packed | 354.565 | 31.164 | 1.494 | 38.298 | 1 | 4.380 | 115.756–118.158 | 0.7 |

Offer time uses the server send call matching the accepted packet's tick, preparation time and payload length. Exclude transform restorations. Keep the range if several offers match. Offer to read includes queueing, packet construction, transport and browser read scheduling. Read to callback uses only the browser clock.

In the two longest waits the gateway milestone came more than 1.85 seconds after removal. Regional application took under 3 ms after admission across all visits. Next identify browser writes covering the restart input before the first matching gateway observation. Separate waiting for a write from waiting after it. Duplicate sends and differing clocks may prevent assigning an individual write to an arrival.

### Browser writes covering the restart

Use the [repeated cut comparison](#udp-silence-across-repeated-cuts) with `--cut-path`. In `udp_gap.restart_writes`, join the first moving sequence to its prediction step. Record every possibly preceding browser write containing it. Match write promises by realm, connection and ID. Check the sender cycle, input range, actor and session. A fulfilled promise can precede or follow a gateway observation. Neither settlement nor a nonpositive writer capacity proves network delivery.

The [gateway](../../../crates/osage-server/src/gateway.rs) logs the last sequence. Take the first endpoint reaching or passing the moving sequence. Consider every browser write with this exact end whose earliest time is no later than that gateway event. Count how many also contain the moving sequence, since a later prefix can start beyond it. In this sample all candidate ranges contain it. For the nominal comparison require at least 30 ms between offer and gateway, using the same S5 delay assumption as the [cut path](#crossing-the-cut-in-flight). Do not impose a maximum queue time. Clip each latest possible write by the gateway time less this minimum. Report the envelope over candidates. Endpoints of the envelope can describe different writes.

All eight visits first offered the moving input more than two seconds before removal. Times below are milliseconds from removal, except for the final duration column. Covering counts include writes ending at other sequences. Deferrals count sender cycles wholly after removal and before the gateway event with an unchanged prefix covering the input, repeat deferral enabled, nonpositive capacity and no write. They exclude uncertain boundary cycles.

| Series | Visit | Covering writes | Deferrals | Endpoint matches | Nominal matches | Nominal write time | Write to gateway |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Frame separate | 25 | 1 | 10 | 10 | −1,793.9 to 39.6 | 37.9–1,871.4 |
| 1 | Frame packed | 21 | 6 | 20 | 20 | −2,067.0 to 101.3 | 82.1–2,250.4 |
| 1 | Wake separate | 29 | 10 | 3 | 1 | 291.7–294.6 | 47.9–50.8 |
| 1 | Wake packed | 26 | 85 | 2 | 1 | 2,000.6–2,002.4 | 37.9–39.7 |
| 2 | Frame separate | 27 | 4 | 2 | 1 | 48.1–51.4 | 107.8–111.1 |
| 2 | Frame packed | 25 | 79 | 3 | 1 | 1,820.2–1,824.6 | 31.8–36.2 |
| 2 | Wake separate | 24 | 4 | 12 | 12 | −1,776.0 to 103.0 | 35.0–1,914.0 |
| 2 | Wake packed | 26 | 13 | 1 | 1 | 313.1–315.5 | 39.1–41.5 |

On series 1 Wake packed the first post-removal repeat offered sequences 5839–5862 around 180 ms. Its promise settled 1,820.4 ms later on the browser clock. The first accepted state callback began at 1,979.4–1,981.2 ms and advanced confirmation to 5852. The only nominal match carried 5853–5876. On series 2 Frame packed the repeat of 5594–5617 began around 168 ms and took 1,654.0 ms to settle. The first accepted callback began at 1,802.9–1,807.3 ms and advanced confirmation to 5600. The only nominal match carried 5601–5624. In both cases the changed prefix was offered 0.4 ms after the preceding promise settled.

The longer wait in these visits preceded the matching write. Earlier repeated prefixes also contained the movement input. The evidence cannot say whether another copy would have been delivered earlier. Next compare a single extra repeat during a sustained full writer with the current deferral rule. Count pending writes, application bytes, delay to the first changed prefix and confirmed movement. Keep ordinary sending unchanged.

### One extra write during sustained pressure

Use the [same build and page setup](#packing-reduced-state-under-pressure) with a fresh directory. Both arms enable the three-pair reserve, deferred transforms, packing when possible and repeat deferral. Select the additional write on just one arm per pair.

```sh
for arm in frame wake
do
  python3 "$w/check-door-resend-matrix.py" "$PWD" "$dir/paris-server" "$OSAGE_WALK_MANIFEST" \
    "$dir/$arm" --frame-pair frame --turn-ms 0 --pressure-arm "$arm" \
    --reserve-pairs 3 --compare-retry
done
python3 "$w/check-door-datagram-clock.py" "$dir/frame" "$dir/wake" \
  --pressure --path --reserve-pairs 3 --compare-retry --cut-path > "$dir/report.json"
```

The [sender](../../../knowledge/algorithms/walk-repeat-pressure.md) starts measuring on the first blocked repeat with 48 pending commands. At the first call at least 250 ms later with capacity exactly zero, offer one additional copy. Negative capacity still blocks it. A changed prefix keeps its usual immediate eligibility. A positive capacity sample, a session or prefix change, or a smaller pending window ends the stall. This experimental threshold is well below the two previous waits exceeding 1.6 seconds.

All four visits completed on their first attempt. Count bytes and unsettled promises for observed walking calls in the browser recording. The peak includes the current write and brackets earlier settlements at the same timestamp both ways. Count the extra bytes directly from the native offer records. Total offered bytes depend on how many commands and repeats each visit generated.

| Visit | Writes | Application bytes | Extra copies | Extra bytes | Peak unsettled | Deferred cycles covering restart after removal |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame defer | 328 | 40,049 | 0 | 0 | 2 | 79 |
| Frame retry | 348 | 44,163 | 2 | 616 | 2 | 82 |
| Wake defer | 343 | 56,989 | 0 | 0 | 2 | 0 |
| Wake retry | 334 | 44,761 | 1 | 308 | 2 | 10 |

Times below are milliseconds from removal. The changed prefix is the first subsequent offer whose last sequence differs from the preceding offered end. The gateway observation can precede this offer when the earlier prefix already covered the movement input.

| Visit | First accepted callback | Changed prefix | Gateway | First callback confirming movement |
| --- | ---: | ---: | ---: | ---: |
| Frame defer | 1,785.5–1,788.3 | 1,810.2–1,813.0 | 1,815.1 | 1,971.4–1,974.2 |
| Frame retry | 1,806.5–1,808.9 | 1,823.9–1,826.3 | 1,872.6 | 2,020.5–2,022.9 |
| Wake defer | 2.8–5.2 | 50.0–52.4 | 91.2 | 258.6–261.0 |
| Wake retry | 188.0–190.4 | 231.8–234.2 | 227.4 | 438.7–441.1 |

On Frame retry the additional copies started around 1,104 ms before and 335 ms after removal. The latter promise took 1,505 ms to settle. The gateway logged endpoint 5755 before any observation of the changed prefix ending at 5765. All 11 possible writes ending at 5755 preceded the gateway by at least 1,535.9 ms. No individual copy can be credited. On Wake retry the only extra copy went out around 1,058 ms before removal.

Both Frame visits had a UDP silence around 1.95 seconds. Wake defer had a 62–68 ms silence with state crossing the cut. Wake retry had a 1,104–1,107 ms silence without that witness. Neither clock showed earlier confirmation with the extra copy. A single visit per cell and the different cut timings preclude inferring a repeat penalty. In all four visits the FIFO fit still included the restart record at the next snapshot, 43–51 ms after admission.

Keep the bounded retry disabled by default. Next test how much delay follows receipt of the first accepted pose before the changed prefix is written. Check whether a send at reconciliation can advance confirmation without duplicating a write or offering during a replaced session.

### Sending the changed prefix at reconciliation

Four local S5 Chromium visits used packed state with three reserved pairs. Run the resend matrix with `--compare-pose` and select the treatment with `--pressure-arm`. Reduce the two clock directories with `check-door-datagram-clock.py FRAME WAKE --pressure --path --reserve-pairs 3 --compare-pose --cut-path`. Local receipts are under `bench/out/agent-roadmap/door-recovery-stages/inbox-cutoff/pose-ppN6bL`.

The first three durations use the browser clock in milliseconds. Reconciliation includes the whole callback through input replay. The last column measures from network restoration, including the wait for the first usable pose.

| Visit | Reconciliation | Remaining wait to write | Callback to changed write | Movement confirmed after restoration |
| --- | ---: | ---: | ---: | ---: |
| Frame timer | 31.1 | 35.6 | 66.7 | 2086–2089 |
| Frame pose | 11.9 | 0.8 | 12.7 | 2128–2131 |
| Wake timer | 16.5 | 9.5 | 26.0 | 475–478 |
| Wake pose | 19.1 | 1.1 | 20.2 | 2278–2281 |

Each treatment advanced one write and skipped one identical timer offer. Neither added retry bytes. First accepted poses arrived 147–150 ms after restoration on Wake timer and 2036–2038 ms on Wake pose. This difference predates the changed write. One visit per cell cannot establish an effect on confirmation. All four FIFO fits retained pending records at the following snapshot, 41–53 ms after admission. Keep the option disabled and match the first accepted pose timing across repeated cuts before comparing confirmation.

### Matching the first accepted pose across cuts

Repeat the four visits with the Wake treatment directory first, keeping Frame before Wake inside each directory. All four repeated visits finished on the first attempt. The reducer checked distinct traces and common server, resources, browser probes, audits, scenario, observer and network profile across both runs.

```sh
runs=bench/out/agent-roadmap/door-recovery-stages/inbox-cutoff
first="$runs/pose-ppN6bL"
second="$runs/pose-repeat-p5L1HZ"
python3 worlds/ville-paris/check-door-datagram-clock.py "$first/frame" "$first/wake" \
  --pressure --path --reserve-pairs 3 --compare-pose --cut-path \
  --repeat "$second/frame" "$second/wake" --match-pose-us 33333
```

Choose one 30 Hz interval as a diagnostic tolerance. For each clock, compare each timer visit with each pose visit. Require the entire first callback difference interval to fit within ±33,333 µs and agreement on the presence of a read crossing the cut. Six of eight contrasts failed on timing. The two retained contrasts use four distinct visits. All differences below are pose minus timer in milliseconds. The first and last columns of times start at restoration. The other intervals start at the first accepted callback on each browser.

| Clock and runs (timer, pose) | First callback | Changed write | Confirmation from callback | Confirmation from restoration |
| --- | ---: | ---: | ---: | ---: |
| Frame (1, 1) | +21.0 to +26.1 | −54.0 | +18.7 | +39.7 to +44.8 |
| Wake (2, 1) | −5.4 to −0.5 | −8.8 | +75.4 | +70.0 to +74.9 |

The following deltas partition the callback-to-confirmation interval. Adjacent bounds share clock offsets and possible offer times. Adding all lower or all upper bounds would lose that dependence.

| Clock | Callback to gateway | Gateway to state offer | Offer to browser read | Read to confirmation |
| --- | ---: | ---: | ---: | ---: |
| Frame | −59.3 to −54.2 | −65.4 | +138.9 to +144.0 | −0.6 |
| Wake | +27.4 to +32.3 | −3.4 | +47.6 to +52.6 | −1.2 |

On Frame both gateway endpoints matched the changed prefix, with three possible writes each. On Wake the timer gateway saw sequence 5629 while the changed prefix ended at 5636. Fifteen earlier writes ending at 5629 covered the restart. The timer visit could resume on an older prefix. Endpoint equality alone cannot identify a particular write.

Keep sending on reconciliation disabled. These two contrasts cannot establish a causal penalty. The largest positive difference in each was between the state offer and browser read. Next bound the time the confirming state spent waiting for datagram construction using queue and UDP counter observations at that publication. Preserve ambiguous packet identities.

### Construction of the confirming state

Run the [matched comparison](#matching-the-first-accepted-pose-across-cuts) with the same inputs. The local reduction is in `pose-repeat-p5L1HZ/confirmation.json`. Follow the browser read attached to the first accepted callback covering the restart sequence. Each read in this cohort had one compatible primary offer. Where tick, preparation time and payload size allow multiple parts, retain the envelope over all feasible accepted parts.

Use the [FIFO suffix fit](../../../knowledge/algorithms/datagram-pending-suffix.md) at each subsequent positive space reading through the first removal or the browser read. While the record remains pending, exclude construction increments already visible at the counter snapshot preceding that space reading. Allow construction during a send call. For each remaining increment intersect its observation interval with the time from the last pending observation to the first observed removal, bounded by the send and browser read. Allow every frame in a batch. UDP counts cover increases compatible with the earliest construction through the latest read. Both counts can include unrelated traffic.

Times are milliseconds. Older records were pending just before the offer. The first increase can serve older records. The construction column bounds the wait from the offer to construction of the confirming state under the FIFO model.

| Run | Clock | Sender | Older records | First increase | Construction | Construction to read | Frames / UDP candidates |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | Frame | Timer | 3 | 0.1–2.0 | 0.1–2.0 | 41.7–46.3 | 4 / 4 |
| 1 | Frame | Pose | 6 | 46.0–47.2 | 141.6–143.3 | 41.9–46.1 | 6 / 9 |
| 1 | Wake | Timer | 4 | 50.6–53.5 | 218.8–243.5 | 27.3–54.8 | 4 / 4 |
| 1 | Wake | Pose | 7 | 26.3–29.2 | 98.3–101.4 | 44.1–49.3 | 3 / 4 |
| 2 | Frame | Timer | 4 | 17.5–19.6 | 87.3–99.5 | 30.9–45.6 | 4 / 7 |
| 2 | Frame | Pose | 6 | 16.9–18.8 | 99.1–100.3 | 58.5–61.9 | 4 / 8 |
| 2 | Wake | Timer | 4 | 44.3–46.3 | 44.3–51.8 | 43.3–53.4 | 6 / 6 |
| 2 | Wake | Pose | 6 | 32.8–34.4 | 132.5–134.3 | 55.1–58.9 | 5 / 5 |

On the matched Frame contrast the additional wait for construction was 139.570–143.236 ms. After construction the difference was −4.351 to +4.419 ms. On Wake the corresponding ranges were 46.488–57.027 ms and −9.382 to +6.067 ms. These comparisons locate the observed delay under the model. They cannot establish that the browser send mode caused it.

In both second-run Frame visits two constructions occurred by 23 ms while the confirming state remained queued beyond 87 ms. In all eight visits the first ACK increase and first construction increase shared an observation gap. Their order remains unresolved. Next reconstruct the older records by publication and transform class. Test whether a smaller transform budget before the confirming offer could remove enough older bytes while preserving movement acknowledgements and bounded transform age.

### Four transform groups under pressure

The [eight preceding visits](#construction-of-the-confirming-state) had 40 records ahead of the confirming offer. Walk back through accepted offers by the pending count and verify their charged size against the space reading. Of these records, 37 were already packed after reducing transforms, two were the original parts of one full publication and one was a restoration. The two matched pose visits held six packed publications apiece. Their older records cost 6,474 and 6,662 bytes including record charges and the Wake restoration. This leaves little opportunity to combine more envelopes.

Test a smaller incoming payload with the same three-pair trigger and the usual timer sender in both arms. The control keeps odd then even entity IDs under pressure. The probe keeps residues 1, 0, 3 and 2 modulo four in order. Other components stay in the primary offer. Both arms restore values still needed at the next delivery or timeout. See the [writer mechanism](../../../knowledge/algorithms/datagram-transform-pressure.md).

Use the same manifest and visit environment as the [periodic sampler](#sampling-between-ordinary-offers). Run both arm orders with a single debug binary.

```sh
w=worlds/ville-paris
dir=$(mktemp -d "$OSAGE_CREDIT_RUNS/quarter-XXXXXX")
cargo build --offline -p osage-paris-server --bin paris-server
strip --strip-debug -o "$dir/paris-server" target/debug/paris-server
export OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1
export OSAGE_DOOR_DRAW_STRIDE=2 OSAGE_DOOR_DRAW_TRIGGER=observe
for arm in frame wake
do
  python3 "$w/check-door-resend-matrix.py" "$PWD" "$dir/paris-server" "$OSAGE_WALK_MANIFEST" \
    "$dir/$arm" --frame-pair frame --turn-ms 0 --pressure-arm "$arm" --reserve-pairs 3 --compare-quarter
done
python3 "$w/check-door-datagram-clock.py" "$dir/frame" "$dir/wake" --pressure --path \
  --reserve-pairs 3 --compare-quarter --cut-path > "$dir/report.json"
```

The first local run (`quarter-1f6ubZ`) overlapped Rust compilation. Its first Frame quarter attempt failed the synchronous start check. Its first Wake half attempt had no split publication in the recovery window. The surrounding server preparation times were 314 ms before and 1,879 ms after restoration. Retain the failed attempts separately. Both second attempts passed. Repeat with the Wake treatment directory first after the workspace checks finished. All four visits in `quarter-repeat-aTiq6C` passed on the first attempt. Append `--repeat "$second/frame" "$second/wake"` to the reducer with `second` pointing to that directory. The combined local report is `quarter-repeat-aTiq6C/both.json`.

Each byte column is a mean per publication. Primary and total cover pressured publications only. Total charges the extra restoration envelopes and values to the original publication. The last column covers all publications. Payloads exclude queue record charges and transport headers.

| Run | Clock | Kept | Pressured / all | Primary | Total | All |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| 1 | Frame | Half | 226 / 3982 | 1048.1 | 1177.3 | 1983.0 |
| 1 | Frame | Quarter | 103 / 3921 | 562.2 | 970.1 | 2004.1 |
| 1 | Wake | Half | 129 / 3900 | 1048.5 | 1181.5 | 2004.2 |
| 1 | Wake | Quarter | 206 / 3779 | 562.9 | 702.7 | 1959.9 |
| 2 | Frame | Half | 168 / 3526 | 1047.4 | 1073.2 | 1986.9 |
| 2 | Frame | Quarter | 170 / 3614 | 562.9 | 618.8 | 1965.5 |
| 2 | Wake | Half | 156 / 3518 | 1048.0 | 1095.0 | 1990.8 |
| 2 | Wake | Quarter | 145 / 3437 | 562.7 | 687.9 | 1975.5 |

Pooling both clocks by publication count in run 2 gives 1,083.7 versus 650.6 bytes under pressure (40.0% lower) and 1,988.9 versus 1,970.4 overall (0.9% lower). The half arm restored 202 of 5,523 deferred transforms and the quarter arm 477 of 8,051. Pressure depends on prior sends, so the two sets of pressured publications can differ.

For run 2, count records ahead of the confirming offer, including restorations. Charged bytes include 33 bytes per record. Times are milliseconds. Sample transform age for the same 33 frequent entities in the second before the cut and the second starting one second after restoration. Ranges include browser clock uncertainty.

| Clock | Kept | Older records | Charged bytes | Construction wait | First callback after restoration | Age p95 before | Age p95 following |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | Half | 6 | 6412 | 65–67 | 333–335 | 87–90 | 92–95 |
| Frame | Quarter | 12 | 7465 | 183–187 | 1989–1991 | 138–141 | 4015–4017 |
| Wake | Half | 5 | 5333 | 193–196 | 42–45 | 94–98 | 160–164 |
| Wake | Quarter | 4 | 2709 | 52–56 | 285–288 | 97–100 | 94–98 |

No same-clock half and quarter visits across either run matched first callback timing within 33,333 µs. Construction wait moved in opposite directions between clocks and reversed across runs. Keep the four-group option disabled. The Frame quarter queue in run 2 contained ten packed primaries and two restorations. Next measure how many queued transforms already have a newer value waiting at each pressured publication, distinguishing final changes from replaceable updates. The byte budget alone cannot bound the age of queued state.

### Newer transforms already in the queue

Repeat the [four-group comparison](#four-transform-groups-under-pressure) with `--trace-values` on both the resend matrix and datagram clock commands. The four local visits in `values-Jt5tp0` finished on the first attempt. The extra trace adds decoding and logging after each offer. Use these visits for composition, with no inference about the change in latency from uninstrumented runs.

The writer records transform entity IDs, the encoded size of each repeated value field and the number of other values. The charge includes the field tag and length. It excludes enclosing message lengths and transport overhead. Match every fragment by session, offer number, tick, preparation timestamp and size. Cross-check received entity sets against the browser. The sender trace also covers fragments that never reached the browser.

At each pressure decision recover the [pending suffix](../../../knowledge/algorithms/datagram-pending-suffix.md) from the budget space reading. The first send can observe more space. Exclude failed offers and the incoming publication. Count a transform as covered only if a later record already waiting contains the same entity at a strictly higher tick. Zero free space would censor the sample. All 620 decisions had positive space. Of these, 511 had at least one covered transform.

Count each field once by visit, offer and entity, even when it remains queued through several decisions. A record counts as wholly covered only when every transform is covered at the same decision and there are no other values.

| Clock | Kept | Decisions | Covered fields / distinct | Covered field bytes / distinct | Wholly covered records / distinct |
| --- | --- | ---: | ---: | ---: | ---: |
| Frame | Half | 133 | 1679 / 3595 | 95593 / 204465 | 3 / 220 |
| Frame | Quarter | 188 | 1539 / 3524 | 87718 / 200688 | 15 / 291 |
| Wake | Half | 203 | 2966 / 4531 | 169042 / 258032 | 9 / 274 |
| Wake | Quarter | 96 | 733 / 1830 | 41781 / 104200 | 5 / 148 |

Across all visits, 6,917 of 13,480 distinct pending transforms had a newer queued value at least once. Of their 394,134 field bytes, only 28,651 belonged to the 32 wholly covered records. Of those records, 27 were restorations. Among 410 restored fields, 28 had no observed newer value while pending. A restoration can carry the final change of an infrequently updated entity.

At the Frame quarter decision preceding the confirmation offer, 76 of 110 fields in 12 records were covered. None of the 12 records was wholly covered. In both half visits 68 of 102 fields in six records were covered at that decision, including one wholly covered record. Wake quarter did not trigger pressure at its confirmation offer.

These are opportunities observed in hindsight. The counts do not establish lifecycle continuity, successful delivery of the newer value or a byte saving available at the time of the original send. The writer cannot edit a datagram already handed to the transport. Next test coalescing complete transforms by entity before handoff with a bounded wait, preserving publication timestamps, lifecycle boundaries, final transforms and immediate walking acknowledgements.

### Protecting the next transform by entity

Repeat the [four-group commands](#four-transform-groups-under-pressure) replacing `--compare-quarter` with `--compare-coalesce --trace-values` on both driver and reducer. Both arms use the three-pair trigger and packing. The control keeps alternating halves. The treatment sets `OSAGE_EXPERIMENT_COALESCE_TRANSFORMS=1`. All four S5 visits in `coalesce-pf2MMJ` passed on the first attempt. The local reduction is `breakdown.json`.

A pressured batch offers all non-transform values immediately. Hold the remaining transforms except those replacing a value held on the preceding delivery. If no primary value would remain, offer the original batch. The [writer](../../../knowledge/algorithms/datagram-transform-pressure.md) waits up to 40 ms for the next delivery after the primary send. Only an automatic state at a strictly newer tick can replace a held transform for the same entity. Keep the replacement in that primary even if pressure persists. Flush unmatched values at their original tick and preparation time before processing the next delivery. A lifecycle event, closure or timeout flushes the whole held batch. No change to ordinary visits.

Check each held ID against the encoded primary and restoration fields. On Frame all 2,386 held values were accounted for by 2,380 replacements and six restorations. On Wake 2,584 replacements and 145 restorations accounted for all 2,729. Of the 4,964 replacements, 2,618 were protected during continued pressure. Four Wake waits and no Frame waits expired. The longest observed delay from primary send return to restoration call was 45.821 ms. The timer bounds waiting for input and cannot bound scheduling or transport latency.

Mean payload bytes include restoration calls. The pressure column measures pressured publications only. The queue fit uses the first offer confirming movement. The last two columns measure milliseconds.

| Clock | Writer | Pressured / all | Pressure bytes | All bytes | Older records | Construction wait | First callback to confirmation |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Frame | Half | 169 / 3539 | 1079.5 | 1986.9 | 5 | 71.4–73.5 | 243.2 |
| Frame | Per entity | 106 / 3462 | 742.0 | 1992.9 | 11 | 71.6–73.4 | 232.6 |
| Wake | Half | 213 / 3504 | 1078.5 | 1974.4 | 6 | 95.2–97.2 | 221.7 |
| Wake | Per entity | 121 / 3428 | 806.6 | 1988.9 | 9 | 73.1–92.5 | 258.2 |

Pooling clocks by publication count, pressured payload fell from 1,078.9 to 776.4 bytes. Across all publications it rose from 1,980.7 to 1,990.9 bytes. There were fewer pressure events in the treatment. Primary payloads alone averaged 75.9 bytes on the 150 pressured publications without a protected replacement and 2,029.0 bytes on the 77 with at least one. The latter still required two parts.

First accepted poses arrived 1,967–1,969 and 1,702–1,705 ms after restoration in the controls, compared with 304–308 and 31–34 ms in the treatments. Neither pair matched the 33,333 µs tolerance. In the second following restoration, from 1 to 2 seconds, the frequent transform age p95 exceeded 3.7 seconds in both controls and stayed below 87 ms in both treatments. The different cut timing precludes attributing this to the writer.

Keep this experiment disabled. Next test a byte limit on the transforms held for the next publication. Retain enough in the current primary to avoid concentrating all replacements in a two-part follow-up. Measure both primary sizes, the cost of sparse restorations, queue wait and transform age.

### Bounding the transform bytes held for one delivery

Repeat the [per-entity comparison](#protecting-the-next-transform-by-entity) with `--hold-bytes 1024` added to both commands. This selects the per-entity writer on both arms. Only the treatment sets `OSAGE_EXPERIMENT_HOLD_BYTES=1024`. All four S5 visits in `hold-wFTJA1` passed on the first attempt.

Choose 1,024 bytes to hold approximately 17 of the common 57-byte fields. This leaves space for the next movement acknowledgement and envelope at the observed datagram limits. Scan both parts in order with one allowance. Protected replacements, other component types and transform fields too large for the remaining allowance stay in the primary. Keep scanning after a field does not fit. If nothing would remain, offer the original publication. The cap applies to encoded fields at selection time. Future replacements may change size.

The original field trace records order, entity and encoded charge before reduction. Reconstruct the selection independently and check each primary and restored transform against that trace. All 6,509 held fields in the capped arm were accounted for by 6,178 immediate replacements and 331 restorations. One saturated Frame queue reading lacked an exact pending count. Its field selection remained observable.

| Clock | Held limit | Pressured / all | Maximum held bytes | Protected primaries in one part | Protected primary p95 bytes | Mean pressured bytes with restorations |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Frame | None | 181 / 3510 | 2079 | 0 / 66 | 2030 | 849.8 |
| Frame | 1024 | 208 / 3572 | 1021 | 142 / 142 | 1046 | 1086.4 |
| Wake | None | 92 / 3500 | 2079 | 0 / 31 | 2030 | 849.8 |
| Wake | 1024 | 173 / 3443 | 1021 | 93 / 93 | 1155 | 1109.3 |

All 381 capped pressured primaries fit in one part. Across all publications the mean payload including restorations changed from 1,986.1 to 1,981.4 bytes. Pressure frequency differed between visits.

The Frame pair matched the first callback tolerance with no read crossing the cut. The construction envelopes overlap at 70.1–92.5 and 83.0–93.3 ms. From first callback to confirmation the capped visit took 243.7 ms compared with 238.4 ms in the control. Wake had a crossing witness in the control only. Its construction intervals were 137.0–138.7 and 74.3–81.8 ms. One matched pair cannot establish a recovery gain.

Price every pressured publication with its immediate successor in `pairs.json`. Include all parts and restorations at their original publication. Windows overlap in a run of pressure, so their sums are unsuitable for total traffic. All four last pressure events had a successor.

| Clock | Held limit | Pairs still pressured | Median / maximum bytes still pressured | Pairs leaving pressure | Median / maximum bytes leaving pressure |
| --- | --- | ---: | ---: | ---: | ---: |
| Frame | None | 131 | 2106 / 4074 | 50 | 2106 / 4074 |
| Frame | 1024 | 144 | 2092 / 3076 | 64 | 3076 / 4060 |
| Wake | None | 64 | 2106 / 4074 | 28 | 2106 / 4216 |
| Wake | 1024 | 97 | 2092 / 3155 | 76 | 3076 / 4191 |

The maximum fell in both clocks during continued pressure. On leaving pressure, both capped medians rose to 3,076 bytes and both maxima still exceeded 4,000. Keep the cap disabled. Next measure the effect of extending the capped selection through one otherwise full publication after pressure clears. Preserve the immediate replacements and check whether extra restoration traffic or transform age offsets the lower transition payload.

### One bounded publication after pressure

Repeat the [bounded comparison](#bounding-the-transform-bytes-held-for-one-delivery) with `--compare-release` added to both commands. Both arms cap holds at 1,024 bytes under pressure. Only the treatment sets `OSAGE_EXPERIMENT_HOLD_RELEASE=1`. On the first original publication after pressure clears, apply the same selection if it has two parts. A different part count consumes the opportunity. Restorations do not advance this state. All four S5 visits in `release-l2ybss` completed on the first attempt.

Count the final pressured publication and the first outside pressure together. Then include the following publication to check for displaced traffic. Attribute restorations to their original publication. Windows overlap and all had a successor. Payloads below are offered bytes.

| Clock | Extension | Releases | Two publications median / p95 / max | Three publications median / p95 / max |
| --- | --- | ---: | ---: | ---: |
| Frame | Off | 93 | 3076 / 3264 / 4050 | 5044 / 5247 / 5376 |
| Frame | On | 49 | 2092 / 3076 / 3076 | 4122 / 5096 / 5106 |
| Wake | Off | 74 | 3076 / 3346 / 4060 | 5106 / 5376 / 6045 |
| Wake | On | 40 | 2092 / 2362 / 3076 | 4122 / 4392 / 5106 |

All 89 extended primaries fit. Of 1,499 held fields, 73 required restoration (4,191 bytes). Including those bytes, the 89 publications cost 98,167 bytes against their original 180,684, a 45.7% reduction. None grew. Across entire visits the average rose from 1,974 to 1,979 bytes per publication. Pressure affected 6.06% of control publications and 4.33% with extension. One saturated Frame control reading lacked an exact queue count.

Sample the 33 frequent entities at release and 250 ms later. Require complete observations at both ends of the clock offset interval for both times. Only 29 of 256 releases qualified. Of these, 15 started at least two seconds after connectivity returned. In this late group the pooled p95 age at 250 ms was 85.8 versus 108.3 ms on Frame (two releases each) and 219.7 versus 117.1 ms on Wake (eight versus three). The remaining windows ended before the cut or overlapped the cut and recovery period. Coverage is too sparse to infer a freshness improvement.

Read `before_cut` and `same_time` in each visit's `publication.json`. Compare horizontal foot positions at the same server time. Each cell gives p95 in cm and sample count.

| Clock | Extension | Before interruption | Recovery |
| --- | --- | ---: | ---: |
| Frame | Off | 11.66 (68) | 48.98 (66) |
| Frame | On | 60.64 (106) | 27.99 (61) |
| Wake | Off | 13.99 (70) | 32.66 (185) |
| Wake | On | 72.29–72.30 (113) | 23.33 (169) |

Neither same-clock pair matched the first callback within 33,333 µs. With one visit per cell these differences cannot establish a treatment effect. All eight p95 measurements exceeded 10 cm. In the two extended visits, 48 of 65 and 58 of 72 pre-cut discrepancies over 10 cm remained after accounting for the FIFO. Keep the ordinary sender. Inspect the pre-cut input batches and applied sequence numbers around those discrepancies before changing the byte allowance again.

### Pre-cut movement behind a neutral prefix

Reprocess each of the four [release visits](#one-bounded-publication-after-pressure) with `summarize-door-admission.py --page-publication VISIT SERVER MANIFEST OUTPUT`. Use a separate output to keep the archived reports intact. All previous `before_cut` fields reproduced exactly. For each sample still over 10 cm after advancing to the admitted tail, find the first later regional command within 10 cm of the predicted foot. Stop at that candidate's predicted head. No matching command came from the head's own batch in these visits.

| Clock | Extension | Neutral commands pending at preceding call | Regional queue at movement entry | Residual samples | First offer still pending | Outside 24-command prefix |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Frame | Off | 0 | 0 | 11–12 | 0 | 0 |
| Frame | On | 30 | 16 | 48 | 46 | 46 |
| Wake | Off | 0 | 0 | 6–8 | 0 | 0 |
| Wake | On | 35 | 15–16 | 58 | 54 | 54 |

Check neutral inputs in `network-trace.json` between the first movement batch's `previous_applied` and `first`, excluding both endpoints. All had zero forward and lateral input. The two treatments started with a backlog absent from the controls. This prevents attributing the difference in pre-cut error to the release policy alone.

In all 100 samples awaiting a first offer, at least one send call already had the required command pending. Even the latest applied acknowledgement available to any possible call left it 25–30 commands ahead on Frame and 26–32 on Wake. In every case a call starting its packet after the reported admission tail could have included that command within 24 entries. The first such opportunity preceded the sample by at least 40 ms for 99 samples under both clock bounds. This checks packet coverage with recorded calls and feedback held fixed. It assumes neither delivery nor a free service slot.

At those same samples the command was 19–23 steps beyond actual regional application on Frame and 20–28 on Wake. Even the admission tail was 3–10 and 6–14 steps short respectively. Actual application followed the sample by 321–385 ms and 312–460 ms. Sending earlier alone cannot remove work already queued. Trace the accumulation of neutral commands before the return press and compare visits with similar starting queues before testing another sender change.

### One neutral command per stable stop

Repeat the [release comparison](#one-bounded-publication-after-pressure) with `--single-neutral` on both driver invocations. Keep the four-visit transport reduction unchanged. Rebuild the departure histories with `summarize-door-admission.py --release-departures ROOT SERVER MANIFEST OUTPUT` for each parent containing the two pairs. The local parents were `release-l2ybss` and `neutral-6t7fXW`. All four new S5 visits completed on their first attempt.

The [page option](route/prediction.md#numbering-input-at-a-confirmed-standstill) suspends numbering identical neutral commands after a grounded support sweep below 1 mm, even while the stop is awaiting acknowledgement. Keep the stop in the ordinary retransmission window. A heading or run change still takes a number. The controller keeps stepping while support is unstable.

Count pending browser commands immediately **before** the first recorded step, the outbound movement, the start of the final neutral sequence and the return movement. Queue depth counts commands awaiting regional application at the first return batch. Every neutral sequence had eight runs of equal heading and run flag.

| Clock | Release extension | Stop policy | Pending at capture / outbound / stop / return | Neutral commands | Regional queue |
| --- | --- | --- | ---: | ---: | ---: |
| Frame | Off | Wait for acknowledgement | 0 / 5 / 12 / 0 | 77 | 0 |
| Frame | On | Wait for acknowledgement | 27 / 29 / 29 / 30 | 165 | 16 |
| Wake | Off | Wait for acknowledgement | 0 / 2 / 12 / 0 | 93 | 0 |
| Wake | On | Wait for acknowledgement | 30 / 31 / 32 / 35 | 167 | 15–16 |
| Frame | Off | Stable support | 0 / 0 / 11 / 0 | 9 | 0 |
| Frame | On | Stable support | 0 / 0 / 10 / 0 | 8 | 0 |
| Wake | Off | Stable support | 0 / 0 / 9 / 0 | 9 | 0 |
| Wake | On | Stable support | 0 / 0 / 8 / 0 | 8 | 0 |

The two large backlogs already existed when recording began. The neutral interval sustained them. The original visits cannot identify where they first formed. Neither original pair qualified for a common-depth comparison. Both new pairs qualified at zero. No residual sample in the new visits needed a command still awaiting its first offer.

| Clock | Release extension | Pre-cut p95 cm | Recovery p95 cm | Pre-cut samples above 10 cm | Recovery samples above 10 cm |
| --- | --- | ---: | ---: | ---: | ---: |
| Frame | Off | 11.66–13.98 | 41.97 | 14–15 / 67 | 34 / 75 |
| Frame | On | 16.31 | 41.97 | 23–24 / 71 | 38 / 70 |
| Wake | Off | 18.66 | 34.98 | 21 / 65 | 40 / 185 |
| Wake | On | 12.53 | 27.99 | 8–9 / 66 | 42 / 198 |

The pre-cut differences have opposite signs across clocks. One visit per cell and different initial histories across cohorts limit causal interpretation. Keep both options experimental. Of 154 recovery samples above 10 cm, 93 were ahead of the region after the first accepted open pose. The other 61 were behind, including 34 before that pose. Next locate the ahead samples relative to the first open acknowledgement, input drain and refill. Preserve the pre-cut comparison at equal queue depths.

### Recovery at the held input boundary

Run the [matched departure reduction](#one-neutral-command-per-stable-stop) on `neutral-6t7fXW`. At each original 60 Hz recovery sample, classify leads over 10 cm along the return direction after the first accepted open pose. Use the physical sequence at the host sample to distinguish service of the saturated window, the interval from its final step until the first fresh step, and subsequent service. Preserve callback ties and uncertainty in the browser clock.

| Clock | Extension | Draining | Awaiting first fresh application | Refilled | Gap between applications (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| Frame | Off | 17 | 0 | 1 | 166.9 |
| Frame | On | 17 | 0 | 7 | 135.1 |
| Wake | Off | 21 | 0 | 8 | 135.3 |
| Wake | On | 12 | 0 | 10 | 235.0 |

All 67 draining leads used the saturated head. For 49, the first later command that would put the regional foot within 10 cm was already admitted. Five were at the gateway and 13 had yet to reach it. None of the 93 leads fell in the gap between the last held and first fresh application.

For an offline control, replay only the prefix permitted by elapsed 60 Hz steps since preparation of the last accepted open pose, capped at its reported admission tail. Use the actual host sample time and recorded positions from the original collision replay. Stop on drain release. Preserve the initial foot until an eligible pose and keep the original foot outside the control. This assumes a known host clock and evaluates predictor samples. It does not measure displayed frames or change the sender.

| Clock | Extension | Original p95 cm | Timed p95 cm | Misses before / after | Perfect after first open pose p95 cm |
| --- | --- | ---: | ---: | ---: | ---: |
| Frame | Off | 41.97 | 23.33 | 34 / 17 | 23.33 |
| Frame | On | 41.97 | 27.99 | 38 / 21 | 25.66 |
| Wake | Off | 34.98 | 16.28–16.32 | 40 / 19 | 4.67 |
| Wake | On | 27.99 | 25.66–27.99 | 42 / 30 | 7.00 |

The control cleared all 67 draining leads and introduced no new misses. The 87 remaining misses comprise 26 leads after refill and 61 lags, including 34 before the open acknowledgement. Across the four earlier visits in `release-l2ybss`, the control also introduced no new misses. Those pairs have unmatched initial queues.

The final column gives an optimistic lower bound by assigning zero error after the first accepted open pose and keeping the full sample count. With nearest-rank p95, Frame allows three misses per visit and Wake allows nine. The first excess miss sets the latest start for a perfect correction. Both ends of the clock interval identified the same sample. Each stage below is relative to that deadline except the first time column.

| Clock | Extension | Deadline from restoration (ms) | Preparation (ms) | Browser read (ms) | Callback completion (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| Frame | Off | 333.3 | −82.5 | +86.9 to +89.0 | +102.1 to +104.2 |
| Frame | On | 300.0 | −113.3 | +98.7 to +100.4 | +113.4 to +115.1 |
| Wake | Off | 2300.0 | −216.2 | −77.7 to −75.8 | −64.5 to −62.6 |
| Wake | On | 2383.3 | −171.7 | −44.4 to −42.3 | −31.0 to −28.9 |

A correction starting at this browser read cannot meet either Frame deadline. Preparation preceded both deadlines. Determine when usable opening information first reached the client, distinguishing packet construction, transit and browser scheduling. A read timestamp alone cannot identify network arrival. Keep the ordinary predictor and both accuracy gates.

### Opening signals at the recovery deadline

Rebuild the [matched departures](#one-neutral-command-per-stable-stop) using `--release-departures`. For the earlier `neutral-6t7fXW` captures point `--capture-root` at their preserved driver directory. Inspect `timed_drain.deadline` for both clock bounds. Times below are milliseconds from the first excess miss under the [perfect correction assumption](#recovery-at-the-held-input-boundary). Negative values precede the deadline. The panel column uses the first local observation of the closed-to-open transition for the same owner epoch. The datagram columns follow the first pose accepted with that open replica.

| Clock | Extension | Panel | Gateway dequeue | QUIC construction | Read request | Read completion |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Frame | Off | +53.2 to +55.3 | −81.0 | +47.3 to +60.7 | +65.0 to +67.1 | +86.9 to +89.0 |
| Frame | On | −108.3 to −106.6 | −112.2 | +20.2 to +23.3 | +96.0 to +97.7 | +98.7 to +100.4 |
| Wake | Off | −210.0 to −208.1 | −215.7 | −118.9 to −103.1 | −78.1 to −76.2 | −77.7 to −75.8 |
| Wake | On | −220.7 to −218.6 | −169.2 | −105.9 to −85.5 | −67.1 to −65.0 | −44.4 to −42.3 |

Use the [packetization bounds](../../../knowledge/oracles/datagram-packetization.md) and rule out intervals with a provably unchanged construction counter. The Frame extension's original bracket spanned −5.4 to +25.1 ms. The timer proves that both Frame datagrams were constructed late. More outstanding browser reads alone cannot recover those deadlines. The interval after construction includes network transit, buffering and browser scheduling.

On Frame control, the first pose covering resumed movement arrived with the closed replica and completed 45.8–47.9 ms late. Even perfect correction starting at panel observation leaves 18.66 cm p95. The other three visits observed the panel before the first excess miss and their perfect-after-panel floors were zero. A door update alone does not provide the actor's current foot or admission tail.

### Reading the reliable opening message

The page probe now records the read supplying the final chunk of a door component change. Join the decoded stream frame to the component application by entity, owner epoch, revision and open flag. Require the same WebTransport connection as the subsequent pose. The read timestamp records completion at the browser API. It does not expose packet arrival at the host.

Repeat the four [stable-stop visits](#one-neutral-command-per-stable-stop) and reduce with `--release-departures`. Local receipts are under `opening-aVmaUL/repeat`, which references the first completed Frame-extension pair and the repeated Wake-extension pair. The initial Frame-extension visit required a retry after door persistence failed. The initial Wake-extension pair exhausted both attempts for each visit with one approach stall and three persistence failures. Chromium reported disk write errors. Retain the failed attempts separately. The repeated pair used the same frozen inputs with temporary files on the system partition. Both visits succeeded on the first attempt there. The change of temporary filesystem and the small sample preclude a timing attribution to the extension.

All four regional queues were empty at return. Times in ms are relative to each visit's first excess miss. The last column gives horizontal error in cm for the original predictor.

| Clock | Extension | Stream read | Panel observation | Pose construction | Pose read | Pre-cut / recovery p95 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Frame | Off | −206.2 to −204.3 | −205.7 to −203.8 | −100.8 to −67.4 | −49.6 to −47.7 | 14.00–16.31 / 27.99 |
| Frame | On | −219.4 to −216.6 | −218.9 to −216.1 | −108.9 to −86.8 | −69.1 to −66.3 | 16.32 / 30.32 |
| Wake | Off | −282.5 to −279.8 | −282.2 to −279.5 | −246.4 to −232.0 | −173.6 to −170.9 | 11.66 / 39.65 |
| Wake | On | −136.1 to −133.4 | −135.8 to −133.1 | −20.7 to −10.0 | +27.2 to +29.9 | 13.99 / 41.97 |

All four stream reads were pending before the durable decision. Only 0.1–0.3 ms elapsed from read completion to the component update. The Wake extension's pose was constructed before the deadline, with a read requested 14.3–17.0 ms before it. Completion still missed by 27.2–29.9 ms. These observations cannot separate transit from scheduling during a pending read.

Across both sets the panel observation beat the deadline in seven of eight visits. For each, take the last accepted pose completed strictly before observation, subtract its applied sequence from `admittedThrough` and inspect the pending window. All seven had zero confirmed steps beyond the applied command and 39–43 pending steps. The only other visit already reported 22 admitted steps, but observed the opening late. Next measure when the first admission evidence could become available alongside the opening, retaining the zero-depth case and the late observation. Keep both p95 gates and the ordinary sender.

### Admission evidence at the opening

Repeat `--release-departures` with `--opening-wasm target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm` on the two previous sets. Use `neutral-6t7fXW` with its `capture` driver directory for A and `opening-aVmaUL/repeat` for B. All return batches started with an empty regional queue. Keep each visit's own [first excess miss](#recovery-at-the-held-input-boundary) and the original pre-cut scores.

Count the resumed inputs from the first moving command through the saturated head. Include already applied commands in the confirmed prefix. At panel observation use the last strictly earlier accepted pose. At the deadline require both panel observation and pose confirmation. For the hypothetical notice, delay each cumulative FIFO extension by 40 ms. The required prefix is the first recorded regional foot within 10 cm of the actual foot at that deadline. This retrospective check never chooses a client target.

| Set | Clock | Extension | Server / confirmed at panel | Server / usable at deadline | Usable with notices | Required |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| A | Frame | Off | 24 / 24 | 24 / 0 | 0 | 4 |
| A | Frame | On | 16 / 0 | 24 / 0 | 24 | 4 |
| A | Wake | Off | 24 / 0 | 24 / 24 | 24 | 10 |
| A | Wake | On | 24 / 0 | 24 / 24 | 24 | 10 |
| B | Frame | Off | 24 / 0 | 24 / 24 | 24 | 10 |
| B | Frame | On | 24 / 0 | 24 / 24 | 24 | 10 |
| B | Wake | Off | 0 / 0 | 34 / 24 | 26 | 14 |
| B | Wake | On | 0 / 0 | 24 / 0 | 24 | 4 |

In A Frame control, panel observation occurred after the deadline. The 24 confirmed commands at observation included two already applied. In B both Wake visits saw the panel before the server admitted the first moving command. The first accepted evidence of resumed movement missed the deadline by 113–115 ms in A Frame extended and 37–40 ms in B Wake extended. In the other five timely openings, existing poses already covered the required prefix by the deadline.

Use the [independent Rapier path](../../../knowledge/oracles/walk-starts.md) starting at the last accepted anchor before local opening. Replay the frozen commands with the observed open panel. At each host sample, use the applied sequence plus whole 60 Hz steps since pose preparation, capped at the reported admission tail. For the additional notice, estimate two steps at first admission followed by one per whole sixtieth and cap at the first admitted tail. After receipt take the farther of this estimate and the pose estimate. Neither estimate uses the actual application cursor. Preserve the [timed control](#recovery-at-the-held-input-boundary) before observation and after drain release. Bound tied callback times and preserve the original sender, clocks and input history.

Recovery p95 in cm follows. The final column sweeps every possible first receipt sample without assuming monotonic improvement. It gives the latest passing delay from first admission for a single notice followed by ordinary pose evidence. Keep the ideal host clock and assume no loss. The two middle columns use a 40 ms delivery delay.

| Set | Clock | Extension | Recorded poses on open path | First notice plus poses | Every extension alone | Latest passing delay |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| A | Frame | Off | 18.66 | 18.66 | 18.66 | None |
| A | Frame | On | 25.66 | 11.66–13.99 | 11.66–13.99 | None |
| A | Wake | Off | 13.98 | 9.32 | 9.32 | 94.8 ms |
| A | Wake | On | 13.98 | 11.64 | 11.64 | None |
| B | Frame | Off | 13.99 | 4.67–4.68 | 4.65–4.66 | 174.2 ms |
| B | Frame | On | 11.66 | 4.66 | 4.66 | 183.2 ms |
| B | Wake | Off | 9.33 | 4.67 | 4.67 | Passes without notice |
| B | Wake | On | 18.66 | 9.33 | 9.33 | 115.7 ms |

At 30, 40 and 50 ms the combined estimate and cumulative notifications each left 40–42 samples above 10 cm, compared with 89–91 for the open path using recorded poses alone. Neither introduced a new miss relative to timed replay. Holding the first admitted tail without any subsequent pose or notification left all eight visits above 10 cm. These are sample-level controls, without live delivery, visible frame pacing or a limit on correction distance.

Even zero error throughout the interval from panel observation to drain release would leave three failures. A Frame control already had seven misses before observation. A Frame extended and A Wake extended retained seven and ten misses respectively after drain release. Across all eight visits 33–35 misses followed release. Next test the handoff to fresh movement against the measured sender and regional service clocks, preserving the original pre-cut scores and measuring first-step latency. Keep the single notice hypothetical.

### Fresh steps after opening

Use the [same two sets and command](#admission-evidence-at-the-opening). In `timed_drain.projection.handoff`, restart an independent walker at the accepted pose that empties the window. Replay the browser's actual commands and acknowledgements through key release. Check the applied sequence, pending count and predicted foot after each event. Apply the [restart view](../../../knowledge/algorithms/walk-restart-view.md) to the raw predicted foot at each callback and each whole sixtieth since the first fresh step. Compare both feet with the same regional sample before bounding clock offsets and tied callbacks. Keep the opening estimate until that first step.

Each row combines eight visits. The notice column includes one hypothetical first admission notice followed by regular poses. Delays of 30, 40 and 50 ms yielded the same counts. A pass requires the upper bound of recovery p95 at or below 10 cm.

| Reserve | Poses alone, passes | Poses alone, misses | With notice, passes | With notice, misses | Gap to prediction at key release |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 1 | 89–91 | 5 | 40–42 | 0 cm |
| 1 | 4 | 64 | 7 | 15 | 2.33–4.67 cm |
| 2 | 4 | 60 | 7 | 11 | 4.67–7.00 cm |
| 3 | 5 | 56 | 7 | 7 | 6.99–9.33 cm |
| 4 | 5 | 56 | 7 | 7 | 9.33 cm |

One step is the smallest tested reserve reaching seven passes with a notice. Three removed all 33–35 post-release misses. None introduced a new miss. The reserve controls the pacing clock. Batches can put more commands ahead of that clock, so even reserve one can withhold two steps. The first fresh command completed 2.6–41.1 ms after release. Each view returned that first predicted step unchanged. Regional application followed the command by 52.9–85.8 ms. These are replay times on the original input history. The experiment does not measure visible frame latency or catch-up after key release.

With three steps and a notice all seven remaining misses occurred in A Frame control before panel observation. Its budget was three. The panel was 53.2–55.3 ms late and recovery p95 remained 18.66 cm. The first moving pose was already 45.8–47.9 ms late and carried the closed revision. An earlier opening requires evidence available before that pose. Pre-cut p95 stayed above 10 cm in all eight visits (11.66–18.66 cm across bounds). Keep these settings offline. Next measure how much earlier authenticated panel evidence would need to arrive and whether the same pacing rule can cover ordinary pre-cut movement without delaying the stop.

### Approach and stop

Reuse the [opening command and cohorts](#admission-evidence-at-the-opening). Compare the [restart view](../../../knowledge/algorithms/walk-restart-view.md) in two separate intervals. For the approach to the closed door, start the walker from the last empty window before the return press. Preserve the intervening neutral command in B Frame control. Start the view with the first movement and keep the original pre-cut sample times and regional positions. After opening use the [fresh steps](#fresh-steps-after-opening) replay. Continue past key release until all four paced positions coincide with raw prediction within one micrometre. Verify that no subsequent command moves the walker. This measures the extra time to show the withheld distance on a continuous clock. It excludes drawing, presentation and correction offsets.

| Reserve | Pre-cut passes, certain / possible | Pre-cut samples above 10 cm | Recovery passes with notice | Time to catch up after key release |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 0 / 1 | 103–145 | 7 | 1.7–24.0 ms |
| 2 | 2 / 3 | 47–101 | 7 | 18.4–40.7 ms |
| 3 | 3 / 7 | 10–38 | 7 | 35.0–57.3 ms |
| 4 | 8 / 8 | 0–1 | 7 | 51.7–74.0 ms |

Only four steps met the pre-cut p95 gate in all eight visits. The largest upper bound was 9.33 cm. A single ambiguous miss remained in B Wake extended. No reserve introduced a new pre-cut miss. The raw controls and the previous recovery results were unchanged. Test four on approach and one on restart as separate choices. The latter trades eight residual post-release misses for faster catch-up than reserve three. Neither interval tests the transition when the closed walk saturates.

For each recovery score, subtract the allowed misses from the observed count. Count backwards through the pre-panel misses until that many could be removed. Assume perfect correction throughout the newly covered interval with no downstream changes. At all three notice delays A Frame control needed four of its seven misses removed. The latest eligible sample for beginning correction fell 333.3 ms after restoration, requiring 53.2–55.3 ms earlier observation. This is a necessary timing bound under the stated assumptions. The first moving pose arrived too late. Next replay from the last anchor actually available by that sample and check when a confirmed opening and admission prefix could jointly support correction. Do not reuse the later anchor from the observed opening.

### Opening revision with first admission

Repeat the [two cohort replay](#admission-evidence-at-the-opening) and inspect `timed_drain.projection.joint`. Suppose the first admission notice also confirms the open door revision for this visit. Require the authoritative opening decision before admission. Rebuild the entire frozen suffix from the last accepted pose strictly before both admission and local opening, using the latest possible host time for each browser callback. Require that the anchor predates the first moving command in sequence space and that every command up to the held head was already sampled. Use the same actor, realm, session, generation and door owner epoch. Only the recorded pose and the commands enter the new Rapier path. The earlier confirmed revision is hypothetical.

The browser may use the open path as soon as either the ordinary observation or the joint notice is available. The admission estimate still waits for notice receipt. Keep ordinary pose reports, including the earlier anchor, and the same 60 Hz service estimate. Model receipt on the host clock before the sample at an exact tie. Retain the browser clock bounds for recorded poses. This assumes successful delivery with no additional queuing, processing or clock estimation cost.

In A Frame control, pose 5452 was available 57.1–59.1 ms before first admission. Pose 5454, used in the original open-panel replay, was still unavailable at the recovery deadline. Replaying all 42 commands from 5452 produced at most 0.083 mm difference on the overlapping path. The opening decision preceded first admission by 2148 ms. At first admission the region knew 24 commands, with 124.5 ms left until the deadline. The observed panel lagged first admission by 177.8–179.8 ms. At a hypothetical 50 ms delay the notice would leave 74.5 ms before the deadline.

| Restart reserve | Recovery passes | Samples above 10 cm across eight visits |
| ---: | ---: | ---: |
| 0 | 6 | 33–35 |
| 1 | 8 | 8 |
| 2 | 8 | 4 |
| 3 | 8 | 0 |
| 4 | 8 | 0 |

All three modeled delays (30, 40 and 50 ms) gave the same counts. With one restart step A Frame control improved from 18.66 to 7.00 cm p95. No visit acquired a new miss in either the drain or restart comparison. The [four-step approach](#approach-and-stop) and one-step restart meet both independent p95 gates on these eight histories. The interval into saturation and the visible correction at receipt remain untested.

#### Recorded first moving packet

Inspect `timed_drain.deadline.certain.moving_packet_ms`. Match the datagram carrying the first accepted moving pose to its WebTransport connection, tick, preparation time and gateway pop. Intersect the offer bounds with sampled construction counts as for the opening pose. Times in ms are relative to the first excess miss. Negative times precede the deadline. Construction bounds cover the transport's frame construction, with no inference about the exact wire departure time.

| Set | Clock | Extension | Prepared | Gateway pop | Constructed | Read | Callback complete |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| A | Frame | Off | −115.7 | −114.7 | −20.3 to −18.6 | 11.7 to 13.8 | 45.8 to 47.9 |
| A | Frame | On | −113.3 | −112.2 | 20.2 to 23.3 | 98.7 to 100.4 | 113.4 to 115.1 |
| A | Wake | Off | −216.2 | −215.7 | −118.9 to −103.1 | −77.7 to −75.8 | −64.5 to −62.6 |
| A | Wake | On | −171.7 | −169.2 | −105.9 to −85.5 | −44.4 to −42.3 | −31.0 to −28.9 |
| B | Frame | Off | −180.1 | −179.3 | −100.8 to −67.4 | −49.6 to −47.7 | −14.7 to −12.8 |
| B | Frame | On | −209.6 | −209.2 | −108.9 to −86.8 | −69.1 to −66.3 | −40.2 to −37.4 |
| B | Wake | Off | −265.0 | −263.1 | −246.4 to −232.0 | −173.6 to −170.9 | −156.0 to −153.3 |
| B | Wake | On | −47.1 | −44.5 | −20.7 to −10.0 | 27.2 to 29.9 | 37.1 to 39.8 |

Only five callbacks completed by the deadline. All three late packets had already missed the earliest modeled 30 ms delivery window by construction. In A Frame control 94.4–96.0 ms elapsed between gateway pop and construction. The read itself missed the deadline. Adding a revision to the same packet without changing timing cannot recover this case. Measure the first admission notice through the actual transport queue before treating the eight projected passes as achievable live. Preserve ordinary pose delivery as the loss fallback.

### Notice delivery on the first moving packet

Run the [joint replay](#opening-revision-with-first-admission) and inspect `projection.joint.carrier` and `deadline.signals.moving_packet.queue` under `timed_drain`. Test whether a copy of the joint notice on the first **accepted moving pose** could meet the two independent 10 cm p95 gates. Hold the packet size, queue order and delivery times fixed. This is a timing comparison. The first accepted pose may come from a later tick than the initial admission. No packet was modified or sent.

Until receipt use ordinary poses and the observed opening. From receipt onward use the joint path with the original admission timestamp. Both paths use the same restart reserve. Retain both interpretations at ties and within uncertain arrival intervals. Sweep every possible first eligible 60 Hz sample for the last passing delay. The sweep permits nonmonotone results. When the fallback already passes there is no required receipt deadline. Loss here removes only the extra evidence and keeps all recorded poses, including the moving pose.

Each moving pose matched one offer of part one. Infer the number of earlier records from the [FIFO suffix](#eviction-through-the-first-empty-queue) before that send. Queue time runs from the send attempt to bounded frame construction. Send, read and last useful sample are in ms from admission. The last column uses one restart step.

| Set | Clock | Extension | Pending records | Send | Queue time | Read | Last useful sample |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| A | Frame | Off | 6 | 11.5 | 92.7–94.4 | 136.3–138.3 | 124.5 |
| A | Frame | On | 6 | 9.5 | 130.7–133.8 | 218.7–220.5 | 103.3 |
| A | Wake | Off | 7 | 14.0 | 95.2–111.0 | 150.4–152.3 | 111.4 |
| A | Wake | On | 3 | 52.7 | 62.2–82.6 | 176.4–178.5 | Fallback passes |
| B | Frame | Off | 3 | 46.8 | 76.6–110.0 | 174.6–176.6 | Fallback passes |
| B | Frame | On | 7 | 25.6 | 98.7–120.8 | 164.1–167.0 | Fallback passes |
| B | Wake | Off | 5 | 10.0 | 15.3–29.7 | 98.1–100.8 | Fallback passes |
| B | Wake | On | 5 | 89.3 | 22.4–33.1 | 159.6–162.3 | 132.4 |

| Notice timing | Recovery passes with one restart step | Misses with one step | Passes with three steps |
| --- | ---: | ---: | ---: |
| No notice | 4 | 64 | 5 |
| Recorded callback completion | 4 | 63 | 5 |
| Recorded browser read | 4 | 52–54 | 5 |
| Construction plus 30 ms | 4 | 42–48 | 5 |
| Construction plus 40 ms | 4 | 47–54 | 5 |
| Construction plus 50 ms | 4 | 50–57 | 5 |
| Admission plus 30–50 ms | 8 | 8 | 8 |

The four-step approach still passes in every visit. The [first excess miss](#recorded-first-moving-packet) alone overstates the available time for A Wake control. With one restart step some of its miss budget is already consumed after release. For three of the four fallback failures, the send attempt came within 14 ms of admission but the subsequent queue consumed at least 92.7 ms. In B Wake extended the first accepted pose was prepared 85.3 ms after admission. Even immediate construction at its recorded send time followed by 50 ms delivery misses the last useful sample by 6.9 ms.

Next test an independent offer at first admission against the recorded construction opportunities. Bound which earlier state would be displaced, and retain ordinary delivery on notice loss. Verify correction distance and visible pacing before enabling any client change.

### Independent offer at admission

Repeat the [recorded carrier comparison](#notice-delivery-on-the-first-moving-packet). Inspect `moving_packet.queue.independent` for service and `projection.joint.carrier.restart` for scores. Offer one hypothetical 64-byte notice at the first admission. This is a size allowance for the experiment. No wire format or extra socket is assumed. The browser still receives the recorded poses for scoring. Keep the four-step approach unchanged.

In all eight visits the DATAGRAM construction count was constant across the two offers bracketing admission. Recover the pending suffix at the preceding offer and add that accepted record. Require room for the notice including the inferred 33-byte record charge. Use the 8,192-byte buffer and the observed empty space of 8,160 bytes. Reconstruct the baseline through its next empty space reading. Enumerate counter advances between the counter read, space read and enqueue. The [finite queue replay](../../../knowledge/algorithms/walk-admission-buffer.md) keeps the resulting construction slots in order. Priority serves the notice first while retaining oldest-first eviction. Bracket each slot with the combined timer and offer counters.

The records model allows one record per slot. The bytes model also limits the record to the original slot size and leaves an unusable slot empty. Neither model adds a slot. Construction times below are ms since admission. The last two columns refer to the bytes model with priority. Extra evictions count ordinary payload lost in addition to baseline losses. Pending payload remains queued at the baseline drain.

| Set | Clock | Extension | Records ahead | FIFO construction | Priority construction | Extra evictions (bytes) | Pending (bytes) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| A | Frame | Off | 6 | 104.2–105.9 | 20.9–22.5 | 0 | 5,500 |
| A | Frame | On | 6 | 140.2–143.3 | 52.1–54.5 | 0 | 1,046 |
| A | Wake | Off | 7 | 109.2–110.3 | 39.0–41.1 | 2,362–3,408 | 1,046–2,092 |
| A | Wake | On | 6 | 132.7–135.3 | 32.7–38.9 | 2,300 | 7,163 |
| B | Frame | Off | 6 | 123.4–128.5 | 41.6–43.8 | 3,217–4,263 | 7,260 |
| B | Frame | On | 6 | 124.3–126.0 | 36.8–38.5 | 0 | 2,092 |
| B | Wake | Off | 5 | 37.5–39.7 | 25.3–27.9 | 0 | 1,046 |
| B | Wake | On | 7 | 111.7–112.4 | 27.1–30.3 | 3,408 | 2,030 |

Every compatible history constructed the notice. In the records model neither policy added an eviction, but 989–1,046 ordinary bytes remained pending per visit. With fixed slot sizes FIFO added evictions in one or two visits and priority added them in four. The modeled notice timing was identical across the two capacity assumptions.

| Delay after construction | FIFO passes, one restart step | Priority passes, one step | Priority misses, one step | Priority passes, three steps |
| ---: | ---: | ---: | ---: | ---: |
| 30 ms | 4 | 8 | 9 | 8 |
| 40 ms | 4 | 8 | 13 | 8 |
| 50 ms | 4 | 7–8 | 16–18 | 8 |

At 50 ms A Frame extended spans 9.33–11.66 cm p95 with one restart step. Its 103.3 ms last useful sample falls inside the 102.1–104.5 ms receipt interval. Three steps recover that visit but increase the [time to settle](#approach-and-stop). With notice loss the ordinary pose control still passes four visits with one step and five with three.

These conditional scores omit the effect of displaced poses, browser scheduling and live congestion response. Before testing priority on the wire, measure whether the notice fits alongside an existing transmission without moving its state, and check how loss of the affected poses changes recovery. Keep the visible correction and saturation transition open.

### Attaching an admission notice to state

Repeat the [independent offer replay](#independent-offer-at-admission). Inspect `moving_packet.queue.independent.attachments` and the corresponding `attach_*` entries in `projection.joint.carrier.restart`. Match the sender's maximum application datagram length by session, tick and preparation timestamp. Reserve 64 additional payload bytes without another record charge. Never choose by receipt time, pose acceptance or eventual delivery.

* **Next** selects the first fitting ordinary offer after admission through the baseline drain.
* **Queued** selects the oldest fitting pending record at admission. This assumes a writer could still change an already queued payload.
* **Construction** keeps the notice separate until the first fitting ordinary record actually leaves the queue for packet construction. This requires a transport hook. It skips evicted records but cannot skip a packet lost after construction.

For the first two choices, replay every compatible enqueue until construction or eviction with the enlarged record. Compare the exact evicted records at each enqueue. The third choice changes no queue charge or construction order by design. Require agreement on the carrier across compatible histories. Only use the recorded browser read when the selected offer has one unambiguous receipt and its construction preserves the ordinary queue. Otherwise retain the [loss fallback](#notice-delivery-on-the-first-moving-packet). The browser would need to process this field independently of the older pose in the same datagram.

All selected messages fit the recorded 1,421-byte limit. No attachment changed the modeled eviction sequence. The first fitting queued record was already destined for eviction in three visits. The construction choice skipped that record each time. All eight construction choices were unambiguous and matched a browser read. Their original payloads ranged from 1,046 to 1,160 bytes, leaving at least 197 bytes below the limit after attachment.

| Choice | Recovery passes, one restart step | Misses, one step | Passes, three steps | Misses, three steps |
| --- | ---: | ---: | ---: | ---: |
| Next | 4 | 55–56 | 5 | 47–48 |
| Queued | 7 | 39–40 | 7 | 31–32 |
| Construction | 8 | 18–20 | 8 | 10–12 |

For construction, match the selected offer to `datagramReads` by tick, preparation time and payload length. Join the resulting connection and read index to `acks[].packet.read` in the same trace. The table gives the original read delay from admission and recovery p95 with one restart step. The final column describes the **ordinary** pose associated with the read.

| Set | Clock | Extension | Read index | Delay (ms) | Recovery p95 (cm) | Pose |
| --- | --- | --- | ---: | ---: | ---: | --- |
| A | Frame | Off | 391 | 53.6–55.6 | 7.00 | Rejected |
| A | Frame | On | 427 | 96.9–98.7 | 9.33 | Rejected |
| A | Wake | Off | 390 | 79.2–81.1 | 9.33 | Rejected |
| A | Wake | On | 388 | 103.7–105.8 | 9.32 | No callback |
| B | Frame | Off | 410 | 115.4–117.4 | 7.01–9.33 | No callback |
| B | Frame | On | 386 | 82.1–85.0 | 4.67–6.99 | Rejected |
| B | Wake | Off | 397 | 65.1–67.8 | 4.67 | Rejected |
| B | Wake | On | 415 | 101.3–104.0 | 9.33 | No callback |

A Frame extended leaves only 4.6 ms between the latest read and the last useful sample at 103.3 ms. Waiting for successful reconciliation cannot deliver any of these eight notices. Test an independently validated notice at decode time, including stale poses and missing callbacks. Keep the existing pose rejection rules.

The current writer hands immutable bytes to the transport before construction. The construction choice requires a new integration point. Fitting under the application limit cannot establish that the same QUIC packet has space or that congestion control will preserve its departure time. The replay holds the original read schedule fixed and excludes added decode and drawing time. Keep this as a feasibility bound pending a transport experiment.

### Opening notice decode replay

Build the SDK and run the [private notice check](../../../knowledge/algorithms/walk-opening-notice.md) on the [attachment report](#attaching-an-admission-notice-to-state) from each cohort. Use the same matrix root as for `--release-departures`, including the `repeat` suffix for B.

```sh
npm run build -w @osage/sdk
node worlds/ville-paris/visit/route/check-opening-notice.mjs
node worlds/ville-paris/visit/route/check-opening-notice.mjs "$report" "$matrix" "$OSAGE_WALK_MANIFEST" target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
```

The captures preserve message lengths and identities. Rebuild a synthetic ordinary value matching the original state datagram length, tick and preparation time. Attach a private component on the walking actor with placeholder type 127. Its seven unsigned fields are the session, door entity, owner epoch, open revision, first moving sequence, admitted tail and admission time in microseconds. The admission time belongs to the new field. An older carrier can have an earlier preparation time.

Decode with the SDK's ServerMessage schema. Inspect the envelope before World.apply. Accept once for an unchanged draining window at the same applied sequence and head. Require a matching session, realm, generation, actor, door and epoch. Check the immediate successor of the closed revision even if the ordinary panel observation has already arrived. Bound the timestamp by the anchor preparation time and the earliest possible host time at receipt. Verify that extracting the notice leaves the message unchanged. Apply the envelope to an SDK replica with a newer ordinary value and require zero changes. Removing the notice must restore the original encoded state exactly.

All eight synthetic notices passed and added 35 bytes each. The recorded carriers had five rejected poses and three absent pose callbacks. Only A Frame control still had a closed local panel at receipt. The replay consumes the evidence without changing the panel or acknowledging a command.

For the initial target use the [first admission estimate](#admission-evidence-at-the-opening) and cap at the confirmed prefix. Rebuild the Rapier path from the pre-admission anchor. Measure horizontal distance from that anchor at both clock endpoints.

| Set | Clock | Extension | Steps at read | Distance (cm) |
| --- | --- | --- | ---: | ---: |
| A | Frame | Off | 5 | 11.66 |
| A | Frame | On | 7 | 16.32 |
| A | Wake | Off | 6 | 13.99 |
| A | Wake | On | 8 | 18.66 |
| B | Frame | Off | 8–9 | 18.65–20.99 |
| B | Frame | On | 6–7 | 13.99–16.32 |
| B | Wake | Off | 5–6 | 11.65–13.99 |
| B | Wake | On | 8 | 18.65 |

Each instantaneous target lies over 10 cm from the frozen anchor. This distance measures requested travel. The recovery gate instead compares a presented foot with the regional foot at the same time. Test bounded motion on recorded draw opportunities and retain the original delay and loss controls. The private fixture does not register a component, modify the SDK or alter the transport. A live implementation still needs a way to attach information after the writer hands over immutable bytes.

### Holding notice corrections across recorded draws

Repeat the [decode replay](#opening-notice-decode-replay) with recorded draws. Keep one report per cohort.

```sh
node worlds/ville-paris/visit/route/check-opening-notice.mjs "$report" "$matrix" "$OSAGE_WALK_MANIFEST" target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm --draws > "$draws"
python3 worlds/ville-paris/check-door-notice-draws.py "$matrix" "$draws"
```

Evaluate a target once per recorded draw start using the recorded callback ordinal and midpoint host offset. Require a draw strictly after receipt before using the notice. Continue taking the farther of estimated service and ordinary pose evidence, capped by their respective confirmed tails. Switch to the restart view with one step of reserve after drain. Use the independent [catch-up capsule](../../../knowledge/algorithms/walk-catchup-view.md) to compare immediate placement, a budget of elapsed 60 Hz intervals rounded up plus one, and that budget plus two further steps. Continue to ordinary display after key release. All bounded paths rejoined before the next panel change.

Hold each result until the following draw. Score at 60 Hz from restoration through the earliest possible key release, first giving credit at draw start, then only at render completion. Bound which draw was available using both clock endpoints and retain both choices on ties. The latter clock measures completion of the page's rendering call. Neither clock establishes physical display time. Use the same recorded inputs, read times and render duration for each variant.

| Projection | Passes at draw start | Passes at render end | Misses at render end | Largest horizontal jump |
| --- | ---: | ---: | ---: | ---: |
| Recorded display | 0 | 0 | 239–241 | 72.40 cm |
| Notice lost, immediate | 2–3 | 2 | 87–88 | 44.31 cm |
| Immediate | 6 | 5 | 44–45 | 23.32 cm |
| Bounded | 4 | 3 | 78–79 | 20.98 cm |
| Bounded plus two | 6 | 4 | 49–50 | 18.66 cm |
| Immediate, two steps ahead | 6 | 5 | 30 | 27.98 cm |
| Bounded plus two, two steps ahead | 6 | 4 | 40 | 21.00 cm |

The lead sweep added one to four steps during drain only, capped at the admitted head available at that draw. Two and three steps both reduced immediate misses to 30. The third increased the maximum jump to 30.32 cm. Increasing restart reserve to three gave five immediate passes at render end. Five extra milliseconds before notice use delayed B Wake control's first eligible draw from 2.2 to 75.6 ms after read. Immediate passes remained at five with 47–48 misses.

For each visit count the errors that precede completion of the first draw using the notice. Even a perfect foot from that point onward cannot recover three histories.

| Set | Clock | Extension | Read to draw start | Read to render end | Earlier misses / allowed |
| --- | --- | --- | ---: | ---: | ---: |
| A | Frame | Off | 33.5 ms | 71.7 ms | 4 / 3 |
| A | Frame | On | 9.3 ms | 28.6 ms | 4 / 3 |
| B | Wake | On | 40.2 ms | 55.7 ms | 5 / 3 |

A Frame extended already waits longer for draw start than its 4.6 ms margin. The eight passes at immediate receipt therefore cannot be promoted to an eight-visit display result. Next measure the latest useful render completion for each failure and test whether a draw requested on notice receipt can finish in time, including interference with the next ordinary frame. Keep transport integration and physical display feedback separate.

### Drawing on notice receipt

Run the [draw commands](#holding-notice-corrections-across-recorded-draws) on the same cohorts. The additional modes insert one draw at the recorded datagram read, using the notice and the last accepted anchor strictly before the read. Keep every ordinary frame and its recorded duration. If a render overlaps the next frame entry, delay that entire frame and propagate the delay until an idle interval absorbs it. The scorer reconstructs this schedule independently. The simulation holds the input and network histories fixed. It does not model additional contention with other page tasks or a change in network processing.

Use zero cost, 4 ms and the preceding frame's draw duration as three assumptions for the inserted render. The last assumption costs 10.6–24.9 ms and delays at least one ordinary frame in five visits. Six ordinary frames move in total. The largest first delay is 17.4 ms in B Wake control. Keep the one-step restart reserve. While draining, add up to two steps of lead to the estimated target, never beyond the confirmed tail. Lead is distinct from the travel limit on the way to the target.

At the preceding frame's cost, compare the ordinary catch-up allowance plus two extra steps per draw with a redistribution of the same four extra steps over the first two draws. In `front`, the inserted draw gets three extra steps and the following draw gets one. Later draws return to two. The independent capsule still executes each substep against the open panel.

| Lead | Travel rule | Passes at render end | Misses | Largest jump |
| ---: | --- | ---: | ---: | ---: |
| 0 | Immediate | 7 | 31–33 | 18.66 cm |
| 1 | Three then one | 7 | 24–25 | 16.33 cm |
| 2 | Immediate | 8 | 19–20 | 23.32 cm |
| 2 | Two then two | 7 | 20–21 | 18.66 cm |
| 2 | Three then one | 8 | 19–20 | 18.66 cm |
| 3 | Three then one | 8 | 19–20 | 18.66 cm |

In B Wake extended the fourth miss fell about 47 ms after receipt, before the next ordinary render completed at 55.7 ms. Moving one step to the inserted draw cleared it. With lead two and three then one, recovery p95 upper bounds ranged from 4.66 to 9.35 cm. All correction paths rejoined the ordinary display. With a 4 ms inserted render the same rule gave 16–17 misses. The 10 cm gate measures regional error at the same time. It does not bound movement between consecutive frames.

For the immediate target only, sweep inserted costs from 0 to 50 ms in 0.25 ms increments. Preserve the target for each recorded callback and shift its completion time. The table gives the latest passing grid point at the conservative clock endpoint. A value of 50 ms reaches the sweep limit.

| Previously failing visit | Preceding render | Delay of next frame | No lead | Two-step lead |
| --- | ---: | ---: | ---: | ---: |
| A Frame control | 10.6 ms | 0 ms | 18.75 ms | 50 ms |
| A Frame extended | 18.2 ms | 8.9 ms | None | 21.25 ms |
| B Wake extended | 24.9 ms | 0 ms | 28.25 ms | 28.25 ms |

The earlier 4.6 ms margin used the continuous target without lead. The changed target and frame schedule redistribute misses. A Frame extended and B Wake extended still consume their entire three-sample budgets. These are replay estimates at render completion. The following comparison adds browser work and presentation opportunities. Keep the [transport constraint](#attaching-an-admission-notice-to-state) explicit. The writer cannot currently attach the notice at construction.

### Browser tasks and presentation opportunities

Repeat the recorded draw commands above with `--draws --browser` and pass the new JSON to the same Python scorer. Keep the two-step lead and fixed replay positions. Retime the draws without recomputing physics or changing which poses each callback sees. Insert the work at receipt and consume idle gaps around the union of recorded page tasks and frame spans. After 32 warmups, time 256 SDK decodes and notice checks per visit in Node. Their per-visit p95 ranged from 0.024 to 0.198 ms. This estimates the cost of the private fixture outside Chromium.

Every ordinary frame in the comparison had linked presentation feedback. Holding the ordinary two-step correction at those timestamps passed one visit. For the hypothetical draw, optimistically offer every recorded display event to the latest completed draw. Sweep a common clock shift of up to the full alignment spread in either direction (at most 192 µs), including both orders at ties. These events cannot establish compositor acceptance or physical display.

| Inserted work | Visits passing at render end | Visits passing at display opportunities |
| --- | ---: | ---: |
| Free, including decode | 8/8 | 3/8 |
| 4 ms plus measured decode | 8/8 | 3/8 |
| Preceding render plus measured decode | 8/8 | 3/8 |
| Preceding render plus 1 ms | 8/8 | 3/8 |
| Preceding render plus 5 ms | 6–7/8 | 3/8 |

With the preceding render and measured decode, seven visits delayed ordinary frames by up to 20.5 ms. In four visits a later draw replaced the inserted draw before display. The first informed opportunity came 16.3–73.4 ms after receipt. A Frame extended already had four misses against three allowed even with free insertion and perfect movement from that opportunity onward. B Wake extended used three with free insertion and six with the preceding render cost. Check whether an earlier carrier can reach the page before those deadlines and whether the transport can populate it. Faster drawing alone cannot recover A Frame extended on this schedule.

### Earlier datagram reads

Pass the original construction report as the optional third input after the browser replay.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py "$matrix" "$draws" "$report"
```

Reconstruct the server queue from the same hashed visit, verify the attachment choices and require the first fitting queued offer to be the inferred queue head. Inspect every earlier datagram read that could have completed at or after admission. Include a read if **any** matching successful offer was at or beyond the queue head, even if a later record might be too large. This is a retrospective upper bound. The sender cannot know the eventual delivery order. Count display opportunities between reads, including ties and the full clock spread. This checks whether free insertion can move the first opportunity forward. A smaller time gain could still help pay for rendering.

Of 17 earlier reads across eight visits, 12 matched only offers older than the head. All five remaining reads matched later offers delivered out of order.

| Visit | Read | Advance over first constructed carrier (ms) | Extra opportunities at most | Last preceding display relative to earlier read (ms) |
| --- | ---: | ---: | ---: | ---: |
| A Wake extended | 387 | 8.1 | 0 | −29.67 to −29.29 |
| B Frame control | 408 | 8.5 | 0 | −25.08 to −24.70 |
| B Frame control | 409 | 1.3 | 0 | −32.28 to −31.90 |
| B Wake extended | 413 | 34.9 | 1 | 4.73 to 5.11 |
| B Wake extended | 414 | 29.8 | 1 | −0.37 to 0.01 |

The two B Wake reads compete for the same opportunity. The last render before read 413 took 14.0 ms (frame start to render end). Even without decode, repeating that cost would miss it. In A Frame extended the only prior reads, 425 and 426, matched offers 6476 and 6475, both before queue head 6477. The preceding display was 5.54–5.90 ms before read 427. Duplicating the notice on existing post-admission carriers cannot reach it on this schedule.

The [writer](../../../crates/osage-server/src/webtransport.rs) submits owned datagram bytes through `send_datagram`. It can change the next offer before submission, but has no callback to rewrite pending bytes at packet construction. Even granting that callback and free drawing leaves A Frame extended outside its budget. Next evaluate whether evidence already available before admission can safely reduce the held error, keeping the closed-panel collision and authoritative opening revision intact.

### Preview after authoritative opening

Repeat the [recorded draw commands](#holding-notice-corrections-across-recorded-draws) with `--draws --browser --preview`. Inspect `draws.contact` in the replay and `browser.controls` and `browser.runs` in the score.

Replay the entire frozen suffix from the accepted anchor with revision 2 closed. All 39–43 inputs per visit left the capsule at zero horizontal displacement. No further movement through the closed leaf is available from these inputs. The ordinary revision 3 observation reached the page before the proposed carrier in seven visits. This observation confirms the opening independently of command admission. It can arrive after regional admission.

At an ordinary draw after that observation, require the same accepted anchor, draining ordinal, controller and owner epoch. When the reported tail still equals the applied sequence, preview up to four sampled commands on the independent open path. Stop at the first horizontal displacement beyond 10 cm from the anchor. Keep the original numbered commands, sender and admission state unchanged. The scorer also checks every preview position against the stationary recorded display. A stationary region can see a speculative error. The cap makes no guarantee for a reversal or ownership change.

For a triggered draw, retain the preceding render cost plus measured decode, the same correction travel redistribution and one restart step. Once there is evidence of admission, vary the lead only within the reported tail. Count samples above 10 cm across all eight replays, with the 95th percentile gate evaluated separately per visit.

| Display model | Preview | Admitted lead | Visits passing | Misses |
| --- | --- | ---: | ---: | ---: |
| Linked ordinary frames, notice lost | Off | 0 | 0 | 233–243 |
| Linked ordinary frames, notice lost | On | 0 | 0 | 214–226 |
| Linked ordinary frames, notice read | Off | 2 | 1 | 125–132 |
| Linked ordinary frames, notice read | On | 2 | 2 | 98–107 |
| Triggered opportunities | Off | 2 | 3 | 58–64 |
| Triggered opportunities | On | 2 | 6 | 31–37 |
| Triggered opportunities | On | 3 | 8 | 18–22 |
| Triggered opportunities | On | 4 | 8 | 16–18 |
| Triggered opportunities | On | 5 | 8 | 15–18 |
| Triggered opportunities | On | 6 | 8 | 28–33 |

With two steps of admitted lead, A Frame extended drops from four misses before the first informed opportunity to zero. A Frame control and A Wake extended still miss the full-window gate. Four steps of admitted lead give a worst p95 of 9.35 cm and leave at least one sample of margin in every visit. The largest displacement between consecutive rendered positions is 18.7 cm. A compositor that replaces draws may show larger changes.

These are fixed-path simulations on the same eight visits used to select the lead. The triggered variants still depend on hypothetical construction-time attachment and optimistic display opportunities. Test achievable delivery from the existing writer, including notice loss, and measure visible jumps after draw replacement before considering a live change.

### First fitting writer offer and visible corrections

Use the [opening preview](#preview-after-authoritative-opening) cohorts. Select the first fitting ordinary offer after admission before looking at any read. The third input to the Python audit is required for this variant.

```sh
node worlds/ville-paris/visit/route/check-opening-notice.mjs "$report" "$matrix" "$OSAGE_WALK_MANIFEST" target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm --draws --browser --preview --writer > "$draws"
python3 worlds/ville-paris/check-door-notice-draws.py "$matrix" "$draws" "$report"
```

The [writer](../../../crates/osage-server/src/webtransport.rs) still owns these bytes before calling `send_datagram`. Recompute the queue and attachment outcomes from the regional log and compare the selected tick, offer, size and read with the SDK fixture. Every selected carrier was constructed and read. The fixture added 35 bytes within the 64-byte replay reserve. The offers followed admission by 9.5–20.5 ms. Both B Frame states had already been prepared before admission (25.2 and 23.4 ms earlier). Attaching at this point would require the gateway to receive fresh evidence separately before submission. The recorded reads of the original packets are a timing assumption. No live sender transmits this component.

Check the latest completed callback before the read. Keep four preview steps and four steps of admitted lead in both the notice and fallback paths. Reject a changed applied sequence. The fallback keeps the ordinary carrier, omits the notice and does not trigger a draw. It isolates missing evidence and excludes the overhead of a rejected field. Loss of an entire packet could also change pose delivery.

| Visit | Read after admission (ms) | Applied advance | Misses with writer | Misses without notice |
| --- | ---: | ---: | ---: | ---: |
| A Frame control | 136.3–138.3 | 0 | 14 | 19 |
| A Frame extended | 218.7–220.5 | 0 | 18–20 | 15–16 |
| A Wake control | 150.4–152.3 | 0 | 3 | 8 |
| A Wake extended | 196.9–199.0 | 4 | 23 | 23 |
| B Frame control | 159.5–161.5 | 0 | 8–10 | 16–18 |
| B Frame extended | 275.4–278.3 | 8 | 13–14 | 13–14 |
| B Wake control | 98.1–100.8 | 0 | 1 | 3–4 |
| B Wake extended | 171.8–174.5 | 6 | 10–11 | 10–11 |

Measure horizontal jumps between consecutive surviving positions at optimistic display opportunities. Include the transition from the preceding held draw into the recovery window. Bound inclusion at both window edges across the clock offsets. Repeat the original preview scoring without `--writer` for the construction control.

| Carrier | Passes | Misses | Largest visible jump |
| --- | ---: | ---: | ---: |
| No notice | 2/8 | 107–113 | 35.0 cm |
| First fitting writer offer | 2–3/8 | 90–96 | 30.3 cm |
| Hypothetical construction attachment | 8/8 | 16–18 | 23.3 cm |

The construction control's maximum rose from 18.7 cm between renders to 23.3 cm after replacement. Two A Frame visits already had eight misses before the first informed opportunity on the writer path, against three allowed. A Frame extended even regressed with the triggered draw. Check whether the [independent component stream](../../../knowledge/algorithms/independent-component-stream.md) can deliver session-bound evidence before those deadlines. Its timing and authority binding need separate validation.

### Independent delivery and the first excess miss

Repeat the [writer replay](#first-fitting-writer-offer-and-visible-corrections) with the same arguments. Pass the parent of the two [independent score trials](../../../design/q15-sporting-network.md) as the fourth scorer argument.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py "$matrix" "$draws" "$report" bench/out/agent-roadmap/regional-browser-delivery
```

The local fixture supplies a negotiated, nonvolatile private type to the SDK session. Encode a complete independent change on a private companion entity with the public actor ID and the original notice inside the value, split the length-delimited frame before its last byte and decode before the matching game-stream entry. Count the door and walker entries before the companion. Inspect only messages released to the listener. All eight records were 45 bytes including framing with these test ordinals. At the writer replay's original read times the same five frozen anchors accepted the change and three rejected it. Duplicate and retired entry records never reached the listener. A sequence gap closed the fixture. The session, door owner epoch and applied input still require separate checks inside the component.

The [gateway](../../../crates/osage-server/src/gateway.rs) negotiates nonvolatile types by name on WebTransport. The [writer](../../../crates/osage-server/src/webtransport/independent.rs) routes changes for admitted entities. This does not select the controlling session. The [region](../../../crates/osage-server/src/region.rs) forwards an ordinary change to continuing viewers or broadcasts it without spatial scope. A private notification must be scoped at the sender. A session number checked after delivery cannot provide recipient isolation.

Use the four-step preview and four-step admitted lead without a notice. At each display alignment, find the sample where misses first exceed the 95th percentile allowance. Bound the last recorded display opportunity that could reach that sample, including both orders at a tie. Cap the result at the first completed callback advancing the applied sequence. The range encloses clock uncertainty and assumes zero draw time and perfect movement from that opportunity. A passing fallback has no deadline under this test.

Rebuild both score-channel receipts and require equality with the saved observations. For each of 48 ordinary target revisions per reader per run, compare the durable-commit to SDK-world delay with the available interval after walking admission. Count an interval strictly inside the lower bound in the first count and any overlap through the upper bound in the second. The columns use reader regions A and B in trial order. These are **different workloads**. The comparison tests timing margins only. It cannot measure transport latency in the walking visits or a probability of success.

| Walking visit | Available ms | A1 | B1 | A2 | B2 |
| --- | ---: | ---: | ---: | ---: | ---: |
| A Frame control | 85.33–87.79 | 47 | 39–45 | 47 | 36–40 |
| A Frame extended | 169.83–171.91 | 48 | 48 | 48 | 47 |
| A Wake control | Fallback passes | — | — | — | — |
| A Wake extended | 189.83–191.92 | 48 | 48 | 48 | 47 |
| B Frame control | 209.51–211.47 | 48 | 48 | 48 | 48 |
| B Frame extended | 193.05–195.88 | 48 | 48 | 48 | 47 |
| B Wake control | Fallback passes | — | — | — | — |
| B Wake extended | 169.48–172.18 | 48 | 48 | 48 | 47 |

Even the zero-cost comparison excludes some independent observations on A Frame control. Keep snapshot admission distinct from a new notification.

### Controller replacement on a private entity

Run `cargo test -p osage-server --lib private_updates_follow_controller_replacement`. The [spatial region harness](../../../crates/osage-server/src/region/spatial.rs) keeps the actor globally visible to two players and an observer. Give a separate entity the controlling session as both owner and sole audience member. Check complete envelopes including state references, even after the observer and second player explicitly subscribe.

Only the original controller received the first reliable change. Change both owners and the companion audience and clear its reliable value in one update. The first player received a permission leave. The successor received a snapshot without the preceding value, followed on the next tick by its own change. The old controller could not recover access by subscribing. This uses spatial membership. The default unscoped region broadcasts changes.

The Rust harness uses a marker payload and the SDK fixture uses a private, unregistered component. They test separate boundaries. A Paris publisher still needs to bind the companion lifetime to the controlled walker, clear stale state on replacement, and register an absolute component before a live trial. Measure the actual stream during the walking workload.

### Live private openings in spatial Paris

The opt-in [Paris publisher](../../../knowledge/algorithms/walk-private-opening.md) registers `paris.private_opening/1` on a separate spatial entity. It timestamps the first accepted batch when the input queue was empty. After the physical panel pin and before either movement substep it publishes the admitted prefix only for an open regional door and the same controlling session. The page negotiates independent delivery and records listener time before unpacking the value. The ordinary predictor continues to drive the visible walk.

Run the region oracle, pass the actual emitted component to the SDK and then use a fresh trial directory. Use the existing S5 prerequisites, manifest and motion Wasm from the recorded draw commands. The local server option `--visit-private-opening` requires the fixed walk, admission hint, spatial interest and a regional door with a physical panel. The launcher selects these options together.

```sh
w=worlds/ville-paris
cargo test -p osage-paris-server --test door -- --nocapture > "$dir/door.log"
node "$w/visit/route/check-opening-notice.mjs" --region-record "$dir/door.log"
cargo build -p osage-paris-server --bin paris-server
strip --strip-debug -o "$dir/paris-server" target/debug/paris-server
export OSAGE_DOOR_CLOCK=frame OSAGE_DOOR_DEFER_REPEATS=1 OSAGE_DOOR_IDLE_MODE=confirmed
export OSAGE_DOOR_SINGLE_NEUTRAL=1 OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1
export RUST_LOG=info,osage_input_timing=trace,osage_mirror_queue=trace,osage_datagram_queue=trace
export OSAGE_DOOR_RESUME_AT=0 OSAGE_DOOR_TURN_MS=0 OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE=1
t="$dir/trial"
python3 "$w/check-courtyard-door.py" "$PWD" "$dir/paris-server" "$OSAGE_WALK_MANIFEST" "$t" --collision page --s5 webtransport --private-opening
python3 "$w/check-door-walk-bytes.py" "$t" "$t/walk-bytes.json"
python3 "$w/check-door-network-trace.py" "$OSAGE_WALK_MANIFEST" "$t" "$t/positions-and-latency.json"
node "$w/visit/route/check-opening-notice.mjs" --live "$t" "$OSAGE_WALK_MANIFEST" target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm --draws --browser --preview > "$dir/replay.json"
python3 "$w/check-door-notice-draws.py" --live "$t" "$dir/replay.json" > "$dir/score.json"
```

Two local Chromium 155 S5 visits reached closed revision four after a two-second interruption. The first omitted the three exports on the line beginning with `OSAGE_DOOR_RESUME_AT`. It lacks callback ordinals for draw replay. Check each notice against the first regional FIFO extension, session, actor, door, epoch, revision and timestamp. The delay spans admission to SDK listener. The pose lead is the interval from that listener to the first completed accepted pose callback covering the restart command.

| Local trial | Matched changes | First return prefix | Delay (ms) | Pose lead (ms) |
| --- | ---: | --- | ---: | ---: |
| private-page-MYYy90 | 9/9 | 5445–5468 | 136.5–139.4 | 209.7 |
| private-page-SQWLpu | 4/4 | 5439–5462 | 90.6–93.8 | 151.2 |

The two runs differ in configuration and cannot isolate a queue effect. Both already observed the authoritative opening before receiving the prefix. In the second run, 40 commands remained frozen at applied sequence 5438. The replay gate accepted the first return notice. With four preview steps and four admitted steps of lead, a hypothetical triggered draw survived replacement and reached its first optimistic display opportunity 77.5–77.9 ms after receipt. The replay moved from 25 misses and 25.67 cm p95 without evidence to eight misses and 9.34 cm p95 with it. The largest visible change remained 23.32 cm. Only the transport and ordinary walking path were live. Measure correction travel and presentation feedback with a real triggered draw before enabling the view.

## Live camera corrections

Use a fresh directory and the [private opening commands](#live-private-openings-in-spatial-paris) through the two Python reducers. Export `OSAGE_DOOR_PRIVATE_DRAW=1` before starting the trial. Run the following command on the resulting directory.

```sh
python3 "$w/check-door-notice-draws.py" --observed "$t"
```

The option selects `walk-opening=correct` on the walking page only. Keep the sender, its collision history and ordinary display intact. An independent capsule follows the open-panel path from the frozen foot. Require the authoritative opening before preview or notice use. The private prefix can trigger a synchronous camera draw without running a simulation tick. The local experiment compares admission time to the page epoch on the same host. It cannot establish the offset to a remote server.

Record the ordinary foot and the actual camera input together. Use linked Chromium presentations from the last certain display before restoration through key release. Report the ordinary foot on the same schedule as a comparison. The extra cost of rendering is present in both series. Measure draw completions separately. An inline draw without a linked animation receives no presentation credit. Its independent visibility remains unknown.

The initial control allowed five steps per draw, including the inline draw. The revised path limits each animation to four steps and charges the preceding inline travel to that same allowance. Debit the rounded-up horizontal displacement even on the first frame after queue release. These visits have different command histories and display schedules. Compare corrected and ordinary p95 within each visit. The paired distance includes both sides of the inline draw.

| Trial | Linked frames | Inline cost (ms) | Receipt to first linked frame (ms) | Paired distance (cm) | Largest linked jump (cm) | Ordinary p95 (cm) | Corrected p95 (cm) | Corrected misses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| private-page-jcPkKh | 32 | 17.6 | 140.7 | 21.00 | 21.00 | 51.32 | 25.68 | 37/61 |
| private-page-gh62OU | 86 | 28.7 | 162.0 | 9.33 | 9.36 | 27.99 | 14.01–18.66 | 25–26/188 |

Both S5 visits reached closed revision four after a two-second interruption. The SDK received all five and four private changes respectively. Neither inline draw had its own presentation link. In the revised visit, the linked ordinary jump reached 31.17 cm. The shared budget kept the linked corrected jump below 10 cm here. The corrected draw-end p95 was 9.28 cm, but presentation exceeded the target. The ordinary series missed 24–25 samples. Correction reduced the worst errors without reducing the total miss count.

There were already 12 and 10 certain misses before the first linked frame following receipt. The p95 allowances were three and nine. Test deferring the camera update to the next animation without the extra synchronous render. Measure receipt to first linked presentation and the subsequent error separately before changing the lead or travel cap.

## Correction on the next animation

Repeat the [live camera comparison](#live-camera-corrections) with `OSAGE_DOOR_PRIVATE_DRAW=frame`. Keep the same receipt checks and admission lead. Store the notice until the ordinary animation samples the frozen path. Require a single matching receipt stamp on that animation and a linked presentation. Measure travel from the previous animation to this one. The next animation has its own four steps.

Split receipt to first linked presentation into time until callback entry, time through render completion and time remaining until presentation. In the inline control, the first interval includes the unlinked synchronous draw. Estimate pre-cut error on a separate host-time 60 Hz grid from the latest possible return keydown until interruption. For recovery retain the original restoration-to-release grid. The last column uses only samples certainly at or after the first linked correction.

If an accepted advancing pose completes first, require the stale notice to have no camera mark. Time this fallback from pose completion and label it separately. The signed lead is pose completion minus private receipt. Negative values mean the pose won. The four-step limit applies to a single scheduled animation or to the combined inline and scheduled pair.

| Trial | Mode | Lead (ms) | Wait + work + presentation (ms) | Pre-cut p95 (cm) | Recovery p95 (cm) | Largest linked jump (cm) | Post-presentation p95 (cm) |
| --- | --- | ---: | --- | ---: | ---: | ---: | ---: |
| private-page-gh62OU | Inline | 81.9 | 36.6 + 11.6 + 113.8 | 9.34 | 14.01–18.66 | 9.36 | 14.01–18.67 |
| private-page-J7k67h | Pose fallback | −7.7 | 8.4 + 22.2 + 76.6 | 11.68–14.01 | 21.01–23.33 | 9.33 | 18.67–21.01 |
| private-page-V0L8L0 | Scheduled, disk warnings | 15.1 | 16.1 + 10.2 + 177.9 | 18.69–21.00 | 28.01 | 9.33 | 32.67 |
| private-page-eYOusw | Scheduled | 57.3 | 85.4 + 10.4 + 49.6 | 16.36–18.69 | 28.00 | 9.33 | 28.00 |

To compare visits, pass the trial directories after running the two network reducers on each. Use a short writable temporary directory for the browser profile. Five write warnings during V0L8L0 prompted the repeat eYOusw on the development volume. An interrupted visit without a trace and a launch with an overlong Chromium socket path are excluded.

```sh
python3 "$w/check-door-notice-draws.py" --compare-cameras \
  "$runs"/private-page-{gh62OU,J7k67h,V0L8L0,eYOusw}/trial
```

All four completed visits used the same region binary, manifest, network profile, sender query and motion scripts. The inline run predates the first-use marker. The three later runs shared the same camera scripts. Schedules, workloads and recovery windows differ. These timings cannot isolate the effect of removing the inline draw. In eYOusw the first scheduled presentation followed receipt by 145.4 ms. On those same linked frames the ordinary foot jumped 31.91 cm and had 38.07 cm p95. Correction reduced the jump and p95 but raised the number of misses from 25–26 to 34 out of 75.

For an optimistic lower bound, keep every linked foot before the first informed frame. From that anchor allow 10 cm per linked presentation in any direction, with hindsight and favourable clock ties. Count unavoidable errors above 10 cm. Then shorten each linked presentation delay to at most zero through six 60 Hz intervals, retaining the actual render completions and alignment uncertainty. This cannot recover an unlinked frame.

| Trial | Allowed misses | Minimum misses on recorded timing | Minimum at immediate presentation | Actual path p95 at immediate presentation (cm) |
| --- | ---: | ---: | ---: | ---: |
| gh62OU | 9 | 15 | 0 | 9.28–9.32 |
| J7k67h | 3 | 17 | 1 | 9.34–11.60 |
| V0L8L0 | 9 | 35 | 18 | 14.01–16.34 |
| eYOusw | 3 | 25 | 18 | 18.67 |

Both scheduled paths miss the target even with hypothetical immediate presentation and perfect direction after receipt. Next vary the first usable draw time separately from the interval between draws. Keep the 10 cm travel limit, the frozen prefix, the observed panel and the original clock bounds. Check whether an earlier start alone can meet the target before changing the sender.

## First usable draw and subsequent cadence

Run the [camera comparison](#correction-on-the-next-animation) again and inspect each visit's `deadlines`. The start sweep keeps the original 60 Hz recovery samples. For each linked animation through the first informed one, require the observed open panel, an accepted closed anchor with an empty admitted prefix and a clock offset that allows the first FIFO extension by callback entry. Restrict the lower clock bound to offsets consistent with that admission. Keep the earlier displayed feet, including any preview. Ignore an unlinked inline draw.

At each candidate, grant exactly the first verified prefix. Count no subsequent extension before its accepted pose callback completes. Use the farthest horizontal distance from the frozen foot along that regional prefix as a radius. Grow the previous reachable radius by 10 cm per presentation, clipped to that prefix until the frozen head is acknowledged. Then allow unconstrained direction and 10 cm per presentation. This is a lower bound on errors for the regional path model. It permits hindsight, arbitrary directions and favourable display ties. It cannot certify a client trajectory or prove that browser collisions match every regional foot.

Keep the first candidate's entry and presentation times fixed while replacing subsequent callbacks and presentations by evenly spaced pairs at 20, 30 or 60 Hz. For each schedule sweep the cap on completion-to-presentation delay in whole milliseconds from zero through the longest observed delay rounded up. At synthetic rates the first capped delay carries forward. A larger cap permits more delay. A passing count only means the bound does not rule out that cap. Synthetic cadences ignore workload and cannot predict achieved frame rates.

| Visit | Allowed misses | Earliest possible callback after admission (ms) | Minimum misses there, linked | Minimum at actual start, linked | Minimum at actual start, 60 Hz after first presentation |
| --- | ---: | ---: | ---: | ---: | ---: |
| gh62OU | 9 | 11.77–13.79 | 8 | 15 | 11 |
| J7k67h | 3 | 22.31–25.42 | 7 | 17 | 13 |
| V0L8L0 | 9 | 3.56–7.25 | 30 | 38 | 40 |
| eYOusw | 3 | −2.18–0.46 | 4 | 25 | 13 |

In eYOusw only the nonnegative part of the earliest interval can use the prefix. Allowing an offset that puts the callback before admission would incorrectly lower the minimum to three. The first certainly eligible callback was 41.42–44.06 ms after admission. The prefix constraint and the fixed origin of the radius can give different results from the earlier free-direction comparison centred on the last uninformed foot.

Use `delivery_indices` to look up the first possible and first certain start at hypothetical 40 and 50 ms deliveries. A null index means no qualifying callback through the original start. Both indices agree for each visit and delay below. The first three visits select the same callback at both delays.

| Visit | Delivery (ms) | Callback after admission (ms) | Minimum misses at recorded timing | Largest cap still possible, recorded cadence (ms) | Largest cap still possible, 60 Hz (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| gh62OU | 40 or 50 | 53.27–55.29 | 8 | 129 | 129 |
| J7k67h | 40 or 50 | 73.11–76.22 | 11 | 59 | 62 |
| V0L8L0 | 40 or 50 | 71.16–74.85 | 30 | 50 | 53 |
| eYOusw | 40 | 41.42–44.06 | 6 | 98 | 92 |
| eYOusw | 50 | 93.12–95.76 | 20 | 6 | 36 |

Earlier delivery alone leaves three visits outside the allowance at both delays. In eYOusw ten milliseconds can cost an entire callback. Test an additional update at receipt against the next scheduled animation, retaining measured render cost and the four-step shared allowance if the two updates are replaced by one presentation. The key unknown is whether that update can obtain an earlier linked presentation.

## Extra presentation at receipt

Run the [four-visit comparison](#correction-on-the-next-animation) and read `inline_cost_ms` and each visit's `deadlines.extra`. Use the fastest verified inline receipt-to-completion cost in the comparison. The only inline visit here measured 28.7 ms. For each of the 40 and 50 ms deliveries, evaluate both endpoints of the host offset interval. Also evaluate actual receipt, excluding a stale notice after an advancing pose. Flag callback order ambiguity separately.

Start after the preceding page frame exits. Serialize subsequent frame work, consuming recorded gaps first. Keep accepted pose times fixed even if the derived schedule would delay those callbacks. This favours the correction. Reject a schedule if the shifted rendering cannot finish before a linked presentation within clock uncertainty. Reuse the [frozen prefix](#first-usable-draw-and-subsequent-cadence). Limit the inline draw and next animation together to four steps of 1.4/60 m. Preserve that limit across drain release and allow 10 cm per subsequent free presentation.

Check Chromium display events strictly between the previous and next linked animations. Require completion by the display and test whether the next draw has already replaced the buffer. Also try creating a new display immediately after both the previous presentation and inline completion. In the most generous experiment, allow a separate submission to survive even after the next draw finishes. That submission still cannot overtake the previous linked animation.

All sixteen endpoint schedules fit the linked timestamps. None had an intervening recorded display. The next draw completed 19.2–79.7 ms before the previous presentation, so even creating a display in that interval cannot help a replaceable buffer. The table counts optimistic errors above 10 cm. Both endpoints gave the same counts. These are replay bounds for the measured cost and preserved presentation order.

| Visit | Delivery (ms) | Allowed | Replaced | Separate submission with a new display |
| --- | ---: | ---: | ---: | ---: |
| gh62OU | 40 or 50 | 9 | 8 | 6 |
| J7k67h | 40 or 50 | 3 | 11 | 9 |
| V0L8L0 | 40 or 50 | 9 | 30 | 26 |
| eYOusw | 40 | 3 | 6 | 4 |
| eYOusw | 50 | 3 | 20 | 19 |

At actual receipt the pose won in J7k67h. In eYOusw an additional event could fit before replacement, but both bounds gave 27 misses. In gh62OU and V0L8L0 the next completion still preceded the previous linked display. Only gh62OU can fit the 40 and 50 ms budgets under these bounds. Test reducing the backlog of ordinary frames before the opening. Retain the first informed callback, presentation order and travel checks when comparing the cost of waiting for a frame with the benefit of less queued work.

## Holding the closed camera

Run a fresh [scheduled correction trial](#correction-on-the-next-animation) with `OSAGE_DOOR_PRIVATE_DRAW=frame` and `OSAGE_DOOR_HOLD_CLOSED=1`. The latter selects `walk-hold=closed` for the walking page. Use a short writable temporary path for Chromium. Run the two network reducers and the observed camera scorer. Inspect `backlog` and compare against the original scheduled trial.

The page keeps sampling animation callbacks and checking movement deadlines. During a frozen closed-panel drain it omits repeated draws for up to 120 ms between callback checks. A change of predicted foot by at least 1 mm, view angle, acknowledged sequence, panel or controller forces a draw. Opening the panel restores ordinary cadence. The entire scene is held between draws, so leave this control disabled by default.

Count prior completed draws with a linked presentation still pending at the opening and again at the first usable admission evidence. The two counts bound ambiguity from the Chromium alignment. Exclude an unlinked inline render. Time each interval through the first linked animation that entered after the event. In all four earlier traces exactly three prior frames were pending at opening. The corresponding opening-to-presentation intervals ranged from 146.9 to 171.3 ms.

Use `OSAGE_DOOR_HOLD_CLOSED=preview` for the second variant. It renders the opening and only holds a completed preview while the original anchor remains current and the admitted prefix is empty. The next callback after a private receipt or advancing acknowledgement draws normally. The camera scorer checks the preceding preview and rejects a hold after evidence. Counts include every omitted callback, including those after the opening.

| Trial | Policy | Held callbacks, total / open | Pending at opening / evidence | Opening wait + work + presentation (ms) | Evidence wait + work + presentation (ms) | Pre-cut / recovery p95 (cm) |
| --- | --- | ---: | ---: | --- | --- | ---: |
| eYOusw | Scheduled | 0 / 0 | 3 / 3 | 18.0 + 45.2 + 108.1 | 85.4 + 10.4 + 49.6 | 16.36–18.69 / 28.00 |
| 11jsVO | Closed | 171 / 0 | 0 / 3 | 10.7 + 19.8 + 36.1 | 22.6 + 12.1 + 83.0 | 7.03 / 14.00 |
| WfNvqB | Preview | 83 / 8 | 0 / 1 | 11.4 + 17.0 + 33.0 | 7.6 + 6.3 + 31.7 | 9.34 / 14.01 |

Both new local S5 trials reached closed revision four after a two-second interruption. Both SDK listeners received all published private changes (10 and 5). Neither browser log reported write errors. To compare the served scripts, binary and network setup append the two trial directories to the earlier comparison.

```sh
python3 "$w/check-door-notice-draws.py" --compare-cameras \
  "$runs"/private-page-{gh62OU,J7k67h,V0L8L0,eYOusw,11jsVO,WfNvqB}/trial
```

The preview visit's first correction reached a linked presentation 45.6 ms after receipt. The largest linked jump was 9.33 cm. The ordinary foot on that schedule had 41.14 cm recovery p95. The corrected path still missed 12–13 of 60 samples against an allowance of three. Two certain misses preceded the first informed presentation. The optimistic 10 cm reach bound on the actual schedule gives a lower bound of two misses, compared with at least 17 against nine allowed in the closed-only visit. The visits differ in workload, receipt timing and recovery duration. They do not establish a causal improvement.

In WfNvqB the projected index held at 24 across presentations 234–334 ms after receipt. At 301 ms the region had already applied 26 commands. On the following presentations the drawn foot frequently trailed by four commands at the instant of presentation, before further motion while the image was held. Next replay the original admitted ranges and vary the projection clock after the first prefix. Distinguish limits from late admission updates and limits from starting each pose clock on its first draw. Preserve the four-step travel cap and score every held sample.

## Projecting from pose preparation

Run the [preview control](#holding-the-closed-camera) and both network reducers first. For the live preparation clock add `OSAGE_DOOR_POSE_CLOCK=prepared` before launching a fresh trial. It selects `walk-pose-clock=prepared` on the walking page. Keep all other experimental settings unchanged. For a scheduled notice following a completed four-step preview, run the following comparison on each trial.

```sh
python3 "$w/check-door-notice-draws.py" --camera-clocks "$t" "$OSAGE_WALK_MANIFEST" \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
```

The scorer keeps the linked displays and 60 Hz regional samples. Rebuild the open-panel path and run the independent capsule from the last preview through the first exact return to ordinary motion. Check the original target indices and feet within 0.1 mm. Use the recorded camera timestamp where available and callback entry for the older trace. Preserve the private notice clock and vary only the accepted pose target. Keep the four-step travel cap, including rejoining. Instant extensions use the regional queue tail at the earliest possible host time for each callback. They never increase the frozen head. These are replay controls with fixed work and presentation times.

On WfNvqB the region admitted steps 25 and 26 about 147 ms after receipt. The first accepted pose showing that extension completed at 248 ms. Yet the regional tail alone left the original score unchanged. Starting each clock at the server's state preparation time allowed existing admissions to be used earlier.

| WfNvqB replay | Misses above 10 cm out of 60 | Recovery p95 (cm) |
| --- | ---: | ---: |
| First draw or completed callback, four-step lead | 12–13 | 14.01 |
| First draw with instantaneous FIFO extensions | 12–13 | 14.01 |
| Preparation with no lead | 17 | 14.01 |
| Preparation with two steps | 3 | 9.35 |
| Preparation with three to five steps | 2 | 9.34 |
| Target the latest delivered tail directly | 3 | 9.34 |
| Target the instantaneous regional tail directly | 11 | 16.32 |

Keep the existing four-step lead in the live test. The browser uses the actual state timestamp only for the matching accepted pose on the same host. A missing, future or stale timestamp falls back to the first draw. This option does not change acknowledgements, send pacing or input history.

### Live preparation clock and subsequent admissions

The q1X6oQ trial used the preparation clock and preview hold. Both clients reached closed revision four after interruption. All five private changes matched the regional log. The browser reported no disk write errors. The first return receipt preceded the first advancing pose by 157.3 ms. One completed frame was pending at opening and zero at receipt. Presentation followed receipt by 56.1 ms. The approach already missed the target at 14.02 cm p95. Recovery reached 23.34 cm p95 with 15 misses in 77 samples and a largest jump of 9.33 cm. Ordinary positions on the same display schedule reached 49.23 cm p95. This visit has a different admission history from WfNvqB.

Read `extension_delays` from the clock comparison. Sweep an extra cumulative admission signal delayed by zero through 150 whole milliseconds from each regional queue extension. Reuse the same result within each interval where the first eligible callbacks remain unchanged. Keep actual pose delivery, notice timing and the existing four-step preparation lead. Never remove an admission already known to the page. These hypothetical signals are additional information, with no transport cost included.

| Trial | First-draw misses | Preparation misses | Preparation with immediate extensions | Passing signal delays (ms) |
| --- | ---: | ---: | ---: | --- |
| 11jsVO | 17–18 | 17–18 | 12–13 | None |
| WfNvqB | 12–13 | 2 | 2 | 0–150 |
| q1X6oQ | 16 | 15 | 3 | 0–17 |

On q1X6oQ the first 24 commands were already admitted. The following four offers at 2.0, 32.5, 97.8 and 134.0 ms after receipt all repeated commands 1–24. The first offer covering command 25 came at 204.4 ms. The queue extended to 28 and 39 at approximately 250 and 388 ms. The accepted callbacks carrying these tails arrived another 127 and 111 ms later. A hypothetical 40 ms extension signal still left eight misses against three allowed. At 18 ms the first lost opportunity is the draw about 405.6 ms after receipt.

Test sending the remaining frozen commands on the first eligible write following the verified private prefix. Keep the application cursor unchanged and preserve retry on loss. Verify that the regional queue accepts the suffix before relying on its admission. Measure both the offered bytes and the resulting camera trajectory. Earlier suffix delivery can also change the regional path, so a live trial is required.

### One repeated offer replaced after admission

Add `OSAGE_DOOR_OPENING_SUFFIX=1` to the private frame trial with pose preparation, closed preview and deferred repeats. On LuVvoe the notification covered 5456–5479 of 41 frozen commands. The first writable call offered 5480–5496 at +5.3 ms in 224 application bytes. The next call returned to 5456 at +50 ms. The region admitted all 17 remaining commands together at +80.3–84.1 ms. Only one native offer could have supplied 5496 by then. All 17 commands were subsequently applied. The audit joins sequence ranges and cannot identify individual copies when several are possible.

The post-cut courtyard window used 6,752 bytes in 32 writes with 450 repeated steps. The complete visit used 1,004,487 walking bytes. The notification preceded the ordinary pose by 79.2 ms. Linked camera error at p95 was 14.01 cm with a maximum jump of 9.33 cm. There were 23–26 misses in 181 samples against nine allowed. Of these, 20–23 were in the 48 samples for which the first corrected frame or a later frame was already visible. Pre-cut p95 was already 18.70–23.36 cm. The previous trial had a different frozen length and schedule, so this comparison cannot isolate an effect on error or bandwidth.

Replay the accepted tail, pose preparation and actual presentation times from the first corrected frame onward. Separate time waiting for the extended tail from time between drawing and presentation before changing the sender again.

### Pose lead and presentation delay

For LuVvoe use the exact predictor served during capture. Its SHA-256 is `5d47aa859863af0b5403e231764f4a56586ec18a076c98c2c2ccbd47c8de7d66`. The local replay copy predates the explicit rejection of queues with at most 24 pending commands. The recorded opening had 41. Keep the replay's asset hash checks enabled.

Read `projections` and `capped_projections` from the camera clock command above. Compare zero to ten whole steps of pose lead at 60 Hz. Keep the private notice lead, independent admission bounds, four-step travel cap, actual callback timestamps and collision path. The second grid shortens the time between draw completion and presentation to at most 0–150 ms in 5 ms increments. Recompute which regional samples definitely saw the correction at each cap. This changes their count, so apply the pass threshold to the entire recovery. It also keeps draw scheduling fixed, which a real renderer might not do.

| LuVvoe pose lead | Misses among 48 samples from correction | Misses among all 181 | Passing presentation caps (ms) |
| ---: | ---: | ---: | ---: |
| 4 | 20–23 | 23–26 | 0–75 |
| 5 | 16–20 | 19–23 | 0–80 |
| 6 | 11–13 | 14–16 | 0–105 |
| 7 | 8–9 | 11–12 | 0–125 |
| 8 | 6–7 | 9–10 | 10–130 |
| 10 | 6–7 | 9–10 | 35–130 |

Instantaneous admission updates left the miss counts unchanged across the sweep. The draw at +201 ms targeted command 23 of the initial 24. By the draw at +245 ms the accepted pose already carried all 41. At the recorded presentation times no lead met the nine-miss limit across the full clock uncertainty. Longer leads can overshoot when display is fast. Seven had the widest tested passing range including zero delay.

For a new local trial set `OSAGE_DOOR_POSE_CLOCK=prepared7` instead of `prepared` with the same private frame and suffix options. Check `poseLead` and `preparedUs` in the camera samples. Only advancing poses with a valid preparation time receive seven steps. The private opening and untimed fallback retain four. Replay the recorded lead as the control through physical return to the ordinary foot.

### First draw after both messages

In 3j4tRs both clients reached closed revision four. The browser received the private record 5.9 ms after observing the open panel, before the next animation. The seven-step control had no intermediate preview. The replay now reports `direct_opening` when the previous ordinary frame ended before the open observation and both updates arrived by the next frame. Start the collision sweep at that recorded foot. Require the same index and 0.1 mm position checks as for a completed preview. The older LuVvoe capture still takes the preview branch.

Of 35 commands, 24 arrived in the initial prefix. The remaining 11 cost 152 application bytes at +55.1 ms from notification and were admitted together at +117.3–120.3 ms. The post-cut window used 5,832 bytes. The first corrected draw waited 13.6 ms, took 38.1 ms of work and became visible another 66.8 ms later. The notice preceded the first advancing pose by 128.3 ms.

Approach p95 was 14.00 cm. Recovery p95 was 25.91–30.57 cm with a maximum jump of 9.39 cm. The uncertainty interval covers 10–11 misses before the first correction, already beyond the full allowance of three. All eleven preparation leads produced 37 misses in 74 samples, including 26 in 46 definitely after the correction. Instantaneous admission extensions did not change those counts. Even presenting immediately on draw completion left 12–13 misses with the recorded targets and at least eight under the optimistic 10 cm reach bound.

Keep the ordinary lead unchanged. Measure when the first open panel could have become visible relative to the first applied movement. Compare the panel publication, network receipt, callback and presentation against the latest feasible start for a bounded camera. Separate missing early information from a late render. Do not let the camera traverse a closed panel.

### First open frame relative to movement

Read `deadlines.panel` from `--observed`. Zero is the regional step consuming the first command after the frozen base. Negative values precede that step. The durable decision and the update of the replicated door component are separate regional marks. The latter is absent in older binaries. It precedes delivery to a particular connection. The browser read completes the final chunk of the matching reliable component message. It does not date arrival at the network interface.

Keep the last displayed foot preceding the first open draw. For every 60 Hz sample from movement onward compute the minimum number of four-step draws needed to get within 10 cm of the regional foot. Allow 0.1 mm travel tolerance per draw, perfect direction, all admissions and no obstacles. Subtract the time needed for those draws at the recorded presentation gaps from that sample time. Give away any missing gaps beyond the last recorded frame. Sort the resulting deadlines and discard the earliest ones up to the entire recovery miss allowance. The next deadline is a necessary upper bound on the first presentation for a camera respecting the cap throughout. The unlimited control gives away all subsequent gaps. Keep the measured first draw cost and subtract the shortest compatible presentation delay to bound the draw start. Passing a bound does not certify the actual path.

| Visit | Stream read (ms) | First open draw (ms) | Latest draw (ms) | Visible (ms) | Latest visible (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 3j4tRs | 73.5–76.5 | 93.5–96.5 | −36.5 | 198.2–201.7 | 68.2 |
| LuVvoe | −27.0 to −23.2 | −7.2 to −3.4 | 7.4 | 85.3–89.4 | 99.9 |
| q1X6oQ | 8.4–10.5 | 16.9–19.0 | 36.1 | 79.9–82.3 | 99.1 |
| AaTP3V | −35.0 to −33.2 | −25.4 to −23.6 | 7.0 | 39.1–41.2 | 71.4 |

On 3j4tRs the final stream read completed after the latest presentation at recorded cadence. Even with unlimited subsequent cadence the first presentation had to occur by +99.9 ms. Across these visits observation followed the read by 0.5–1.4 ms.

On AaTP3V the durable decision at −3904.4 ms preceded component publication by 1.05 ms. The cut ended at −2069.3 ms. Both clients reached closed revision four. The advancing pose beat the private receipt by 13.4 ms. No suffix was offered. The clock replay starts at the first animation following that pose and excludes the stale receipt. Approach p95 was 16.37 cm and recovery p95 was 14.01 cm with 19–20 misses out of 187. Seven steps of simulated pose lead still left 12 misses against nine allowed. At four steps, limiting completion-to-display time to 90 ms passed in replay. This trace was collected during local build activity.

Test the existing motion quality option on the walking page. Record actual drawing buffer sizes, preview and motion transitions, work time and presentation lag. Check both recovery and approach against an unchanged control. Keep the cadence, collision rules and transport settings fixed.

### Motion quality on the walking page

Use the [opening suffix trial](#one-repeated-offer-replaced-after-admission) with `OSAGE_DOOR_POSE_CLOCK=prepared`. Run two visits sequentially with `OSAGE_DOOR_MOTION_QUALITY=default` then `OSAGE_DOOR_MOTION_QUALITY=motion`. Keep the same server and page. The second probe clicks the existing motion quality checkbox when arming the walking page before the outbound crossing. Both probes read the WebGL2 drawing buffer width and height after each recorded draw. The option reduces each dimension to 65% during movement. The previous resolution returns after 500 ms without a qualifying camera change. The operator page remains unchanged.

After both network reducers, pass the two trial directories to the comparison.

```sh
python3 "$w/check-door-notice-draws.py" --compare-motion "$full" "$motion"
```

Check the server, movement and view scripts, probe entry point, network profile, manifest and initial buffer dimensions. Reject a changed checkbox, unexpected buffer dimensions or a motion trial with no reduced draw in either measured window. The full trace lists resolution transitions relative to observing revision three. Count draws by callback start using the midpoint of the host clock interval. Work spans callback entry to render completion. Presentation lag runs from completion until the corresponding Chromium presentation. The preview window starts with the observed opening and ends before the first informed draw. The correction window includes that draw and continues to key release.

Retain the original 60 Hz error grid, including held images. On approach, classify each error over 10 cm by the sign of the displayed displacement from the regional foot along the return heading. Count certain and possible misses separately across clock ties. For the delay sweep keep the same rendered positions and cap only the interval from render completion to display. Include draws through the first completion certainly beyond cut installation, since shortening presentation lag can bring one of those draws into the measured interval.

### Reversing the motion comparison

Pass four trial directories in acquisition order to `--compare-motion` to require two non-overlapping pairs in opposite order on the same setup. Both clients reached revision four on all visits. These are local Chromium software rendering measurements. The full buffer was 427 × 252 and the reduced buffer was 277 × 163. Both reduced visits returned to full resolution after the crossing.

| Visit | Motion option | Reduced approach draws | Approach p95 (cm) | Reduced recovery draws | Recovery p95 (cm) | Misses / samples |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| vaYQji | Off | 0/28 | 11.66 | 0/33 | 7.02 | 0/74 |
| lWv1Rc | On | 28/33 | 7.00 | 34/48 | 2.35–4.65 | 0/177 |
| tNkyUH | On | 29/35 | 4.68 | 40/41 | 13.96 | 11–12/75 |
| lpk116 | Off | 0/20 | 14.01–16.34 | 0/25 | 9.34 | 3/76 |

All approach misses were behind the regional walker. Median approach presentation lag was 103.6, 69.3, 68.9 and 145.0 ms respectively. The two motion trials still had long presentation tails of 143.5 and 147.7 ms at p95. Capping the recorded presentation lag at 50 ms in replay gave zero approach misses in every trial. Immediate presentation would have put lWv1Rc ahead on 11–12 samples.

Time from restoration to the first applied restart command varied from 210 to 1,988 ms. Compare the first 800 ms from that command on a separate 48-sample grid. The original full recovery remains the acceptance window. Report null if the earliest possible key release precludes the full interval. Display intervals use consecutive linked draws in the same window.

| Visit | Frozen commands | Draws | Median work (ms) | Median presentation lag (ms) | Display interval p95 (ms) | Error p95 (cm) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| vaYQji | 44 | 24 | 11.7 | 72.2 | 52.5 | 7.02 |
| lWv1Rc | 39 | 27 | 16.8 | 36.1 | 41.2 | 4.67 |
| tNkyUH | 40 | 29 | 13.9 | 30.1 | 34.8 | 9.33 |
| lpk116 | 40 | 17 | 21.7 | 60.3 | 69.1 | 11.67 |

Both pairs showed shorter median presentation lag at reduced resolution. Callback work went in opposite directions. The different command histories, small viewport and four visits limit attribution. None of these 800 ms windows met a 33.3 ms display interval p95.

### Restart reserve on displayed frames

Use the same manifest, Wasm and recorded trial. Keep every display through the camera's exact return to the ordinary foot. Distinguish samples definitely before or after its presentation and samples ambiguous across the clock bounds.

```sh
python3 "$w/check-door-notice-draws.py" --restart-displays "$t" "$OSAGE_WALK_MANIFEST" \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
```

On tNkyUH the return became visible at +770.8 to +773.2 ms from the first restart step. One of 59 preceding samples was behind. Of 16 following samples, 10–11 were ahead. Replay the first fresh commands after the empty window with the existing restart view. Rebuild movement at the recorded input and pose ordinals, verify raw positions within 0.1 mm and sample the reserve at each subsequent draw start against the recorded ordinary foot. Hold the resulting positions until the original linked displays. This is a fixed-schedule replay through key release. It does not measure new rendering cost or the eventual stop.

| Visit | Original misses | Reserve 1 | Reserve 2 | Reserve 3 | Reserve 4 | Allowed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| vaYQji | 0 | 0 | 0 | 0 | 0 | 3 |
| lWv1Rc | 0 | 0 | 0 | 0 | 0 | 8 |
| tNkyUH | 11–12 | 10–11 | 3 | 1 | 1 | 3 |
| lpk116 | 3 | 3 | 4 | 4 | 4 | 3 |

Two steps gave 9.34 cm p95 on tNkyUH and 11.68 cm on lpk116. Keep the default unchanged. Test a two-step reserve only with the motion option on a straight, fully drained restart. Measure its first step, camera return, release and final catch-up in a live visit. Preserve the ordinary predictor and cancel on a changed grant, panel or direction.

### Live two-step restart reserve

Add `OSAGE_DOOR_RESTART_RESERVE=2` to the motion visit above. The walking page uses `walk-restart=2` with scheduled opening draws. Arm only at the accepted release of the complete frozen head on the same panel and controller with the motion control checked. Collect fresh numbered steps while the opening view returns. Start applying the reserve on the draw following the exact return. Keep the ordinary foot and predictor history. A changed grant, predictor, panel, heading, non-forward movement or another drain invalidates the reserve. A neutral stop lets the last withheld displacement finish.

Run `--restart-displays` as above. The live replay verifies the served restart module, matches the stored first command time to the command interval and checks the draw times, movement counts and stop flags. Reconstruct the ordinary predictor with the recorded input and pose ordinals through catch-up. Apply each reserve to the unmodified ordinary display. Require agreement within 0.1 mm at two steps and the same number of misses as in the actual capture. The unpaced control only replaces reserved draws and preserves the opening correction. The linked stop measurement extends beyond the key-held score.

On rVSmDM the frozen window held 36 commands. Both clients reached closed revision four. The camera rejoined 742.5–746.0 ms after the first applied restart step. The first fresh step completed 32.9 ms after the empty acknowledgement. Four steps had accumulated by the first fresh draw 15.2 ms later. The displayed foot advanced 2.52 cm from the joined foot, 7.00 cm behind the ordinary display. Presentation followed the first fresh step by 91.4 ms. The largest withheld displacement across 12 draws was 9.33 cm. A two-step pacing reserve can withhold up to four stored steps during a batch.

| Event | Time after key release (ms) |
| --- | ---: |
| Neutral input 5509 numbered | 17.0 |
| First draw back at ordinary display | 61.3 |
| Regional application of neutral input | 118.7–121.8 |
| That draw presented | 130.5 ± 0.2 |
| Acknowledgement received | 199.5 |

The neutral prediction was 0.083 mm from the applied horizontal foot. Recovery p95 was 9.33 cm with one miss among 66 samples. All 15 samples definitely after rejoining passed. On the identical schedule without the reserve the camera would also have passed, at 7.01–7.95 cm p95. This visit verifies the implementation and provides no evidence of an improvement from the reserve on this schedule.

### Approach reserve on linked draws

Use the same inputs with `--approach-displays`. Rebuild the closed approach from the last empty acknowledgement before the return key press. Preserve the controller, panel revision, input numbering, draw ordinals, ordinary display offsets and presentation times. Sample the reserve on actual draw starts from the press through cut installation. All five traces had an empty accepted window immediately before the press.

| Visit | Motion | Original approach p95 (cm) | Two-step replay p95 (cm) | Misses with two steps |
| --- | --- | ---: | ---: | ---: |
| vaYQji | Off | 11.66 | 14.02 | 20–21 |
| lWv1Rc | On | 7.00 | 9.34 | 2 |
| tNkyUH | On | 4.68 | 7.01–9.33 | 1 |
| lpk116 | Off | 14.01–16.34 | 16.34–19.53 | 30–31 |
| rVSmDM | On | 11.65 | 9.33–9.38 | 1–2 |

All seven to nine original approach misses in rVSmDM were ahead of the region. The same reserve increases error in the other four traces. Test the closed approach only with motion quality enabled and a verified stable stop. Check that the view catches up against the closed door before the opening correction takes over. Preserve the unmodified full-resolution path.

### Live closed approach reserve

Add `OSAGE_DOOR_APPROACH_RESERVE=2` to the [motion restart visit](#live-two-step-restart-reserve). Only the walking page requests `walk-approach=2`. Start on a forward walk near the closed threshold with motion quality enabled, stable grounded idle and an empty pending window. Keep the same grant and panel. Pace the displayed foot alone. A straight walk can reach the closed leaf while the key remains held. After four successive horizontal displacements below 0.1 mm, return to the ordinary display if the remaining gap is below 0.1 mm. An opening invalidates the approach view before projecting the open path.

Run both `--approach-displays` and `--restart-displays` on the same captured visit. The former checks actual input and draw timestamps, the served reserve module, step counts, movement direction, controller identity, closed revision and four stationary sweeps. Require a linked catch-up display before cut installation under both clock bounds. The two-step reconstruction must agree with the live foot within 0.1 mm. The unpaced comparison replaces only the marked approach positions on the same presentation schedule. It cannot predict how a new schedule would change input batching.

#### First live approach result

Both clients in RFNv4J confirmed closed revision four. The return began from the empty window at 5370. The first step completed 1.5 ms after keydown. The first marked foot coincided with the ordinary display. The maximum gap over 13 marked draws was 4.67 cm. After 38 commands the displayed foot rejoined while the forward key remained held, 580.2–582.7 ms before cut installation and 4,703.3 ms before the page observed opening. Independent replay reproduced both the approach and the subsequent restart.

| Window | Samples | Misses above 10 cm | Error p95 (cm) |
| --- | ---: | ---: | ---: |
| Approach, live | 79 | 13–16 | 14.00–14.01 |
| Same approach, ordinary foot at the same presentations | 79 | 5–7 | 11.67–11.68 |
| Recovery, live | 183 | 1 | 4.68 |
| First 800 ms from applied movement | 48 | 0 | 9.33 |

Every approach miss was behind the region. All four positive reserves missed the approach target on this presentation schedule. The full recovery includes the stationary wait for movement. In the shorter window the display interval p95 was 37.34 ms. The post-drain view finished 78.2 ms after key release. The neutral acknowledgement arrived at +153.5 ms.

At keydown three completed linked draws still awaited display. The first moving presentation followed keydown by 175.7 ms. The table uses callback timestamps and the matching Chromium reporter. Its intervals add to the first display delay. A pending count alone does not establish a causal delay.

| Stage | ms |
| --- | ---: |
| Keydown to callback | 4.2 |
| Callback through render completion | 50.5 |
| Completion to page mark, including frame-exit work | 21.0 |
| Mark to submit | 4.4 |
| Receipt | 4.8 |
| Waiting to draw | 33.2 |
| Drawing | 1.7 |
| Swap through presentation | 55.8 |

A simulated 66.7 ms cap on completion-to-display time removed all approach misses on this trace. The same cap left 7–9 ahead misses on rVSmDM without an approach reserve. Keep the option experimental. Next test spacing unchanged closed-panel draws while at stable grounded idle before keydown. Preserve callbacks and input deadlines and wake on movement, view rotation, panel or controller changes. Check prior pending frames, first visible step, both error windows and any delay to other scene updates.

### Spacing idle draws before the closed approach

Add `OSAGE_DOOR_IDLE_DRAW=100` to the [live closed approach](#live-closed-approach-reserve). Only the walking page uses `walk-idle-draw=100`. The control remains off by default. Keep every animation callback and the entry and exit input deadline checks. Hold the scene only near the closed threshold with motion quality enabled and no held key. Require stable grounded idle, no pending commands, no active camera reserve and less than 1 mm residual correction. Refresh on a different controller, grant, panel, applied cursor, view angle or position change of at least 1 mm. Measure 100 ms from the last rendered callback. The first eligible callback at or beyond this interval draws again. Input, orientation and panel changes can wake it earlier.

Use `--observed` and both linked reserve replays. In `idle_approach`, count eligible refreshes and skipped callbacks from observing the closed panel through the return key press. Verify the input ordinal, empty window, actor and position, and reject a skipped callback while the return key is held. Link each affected pair of renders to its actual Chromium presentations. The interval between these presentations measures the time the earlier image remained on screen. It includes all scene content. Neither the callback threshold nor a stable local actor guarantees a 100 ms maximum presentation interval. Check `live_approach` for the number of earlier completed draws awaiting display at keydown and the first visible motion delay.

#### Opposite orders with the motion setting

Run the private visit with motion quality, both reserves and scheduled opening draws. Toggle only the idle draw setting in the second pair. Reduce each visit through the walking byte and position checks first. Pass either the two matched trials or all four trial directories in acquisition order.

```sh
python3 "$w/check-door-notice-draws.py" --compare-idle "$OSAGE_WALK_MANIFEST" \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm \
  "$original" "$spaced" "$spaced_repeat" "$control_repeat"
```

The comparison requires the same motion buffer dimensions, network profile, server binary, route manifest, movement and reserve scripts. Check the first and last command of both live reserves against replay. Require non-overlapping visits and opposite settings based on actual skipped callbacks. Require the same client and opening view in the final pair. Preserve the earlier page digests separately because the historical first control predates the idle capture. No historical control is needed for the two-visit form.

Count completed draws still awaiting presentation at the return key press and report the interval between consecutive linked displays for draws completed in the preceding 500 ms. This latter measure includes frames presented after the key. It is separate from the intervals that contain idle skips. The first moving presentation delay starts at the trusted press. Both motion reserves stay enabled. Measure the original approach and recovery grid and also the first 800 ms from the first applied restart command.

#### Idle draw results

All four S5 WebTransport visits confirmed door 1035 through closed revision 4 with two clients. Rows follow acquisition order. Error columns give p95 in cm. The final column measures p95 presentation spacing in the first 800 ms of restart.

| Visit | Idle setting | Pending at press | First visible step (ms) | Approach | Recovery | First 800 ms | Interval (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RFNv4J | off | 3 | 175.7 | 14.00–14.01 | 4.68 | 9.33 | 37.3 |
| dhkctX | 100 ms | 0 | 53.7 | 4.65–4.66 | 5.71 | 5.71 | 52.9 |
| u7uw0z | 100 ms | 1 | 58.4 | 4.67 | 4.79–7.19 | 7.00 | 43.6 |
| 6AAZhu | off | 2–3 | 78.4 | 4.69 | 9.33 | 9.35 | 39.3 |

The final pair used identical scripts. Spacing coincided with a 20 ms earlier first visible step. Both approaches had zero misses. The historical control had 13–16 misses in 79 samples and used earlier page scripts. These four software-rendered visits give limited evidence for a latency benefit.

The two spaced visits skipped 32 and 40 callbacks across 16 and 21 intervals. The affected images stayed visible for a median 64.9 and 57.4 ms and a maximum 92.0 and 90.7 ms respectively. The longest gaps between rendering callbacks were 179.9 and 171.3 ms. Measure the effect on a moving remote participant before enabling this by default. All four restart intervals exceeded the 33.3 ms p95 target.

#### Shorter idle refresh and district motion

Use the same S5 setup with `OSAGE_DOOR_IDLE_DRAW=50`, `off` and `100` in sequence. Pass the three trial folders in acquisition order to `--compare-idle`. Each capture records the page setting even when disabled. Require the active interval on every idle sample, a verified skip for each enabled visit and identical page scripts across the sweep.

While revision 2 is closed and before the return press, count a district actor once per render after its first skinned mesh is submitted. The recorded root must match the latest timed translation. This excludes unloaded models and preserves the original receipt time across untimed refreshes. It cannot detect occlusion. Separate players and simulated passers. Compare consecutive draws of the same actor with at least 1 mm of horizontal displacement and an advancing tick. Report the time from the new local pose receipt to presentation of that draw, the distance and the interval between displays. Missing actors break the sequence. A group with no changes supplies no latency evidence. The timing excludes network transit and includes the time spent waiting for the page to render.

In the matched restart window, list every pair of consecutive draws with presentations more than 33.3 ms apart. For each pair, the gap equals the time from the first draw's completion to the next callback plus that callback's work through completion plus the signed change in completion-to-display latency. When both pipelines are linked, split the last term into changes from completion to the page mark, submission, receipt, wait for drawing, drawing and swap through presentation. The page observer separately intersects the callback wait with long tasks and the pre-render portion of long animation frames. These intervals can overlap. A long animation frame can include waiting time.

#### Three idle settings on the same page

Both clients confirmed door 1035 through closed revision 4 on all three WebTransport visits. The comparison verified both camera reserves. Error columns show p95 in cm. The last two columns cover the first 800 ms of restart, counting intervals above 33.3 ms and reporting the p95 interval.

| Visit | Refresh | Pending at press | First step (ms) | Approach | Recovery | Slow intervals | Interval (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| opMJXa | 50 ms | 1 | 77.6 | 6.99 | 12.01 | 7/21 | 59.8 |
| K2aYhg | off | 3 | 82.3 | 7.05–8.22 | 9.33 | 4/31 | 64.5 |
| wgx7cg | 100 ms | 0 | 55.1 | 6.99 | 23.33 | 6/17 | 109.6 |

The 50 ms setting skipped 25 callbacks across 16 intervals, with a maximum affected presentation interval of 70.2 ms. The 100 ms setting skipped 38 callbacks across 19 intervals with a maximum of 78.7 ms. Only the control met both walking error targets. Recovery missed 6/64, 0/72 and 32–33/64 samples respectively. The 100 ms run already missed ten samples before the first corrected image. One visit per setting cannot isolate a causal effect of earlier idle spacing on recovery. Keep the default off.

Only one simulated passer supplied changed positions per visit. There were 2, 5 and 5 changes respectively. Median local receipt to display took 195.8, 190.7 and 233.1 ms, including median completion-to-display delays of 148.3, 159.9 and 121.8 ms. No remote player mesh was submitted in the three stops. Repeat with a moving second player in view before drawing conclusions about player motion.

| Visit | Longest restart interval (ms) | Wait for callback | Page work | Change after completion | Wait overlapping a long task | Wait before render in a long animation frame |
| --- | --- | --- | --- | --- | --- | --- |
| opMJXa | 86.6 | 65.5 | 21.5 | −0.4 | 0 | 64.2 |
| K2aYhg | 77.3 | 56.2 | 20.5 | +0.6 | 0 | 0 |
| wgx7cg | 109.6 | 106.2 | 17.1 | −13.7 | 0 | 104.5 |

The largest gaps all include a long wait for callback entry. The page observer alone cannot explain this wait. Link Chromium frame requests and callback dispatch to the page marks next. Keep the signed changes after completion because they also account for 28.7 ms of a shorter 44.3 ms interval on opMJXa.

#### Callback dispatch and closed sweep reuse

For each restart interval over 33.3 ms, find the page thread from the walking marks. Find the unique Chromium `FireAnimationFrame` span enclosing each mark. Measure the union of main-thread `RunTask` spans clipped to the interval between callbacks. Sum available thread CPU durations for complete, non-overlapping tasks only. Independently count the pending steps replayed by accepted pose callbacks between the previous draw completion and the next callback entry. These spans can nest in tasks. New frame traces retain numeric animation request, cancellation and dispatch IDs. Require the next callback's request inside the preceding callback, with no intervening cancellation, dispatch or reuse of that ID. When draws are separated by a preview or idle hold, follow the callback IDs backwards through each intermediate request. Require a recorded hold at the matching index and timestamp for each intermediate callback. Report the full chain and the final request delay separately. A missing match leaves request delay unknown.

The earlier three-setting traces contain callback spans without request IDs. At each visit's longest wait for callback entry the page was processing a series of acknowledgements. The longest wait can precede a shorter display interval when downstream delay decreases.

| Visit | Display interval (ms) | Wait for entry (ms) | Between callbacks (ms) | Task coverage (ms) | Replayed steps | Reconciliation (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| opMJXa | 86.6 | 65.5 | 65.1 | 64.6 | 125 | 52.9 |
| K2aYhg | 64.5 | 81.0 | 80.6 | 80.2 | 144 | 64.6 |
| wgx7cg | 109.6 | 106.2 | 105.8 | 105.3 | 192 | 86.1 |

In wgx7cg all 192 steps in the six batches had exactly equal starting and ending feet under their recorded closed panel. Their authoritative starting positions changed between acknowledgements. A separate capture ooFAPY completed the door sequence but had no marked restart reserve and failed the live restart check. Exclude it from paired scores.

Set `OSAGE_DOOR_REUSE_CLOSED=1` for the walking page and keep idle spacing off. Use the same setup with the option disabled for the control. After the byte and position checks run the following in acquisition order.

```sh
python3 "$w/check-door-notice-draws.py" --compare-reuse "$OSAGE_WALK_MANIFEST" \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm "$first" "$second"
```

The first sweep must hit the closed panel, reset the body and leave the grounded foot exactly unchanged. Only the same displacement on the same recorded panel with the same reset feet and fall speed can reuse that contact during this synchronous reconciliation. Keep each numbered input and record its foot. The `--closed-replays` check reconstructs the suffix from the original commands, runs the normal and experimental walkers and checks every captured reuse, both sets of contact results and the resulting camera correction. Count elapsed reconciliation time for eligible batches separately from presentation timing.

#### First closed sweep pair

The two S5 visits used the same page scripts, with reuse first and idle spacing disabled throughout. Both clients confirmed closure at revision 4. Both camera reserve replays passed. The ordinary and experimental collision replays matched each recorded foot in the checked batches and agreed exactly on contact results and correction offsets. Changing the panel identity, opening it, changing heading, resetting the walker, inserting a grounded neutral or starting a new batch all prevented reuse.

| Visit | Reused / steps in six eligible restart batches | Reconciliation (ms) | First visible step (ms) | Approach p95 (cm) | Recovery p95 (cm) | First 800 ms p95 (cm) | Interval p95 (ms) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| senaxz | 186 / 192 | 7.9 | 240.8 | 25.67 | 9.33 | 11.66 | 46.2 |
| UykU5t | 0 / 198 | 82.0 | 81.9 | 4.68 | 14.00 | 14.00 | 56.5 |

The control waited 81.6 ms between a single animation request and dispatch while five reconciliations took 69.0 ms. With reuse the longest single request delay across the slow intervals was 39.5 ms. The longest presentation interval in that visit was still 87.3 ms. It included four recorded preview holds, with five successive request delays of 4.4, 5.7, 12.5, 16.7 and 16.1 ms. No pending steps were replayed in that gap.

In senaxz three prior draws awaited display when the key was pressed. The first moving image spent 82.6 ms waiting for drawing and 79.6 ms from swap through presentation. UykU5t had two pending draws. This single pair supports a reduction in repeated collision work. Neither visit met both walking error targets or the 33.3 ms interval target. Keep reuse experimental and repeat in reverse order with unchanged idle controls. Check the preview holds against the first regional restart time and measure first-step backlog independently.

#### Preview holds relative to regional restart

Repeat the [closed sweep pair](#callback-dispatch-and-closed-sweep-reuse) in reverse order. Keep idle spacing off and pass the four folders to the same command in acquisition order. Compare server, scripts, profile, probe and viewport across all four visits. Require the previous visit to end before the next one starts.

```sh
python3 "$w/check-door-notice-draws.py" --compare-reuse "$OSAGE_WALK_MANIFEST" \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm \
  "$reuse" "$control" "$control_repeat" "$reuse_repeat"
```

In `preview_restart`, zero is the first regional step applied after the empty queue. Bound the number of skipped open-panel callbacks after that step using the host-to-page clock interval. Group these callbacks by the previous render and resolve its actual presentation and replacement in Chromium. A callback can be skipped while an earlier image is still awaiting display. Count samples and errors above 10 cm during each preview's visible interval on the first 800 ms restart grid. Include uncertain ties only in upper counts.

Use the actual regional steps to find the first position more than 10 cm from the preview foot. The remaining time from receipt of usable admission evidence to that step is the presentation budget. A negative budget means the evidence came too late. Positive replacement lateness means the next image appeared after that step. This measures a deadline for leaving the preview. The replacement can itself be inaccurate. The page never reads future regional positions.

In the matched restart window, `display_interval_ms` groups draws by callback entry as in the earlier experiments. This can exclude a long interval if the image was drawn before movement started. Use `visible_intervals_ms` to include every complete presentation gap with positive overlap with the first 800 ms of movement. Keep the same clock offset at both boundaries. Enumerate the bounds, all offsets that put an image exactly on a boundary and one offset in each intervening interval. Report the first and last image indices and the statistics for each distinct set. This measures the cadence of the images seen during restart, including the full duration of either boundary image.

#### Reversed closed sweep results

Both additional S5 WebTransport visits confirmed closure at revision 4 with two clients. All four passed the replay and asset checks, including the callback request chains for every slow presentation interval touching restart. Each visit had six eligible reconciliation batches. The two error columns are p95 in cm. Both interval columns are p95 in ms over the first 800 ms of restart, grouped by callback entry or by actual display overlap.

| Visit | Reused / steps | Reconciliation (ms) | Pending at press | First step (ms) | Approach | Recovery | Callback grouping | Visible intervals |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| senaxz | 186 / 192 | 7.9 | 3 | 240.8 | 25.67 | 9.33 | 46.2 | 65.9 |
| UykU5t | 0 / 198 | 82.0 | 2 | 81.9 | 4.68 | 14.00 | 56.5 | 88.9 |
| H69nS7 | 0 / 210 | 89.3 | 2 | 82.0 | 4.67 | 4.67 | 57.9 | 68.7 |
| wwPSfw | 192 / 198 | 7.0 | 3 | 75.8 | 4.65–6.98 | 4.77–4.87 | 30.8 | 73.9 |

The measured reconciliation time fell in both orders. The two optimized runs both had three pending frames at the press yet their first visible steps differed by 165 ms. Reuse alone cannot establish consistent approach latency. Keep the experiment off by default.

| Visit | Preview callbacks after restart / total | Visible preview (ms) | Remaining budget (ms) | Receipt to display (ms) | Replacement lateness (ms) | Preview misses |
| --- | --- | --- | --- | --- | --- | --- |
| senaxz | 4 / 4 | 87.3 | 39.3–41.2 | 68.9 | 27.6–29.8 | 2 |
| UykU5t | 3 / 3 | 56.5 | 2.6–5.5 | 40.3 | 34.6–37.9 | 2–3 |
| H69nS7 | 4 / 4 | 88.4 | 42.6–43.9 | 51.5 | 7.4–9.1 | 0 |
| wwPSfw | 5 / 7 | 134.0 | 52.4–54.3 | 52.6 | −1.9 to 0.4 | 0 |

H69nS7 crossed the tolerance between scoring samples. In wwPSfw the visible preview began 0.2–2.4 ms after restart although the page had started drawing it earlier. Grouping by callback entry missed both the 73.9 ms preceding interval and the 134.0 ms preview. Those were the only two slow intervals among 31 visible intervals. They contained three and seven held callbacks respectively. No visit met the 33.3 ms visible p95 target. Next compare a shorter refresh interval for the frozen view while keeping the four-step preview limit. Check presentation delay after evidence and moving remote figures before selecting a setting.

#### Frozen refresh intervals

Keep `OSAGE_DOOR_REUSE_CLOSED=1`, both reserves, motion quality, scheduled openings, `OSAGE_DOOR_HOLD_CLOSED=preview` and idle spacing off. Set `OSAGE_DOOR_FROZEN_MS` to 33 or 60 for the short visit and explicitly to 120 for the control. This parameter limits how long the page can skip a callback after a rendered callback while waiting for the door or admission evidence. It does not impose a display deadline. Opening the door or receiving usable evidence still wakes the next callback. Redrawing the unchanged preview cannot spend another four steps.

After the byte and position checks, compare the two trial directories in acquisition order. A reversed repeat accepts four directories. Require the same reuse setting and scripts, an explicit interval on the page, the matching interval in every held callback and a verified closed hold. Verify each projected preview before the first usable evidence against the four-step bound. Keep presentation gaps crossing both boundaries of the 800 ms window.

```sh
python3 "$w/check-door-notice-draws.py" --compare-frozen "$OSAGE_WALK_MANIFEST" \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm "$first" "$second"
```

#### Frozen refresh with the operator at spawn

Both clients completed revision 4 and both checked visits stayed below 10 cm p95 in each walking window. Both used the same scripts, closed sweep reuse and no idle spacing. The table gives visible cadence over the first 800 ms of restart and elapsed time from usable evidence to the next presentation.

| Visit | Refresh (ms) | Preview draws | Visible p95 (ms) | Maximum (ms) | Over 33.3 ms | Evidence to display (ms) | Approach p95 (cm) | Recovery p95 (cm) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| zACMTC | 33 | 4 | 42.8 | 51.0 | 5/29 | 45.7 | 4.68 | 9.34 |
| VdZXqH | 120 | 2 | 51.2 | 72.2 | 4/27 | 39.2 | 3.20–4.67 | 7.02 |

The shorter interval coincided with a lower maximum and one extra slow interval. One earlier draw was pending when evidence arrived in zACMTC. No draw was pending at that point in VdZXqH. The two visits had different evidence timing, about 112 and 40 ms after regional restart respectively. Do not select a default from these two visits.

#### Moving operator on the street

Add `--moving-operator` to the private S5 page WebTransport command. The operator and walker run in separate software-rendered Chromium processes inside the same isolated network. Both approach the door through normal keyboard controls. After closing revision 2 the operator steps toward the closed door for 550 ms, then backs away from the street side when the walker's connection returns. The operator releases the key when the walker crosses. Validate both trusted key pairs, the distinct operator session and the regional movement. This changes rendering load as well as actor position. Keep these trials separate from the operator-at-spawn controls.

After reducing bytes and positions, run the following for an independent operator measurement. The usual `--observed` and `--compare-frozen` checks still require a complete local camera restart.

```sh
python3 "$w/check-door-notice-draws.py" --operator "$trial"
```

Check each submitted operator foot against the regional path of the same actor. Report the closed stop, the first 800 ms of restart and the retreat through 500 ms after release separately. Include draws by page callback entry, allowing both clock extremes for the restart boundaries. At each linked presentation, compare the submitted position with every possible corresponding regional position within clock uncertainty. Repeated feet count toward this error. For receipt-to-display latency require a change of at least 1 mm between consecutive submitted draws with a newer transform tick. These are measurements of submitted models. Occlusion can still hide a model. The remote error has a different sampling rule from the 60 Hz local camera score.

#### Moving operator results and the closing transition

Both clients confirmed revision 4 in rLDoT6 and OtLU3w. The separate operator check verified the gestures and the submitted translations. The local `--observed` check failed with `incomplete live restart` in both visits. Neither contained a joined camera draw or a restart reserve mark. Exclude both from the paired local acceptance results. The table describes operator submissions in the first 800 ms and visible frame spacing across that window.

| Visit | Refresh (ms) | Submitted player draws | Changed positions | Median receipt to display (ms) | Median display error (cm) | Visible interval p95 (ms) |
| --- | --- | --- | --- | --- | --- | --- |
| rLDoT6 | 33 | 6 | 4 | 296.9 | 67.7 | 203.8 |
| OtLU3w | 120 | 7 | 2 | 385.9 | 56.0 | 175.6 |

All 13 display intervals exceeded 33.3 ms. No consecutive changed positions were observed during the earlier closed stop. The small number of motion changes and the extra software renderer limit conclusions about the two settings.

For `operator.closing`, bracket the page observation of revision 4 with consecutive walking draws. Require both Chromium presentations. In both visits the last draw before closure was still returning and the next used the ordinary foot. The horizontal residual and jump both measured 23.34 cm. The two presentations were 78.9 ms apart in rLDoT6 and 22.1 ms apart in OtLU3w. Closing invalidates the opening path. Test a bounded return using fresh sweeps against the closed panel when both feet are already safely on the street side. Keep stale projections invalid and test cases where the panel separates the two feet.

#### Returning on the street after closure

In the frame experiment, discard all projected targets when the panel changes. If the preceding draw was already returning, keep its displayed position only for a consecutive closure under the same epoch, predictor and walk grant. Require both capsules to clear the street side of the door near the threshold. Sweep toward each current ordinary foot with the newly closed panel, checking the street margin at each step. A draw can spend up to four steps, or 9.33 cm horizontally. A separated pair falls back to the ordinary view.

Run after the position and byte reducers with the same manifest and motion kernel as the visit.

```sh
node "$w/visit/route/check-walk-starts.mjs" "$manifest" "$wasm" "$trial" --closing-replay
python3 "$w/check-door-notice-draws.py" --operator "$trial"
```

The counterfactual replay of rLDoT6 joined on draws 120–122 and OtLU3w on draws 113–115. Each moved 9.33, 9.33 and 4.68 cm. The original visits displayed the full 23.34 cm jump. Only a new visit can establish presentation of the intermediate positions.

In 3oPTO6 (33 ms, moving operator), the camera joined on draw 131 before the closing draw 134. The closure jump was 0.03 mm. This run exercised ordinary closure after a join. Both the operator and observed restart checks completed with one reserve draw. The maximum corrected jump was 9.33 cm versus 62.96 cm for ordinary display. Corrected p95 error remained 42.0 cm, with 47 samples over 10 cm out of 185 against a budget of nine. Ordinary display had 27 misses. Ten of eleven visible intervals exceeded 33.3 ms during the first 800 ms, with a p95 of 193.4 ms. A smaller maximum jump alone does not establish a better restart.

HF50DH (120 ms, moving operator) closed during return with 25.67 cm still to cover. Draws 114–116 moved 9.33, 9.33 and 7.02 cm. Chromium linked all three presentations and the collision replay matched all three positions within 0.1 mm. The interval across closure was 101.7 ms. The camera joined on the last draw of the correction, after the opportunity to show the restart reserve. The operator check passed. The full observed check rejected the missing reserve marks with `incomplete live restart`. All eight visible restart intervals exceeded 33.3 ms, with a p95 of 213.2 ms. Keep this visit out of paired acceptance. The next measurement should locate the lost reserve opportunity against key release, pending inputs and the last open-panel draw.

#### Restart eligibility before closure

Read `restart_window` in the moving-operator report. Times are page milliseconds from key release. Start at the accepted empty window for the frozen head. Reconstruct the cursor on every draw through closure and the first draw after a join, whichever comes later. The camera owns the join draw. A panel change invalidates the reserve. Separate unacknowledged movement from the final neutral input and apply the two-step ramp even while the camera owns the draw.

Use callback entry and the latest possible first sample to maximize the deferrable steps. Bound the shift by the summed horizontal lengths of these steps. The table counts draws with a positive upper bound and gives the remaining minimum number of four-step draws needed to reach even the closest such target from the recorded camera position. Allow 0.1 mm travel tolerance per draw and 0.1 mm at the target. These are fixed-target distance bounds at individual draws, without forecasting the next input or contact.

| Visit | Fresh moves | First move (ms) | Neutral (ms) | Last open draw | Join draw | Positive bounds | Extra draws needed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| rLDoT6 | 14 | −212 | 54 | 119 | none | 3 | 4 |
| OtLU3w | 20 | −365 | 84 | 112 | none | 3 | 3–5 |
| 3oPTO6 | 4 | −37 | 70 | 133 | 131 | 2 | 1 |
| HF50DH | 14 | −245 | 63 | 113 | 116 | 3 | 3–4 |

All eleven positive bounds fell during camera return. In 3oPTO6 the upper bound reached zero on draw 131. Draw 132 still had two pending movement inputs, but its reserve mark already indicated catch-up and its shift was zero. In HF50DH draw 112 still had five pending moves at +85 ms, yet the ramp had already exhausted the reserve. Only the neutral step remained on draw 113. Closing at +247 ms and joining at +492 ms came later. Retaining the reserve across closure would not recover movement in these visits. Keep the existing panel invalidation and live restart checks. Measure how much distance is already outstanding at the first return draw and how much accumulates between draws before changing the camera.

#### Camera travel at the empty window

Run after the position and byte reducers for each moving-operator visit.

```sh
node "$w/visit/route/check-walk-starts.mjs" "$manifest" "$wasm" "$trial" --return-travel
```

Recover the ordinary display offset from the last projected draw and the predictor position at its ordinal. Apply each reconciliation up to and including the acknowledgement that empties the window. Measure the distance from the last drawn camera to the resulting ordinary position before another decay. At every return draw, decay by the recorded display interval and verify the resulting ordinary foot. Replay each projected and return draw with the independent collision walker, using the corresponding opening path index and then the ordinary target. Require agreement within 0.1 mm. Stop on the join or the historical cancellation at closure.

All distances below are horizontal centimetres. The ideal lower bound allows the camera to move directly toward the eventual empty-window position from the last pre-projection draw with every recorded allowance plus 0.1 mm per draw. It ignores target availability and obstacles.

| Visit | Projected draws | Travel / allowance | Ideal minimum gap | Actual empty gap | Subsequent target motion | Return travel | Final gap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| rLDoT6 | 6 | 55.98 / 56.00 | 36.83 | 36.91 | 33.08 | 46.65 | 23.34 |
| OtLU3w | 6 | 55.97 / 56.00 | 26.23 | 26.32 | 53.01 | 55.99 | 23.34 |
| 3oPTO6 | 10 | 93.30 / 93.33 | 13.67 | 13.81 | 9.51 | 23.32 | 0 |
| HF50DH | 6 | 55.98 / 56.00 | 38.62 | 38.70 | 33.63 | 72.33 | 0 |

The target continued almost straight away from the previous camera. The replay accounts for direction by measuring the change in distance from that camera as each new target replaces the previous one. Subtract the distance recovered by the sweep. The result telescopes to the final residual. In HF50DH the target moved 11.80 and 11.73 cm on draws 111 and 112, each above the 9.33 cm allowance. The initial gap was already within 1.4 mm of the ideal minimum in every visit.

##### Additional draws toward the last known target

Keep the recorded input, ordinary display, pose and callback times fixed. Insert camera-only collision sweeps toward the last projected target after the previous frame completes and before the release acknowledgement begins. Stop when that target is reached. Leave at least 16.667 ms before the next original callback. The work estimate reserves the preceding callback's full wall duration for each insertion. Each original draw starts a new interval. The columns give the number of inserted draws and the resulting gap in centimetres to the same fixed empty-window target.

| Visit | 50 ms with work | 33.334 ms with work | 16.667 ms with work |
| --- | ---: | ---: | ---: |
| rLDoT6 | 5 / 0.41 | 5 / 0.41 | 5 / 0.41 |
| OtLU3w | 3 / 1.67 | 4 / 6.34 | 4 / 6.34 |
| 3oPTO6 | 3 / 0.19 | 3 / 0.19 | 4 / 0.19 |
| HF50DH | 3 / 10.71 | 5 / 0.95 | 5 / 0.95 |

An extra draw can move past the smoothed target. OtLU3w had 6.36 cm of offset at release. The 33.334 ms schedule was sufficient to get within 10 cm of the fixed target in all four replays. The model omits competition with other page tasks, compositor queues and replacement of submitted frames. It does not establish a lower regional error or prove that any inserted draw would be presented. Check those intervals against the recorded page and Chromium timelines before scheduling more work.

##### Main-thread and presentation checks for additional draws

With a page recording and a Chromium timeline, `--return-travel` now includes `slots` for the 33.334 ms schedule with work allowance. Each proposal copies the preceding callback duration. Count overlap with the union of main-thread tasks, long tasks and walking events. Include timer entry through send completion. Expand Chromium task boundaries by the measured clock spread for the fit check. Report acknowledgement, timer and task intersections separately as these can overlap.

Translate the previous submission, compositor draw and display timestamps by the proposed shift in callback start. Require ordered submissions, non-overlapping compositor draws and a distinct presentation before the following original presentation. Swap intervals can overlap. Count linked walking draws still awaiting presentation at the proposed start under both clock extremes. Check each proposal independently. Then search once per gap for the earliest fit from the first proposal until the next original callback or the empty-window acknowledgement, retaining the replay's margins. This estimates space for one draw in a gap. It gives no guarantee that Chromium would dispatch or present it.

| Visit | Proposed draws | Ordered pipelines | Unoccupied proposals | Gaps searched | Gaps with a fit | Gaps ignoring acknowledgement work |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| rLDoT6 | 5 | 4 | 0 | 3 | 0 | 0 |
| OtLU3w | 4 | 4 | 0 | 2 | 1 | 2 |
| 3oPTO6 | 3 | 3 | 0 | 3 | 0 | 0 |
| HF50DH | 5 | 4 | 0 | 4 | 0 | 1 |

All 17 proposals overlapped recorded tasks. Between one and three earlier linked frames were awaiting display. The proposed callbacks covered 418.6 ms in total, of which 316.5 ms intersected recorded work and 153.7 ms intersected reconciliation. Only the gap after draw 105 in OtLU3w could fit a delayed copy. It had 11.624 ms of contiguous free time for a 10.4 ms callback. Removing every reconciliation interval, even nested work, leaves just three possible gaps. This optimistic control holds other timestamps fixed and assumes dispatch could occur inside a task.

Keep the client schedule unchanged. To test contention between software renderers, vary the moving operator's existing motion resolution control alone. Verify its actual drawing buffer during movement and hold the walker's settings fixed. Measure camera travel, task occupancy, pending presentations and regional error again. Preserve the restart check even if no reserve draw was captured.

#### Moving operator resolution

Add `--operator-quality default` or `--operator-quality motion` to the moving-operator command. After both clients approach the door, use the existing motion control on the operator page alone. Record the WebGL drawing buffer dimensions and camera position after each operator render. Use the same observer for the control. Retain the walker's motion setting, both two-step reserves, closed sweep reuse and the 33 ms frozen preview interval.

Run the byte and position reducers for each visit, then pass the trial directories in chronological order. For a second pair, reverse the settings.

```sh
python3 "$w/check-door-notice-draws.py" --compare-operator "$manifest" "$wasm" "$first" "$second"
python3 "$w/check-door-notice-draws.py" --observed "$first"
python3 "$w/check-door-notice-draws.py" --observed "$second"
```

Check the actual full and reduced dimensions, the state of the option throughout the capture and the return to full resolution after the final key release. Count consecutive operator draws moving horizontally by more than 1.5 cm within each trusted key gesture. Require motion on retreat and at least one such reduced draw in the motion arm. The operator buffer is measured at render time. Only the walker has a linked presentation trace. The pair diagnostic preserves camera and slot evidence even if the separate live reserve check fails.

##### First operator resolution pair

The initial default attempt igCSx9 timed out waiting for revision 4. The threshold cue can move the action button during the retreat. The trace did not establish whether the click reached the button. The probe now checks the trusted click count after mouse release and retries once only when the closing click was absent. Neither completed visit needed a retry.

The matched pair sY0dko and d1xTVb used separate Chromium software renderers, closed sweep reuse and a 33 ms frozen interval. Both clients confirmed closure on both visits. The operator recorded 83 renders at 427 × 252 in the control. With motion resolution active it recorded 81 renders, including three moving retreat samples at 277 × 163, and returned to full size. The approach had just one render during the forward key in the motion arm, so there was no consecutive pair to check during that gesture. Between the walker's first projected callback and first return callback, the operator completed two full renders over 409 ms in the control and three reduced renders plus one full render over 585 ms in the motion arm. This overlap uses page timestamps across processes on the same host.

| Operator | Walker gap at empty (cm) | Recovery p95 error (cm) | Samples over 10 cm | Visible intervals over 33.3 ms | Median interval (ms) | Interval p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Default | 38.71 | 70.62 | 56/86 | 8/8 | 117.71 | 206.35 |
| Motion | 38.50 | 65.32 | 55/91 | 7/8 | 115.66 | 260.01 |

All eight proposed camera insertions overlapped page work. None of the five gaps could fit a delayed copy even after ignoring reconciliation. Both cameras joined once with zero restart reserve draws. Both strict observed checks failed with `incomplete live restart`. The control had two consecutive neutral commands. The diagnostic counts all of them in the input cursor, uses the first to date the stop and still rejects resumed movement. The reserve acceptance test is unchanged.

With eight intervals per visit, each p95 is the maximum. These visits give insufficient evidence to change the operator default. Repeat in reverse order before interpreting the difference. Compare the time spent completing the walker's draw with the downstream delay for the longest intervals.

##### Reversed operator resolution pair

Pass all four trial directories to `--compare-operator` in chronological order. Use the same byte and position reducers and check `--observed` independently on each trial. The order is default, motion, motion, default. The report retains all tied maximum display intervals in every possible 800 ms restart window, including windows where all intervals meet the frame target.

Measure waiting from the preceding draw completion to the next callback. Split the new callback at draw start. Add the signed change in completion-to-display delay to recover the visible gap. A frame can take longer to draw than the visible gap if its downstream delay falls. Use the two linked Chromium timestamps to select the maximum. Times below are milliseconds, rounded independently.

| Visit | Operator | Draw | Wait | Preparation | Draw time | Previous delay | New delay | Delay change | Visible gap |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| sY0dko | Default | 111 | 31.1 | 2.3 | 34.7 | 232.6 | 370.8 | +138.2 | 206.3 |
| d1xTVb | Motion | 101 | 119.4 | 0.2 | 17.2 | 340.8 | 464.0 | +123.2 | 260.0 |
| 9E6J5A | Motion | 86 | 76.3 | 32.1 | 125.5 | 191.7 | 117.5 | −74.2 | 159.7 |
| ja3XFN | Default | 110 | 148.6 | 3.8 | 236.6 | 334.7 | 120.1 | −214.7 | 174.3 |

The matched comparison confirmed identical walker settings, server, profile and page scripts. In the first pair the swap stage alone grew by 110.1 and 139.7 ms respectively across the peak interval. In the reversed pair shorter downstream delays masked part of the walker draw cost. In ja3XFN, completion to submission mark and later stages together took 214.7 ms less on the second frame. None of the 20 proposed insertions fit in the 14 candidate gaps, even when removing acknowledgement work.

The operator's first reduced render after the retreat key completed 93.9–94.2 ms after the end of the longest visible interval in d1xTVb and 60.4–60.7 ms after it in 9E6J5A. Neither interval contained an operator render completion. These ranges account for the walker timeline alignment on the shared host. Operator render start times remain unknown. The sign of the peak difference reversed between pairs. A change in the motion option cannot explain these timings on its own.

On the repeat, 9E6J5A had one reduced moving retreat sample and ja3XFN had four full-size ones. All eight visible intervals exceeded 33.3 ms in each visit. Recovery p95 error was 56.00 cm with 45/66 misses and 70.01 cm with 59/78 misses respectively. Only 9E6J5A passed the live restart check. Its single reserve draw had zero shift and reached display 721.1 ms after the first fresh step. The other three visits failed with `incomplete live restart`. Keep the defaults and thresholds. For an isolated load comparison, establish the operator's reduced drawing buffer before the outage and verify it stays reduced through the entire restart window at unchanged CSS viewport dimensions.

##### Fixed operator drawing buffer

Use `--operator-quality fixed` and `--operator-quality default` in separate moving-operator visits. Immediately after the operator joins and before the route approach, the probe sets the operator renderer pixel ratio to 0.65 or 1. The motion option stays off on that page. Keep the walker at the existing motion setting with both reserves, closed sweep reuse and a 33 ms preview interval. Run the same `--compare-operator` and independent `--observed` checks as above.

The probe records the original WebGL dimensions, CSS canvas dimensions and browser viewport at setup. After approach it samples these dimensions, the renderer ratio, motion control and camera position on every operator render through the final stop. Require an initial sample before the first operator key, at least one render inside the first 800 ms of restart under both clock bounds and a final sample covering the end. Reject any unexpected resolution during the capture. The two arms must agree on the CSS viewport and initial full dimensions. Existing dynamic trials remain separate. The fixed ratio is a test harness control and does not change application defaults.

###### First fixed pair

The probe kept the viewport at 480 × 360 and the CSS canvas at 427 × 252. All 105 operator renders in zeSiTa used 277 × 163, and all 79 in AGlksB used 427 × 252. Each arm had three operator renders in the first 800 ms of restart. Both clients confirmed closure on both visits. The comparison matched the walker, probe, server, profile and page scripts.

| Visit | Operator | Gap at empty (cm) | Recovery p95 error (cm) | Misses above 10 cm | Median visible interval (ms) | Maximum (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| zeSiTa | Fixed reduced | 34.39 | 53.67 | 64/99 | 108.93 | 153.60 |
| AGlksB | Default | 22.81 | 51.34 | 57/75 | 112.74 | 156.96 |

All 16 visible intervals exceeded 33.3 ms. Both cameras joined without a reserve draw and both independent observed checks failed with `incomplete live restart`. No additional draw fit in the seven candidate gaps, even ignoring acknowledgement work. This pair does not establish a useful resolution change.

For each visible interval use the entire animation callback enclosing its trailing walking mark. Require thread timing on every callback in the window before reporting distributions. Compute the difference between elapsed and thread time individually before taking the median. Thread time excludes work on other threads. The difference can include blocking and descheduling. It cannot identify either cause on its own.

| Visit | Timed callbacks | Median elapsed (ms) | Median thread (ms) | Median difference (ms) | Maximum difference (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| zeSiTa | 8/8 | 38.10 | 21.20 | 19.16 | 125.72 |
| AGlksB | 8/8 | 31.20 | 22.01 | 9.49 | 93.61 |

The longest visible gap in zeSiTa ended on draw 115, whose callback took 155.93 ms elapsed and 30.21 ms of thread time. In AGlksB the longest visible gap ended on draw 107 with only 21.95 ms elapsed and 17.70 ms of thread time. The downstream delay fell 130.80 ms in the former interval and rose 62.46 ms in the latter. Repeat in reverse order before interpreting the small difference in visible intervals.

###### Reversed fixed pair

Pass the four trial directories to `--compare-operator` in fixed, default, default, fixed order. Validate each visit with `--observed` separately. For every interval overlapping the first 800 ms of restart, pair its trailing draw with the Chromium animation callback enclosing its walking mark. Aggregate only complete windows. The first and last intervals may cross the window boundaries.

Let D be the draw duration, C the elapsed callback duration, T the callback's thread time and I the smallest overlap of the callback and draw at either clock alignment extreme. Within the recorded timestamps, time outside main-thread execution during the draw is at least max(0, I − T) and at most D − I + min(I, C − T), allowing for timer rounding. The lower bound charges the entire callback's CPU to drawing. The upper bound allows the uncovered portion of the draw to spend no time executing on the main thread. These bounds describe time within the draw call, excluding subsequent compositor and display delay. Blocking and descheduling remain indistinguishable.

The reversed visits kept the 480 × 360 viewport and 427 × 252 CSS canvas. All 99 operator renders in zDNP2a stayed at full size and all 93 in V2buVh stayed at 277 × 163. Three and two respectively fell inside the restart window. The four-way comparison verified the shared controls. The following table reports median callback durations and sums over the trailing draws in each window, in milliseconds.

| Visit | Ratio | Intervals | Median visible gap | Median callback elapsed | Median thread time | Total draw time | Time outside main-thread execution |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| zeSiTa | 0.65 | 8 | 108.93 | 38.10 | 21.20 | 368.0 | 201.0–250.2 |
| AGlksB | 1 | 8 | 112.74 | 31.20 | 22.01 | 328.1 | 130.2–185.6 |
| zDNP2a | 1 | 10 | 69.39 | 29.04 | 18.25 | 494.8 | 290.9–344.5 |
| V2buVh | 0.65 | 7 | 132.19 | 31.54 | 17.56 | 369.9 | 213.0–269.5 |

All 33 intervals exceeded 33.3 ms. In five draws the lower bound alone exceeded 33.3 ms. Draw 131 in zDNP2a took 255.0 ms, including at least 202.8 ms outside main-thread execution. The corresponding visible interval was 179.1 ms because downstream delay decreased by 208.7 ms. None of the 16 proposed insertions fit in the ten gaps, even ignoring acknowledgement work.

The repeat at full resolution had 51.33 cm recovery p95 error and 57/215 misses. It passed the live restart check but both marked reserve draws had zero shift. The reduced repeat had 74.67 cm p95 and 63/90 misses. It failed with `incomplete live restart`, as did both earlier visits. The report uses null for no reserve draw and zero for a measured zero shift. The two orders disagree on the median interval benefit. Keep the existing default. Instrument the walker's actual renderer call and buffer transitions inside the draw to locate the long stalls before changing quality policy.

##### Walker renderer timing

On the moving-operator page probe, keep the operator at default resolution and enable the walker's motion option. Run the existing byte and position reducers and read `renderer` in the `--operator` report. The live `--observed` check remains independent. Older captures without renderer timestamps have no renderer cost estimate.

Use the Three.js observation hook on the walker page. Open a sample on prediction display and close it at the matching recorded walking draw. Time the original renderer call directly, before inspecting door geometry. Time any pixel ratio change separately. Require one render per sample and check the ratio against the WebGL drawing buffer. A transition after the first sample must include a matching call to set the ratio. Report preparation excluding the resize, resize, renderer call and remaining draw work separately. The renderer call includes submission work and possible waits. Its duration does not measure GPU execution.

Group the full recording and each possible visible restart window by whether the draw changed ratio. Keep draws over 33.3 ms separate from renderer calls over 33.3 ms. Use the same trailing draw convention and enclosing callback thread bounds for the narrower renderer interval. These bounds overlap the bounds for the whole draw and cannot be added to them.

In 6NcHgs all 16 resized draws exceeded 33.3 ms. The median draw was 217.3 ms with 190.8 ms spent inside the ratio change and 12.1 ms in the renderer call. Of 151 unchanged draws, 40 exceeded 33.3 ms and the median was 24.9 ms. During restart only draw 118 resized. It took 139.8 ms including 54.6 ms of resizing, 40.5 ms of rendering and 44.7 ms elsewhere. The seven unchanged draws took at most 32.8 ms, yet all eight presentation gaps exceeded 33.3 ms. The longest presentation gap ended on draw 116. Resize duration can include accumulated work from earlier frames.

###### Holding motion resolution during a walk

The control restored full resolution on draw 86 while the return key was still pressed at the closed door. It reduced resolution again on draw 118 as the opening camera began moving. The two ratio changes occupied 231.4 ms. This visit predates the new option and is excluded from matched comparisons.

For the page experiment use `OSAGE_DOOR_MOTION_HOLD=key` on the walker only. Leave the operator at `--operator-quality default`. The usual movement threshold still triggers the switch to reduced resolution. Once reduced, defer the 500 ms idle restoration while the current walk input has a nonzero forward or sideways component. Releasing the key allows restoration as soon as the existing stillness deadline has passed. Turning off motion quality or hiding the page still resets the resolution. The option leaves the input sequence and collision rules unchanged.

Compare against an unset hold option on the same build. Check both trusted gestures against the recorded renderer calls and require a final full-size buffer. Report the full capture separately from the visible restart intervals.

```sh
python3 "$w/check-door-notice-draws.py" --compare-hold "$manifest" "$wasm" "$first" "$second"
```

The matched software-rendered visits used the same build and a full-size operator. Both clients confirmed closure at revision 4. Each gesture column counts reduced draws over all recorded draws while the key was down.

| Visit | Street | Return | Changes during gestures | Resize time during gestures | Full size after release | Restart median / p95 | Recovery p95 | Misses |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| skn7EC (key) | 19/19 | 38/38 | 1 | 200.0 ms | 1429.5 ms | 127.31 / 154.27 ms | 74.66 cm | 59/80 |
| b0ILNs (unset) | 14/18 | 14/30 | 5 | 1107.6 ms | 1834.2 ms | 158.70 / 209.67 ms | 67.67 cm | 57/87 |

All resized draws exceeded 33.3 ms across both recordings (12 with hold and 16 without). Unchanged draws exceeded that budget 50/129 and 36/104 times respectively. During restart the control spent 157.7 ms resizing on draw 95. With hold the buffer stayed stable. All seven renderer calls finished within 18.1 ms, yet all seven presentation gaps exceeded 33.3 ms, as did all six control gaps. Waiting for the next callback accounted for 99.6 ms and 158.6 ms of the respective longest gaps. Neither visit had a marked reserve draw. Both failed `--observed` with `incomplete live restart`. Keep the option experimental given the single pair and the larger recovery error with hold.

The 500 ms idle timer starts before the reduction. In skn7EC the reductions on draws 36 and 40 took 1126.2 and 567.6 ms. Restoration began on the very next draw, only 115.2 and 158.4 ms after each reduction finished. Next, keep the key hold and start the timer at resize completion. Compare the resulting dwell times, presentation and recovery with key hold alone.

###### Idle delay after the resize

Run the same moving-operator probe with `OSAGE_DOOR_MOTION_HOLD=ready` and then with `OSAGE_DOOR_MOTION_HOLD=key`. Use `--compare-hold` in chronological order. Both options retain reduced resolution during walk input. Only the ready option starts the initial 500 ms countdown after the synchronous ratio change returns. Further camera motion refreshes the deadline as before. Page hiding and disabling motion quality still reset the buffer immediately.

Require a completed reduction and restoration in the ready recording. Check every complete cycle from the end of the reduction call to the start of restoration. This interval excludes both resize costs. A long reduction cannot satisfy the idle requirement by itself. A reduction that predates recording has no measured start and cannot establish the delay.

For each possible visible restart window, sum the intervals from the first leading presentation through the last trailing presentation. Split the duration into time from draw completion to the next walk callback, preparation, draw and signed change in presentation lag. The last term can be negative. Where every pair of animation callbacks is linked, also report their intervening time and the union of recorded main-thread tasks in those gaps. The callback boundaries differ from the walk marks. These two measurements overlap the first breakdown and must stay separate. Uncovered time does not identify a cause.

Both software-rendered visits confirmed door 1035 through closed revision 4 with the operator at 427 × 252. The independent camera replay passed for each visit. Every resized draw exceeded 33.3 ms.

| Visit | Resizes | Cycles below 500 ms | Shortest dwell | Full size after release | Visible interval p95 | Recovery p95 | Misses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| eo2e4h (ready) | 4 | 0/2 | 3365.6 ms | 1617.3 ms | 395.57 ms | 79.33 cm | 64/199 |
| FR6Cdp (key) | 14 | 4/7 | 60.3 ms | 1511.0 ms | 190.73 ms | 65.33 cm | 60/73 |

The first reduction took 683.6 ms with ready and 673.9 ms with key. Only key restored on the next draw. All 44 ready and 48 key draws inside the gestures used reduced resolution. The key visit changed ratio twice within gestures, spending 346.2 ms in those calls. Ready made no such changes. A single pair with different recovery sample counts cannot establish a typical performance gain. Keep the default unchanged.

| Visit and leading indices | Gaps over 33.3 ms | Total visible ms | Callback wait ms | Preparation ms | Draw ms | Lag change ms | Task union / between callbacks ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| eo2e4h 74–78 | 5/5 | 1003.6 | 923.2 | 138.9 | 444.9 | −503.4 | 333.0 / 909.9 |
| FR6Cdp 94–100 | 6/7 | 950.5 | 731.2 | 65.4 | 292.6 | −138.7 | 357.2 / 725.6 |
| FR6Cdp 95–100 | 6/6 | 925.8 | 554.2 | 65.2 | 268.1 | +38.3 | 324.4 / 550.3 |

The two key windows are alternatives under clock uncertainty. The boundary intervals extend beyond the 800 ms observation period. In the ready visit, draw 76 ended a 395.57 ms gap with 169.6 ms waiting, 51.0 ms working and 174.97 ms of additional presentation lag.

Neither visit recorded a reserve draw. Both failed `--observed` with `incomplete live restart`. At the empty input window the camera had 58.31 cm left in eo2e4h and 39.08 cm in FR6Cdp. On the last open draw (86 and 106) the residuals were 53.7 and 39.7 cm. The camera joined on draws 92 and 111. In both visits the upper bound on deferrable travel had fallen to zero before closure. Next, replay the open-panel phase with different per-draw travel limits. Measure the first possible join, remaining deferrable travel and largest camera displacement. Retain the current closed-panel limit, collision sweeps and live restart check.

###### Open-panel travel limits

Run the byte and position reducers before the travel comparison. Use the same manifest and collision Wasm as the recorded visit.

```sh
python3 "$w/check-door-notice-draws.py" --travel-limits "$trial" "$manifest" "$wasm"
```

Replay the projected path and subsequent return with each integer limit from four to sixteen steps per draw. Preserve the elapsed-time allowance, two extra steps, recorded targets and collision sweeps. The four-step control must match the measured positions within 0.1 mm and join at the recorded index. After closure keep the street-side check and four-step cap. Stop on join, cancellation or exhaustion of recorded camera targets. Peak travel includes projection and return through the join. It excludes later ordinary draws and reserve offsets.

The earliest opportunity to use the reserve is the draw after joining, through the last open draw inclusive. An empty list means no opportunity. For each eligible draw, bound the first sample by step completion and the next recorded event or draw. Bound the display stamp by callback entry and draw start. Enumerate the intervening whole 60 Hz tick counts with rounding allowance, stopping when every later tick gives zero. Apply the two-step reserve rule to the actual pending movement vectors, including fractional steps. Report the smallest and largest horizontal offset magnitude. These per-draw bounds assume the reserve remains armed. They need not be simultaneously attainable. A zero offset means there was no movement to defer at that draw.

| Visit | Last open | Join at four | Join at eight | First limit with a positive offset | First positive draw at that limit | Offset range (cm) | Peak travel at that limit (cm) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| eo2e4h | 86 | 92 | 85 | none | — | — | — |
| FR6Cdp | 106 | 111 | 102 | 8 | 103 | 2.33–4.67 | 18.66 |
| skn7EC | 115 | 120 | 110 | 7 | 111 | 4.67–7.00 | 16.33 |
| b0ILNs | 104 | 108 | 101 | none | — | — | — |
| 6NcHgs | 137 | 132 | 124 | 5 | 127 | 9.33 | 11.66 |

The five captures span different motion settings and builds. Each comparison holds one recording fixed. At four steps the peak was 9.33 cm in every visit. Eight allowed at least one open draw after joining in all five visits, with peaks of 18.66–18.67 cm. Even sixteen steps left zero deferrable movement in eo2e4h and b0ILNs. An earlier join alone cannot establish smoother motion or a lower regional error. Keep four steps live. Next, score the replayed feet against the region on the original presentation timestamps, separating camera travel from the effect of deferring fresh movement. Keep the independent live restart check.

###### Travel limits at recorded presentation times

The same `--travel-limits` report now retains each swept foot. Keep the recorded display links, browser and host clock bounds and 60 Hz regional grid. Require the original samples, misses and p95 error to match the observed recovery report before scoring any candidate. Hold each foot until the next presentation. Preserve clock ties and reject missing links.

Use two windows starting at cut removal. Recovery ends at the original conservative key release. Extend the second window to the earliest presentation time of the draw after the later of the recorded join and the last open draw. This fixed endpoint includes motion after release even when a candidate joins earlier. Measure peak horizontal displacement between consecutive presentations from the last pre-projection foot through that final linked draw, including the handoff to ordinary walking.

For each completed replay, use the swept positions through the candidate join and ordinary positions thereafter. In a separate calculation subtract the possible reserve vectors only on subsequent open draws. Keep both horizontal components and enumerate independent timestamp alternatives. The resulting bounds include combinations that may not be jointly attainable. A cancelled or unfinished replay gets no score. The comparison assumes the recorded presentation times and targets would survive a different camera path.

Each row compares four and eight steps without a reserve on the same recorded timeline. Misses count regional samples beyond 10 cm. The first count compares misses before the first projected presentation with the total number allowed for a recovery p95 at or below 10 cm.

| Visit | Before projection / allowed | Recovery p95 cm (4 → 8) | Recovery misses (4 → 8) | Extended misses (4 → 8) | Peak cm at eight |
| --- | ---: | ---: | ---: | ---: | ---: |
| eo2e4h | 34 / 9 | 79.33 → 76.99 | 64 → 64 | 155 → 94–95 | 18.67 |
| FR6Cdp | 15 / 3 | 65.33 → 55.99 | 60 → 60 | 118 → 76 | 18.72 |
| skn7EC | 26 / 4 | 74.66 → 65.32 | 59 → 59 | 108–109 → 80 | 18.72 |
| b0ILNs | 24 / 4 | 67.67 → 60.68 | 57 → 57 | 140 → 89 | 18.80 |
| 6NcHgs | 26 / 8 | 67.66 → 60.65 | 61 → 46 | 73 → 47–48 | 18.66 |

The five recovery grids had 199, 73, 80, 87 and 178 samples respectively. The extensions had 295, 154, 139, 181 and 212. All four-step peaks were 9.33 cm. The eight-step handoff to ordinary walking sometimes exceeded the largest swept displacement. At eight steps the reserve increased 6NcHgs recovery misses from 46 to 49 and extended misses from 47–48 to 55–56. It left the other four miss counts unchanged. The recovery p95 values were unchanged to two decimal places.

The earlier join mainly helped after release. Even with perfect positions starting at the first projected presentation, each visit had already exceeded its entire miss allowance. Keep four steps. Next, assign those early misses to the time before local opening evidence, waiting for the first projection callback, drawing and waiting for presentation. Use the same grid and retain ambiguous boundaries.

###### Misses before the first projected presentation

After the byte and position reducers, run the following check on a scheduled moving-operator visit with a complete Chromium presentation trace.

```sh
python3 "$w/check-door-notice-draws.py" --early-misses "$trial"
```

Find the first animation callback after the page observes the open panel and require a projected draw. The private opening notice may arrive later. For each 60 Hz recovery sample before the projected presentation, compare all possibly visible feet with the regional position. Count a definite miss when every possible foot exceeds 10 cm and the projection cannot yet be visible. Count a possible miss when any eligible earlier foot exceeds 10 cm.

Use the host offset bounds for page events and additionally widen traced Chromium boundaries by the clock alignment spread. At a tie, keep both adjacent stages possible. Do not sum their upper counts. The cumulative columns count each sample once up to the named boundary. The drawing interval includes any measured resize and renderer calls. The submission interval starts at draw completion and includes the time before the trace mark. Validate submission against the mark and the sum of all compositor stages against the presentation timestamp.

| Visit | Allowed | Before panel | By callback | By draw start | By draw end | By submit | By presentation | Of which in Swap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| eo2e4h | 9 | 0 | 0 | 7 | 10 | 23 | 34 | 7 |
| FR6Cdp | 3 | 0 | 0 | 3 | 7–8 | 8 | 15 | 6–7 |
| skn7EC | 4 | 0 | 4 | 4 | 6 | 11 | 26 | 5 |
| b0ILNs | 4 | 0 | 1 | 3 | 15 | 16 | 24 | 7 |
| 6NcHgs | 8 | 0 | 8 | 10–11 | 19 | 20 | 26 | 6 |

The first projected index and total early misses matched all five independent travel reports. No early miss preceded the local panel observation. This does not isolate transport latency. The first projection preceded the private notice in eo2e4h, FR6Cdp and b0ILNs. Preparation from callback entry to draw start took 133.4, 45.5 and 23.2 ms respectively. The other two preparations took 6.6 and 44.3 ms. In b0ILNs the resize alone overlapped 9–10 misses. In 6NcHgs it overlapped three.

Even immediate presentation at draw completion would leave too many earlier misses in every capture. The first projection callback includes prediction, opening path creation if needed and a collision sweep. Measure these separately, including any path creation in the earlier notice handler. Test generating only the requested prefix while preserving the original frozen inputs, collision state, path indices and four-step camera allowance.

###### Incremental opening path

In the scheduled S5 opening experiment, set `OSAGE_DOOR_PATH=prefix` on one moving-operator visit and leave it unset on the other. Keep `OSAGE_DOOR_MOTION_HOLD=key` and operator quality default in both. The prefix page creates an additional collision walker at startup. The measured construction times exclude that startup and its memory cost. Keep the full replay as the default.

The first use in either the private notice handler or the animation callback snapshots the original movement commands and builds up to four preview steps. An accepted notice still gets its own admission clock. Before each projection, extend the path only through the requested index. Keep the incremental collision walker separate from the camera walker, which resets at the preceding drawn foot on every sweep. Retain the original path base and head as partial acknowledgements shorten the live queue. Drop the replay and command snapshot at the frozen head. Invalidate the path on the same predictor, panel or drain changes as the full replay.

After the byte and position reducers, compare the two trial directories in acquisition order. A reversed repeat accepts four directories. Run `--early-misses` and `--observed` separately for each visit.

```sh
python3 "$w/check-door-notice-draws.py" --compare-path "$manifest" "$wasm" "$first" "$second"
```

Check the anchor and head against the independent full collision replay. Match every computed position in three dimensions within 0.1 mm, including unused preview steps. Require contiguous batches and a computed target at each projection. Match draw work to the time from frame entry to draw start. Match notice work to receipt through the next frame entry. The first draw can extend a path created in the notice handler. Keep their times separate. The construction timer ends before copying positions to the trace. The enclosing preparation interval includes capture overhead.

Both visits reached revision 4 with the operator at 427 × 252. Both first projections requested step four before the private notice arrived. No construction occurred in the notice handler in this pair. The unit test covers that ordering. Every generated position matched the separate full replay within 0.1 mm. The independent camera sweep also matched.

| Visit | First steps / frozen | First path ms | First preparation ms | All path ms | Recovery p95 cm | Misses | Visible gaps over 33.3 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| HD27Jm (prefix) | 4 / 40 | 8.6 | 15.3 | 37.5 | 74.66 | 54/74 | 7/7 |
| izyhX7 (full) | 42 / 42 | 29.3 | 37.2 | 29.3 | 60.66 | 54/77 | 9/9 |

The prefix visit eventually computed all 40 steps in batches of 4, 17, 3, 9 and 7. The second batch took 21.1 ms. The two recordings differ in queue length and callback timing. This single pair does not establish a general speedup. The camera joined on draws 119 and 120 after the last open draws 115 and 118. Both visits failed `--observed` with `incomplete live restart`. Keep full construction as the default.

###### Earlier presentations at the first projection

In `--early-misses`, count earlier linked walking images with presentation timestamps strictly later than the first projected mark and submission respectively. Use Chromium timestamps on the same clock. A negative time from mark to prior presentation means the prior image was already presented. Count cumulative early misses through the last prior presentation using the same clock uncertainty as the projected image. This measures observed ordering. It cannot establish how much time an earlier image added.

| Visit | Pending at mark / submit | Last prior from mark ms | Draw end to presentation ms | Misses by draw end | By last prior | By projection | Allowed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| HD27Jm | 2 / 1 | 191.26 | 307.07 | 0 | 10 | 17 | 3 |
| izyhX7 | 1 / 1 | 117.11 | 226.69 | 3 | 10 | 17 | 3 |
| eo2e4h | 2 / 1 | 259.05 | 397.99 | 10 | 26 | 34 | 9 |
| FR6Cdp | 0 / 0 | −8.45 | 128.62 | 7–8 | 7 | 15 | 3 |
| skn7EC | 2 / 1 | 232.01 | 328.72 | 6 | 20 | 26 | 4 |
| b0ILNs | 0 / 0 | −39.67 | 143.57 | 15 | 13 | 24 | 4 |
| 6NcHgs | 0 / 0 | −54.83 | 119.15 | 19 | 16 | 26 | 8 |

In the new pair, the miss allowance was still intact at draw completion. Both visits had already exceeded it when the last prior image appeared. Check whether each pending draw repeated the same closed-panel view or carried fresh movement. Include nearby actors and district changes before evaluating which redraws could be omitted.

###### Scene changes in pending draws

The `--early-misses` report includes `prior_views`. Inspect every linked walking draw still awaiting presentation at the first projected mark, including at least the last two preceding draws for context. Compare each to its immediate predecessor. A timestamp equal to the mark or submission counts as presented at that boundary. Check the observed closed revision, owner epoch, input cursor, drain state and acknowledgement movement. Compare the three-dimensional displayed foot at a one-millimetre threshold. Record drawing buffer ratio, call and triangle counts.

For each submitted district rig, check identity, tick order, receipt time and root position. Verify the operator position against its regional history. Separate changes in membership, tick and translation. Only rigs with an observed skinned mesh draw are covered. An actor outside the view may still be moving.

The page probe also records the camera eye, quaternion, projection matrix and drawn door corners. Compare the eye to the displayed foot plus eye height. On consecutive draws of the same skeleton, measure the largest absolute change in any skinning matrix element. Keep this value separate from clip, animation time, root rotation and geometry detail changes. This is a transform comparison and has no physical distance unit. A gap in observation, an unmatched baseline or missing camera or rig metadata leaves the comparison incomplete. Even complete comparisons omit some scene and shading state and cannot certify identical pixels.

Across the seven earlier visits, seven draws were pending at the first projected mark and four were still pending at submission. All seven belonged to a frozen closed drain. The operator was the only recorded district rig on these draws. Neither walker's recorded foot moved by a millimetre. HD27Jm draw 103 and skn7EC draw 104 advanced the acknowledgement. Only HD27Jm draw 103 also received a new operator tick. All seven comparisons lack camera orientation and skeleton evidence. The two-draw context matters. In 6NcHgs the operator moved 1.19 m between draws 116 and 117 during the same closed drain. Neither draw was pending at the mark.

The instrumented visit lWBrrf used the full opening path, key hold, 33 ms frozen refresh and default operator quality. Both clients confirmed closure at revision 4. Draw 103 was pending at the first projection mark on draw 104. It appeared 70.084 ms after the mark and before the projection submission. The projection appeared 108.006 ms later. The foot, camera orientation, projection, door corners, operator root, tick and input cursor stayed fixed between draws 102 and 103. The operator's idle clip advanced from 1.5836 to 1.7767 s. The largest absolute change in a skinning matrix element was 0.04175. No passer was submitted on these draws. The probe establishes a change in animation state. It does not measure the pixel difference or its perceptibility.

Keep rendering these updates. A stationary foot is insufficient evidence for suppressing the draw. There were seven misses by draw completion, eleven by the last prior presentation and seventeen by the first projection against three allowed. Six of seven visible restart gaps exceeded 33.3 ms. Recovery error p95 was 70.00 cm. No reserve draw was marked and `--observed` failed with `incomplete live restart`. Next, compare WebGL antialiasing on and off for the walker while retaining the same redraw schedule, buffer ratios and operator settings. Check the actual context attributes and keep the experiment opt-in.

###### Walker WebGL antialiasing

In the scheduled S5 moving-operator experiment, set `OSAGE_DOOR_AA=off` for one visit. Leave it unset for the control. This selects `walk-aa=off` only on the walking page. Keep the full opening path, 33 ms frozen refresh, closed preview, key hold, motion quality, both reserves and default operator quality. Preserve the existing animation callback policy. The recorded frame times and input queue lengths can still differ.

After the byte and position checks, compare the trial folders in acquisition order. For a reversed repeat pass four folders. Check `--early-misses` and `--observed` independently on every capture.

```sh
python3 "$w/check-door-notice-draws.py" --compare-aa "$manifest" "$wasm" "$first" "$second"
```

Record WebGL2 attributes and sample count on the default draw framebuffer before and after the walking route. Reject context loss, a changed endpoint or disagreement between the requested setting and the actual buffer. Require zero samples with antialiasing disabled and multiple samples in the control. Compare the remaining context attributes across visits. Check the operator's antialias attribute and retain its observed drawing dimensions. Keep context queries outside the measured walk draws.

Check the independent full collision replay, the first projected path, per-draw buffer transitions and linked presentation intervals. Compare the fraction of callbacks at reduced resolution during regional restart separately from visible intervals. Removing antialiasing changes edge quality. This timing probe cannot establish visual equivalence.

For each possible visible restart window, average the absolute presentation stages of the trailing draws. Check that the means sum to the mean time from completion to display. Report no stage average if any trailing pipeline is missing. The compositor draw stage starts after receiving the submission and waiting for the compositor draw. The page renderer call ends earlier. These stage averages measure the latency of frames in flight. They overlap across frames and cannot be added to the presentation gaps.

All four local Chromium software-rendered visits confirmed door 1035 through closed revision 4. The walker reported zero or four samples as requested before and after each route. The remaining WebGL2 attributes matched. The moving operator retained antialiasing and a 427 × 252 drawing buffer. Every walker callback starting in the measured 800 ms restart used 277 × 163. No draw ending a visible restart interval resized. Independent path and camera replays passed in both orders.

| Visit | Samples | Reduced callbacks | Visible gaps above 33.3 ms | Median gap ms | Gap p95 ms | Recovery error p95 cm | Misses above 10 cm |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| voITNc | 0 | 10/10 | 10/11 | 81.56 | 135.65 | 53.67 | 58/71 |
| 4tqX1g | 4 | 5/5 | 7/7 | 160.09 | 214.81 | 93.33–95.66 | 59/69 |
| P9hQZ0 | 4 | 7/7 | 8/8 | 113.87 | 178.59 | 69.99 | 60/78 |
| Fyrow4 | 0 | 15/15 | 15/16 or 14/15 | 55.28 or 54.76 | 73.83 | 32.66 | 44–45/76 |

Fyrow4 has two possible visible windows under clock uncertainty. The two rows below for this visit refer to the same recording. Mean stages are in milliseconds. Submission includes the interval from completion to the mark.

| Visit and leading indices | Submission | Receive | Wait for compositor draw | Compositor draw | Swap | Completion to display |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| voITNc 148–158 | 53.54 | 0.91 | 49.27 | 4.02 | 71.32 | 179.06 |
| 4tqX1g 87–93 | 111.29 | 1.91 | 139.07 | 5.24 | 153.91 | 411.42 |
| P9hQZ0 101–108 | 76.48 | 2.53 | 110.75 | 5.85 | 117.21 | 312.83 |
| Fyrow4 151–166 | 25.20 | 1.37 | 47.76 | 4.38 | 50.13 | 128.84 |
| Fyrow4 152–166 | 24.79 | 1.44 | 46.36 | 4.37 | 49.67 | 126.64 |

Before the first projected presentation the four visits had 9–10, 21, 23 and 4 misses respectively. Each allowed three. Both four-sample visits failed `--observed` with `incomplete live restart`. Neither had a marked reserve draw. Both zero-sample visits passed. In voITNc the sole marked draw had zero shift. Fyrow4 recorded ten reserve draws with a maximum offset of 9.33 cm and a final stopped error below 0.1 mm. Its same-timestamp replay without the reserve had 37 misses instead of 44–45, with unchanged recovery p95.

Both orders gave shorter display intervals and smaller recovery error with antialiasing disabled. The fastest gap p95 was still 73.83 ms. The visits used the same scheduling policy but had different frozen command counts (40, 38, 38, 35) and held callback counts (0, 0, 0, 14). Keep the default. Next, leave the walker at zero samples and vary only the moving operator's antialiasing. Check both sample counts and actual presentation again to test whether shared software rendering contributes to the remaining wait.

###### Moving operator WebGL antialiasing

Keep the walker at `OSAGE_DOOR_AA=off` with full opening path construction, motion quality, key hold, both reserves, 33 ms frozen refresh and closed preview. Use two browser processes and `--operator-quality default`. Set `OSAGE_OPERATOR_AA=off` only for the zero-sample operator. Omit it for the multisampled control. This query applies to the operator page on the scheduled private opening probe. It does not change the rate of walking updates.

After byte and position verification, run the following comparison in acquisition order. For a reversed repeat append the two later trial folders. Run `--early-misses` and `--observed` independently on each visit.

```sh
python3 "$w/check-door-notice-draws.py" --compare-operator-aa "$manifest" "$wasm" "$first" "$second"
```

Check WebGL2 attributes, default framebuffer binding and sample counts before and after each route in both processes. Reject context loss or a change to any fixed attribute. The operator stays at full drawing resolution. Require both walking gestures and a render in the 800 ms restart interval under both clock bounds. Report operator render spacing only between successive render completions inside this interval. A single completion has no spacing estimate. The walker has linked Chromium presentations. Only its gaps count toward the 33.3 ms display budget.

Use the same 48 regional samples starting at the first resumed step for every comparison. The `restart_error` score holds the last linked walker position until the next presentation. For `at_completion`, expose those same positions at the ends of their recorded page draws. Retain the host-to-page clock interval. The trace alignment spread applies only to actual presentations. Verify a preceding position and coverage through the end of the restart. This replay leaves earlier prediction, callback and draw costs in place. It cannot predict how a change to the compositor would affect subsequent callbacks.

Both clients confirmed closure at revision 4 in all four software-rendered visits. The walker reported zero samples at both endpoints throughout the comparison. The operator alternated between zero and four at 427 × 252. The independent camera and path replays passed. The walker used 277 × 163 for all 8, 10, 14 and 8 callbacks starting inside the respective restart windows.

| Visit | Operator samples | Operator draws | Operator median render spacing ms | Walker gaps above 33.3 ms | Walker median gap ms | Walker gap p95 ms | Recovery p95 cm | Recovery misses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| ogdKxd | 0 | 3 | 205.4 | 9/9 | 94.66 | 117.90 | 42.01 | 68/93 |
| yApb4K | 4 | 3 | 228.35 | 11/12 | 65.84 | 133.79 | 44.10 | 46–47/97 |
| kFWk8f | 4 | 3 | 196.2 | 13/14 | 57.99 | 136.12 | 28.01 | 42–43/69 |
| n3b6St | 0 | 6 | 172.1 | 8/8 | 104.88 | 192.79 | 55.99 | 66/81 |

The operator drew more frequently without antialiasing by the median spacing measure, with only two to five intervals per visit. Walker median gaps were longer in both orders. Changes in walker gap p95 and recovery error reversed sign. The frozen command counts were 35, 34, 39 and 37. The same refresh policy held 1, 0, 4 and 2 callbacks respectively. Keep the operator default.

| Visit | First projected presentation after restart ms | Restart p95 at display cm | Restart p95 at completion cm | Misses at display / 48 | Misses at completion / 48 |
| --- | ---: | ---: | ---: | ---: | ---: |
| ogdKxd | 50.97–54.27 | 44.34 | 28.02 | 42 | 37 |
| yApb4K | 267.14–271.67 | 44.10 | 25.44–30.11 | 45 | 34–38 |
| kFWk8f | 133.95–142.90 | 28.01 | 11.66–11.68 | 36–37 | 3–5 |
| n3b6St | 339.33–342.37 | 56.00 | 49.00 | 44 | 44 |

All misses on this common 800 ms grid were behind the regional position. Even immediate display at completion left more than two misses in every visit. All four passed `--observed`. Only kFWk8f exercised a nonzero reserve shift, reaching 7.00 cm in five marked draws. The other visits recorded one, two and one marked draws respectively with zero shift.

Next, hold the operator at four samples and the walker at zero. Compare walker motion ratios 0.65 and 0.50 without changing the full-size buffer, scene, camera allowance or redraw policy. Check the actual buffer sizes, visible intervals and the same restart grid at completion and display. Keep the comparison experimental because reduced resolution changes image detail.

###### Walker motion resolution

Use the moving operator setup above with default operator antialiasing and `OSAGE_DOOR_AA=off`. Keep the key hold and 33 ms refresh. Set `OSAGE_DOOR_MOTION_SCALE=50` for half resolution on the private scheduled opening and leave it unset for 65%. The full buffer remains 427 × 252. The command accepts a chronological pair or the pair followed by a reversed repeat.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py --compare-scale \
  "$OSAGE_WALK_MANIFEST" target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm \
  "$half/trial" "$standard/trial"
```

Both software visits passed `--observed` with zero walker samples and four operator samples. Every linked restart draw used the requested reduced buffer. On the common 48-sample grid over 800 ms all misses were behind the regional position. Completion assumes immediate presentation of the same feet.

| Visit | Ratio | Buffer | Reduced draws | Visible gap p95 ms | Completion p95 cm | Display p95 cm | Completion misses | Display misses |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| DSW174 | 0.50 | 213 × 126 | 11/11 | 125.61 | 14.01 | 28.02 | 6 | 44 |
| Z4Cc9H | 0.65 | 277 × 163 | 12/12 | 103.21 | 11.06 | 34.39 | 7–10 | 37–38 |

The maximum reserve shift reached 4.67 cm in both visits, across four and six marked draws respectively. Half resolution had lower display p95 error but more misses and longer visible gaps. Host cache cleanup and disk scans overlapped the second visit. Treat this pair as a check of the measurement method. Repeat both orders on an idle host before drawing performance conclusions. Image quality remains unmeasured.

**Reversed repeat and necessary travel.** Four fresh WebTransport visits ran serially without concurrent cleanup or trace reduction. The host was shared. Two one-second CPU idle samples before each visit were 73/72%, 57/61%, 40/25% and 50/55%. These brief samples do not establish idle-host performance. Both clients confirmed closure at revision 4 each time. The comparison verified the same reduced buffer sizes as above on all linked restart draws, zero walker samples and four operator samples.

| Visit | Ratio | Reduced draws | Visible gap p95 ms | Completion p95 cm | Display p95 cm | Completion misses / 48 | Display misses / 48 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| GbzYKs | 0.50 | 12/12 | 91.16 | 14.01 | 32.67 | 10 | 41 |
| qNjd6n | 0.65 | 4/4 | 210.91 | 74.66 | 83.98 | 48 | 48 |
| 4WWp0L | 0.65 | 9/9 | 128.40 | 18.68 | 37.33 | 17–19 | 44 |
| 9z4sre | 0.50 | 9/9 | 129.53 | 30.35–32.69 | 44.35 | 47 | 48 |

All misses were behind the regional position. Half resolution had fewer misses in the first pair and more in the reversed pair. Keep the default. Strict `--observed` passed three visits. qNjd6n failed with `incomplete live restart` because no draw carried a reserve marker. The diagnostic comparison keeps this failure visible through its zero count. The other visits recorded six, seven and one marked draws with peak shifts of 7.00, 8.17 and 0 cm.

The [travel bound](../../../knowledge/algorithms/walk-restart-travel-bound.md) asks how far the camera must be able to move between linked frames even with hindsight. Give it a free starting position and two missed samples. For any two retained samples, subtract the two 10 cm error allowances from the regional distance and divide the remaining distance by the most transitions available between them. The calculation uses one clock offset across the grid, with favourable ties. A positive remainder on a single held frame rules out that sample pair.

| Visit | Necessary peak at completion cm | Necessary peak at display cm |
| --- | ---: | ---: |
| GbzYKs | 6.86 | 7.71 |
| qNjd6n | Impossible | 21.99 |
| 4WWp0L | 7.66 | 8.13 |
| 9z4sre | 7.83 | 9.53 |

At display, qNjd6n and 9z4sre require more than the four-step allowance (9.33 cm plus 0.01 cm tolerance). On qNjd6n even unconstrained movement between completions leaves too many samples on held positions. The other finite bounds cannot certify a trajectory. The reduced draw count uses callback starts. Visible gaps can straddle the restart boundaries.

Pin the last linked foot strictly before restart for each clock offset. This position cannot count as a miss. Only the regional endpoint of an anchor constraint has a 10 cm tolerance.

| Visit | Anchored peak at completion cm | Anchored peak at display cm |
| --- | ---: | ---: |
| GbzYKs | 8.57 | 10.16 |
| qNjd6n | Impossible | Impossible |
| 4WWp0L | 9.24 | 9.22 |
| 9z4sre | 15.66 | 16.00 |

The actual initial foot rules out four-step display travel on three visits. GbzYKs crosses the limit only after pinning the initial position. On qNjd6n the anchor alone makes the display schedule impossible with two misses, even with unlimited subsequent travel. Only 4WWp0L remains below the allowance on both schedules, yet 44 samples missed at display. Next replay earlier presentation deadlines on the same linked frames, retaining their completion times and the measured initial foot. Check whether reducing presentation delay alone can bring the necessary peak below the four-step allowance.

###### Restart presentation deadlines

Use the same four visits and `--compare-scale` command with the reversed repeat. Each visit contains `caps.recorded` and seven `caps.rows`. Retain each linked position and completion. Choose the earlier of recorded display and completion plus zero through six 60 Hz intervals. Split both clocks at sample ties, keeping only [compatible clock pairs](../../../knowledge/algorithms/walk-restart-travel-bound.md). The calculation covers the same 48 samples at 60 Hz starting with the first regional step after restart.

The stationary prefix matters. The previous travel bound permitted movement on any frame after the anchor. Here the bound holds the measured position until the first different foot. Repeated identical positions cannot spend a travel allowance. Reject a cap comparison if it advances a changed position to before restart. All four visits retained the initial position. The qNjd6n diagnostic still lacks a live reserve marker.

The third sample exceeding 10 cm with the foot held fixed is the deadline for the first visible change. A tie can still save it. Margins below subtract the actual event time from that deadline across the clock bounds. Negative margins indicate lateness. This deadline uses the restart grid independently of the longer recovery grid used for the door panel.

| Visit | Deadline ms | Completion margin ms | Display margin ms | Misses while stationary at display | Misses while stationary at completion |
| --- | ---: | ---: | ---: | ---: | ---: |
| GbzYKs | 116.67 | 72.65 to 76.74 | −34.00 to −29.52 | 4–5 | 0 |
| qNjd6n | 33.33 | −279.70 to −277.07 | −437.12 to −434.14 | 29 | 19 |
| 4WWp0L | 100.00 | 41.74 to 44.63 | −39.74 to −36.50 | 5 | 0 |
| 9z4sre | 33.33 | 12.72 to 16.61 | −77.39 to −73.14 | 7 | 2 |

The recorded stationary period alone exhausted the two-miss allowance in every visit and produced at least one additional miss. The following counts include the moving period and retain all recorded feet.

| Visit | Recorded | 100 ms | 83.3 ms | 66.7 ms | 50 ms | 33.3 ms | 16.7 ms | Immediate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| GbzYKs | 41 | 39 | 37 | 35 | 30 | 24 | 18 | 10 |
| qNjd6n | 48 | 48 | 48 | 48 | 48 | 48 | 48 | 48 |
| 4WWp0L | 44 | 43 | 41 | 38 | 34 | 29–30 | 23–24 | 17–19 |
| 9z4sre | 48 | 48 | 48 | 48 | 48 | 48 | 48 | 47 |

With hindsight after the stationary period, the necessary peak stayed within the four-step allowance at 0, 16.7 and 33.3 ms for GbzYKs (8.57, 9.00 and 9.24 cm). Only immediate presentation remained within that allowance for 4WWp0L (9.24 cm). Even immediate presentation required at least 15.66 cm for 9z4sre and left too many stationary misses for qNjd6n. The bounds cannot certify a camera path.

Reducing display delay alone failed every replay. Next separate the first changed draw into time waiting for the callback, camera work, rendering and presentation. Check which stages consumed the deadline against the actual regional restart, including callbacks that began before restart. Keep the 10 cm target.

###### First visible movement stages

Use `first_motion` from the same `--compare-scale` report. The linked index of the first foot that differs from the frozen position maps back to a zero-based walking draw. Keep the first projected draw separately when those indices differ. Match the request and callback by Chromium callback ID and the walking mark on the page thread. Missing dispatch evidence stays null. Signed callback times are relative to the first regional step. The observation column measures elapsed time from the open panel observation to the callback. These clocks overlap.

| Visit and draw | Role | Callback relative to restart ms | Request to fire ms | Observation to callback ms | Preparation ms | Of which opening path ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| GbzYKs 166 | Both | −57.68 to −53.58 | 39.63 | 33.30 | 35.40 | 25.60 |
| qNjd6n 113 | Both | 81.11 to 83.73 | 88.36 | 26.00 | 59.30 | 36.00 |
| 4WWp0L 143 | Both | −0.13 to 2.76 | 32.80 | 28.70 | 35.80 | 28.30 |
| 9z4sre 159 | First change | −42.18 to −38.29 | 31.76 | −65.70 | 0.00 | 0.00 |
| 9z4sre 160 | First projection | 33.22 to 37.11 | 16.34 | 9.70 | 39.70 | 34.80 |

Preparation runs from callback entry to the start of the draw. It includes prediction, the camera update and any frame-entry input work. Only the opening path has its own measured span within this interval. In 9z4sre, assigning path creation to the first change would charge 34.80 ms of work from the following callback.

| Visit and draw | Before renderer ms | Renderer call ms | After renderer ms | Completion to display ms | Of which swap to display ms | First change deadline margin at swap start ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GbzYKs 166 | 19.60 | 42.30 | 0.30 | 106.27–106.65 | 74.32 | 40.32 to 44.80 |
| qNjd6n 113 | 143.40 | 26.50 | 0.10 | 157.07–157.42 | 145.79 | −291.33 to −288.34 |
| 4WWp0L 143 | 7.70 | 11.80 | 0.20 | 81.13–81.47 | 62.85 | 23.12 to 26.35 |
| 9z4sre 159 | 33.50 | 25.20 | 0.20 | 89.75–90.11 | 77.44 | 0.05 to 4.30 |
| 9z4sre 160 | 16.60 | 25.80 | 0.20 | 120.49–120.85 | 82.01 | — |

None of these frames resized. The swap interval includes waits until presentation feedback. Its elapsed time cannot be attributed entirely to GPU work. Advance just the changed frame to swap start, bounded by the previous presentation. The order constraint never binds here. This optimistic limit meets the initial deadline in three visits. The 0.05 ms margin in 9z4sre is too small to treat as reliable headroom. It says nothing about accuracy after that frame.

For qNjd6n the callback already started after the 33.33 ms deadline. The panel observation itself arrived 55.11–57.73 ms after restart. Of the 143.40 ms from draw entry to renderer entry, at least 106.10 ms elapsed outside main-thread execution, even assigning all 37.30 ms of callback thread time to setup. For 9z4sre draw 159 the corresponding minimum was 11.60 ms. These are elapsed-time bounds, with no evidence to distinguish blocking from scheduling delays. Other draws have zero lower bounds. Keep qNjd6n separate as a failed live reserve trial.

Next measure whether presenting each linked frame at swap start can meet the full 48-sample target. Verify frame order, the stationary prefix, clock alignment and any missing pipeline stages before crediting this schedule. Compare it with immediate display at completion and recorded feedback on the same visits.

###### Full restart at swap start

The `swap` field in the same comparison advances every linked frame to its own swap start. Keep one Chromium alignment for the entire grid. Include the last display certainly before restart through a completion certainly after 800 ms. Require swap timings throughout, strictly increasing swap starts and a common alignment in which all swaps follow completion. Keep the recorded anchor for that same offset and reject an advance that changes the pre-restart position. Hold repeated stationary draws fixed as in the cap sweep. All four schedules were comparable.

| Visit | Recorded misses | Swap misses | Immediate misses | Stationary misses at swap | Swap p95 cm | Necessary peak at swap cm |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| GbzYKs | 41 | 34 | 10 | 0 | 23.34 | 10.66 |
| qNjd6n | 48 | 48 | 48 | 20 | 74.66 | Impossible |
| 4WWp0L | 44 | 40 | 17–19 | 1 | 28.01 | 13.66 |
| 9z4sre | 48 | 47 | 47 | 2 | 37.35 | 24.99 |

The stationary period would fit the two-miss allowance on three visits. However, even the smallest necessary peak exceeds the four-step allowance. Removing the entire swap interval cannot meet the restart target on these schedules. qNjd6n also remains a failed live reserve trial. Keep the existing presentation and movement defaults.

The two visits whose immediate schedules still permit four-step travel by the necessary bound are GbzYKs and 4WWp0L. Next locate the first pair of regional samples that rules out four-step travel under the swap schedule. Separate the effect of the fixed initial position from the spacing of later frames before proposing a change to the client.

###### First incompatible restart samples

Read `swap.conflicts` from the same four visits. Samples and trace draws are zero-based. The 48-sample grid still permits two misses in total. For each clock schedule, process incompatible pairs in order of their later sample. One endpoint must be a miss. Try both choices unless an endpoint is the fixed anchor (−1). Once both misses are spent, the next uncovered pair proves failure. Take the latest failure across choices and clock offsets. A schedule with no contradiction supplies no proof of feasibility.

| Visit | Fixed start, first impossible sample | Time ms | Free start with stationary prefix | Free start with all transitions | Necessary start shift cm |
| --- | ---: | ---: | ---: | ---: | ---: |
| GbzYKs | 14 | 233.33 | — | — | 3.96 |
| qNjd6n | 2 | 33.33 | 14 | 18 | Impossible |
| 4WWp0L | 14 | 233.33 | — | — | 8.64 |
| 9z4sre | 4 | 66.67 | — | — | 20.28 |

A dash means no pairwise contradiction through sample 47. For GbzYKs the position on draw 165 forces misses on samples 9, 13 and 14. Even taking the most transitions available, draw 166 is short by 3.99 cm at sample 9 and draw 167 by 1.64 and 3.97 cm at samples 13 and 14. Shortfalls already allow 10 cm of error plus 9.33 cm and 0.01 cm tolerance for every linked transition.

For 4WWp0L the position on draw 142 forces a miss at sample 4. One timing case then forces misses at samples 9 and 13 on draws 143 and 144. The other forces samples 13 and 14 on draw 144. Both cases exhaust the allowance by sample 14. The minimum starting displacement uses the full grid, so later targets can require more displacement than these first contradictions. It grants the best direction separately for each pair and ignores collisions. No change to the actual starting position is implied.

Only qNjd6n fails the pair test even with an unconstrained initial foot and travel on every original frame. This visit also lacked a live reserve marker. Keep it separate from the three successful reserve checks.

**Can an inline preview close the gap?** On visits where the first changed draw was the first projection, grant the camera an instantaneous preview at the earliest possible panel observation. Ignore render time, direction and intervening work. The inline and following animation draw share four steps because the browser may replace the former before display. The maximum transition count is therefore the larger of the original count and one after observation. This generous reach still leaves at least 12 misses for GbzYKs, 25 for 4WWp0L and 48 for qNjd6n. The test excludes 9z4sre because its foot changed before the projection. Do not spend the allowance twice.

Next test whether a separately presented animation opportunity could fit between panel observation and the first projection on GbzYKs and 4WWp0L. Require enough time for the collision preview and render, keep the previous presentation and next callback fixed, and check whether the projected target itself limits travel.

###### Separate preview before the first projection

Use the same four `--compare-scale` inputs. The `preview_window` comparison starts at panel observation, after the previous walking callback has finished. Keep the next callback and both adjacent presentations fixed. Charge the first projected callback's preparation once for the candidate, including the measured path construction, then try the preceding draw cost and the first projected draw cost separately. These are elapsed-time proxies. They ignore intervening work and any cost of obtaining a new animation callback. Negative slack means the inserted draw would displace the next callback.

| Visit | Available ms | Preparation ms | Path within preparation ms | Previous / projected draw ms | Slack with previous / projected draw ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| GbzYKs | 33.30 | 35.40 | 25.60 | 32.70 / 62.20 | −34.80 / −64.30 |
| qNjd6n | 26.00 | 59.30 | 36.00 | 46.10 / 170.00 | −79.40 / −203.30 |
| 4WWp0L | 28.70 | 35.80 | 28.30 | 20.50 / 19.70 | −27.60 / −26.80 |
| 9z4sre | 9.70 | 39.70 | 34.80 | 58.90 / 42.60 | −88.90 / −72.60 |

Chromium recorded zero intervening display events on every visit. Even free preparation cannot create a separate presentation on those timelines. A new live schedule could change the events.

Independently, `preview_sweep` grants two separate four-step collision sweeps. Verify the closed anchor, observed opening, session, command suffix and stationary preview limit. Reject a changed accepted pose before the original projection. Replay the first sweep at observation, check it matches the measured first projected foot to 0.1 mm, then revisit the same collision target at the original projection time. This hypothetical schedule deliberately relaxes the joint inline allowance.

| Visit | Early travel mm | Second travel mm | Remaining target distance mm | Minimum extra travel needed mm |
| --- | ---: | ---: | ---: | ---: |
| GbzYKs | 93.09 | 0.12 | 0 | 39.62 |
| qNjd6n | 93.32 | 93.26 | 139.96 | 646.28 |
| 4WWp0L | 93.09 | 0.20 | 0 | 86.39 |
| 9z4sre | 93.26 | 42.73 | 0 | — |

The last column uses the third largest radial deficit in the optimistic shared preview calculation, minimised across swap schedules. It grants the extra distance immediately in every direction. This test excludes 9z4sre because its foot changed before projection. On the two target visits the first sweep already reaches within a quarter millimetre of the fourth step. Rendering that target again cannot close the deficit.

**Deadline for extending the target.** In `panel.preview_extension`, grant free movement within the radius of the first four regional steps (9.33 cm here). Find the third 60 Hz sample more than 10 cm beyond that radius. This gives a necessary deadline for leaving that region. Compare the first notice or accepted pose covering more than four steps with the first draw targeting a later step. Margins are milliseconds before the deadline. Negative margins indicate lateness.

| Visit | Deadline ms | First evidence | Evidence margin | Draw | Completion margin | Swap margin | Display margin |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| GbzYKs | 183.33 | Notice | 53.11 to 57.21 | 168 | −13.69 to −9.59 | −57.85 to −53.37 | −119.81 to −115.33 |
| qNjd6n | 216.67 | Notice | −125.07 to −122.44 | 114 | −207.27 to −204.64 | −273.70 to −270.71 | −405.73 to −402.75 |
| 4WWp0L | 183.33 | Pose | 57.47 to 60.36 | 145 | 16.27 to 19.16 | −90.49 to −87.26 | −205.22 to −201.98 |
| 9z4sre | 183.33 | Notice | −57.78 to −53.89 | 162 | −120.08 to −116.19 | −142.02 to −137.77 | −198.88 to −194.63 |

Only 4WWp0L finished the extension before its deadline. All four reached swap too late. Keep the existing preview limit. Next replay an extension triggered by verified evidence on GbzYKs and 4WWp0L. Preserve the previous linked frame, the measured collision sweep and the following callback. Check the first eligible submission and presentation against the extension deadline.

###### First extension at evidence receipt

Use `extension_sweep` and `panel.preview_extension.window` in the same `--compare-scale` report. The replay starts at the last drawn foot and advances only on the first verified source. A notice uses the admitted tail and admission timestamp. A pose uses the acknowledged sequence, admitted tail and packet preparation timestamp. Keep the independent collision walker, panel revision, session, frozen path and four-step allowance shared with the following callback. Check the index, source and event time against the regional deadline calculation.

| Visit | Trigger | Step at receipt / recorded | Inserted travel mm | Change to following foot mm | Time to next callback ms | Candidate costs ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| GbzYKs | Notice | 14 / 16 | 93.23 | 0.089 | 32.80 | 27.00 / 34.00 |
| qNjd6n | Notice | 6 / 6 | 93.24 | 0.000 | 33.60 | 178.30 / 48.60 |
| 4WWp0L | Pose | 13 / 14 | 93.31 | 0.008 | 14.70 | 20.70 / 26.50 |
| 9z4sre | Notice | 20 / 22 | 93.32 | 0.000 | 32.80 | 75.20 / 29.50 |

Charge the original extension preparation and either the preceding or the extension draw time. These optimistic estimates omit other tasks and allow submission immediately upon completion, subject to the preceding submission. Compare actual linked presentation times on one trace clock. Preserve the prior image, the original callback start and the next completion as the replacement boundary.

| Visit | Recorded extension submission margin ms | Previous display margin ms | Best margin to replace before previous submission ms |
| --- | ---: | ---: | ---: |
| GbzYKs | −51.78 to −47.30 | −50.24 to −45.76 | −3.83 to −3.44 |
| qNjd6n | −260.85 to −257.86 | −253.79 to −250.80 | −69.97 to −69.61 |
| 4WWp0L | 14.20 to 17.43 | −84.80 to −81.57 | −47.09 to −46.75 |
| 9z4sre | −134.41 to −130.16 | −133.47 to −129.22 | −28.46 to −28.10 |

The recorded extension submission and previous display margins use the regional extension deadline. The last column instead subtracts the earliest candidate completion from the preceding submission on the page clock. No intervening display event existed. On GbzYKs the cheaper candidate leaves 5.80 ms before the callback and could submit 26.11–30.21 ms before the deadline under the immediate submission assumption. Even then, its predecessor appears too late. On 4WWp0L neither candidate fits and the previous submission already preceded pose receipt by 26.05–26.39 ms. Keep the scheduled callback.

The preceding draws on both visits repeated step four, moving by less than 0.25 mm horizontally. Next test an opt-in hold for a nearly stationary open preview, independent of the closed refresh. Check immediate release on new evidence, view movement or a changed grant and retain the four-step cap. Measure the effect on the operator's visible movement as well as the walking camera.

###### Nearly stationary open preview

Use the moving operator route with `OSAGE_DOOR_HOLD_CLOSED=preview`, a 33 ms closed refresh, a 65% walking buffer, zero walker samples and four operator samples. Set `OSAGE_DOOR_PREVIEW_MS=150` for the experimental walker and leave it unset for the control. The route sets `walk-preview-ms=150` only with scheduled openings and preview pacing. The first open image still renders. The experiment may then skip a draw until 150 ms from the last rendered callback if the three-dimensional distance to the verified preview destination is at most 0.5 mm. Animation callbacks and input checks continue.

Require the same grant, predictor, pose, frozen head, panel, applied sequence and view angles, an empty admitted prefix, no accepted opening notice and less than 1 mm of predicted foot movement. An absent grant or a changed pose disallows the experimental hold. Keep the four-step movement allowance. The hold can freeze the other visitor on the walking page. The 150 ms interval bounds callback eligibility, not the time between linked presentations.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py --compare-preview \
  "$OSAGE_WALK_MANIFEST" target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm \
  "$candidate/trial" "$control/trial" "$control_repeat/trial" "$candidate_repeat/trial"
```

The comparison accepts a chronological pair or that pair and a reversed repeat. Inspect `backlog.preview_held` and `held_gaps_m` for actual use. For each linked preview through step four, `operator_previews` records the duration up to the following display. When the operator was drawn, compare the regional positions at the interval endpoints and the displayed foot against the region at the end. Include every compatible endpoint under the clock bounds. An absent operator has no error measurement.

**Shared-host measurements.** The first four completed software visits form the reversed repeat. V96iyK stopped at the local SDK module import before the route and has no score. Its replacement was 8N9aof. Neither of the first two experimental visits held a preview. Both received fresh evidence before the next animation callback. A separate pair followed with the same settings. Every completed visit confirmed closure at revision 4 and passed the strict live restart check. CPU idle snapshots before the six runs ranged from 35% to 78%.

| Visit | Open interval ms | Open callbacks skipped | Walker p95 cm | Misses / 48 | Operator position changes | Operator p95 cm |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ueLeGJ | 150 | 0 | 42.57–42.58 | 45 | 4 | 51.34 |
| 8N9aof | 33 | 0 | 42.01–46.66 | 43 | 3 | 46.66–48.99 |
| jyEo2a | 33 | 0 | 51.36 | 47 | 3 | 84.02 |
| VxcL9F | 150 | 0 | 51.33 | 43 | 4 | 107.33 |
| zl4rky | 150 | 1 | 25.66 | 33 | 4 | 51.32 |
| ADICsh | 33 | 0 | 51.32 | 44 | 4 | 111.99 |

The walker score uses the 48 regional samples. The operator score compares the other actor's drawn position with regional history at linked display, for draws beginning within the restart window. These denominators differ.

On zl4rky draw 174 reached the fourth step exactly. At 47.8 ms the client skipped a render beyond the ordinary 33 ms refresh. Fresh evidence arrived at 60.8 ms. The next callback at 98.1 ms drew step 15. The linked image stayed visible for 46.36 ms while the operator moved 7.00–9.33 cm in the region. At replacement the operator position on the held image was 14.00–16.33 cm from the regional foot. Callback spacing and presentation spacing differ because the two draws waited different lengths of time downstream.

The 8N9aof control rendered the same foot at 0, 73.4, 117.5 and 171.4 ms before evidence at 206.7 ms. A deterministic test with those relative times, an unchanged view and grant, and a live notice fixture skips the two middle draws at 150 ms pacing and draws at 246.6 ms after receipt. Separate tests cover a 0.4 mm residual, excess three-dimensional distance, a new grant, a fresh pose, private evidence and view rotation.

Only one live visit exercised the longer hold and its residual was zero. This cannot establish a performance gain or isolate the effect of accepting a nonzero residual. Keep the experiment opt-in. Next distinguish how often the changed interval alone and the distance tolerance would suppress a repeated draw on recorded callback schedules. Require the opening target and accepted evidence to remain unchanged, and measure remote movement across any skipped intervals.

###### Preview interval and distance replay

Run `python3 worlds/ville-paris/check-door-notice-draws.py --preview-pacing TRIAL MANIFEST WASM` on each visit. Cross 33 and 150 ms with exact arrival and a 0.5 mm tolerance. Replay the frozen collision path and the production hold decision through the first extension. Require unchanged session and owner identity, the original four-step target and no new accepted pose or private evidence during the preview. The trace lacks grant object identity and raw view angles. Model a stable grant and use equal camera quaternions as the orientation check.

Eight of ten visits had complete preview schedules. Both zl4rky and 4WWp0L already skipped an open callback, so a shorter hold could require an unrecorded presentation. Exclude both. Include qNjd6n for diagnosis only because it lacks the live reserve marker required for strict scoring. These visits mix two browser scripts and two walker scales.

Neither 33 ms arm removed any draws. At 150 ms exact arrival removed two draws and the tolerance removed one more. The other six schedules (ueLeGJ, jyEo2a, VxcL9F, ADICsh, qNjd6n and 9z4sre) were unchanged.

| Visit | Required at 150 ms | Removed draws | Recorded work (ms) | Visible interval (ms) | Operator travel (cm) | Operator error at replacement (cm) | Change at first extension (mm) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 8N9aof | Exact | 155, 156 | 46.0 | 196.93 | 28.00 | 30.33 | 0 |
| GbzYKs | 0.124 mm residual | 167 | 26.1 | 152.47 | 18.67 | 18.67 | 0.124 |

Keep the measured presentation times of retained draws. The 150 ms check runs at callback time, so an image can remain visible longer. In both cases the last removed draw already showed the same operator foot as the retained image. Error at replacement therefore matched the 33 ms control. Recorded work sums draw start to render completion for removed draws. This replay cannot establish a latency gain or predict rescheduling under reduced load.

Keep the experiment opt-in. Check when a changed remote foot first reaches the page relative to each callback before adding a redraw condition. Repeat on an idle host.

###### Operator positions at preview callbacks

Run `check-door-notice-draws.py --operator TRIAL` and inspect `operator.receipts`. Start at the first four-step preview. Compare each available operator foot with the last submitted one until a draw shows a changed foot or projection ends. The clock starts on entry to the first preview callback. A receipt is the district slot's baseline time for the tick used by the draw. There may have been intervening updates. This is not a log of every packet.

For a skipped open callback the frame observer now reads the latest player translations from loaded district models without drawing, advancing animation or updating the receipt clock. Require the current translation to match the tick baseline and check the position against regional history. A held observation never replaces the last submitted foot. Leave changes unknown for older holds and absent or unmatched players. A loaded model can be outside the camera view.

| Earlier visit | First extension | First changed draw | Receipt (ms) | Draw entry (ms) |
| --- | ---: | ---: | ---: | ---: |
| ueLeGJ | 145 | 146 | 180.0 | 182.4 |
| 8N9aof | 158 | 159 | 274.2 | 315.3 |
| jyEo2a | 156 | 157 | 325.5 | 333.9 |
| VxcL9F | 163 | 164 | 134.8 | 169.8 |
| zl4rky | 175 | 177 | 189.5 | 195.4 |
| ADICsh | 172 | 172 | 89.5 | 97.9 |
| GbzYKs | 168 | 169 | 289.8 | 291.9 |
| qNjd6n | 114 | — | — | — |
| 4WWp0L | 145 | 148 | 350.1 | 431.7 |
| 9z4sre | 162 | — | — | — |

All six repeat draws before extension had the same operator foot as their predecessor. Four carried newer ticks. In particular 8N9aof received tick 4738 at 71.7 ms and GbzYKs received tick 4836 at 119.7 ms. Waking on any tick would restore work without moving the operator in both replay opportunities. The two earlier skipped callbacks have no player snapshots. A dash means no changed draw in the measured projection.

Two more S5 WebTransport visits with 150 ms pacing passed the strict observed checks on the shared host. WweAjk started at step nine and never held a preview. W1LceM drew step four at frame 159. At the skipped callback 85.0 ms later the page still had tick 4768, received 36.5 ms before draw entry. The image was visible for 57.07 ms with zero regional operator displacement and zero end error. Draw 160 at 152.0 ms used tick 4783 received at 93.8 ms with the same position. The first changed draw was 166 at 540.8 ms using tick 4798 received at 515.3 ms. This single hold gives no evidence that a redraw would have improved the operator position.

In the 800 ms restart window the walking camera fell behind by more than 10 cm on 48/48 and 39/48 regional samples respectively (p95 57.06 and 28.01 cm). Operator display error at p95 reached 46.66 and 37.33 cm over the submitted images. Keep pacing opt-in. Before changing the redraw rule, separate regional movement before a sampled receipt from the delay between receipt, draw and display for the operator's worst images.

###### Operator error during restart

Use `--operator TRIAL` and inspect `operator.restart_800ms.images`. Select callbacks starting inside the 800 ms restart window under both clock bounds. Count each submitted operator foot once per linked image, including a repeated tick with its original receipt time. Compare horizontal distance to the regional foot at that receipt, callback entry, render completion and presentation. Include both sides of a coincident regional step. Apply Chromium alignment uncertainty only to the presentation. Receipt error includes all motion since the sampled position, so it cannot isolate network transit.

Pool the twelve visits above by image. This includes the four diagnostic images of qNjd6n. The visits used different buffer sizes and scripts on a shared software host. These are 118 submitted operator images, separate from the walking camera's 48 regional samples per visit. All twelve original display error summaries were reproduced exactly.

| Comparison | Mean error (cm) | Above 10 cm out of 118 |
| --- | ---: | ---: |
| Sampled tick at page receipt | 10.7–11.3 | 43 |
| Same foot at callback entry | 18.3–18.6 | 79–80 |
| Same foot at render completion | 22.1–22.5 | 88 |
| Same foot at presentation | 36.6–36.9 | 105 |
| Exact regional foot at callback entry, scored at presentation | 18.0–18.6 | 100–102 |
| Exact regional foot at render completion, scored at presentation | 14.1–14.8 | 80–84 |

The last two rows hold the display schedule fixed. Pair every possible regional foot at the reference time with every possible one at presentation. These conservative ranges allow incompatible clock offsets. A reversal can make an older foot closer to the final one. The completion case requires changing an already rendered frame and serves only as a diagnostic.

For example, WweAjk image 133 used tick 4947. Its error grew from 4.67–7.00 cm at receipt to 28.00 cm at entry, 32.66 cm at completion and 46.66 cm at presentation. W1LceM image 167 used tick 4798 and went from 4.67 cm to 21.00–23.33 cm, 28.00 cm and 37.33 cm. Medians across all images were 56.6 ms from receipt to entry, 29.6 ms from entry to completion and 114.0 ms from completion to display.

Each linked Chromium pipeline ran from the frame mark to display and matched the submission timestamp. Swap was the longest post-render phase on 87 images (median 57.2 ms across all 118, 51.2% of summed post-render time). Waiting for compositor draw led on 23 images and mark to submission on eight. This does not identify a hardware bottleneck or a recoverable saving.

A fresher sample alone still leaves most images outside 10 cm on this schedule. Next replay bounded remote movement from distinct ticks already observed by the callback. Compare with holding the last position, including stops, reversals, tick gaps and the first image after an absence. Use display feedback only for scoring. Keep the idle-host repeat open.

###### Bounded operator motion

Use `--operator TRIAL` and inspect `motion` in the operator's stopped, restart and returning windows. Replay the same twelve visits and the same submitted images as above. Use only submitted ticks whose page receipt precedes or coincides with callback entry. A missing player resets history. Keep velocity and receipt time on duplicate ticks. At 30 Hz, hold for a gap over ten ticks, motion beyond the route speed of 1.4 m/s allowing 0.1 mm rounding, travel under 1 mm or a turn of at least 90 degrees. Resume on the next consistent displacement. Reject an older tick or a duplicate with changed evidence.

Compare the submitted position with horizontal advances from the last distinct tick pair. Age uses time since page receipt up to 100 ms. Lead always uses 100 ms. Guarded lead caps displacement at 99.9 mm and suppresses extrapolation when measured speed falls by more than 0.01 m/s. Score each candidate at the original linked display against the same regional history and timing bounds. No display feedback informs the estimates.

| Variant | Restart mean (cm) | Restart above 10 cm / 118 | Return mean (cm) | Return above 10 cm / 354 | Return worse / better |
| --- | ---: | ---: | ---: | ---: | ---: |
| Submitted | 36.61–36.88 | 105 | 37.77–38.09 | 277–279 | — |
| Age | 32.23–32.51 | 105 | 33.41–33.72 | 270–272 | 17 / 208 |
| Lead | 29.45–29.73 | 102–103 | 30.96–31.27 | 264–267 | 22 / 208 |
| Guarded lead | 31.39–31.67 | 105 | 32.80–33.11 | 268–270 | 12 / 195 |

Return spans the backward key press through 500 ms after release. It overlaps restart. Count a worse or better result only when the two error intervals are disjoint. All 260 stopped images retained zero error. On restart the guarded variant improved 73 images and held the other 45. None crossed below the target.

The fixed lead created six new misses on return, including two in diagnostic visit qNjd6n. The guarded variant avoided all six. On jyEo2a image 175 the latest tick already showed deceleration and holding left zero error. On VxcL9F images 180 and 181 the last observed velocity was still at walking speed. Guarding reduced the overshoot from 11.7 to 7.7 cm, still worse than holding at 2.3 cm. The two ambiguous threshold cases in the guarded comparison were unchanged gap holds.

These windows contain no observed sharp turn. Synthetic tests cover reversal, braking, absence, duplicates, discontinuity and future receipts. The replay has no collision check or animation correction. Keep the rendered position unchanged. Next combine the bounded leads with earlier presentation at swap start and at render completion to isolate the remaining effect of the presentation queue.

###### Remote motion and earlier presentation

Run `--operator TRIAL` on the same twelve visits. Each `motion` row retains the original display scores and adds `swap` and `completion` scores for the same four positions. Select the same callbacks in every arm. Use the render end timestamp for completion. Subtract the recorded swap duration from display feedback to obtain swap start. Check all frames in a window, including those without the player. Require increasing swap starts and a common Chromium clock offset that puts every swap at or after completion. Exclude the whole swap comparison on missing timings, inversion or incompatible clocks. All windows qualified. All previous display scores and restart stage rows matched.

| Presentation | Variant | Mean restart error (cm) | Restart above 10 cm / 118 | Return above 10 cm / 354 |
| --- | --- | ---: | ---: | ---: |
| Recorded | Submitted | 36.61–36.88 | 105 | 277–279 |
| Recorded | Age | 32.23–32.51 | 105 | 270–272 |
| Recorded | Lead | 29.45–29.73 | 102–103 | 264–267 |
| Recorded | Guarded | 31.39–31.67 | 105 | 268–270 |
| Swap start | Submitted | 29.24–29.50 | 99 | 265–266 |
| Swap start | Age | 24.86–25.12 | 98 | 257 |
| Swap start | Lead | 22.08–22.34 | 89 | 232 |
| Swap start | Guarded | 24.02–24.28 | 94 | 245–246 |
| Completion | Submitted | 22.08–22.48 | 88 | 242 |
| Completion | Age | 17.70–18.10 | 84–85 | 221–224 |
| Completion | Lead | 15.08–15.48 | 62–65 | 164–169 |
| Completion | Guarded | 16.89–17.28 | 75–76 | 197–201 |

On return the 100 ms lead created six new misses against the submitted position at each schedule. Guarding avoided new misses but worsened 12 return images on each schedule. Every variant left all 260 stopped images exact. These counts describe the operator, independently of the walking camera.

The restart rows also carry `source_ages`. At callback entry look up the regional position zero, one, two, three or five 30 Hz intervals earlier, then hold it until the selected presentation. Stop the sweep if earlier history is missing. All 118 images covered all ages. This models an exact position of a specified age without predicting motion. It does not reconstruct packet arrival. The bounds allow every endpoint pairing, including incompatible offsets.

| Position at entry | Above 10 cm at completion | At swap start | At recorded display |
| --- | ---: | ---: | ---: |
| Current regional | 1–2 | 56–58 | 100–102 |
| 33.3 ms old | 18–27 | 91–92 | 103 |
| 66.7 ms old | 70–80 | 98 | 105 |
| 100 ms old | 91–92 | 98 | 105 |
| 166.7 ms old | 92 | 98 | 105 |

At 1.4 m/s a 100 ms advance covers at most 14 cm. When the submitted foot trails by more than 24 cm, even a perfectly directed advance cannot reach the 10 cm target. Count the endpoints of the submitted error intervals above 24 cm. There were nine such images at receipt, 32–33 at entry, 47–50 at completion, 74 at swap start and 89–92 at recorded display. Even a current regional position at entry leaves 23–26 beyond reach at recorded display.

Both the update path and presentation need attention. Keep extrapolation offline. Next trace the distinct operator ticks back to regional publication and page receipt, separating repeated draws from fresh samples. Check how much age comes from the publication interval before considering a faster cadence. Retain the idle-host repeat.

###### Operator publication and repeated draws

Run `python3 worlds/ville-paris/check-door-notice-draws.py --operator-age TRIAL` on a moving-operator WebTransport visit. For each restart image, match the operator tick to one datagram containing that transform on the observer's connection. Require the exact final regional foot through that tick. Compare the envelope preparation stamp with read completion using the host clock bounds. The district slot retains the page timestamp from the newer tick. A repeated submission must match the preceding draw's tick, foot and receipt time. Deduplicate preparation and read times per visit and tick. A source may first appear before the restart window.

In the twelve earlier visits all 118 images matched, representing 62 distinct sources. Median preparation to read was 131.1–133.7 ms and p95 was 611.8–614.1 ms. Read completion to district update took 0.5 ms at median and 2.7 ms at p95. Preparation precedes packet transmission. This interval includes server, transport and page scheduling delays.

| Restart submissions | Images | Median slot to entry (ms) | Median preparation to entry (ms) |
| --- | ---: | ---: | ---: |
| Changed tick or first appearance | 59 | 22.6 | 153.3–155.6 |
| Same tick as preceding draw | 59 | 99.7 | 194.8–197.1 |

The 50 gaps between successive distinct submitted ticks comprised 33 of five ticks, 15 of ten, one of fifteen and one of twenty. The median preparation gap was 173.0 ms. Between the endpoints there were 20 intermediate five-tick opportunities. Eighteen had a transform read. Five were read after the next newer tick. For the other thirteen, 5.6–71.6 ms separated reads and no draw entry or recorded hold fell strictly between them. The remaining two opportunities had no recorded state read. Absence of a read cannot distinguish omission at source from loss. The spatial budget reads the latest value when a pending key fits. Its 14,400 B/s allowance and age ordering do not guarantee a five-tick interval.

For a separate 33 ms preview control OKZ4cz, enable `OSAGE_TRACE_MIRROR_SOURCE=paris.door/1` and `osage_mirror_queue=trace` to link each state stamp to the observer's gateway offer and pop. Strict observation passed. The walking camera missed 43 of 48 samples at 42.01 cm p95. The ten submitted operator images used seven distinct sources. Median preparation to offer was 1.631 ms, offer to pop 0.502 ms and pop to browser read 216.8–220.4 ms. This single shared-host visit cannot establish a typical queue delay. The pop measures writer dequeue. It does not timestamp transport send.

Keep cadence unchanged. Next link the operator datagrams to packet construction and pending page reads to separate time before the browser requested a read from time spent awaiting its completion. Preserve the idle-host repeat.

###### Operator packet construction and pending reads

Run `python3 worlds/ville-paris/check-door-notice-draws.py --operator-packets TRIAL` on the same visits. Use the validated observer connection and session to match the tick, preparation stamp and byte count of each delivered operator transform to accepted DATAGRAM offers. Preserve all candidates for ambiguous splits. All 62 submitted sources and 18 intermediate reads in the initial twelve visits matched a single offer each. These visits lack gateway stamps, so leave pop to send unavailable. When gateway traces exist, require matching state pops throughout the history.

Use the cumulative construction counter, possible earlier discards and confirmed younger payloads to bracket when Quinn built the packet. This does not timestamp a physical transmission or arrival. Convert both limits into page time under the full clock bounds and clip the latest construction to read completion. Split the remaining time at the request for this specific read. Independently merge overlapping read intervals through this completion and measure their uncovered time. The uncovered duration is part of the interval before the target request. Other reads may have been outstanding then.

| Median duration (ms) | Submitted sources (62) | Intermediate reads (18) |
| --- | ---: | ---: |
| Send call to packet construction | 0.0–43.4 | 233.9–271.6 |
| Construction to read completion | 50.7–92.3 | 156.0–200.5 |
| After construction before target request | 38.5–77.1 | 140.2–184.3 |
| After both construction and target request | 0.95 | 0.4 |
| No read outstanding after construction | 6.2–13.7 | 17.5–20.0 |

Medians are independent. At least 49 submitted packets were constructed before the matching read was requested. Two had over 100 ms without any outstanding read after construction. A late matching request alone cannot establish that the page stopped reading or that a packet was ready for delivery.

The seven submitted sources from OKZ4cz had a median gateway pop to send time of 0.15 ms. The median send to construction bound was 103.3–178.8 ms and the median construction to read bound was 35.0–77.1 ms. Four sources waited more than 100 ms before construction. The last of those was prepared 2.156 seconds after the cut ended. Keep this instrumented visit separate from the twelve earlier visits.

Among the 62 sources, a read was outstanding throughout the possible construction interval for 21. One interval lay entirely outside all requests and 40 were uncertain. The corresponding counts for the intermediate transforms were eight, zero and ten. This classification concerns any request on the observer connection.

| Preparation phase in the original twelve visits | Count | Send to construction median (ms) | Definitely over 100 ms |
| --- | ---: | ---: | ---: |
| Submitted, during cut | 10 | 456.2–488.3 | 10 |
| Submitted, after restoration | 52 | 0.0–39.8 | 13 |
| Intermediate, during cut | 4 | 370.1–404.9 | 4 |
| Intermediate, after restoration | 14 | 160.4–203.1 | 10 |

The last submitted source with over 100 ms of definite construction delay was prepared 2.034 seconds after restoration. Next check which delayed transforms already had a newer update offered for the same actor before their earliest possible construction. Account for other transforms and the local walking acknowledgement in the same datagram before assigning any benefit to replacement. Keep the idle-host repeat open.

###### Replacing delayed operator transforms

Run `python3 worlds/ville-paris/check-door-notice-draws.py --operator-replacements TRIAL`. Match delivered transforms to unique accepted offers. With `osage_datagram_values=trace` in the server log filter, check the complete sender roster against the decoded browser entity sets. Otherwise the known roster covers uniquely matched reads only. An offer without a known roster inside the construction window is unresolved.

For a delivered offer look only at successful subsequent sends with a strictly higher tick. A replacement is definite if the send call ended before the earliest possible construction of the delivered packet. A send overlapping the bounds remains uncertain. Check each accompanying transform separately. Match local WalkPose callbacks by session, actor, connection, read index, tick and preparation stamp. The observer's accepted flag means the predictor changed its last pose. A repeated pose can still carry admission or pacing information. Absence of a callback does not prove absence of a component.

For each eligible image, substitute only the operator translation at the highest definite tick. Read the last regional foot through that tick. Check that the same lookup reproduces the original display error, retain the original presentation and score each repeated image separately. This isolates a possible change in position. It assumes no change in packet order, tick filtering, transport load, other fields or rendering.

| Twelve earlier visits | Total | Over 100 ms before construction | Definite newer operator tick | Definite displacement over 1 mm | Uncertain only |
| --- | ---: | ---: | ---: | ---: | ---: |
| Submitted sources | 62 | 23 | 18 | 4 | 1 |
| Intermediate reads | 18 | 14 | 11 | 5 | 3 |

All definite cases were delayed over 100 ms. Of the 13 delayed submitted sources prepared after restoration, eight had a definite newer tick and four had a changed position. All 80 records contained six other transforms. Among the 18 definite submitted sources, two lacked a confirmed newer offer for at least one other transform. Seventeen had a linked local pose callback without a change of last pose. The remaining one had no linked callback. The earlier visits lack the complete sender roster.

The 18 eligible submitted sources accounted for 23 of 118 restart images. Only five changed position in the replay, on jyEo2a, VxcL9F and ADICsh. Mean error on the 23 eligible images fell from 35.41–35.71 cm to 27.49–27.80 cm. The same 15 remained above 10 cm, leaving the full window at 105 misses. On the separate OKZ4cz visit, all three eligible images improved from a mean 94.89 cm to 56.00 cm but each still missed.

With sender tracing, 6rmZn9 had four submitted sources and one intermediate read. Each contained seven transforms and one other value. All had a local pose callback, four of which changed the last pose. None had a definite replacement. Both clients confirmed closure but the strict observation check failed with `incomplete live restart` because no restart draw was marked. Retain the composition evidence separately.

The second sender trace aWLTll had six submitted sources and two intermediate reads. Every record carried six other transforms and one non-transform value. Two submitted sources had definite newer ticks. Tick 5088 had the same operator foot as 5098. Replacing tick 5098 with 5103 on image 137 reduced error from 56.0 to 46.7 cm. Four transforms in that original packet still lacked a confirmed newer offer before construction. Both eligible submitted sources had a linked local pose callback without a change of last pose. The two intermediate reads with definite successors had unchanged operator positions.

Strict observation also failed on aWLTll with `incomplete live restart`. In 6rmZn9 the last open draw was 137 and the camera joined on 139. In aWLTll those indices were 148 and 151. All five and nine open draws respectively after the empty window were still occupied by camera correction. Neither visit had a ready draw for the reserve before closure. This explains the missing markers without establishing that tracing caused the delay. The walking camera p95 errors were 49.01 and 62.07 cm.

Keep the mixed packets intact. A definite newer offer need not survive to delivery. Replacing a single transform would also require preserving ordering and the tick of every other value. Next check which earlier collision-safe camera joins would actually leave an eligible open draw before closure on both sender traces. Compare with OKZ4cz, where the camera joined on 188 before the last open draw 199 and five restart draws were marked.

###### Camera joins and visible restart movement

Run `--travel-limits TRIAL MANIFEST WASM` on 6rmZn9, aWLTll and OKZ4cz. Repeat the open-panel collision sweeps at limits 4 through 16 in three ways. Change both phases together (`limits`), only the projected path before the empty window (`projectionOnly`), or only the return to ordinary walking (`returnOnly`). Leave the other phase at four steps. The closed leaf always allows at most four. Each phase still uses the elapsed-time allowance and each sweep starts at the preceding replay foot. All three four-step controls agreed and all previous combined-limit scores were reproduced.

In `reserve_window` exclude the join itself and every callback after closure. Retain even zero offsets. Count movement only when the minimum possible reserve displacement exceeds 0.1 mm. For presentation before key release require the latest aligned display to precede the key event. All three visits gave the same first qualifying limit under the possible and definite checks. These are replay opportunities on fixed callback and presentation schedules. The two sender traces still lack live restart marks.

| Visit | Phase varied | First limit leaving an open draw | First with movement | First with movement visible before key release |
| --- | --- | ---: | ---: | ---: |
| 6rmZn9 | Both | 5 | 5 | — |
| 6rmZn9 | Projection | 5 | 5 | — |
| 6rmZn9 | Return | 7 | 8 | — |
| aWLTll | Both | 6 | 6 | 9 |
| aWLTll | Projection | 12 | — | — |
| aWLTll | Return | 6 | 8 | — |
| OKZ4cz | Both | 4 | 4 | 5 |
| OKZ4cz | Projection | 4 | 4 | 5 |
| OKZ4cz | Return | 4 | 4 | 5 |

On 6rmZn9, five projection steps joined on draw 133. Draw 134 completed 187.2 ms before release, began swap 34.9–35.3 ms after release and appeared 187.4–187.8 ms after release. Even immediate display at swap start would be late. Including the reserve and subsequent motion, peak travel reached 16.3–18.7 cm compared with 9.3 cm in the control.

On aWLTll the five-step combined replay joined on the last open draw 148. Six steps joined on 144 but draw 145 appeared 172.9–173.3 ms after release. At eight steps draw 143 missed release by 4.6–5.0 ms. Nine steps joined on 141 and draw 142 appeared 80.0–80.4 ms before release, with a peak jump of 21.0 cm. On OKZ4cz the live four-step control had five reserve markers but the first marked image appeared 27.8–28.2 ms after release.

Keep four steps live. Next locate the wait between render completion and swap start on these first usable draws. Measure earlier images still awaiting presentation and distinguish waiting to submit from compositor delay before changing scheduling.

###### Pending images before restart presentation

Inspect `restart_pipeline` in the same three `--travel-limits` reports. Count each recorded draw index once if any tested join leaves a possible reserve shift above 0.1 mm. This selects 14 images across the three visits. It does not imply 14 live reserve marks. All earlier travel and reserve scores were reproduced.

At render completion bound the page timestamp on the Chromium clock using the alignment spread and the post-render mark. At submission compare Chromium timestamps directly. Count an earlier image as pending while its presentation timestamp is strictly later. Walk backward through ordered linked images to a completed predecessor. Merge the earlier pending swap intervals before intersecting them with the current submission and compositor stages. Report unavailable prior pipelines separately. Require all current stages to add up to display feedback.

Ten draws had two pending predecessors at completion, three had one and one had none. At submission twelve had one and two had none. The earlier swaps overlapped 445.38 of 500.41 ms from mark to submission (89.0%) and 832.80 of 872.37 ms waiting for compositor draw (95.5%). They did not overlap the 76.79 ms of compositor drawing. These are sums across selected images. Overlap alone cannot establish blocking or predict a latency saving.

| Visit and draw | Pending at completion / submission | Mark to submit (ms) | Receive (ms) | Wait for draw (ms) | Compositor draw (ms) | Swap (ms) | Previous display relative to release (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 6rmZn9 134 | 2 / 1 | 85.4 | 0.9 | 125.2 | 10.7 | 152.5 | +17.75 to +18.11 |
| aWLTll 145 | 2 / 1 | 31.0 | 0.4 | 84.5 | 5.5 | 75.4 | +90.54 to +90.92 |
| aWLTll 143 | 2 / 1 | 50.8 | 4.2 | 66.3 | 2.2 | 81.8 | −80.40 to −80.02 |
| OKZ4cz 189 | 2 / 1 | 15.9 | 1.1 | 61.3 | 10.5 | 44.4 | −27.55 to −27.17 |

Keep previous presentations fixed. An ordered display cannot precede both render completion and the preceding display, so take the later time as its lower bound. On 6rmZn9 draw 134 and aWLTll draw 145 that bound already misses release. A separate diagnostic retains the current swap duration and allows no overlap between swaps. Apply it only when the observed swaps were serial. Even with all other remaining work free, aWLTll draw 143 finishes 1.40–1.78 ms after release and OKZ4cz draw 189 finishes 16.83–17.21 ms after release.

Keep live pacing unchanged. Next replay earlier presentation across the whole chain of preceding images, preserving completion times, compositor drawing and measured swap durations. Check whether eliminating submission delays alone could meet release and report the cost of any skipped movement separately.

###### Earlier submission across restart images

The offline `--travel-limits` report now includes `restart_chain`. Start after the last display at or before a following post-render mark, searching back from the first candidate. Replay all images through the last candidate. No movement is skipped. Use one clock alignment per chain, constrained by every render completing before its mark. This narrows the uncertainty relative to individual display intervals above.

Assume serial compositor drawing and swaps. The recorded schedule must reproduce every display exactly. Reject missing pipelines, negative residual waits or a display mismatch. At each image retain the wait after both receipt and previous display. Advance submission to the mark, preserving receipt duration, that residual wait, compositor drawing and swap. A second optimistic schedule also removes the residual wait. Neither changes page rendering times or models feedback into later callbacks.

All 34 displays matched (10, 9 and 15 respectively). Selected times in milliseconds relative to key release follow. Negative times precede release.

| Visit and draw | Recorded | Earlier submission | Also remove residual wait |
| --- | ---: | ---: | ---: |
| 6rmZn9 134 | +187.51 to +187.75 | +177.40 to +177.64 | +157.44 to +157.68 |
| aWLTll 145 | +173.06 to +173.29 | +159.80 to +160.04 | +152.46 to +152.70 |
| aWLTll 143 | +4.75 to +4.98 | −8.51 to −8.27 | −13.84 to −13.60 |
| OKZ4cz 189 | +27.92 to +28.19 | +18.63 to +18.89 | +14.31 to +14.58 |

Only aWLTll 143 crosses release among 14 candidates. With both travel limits raised, the first definite reserve displayed before release moves from nine steps to eight on that visit. Changing either limit alone never meets release there. OKZ4cz still needs five steps in all three branches. No tested limit suffices on 6rmZn9. Removing residual wait changes none of these thresholds. The four-step control gains no pre-release reserve. Keep pacing unchanged and repeat on an idle host before drawing conclusions about live latency.

###### Recorded four-step presentation control

Run the following on each moving-operator visit before comparing it with
a new idle-host capture.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py --recorded-control "$trial"
```

This reads the linked Chromium displays and recorded camera phases.
It verifies the trace, network profile, client and regional log against
the visit receipts. It can measure historical presentation timing when
the current walker differs from the served code. It does not recompute
collision sweeps or establish the travel limit on its own. For a new
capture also run `--travel-limits TRIAL MANIFEST WASM` with the matching
sources and compare its `four_step_control` fields. Preserve the served
walker and prediction files when archiving a capture.

Include every image from the first projected draw through the last open
draw, including camera correction. Count only post-join draws as possible
reserve images. Report nearest-rank p50 and p95 of Chromium swap durations.
If any duration is missing, report its index and withhold the percentiles.
Count definite and possible presentations before key release separately,
requiring more than 0.1 mm of reserve shift and a strictly negative
release-relative presentation time at the corresponding bound.

| Visit | Images | Swap p50 / p95 / max (ms) | Join / last open | Open after join | Definite shifts | Visible before release (definite / possible) |
| --- | ---: | --- | --- | ---: | ---: | --- |
| 6rmZn9 | 16 | 74.422 / 152.457 / 152.457 | 139 / 137 | 0 | 0 | 0 / 0 |
| aWLTll | 13 | 81.673 / 125.076 / 125.076 | 151 / 148 | 0 | 0 | 0 / 0 |
| OKZ4cz | 23 | 46.154 / 93.790 / 126.531 | 188 / 199 | 11 | 4 | 0 / 0 |

All 52 swap durations were available. The first draw, join, last open
draw and each reserve window matched the archived four-step reports.
On OKZ4cz, draw 189 began swapping 16.19–16.57 ms before release and
appeared 27.81–28.19 ms after it. These bounds use individual presentation
links, before tightening the common clock over the restart chain.
The other two visits still fail strict live restart. Keep them as timing
controls only. The current walker hash differs from the archived one.
No new idle-host result is claimed.

###### Current four-step control under load

COo2q5 used the OKZ4cz server and manifest, current route and SDK,
two software Chromium clients and an isolated S5 WebTransport network.
The host was busy before launch (58–69% CPU idle in the three one-second
samples). Keep this run separate from the requested idle-host repeat.
An earlier attempt stopped before walking because the frame timeline was
missing. Set the following options for the moving-operator trial, using
a new output directory for each run.

```sh
export OSAGE_DOOR_CLOCK=frame OSAGE_DOOR_DEFER_REPEATS=1 OSAGE_DOOR_IDLE_MODE=confirmed
export OSAGE_DOOR_SINGLE_NEUTRAL=1 OSAGE_DOOR_TIMELINE=frames OSAGE_DOOR_PAGE_WORK=1
export OSAGE_DOOR_RESUME_AT=0 OSAGE_DOOR_TURN_MS=0 OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE=1
export OSAGE_DOOR_PRIVATE_DRAW=frame OSAGE_DOOR_MOTION_QUALITY=motion
export OSAGE_DOOR_RESTART_RESERVE=2 OSAGE_DOOR_APPROACH_RESERVE=2 OSAGE_DOOR_REUSE_CLOSED=1
export OSAGE_DOOR_HOLD_CLOSED=preview OSAGE_DOOR_FROZEN_MS=33 OSAGE_DOOR_MOTION_HOLD=key
export OSAGE_DOOR_AA=off OSAGE_S5_APPROACH_MS=90000 OSAGE_TRACE_MIRROR_SOURCE=paris.door/1
export RUST_LOG=info,osage_input_timing=trace,osage_mirror_queue=trace,osage_datagram_queue=trace,osage_door_motion=trace,osage_server::gateway=info
w=worlds/ville-paris
trial="$out/trial"
vmstat 1 4 > "$out/host-before.txt"
nice -n 10 python3 "$w/check-courtyard-door.py" "$PWD" "$server" "$manifest" "$trial" \
  --collision page --s5 webtransport --walk-admission-hint --private-opening \
  --moving-operator --operator-quality default
vmstat 1 4 > "$out/host-after.txt"
python3 "$w/check-door-walk-bytes.py" "$trial" "$trial/walk-bytes.json"
python3 "$w/check-door-network-trace.py" "$manifest" "$trial" "$trial/positions-and-latency.json"
python3 "$w/check-door-reconciliation.py" "$trial"
p="$w/check-door-notice-draws.py"
python3 "$p" --archive-control "$trial" "$out/control" > "$out/receipt.json"
python3 "$p" --recorded-control "$trial" > "$out/recorded.json"
python3 "$p" --observed "$trial" > "$out/observed.json"
python3 "$p" --travel-limits "$trial" "$manifest" "$wasm" > "$out/current.json"
python3 "$p" --travel-limits "$trial" "$manifest" "$wasm" "$out/control" > "$out/archive.json"
cmp "$out/current.json" "$out/archive.json"
```

Archive under the checkout so Node can resolve local packages. Only use
trusted local archives. The optional fourth path runs JavaScript from that
directory. The receipt binds seven served modules to the network report
and records five analysis modules. The Python reducer, Node dependencies,
manifest and motion Wasm remain external. Preserve the environment and
the matching assets separately. Both replays produced byte-identical
reports. The independent observed control matched every reserve window
in the four-step replay. The strict observation and reconciliation checks
passed. Each crossing had 66 acknowledged movement inputs, each within
0.1 mm of the corresponding regional substep. Both observers crossed
before reclosure and both clients confirmed closed revision 4.

Draws 133–150 had 18 linked swaps, p50 60.022 ms and p95 118.934 ms.
The camera joined on 148. Both remaining open draws began after release
and had zero reserve shift. The four-step camera missed 60 of 80 recovery
samples with 53.67 cm p95 error and a 9.33 cm maximum jump. In the
offline projection-only replay, five steps joined on 142 and draw 143
showed a reserve 51.43–51.79 ms before release. Misses fell to 56–57,
p95 error to 48.99 cm and the maximum jump increased to 11.67 cm.
Raising only the return limit never produced a definite pre-release
reserve through 16 steps. Keep the four-step setting pending the idle
repeat.

###### Matched four-step controls

Repeat the moving-operator procedure above under lighter load. Keep both
trusted local archives and run the comparison in chronological order.

```sh
python3 "$p" --compare-controls "$manifest" "$wasm" "$loaded" "$lighter"
```

The comparison checks the served and archived sources, browser, render
settings and network inputs. It excludes the since-boot row of each
vmstat capture. CPU idle samples bracket the trials and cannot establish
isolation during rendering.

| Measurement | COo2q5 | B3R4UU |
| --- | ---: | ---: |
| CPU idle before (%) | 58, 60, 69 | 77, 80, 79 |
| CPU idle after (%) | 70, 69, 66 | 85, 76, 80 |
| Acknowledgements per crossing | 66, 66 | 61, 61 |
| First draw / join / last open | 133 / 148 / 150 | 160 / 170 / 182 |
| Linked swaps | 18 | 23 |
| Swap p50 / p95 (ms) | 60.022 / 118.934 | 58.704 / 101.263 |
| Reserves shown before release | 0 | 1 |
| First reserve gap (cm) | 0 | 7.00 |
| Behind by over 10 cm in first 800 ms | 43/48 | 48/48 |
| Error p95 in first 800 ms (cm) | 53.67 | 28.00 |

Both visits reached closed revision 4 after both crossings. All 254
acknowledged positions matched their numbered regional substeps within
0.1 mm. In B3R4UU draw 171 appeared 26.66–27.02 ms before release.
The smaller tail error coincided with more misses in the common window.
The full recovery windows differ in length (60/80 and 69/69 misses).
Keep pacing unchanged. Repeat on an idle host before attributing the
change to load.

###### Presentation delay at restart

For a new control, start `vmstat -t 1 > "$out/host-during.txt" &` just
before the browser trial. Save its PID with `monitor=$!` and stop it
with `kill "$monitor"` after the trial. Run the comparison in the same
time zone. The optional monitor records system-wide activity, including
the clients and server. Skip the since-boot row and keep every interval
that could intersect the 800 ms restart window given the one-second
timestamp precision. A missing capture leaves the field null.

The observed and paired reports compare the same 48 regional targets
with the same linked feet held from presentation or, optimistically,
from draw completion. A recovery changes a displayed miss to a hit at
completion. A regression changes a displayed hit to a miss. Keep errors
of exactly 10 cm inside the target. Count any sample whose bounds straddle
the threshold in either schedule as uncertain. The comparison preserves
the recorded inputs, frame order and positions. It cannot predict how a
different presentation schedule would affect later inputs.

UFiBxs repeated the same two-client S5 crossing. Both clients confirmed
closed revision 4 and the position check covered 69 and 68 acknowledgements.
The current and archived travel replays agreed byte for byte. CPU idle
was 82, 83, 79% before and 76, 81, 82% after. The two intervals that
could overlap restart recorded only 1 and 2% idle. These measurements
include both software renderers. They do not isolate background load.

Draws 167–191 had 25 linked swaps (median 42.563 ms, p95 69.347 ms).
The camera joined on 182. Two reserve draws appeared before release,
the first 85.95–86.32 ms early. Compare the observed and completion
schedules within each visit, using the same 10 cm target.

| Visit | Display misses | Completion misses | Both miss | Both hit | Recovered | Regressed | Uncertain | p95 cm, display → completion |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| COo2q5 | 43 | 39 | 39 | 5 | 4 | 0 | 0 | 53.67 → 32.67 |
| B3R4UU | 48 | 5–6 | 5 | 0 | 42 | 0 | 1 | 28.00 → 11.07 |
| UFiBxs | 38–39 | 14–15 | 14 | 9 | 23 | 0 | 2 | 25.68 → 16.35 |

Even immediate presentation of the recorded feet exceeds the allowance
of two misses in all three visits. Starting at the recorded foot, the
necessary peak travel per linked frame for 46 hits at completion was at
least 11.24, 10.40 and 6.66 cm respectively. Only the last bound fits the
four-step budget of 9.33 cm. A lower bound cannot establish feasibility.
Next replay UFiBxs at completion with the same four-step limit and vary
the point where projection starts. Check both the initial delay and
the return to ordinary walking before considering a pacing change.

###### Earlier first projection at four steps

Run `--compare-controls` with B3R4UU followed by UFiBxs. Read
`visits[1].projection_start`. The archived preview replay checks the
four-step target against the independent walker. The travel replay
checks the recorded path and join. Exclude a callback shift if a step
or acknowledgement completes between observation and callback, as in
B3R4UU. UFiBxs observed the opening after draw 166 finished. The first
private notice arrived after draw 167 completed. Keep all linked feet,
the 60 Hz regional grid, later completion times and join unchanged.
Assume immediate presentation throughout this diagnostic.

| Draw 167 schedule | Advance (ms) | Misses out of 48 | Definite recoveries |
| --- | ---: | ---: | ---: |
| Recorded completion | 0 | 14–15 | 0 |
| Start on panel observation | 6.1 | 14–15 | 0 |
| Also make path construction free | 30.7 | 12–14 | 1 |
| Make the whole first draw free | 77.1 | 10–11 | 4 |

The last two rows are optimistic timing experiments. All 14–15 recorded
misses were behind before the join. The two samples after the join hit.
For 37 samples the second draw had certainly completed. Changing only
the first completion cannot affect their 8–9 misses. All of these fall
on draws 173–175, including uncertain boundaries at samples 25 and 27
(zero based). Both possible draws miss at sample 25.

Draws 169–173 held path index 17, the private notice tail 5478 minus
base 5461. By draw 172 the ordinary acknowledgement already admitted
through 5485. Draw 174 reached index 24. Next test how much of this
interval can be recovered using only the ordinary pose available at
each callback, retaining the four-step travel cap and collision sweep.
Keep the live pacing unchanged.

###### Ordinary admission at four steps

Run the following command separately for COo2q5, B3R4UU and UFiBxs.
It uses current analysis scripts and checks the recorded motion modules,
manifest, Wasm, trace, position receipt and network inputs.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py \
  --admission-travel "$trial" "$manifest" "$wasm" > "$out/admission.json"
```

Reconstruct the projected path from the frozen commands and the open
panel. Use the latest accepted pose by ordinal that finished before each
callback. Admission limits how far a command may be targeted. The region
may still be waiting to apply it. Keep the existing private opening
target whenever it leads the ordinary pose. Test one to eight additional
target indices up to the ordinary admission limit, then the full limit
(`tail`). Sweep the independent capsule by at most four steps on each
draw. Check the original target, the foot within 0.1 mm, the return draw
and all control sample errors. Keep presentation times fixed.

| Visit | Completion misses, control → tail | Display misses, control → tail | Display p95 cm, control → tail | Join |
| --- | ---: | ---: | ---: | ---: |
| COo2q5 | 39 → 39 | 43 → 43 | 53.67 → 53.66 | 148 |
| B3R4UU | 5–6 → 5–6 | 48 → 44 | 28.00 → 28.00 | 170 |
| UFiBxs | 14–15 → 6 | 38–39 → 29–31 | 25.68 → 23.33 | 182 |

All rows use the first 48 regional samples. COo2q5 joined after the
window. No candidate changed the join, produced a definite regression
across the threshold or missed ahead on these visits. On UFiBxs the
tail changed indices 17 to 24 for draws 172 and 173, retained 24 for
174 and changed 26 to 28 for 175. Eight displayed samples definitely
recovered. Two remain uncertain.

For UFiBxs also vary the completion of draw 167 alone under immediate
presentation. Test whole milliseconds after observing the panel through
the recorded completion. Use the last integer in each interval of
unchanged sample ownership and check ties. With five or more extra
target indices, 13 ms is the largest tested delay with at most two
misses at both clock bounds. The optimistic bound allows 15 ms. Three
or four extra indices pass only optimistically. The recorded delay was
77.1 ms, including 24.6 ms of path construction. Removing that work and
callback wait still leaves 4–5 misses with the full tail. This diagnostic
does not measure a live speedup. Keep pacing unchanged. Next separate
the cost of building the first four collision steps from the rest of the
path and measure the remaining first draw work against 13 ms.

###### First four collision steps and remaining draw work

Repeat the moving-operator trial with `OSAGE_DOOR_PATH=prefix` after a
full construction control. Keep the two software clients, S5 profile,
motion quality, 33 ms preview interval and four-step travel cap. After
the trace, byte and position checks, run the following commands.

```sh
python3 "$p" --compare-path "$manifest" "$wasm" "$full/trial" "$prefix/trial"
for root in "$full" "$prefix"; do
  node "$w/visit/route/check-walk-starts.mjs" "$manifest" "$wasm" "$root/trial" --opening-cost
  python3 "$p" --admission-travel "$root/trial" "$manifest" "$wasm"
done
```

The observation-to-completion budget includes any path work in the
notice handler exactly once. The initial path interval includes setup
and prediction. The full visit has no separate timestamp for step four.

| Browser measurement (ms) | UFiBxs, full | e7h1pU, prefix |
| --- | ---: | ---: |
| Wait for callback | 6.1 | 5.2 |
| Initial path | 24.6 (41 steps) | 2.8 (4 steps) |
| Other preparation | 9.2 | 5.2 |
| Before render | 19.4 | 11.1 |
| Renderer call | 17.7 | 21.3 |
| After render | 0.1 | 0.2 |
| Total to completion | 77.1 | 45.8 |
| Remaining with free wait and path | 46.4 | 37.8 |

The prefix computed 30 more steps in six batches taking 29.9 ms.
All 34 positions matched independent collision replay within 0.1 mm.
Both clients confirmed closed revision 4 and the current and archived
travel reports matched byte for byte. The three CPU idle readings
potentially overlapping restart were all 0%. This was a loaded trial.

The Node check reuses the same captured commands within each pair,
alternates the order, drops four warm-up pairs and retains twenty.
It checks every position after extending each prefix to the frozen head.
Median full / first four / remaining times were 11.63 / 1.47 / 10.67 ms
on UFiBxs and 4.84 / 0.74 / 4.07 ms on e7h1pU. Initial prefix work was
shorter in all 40 pairs. These timings exclude walker creation, memory
overhead, camera sweeps and rendering. The browser visits have different
queue lengths and callback schedules.

The 13 ms reference came from UFiBxs with an advanced admission target
and immediate presentation. On e7h1pU even free first-draw work left
15–17 misses at completion. Recorded presentation missed 44 of 48
samples with 42.00 cm p95 error. Aiming at the ordinary admission tail
changed neither miss count. At completion the anchored travel bound
requires at least 10.00 cm per linked frame against 9.33 cm available.
Twelve definite misses fall on draws 137–138. The next callback after
137 waited 116.0 ms and draw 138 took 53.4 ms including 10.6 ms for
eight new path steps. Next isolate that callback delay and measure how
much of it is available for earlier work. Keep full construction and
pacing unchanged pending an idle repeat.

###### Deferred path work between callbacks

Use the e7h1pU incremental visit after the position and byte checks.

```sh
python3 "$p" --path-slots "$trial" "$manifest" "$wasm"
node "$w/visit/route/check-walk-starts.mjs" "$manifest" "$wasm" "$trial" --opening-cost
```

The gap from completion of draw 137 to entry of draw 138 was 116.0 ms.
Chromium linked request 845 to the next callback with no intervening
holds. The request took 115.814 ms to fire, including 0.283 ms before
the previous callback returned. The 115.531 ms between callbacks splits
as follows.

| Main thread measurement | ms |
| --- | ---: |
| Thread CPU in 32 fully timed tasks | 34.578 |
| Elapsed time outside thread CPU within those tasks | 39.130 |
| Remaining task coverage including boundary fragments | 2.829 |
| No recorded RunTask coverage | 38.994 |

Task coverage counts nested intervals once. Four acknowledgement
handlers replayed 12, 10, 8 and 6 steps in 21.7 ms combined. Their
durations overlap the table. The trace cannot distinguish descheduling
from blocking or guarantee CPU availability between tasks.

For each deferred path batch start after the previous frame and the
first accepted ordinary pose admitting its last command. End at the
next callback. Exclude main-thread tasks, walking calls, acknowledgements
and page long tasks. Use one clock offset for all Chromium tasks and
check every integer microsecond in the measured uncertainty range.
For conservative gaps expand tasks by the spread at both ends.

Acknowledgement 5483 admitted command 5493 at +15.7 ms after completion
of draw 137. Draw 138 extended the path from index 24 to 32 in 10.6 ms.
The longest gap across offsets within ±183 µs was 9.845 ms. Seven
conservative gaps totalled 35.775 ms with a maximum of 9.479 ms.
The full batch fits none. The two largest gaps in chronological order
can hold two parts of the measured total if the first takes between
2.677 and 9.479 ms. Draw 133 lacked an ordinary admission covering the
target before entry. The four other deferred batches had no continuous
fit either.

The Node check now also replays each recorded extension in chunks of
at most four steps. All positions matched the independent frozen path
within 0.1 mm. Over 20 retained repetitions the two draw 138 chunks
took median times of 0.515 and 0.522 ms in Node. Browser scheduling
and execution time remain unmeasured for the split. Next test an
opt-in idle callback that extends only the admitted prefix by at most
four steps, rechecks the live opening before work and retains synchronous
completion on demand. Keep camera targets and pacing unchanged.

###### Idle construction of admitted path steps

Run the moving-operator procedure with `OSAGE_DOOR_PATH=idle` and then
`OSAGE_DOOR_PATH=prefix` using the same served modules. The idle arm
uses the prefix walker. After an accepted pose it requests one idle
callback if ordinary admission extends past the built path. There is
no timeout. Recheck the grant, page visibility, graphics state, predictor,
panel, drainage, frozen head and latest pose before use. A callback with
at least 6 ms remaining may extend the path by at most four admitted
steps. This threshold is an experimental scheduling hint. It does not
guarantee that the batch finishes in time.

Coalesce requests while a callback is pending. Recheck the cursor after
a synchronous draw or a newer pose. Schedule another chunk only while
more admitted work remains. The ordinary draw still builds any missing
path immediately, including when idle callbacks are unavailable. The
target, movement cap and collision sweep stay unchanged.

```sh
python3 "$p" --compare-path "$manifest" "$wasm" "$idle/trial" "$prefix/trial"
node --test "$w/visit/route/check-walk-drain-view.mjs"
```

Check the idle callback counts separately from the computed steps.
A requested callback can expire unused at the end of the trace.
For each completed idle extension verify its interval, admission,
command count and feet against the independent collision replay.

El0rU4 (idle) and PrS3PK (prefix) both completed closed revision 4 with
two clients. The independent replays matched all 37 and 30 constructed
steps respectively. Current and archived travel reports agreed byte
for byte for each visit. The restart sample clock is checked in integer
microseconds, matching the browser rounding of the first step. El0rU4
had a tie at the next event that differed by less than a microsecond
when converted back to floating point milliseconds.

| Measurement | El0rU4 | PrS3PK |
| --- | ---: | ---: |
| CPU idle near restart (%) | 1, 1, 1 | 0, 0, 0 |
| First callback wait (ms) | 1.0 | 135.0 |
| Observation to first completion (ms) | 34.7 | 186.1 |
| First 800 ms misses at completion | 2/48 | 33/48 |
| First 800 ms misses at presentation | 35/48 | 42/48 |
| Presentation p95 error (cm) | 19.24 | 41.99 |
| Join / last open draw | 185 / 195 | 141 / 141 |

One idle request was still pending when recording ended. No path steps
ran in an idle callback. The difference in misses cannot be attributed
to idle work. A separate light Chromium check with the test capsule
executed three real idle callbacks and extended from index 4 to 8, 12
and 14, stopping at admission. This checks scheduling only.

El0rU4 passed strict observation with six reserve marks. PrS3PK failed
`--observed` with `incomplete live restart`. It joined on the last open
draw and recorded no reserve mark. Keep that failure separate from the
matched path comparison. Keep idle work opt-in. Next measure how much
time is available from the request to each synchronous extension and
whether a bounded earlier callback can avoid delaying an input or draw.

###### Pending idle request and ordered presentation

Run `--path-slots TRIAL MANIFEST WASM` on El0rU4. The idle request
following acknowledgement 5467 remained pending for eight synchronous
extensions. For each, intersect the final frame gap with the time after
both the request and ordinary admission. Exclude main-thread tasks,
walk activity and page long tasks. Use the measured cost of the exact
extension as an offline scheduling diagnostic. A real idle callback
may compute a different number of steps and has its own dispatch cost.

| Draw | Request to extension (ms) | Steps | Cost (ms) | Longest conservative gap (ms) |
| --- | ---: | ---: | ---: | ---: |
| 175 | 23.9 | 3 | 1.2 | 0 |
| 176 | 65.5 | 3 | 0.9 | 0 |
| 178 | 165.5 | 2 | 1.0 | 0 |
| 179 | 196.5 | 2 | 0.7 | 2.803 |
| 180 | 234.9 | 2 | 0.9 | 4.865 |
| 181 | 273.0 | 2 | 0.8 | 4.592 |
| 182 | 339.1 | 4 | 2.5 | 6.727 |
| 183 | 394.1 | 1 | 0.6 | 3.548 |

The first three extensions fit no common clock offset. Moving the last
five off their draws saves 5.5 ms in aggregate. Even making all eight
free (8.6 ms) while preserving each downstream delay changed no sample
classification. Both schedules retained 2/48 misses at completion and
35/48 at presentation. Keep the synchronous fallback.

The uncapped completion comparison can expose a changed foot before
restart. For the ordered replay preserve all displays that could precede
restart. Keep the recorded order and require spacing of one 60 Hz
interval or the recorded gap if shorter. Advance no image before
completion. The schedules below retain the original path work.

| Earliest presentation allowed | Misses out of 48 |
| --- | ---: |
| Recorded feedback | 35 |
| Start of swap | 10–11 |
| Start of compositor draw | 7–10 |
| Start of wait for compositor draw | 4–6 |
| Submission | 3 |
| Completion with previously queued images fixed | 3 |
| Completion including queued images after restart | 2 |

The last schedule advances queued draws 168 and 169 from +13.45 and
+57.73 ms to +1.19 and +17.86 ms. Samples 8 and 9 still miss on draw
171. With presentation at submission, sample 37 also misses on draw
181. Draw 182 finished at +601.78 ms and was submitted at +630.92 ms.
With downstream work free, sweep a common submission advance from 0
through 58 ms in whole milliseconds, respecting completion and ordering.
The first optimistic pass occurs at 14 ms and both error bounds pass
at 16 ms. These are replay bounds. Next inspect the 29.14 ms between
completion and submission of draw 182 and check whether earlier submission
can preserve the preceding compositor work.

###### Submission and prior compositor work

Use `--path-slots` on El0rU4 and inspect
`savings.submission_evidence`. For each remaining miss that changes
to a definite hit under the first passing common submission advance,
identify the new draw only when both clock bounds select the same
image. Keep the two earlier pending images in the evidence.

Sample 37 falls 616.667 ms after restart. Draw 182 finished at +601.780
and reached submission at +630.916 ms. The nominal 29.136 ms consists
of 2.281 ms to the walking mark, 0.167 ms to callback return and 26.688
ms from return to submission. Recorded main-thread tasks covered 15.559
ms of that last interval. A previous swap overlapped 26.096 of the
26.855 ms between mark and submission. These intervals overlap and
cannot establish why the compositor waited.

A 16 ms advance places submission after callback return and the
preceding submission, 0.405–2.944 ms before the sample. Two earlier
images would still be pending instead of the observed one. Preserving
their feedback makes the target impossible even with free downstream
work. Draw 181 appeared 29.915–32.453 ms after the sample.

Replay the serial compositor from the idle boundary before draw 172.
Keep all eleven images and their measured receipt, draw and swap costs.
Submitting at each walking mark and removing all residual waits still
leaves draw 182 late by 75.781–78.320 ms. With only swap durations
capped, the largest common cap that meets this sample at both clock
bounds is 4.107 ms. The optimistic cap is 6.646 ms. A tie can still
show the previous foot. The observed swaps ranged from 11.955 to
58.733 ms. These caps concern one sample under an optimistic schedule.
Next replay the complete 48-sample grid with serial compositor work
and check which earlier images constrain the result before changing
pacing or presentation.

###### Serial compositor replay across restart

On El0rU4, `--path-slots` now holds draw 167 fixed, then replays draws
168–187 in order. Submit at the walking mark, retain measured receipt
and compositor drawing time and cap each swap at the same integer
number of microseconds. Remove residual waits, keep queued images after
restart and separate presentations by at least the smaller of one
60 Hz interval and their recorded spacing. For each of 48 samples,
partition the cap range at both clock edges of every possible change
of visible draw. A tie admits either foot. Display times increase
monotonically with the cap, but errors can fall again. The optimistic
bound allows the better foot at each sample independently.

Even at zero swap cost, samples 8 and 9 (counting from zero) miss by
showing draw 171. At sample 10, draw 172 arrives between 1.165 ms early
and 1.374 ms late. Only the optimistic count meets the two-miss limit,
for caps of 0–1,164 µs. No cap guarantees it across the timing bounds.

Draw 172 extended the four-step prefix to step 14 (sequence 5479).
The private notice for restart 5466 covered through 5489 before ordinary
admission. Of the 72.8 ms before the callback, a contiguous 14.417 ms
remains free even after widening traced tasks by clock uncertainty.
The measured ten-step batch took 3.9 ms. Moving that whole cost off
draw 172 and advancing its mark equally gives the following sensitivity.

| Swap cap (µs) | Misses above 10 cm |
| --- | --- |
| 0–2,525 | 2 at both bounds (p95 9.34 cm) |
| 2,526–4,107 | 2–3 |
| 4,108–5,064 | 2–4 |

No larger cap passes even optimistically. The gap does not establish
that an idle callback would run, and the current idle handler uses
ordinary admission and at most four steps. The observed swaps already
exceed these budgets. Repeat on an idle host and measure actual
submission and swap costs before changing the live preparation path.

###### Submission after the animation callback

For El0rU4, inspect `savings.submission_delays_us` in the same
`--path-slots` report. Each mark on draws 168–187 fell within one
FireAnimationFrame on the page thread. Preserve submission order from
the anchor. Keep the hypothetical 3.9 ms advance on draw 172 and shift
its callback end with the mark. Replay again with the following delays
from each mark, still removing residual compositor waits.

| Submission schedule | Misses at zero swap | Passing swap cap across both bounds | Optimistic cap |
| --- | --- | --- | --- |
| At callback end | 2 | 0–2,350 µs | 0–4,889 µs |
| Recorded delay | 6 | none | none |
| At callback end on four selected draws | 2 | 0–2,350 µs | 0–4,889 µs |

With recorded submission delays, samples 8, 9, 13, 35, 37 and 38
miss at zero swap. For each, select the next draw after the earliest
possible visible image. This yields draws 172, 173, 181 and 182.
Their measured delays from callback end to submission were 2.100,
23.693, 39.270 and 26.688 ms respectively. The 175 µs remaining in
callback 172 explains the reduction from the mark-based 2,525 µs cap.

The four draws are selected retrospectively. This establishes neither
a scheduling rule nor a minimum set. At measured swap durations the
four-draw replay still misses 29–30 samples. Repeat on a quiet host,
checking the callback, recorded and targeted grids together. A missing
or ambiguous callback excludes the delay comparison.

###### Repeat with the same idle path code

Repeat the moving-operator procedure with `TMPDIR=/var/tmp` and
`OSAGE_DOOR_PATH=idle`. The first attempt (rauEQn) failed to persist
revision 1 with a disk quota error in the temporary filesystem.
Exclude it. In bJi3IY the three pre-launch CPU idle samples were 77%,
86% and 89%. These are startup conditions only. The two software
clients confirmed door 1035 through revision 4. The byte check counted
993,359 walking bytes in 3,890 browser writes. The position, reconciliation
and strict observation checks passed. Archived and current travel
reports matched byte for byte.

| Restart measurement | El0rU4 | bJi3IY |
| --- | ---: | ---: |
| Display misses above 10 cm out of 48 | 35 | 30 |
| Display p95 error | 19.24 cm | 27.99 cm |
| Completion misses | 2 | 2–3 |
| Zero swap, submit at mark, original path work | 2–3 | 4 |
| Zero swap, recorded submission delays, eligible early work | 6 | 9–10 |

All 40 steps in bJi3IY were built during draws. The single idle request
became stale. The first seven-step extension at draw 201 cost 2.4 ms
and the conservative contiguous gap after the notice was only 0.053 ms.
No early extension qualified. With immediate submission and zero swap,
samples 29, 32, 33 and 39 still miss on draws 207, 208 and 211.
No common swap cap met the two-miss target even optimistically.
Investigate the preparation and arrival of draws 208, 209 and 212
before changing the live presentation policy. The 2.350 ms result
from El0rU4 does not generalize to this repeat.

###### Arrival of the next draw after a zero-swap miss

Run `--path-slots` on bJi3IY and El0rU4 and inspect
`savings.successors`. Start from each possible image held at a missed
sample in `serial_grid.zero_swap_misses`. Group deadlines by the next
draw. Match the marks to page callbacks and count recorded task
coverage between callbacks. Keep the application clock bounds for
frame timestamps and include trace alignment uncertainty for marks.
The new reports in `bench/out/agent-roadmap/arrival-NtIKzr` and
`arrival-MZiO68` reproduce the earlier JSON results after removing
the new field.

| bJi3IY draw | Samples | Request to callback ms | Preparation ms | Of which path ms | Draw entry to renderer ms | Renderer ms | Tail ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 208 | 29 | 16.230 | 2.2 | 1.0 | 7.7 | 12.9 | 0.1 |
| 209 | 32, 33 | 37.170 | 2.2 | 1.2 | 10.8 | 5.9 | 0.7 |
| 212 | 39 | 26.838 | 4.1 | 1.1 | 9.1 | 33.1 | 0.1 |

All three requests came directly from the preceding draw. None
resized the buffer. Draw 209 followed a 36.780 ms gap between
callbacks. Recorded page tasks covered 16.508 ms, leaving 20.272 ms
unaccounted for. Two reconciliations replayed 16 and 14 steps in
9.1 ms combined. These measurements overlap. The trace cannot
establish that the uncovered interval was usable for page work.

Sample 32 precedes renderer entry by 0.256–2.604 ms. Even if the
page submitted at the start of frame 209 and there were no older
images, compositor receipt and drawing took 13.666 ms. That places
the earliest display 0.922–3.270 ms late. For sample 33 the mark
came 7.144–9.878 ms early, but the same downstream work leaves
the image 3.788–6.522 ms late. Draw 212 spent at least 16.483 ms
of its render call outside main-thread execution. The thread clock
alone cannot distinguish blocking from scheduling delays.

Replay only the selected draws with the named duration removed from
each mark. Keep later callbacks and feet fixed. Serialize compositor
work, submit at the resulting mark and sweep the common swap cap.
The intervals below give caps meeting the two-miss target at both
clock extremes on bJi3IY.

| Removed time | Misses at zero swap | Passing cap µs |
| --- | ---: | ---: |
| Preparation | 4 | None |
| Draw entry to renderer | 3 | None |
| Lower bound on renderer time off CPU | 3 | None |
| Entire renderer call | 1–2 | 0–1076 |
| Frame entry to renderer | 1–2 | 0–1238 |
| Frame entry to completion | 1 | 0–11076 |

Even removing all preparation leaves four misses. Removing the
measured lower bound on renderer time off CPU recovers sample 39
alone. In El0rU4 the same change leaves 2–3 misses. The successors
are selected after observing the errors and the zero-cost cases
are bounds. Keep live pacing unchanged.

### Receipt and compositor drawing after restart

On bJi3IY, draw 209 spent 0.862 ms in receipt and 12.804 ms in
compositor drawing. The recorded wait before drawing was 17.650 ms
and the swap took 31.680 ms. Recompute the wait when submitting at
the mark with zero swap. Draw 208 then finishes 38.176–40.910 ms
before sample 32. Even after reserving a refresh interval, the
earliest spacing allows presentation at least 21.510 ms before
sample 32. Neither constraint delays draw 209 in this replay.

Hold earlier images fixed and change only draw 209. Positive values
are milliseconds late across clock alignments.

| Cost removed | Sample 32 | Sample 33 |
| --- | ---: | ---: |
| None | 20.455 to 23.189 | 3.788 to 6.522 |
| Receipt | 19.593 to 22.327 | 2.926 to 5.660 |
| Drawing | 7.651 to 10.385 | −9.016 to −6.282 |
| Both | 6.789 to 9.523 | −9.878 to −7.144 |

Sample 32 already misses at the mark. Sample 33 would require at
least 6.522 ms saved to reach the latest alignment, plus a margin
to avoid a clock tie. Removing drawing on all three successors
and propagating the resulting display times recovers only sample
33 of 48. Samples 29, 32 and 39 still miss even with receipt also
removed. On El0rU4, removing drawing on both successors leaves
two misses and passes through a 2087 µs swap cap. Neither capture
justifies a pacing change. Measure the page work between draw
entry and renderer entry before choosing an optimization.

New motion-buffer captures record setup boundaries for each timed
draw. In `savings.successors.draws[].setup_ms`, `before_entry` spans
the draw timestamp through entry into the scene draw. Camera, audio,
conditions, tag and district intervals follow. Captures before
D-1168 include motion resolution changes in the final interval
up to renderer entry. From D-1168 they are in the conditions
interval, before detail selection. Use total setup time when
comparing captures from either side of that change. These are
wall times including instrumentation and possible scheduling gaps.
The two archived visits above predate these probes.

### District animation during restart

Use the moving operator procedure above with the idle path. Read
`savings.restart_setup` from the path slots report. This includes
the image before the restart and the first frame finishing beyond
the window, so the sum of setup times is not a percentage of the
800 ms interval. In the first instrumented run (2kLRt0) all 228
frames recorded setup boundaries. Across draws 162–179 the district
step accounted for 166.0 of 167.9 ms. Its median was 6.55 ms and
the peak of 27.6 ms occurred on the last boundary image. Displayed
positions exceeded 10 cm on 36–37 of 48 samples.

Set `OSAGE_DOOR_ANIMATION=far-20hz-offscreen` to enable the existing
passer animation experiment on the walking page. Leave it unset
for the control. Keep the operator unchanged. Check the URL selection
in `animationMode` and compare `restart_setup.rig_work` by role.
A passer outside the frustum or beyond the distance threshold can
still require an update. Count actual zero-evaluation draws separately
from eligible ones. The initial 2kLRt0 capture predates these counters.

Uk2rFl used the experimental cadence. Across 17 draws (158–174),
all 544 passer appearances were eligible. The mixer skipped 64
and performed 509 evaluations, including 29 extra evaluations at
transitions. The player received all 17 evaluations. The district
median was 7.7 ms and the peak was 31.3 ms. The displayed score
missed 45 of 48 samples. The following control (EaYOm0) recorded
177 player evaluations in 177 draws and 5648 passer evaluations
for 5648 appearances. It had no live restart markers and failed
the strict observation check. Exclude it from timing comparisons.

The [rig replay](route/sport.md#experimental-distant-passer-skeleton-cadence)
isolates a deferred frame followed by a speed change in the same
clip. This can remove a second pose evaluation without changing the
integrated phase. The Uk2rFl counters combine speed and clip changes,
so 29 is only an upper bound on the number removable in this window.

The next scheduled visit (lMLS9e) combined same-clip speed changes.
Both browsers served district module `c94ff4572e81` (SHA-256 prefix).
It passed the strict observation check. The current and archived
travel reports matched. Draws 154–168 contained 480 eligible passer
appearances, 53 deferrals and 454 evaluations. All 15 player poses
were evaluated. The district median was 9.6 ms and its peak was
34.2 ms. The displayed score missed 44 of 48 samples. The 27
extra pose evaluations now arise on clip changes, when the old
action is evaluated immediately before being stopped. The new
switch replay stops that action before advancing the mixer clock.

For timed captures with counters, the path slots report now verifies
the logged district script against the network receipt and records
its digest in `restart_setup.district_sha256`. Compare this field
when the animation code differs between runs. The replay archive
does not include the district module.

Both clients in y09Ers loaded the updated district module
(`1eb55ee2f7e1`). The observer recorded 152 draws and exactly one
player pose on each. Across 4857 passer appearances, 4807 were
eligible and 298 deferred. The remaining 4559 appearances required
exactly 4559 pose evaluations. The equality held on every draw.
In the ten draws bracketing restart no passer pose was deferred.
The join was at draw 129, after the last open draw (128). As in
EaYOm0 (join and last open both 150), no open draw after the join
was available for a live restart mark. The strict check failed
with `incomplete live restart`. Keep these counters separate from
timing evidence. Neither this run nor the deterministic rig test
establishes a presentation gain.

Next compare frame intervals against the 50 ms animation deadline
on fully marked visits. An eligible passer cannot skip a pose once
the next update is due. Keep the existing opt-in and player cadence.

#### Draw spacing and the 50 ms passer deadline

The district clock read lies between the tag and district completion
stamps. For two consecutive draws, subtract the previous district
end from the current tag end for a lower bound. Subtract the previous
tag end from the current district end for an upper bound. Leave
0.001 ms around the threshold for timestamp conversion. Include the
preceding draw when bounding the first interval. Treat an absent
predecessor separately. An interval below 50 ms does not guarantee
a deferral because the last evaluation can predate the previous draw.

| Strictly observed run | Above 50 ms | Below 50 ms | Uncertain | Deferred above 50 ms |
| --- | ---: | ---: | ---: | ---: |
| Uk2rFl | 10 | 2 | 5 | 0 / 320 |
| lMLS9e | 11 | 1 | 3 | 0 / 352 |

The deadline already required an update on at least 21 of 32 draws.
All 117 deferrals fell in shorter or ambiguous intervals. The
experiments used different animation implementations and callback
schedules. These counts do not estimate a speedup. Next measure
the cost of applying joint transforms separately from the other
district work when all nearby animation updates are due.

#### Active pose evaluation and clip changes

Repeat the scheduled idle-path trial with the offscreen animation
option. Inspect `savings.restart_setup.district_intervals.due`.
The observer times each active mixer update on the page clock.
The `players` and `passers` durations sum to `active`. The time
outside active updates (`other`) includes clip changes (`switch`)
and the remaining district work (`residual`). Clip changes include
initial activation and any advance of the inactive mixer clock.
Measure wall time, including possible interruptions and the cost
of instrumentation. Short updates can round to zero.

The first timing probe (uvWyXj) joined at draw 164 after the last
open draw at 160. It failed the strict restart check. The next visit
(gaGgbO) passed with join 130 and last open draw 131. Both clients
used district module `60dff0e1c880`. The current and archived travel
reports matched. Of 13 draws around restart, 11 exceeded the 50 ms
deadline. All 349 eligible passer poses on those draws were due.
The district took 204.0 ms in total. Active updates accounted for
79.5 ms (78.5 passers and 1.0 player), 136 clip changes took 98.7 ms
and the remaining work took 25.8 ms. The displayed score missed
44 of 48 samples. The [rig replay](route/sport.md#experimental-distant-passer-skeleton-cadence)
tests whether keeping joint bindings active during immediate clip
changes preserves the pose and avoids intermediate writes.

With shared bindings retained (cCiquH, module `e86c3c43efcd`), both
clients confirmed door 1035 through revision 4. Join 169 preceded
the final open draw 173. The strict check passed and archived travel
matched the current replay. Across draws 149–164, 12 intervals
exceeded 50 ms. All 378 eligible passer poses on those draws were
due. Of 104.4 ms in the district, 73.0 ms were active updates (71.1
passers and 1.9 player), 11.9 ms were 133 clip activations and
19.5 ms remained. The mean per activation was 0.089 ms compared
with 0.726 ms in gaGgbO. The visits had different schedules and
host load. They do not establish an end-to-end gain. The displayed
score missed 46 of 48 samples, above the two-miss limit.

Both visits predate forwarding the injected test clock to pose
receipt. The browser uses the page performance clock for both.
The deterministic replay separately checks refreshed and expired
motion. Next measure how often active passer poses share a clip
and phase before attempting reuse.

#### Exact pose matches in one draw

Use the same scheduled offscreen trial and inspect
`savings.restart_setup.clips` and `district_intervals.due.clips`
inside that setup. The observer records the action time in seconds
after each active mixer update. Keep players separate. Within each
draw, count updates after the first with identical clip, unrounded
action time and body variant. Count matches ignoring body type
separately. Do not carry a pose from one draw to the next. The
reported duration of repeated updates does not account for copying
joint transforms, updating mixer state or checking compatibility.

The first visit (oZru0O) joined at draw 150 after the last open
draw 147, so it failed the strict restart check. In the hypothetical
replay removing all callback work from selected successors, display
142 no longer covered the final sample. Include the unchanged
successor 143 for that case only. The 48-sample window, measured
controls and pose statistics on draws 131–142 stay fixed.

Read `all_draw_poses` separately from the restart summary. Its counts
cover all recorded draws. Check the original network trace, role
totals and each frame's setup boundaries. The next visit GfrIRs
also missed the strict restart check (join 126, last open 123).
Keep both runs outside the comparison of restart timings.

| Trial | Draws | Idle passer evaluations | Repeated idle | Walking passer evaluations | Repeated walking |
| --- | ---: | ---: | ---: | ---: | ---: |
| oZru0O | 168 | 2861 | 37 | 2037 | 0 |
| GfrIRs | 149 | 2475 | 3 | 2079 | 0 |
| EYEuo3 | 208 | 3481 | 0 | 2533 | 0 |

All three used district script `2cbc483a976b`. Ignoring body variant
added no matches. There were no jogging passer evaluations. EYEuo3
passed the strict observation check, joined at 160 and stayed open
through 173. Both clients confirmed door 1035 through revision 4,
and the archived and current travel reports matched. The 14 draws
bracketing restart (145–158) spent 66.8 ms on 217 idle passer updates
and 29.4 ms on 194 walking updates. The player received all 14
updates. Displayed positions missed 46 of 48 samples.

Do not cache complete poses on this evidence. Instead, test whether
the joint tracks of each clip can share one interval search while
retaining each character's own action time.

### Shared interval playback on the private walker

Repeat the private frame experiment with both
`OSAGE_DOOR_ANIMATION=far-20hz-offscreen` and
`OSAGE_DOOR_POSES=shared`. See the [joint replay](route/sport.md#applying-poses-to-the-skeleton)
for the reference poses and the binding requirements. Check the
served renderer and joint player against the asset receipt.
The observer counts actual shared evaluations and reports any
remaining passer evaluations separately.

On 2026-12-16, IL1DHn loaded district script `b14752a9a63d` and
joint player `f2fc38ba7bbd`. All 4673 passer evaluations used the
joint player across 158 draws. All 158 player evaluations used
the mixer. Both clients confirmed door 1035 through closed revision
4. The strict check passed with join 127 and last open 129. Current
and archived travel reports matched.

| SwiftShader visit | Restart draws | Passer evaluations | Passer pose ms | District ms | Display misses out of 48 |
| --- | --- | ---: | ---: | ---: | ---: |
| EYEuo3 mixer | 145–158 | 411 | 96.2 | 152.8 | 46 |
| IL1DHn shared | 111–124 | 448 | 67.2 | 83.1 | 44 |

IL1DHn spent 37.2 ms on 214 idle passer poses and 30.0 ms on
234 walking poses. The district totals include work outside the
pose calls. The earlier reference used different renderer bytes,
deferred 35 draws of individual passers and ran under different
host load. IL1DHn deferred none during restart. The two visits
cannot isolate a causal gain. The displayed p95 error remained
between 0.443 and 0.467 m with shared playback. Keep it opt-in
and alternate control and shared visits using the same build.

### Alternating playback on one build

Use the parent of each trial folder, in time order. Capture
`vmstat -t 1` in each root's `host-during.txt` for the duration
of the visit. Keep the three interval samples before and after.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py --compare-poses \
  "$manifest" "$wasm" "$shared_first" "$mixer" "$shared_last"
```

On 2026-12-16, all three Chromium SwiftShader visits passed the
strict restart check. The scorer matched 104 common served assets,
the motion settings, browser, server, scene manifest and probe.
The two shared visits loaded the same additional joint module.
The two monitored restarts had similar CPU idle samples, even
though the host was much quieter before and after each visit.
There is no concurrent CPU sample for IL1DHn.

| Visit | Playback | CPU idle near restart (%) | Restart draws | Passer poses | µs per pose | District ms per draw | Display misses / 48 | Display p95 (m) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| IL1DHn | Shared | unavailable | 14 | 448 | 150.0 | 5.94 | 44 | 0.443–0.467 |
| ME1J49 | Mixer | 1, 0, 0 | 13 | 384 | 232.3 | 10.38 | 43 | 0.560 |
| 6OMWm8 | Shared | 1, 0, 1 | 18 | 522 | 120.7 | 4.13 | 42 | 0.327–0.350 |

The monitored mixer visit spent 47.8 ms on 159 idle poses and
41.4 ms on 225 walking poses. The following shared visit spent
43.7 ms on 282 idle poses and 19.3 ms on 240 walking poses.
The observed costs were lower within each clip. The number of
draws, clip mix and host scheduling varied. Keep shared playback
optional pending a repeatable improvement in displayed positions.

The `free_passer_poses` diagnostic retains foot positions, the
anchor display, callback arrivals, player animation, switch
costs and compositor receipt and drawing. Start from the serial
immediate-submission replay with zero swap time. Advance each
subsequent mark by its measured active passer cost, leaving at
least one microsecond after the preceding recorded mark.

| Visit | Serial misses | With free passer poses | With all successor callback work removed instead |
| --- | ---: | ---: | ---: |
| IL1DHn | 26–27 | 23–26 | 15–16 |
| ME1J49 | 34 | 33 | 30 |
| 6OMWm8 | 11–12 | 9–12 | 4 |

The last column is the independent `successors.start_to_completion`
replay. Neither intervention reaches the two-miss target. No tested
swap cap passed with free passer poses. Next isolate the delay
between the previous callback ending and the next callback starting
on the remaining missed samples. Keep measured input availability
when considering any earlier draw.

### Input availability between callbacks

Repeat the [alternating comparison](#alternating-playback-on-one-build).
Read `successor_windows` and `post_input_path` for each visit.
Group all missed zero-swap deadlines by their successor draw,
including both possible successors at clock ties. All 21 successors
had a matched animation request with no intervening held callback.

For each gap between the previous callback returning and the next
one firing, take the union of main-thread RunTask spans. Locate
the completion of the last recorded predictor event for the next
draw. Include ignored acknowledgements to preserve the entire event
sequence. Round the latest plausible completion upwards in Chromium
time. Intersect the remaining interval with the gap and subtract
task spans. The last column is a maximum over individual intervals.
All other times are sums in milliseconds.

| Visit | Draws | Gap | In tasks | After final event | Uncovered after event | Longest uninterrupted |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| IL1DHn | 8 | 441.283 | 306.131 | 19.317 | 3.215 | 1.696 |
| ME1J49 | 7 | 422.346 | 329.122 | 93.566 | 63.530 | 14.452 |
| 6OMWm8 | 6 | 327.199 | 177.751 | 143.174 | 104.058 | 19.150 |

No uninterrupted interval covered its own measured callback duration.
Uncovered time can include scheduler delays. Earlier projections
might use fewer events and a different time. This test preserves
the recorded history and cannot establish the earliest usable pose.

Move only the draw-time path batch when it fits one such interval.
Keep other work and the recorded foot fixed. No batch fit in IL1DHn.
ME1J49 admitted 18.8 ms across draws 150, 151 and 154. Its serial
zero-swap misses went from 34 to 33. In 6OMWm8, 9.5 ms fit across
155, 157 and 159. Misses went from 11–12 to 10–12. No swap cap
passed. Keep the existing path scheduler.

The separate reconciliation spans between recorded walk frames
accounted for 306, 400 and 286 replayed steps, taking 101.9,
119.0 and 42.8 ms respectively. These spans overlap task work.
Do not add them to the gap totals. Next inspect consecutive
acknowledgements for repeated simulation of the same sequence
numbers. Check for intervening steps, draws and door revisions
before estimating any avoidable work.

### Adjacent acknowledgements and repeated steps

Read `replay_overlap` in the same three `--compare-poses` visits.
Use the exact ordinal intervals from the successor draws. Split
on a draw, new step, ignored acknowledgement, empty batch, changed
predictor identity or changed live panel. Join every replay step
to its original input by realm, generation, session, actor and
sequence. Verify the historical panel, replay order, authoritative
start and final foot. Compare each repeated step with its counterpart
in the preceding batch using exact before and after coordinates.

| Visit | Steps | Adjacent pairs | Repeated sequences | Already reused among repeats | Exact endpoints |
| --- | ---: | ---: | ---: | ---: | ---: |
| IL1DHn | 306 | 11 | 180 | 85 | 0 |
| ME1J49 | 400 | 13 | 261 | 128 | 48 |
| 6OMWm8 | 286 | 7 | 178 | 116 | 0 |

All 48 matches were suffixes of length 22, 16, 8 and 2, starting
after a different first step. Each pair contained a send call.
Endpoint equality alone cannot establish equal fall speed, support
or collider state. Preserve each acknowledgement and its side
effects. Sequence number alone is insufficient for a cache key.

Across all 992 steps, the existing closed-door fixed point handled
523 steps in 5.8 ms. Another 17 stationary steps took 16.7 ms.
The 452 moving steps took 234.2 ms. Charge from each move entry
to the next entry or the acknowledgement end for the final step.
These wall intervals include observer overhead and possible
interruptions. They exclude acknowledgement work before the first
move. Next measure moving steps by collision stage before changing
the simulation.

### Collision stages on moving replay steps

Use the [same three visit roots](#alternating-playback-on-one-build).
The command rechecks the strict restarts and selects nonempty
acknowledgements between the relevant draw ordinals. It checks the
trace and network receipts, replay sequence order and step counts.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py --compare-collisions \
  "$manifest" "$wasm" "$shared_first" "$mixer" "$shared_last"
```

The Node replay uses the original walker and instruments Rapier
calls during each prediction move. The experimental variant replaces
the world step for the single kinematic body with setting its next
translation, propagating it to colliders and updating scene queries.
Both paths retain the reset at each authoritative pose, the capsule
sweep, support ray and historical door collision. Nested Rapier
calls count only toward their outer call. The remaining time includes
the door test, other prediction work and instrumentation.

All 48 batches reproduced the recorded coordinates and reuse flags
on 2026-12-16. Compare all 992 steps with the full simulation for
support, clearance, grounded state and correction offsets. Four
untimed ordinary moves after each batch (forward, sideways, back,
neutral) also agreed, using the live panel for those 192 probes.

The table reports median wall microseconds per moving step across
nine rounds after three warmups. Alternate the order each round.
The first three timings describe the ordinary world simulation.
The final two describe the experimental variant. Medians are
independent. Each moving step required one capsule sweep, one
physics update and one support ray.

| Visit | Moving steps | Sweep | World step | Support | Ordinary total | Kinematic update | Kinematic total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| IL1DHn | 156 | 77.38 | 47.00 | 11.40 | 145.92 | 11.87 | 99.56 |
| ME1J49 | 196 | 82.92 | 51.93 | 11.54 | 157.03 | 11.96 | 101.92 |
| 6OMWm8 | 100 | 67.93 | 45.12 | 8.74 | 126.59 | 11.75 | 93.89 |

The capsule sweep dominated. The kinematic update cost less on
all three visits, but total time varied on the shared host. A
separate IL1DHn run measured 144.95 µs ordinary and 151.95 µs
kinematic despite a cheaper update. Keep this experiment offline.
Before a browser trial, exercise slopes, falls, obstruction and
moving colliders, including ordinary motion after a reset.

### Kinematic replay on terrain and in the browser

Run the terrain cases with the local manifest and matching Wasm.

```sh
node worlds/ville-paris/visit/route/check-walk-starts.mjs "$manifest" "$wasm" --kinematic-terrain
```

The two walkers start in independent Rapier 0.12.0 worlds. Compare
the complete move result and body coordinates after every step.
The reference always advances the world. The candidate updates its
sole kinematic body and refreshes collider transforms and queries
only during the experimental moves. Count the actual commits.
Repeat at x,z coordinates (0,0) and (125,151).

| Scenario | Experimental moves per location | Required observations |
| --- | ---: | --- |
| 25% grade | 250 | Uphill and downhill travel with stone support |
| Fall | 80 | Airborne without support, grounded landing, second fall |
| Fixed wall | 60 | Stop before the wall at capsule clearance |
| Movable wall | 200 | Stop, follow repositioned wall, pass hidden wall, stop on its return |

On 2026-12-16, all 1180 experimental moves matched. Each scenario
then ran six ordinary steps before a reset and twenty after it.
All 208 ordinary moves matched, including resumption in mid-air.

For a private page visit with deferred repeats, frame scheduling,
motion quality, restart reserve two and closed fixed-point reuse,
set `OSAGE_DOOR_REPLAY=kinematic` to select `walk-replay=kinematic`.
Leave it unset on the control. This applies to the primary walker
during multi-input reconciliation only. Keep the display walkers,
operator and Worker unchanged. The observer counts each actual
commit independently of the already reused fixed points. Timed
replays now exercise the integrated walker. Read direct placement
and query refresh costs under `reset` and world steps under
`physics`. The preceding table used the earlier offline wrapper.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py --compare-kinematics \
  "$manifest" "$wasm" "$candidate_root" "$control_root"
```

The comparison replays all multiple-input batches against the
authoritative reset and historical panel. It also checks the
recorded commit flags, original position sequence and full
simulation contacts, with the same passer playback in both visits.

Both Chromium SwiftShader clients confirmed door 1035 through
revision 4 in each visit on 2026-12-16. Both strict restart checks
passed. The two visits used the same 105 served assets and shared
passer playback. The monitored CPU idle percentages were 0, 1, 1
and 1, 1 respectively. Current and archived travel reports matched
within each visit.

| Visit | Replay | Multi-input batches | Verified steps | Direct updates | Fixed points reused | Display misses / 48 | Display p95 (m) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| aCnsAJ | Kinematic | 118 | 1160 | 681 | 473 | 44 | 0.513 |
| MmseJJ | World | 129 | 1567 | 0 | 649 | 42 | 0.373 |

The standalone `--replay-batches` check excludes single-input
batches, which cannot use either optimization. One such step in
aCnsAJ and two in MmseJJ account for the difference from the full
trace counts. Six neutral commands in the experimental multi-input
batches required neither a body update nor fixed-point reuse.

From the ordinal before the first restart bracket through the
last bracket, aCnsAJ spent 84.5 ms on 21 nonempty acknowledgements
(462 steps, draws 150–167). MmseJJ spent 107.4 ms on 21 (441
steps, draws 151–168). These are wall times with different input
histories. Replaying only moving steps in successor intervals on
Node reduced median time from 196.5 to 132.2 µs for aCnsAJ and
from 133.6 to 98.1 µs for MmseJJ. The live display score did not
improve. Keep the option disabled by default.

After the input window emptied, the first new movement step took
18.3 and 18.4 ms respectively. The first draw followed it by
41.9 and 21.9 ms, but its display followed it by 224.0 and
219.6 ms. Examine the pipeline for this specific first resumed
frame and any earlier images still queued at submission.

### First resumed input and first reserve display

Run `check-door-notice-draws.py --observed "$trial"` and read
`live_restart.resumed_pipeline`. The two-visit comparison also
includes this section. The earlier `first_display_from_step_ms`
measures the first marked reserve image. Find the first draw with
a prediction ordinal at least that of the first new movement step
after the empty acknowledgement. A returning or joined camera can
already have sampled this input. This identifies input availability,
without attributing the entire rendered displacement to one command.

All times below are milliseconds from completion of that step.
Use the central page-to-Chromium offset here and retain both
extremes in the machine report. The predecessor column identifies
an earlier image submitted and still awaiting display at submission.
The final column measures the horizontal chord that would replace
two movements if that one predecessor were omitted.

| Visit | First input draw | Phase | Mark | Submit | Display | First reserve display | Predecessor | Chord (mm) |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| aCnsAJ | 165 | Joined | 19.97 | 40.04 | 135.93 | 223.97 | 164 | 161.4 |
| MmseJJ | 167 | Reserve | 52.17 | 84.81 | 219.59 | 219.59 | 166 | 34.3 |
| IL1DHn | 122 | Returning | 59.80 | 82.94 | 200.44 | 645.95 | 121 | 186.6 |
| ME1J49 | 156 | Returning | 71.57 | 77.22 | 204.44 | 560.40 | 155 | 186.6 |
| 6OMWm8 | 165 | Joined | 42.98 | 65.13 | 177.46 | 231.29 | 164 | 137.2 |
| EYEuo3 | 160 | Joined | 19.13 | 38.03 | 133.54 | 198.12 | 159 | 186.4 |

One predecessor remained at submission in every case. Across the
six first input draws, 315.798 of 322.439 ms waiting to draw
preceded the prior display. Prior swaps overlapped 107.743 of
122.540 ms from mark to submission. The intervals overlap other
work and do not establish which process owned the delay.

For aCnsAJ, draw 165 finished at 19.8 ms. After its mark, submission
took 20.062 ms, receipt 0.507 ms, waiting 42.146 ms, compositor
drawing 7.261 ms and swap 45.977 ms. For MmseJJ, draw 167 finished
at 51.8 ms. The same stages took 32.637, 1.400, 71.787, 15.239
and 46.353 ms. Only 0.540 and 0.564 ms of those waits remained
after the preceding display.

Holding previous displays, receipt cost, residual wait and service
fixed, advancing just the selected submission to its mark saves
zero on all six first input draws. The separate serial chain replay
advances every submission from the preceding idle boundary while
preserving recorded swaps. Its midpoint display estimates for
aCnsAJ and MmseJJ are 104.4 and 187.1 ms. Removing residual waits
as well gives 75.1 and 175.0 ms.

Keep queued images. Five of six single-image omissions exceed the
four-step travel limit. Even the shortest chord needs a clearance
check and a review of the other visible actors. Next measure how
much earlier the first resumed input could appear by reducing swap
durations across the chain while retaining all submitted images,
their order and measured callback costs.

### Swap limits before the first resumed input

Read the first candidate in
`live_restart.resumed_pipeline.chain.candidates` from `--observed`.
Starting at the preceding idle boundary, keep each submission,
receipt, residual wait and compositor draw fixed. Let the next
compositor draw wait for both receipt and the previous simulated
display before adding the residual wait. Cap the swap duration
and preserve display spacing up to 16.667 ms per image. Keep even
shorter recorded gaps. Without a cap the chain must reproduce the
recorded display. No callback moves and no image disappears.

Times are midpoint milliseconds after the resumed step completed.
The chain intersects clock uncertainty with all page completions,
so rounding may differ from the individual draw above. Each capped
column gives final image only / whole chain. The suffix counts
the fewest consecutive trailing images that attain the whole-chain
result at a 16.667 ms cap.

| Visit | Recorded | 33.333 ms | 16.667 ms | Zero swap | Suffix |
| --- | ---: | ---: | ---: | ---: | ---: |
| aCnsAJ | 136.0 | 123.4 / 81.7 | 106.7 / 65.1 | 98.9 / 48.4 | 3 |
| MmseJJ | 219.7 | 206.6 / 135.4 | 190.0 / 118.7 | 174.2 / 102.1 | 3 |
| IL1DHn | 200.5 | 179.7 / 138.9 | 163.1 / 117.6 | 154.4 / 100.9 | 4 |
| ME1J49 | 204.5 | 164.3 / 129.2 | 147.7 / 102.3 | 140.3 / 85.7 | 4 |
| 6OMWm8 | 177.5 | 163.7 / 105.2 | 147.1 / 88.5 | 140.8 / 71.8 | 3 |
| EYEuo3 | 133.6 | 133.6 / 80.0 | 120.7 / 67.1 | 108.8 / 50.4 | 3 |

At 16.667 ms the preceding images account for another 42–71 ms
of potential savings beyond the final image. Even zero swap time
leaves two visits over 100 ms. These are conditional estimates.
A real change can also move callbacks and alter the queue.

### WebGL presentation feedback on the private walk

Use the paired moving-operator protocol with the idle path,
far-20hz-offscreen animation, shared poses, ordinary world replay
and walker antialiasing off. Set `OSAGE_DOOR_PRESENT=desync`
for the first trial and `OSAGE_DOOR_PRESENT=sync` for the second.
Both explicitly request the same WebGL2 attributes except for
`desynchronized` before renderer construction. Omit the variable
to leave context creation entirely to the renderer.

Run the following on the chronological parent directories of the
two trial folders. The coverage check compares actual attributes
at both ends, scripts, served assets, browser and movement settings.
The timing check additionally requires strict approach and restart
scores for both visits.

```sh
python3 "$p" --presentation-coverage "$desync" "$sync"
python3 "$p" --compare-presentation "$manifest" "$wasm" "$desync" "$sync"
```

With Chromium 155.0.8059.84 and software rendering, both visits
reached closed revision 4 with the requested attribute. Feedback
coverage differed sharply.

| Visit | Mode | Marks | Linked displays | Complete pipelines | No matching display event |
| --- | --- | ---: | ---: | ---: | ---: |
| Tog37R | desync | 194 | 16 | 16 | 178 |
| mgz05i | sync | 211 | 211 | 211 | 0 |

All 178 unmatched animation presentations lacked a simultaneous
`Display::FrameDisplayed` event. None preceded animation completion.
A missing link cannot establish whether the user saw that image.
The strict comparison stopped at `incomplete approach`. Keep that
failure. Substituting animation feedback or the nearest browser
display would lose the link to the submitted image.

In the control alone, draw 167 covered both the first input and
the first reserve at 249.77–250.12 ms. There were 39 misses in 48
samples. CPU idle was 1% in all three intervals near restart.
No speed comparison follows from this pair. Keep the default.
Next test an opaque WebGL drawing buffer on the synchronous path
and check display coverage and scene opacity before scoring time.

### Opaque walking buffer

Use the preceding private moving-operator protocol with
`OSAGE_DOOR_PRESENT=sync` followed by `OSAGE_DOOR_PRESENT=opaque`.
Both walkers request synchronous presentation. Only the second
requests a WebGL2 default framebuffer without an alpha channel.
The renderer normally requests alpha storage even with an opaque
scene background. No public setting changes.

After reaching the door, read the whole default framebuffer once
immediately after a scene render and before recording. Check its
size and count pixels with alpha below 255. A read from an opaque
buffer alone cannot validate the original scene. Check the control
as well. During recording check the solid scene background and
automatic color clear on each default-target render without
synchronous pixel reads. These checks cover one image and the
clear policy, not every output pixel over time.

```sh
python3 "$p" --opaque-coverage "$sync" "$opaque"
python3 "$p" --compare-opaque "$manifest" "$wasm" "$sync" "$opaque"
```

The timing comparison requires a complete compositor pipeline for
every mark and keeps the original strict visit checks. Read
`recent_service` for the first candidate to compare the last four
recorded compositor draws and swaps through the first resumed
input. A shorter chain stops at its idle boundary.

Both Chromium 155.0.8059.84 software visits reached closed revision
4. Both pre-recording reads covered 427 × 252 pixels with zero
translucent pixels. All 207 control and 202 opaque renders had
a solid background and a complete, strictly ordered presentation
chain. The WebGL attributes matched except for alpha. CPU idle
samples around restart were 1%, 1% and 0%, 1%, 1% respectively.

| Visit | Alpha | First input draw | Completion (ms) | Display (ms) | Joined (ms) | First reserve (ms) | Misses / 48 | Error p95 (m) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| C8YBbX | yes | 162 | 30.0 | 185.26–185.64 | 185.5 | 232.4 | 41 | 0.327 |
| 8t1OHD | no | 159 | 27.6 | 127.98–128.34 | 243.1 | 287.2 | 43 | 0.467 |

Times are relative to the first resumed step's completion. Joined
and reserve times are display midpoints. Both first input draws
had one pending image at submission. The last four swap durations
in ms were 69.764, 33.624, 38.149, 86.917 with alpha and 42.191,
10.788, 52.452, 40.305 without it. The shorter final swap coincided
with earlier input coverage but later return to the ordinary foot.
One loaded pair cannot establish a rendering benefit. Keep the
default and the existing four-step travel budget.

### From resumed input to the first reserve

Read `live_restart.resumed_pipeline.transition` in chronological
order. It includes every linked draw from the first input ordinal
through the first reserve. Measure horizontal travel from the prior
displayed foot and the remaining horizontal distance to the ordinary
predicted foot on this draw. The latter is distinct from the error
against regional positions on the 48-sample grid.

| Visit | Draw | Phase | Display (ms) | Travel (mm) | Ordinary gap (mm) |
| --- | ---: | --- | ---: | ---: | ---: |
| C8YBbX | 162 | Joined | 185.5 | 20.8 | 0.0 |
| C8YBbX | 163 | Reserve | 232.4 | 36.2 | 35.0 |
| 8t1OHD | 159 | Returning | 128.2 | 93.3 | 68.2 |
| 8t1OHD | 160 | Returning | 197.7 | 93.3 | 45.2 |
| 8t1OHD | 161 | Joined | 243.1 | 92.8 | 0.0 |
| 8t1OHD | 162 | Reserve | 287.2 | 23.7 | 46.6 |

Repeat `--observed` on the six swap-limit visits. Three start this
interval already joined and MmseJJ starts directly on the reserve.
IL1DHn and ME1J49 each spend five returning draws at about 93.3 mm
per draw. On ME1J49, the ordinary gap grows from 116.5 to 163.3 mm
between draws 158 and 159 despite 93.3 mm of travel. Next separate
the change in target distance between draws from the distance closed
by the camera. Preserve every measured display and collision sweep.

### Target movement during camera return

For a returning or joined draw with both ordinary positions,
read `transition[].return_gap`. Hold the last displayed foot fixed
and replace its old target with the current ordinary prediction.
The change in horizontal distance is the signed target effect.
Next replace the held foot with the newly displayed foot. The
decrease in distance to the current target is camera progress.
Previous gap plus target effect minus progress gives the new gap.
Keep both raw displacements separate from these signed effects.
The opaque comparison requires the recorded four-step cap and
checks actual travel with the existing 0.1 mm tolerance.

| Visit and draw | Previous gap | Target travel | Target effect | Progress | New gap |
| --- | ---: | ---: | ---: | ---: | ---: |
| C8YBbX 162 | 5.8 | 26.6 | 15.0 | 20.8 | 0.0 |
| 8t1OHD 159 | 113.9 | 47.6 | 47.6 | 93.3 | 68.2 |
| 8t1OHD 160 | 68.2 | 70.3 | 70.3 | 93.3 | 45.2 |
| 8t1OHD 161 | 45.2 | 47.5 | 47.5 | 92.8 | 0.0 |
| IL1DHn 122 | 137.3 | 142.0 | 142.0 | 93.3 | 185.9 |
| ME1J49 159 | 116.5 | 140.1 | 140.1 | 93.3 | 163.3 |

All values are independently rounded millimetres. The opaque visit
already had a larger gap at its preceding projected draw. On the two
historical draws shown, the ordinary target moved farther away than
the camera could cover. Next attribute those jumps to the actual
numbered steps, acknowledgements and interpolation between draws.
The distance split alone cannot identify the cause of target motion.

### Numbered steps behind ordinary target jumps

Run `--observed` on each of the six swap-limit visits and inspect
`live_restart.resumed_pipeline.transition[].target_sources`. Use
the same field under `visits[].resumed_pipeline` for the opaque
pair. Use prediction ordinals to preserve order at timestamp ties.
Check the session, actor, generation, owner epoch, applied cursor,
pending count and continuity of every position between the two
draws. Match each numbered step to exactly one recorded timer
invocation through its send call. An accepted acknowledgement
can replay outstanding commands. Count only its net change of
predicted position after replay. An ignored acknowledgement must
leave that position unchanged.

Let S be the sum of new step vectors, A the sum of accepted
reconciliation vectors and O the previous ordinary foot minus
the previous predicted position. Reconciliation subtracts A from
the visual offset. The next display keeps a fraction
`d = exp(-12 * seconds)` of that offset. Use the actual display
argument, independent of elapsed wall time between callbacks.
The ordinary displacement is therefore `S + (1-d) A - (1-d) O`.
Require agreement in all three coordinates within 1e-8 m. A
different display rule or an offset reset that breaks the identity
excludes attribution. For nonzero horizontal movement, project
each part onto the observed horizontal displacement. The signed
components add to the jump length even on turns.

These eight visits supplied 19 returning or joined draws, 49 new
steps, 24 accepted acknowledgements with 99 replayed steps, and
eight ignored acknowledgements. All 19 displacements reconstructed
within 2e-14 m. Only two draws included more than four new steps.
The table reports signed millimetres, independently rounded.

| Visit and draw | New commands | Interval batches | Accepted sequence | Replayed | Steps | New correction | Prior offset released | Total |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| IL1DHn 122 | 5605–5610 | 4 + 1 + 1 | 5604 | 0 | 139.9512 | 0.0035 | 2.0332 | 141.9879 |
| ME1J49 159 | 5495–5500 | 3 + 1 + 2 | 5489, 5491 | 15 | 139.9512 | −0.0072 | 0.1868 | 140.1308 |

Both jumps primarily reflect six new commands between displays.
IL1DHn ignored two repeated acknowledgements of 5604. The 15
replays in ME1J49 did not duplicate travel. Their execution time
can still occupy the page thread.

For each adjacent pair of batches, start after the first send call
returns and stop at the next timer entry. Subtract the union of
page-thread RunTask spans. Shift all Chromium tasks together over
the measured clock uncertainty and retain the largest contiguous
gap at any alignment. Compare with the actual FireAnimationFrame
callback containing the later walking mark. Renderer wall time
is nested within that callback. All times below are milliseconds.

| Visit | After command | Window | Best gap | Callback | Renderer |
| --- | ---: | ---: | ---: | ---: | ---: |
| IL1DHn | 5608 | 10.299 | 7.954 | 20.767 | 12.100 |
| IL1DHn | 5609 | 6.700 | 3.021 | 20.767 | 12.100 |
| ME1J49 | 5497 | 6.800 | 0.049 | 30.870 | 15.000 |
| ME1J49 | 5498 | 32.199 | 7.322 | 30.870 | 15.000 |

No gap accommodated even the measured renderer call. The test
keeps other work fixed and cannot promise a browser callback or
an additional presentation. Keep every command and collision sweep.
Next measure how much of the return deficit was already present
at the last projected image, before the first resumed step.

### Projection deficit before resumed commands

Run `--travel-limits TRIAL MANIFEST WASM CONTROL` with the archived
control directory for that visit. Read `projection_deficit` after
the independent opening path and camera sweep replay. All eight
archived reports reproduced exactly after removing this new field.

At the last projected draw, compare the ordinary prediction with
the selected path target and the displayed foot. These are draw
samples. Their eventual presentation may follow a newer command.
For a lower bound, take the direct horizontal distance from the
foot immediately before projection to the last ordinary prediction.
Subtract every recorded projection allowance plus 0.1 mm tolerance
per draw, flooring at zero. This grants advance knowledge of the
endpoint and ignores obstacles. Divide the remainder by the maximum
four-step allowance plus tolerance and round up to bound the number
of extra draws needed to reach that fixed position.

All visits reached the last path index. Distances are millimetres.
The target gap measures the camera's distance to that path endpoint.
The ordinary gap and its floor use the ordinary prediction instead.

| Visit | Frozen commands | Draws | Travel | Allowance | Target gap | Ordinary gap | Floor | Extra draws at least |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| aCnsAJ | 42 | 10 | 932.99 | 933.33 | 46.66 | 43.13 | 41.78 | 1 |
| MmseJJ | 41 | 11 | 956.35 | 1026.67 | 0.00 | 1.65 | 0.00 | 0 |
| IL1DHn | 38 | 8 | 746.33 | 746.67 | 140.00 | 137.25 | 136.11 | 2 |
| ME1J49 | 41 | 8 | 746.34 | 746.67 | 210.00 | 207.95 | 206.83 | 3 |
| 6OMWm8 | 38 | 10 | 886.26 | 933.33 | 0.00 | 6.41 | 0.00 | 0 |
| EYEuo3 | 36 | 10 | 849.12 | 933.33 | 0.00 | 0.41 | 0.00 | 0 |
| C8YBbX | 37 | 11 | 873.47 | 1026.67 | 0.00 | 5.80 | 0.00 | 0 |
| 8t1OHD | 41 | 9 | 839.68 | 840.00 | 116.56 | 113.94 | 112.72 | 2 |

The two six-step jumps followed deficits already within 1.2 mm of
the optimistic floor. Changing the direction of those eight sweeps
alone has little room to help. Next compare the needed extra draws
with the number that can fit before release under both page and
compositor constraints, keeping the existing movement budget.

### Joint capacity before release

Use the four archived controls with a positive projection deficit.
Read `projection_capacity` alongside `projection_deficit`. Removing
these two fields reproduced each archived travel report exactly.

```sh
w=worlds/ville-paris
p="$w/check-door-notice-draws.py"
for id in IL1DHn ME1J49 8t1OHD aCnsAJ; do
  d="bench/out/agent-roadmap/walk-presentation-$id"
  python3 "$p" --travel-limits "$d/trial" "$manifest" "$wasm" "$d/control" > "$out/packed-$id.json"
done
```

The archived collision replay proposed three extra images in each
visit at a 33.334 ms minimum interval. Eleven of twelve proposals
preserved compositor ordering. All twelve overlapped page work.
No delayed proposal fit, even when removing acknowledgement work.

Now search every gap after a projected draw. Copy its page duration
from frame entry through the last recorded callback timestamp. Allow
a start at least 16.667 ms after the camera sample and strictly
after the original callback. Finish before the acknowledgement
that empties the prediction window. Leave room before the next
callback for the larger of the copy duration and 16.667 ms.

Translate submission, compositor draw and display timestamps by
the shift from the original callback. Require ordered submissions,
disjoint compositor draws and strictly ordered feedback. Allow
overlapping swaps. Exclude page tasks, recorded long tasks, steps,
acknowledgements and sends including their timer work. Pack equal
copies earliest first within each gap. An earlier copy leaves at
least as much room for the rest. No original draw or input moves.

The guarded schedule expands each Chromium task by the alignment
uncertainty. The best schedule tests every integer microsecond
shift in that range, with one common shift across all gaps. The
first three capacity columns use the full measured page duration.
The percentages give the largest common fraction of page work
that allows the required callback count, at 0.1 percentage point
resolution. Only inserted page work changes. Relative compositor
times stay fixed. A dash means no positive fraction on this grid.

| Visit | Required | Page alone, best | Compositor without busy page | Joint, best | Guarded work | Best work |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| IL1DHn | 2 | 1 | 10 | 0 | 50.1% | 51.8% |
| ME1J49 | 3 | 0 | 11 | 0 | 24.5% | 26.8% |
| 8t1OHD | 2 | 0 | 5 | 0 | — | 0.1% |
| aCnsAJ | 1 | 0 | 8 | 0 | 83.8% | 85.8% |

These thresholds count opportunities. The walking replay checks the
actual movement of the selected schedules. It loads the walker
matching the served hashes, rebuilds the opening path, verifies
the original projected positions with an empty schedule and repeats
the four-step collision sweeps. Extra draws can use only the last
selected path point. Feedback lead is the release time minus the
translated display time, using the latest display for guarded rows.
Negative values mean the callback fits but feedback follows release.

| Visit | Schedule | Insertions after draws | Travel per insertion (mm) | Final ordinary gap (mm) | Earliest to latest display lead (ms) |
| --- | --- | --- | --- | ---: | --- |
| IL1DHn | Guarded threshold | 119, 120 | 46.7, 46.7 | 43.89 | −72.5 to −126.0 |
| ME1J49 | Guarded threshold | 148, 148, 149 | 0, 0, 93.3 | 114.61 | 431.8 to 318.5 |
| 8t1OHD | Best threshold | 150, 150, 151, 152, 152, 153, 155, 158 | 0, 0, 93.3, 93.3, 0, 0, 0, 23.3 | 2.62 | 372.2 to −112.7 |
| aCnsAJ | Guarded threshold | 156 | 93.3 | 3.53 | 233.7 |

The tiny 8t1OHD work fraction gives eight opportunities at the
chosen alignment and none at the next fraction. Costs of 21–44 µs
are hypothetical. A timing fit does not ensure another browser
callback. The sweep comparison holds the recorded ordinary target
fixed and makes no prediction about subsequent regional error.

Removing only the measured path extension on each copy
(`known_target`) gives zero joint slots on all four visits. Keeping
only the measured renderer time (`renderer_only`) gives two guarded
slots for IL1DHn, one for ME1J49, none for 8t1OHD and one for
aCnsAJ. The ME1J49 copy is stationary. The second IL1DHn copy
would display after release.

For aCnsAJ, draw 156 took 18.1 ms including 2.2 ms of path
extension, 3.2 ms of district setup and 9.2 ms in the renderer.
Reusing the path leaves 15.9 ms. The guarded threshold schedule
uses 15.168 ms. Next bound the remaining saving using only
measured passer pose work on the inserted image. Keep the
original callbacks, player updates, collisions and default
schedule unchanged.

### Passer pose reuse on inserted projections

Repeat the joint capacity replay with the preceding target and
remove active passer evaluation only on the proposed copy. Keep
players, clip switches, placement, rendering and recorded work.
The table uses guarded starts. The age interval accounts for
uncertainty in the two district clock reads after removing path
extension on the copy.

| Visit | Copies needed | Copies with free passer updates | Pose age (ms) | Extra sweep travel (mm) |
| --- | ---: | ---: | ---: | ---: |
| IL1DHn | 2 | 0 | — | — |
| ME1J49 | 3 | 1 | 46.690–46.890 | 0 |
| 8t1OHD | 2 | 0 | — | — |
| aCnsAJ | 1 | 1 | 55.213–56.213 | 93.315 |

Both candidate draws refreshed 32 eligible passers. Changes in
speed or clip could still require another update. On ME1J49 the
copy after draw 148 fits the 50 ms cadence but leaves the camera
207.954 mm behind the ordinary target. On aCnsAJ the copy after
draw 156 would leave only 3.534 mm, but even the favourable
alignment gives a minimum age of 54.859 ms.

On aCnsAJ removing 2.6 ms of passer work leaves 13.3 ms.
Even granting a district clock read at callback entry, the longest
guarded window starting before pose expiry is 6.948 ms. The best
alignment gives 7.302 ms. Rendering alone took 9.2 ms. Recorded
page tasks split the earlier window from the longer one.

With fresh poses the later window is available. Searching in
microseconds refines the earlier thousandth-resolution estimate.

| Draw | Known target (ms) | Guarded budget (ms) | Best budget (ms) | Guarded saving needed (ms) |
| --- | ---: | ---: | ---: | ---: |
| ME1J49 148 | 13.200 | 11.148 | 11.508 | 2.052 |
| aCnsAJ 156 | 15.900 | 15.179 | 15.533 | 0.721 |

For aCnsAJ this would require saving 27.7% of active passer time
if all savings came from that stage. This is a target for profiling
on the recorded workload. No cadence or runtime behaviour changed.

### Fresh pose application after draw 156

The [recorded crowd check](route/sport.md#direct-joint-writes-for-a-recorded-crowd)
uses 31 walking passers and one idle passer, with 15 instances
of body zero and 17 of body one. Draw 156 of aCnsAJ recorded
32 shared evaluations. Only three of the 195 walking tracks
have identical components at every key. Grouping by bone instead
removes the intermediate full pose buffer from shared playback.

Three independent Node 26.12.0 processes gave these median wall
times in microseconds per group on 2026-12-16.

| Run | Buffered | Direct | Saving | Sample only | Apply only |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 2491.491 | 1672.451 | 819.040 | 298.324 | 931.840 |
| 2 | 1358.353 | 1173.913 | 184.440 | 414.623 | 1000.124 |
| 3 | 1233.769 | 1165.184 | 68.585 | 297.170 | 874.548 |

Thread CPU savings were 807.445, 184.929 and 67.336 µs.
All checked clocks and joint components agreed exactly. The
separate mixer comparison had zero peak error across 135 draws
and 180 loop steps. Only one run saved at least 721 µs. Host
variation and different runtimes preclude subtracting these
measurements from the archived browser callback. Keep shared
playback opt-in. Measure vector and quaternion writes separately
before changing more interpolation work.

### Rotation writes and redundant hair bones

Use the [advancing write replay](route/sport.md#rotation-writes-and-hair-hierarchy)
on aCnsAJ draw 156. Only 4,797 of 266,240 adjacent quaternion
pairs were bitwise equal in all components. In three processes
the median wall times per group in microseconds were as follows.

| Run | Vectors | Joint rotations | Independent rotations | Independent with Euler conversion |
| --- | ---: | ---: | ---: | ---: |
| 1 | 200.519 | 812.494 | 232.682 | 663.238 |
| 2 | 205.935 | 794.365 | 223.837 | 656.934 |
| 3 | 224.626 | 1448.727 | 345.075 | 1130.249 |

Preserve Euler synchronisation. Instead reduce matrix work on
the 65 unused hair bones per passer. The two forced world update
comparisons on Node 26.12.0 removed 2,080 nodes per group.

| Run | Full wall (ms) | Trimmed wall (ms) | Full thread CPU (ms) | Trimmed thread CPU (ms) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 5.845 | 3.001 | 5.728 | 2.948 |
| 2 | 5.697 | 2.341 | 5.582 | 2.304 |

The second run also checked the retained live-joint fixture and
all five hair styles. Peak difference across 216 paired draws
was zero. The change applies only to shared passer playback.
A world update belongs to renderer work, outside the 2.6 ms
pose sample. These standalone savings exceed 0.721 ms in both
runs. They cannot establish a browser deadline or a presented
image. Compare the same camera and actor transforms in the
browser before changing the default.

### Hair hierarchy in software Chromium

Three fresh Chrome 155.0.8059.84 profiles ran the
[paired browser check](route/sport.md#hair-branches-in-software-chromium)
with SwiftShader on 2026-12-16. The local manifest was
`2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432`.
All five hair styles were present. Removing 2,080 bones preserved
all checked transforms, mesh submissions, framebuffer bytes and
screenshots in every pair. The three view receipts also matched
across profiles. Hiding hair meshes changed the pixels and
screenshots in both forward views.

| View | Actors submitted | Draws | Triangles |
| --- | ---: | ---: | ---: |
| Group | 32 | 128 | 533127 |
| Close | 28 | 97 | 450863 |
| Reverse | 1 | 4 | 17966 |

Reverse view medians in milliseconds, with savings computed per
pair before taking the median.

| Profile | Full update | Trimmed update | Update saving | Full render | Trimmed render | Render saving |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 0.935 | 0.465 | 0.463 | 3.20 | 1.75 | 1.50 |
| 2 | 1.444 | 0.515 | 0.894 | 5.30 | 2.80 | 2.40 |
| 3 | 1.335 | 0.510 | 0.825 | 4.95 | 2.50 | 2.55 |

The pooled paired saving reached 0.721 ms in 22 of 30 update
batches and 51 of 60 submissions. Five submissions had no
positive saving. The pooled median submission saving was 2.05 ms.
The reverse view isolates a single player among offscreen passers.
The archived draw had 39 calls including district geometry. Its
trace lacks complete offscreen actor placements. These timings
cannot certify an additional presented image in that visit. Keep
the default unchanged and measure the complete district next.

### District submission and presentation with trimmed hair

The [district replay](route/sport.md#hair-branches-with-the-grenelle-district)
used draw 156 of aCnsAJ in three new Chrome 155.0.8059.84
SwiftShader profiles. It loaded all 84 district meshes. Each
draw matched 39 calls and 17,365 triangles in a 277 × 163 buffer
with the recorded WebGL attributes. The player was the only
submitted walker. The framebuffer, screenshot and transforms
agreed between conditions and across profiles. These comparisons
use the reconstructed scene, with synthetic offscreen placements.

All 72 measured pairs linked to complete compositor reports.
The table reports median paired savings in milliseconds. The
first interval ends at the WebGL renderer's return. The second
starts there and ends at browser presentation feedback. The
third covers both intervals.

| Profile | Render | Return to presentation | Entry to presentation | Render saving ≥ 0.721 ms |
| --- | ---: | ---: | ---: | ---: |
| 1 | 3.000 | −3.660 | −0.764 | 18/24 |
| 2 | 2.400 | −1.536 | 0.451 | 18/24 |
| 3 | 4.250 | −4.655 | −0.674 | 23/24 |

Across all pairs the median render saving was 3.200 ms. The
interval from renderer return to compositor submission grew by
3.305 ms in the median pair. Measuring directly from renderer
entry to submission gave a 0.543 ms median saving. Entry to
presentation grew by 0.172 ms in the median pair and improved
in only 33 of 72 pairs. A faster render can free main-thread
time without advancing presentation. Keep shared playback opt-in.

Successive frames overlap. This static trial neither establishes
a live camera improvement nor measures the value of the released
time for extra work. Next compare a controlled amount of additional
work before renderer submission at the same camera and cadence.

### Paying for a projected camera sweep

The [sweep comparison](route/sport.md#charging-a-camera-sweep-to-the-trimmed-hierarchy)
reused the aCnsAJ draw 156 setup. The guarded start was
57.913 ms after callback entry. The 15.179 ms window establishes
a hypothetical opportunity in the archive. It does not reserve
browser time in this experiment.

The independent collision replay advanced 93.315 mm toward the
already computed target at path index 16. The trimmed browser
arm reproduced the destination within 1 µm and matched the full
hierarchy rendering of that destination. The projected pixels
differed from the initial camera. All three profiles agreed on
the checked transforms, framebuffer and screenshot, with 39 calls
and 17,365 triangles. Supplying the ME1J49 capacity report
instead failed the guarded slot check.

All 72 measured pairs had complete presentation reports. Each
row gives medians in milliseconds for one fresh Chromium profile.
Camera cost is the time charged to the trimmed arm. Work saving
covers camera and renderer together. The final two savings start
before camera work and end at compositor submission or presentation
feedback. Positive savings favour the trimmed arm.

| Profile | Camera cost | Render saving | Work saving | To submission | To presentation | Work saving ≥ 0.721 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 2.400 | 2.900 | 0.500 | −0.888 | −0.450 | 10/24 |
| 2 | 2.800 | 3.750 | 0.850 | 0.241 | 0.472 | 13/24 |
| 3 | 3.150 | 4.550 | 1.200 | −0.497 | 0.575 | 14/24 |

The pooled paired work saving was 0.800 ms. Only 37 of 72 pairs
reached the target after charging the sweep, compared with 65
for rendering alone. The pooled saving to submission was −0.570 ms
and the saving to presentation was 0.129 ms. This repeated draw
does not establish an additional live presentation.

The preceding guarded free interval was 6.948 ms. The median
camera cost of 2.800 ms motivates checking an earlier sweep in
that interval. Only reuse a result if the prior drawn foot,
target, travel allowance, grant, predictor and collision state
are still valid at the actual draw. Preserve synchronous fallback
and discard speculative work on a changed panel.

### Idle camera preparation in Chromium

The [idle sweep variant](route/sport.md#idle-camera-preparation)
repeated the same fixed transition after draw 156. The full arm
receives the destination and the trimmed arm pays for a sweep
unless a validated result is ready. Positive paired savings in
milliseconds favour the trimmed arm.

| Profile | Used | Short | Late | Work saving | To presentation | Work saving ≥ 0.721 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 5 | 5 | 14 | 1.350 | 1.064 | 16/24 |
| 2 | 1 | 11 | 12 | −1.550 | −1.678 | 9/24 |
| 3 | 4 | 2 | 18 | 0.850 | −0.844 | 13/24 |

All 72 pairs had complete presentation reports. Each checked
camera destination and projected image matched. No consumed
callback exceeded its reported starting budget. Median idle work
on the ten hits was 2.350 ms. Median camera time inside the
draw was 0.100 ms on hits and 3.100 ms on the 62 misses.

The pooled work saving was 0.800 ms, with 38 of 72 pairs meeting
the target. The pooled saving to submission was −0.171 ms and
to presentation −0.845 ms. These are separate runs from the
synchronous comparison. The one additional qualifying pair does
not establish an improvement. The fixed transition gives every
callback the same target. In a moving visit a later path point
can invalidate even a timely result. Check how often the next
actual target remains the same before tuning the idle budget.

### Target persistence between recorded projections

Read consecutive `phase=projected` displays from the four
projection-deficit archives. Concatenate the contiguous
`openingPaths[].feet` spans with the first move at index one.
Count a candidate if the first drawn foot still has at least
0.1 mm of horizontal travel to its indexed target. Both members
of all 31 adjacent pairs were ordinary animation draws with the
four-step cap.

| Visit | Adjacent pairs | Residual travel | Same index with residual travel |
| --- | ---: | ---: | ---: |
| IL1DHn | 7 | 6 | 0 |
| ME1J49 | 7 | 6 | 0 |
| 8t1OHD | 8 | 7 | 1 |
| aCnsAJ | 9 | 9 | 0 |

Only 8t1OHD draws 153 and 154 kept the same index, 24, with
186.544 mm remaining after the first draw. Even immediate
preparation could help at most one of 28 candidates under the
exact target guard. Other guards can still reject it. The
hypothetical insertion after aCnsAJ draw 156 aims at index 16.
The real next draw aims at 22. Preserve the target guard and
test preparation for an already admitted later point instead
of reducing the idle deadline.

### Preparing an admitted later camera target

Across the same four visits, 30 of 31 adjacent projected draws
advanced to a later target. Count admission at the first draw
from either the consumed private notice or the last accepted
pose. None of the 26 admitted later endpoints was already built.
Seventeen needed at most four more points. This test includes
draws that had reached their old destination.

| Visit | Later | Admitted | Within four | Pose probes | Exact | Room | Exact with room |
|---|---:|---:|---:|---:|---:|---:|---:|
| IL1DHn | 7 | 6 | 2 | 5 | 1 | 2 | 0 |
| ME1J49 | 7 | 6 | 3 | 5 | 3 | 1 | 0 |
| 8t1OHD | 7 | 6 | 5 | 6 | 5 | 1 | 1 |
| aCnsAJ | 9 | 8 | 7 | 6 | 4 | 3 | 2 |

The builder stops at the last accepted pose or four new points,
whichever comes first. With a synthetic 50 ms deadline the
independent collision replay predicted 13 exact endpoints in
22 probes. Maximum position error including fallback was zero.
Room requires one conservative page interval long enough for
the observed extension plus 6 ms. Only 8t1OHD after draw 157
and aCnsAJ after 159 and 163 met both conditions.

For aCnsAJ draw 160 the builder can advance from 28 to 32
under a pose horizon of 36. The archived interval measured
10.682 ms and extension took 1.8 ms. Replay this fixed pose
in three fresh Chromium profiles with SwiftShader, charging
the extension and sweep to both arms. After eight warmups per
profile, all 72 pairs had presentation feedback and matching
pixels. On the trimmed arm 68 idle callbacks missed the draw
and four had insufficient time. None completed a chunk.
Median paired work saving was 5.1 ms with the trimmed hierarchy.
Through presentation the median saving was −0.069 ms. No
saving can be attributed to idle preparation. Keep the option
off by default. This fixed-pose test does not measure dispatch
during a moving visit.

### One admitted path step per accepted pose

The four moving visits used idle construction. In IL1DHn and
aCnsAJ the single request expired after the projected interval.
In ME1J49 and 8t1OHD it remained pending. None extended the
path during projection.

With `--travel-limits`, read `projection_capacity.preparation.replay`
for the earlier idle experiment and `projection_capacity.preparation.pose_path`
for the continuous replay. Start from the first projected path,
consume accepted poses in order and extend by one admitted frozen
input on each eligible pose. Only then reveal the next target and
extend any remaining suffix. Carry all earlier progress forward.

| Visit | Initial points after origin | Built on poses | Built at later draws | Unused tail |
|---|---:|---:|---:|---:|
| IL1DHn | 4 | 17 | 17 | 0 |
| ME1J49 | 4 | 19 | 18 | 0 |
| 8t1OHD | 4 | 20 | 17 | 0 |
| aCnsAJ | 12 | 19 | 11 | 0 |

All replayed feet matched the full independent collision path.
The 75 of 138 steps moved off the draw still cost time on the
page thread. Replay preserves the original event order and cannot
predict how the extra work affects later pose delivery.

Run the moving-operator procedure with `OSAGE_DOOR_PATH=ack`
and `OSAGE_DOOR_PATH=prefix`. Keep the animation, shared poses,
kinematic replay, private frame clock and operator quality fixed.
Use `--path-slots` to validate the new spans and `--compare-path`
to compare path work, restart error and presentation. A single
pair can demonstrate execution but cannot establish a speedup.

The first local SwiftShader pair confirmed door 1035 through
revision 4. Both visits passed the byte, position, reconciliation,
strict observation, path slot and archived travel checks.
The paired path check matched the common inputs.

| Observation | scQuTC, ack | VkTahh, prefix |
|---|---:|---:|
| Frozen inputs | 32 | 44 |
| First draw inputs | 4 | 4 |
| Later inputs on pose receipt | 14 | 0 |
| Later inputs at draw | 14 | 40 |
| Total path time (ms) | 35.2 | 26.6 |
| First observation to completion (ms) | 130.1 | 69.0 |
| Median restart presentation latency (ms) | 167.05 | 94.26 |
| Restart samples behind out of 48 | 48 | 35 |
| Gap to ordinary foot at release (mm) | 45.72 | 1.21 |

In scQuTC the 14 extensions took 10.4 ms across six frame gaps.
At most five occurred in one gap. The longest single extension
and maximum aggregate per gap both measured 3.6 ms. Before draw
170 the private notice arrived 26.7 ms before callback entry.
Only one accepted pose arrived in the gap, 11 ms before entry.
It admitted through index 24 and advanced the built path from
4 to 5. The draw needed index 16 and spent 19.8 ms on the
remaining 11 inputs. The earlier draw already had 172.4 ms of
presentation latency. In VkTahh the first extension at draw 159
cost 2.7 ms for eight inputs.

Keep synchronous pose work off by default. Different queue lengths
and presentation latencies confound a causal comparison. Measure
whether the first consumed private notice can cover the first large
extension, preserving the frozen head and checking the page work
that already occupies the interval before the next draw.

### First extension after the private notice

Run `--path-slots TRIAL MANIFEST WASM CONTROL` on each moving
visit. The optional local control archive pins the original
served walker and replay tools. Read `first_notice` independently
of later pose admission. Include a draw extending a path initialized
by the notice, even when both share one frame index.

Check the first consumed revision 3 notice against the open panel,
session, frozen base and queue head. Its tail admitted index 24 in
all six visits. The receipt index is the notice branch of
`openingIndex` evaluated when the notice arrived. The eventual
draw can target a later point as time passes or another pose
arrives. No future target is available to the notice handler.

| Visit | Built before draw extension | Receipt index | Draw target | Lead (ms) | Remaining window (ms) | Longest guarded interval (ms) | Measured extension (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
| scQuTC | 5 | 14 | 16 | 26.7 | 6.6 | 0.823 | 19.8 |
| VkTahh | 4 | 12 | 12 | 5.1 | 5.1 | 0 | 2.7 |
| IL1DHn | 4 | 9 | 11 | 29.9 | 29.9 | 6.707 | 6.2 |
| ME1J49 | 4 | 10 | 12 | 46.7 | 46.7 | 11.148 | 4.4 |
| 8t1OHD | 4 | 13 | 16 | 36.0 | 36.0 | 0 | 5.4 |
| aCnsAJ | 4 | 11 | 12 | 11.1 | 7.5 | 0 | 3.1 |

Start after the receipt, previous frame and preceding path work.
This preserves the pose step in scQuTC and notice initialization
in aCnsAJ. Remove page activity and Chromium tasks with clock
uncertainty. Only IL1DHn and ME1J49 had room for the entire
measured extension, even under the best common clock alignment.
Neither had the final draw index at receipt. At least four
admitted inputs were available beyond the built prefix in every
visit. The interval calculation makes no claim about task dispatch.

Set `OSAGE_DOOR_PATH=posted` for one background task immediately
after acceptance. Keep the same scheduled opening and frozen
commands. Stop after four additional inputs or the notice target
at acceptance, whichever comes first. The ordinary draw completes
the path synchronously when needed. Inspect `opening.posted` for
a completed, stale, unsupported or pending task. Require its
recorded foot sequence to match the complete collision replay.

In qoduTc both local software clients confirmed revision 4 and
the byte, position, reconciliation, observation, path and travel
checks passed. The first notice reached the page 18.1 ms before
draw 183. The request to extend from 4 to 8 was posted 16.6 ms
before that draw. The callback arrived 37.9 ms after the request,
with draw 184 already complete. It built zero points. The longest
unoccupied interval was 0.034 ms even at the best clock offset.
Draw 183 constructed eight inputs in 2.2 ms. Keep posting off by
default. A shorter extension still requires the browser to dispatch it.

### Direct commits for the isolated opening path

Time the same frozen inputs and extension boundaries on two
independent path walkers in Node. Use the existing single-body
kinematic commit for the candidate. Keep every sweep, panel check,
slope retry, support query and the ordinary camera unchanged.
Compare complete returned positions and contact metadata exactly
after each pair. Require the recorded path and independent full
replay to agree, and one direct update per recorded moving step.

```sh
node worlds/ville-paris/visit/route/check-walk-starts.mjs \
  "$manifest" "$wasm" "$trial" --opening-commits
```

The five visits below used the current walker. IL1DHn and ME1J49
used an earlier walker and are excluded from this test. Alternate
execution order, discard the first four pairs per visit and time
20 further pairs. Exclude walker construction and output checks.

| Visit | Inputs | World median (ms) | Direct median (ms) | Median paired saving (ms) | Faster pairs |
|---|---:|---:|---:|---:|---:|
| 8t1OHD | 41 | 6.124 | 4.399 | 1.566 | 18 |
| VkTahh | 44 | 6.377 | 5.020 | 1.345 | 16 |
| aCnsAJ | 42 | 12.624 | 9.011 | 3.913 | 19 |
| qoduTc | 39 | 5.797 | 4.450 | 1.397 | 18 |
| scQuTC | 32 | 4.505 | 3.467 | 1.036 | 18 |

With the integrated path adapter, the pooled paired median saving
was 1.495 ms over the complete path and 0.357 ms on the first
draw extension after the initial four points. In an earlier
standalone measurement it was 1.658 ms over the complete path.
These are local CPU timings. To assess display effects, run
`OSAGE_DOOR_PATH=direct` against `OSAGE_DOOR_PATH=prefix` with
the same browser controls and compare linked presentations.

The direct browser trial 4Xdfg5 recorded 39 updates on 39
inputs in 12 draw extensions. The path took 16.4 ms in total.
Draw 166 constructed four points in 5.2 ms. Draw 167 constructed
another eleven in 3.6 ms. The two clients confirmed revision 4,
and the byte, position, reconciliation, strict observation, path
slot and archived travel checks passed. The ordinary foot was
7.25 mm from the projected foot at release.

Exclude cZifSB, which timed out loading the contact scene, and
IUMCuv, which completed the visit but had a 1.624 ms spread in
clock offsets across 172 marks. Keep the 1 ms clock requirement.
The independent collision replay passed on IUMCuv. Do not use
its presentation intervals in the comparison.

The next prefix trial qNK34x confirmed revision 4. Its clock
spread was 0.186 ms over 146 marks. Byte, position, reconciliation,
path slot, archived travel, paired contact replay and
`--compare-path` checks passed. **Strict observation failed**
with `incomplete live restart`. The camera returned during draws
116–123 and joined at 124, the final open draw. There were no
marked restart draws. The direct trial joined at 180, with ten
marked draws before closure. Keep the paired diagnostic separate
from restart acceptance.

| Diagnostic | Direct 4Xdfg5 | Prefix qNK34x |
|---|---:|---:|
| Pre-launch CPU idle samples (%) | 77, 79, 76 | 25, 27, 23 |
| Frozen points computed | 39 | 38 |
| Path construction (ms) | 16.4 | 39.1 |
| Median presentation latency in restart window (ms) | 99.18 | 312.89 |
| Samples behind out of 48 | 31 | 44 |
| Gap to ordinary foot at release (mm) | 7.25 | 233.34 |

The launch samples describe only the initial conditions. The
unequal load, different command counts and missing post-join
observations preclude attributing the display difference to direct
commits. Keep the mode opt-in. Repeat with comparable host load
and reversed visit order. Require strict observation on both arms
before drawing conclusions about presentation.

### Strict comparison of opening path updates

For each visit root, save the trial in `trial/` and use
`--archive-control` to retain the served sources in `control/`.
Collect `vmstat 1 4` before and after the visit in `host-before.txt`
and `host-after.txt`. Run `vmstat -t 1` during the visit and keep
`host-during.txt`. Keep the page clock, rendering options, frozen
queue policy, profile and moving operator settings unchanged.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py --compare-path-restarts \
  "$manifest" "$wasm" "$prefix_root" "$direct_root"
```

Supply two chronological visits, or four with the second pair in
reverse order. The strict comparison adds a complete observed
restart to each path diagnostic and checks that every marked draw
has a linked presentation. Match archive contents except for the
direct adapter. Keep the CPU samples whose timestamp intervals
may overlap the 800 ms restart. The result uses direct minus prefix
for either launch order. For error, misses and first display delay,
subtract opposite endpoints. A range spanning zero cannot resolve
the sign. CPU idle differences are percentage points across the
observed samples. Inspect them before interpreting display changes.

Read `live_restart.displays_before_key_up` separately from the
reserve displacement count in `four_step_control`. The two bounds
count linked, marked images whose latest or earliest possible
presentation precedes key release. Clamp the earliest presentation
to draw completion. A display exactly at release is late. Include
the final caught image even when it has zero displacement. A
complete restart may have zero images shown while the key was held.

For the first input after the drain, also read
`live_restart.resumed_pipeline.before_key_up`. Count the returning
images and the join separately. These bounds cover the transition
from the first draw with the new input to the first marked restart
draw. If the pipeline is incomplete, leave the counts unavailable.

The reversed pair qqNW4V then bSj7Zp passed byte, position,
reconciliation, strict observation, archived travel, path and
paired restart checks. Both local SwiftShader clients confirmed
door 1035 through revision 4 in each visit.

| Observation | Prefix qqNW4V | Direct bSj7Zp |
|---|---:|---:|
| CPU idle before launch (%) | 0, 2, 10 | 61, 60, 66 |
| CPU idle around restart (%) | 0, 0, 0 | 0, 0, 0 |
| Clock spread (ms) | 0.188 | 0.184 |
| Path steps | 35 | 38 |
| Path cost (ms) | 38.40 | 31.30 |
| First returning draw completed after input (ms) | 95.80 | 36.40 |
| First returning image visible after input (ms) | 224.12–224.50 | 220.45–220.82 |
| Returning images before key-up | 2 | 2 |
| Join visible before key-up | No | No |
| First marked image after input (ms) | 618.10 | 658.24 |
| Marked images before key-up | 0 | 0 |
| Samples behind out of 48 | 45 | 44 |
| Position error p95 (mm) | 498.61 | 513.23 |

The direct walker recorded all 38 commits. The path took 7.10 ms
less in this pair. Both visits had a saturated CPU near restart
and different launch conditions. Both took five returning draws
before joining. The only marked image in each visit was the final
catch-up after release. The direct arm's marked image arrived
39.76–40.50 ms later. This pair does not establish a display
benefit. Keep the option off by default.

Two earlier images were still outstanding when each first
returning draw completed. The direct draw finished 59.4 ms
earlier relative to input, but its presentation led by only
3.31–4.05 ms. Investigate how much of that wait can be removed
without losing earlier visible motion or exceeding four steps.

### Pending swaps at the first return

The strict pair had two earlier images pending at the first returning
draw. Keep both. Skipping either would span about 187 mm of motion
against a four-step limit of 93.3 mm. The offline replay preserves the
elapsed part of the active swap, draw costs and submission times.
The recorded control must reproduce every presentation through the
first reserve image.

Even removing all remaining swap time on those two images advances
the first return by only 40.726 and 77.562 ms respectively. Both
visits could show three returning images before key release instead
of two. The join would still appear about 177 and 175 ms after release.
These are bounds on the archived schedules, not measured speedups.

Even with straight-line motion and the full allowance on every draw,
the closest pre-release targets remain 31.42 and 45.63 mm out of reach.
Check whether an earlier collision-tested callback can fit between
acknowledgement and release while keeping every earlier image visible.

### Return callbacks before key release

Run `node worlds/ville-paris/visit/route/check-walk-starts.mjs MANIFEST WASM TRIAL --return-slots`
on a linked opening with a recorded join. Match the replay's walker,
prediction and panel code to the served files. For an older walker, stage
the current replay modules beside copies of the visit's archived control
JavaScript. Keep the original archive intact.

Try one insertion per independent replay. After the empty acknowledgement
use the reconstructed empty foot only until the next event, even a repeated
acknowledgement. Later use the last selected ordinary foot. Reserve one
refresh interval between starts, a complete recorded callback and the
original page work. Expand Chromium tasks by the clock spread. The relaxed
control removes those tasks but retains the recorded long tasks, commands,
sends and acknowledgements. A sweep reaching an old target only establishes
geometric feasibility. It does not certify the live prediction at that time.

Keep both adjacent images fixed. Translate the copied submission by the
change in callback start. Allow no additional wait after receipt and the
previous presentation. Finish the copied draw and swap before key release
and no later than the next original compositor draw. Even a copy already
ready at the preceding presentation needs its full measured service time.

| Visit | Intervals | Page fits | Best serial margin with immediate readiness |
| --- | ---: | ---: | ---: |
| qqNW4V | 6 | 0 | −54.609 ms |
| bSj7Zp | 5 | 0 | −63.118 ms |
| scQuTC | 5 | 1 | −33.762 ms |
| 8t1OHD | 3 | 0 | −46.278 ms |
| IL1DHn | 5 | 0 | −60.133 ms |
| ME1J49 | 5 | 1 | −63.034 ms |

On the strict pair the closest page windows were 6.257 of 7.500 ms
and 9.678 of 9.800 ms. The relaxed control admitted copies after
155 and 156 in qqNW4V and 168 in bSj7Zp. Independent collision sweeps
reached the preceding ordinary targets in 78.43, 31.85 and 93.22 mm.
Their display deadlines had already passed by the time the preceding
image was visible. These results rule out insertion at the copied costs
on the fixed schedules. They leave open changing the path of existing
draws while retaining visible progress and the four-step bound.

### Reach of existing visible return draws

For each return image shown before key release at both clock bounds,
measure the horizontal chord to its recorded ordinary target. Subtract
the sum of the intervening movement caps with 0.1 mm tolerance per
draw. Repeat from three anchors. The first is the last ordinary foot
before projection, the second is the last stationary repeated path point
(or the first anchor if none), and the third is the last projection.
A positive remainder excludes a join even on a straight unobstructed path
with that anchor and schedule. Zero still requires collision replay.

On qqNW4V the second visible target (154) needs at least 101.21 mm
more progress before return. Even redirecting every projection from
the outset leaves 100.08 mm missing. On bSj7Zp target 166 needs
45.63 mm more before return. The full projection budget could cover
that chord, but frames 156 and 157 stayed at index 4. The path was
only extended to 17 at draw 158. The recorded receipt followed the
start of 157 by 38.9 ms. Keeping the foot at 157 leaves 44.68 mm
missing even with all subsequent draws redirected.

Of eleven visible targets across six visits, nine remain out of reach
from the first anchor and all eleven from the second. Changing only
the direction of the return cannot close these gaps. Check when an
earlier projection can be authorized and presented before the hold.
Keep the recorded receipt as a hard boundary for using its contents.

### Evidence available at a held preview

Run the [return insertion replay](#return-callbacks-before-key-release).
Inspect `preview` alongside `bounds` and the visibility of each following
image. Require the original closed-panel anchor, the next observed open
revision, and the same session, actor, owner epoch and frozen sequence
range. Match the private extension to the wire report. Count rejected
acknowledgements between draws. Only receipt or an accepted replacement
pose can end the unchanged preview. Exclude a pose arriving first or
tied with receipt from this notice-first calculation.

In bSj7Zp the collision replay reached path index 4 at draw 155.
Draw 156 followed eight rejected acknowledgements and draw 157 followed
no further acknowledgement. Both remained exactly at the preview
endpoint. The first matching extension was available 38.900 ms after
the camera timestamp at 157. It allowed index 15 at receipt. The next
accepted pose completed another 21.600 ms later. Draw 158 used index 17.

To bound a different preview, allow any point within 10 cm of the
unchanged anchor before receipt. Credit every subsequent sweep its full
cap plus 0.1 mm tolerance. The two visible targets still lack 60.32 and
37.99 mm. Work backwards from each ordinary target to find the last
draw that could start closing the chord from the edge of that radius.
Discard a deadline if all draws from the preceding ordinary foot lack
enough travel. This excludes nine of eleven visible targets across the
six visits. The two remaining targets both require an extension by
157. This is a necessary timing condition, not permission to use a
future notice or evidence that a straight chord clears the door.

The same-host clock interval puts the maximum delivery time at
126.291–128.917 ms from admission, against 165.191–167.816 ms measured.
The common clock offset cancels when comparing the two task starts.
The task containing receipt began 37.392 ms after the task containing
draw 157. Receipt followed its own task start by 1.608–1.914 ms.
Moving the listener to the start of that same task cannot help. Trace
the independent stream read separately from listener dispatch before
attributing any delay to transport. The datagram history describes a
different lane.

### Independent opening read and listener clocks

Use the moving operator procedure with private openings and the page
wire capture. Only an observed private visit enables the reliable
frame callback for this measurement. On each connection match the SDK
envelope object observed after decoding to the same object delivered
to the visit. Keep only the stream offsets and the two SDK times.
A value can wait for admission of its companion. Do not join by the
component value or by its position among the delivered updates.
Discard the mapping on use. A record dropped by the SDK does not
create a delivery sample.

Run `check-door-walk-bytes.py` before `--return-slots`. Each traced
private opening must have increasing nonoverlapping stream ranges and
ordered read, decode and listener times. Equal read times are possible
when one chunk completes several frames. Earlier archives without this
instrumentation retain their original reports. A missing match in a
traced visit invalidates the measurement, without changing delivery.

The SDK read clock marks completion of the application frame in the
browser reader. Admission to read includes publication, transport and
browser scheduling. Read to decode includes framing. Decode to listener
can include waiting for the entity. Only the first interval needs the
host clock bounds. A positive `read_from_deadline_us` already excludes
the target at read completion even with free decoding and dispatch.

Use the following report even when there is no complete restart after
camera return. Require both network and position reductions first.

```sh
node worlds/ville-paris/visit/route/check-walk-starts.mjs \
  "$manifest" "$wasm" "$trial" --opening-reads
```

For each matching record clip the union of page-thread tasks to the
admission-to-read interval. Contract tasks by clock spread and use
the latest possible admission for a lower bound on occupied time.
Expand tasks and use the earliest admission for the upper bound.
Subtract the expanded union from the shorter interval for a lower
bound on uncovered time. Report the largest uninterrupted opening
separately. A gap does not prove that the browser already had bytes
available to deliver.

O2Ps7Z delivered eight private records, three at revision 1 and five
at revision 3. At the first revision 3 restart (5482), admission to
read took 158.011–162.388 ms. The reader covered offsets [151,196).
Decoding took 0.2 ms and listener dispatch another 1.2 ms. The page
thread spent 112.135–119.000 ms in recorded tasks. At least 39.011 ms
remained uncovered, including one interval of at least 14.397 ms.
The median admission-to-read time across the five return records was
114.843–119.220 ms. Two of them completed in the same read.

Both clients confirmed revision 4. Byte, position, reconciliation,
recorded control and insertion replays passed. The first return draw
was 142 and the join was 154. There was no marked reserve interval.
Exclude this visit from strict restart comparisons. The earlier attempt
riCwrt failed to create a WebGL context. A concurrent test reported
a temporary storage quota error. O2Ps7Z used a fresh temporary directory
on the development volume.

JhDukp confirmed revision 4 with three private deliveries. The first
return record covered [0,45) for restart 5468. Admission to read was
92.578–95.942 ms, read to decode 1.0 ms and decode to listener 0.4 ms.
The next two records had a combined read-to-listener cost of 4.3 ms
and 5.0 ms respectively. Across both trials all eleven records spent
more time before the read than between the read and listener.
This does not locate network arrival or establish a rendering gain.

The byte, position, reconciliation and independent read checks passed.
Exclude JhDukp from the strict camera cohort. The last accepted closed
pose had 19 pending inputs at ordinal 671. Further closed-panel steps
filled the window to 48 at ordinal 700 with applied sequence 5467.
The next acknowledgement at 701 was rejected. The opening path began
at 5467 with head 5515. The original replay required an already
frozen pose. The following check verifies the later fill separately.

### Filling the closed window after an accepted pose

Keep the original pose, its foot, and its ordinal. For a window that
is still growing, require zero resume threshold and uninterrupted
ordinals through the last event before opening. Each new step must
extend the head by one on the same closed revision, actor, connection
and owner epoch. Rejected acknowledgements cannot advance the head or
replace the anchor. Only the step reaching 48 pending commands can
start the drain. Reject a partial fill at the requested cutoff.

Run the recorded control and the path and travel checks on the same
local trial. The latter two use the browser replay's collision walker.

```sh
python3 worlds/ville-paris/check-door-notice-draws.py --recorded-control "$trial"
python3 worlds/ville-paris/check-door-notice-draws.py --path-slots "$trial" "$manifest" "$wasm"
python3 worlds/ville-paris/check-door-notice-draws.py --travel-limits "$trial" "$manifest" "$wasm"
```

Rebuild the original pending commands against the closed leaf from
the accepted foot. Check the reconstructed position at the anchor
and both ends of each later command within 0.1 mm. Reset at the same
foot to compute the open path. The Python and JavaScript checks must
agree on the initial count, added count, final ordinal and completion
time. Visits that were already draining retain their previous reports.

JhDukp replayed 19 initial and 29 additional commands with zero
recorded position error. The first accepted replacement (5469)
preceded the private listener by 2.5 ms. The listener could not
supply an earlier preview. The open path used eight projected draws
(105–112). Return began at 113 and joined at 117, after the last open
image at 115. The live restart check still excludes this trial because
there is no marked reserve interval. The local and archived travel
reports matched byte for byte.

At release the ordinary foot was 373.28 mm away. The straight-line
lower bound requires four extra draws. None fit the complete recorded
work. At 10% of callback cost, the conservative timing model found
four insertions, but collision replay advanced only 46.4, 93.3, 93.3
and 46.7 mm on those insertions. The final gap remained 93.42 mm.
Counting available draws alone cannot establish that their targets
permit enough movement.

### Movement toward known projection targets

Run `check-door-notice-draws.py --travel-limits TRIAL MANIFEST WASM [CONTROL]`
and read `projection_capacity.{guarded,best}.movement`. Keep the original
callbacks and compositor delays. Vary only the inserted page cost from
1 to 1000 thousandths of the corresponding callback, rounding each
duration up to a whole microsecond. A higher successful fraction means
less work needs to be removed. The count threshold tests at least one
copy even when the geometric lower bound is zero. On bSj7Zp the
recorded allowance covered the straight line but the camera finished
139.96 mm from its last target.

At each cost retain the maximal vectors of feasible insertion counts,
one count per gap. Each vector uses a single clock alignment. Shorter
work preserves every feasible subset, so equal maximal vectors at both
ends of a cost interval certify its interior. In each gap collision
replay takes the original draw, then zero or more copies toward the
same selected point. A later turn can make an earlier copy harmful.
Merge identical 3D positions after each gap, keeping the shorter
schedule. The four-step setting gives the same cap for every positive
time increment. Replay each chosen subset at its actual timestamps
and check all three final coordinates.

The table reports the largest retained work percentage reaching the
last selected point within 0.1 mm horizontally and 1 mm vertically.
A distance instead gives the smallest remaining horizontal gap if
no fraction succeeds. Completed copies finish before the opening
acknowledgement empties the window. Presented copies also have to
display strictly before that event. Guarded schedules tolerate the
entire measured clock uncertainty. Best schedules need only one
common alignment.

| Visit | Guarded completed | Guarded presented | Best completed | Best presented |
| --- | ---: | ---: | ---: | ---: |
| JhDukp | 93.32 mm | 326.63 mm | 0.1% | 186.64 mm |
| O2Ps7Z | 280.32 mm | 280.32 mm | 280.32 mm | 280.32 mm |
| qqNW4V | 35.5% | 35.5% | 38.1% | 38.1% |
| bSj7Zp | 100% | 69.9% | 100% | 72.0% |
| scQuTC | 100% | 100% | 100% | 100% |
| 8t1OHD | 116.56 mm | 116.56 mm | 0.1% | 23.33 mm |
| ME1J49 | 116.65 mm | 116.65 mm | 23.33 mm | 116.65 mm |
| IL1DHn | 46.64 mm | 93.29 mm | 46.64 mm | 93.29 mm |

No schedule reached the recorded ordinary prediction in any visit.
On JhDukp two copies after draw 110 and one after 111 matched the
four-copy guarded result at 10% cost. With a favourable alignment,
three after 111 and one after 112 reached the path point at 0.1%
cost, still 0.22 mm from the ordinary foot. These are counterfactual
page budgets. The presented filter applies to inserted images only.
An original draw that finishes the movement may itself appear after
release. Check the last visible foot separately before inferring
what a visitor would see.

### Last visible foot before release

For each winning schedule read `visible` beside `replay`. Recompute
the original feet after insertions. Merge original display times
with translated copy displays and select the smallest strictly
positive lead over release. Use the same common clock shift as the
schedule. For the empty control use the latest guarded display or
the earliest favourable one. If every projected image is late, look
back to the last displayed foot before projection.

These are distances to the final path point for the schedules
selected by `movement.presented.target`. An asterisk marks a copy
after the indexed original draw. The same image index can show
different feet after different earlier sweeps.

| Visit | Final computed index | Guarded visible index | Guarded gap (mm) | Best visible index | Best gap (mm) |
| --- | ---: | ---: | ---: | ---: | ---: |
| JhDukp | 112 | 110 | 513.28 | 110* | 373.28 |
| O2Ps7Z | 141 | 138 | 560.24 | 138 | 560.24 |
| qqNW4V | 152 | 149 | 265.20 | 149 | 265.20 |
| bSj7Zp | 164 | 161* | 233.28 | 161* | 233.28 |
| scQuTC | 176 | 173 | 238.13 | 173 | 238.13 |
| 8t1OHD | 158 | 155 | 396.49 | 155 | 303.24 |
| ME1J49 | 155 | 152 | 396.59 | 152 | 396.59 |
| IL1DHn | 121 | 118 | 349.93 | 118 | 349.93 |

All three computed guarded hits still leave 233–266 mm visible.
These results compare the same schedules at two different points
in the presentation pipeline. They do not establish the smallest
possible visible gap. Optimising that gap requires keeping distinct
visible prefixes even when their final computed positions coincide.

### Minimising the visible gap

In the same travel report compare `movement.full_cost` with
`movement.visible`. Both minimise the horizontal gap at the last
display strictly before release. The first keeps the measured page
duration for each extra draw. The second searches the same thousandth
grid as the computed movement test. Equal distances favour more
retained work and then fewer copies.

Partition the clock shifts by the last visible original draw. Even
identical slot counts can describe different lengths of visible
motion. Within each partition use only timely copies, since later
ones cannot affect an earlier display. Include the empty schedule
at full cost. Stop the search after the last visible original and
its copies, score the distinct feet there, then replay each winner
through all remaining originals. Check the visible foot again from
the merged display times. Compare it with the unchanged walk at the
same clock shift. The ordinary prediction and last selected path
point are separate objectives.

The table reports gaps to the last selected point in millimetres.
Gain compares the guarded grid winner with its unchanged control.
Cost is the percentage retained for the grid winner. The final
column allows one favourable alignment for the entire visit.

| Visit | Guarded full cost | Guarded grid | Gain | Cost | Favourable grid |
| --- | ---: | ---: | ---: | ---: | ---: |
| JhDukp | 559.83 | 513.28 | 46.54 | 30.5% | 373.28 |
| O2Ps7Z | 560.24 | 560.24 | 0 | 100% | 560.24 |
| qqNW4V | 358.51 | 265.20 | 93.31 | 35.5% | 163.29 |
| bSj7Zp | 326.51 | 233.28 | 186.54 | 69.9% | 233.28 |
| scQuTC | 238.13 | 186.59 | 144.87 | 32.9% | 186.59 |
| 8t1OHD | 396.49 | 396.49 | 0 | 100% | 303.24 |
| ME1J49 | 489.93 | 396.59 | 93.34 | 40.7% | 396.59 |
| IL1DHn | 419.91 | 349.93 | 69.99 | 40.4% | 326.58 |

Two full-cost copies improved the guarded visible gap, one per
visit. On bSj7Zp a 10.3 ms copy after 161 gained 93.31 mm with
28.877 ms of display lead. On scQuTC an 8.7 ms copy after 172
gained 93.34 mm with 84.469 ms of lead. Reducing the latter cost
to 32.9% improved the visible gap by another 51.54 mm even though
the earlier schedule already reached the computed target.

No tested schedule reached the visible target. These bounds use
future task and presentation times. A browser deciding whether to
draw has only the observed prefix. A practical check must account
for unnecessary copies and interference on the other six visits.

### A single extra draw from observed work

Read `projection_capacity.dispatch` in the same eight travel reports.
Each variant can dispatch at most one copy per opening. The rule
observes the last selected point, the projected foot and the cost of
the draw just completed. Require at least 0.1 mm of horizontal travel
remaining. The refresh variant admits a measured duration up to
16,667 µs. The reserve variant allows 11,111 µs, leaving a third of a
refresh for other work. Both charge the entire measured callback.

The timer becomes eligible one refresh after the camera sample and
at least 1 ms after completion. The send variant waits for the first
prediction send call ending at or after eligibility and adds 1 ms.
The call need not offer a datagram. Assume prompt delivery unless
a task already occupies the main thread at the nominal alignment.
Advance through such tasks until the thread becomes free. A new
original draw or release cancels a stale request. No future task
or presentation time can move the chosen attempt to a better gap.

Only after dispatch, expand tasks by clock uncertainty and check
page interference, spacing to the next original, completion before
release and compositor order. A conflict consumes the attempt.
For timely conflict-free copies, replay the collisions and measure
the change in distance to the final target at the last visible
image against the same guarded control. Gains or losses below
0.1 mm in magnitude count as neutral.

| Rule | Idle visits | Conflicts | Late | Neutral | Loss | Gain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| timer_refresh | 5 | 3 | 0 | 0 | 0 | 0 |
| send_refresh | 5 | 3 | 0 | 0 | 0 | 0 |
| timer_reserve | 6 | 2 | 0 | 0 | 0 | 0 |
| send_reserve | 6 | 1 | 0 | 0 | 0 | 1 |

Every conflict overlapped the guarded page intervals. Both refresh
variants also violated spacing after draw 171 on scQuTC. They
attempted draw 147 on qqNW4V and 160 on bSj7Zp. The reserve variants
skipped qqNW4V and attempted 161 on bSj7Zp and 172 on scQuTC.
JhDukp, O2Ps7Z, 8t1OHD, ME1J49 and IL1DHn remained idle throughout.

For scQuTC the send with reserve produced an 8.7 ms copy with
83.942 ms of display lead. On original image 173 the visible gap
fell from 331.46 to 238.13 mm. The copy could start 527 µs earlier
or 2,432 µs later and still fit. On bSj7Zp the corresponding
10.3 ms copy missed the entire guarded interval. It would have
needed to start 12,797 to 12,900 µs earlier. A later timer cannot
recover that opportunity.

These inclusive ranges come from `windows_us`, relative to the
attempted start. They are retrospective diagnostics only. A
positive display lead alone does not establish available page
time. These rules were evaluated on the same visits used to find
the full-cost opportunities. They do not establish browser timer
latency or a general benefit. Keep the live draw loop unchanged.

### Checking recent send intervals before dispatch

The `send_cadence` variant can veto the single `send_reserve`
attempt. At dispatch, require the triggering prediction send call
to remain the latest completed call and to have recorded at least
four pending commands. Use the four most recent completed calls.
Keep a third of their shortest completion interval for other
tasks. Subtract the time since the last completion from the
remaining two thirds, rounded down to whole microseconds. Require
the entire measured copy duration to fit. A veto ends the attempt
without trying a later frame.

The rule was chosen after inspecting bSj7Zp and scQuTC. In the
initial eight replays it kept the single 93.34 mm gain and vetoed
the conflict. The other six visits remained idle. Check the same
rule on archived trials with `--travel-limits TRIAL MANIFEST WASM CONTROL`.
The additional visits were qNK34x, VkTahh, qoduTc, 4Xdfg5, EYEuo3,
UFiBxs, cCiquH and uvWyXj. Seven stayed idle and the remaining
attempt on qoduTc was vetoed.

| Visit | Draw | Last three intervals (ms) | Pending | Budget (µs) | Cost (µs) | Outcome |
| --- | ---: | --- | ---: | ---: | ---: | --- |
| bSj7Zp | 161 | 12.0, 40.7, 19.4 | 14 | 7,000 | 10,300 | Veto |
| scQuTC | 172 | 38.0, 25.8, 19.7 | 18 | 12,133 | 8,700 | Gain |
| qoduTc | 184 | 23.0, 9.6, 27.1 | 39 | 5,179 | 6,900 | Veto |

The duration screen covered 37 local walking controls. Only nine
contained a projected callback costing at most 11,111 µs, measured
by subtracting separately rounded start and end times. All nine
are among the sixteen complete replays. The screen does not test
whether any such callback has remaining motion.

The extra visits test rejection of one conflicting attempt. None
supplied a second positive example. The observed send spacing
cannot guarantee timer service or future page availability. Keep
the decision offline until an independent implementation reproduces
the choices from the event stream and a separate trial shows a gain.

For older visits, verify the archived modules and tools against
their receipt before staging the served JavaScript alongside the
current measurement scripts in a temporary directory. UFiBxs used
a different walking view. A prefix visit predating the idle sweep
module uses the current idle helper only for the hypothetical
preparation probe. Leave the original archive intact.

### Replaying projection decisions as events

Run `check-door-notice-draws.py --travel-limits TRIAL MANIFEST WASM [CONTROL]`
and inspect `projection_capacity.dispatch_events`. The gap calculation
records cancellations, dispatch and veto. The JavaScript replay
reconstructs the opening path from recorded commands and reads the
original page events. It gets the main thread identifier and clock
offset for timer delivery. The consumer sees no compositor deadlines,
selected slots or Python decisions.

Each opening has a separate timer. Send completions update its
four-entry history even before projection. A projected frame can
arm a request on the first eligible send. The driver advances a
due timer through busy intervals on the page clock. It delivers
events at the same timestamp before waking the timer. The next
draw invalidates the old ticket and release ends the opening.
A late callback must present the original ticket by identity.
A cancelled ticket cannot trigger a replacement or spend its budget.

The check requires equal ordered records, including the frame, cost,
due time, actual event time, outcome and cadence evidence. A dispatch
is a request to draw. The separate interference and collision checks
still determine whether it would have helped.

| Visit | After draw | Timer delay beyond due (µs) | Available (µs) | Decision |
| --- | ---: | ---: | ---: | --- |
| bSj7Zp | 161 | 0 | 7,000 | Veto |
| scQuTC | 172 | 0 | 12,133 | Dispatch |
| qoduTc | 184 | 221 | 5,179 | Veto |

The two implementations agreed on all sixteen visits in the
preceding comparison. The other thirteen event lists were empty.
No archive exercised cancellation. Removing the new event list
left all previous report values unchanged.

The archive for scQuTC produced the same travel report as local
replay, byte for byte. These comparisons model delivery at the
first available instant. They do not measure browser timer latency.

Run `python3 worlds/ville-paris/test-door-admission-matrix.py -k test_projection_events_match`
for the 384 combinations of copy cost, pending commands, frame
spacing, task duration and release time. These include cancellation
and replacement. The JavaScript tests in `check-walk-drain-view.mjs`
also exercise a stale callback and delivery at the exact boundary.

### Checking timer delivery with a simulated browser clock

Run `node --test --test-name-pattern=scheduler worlds/ville-paris/visit/route/check-walk-drain-view.mjs`.
The scheduler receives a microsecond clock, millisecond timeout
operations, a visibility event target, an abort signal and a function
that reads the current walking state. It records decisions only.
Each wake must belong to the current alarm. Reschedule an early
wake and ignore callbacks left over from a cleared alarm.

Bind the predictor and walk grant at creation. Bind the opening,
open panel, revision, owner epoch and command head on projection.
Check them again at sends and wakeup. Cancel on the next original
frame, even if it skips rendering. Close on hiding, abort, loss of
graphics or grant, changed predictor, changed opening or panel,
or the end of draining. The caller must close the scheduler on
session changes that may occur entirely between two observations.

The test uses a walking predictor and a separate camera capsule.
It compares the predictor and view before and after the callback,
including a duplicate wake. It also reproduces the four completion
times and pending counts leading to each recorded delivery with
a simulated clock. The send rule alone would allow an extra 3,433 µs
of lateness on scQuTC. The measured guarded interval ends after
2,432 µs. A callback 2,433 µs late would therefore have passed the
send rule despite interfering with recorded work.

The scheduler additionally charges the elapsed time since the
triggering send against the same 11,111 µs refresh budget used at
draw completion. Compare the full copy cost with both remaining
budgets. The clock test checks the final accepted microsecond
and the first rejected one.

| Visit | Send budget (µs) | Refresh budget at delivery (µs) | Cost (µs) | Result |
| --- | ---: | ---: | ---: | --- |
| bSj7Zp | 7,000 | 10,111 | 10,300 | Veto |
| scQuTC | 12,133 | 10,111 | 8,700 | Dispatch |
| qoduTc | 5,179 | 9,890 | 6,900 | Veto |

The scQuTC dispatch now tolerates 1,411 µs beyond the requested
1 ms. The next microsecond causes a veto. The three recorded
decisions are unchanged. Only one visit supplied a positive case.
Neither the simulated clock nor the retrospective interval proves
timely delivery on another visit. No browser draw was added.

For a fixed-prefix sensitivity check, keep the four recorded send
completions and vary delivery from its recorded instant through
4,000 µs later, one microsecond at a time. Compare each decision
with the inclusive offsets in `send_reserve.windows_us`. No later
send or original draw falls within these three ranges. Of 12,003
simulated wakes, 1,412 passed, all within the guarded interval of
scQuTC. The scheduler declined 1,021 other starts within that
interval. The two remaining visits admitted no starts. This sweep
varies delivery directly and does not simulate a different task
queue for each delay.

### Delayed wakes across the recorded event stream

Run `check-door-notice-draws.py --travel-limits TRIAL MANIFEST WASM [CONTROL]`
and read `projection_capacity.scheduler`. Repeat each opening with
every integer delay from 0 to 4,000 µs, then 8, 16, 32, 64 and
128 ms. Use the same delay for every timer requested within a run.
Apply it to the due time before advancing through occupied spans.
Several different delays can therefore yield the same wake time.

The scheduler receives the selected point and foot after each
projected draw. Its host retains the four most recent prediction
send completions before the first projected draw. Reconstruct the
pending queue from the accepted pose and any subsequent verified
fill. On JhDukp, the last accepted closed pose accounted for only
19 commands. Another 29 steps completed the frozen window. Check
the command head against the reconstructed queue at each draw.

Replay later sends, accepted poses, draw boundaries and release
before delivering a timer tied with one of those events. A fresh
frame can replace an invalidated timer. The replay models one
visible page, one grant and the open panel through the projection.
The separate scheduler tests exercise changes to these conditions.

The gap calculation independently delays the requested time and
advances through busy intervals. Compare the entire sequence of
cancellations, dispatches and vetoes with the JavaScript scheduler.
Check arrival time, remaining refresh and send budgets, measured
cost and preceding send intervals. Classify conflicts only after
the decision. A timely copy requires positive translated display
lead under the guarded alignment. The `unsafe` count includes
each conflicting or late dispatch once, even if several constraints
fail. The individual conflict counts can overlap.

| Visit | Dispatch | Veto | Ended cancelled | Cancelled tickets | Vetoed feasible starts |
| --- | ---: | ---: | ---: | ---: | ---: |
| scQuTC | 1,412 | 2,591 | 3 | 6 | 1,021 |
| bSj7Zp | 0 | 4,004 | 2 | 5 | 0 |
| qoduTc | 0 | 4,003 | 3 | 3 | 0 |

The sixteen visits from the event comparison yielded 64,096
runs. JavaScript and Python agreed on every ordered record.
Thirteen visits remained idle across all 4,006 delays each. The
other three produced 10,598 vetoes, 1,412 dispatches and eight
runs ending in cancellation. Fourteen individual tickets were
cancelled. Removing the scheduler summary left the earlier
report values unchanged in every visit.

No dispatched copy conflicted with the guarded intervals or
missed its translated display deadline. All 1,412 dispatches
come from one recorded visit. They represent different delays
on the same draw, not independent observations of browser behaviour.

On scQuTC the minimum display lead for a dispatched copy was
82,531 µs. The send check alone would have admitted 1,001
conflicting cases. The additional refresh budget rejected them.
A vetoed feasible start means that the timing model allowed a
copy. It does not imply a measured improvement in walking.

The synthetic matrix repeats 384 combinations at seven wake delays.
It checks exact equality of the two event streams, including a
cancelled ticket followed by a replacement. Separate controls change
only later page occupancy or the display deadline and require the
same decisions with different conflict scores.

## Observing page timer delivery without drawing

For an approved moving-operator visit, add
`OSAGE_DOOR_PROJECTION_TIMER=1` to the page observer
(`OSAGE_DOOR_NETWORK=page`). Keep `OSAGE_DOOR_TIMELINE=frames`,
`OSAGE_DOOR_PAGE_WORK=1`, `OSAGE_DOOR_PRIVATE_DRAW=frame` and
`OSAGE_DOOR_RESUME_AT=0`. The observer loads the scheduler only on
request. The page records the end of each send and the cost of the
original frame. The first eligible send requests a one millisecond
timeout. The callback records its actual wake time and checks both
budgets. It has no draw callback and sends no input.

The version 1 `projectionTimers` receipt lists projected frame indices,
requests in `arms` with the triggering send cycle, and terminal
`events` with the last completed cycle. Times are integer microseconds
from the same origin as the captured frames. The next display cancels
a pending request. Release, panel replacement, a hidden or unloaded
page, graphics loss and observer shutdown end observation. A cancelled
callback cannot consume a later request.

Archive the served timer with the control sources. Run
`--travel-limits` with that control and matching local timer source.
Read `projection_capacity.observed_timer` for request and cancellation
counts, outcome and delivery delay in microseconds. Replay checks the
send prefix, request time, cancellation window and decision independently.
Interrupted visits without complete frame or release evidence cannot
establish a valid measurement. Older traces omit this result.

Controlled tests exercise the injected observer with a predictor and a
manual clock. A dispatch means the callback would have allowed work.
Measuring a change in presented movement still requires a separate trial.

### Separating timer overhead from page work

The page marks the decision inside the timeout as
`osage.projection.<frame index>`. Retain only the numeric index and
ordinary trace timing fields. For a delivered request, require one
mark on the walking thread inside a single `TimerFire` enclosed by a
single `RunTask`. Check the recorded wake against the start of that
timer and the mark with the measured clock spread. Cancelled and
idle observations have no mark.

Read `observed_timer.comparison` under `projection_capacity`. At the
actual callback time, score the attempted work against all captured
tasks (`with_task`) and again after excluding just the enclosing
`RunTask` (`without_task`). The first includes the observer itself.
The second is optimistic because other work in that task may also
disappear. Preserve every independent page interval, later task,
frame boundary and compositor constraint. Both scores use the same
translated display deadline and never change the recorded decision.
The original scheduler report still includes all tasks.

For `matching_host_delays_us`, replay the sampled host delays before
page occupancy, excluding the enclosing task when there is a wake.
Match all tickets, outcomes, wake time and budgets. Normalize each
validated cancellation to handler entry for the model. Report closed
ranges of consecutive matching samples. An empty list means no sampled
constant delay reproduced the observation. Idle receipts have a null
comparison. Cancellation-only receipts carry matching ranges without
a wake score. Several host delays can yield the same observed delay
when the page is busy.

Run this isolated Chromium check with a fresh output path. It uses
a synthetic two millisecond frame, a local predictor, a real timeout
and no renderer or regional connection.

```sh
node worlds/ville-paris/visit/route/check-door-observer-replacement.mjs "$out/page.json" --projection
```

One fixture run delivered 3,200 µs after the requested deadline.
The mark was 886 µs after the recorded wake on the aligned clock.
The independent receipt check recovered a dispatch with 6,911 µs
of refresh budget. This exercises the clock and collection path.
No Paris presentation or change in walking speed was measured.

In a separate in-memory control on scQuTC, adding an 80 µs synthetic
task at the simulated frame 172 wake created a page conflict. Removing
only that task recovered the original window from 527 µs before to
2,432 µs after the wake. Only the zero-delay sample reproduced this
injected event. The unchanged archive replay produced identical JSON.
