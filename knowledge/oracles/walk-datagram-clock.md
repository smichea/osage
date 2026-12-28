---
type: Attested Computation
title: Measuring datagram construction during a walking restart
description: Bound counter increases by the admission deadline with a periodic sampler and matched offer-only controls.
status: draft
tags: [oracle, walking, replication, timing]
runtime: shell
parameters:
  - { name: pairs, type: string, required: true }
  - { name: path, type: boolean, required: false }
  - { name: pressure, type: boolean, required: false }
  - { name: reserve-pairs, type: integer, required: false }
  - { name: compare-packing, type: boolean, required: false }
  - { name: repeat, type: string, required: false }
  - { name: cut-path, type: boolean, required: false }
  - { name: compare-retry, type: boolean, required: false }
  - { name: compare-pose, type: boolean, required: false }
  - { name: match-pose-us, type: integer, required: false }
  - { name: compare-quarter, type: boolean, required: false }
  - { name: trace-values, type: boolean, required: false }
  - { name: compare-coalesce, type: boolean, required: false }
  - { name: hold-bytes, type: integer, required: false }
  - { name: compare-release, type: boolean, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-datagram-clock.py
  receipt: [frame, wake]
attester:
  resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs
generated: { by: "OpenAI/Codex", at: "2026-12-14T19:10:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Run the [clock comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#sampling-between-ordinary-offers) with the sampler enabled on Frame in one pair and Wake in the other. Compare each input clock to itself across visits. Check the frozen inputs, network profile, sampler selection and capture hashes. Reuse the [dispatch oracle](walk-admission-dispatch.md) for the first regional admission and the [packetization trace](datagram-packetization.md) for ordinary offers.

The sampler and the writer can read the counter concurrently. Keep the start and end of each read. A read that finishes strictly before another begins cannot give a higher count. A sample cannot exceed the number of offers started by its end. Never infer the read order from the interleaving of log lines.

Start after the second send returns. For a lower bound take the difference between the largest and smallest counter readings wholly inside the interval. Use zero with fewer than two readings. For an upper bound subtract the greatest reading ending by the start from the smallest reading beginning after the deadline. Compare the offer-only bounds with the combined bounds on the same visit.

Report the two timer readings around 23 ms relative to admission and measure the actual timer gaps. Compare p95 send duration, preparation to send return and the time between first-part sends. A counter increment can represent a queued older record. No counter identifies arrival or successful application. Run `python3 worlds/ville-paris/test-door-dispatch.py` for timing boundaries and concurrent reads.

For the whole visit, match the first extension of the regional FIFO per tick to its two offers. Count missing pairs, late returns and unavailable closing observations separately. A second calculation starts at the known pre-offer reading for part two. Subtract this count from the last reading ending by the deadline and the first one starting later. Exact ranks can include construction during the send call. Use the stricter post-return bounds for claims about service after that call.

For the first counter increase after the second pre-offer reading, use the latest read start at that count and the earliest read end above it. Express both endpoints relative to regional admission. Leave the upper endpoint open when the trace ends before an increase.

Use `--path` for the [connection comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#acknowledgements-and-udp-at-the-first-construction). Require the extra fields on every periodic read. On a fixed path, sort the snapshots by their vector of cumulative counters. Check that each counter is nondecreasing and that a higher vector cannot finish strictly before a lower vector starts. RTT and congestion window are gauges and can fall. Use the same second pre-offer snapshot for every baseline and bracket the first increase of each counter separately.

At the last unchanged DATAGRAM count, a positive ACK increment establishes that an ACK was processed before construction. If there is still no increment at the first higher DATAGRAM count, construction was observed without a new ACK. Otherwise the two increments share an unresolved gap. Apply the same rule to incoming and outgoing UDP counts. Report the order over all eligible ticks and separately over ticks with zero construction through 23 ms. A connection counter does not identify a particular packet or establish causality.

Group identical pre-offer construction counts within one session to count distinct observed increases. An ACK in the transition from the last unchanged to the first higher count can coexist with earlier ACKs. Count the transition once even when several ticks or frames share it. `idle_without_ack_in_gap` identifies the individual waiting ticks behind exceptions. Compare their counter readings with the recorded cut before interpreting them.

Use `--pressure` with two `--pressure-arm` pairs. Both arms enable the timer. Verify each [transform budget](../algorithms/datagram-transform-pressure.md) decision against the offered parts and the parity of received transforms. Match browser reads by tick, preparation time and payload length. At each host millisecond take the age of the most recently prepared transform already received for each other entity. Repeat at both measured clock offsets. Separate the full set from the actors with at least ten transform receipts prepared in the second before the cut. Require the same populations for both arms of each clock.

Use `--reserve-pairs 3` in both the driver and reducer for the earlier threshold. Require one settlement per deferred batch. Verify the sum of superseded and restored values against the initial count. Match later fragments at the original tick, charge their payload and check the restored parity at the browser. Preserve these offers in queue accounting. Use the original first two sends for the deadline even when a restoration adds a third. The first free-space reading less each budget reading estimates charged backlog. Keep the FIFO suffix counts at restart separate from that byte measure.

Count restoration receipts only within the observed browser tick span. Separate host send calls before, during and after the network cut. Compare the preparation timestamp of each received restored transform with the freshest one previously read for its entity. A browser read cannot establish SDK acceptance.

Add `--compare-packing` to both commands with the three-pair reserve. The selected arm packs fitting reduced pairs. Both arms thin transforms. Check the decision against the combined length and connection limit, then reconcile the offered bytes. For a packed publication take the only primary offer as both the first and last offer, including in the deadline, path and queue measurements. Exclude restoration calls from primary receipts.

Within the browser tick span classify each reduced publication as complete, partial or absent using unmatched primary offers. Group by host time of the first call relative to the cut. A packed publication has only complete and absent outcomes. Missing reads can reflect queue eviction, the cut, loss or recording boundaries.

At the first offer after cut removal, start another path comparison relative to removal. For the initial run of offers with the same construction count, take a positive space reading followed by another unchanged counter. Fit the [pending suffix](../algorithms/datagram-pending-suffix.md). Count only accepted post-cut offers preceding that suffix. Under the fit they left without construction. Require each packed record in that set to be absent from browser reads. Leave removal counts unset without a bracketed fit.

For repeated cuts add `--repeat FRAME_DIR WAKE_DIR` per additional comparison. Require the same frozen inputs and network profile across all series and reject any repeated browser trace. Preserve the individual results in command order.

With `--pressure --path`, use the counter snapshots from both sources to bracket UDP transmission at network restoration. Require the same UDP send count on both sides of the recorded removal time. Bound the last send by the latest read start below that count and the earliest read end at that count. Bound the next send by the latest read start at that count and the earliest read end above it. Subtract opposite endpoints to bound the duration. Report the time between the last transmissions of the two preceding observed counter steps when both are bracketed. Include the number of transmissions in the step reaching the plateau. Multiple sends in that step prevent interpreting the preceding interval as a gap between adjacent packets. Leave uncertain gaps unresolved.

For `udp_gap.queue` fit the [pending suffix](../algorithms/datagram-pending-suffix.md) at the first and last positive space readings wholly inside the guaranteed silent interval. Require the same charge and an unchanged DATAGRAM construction count through a closing read. Follow the records pending at the first snapshot and accepted between snapshots. Group new records by send time relative to removal. Require unmatched browser offers of the same tick, preparation time, size and restoration status for every inferred removal, retaining multiplicity. A surviving record is still pending at the second snapshot. Its eventual delivery is unknown.

For each [boundary step](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#traffic-at-the-ends-of-udp-silence), compare the last snapshot at the lower UDP send count with the first at the higher count. Count changes strictly between the two steps separately. Bracket the next UDP receive and received ACK from the first snapshot on the plateau. PING counts are available only on offers. Report their wider window and its UDP transmission count. A shared observation gap leaves the ordering unresolved.

Add `--cut-path` for the [S5 boundary check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#crossing-the-cut-in-flight). Verify the local helper hashes, queue delay settings and bidirectional drops. Use the monotonic removal call and clock anchor to bound the shared filter deletion. Compute possible forward arrival and reverse send windows with nominal 30–50 ms delays. Scheduling can extend either delay. Independently isolate browser reads whose matching offers all have the UDP count preceding the last send step and whose upper read time precedes the next step. This establishes crossing at the step level without identifying a QUIC ACK.

For [walking recovery](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-state-and-first-confirmed-movement), separate the first browser state read, first accepted predictor callback and first accepted callback covering the regional restart sequence. Require matching packet metadata and read identity. Reject first observations straddling removal and keep the age at read separate from callback time. Record applied sequence advance, replay count and door revision.

For the [movement stages](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#stages-of-the-first-confirmed-movement) join the first accepted packet covering movement to its non-restoration offers. Retain the range of matching send times. Require regional application after admission and no later than state preparation. Measure read to callback on the browser clock and keep transport and read scheduling together in the offer to read interval.

For [browser restart writes](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#browser-writes-covering-the-restart) match recorded sender cycles, writes and promise settlements. Keep all possibly preceding writes with the first observed gateway endpoint. Count covering ranges separately. Repeat with a nominal 30 ms S5 minimum, clipping the latest write time accordingly. Retain the full envelope for duplicate endpoints. Count deferred cycles only when their time bounds lie between removal and the gateway event. Promise settlement does not establish transmission.

For the [bounded retry](../algorithms/walk-repeat-pressure.md) use `--compare-retry` on both driver and reducer with a three-pair reserve. Select the retry arm with `--pressure-arm`. Both arms pack fitting pairs. Use `--cut-path --pressure --path` for the reducer. Reconstruct the retry cycles from sampled pressure and timestamps. Charge bytes in observed predictor calls and count promises outstanding at each offer. Bound settlement ties both ways. Measure the first changed prefix after removal with the same clock bounds. A call straddling removal supplies only a possible lower bound.

Use `--compare-pose` in place of `--compare-retry` on both driver and reducer to audit writes at reconciliation. Check the moved offer and the next timer against native bytes. Split the browser interval from the first accepted pose to the changed write at callback completion. Compare restoration to confirmation separately because the wait for the first pose varies across cuts.

With `--compare-pose --repeat FRAME WAKE --match-pose-us 33333`, the report contains `runs` and `pose_matches`. For each clock compare every control with every probe. Keep only pairs where all possible first callback differences fit the limit and both visits agree on the presence of a read crossing the cut. Run numbers start at one in argument order. A visit can appear in several contrasts. Keep the gateway endpoint comparison and the actual send trigger as diagnostics even when they disagree. Subtract the two callback timestamps on each browser clock before comparing delays. Use both clock bounds for the confirmation time relative to restoration. The [matched visits](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#matching-the-first-accepted-pose-across-cuts) partition this delay at gateway receipt, state offer and browser read. Shared clock offsets make adjacent bounds dependent. A skipped duplicate following a moved write is excluded from pressure deferrals.

For the [confirming publication](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#construction-of-the-confirming-state), use the accepted movement callback's own read. Retain all matching accepted primary parts by tick, preparation time and size. Apply the [FIFO suffix fit](../algorithms/datagram-pending-suffix.md) at subsequent positive space readings. A record still pending at a reading must have been constructed later than the preceding counter snapshot. Bound removal by the first space reading that excludes the record and by the browser read.

For each increase use the latest start at the preceding count and earliest end at the higher count. Intersect these intervals with the queue bounds, keeping the full multiplicity of a batch. Take the envelope across feasible parts. Count UDP increases compatible with the earliest construction and latest read separately. Neither counter identifies a packet. The 23 ms diagnostic starts at this offer and can include older frames. The time after construction includes any remaining sender, transport and browser delay.

Use `--compare-quarter` on the driver and reducer with `--reserve-pairs 3` and the same cut and pressure checks. Verify group count, phase and deferred settlements. Charge restorations to their original pressured publications. Compare bytes per pressured publication and overall traffic separately because the pressure event count can change. At the confirming offer, walk backwards through successful offers until the fitted number of pending records is reached. Check the payload and queue charges and report full, reduced, packed and restored records, including partial publications.

Add `--trace-values` to both ends of the four-group comparison for the [queued transform census](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#newer-transforms-already-in-the-queue). The optional `osage_datagram_values` trace records the entity and encoded field charge of each transform and counts all other fields. Match each offer number, tick, timestamp and payload length. Check the browser's transform IDs against the recorded fragment, allowing reordered reads. Sample the queue at each pressure decision, censor zero free space and report distinct fields by offer number and entity. A newer transform still in the queue is a candidate for replacement. It provides no delivery guarantee.

The [operator replacement replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#replacing-delayed-operator-transforms) also uses the sender roster. Match every recorded offer, including failures, then consider only successful later offers through the upper construction bound. Separate sends completed before the lower bound. Keep other component counts and cross-check uniquely linked browser transform sets. Without the roster, unknown offers remain unresolved.

For [per-entity coalescing](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#protecting-the-next-transform-by-entity), replace `--compare-quarter` with `--compare-coalesce` on both commands and retain `--trace-values`. Check the recorded hold set against primary and restored entity IDs. Each held entity missing from its original publication must occur in the next primary with a strictly higher tick. Compare total bytes including restorations. Report idle timeout counts and measured send delays separately. An offer does not prove delivery.

Add `--hold-bytes 1024` to both per-entity commands to run the uncapped writer in the control and cap only the pressure arm. Require original encoded charges and the requested limit on both traces. Replay the selection by entity in original order across both parts and check the sizes of all observed primary and restored transform fields. Report the measured held byte distribution and count fitting protected primaries. See the [bounded comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#bounding-the-transform-bytes-held-for-one-delivery). Price each pressured publication and its immediate successor including restorations. Report continuing and released pressure separately and leave any unmatched final publication open. Adjacent pairs can share a publication.

Add `--compare-release` to both bounded hold commands to cap both arms and extend selection in the treatment. Reconstruct actual pressure and the one-publication extension independently. Charge restoration bytes to their originating publication. The [release trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#one-bounded-publication-after-pressure) also includes the publication after each release to detect displacement of traffic. Mark an incomplete trailing window explicitly.

Check `extension_growth` for publications whose restored and primary bytes exceed the original. In `release_age`, require the frequent roster at release and 250 ms later for both clock offsets. Report uncovered transitions. Split covered windows into those ending before interruption, those touching interruption or the first two seconds of recovery, and those starting later.
