<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Why late walking inputs stay late in the Worker FIFO

**Delivering a late command faster could not advance any of the 40 Worker tail commands on its own.** Their predecessors already occupied the available physical substeps. Even with zero transit from the browser’s actual first send to the region’s physics step, advancing one of those commands into an earlier region tick required giving ideal delivery to a consecutive suffix reaching back **27–135 commands**, median **74**, including the target. This measures how far back an intervention must reach. Some commands in that suffix can keep their original service time.

The inputs came from the two real Chromium Worker trials on each S5 transport and the four matched page trials. The offline verifier reproduced the exact application timestamp of all 3,976 numbered commands on the 7,232 logged substeps, including holds. It retained the complete history for each replay. The scored interiors start 500 ms after the first moving input of each leg and end 300 ms before the stop or network cut. The first start and the restart contributed 676 Worker and 664 page inputs. The network interruption, recovery and subsequent main-thread stall are outside these windows. [Browser trial and actual position errors](../worlds/ville-paris/visit/route/worker.md)

## Effects of dispatch timing and paired service

Each table entry is a phase p95 in milliseconds. FIFO contention runs from the first slot that could read the individual command to its actual or modelled service after its predecessors. The final column gives first real browser submission to simulated application, with measured and constant transit respectively. Percentiles apply to individual columns.

| Worker trial | Transport | Leg | Actual FIFO contention | Paired, gateway dispatch | Paired, constant transit | Spaced, gateway dispatch | Spaced, constant transit | Send to paired service, dispatch / constant |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 1 | WS | Start | 99.5 | 99.8 | 73.0 | 101.6 | 100.9 | 143.1 / 143.1 |
| 1 | WS | Restart | 69.6 | 69.6 | 71.1 | 69.6 | 69.2 | 131.7 / 131.7 |
| 1 | WT | Start | 102.6 | 69.7 | 101.8 | 82.1 | 86.3 | 137.7 / 153.9 |
| 1 | WT | Restart | 35.8 | 35.9 | 35.8 | 51.0 | 21.3 | 88.8 / 88.8 |
| 2 | WS | Start | 70.4 | 70.4 | 36.2 | 69.6 | 52.5 | 130.5 / 98.6 |
| 2 | WS | Restart | 36.6 | 36.6 | 36.6 | 37.6 | 35.1 | 99.5 / 99.5 |
| 2 | WT | Start | 69.7 | 70.4 | 43.0 | 67.2 | 66.9 | 127.6 / 108.6 |
| 2 | WT | Restart | 35.6 | 35.6 | 35.6 | 35.7 | 34.7 | 94.5 / 94.5 |

The actual column uses observed admissions. The other columns grant a hypothetical scheduler direct gateway access. Paired service reserves two slots at the first substep of each real tick and applies them at their recorded times. The spaced counterfactual moves the first read and service to the midpoint between adjacent tick ends and the second to the recorded tick end. It preserves two slots per tick and the host’s irregular tick durations. That midpoint is defined retrospectively.

Constant transit delivers each real command at its actual first submission time plus the command-weighted mean submission-to-dispatch delay of the session prefix through the last scored command (41.1–42.2 ms for the Worker). It preserves browser send batches, sequencing and the two-slot budget. It can deliver an input earlier than the recorded network did, always after its real first submit. These timestamps include browser, transport, S5 shaping, host scheduling and gateway dispatch. The trace cannot identify the contribution of any one of them.

Removing delay variation at the measured mean improved send-to-paired-service p95 in two Worker phases, left it unchanged in five and increased it by 16.2 ms in one. Its effect depends on when commands fall relative to service. For example, shifting the constant delay over one tick in 33 placements moved the first WS restart’s contention p95 between 39.6 and 73.4 ms. The receipt includes all phase ranges. A single subtraction between p95s would give a misleading estimate of network jitter’s share.

## A buffer can move the wait upstream

A causal gateway pacer releases each newly available command at the later of dispatch or 1/60 second after its predecessor's release. It uses the actual receiver clock. At zero spacing it reproduces the direct-dispatch control. With 60 Hz spacing the apparent FIFO contention p95 fell in all eight Worker phases, reaching 0.2–0.9 ms in the restarts. Yet 223 of 676 Worker commands applied later, and none applied earlier. Page controls delayed 186 of 664, also with zero advances. The first Worker WS start illustrates the difference. FIFO contention fell from 99.8 to 34.2 ms while send-to-application p95 rose from 143.1 to 160.1 ms. A pacer which only delays known arrivals cannot advance a work-conserving FIFO on the same slots.

## How far back service would have to change

The tail comprises commands at or above each phase’s observed p95 from first send to application. Each counterfactual changes one suffix independently and freezes all earlier applications. For command j in that suffix, its earliest slot is the later of the first recorded substep at or after its actual first send and one slot after its predecessor. The verifier expands this recurrence backwards to find the shortest suffix that crosses a region tick. It checks both sides of the resulting boundary by replaying the FIFO forwards. Test fixtures cover both a three-command carry and a saturated trace where perfect delivery never reaches an earlier tick.

| Producer | Tail commands | Earlier slot after improving just the tail command | Minimum suffix to reach an earlier tick, min / median / max |
|---|---:|---:|---:|
| Worker | 40 | 0 | 27 / 74 / 135 |
| Page | 37 | 0 | 13 / 73 / 125 |

A change confined to the latest packet or a receiver-side smoothing buffer cannot correct these historical tails with their predecessors fixed. A future candidate needs to shift the earlier service history or reduce prior demand. Evaluate it on the first-send-to-application time and the real-time position oracle so that moving a queue upstream cannot count as an improvement. These timing counterfactuals hold the recorded client submissions fixed and produce no new collision or position measurements.

## Reproduce

The maintainer’s review directory is `bench/out/agent-roadmap/worker-fifo-jitter/`. It contains the gateway logs, both browser pose files and receipt for each campaign in a single archive. The JSON report has SHA-256 `12d1654b81ff663ff917ad5456aee1957e8f3763c11efbe5ffce6618ed1aabc6`. From the checkout, use the following commands.

```sh
review=bench/out/agent-roadmap/worker-fifo-jitter
tmp=$(mktemp -d)
(cd "$review" && sha256sum -c SHA256SUMS)
tar --zstd -xf "$review/captures.tar.zst" -C "$tmp"
python3 worlds/ville-paris/visit/route/check-worker-fifo-jitter.py \
  "$tmp/control1" "$tmp/candidate1" "$tmp/candidate2" "$tmp/control2" > "$tmp/report.json"
cmp "$review/report.json" "$tmp/report.json"
```
