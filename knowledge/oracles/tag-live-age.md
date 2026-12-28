---
type: Attested Computation
title: Dating a Paris history eviction
description: Compare elapsed view age on two SDK sessions with the geometry history at gateway ingress, regional ingress and lookup.
status: draft
tags: [oracle, paris, timing, replication]
runtime: shell
parameters:
  - { name: OSAGE_TAG_TIMING_DIR, type: string, required: true }
  - { name: OSAGE_ID_TEST_MANIFEST, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_live_age.rs
  receipt: [live, dispatch_sweep, offset_ms, ready_us, trigger_tick, trigger_us, received_us, view_tick, sequence, reason]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-tag-action-clock.py
generated: { by: "OpenAI/Codex", at: "2026-12-15T21:36:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use an empty output directory and the [free-running trial](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#independent-players-on-a-free-running-clock). Keep both authenticated sessions connected. Alternate solo and concurrent calls from a common SDK view. Confirm that paired calls overlap and that each successful result identifies the other actor. Join all 36 baseline requests to their session, principal, region trace, journal and SDK reply.

Use wall microseconds on the same host to order events. Bound the last capture at ingress with the last strictly earlier capture and the last capture at or before that microsecond. Restrict the interval to the observed trigger and decision ticks. Require a continuous capture sequence. Use frame nanoseconds to check [history eviction](../algorithms/paris-tag-history.md) at both bounds. If the bounds straddle eviction, retain `gateway_tie` or `region_tie`. A later lookup alone cannot resolve the order.

Compare the decision ticks within each pair and count captures after ingress. Group lookup waits by the number of strictly earlier lookups in that pair. An equal timestamp establishes no ordering. The [synthetic controls](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test-tag-action-clock.py) exercise ties, incomplete histories and mismatched receipts.

For pooled medians, pass all the independent `clocks.json` paths as arguments to this command. Include each run once.

```sh
python3 - "$OSAGE_TAG_TIMING_DIR/clocks.json" <<'PY'
from collections import Counter
import json
from pathlib import Path
from statistics import median
import sys

rows = [r for path in sys.argv[1:] for r in json.loads(Path(path).read_text())["actions"]]
print(Counter((r["trigger_tick"] - r["view_tick"], r["adjudication_tick"] - r["view_tick"],
               r["expiry_stage"]) for r in rows))
for senders in (1, 2):
    group = [r for r in rows if r["players_sending"] == senders]
    print(senders, "senders, SDK median us", median(r["sdk_roundtrip_us"] for r in group))
    for ahead in range(senders):
        waits = [r["region_to_lookup_us"] for r in group if r["prior_lookups"] == ahead]
        if waits:
            print(ahead, "prior lookups, median us", median(waits))
    if senders == 2:
        print("pairs on one tick", sum(r["same_decision_tick"] for r in group) // 2, "of", len(group) // 2)
PY
```

## Dispatch sweep

The [dispatch sweep](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#dispatch-around-the-regional-inbox-cutoff) uses the same clients and 120 requests per run. Both SDK sessions reach `trigger_tick` before the shared `ready_us` sample. Keep the requested `offset_ms` and measure each actual dispatch delay up to `trigger_us`. A positive `gateway_lead_us` means the gateway observed the request before the first capture after the trigger tick. Count `extra_ticks` from that first capture to the decision.

Read the [receiver's final empty poll](https://github.com/smichea/osage/blob/main/crates/osage-server/src/region.rs) from `osage_input_cutoff`. Exclude intent records and reject duplicate bounds. Compare the gateway timestamp with both bounds of the first poll after the trigger tick. Classify equality with either endpoint as overlap. Even an early gateway sample may precede a slow enqueue. Check the actual regional receipt against the poll for the decision tick. A delayed request can miss the first poll while still preceding the first capture.

Pass one or more sweep reports as arguments. The first count groups by gateway order, additional ticks and arrival before capture. The delay rows show the nominal wait in milliseconds, observed range in microseconds, additional ticks and accepted requests by SDK age.

```sh
python3 - "$OSAGE_TAG_TIMING_DIR/clocks.json" <<'PY'
from collections import Counter
import json
from pathlib import Path
from statistics import median
import sys

rows = [r for p in sys.argv[1:] for r in json.loads(Path(p).read_text())["actions"]]
print(Counter((r["gateway_vs_cutoff"], r["extra_ticks"], r["gateway_lead_us"] > 0) for r in rows))
print("poll to capture median bounds (us)", [median(r["cutoff_to_capture_us"][i] for r in rows) for i in (0, 1)])
print("split pairs", sum(not r["same_decision_tick"] for r in rows) // 2)
for ms in sorted({r["offset_ms"] for r in rows}):
    group = [r for r in rows if r["offset_ms"] == ms]
    delays = [r["dispatch_delay_us"] for r in group]
    print(ms, min(delays), max(delays), Counter(r["extra_ticks"] for r in group),
          Counter(r["trigger_tick"] - r["view_tick"] for r in group if r["status"] == "Ok"))
for status in ("Ok", "Rejected"):
    ages = [r["age_ns"] for r in rows if r["status"] == status and r["adjudication_tick"] - r["view_tick"] == 6]
    if ages:
        print(status, len(ages), min(ages), max(ages))
PY
```

## Linked comparison

The [paced trial](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#linked-and-single-regions-on-one-paced-clock) records 20 paired calls, first with increasing waits and then decreasing waits. The [linked reader](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-tag-linked-clock.py) hashes the three traces, two journals and SDK receipt. Join decisions independently in each authority before comparing by sequence. Actor and target IDs are local to each ledger. Require the same logical frame times through the last release in A, B and R, and check each poll against its release and capture.

In `linked.json`, `decision_delta` subtracts R's decision tick from A's. Keep both signed gateway skew and the strict `between_cutoffs` flag. For the latter, both gateway observations must follow the end of the earlier poll and precede the start of the later one. Equality cannot establish this order. A difference in decision tick alone cannot establish that the gate, geometry or scoring code disagreed.

```sh
python3 - "$OSAGE_TAG_TIMING_DIR/linked.json" <<'PY'
from collections import Counter
import json
from pathlib import Path
from statistics import median
import sys

pairs = [r for p in sys.argv[1:] for r in json.loads(Path(p).read_text())["pairs"]]
print(Counter((r["offset_ms"], r["A"]["status"], r["R"]["status"]) for r in pairs))
print(Counter((r["decision_delta"], r["between_cutoffs"]) for r in pairs))
print("median absolute gateway skew (us)", median(abs(r["gateway_skew_us"]) for r in pairs))
PY
```

## Crossed dispatch

The [crossed comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#crossing-receiver-and-dispatch-order) adds B as a receiver and reverses the order of the two SDK sends. Match the authority and reference by request ID. Count sequences independently for each principal. Check that the first SDK send completed before the second began. The receiving gateway may observe either order.

Subtract R from the linked region for signed SDK, gateway and poll skew. For poll brackets [a,b] and [c,d], retain [a−d,b−c]. Require both complete channel send intervals to fit strictly between the two polls to report `gateways_between_polls` in `enqueue_order`. Check the reverse relation separately. Equality at any boundary is ambiguous. The earlier `poll_order` comparison uses only the gateway samples. Do not infer the missing send-return times in old traces.

Pass one or more reports from the revised trace to this command.

```sh
python3 - "$OSAGE_TAG_TIMING_DIR/linked.json" <<'PY'
from collections import Counter
import json
from pathlib import Path
from statistics import median
import sys

pairs = [r for p in sys.argv[1:] for r in json.loads(Path(p).read_text())["pairs"]]
for receiver in "AB":
    for first in (False, True):
        group = [r for r in pairs if r["receiver"] == receiver and r["reference_first"] == first]
        print(receiver, first, len(group), Counter(r["decision_delta"] for r in group))
print(Counter(r["enqueue_order"] for r in pairs if r["decision_delta"]))
rows = [r[k] for r in pairs for k in (r["receiver"], "R")]
print(Counter((r["extra_ticks"], r["enqueue_vs_cutoff"]) for r in rows))
print("send duration", median(r["gateway_sent_unix_us"]-r["gateway_unix_us"] for r in rows))
for key in ("dispatch_skew_us", "gateway_skew_us"):
    print(key, median(abs(r[key]) for r in pairs))
print("absolute poll skew", [median(f(*r["cutoff_skew_us"]) for r in pairs)
                             for f in (lambda a,b:max(0,a,-b), lambda a,b:max(abs(a),abs(b)))])
PY
```

## Linked S5 polls

For [linked S5 visits](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#linked-inbox-polls-under-s5), use the [six-reader driver](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-s5.py) with `OSAGE_MIRROR_ACTION_CLOCKS=1`. Run each network seed in a fresh directory. Re-read all four cells with the [mirror audit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/audit-mirror-s5.py) and Python assertions enabled. Check the queue configuration, SDK results, score journal and frame clocks before pooling.

Read `action_timing[].linked` in each cell's `audit.json`. Bound the enqueue by gateway entry and the earlier of send return and regional receipt. Match poll brackets in both regions by tick, requiring equal logical times from view through decision and a capture after each poll. Compare the send to the previous and deciding polls. Count a strict crossing only when one poll ends before the send starts and the other starts after the send ends. Keep overlaps and ties separate. The signed skew subtracts A from B. Each action contributes two poll pairs to `cutoffs.json`.

A alone receives these requests. A crossing measures relative phase at a real enqueue. It provides no decision or expiry for B. Measure remaining history time on the logical clock independently of the wall-clock ordering.

## Delayed SDK dispatch

Use `--dispatch-delay` with the [six-reader driver](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-s5.py). The [Rust reader](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/mirror_s5_readers.rs) freezes the request for the selected view and races incoming messages with its deadline. If the timer fires first it sends the request and resumes the same receive future. Only the acting reader holds an action. Its other messages and the five peer streams can advance during the wait.

Match the four trigger rows to their dispatch records by request. Require delays of 0, 50, 80 and 110 ms in AB order and the reverse in BA. Check the real SDK call start against the chosen view's application timestamp. Separate timer lateness, send duration and call start to gateway. A send can finish after the gateway records the request. Count intervening SDK reads. Recheck all actor, target, tick, journal, poll, score and acknowledgement joins on the delayed run.

In `dispatch.json` group by requested delay and keep each cell and request. Use the actual frame clock for history age. Bound the last completed capture at trigger, dispatch, gateway and region. For an expiry require a traced eviction over the window. Report the first observation after its capture, preserving ties. A capture timestamp brackets history work and cannot pinpoint the mutation inside the update.

For the [delayed visits](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#holding-the-selected-view-while-the-sdk-keeps-reading), use `eviction_vs_event` for strict ordering. Bound removal between the empty poll end and capture trace of the eviction tick. Keep an overlapping observation unresolved even if the capture completes later. Check `display-window.json` when no action could start. It requires one ordered marker per tick on every connection and records incomplete markers separately from absent messages. A failed series stays outside the complete campaign report.

## Linked display recovery

For the [B suspension](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#recovering-the-linked-display-after-a-b-pause), pass `--pause-b-ms 160` to the six-reader driver. Keep SDK dispatch immediate. The [transaction guard](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/tag-stop-between-transactions.py) operates on the score journal sidecar here. Require a stopped interval with no B capture, an advancing operator clock and at least one A capture. Check the ordered scene markers on all six connections. Require each region's readers to agree on incomplete ticks and an accepted action before the interruption and after restoration.

The Python report dates the first subsequent standalone pose update. To date re-entry, enable `OSAGE_CAPTURE_MIRROR_WORLDS=1` before the visit and run the [World replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-worlds.mjs) with `--pause`. Keep strict scoring as the control. Use `--record-expiries` separately to inspect a journalled failure. Match the mirror's EntityEnter snapshot tick to its stamped display and generic transform. Compare every assembled sporting tick to the complete marker set. Incomplete markers must invalidate the current image. Bound receipt of the first restored image packet by subtracting both resume stamps.

## Fourth action eligibility

For a paused campaign with raw World captures, run the cell audit first. It writes the display window and clock observations before checking the four results. Preserve the exit status. Use the independent diagnostic even when that check fails.

```sh
node worlds/ville-paris/check-mirror-worlds.mjs "$campaign" "$campaign/eligibility.json" --pause --eligibility
```

Append a cell name for an isolated visit. The [replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-worlds.mjs) applies A's packets in receive order. On each display change check ownership, both sporting players, both matching stamped positions and the complete world marker. Include positions installed through entity entry. Compare the predicted trigger on the exact message to the Rust log and match the received result IDs, statuses and reasons. The first possible fourth tick follows the third trigger by 22 ticks. A negative margin places that tick beyond the measured window. The captured tail shows whether a suitable pair then appeared. This diagnostic cannot certify scores or a successful visit.

With journal timestamps, compare B's publication of T−1 with A's assembly of T at the latest possible third trigger. Bound publication between file sync and rename completion. A positive lower bound means the previous frame was still unavailable after assembly. A negative upper bound means publication finished before assembly started. Keep overlaps and ties uncertain. [Measured windows](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#fourth-action-eligibility)

## Operator clock lead

For [longer pauses](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#clock-lead-and-recovery-under-sustained-lag), use the [shared tick](../algorithms/shared-region-tick.md) and read `releases.json` after the coordinator joins. Each row gives the inclusive tick and the two wall times bracketing the file rename. Require increasing releases and match the last to the clock file. A single rename can release multiple ticks. Count released steps, including steps still waiting to run.

At a capture, use the last replacement finished strictly earlier and the last started no later as release bounds. A capture proves release of its own tick. At resume, subtract the latest possible and earliest certain captured ticks from the opposite release bounds. Keep the first possible and first certain zero lead separate. A missing drain remains unresolved at the end of the observation. Inspect `clock-lead.json` for both regions. If full update traces exist, require consecutive ticks. Sum only updates strictly between the first capture after resume and the confirmed drain capture.

For older visits, `display-window.json` records a lower bound at each B capture after the first measured tick. Find the latest A empty poll that ended strictly earlier and subtract B's tick, flooring at zero. Split each capture interval at the next empty poll and its end. Split the first part again at state preparation, requiring an identical timestamp for all three sessions. Gateway offers are asynchronous and can follow the next poll.

## Regional loop intervals

For [update timing](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#time-inside-and-between-regional-updates), read `service.loop` in each region of `clock-lead.json`. Enable `osage_server::shared_tick=debug` before the loop starts. The [mirror driver](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-s5.py) enables it during a B pause. Keep older traces with update durations only separate. Require a consecutive series, nondecreasing releases bounded by the capture clock and the same microsecond duration after truncating nanoseconds.

Each cycle covers the gap since the last update returned and the update itself. A clock read finding no work causes one poll sleep and another read. When the preceding release covered this tick, require exactly one read and no sleep. Remove read and sleep time from the gap to get the residual. Keep the first and last bounding captures outside each group so a suspension inside an update or gap cannot enter the catch-up total. A zero lead at resume means there is no drain group. When the window ends before recovery, report the observed drain prefix and leave the after group absent.

Pool nanoseconds before dividing by the cycle count. For the fraction inside updates, divide total update time by the sum of total update and gap time. Elapsed time includes any scheduling delay inside the measured interval.

## Inside a regional update

Use the [one-second stop](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#inside-a-catch-up-update). In `clock-lead.json`, each region's `phases` contains one row per measured tick. Require the receive start and final empty poll, regional record, history capture, display assembly, state preparation and update endpoints in order. Match the display flag to the scene markers and state timestamp to each session's offer. Gateway enqueue itself runs asynchronously.

Sum the fourteen wall-clock intervals in each row and subtract the inner monotonic duration in nanoseconds. Retain the difference in `envelope_delta_ns`; allow a one-microsecond rounding difference at the lower end. A reversed stage, missing stage, mixed tracing mode or inconsistent witness fails the audit. Pool `stages_us` within each complete cycle group and divide by its count. The elapsed intervals include any scheduling delays and tracing work they contain. Legacy traces without wall stamps still support the earlier loop checks.

When a regional record trace is present, require it on both regions for every measured tick and throughout the campaign. Check its ordered timestamps against the enclosing history interval. The ten entries of `record_us` partition `stages_us.record`. Adding both totals would count the same time twice. The final interval includes trace emission and return. The [regional record measurements](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#inside-a-regional-record) use the same complete cycles as the update audit.

## Regional decision checks

Read `regional-checks.json` even for a failed S5 cell. It contains decisions joined to the journal before the audit checks the four SDK responses. A successful visit still needs the full audit and world replay. For each new regional decision, `regional_checks.history_us` runs from lookup through historical resolution. Only a resolved avatar with a known principal starts `presence_us`, which checks the current identity. A null interval means this check never ran. The remaining `commit_us` includes the work through the durable result stamp. The pre-commit error may be superseded by a cooldown in the score store. Inspect `failed_at` alongside the durable reason. Legacy recordings have no stage attribution. See [the controlled pause](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#historical-view-and-current-presence).

## One tick behind

Run the [controlled SDK test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_regional_faults.rs) on Linux with a fresh directory. Leave `OSAGE_ID_TEST_MANIFEST` unset for the flat fixture or point it at the cooked bridge manifest.

```sh
d=$(mktemp -d)
OSAGE_TAG_TIMING_DIR="$d" cargo test --offline -p osage-paris-server --test visit_region_ids retained_view_with_unconfirmed_presence_replays_the_durable_rejection
python3 worlds/ville-paris/check-tag-action-clock.py "$d/A.log" "$d/score.json" --presence-peer-log "$d/B.log" --presence-rejected "$d/rejected.json" --output "$d/replay.json"
```

The test compares the SDK replies with a successful single-region control, checks the rejected journal in `rejected.json` and verifies the final public scores. The trace check joins both new decisions to `score.json`. B's captures bracket the initial rejection and the first retry. Two more retries follow recovery, one before and one after a successful new decision. Require gateway, region and reply events alone for each retry. A second lookup, a changed reason or a misplaced response fails the audit.

For request 415 the Linux fixture holds a shared guard on the score
transaction file from before admission through the final public tick.
The stored rejection must return while the guard is held. Do not
advance another tick to obtain revision one. The score comparison
joins both journals on course, region generations and epoch. Require
the rejected operation to remain identical, including its arguments.
Only the fresh action advances the cooldown and credits the recipient.
The receipt records the input digests and the final counts under
`presence_scores`. Run `python3 worlds/ville-paris/test-tag-action-clock.py`
for changed membership, duplicate outcomes, changed rejected arguments,
wrong scores and cooldown mutations.

## Paired S5 server builds

Use the [profile comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/compare-mirror-profiles.py) on fresh four-cell campaigns. Build both binaries from the same sources and preserve their hashes. Run each with the same reader executable, manifest, one-second B pause and `OSAGE_CAPTURE_MIRROR_WORLDS=1`. Switch run order for the next network seed. Keep compilers and other trials out of the measured interval.

```sh
python3 worlds/ville-paris/compare-mirror-profiles.py \
  --pair "$trials/baseline-42" "$trials/release-42" \
  --pair "$trials/baseline-73" "$trials/release-73" > "$trials/comparison.json"
```

The comparison checks the four transport and reader-order combinations and the recorded hashes. Keep each server on the same side of both pairs. Replay raw inputs in a temporary directory to avoid trusting stale summaries. For each cell check the fourth-action margin and previous publication interval before inspecting strict scores. A short series or unexpected rejection stays in the timing population and causes a nonzero exit after the JSON report. Require the six-socket World replay and four scored actions for a strict pass. An invalid trace or mismatched workload stops the comparison.

Pool only complete catch-up cycles when computing update, gap, record and synchronization means. Synchronization is part of recording, which is part of an update. The drain statistic uses one observation per visit from B's confirmed drain time. Equal seeds identify the requested network settings. Scheduling and packet order can still differ.

Check each player's last offered input against the final acknowledged step. Verify the actor and continuous coverage of the offered ranges, including retransmissions. Report unsent steps up to 192 separately from the offered steps still pending. Keep rejected sporting decisions and their stage attribution even if the walk fails first. Both failure types remain visible in the [paired results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#paired-s5-server-builds).

## Walk offers and acknowledgements

The [paused cell audit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/audit-mirror-s5.py) writes `walk-window.json` before strict scoring. Use the B player's own State values in receive order. Retain the highest applied step across reordered packets and check each batch against that prefix. Match State preparation to the gateway trace. Check the two-step limit separately in tick order. The `--pause --eligibility` replay also decodes the B player's raw World capture, verifies ownership and checks the offer triggered every three display ticks against the Rust log.

Use `last_available` for the newest own State offset actually received before the final batch. Among those States find the first offset from which two steps per remaining tick cannot reach 168. Report `first_short` only when that bound fails. Compare the preparation time to the display application that triggered the first batch extending beyond the stalled step. A positive `refill_after_prepare_us` proves that the next step had yet to be sent. A nonpositive value cannot prove arrival. The bound depends on observed receipt order. See [the final batch](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#the-last-walk-batch-after-a-pause).

## One extra walk batch on B

Use the [six-reader driver](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-s5.py) with `--pause-b-ms 1000` and `OSAGE_CAPTURE_MIRROR_WORLDS=1`. Run the ordinary reader and then add `--refill-b 12` or `--refill-b 18` to the same executable. Reverse the order on a second seed. For each threshold compare the ordinary directory on the left with its corresponding trial on the right. The server and reader digests must match across all cells.

```sh
python3 worlds/ville-paris/compare-mirror-profiles.py --refill-b 12 \
  --pair "$trials/control-42" "$trials/mid-42" --pair "$trials/control-73" "$trials/mid-73"
python3 worlds/ville-paris/compare-mirror-profiles.py --refill-b 18 \
  --pair "$trials/control-42" "$trials/refill-42" --pair "$trials/control-73" "$trials/refill-73"
```

The [reader](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/mirror_s5_readers.rs) uses the known trial pause offset 40. Only the B player may offer one extra full 24-step batch. Use the first State in offsets 40–119 that increases the highest applied step, leaves at most the selected number of unacknowledged steps and permits a full batch ending by step 192. Keep the display-driven schedule independent. If the threshold is never reached the extra count stays zero. Require independent confirmation from the raw B State and display replay. The recorded trial flag alone does not establish that a refill occurred.

Count repeated input steps by subtracting unique sequence numbers offered from total batch entries. Count the overlap of the extra batch separately. A repeated entry does not imply a second movement. Keep the 192-step acknowledgement, fourth trigger margin and all score checks. Preserve every failed comparison and report incomplete recoveries separately when full cycle timing is unavailable. See the [paired results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#one-extra-walk-batch).

## Shared offer clock

Run both comparisons above and inspect `pairs[].left.walks.B.cadence` and the corresponding right side. Count the shared controls once. The [audit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/audit-mirror-s5.py) replays the SDK rows in receipt order. Display offers and advancing own States newer than the latest display (from offset 40) share one three-tick minimum interval. Skip missed slots. Only offsets 0–119 can send. Ignore the original extra batch when scheduling. If `unsupported` is present and non-null, a recorded acknowledgement exceeds the simulated prefix and repeat counts are unavailable.

For each consecutive run of equal unfinished acknowledgements in server tick order, keep the maximum State tick minus the latest display tick seen at each receipt. Gaps split runs. Filter `stalls` by `end - start >= 3` for the [paired results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#sharing-the-walk-offer-clock). Positive `earlier_us` measures how much earlier the reader could trigger the first offer beyond that step. Missing offers leave it null. Recorded acknowledgements remain fixed throughout. Never credit simulated offers as completed walks.

## Live shared clock

Use `--cadence-b` with `--pause-b-ms 1000` on the [six-reader driver](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-s5.py). Keep capture and action clocks enabled. Run the ordinary mode first on seed 42 and last on seed 73. Both groups must use the same reader and server binaries. Refill and shared cadence are mutually exclusive.

```sh
python3 worlds/ville-paris/compare-mirror-profiles.py --cadence-b \
  --pair "$trials/control-42" "$trials/cadence-42" --pair "$trials/control-73" "$trials/cadence-73"
```

The Python audit checks the B reader's logged offers against the shared schedule. The [SDK replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-worlds.mjs) independently decodes both streams, including stale acknowledgements and displays, and checks each batch. Count packets triggered by State separately. Both modes allow at most 40 packets in 120 ticks. A final batch can contain fewer than 24 steps.

A missing sustained recovery fails the visit even when the walk finishes. Keep its input and action evidence. A missing third trigger leaves the fourth margin null. If no capture confirms that B caught up, leave the drain time null and exclude the partial interval from pooled cycle costs. Check the number of unconfirmed drains before comparing timings. Neither of these exclusions removes a visit from the strict denominator. See the [live results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#live-shared-walk-clock).

## Third view time budget

Run the [paired comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/compare-mirror-profiles.py) above. Each side of each pair includes `third_view` even if the SDK missed the third trigger. The last possible third trigger is 22 ticks before the end. Use A's assembly interval for that tick and the publication interval for B's preceding tick. Check that the SDK replay identifies the same tick and publication bounds.

The shortest available interval starts at the confirmed resume stamp and ends at assembly start. The longest starts at the resume request and ends at assembly completion. For each, intersect every B record, file sync and directory sync span with the interval. Report elapsed microseconds in `min_us` and `max_us`. Synchronization is a subset of record time. Count the rest as `other_record` and time between records as `outside_record`. This includes any waiting for the clock.

Repeat the intersection through B publication in `to_publication`. Its endpoints are file sync completion and rename return. The target directory sync happens later. For `excess_over_sync`, subtract the largest measured synchronization total from the smallest signed publication lag, and conversely for the upper bound. A positive lower bound means the lateness exceeds all measured synchronization time through publication. A negative bound cannot demonstrate that changing storage would restore the view. Neither calculation changes the durability protocol. See the [measured intervals](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#time-available-for-the-third-view).

## Suspension and work outside synchronization

Run the same paired comparison. Each side now includes `suspension`. Use the operator release intervals at the stop guard request and at confirmed suspension to bound the last release before the stop. Use the resume request and confirmation for the other end. The receipt reads the clock after taking its wall timestamp. A clock value read then can include a later release. Preserve ties and multi-tick releases. Reject a B capture strictly inside the confirmed stop.

Subtract B's last capture around suspension from the release at the stop to obtain `pre_stop_lead`. Subtract the stop release from the resume release to obtain `released_during_stop`. Report these as separate bounds. Compare against `resume_lead` in the clock trace, allowing for captures during the resume call.

For `third_view.outside_sync`, intersect each update with both intervals through publication. Split time before recording, recording outside both sync calls, display assembly, other time after recording and the gaps between updates. The interrupted update can contribute a partial tail. The five durations must sum to elapsed time less synchronization. Gaps can include waiting for the clock. See the [16-visit comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#backlog-before-suspension).

## Reader startup

Use the paired profile comparison above. Each side includes `startup`. Match the six gateway join events to the SDK labels and region-local session IDs. The [gateway](https://github.com/smichea/osage/blob/main/crates/osage-server/src/gateway.rs) logs the event after sending Join to the region. The timestamp does not establish when the simulator processed that message.

Read B's contiguous updates from tick 101 through the first measured capture. Compare each capture to the bracketed operator release log. Count runs of three or more consecutive positive lower bounds in `sustained`. The peak is the maximum confirmed lead in each run. Count gateway joins strictly before the first capture of each run.

For startup costs, stop before the first measured update. Group whole updates using the first A join, first B join and last B join. Retain updates touching or crossing those boundaries separately. Divide summed monotonic update nanoseconds and wall-clock file and directory synchronization microseconds by each group's update count after converting units. Empty groups have no average. See the [startup comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#b-startup-through-the-first-measured-capture).

## WebTransport discovery per gateway

Use the [six-reader driver](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-s5.py) with `--pause-b-ms 1000 --cell wt-ba --cell wt-ab` and both capture variables enabled. Run the same reader and server on both sides. Add `--gateway-discovery` on the right. Reverse the order for seed 73. Keep one fresh output directory per group.

```sh
python3 worlds/ville-paris/compare-mirror-profiles.py --gateway-discovery \
  --pair "$trials/control-42" "$trials/gateway-42" --pair "$trials/control-73" "$trials/gateway-73"
```

The [reader](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/mirror_s5_readers.rs) records timing and labels in `connections.json` after the visit. Each row brackets discovery and the SDK connection through Welcome. Require exactly one lookup per connection in controls and one at each gateway's first connection in trials. The endpoint stays local to the gateway loop. Each reader still opens a fresh session. Check the order, port and six join timestamps against both gateway logs and the three distinct region-local sessions per side.

Use `startup.connections.elapsed_us` for the whole interval from the first lookup through the sixth Welcome. It includes time between calls. Compare `lookup_us` and `connect_us` separately. The gateway join span omits the first setup and final response. Check `first_lead`, walks and strict scores on every visit before interpreting the timing. See the [paired discovery trial](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#one-webtransport-discovery-per-local-gateway).

## Immediate action send

Run the WebTransport discovery comparison with `--require-immediate` on new captures. This requires an interval on every A-player trigger in both groups. Older captures without send timestamps remain usable without this option. The [reader](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/mirror_s5_readers.rs) samples `action_send_us` around the immediate action send on the display row. The delayed dispatch trial uses a separate event.

Inspect `pairs[].left.immediate` and the matching right side. Keep the application-to-call interval, time awaiting the SDK call and signed return-to-gateway interval. Gateway receipt can precede resumption of the sender task. In that case the last interval is negative and only the call-entry-to-gateway interval has a nonnegative ordering guarantee. These wall stamps share the local host clock. The SDK's WebTransport send writes the framed action to the reliable stream. The gateway stamp follows the server's stream reader and session queue.

Find the last A frame within the 200 ms logical history window and check the next frame is outside. If the view was evicted earlier, stop before eviction. Compare gateway time with both endpoints of that tick's final empty poll. A tie counts as overlap. Earlier ingress cannot prove admission. Retain the actual decision tick and rejection reason even when the walk or recovery audit fails. See the [immediate send measurements](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#immediate-action-sends).

## WebTransport frame and queue timing

Set `OSAGE_MIRROR_ACTION_STREAM=1` for the one-second WebTransport pause trial with action clocks and SDK capture. Run the same discovery comparison with `--require-stream`. This requires immediate send times and a matching frame on each WebTransport action. Older logs remain usable without this option.

The [reader task](https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs) samples `read_us` when the read containing the end of the frame returns. Several frames may share one read. It takes `framed_us` when the frame is extracted, `decoded_us` before sending the decoded message into the session channel and `queued_us` when that call returns. These samples cover reliable action frames. Volatile walk datagrams use a different path.

The [gateway](https://github.com/smichea/osage/blob/main/crates/osage-server/src/gateway.rs) records its reader task ID alongside the session, actor and request. Join the two events by process, reader task, actor and request within one visit. Require one task for the A player and match the region-local session and actor to the SDK. Reject duplicate, missing, unmatched or reversed samples. A Tokio task ID alone has no cross-process meaning.

Inspect `immediate[].stream`. The time from SDK send return to the last read includes transport delivery and scheduling before the read returns. It may be negative if the SDK task resumes late. A successful channel send becomes visible between call entry and the earlier of return and gateway ingress. Subtract those endpoints from ingress in reverse order for `queue_to_gateway_us`. This includes scheduling and gateway work up to its stamp. Compare the read with both endpoints of the final eligible poll before attributing a late arrival to the channel. See the [paired stream results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#from-the-last-stream-read-to-gateway-ingress).

## Triggering display writes

Add `OSAGE_MIRROR_DISPLAY_WRITES=1` to the frame trial above with `OSAGE_MIRROR_ACTION_STREAM=1`. Use `--require-display` on the discovery comparison. This requests both directions for every WebTransport action. The driver selects the reliable public component `paris.tag_display/1` for the WebTransport writer. Use a new capture because the earlier action-only trace has no display write stamps.

The [SDK replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-worlds.mjs) hashes the opaque component value in the packet that made the view eligible. Match its session, entity and SHA-256 digest to exactly one accepted game-stream change. Match the outbox pop by session, display tick and entity. Require the frame span to cover the SDK's reported payload length plus its protobuf length prefix. The SDK capture re-encodes the outer message, so use the component value for identity.

Read `immediate[].display` in the [comparison](https://github.com/smichea/osage/blob/main/worlds/ville-paris/compare-mirror-profiles.py). Split pop to SDK read into pop to writer dequeue, preparation before the write, time awaiting the write and the signed interval from its return to SDK read. A writer can resume after the receiver. The SDK read stamp follows message delivery to the consumer and can include local waiting. Compare its offset from the last eligible poll with `immediate[].stream.read_minus_poll_us` on the return path. Use the actual decision and strict replay for scoring. See the [display and action measurements](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#triggering-display-writes-and-the-return-path).

## SDK stream receipt

Enable `OSAGE_MIRROR_SDK_RECEIVE=1` alongside the display write, action stream, action clock and world capture switches above. Use `--gateway-discovery --require-sdk-receive` on the paired comparison. The [six-reader example](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/mirror_s5_readers.rs) selects the timed connection only for A's WebTransport player. The driver records the switch in each cell. The [SDK](https://github.com/smichea/osage/blob/main/crates/osage-sdk/src/session.rs) accepts a local clock function on `connect_webtransport_timed`. The caller must supply a fast, nonblocking clock usable by both tasks. Ordinary connections do not sample it.

Each triggering display carries five microsecond stamps in `sdk_stream_us`. They follow the reliable message through the channel. The first is the return of the stream read containing the frame's final byte. Several frames may share it. The next three mark extraction, protobuf decoding and capacity reservation immediately before publication. The last marks receipt by the consumer before suffix reconstruction. Read `SessionReceiver::last_stream_timing` after a successful read. Datagrams clear the samples. They still use the nonblocking delivery path.

Match each row to the raw SDK capture and the game stream write as above. In `immediate[].sdk`, keep the signed interval from write return to the last chunk. A negative value can occur when the writer resumes late. The interval includes sender and receiver scheduling. Extraction can include work on earlier frames in the same chunk. Delivery from reservation to receipt includes publishing the message and waiting for the consumer. The final interval to the reader stamp includes suffix reconstruction. Compare both the chunk and reader stamps with the last eligible poll. The stamps use the same host clock in this trial. See the [paired SDK measurements](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#rust-sdk-receipt-of-triggering-displays).

## B walk receipt

Add `OSAGE_MIRROR_WALK_RECEIVE=1` to the SDK receipt setup above. This also selects the timed connection for B's WebTransport player. Run the paired comparison with `--gateway-discovery --require-walk-receive`. It requires timing on both players. The JavaScript replay decodes B's triggering displays and State acknowledgements from the captured World messages. The comparator joins each display-driven offer to B's regional capture, queue pop and game stream write using the tick, session, entity and component digest.

Read `walks.B.delivery` alongside `walks.B.cadence.stalls`. Offsets start at the first tick of the visit. The acknowledged prefix and newest State offset use only packets already processed when the batch was formed. A matching State may arrive later. Positive `same_tick.ahead_us` and `ahead_of_chunk_us` mean the reader saw that State before the display receipt and before its final stream chunk respectively. A null match contributes to the missing count. Keep the pause in mind when interpreting elapsed times. See [B walk displays and concurrent State](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#b-walk-displays-and-concurrent-state).

## SDK action writes

For immediate WebTransport actions, enable `OSAGE_MIRROR_SDK_SEND=1` with the action clocks and action stream. Add `--require-sdk-send` to the paired comparison. Combine it with `--require-walk-receive` and the receipt switches above to measure both directions. The reader calls `SessionSender::send_timed` with a fast nonblocking clock. This follows the ordinary transport selection. Only a WebTransport stream write returns samples. The ordinary `send` call takes no samples.

The reader records `sdk_write_us` at SDK entry, after building the length-delimited frame and on return from `write_all`. The caller waits for this write directly. Match the samples inside the reader's send interval to the server's final chunk by session, reader task, actor and request. The chunk cannot precede framing. In `immediate[].sdk_write`, sum `entry_us`, `frame_us`, `write_us` and `exit_us` to recover the full call. Keep `write_to_read_us` signed because the peer may receive bytes before the local task resumes. Local write completion gives no delivery guarantee. Compare `write_minus_poll_us` with the server stream and gateway bounds on the same host clock.

## Shared clock with gateway discovery

For a WebTransport-only cadence comparison, pass `--gateway-discovery` on both driver runs and add `--cadence-b` only to the trial. Use both flags on the comparator. This requires `["gateway"]` on the left and `["gateway", "cadence"]` on the right, with two lookups and six handshakes in each visit. With discovery alone the comparator still compares six lookups on the left to two on the right. Keep the same server, manifest, reader, seed, pause, measurement switches and cell order within each pair.

Run the paired comparison with `--require-walk-receive --require-sdk-send`. Check the State-triggered batch count separately. A State consumes an existing slot when its tick is ahead of the latest display, at least three ticks after the last offer, at offset 40 or later and carrying a higher acknowledgement below 192. Only display-triggered batches have a reliable write and receive interval. The raw World replay must reproduce both paths and their combined packet budget.

## State lead at display selection

Run the paired comparator on paused WebTransport captures with action stream timing. In `eligibility.view_plans`, the null limit reproduces unbounded selection. Limits 0 through 5 bound the difference between the highest State tick already received and the proposed display tick. The JavaScript World replay checks the raw State tick and saves the first eligible message for every candidate tick, including views skipped in the actual run. A subsequent message at the same tick cannot lower the highest State tick. A missing State leaves the candidate eligible.

The Python replay processes those candidates in receipt order. The first possible tick is offset 12. Each accepted view starts a new 22-tick spacing interval. Stop after four slots or offset 119. A later view still requires a complete scene and both player poses for the same tick. The last poll uses the measured history window and the earlier of age and capacity eviction. Each `remaining_us` interval subtracts reader application time from the two boundaries of that poll. A negative upper bound means the view was already too late. Positive time does not establish delivery or current presence. The plan matching the live limit must reproduce the measured views, application times and final polls.

For a live comparison, leave `OSAGE_MIRROR_VIEW_LEAD` unset for the control. Set it to the chosen integer from 0 to 5 for the trial. Use identical reader options in each pair. With both gateway discovery and B's shared clock enabled, compare with

```sh
python3 worlds/ville-paris/compare-mirror-profiles.py --gateway-discovery --cadence-b \
  --view-lead 2 --require-walk-receive --require-sdk-send \
  --pair "$trials/control-101" "$trials/bounded-101" \
  --pair "$trials/control-137" "$trials/bounded-137"
```

Check whether any actual slot changed before interpreting differences in scores. The decision uses the received State tick alone in addition to the ordinary view predicate. Server timestamps are only used during analysis.

Add `--replay-reader target/debug/examples/mirror_s5_readers` to cross-check the seven plans with a current Rust build. The executable's `--replay-views CELL_DIRECTORY` mode opens no connection. It takes the window origin from the reader header, verifies the session against the captured Welcome and applies the raw World messages in receipt order. The same Rust selection code runs in the live reader. The comparator checks every selected offset and its original capture timestamp against the JavaScript World and Python schedule. Keep the executable used for this check distinct from the original reader hash when replaying older captures. See the [live selection trial](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#live-two-tick-limit).

## Controlled stream delay at the first view

Set `OSAGE_MIRROR_HOLD_VIEW=1` for **both** sides of the preceding paired trial. Keep the WebTransport SDK receive, stream write, action clock, walk and world capture switches enabled. Use `--gateway-discovery --cadence-b` with the one-second pause. Leave the control's lead unset. Set `OSAGE_MIRROR_VIEW_LEAD=2` on the trial and pass `--view-lead 2 --require-held-view --replay-reader "$trials/readers"` in addition to the timing requirements on the comparator. Use 3 in both places for the three-tick trial.

This perturbation runs in A's example player between SDK receipt and World application. Starting at the first display at offset 12, retain that message and subsequent reliable traffic in order. Deliver datagrams until the highest State tick reaches at least offset 17. Drain the reliable FIFO before reading again. The reader fails if the queue would exceed 512 messages. It never changes a packet, a server clock or the SDK transport. This tests overtaking at the reader and cannot identify the cause of an actual network delay.

For each nonterminal A player row, `sdk_input` records the SDK delivery ordinal, local timestamp immediately after the call, and whether the timed stream supplied it. The World capture records the later handoff order. JavaScript reconstructs the FIFO from those ordinals, verifies the stream and State order and checks the resulting World sequence. In `immediate[].sdk`, `chunk_to_read_us` ends at SDK return and `reader_wait_us` accounts for time to World handoff. The display's `read_us` is the handoff timestamp. Use `held_views` to check the release and the change in first slot on each capture. In `held_outcomes`, compare view and decision offsets by request and distinguish history failures from current presence failures. Keep walk failures in the strict verdict.

For the first two slots, `pre_pause_us` ends at the earlier of the last history poll and the poll immediately before the scheduled stop. The hold comparison checks the actual stopped tick against offset 40. The offline `eligibility.pair_budget` search enumerates all pre-pause pairs in receipt order with at least two subsequent eligible slots. It preserves 22-tick spacing and the 120-tick window. Maximize the smaller lower bound across the pair. The separate `upper_us` takes the largest of the pairwise upper bounds, so it can exclude a target budget even with timestamp uncertainty. The search uses future receipts and the known stop. Never use those inputs to choose a live view. See [both controlled trials](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#controlled-first-view-delay).

## Score reconciliation after a rejection

Run the controlled stream delay comparison above. The eligibility replay also reads the score journal and all six World captures when `hold_view` is set. This path does not require a successful `audit.json`. The paired comparator preserves the original strict failure and exits unsuccessfully if any visit failed. An inconsistent journal or capture fails the reconciliation itself.

The fixture has one actor, one target and four durable outcomes. Check the course manifest, identities, epoch, sequence, view ticks, exact result bytes, status and reason. Each tag increments the revision by one. A rejected operation stays in the journal with empty result bytes and cannot advance the score. Replay every message on each SDK World, including snapshot re-entry. Verify the actor's last action revision, the target's tag revision and count, both zero baselines, all intermediate revisions and the final Rust totals. Check the final marker beyond the measurement window. The two components may arrive separately.

Read `eligibility.scores` in each comparison cell. Each decision is matched to the regional trace. For a rejection, `at_reply` samples the two component revisions at A's receipt of the reply on the common host clock. The entries are ordered by actor then target. A null value means absent. Check the first subsequent observation under `reentry`. If no later successful lookup has begun, the returning revision must match the journal prefix at rejection. These are World handoff times, not presentation timestamps.

For each successful tag, `all_readers_us` runs from the regional recorded event until every reader has received both component revisions. The reader's `writes` array bounds the target score write using the preceding and following reliable display changes matched by region, session, entity and component digest. Verify both writes succeeded on one ordered stream and left enough bytes between them for the length-delimited score. The lower bound is the previous write's return. The upper bound is the next write's start. Keep a null bound for a snapshot or a missing adjacent display. Do not assign an exact write instant from these observations. See the [held visit results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#score-reconciliation-after-rejections).

## Score receipt on all B readers

Enable `OSAGE_MIRROR_SCORE_RECEIVE=1` on both arms of the controlled delay trial. Keep the timing and capture flags from that trial. This enables timed WebTransport receipt on B-player, B-old and B-new. The reader logs the five SDK stamps on reliable public score and display changes. With the three-tick trial, run

```sh
python3 worlds/ville-paris/compare-mirror-profiles.py --gateway-discovery --cadence-b \
  --view-lead 3 --require-held-view --require-score-receive --require-walk-receive \
  --require-sdk-send --replay-reader "$trials/readers" \
  --pair "$trials/control-101" "$trials/bounded-101" \
  --pair "$trials/control-137" "$trials/bounded-137"
```

The comparator requires both components for each successful revision on all three B readers. Use `eligibility.scores.readers` in each visit. The `action_writes` array tracks the actor's action revision. The `writes` array tracks the target's tag revision. Each sample needs a reliable change with two matched display neighbours. The replay checks stage order within the message and across the three messages. Frames sharing a final chunk can have equal timestamps. A snapshot alone cannot establish a separate component write.

Subtract the upper then lower write bounds from the SDK final chunk timestamp to obtain `write_to_chunk_us`. Keep both signed values. The remaining `sdk.chunk_to_read_us` includes extraction, decoding, channel reservation, delivery and SDK return. The interval before chunk receipt includes transport and scheduling before the read completes. For `across_pause`, recording must precede the stop request and even the earliest possible write must follow observed resume. The `concurrent_state` count uses only raw State messages prepared strictly after the upper write bound and handed to the reader strictly before the final chunk. A zero count cannot distinguish suspension from loss. See the [score timing results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#score-receipt-on-all-b-readers).

With score receipt timing enabled, inspect `walks.B.progress` in the same comparison. The raw State replay checks each reader's walk acknowledgements against the decoded poses. The timeline joins the first display per tick by session, entity and component digest and State by session and tick. A missing State leaves both receipt and acknowledgement empty even if the server popped it or another reader saw it. The batches list records the actual trigger and highest display tick seen so far.

The longest gap uses consecutive player reads between observed resume and the last batch application. It is empty if fewer than two reads qualify. Its concurrent counts cover only offsets 0–119 and exclude both endpoints. A reader gap cannot locate transport loss. See [walk progress during a reader gap](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#walk-progress-during-a-reader-gap).

## Datagram timing and final walk slot

Add `OSAGE_MIRROR_DATAGRAM_RECEIVE=1` to the score receipt campaign on both sides and `--require-datagram-receive` to its comparison. The driver enables the server's per-session DATAGRAM counters. On timed SDK connections, `last_datagram_timing()` returns the transport read, decode completion and consumer dequeue samples for the last delivered datagram. Stream and datagram samples are mutually exclusive. Ordinary connections have neither. A full SDK channel can still drop a datagram.

The comparison requires a single datagram per observed State in this fixture. It joins submissions by session, tick, preparation time and size. In `walks.B.progress.timeline`, inspect `datagram.constructed_us` and `datagram.sdk_us`. The [packetization oracle](datagram-packetization.md) uses the transport read as the delivery bound on the same host clock. A successful offer without a matching read has no construction interval. Do not infer the cause of a missing read.

For shared cadence, inspect `walks.B.cadence.deferred_tail`. The replay may defer a final trigger at offsets 117–118 if the prior offer covers step 168 and the remaining ticks could reach 168 at two steps each. Check the replacement, the offered prefix and any acknowledgement unsupported by the simulated offers. Keep all display changes in receipt order. A later component for the same tick may see a newer acknowledgement. Compare [the measured intervals and fixed-receipt replay](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#datagram-timing-and-the-last-walk-batch) before interpreting a change as a live result.

## Paired final-slot trial

Use the datagram campaign switches above, including `OSAGE_MIRROR_VIEW_LEAD=3` on **both** arms. Leave `OSAGE_MIRROR_DEFER_TAIL` unset for control and set it to 1 for the trial. The trial changes B-player only. The reader can skip a State or display trigger at offsets 117 and 118. The last offer clock stays unchanged while waiting. Offset 119 uses normal eligibility even when the acknowledgement is still short. Keep the 24-step batch, 40-packet cap and three-tick minimum spacing.

For a separate late-start workload, set `OSAGE_MIRROR_WALK_DELAY` to the same integer from 0 to 39 on both arms. This suppresses B's early walk triggers without moving the pause or extending the window. Zero is the ordinary start. Keep each workload in a separate directory and comparison. Delaying the walk also changes the position seen by A.

```sh
python3 worlds/ville-paris/compare-mirror-profiles.py --gateway-discovery --cadence-b \
  --compare-tail --view-lead 3 --replay-reader "$trials/readers" \
  --pair "$trials/control-101" "$trials/deferred-101" \
  --pair "$trials/control-137" "$trials/deferred-137"
```

The comparator requires the same build, start, view limit, timing switches and network seed within each pair. The Python audit and raw world replay independently check the actual batch schedule. The comparator retains a visit with a missing replacement if the deferred schedule explains the omission. A walk with unsent steps still fails the strict audit. A comparison with no exercised trial deferral exits unsuccessfully even if all walks finish.

Use `totals.left.tail` for the fixed-receipt alternative and `totals.right.tail` for the live intervention. For each changed visit inspect `walks.B.cadence.deferred_tail.original` and `replacement`. A null replacement on a changed visit means no eligible alternative arrived. Separate unsent steps from offered steps awaiting acknowledgement. The original slot on a live intervention is a replay up to the point of divergence. Subsequent acknowledgements may depend on the replacement.

## Walk inputs at the regional cutoff

Use the paired datagram workload with `OSAGE_MIRROR_WALK_INPUT=1` and `OSAGE_MIRROR_VIEW_LEAD=3` on both arms. Leave tail deferral off. Use the ordinary start on the left and `OSAGE_MIRROR_WALK_DELAY=16` on the right. Run the same reader and server for both gateway orders.

```sh
python3 worlds/ville-paris/compare-mirror-profiles.py --gateway-discovery --cadence-b \
  --compare-walk-delay 16 --view-lead 3 --replay-reader "$trials/readers" \
  --pair "$trials/control-101" "$trials/late-101" \
  --pair "$trials/control-137" "$trials/late-137"
```

For each run of equal consecutive B acknowledgements in the sampled window, inspect `walks.B.progress.inputs`. The first missed cutoff is the empty inbox poll one tick after the first observed equal prefix. The next batch must extend strictly beyond that prefix. An acknowledgement exactly 24 steps behind cannot extend it. Keep the first such eligible State in receipt order. The first covering offer and the first covering regional input may differ. The candidate batch indices are zero-based. Repeated endpoints cannot identify a unique send.

In older cadence captures, a trigger application later than the poll proves a late send. An earlier trigger provides only a lower bound. On the timed workload the reader brackets each SDK send. A WebTransport stream fallback is recorded separately. Gateway samples come from the trace timestamp before forwarding. The [regional FIFO replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-fifo-wait.py) validates both service slots per tick and the pending depth after admission and service. The comparison checks the gateway sequence against regional input ticks and the simulator's applied count against received State.

Read `late` as the first observed stage past the cutoff. The gateway category means that the first extending SDK call had returned before the poll and no extending input was observed at the gateway until afterwards. It can include a missing offer. A signed send-to-gateway interval bounds the first observed endpoint over candidate calls. Timestamp ties or overlapping calls stay separate. The `intervals` total covers contiguous State observations. The `empty_ticks` total follows each such prefix to service when possible, counting ticks only once within each visit. Missing observations can hide other stalls entirely. See [the paired measurements](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#walk-inputs-at-the-regional-cutoff).

## Earliest walk offers

The timed walk comparison above also produces `walks.B.progress.schedule`. See [the offer algorithm](../algorithms/walk-offer-replay.md). Each mode's `earliest` entries use zero-based indices into the common `options` list. An individually earliest candidate belongs to a schedule reaching the recorded terminal prefix. To inspect simultaneous coverage, use the complete witness under `early.capped.indices` or `possible.capped.indices`. A null earliest index means the step cannot be covered. Only stalls with measured transfer bounds enter the score.

The `shared` mode uses ordinary trigger eligibility and spacing. The `advancing` mode allows every advancing State inside the walk window. The `unspaced` and `free` modes respectively drop spacing from those two cases. Each is evaluated with and without the 40-packet cap. The `trials` object replays receipt order. The `baseline` must reproduce every observed batch. The `state_only` variant expands State eligibility. The `delay_only` variant increases the display gap to four ticks. The `combined` variant does both. All four keep the three-tick State gap. Inspect `unsupported` before reading its score. An integer marks the first candidate that could not explain recorded progress.

The computation fixes observations even when a changed send might alter later feedback. It assumes immediate dispatch at trigger application and zero transport time when checking support for prior service. The stall score then adds a measured transfer interval and checks the first missed cutoff. Even the longer delay scenario gives no guarantee that a gateway can run during suspension or that a packet survives. See the [measured bounds](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#earliest-walk-offers).

## Waiting inside a walk slot

The timed walk comparison records `walks.B.progress.schedule.waits` for seven wait limits from zero to 16 ms. Each offer points to its original trigger with `index`. The start, trigger count and spacing stay fixed. A timeout uses the original prefix. A same-tick advancing State can replace it before expiry. All other release reasons keep the original prefix.

Inspect `unsupported` first. The per-stall `early` and `possible` arrays transfer the delay observed at the first gateway extension. The `gateway` object instead shifts each actual arrival by the wait of each matching send. Its `all_candidates` array lists service steps without a receipt that covers them under every matching send. The `any_candidate` array lists steps without even one covering match. A match requires the original endpoint and a send that had started by the original gateway timestamp. Duplicate ranks remain ambiguous.

If the stronger service check passes, `timeout_margin` gives the largest additional uniform delay on timeout arrivals that still preserves all service deadlines, expressed as the minimum over steps of the maximum tolerated delay. A null margin on a passing run means unaffected receipts suffice. The model fixes all other arrivals and does not simulate contention or timer wakeups.

Run `target/debug/examples/mirror_s5_readers --walk-timers` after building the example. It opens no connections. The JSON pairs contain requested microseconds and elapsed nanoseconds for 128 rotations over 1, 1.5 and 2 ms. Subtract the requested duration before comparing with the margin in the same units. Keep the reader binary and the load observations for each run. See [the wait sweep](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#waiting-inside-a-walk-slot).

## Published walk messages

Add `OSAGE_MIRROR_WALK_READY=1` to both timed walk input runs with `OSAGE_MIRROR_WALK_INPUT=1`. Add `--require-walk-ready` to the paired `--compare-walk-delay 16` comparison with gateway discovery, cadence on B, view lead three, held view, datagram receipt, walk receipt, SDK send timing and the archived replay reader.

The timed SDK receiver reports a lower bound on unread messages. Its single producer counts successful publications after enqueueing. A concurrent read can precede that increment, so subtraction saturates at zero. Dropped datagrams do not count. The ordinary receiver has no counter. Each measured B send captures `walk_ready` as timestamp and count before SDK entry. Check reliable `sdk_stream_us` and State `sdk_datagram_us` against the send and use `walk_ack_us` for the reader's State acknowledgement time.

Inspect `walks.B.progress.schedule.prefixes` and `schedule.ready`. Compare the same depth with and without `skip_busy`. Check service under all gateway matches before counting early arrivals. The [published message experiment](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#published-walk-messages) keeps strict visit failures visible.

## Live four-message walk trial

Use the [published message](#published-walk-messages) switches and the same walk delay on both arms. Enable `OSAGE_MIRROR_WALK_SCAN=1` on the right only. Run the paired comparator with `--compare-walk-scan` in place of `--compare-walk-delay 16`. Keep the timed reader, gateway discovery, shared cadence, held view and archived replay checks. A successful trial must exercise an advancing scan. Tail deferral is incompatible.

Each B display offer reports `walk_scan` as the number inspected and the acknowledgement used. Check the original SDK timestamps against the snapshot and send entry. World application of buffered packets follows the send in FIFO order. Replay the same-tick decision from the following receipts and verify every State against the captured world. The measured interval ends at send entry. Do not shift the live arrivals again.

Inspect `walks.B.progress.regional` for consecutive periods of unchanged applied input at offsets 41 through 119 before completion. Compare the second simulation step of each tick with the previous tick, starting at offset 40. The final shortfall is measured against acknowledgement 168. Reader samples can split one period or omit it. The diagnostic score replay accepts three matched requests for a failed series with no fourth trigger. A [failed recovery](#paired-live-selector-results) may leave even fewer triggers. All four requests remain mandatory for a strict pass. See the [paired results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#live-four-message-walk-trial).

## Regional idle ticks

Both paired walk comparisons report `walks.B.progress.regional.gaps`. Each gap records the earliest reader receipt of a sufficient applied prefix, SDK send entry, gateway extension and regional input offset. A sufficient prefix plus 24 must exceed the stalled step. Preserve missing milestones. The first covering receipt and the first covering send need not identify the same packet.

For each idle tick compare these timestamps with both edges of the final empty inbox poll. Mark equality as overlap. Match each sampled interval to one regional tick with the same applied prefix and report whole gaps missed or split by the reader. A null sample means the region was idle without a matching reader interval.

The `delay_us` totals test fixed transfer times of 30, 40 and 50 ms without spacing. The tail timestamp uses the region's admitted prefix at an observed State tick. It is an optimistic bound unavailable to the mirrored reader. The [idle schedule](../algorithms/walk-offer-replay.md#regional-idle-objective) restores spacing and service constraints. See the [regional results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#regional-idle-ticks).

## Binding walk cutoffs

Read `walks.B.progress.idle_schedule` in the same paired comparisons. Under each of `shared` and `expanded`, compare `receipt.uniform` to `uniform` and repeat for `optimistic`. A failed receipt schedule reports its first unsupported trigger or terminal constraint. Count deadlines on the intersection of supported visits for each comparison.

When uniform service has no path, inspect `frontier`. The first blocked step and service offset locate the deadline. Subtract the sufficient State read, earliest candidate application and first covering gateway observation separately from `close_us`. The gateway observation belongs to the original visit. The [prefix search](../algorithms/walk-offer-replay.md#binding-service-deadlines) returns a witness at the maximum uniform delay. The two-tick control changes only spacing. See [the cutoff comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#binding-walk-cutoffs).

## Repeated display offers

Both paired comparisons with backlog timing report `walks.B.progress.repeats`. Start with zero wait. Check the original packet count, tick spacing and terminal coverage. For nonzero waits, inspect the release reason and send timestamps. The `compressed` variant expires at the earlier of the wait limit and 33,333 µs after the preceding replayed send entry. On a new slot the original batch is released first. State timing uses the reader's acknowledgement decode timestamp, including on scan traces.

The replay transfers measured SDK send duration and shifts actual gateway receipts through [distinct matching](../algorithms/distinct-receipts.md). Require both `unsupported` and `overlaps` to be empty. Count `early` offsets only for supported visits. Each marks coverage of the first missing step before the poll opens. Several offsets may refer to that same step. The next-send margin measures the gap from a deferred send's modelled return to the following entry. See [the repeat sweep](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#repeated-display-offers).

## Live repeated display offers

Use the [timed backlog configuration](#published-walk-messages) on both sides with the same start delay. Set `OSAGE_MIRROR_WALK_REPEAT=1` on the right only and compare with `--compare-walk-repeat` in place of the delay comparison. Leave scan and tail deferral disabled. The comparator requires an advancing retry somewhere in the trial.

The B reader reserves the display tick and continues applying messages. It buffers log rows until the send so the triggering row retains its SDK interval. The deadline is the earlier of 8 ms after the snapshot and 33,333 µs after previous send entry. A new slot releases the original batch before its own send. The first sufficient advancing State inside the walk window can extend a pending batch. On expiry the reader sends the original batch. The timer shares the existing receive future.

Check `walk_repeat.count` against the distance to the release event, including the original display and excluding the triggering State or next slot. A timeout may happen between messages. `overshoot_us` measures delay past expiry at the release decision. `dispatch_us` measures the remaining time until SDK entry. `next_send_us` starts at SDK return. Check slot spacing and acknowledgement coverage against the raw World packets.

In `walks.B.progress.without_advances`, retain observed gateway timestamps and replace only the advancing retry endpoints with the previous endpoint. A step in `any_candidate` lacks a timely receipt even under optimistic packet matching. This isolates dependence on the extra steps under fixed arrivals. The [live results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#live-repeated-display-offers) retain visits in which the rule never fired.

## First interval and recovery

The [timed walk comparisons](#published-walk-messages) include `walks.B.progress.first_gaps`. Run the [live retry comparison](#live-repeated-display-offers) with the archived reader. Compare the three schedules at each transfer delay. Inspect `missed` for all ticks behind recorded service and `before_gap` for the subset preceding the first interruption. Check `terminal`, `packet_cap` and `unsupported_ack` before using a schedule.

The `moving` list counts actual progress during the first recorded idle period. The `covered` list includes every tick ahead of the stalled prefix, even if the replay stands still on some of them. Compare movement on the intersection of supported visits. The `additional` counts report failed visits with a verified continuation under each eligibility rule. Those sets can overlap. See [the method](../algorithms/walk-offer-replay.md#first-interval-and-regional-service) and [the paired results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#first-interval-and-recovery).

## Simulated acknowledgement feedback

In the [first interval comparison](#first-interval-and-recovery), each delay entry keeps the fixed result and adds `feedback`. Check the `samples` triples in reader order. They give State offset, recorded prefix and simulated prefix for the actor. A missing actor provides no sample. Compare `offers`, `through`, `at_window_end`, `final` and `acknowledged` separately. The last three measure regional progress at offset 119, progress at the end of recorded service and the maximum prefix visible to the reader.

The paired totals count changes in support against the original fixed-feedback run. A completed walk can still have missed an earlier deadline. The `unrestricted` control removes both spacing and packet count limits. It uses the same fixed transfer delay and message observations. See [the feedback method](../algorithms/walk-offer-replay.md#simulated-acknowledgement-feedback) and [the measured comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#simulated-acknowledgement-feedback).

## Packet budget and retries

Use the paired [first interval comparison](#first-interval-and-recovery). Inspect each walker’s `progress.feedback_budget` by delay in microseconds and rule. Count `supported` when every recorded regional deadline and the recorded terminal offer are covered, even if the recorded walk ended short. Count completion at reader acknowledgement 192. The packet range and both outcomes are reported separately because some diagnostic rules exceed the cap.

At 40000 µs each zero-based `drop` identifies one lost delivery. The optional `retry` is the index in the recomputed schedule of the next packet covering the lost endpoint. Totals count retries on advancing losses, first-packet retries and visits meeting both outcomes without loss and after every individual loss (`robust`). Compare [the rules](../algorithms/walk-offer-replay.md#packet-budget-and-retries) with [the paired measurements](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#packet-budget-and-retries).

## Reserved terminal repeat

Compare `reserved` with `paced` and `reserved_spaced` with `paced_spaced` in the [packet audit](#packet-budget-and-retries). The loss of the first extension to 192 has a `window` containing the trigger offset, remaining candidate count, display count, count satisfying three ticks of spacing and time to the next candidate in microseconds. A null delay means there is no candidate. Candidate counts reflect each replay’s own feedback.

In the terminal totals, `reached` counts visits offering 192. The remaining fields describe those visits after dropping that offer. Check reader recovery and deadline support independently. Across all losses, `always_complete` requires acknowledgement 192 in the original run and after each individual drop. The stricter `robust` also requires the recorded service throughout. See [the method](../algorithms/walk-offer-replay.md#reserved-terminal-repeat) and [the measurements](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#reserved-terminal-repeat).

## First retry and pause coverage

Compare `reserved`, `early`, `pause` and `combined`, then repeat with the `_spaced` suffix. The 40 ms `loss_stages` breakdown includes only walks that acknowledged 192 without loss. Partition the original offers by the first packet, the first extension to 192, remaining triggers at offsets 36–63, then all other packets. A drop in each group counts once. The missed count uses the first regional deadline violation. Joint success also requires completion and support. Compare denominators before comparing failures because the rules change the number of packets and the set of completing visits.

Use each visit’s `losses[0]` separately to include first-packet losses even on nominally incomplete walks. The first possible retry after losing the initial packet is a display because no advance can yet be acknowledged. Compare its application time plus transfer to the first poll close with nonzero recorded service. See [the rules](../algorithms/walk-offer-replay.md#first-retry-and-pause-coverage) and [the paired comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#first-retry-and-pause-coverage).

## Reachability and grouped losses

Use the [first retry and pause comparison](#first-retry-and-pause-coverage) with `combined`, `reachable` and `save` and their spaced variants. In the 40 ms cases inspect each dropped offer’s `bursts` by duration in microseconds. A missing duration inherits the single-loss result. An explicit result records `lost` including the selected packet. Check earlier sends independently of ties and exclude the right endpoint of the loss interval.

Totals for each duration include every original send as a possible start, even on incomplete visits. `multiple` counts starts affecting at least two packets. `first_complete` counts visits reaching reader acknowledgement 192 when the interval starts at packet zero. `always_complete` includes the nominal walk and every start for that duration. These counts describe the recorded triggers under synthetic interruptions. They do not estimate transport loss rates. See [the method](../algorithms/walk-offer-replay.md#reachability-and-grouped-losses) and [the paired comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#reachability-and-grouped-losses).

## Timing the first retry

Inspect `progress.start_trials` and the per-arm `start_trials` totals alongside the [grouped loss audit](#reachability-and-grouped-losses). A null `lag_us` selects the delayed display rule. Timer runs add 0, 2 or 10 ms of dispatch delay to the requested 1, 5, 20 or 100 ms wait. The relative wake time includes any measured overlap with reader application or the first send. A wake can be cancelled before it produces a retry.

Within each setting, null `burst_us` means no loss, zero drops just the initial packet and positive widths start a loss interval at that packet. Compare `source`, elapsed `retry_us`, lost packets, first missed deadline, final service and reader acknowledgement. A later offer carrying a positive acknowledgement does not count as an initial retry. Check the [timer model](../algorithms/walk-offer-replay.md#timing-the-first-retry) and [paired results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#timing-the-first-retry).

## Paired start timers

Run `target/debug/examples/mirror_s5_readers --start-timers` on a build of the reader example. It opens no connection. Keep its JSON array of 128 elapsed nanosecond pairs and the load observations. Pass the JSON file with `--start-timers FILE` to the paired comparator alongside `--require-walk-ready`. Check the absolute microseconds in `builds.start_timers_us` against the [paired ranks](../algorithms/walk-offer-replay.md#paired-start-timers).

In the 40000 µs feedback budget compare `timer_p50_1` with `timer_p50_2` and the corresponding `p95` cases. Read the [grouped loss results](#reachability-and-grouped-losses) on all original sends and inspect loss zero separately. Check that the added wake stays within the 40-packet budget. The isolated wake measurements omit active network and SDK scheduling. See [the comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#paired-start-timers).

## Recovering packet 38

Run the [paired start timers](#paired-start-timers) comparison. For each timer count and percentile, compare the ordinary rule with its `_early`, `_late` and `_stall` variants. In nominal, individual loss and multiple loss results inspect `fallback` for the actual packet 39 trigger and `terminal_repeat` for whether two offers reached 192. Absent `fallback` means the special rule did not fire. The totals count nominal uses, displaced terminal repeats relative to nominal controls and uses after single loss. Multiple-loss entries inherit the single-loss result when the interruption affects only the selected send.

Use zero-based drop 37 for packet 38. Check the first missed offset separately from the reader acknowledgement and compare terminal losses on both schedules. A changed nominal offer may replace a different loss opportunity at the same ordinal. See [the triggers](../algorithms/walk-offer-replay.md#recovering-packet-38) and [the paired comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#recovering-packet-38).

## Offline Rust selector

Add `--walk-selector target/debug/examples/mirror_s5_readers` alongside `--start-timers FILE` in the [paired start timers comparison](#paired-start-timers). The [Rust selector](../modules/walk-selector.md) receives raw rows, window metadata, poll closes, wake offsets and loss positions. It independently computes actor prefixes, triggers and queue occupancy. The Python comparator checks every offer’s timestamp, offset, source, acknowledgement and endpoint, every State sample, every poll’s applied and admitted prefixes and the number of losses. Missing or extra result lines fail the comparison.

Check the eight `selector` totals per arm at 40000 µs. Both timer counts and wake percentiles run with and without stall recovery. Each visit contributes one nominal case plus four cases per nominal send. Rust replays all three interruption widths even when the Python side reuses a single loss. Compare the counts of terminal repeats and recovery sends and retain the original strict visit failures. See [the results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#offline-rust-selector).

## Live B selector

Run the same WebTransport pair with gateway discovery, B cadence, a 1000 ms B pause, view lead 3 and `OSAGE_MIRROR_WALK_DELAY=16`. Leave `OSAGE_MIRROR_WALK_SELECTOR` unset for control. Set it to 1 for a 5 ms deadline or 2 for deadlines at 5 and 20 ms from the first offer. Use the same binaries and seed. Compare with `compare-mirror-profiles.py --gateway-discovery --cadence-b --view-lead 3 --require-walk-ready --compare-selector N --replay-reader PATH --pair CONTROL TRIAL` where N is the trial timer count.

Check dispatch number, trigger, elapsed time, due time and sent steps against the SDK observations. A local timer row counts as a send opportunity and contributes no inbound bytes or displays. Inspect `live_selector` and the regional idle counts alongside the final actor acknowledgement. Preserve scoring failures even if the walk completes. Offline schedules with stall recovery also exercise the live adapter on a deterministic clock. See [the trial](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#live-b-selector).

## Paired live selector results

Repeat `--pair CONTROL TRIAL` once per distinct seed with both gateway orders in each directory. Compare one and two timers separately against the same control captures. Check `totals.right.live_selector.paired`. The completion counts include all visits. Packet, repeated-step and idle-tick differences are trial minus control for walks that both completed. For each of the four request slots, the score transitions must sum to the number of matched visits. A missing trigger occupies its original slot.

When the strict audit reports no sustained recovery and SDK replay confirms no recovery at the end of the window, the diagnostic may retain a series of one or two requests. Recompute the triggers from captured messages. Require a reply, regional decision and journal outcome for every trigger. With no successful tag the journal has no recipient entry. Verify both public zero baselines on each reader independently. If B never returns to an A reader, check the missing actor against the reader's final SDK world, visibility history and Rust totals. Record the missing actor in `missing` and an unresolved return after rejection with null time and revision. Preserve the strict failure. See the [rotated trial](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#rotated-live-selector-trial).

## Timing the first two requests

Run the [paired live comparison](#paired-live-selector-results). For each visit inspect `eligibility.pre_pause_paths`. The stage durations in microseconds sum to the interval from regional view capture to history lookup. Display delivery ends at the original SDK receipt. Only the part of the reader wait overlapping the measured hold counts as held. Reader includes deferred application queue time outside that interval. Apply ends when the reader has processed the view. Dispatch ends at entry to the SDK send. Keep transit from SDK return to gateway receipt signed because the sending task may resume late. The final two stages separate gateway to regional receipt from receipt to lookup.

Bound enqueue between gateway receipt and the earlier of gateway send completion and regional receipt. Compare both endpoints to the empty poll interval at the earlier of the last history tick and tick 39 relative to the window. An exact tie counts as overlap. Compare the resulting arrival classification to the actual decision tick separately.

For `priced_pair`, retain the State lead limit on all four views, the 22-tick spacing and original application order. Subtract the measured first and second enqueue costs from the respective candidate budgets using opposite interval endpoints. Maximize the smaller lower margin and separately track the best upper margin. A strictly positive lower margin places both enqueues before their cutoffs under fixed costs. A strictly negative best upper margin rules this out. The remaining cases overlap the deadline. Missing second costs and visits with no legal pair stay separate in `totals.*.pre_pause`. A timely enqueue cannot prove that the remote player will be present. See the [measured paths](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#timing-the-first-two-requests).

## Replay without the reader hold

Use `--compare-selector` on a held campaign or `--compare-hold` on a held/direct pair. Pass `--replay-reader PATH` for the Rust cross-check. The `--eligibility --sdk-order` World replay first validates the capture with the original hold. It then applies all messages to a fresh World in SDK ordinal order. Equal microsecond timestamps retain that order. Recompute the highest State tick, stamped scene and player presence, pose eligibility and view spacing. Python checks the resulting trigger ticks at the campaign lead limit. Rust independently runs the original selection predicate on a temporary reordered OWC1 capture, checking each chosen offset and receipt timestamp. The original capture stays unchanged.

In `eligibility.sdk_order.slots`, application time is SDK receipt plus the measured read-to-application duration of that display. For the first two slots, reuse the observed enqueue interval for the corresponding request. Compare against both the history and pause cutoffs as in [request timing](#timing-the-first-two-requests). Do not fill in missing costs or infer a new score from recorded replies. This fixes the packet population and receipt times, including any effects of the original queue on subsequent receipts.

For a live comparison use the [same timed campaigns](#live-b-selector) with ordinary B cadence on both sides. Set `OSAGE_MIRROR_HOLD_VIEW=1` on the left and explicitly set `OSAGE_MIRROR_HOLD_VIEW=0` on the right. Replace `--compare-selector N` with `--compare-hold`. Check the first two arrivals, all four measured selections, regional results, journal and final walk acknowledgements on both sides. Keep the held reader as a stress test. See the [experiment](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#replay-without-the-reader-hold).

Inspect `totals.right.hold_predictions` by request. Compare offsets relative to each run's own first tick. Count a missing projected or direct request separately and keep both missing distinct from an offset match. For slots one and two compare projected and direct enqueue classifications. A missing cost is distinct from a missing view. The pause launcher prints the number of successful scores after a completed audit, including any expired requests. The paired comparator additionally requires all four scores for a strict pass.

## Direct reader failures

Run the [paired hold trial](#replay-without-the-reader-hold). On the direct side inspect `eligibility.fourth_request`. A missing fourth request leaves this null. Bound the SDK write and server read against the last empty poll of the selected view. Count only complete poll and game write intervals strictly inside that gap, plus display and State reads on the same player's session. Report poll offsets relative to the selected view. Reverse traffic establishes concurrent activity. It gives no arrival timestamp for the action itself.

Inspect `walks.B.progress.reachability` for the [terminal offer bound](../algorithms/walk-offer-replay.md#terminal-offer-bound). Match each admission endpoint to an offer sent by gateway receipt and verify the receipt is no later than its regional poll close. Compare both FIFO prefixes at every measured tick, including after the offer window. Keep spare packets, the next offset permitted by spacing and the first observed State with at least 168 steps separate. See the [direct comparison](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#direct-reader-failures).

## Earlier State offers

Use the [direct comparison](#direct-reader-failures) with `--compare-hold`. The right arm's `walks.B.progress.receipt_trials` reports the number of feasible assignments and per-visit ranges. The [algorithm](../algorithms/walk-offer-replay.md#earlier-state-offers-with-measured-admissions) tests minimum extensions of 2, 4, 6, 8, 10 and 12 steps with delays of 30000, 40000 and 50000 µs. A key such as `12_40000` specifies the minimum and delay. The delay applies only to offers at new receipt events.

Compare `extra` (off-clock State sends) and `new_sends` (all previously unused receipt events, including shifted ordinary sends). The first extra and first terminal offsets are −1 when absent. Check the original idle intervals separately from total idle ticks, as gaps may move. Require the upper packet bound at most 40, look for a final observed prefix of 192 and check for regressions against each actual walk. Use `totals.right.receipt_trials` to count visits once. Strict outcomes still describe the live visits. See the [trial results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#earlier-state-offers).

## Live State extensions

Before measuring live traffic, add `--extension-reader PATH` to the [held/direct comparison](#replay-without-the-reader-hold). The executable must support `--replay-extensions`. Replay the raw display and actor State order with simulated prefixes for thresholds 10 and 12 under every admission assignment. Compare each receipt index, prefix, endpoint and extra flag against Python. Inspect `receipt_trials.rust` under each direct walk's progress.

For new trials, use the direct side settings on both arms with gateway discovery, cadence B, view lead 3, a one-second pause, B start delay 16 and timed backlog. Unset `OSAGE_MIRROR_WALK_EXTENSION` on control. Set it to 10 or 12 on the corresponding trial. Keep selector timers, scan, repeat and deferred tail disabled. Pass `--compare-extension N` in place of `--compare-hold` with `--replay-reader PATH` and the same control directories for both comparisons.

Check the Python audit against actual sends and the independently decoded SDK World. Replay the receipt indices through the [Rust extension clock](../modules/walk-selector.md#receipt-driven-extensions). The extra State marker must match the configured minimum and leave all ordinary slots available. Count visits exercising an extra send separately from visits assigned to that threshold. Retain all strict failures and inspect each score transition independently of walk completion. See the [loopback results](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#live-state-extensions).

For both arms inspect `resume_service` at offsets 70–77. These are fixed offsets from the first tick of the visit, independent of which States survived delivery. Check that the prior queue plus newly admitted steps equals service plus the remaining queue. Intervals run between successive ends of inbox polls. Negative spare steps mean full service through offset 119 can no longer reach 168.

For a crossing in an idle gap, `feedback` relates the first sufficient State, first extending send and first extending gateway arrival to the closing poll. Retain the stage from the full poll interval for overlaps. These are independent milestones. Reordering and repeated endpoints prevent interpreting their difference as a packet transit time. Without a crossing compare the first terminal State with the final decision and send completion. SDK samples are transport receipt, decode and consumer dequeue. Decode alone does not date channel publication.

Inspect `progress.queue_trials` on direct arms in both comparisons. The [single admission replay](../algorithms/walk-offer-replay.md#moving-one-admission) records each empty poll before reaching step 168 and lists zero-based batch indices. Compare `tested` with `assignments` before relying on an ambiguous packet. Check `gain`, `at_close` and `acknowledged` separately. Empty ranges mean no measured outcome. The three `priced` entries are alternative scenarios for newly required sends. Do not add them together as independent visits. Check the original strict results separately.

Use `final_decision.state` as the latest State offset available at the measured final send decision, including the triggering State itself. Its missing steps refer to the 168-step threshold at that sample. Recompute the decision if sends change. Subtract `new_sends_required` from `tested` for the number of unpriced outcomes using only measured send opportunities.

Under `queue_trials.sweep`, keys combine the gateway advance and the assumed delay for new sends in microseconds. A `floor` prefix specifies the minimum transfer time for moved arrivals under a 50 ms maximum advance. See [several earlier admissions](../algorithms/walk-offer-replay.md#several-earlier-admissions). Require `schedules` to equal the assignment count. Compare `completed` and `terminal` with that denominator and report regressions among complete controls. The `sample` range uses −1 for no actor State. Check `missing` at that sample, including when `decision` changes. Keep late reader dequeue separate from lost service.

## Bounded admission hints

Compare `queue_trials.hints` across the eight archived direct visits and 24 live extension visits. Keys pair a [skip limit](../algorithms/walk-offer-replay.md#bounded-admission-hints) of 0, 2, 4, 8, 12, 16 or 24 with a transport assumption. At zero require the measured acknowledgement under every assumption. Hold receipt-matched admissions and losses fixed, charging 30000, 40000 or 50000 microseconds for every new send. The `drop` case discards all such sends.

For `ordinal`, pair the nth simulated send with the nth measured send under each compatible assignment. Retain its loss or, for an unchanged decision time, its original arrival. For a changed decision add the original decision-to-gateway duration to the new timestamp and use the first poll opening strictly later. Drop sends beyond the measured list. Here `new_sends` counts those excess sends. In all other cases it counts previously unobserved receipt keys. Compare `completed` to `schedules` per visit before counting recoveries. A partial count means the result depends on the assignment. Check `terminal` separately to distinguish an offer through 192 from its application.

### Replaying the authority queue

Add `--hint-cases PATH` to a direct extension or held/direct comparison, using a fresh path. Only direct arms export cases. Each compatible admission assignment emits sixteen JSON lines, eight timing variants for each of the two skip limits. When combining comparisons, count a shared control only once. The comparison still exits unsuccessfully for retained strict failures.

From the repository root, set `OSAGE_HINT_CASES` to the absolute path and run the [authority test](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk_steps.rs) with the recorded cases.

```sh
cargo test --offline -p osage-world-paris --lib captured_hint_queues_match_authority -- --ignored --nocapture
```

Check the case count per limit against eight times the assignment count. The test passes received packet indices to the production FIFO in poll order. Each step carries its sequence as heading on a flat test grid. Check consumption order, the applied and admitted prefixes after both substeps, offer bounds at the latest received actor sample, every sampled acknowledgement and the final acknowledgement. This validates queue semantics only. It does not reproduce the original walking surface, packet serialization, visibility or scores.

The three terminal counters count packets across assignments. Compare `excess_terminal` with `lost_terminal` before attributing failures to recorded loss. Compare `ordinal` against `ordinal30`, `ordinal40` and `ordinal50` to vary only the treatment of excess sends.

### WalkPose recipients and bytes

Run the [SDK capture audit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-mirror-worlds.mjs) with `--hint-budget` followed by one or more WebTransport cell directories. Count a shared control once. Each JSON line contains six readers. The audit requires both gateway logs, the paired world captures and reader logs, two movement substeps per published tick and one local numbered actor per side. It rejects a changed input session, a foreign pose, a mismatch between reader role and SDK controller, and an existing advisory. This is a fixed-ownership cohort.

Compare each State envelope's re-encoded length with its logged byte count. Check every received applied prefix against the end of its movement tick, including idle ticks. Use the descriptor delivered in the Welcome to add field five with the FIFO tail at that tick, then re-encode the complete ServerMessage. The original component must round-trip exactly. `delta` charges a shared field on every received pose. `ownerDelta` counts only the hypothetical controller copy. `same` counts observer copies with the same tick, preparation timestamp, applied prefix and raw pose bytes as a received player copy on the same side. `enter` counts reliable entry poses separately. `windowBytes` and `windowDelta` cover the inclusive 120-tick visit. These are delivered application payloads. Missing datagrams, transport headers, separate private components and ownership metadata are outside this estimate.

### Long browser trials

The [regional browser comparison](regional-score-publication.md) spans more than the store's 64 retained outcomes. Check overlapping snapshots against the final journal with the same binding and epoch. Match every looked-up operation against a durable outcome, including rejected operations. Only explicitly marked duplicate envelopes can reuse a request ID. Require two ordered gateway and region receipts and matching replies with a single lookup. Within a tick, regional receive precedes history trimming and capture, then the sporting lookup. Distinguish an eviction on the admission tick from a frame already absent on ingress.

For timed runs with `tick-releases.json`, match each capture to the first published file value at least as large as its tick. A jump releases every intervening tick at once. Check the regional empty inbox poll against that bracket. The poll can overlap the writer's return. The file timestamps bound eligibility, not the instant the region read the file. Compare the release interval to the capture interval for the same two ticks. A positive lower bound on `lag_reduction_us` establishes that regional delay fell between the endpoints.

The score channel and mirror audits use the same journal stage boundaries in `record_durations`. For a timed browser run, require one record and one history event per completed capture once stage tracing is present. Check the record timestamps inside the history span and that span between the final empty inbox poll and capture. Keep file sync, replacement and directory sync separate.

When replaying complete browser repeats, retain the eviction event even for a request resolved earlier. Check the frame identity and logical time on both sides of the deadline. The final eligible inbox poll is one tick before the over-window eviction. Bound the eviction itself between the eviction tick's empty poll return and history capture. A repeat sent before that capture may already have missed the last eligible poll. Exclude capacity evictions from this timing comparison.

For the Paris duplicate control, run `cargo test -p osage-world-paris --lib concurrent_copies_commit_one_durable_outcome`. The two regional handles both miss the same operation before attempting concurrent commits at different ticks. Compare the returned bytes or rejection, then reopen the journal and check the number of receipts, the revision and the recipient's score. Retain the separate conflicting-argument and evicted-receipt tests.
