<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: MIT OR Apache-2.0 -->

# Quinn scheduling of regional scores

On the Grenelle bridge S5 fixture, the largest gap between an accepted score write and its first STREAM construction has reached 95.132 ms. Four existing recordings cover 192 scores. They identify the target connection, stream, accepted bytes, first construction, authenticated receiver packets and browser ACKs. Their filter omitted the packet-builder span and transport decisions at B. One additional 48-score run enabled that filter. Its amended logging changes the measurement conditions.

| Capture | Scores | Write return to first target STREAM, p50 / p95 / max (ms) | Windows with another STREAM |
|---|---:|---:|---:|
| Control 1 | 48 | 0.165 / 24.532 / 34.385 | 19 |
| Tick group 1 | 48 | 0.270 / 29.638 / 95.132 | 8 |
| Control 2 | 48 | 0.168 / 28.992 / 63.541 | 26 |
| Tick group 2 | 48 | 0.218 / 13.340 / 36.921 | 10 |
| Tick group with sender trace | 48 | 0.257 / 12.531 / 15.724 | 3 |

All 192 historical intervals reproduce their prior stage receipts to 0.001 ms. Chromium sent ACKs for every first-arriving target packet. Only the additional capture establishes which outgoing packet supplied each received byte and that B received an ACK for it (48/48). The other-stream window counts show simultaneous connection work. They cannot recover how much that work contributed to the historical tail.

## Sender evidence on the extra run

Seven of 48 intervals exceeded 1 ms. All seven include a congestion block 0.127–0.239 ms after write return. B then received an ACK newly covering one or two earlier packets carrying **both** STREAM and DATAGRAM payloads and constructed the score 0.102–0.237 ms later. The seven intervals span 3.526–15.724 ms. For the longest (score revision 55), B logged the block at +0.239 ms, received client packet 2662 acknowledging server packet 2716 at +15.608 ms, then constructed the target at +15.724 ms. This identifies a connection-level congestion-window check and subsequent progress after acknowledgement. The evidence does not split delay among the individual streams or payloads sharing that window.

Quinn logged nine pacing blocks and 106 loss declarations on the target connection across its **whole** capture. None fell inside the 48 measured intervals. The browser initially advertised 15,728,640 bytes for the connection and 6,291,456 for each server unidirectional stream. The target's last scored frame ended at offset 2,975 on stream 7. All scored writes succeeded. Quinn-proto 0.11.19 debits stream and connection/send-window allowances while accepting fresh bytes in `SendStream::write_source`. A subsequent credit grant is unnecessary to construct those already accepted bytes. One interval contained a MAX_DATA reception, and none contained a DATA_BLOCKED/STREAM_DATA_BLOCKED emission. The initial connection limit alone gives no instantaneous free-credit value.

The pinned Quinn 0.11.12 driver calls quinn-proto's `poll_transmit` before UDP I/O (quinn-udp 0.5.16). For an ordinary ACK-eliciting packet the reported congestion check compares in-flight bytes plus the proposed segment against the congestion window. The pacing check follows it. The log does not report numerical cwnd, sender task wakeup delay, remaining pacing budget, a UDP send timestamp or physical path loss for each score. Incoming ACKs refer to packets in the opposite direction; server and client packet numbers have separate spaces. The 3 ms clock allowance only applies to comparisons between the server and Chromium. Percentiles use nearest ranks on the server's own timestamps. This single additional capture cannot identify the cause of an uninstrumented historical interval or predict a benefit from changing the controller.

## Reproduce

Use the Grenelle 100 m manifest, a Paris server and development credential binary, an SDK checkout with built artifacts and an empty output directory. The runner creates two local regions and a Chromium instance inside the S5 network namespace.

```sh
python3 worlds/ville-paris/check-tag-wire.py "$MANIFEST" "$PARIS" "$ISSUER" "$OUT" \
    --sdk-root "$SDK_CHECKOUT" --regional --bridge-100m --score-rounds 96 \
    --score-background-players 4 --score-channel independent --transports webtransport \
    --score-tick-group --score-quinn-sender-trace
python3 worlds/ville-paris/check-score-quinn-sender.py "$OUT/webtransport" --require-sender
```

Captured at 15:43:47–15:45:52 UTC on 2026-12-11 with S5 netem seed 42, Chromium 155.0.8059.84, server SHA-256 `065719795b8f336eb03511f2c618d611aeb15a6ee3c1d345d06b56038d77f283` and manifest `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`. Local receipts are in `bench/out/agent-roadmap/regional-quinn-sender/`. Each sender receipt records the input digests. The raw fifth run is `group-trace-1/webtransport`. The four historical inputs are under `bench/out/agent-roadmap/regional-tick-group/`.

## Projecting the target's sporting transforms

Run the 96-round command four times in order under one root.
Set OUT to `$ROOT/projected`, `$ROOT/control`, `$ROOT/control-2`
and `$ROOT/projected-2`. Append `--score-project-target` only for
the first and last runs. Keep tick grouping and sender tracing in
all four cells. Replay the receipts with

```sh
python3 worlds/ville-paris/check-score-channel.py "$ROOT" --compare-projection
```

Only target b requests projection from paris.tag_display/1. This
uses the existing negotiated source and independent score stream.
The six other readers keep their ordinary transforms. Count marked
reliable display changes and resulting SDK transform events on b.
Measure the re-encoded State messages delivered to the application
between the two scoring-window snapshots. Keep the two reliable
stream byte counts separately. These measures exclude transport
headers and retransmitted or lost packets.

The shooter uses a complete common-tick sporting frame for each
attempt. Compare available replicas on b and the observer, retain
expired attempts separately and check all four additional players
move and receive updates. Frame residence measures the time from
the shooter's complete sample arrival to local submission. The
tick difference from view to commit also includes transmission and
simulation. Neither measures physical presentation.

For an independent check, use the NetLog source matched to b's
score bytes and the B endpoint. Sum received DATAGRAM payloads,
including the HTTP Datagram prefix, with the existing 3 ms clock
allowance on both scoring-window edges. Report lower and upper
bounds separately. The acknowledgement check refers to the score
packets. It does not imply reliable datagram delivery.

### Grenelle comparison on 2026-12-15

All four S5 cells used seed 42, Chromium 155.0.8059.84, the manifest
above and server SHA-256
`07b03c408209759fe5bfb4f7fa939a1f26992f9af8064ec5326691480dd267a6`.
The local comparison is
`bench/out/agent-roadmap/regional-quinn-sender/target-motion-6grL7Z/motion-abba.json`
(SHA-256 `ee6399fb84ceca09d98b77e92b3fde1a77b310ae3041b0b43df33d6f319d3e96`).

| Run in order | Received DATAGRAM B/s | Reliable B/s on b | Projected changes applied | Score write to STREAM p95 (ms) | Commit to b SDK p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Projected | 6,930.67 | 10,360 | 6,741 / 6,741 | 2.315 | 81.930–83.930 |
| Control | 11,822.83–11,828.20 | 10,178 | 0 | 19.797 | 102.092–104.092 |
| Control 2 | 11,812.61 | 10,178 | 0 | 10.514 | 191.755–193.755 |
| Projected 2 | 6,925.07–6,928.19 | 10,360 | 6,621 / 6,621 | 0.383 | 85.595–87.595 |

The same 96 resolved actions per run yielded 48 hits and 435 verified
score observations. All four runs recovered revision 97 after the cut.
All 192 first target packets matched ACKs at B. Congestion blocks
occurred in 5, 10, 5 and 2 score windows respectively.

| Run | Shooter frame residence p95 (ms) | View to commit p95 / max (ticks) | Target views available | Expired attempts retried |
| --- | ---: | ---: | ---: | ---: |
| Projected | 26.8 | 4 / 4 | 95 / 96 | 6 |
| Control | 34.2 | 4 / 5 | 95 / 96 | 1 |
| Control 2 | 31.7 | 4 / 5 | 96 / 96 | 2 |
| Projected 2 | 34.0 | 4 / 6 | 96 / 96 | 3 |

Projection reduced target DATAGRAM payload rate by about 41% in
both pairs. Target score p95 fell in both, but the control p95
varied by nearly 90 ms. In the reverse pair the shooter's own
observation of the target score rose from 78.690–80.690 to
154.361–156.361 ms p95. The additional expirations and this
cross-reader variation warrant checking the shooter's timeline
before changing defaults. These four runs cannot isolate the cause.

### Shooter requests and delayed scores

The projection comparison also follows the original A session. Keep
the pre-cut attempts apart from the lost-reply control. The first
projected run and second control lack a later repeated server game
stream range or FIN. Their score receipts still establish recovery
of revision 97, but those two runs do not qualify for the stricter
lost-reply retransmission control in `check-tag-quic.py`.

Match a request only when exactly one original packet in its guarded
interval has one game-stream range of the expected framed length.
Intersect later sends with that range through reply plus the 3 ms
clock allowance. A complete repeat can span several packets. Test
ACK coverage of those packets separately from the original, excluding
holes in the ACK ranges. Deliberate duplicate requests occupy new
stream offsets. Keep ambiguous requests in the denominator.

For the shooter's observations of the target score, match the
independent stream and offsets on gateway A, including its three-byte
header. Bound each received byte by compatible sender constructions.
Separate first construction, complete frame reception, contiguous
prefix availability and SDK application. Multiple compatible sends
leave the delivered copy ambiguous.

The four recordings contain 396 attempts. Five deliberate duplicate
controls have three candidate packets each. One of those expired.
The other 391 requests have one candidate each.

| Result | Requests | Complete repeated range | Original ACK observed | ACKs cover repeated range |
| --- | ---: | ---: | ---: | ---: |
| Accepted | 380 | 10 | 380 | 9 |
| Expired | 11 | 11 | 0 | 11 |

All eleven attributable expirations had 2.3–33.3 ms of browser
frame residence before submission. Chromium sent the complete
request range again 118.466–142.449 ms after the original packet.
ACKs covering the copies arrived 186.882–230.267 ms after the
original send. A missing ACK does not locate a packet loss or
establish when the simulator received the action. The trace lacks
the capture and decision timestamps needed to partition frame age.

Eleven of 192 target scores took over 100 ms from commit to the
shooting SDK. Seven had repeated score bytes at A. Two waited
93 and 106 ms for an earlier stream prefix. In the remaining two,
A spent 54.741 and 148.858 ms from write start to first construction.
The latter was revision 59 in the second projected run. Its frame
then completed at Chromium in 38.981–44.981 ms with zero prefix
wait. The existing detailed sender trace covers B only.

The expanded comparison in the same local directory is
`shooter-acks.json` (SHA-256
`b6e6092ed5a90f110e9f334fdfd57b6253e95fca017bcf75fe994a42cb7ecbb9`).

### Dating the shooter's view at A

Add `--score-shooter-clock` to the regional 96-round independent
score command with tick grouping and Quinn sender tracing. This
enables action and history timestamps at A. Keep these runs separate
from the earlier traffic comparison. Use the same option with
`--score-project-target` for the projected cell. The standard
channel receipt remains unchanged. Replay the additional receipt with

```sh
python3 worlds/ville-paris/check-score-channel.py "$OUT/webtransport" independent --shooter-clock
```

The durable store retains 64 outcomes, including refusals. The
probe saves a snapshot every 32 attempted sequences. Require the
same course binding and epoch, overlapping identities, identical
outcomes on overlap and a durable match for each history lookup.
Join by session, request and actor, then verify sequence, epoch,
view, decision and result bytes. A deliberate duplicate of the
same envelope must have two matching replies and one lookup.
A new request ID for an already recorded operation needs no lookup.

Measure view age on the simulation clock. For an expired frame,
find the first observation by which its eviction tick had already
completed capture. History trimming precedes capture. A capture
observed after gateway ingress cannot itself prove the frame
remained available at ingress. Preserve wall-clock ties, use the
same-process monotonic delta for gateway to region and allow 3 ms
when joining browser packet sends to the gateway. The gateway stamp
precedes forwarding the decoded action to the region.

### Timed recovery pair on 2026-12-15

The initial two pilots retained just the final 64 results. Exclude
them from this comparison. With snapshots at attempts 32, 64 and
96, the projected and control cells each verified 96 accepted
actions, 435 score observations and recovery of revision 97.
The local replays are in
`bench/out/agent-roadmap/regional-quinn-sender/shooter-clock-ejPrOt/{projected-full,control-full}/webtransport/verified.json`.
Both use the same release binary and course as the earlier four cells.

| Run and expired sequence | Logical age (ms) | Capture to lookup (wall ms) | Submission to gateway (ms) | Gateway to region (ms) | Trimmed on admission tick |
| --- | ---: | ---: | ---: | ---: | --- |
| Projected 42 | 233.3 | 236.099 | 162.249–168.249 | 10.324 | yes |
| Projected 57 | 233.3 | 237.281 | 160.565–166.565 | 24.601 | yes |
| Control 14 | 233.3 | 236.447 | 159.695–165.695 | 18.057 | yes |
| Control 36 | 233.3 | 235.763 | 173.050–179.050 | 12.130 | yes |
| Control 64 | 266.7 | 270.452 | 187.961–193.961 | 19.883 | no |
| Control 87 | 233.3 | 99.165 | 36.549–42.549 | 5.718 | yes |
| Control 99 | 266.7 | 278.273 | 169.217–175.217 | 33.195 | no |

For six expirations the complete repeated request left Chromium
30.368–52.754 ms before gateway forwarding. The original packets
had no observed ACK and the repeats were acknowledged. For three
accepted actions with repeated bytes, the gateway had already
forwarded the request at least 66.15 ms before the repeat. Its
original packet had an observed ACK in each case.

Control 87 had an acknowledged original packet and no repeat.
Gateway A had completed capture 3345 when the request arrived.
Region receive on tick 3347 preceded trimming of view 3340 in
the world phase. Its seven simulation steps took only 98.316 ms
between the two capture stamps. The 200 ms history window uses
simulation time, so that lookup correctly rejected the view.
Inspect the release clock and regional processing before assigning
the compressed interval to a particular cause. The timed pair
also reverses the earlier ordering of expiration counts.

### Tick release and regional catch-up

Repeat the timed S5 pair with the same options, first control and then
projected. The shared clock samples monotonic time around the Unix
timestamps that bracket each atomic tick file replacement. For each
published tick the deadline is the start of the clock plus the number
of steps since tick 100 divided by 30 Hz. A jump releases all intervening
steps together. The clock audit checks that all brackets admit a common
origin and that A's empty inbox poll and capture respect this ordering.

Use the same offline channel audit on both cells in
`bench/out/agent-roadmap/regional-quinn-sender/tick-release-ckMIBu`.
In the replay's `summary.shooter`, compare `fastest_seven_steps` across
all captures with `fastest_seven_during_play` from the first view through
the last ordinary lookup, including rejected attempts. These are sliding
windows. A window need not correspond to a request. Each timed request
also has its own `decision.window`. Subtracting elapsed capture time from
the release interval bounds the decrease in delay after publication.

