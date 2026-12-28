---
type: Attested Computation
title: Paris district endurance
description: Measure repeated 64-player concentrations against one initial worker memory baseline.
status: draft
tags: [oracle, paris, replication, timing]
runtime: shell
parameters:
  - { name: OSAGE_Q20_HEAP, type: string, required: true }
  - { name: OSAGE_Q20_SCHEDSTAT, type: string, required: false }
  - { name: OSAGE_Q20_CYCLES, type: integer, required: true }
  - { name: OSAGE_Q20_RECEIPT, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/district_load.rs
  receipt: [header, players, memory, heaps, workers]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-district-load.py
generated: { by: "OpenAI/Codex", at: "2026-12-19T01:16:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use GNU/Linux with procfs. The [22-second load test](paris-district-load.md) cannot observe a second allocator release after the [30-sample cooldown](../algorithms/region-heap-contraction.md). D-609 keeps the same four workers alive for 2 to 160 consecutive 45-second cycles. Use a fresh output path and set the number of cycles explicitly. A two-hour run requires 160.

```sh
export OSAGE_Q20_CYCLES=2 OSAGE_Q20_RECEIPT="$(mktemp -d)/cycles.json"
export OSAGE_Q20_CERTIFY=1 OSAGE_Q20_NODELAY=1 OSAGE_Q20_RESIDENTS=async
export OSAGE_Q20_HEAP=adaptive OSAGE_Q20_MEMORY=1
GLIBC_TUNABLES=glibc.malloc.tcache_count=1 cargo test --release --offline --locked -p osage-paris-server --features region-heap-probe --test visit_region_ids four_worker_endurance -- --ignored --test-threads=4
python3 worlds/ville-paris/check-district-load.py "$OSAGE_Q20_RECEIPT" --endurance --require-budgets
python3 worlds/ville-paris/test-district-load.py
```

Sixteen players stay on worker zero. At six seconds in each cycle the other 48 switch to it by rejoining. At twelve seconds they rejoin their home regions and stay connected through the cycle boundary. The generator refreshes development credentials for moving clients every third cycle and verifies stable identities, fresh avatars and movement. Credentials are excluded from the receipt. Each worker also simulates 128 residents with asynchronous checkpoints.

The JSON array holds a versioned header, 64 client histories, time-ordered process samples, per-worker allocator events and per-worker step records. The test retains per-second client counters instead of the short test's detailed remote animation histories. Each worker log is read line by line. The final unmeasured second keeps connections open during the last update.

## Scheduling samples (D-657)

For an endurance run with memory sampling enabled, optionally set
`OSAGE_Q20_SCHEDSTAT=1`. The external sampler reads the first
two Linux schedstat fields once per thread per worker immediately
after the process memory read. This reuses the [corridor counters](../algorithms/spatial-membership.md)
at a lower frequency. The header declares `scheduler: schedstat/1`.
The original receipt stays unchanged when the option is unset.

Each sample stores per-thread cumulative runtime and runnable wait
in nanoseconds, plus the scan cost in microseconds. The checker
requires the process leader in every sample. Thread IDs common to
successive scans contribute differences. A counter decrease fails
the check. Threads joining or leaving contribute counts only. The
sampler skips tasks that disappear before their counter read.
Thread ID reuse between scans can go undetected.

For second t starting at one, `scheduler.intervals[t-1]` covers
the scans near t − 0.5 and t + 0.5 seconds, in worker order.
Missing client state still fails validation. For the first eight
affected seconds the error also includes the corresponding
intervals. These diagnostic counters precede timestamp validation.
They do not span the entire client second. Summed thread times
can exceed elapsed time and cannot attribute a stall to an
individual tick. Zero reported wait may reflect disabled kernel
accounting. Cost scales with the number of tasks sampled.

## Checks

Reconstruct phase timing and bandwidth against wall time. Exclude only the first two seconds of startup. Balanced intervals require 16 clients per worker and p99 at most 25 ms. The two transitions and the packed interval allow 33.3 ms. From seconds 8 to 12 the hub must have 64 clients and all others zero. Check 128 kbit/s state p95 per client in each interval and a complete recovered second within ten seconds of dispersal. Check all spatial counts and reconstruct every adaptive trigger across cooldowns.

Sample RSS every second, checking stable worker PIDs and bracketing the comparison samples with population observations. Compare medians at seconds 19–21 and 42–44 against seconds 3–5 of the first cycle. Report each cycle's end drift and enforce the five percent bound at the final return. Retain the allocated-plus-mapped estimate, free arena bytes, mapped bytes and anonymous RSS at matching endpoints. Budget failures yield a summary and a nonzero strict exit status.

D-613 adds `intermediate_rss` to the summary. In a 160-cycle run this covers the first 159 end medians. A cycle contributes once to `cycles_over_limit` when any worker exceeds the absolute five percent bound. Each such worker contributes once to `endpoints_over_limit` in that cycle. Per-worker lists use one-based cycle numbers. The signed worst departure uses the first cycle on ties. The final median remains subject to the separate strict gate.

Rechecking the four earlier receipts preserved every budget decision. D-609's four-cycle control had six intermediate misses across three workers in cycles two and three. D-611 had none. The D-609 two-cycle control had none and D-610 had one on worker two.

## Limits

Local loopback, a shared CPU pool and a repeated flat fixture cannot qualify the distributed S7 route. Equal populations cover the same roles with newly admitted actors. The allocator environment affects the generator as well as the workers. Structural checks do not prove durable resident state or validate peer animation. The receipt is written after the final cycle. A process failure before that point loses the run.

## Local evidence

The first two-cycle D-609 run used one development credential per client lasting through the test. The hub triggered only at ticks 405 and 1755. Its RSS drift was +0.16% and +0.34%. The other workers ended at +4.17%, +5.79% and +5.44%. Their estimated used bytes grew by 119,136, 77,152 and 111,024 respectively. All three started with at least 2,027,520 mapped bytes and ended with zero. The first dispersal reached a 44.724 ms phase p99 on worker two, at tick 362 before the first release. Recovery took three and two seconds. Maximum state p95 was 113,536 bit/s. The strict checker rejected the step and two RSS results.

D-610 adds `glibc.malloc.mmap_threshold=131072` after the thread-cache setting, separated by a colon in GLIBC_TUNABLES. Keep the cycle count and fixture identical. Pass `--mapping-baseline "$CONTROL"` in place of `--endurance` on the trial receipt. The checker recomputes both histories, reports the control misses and tests for lower final RSS on each returning worker in addition to the trial budgets.

The separate four-cycle D-609 run exercised credential renewal and checked 21,600 worker steps and 720 spatial samples. Only worker zero attempted release at ticks 405, 1755, 3105 and 4455. Its four calls took 3.525, 1.720, 4.107 and 3.381 ms. All four recoveries took two seconds. The highest phase state p95 was 113,216 bit/s. Worker zero reached 45.411 ms at tick 3061 during the third dispersal. This interval overlaps generator credential renewal. The first two-cycle run already showed a dispersal miss without renewal. Neither test isolates its contribution.

| Cycle | Hub RSS drift | Worker 1 | Worker 2 | Worker 3 | Maximum phase p99 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | +0.32% | +4.32% | +3.44% | +4.35% | 29.504 |
| 2 | +0.05% | +6.45% | +6.01% | +7.74% | 19.809 |
| 3 | +2.45% | +6.29% | +5.70% | +6.96% | 45.411 |
| 4 | +3.25% | +8.08% | +7.39% | +8.74% | 19.676 |

Three final RSS values and one step budget failed. Estimated used space on the three returning workers grew by 163,232, 183,248 and 124,256 bytes respectively. These samples alone cannot distinguish allocator retention from longer-term growth.

D-610's two-cycle trial retained 946,176, 1,351,680 and 1,216,512 mapped bytes on the three returning workers. Their final RSS exceeded the first two-cycle control by 434,176, 262,144 and 131,072 bytes. Drift in worker order was +0.96%, +6.79%, +6.89% and +4.41%. Recovery took two seconds in both cycles. Maximum phase p99 was 26.300 ms and maximum state p95 was 113,536 bit/s. The fixed threshold failed both the RSS target and the absolute comparison. This single comparison spans a generator rebuild with a shorter initial credential lifetime. Neither two-cycle trial reached a renewal. No allocator setting was adopted.

## Empty regions (D-611)

To compare four cycles, first run the command above with OSAGE_Q20_CYCLES set to 4. Keep that receipt as CONTROL. Run again with a fresh receipt path and OSAGE_Q20_HEAP set to adaptive-empty. Keep the same tcache setting on both runs.

```sh
python3 worlds/ville-paris/check-district-load.py "$OSAGE_Q20_RECEIPT" --empty-baseline "$CONTROL" --require-budgets
```

The header records the selected mode. D-609 and D-610 receipts without that field used adaptive. The checker recomputes both schedules from measured membership, bytes and release lag. Each call includes the worker, tick, member count, cost, allocator result and full step time. The comparison reports trial minus control for the initial warm interval and every packed, returned and final interval in each cycle. Workers one to three are empty while the hub is packed. The growth delta subtracts the initial warm difference from the final difference to show how the starting point affects the comparison. Require all three to have lower absolute final RSS in addition to the trial budgets. The ordinary 22-second oracle retains its hub-only targeting requirement.

The D-611 four-cycle comparison against D-609 passed the strict checker. All twelve empty-worker calls occurred at ticks 225, 1575, 2925 and 4275, once per worker per cycle. The hub repeated its four D-609 trigger ticks. All sixteen calls reported release. Maximum cost was 1.543 ms on empty workers and 3.804 ms on the hub. The slowest full updates containing those calls took 5.384 and 9.719 ms respectively.

| Cycle | Hub RSS drift | Worker 1 | Worker 2 | Worker 3 | Maximum phase p99 ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | +2.59% | +1.30% | +1.25% | +2.50% | 30.635 |
| 2 | +2.91% | +1.88% | +1.45% | +1.94% | 23.036 |
| 3 | +3.48% | +3.00% | +3.14% | +3.53% | 24.865 |
| 4 | +2.82% | +3.28% | +1.97% | +4.11% | 21.751 |

All recoveries took two seconds. Peak state p95 was 112,976 bit/s. During the fourth concentration the empty workers used 4,788,224, 4,423,680 and 4,153,344 fewer resident bytes than the control. After returning, their final RSS advantages narrowed to 839,680, 847,872 and 499,712 bytes. Growth from their respective warm medians fell by 1,097,728, 1,245,184 and 1,040,384 bytes. The hub ended 172,032 bytes higher in absolute terms. This single paired observation includes different builds and starting footprints. The earlier dispersal cost spike was absent in this run. Its cause remains unknown.

## Two hours on loopback (D-612, D-654)

The release run on manifest `e7f458632366e87792f9d417ab63395b3c427b442eccf581d7c4fc28973992d1`
used adaptive-empty, asynchronous residents and glibc tcache count
one. Each worker completed 216,000 ticks. The strict replay **failed**
on 92 missing client-seconds, all during cycle 38. D-654 reports
the first eight affected wall-clock seconds on failure. Counts of
update starts are raw observations before timing validation.

| Second | Offset in cycle | Clients without state | Update starts on workers 0–3 |
| ---: | ---: | ---: | --- |
| 1671 | 6 | 48 | 14, 38, 63, 61 |
| 1672 | 7 | 18 | 15, 83, 80, 54 |
| 1677 | 12 | 26 | 3, 78, 24, 13 |

All 48 transferring clients were affected. The hub started just
two updates in second 1674. The trace alone cannot identify the
cause of this slowdown. No strict timing or recovery summary was
issued. As a diagnostic only, raw final three-sample RSS medians
were +4.24%, +4.19%, +4.47% and +1.27% above warm medians.
Earlier returns exceeded the absolute 5% bound 74, 44, 21 and
3 times respectively. These samples lack a validated matching
population and do not qualify the memory gate.

## Scheduling pilot (D-657)

The two-cycle adaptive-empty trial passed the strict checker.
Across 89 intervals per worker no sampled thread joined or left.
The 360 task scans took 525 µs at p95 and at most 766 µs.
The highest sum of runnable wait in one worker interval was
936.509 ms on worker two, ending at sample 20. This aggregate
includes concurrent waits. The highest phase p99 was 21.906 ms,
state p95 peaked at 112,872 bit/s and both recoveries took two
seconds. Final RSS drift peaked at 2.92%. This 90-second pilot
does not reach the failing D-612 cycle.

## Long scheduling trial (D-658)

The release harness finished 160 cycles in 7210.38 s. All 64
clients reported state in each checked second. The strict check
failed on heap sampling time. D-696 reports up to sixteen signed
tick-minus-scan offsets and aggregate runnable wait in the preceding
scan interval. The 100 ms absolute bound is unchanged.

Of 16 late tick samples, 15 were on worker 0. The largest lag
was 1,209,368 µs at second 729. The other workers contributed
one 145,083 µs miss on worker 3 in that second. Cycles 17, 57,
97 and 137 all missed at offset 9 during concentration, 1800 s
apart. Cycles 117, 126 and 127 also missed. The scan cost was
625 µs at p95 and peaked at 70,324 µs. Worker 0 accumulated
2.266 s of runnable wait across threads in the interval ending
at second 729. Concurrent thread waits can overlap. These counters
do not establish a cause.

Raw final three-sample RSS medians relative to warm were +14.51%,
+7.17%, +1.89% and +6.80%. These are diagnostic only. The failed
alignment prevents a strict budget or recovery verdict.
