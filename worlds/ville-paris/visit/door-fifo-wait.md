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

In all sixteen visits the first packet to replenish the empty regional queue after restoration was an ordinary prefix. Later, nine extensions admitted 93 commands attributable to shifted offers. Keep the ordinary sender as default. The most consistent gain worth isolating next is page WebTransport, where both orders favoured the candidate for crossing and for agreement. Compare the time to the first applicable command and the subsequent position error on matched recovery traces. [Ingress attribution](door-hinted-ingress.md)

The local raw data are under `bench/out/agent-roadmap/grenelle-admission-balanced/`. The reducer checks both clocks for order, verifies all four durable revisions, reconstructs the actual walking writes and recomputes agreement from the received poses. From the repository root, with the server and manifest used above

```sh
python3 worlds/ville-paris/summarize-door-admission.py "$matrix" "$server" "$manifest" "$matrix/comparison.json"
```
