<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Earliest causal service for the Grenelle walking FIFO

The eight frozen S5 sessions contained 9,043 genuine commands and 7,055 completed two-substep ticks of the controlled walkers. The observed region applied every number in the first FIFO slot that its actual admission allowed. Even granting the gateway direct access to the physics scheduler, the best work-conserving FIFO on the recorded pairs produced **32.51 cm simultaneous error at p95**, the same as observed over 3,152 walking poses. This is a service bound for the captured input and tick dates.

## Replay contract

For command `n`, find the first slot whose read cutoff is at or after arrival. Its earliest service index is the larger of that index and one plus the index assigned to `n−1`. This recurrence preserves FIFO order, confirms each real input once, runs at most one movement per slot, and leaves earlier empty slots unused. The controlled Paris actor uses a static height grid. Replaying all true movements through `Walk::step` reconstructed its published positions within 0.1 mm. A neutral step held the reached pose within that tolerance. Each variant uses the same two 1/60 s substeps per region tick and preserves total simulated time and distance.

* **Observed** uses acceptance by the world controller and its recorded physical slot times. The reconstructed application timestamp matched the log for all 9,043 numbers, including through cutoff and recovery.
* **Gateway, one read** lets the first actual physical slot of each tick read all numbers already dispatched by the gateway. Both slots consume from that prefix.
* **Gateway, two reads** can use any number seen by the gateway by the completion of each actual slot, including between the two executions. The gateway logs before it forwards an intent to the region; the region still has to validate and dispatch it. Using completion as the read deadline also grants zero computation time. These two variants are optimistic latency bounds.
* **Gateway, spaced slots** gives every recorded tick period a slot at its midpoint and one at its endpoint, with a gateway read at each. It retains actual tick jitter, exact slot count, real movement speed and FIFO constraints. The first period uses the nominal 30 Hz interval. It does not add extra slots after a delayed tick or assume a perfectly punctual host.

The walking windows start 0.5 s after each forward key-down and end 0.3 s before the stop or cut. Latency is grouped by first local numbering and includes later service. Distances compare the recorded local physical capsule to the candidate's last **already applied** numbered pose at the same region timestamp. They use the same deduplicated published sequence samples for all variants. The comparison includes the effects of browser stalls and historical corrections. It does not hold an extra candidate step back until a former publication boundary. Client feedback and packet arrivals are frozen.

## Reading inputs, service capacity and position

| Mode | Dispatch to first eligible slot, ms p50 / p95 | Additional wait behind earlier inputs, ms p50 / p95 | Dispatch to actual service, ms p50 / p95 | Queue after tick, inputs p50 / p95 | Simultaneous error, cm p50 / p95 |
|---|---:|---:|---:|---:|---:|
| Observed | 17.87 / 33.04 | 99.09 / 198.47 | 107.26 / 204.93 | 5 / 11 | 18.55 / 32.51 |
| Gateway, one read | 17.26 / 32.59 | 98.85 / 198.47 | 106.43 / 203.70 | 5 / 11 | 18.55 / 32.51 |
| Gateway, two reads | 16.86 / 32.46 | 98.96 / 198.63 | 106.43 / 203.70 | 5 / 11 | 18.55 / 32.51 |
| Gateway, spaced slots | 8.36 / 16.27 | 100.19 / 186.01 | 108.43 / 196.13 | 6 / 11 | 20.81 / 32.51 |

The latency columns cover 6,445 moving inputs. Their percentiles are separate and should not be added. First send to gateway dispatch took 42.57 / 59.70 ms p50/p95. On observed admission, the first physically eligible slot followed the regional read by just 0.23 / 2.03 ms. The dominant wait occurred after that point. Giving clustered slots direct access to gateway arrivals advanced 546 of 9,043 commands across the full sessions, with no later commands. Spacing the two slots advanced 2,604 and delayed 4,033. Earlier first service can leave one slot unusable when two or more inputs arrive late in a tick.

The next table separates the two transports. The observed dispatch-to-service value is for moving inputs first numbered in that phase. The drain after restoration produced no fresh moving inputs; poses from earlier commands still exist there. Cut pose statistics are sparse, with only three distinct WT sequences in total. The individual receipts and the JSON report retain sample counts for all distributions.

| Link | Phase | Published poses | Observed dispatch to service p50 / p95, ms | Simultaneous p95, cm: observed / direct gateway pair / spaced |
|---|---|---:|---:|---:|
| WS | first walk | 752 | 95.91 / 180.64 | 27.84 / 25.52 / 27.85 |
| WS | restart | 819 | 97.24 / 173.36 | 27.77 / 27.77 / 27.77 |
| WS | outage | 20 | 114.65 / 238.55 | 88.15 / 88.15 / 88.15 |
| WS | restored, draining | 76 | — | 81.16 / 81.16 / 81.16 |
| WS | fresh movement | 265 | 66.96 / 134.38 | 20.84 / 20.84 / 23.15 |
| WT | first walk | 802 | 136.93 / 240.28 | 37.16 / 37.16 / 37.16 |
| WT | restart | 779 | 122.25 / 180.25 | 27.87 / 27.87 / 30.16 |
| WT | outage | 3 | 162.00 / 354.25 | 97.49 / 97.49 / 97.49 |
| WT | restored, draining | 76 | — | 85.81 / 85.81 / 88.05 |
| WT | fresh movement | 261 | 68.61 / 132.69 | 23.18 / 23.18 / 23.20 |

