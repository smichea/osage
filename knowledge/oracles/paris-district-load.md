---
type: Attested Computation
title: Paris four-worker convergence
description: Measure full region updates and SDK traffic during a local 64-player concentration and return.
status: draft
tags: [oracle, paris, replication, timing]
runtime: shell
parameters:
  - { name: OSAGE_Q20_HEAP, type: string, required: false }
  - { name: OSAGE_Q20_MEMORY, type: string, required: false }
  - { name: OSAGE_Q20_CERTIFY, type: string, required: false }
  - { name: OSAGE_Q20_NODELAY, type: string, required: false }
  - { name: OSAGE_Q20_MANIFEST, type: string, required: false }
  - { name: OSAGE_Q20_RESIDENTS, type: string, required: false }
  - { name: OSAGE_Q20_CPUSETS, type: string, required: false }
  - { name: OSAGE_Q20_RECEIPT, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/district_load.rs
  receipt: [version, epoch_us, report, workers, players]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-district-load.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T11:37:32Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use a fresh receipt path. The optional CPU list contains four semicolon-separated taskset lists in worker order. The SDK generator and [reservation service](../modules/entity-id-service.md) run in separate processes from the four regions. All six share one host.

```sh
export OSAGE_Q20_RECEIPT="$(mktemp -d)/district.json"
cargo test --release --offline -p osage-paris-server --test visit_region_ids four_worker_convergence -- --ignored --nocapture --test-threads=1
python3 worlds/ville-paris/check-district-load.py "$OSAGE_Q20_RECEIPT"
python3 worlds/ville-paris/check-district-load.py "$OSAGE_Q20_RECEIPT" --require-budgets
```

D-514 uses the [shared clock](../algorithms/shared-region-tick.md) at 30 Hz for 660 releases. Each full update includes two fixed walking substeps. A flat fixture supplies a door, no patrols and 64 players using numbered lateral movements. Clients maintain at most 24 outstanding steps and verify their own motion. After two seconds of warmup each region serves 16 clients. At six seconds 48 reconnect to the first region. At twelve seconds they reconnect to their original regions. The driver checks stable player identities, fresh avatars, acknowledgements and observed positions. It retains no credentials in the receipt.

D-515 assigns updates to half-open wall intervals by start time. Each update records a monotonic duration, release lag, tick and admitted population. The checker recomputes nearest-rank p99 by worker and phase. Recovery ends at the first whole second after dispersal with at least 30 updates per region, 16 players each, zero lag and p99 at most 25 ms. All logical ticks are checked including warmup and the final release, even when their starts fall outside measured intervals.

Measure per-client p95 of received protobuf bits in one-second windows separately for State and other server messages after Welcome. The available two to eight windows per phase make this the maximum. WebSocket framing, content, outgoing controls and transport overhead are excluded. The default checker reports budget misses separately from invalid evidence. The strict switch also fails on a miss. Only a separate dedicated S7 run could qualify the city. This diagnostic uses reconnection and fresh actor IDs, with no transfer of the controlled actor.

D-516 accepts a local visit manifest in OSAGE_Q20_MANIFEST. Use a bundle with a door and a walkable spawn where all players remain within spatial interest. The default remains the flat fixture. The report identifies the manifest by SHA-256.

Version 2 records volatile transform arrivals as elapsed microseconds and entity ID. For each stable window, match the active avatar of each other player on the same worker. Exclude NPCs and prior avatars. Count each direction separately, giving 960 pairs before and after the gathering and 4,032 during it. Take the longest gap per pair including the wait from the start and the gap to the end of the window. A silent pair contributes the full window and fails strict checking. The p95 gives every pair equal weight. These are SDK delivery gaps on loopback. They include receiver scheduling and do not measure displayed frame intervals. Version 1 receipts still check timing and bytes only.

Version 3 also applies the same checks to public WalkPose copies for remote players. The local acknowledgement progression remains a separate count. Remote pose gaps quantify the tradeoff of [weighted scheduling](../algorithms/spatial-membership.md). The checker accepts older receipts for their original measurements.

D-519 adds packed_frames for the [native playout replay](paris-district-playout.md). This optional version 3 evidence includes self and remote positions on ticks 211 through 359. The checker validates all 64 streams whenever one is present.

## Local evidence

Two optimized runs on 2026-12-18 used manifest `73bb5970ee0b4570f0d080b2c46cb1ef08c451232c3ec6766bb481b6b53df209` and overlapping worker CPU sets `0-3;3-6;6-9;8-11`. Each cell below shows the largest worker p99 step in milliseconds. Each worker supplied 120, 60, 120, 60 and 240 samples respectively.

| Run | Balanced | Converging | Packed | Dispersing | Returned |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 9.93 | 22.22 | 19.03 | 20.22 | 6.43 |
| 2 | 15.82 | 26.21 | 16.55 | 13.79 | 6.41 |

Both reported the end of the first qualifying recovery window two seconds after dispersal began. The worst per-client p95 state traffic reached 111,624 bit/s. In run two other messages peaked at 64,992 bit/s during concentration. Every client acknowledged at least 240 numbered inputs in each four-second stable interval and 480 in the final eight seconds. The independent checker reproduced run two from 2,640 updates and 64 client records. Checks with a changed tick, wrong membership, extra traffic, wrong recovery time, reused avatar and changed durations all rejected the modified evidence.

The initial debug run failed the original population assertion at the first phase boundary. Its busiest worker also fell 58 ticks behind during concentration. D-515 corrects phase attribution. The release runs use a different build profile, so their smaller lag cannot be attributed to that correction.

### D-516 delivery evidence

On 2026-12-18 one optimized run per fixture used the CPU sets above.
Grenelle used the bridge manifest documented in `worlds/ville-paris/visit/region-ids.md`
`27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`.
All gap columns are milliseconds, with p95 and worst across pair maxima.

| Fixture | Balanced | Packed | Returned | Peak state p95 (bit/s) | Highest convergence step p99 (ms) |
| --- | --- | --- | --- | ---: | ---: |
| Grenelle | 144.27 / 146.14 | 510.12 / 512.78 | 145.09 / 146.53 | 113312 | 26.16 |
| Flat | 142.73 / 147.61 | 442.89 / 447.79 | 141.80 / 143.92 | 111624 | 19.69 |

Both recovered by two seconds, with zero silent pairs and zero budget
misses on independent recomputation. Removing all packed observations
of one peer at one receiver invalidated the original summary. With an
updated summary the checker flagged one silent pair and a four-second
gap. The long intervals occur on both fixtures. A single run per fixture
cannot establish how much the map contributes.

### D-517 weighted service

Two optimized runs per fixture on 2026-12-18 retained the D-516
schedule, CPU sets and bandwidth. Each row gives the p95 and worst
pair maximum in milliseconds during the four packed seconds. The
last column is the highest worker p99 during the two-second dispersal.

| Fixture and run | Transform | Remote WalkPose | Dispersal step (ms) |
| --- | --- | --- | ---: |
| Grenelle 1 | 435.14 / 449.17 | 820.74 / 833.91 | 16.16 |
| Grenelle 2 | 411.68 / 441.39 | 806.97 / 845.85 | 16.87 |
| Flat 1 | 374.85 / 383.98 | 704.69 / 712.67 | 36.88 |
| Flat 2 | 372.18 / 381.69 | 706.03 / 716.98 | 14.45 |

Relative to the single D-516 baseline for each map, packed Transform
p95 decreased by 14.7–19.3% on Grenelle and 15.4–16.0% on flat.
Remote acknowledgements now have gaps up to 846 ms. D-516 did not
record this second stream, so its before/after delta is unknown.
The generator also records more samples in D-517. No pair went silent
on either stream. Each client applied at least 240, 240 and 480 local
steps in the stable phases. All recovered by two seconds. Peak state
p95 was 111,608 bit/s across all phases and runs.

The independent checker reproduced all four summaries. Flat run 1
failed strict checking on worker zero during dispersal. One update
took 36.88 ms against 33.3 ms, with the next longest at 10.13 ms.
The cause remains unknown. The other three runs passed strict checking.
Deleting one remote pose stream from a copy of the Grenelle receipt
invalidated the summary and yielded one silent pair on recomputation.

### D-518 independent identity defaults

The load generator now offers [identity defaults](../algorithms/state-identity-defaults.md).
The report records the offer in `state_identity_defaults`. Receipts
measure original packet lengths and decoded deliveries. A separate
two-reader test checks that the wire form actually changes and the SDK
restores the fields. The receipt alone cannot establish that distinction.

On 2026-12-18 two runs per map repeated the D-517 CPU sets, build profile
and schedule. Gap columns show p95 and worst pair maximum in milliseconds
during the packed window. Count every received remote player Transform
in the four seconds, excluding NPCs and prior avatars.

| Fixture and run | Transform | Remote WalkPose | Transform count | Highest worker p99 across phases (ms) |
| --- | --- | --- | ---: | ---: |
| Grenelle 1 | 244.12 / 277.18 | 474.07 / 511.36 | 70443 | 12.75 |
| Grenelle 2 | 244.82 / 277.05 | 475.25 / 509.59 | 70383 | 11.26 |
| Flat 1 | 205.31 / 234.63 | 378.06 / 431.49 | 88096 | 12.36 |
| Flat 2 | 204.28 / 205.15 | 377.86 / 378.58 | 88998 | 13.25 |

D-517 counts were 41734 and 42004 on Grenelle, 48317 and 48179 on flat.
Relative to the better D-517 p95 on each map, even the higher D-518 p95
fell by 40.5% on Grenelle and 44.8% on flat. The peak per-client state
p95 increased from 111608 to 113920 bit/s. All four strict checks passed,
including every directed pair for both streams. Minimum stable input
counts stayed at 240, 240 and 480. Each recovered by two seconds, with
zero release lag throughout. Host timing varies and the SDK now spends
CPU expanding transforms. These observations establish no separate CPU
speedup or guarantee of smooth presentation.

## Measuring resident saves

D-530 pairs D-528 arrival corrections with D-529 [group checkpoints](../modules/resident-checkpoints.md).
Use the same release binary and CPU placement. Put the temporary
journals on the filesystem being measured. Leave OSAGE_Q20_MANIFEST
unset. Each worker runs 64 pairs of walkers on the same flat grid.
One resident waits across a second resident's route. The second
walker detours, then waits for a duration specific to its lane.
The 512 walkers share the four processes with the normal SDK load.

```sh
export TMPDIR="$(mktemp -d "$PWD/bench/out/q20-storage.XXXXXX")"
export OSAGE_Q20_CPUSETS='0-3;3-6;6-9;8-11'
for mode in clock checkpoints
do
  export OSAGE_Q20_RESIDENTS="$mode"
  export OSAGE_Q20_RECEIPT="$TMPDIR/$mode.json"
  cargo test --release --offline -p osage-paris-server --test visit_region_ids four_worker_convergence -- --ignored --nocapture --test-threads=1
done
python3 worlds/ville-paris/check-district-load.py "$TMPDIR/checkpoints.json" --clock-baseline "$TMPDIR/clock.json" --require-budgets
```

All commit samples exclude startup. On every writing release measure
from the decision to capture the group through digesting, serializing,
replacing the file and syncing the parent directory. The enclosing
update includes this duration and the debug trace. Check all 128
active residents, each checkpoint population, a maximum 30-release
checkpoint gap and the same correction tick and count sequence across
workers and modes. The comparison subtracts total commit time per
worker and divides the combined difference by 2,640 updates. Compare
writing updates separately because p99 across quiet updates can hide
rare saves. This is a shared-host diagnostic with overlapping CPU sets.

### Resident load results on 18 December 2026

The six local release runs used the overlapping CPU sets above and
journals on the project Btrfs filesystem. Each mode recorded 119
correction releases per worker. Group capture added 15 periodic
commits per worker. All workers processed 660 updates. The frame
column counts SDK frames during the packed interval against 9,536
expected. Missing self counts only received frames lacking the
player's own transform. Step is the worst worker p99 over the five
phases. Gap is the packed p95 of maximum remote player transform gaps.

| Run | SDK frames | Missing self | Commit p50 / p99 ms | Step ms | Gap ms | Peak state p95 bit/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| D-530 clock | 9536 | 342 | 4.01 / 15.24 | 50.64 | 576 | 115056 |
| D-530 checkpoints | 9536 | 345 | 5.40 / 11.71 | 32.42 | 576 | 114912 |
| D-531 checkpoints A | 9536 | 0 | 5.48 / 24.07 | 61.95 | 603 | 115696 |
| D-531 clock A | 9536 | 0 | 3.37 / 11.37 | 48.84 | 600 | 112656 |
| D-531 clock B | 9531 | 0 | 3.59 / 15.60 | 43.68 | 598 | 114736 |
| D-531 checkpoints B | 8288 | 23 | 7.81 / 103.12 | 219.64 | 1378 | 231840 |

Every strict run failed. The original clock run also had a late SDK
frame. The [bounded predictor prefix](../algorithms/spatial-membership.md)
preserved every local transform in pair A at a higher remote gap.
Both receipts passed structural and membership checks. The group run
exceeded the update limit on all four workers during concentration
and dispersal. The clock run exceeded it on two workers during
dispersal. The paired difference in total measured commit time was
703 microseconds per update averaged across all 2,640 updates, with
substantial differences even between updates without saves. This
cannot isolate storage cost from shared-host contention.

In reverse order both B receipts failed frame counts. The group run
also exceeded the state budget. Its slowest save took 125.23 ms.
Statistics for structurally incomplete runs are diagnostic only.
The prefix does not guarantee delivery when frames are lost or
delayed. Check storage stalls and gateway coalescing separately before
claiming qualification. Run `python3 worlds/ville-paris/test-district-load.py`
to check rejection of inconsistent or incomplete commit evidence.

## Background saves (D-532)

Use the same commands with `for mode in async checkpoints` and fresh
paths. Compare the [background writer](../modules/resident-writer.md)
against synchronous group saves with the following command.

```sh
python3 worlds/ville-paris/check-district-load.py "$TMPDIR/async.json" --checkpoint-baseline "$TMPDIR/checkpoints.json" --require-budgets
```

Check identical write and correction schedules. Each worker records
660 pre-publication observations of the last confirmed release. It
must increase monotonically or stay unchanged, refer to startup or an
earlier submission and trail the current release by at most 30 ticks.
Match every submission to one ordered completion. Measure completion
from submission through directory sync, including queueing.

In async mode the existing commit trace measures main-thread submission
through the return from the queue, including the confirmation check,
capture and copy. On other releases charge the confirmation check alone.
For the synchronous control charge zero on releases without a save.
The comparison requires at least a twofold reduction at p95 both on
writing releases and over all releases. Delivery and update budgets
still apply to both runs.

One local Btrfs run with the D-530 CPU sets exercised async first.
The first synchronous attempt failed the packed population assertion
on worker 0. A fresh synchronous run produced the control trace.
The resident comparison alone matched all 536 saves, including 119
correction releases per worker. The strict comparison failed.

| Observation | Synchronous | Background |
|---|---:|---:|
| Main thread p95 on saves (ms) | 10.956 | 2.049 |
| Main thread p95 over 2,640 releases (ms) | 6.766 | 0.804 |
| Total measured main thread time (ms) | 3540.5 | 340.3 |
| Highest phase update p99 (ms) | 140.725 | 71.474 |
| Packed frames of 9,536 | 9536 | 9534 |
| Frames arriving at or after 12 s | 10 | 11 |
| Frames missing the local transform | 72 | 0 |

All 536 background saves completed in order. Completion p95 was
18.706 ms and the longest confirmation check took 0.224 ms. The
largest observed gap was 30 releases. The main thread met the cost
target on this pair. Both runs exceeded the phase budget and failed
playout. The shared machine, failed first control and single pair
limit conclusions about overall throughput.

## Diagnosing packed frames (D-534)

Add `--packed-timing` to the checker command to print one diagnostic
JSON object on standard error before strict verification. The checker
still rejects invalid playout. Run `python3 worlds/ville-paris/test-district-load.py`
to check loss, duplicates, latency and the original rejection together.

Match the first observation per client and tick from 211 through 359.
Count missing slots, duplicates and unexpected ticks separately. Of
the first observations, count those without the local transform and
those arriving at or after 12 seconds. For each received slot, measure
microseconds from its scheduled 30 Hz release to hub start, then to
the state timestamp and finally to SDK receipt. The first interval
includes clock release and polling. The last includes selecting and
serializing values for readers, gateway queues and SDK scheduling.
It crosses the wall and elapsed clock domains. Keep negative samples
visible. Individual stage percentiles need not add up to the total.
The worst observation includes its own three intervals.

Replaying the D-532 background receipt found two missing slots and
eleven late arrivals. For the slowest received frame, reader 40 at
tick 359, start took 3.530 ms, reaching the state timestamp took
another 8.624 ms and the remaining interval took 47.551 ms. No
individual transport or scheduler cost can be inferred from this.

## Selection under load (D-533)

Use the D-532 CPU sets and async command with fresh paths and check
each receipt with `--packed-timing --require-budgets`. The [selection
benchmark](../algorithms/spatial-membership.md#oracle) isolates the
ordering change. The district measurement includes shared-host load.

The first D-533 attempt terminated before writing a receipt. The next
completed async run passed the strict checker. It used the same
manifest, CPU sets, profile, identity defaults and 536 checkpoint
schedule as the earlier D-532 async run. All 9,536 first observations
included the local transform and arrived before 12 s. The worst
phase update p99 was 23.90 ms while converging, 17.93 ms when packed
and 22.81 ms during dispersal. The maximum state rate across phase
p95s was 114,368 bit/s. Recovery took two seconds by the fixture clock.
The packed p95 scheduled release to SDK interval was 27.135 ms.
The remote transform and pose p95 maximum gaps were still 600 ms
and 1,169 ms. The same run's background completion p95 was 8.27 ms
compared with 18.71 ms on D-532. Storage timing also changed, so the
selection benchmark alone isolates the CPU gain.

A synchronous run followed by an async repeat matched the same 536
write ticks and correction schedule within the pair. Both delivered
all 9,536 slots with a local transform before the deadline. The
synchronous control missed one gate at 36.34 ms p99 on worker 0
during convergence against a 33.3 ms limit. The strict paired command
therefore fails. The async repeat passed independently with maximum
worker p99s of 29.32 ms during convergence, 19.17 ms when packed and
17.87 ms during dispersal. Packed receipt p95 was 28.031 ms. The
remote transform and pose p95 maximum gaps were 600 and 1,172 ms.
Main thread time on writing releases was 7.739 ms p95 synchronously
and 0.640 ms asynchronously. Two successful local async receipts do
not establish sustained service or smooth remote playback.

## Additional playout evidence (D-535 and D-536)

Each new v3 capture groups decoded remote WalkPose values by the same
packet index as the packed transforms. Store entity ID, applied input
sequence and three coordinates. Verify actor identity and order against
the SDK pose arrivals, reject duplicate actors or sequence regression
and compare every position with that actor's own Transform at that
tick. The D-536 warm history adds separate arrays for ticks 190 to
210, requires all 64 clients on the hub and verifies the joined window
as well as the original one. Older v3 receipts support the controls
for which they recorded data. See the [native replay](paris-district-playout.md)
for the supplemental translation comparison. Capturing extra data
adds client decoding and trace memory without changing wire messages.

D-538 records hub EntityEnter snapshots of controlled actors, including
the reader's own actor. Each of the 64 readers must observe every hub
actor once before its first warm State. Verify arrival order, a snapshot
tick below 190, finite positions and agreement for identical actor and
tick pairs across observers. The playout test uses only remote entries.

## Joining readers (D-539)

The fixture enables the osage_membership debug target. For every
worker tick, match the membership trace to the shared update. Record
membership elapsed nanoseconds, addressed EntityEnter count and
the number of unique entries kept for reuse. The timer begins before
cell maintenance and ends after the final reader's visibility changes,
distance sort and pending queue filtering. It includes region enqueue.
It excludes releasing the temporary cache and the separate volatile
state publication pass. Gateway and SDK work can run concurrently.

Require positive membership time within the enclosing update,
a cache count bounded by 1,024 and by addressed snapshots, and at
least the hub snapshot count independently observed at each tick
by the SDKs. The checker reports hub_convergence for the longest
update starting between six and eight seconds and aggregate counts
for that window. This maximum is separate from the p99 gate.

Two initial D-539 async captures both missed strict gates. In the first,
the slowest convergence update used 15.32 of 31.49 ms for membership
with no new entries. The packed and dispersing p99s reached 39.44 and
41.38 ms. In the second, membership used 26.10 of 40.93 ms on tick
184. The region cached 194 distinct entries and sent 2,476 snapshots.
Five packed slots were missing and five arrived late. These are
diagnostics from the raw trace. The second failed frame validation.

## Public neighbourhoods (D-540)

Two new async runs with the same CPU sets applied [public selection
reuse](../algorithms/spatial-membership.md). Compare raw timings
separately from receipt validity. Each figure is in milliseconds.

| Run | Hub convergence p99 | Membership on longest convergence tick | Packed membership median | Packed membership p95 | Strict result |
| --- | ---: | ---: | ---: | ---: | --- |
| D-539 A | 31.49 | 15.32 | 6.37 | 15.52 | Step budgets |
| D-539 B | 40.93 | 26.10 | 9.07 | 13.75 | Missing frames |
| D-540 A | 25.83 | 16.49 | 3.62 | 7.77 | Missing frames |
| D-540 B | 24.98 | 15.83 | 3.73 | 8.55 | Pass |

Both D-540 runs met phase update budgets. In A, readers 35 and 38
lacked tick 359. Readers 0, 8 and 40 received it 6.60 to 8.49 ms
after the 12 s cutoff. Keep this failure even though the simulation
met its deadline. In B, 194 distinct snapshots served 2,943 entries
on tick 183. All 9,536 packed slots arrived before the cutoff.
[Native replay](paris-district-playout.md) with reliable entries
passed the braking comparison on B, reducing holds from 9.92 to
5.01 percent and from 12.68 to 7.34 percent with losses.
Host contention and admission timing vary across runs. Only the
isolated server comparisons hold the input work fixed.

## WebSocket send timing (D-541)

Use the D-530 CPU sets with a fresh TMPDIR on the measured filesystem.
Leave OSAGE_Q20_MANIFEST unset. The standard gateway uses its ordinary
TCP setting. B selects `--visit-websocket-nodelay`. Keep the SDK and
region link identical. The gateway reports TCP_NODELAY as read on
each accepted socket after discovery and before the handshake. Check
64 hub connections and 32 per other region, including returns.

```sh
export OSAGE_Q20_RESIDENTS=async
for run in a1 b1 b2 a2
do
  export OSAGE_Q20_NODELAY=0
  if test "${run%?}" = b
  then
    export OSAGE_Q20_NODELAY=1
  fi
  export OSAGE_Q20_RECEIPT="$TMPDIR/$run.json"
  cargo test --release --offline -p osage-paris-server --test visit_region_ids four_worker_convergence -- --ignored --nocapture --test-threads=1
done
for pair in 1 2
do
  python3 worlds/ville-paris/check-district-load.py "$TMPDIR/b$pair.json" --tcp-baseline "$TMPDIR/a$pair.json" --require-budgets
done
```

Check the same manifest, CPU sets, profile, trace features and resident
save schedule. Both receipts must pass all ordinary checks. Require
B's packed p99 from timestamp to SDK receipt to be at most 80 percent
of A's. Run `--packed-timing` on each receipt separately to diagnose
failed pairs. For tick 359 report missing slots, arrivals at or after
12 s and the distribution of signed microseconds left before that
cutoff. A negative margin indicates lateness. A missing slot has no
margin. This measures application timing on loopback. Segment counts,
headers and retransmissions are outside the traffic receipt.

One local release sequence on 18 December 2026 passed both paired
checks. Each run verified 160 socket settings, 2,640 updates, 536
resident saves, 4,096 reliable hub entries and 9,536 packed slots.
All slots arrived before the 12 s cutoff with the local transform.

| Run | Send setting | Stamp to SDK p99 (ms) | Scheduled to SDK p99 (ms) | Smallest tick 359 margin (ms) | Maximum phase state p95 (bit/s) |
| --- | --- | ---: | ---: | ---: | ---: |
| A1 | Ordinary | 23.637 | 34.392 | 6.729 | 114208 |
| B1 | Immediate | 9.176 | 19.817 | 15.658 | 112304 |
| B2 | Immediate | 8.573 | 19.279 | 14.904 | 112608 |
| A2 | Ordinary | 17.728 | 26.284 | 8.908 | 114648 |

Post-stamp p99 fell by 61 and 52 percent in the paired runs. Both
ordinary runs passed, so this does not establish a cause for the
earlier missing slots. Shared-host load varied. In particular A1
also had longer pre-stamp times. The [Q15 action study](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md)
found more segments per second under immediate sends in a different
workload. Keep this option explicit for ordinary visits.

## Repeated translations in the packed phase

Run `python3 worlds/ville-paris/check-district-load.py RECEIPT --require-budgets --packed-repeats`
on a recording with warm history. D-542 counts all packed roots,
including local acknowledgements, in the denominator. For each reader
exclude every avatar ID across all visits from filtering. Seed exact
XYZ runs on ticks 190–210, then count repeats on ticks 211–359. Keep
two observations per run and the first in each 30-tick epoch. The
guarded variant also keeps the last observation and any candidate
whose removal would leave the next observation over 30 ticks from
the last retained one. It requires lookahead. Both scans take linear
time with storage proportional to one reader's history plus pooled
intervals. Count only observed non-player intervals ending in the
packed phase. A gap can include time outside the reader's view.

| D-541 run | All roots | Epoch candidates | Guarded candidates | Gaps over 30 ticks, original / epoch / guarded | p95 ticks in the same order |
| --- | ---: | ---: | ---: | --- | --- |
| A1 | 121376 | 15768 | 9330 | 1952 / 8084 / 1952 | 19 / 37 / 30 |
| B1 | 121353 | 15739 | 10028 | 1957 / 7313 / 1957 | 19 / 38 / 30 |
| B2 | 121336 | 15667 | 9783 | 1650 / 7267 / 1650 | 19 / 36 / 29 |
| A2 | 121281 | 15769 | 9552 | 1752 / 7669 / 1752 | 19 / 36 / 29 |

The guarded scan met the gap condition and missed the ten percent
screen in every run (7.69–8.26 percent). The JSON field `ten_percent`
tests the epoch rule alone. Neither diagnostic alters budget gates.
Orientation and scale are unavailable. These counts cannot establish
wire savings or predict the next delivery under a changed scheduler.

## Remote translation certification (D-546)

Set OSAGE_Q20_CERTIFY to 1 to request
`--visit-certified-translations` on all four fixed spatial workers.
The default is 0. The SDK reader rejects a certificate on a local
acknowledgement. Each player records a boolean per remote WalkPose
in warm then packed packet order. The checker requires the same
cardinality and a true flag exactly when enabled and the applied
sequence is nonzero on this aligned fixture. It independently matches
all coordinates against the sender's own Transform at that tick.
A missing or mismatched reference invalidates replay. Earlier receipts
without a declaration or any flag arrays retain the original checks.
Resident and TCP comparisons require identical projection settings.

The [publication check](../algorithms/remote-translation-check.md)
only attests coordinates in the received State. The replay still uses
a second track to isolate translation from timing. Its translation
scores do not establish that the additional coordinates can be safely
read out of a cached SDK component on later ticks.

One local release pair used async residents, immediate TCP writes and
the D-541 CPU sets. The enabled run came first. All 9,536 packed slots
arrived on time per run. Both runs missed step budgets.

| Projection | Flags true / observed | Worst phase state p95 (bit/s) | Packed pair gap p95 Transform / WalkPose (ms) | Missed worker steps at p99 (ms) |
| --- | ---: | ---: | ---: | --- |
| Enabled | 27987 / 27987 | 115560 | 606.71 / 1174.29 | Converging 36.12, packed 35.17 |
| Disabled | 0 / 28502 | 115624 | 599.67 / 1170.64 | Returned workers 1, 2 and 3, worst 46.52 |

The enabled receipt accounted for 55,974 additional field bytes across
64 readers over warm and packed packets. Pacing can displace other
values. These totals do not estimate transport overhead. The runs
missed different phases and do not isolate projection CPU cost.

A second pair reversed the order. The unmarked run missed convergence
at 34.96 ms. The enabled run passed all budgets with 27.61 ms at
convergence and 25.83 ms packed. Neither lost a packed slot. Both
pairs therefore fail the joint load gate. All 55,540 marked positions
across the two trials agreed with their source references.

| Second pair | Flags true / observed | Worst phase state p95 (bit/s) | Packed pair gap p95 Transform / WalkPose (ms) |
| --- | ---: | ---: | ---: |
| Disabled | 0 / 28599 | 112376 | 599.03 / 1164.39 |
| Enabled | 27553 / 27553 | 112712 | 602.47 / 1175.92 |

Run `python3 worlds/ville-paris/check-district-load.py ENABLED --translation-baseline DISABLED --require-budgets`.
The pair check requires matching socket modes, save schedules,
CPU sets, profiles, manifests and trace features. It reports both
sets of budget misses, including a failed control.

## Public position reuse (D-548)

Run `python3 worlds/ville-paris/check-district-load.py TRIAL --membership-baseline CONTROL --require-budgets`.
Both recordings must have immediate writes and certified positions.
Check the same manifest, CPU placement, asynchronous save schedule,
release profile and capture options. Use exactly hub ticks 211 through
359 with 64 members for the timing comparison. The load gates still
apply to the original arrival windows of both runs.

| Run | Membership median (ms) | Membership p95 (ms) | Whole update p99 (ms) | Entry count |
| --- | ---: | ---: | ---: | ---: |
| D-546 B1 | 6.669 | 12.809 | 35.165 | 2834 |
| D-548 B1 | 1.166 | 2.070 | 10.488 | 2670 |
| D-546 B2 | 4.558 | 9.163 | 25.832 | 3313 |
| D-548 B2 | 1.132 | 1.950 | 11.744 | 2527 |

Both new captures passed all load budgets and certified all 57,160
observations. Pair one fails the joint gate due to D-546 B1's
convergence and packed steps. Pair two passes. Entry counts and host
load varied. The [controlled steady comparison](../algorithms/spatial-membership.md)
isolates the change more closely. The D-547 native replay passed all
five checks in both runs. Holds fell from 4.13 to 2.84 percent and
4.10 to 2.82 percent on recorded arrivals. Under impairment the rates
fell from 7.12 to 4.35 percent and 6.61 to 3.97 percent.

## Worker memory during convergence (D-602)

On Linux, use the same release profile and resident fixture with and without sampling. The generator reads smaps_rollup for each of its four child processes on a dedicated thread. The recorded RSS, PSS and anonymous counts are bytes converted from the kernel's KiB fields. One row starts halfway through each of the 22 measured seconds. Each read carries its PID and monotonic start and end offsets from the release epoch.

```sh
out=$(mktemp -d)
export OSAGE_Q20_RESIDENTS=async OSAGE_Q20_NODELAY=1 OSAGE_Q20_CERTIFY=1
for mode in 1 0; do
  export OSAGE_Q20_MEMORY="$mode" OSAGE_Q20_RECEIPT="$out/$mode.json"
  cargo test --release --offline --locked -p osage-paris-server --test visit_region_ids four_worker_convergence -- --ignored --test-threads=4
done
python3 worlds/ville-paris/check-district-load.py "$out/1.json" --memory-baseline "$out/0.json" --require-budgets
```

The checker requires consistent PIDs, 88 ordered reads ending in their assigned seconds and matching logged populations on both sides within 100 ms of each comparison. Compare each worker's median at 3.5 through 5.5 seconds, 9.5 through 11.5 seconds and 19.5 through 21.5 seconds. The five percent check uses the absolute RSS difference between returned and initial medians divided by the initial median. The unsampled control compares phase timing and traffic. It cannot establish the cost of the probe in isolation.

All workers run on the same host. The population returns to 16 clients per worker with 128 resident routes each. Rejoins change avatar identities. This diagnostic can detect retained allocations after a spike but cannot establish a leak or substitute for the two-hour equal-active-set requirement.

The first local sampled release run used asynchronous resident saves,
certified translations, immediate TCP writes and no CPU pinning. Each
of the 88 reads took at most 1,712 microseconds and p95 was 1,532
microseconds. The sampled run's worst phase p99 was 26.35 ms during
convergence. Its unsampled control missed the dispersal step limit on
three workers, reaching 45.80 ms. State p95 peaked at 112,744 and
112,768 bit/s respectively. These two runs do not isolate probe cost.

| Worker | Warm RSS bytes | Packed RSS bytes | Returned RSS bytes | Drift |
| --- | ---: | ---: | ---: | ---: |
| 0 | 22,999,040 | 35,790,848 | 27,217,920 | +18.34% |
| 1 | 23,429,120 | 20,688,896 | 24,236,032 | +3.44% |
| 2 | 23,171,072 | 20,160,512 | 24,276,992 | +4.77% |
| 3 | 23,425,024 | 20,430,848 | 24,387,584 | +4.11% |

The hub's extra 4,218,880 resident bytes match its anonymous memory
increase. That observation does not separate live objects from allocator
retention. A second default run recorded +34.07% at the hub. Four SDK
clients in the first two-arena experiment saw only 20 of the required
21 warm samples, invalidating that comparison.

D-603 repeated the sampled comparison with MALLOC_ARENA_MAX=2 for
the whole test process tree followed by the default environment.
The limited run had only 63 hub members at tick 190. Neither limited
run provided valid comparison evidence. No allocator setting changed
in the project. The third default trial recorded +27.71% at the hub.
All three default samples exceeded five percent only on worker zero.
The unsampled run remains a timing control, without RSS evidence.

## Allocator probe (D-604)

The [shared clock](../algorithms/shared-region-tick.md) diagnostic
requires a GNU/Linux build with mallinfo2 available. Both runs keep
the D-602 RSS sampler active. The trial requests page release once
per worker at tick 480, sixteen seconds into the run.

```sh
out=$(mktemp -d)
export OSAGE_Q20_RESIDENTS=async OSAGE_Q20_NODELAY=1 OSAGE_Q20_CERTIFY=1 OSAGE_Q20_MEMORY=1
for mode in observe trim; do
  export OSAGE_Q20_HEAP="$mode" OSAGE_Q20_RECEIPT="$out/$mode.json"
  cargo test --release --offline --locked -p osage-paris-server --features region-heap-probe --test visit_region_ids four_worker_convergence -- --ignored --test-threads=4
done
python3 worlds/ville-paris/check-district-load.py "$out/trim.json" --heap-baseline "$out/observe.json" --require-budgets
```

The checker requires 22 snapshots per worker and the exact trim tick
when enabled. It checks comparison populations and the time difference
between tick start and the corresponding RSS read within 100 ms. The
readings are asynchronous. The reported used estimate adds uordblks
and hblkhd. Free bytes use fordblks. These counters include allocator
effects and cannot count live game objects. Free arena space can remain
mapped after its physical pages are released. Compare RSS and the used
estimate on both sides of tick 480 and in the three D-602 windows.
The measured step includes the trim and the heap diagnostic log.

### Local allocator observations

The first pair used 128 resident routes per process and the 64-client
schedule on one shared machine. Both receipts passed the population,
delivery, step and traffic checks. The combined strict check failed
because the control hub exceeded the RSS target. The intervention
alone passed the short diagnostic.

| Hub bytes | Observe | Trim |
| --- | ---: | ---: |
| Warm RSS | 23,310,336 | 23,326,720 |
| Packed RSS | 36,376,576 | 38,879,232 |
| Returned RSS | 27,463,680 | 24,354,816 |
| Warm used estimate | 7,267,200 | 7,253,696 |
| Returned used estimate | 7,851,808 | 7,859,136 |
| Warm free arena space | 2,923,648 | 2,867,520 |
| Returned free arena space | 6,422,752 | 8,762,432 |

From 15.5 to 16.5 seconds the trial hub dropped 5,627,904 RSS bytes
while its used estimate dropped 14,560 bytes. Its call took 1.834 ms
inside a 6.239 ms step. The other three calls took 1.222 to 1.616 ms.
All four returned RSS medians were within five percent of warm in that
trial. Both runs recovered by two seconds. Worst phase state p95 was
112,864 bit/s in the control and 113,032 in the trial. A reversed pair
had only 61 hub members at tick 190 in the trial. Its history failed
validation and is excluded from paired estimates.

Repeating the reverse order produced complete histories. The hub's
returned RSS drift was +20.57% under observation and +6.10% with trim.
Control worker three also missed at +5.14%. The trial hub dropped
6,844,416 RSS bytes across the trim interval while its used estimate
rose 84,512 bytes. The call took 2.758 ms in a 6.933 ms step. The
worst phase p99 was 28.705 ms in dispersal. Both runs passed timing
and traffic limits. Both failed the memory gate.

The two valid pairs show that returning allocator pages can recover
several megabytes in this scenario. They do not identify the remaining
roughly 0.6 MB increase in estimated allocated plus mapped space or
establish that a timed trim will reliably meet the gate. The experiment
remains opt-in.

### Adaptive release (D-605)

Repeat the D-604 command with modes adaptive and observe and use
adaptive.json as the trial receipt. The [contraction detector](../algorithms/region-heap-contraction.md)
samples allocator counters and membership together. Each worker records
the view count, stale session keys and explicit subscriptions at each
of 22 samples. This fixture creates no subscriptions. The checker
requires one view per admitted member, zero stale keys and no explicit
subscriptions throughout. It computes the qualifying release tick
from the recorded worker history and requires exactly one call on
worker zero and none elsewhere. The paired checker also requires a
lower returned hub RSS than the control. Older D-604 pairs remain
readable without the extra spatial counters.

In the first pair the hub acted at tick 405. The call took 2.251 ms
in a 10.762 ms update. Returned RSS was 24,236,032 bytes versus
29,827,072 for the control. Drift was +6.21% versus +27.22%. The
other three trial workers stayed within five percent. Control worker
two missed at +5.18%. Both runs passed timing and traffic checks.

The reverse pair also triggered only on worker zero at tick 405.
Its call took 2.610 ms in an 11.228 ms update. Returned RSS was
24,285,184 bytes against 29,478,912 for the control. Drift was
+5.46% versus +28.91%. The three other workers passed on both runs.
Step and traffic checks passed. Across both pairs the 352 spatial
samples matched their admitted populations without stale keys or
subscriptions. The two adaptive hub used estimates grew by 595,568
and 639,232 bytes over the warm medians. These short trials fail the
five percent gate despite lower resident memory and fewer release calls.

## Thread-cache sensitivity (D-606 and D-607)

Run the D-605 adaptive command with
`GLIBC_TUNABLES=glibc.malloc.tcache_count=1` on the test process and
its descendants, including the generator. The first 22-second run
passed all budgets. RSS drift was −1.65%, +4.17%, +1.46% and +1.96%
in worker order. Hub RSS went from 23,531,520 to 23,142,400 bytes.
Estimated use (allocated plus mapped) rose from 6,803,744 to 7,141,136
bytes (+337,392). Only the hub called trim, at tick 405, taking
3.470 ms in an 11.354 ms update. All 88 spatial samples passed.
The highest phase p99 was 19.131 ms and the highest client p95
state rate was 112,960 bit/s.

Both D-607 repetitions passed the strict checker. The second trial
recorded RSS changes of +0.55%, +3.85%, +4.44% and +1.96%. The third
recorded −1.62%, +2.25%, +0.07% and +2.79%. Hub estimated use rose
by 251,296 and 267,840 bytes respectively. Each trial released only
on the hub at tick 405, taking 2.981 and 2.602 ms. Maximum phase p99
was 22.871 and 21.596 ms and maximum client p95 state traffic was
112,840 and 113,056 bit/s. All three used-space deltas were smaller
than both D-605 adaptive controls. The process-wide override also
affects load generation. These trials cannot attribute retained
allocations to a specific thread or establish two-hour stability.

The [continuous test](paris-district-endurance.md) repeats concentrations without resetting worker heaps or the initial RSS reference.