| Run and scope | Ticks | Release interval (ms) | Capture interval (ms) | Delay decrease (ms) |
| --- | --- | ---: | ---: | ---: |
| Control, whole run | 834–841 | 232.148–233.778 | 167.965 | 64.183–65.813 |
| Control, play | 3094–3101 | 232.654–234.107 | 206.106 | 26.548–28.001 |
| Projected, whole run and play | 2774–2781 | 232.421–233.497 | 55.819 | 176.602–177.678 |

Both runs recovered revision 97 with 435 score observations apiece.
All 3,599 control and 3,693 projected captures had individual releases.
The fastest control interval preceded shooting. In the projected run,
A finished its empty poll for tick 2774 within 2.505 ms of publication.
Another 637.774 ms elapsed before the capture. The delay therefore grew
inside the regional step. The traces do not separate scheduling, logging,
I/O and world processing there. Other local verification jobs overlapped
the run. This pair cannot attribute that pause to projection.

The only expiration in 193 requests was projected sequence 86, much
later at ticks 3396–3403. Its request range was sent again after
127.990 ms. Captures spanned 242.448 ms against 233.249–235.427 ms
between releases. This lookup did not occur during the fast catch-up.
The earlier control 87 lacks release samples, so its cause remains open.

### History publication during play

Repeat the projected timed S5 cell with `osage_update_stages` enabled
on A. Use the same command and `TMPDIR=/var/tmp`. No other build, audit
or test was launched by the runner during acquisition. The host was
shared. Replay with the independent channel audit above. The local
result is in
`bench/out/agent-roadmap/regional-quinn-sender/history-stages-N3A7zZ/projected/webtransport/verified.json`.
All 435 score observations matched and the recovered revision was 97.

| Empty poll return to capture | Samples | Median (ms) | p95 (ms) | Max (ms) | Over 1/30 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Whole run | 3,640 | 5.270 | 8.477 | 302.807 | 10 |
| First view to last decision, ticks 1405–3580 | 2,176 | 5.262 | 8.587 | 109.685 | 7 |

At tick 2685, the longest such interval in play, the file sync took
106.305 ms and the directory sync 1.528 ms. Captures 2685 to 2692
spanned 124.409 ms against releases 232.415–233.746 ms apart.
At tick 3587, after ordinary play, the two sync intervals accounted
for 299.497 ms. The longest stage in each of the ten overruns was
file sync (seven) or directory sync (three). These wall intervals
include scheduling delays. The earlier 637.774 ms event lacks these
stamps. Keep both durability barriers intact.

None of the ten ticks overlapped any of the 99 inclusive view-to-decision
windows. The three expirations (45, 65 and 68) had full request ranges
sent again after 134.799, 113.696 and 122.304 ms respectively. Their
capture intervals were 231.547, 235.883 and 270.123 ms. A later
decision can still see the effects of earlier backlog. Check the
post-release lag at each endpoint before inferring an effect on expiry.

### Backlog at request endpoints

Replay the three release-instrumented cells into `lag.json`. For each
request use `decision.window.view_lag_us` and `decision_lag_us` from
the same process. Count a repeat when the entire original game-stream
range was sent again before the reply within the audit clock allowance.
A unique candidate with no repeated portion is a single send. Each cell
also has one ambiguous candidate set, excluded from the two groups.
There were no partial repeats.

| Cell | Single sends | Max view / decision lag upper bounds (ms) | Repeats | Max view / decision lag upper bounds (ms) | Expired repeats |
| --- | ---: | --- | ---: | --- | ---: |
| Tick release control | 92 | 12.818 / 13.153 | 3 | 11.378 / 9.834 | 0 |
| Tick release projected | 90 | 85.898 / 27.991 | 6 | 20.557 / 24.381 | 1 |
| History stages projected | 92 | 28.704 / 30.653 | 6 | 10.257 / 12.703 | 3 |

Of 292 attempts, two views retained more than one period of regional
delay. In the first projected cell, sequence 61 used tick 2797 after
the pause at 2774. Delay fell from 85.566–85.898 ms to 9.095–9.724 ms.
Sequence 90 fell from 73.887–74.677 ms to 18.825–19.809 ms. Both
single sends survived. In the history stages cell, eight overruns had
a later view and every such next view was captured within 13.329 ms
of release. Two overruns shared the same next view. The remaining two
occurred after ordinary play. All four expirations followed repeat
sends. Only a subset of repeats expired, so compare view age before
submission and the time remaining at the repeat across those 15 cases.

### Last eligible poll for a repeated request

Replay the same three cells with the timed channel audit into
`deadlines.json`. Read `summary.shooter.requests[].decision.repeat_deadline`.
For a view discarded on tick T, the last eligible regional receive is on
T−1. Tick T drains its inbox before trimming history and looking up the
action. Verify both logical ages against the 200 ms window. Bound the
trim between the end of T's empty poll and its history capture. The
last eligible poll has its own before and after stamps. Retain the
±3 ms browser-to-host clock allowance. The repeat time is the first
instant when the browser has sent the entire original byte range again.

