---
type: Attested Computation
title: WebTransport datagram packetization
description: Bounds how long a delivered state fragment waited for QUIC packet construction and how long it took to reach the page afterwards.
status: draft
tags: [oracle, replication, transport, gateway]
runtime: shell
parameters:
  - { name: matrix, type: string, required: true }
  - { name: server, type: string, required: true }
  - { name: manifest, type: string, required: true }
  - { name: output, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/summarize-door-admission.py
  receipt: [order, ahead_minus_ordinary, ordinary, ahead]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-resend-matrix.py
generated: { by: "OpenAI/Codex", at: "2026-12-15T15:29:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Run the [paired courtyard visit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#comparing-one-and-eight-pending-reads) and replay it with `--reader-pair`. Inspect `last_stale_ack.quic` and the individual callbacks. Each [server writer](https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs) numbers its datagram offers starting at one. Just before each offer, sample the number of DATAGRAM frames Quinn has written into packets. Bracket the sample and the send call with host times. Only one writer offers datagrams on a connection.

For [operator packets](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#operator-packet-construction-and-pending-reads) use `check-door-notice-draws.py --operator-packets TRIAL`. When the gateway log is absent, use matching writer offers and validated connection reads, leaving pop timing unavailable. If a gateway series is present, require every matching pop. Keep the original admission audit strict. Merge pending page reads and bound uncovered time at both construction limits.

Keep failed send attempts in the trace and exclude them from accepted datagram numbering. Match a delivered fragment by session, tick, preparation time and byte count. Retain every matching offer when a state splits into equal-sized fragments. Quinn 0.11 serializes queued datagrams in order and can discard queued entries. The frame rank of a delivered offer cannot exceed its accepted offer number. At the first counter sample reaching the largest candidate number, all candidates must have left the queue. Use the earlier of the sample end and the latest possible browser completion as an upper bound.

At any sample after this bound, or at the counter crossing itself, prior successful offers minus constructed frames includes all earlier discards. Take the smallest such difference. Tighten this bound with every uniquely matched earlier browser read. Starting with zero possible discards, add one per accepted offer without a unique match. At each sample cap this running total by accepted offers minus packetized frames. The difference between the unmatched count and the maximum possible discards gives a lower bound on pending frames.

Subtract the upper bound on prior discards from the first candidate’s accepted number to obtain a lower bound on frame rank. The last sample below this rank began before construction. Combine this lower bound with the earliest candidate send time. Without a later counter crossing, the latest possible browser completion still bounds construction from above. The resulting bounds include counter sampling uncertainty and the measured host clock offsets.

The [buffer comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#comparing-datagram-send-buffers) holds the read depth at one. Use `--queue-pair` for the default and 8 KiB runs. After sampling the frame counter, observe the remaining datagram payload space before each send. Subtract a positive reading from the initial reading to obtain occupied memory. A target that will be delivered cannot still be queued if it and the confirmed younger payloads already offered would exceed this memory. Ignore saturated readings when tightening this bound.

Count the first second of split states by fragment multiplicity at 250 ms and 1 s from the first send. Preserve both clock endpoints. A short buffer can discard a single fragment and leave another from the same tick. Always compare simultaneous horizontal error and sustained agreement as well as read latency.

The [visitor comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-network.md#split-publications-and-visitor-positions) resolves both gateway actors by session. For split publications count both, either or neither transform on the walker connection at both clock endpoints. Distinguish shared fragments from separate reads. Keep a common 2500 ms cutoff after restoration separate from the last read in each trace. Compare simultaneous predictor and regional positions at 60 Hz over the first second and until release.

Reject missing offers, counter regressions, unmatched gateway stamps and impossible time order. Recheck the FIFO and counter semantics when changing the pinned transport. The remaining interval after packet construction includes UDP scheduling, the network, Chromium and promise dispatch. No payload, credential or browser arrival timestamp is required.

The [replay tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-door-admission-matrix.py) enumerate 256 four-step FIFO schedules with waiting, delivery, eviction and network loss. Each simulated queue depth and delay must lie inside the reconstructed interval. Separate controls exercise failed calls, duplicate lengths, counter regressions and clock uncertainty.

For the [restoration replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#writer-capacity-and-the-first-restored-pose), use the first sample definitely after filter removal as baseline. Bound the first subsequent counter advance using the previous sample start and the increased sample send time. Count only the increase through the last sample definitely within the first second as a lower bound. Match the first accepted pose after saturation to its browser read before bounding construction.

For the [connection traffic replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#connection-traffic-during-restoration), keep UDP datagrams, QUIC packets, ACK and PING frames and loss declarations in their own units. Check cumulative counters for regression on the fixed path. RTT and congestion window may decrease. Accept old sessions with no path fields. Reject partial snapshots and changes of format within a session. Compare the first definitely restored sample to the last unchanged DATAGRAM count and the first increased count separately. A control packet can advance UDP output without carrying a state. No counter identifies a particular delivered packet.

Group PING increases by adjacent sample intervals from the estimated cut installation through the first restored DATAGRAM increase. Compute gaps directly between host time brackets. Keep a PING interval overlapping filter removal separate from intervals entirely inside or outside the cut. A PING increment does not identify a timer firing.

For the [encoded repeat budget](walk-split-budget.md), anchor `repeat_window` at the first regional movement tick even if the browser missed it. Require successful offers for every part of that tick and its two predecessors. Report sizes, preparation and final send return relative to movement. A strict negative return offset for every part rules out rewriting that state in the application queue. It gives no delivery time.

For each tick in that window, take available space, RTT and congestion window only from the first pre-offer snapshot when present. Subtract the total encoded payload from available space to compute an optimistic margin. A negative margin means the entire pair could not fit simultaneously at that instant. Space can change between calls. Neither available space nor the congestion window gives a payload service rate for the [variable-rate replay](../algorithms/walk-byte-service.md).

The optional [FIFO suffix fit](../algorithms/datagram-pending-suffix.md) in `repeat_window[].fifo_fit` reports pending records and payload before the first offer. Use `after_offers` only for retrospective analysis. A null fit leaves the original timing and raw margin available.

For the first moving 1383/647-byte pair, `finite_replay` compares the original queue with an enlarged pair and a pre-offer room check. The [finite replay](../algorithms/datagram-finite-replay.md) records ranges over compatible histories. Eviction mask bits 1 and 2 identify the first and second parts. Each pair of masks lists original then trial. Use `observed_pose_bytes` to check the placement assumption on actual acknowledgements. A missing acknowledgement alone cannot identify a discarded part.

Within `finite_replay`, inspect `reverse` for one datagram per construction opportunity and `reverse_fixed_bytes` for an expiring payload ceiling. In each comparison, `pose` and `sibling` give original then trial construction ranks. Check `pending_at_drain` before reading a null rank as an eviction. Negative record IDs refer to the pending suffix and IDs from 2 onward to subsequent offers. Report changes across the complete set of comparisons without assigning probabilities.

The `reverse_hold` profiles index the possible cases for each inclusive lifetime interval. Null `through_us` means unbounded. Read `gap_us` by construction opportunity number. A missing opportunity means the two records could not complete the exchange. A lifetime of zero still admits equal timestamps. The always-expire comparison is reported separately.

For a delivered datagram, `candidate_parts` lists one-based offer positions within the same tick and preparation time, including earlier failed attempts in the numbering. Retain all matching positions for equal-sized fragments. `constructed_unix_us` gives the host clock bounds and `payload_bytes` identifies the observed size. The [second-part deadline replay](walk-starts.md#second-part-deadlines) requires a unique second offer.

Enabling `osage_datagram_clock=trace` starts a separate counter reader on Welcome. It samples every 2 ms on the Tokio runtime and skips missed periods. One stats call captures the DATAGRAM, received ACK, UDP, loss and congestion counters together with RTT and the congestion window. The session writer owns the task and cancels it on drop. Use the [walking restart comparison](walk-datagram-clock.md) for paired observations. Ordinary offer tracing remains independent of this target.

The [opening comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#opening-signals-at-the-recovery-deadline) joins offer and timer observations. For equal cumulative counts exclude the open interval between the earliest completion and latest start. Retain the original offer bounds. Distinguish the reliable stream carrying the door change from the datagram carrying a pose. For a stream message keep the read that supplied the final chunk and join by entity, owner epoch, revision and state. Require the same connection as the pose and a completion between the server decision and component application within clock uncertainty. An older capture without a stream read leaves that measurement unavailable.

With queue tracing active, `OSAGE_TRACE_DATAGRAM_FIELDS=1` and `osage_datagram_fields=trace` enable [component comparisons](../algorithms/datagram-field-replacement.md). Each writer draws one private random salt. If randomness is unavailable the field trace stays off and a capture requiring it fails validation.
