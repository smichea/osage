---
type: Algorithm
title: Bounding walk offers under recorded and simulated feedback
description: Determine the earliest send for each stalled prefix and the deadlines a single packet schedule can meet.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/walk-offer-replay.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, timing, replication]
sources:
  - id: cutoff
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#walk-inputs-at-the-regional-cutoff
    title: Walk inputs at the regional cutoff
generated: { by: "OpenAI/Codex", at: "2026-12-15T02:40:53Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A walker can send up to 24 inputs beyond its latest acknowledgement. During recovery the simulator can consume two steps per tick. Which missed deadlines could an earlier send have covered with the same observations?[^cutoff]

# Idea

Order candidate sends by consumer receipt. Each advances a cumulative prefix. A path through these candidates represents one schedule. The last candidate fixes the covered prefix, so two paths ending there have the same possible continuations.

# Method

Keep the actual first send. Update the acknowledgement by maximum even on out-of-order State. Allow each display marker within the window, including repeated components with newer feedback. The shared rule admits advancing State from offset 40 ahead of the latest display. The expanded rule admits every advancing State inside the walk window. Both retain the configured start.

Link an earlier candidate to a later one only if the latter increases the offered prefix, its acknowledgement is covered, and the optional spacing holds. The later application must occur by the closing edge of the first regional poll that consumed a step beyond the earlier prefix. This is a necessary test with zero transport time. Require the path to reach at least the observed final offer.

Compute minimum packet counts forward from the first send and backward to any terminal prefix. Their sum checks whether a candidate can appear on a complete path within budget. The first such candidate reaching beyond each stalled prefix gives an individual earliest offer.

To score a complete path, count a stall on the first edge crossing its prefix. Require application plus the longer observed gateway delay to precede poll opening for the early scenario. In the possible scenario use the shorter delay and allow equality at closing. Clamp negative delays to zero. At each node and score keep a shortest path. Select the greatest terminal score respecting the packet budget, then minimise packet count. Repeat without the cap.

## Regional idle objective

Use one deadline per unchanged regional tick, including repeated deadlines for the same prefix. Select ticks where acknowledgement receipt plus 40 ms precedes poll opening and actual send entry plus 40 ms exceeds poll close. Score each such tick on the first edge extending its prefix. Candidate sends occur at message application, with the original first trigger, three-tick spacing and 40-packet cap. The replay uses ordinary application order even for traces collected with a live scan.

Both scenarios charge 40 ms for the objective. For background service use zero transport in the optimistic scenario and subtract 40 ms from each service deadline in the uniform scenario. Check the first send separately because it has no incoming edge. Preserve a null result when no path can explain service and retain the terminal prefix. Report the opportunity denominator only for the corresponding feasible population. See [regional idle ticks](../oracles/tag-live-age.md#regional-idle-ticks).

## Binding service deadlines

If uniform transport fails, keep the same target, packet cap, spacing and triggers. Test all deadlines at zero delay before diagnosing a timing failure. Charge the proposed delay to steps through an inclusive prefix and leave later deadlines at zero transport. For an edge starting after step N, only the deadline of N+1 needs testing because later deadlines cannot be earlier and the charge never increases. Check step one separately. Retain the shortest path to each candidate.

Two monotone binary searches find the first infeasible prefix at the proposed delay and the greatest whole-microsecond delay supporting the full trace. Report the latter witness and try a two-tick spacing control at the original delay. The earliest individual trigger after a sufficient acknowledgement can be incompatible with earlier service. Replay the first eligible trigger separately and compare scores only where that schedule supports service and the terminal prefix.

## First interval and regional service

Keep the first trigger. Take the next eligible trigger after a gap of at least three, four or five ticks, then restore three ticks for every later pair. Reconstruct the ordinary receipt order even on traces collected with deferred retries. Check the three-tick trigger sequence against the recording. Keep the 40-packet cap and require the last offer to cover the recorded endpoint.

First reproduce the recorded queue from regional arrivals. The receipt exposes the endpoint, so check both extremes of the observed starting sequences for each endpoint. Then place each proposed offer at the first poll closing at or after trigger application plus a fixed delay. No proposed packet is lost. For applied prefix H and admitted prefix T, accept the interval (A, B] only when A ≤ T and H < B ≤ H+48. Retain the greater of T and B. Consume at most two available steps at each tick. Require the applied prefix to reach every recorded value by its original tick.

Inspect the first recorded idle period separately. An offer arriving before the opening of its first poll has time to cover the first missing step. Count movement only when the simulated prefix actually increases. The lead at the end of the gap can include steps gained before it started.

On failure, freeze every selected trigger below offset 40. Check the prefix against service deadlines. Retain its last node as the origin of a new graph over later triggers from offset 40, subtracting earlier sends from the packet budget. Find the shortest advancing continuation under shared and expanded eligibility separately. Replay each witness through the queue. An absent path rules out an advancing continuation under those constraints. A witness that fails the queue test leaves other paths unresolved.

## Simulated acknowledgement feedback

Keep each message's receipt order, application time and tick. Preserve missing States and missing actor entries. At an observed State carrying the walker, require the regional poll to have closed before State preparation and check preparation, read and application order. Advance the simulated queue through the State tick, admitting only offers whose application time plus transfer delay falls at or before each poll close. Store the applied and admitted prefixes by tick. On a stale State, read the saved value for its tick. A later offer must never affect an already sampled tick.

Replace the recorded acknowledgement with the simulated applied prefix. Take the cumulative maximum and evaluate trigger eligibility again, including States whose original acknowledgement did not advance. Offer up to 24 consecutive steps from that base. Finish the regional simulation after the last receipt. Keep the final applied value separate from the maximum acknowledgement seen by the reader. Replaying all resulting offers as a batch must reproduce the incremental history.

For an optimistic comparison under lossless constant delay, send every extension of the endpoint from the same first trigger. Remove spacing and packet count limits for this bound. An advancing batch starts at an already applied prefix, so it cannot leave a hole or exceed 48 steps of queue capacity. Earlier extensions cannot delay service under these assumptions. Check the unrestricted applied prefix against each ordinary replay at every tick.

## Packet budget and retries

Hold the first offer fixed. Compare the shared trigger with an expanded trigger that also admits advancing States before offset 40 or overtaken by a display. Both allow repeated endpoints on display and enforce three ticks between sends and at most 40 sends. Separately require strict endpoint growth and cross the two limits independently. Spacing uses trigger tick differences, while sends follow receipt order. Without spacing even a State with an older tick can trigger a send if its acknowledgement advances.

The paced variants reserve packets by requiring six new steps, the normal service over three ticks. Accept a smaller final extension to 192. Retry on display after six ticks since the last send even without enough progress. Keep the 40-packet cap and test with and without three-tick spacing.

At 40 ms remove one delivery per simulation. Charge the lost packet and replay all later feedback, checking that the send prefix through the loss stays identical. A retry must include the original endpoint in its interval of steps. A packet extending the previous maximum is especially informative because earlier deliveries cannot cover its endpoint.

## Reserved terminal repeat

Apply the paced rule up to 38 ordinary offers. With two slots left, accept only an endpoint of 192. After the first such offer, take exactly one further eligible trigger if available, then stop sending. Continue sampling receipts through the end. The unspaced variant accepts the next candidate in receipt order even at the same tick. The spaced variant requires three ticks since the last send throughout. Neither variant adds a timer or emits twice on one trigger.

To measure the window after losing the first packet reaching 192, replay candidate generation against the resulting service history, including any feedback from retransmission. Locate the original trigger, then count subsequent displays and advancing States before offset 120 while the reader still lacks acknowledgement 192. Count candidates before applying packet or spacing limits, and separately count those three or more ticks past the original trigger.

## First retry and pause coverage

Cross two changes with the reserved terminal repeat and the two spacing rules. For the early retry, send once at the next eligible display while only one packet has been sent and the cumulative acknowledgement is zero. This uses only information available at that display. The absence of progress can reflect the round trip even on a lossless path.

For extra pause coverage, at trigger offsets 36 through 63 inclusive, accept four new steps or a display after three ticks. Outside this interval keep six steps and six ticks. The interval comes from prior failed traces and is a diagnostic for this workload. Both changes leave the last two slots reserved and respect the selected spacing, even when waiting suppresses a retry.

## Reachability and grouped losses

Two variants change only the combined sender's budget management. A packet can carry at most 24 steps. If packet 38 ends below 168, the current prefix cannot supply the acknowledgement required to send through 192. The reachable variant permits packet 39 at the first eligible trigger covering at least 168 in that case. Packet 40 can then finish, though its repeat slot is gone. If packet 38 already covers 168, preserve the original reservation.

The saving variant keeps both slots reserved. For one interval after first covering step 120, three full batches from the end, require 12 new steps instead of six. Keep the display fallback after six ticks. This can save a packet while also delaying coverage of a lost batch. Both variants retain their selected spacing rule.

At 40 ms transfer, start a loss interval at each nominal send in turn. Charge every packet, dropping the selected one and all subsequent sends strictly before the start time plus the duration. Earlier sends at the same timestamp are unaffected. Recompute the delivery queue and subsequent feedback. The first subsequent send has identical timing under single and grouped loss because their histories agree until that send. If it is outside the interval or absent, the single-loss result is exact and can be reused.

## Timing the first retry

Use the unspaced reachable rule and replace just its initial repeat. Measure the wait from the application timestamp of the first offer. The display rule waits for the first eligible display at or after expiry. For the timer, add a fixed scheduling delay, wait until the recorded first SDK send returns and defer any wake inside a reader application until that application completes. A read starting exactly at wake time goes first. Insert the wake before the next read. An end marker closes the stream.

Process acknowledgements in reader order including any State applied during the wait. Suppress the initial retry after any positive simulated acknowledgement or intervening offer. A timer uses the original trigger offset without advancing the display clock. Ignore a timer after the display window closes. The next ordinary extension may still send. Charge retries to the 40-packet budget and replay each first loss from the start. This is a fixed-clock sensitivity test. Later SDK contention, scheduling and message arrival times can change in a running reader.

## Paired start timers

Take 128 measurements on the reader runtime. In each pair both sleeps target absolute deadlines from a common origin, one at 5 ms and one at 20 ms. Validate the elapsed nanoseconds and take nearest ranks 64 and 122 separately for each deadline. Round upward to microseconds. The two percentile profiles model fixed wake times. Their components can come from different rounds.

Replay either the first wake alone or both wakes with each profile, allowing for the same reader occupancy as the first retry experiment. Coalesce coincident wakes after a busy interval. A wake can repeat the initial batch only while no acknowledgement has advanced and no ordinary follow-up has been sent. Retain the reachable budget rule and charge both timer packets. Compare the first loss and all send positions separately since an extra packet changes the number of loss starts and may displace a later extension or the terminal retry.

## Recovering packet 38

If packet 37 ends below 168 and packet 38 first reaches or passes 168, the final offer can cover 192 only after enough of packet 38 has been applied. A cumulative acknowledgement beyond the endpoint of packet 37 rules out the loss of that entire extension. Otherwise packet 39 can offer the uncertain steps again before packet 40 finishes the walk. Keep the existing reachability rule when packet 38 itself ends short of 168.

Compare three triggers. Early waits at least three trigger ticks from packet 38. Late subtracts two transfer ticks and the number of service ticks needed to reach 168 from the last eligible offset 119. Round the service ticks up at two steps per tick from packet 37's endpoint. This is a timing estimate, since polls and receipt timestamps need not advance uniformly.

The stall rule waits at least three ticks and requires a newer State carrying the same positive prefix as the previous cumulative acknowledgement, exactly at the endpoint of packet 37. Only States carrying the actor participate. Discard duplicate ticks, stale ticks and regressing prefixes. A stalled State is eligible solely for this recovery. It must not advance the display clock, extend ordinary eligibility or trigger a terminal repeat. The original, early and late schedules still ignore nonadvancing States.

## Earlier State offers with measured admissions

For each gateway arrival enumerate every original send with the same endpoint that started by that timestamp. Assign arrivals injectively, preserving their recorded poll and order. A send without an arrival stays unadmitted. Index the resulting map by application microsecond, offset and source. Reject duplicate keys. Require the ordinary cadence to reproduce every offer, received player prefix and logged service slot under every assignment.

The ordinary three-tick clock keeps its last ordinary offset a. Allow an extra State offer only if the endpoint advances by the chosen minimum and the remaining packet budget can still cover floor((119 − a) / 3) ordinary offers. An extra State leaves a unchanged. This allows a display followed by a newer acknowledgement at the same offset. There are no timers.

On each replay, an offer at an original receipt key inherits that key's admission or loss even if its payload changed. Charge a fixed application-to-arrival delay only at new keys. Use the first poll closing at or after arrival and allow reordered packets. Advance service before sampling each received State at its own tick. Run the resulting arrivals through the FIFO again and compare every tick and player sample. Keep the final observed acknowledgement separate from queued and applied steps.

The number of possible assignments can grow factorially with repeated endpoints. Preserve per-visit minima and maxima over assignments, then sum the bounds across visits. Fixed receipt times, loss positions and delays cannot predict congestion from a live sender. See the [receipt trials](../oracles/tag-live-age.md#earlier-state-offers).

# Invariants

A repeated endpoint cannot improve first coverage. Removing a redundant offer preserves minimum spacing on a valid path. Individual minima can come from different schedules. Every reported joint score has one explicit witness.

# Cost

For P offers, R receipt events and T polls the single-loss sweep costs O(P(R+T)) time and O(R+T+P) space per rule.

For N candidates and S stalls the graph takes O(N²) space. Scoring takes O(N²(S+1)) edge work plus path copies. The implementation retains index tuples for inspection on small traces.

# Failure modes

The offline paths hold feedback, service and delays fixed. Simulated feedback still holds State presence, tick, timing and order fixed. Moving a send can change all three. A favourable gateway time does not establish admission, recovery or a loss-free path. Poll ties, missing inputs and duplicate endpoints limit inference. A schedule with fewer repeats can tolerate less loss.

# Alternatives

Take the first eligible trigger in receipt order. Compare ordinary and expanded State eligibility with display fallback after three or four ticks. Reconstruct the ordinary schedule exactly before evaluating alternatives. Reject a replay if its offers cannot support an observed acknowledgement, service deadline or terminal prefix.

A reserved display slot can wait for an advancing State from its own tick. Keep the start and all following slots fixed. Replay observed gateway arrivals shifted by the corresponding wait. Test each service deadline against every matching packet endpoint and measure how much additional delay the timeout arrivals could tolerate. See the [wait sweep](../oracles/tag-live-age.md#waiting-inside-a-walk-slot).

A timer-free replay reads only the confirmed unread prefix at an eligible display send. Exclude the first slot, completed offers and displays already covered by a State of the same or a later tick. Cap the scan at the selected depth or skip it entirely if the snapshot exceeds that depth. Process messages in order until the next slot or the first relevant State at or beyond the display tick. Only an advancing acknowledgement from that tick changes the offer.

Charge elapsed time from the original send return through acknowledgement decoding or application of the last inspected message. This includes scheduling and intervening work. Shift matching gateway observations by this cost even when the offer stays unchanged. The replay holds later observations fixed and cannot predict feedback from a live sender. See [published walk messages](../oracles/tag-live-age.md#published-walk-messages).

A repeated display offer can reserve its original slot until the first advancing acknowledgement is decoded. Compare the endpoint with the preceding replayed offer. Keep the first slot, State sends, advancing offers and complete prefixes immediate. At expiry or the next slot, retransmit the original batch. A timeout wins a tie. The compressed variant caps the wait at one nominal tick from the last replayed send. Use [distinct receipt matching](distinct-receipts.md) for shifted gateway observations.

# Oracle

The [enumeration tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-tag-action-clock.py) compare paths, deadlines and packet caps against all subsequences of small traces. The [regional cutoff audit](../oracles/tag-live-age.md#walk-inputs-at-the-regional-cutoff) supplies the raw inputs and simulator slots.

## Terminal offer bound

Replay the original admission ticks with `walk_fifo` and check each applied and queued prefix against the end of the second substep. Several packets ending at 192 may have different starting steps. Require every plausible starting prefix to be contiguous with the admitted tail before replaying a representative copy.

After offset t the applied prefix h can reach at most h + 2 × (119 − t) by the final eligible offset. An offer covers at most 24 steps beyond the observed prefix. The first upper bound strictly below 168 therefore rules out a full 192-step offer from feedback through offset 119, even with no further service stalls. Equality still permits a terminal offer in principle. A later State cannot retroactively extend an earlier batch. See the [direct reader diagnostic](../oracles/tag-live-age.md#direct-reader-failures).

# Reuse

Require an ordered message log, a bounded cumulative resend window, service cutoffs and per-stall transfer bounds. Keep the delivery model explicit when adapting to another transport.

[^cutoff]: [Walk inputs at the regional cutoff](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#walk-inputs-at-the-regional-cutoff).

## Moving one admission

For an idle tick at offset `t` with head `h`, the minimum service needed now to keep 168 reachable is `max(0, 168 - h - 2*(119-t))`. More than two cannot be repaired at this tick. A zero deficit leaves room for the observed idle tick.

For each receipt assignment, first reproduce the observed decisions, applied prefixes and queue. At each idle poll after the pause tick, move one later admitted packet covering the next step to one microsecond before polling starts. Require send completion by that instant. Its remaining time budget is an optimistic bound. Preserve losses, all other matched arrivals, State sampling ticks and reader receipt times. Recompute the acknowledgement and the original cadence or extension rule with at most 40 sends.

A changed schedule may omit measured sends without requiring new timing assumptions. When it needs an unobserved send, exclude it from the measured outcomes. At the first positive recoverable deficit also run separate 30, 40 and 50 ms scenarios from decision to availability for each new send, admitting at the first poll starting strictly later. These simulations do not predict transport under changed traffic.

## Several earlier admissions

Keep the measured assignment for each surviving send opportunity. Subtract a common advance from gateway timestamps, bounded by send completion and the instant just before poll 41 opens. Advance an admission only if a strictly later poll opening than the new timestamp still precedes the original admission tick. Leave unmatched sends lost. A transfer floor further limits the advance by requiring the new timestamp to be at least that long after send completion. Already faster measured deliveries remain unchanged.

Resample every State and rerun the original extension or ordinary clock. For a newly selected send use a separate assumed delay from the receipt decision. Find the latest actor State tick at each candidate decision in receipt order, including a triggering State. Check the final acknowledgement against the simulated head at that tick. The remaining service needed there is the positive part of 168 minus that head. This sample can move in either direction when the schedule changes. Track acknowledgement of 192 separately from offering it.

## Bounded admission hints

An offline trial reconstructs both ends of the regional FIFO at the latest actor State tick seen by the reader. Retain the largest sampled tick across reordered receipts. For applied prefix `h`, admitted prefix `t` and limit `k` in 0–24, take `b = max(h, min(t, h+k, 168))`. Send steps `b+1` through `min(b+24, 192)`. This leaves a full final packet available until 168 steps have been applied. No batch can start past the first missing step or end more than 48 steps beyond the sampled head. Only the applied prefix advances the acknowledgement or qualifies an advancing State for dispatch. Recompute the extension predicate with the new packet endpoint.

Rebuild the admission list in gateway order per poll and compare a second chronological FIFO pass with the feedback history. Count the steps already present at the sampled tail that the sender repeats. This counts overlap known at decision time. Other packets can arrive between sampling and delivery. A shifted batch still consumes a packet slot.

The local fixed-region [predictor](exact-client-prediction.md) uses its own alternating rule. The regional mirror does not publish this hint. The replay assumes a contiguous queue in the same authority epoch, unchanged receipt clocks and no additional bytes or delay for the signal.

A missing advisory or one from a different sample falls back to the applied prefix. Reject a mismatched applied count and a tail outside the contiguous 48-step window or past the walk end. A shorter fallback retry cannot erase a previous longer send, so check feedback against the largest offered endpoint. The oracle assumes the actor has already been selected and does not infer a new authority epoch.

For limits eight and sixteen, `ordinal30`, `ordinal40` and `ordinal50` keep the existing ordinal mapping and assign only excess sends a delay of 30, 40 or 50 ms. Count each terminal send separately as matched, lost within the measured list or beyond the measured list. The [Rust replay](../oracles/tag-live-age.md#replaying-the-authority-queue) checks service and the applied prefix independently.