| Expired request | View age at submission (ms) | Submit to repeat (ms) | Repeat to last eligible poll (ms) | Repeat to trim (ms) | Gateway late by (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tick release projected 86 | 58.718–64.718 | 127.539 | 0.727–6.730 | 34.960–56.191 | 30.256–30.259 |
| History stages 45 | 43.704–49.704 | 134.483 | 9.195–15.196 | 42.866–53.360 | 28.454–28.455 |
| History stages 65 | 51.974–57.974 | 113.229 | 26.130–32.130 | 58.851–70.680 | 11.491 |
| History stages 68 | 72.690–78.690 | 121.921 | −3.883–2.118 | 30.111–40.721 | 45.079–45.080 |

All four complete repeats preceded trimming. For three, the last
eligible poll was still ahead at repeat time. For sequence 68 the
clock bounds overlap. In every case gateway ingress came after that
poll, before any gateway-to-region queueing could affect the outcome.
The browser observed ACK coverage of the repeated range and no ACK
for the original packet. This does not identify which copy arrived.

For the other 11 repeats gateway ingress preceded the complete
repeat by at least 67.034 ms and the browser observed an ACK for
each original. All 11 first repeats were PTO probes. The oldest
successful view at submission was 95.657–101.657 ms old (tick release
projected 26). An age threshold alone would discard valid requests.
Three expirations first repeated on PTO and one on loss detection.
Keep the browser transport defaults and the simulation deadline.

### Independent copy timing and cost

Replay the same three cells to `budget.json`. Use
`summary.shooter.copy_budget`. In each cell select unique request
matches without observed repeated byte ranges. Exclude the deliberate
duplicate control. For each of those single sends bound submission to
regional queue insertion by the two gateway timestamps around the send.
Apply the browser clock allowance separately to that sample and to the
missed request's submission-to-poll interval. This deliberately allows
opposite clock errors. Subtract the latest enqueue from the earliest
poll and conversely. A copy launched strictly before the smallest
lower bound would precede the poll for every sampled delay in that cell.

| Missed request | Single sends | Submit to poll (ms) | Launch margin across samples (ms) | Before at 2 steps | Before at 3 steps |
| --- | ---: | ---: | ---: | ---: | ---: |
| Tick release projected 86 | 90 | 128.266–134.269 | 74.921–106.089 | 90 | 0 |
| History stages 45 | 92 | 143.678–149.679 | 89.975–121.761 | 92 | 44 |
| History stages 65 | 92 | 139.359–145.359 | 85.656–117.441 | 92 | 26 |
| History stages 68 | 92 | 118.038–124.039 | 64.335–96.121 | 78 | 0 |

All 366 comparisons precede the poll at one 30 Hz step. At two
steps, 14 overlap. At four steps all are late. The 92 control
single sends have no expiration to match. These comparisons reuse
observations. They give no independent loss probability or guarantee
that a changed arrival would preserve geometry or score.

Charge one more identical framed action per logical attempt still
awaiting a reply at the timer. Count a tie as pending. The 54–64 byte
frames exclude transport overhead, replies and the three extra sets of
deliberate test duplicates. At one and two steps all 292 attempts were
pending (18,198 additional bytes). At three steps 243 remained (15,102
bytes). At four steps 55 remained (3,430 bytes). All four expirations
were pending at each timer. Waiting for replies therefore saved no
frames at the only tested positive delay covering every sample.

The [browser probe](../../../../ville-paris/visit/route/check-tag-wire.mjs)
checks matching replies for a repeated envelope and the same Paris
operation under another request ID. Each cell has one such control.
The [store test](../../../world/src/tag/store/tests.rs) races two regional
commits after both find no previous outcome, for both a tag and an
expired view. Reopen the store and require one retained answer and one
revision only for the tag. This property belongs to the Paris operation.

The [protocol](../../../../../spec/README.md) excludes automatic action
replay. A second write on the ordered game stream cannot bypass a gap
in its prefix. WebTransport currently accepts only intents as client
datagrams. Keep ordinary action delivery unchanged. A useful separate
measurement would send inert sequence markers through a test-only
independent path and measure correlated delays and actual extra bytes
without executing a second action.

### Inert datagrams on the shooter connection

Add `--score-markers` to a timed WebTransport cell with
`--score-shooter-clock`. The probe waits until at least one nominal
30 Hz step after each submission. It writes one datagram on the
original shooter's SDK link, using the test page's access to the
compiled link object. No public SDK method or protocol change is
needed. The payload matches the original framed action length. An
unknown length-delimited protobuf field carries the sequence and
padding. Decode the marker before sending and require an empty
ClientMessage variant. The server accepts only Intent datagrams.
The first deliberately repeated operation gets one marker. The
deliberately stale control gets a separate marker after ordinary play.

Replay each directory with the independent channel audit and
`--shooter-clock`. Inspect `summary.shooter.markers` and
`stale_marker`. Require exactly one Chromium MESSAGE frame in the
submission window for each marker, after its timer within the clock
allowance. Match the datagram length including the one-byte WebTransport
context and the application packet number to Quinn on the same connection.
Match unique original action packets by packet number and game stream
offsets. A missing Quinn receipt with a browser ACK is inconsistent.
Leave ambiguous original candidates unresolved. The sequence identifies
the browser submission. Quinn traces lengths and packet numbers without
decoding the marker payload.

The time from Quinn's datagram trace to the last eligible inbox poll
measures the remaining host time before dispatch, decoding and queueing
would have to finish. A negative margin already misses that poll.
The datagrams never enter the action queue. Timings include tracing
and the additional traffic can change the loss sequence.

#### S5 marker observations on 2026-12-15

Run projected then control. Local replays are under
`bench/out/agent-roadmap/regional-quinn-sender/marker-KcRqd7/{projected,control}/webtransport/replay.json`.
The first projected audit stopped after recording the stale marker
as an extra submission. The offline replay matches that marker to
its own control. Both the channel and Quinn sender audits then ran
from the saved inputs. Use the replay for the projected cell because
its original runner receipt is incomplete. The control finished live
and both its receipts reproduced byte for byte. Each run matched
435 score observations and recovered revision 97.

| Run | Attempts | Both packets observed | Original only | Marker only | Original ambiguous | Markers before final poll |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Projected | 100 | 95 | 0 | 4 | 1 | 99 |
| Control | 98 | 94 | 1 | 2 | 1 | 96 |

Both ambiguous originals were deliberate duplicate controls with a
received marker. The stale controls are outside the table. All 197
observed ordinary markers had ACK coverage. Control 51 lacked both
a receipt and an ACK for its marker. Its action succeeded. The two
late markers (projected 58 and control 85) followed successful actions
and missed the final poll by 20.669 and 10.786 ms respectively.

The six expired attempts lacked both an original packet receipt and
its ACK. Their marker margins in ms were 59.731, 49.912, 36.305 and
59.223 for projected 3, 6, 20 and 32, then 51.961 and 64.280 for
control 7 and 38 (lower endpoints). The browser timers ran 33.5–44.2 ms
after submission. Ordinary markers added 12,342 application bytes and
198 context bytes, excluding QUIC framing, packet overhead and ACKs.

For pairs with both receipts, take the midpoint of each packet's
`original_transit_ms` and `transit_ms` interval. Median original and
marker transit times were 39.734 and 40.791 ms projected, then 41.515
and 41.777 ms control. Pearson correlations were 0.165 and −0.023.
The midpoint estimates share clock and logging uncertainty. Six missing
originals with no simultaneous marker miss provide limited evidence
about joint loss. The runs do not establish independence or measure
delivery to a world handler. Preserve the ordinary action path.

#### Dispatch cost on the same connection

Use `dispatch.json` from the updated replay. For each unambiguous original
with no repeated byte range or deliberate duplicate, start at Quinn's
last matching STREAM receipt in that packet. Bound queue insertion by
the gateway timestamps around the regional send. Cap the upper bound
at regional receipt in case the receiver ran before send returned.
The 95 samples per cell span 38–544 µs projected and 52–1,548 µs control.

Subtract the largest end and smallest start in that cell from the
marker margin's lower and upper endpoints respectively. Of 198 markers,
194 remain strictly early, two remain late and one has no receipt.
Projected 92 moves from 525 µs early to an unresolved −19 to 487 µs.
All six expirations retain positive modeled margins, at least 35.761 ms
projected and 50.413 ms control. This is a sensitivity calculation
using actual reliable dispatch times. It excludes any extra work
for a new message path. Keep transport receipt and modeled admission
separate. A second network seed would test sensitivity to the particular
packet loss sequence.

### Counterbalanced S5 marker comparison

Use two new output directories. Run the same 96-round independent
WebTransport trial with four background players, tick grouping, Quinn
sender tracing, shooter clocks and inert markers. In the first directory
use `--seed 73` for `control`, then `projected`. In the second directory
use `--seed 42` for `projected`, then `control`. Add
`--score-project-target` only for the two projected visits. Keep
the visits serial. Omitting the seed leaves S5 at 42.

```sh
python3 worlds/ville-paris/check-score-channel.py "$FIRST" --compare-markers "$SECOND"
```

The comparator requires four complete live receipts. The earlier
projected run with a recovered offline audit is excluded. It checks
before and after netem settings on all three queues, including the
2% random loss on WebTransport, 40 ms delay with 10 ms jitter and
the content rate. It checks the paired seeds, reversed projection
order, non-overlapping admission windows, common server, SDK, probe,
browser and course. Each scored channel, shooter timeline and Quinn
sender receipt is replayed from its inputs.

Count the deliberately ambiguous original separately. A marker can
still be timed for that attempt. Keep a missing marker separate from a
late one. `modeled` applies the extrema of each cell's own observed
dispatch brackets. `expired_modeled` restricts the same calculation
to attempts refused because their views expired. The extra stale
control and the subsequent outage are outside all ordinary counts.

#### Four complete visits on 2026-12-15

The first pair is under
`bench/out/agent-roadmap/regional-quinn-sender/marker73-trV8ub`.
The second pair and `comparison.json` are under
`bench/out/agent-roadmap/regional-quinn-sender/marker42-oSk5qD`.
All four visits matched 435 score observations and recovered revision 97.

| Seed and run | Attempts | Early | Late | Missing | Expired | Expired with early marker |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 73 control | 97 | 93 | 0 | 4 | 1 | 1 |
| 73 projected | 97 | 96 | 0 | 1 | 1 | 1 |
| 42 projected | 97 | 93 | 1 | 3 | 1 | 1 |
| 42 control | 101 | 99 | 1 | 1 | 5 | 4 |
| Total | 392 | 381 | 2 | 9 | 8 | 7 |

Applying each visit's measured dispatch bounds left all classifications
unchanged. Among 388 unambiguous original packets, 372 pairs had both
receipts, nine had only the original and seven only the marker. Four
deliberate duplicate controls lacked a unique original packet match.
The 392 markers cost 24,830 bytes including the WebTransport context.
The WebTransport queue recorded 959, 985, 960 and 926 drops across
all sockets in run order. The sample cannot establish independent loss.

#### Expiration with an intact original

Seed 42 control sequence 25 used tick 1885. The gateway finished the
complete display 0.6 ms after history capture. The SDK callback that
completed the view came 141.618–147.618 ms after capture. Submission
followed just 4 ms later. The original request was acknowledged and
had no repeat. Regional queue insertion missed tick 1891's final poll
by 4.466–4.468 ms. The marker missed by 31.368–31.369 ms before
dispatch. Seven simulation steps took 233.179 ms between captures.

On the shooter's game stream, Chromium received [430950,431288) at
1797371943227 ms while [430612,430950) was missing. Quinn constructed
that earlier range again in packet 1870. Chromium observed the range
at 1797371943320 ms, 93 ms after the following bytes. The browser
recorded the complete view callback at 1797371943322.6 ms. These
observations locate an ordered stream gap near the callback. Binding
the view to its exact stream offsets requires a separate frame trace.
An earlier upstream marker alone would leave this downstream delay.

### Reliable display delivery at the shooter

Add `--score-views` to a timed shooter cell. The shooter retains the
last public display change for the actor, target, gate and regional
completion marker when the SDK first assembles a complete tick. Only
selected views are exported. The recorded payload is the SDK's
re-encoding of a decoded change. Use the SDK frame boundaries on
game stream 4. Unlike the independent score stream, this direction
has no WebTransport header before the first game byte.

Replay with `check-score-channel.py CELL/webtransport independent --shooter-clock`.
Each ordinary attempt, including an expired submission, has a
`summary.shooter.requests[].delivery` entry. Require four distinct
entities at the selected tick, the original actor and target IDs, the
same component type, valid frame sizes and the three selected positions.
Use the last callback to reproduce the age of the view at submission.
The deliberately stale control names a different tick and is excluded.

Match each offset range on the shooter's Quinn handle to authenticated
Chromium STREAM intervals. Mark the view complete when every required
range has arrived. Its readable time is when all bytes from zero through
the final frame are contiguous. Only the difference between those two
times counts as a prefix wait. During a wait, identify the first missing
byte at completion and check its eventual arrival and sender coverage.
That byte can arrive before another gap closes. A repeated range is
evidence of another send, without identifying which copy was received.
Bound the remaining time from the callback to the final eligible poll
using the browser clock allowance. These measurements end at SDK
delivery and do not measure screen presentation.

#### Selected display frames on 2026-12-15

Run the control with markers and view tracing on S5 seeds 42 and 73.
The local independent replays are in `control/webtransport/verified-views.json`
under `bench/out/agent-roadmap/regional-quinn-sender/views42-4DJfBV` and
`views73-IXlSxR`. Both reproduced all previously recorded fields, 435
score observations and revision 97. The seed 42 replay adds the first
gap and capture-to-send detail to the original live analysis.

| Seed | Selected views | Prefix waits | Maximum wait (ms) | Median capture to callback with / without wait (ms) | Expirations with / without wait |
| --- | ---: | ---: | ---: | ---: | ---: |
| 42 | 97 | 9 | 14 | 46.836 / 44.421 | 0 / 1 |
| 73 | 98 | 8 | 25 | 44.074 / 44.626 | 0 / 2 |

The medians use the midpoint of the browser clock bounds. For all
17 waits the first gap preceded the earliest of the four display
changes. Quinn sent the missing byte more than once in 12 cases.
At least 127.667 ms remained from the callback to the last eligible
poll for every delayed view. The three expired requests had no prefix
wait and no observed original request packet at Quinn. These runs
cannot recover the unrecorded frame offsets for sequence 25 in the
earlier marker-only trial.

The oldest selected view in these runs was seed 42 sequence 2.
Its callback followed capture by 91.481–97.481 ms. Tick 1334 completed
regional display assembly and installation 3.218 ms after capture.
The first matching Quinn STREAM construction followed another
45.211 ms later. All four ranges were available together. This interval
warrants inspecting regional publication, writer queueing and transport
scheduling before changing the display format.

### From display installation to STREAM construction

The earlier two view traces contain Quinn events but no display writer
stamps. In the 45.211 ms interval on seed 42 sequence 2, the shooter's
Quinn handle logged five congestion blocks and no pacing block. The
last received ACK preceded the first matching STREAM construction by
201 µs. A connection can have other work queued, so those events alone
cannot date the write of the selected display.

Add `--score-view-stages` to a control trial with both `--score-views`
and `--score-markers`. The probe retains `paris.tag_player/1` as the
primary public trace and enables `OSAGE_TRACE_PUBLIC_CHANGE=paris.tag_display/1`
in region A. The extra trace matches full changes. Keep the primary
component for entry snapshots and the independent writer. The gateway
collects public FIFO timestamps under the router lock and emits them
after releasing it. Both endpoints still serve the same game messages.

In the independent channel replay, inspect each request's
`delivery.publication` in first construction order. Match tick, entity
and component digest to one regional publication and one shooter
enqueue. Check the batch fingerprint, the writer's game stream offsets
and the entire framed payload digest. Split elapsed time at these
observations, all on the same host clock.

| Interval key | Start | End |
| --- | --- | --- |
| display_to_publish | Complete display installed | Regional send entry |
| publish_to_gateway | Regional send entry | Router receive stamp |
| gateway_lock | Router receive stamp | Fingerprint computed and lock acquired |
| fanout | Lock acquired | Shooter FIFO send entry |
| enqueue_to_dequeue | Shooter FIFO send entry | Writer dequeue |
| dequeue_to_write | Writer dequeue | Stream write entry |
| write_to_construct | Stream write entry | First construction of matching STREAM bytes |

The send and enqueue intervals can overlap the consumer's work.
Use entry stamps for the additive split. Report stream write duration
separately. A negative `return_to_construct_us` means construction
started before the writer observed return. Count congestion and pacing
signals and received ACKs after write return through first construction
only on the shooter's connection. This interval excludes the network
flight to Chromium. Count each view once when analyzing the first
construction, even when several display changes share a packet.

#### Instrumented control on 2026-12-15

The S5 seed 42 control used the same four moving readers and
96-round course. Its 98 submissions included two expirations.
All 392 display changes matched the region, router and original game
writer. The replay matched the live channel receipt byte for byte,
including 435 score observations and recovered revision 97. The local
copy is in
`bench/out/agent-roadmap/regional-quinn-sender/display-stages-7b0Jnf/control/webtransport/verified.json`.

Take the first construction per selected view. The median below is the
mean of the middle two observations and p95 uses nearest rank. Individual
columns need not add because percentiles are computed independently.

| Interval (µs) | Median | p95 | Max |
| --- | ---: | ---: | ---: |
| Installation to publication | 390.5 | 813 | 1,284 |
| Publication to gateway | 358 | 908 | 1,029 |
| Fingerprint and lock | 12 | 24 | 60 |
| Fanout before shooter | 4 | 7 | 9 |
| Enqueue to writer | 53 | 630 | 827 |
| Dequeue to write entry | 5 | 11 | 28 |
| Write call | 58 | 407 | 563 |
| Write return to construction | 1,205 | 29,617 | 72,777 |
| Installation to construction | 2,601 | 30,984 | 74,023 |

For sequence 45 the first matching change was the actor. The first
1,196 µs elapsed before write entry, the write took 50 µs and the
next 72,777 µs elapsed before construction. Quinn reported 20
congestion blocks during the latter interval and received an ACK
124 µs before construction. The newly acknowledged packet 4690 held
both STREAM and DATAGRAM data. Sequence 45 succeeded. Expirations
72 and 97 had installation-to-construction times of 0.588 and
26.354 ms respectively.

All 44 intervals longer than 5 ms included a congestion block after
write return and an ACK within 319 µs of construction. Inspect the
last such ACK with the sender audit's `first_payload_acks` restricted
to the original A handle. Newly acknowledged payloads included both
kinds in 35 windows, only STREAM in six, only DATAGRAM in two and
neither in one. No first-construction window showed a pacing block.
These connection-level signals do not quantify how much delay would
remain with different state traffic. This trace adds work to each
display publication. It cannot retroactively split the older 45.211 ms
sample or establish an improvement on an untraced build.

### Shooter projection and post-write waits

Use two separate output directories named `control` and `projected` under
one root. Run the same instrumented S5 trial in each, in that order.
Pass these options to `worlds/ville-paris/check-tag-wire.py` after the
manifest, server, credential issuer and output directory.

```sh
--regional --bridge-100m --score-rounds 96 --score-background-players 4 \
--score-channel independent --transports webtransport --score-tick-group \
--score-quinn-sender-trace --score-shooter-clock --score-markers --seed 42 \
--score-views --score-view-stages
```

Append `--score-project-shooter` only in the second run. Reader a offers
the existing transform projection capability on both admissions. Reader b
and the other five readers keep their original capabilities. The reliable
display components, history window and action path stay the same. A marked
change carries an extra protobuf flag and can replace a matching volatile
transform. This changes reliable framing and the SDK's work as well as
volatile traffic. Measure both rates.

Run `python3 worlds/ville-paris/check-score-channel.py ROOT --compare-shooter`.
The audit checks the live queues, pinned inputs, browser modules, session
generations and saved channel, shooter and sender receipts. Use only the
original shooter socket during the ordinary play window. Compare re-encoded
State message bytes per second with the independently bounded HTTP datagram
payload rate from NetLog. They count different headers and sampling edges.
Use the first constructed change among the four required frames per attempt,
including expirations. Report signed intervals from write return, nearest-rank
quantiles and counts strictly above 5 ms. An isolated control-first pair
cannot distinguish run order or varying packet loss from projection effects.

#### Shooter projection observations on 2026-12-15

An initial control reached 96 committed actions but timed out after
3 seconds in restore. Exclude that incomplete visit. The next control
and projected visit both recovered revision 97 with 435 verified score
observations each. Replay matched all 796 display changes across the
199 ordinary attempts. The projected reader applied all 6,798 marked
changes during the scoring window.

| Original shooter connection | Control | Projected |
| --- | ---: | ---: |
| Window (s) | 76.846 | 75.426 |
| SDK State bytes/s | 11,776.27 | 6,904.41 |
| NetLog DATAGRAM payload bytes/s | 11,805.70 | 6,930.78–6,933.89 |
| Reliable bytes/s | 10,223.30 | 10,418.69 |
| Volatile transforms/s | 206.96 | 118.90 |
| Write return to first construction p50 (µs) | 2,054 | 828 |
| p95 (µs) | 35,337 | 27,733 |
| Maximum (µs) | 105,903 | 111,487 |
| Above 5 ms | 42/101 | 38/98 |
| Expired | 5/101 | 2/98 |

All 80 waits above 5 ms included congestion. The projected maximum
occurred on expired sequence 25. Control expirations 19, 61 and 93 had
post-write waits below 0.5 ms. Projection reduced observed State traffic
by 41.4% while reliable traffic rose 1.9%. The aggregate S5 queue dropped
1,387 of 70,357 packets and 1,470 of 74,601 respectively. The same seed
does not guarantee identical loss events. Repeat projected first with a
second seed before attributing any change in latency or expirations to
the lower State rate. Keep projection opt-in.

### Shooter projection in both orders

Keep the first pair and use a separate directory for the second. Run
`projected` before `control` with `--seed 43` in both commands. Keep
the other flags, course, server, SDK and browser unchanged. Replay
the raw inputs for all four visits with the first directory as the
positional argument.

```sh
python3 worlds/ville-paris/check-score-channel.py "$first" --compare-shooter-orders "$second"
```

Check chronological order and both queue snapshots for every visit.
Require distinct seeds across pairs and matching seeds within each pair.
In `shooter_pairs`, subtract the control from the projected treatment for
each seed, even when the projected visit ran first. Compute expiration
rates and the share above 5 ms over all ordinary attempts in each visit.
Express their differences in percentage points. Keep the two p95
differences separate because pooling would hide a reversal.

Read `cells[].expired_views` alongside those differences. Join the marker
to the request by sequence and expiration status. An unknown original
packet stays unknown. The enqueue time lies between gateway receipt and
the earlier of forward completion and region receipt. Subtract the last
eligible inbox poll interval using opposite endpoints. A positive lower
bound means the enqueue came after that poll. Preserve overlaps and
report lag reduction from the view's release through the decision tick
separately from network delays.

#### Four shooter visits on 2026-12-15

The local replay used `shooter-motion-2HkTBh` and `shooter-reverse-TZnDX1`
under `bench/out/agent-roadmap/regional-quinn-sender`. The latter contains
`orders.json`. Both original cells reproduced every field in the earlier
comparison. All four visits recovered revision 97, with 1,740 score
observations and 1,596 selected display frames across 399 attempts.

| Seed and reader a | State bytes/s | Reliable bytes/s | Post-write p95 (ms) | Max (ms) | Above 5 ms | Expired |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 control | 11,776.27 | 10,223.30 | 35.337 | 105.903 | 42/101 | 5/101 |
| 42 projected | 6,904.41 | 10,418.69 | 27.733 | 111.487 | 38/98 | 2/98 |
| 43 projected | 6,895.30 | 10,401.22 | 25.782 | 34.010 | 37/98 | 2/98 |
| 43 control | 11,773.84 | 10,240.11 | 32.242 | 130.562 | 37/102 | 6/102 |

Projection reduced State traffic by 41.4% in each pair. The independent
NetLog payload rates for seed 43 were 6,924.74 and 11,803.25 bytes/s in
run order. Post-write p95 fell by 7.604 and 6.460 ms respectively.
The maximum and the share above 5 ms moved in opposite directions
across seeds. Of 154 waits above 5 ms, 153 included congestion. Seed 43
projected sequence 64 waited 10.602 ms without a recorded congestion
block or ACK in that interval.

Every expired request entered the queue at least 4.292 ms after its
last eligible poll. Joining the expired sequences to the original
`shooter-clock.json` markers gives three groups.

* Seven had no observed original at Quinn. Complete copies were sent
  101.029–127.401 ms after the original. All seven modeled marker
  margins were positive.
* Seven had an observed original and negative modeled marker margins.
  Six took at least 149.685 ms from capture to complete view bytes.
  Seed 42 control sequence 19 instead lost at least 168.458 ms of
  wall-clock time to shrinking simulation lag.
* Seed 43 control sequence 1 had ambiguous packet identity. Its positive
  modeled marker margin cannot establish loss of the original.

The marker is diagnostic and the dispatch interval is modeled. These
observations do not establish which actions another delivery path would
have accepted. Keep projection optional. Before wider use, compare the
SDK transform selected at each draw against the same captured messages
without projection, especially when reliable displays lag volatile State.

### Shooter transform freshness at browser frames

Add `--score-draw-trace` to a projected shooter run above. The original
A session records replica lifetimes, State callbacks and display changes.
A requestAnimationFrame loop reads the actual SDK transforms during
ordinary scoring. Each sample stores the callback count, time and poses
in entity iteration order. This measures a browser frame opportunity.
The score probe does not draw the full district or measure presentation.

```sh
node --test worlds/ville-paris/test-shooter-draws.mjs
node worlds/ville-paris/check-shooter-draws.mjs "$OUT/webtransport"
```

Use the channel receipt to check the original session, counters and
input hashes. Compare every projected pose byte with Chromium and
require a matching transform in gateway selection for each omission
on a received State. Verify the marked display even when it arrives
after the State. A trailing certificate can validate an omitted value
after measurement ends. It never advances an earlier draw.

The comparison world consumes the same session and callback order.
Disable projection and replace only received State messages with their
full pre-filter selections. A lost State stays lost. Tick floors and
snapshot refreshes run through the same SDK in both worlds. `lateState`
counts restored values already behind the projected world at arrival.
`lateDisplay` counts restored values whose matching display had not yet
arrived. `displayBehindState` counts accepted display transforms already
older than the comparison replica. `older` and `newer` compare ticks at
each entity sample independently of pose equality. Measure Euclidean
translation distance among changed transforms with both positions
present. Keep the per-sample differences in `draw-replay.json`.

A replay cannot predict the schedule or losses of larger datagrams.
The frame trace adds work, so keep these runs separate from the
post-write latency comparison.

#### Draw replay observations on 2026-12-15 UTC

The local captures are under `bench/out/agent-roadmap/regional-quinn-sender`
in `draws-dYzx9B` and `draws43-59aUSB`, each at `projected/webtransport`.
The first used a standalone replay after capture. The second also ran
the replay inside the trial and kept trailing certificates. Independent
replay of that capture reproduced the saved result. Both visits accepted
96 ordinary actions and recovered revision 97.

| Measure | Seed 42 | Seed 43 |
| --- | ---: | ---: |
| Chromium frame samples | 4,573 | 4,542 |
| Matching projected SDK reads | 36,584 | 36,336 |
| Restored transforms in the scoring window | 6,732 | 6,675 |
| State received before matching display | 5,673 | 5,656 |
| State already behind projected tick | 12 | 8 |
| Display accepted behind full State tick | 1,201 | 1,168 |
| Frames with a different value | 1,096 | 1,111 |
| Different values, older / newer projected tick | 1,784 / 300 | 1,758 / 292 |
| Maximum tick deficit / lead | 6 / 2 | 7 / 2 |
| Translation difference among changed values, p95 / max (cm) | 16.0 / 32.0 | 16.0 / 37.3 |

All changed values belonged to moving remote walkers 1260 and 1261.
Target 1259 had tick differences but identical poses at every sample.
No projected transform moved backwards in tick order. A reliable
display can still trail an omitted update, while a lost or late State
can leave the full comparison world behind. A seven-tick difference
is a sample age difference, not a measured wall-clock wait.

Keep projection optional. Test retaining changed transforms while
omitting exact repeats only. Include a lost first change followed by
an identical repeat and an older out-of-order datagram. Check both
draw values and late updates admitted by each replica.

### Omitting identical transforms only

Replay the two [draw captures](#draw-replay-observations-on-2026-12-15-utc)
with the same Node command and inspect `repeats`. A third SDK world
uses the previous server selection at tick T−1 for the same entity.
Compare all Transform bytes, including rotation and scale. Restore a
changed value in State and clear its reliable projection flag. Only
a certified byte-identical repeat can keep the flag and remain absent
from State. Preserve arrival order, losses and the original frame
boundaries. Selection includes packets that never reached the browser.

Count the encoded State bytes for received callbacks during scoring,
excluding transport headers. Compare SDK acceptance for each transform
carried by both the candidate and the full reference. Log the tick
floor of the rejecting replica in `lateUpdates`. The comparison
includes callbacks after the final frame through the scoring boundary.

#### Repeat results on 2026-12-16

| Measure | Seed 42 | Seed 43 |
| --- | ---: | ---: |
| Full State bytes | 898,180 | 890,488 |
| State bytes retaining changes | 781,232 | 774,528 |
| Restored changes / omitted repeats | 4,483 / 2,249 | 4,445 / 2,230 |
| Repeats from stationary target 1259 | 2,244 | 2,225 |
| Samples with older / newer tick | 836 / 301 | 855 / 306 |
| Different pose values | 0 / 36,584 | 0 / 36,336 |
| Additional late State acceptances / rejections | 0 / 0 | 0 / 0 |

The original projected replay fields matched both saved receipts.
The roughly 13% byte reduction depends almost entirely on the stationary
target. The two captures contain only ten omitted repeats on other
entities. They provide little coverage of a walker stopping after a loss.

A deterministic [SDK fixture](../../../../ville-paris/test-shooter-draws.mjs)
starts at tick 1. State 3 changes the pose and is lost. State 4 repeats
that pose and arrives before State 2. Reliable displays 2 through 4
arrive later. The full replica accepts 4 and rejects 2. The candidate
has omitted 4, so it displays 1 and then accepts 2. Two sampled frames
differ before display 4 restores agreement. A second fixture delivers
the reliable repeat early and the candidate rejects a State accepted
by the reference. Keep ordinary publication. A successful comparison
must preserve the value and tick even if a prior packet is missing.

### Independent State compression

Run the [draw replay](#shooter-transform-freshness-at-browser-frames) on
the same two captures and inspect `codec`. Pack the complete selection
at each received State callback with the [transform layouts](https://github.com/smichea/osage/blob/main/knowledge/algorithms/state-transform-layouts.md).
Each packet stands alone. Account for the layout byte, the packet marker
and all nested lengths. An unprofitable packet keeps its original bytes.
The length prefix in the gateway trace is only for file framing.

Require the SDK serialization of each gateway selection to match its
original bytes. After independent expansion compare the entire message
byte for byte. Feed the result to another SDK world and compare the
ordered events with the full reference. Check every pose and tick at
each captured frame, including after reordered deliveries. Count an
arrival as reordered if the receiver has seen a strictly higher tick.
Equal-tick copies remain eligible.

#### Offline results on 2026-12-16

| Received scoring window | Seed 42 | Seed 43 |
| --- | ---: | ---: |
| Packets shortened / received | 2,244 / 2,244 | 2,225 / 2,225 |
| Full selection bytes | 898,180 | 890,488 |
| Packed bytes | 485,588 | 481,448 |
| Reduction | 45.94% | 45.93% |
| Reordered packets | 23 | 20 |
| Accepted / ignored transforms | 15,624 / 161 | 15,509 / 140 |
| Matching frame reads | 36,584 | 36,336 |

All previous replay fields matched the stored results. See `codec.json`
beside each original local draw receipt. The [fixtures](../../../../ville-paris/test-shooter-draws.mjs)
also drop a changed packet, reverse two deliveries and duplicate the
newest packet. The decoded world accepts the newest transform twice
and ignores the older one.

These are modeled State payload sizes for this course. No new bytes
were sent over WebTransport. Actual packetization, server CPU cost,
browser decode cost and interoperability remain unmeasured. Keep the
wire format unchanged while checking an independent Rust implementation
against the same fixtures and gateway selections.

### Rust and JavaScript State layout comparison

Use the original projected draw cell as CELL. The Rust example reads
local fixture pairs on stdin. The Node runner supplies hex records to
keep the experiment outside the protocol. Set BIN to the release example.

```sh
cargo build --offline --release -p osage-proto --example state_layout_cost
BIN=target/release/examples/state_layout_cost
OSAGE_STATE_LAYOUT_BIN="$BIN" node --test worlds/ville-paris/test-shooter-draws.mjs
node worlds/ville-paris/check-state-layout-cost.mjs "$BIN" "$CELL" > "$CELL/layout-cost.json"
```

The [Rust encoder](https://github.com/smichea/osage/blob/main/crates/osage-proto/examples/state_layout_cost.rs)
copies candidate words by offset and checks its inverse against the
entire Transform. JavaScript compares fixed fragments. Both retain
the original datagram when a known-fields-only serialization differs
from the input. This also covers protobuf extensions that prost would
discard but the JavaScript runtime would ordinarily retain.

Compare the two packets byte for byte. Expand the JavaScript packet in
Rust and the Rust packet in JavaScript, the latter in reverse order.
Require both to recover the gateway bytes. Exercise all three layouts,
single-byte mutations at every position, literal fallback in a mixed
packet, an unknown envelope field, a noncanonical length, reordering,
a duplicate and four invalid compact values.

The [cost runner](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-state-layout-cost.mjs)
warms each implementation during verification. Time eleven whole-window
passes per direction, alternating which runs first. Exclude input
parsing, hex exchange, equality checks between runtimes and SDK world
application. Include the codec's protobuf parsing, validation,
allocation and serialization. Report medians of batch thread CPU time
divided by packet count. These are batch averages and cannot describe
the tail of individual packet times.

#### Cross-runtime observations on 2026-12-16

On Linux with a Core i5-1335U, rustc 1.99.0 release and Node 26.12.0,
both directions matched for 123 valid fixture packets and 4,469
captured selections. Both decoders rejected the four malformed
fixtures. The replay reproduced the previous byte totals, ordered
events and 72,920 frame samples. The local timing receipts are
`layout-cost.json` in the two draw capture cells.

| Median thread CPU per packet (µs) | Seed 42 | Seed 43 |
| --- | ---: | ---: |
| Rust encode | 3.864 | 3.940 |
| Rust decode | 3.609 | 3.704 |
| Node encode | 71.188 | 62.420 |
| Node decode | 41.671 | 42.750 |

These results cover two implementations on one shared host. Node
thread CPU excludes work done on background threads. This benchmark
does not measure browser frame latency or incremental cost over a
production path that already parses protobuf. Keep the experiment
offline until a browser replay compares complete decode and SDK
application with the ordinary State path.

### Chromium State replay

Use the release example from the [cross-runtime trial](#rust-and-javascript-state-layout-comparison).
Run the [browser replay](../../../../ville-paris/check-state-browser.mjs) on each projected draw cell, then reverse cell order and use a fresh browser for each second pass.

```sh
node worlds/ville-paris/check-state-browser.mjs "$BIN" "$CELL" > "$CELL/browser-normal.json"
node worlds/ville-paris/check-state-browser.mjs "$BIN" "$CELL" --reverse > "$CELL/browser-reverse.json"
```

Rebuild full State packets for all callbacks from admission, including
the pre-scoring history. Pass the original gateway bytes through the
Rust example. Deliver its actual output to Chromium after checking
the independent JavaScript encoding. Use a temporary profile, a
loopback server for SDK modules and an isolated page. Compare the
hashes of the protocol, World and session modules with the capture.
The observation data travel through the browser debugger.

Use a separate SDK world for each format, with projection disabled.
Keep non-State callbacks in place and use the exact same State delivery
order. The [direct reader](../../../../ville-paris/score-state-layouts.mjs)
parses once and fills the four-byte slots of a cloned template in the
decoded message. Outside timing, require equality of every expanded
packet, ordered SDK events and all entity poses at the original frame
offsets. The Node reference supplies the expected full poses. Its own
projected replay must first reproduce the original Chromium samples.

Warm both paths. Run twelve paired passes, alternating the first format.
The reverse run starts with packed packets in warmup and measurement.
Each pass begins with a fresh world. Time the State parse and
`World.apply` together using `performance.now()`. Other callbacks update
the world outside the timer. Count every State in the scoring window.
For each captured frame sum the times of State callbacks since the
previous frame and take the nearest-rank p95 over frames containing at
least one State. Include any callbacks after the last frame in per-packet
cost only. Report medians of pass averages and paired differences.

This is an accelerated replay of callback order. It does not render a
scene, recreate arrival intervals or measure live frame presentation.
Timers include scheduling interruptions and garbage collection.

#### Chromium results on 2026-12-16

Chromium 155.0.8059.84 on Linux, Core i5-1335U, loaded the same 76
module hashes in all four processes. Each order reproduced the
4,469 scoring packets, 31,133 accepted transforms and 72,920 pose
samples across both seeds. Each capture had 1,938 frames with State
arrivals and at most four packets before a frame. Seed 42 included
one additional packet after the final frame.

| Seed and first format | Ordinary µs/packet | Packed µs/packet | Paired delta µs/packet | Active frame p95 µs, ordinary / packed |
| --- | ---: | ---: | ---: | ---: |
| 42 ordinary | 15.01 | 18.13 | +2.13 | 25.0 / 27.5 |
| 43 ordinary | 23.58 | 20.77 | −0.53 | 55.0 / 45.0 |
| 43 packed | 21.22 | 22.98 | +2.38 | 45.0 / 52.5 |
| 42 packed | 15.74 | 19.30 | +4.16 | 32.5 / 37.5 |

Packed decoding and application took longer in 27 of 48 pairs.
The median paired difference was +2.03 µs/packet. Split by the first
format within each pair, the median was −4.84 µs across 24 ordinary-first
pairs and +8.25 µs across 24 packed-first pairs. Each process showed
this sign reversal. The experiment establishes equivalent SDK output
on these captures. It leaves incremental CPU cost uncertain. Measure
renderer thread time over complete passes with an ordinary-versus-
ordinary control before drawing a performance conclusion.

### Renderer thread CPU with matched controls

Use the same release example and the two draw captures. For each
batch size, run the two normal visits in seed order and the reversed
visits in the opposite order. Each invocation uses a fresh browser.

```sh
node worlds/ville-paris/check-state-browser.mjs "$BIN" "$CELL" --thread-cpu > "$CELL/thread-normal.json"
node worlds/ville-paris/check-state-browser.mjs "$BIN" "$CELL" --thread-cpu --reverse > "$CELL/thread-reverse.json"
node worlds/ville-paris/check-state-browser.mjs "$BIN" "$CELL" --thread-cpu --batch-four > "$CELL/batch4-normal.json"
node worlds/ville-paris/check-state-browser.mjs "$BIN" "$CELL" --thread-cpu --batch-four --reverse > "$CELL/batch4-reverse.json"
node worlds/ville-paris/state-thread-time.mjs "$CELL42"/{thread,batch4}-*.json "$CELL43"/{thread,batch4}-*.json
```

Check the original SDK event order and frame samples before timing.
Warm both paths twice. Use Chromium's Performance domain with
`timeDomain=threadTicks` and sample `ThreadTime` around a synchronous
renderer call. Each pass creates a new SDK world, parses all received
State packets from admission and applies all callbacks, including
predecoded non-State messages. Check the event count every time.
Do not sample individual packets or poses inside this clock window.

One block contains a trial pair and a control pair. The candidate slot
uses compressed packets in the trial and ordinary packets in the control.
The reference slot always uses ordinary packets. Match slot order
across the two pairs. Balance slot order and pair order independently
over twelve blocks and reverse both in the second process. Save the
raw clocks. For four-pass batches repeat the entire pass with a fresh
world four times inside each clock interval.

Divide each CPU interval by all State callbacks in that batch, including
the pre-scoring history. This allocates shared work and debugger
overhead across the packets. It differs from elapsed time around
individual scoring callbacks. Exclude CPU on other threads. Subtract
the reference slot from the candidate slot within each pair, then
subtract the control difference from the trial difference within the
same block. Take medians after subtraction. Compare the adjusted
difference with the median absolute difference between identical
passes. This control describes run-to-run variation without providing
a confidence interval.

#### Renderer CPU observations on 2026-12-16

Chromium 155.0.8059.84 on Linux, Core i5-1335U, completed eight fresh
processes across both orders, seeds and batch lengths. All receipts
matched the earlier Rust binary, browser modules and input traces.
The original one-pass receipts predate the optional batch field.
Reconstruction checks the event count against a single pass in that case.

| Per complete pass | Seed 42 | Seed 43 |
| --- | ---: | ---: |
| Callbacks from admission | 26,548 | 26,537 |
| State packets including pre-scoring history | 3,323 | 3,317 |
| SDK events | 42,594 | 42,579 |

| Median CPU in µs per State packet | One pass | Four passes |
| --- | ---: | ---: |
| Trial difference | +1.17 | +1.90 |
| Absolute control difference | 3.20 | 2.02 |
| Adjusted difference | +0.35 | +2.40 |
| Adjusted, ordinary first | +0.20 | +2.54 |
| Adjusted, candidate first | +0.64 | +1.65 |
| Positive adjusted blocks | 26/48 | 31/48 |

The pooled medians stayed positive in both orders. The four-pass
adjusted medians by process ranged from −0.60 to +4.27 µs per packet.
The control variation is comparable to the effect. Do not assign a
fixed decode cost or extrapolate a frame rate from these samples.
Keep the wire format unchanged. Check packet boundaries and reliable
fallback separately before interpreting payload savings as bandwidth
or latency gains.

### State packet replay

Build and check each projected WebTransport capture from the two renderer CPU runs.

```sh
cargo build --offline --release -p osage-server --example state_packet_replay
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL"
```

The server cuts full State first. Pack each complete datagram independently,
keeping the original bytes for stream fallback. On every seventeenth State
starting at zero, simulate refusal of even-numbered parts starting at zero.
After a successful send drop every nineteenth datagram, reverse surviving
parts within each callback and deliver each survivor twice on every 23rd
State. Apply the reliable remainder last. Counters restart per capture and cap.

Combined seeds 42 and 43 on 2026-12-16, 4,469 selected States. Full and
packed columns count sent datagram payload bytes before network loss.
Savings include the identical framed reliable bytes on both sides and exclude
transport headers. Split counts States producing multiple parts before refusal.

| Cap (B) | Split | Sent | Full (B) | Packed (B) | Reliable (B) | Saved | Dropped | Reversed groups |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 64 | 0 | 137 | 6987 | 3699 | 1792537 | 0.18% | 6 | 0 |
| 128 | 4469 | 17350 | 1908724 | 1128598 | 60280 | 39.62% | 912 | 4441 |
| 256 | 4469 | 8675 | 1794704 | 996631 | 61525 | 42.99% | 456 | 3764 |
| 384 | 4469 | 8675 | 1760770 | 985511 | 90990 | 41.87% | 456 | 3764 |
| 400 | 151 | 4357 | 1686135 | 912789 | 105173 | 43.17% | 229 | 125 |
| 1200 | 0 | 4206 | 1683223 | 910076 | 105971 | 43.21% | 221 | 0 |

At every cap SDK events, ticks, entity lists and 72,920 poses over 9,115
frame offsets matched under identical delivery. A lost datagram stays lost.
At 64 bytes 31,283 values went directly to the stream. Packing after the cut
cannot help them. These offline counters predict neither throughput nor latency.

### Packed prefixes and correlated loss

Use the same release binary and captures as [State packet replay](#state-packet-replay).

```sh
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL" --grouping
```

* **After** cuts using the production full size and then packs each part.
* **Before** greedily extends each part while its packed representation
  fits, including the marker and all length fields. The offline Rust example
  encodes every tentative prefix. The SDK independently verifies the cut.
  This quadratic reference implementation has no sender CPU budget claim.
* Both runs disable synthetic local refusals. Deliver oversized values over
  the framed stream in the same callback. Count sent payload and framed stream
  bytes before loss. Transport headers and retransmissions are excluded.
* **Callback bursts** drop one datagram per State when available for the
  first three callbacks in each block of 57 measured States. For zero-based
  block b and n datagrams, drop index floor(n × ((7b mod 19) + 0.5) / 19).
  This pairs exposure times while varying the relative fragment position.
* **Packet bursts** drop the first three of every 57 consecutive sent datagrams,
  including the initial burst and any partial final block. This holds the
  nominal loss rate near 5.26% and lets the affected callbacks change.
  Counters restart per capture. Both schedules are deterministic.

In a lossless control require every pose and per-entity transform tick to
match unsplit State at each recorded frame. With loss, count **stale** samples
whose accepted transform tick trails that reference, even if the value is
identical. Count **changed** samples by comparing serialized transforms.
**Peak** counts simultaneous stale entities in one frame.

Seeds 42 and 43 combined on 2026-12-16. All twelve lossless controls
matched over 72,920 samples each. C denotes callback bursts and P denotes
packet bursts. Stream bytes are included in total bytes. Drops count datagrams.

| Cap | Pack | Sent | Total B | Stream B | C drops | C stale | C changed | C peak | P drops | P stale | P changed | P peak |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 64 | after | 151 | 1796096 | 1792019 | 9 | 537 | 0 | 1 | 12 | 720 | 0 | 1 |
| 64 | before | 26965 | 1300007 | 0 | 239 | 622 | 382 | 3 | 1422 | 3838 | 2342 | 5 |
| 128 | after | 17876 | 1163672 | 0 | 239 | 968 | 591 | 3 | 945 | 3830 | 2336 | 7 |
| 128 | before | 9088 | 1031852 | 0 | 239 | 1794 | 1188 | 5 | 483 | 3877 | 2415 | 8 |
| 256 | after | 8938 | 1029752 | 0 | 239 | 1987 | 1200 | 5 | 474 | 4008 | 2457 | 8 |
| 256 | before | 4469 | 967036 | 0 | 239 | 3911 | 2380 | 8 | 239 | 3911 | 2380 | 8 |
| 384 | after | 8938 | 1034071 | 0 | 239 | 1998 | 1205 | 7 | 474 | 4040 | 2474 | 8 |
| 384 | before | 4469 | 967036 | 0 | 239 | 3911 | 2380 | 8 | 239 | 3911 | 2380 | 8 |
| 400 | after | 4620 | 969301 | 0 | 239 | 3622 | 2354 | 8 | 246 | 3777 | 2332 | 8 |
| 400 | before | 4469 | 967036 | 0 | 239 | 3911 | 2380 | 8 | 239 | 3911 | 2380 | 8 |
| 1200 | after | 4469 | 967036 | 0 | 239 | 3911 | 2380 | 8 | 239 | 3911 | 2380 | 8 |
| 1200 | before | 4469 | 967036 | 0 | 239 | 3911 | 2380 | 8 | 239 | 3911 | 2380 | 8 |

At 256 bytes packing before splitting halved sends and saved 6.09% of
payload. Under the same 239 fragment losses, stale samples rose from 1,987
to 3,911. At similar packet loss rates they fell from 4,008 to 3,911, with
eight simultaneous stale entities possible either way. Burst alignment
therefore matters. At 64 bytes production splitting put nearly everything
on the stream, whose delay this replay does not model. At 1,200 bytes the
boundaries already coincide. Keep the current sender unchanged pending
a sweep over burst offsets and durations.

### Burst phase sweep

Run the [packed prefix comparison](#packed-prefixes-and-correlated-loss)
with `--sweep` in place of `--grouping`. For each burst length L in 1, 2,
3 and 6 datagrams, try every starting offset in a period of 19L sent
datagrams. Bursts wrap across periods and the capture clips both ends.
This gives 228 schedules per configuration and exactly 1/19 loss over
all offsets of each length. A single offset can have a different rate.
These durations count packets. No wall-clock delivery times are simulated.

Results on 2026-12-16. Each cell shows **after / before** packing relative
to the split. Stale and affected frame counts use the nearest-rank 95th
percentile across offsets. Peak is the largest simultaneous stale count
in any frame at any offset. A stale tick need not imply a changed position.

| Seed | Cap | Burst | p95 stale samples | p95 affected frames | Peak |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | 128 | 1 | 2176 / 2177 | 1323 / 835 | 3 / 5 |
| 42 | 128 | 2 | 2120 / 2124 | 1059 / 801 | 5 / 8 |
| 42 | 128 | 3 | 2113 / 2175 | 817 / 672 | 7 / 8 |
| 42 | 128 | 6 | 2076 / 2056 | 716 / 618 | 8 / 8 |
| 42 | 256 | 1 | 2169 / 2194 | 866 / 646 | 5 / 8 |
| 42 | 256 | 2 | 2134 / 2123 | 859 / 594 | 8 / 8 |
| 42 | 256 | 3 | 2076 / 2059 | 654 / 539 | 8 / 8 |
| 42 | 256 | 6 | 2048 / 2060 | 605 / 515 | 8 / 8 |
| 43 | 128 | 1 | 2261 / 2169 | 1387 / 866 | 3 / 5 |
| 43 | 128 | 2 | 2196 / 2155 | 1110 / 759 | 5 / 8 |
| 43 | 128 | 3 | 2196 / 2139 | 878 / 712 | 7 / 8 |
| 43 | 128 | 6 | 2107 / 2071 | 769 / 671 | 8 / 8 |
| 43 | 256 | 1 | 2205 / 2279 | 919 / 695 | 5 / 8 |
| 43 | 256 | 2 | 2207 / 2084 | 886 / 581 | 8 / 8 |
| 43 | 256 | 3 | 2128 / 2114 | 707 / 628 | 8 / 8 |
| 43 | 256 | 6 | 2108 / 2082 | 690 / 576 | 8 / 8 |

The mean stale sample count is fixed by the [unique freshest datagram
invariant](../../../../../knowledge/algorithms/burst-phases.md). It was
1,924.95 of 36,584 samples on seed 42 and 1,910.32 of 36,336 on seed 43
at every cap and length for both policies. The small mean advantage suggested
by one offset disappears. For isolated drops, packed sizing concentrated
staleness into fewer frames at the 95th percentile on both captures, but
raised the simultaneous peak from three to five entities at 128 bytes and
five to eight at 256 bytes. Bursts of six reached eight in all configurations.
The production split remains unchanged.

### Transform count limits

Build the [packet replay example](#state-packet-replay) and run this command
on each of the two projected WebTransport captures.

```sh
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL" --caps
```

The two [burst phase sweep](#burst-phase-sweep) controls run alongside three
packed prefix variants. For each variant stop before adding a transform
that would exceed the count limit, or any component that would exceed the
byte limit. Keep the original value order. The count applies to every
transform, including those the codec leaves literal. Other components may
still fit after the last allowed transform. Rust and JavaScript independently
calculate each cut. The lossless SDK control and five sampled loss schedules
run for each configuration.

Combined seeds 42 and 43 on 2026-12-16. The four peak counts are the
maximum simultaneous stale entities across offsets for burst lengths 1,
2, 3 and 6 respectively. Both captures separately gave the same peaks.
Bytes count State payloads before loss. No stream fallback was required.
After uses the production cut then packs. Before uses unrestricted packed
sizing. The other rows limit transforms during packed sizing.

| Bytes allowed | Split | Sent | Payload bytes | Peak by burst length |
| ---: | --- | ---: | ---: | ---: |
| 128 | after | 17876 | 1163672 | 3 / 5 / 7 / 8 |
| 128 | before | 9088 | 1031852 | 5 / 8 / 8 / 8 |
| 128 | cap=3 | 13407 | 1096637 | 4 / 7 / 8 / 8 |
| 128 | cap=4 | 9088 | 1031852 | 5 / 8 / 8 / 8 |
| 128 | cap=5 | 9088 | 1031852 | 5 / 8 / 8 / 8 |
| 256 | after | 8938 | 1029752 | 5 / 8 / 8 / 8 |
| 256 | before | 4469 | 967036 | 8 / 8 / 8 / 8 |
| 256 | cap=3 | 13407 | 1096637 | 4 / 7 / 8 / 8 |
| 256 | cap=4 | 8938 | 1029752 | 5 / 8 / 8 / 8 |
| 256 | cap=5 | 8938 | 1034071 | 6 / 8 / 8 / 8 |

At 128 bytes a three-transform limit saved 25% of sends and 5.76% of
payload relative to the production cut, with an isolated-loss peak of
four instead of three. Four and five reproduced unrestricted packed
sizing across all offsets. At 256 bytes the four-transform limit
reproduced the production cut's measurements. Raising it to five kept
the same send count, added 4,319 bytes and raised the isolated-loss peak
to six. None of the count limits beat the production cut on sends while
preserving its isolated-loss peak at either byte budget.

The isolated-loss peak can exceed the limit. In the 128-byte trial with
three transforms per packet and offset zero, a separate SDK replay found
the following first four-entity peaks. Indices start at zero.

| Seed | Frame | Earlier lost packet | Later lost packet | Tick deficits |
| ---: | ---: | ---: | ---: | --- |
| 42 | 1216 | 1767 | 1786 | 30, 1, 1, 1 |
| 43 | 939 | 1368 | 1387 | 30, 1, 1, 1 |

A transform from the earlier drop was still stale when the next loss
affected three other entities. The deficits compare accepted ticks with
the lossless control. They do not measure how far a visible object moved.
The `peakSources` array records the first maximum frame for the first
offset reaching the peak for each burst length. Each occurrence of a
packet number represents one stale transform.

At both of these specific frames the 30-tick deficit and one of the
one-tick deficits had byte-identical SDK poses relative to lossless
delivery. Each of the remaining two entities differed by 0.053332 m
in Euclidean translation. This spot check concerns world coordinates
at those two frames only. Screen-space error remains unmeasured.

### Translation error under overlapping losses

Use the [packet replay binary](#state-packet-replay) with each projected
WebTransport capture from the two renderer CPU runs.

```sh
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL" --translation
```

This repeats [all count limits and both baselines](#transform-count-limits)
and adds a position replay. Keep the same 228 schedules per configuration.
Start each schedule at the SDK snapshot immediately before the scoring
window. Retain all transform arrivals, including those rejected in the
lossless replay. At each frame select the highest surviving tick received
so far for each entity. Compare with unsplit lossless SDK State at the same
callback boundary. Check the stale count against the packet source method
for every schedule and compare every tick and XYZ coordinate against
the five [SDK controls](#burst-phase-sweep) for each configuration.

* A **stale** sample has a lower transform tick. A **displaced** sample
  has positive Euclidean translation error in world coordinates. Rotations
  and interpolation are outside this metric.
* An **overlap** frame has stale transforms whose freshest updates belonged
  to two or more distinct missing datagrams. Those packets may belong to
  the same burst or to different bursts.
* Each result groups all offsets of one burst length. Counts include each
  frame once per offset. Distances use the nearest rank among displaced
  samples. When none move, the replay emits zero for distance statistics.

Combined counts for seeds 42 and 43 on 2026-12-16. Each of the 4,560
schedules was evaluated on every recorded frame of its capture. Compare
counts within a burst length since longer bursts have more offsets.
Peak counts simultaneous displaced entities. The p95 and maximum distances
agree between captures to the precision shown. The last two columns give
separate maxima for seed 42 / seed 43 within overlap frames. Distance
and tick maxima need not occur on the same entity or frame.

At 128 bytes limits of four and five matched unrestricted packed sizing
(before). At 256 bytes four matched production sizing (after), and three
matched three at 128 bytes. These identical translation rows are omitted.

| Bytes | Pack | Burst | Displaced | Affected frames | Peak | p95 m | Max m | Overlap frames | Displaced in overlap | Overlap max m | Overlap max ticks |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 128 | after | 1 | 45508 | 36414 | 2 | 0.25 | 0.75 | 1797 | 2111 | 0.500 / 0.750 | 30 / 90 |
| 128 | after | 2 | 91016 | 45534 | 3 | 0.25 | 0.75 | 27980 | 73160 | 0.750 / 0.750 | 30 / 90 |
| 128 | after | 3 | 136524 | 54646 | 4 | 0.25 | 0.75 | 36953 | 118529 | 0.750 / 0.750 | 120 / 120 |
| 128 | after | 6 | 269057 | 81599 | 5 | 0.5 | 1.0 | 64609 | 251683 | 1.000 / 1.000 | 150 / 150 |
| 128 | before | 1 | 45508 | 18526 | 3 | 0.25 | 0.75 | 924 | 2432 | 0.250 / 0.250 | 60 / 150 |
| 128 | before | 2 | 91016 | 27638 | 5 | 0.25 | 0.75 | 10058 | 47705 | 0.750 / 0.750 | 30 / 90 |
| 128 | before | 3 | 134627 | 36750 | 5 | 0.5 | 1.0 | 19295 | 92751 | 0.750 / 1.000 | 120 / 150 |
| 128 | before | 6 | 268842 | 64086 | 5 | 0.75 | 1.25 | 46477 | 225817 | 1.250 / 1.250 | 30 / 90 |
| 128 | cap=3 | 1 | 45508 | 27311 | 2 | 0.25 | 0.75 | 1235 | 2138 | 0.500 / 0.750 | 30 / 90 |
| 128 | cap=3 | 2 | 91016 | 36425 | 4 | 0.25 | 0.75 | 18851 | 64642 | 0.750 / 0.750 | 30 / 60 |
| 128 | cap=3 | 3 | 136509 | 45537 | 5 | 0.25 | 0.75 | 27980 | 110175 | 0.750 / 0.750 | 30 / 90 |
| 128 | cap=3 | 6 | 267055 | 72854 | 5 | 0.5 | 1.0 | 55012 | 241088 | 1.000 / 1.000 | 30 / 60 |
| 256 | after | 1 | 45508 | 18224 | 3 | 0.25 | 0.75 | 889 | 2083 | 0.500 / 0.750 | 30 / 90 |
| 256 | after | 2 | 91005 | 27336 | 5 | 0.25 | 0.75 | 9756 | 47101 | 0.750 / 0.750 | 30 / 90 |
| 256 | after | 3 | 134515 | 36448 | 5 | 0.5 | 1.0 | 19307 | 92736 | 0.750 / 1.000 | 150 / 150 |
| 256 | after | 6 | 268872 | 63784 | 5 | 0.75 | 1.25 | 46175 | 225252 | 1.250 / 1.250 | 30 / 90 |
| 256 | before | 1 | 45508 | 9112 | 5 | 0.25 | 0.75 | 305 | 1524 | 0.500 / 0.750 | 30 / 90 |
| 256 | before | 2 | 89008 | 18224 | 5 | 0.5 | 1.0 | 334 | 1532 | 0.750 / 0.750 | 30 / 60 |
| 256 | before | 3 | 134442 | 27336 | 5 | 0.75 | 1.25 | 948 | 4588 | 1.250 / 1.000 | 30 / 90 |
| 256 | before | 6 | 267056 | 54672 | 5 | 1.25 | 2.25 | 4609 | 22340 | 2.000 / 2.000 | 30 / 60 |
| 256 | cap=5 | 1 | 45508 | 18224 | 3 | 0.25 | 0.75 | 889 | 2083 | 0.500 / 0.750 | 30 / 90 |
| 256 | cap=5 | 2 | 91016 | 27336 | 5 | 0.25 | 0.75 | 9756 | 47101 | 0.750 / 0.750 | 30 / 90 |
| 256 | cap=5 | 3 | 134516 | 36448 | 5 | 0.5 | 1.0 | 19307 | 92747 | 0.750 / 1.000 | 150 / 150 |
| 256 | cap=5 | 6 | 268884 | 63784 | 5 | 0.75 | 1.25 | 46175 | 225255 | 1.250 / 1.250 | 30 / 90 |

At 256 bytes with six consecutive losses, unrestricted packed sizing
reduced affected frames from 63,784 to 54,672 while increasing maximum
error from 1.25 to 2.25 m. Overlap frames alone reached 2.00 m. At 128
bytes the three-transform cap retained the production distance p95 and
maximum for every tested length, with fewer affected frames. It displaced
up to four entities together instead of three for two lost packets, and
five instead of four for three. This trade-off warrants checking individual
moving entities before considering a change. The replay makes no claim
about rendered pixels, live network latency or player perception.

### Consecutive displaced frames per entity

Use the [translation replay](#translation-error-under-overlapping-losses)
binary and captures with the narrower comparison below.

```sh
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL" --runs
```

At 128 bytes compare production splits followed by compression with packed
prefixes limited to three transforms. For each of the 228 loss phases,
start a separate run for each entity at the first positive XYZ error.
Extend it through consecutive displaced frames, including repeated draws
without a network callback. Close it on the next matching position even
if the transform tick still trails. Recovery is the difference of the
recorded browser timestamps in milliseconds. It includes frame pacing.
Count a run still open at the end of a capture in observed frame lengths
and exclude it from recovery times. Never join runs across phases.

On 2026-12-16 both captures had five entities with nonzero translation error.
The remaining three never moved away from their lossless reference. For
one and two lost packets, per-entity counts, frame lengths, distance and
recovery summaries matched exactly. For three losses the nearest-rank p95
changed for the same two IDs in both captures. Pairs below show production
split / three-transform limit, pooling runs across offsets within each seed.

| Seed | IDs | p95 frames | p95 recovery ms | Max frames | Max recovery ms |
| ---: | --- | ---: | ---: | ---: | ---: |
| 42 | 1003, 1260 | 4 / 5 | 71.6 / 83.0 | 11 / 11 | 183.0 / 183.0 |
| 42 | 1004, 1257, 1261 | 4 / 4 | 71.6 / 71.6 | 11 / 11 | 183.0 / 183.0 |
| 43 | 1003, 1260 | 4 / 5 | 68.0 / 78.6 | 10 / 10 | 184.5 / 184.5 |
| 43 | 1004, 1257, 1261 | 4 / 4 | 68.0 / 68.0 | 10 / 10 | 184.5 / 184.5 |

With six losses all five reached six frames at p95 for both splits.
Production p95 recovery was 99.9 ms and capped recovery ranged from
100.2 to 100.4 ms. Seed 42 reached 13 frames and 216.5 ms, seed 43
reached 11 frames and 200.9 ms under both policies. The six-loss maximum
for IDs 1003 and 1260 rose from 0.2133 to 0.2667 m on seed 42 and stayed
at 0.2133 m on seed 43. The pooled maximum of 1 m came from ID 1257.
Across the six-loss phases 30 runs per policy ended open on seed 42.
On seed 43 the counts were 28 and 27. The lower send count therefore
comes with a repeatable per-entity recovery cost at three losses.

#### Why two entities share the regression

The `spacing` receipt counts the difference between sent datagram indices
of successive transforms for each ID. The production split had no gap
below three on either capture. With the three-transform limit, IDs 1003
and 1260 each had 77 gaps of two on seed 42 and 74 on seed 43. No other
ID had a gap below three. Here is the first such transition in each trace.

| State | Part 1 | Part 2 | Part 3 |
| --- | --- | --- | --- |
| Eight transforms | 1257, 1001, 1002 | 1003, 1004, 1259 | 1260, 1261 |
| Seven transforms | 1257, 1002, 1003 | 1004, 1259, 1260 | 1261 |

Without ID 1001 the next updates for 1003 and 1260 each shift one part
earlier. A burst starting at part 2 of the first State can now lose two
successive updates for 1003. Starting at part 3 does the same for 1260.
These are opportunities for consecutive loss. Whether a draw is affected
also depends on its position relative to the next surviving update.

### Filling groups from the end

Rebuild the [Rust example](#state-packet-replay) and run this command for
each projected WebTransport capture.

```sh
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL" --suffix
```

The two [128-byte controls](#consecutive-displaced-frames-per-entity) run
alongside a third policy. Fill the last packet first with up to three
transforms, then repeat for the preceding values. Preserve the order of
values inside each packet, the packet emission order and the order of
oversized values on the stream. The production sender is unchanged.

| State | Part 1 | Part 2 | Part 3 |
| --- | --- | --- | --- |
| Eight transforms | 1257, 1001 | 1002, 1003, 1004 | 1259, 1260, 1261 |
| Seven transforms | 1257 | 1002, 1003, 1004 | 1259, 1260, 1261 |

The change in the first group leaves both later groups intact. This
property depends on which values appear or disappear and the byte limit.

Both controls reproduced the earlier receipts on seeds 42 and 43.
Across the two captures on 2026-12-16, each policy covered 4,469 States
and 228 phases per capture. No measured value required reliable fallback.
The mixed fixture separately forced oversized values and local refusals
and checked the framed remainder against SDK serialization.

| Split | Sends | Payload bytes | Gaps below three for each of 1003 and 1260 (42 / 43) | Three-loss recovery p95 for those IDs, ms (42 / 43) |
| --- | ---: | ---: | ---: | ---: |
| Production then pack | 17876 | 1163672 | 0 / 0 | 71.6 / 68.0 |
| First group filled first | 13407 | 1096637 | 77 / 74 | 83.0 / 78.6 |
| Last group filled first | 13407 | 1096637 | 0 / 0 | 71.6 / 68.0 |

For one, two and three lost packets the last policy matched the production
split's per-entity displacement counts, distance summaries, run lengths
and recovery summaries. The peak simultaneous displaced entities for
bursts of two and three still increased from three to four and from four
to five respectively. At six losses p95 recovery for moving entities
was 100.2–100.3 ms against 99.9 ms. The two IDs reached 0.2133 m maximum
error at six losses on both captures, matching production.

A synthetic SDK and Rust fixture removed each of the eight transforms
in turn, then checked both transition directions at the same cap.
When removing one of the first three values, prefix filling exposed two
other entities to a gap of two. When restoring one of the final three
values, suffix filling exposed two others instead. The observed benefit
depends on where membership changes. Keep this policy experimental.

### Retaining datagram slots

Rebuild the [Rust example](#state-packet-replay) and run the following
command on each capture.

```sh
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL" --stable
```

Compare all three [128-byte controls](#filling-groups-from-the-end)
with a sender that remembers only entity IDs and their previous sent
part indices. Choose the fewest fitting parts, then minimize moves for
surviving transforms, then prefer longer first parts. Each part can
carry up to three transforms. The [algorithm](../../../../../knowledge/algorithms/state-packet-slots.md)
uses ordered contiguous cuts and creates no dependency at the decoder.
The sender history follows the measured callback order starting empty.
An actual sender may see a different order. Loss injection does not feed
back into that history.

In the eight-transform fixture each of the eight possible single
omissions followed by restoration kept surviving slots unchanged at 128
bytes. Separate fixtures check independent histories at smaller limits,
shrinking to two parts, mixed oversized values, refusal and clock reset.
The decoder receives no slot map.

On 2026-12-16 both captures reproduced all three controls. Across 4,469
States the adaptive split emitted 13,407 datagrams and 1,096,637 payload
bytes, equal to both capped controls. The production cut followed by
packing used 17,876 datagrams and 1,163,672 bytes. No measured policy
used the stream. All 228 phases per policy and capture were evaluated.

| Metric | Production cut | Prefix | Suffix | Retained slots |
| --- | ---: | ---: | ---: | ---: |
| Gaps below three across both captures | 0 | 302 | 0 | 0 |
| Peak stale entities after two losses | 5 | 7 | 7 | 6 |
| Peak displaced entities after three losses | 4 | 5 | 5 | 5 |
| Three-loss recovery p95 for 1003 and 1260, seed 42 (ms) | 71.6 | 83.0 | 71.6 | 71.6 |
| Three-loss recovery p95 for 1003 and 1260, seed 43 (ms) | 68.0 | 78.6 | 68.0 | 68.0 |

With retained slots the per-entity displacement counts, distance, run
length and recovery summaries matched production for one to three losses.
Six-loss p95 recovery remained 100.2–100.3 ms against 99.9 ms. These
offline results leave sender CPU cost and live behavior open.

### Sender CPU per State

Build the release [packet replay example](#state-packet-replay) and run
the following command once per projected WebTransport capture on Linux.

```sh
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL" --cpu
```

All policies receive the same decoded States in recorded order. The
first untimed pass checks every round trip, compares both retained-slot
partitions byte for byte and prepares inputs for the final encoder.
An independent SDK calculation verifies a SHA-256 digest over ordered
packet counts, lengths and bytes. Ten rounds rotate the five policies
through every position twice and reverse stage order in the second half.
Each measurement uses the first field of /proc/thread-self/schedstat
over a whole batch. Reset the sender map at each batch boundary.

* Plan includes choosing cuts, emitting full protobuf parts and updating
  sender slots when applicable. It includes trial compression for sizing.
* Encode packs prepared full parts without selecting boundaries.
* Total runs both stages together from each decoded State. It excludes
  transport, receipt generation, validation and input parsing. It is
  measured separately, so the two stage medians need not sum to it.

On 2026-12-16 seed 42 supplied 2,244 States and seed 43 supplied 2,225.
Values are thread CPU microseconds per State. Columns show the median
of ten batch means and the observed range for the combined pass.
The production split here still uses the experimental final encoder.

| Seed | 128-byte policy | Plan | Encode | Total | Total range |
| ---: | --- | ---: | ---: | ---: | ---: |
| 42 | Production cut | 2.508 | 5.742 | 8.633 | 7.948–14.020 |
| 42 | Prefix, three | 17.112 | 5.515 | 21.158 | 19.424–36.188 |
| 42 | Suffix, three | 15.704 | 5.319 | 22.979 | 19.509–37.087 |
| 42 | Retained slots | 49.730 | 5.321 | 56.142 | 50.499–66.070 |
| 42 | Retained slots, cached sizes | 9.306 | 5.309 | 15.023 | 14.113–26.088 |
| 43 | Production cut | 2.234 | 6.235 | 8.904 | 8.044–14.700 |
| 43 | Prefix, three | 16.196 | 5.364 | 20.782 | 19.666–37.022 |
| 43 | Suffix, three | 15.617 | 5.362 | 20.743 | 19.683–32.405 |
| 43 | Retained slots | 51.094 | 5.360 | 59.221 | 51.896–77.116 |
| 43 | Retained slots, cached sizes | 9.384 | 5.356 | 17.617 | 14.300–27.149 |

The last policy packs each value once for sizing and stores cumulative
full and compact field lengths. Each candidate adds the State header,
nested varint lengths and the optional compact marker before choosing
the smaller length. All 13,407 datagrams matched retained slots on both
captures combined. The remaining median premium over production cuts was
6.390 and 8.713 µs per State. The shared host showed substantial variation.
No live latency or throughput conclusion follows from this offline run.

### Reusing encoded fields

The current `--cpu` command above runs six policies for twelve rounds.
The scheduler counter sometimes failed to advance during final emission
alone. The new comparison uses Linux CLOCK_THREAD_CPUTIME_ID throughout.
Compare rows within this run. The five-policy measurements above are
historical. All six policies start from the same decoded inputs, and
each occupies each run position twice. Stage order reverses at halfway.

The new policy stores the encoded repeated fields in two contiguous buffers
while computing sizes, one full and one compact. It records transform slots
from the chosen cuts. Final emission selects the shorter encoding including
the compact marker, retaining full bytes on a tie. It wraps the selected
slice with the State header and outer field. The plan column includes
preparation of those buffers. Compare combined passes for the net cost.

Median thread CPU microseconds per State on 2026-12-16. Ranges give
the smallest and largest combined batch means.

| Seed | 128-byte policy | Plan | Emit | Combined | Combined range |
| ---: | --- | ---: | ---: | ---: | ---: |
| 42 | Production cut then pack | 2.337 | 5.129 | 7.722 | 7.595–12.851 |
| 42 | Prefix, three | 14.402 | 4.761 | 19.221 | 19.040–20.307 |
| 42 | Suffix, three | 14.310 | 4.742 | 19.112 | 18.795–23.088 |
| 42 | Retained slots | 46.845 | 4.895 | 52.577 | 50.998–59.606 |
| 42 | Cached sizes | 9.302 | 4.886 | 14.780 | 14.424–24.883 |
| 42 | Reused fields | 5.412 | 0.243 | 5.604 | 5.380–10.218 |
| 43 | Production cut then pack | 2.353 | 5.179 | 7.711 | 7.463–12.602 |
| 43 | Prefix, three | 14.559 | 5.120 | 22.357 | 19.004–35.707 |
| 43 | Suffix, three | 14.602 | 4.728 | 20.525 | 18.998–36.975 |
| 43 | Retained slots | 48.663 | 4.921 | 55.335 | 51.154–96.021 |
| 43 | Cached sizes | 9.952 | 4.923 | 14.687 | 14.496–26.364 |
| 43 | Reused fields | 5.456 | 0.244 | 5.697 | 5.473–10.368 |

The untimed pass matched every emitted byte and slot map to the retained
slot reference across 4,469 States and 13,407 datagrams. SDK digests also
matched. Combined medians fell by 62.1% and 61.2% against cached sizes.
The measured ranges overlap those for production cuts with experimental
packing. The actual live sender does not perform that packing. This
benchmark assumes all datagrams fit and all sends succeed. Before live use,
update slots only on successful sends and check the reliable remainder.

### Reliable fallback with reused fields

Rebuild the release [packet replay example](#state-packet-replay) and run
the following command for each projected WebTransport capture.

```sh
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL" --fallback
```

The prepared sender chooses cuts from the previous successful sends.
When a value cannot fit alone it follows the retained-slot reference's
forward greedy fallback, using cached field sizes. Only a successful
local send consumes a slot. Preserve the original State header and append
oversized values first, then refused parts in attempt order. Refusing
a clock-only State still emits a reliable frame.

The Rust comparison starts both implementations with the same history
at every callback. It checks wire bytes, the full framed reliable remainder
and the resulting slot map. The SDK independently serializes each cut and
reads the stream frame before replaying [the same refusal, loss, reversal
and duplication schedule](#state-packet-replay). The cap is three transforms
per datagram. An accepted datagram can still be lost after the sender
has recorded its slot.

Combined seeds 42 and 43 on 2026-12-16. Oversized counts individual values,
refused counts local send failures, sent counts accepted datagrams before
network loss and stream bytes include framing.

| Limit (B) | Oversized | Refused | Sent | Datagram B | Stream frames | Stream B | Dropped |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 24 | 31434 | 0 | 0 | 0 | 4469 | 1797606 | 0 |
| 40 | 17866 | 526 | 13042 | 506826 | 4469 | 1121687 | 685 |
| 64 | 0 | 803 | 26162 | 1258338 | 263 | 62323 | 1376 |
| 128 | 0 | 526 | 12881 | 1059139 | 263 | 62313 | 677 |
| 256 | 0 | 526 | 12881 | 1059139 | 263 | 62313 | 677 |

At each limit the two SDK worlds matched on events and on 72,920 poses
at 9,115 frame offsets over 4,469 States. Both worlds experience the same
network losses. The 40-byte run exercised oversized values alongside
local refusals. The Rust fixture also covers all 16 refusal subsets for
four parts mixed with two oversized values. Local refusal and stream
delivery are simulated here. Actual stream scheduling remains unmeasured.

### Prepared State over local WebTransport

Build the [release example](#state-packet-replay) and run this command on
each projected WebTransport capture.

```sh
node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$CELL" --loopback
```

The example binds both endpoints to IPv4 loopback on ephemeral ports.
The experimental Rust receiver pins the session's self-signed certificate.
Each cap uses a fresh connection and a single unidirectional stream for
length-delimited reliable State. Both caps are application limits below
the available datagram size. The sender injects the same local refusals
as [the offline trial](#reliable-fallback-with-reused-fields) before
calling the transport. Every other datagram and all fallback bytes go
through WebTransport. Unexpected send errors or missing deliveries fail
the run. No additional loss or artificial delivery reversal is applied.

Keep one State outstanding. Match each received datagram to an unused
offline payload and record its index in read order. Record a completed
reliable frame as -1 after reassembly from reads of up to 97 bytes.
Check exact bytes and slot maps, then replay each observed order with
the TypeScript SDK against the original unsplit State at the recorded
frame offsets. The sender waits for the expected parts before advancing.
This isolates correctness within one callback and does not measure live
pacing, throughput or cross-tick loss.

Results on 2026-12-16. Stream first counts callbacks in which the full
reliable frame was read before the last datagram. The read order depends
on scheduling. It is not a measurement of arrival time on the wire.

| Seed | Cap (B) | Sent datagrams | Datagram B | Stream frames | Stream B | Stream first | Poses |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | 40 | 6550 | 254526 | 2244 | 563223 | 2131 | 36584 |
| 43 | 40 | 6492 | 252300 | 2225 | 558464 | 2110 | 36336 |
| 42 | 128 | 6468 | 531856 | 132 | 31237 | 13 | 36584 |
| 43 | 128 | 6413 | 527283 | 131 | 31076 | 24 | 36336 |

The two captures reproduced all offline sender byte counts. At each cap,
526 injected refusals exercised stream fallback. At 40 bytes 17,866 values
also exceeded the individual byte limit. No datagrams were read out of
order in this run. SDK transform ticks and poses matched at all 9,115
frame offsets per cap and after the final callback. A separate fixture
forces a reversed read order and checks rejection of a repeated index.

### Eight States in flight

Run the [local control](#prepared-state-over-local-webtransport) and repeat
with `--window` in place of `--loopback`. Use the same binary and inputs.
Queue all datagrams for up to eight consecutive States and concatenate
their reliable frames into one write. Drain the window before sending the
next. The sender and receiver share no extra on-wire identifiers. Match
received datagrams to unused reference bytes within the window. Read up
to 509 stream bytes at a time, retaining incomplete frames and draining
all complete frames before reading again. Verify read lengths and frame
counts independently using the SDK frame reader.

The SDK applies each window in observed read order and checks all transform
ticks and serialized poses against unsplit State at each drain and again
at the end. Require stable transform membership within a window. The
original browser timestamps do not locate frames on this new connection.

Results on 2026-12-16. A crossed message belongs to an earlier input State
than the latest one already read. A late message carries a tick strictly
below the highest tick seen so far. The control late count uses the same
payloads in the one-State control order. Some input ticks were already
out of order. Neither count measures elapsed time. Partial reads leave
an unfinished frame. Multi-frame reads complete at least two frames.
A read can meet both conditions.

| Seed | Cap (B) | Windows | Crossed | Late | Control late | Reads | Partial | Multi-frame | Poses at drains |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | 40 | 281 | 5572 | 5595 | 87 | 1253 | 972 | 991 | 2248 |
| 43 | 40 | 279 | 5533 | 5552 | 79 | 1243 | 964 | 982 | 2232 |
| 42 | 128 | 281 | 1298 | 1342 | 66 | 132 | 0 | 0 | 2248 |
| 43 | 128 | 279 | 1291 | 1337 | 59 | 131 | 0 | 0 | 2232 |

At each limit both captures matched the control's sent payload and reliable
frame counts and byte totals. All 4,480 sampled poses per cap converged.
The experiment deliberately queues the datagrams before the stream write.
The results describe that schedule and local read order. They do not
establish ordering on other hosts, intermediate draw quality or sustained
throughput. No datagram loss was required for cross-tick reads.

### Batched and interleaved writes

Run both orders on each WebTransport capture from the preceding experiment.

```sh
for mode in --writes --writes-reverse; do
  node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$cell" "$mode"
done
```

B queues the window's datagrams then writes the reliable bytes together.
I submits each reliable remainder before queuing the next State. Neither
schedule adds a yield. Both start application reads at the window boundary.
With a 40-byte limit B used 560 stream writes and I used 4,469 across the
two captures per run. At 128 bytes both used 263 writes, with at most one
per window. The timing of that write can still change.

Compare after equal counts of complete messages. B and I columns count
entity positions differing from sender order (each State's datagrams
then its remainder). The last three columns compare I directly with B.
Tick ranges show the greatest deficit and lead across all entities.

| Seed | First | Cap (B) | Entity samples | B | I | Different positions | Tick range | Max distance (m) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | B | 40 | 70352 | 38988 | 38959 | 3551 | -7 to +30 | 1.25 |
| 42 | B | 128 | 52800 | 5300 | 5310 | 236 | -30 to +30 | 2.25 |
| 42 | I | 40 | 70352 | 38924 | 38993 | 2919 | -9 to +7 | 2.0 |
| 42 | I | 128 | 52800 | 5292 | 5315 | 225 | -30 to +30 | 2.25 |
| 43 | B | 40 | 69736 | 38732 | 38733 | 3003 | -30 to +60 | 1.75 |
| 43 | B | 128 | 52352 | 5312 | 5317 | 235 | -60 to +30 | 1.75 |
| 43 | I | 40 | 69736 | 38588 | 38588 | 3141 | -60 to +30 | 1.75 |
| 43 | I | 128 | 52352 | 5278 | 5328 | 228 | -8 to +60 | 1.75 |

Both schedules delivered identical payloads and matched all 4,480 poses
and transform ticks at 560 drains per cap per run order. At 40 bytes the
direction of the difference from sender order changed between runs for
seed 42. At 128 bytes I differed from sender order more often in all four
pairs. Local scheduling can change between runs. These samples measure
neither elapsed time nor visible frames. Keep production behavior unchanged.

### Concurrent submission and receipt

Run both orders on each capture with the same local setup.

```sh
for mode in --submission --submission-reverse; do
  node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$cell" "$mode"
done
```

C and Y prepare identical bytes ahead of the window, then submit
datagrams and one write per reliable remainder while the receiver can
run on the same Tokio thread. Y calls `yield_now` between States. C has
no explicit yield. Neither waits for receipt between States. Each complete
message records how many States have begun submission. Early messages
arrive before the last State starts. Late messages carry a tick below
the highest already read. Position counts compare each receiver with
sender order after equal numbers of messages.

| Seed | First | Cap (B) | Early Y | Late C | Late Y | Positions different C | Positions different Y |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | C | 40 | 3364 | 5589 | 5309 | 38877 | 38301 |
| 42 | Y | 40 | 3364 | 5604 | 5348 | 39009 | 38273 |
| 43 | C | 40 | 3336 | 5545 | 5263 | 38621 | 37950 |
| 43 | Y | 40 | 3336 | 5553 | 5248 | 38664 | 37871 |
| 42 | C | 128 | 1782 | 1350 | 902 | 5325 | 3640 |
| 42 | Y | 128 | 1782 | 1343 | 894 | 5286 | 3614 |
| 43 | C | 128 | 1767 | 1341 | 892 | 5305 | 3645 |
| 43 | Y | 128 | 1767 | 1343 | 902 | 5309 | 3672 |

C had zero early messages. Y had early messages in 559 of 560 windows
at each cap in each order. Seed 43 ends with a single State, so its last
window cannot have an early delivery. Every drain matched the unsplit
control for both schedules (4,480 poses and transform ticks per cap and
order). At 128 bytes Y reduced late messages from 2,691 to 1,794 and
from 2,686 to 1,796. Yielding can also defer later submissions. Measure
elapsed time before considering a change to production scheduling.

### Paired submission timings

Repeat both submission commands above. Keep the binary, trace and input
hashes fixed for each seed. The timer starts after preparing the window
and includes Tokio scheduling and application processing on localhost.
First measures the first complete message after receiver checks. Submitted
measures return from the last send or write. Drain ends when both futures
finish. All three share the same origin. Keep the first window (including
any stream acceptance) and the short final windows.

Each triple gives continuous median / yielding median / median paired
difference in microseconds. Subtract continuous from yielding for each
matching window before ranking the differences. Negative means earlier
with yielding. The final columns count windows drained earlier with Y
and give the nearest-rank p95 of signed drain differences in microseconds.

| Seed | First schedule | Cap (B) | Windows | First message | Submitted | Drain | Y earlier | Drain delta p95 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | C | 40 | 281 | 110.6/319.5/98.0 | 11.2/1176.8/1160.9 | 428.4/1813.4/1074.1 | 2 | 1524.4 |
| 42 | C | 128 | 281 | 87.5/64.1/-21.2 | 7.5/257.1/245.7 | 369.2/503.0/134.8 | 82 | 258.3 |
| 42 | Y | 40 | 281 | 88.1/60.7/-27.0 | 8.7/302.5/293.2 | 387.2/522.3/137.9 | 9 | 343.0 |
| 42 | Y | 128 | 281 | 64.8/52.6/-12.4 | 4.8/233.4/227.8 | 333.3/471.6/137.8 | 3 | 185.8 |
| 43 | C | 40 | 279 | 93.1/66.8/-18.4 | 9.3/314.1/304.0 | 399.8/537.8/146.4 | 31 | 1386.5 |
| 43 | C | 128 | 279 | 66.5/56.2/-10.1 | 5.1/243.3/236.2 | 334.9/487.8/147.6 | 27 | 271.1 |
| 43 | Y | 40 | 279 | 78.1/147.8/13.0 | 6.7/542.6/536.9 | 370.2/783.7/413.0 | 32 | 1553.8 |
| 43 | Y | 128 | 279 | 64.1/52.7/-10.2 | 5.1/226.6/220.1 | 333.0/461.3/126.7 | 49 | 158.1 |

The 128-byte pairs consistently delivered the first complete message
10.1–21.2 µs earlier in the median with Y. Median drain increased by
126.7–147.6 µs. Only 161 of 1,120 paired windows drained earlier with Y.
At 40 bytes the sign for first delivery varied and only 74 of 1,120
windows drained earlier. The large variation between runs remains in
the table. Both schedules still matched every payload and all 4,480
poses and transform ticks per cap and order.

Keep the production writer unchanged. These deliberately small caps,
injected local refusals and bursts of eight prepared States stress the
split path. A first complete message may contain only part of the view.
Test an ordinary unsplit control and a larger cap without injected
refusals before attributing these results to typical visit traffic.

### Complete States at 1,200 bytes

Use the same two projected captures and release binary. Run the four
schedules in the listed order and in reverse on separate local connections.

```sh
for mode in --baseline --baseline-reverse; do
  node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$cell" "$mode"
done
```

All schedules continuously submit eight prepared States per window
without simulated refusals. The unsplit control sends the complete
protobuf and fails if it exceeds 1,200 bytes. Ordinary uses the server
splitter. Both compact schedules use the prepared sender, one with the
byte limit alone and one with an additional limit of three transforms.
The largest original State was 436 bytes. Totals across seeds 42 and
43 were identical in both orders.

| Schedule | Application bytes | Datagrams | Split States | Reliable frames |
| --- | ---: | ---: | ---: | ---: |
| Unsplit | 1,788,668 | 4,469 | 0 | 0 |
| Ordinary | 1,788,668 | 4,469 | 0 | 0 |
| Compact | 967,036 | 4,469 | 0 | 0 |
| Compact, three transforms | 1,096,637 | 13,407 | 4,469 | 0 |

All 4,469 ordinary payloads matched the control byte for byte. All four
schedules matched 4,480 SDK poses and ticks at 560 drains per order.
No oversized values or local refusals occurred. Compact saved 45.9% of
application bytes. The three-transform limit saved 38.7% while tripling
the datagram count. The totals exclude transport headers and retransmissions.

Median paired drain difference from unsplit in microseconds, including
receiver validation and excluding sender preparation, follows the same
timing convention as above.

| Seed | Order | Ordinary | Compact | Compact, three transforms |
| --- | --- | ---: | ---: | ---: |
| 42 | Forward | -20.2 | -212.9 | +85.6 |
| 42 | Reverse | -319.1 | -327.1 | +504.3 |
| 43 | Forward | +315.4 | -38.4 | +80.8 |
| 43 | Reverse | +16.1 | -29.2 | +94.0 |

Even identical ordinary and unsplit payloads gave large signed differences
across connections. These trials establish byte counts and convergence.
They cannot isolate a latency gain from compression. Keep the protocol and
writer unchanged. The next comparison needs States large enough to trigger
ordinary splitting at this budget.

### Dense State fixtures

Run the 1,200-byte test with the release example to exercise ordinary
splits beyond the recorded population.

```sh
OSAGE_STATE_PACKET_BIN=target/release/examples/state_packet_replay \
  node --test --test-name-pattern=1200-byte worlds/ville-paris/test-shooter-draws.mjs
```

Nine synthetic updates move every entity, with distinct X coordinates
and a changing Y coordinate. The unsplit reference stays in memory.
The test requires these exact payload lengths in bytes on every update.

| Entities | Unsplit | Ordinary datagrams | Compact datagrams |
| ---: | ---: | --- | --- |
| 32 | 1,669 | 1,149 + 525 | 774 |
| 64 | 3,333 | 1,149 + 1,149 + 1,045 | 1,182 + 366 |

Both receivers matched every pose and tick after eight updates and
again after the last update, with zero reliable frames or refusals.
All transforms here fit the same compact layout. These counts describe
the fixture only. Dropping the first compact packet at 64 entities would
remove more simultaneous updates than dropping the first ordinary packet.

### Dense State loss and delayed delivery

The same `1200-byte` command now also runs the loss replay. Rebuild the
release example first. The additional `--packed-after` schedule calls the
ordinary splitter, then compacts each datagram separately. Oversized
values keep the ordinary reliable path. The full compact sender instead
uses encoded sizes when choosing boundaries.

After local receipt, the SDK fixture removes each part in turn from each
of the first eight updates. Each trial either omits it permanently or
delivers it at one of the boundaries before, between or after the next
update's parts in sender order. For each missing entity require the
previous tick and serialized pose. Require current ticks and poses for
every other entity. Check the exact accepted set on delayed delivery,
then require convergence with the unsplit world on the next full update.

| Entities | Schedule | Datagram bytes per update | Stale entities by dropped part |
| ---: | --- | --- | --- |
| 32 | Ordinary | 1,149 + 525 | 22, 10 |
| 32 | Compact after splitting | 534 + 246 | 22, 10 |
| 32 | Full compact | 774 | 32 |
| 64 | Ordinary | 1,149 + 1,149 + 1,045 | 22, 22, 20 |
| 64 | Compact after splitting | 534 + 534 + 486 | 22, 22, 20 |
| 64 | Full compact | 1,182 + 366 | 49, 15 |

All 456 schedules returned to zero stale entities. No older update was
accepted after a complete newer one. At 64 entities packing after splitting
cost six more application bytes and one extra datagram per update than
full compact. It retained the ordinary worst single loss of 22 entities.

A separate 64-entity fixture rotates all entities on the middle of three
updates. Ordinary and compact-after groups change from 22/22/20 to
20/20/20/4 and back. Full compact changes from 49/15 to 37/27 and retains
that cut to avoid moving transforms again. In one delayed 49-entity part
the SDK accepted the 12 still waiting for the next update and ignored the
37 already current. All 92 schedules converged, including 11 partial
acceptances across the three modes. These deterministic replays measure
the consequences of one missing application datagram. They do not model
QUIC packet coalescing, real loss probabilities or browser draw timing.

### Adjacent datagram losses

Run the dense fixture command above. Each four-State trial changes every
position, rotates the entities at the second update and restores their
orientation at the third. Repeat with just the second update's entity
order reversed. Leave the fourth update intact. Remove every adjacent
pair of application datagrams from the first three updates in submission
order, one pair per replay. Compare each entity with its last received
unsplit snapshot at each affected tick and after recovery. Cross-check
each entity's count of two-tick deficits with its number of unit gaps
in the submitted packet sequence.

The experimental Rust modes `--ordinary-overlap`, `--packed-after-overlap`
and `--packed-full-overlap` move the part sharing the fewest IDs with the
previous tail to the front. Keep the first minimum and preserve the order
of other parts. JavaScript independently checks the submitted permutation
and exact payloads. A ninth-update fixture checks history across drains.
The intact transport run verifies SDK convergence in observed read order.
Losses are simulated afterwards in submission order.

Each pair below gives counts of entities two ticks behind for a burst
across the first and second boundaries respectively. Ordinary and compact
after splitting preserved the same groups and gave the same results.

| Entities | Cuts | Stable ID order | Reversed during turn | Reversed with scheduling |
| ---: | --- | --- | --- | --- |
| 32 | Ordinary | 0 / 2 | 10 / 12 | 0 / 10 |
| 32 | Full compact | 32 / 32 | 32 / 32 | 32 / 32 |
| 64 | Ordinary | 0 / 0 | 20 / 4 | 0 / 0 |
| 64 | Full compact | 0 / 0 | 15 / 27 | 0 / 15 |

Scheduling left the stable-order results unchanged. A pair within a single
State left at most 32 ordinary entities stale at 32 entities and 44 at 64.
Full compact used one packet at 32, so no pair fit within a State. At 64
both compact packets together covered all 64 entities. All 140 paired-loss
replays recovered at the next intact update. No production behavior changed.

### Ordering on recorded selections

Run both commands on each projected WebTransport capture. The first
checks original and scheduled datagrams against SDK serialization and
unsplit poses at every drain. The second uses the same captures and
binary for the one configuration that changed order.

```sh
for mode in --ordering --ordering-draws; do
  node worlds/ville-paris/check-state-packets.mjs target/release/examples/state_packet_replay "$cell" "$mode"
done
```

The two selections contain seven or eight transforms in the same relative
order. A boundary is eligible when the current State has several parts
and a predecessor in that capture. Enumerate every complete start for
two and three consecutive losses in submission order, without wrapping.
For each start, an ID present in two dropped packets contributes one
repeat and an ID in three contributes two. Count each start separately.
These are packet exposures. The recorded tick sequence can include older
updates, so exposure alone cannot establish visible displacement.

| Cuts | Cap (B) | Single States | Eligible boundaries | Changed | Datagrams | Repeats at 2 | Repeats at 3 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary or compact after | 1,200 | 4,469 | 0 | 0 | 4,469 | 31,269 | 62,510 |
| Ordinary or compact after | 384 | 0 | 4,467 | 0 | 8,938 | 0 | 31,269 |
| Ordinary or compact after | 224 | 0 | 4,467 | 0 | 13,407 | 0 | 0 |
| Ordinary or compact after | 128 | 0 | 4,467 | 0 | 17,876 | 0 | 0 |
| Full compact | 1,200 or 384 | 4,469 | 0 | 0 | 4,469 | 31,269 | 62,510 |
| Full compact | 224 | 4,319 | 150 | 150 | 4,619 | 30,219 | 61,460 |
| Full compact | 128 | 0 | 4,467 | 0 | 9,088 | 1 | 30,219 |

Each row reports both captures combined, per configuration. All exposure
counts matched across orders. All 4,480 poses and ticks per configuration
converged at 560 drains. No stream remainder was needed.

For full compact at 224 bytes, replay the sender permutations at the
recorded callback and draw boundaries. Sweep all 38 phases of two losses
per 38 packets and all 57 phases of three per 57. Compare with SDK replicas
at the control offsets used in the burst phase sweep. Each phase has
its own copy of the recorded draws. The table counts draws with at least
one displaced translation, plus individual displaced entity samples.

| Seed | Burst | Draws original | Draws scheduled | Samples original | Samples scheduled |
| --- | ---: | ---: | ---: | ---: | ---: |
| 42 | 2 | 9,311 | 9,311 | 44,729 | 44,693 |
| 43 | 2 | 9,215 | 9,211 | 44,391 | 44,390 |
| 42 | 3 | 13,883 | 13,883 | 67,466 | 67,407 |
| 43 | 3 | 13,755 | 13,755 | 66,937 | 66,916 |

Across 190 capture/phase pairs, the peak simultaneous count of stale
ticks rose by one in 12 pairs and never fell. The maximum simultaneous
number of displaced translations stayed at five. Keep sender order.
The replay fixes recorded frame boundaries and models application losses,
so these results give no live browser latency or QUIC loss estimate.

### Recorded sender order regression

Use the original projected WebTransport cells from seeds 42 and 43,
in that order. Each cell needs its draw trace, channel receipt and
input logs, plus the parent visit receipt. Build the SDK first. Run
from the repository root with the two cell paths in `cell42` and
`cell43`.

```sh
cargo build --offline --release -p osage-server --example state_packet_replay
binary=target/release/examples/state_packet_replay
node worlds/ville-paris/check-state-packets.mjs "$binary" "$cell42" --ordering-regression "$cell43"
```

This runs both replays above for each cell. The two capture hashes
and their input manifests are fixed. The same binary must produce
all four reports. A new build may have a different hash. Poses and
ticks must still converge at every drain. The check compares all
twelve combinations of packet policy and byte limit with the recorded
exposure table. Count windows independently in each file so no burst
crosses from one capture into the other.

For full compact at 224 bytes, match the exact packet exposure,
bytes and samples before comparing translations. For each burst
length, compute SHA-256 over the UTF-8 compact JSON array of the
two ordered sequences, original first. A sequence contains one
`[dropped, stale, staleFrames, maxTogether]` row per zero-based
offset. This checks changes hidden by equal totals. The report
lists the offsets at which the scheduled peak increased or decreased.
The recorded increases are as follows.

| Seed | Two losses | Three losses |
| --- | --- | --- |
| 42 | 3, 10, 16, 30 | 48 |
| 43 | 3, 8, 20, 22, 24, 31 | 28 |

Replaying the four reports reproduced their original bytes. Summed
over the 190 capture and phase pairs, scheduling reduced draws with
displaced translations from 46,164 to 46,160 and displaced samples
from 223,523 to 223,406. These counts reuse the same recorded draws
in different phases. The peak simultaneous stale count increased by
one at the twelve offsets above and never decreased.

For a quick check using saved reports, put `packet-ordering.json`
and `packet-ordering-draws.json` in each corresponding directory.
This exercises rejection of mismatched inputs and altered metrics.
It does not rerun the sender.

```sh
OSAGE_ORDERING_42="$cell42" OSAGE_ORDERING_43="$cell43" \
  node --test --test-name-pattern 'recorded sender comparison' worlds/ville-paris/test-shooter-draws.mjs
```
