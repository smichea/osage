<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->

# Did a shifted walking packet supply a missing command?

A full prediction window contains 48 numbered inputs. An ordinary packet carries the oldest 24. In the Paris admission-hint experiment, an alternating packet may start just beyond the FIFO tail reported in the actor's latest applied pose. The following ordinary prefix remains available on an unchanged pose. The browser's trace records the exact sequence range of each native WebSocket or WebTransport write. A region log independently records the complete contiguous FIFO after every accepted receive and both application substeps per tick. [Live controls and packet policy](door-fifo-wait.md#live-fifo-hints-on-the-mapped-courtyard)

## The command at the start of the packet

The audit first reproduces the policy, byte and pose receipt for each visit. It aligns the native write's entry and return times with the host clock using the recorded clock exchanges and the existing additional 1 ms timestamp tolerance. The minimum and maximum regional tail across that interval bound the next command the FIFO required. If the packet starts one past both tails, it starts at exactly that command. If it starts at or before both tails, the region had already received its first command. The substep log also identifies commands already executed. Overlap between those cases remains uncertain.

A gateway record identifies the actor, session and last command of an input. More than one offered packet can have that endpoint. The earliest gateway event possibly covering a command gives a lower bound on arrival. The earliest event certainly covering it, or its regional FIFO admission, supplies an upper bound. Absence at the gateway requires that the earliest possible arrival follow the whole write interval, within the span of the captured native traffic. The audit separately checks the part of a shifted packet extending beyond the ordinary packet's last command. Repeated offers can contain the same missing command. Distinct command counts are scoped to a visit and predictor generation.

## Which native writes could have extended the FIFO?

Suppose an accepted receive extends the contiguous FIFO from `T` to `E`. Its packet ended at `E` and had to cover every command from `T + 1` through `E`. The region had to receive that packet from the gateway before logging the extension. The audit retains every browser write with that endpoint and sufficient range whose earliest possible send time precedes or coincides with the last eligible gateway event. Those writes remain possible even if their data had previously appeared on the wire.

A single compatible write identifies a particular browser offer. When all compatible writes were shifted, the extension can be attributed to the policy even when the successful copy is ambiguous. The audit counts a command beyond the ordinary prefix only if it exceeds the ordinary endpoint for **every** compatible write. If possible sources straddle the filter transition, the extension keeps that uncertainty. These counts describe actual admissions. A different sending policy would also change later ACKs and offers.

For each such extension the audit also tries starting at the second half of the current 48-input window, using the same FIFO immediately before admission. A second packet beginning after `T + 1` would leave a hole. If the possible source writes yield different answers, the result records that ambiguity. This comparison holds the state at admission fixed.

The recovery check scans every FIFO extension, including partial-window ordinary writes. It brackets queue depth while the filter is being removed. If an extension overlaps that removal interval, it retains both that extension and the next one as possible first arrivals after restoration. A unique first extension with only ordinary compatible writes establishes which packet form first replenished an empty queue.

## Sixteen counterbalanced visits

At filter removal, **all sixteen regional queues were empty** throughout the measured time bracket. In every visit, all compatible sources of the first queue extension after restoration were ordinary prefixes. Six of the eight candidate visits later admitted commands whose only compatible sources were shifted offers.

| Candidate and order | Shifted native offers | Starts exactly at next FIFO command | FIFO extensions requiring shifted writes | New commands in those extensions |
| --- | ---: | ---: | ---: | ---: |
| Page, WebSocket, ordinary first | 0 | 0 | 0 | 0 |
| Page, WebSocket, alternating first | 3 | 0 | 2 | 24 |
| Page, WebTransport, ordinary first | 41 | 0 | 2 | 17 |
| Page, WebTransport, alternating first | 42 | 0 | 2 | 21 |
| Worker, WebSocket, ordinary first | 58 | 0 | 1 | 11 |
| Worker, WebSocket, alternating first | 53 | 45 | 1 | 6 |
| Worker, WebTransport, ordinary first | 57 | 0 | 1 | 14 |
| Worker, WebTransport, alternating first | 0 | 0 | 0 | 0 |
| Total | 254 | 45 | 9 | 93 |

Of the 254 shifted offers, 205 began at a command already executed. Four more began at a command already admitted. The other 45 all began at command 6426 in **one** Worker/WebSocket visit. The command was still absent from the gateway for 44 of those offers. Its arrival overlapped the possible time of the remaining offer. On restoration, an ordinary packet first supplied 6426–6429 to that FIFO.

In 244 shifted offers the part beyond the ordinary prefix exposed a command still missing at the gateway. After deduplicating by visit and command number, these were **93 distinct commands**. Comparing the numbers directly identified exactly the same set of 93 in the nine FIFO extensions whose only compatible sources were shifted writes. Three extensions carrying 42 commands could be traced to an individual native write. The remaining six could be traced to shifted copies of the same endpoint.

In all nine of those extensions a fixed second-half packet would also have covered the next required command at the observed FIFO state. The live candidate selected each of its starts from the received pose. The separate pilot below supplies cases where that packet would skip a required command. Both the first refill and the later accepted commands matter when comparing a new sending policy.

## Four-visit pilot

All ten shifted offers recorded after link restoration in the pilot started at an already executed command. Each still exposed a command beyond the ordinary packet that had yet to reach the gateway. These were eleven distinct visit/command pairs across that interval. Over the complete recordings, the only compatible sources for four extensions carrying 44 new admissions were shifted writes. Of those admissions, 27 commands lay beyond every compatible ordinary prefix. A single native write could be identified for each of two extensions carrying 18 commands. The other two extensions preserved several possible shifted writes.

The queue was empty throughout filter removal in all four visits. The alternating Worker on WebTransport first refilled it with commands 6305–6325 from a shifted offer. On the alternating page in WebSocket it first refilled with command 6084 from an ordinary offer. Both ordinary-sender controls refilled from ordinary packets. In two of the four extensions attributable to shifted writes, sending the fixed second 24 inputs at the same admission state would have skipped a required command.

## Reproduce

Run from the repository in Bash after the sixteen visits each have their `walk-bytes.json` receipt. The report contains each bounded native offer, its host time bracket, the missing members beyond its ordinary prefix and the compatible write IDs for each relevant FIFO extension.

```sh
d=bench/out/agent-roadmap/grenelle-admission-balanced
python3 worlds/ville-paris/test-door-hinted-ingress.py
python3 worlds/ville-paris/check-door-hinted-ingress.py "$d/hinted-ingress.json" \
  "$d"/{page,worker}-{websocket,webtransport}-{ab,ba}-{single,admitted-prefix}
```