## First sustained backlog and empty slots

A durable queue is the first uninterrupted period of **at least 1,000 ms** since key-down in which at least one service-ready command remained after *both* slots of every tick. The criterion is evaluated from each key-down, before the interior measurement window. The table identifies its first overloaded tick in the most permissive gateway-pair replay. Each list shows the number of new sequence numbers first made available by distinct gateway dispatches, and the original first-send groups for exactly those numbers. A retransmitted suffix can make old submissions arrive together. Every listed event follows a tick with zero backlog, or the start of the walk.

| Trial | Link | Walk | Tick | First number | Since key, ms | New at gateway | Original first-send groups | Left in queue |
|---|---|---|---:|---:|---:|---|---|---:|
| relative-1 | WS | 1 | 574 | 45 | 683 | 4+2 | 4+2 | 4 |
| relative-1 | WS | 2 | 884 | 573 | 634 | 6+1 | 6+1 | 5 |
| relative-1 | WT | 1 | 1825 | 56 | 1064 | 6 | 6 | 4 |
| relative-1 | WT | 2 | 2131 | 574 | 1081 | 6 | 4+2 | 4 |
| absolute-1 | WS | 1 | 618 | 33 | 862 | 6 | 6 | 4 |
| absolute-1 | WS | 2 | 1113 | 855 | 6982 | 5 | 5 | 3 |
| absolute-1 | WT | 1 | 2147 | 45 | 823 | 6 | 6 | 4 |
| absolute-1 | WT | 2 | 2471 | 552 | 858 | 6 | 6 | 4 |
| absolute-2 | WS | 1 | 695 | 47 | 1668 | 6+1+1 | 6+1+1 | 6 |
| absolute-2 | WS | 2 | 993 | 515 | 1296 | 6 | 6 | 4 |
| absolute-2 | WT | 1 | 2070 | 36 | 1320 | 6 | 6 | 4 |
| absolute-2 | WT | 2 | 2346 | 492 | 129 | 4 | 4 | 2 |
| relative-2 | WS | 1 | 741 | 232 | 6003 | 6 | 6 | 4 |
| relative-2 | WS | 2 | 910 | 469 | 1448 | 5 | 5 | 3 |
| relative-2 | WT | 1 | 1927 | 34 | 1230 | 12+4 | 6+6+4 | 14 |
| relative-2 | WT | 2 | 2276 | 604 | 2741 | 8 | 8 | 6 |

All 16 onsets carried 4–16 newly available commands into a two-slot tick. Every onset included at least three numbers already grouped in one first send. In 11 of 16, the browser first sent the whole cohort together. In relative-2 WT's first walk, sequences 34–49 were initially sent as 6+6+4 over 280.7 ms. The gateway first exposed them as 12+4 in tick 1927, leaving 14 queued. Every one of the 40 unused slots in the preceding window (up to one second) had a locally submitted next command still absent at the gateway. This shows source batching and delivery coalescence in the same trace. These observations alone cannot apportion the latter among transport loss, retransmission, delayed dispatch or host scheduling.

Of 6,877 actual slots in the two interior walking windows, 517 went unused. For 291 the next number had already been sent from the browser and was still short of gateway dispatch. For 35 it existed locally but had not been sent. For 191 it had not yet been numbered. No unused interior slot had an immediately consumable next number sitting at the gateway. In the direct gateway-pair replay, 518 slots were empty, of which 292 were waiting for an already submitted number. Advancing an earlier command can move an empty slot into a different window. In the spaced replay 522 of 6,883 slots were empty in those same wall-time windows. The complete simulations still have identical slot counts. These are observed availability categories. A missing submission at dispatch does not by itself prove packet loss or network jitter.

**Conclusion.** Reordering reception and interleaving more polls would entail changes to the region's ordered receive/world/replicate path. Even zero-cost direct gateway access failed to improve pooled p95 on the recorded service budget. No change to the ordinary region is justified by this replay. A next source-side hypothesis is to isolate timed input production and first submission from rendering stalls. Pair it with the ordinary client, retain key-event chronology, measure actual first-send group sizes and output speed, and keep the gateway timing so that independent network stalls remain visible. A six-command callback cannot be made causal five steps earlier by splitting it into six sends after it has run. The earlier main-thread deadline timer also left a significant FIFO wait.

## Reproduction

Build the grid example, then run the independent verifier on the frozen paths. The resulting JSON retains the input receipt and raw pose hashes, gateway logs, grid hashes, all eight sessions, individual onsets and per-transport phase distributions.

```sh
cargo build --offline --locked --release -p osage-world-paris --example trace_walk_grid
python3 worlds/ville-paris/visit/route/check-causal-fifo.py \
  --grid target/release/examples/trace_walk_grid --manifest "$manifest" \
  "$captures/relative-1" "$captures/absolute-1" "$captures/absolute-2" "$captures/relative-2" > result.json
sha256sum result.json
```

The Grenelle manifest hash is `c255457cb0728d08563b6dcaf666d93bc765f092bfa600e4e7534dede62ec51c`. The independent receipt SHA-256 is `51f5c15d5c5a3307704989406e1af4fffce9c76fa0db71b0017b35305cd8ac65`.
