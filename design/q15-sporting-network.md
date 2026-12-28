<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# S4 sporting visit over the S5 link

Two identified players and one anonymous observer open distinct production TypeScript SDK sessions in Chromium. The oracle connects to the ordinary Paris gateway and region with its sporting course enabled. It forces the selected transport on every participant and on the returning player. The observer has no controlled avatar. Its view includes both competitors under the default region-wide policy. The renderer is inactive. UI feedback and spatially scoped observers have separate tests.

## Reproduce on the mapped visit

Use Linux user/network namespaces, Chromium, Node, iproute2 and nftables. Supply a built checkout of the repository with its compiled TypeScript SDK and local npm packages. The runner checks the selected manifest, route and walk header, stages the server binary and derives the course from the first three authored waypoints. A bind or capability failure in the private namespace fails the test.

```sh
cargo build --release --locked -p osage-paris-server --bin paris-server
python3 worlds/ville-paris/check-tag-wire.py "$manifest" target/release/paris-server \
  "$credential_issuer" "$output_dir" --sdk-root "$built_checkout"
```

The issuer is the local `osage-dev-credential` executable. The test creates its credentials and journal inside a temporary directory. Each transport starts with a new empty journal. To run a loopback control, add `--local`. Receipts include server and SDK identities, the derived course, source waypoints, the full distribution of timings and before/after queuing statistics. [Runner](../worlds/ville-paris/check-tag-wire.py) · [Three SDK sessions and checks](../worlds/ville-paris/visit/route/check-tag-wire.mjs)

The published Grenelle manifest is `c7458fad2b6457a5263d6ffd33f16fdee8d04c0639392ce13c6922b896447355`. Its grid measures 65.25 × 51.25 m. The target issues ordinary `paris.stroll/1` intents from its assigned entrance to local X/Z (70.2493, 92.5483) m, the third waypoint on the measured bridge. The first player stays at its own admission point. The course places one oscillating virtual gate at the intervening waypoint. This is an authored game obstacle. The 100 m synthetic control uses the real region harness and ticks accepted by the SDK. [Published-tick test](../worlds/paris/server/tests/tag_history.rs)

## 100 m on the mapped bridge

Cook the same corrected Grenelle route with the full extent of its declared ground colliders, then run the existing network test with the bridge course selected.

```sh
manifest=$(python3 worlds/ville-paris/visit_bundle.py "$route_dir" "$store" --full-walk-support)
python3 worlds/ville-paris/check-tag-wire.py "$manifest" "$paris_server" \
  "$credential_issuer" "$output_dir" --sdk-root "$built_checkout" --bridge-100m
```

The manifest is `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`. The walk grid grows from 19,930 to 106,871 supported cells. The course follows the mapped bridge away from the quay on the existing road collider. The runner checks a ground sample every 25 cm and places a moving game gate at the midpoint. The second player travels 99.22 m from its own admission using ordinary movement commands. Its final target is relative to the first player's actual spawn. The deck profile inherits the model's approximations. The separate 100 m scenario entirely on the quay still needs extended quay geometry.

| S5 trial, 24 actions each | WebSocket | WebTransport |
|---|---:|---:|
| Measured eye-to-eye range | 99.976 m | 99.976 m |
| Hits / blocked / misses | 12 / 8 / 4 | 12 / 8 / 4 |
| Decisions changed by evaluating at the historical view | 4 | 5 |
| Action p50 / p95 / maximum | 102.1 / 115.6 / 120.8 ms | 97.5 / 108.7 / 118.6 ms |

The clean WebSocket subset had 22 samples with a p95 of 23.99 ms above the acting socket's smoothed RTT. All 22 met the two-tick allowance. The bridge WebTransport run measured application echo RTT, with a paired p95 excess of 17.7 ms. Both runs rejected an expired view and restored score 13 and revision 25 for all three clients after the committed action's reply was lost. Raw receipt: `bench/out/agent-roadmap/s4-bridge-100/mapped/receipt.json`, SHA-256 `a3fe265c64f1520c632a3c17a126958463e99f951dae8786a8a44342bf7d16d3`.

A third trial on the same bridge combined the full-support course with QUIC transport tracing. All 24 outcomes and the replay agreed again. Nineteen requests had an independently attributable RTT and a clean stream interval. All 19 stayed within RTT plus two ticks, with conservative paired excess p95 of 40.671 ms. Five RTTs were ambiguous. Across all 24 accepted requests the action p95 was 126.5 ms. Raw receipt: `bench/out/agent-roadmap/s4-bridge-100/with-quic/receipt.json`, SHA-256 `3312044d2e39160fa02dbd9df880ca1dad36b9008343e05f793c3f1170361161`.

## What counts as a result

A trial accepts a view tick only when the acting client's SDK applied transforms for both players and the moving gate in the same state message. It compares the result to the segment between the measured avatar positions and the gate's replicated bounds at that tick. Four requests intentionally time a gate crossing. A second check compares the answer to the gate's position sampled at the commit tick. A moving gate can change visibility between these two ticks.

Each cell makes 24 normal selections. An extra expired view must be refused. The repeated-envelope control sends one numbered action twice with the very same transport request ID, and once with a new request ID carrying the same operation. The returned outcome bytes and subsequent scores must agree. For the lost-reply control, the test blocks server-to-client packets in the private namespace while leaving the request path open. It observes revision 25 on disk, verifies the acting client has received no corresponding answer, then disconnects it before restoring replies. A fresh session with the same identity and a new actor retries the original operation. Its reply must match the journal bytes at the original commit tick. All three replicas must read the same score and revisions.

## Timing interpretation

Each `actionMs` spans the call to the SDK send function through receipt of its correlated reliable result in the SDK listener. Each preceding `TimeSync` echo uses the same session and includes region processing. The protocol echo and the action are sequential, so their paired difference includes changing latency. Percentiles use the nearest rank. The region target is 30 Hz, giving 66.67 ms for two scheduled intervals.

On the verified WebSocket run the probe identifies the acting browser's TCP socket while only the first player is connected. It reads that socket's Linux smoothed RTT after each result and checks the namespace's cumulative TCP retransmission count before and after the corresponding round. A zero difference rules out TCP segment retransmission within that interval on any connection in the namespace. The smoothed RTT is an estimate over recent TCP acknowledgements. The WebTransport trial records the application echo and counts UDP drops on the entire QUIC traffic class. Those drops do not identify the particular reliable requests or replies that required retransmission.

## Measured results

On 11 December 2026 the verified release binary from `9cfd0ee` had SHA-256 `237c4cd05caf39a94d6f483de5c7041312b32c6173344e277f5c80e79be3e3e9`. Chromium 155.0.8059.84 ran the three SDK connections on the shared Linux laptop. Netem applied a nominal 40 ± 10 ms delay each way, and 2% random packet loss on the QUIC class. The traffic classes and phases come from the actual S5 harness.

| Verified server, 24 selections per transport | WebSocket | WebTransport |
|---|---:|---:|
| Measured eye-to-eye distance | 31.72 m | 31.43 m |
| Correct tag / blocked / miss | 12 / 8 / 4 | 12 / 8 / 4 |
| Historic decision differs from available commit-tick geometry | 4 of 24 | 6 of 23 |
| Action response p50 / p95 / maximum | 189.5 / 208.1 / 208.4 ms | 104.9 / 128.9 / 174.0 ms |
| Session TimeSync echo p50 / p95 | 176.2 / 199.0 ms | 99.8 / 129.3 ms |
| Paired action minus echo p95 | 84.4 ms | 33.3 ms |
| Responses within paired echo + 66.67 ms | 20 of 24 | 24 of 24 |
| Packets dropped by the intentional reply cut | 7 | 26 |

The WebSocket sender's kernel RTT p50/p95 was 91.02/97.81 ms over the 23 verified intervals with zero TCP retransmissions. In those intervals the p95 paired excess above the kernel RTT was **112.32 ms**. One of 23 responses arrived within that socket RTT plus 66.67 ms. This misses the S4 latency target for this WebSocket trial. The WebTransport samples meet the threshold relative to the application echo. Per-stream QUIC retransmissions and an independent QUIC transport RTT were unavailable in this recording.

Both connections rejected the expired view. Each observer ultimately saw target count 13, target revision 25 and the returning player's action revision 25. The old actor was 3, the new actor 5 and the target 4. All replicas agreed after retrying the old actor's operation. The loss/recovery sample deliberately waited beyond 200 ms, so an answer reconstructed only from current history could not have produced those original bytes.

Two earlier runs used the same course and server binary `d7a80fd5…` before the final startup validation. They reached the same 12/8/4 outcome split on each transport. WebSocket action p95 was 214.7 and 208.4 ms, with paired excess above the application echo of 98.1 ms in both. WebTransport action p95 was 112.9 and 141.4 ms, with corresponding paired excesses of 14.9 and 33.1 ms. The first run did not require a visibility transition before commit. All three pairs are short trials on one shared machine. These early timing runs covered only the route crop. The bridge trial above covers a longer course.

The maintainer's raw files are `bench/out/agent-roadmap/s4-wire-verified/receipt.json` (SHA-256 `5070edffabbdb45e12ea9f635aa8bc158b3553e6bbd13d8e161093ebc5f01170`), `s4-wire-repeat/receipt.json` (`411dd3ce47a63c2de833ca5a6d65d7b60fab51ad905a648266ed5b5a8d13804d`) and `s4-wire/receipt.json` (`582eaa1e437d920c4e6a9201b93d51a5a9c80aa7f7f9efd3f0bc823c26c8ff70`) under the same parent directory.

## WebSocket packet timing experiment

The isolated comparison changes the gateway's accepted WebSocket TCP socket. A uses the existing socket setting. B calls `set_nodelay(true)` after HTTP discovery and before the WebSocket handshake. QUIC, content serving, the region tick, sporting geometry and outcome persistence use the same source. Two immutable release executables were built from `9cfd0ee`. The variant's functional diff was one line in the gateway.

```sh
python3 worlds/ville-paris/check-tag-pacing.py "$manifest" "$control_server" "$nodelay_server" \
  "$credential_issuer" "$out" --sdk-root "$built_checkout"
```

The driver runs fresh A1, B1, B2 and A2 cells sequentially. Each cell has its own network namespace, seeded netem configuration, three SDK sessions and empty journal. Samples are paired by action sequence and intended outcome across A1/B1 and A2/B2. Socket-level comparisons retain only pairs for which neither complete sampled interval saw a TCP retransmission in its own namespace. The changes in packetization can change the actual delay draws even with the same netem seed. The four cells share a laptop with other work and do not provide independent population-level estimates.

Before and after the 24 regular selections, `ss -ti` reads the counters on both endpoints of the acting player's established TCP connection. The window includes TimeSync requests, the duplicate control and the stream of ordinary region updates. It excludes the subsequent deliberate disconnection. Sent bytes and sent data segments are Linux TCP counters; pure acknowledgements are included separately in all segments. Durations and rates account for the gate taking a different time to reach the requested phase. The receipt preserves the original counter values for both directions. [ABBA runner and comparison](../worlds/ville-paris/check-tag-pacing.py)

| S5 run in order | Release | Action p95 | Action − socket SRTT p95, zero retransmissions | Within socket SRTT + two ticks |
|---|---|---:|---:|---:|
| A1 | Existing setting | 213.1 ms | 125.90 ms | 0/24 |
| B1 | Immediate TCP send | 115.5 ms | 28.10 ms | 23/23 |
| B2 | Immediate TCP send | 110.5 ms | 20.66 ms | 23/23 |
| A2 | Existing setting | 219.8 ms | 134.12 ms | 0/24 |

Pooling the two runs per setting gives action p50/p95/max of 193.4/218.9/221.7 ms in A, and 98.2/115.5/116.8 ms in B. In the fully paired subset of 46 sequences with zero retransmissions on both sides, B was faster on all 46. The median decrease was 95.0 ms and the smallest was 57.3 ms. The p95 paired difference B−A was −70.9 ms. The corresponding p95 excess above the acting socket's smoothed RTT across eligible actions was 130.91 ms in A and 26.82 ms in B. The latter meets the two-tick limit in this trial.

| Acting player's TCP connection, both runs pooled | A | B |
|---|---:|---:|
| Measured window | 37.408 s | 27.263 s |
| Server payload bytes sent | 196,460 | 143,848 |
| Server payload bytes/s | 5,251.82 | 5,276.31 |
| Server data segments sent | 429 | 986 |
| Server data segments/s | 11.47 | 36.17 |
| Server payload bytes/data segment | 457.95 | 145.89 |
| All server segments/s, including ACKs | 13.55 | 36.94 |
| Client payload bytes sent / data segments sent | 4,080 / 100 | 4,080 / 100 |
| All client segments/s, including ACKs | 14.17 | 24.03 |
| Server / client TCP payload bytes retransmitted | 0 / 0 | 36 / 0 |

Each cell produced 12 tags, eight blocked views and four misses before the deliberate loss. After the lost reply and replay, the target's score was 13 and the durable revision 25 in all four. The eye-to-eye ranges were 31.59–31.80 m. Comparing both players' and the gate's positions sampled at the historical and commit ticks identified eight changed visibility decisions in A and 14 in B. The measured traffic covers all replicated updates on this participant's socket. Packet headers, off-host path effects and CPU cost per segment need separate measurement for capacity planning.

The control SHA-256 is `237c4cd05caf39a94d6f483de5c7041312b32c6173344e277f5c80e79be3e3e9` and the experimental executable SHA-256 is `5341bab1340a3d18af67b17a72e38b407636a5c99330dc515536587bee4faded`. Each raw cell and its course reside under `bench/out/agent-roadmap/s4-ws-pacing/abba/{A1,B1,B2,A2}/` in the maintainer's checkout. The combined `comparison.json`, SHA-256 `179fd7436e1c34a2e72f640e61ef1395b83648973ec851f95d3cd22a3f259768`, binds all four raw receipts by digest. Pass `--summarize-only` to reproduce it from these receipts without running new sessions.

### Check of the ordinary sporting server

A fifth S5 WebSocket cell used the operator-facing Paris path with `--visit-tag-course` and `--visit-tag-store` and the binary that enables immediate TCP send for a sporting visit. At a measured 31.63 m, all 24 ordinary decisions matched the view, including five for which a selection against the commit-time gate would have differed. Action p50/p95/max was 100.8/111.5/119.5 ms. The acting socket's smoothed RTT p95 was 95.12 ms in the 22 sampled intervals with zero namespace TCP retransmissions. P95 paired excess was 16.38 ms, and all 22 stayed within two ticks above SRTT. The cut dropped 28 packets. All three clients read score 13 and revision 25 after retry with the new session. Another functional UI run shared the laptop during this check.

The executable SHA-256 is `29d49c2e8c7c5db92cc73e3f33f17931025daf8d79e135d4f3a6ac24c6747320`. The complete receipt is `bench/out/agent-roadmap/s4-ws-pacing/ordinary-sport/receipt.json`, SHA-256 `f8b6bcec940f875709da4b39339911b726bda65ea63ed43daa319f91c7ddfc6a`.

## WebTransport transport RTT and reliable-stream recovery

Two S5 runs used the ordinary sporting server above and Chromium 155.0.8059.84. Each run started a fresh journal, network namespace and three authenticated or observing SDK sessions. The acting player and the target stood 31.62 m apart on the same published bridge path. Each run returned 12 tags, eight blocked decisions and four misses. Both refused the separate expired view and recovered score 13, revision 25 after the reply cut and actor rejoin.

| Measured interval | First run | Second run |
|---|---:|---:|
| Regular decisions | 24 | 24 |
| Intervals containing repeated reliable STREAM data | 3 | 0 |
| No unambiguous request-packet RTT with corresponding ACK delay | 5 | 3 |
| Eligible intervals | 17 | 21 |
| Action latency p95, all 24 | 140.5 ms | 114.4 ms |
| QUIC packet → first ACK p95, eligible | 103.679 ms | 112.429 ms |
| Transport RTT p95 after peer ACK delay, eligible | 99.109 ms | 94.127 ms |
| Paired action latency minus transport RTT p95, including 2 ms guard | 59.270 ms | 35.727 ms |
| Within one transport RTT plus two 30 Hz region ticks | 17/17 | 21/21 |

The two-tick limit is 66.67 ms. All 38 attributable decisions met the limit, with 43.964 ms pooled p95 paired excess. The remaining ten sample intervals include deliberate duplicate writes, reliable-stream retransmissions or ambiguous ACK timing. Exclusions overlap. These two short trials on one shared host leave the percentile for the full population of retransmission-free actions open. The receipts retain every action duration, including the full distribution with recovery active. This transport test measures a three-client game on the 31.62 m segment.

The optional runner records Chromium's default-mode NetLog and the existing send-side STREAM trace of the pinned Quinn stack (quinn 0.11.12, quinn-proto 0.11.19, wtransport 0.7.2). Both endpoints run on the same host. The harness opens the first player alone, then admits the target, observer and rejoining player in order. The analyzer binds the first Chromium WebTransport source to its UDP endpoint and the first Quinn game-stream handle, stopping at the authenticated departure. It cross-checks the offsets of 79 and 75 received byte ranges against the corresponding server sends. [Packet and range analyzer](../worlds/ville-paris/check-tag-quic.py)

For each selection the browser clock records submission, SDK result arrival and the length of the ordinary framed request. The analyzer accepts a unique matching original application-stream write in one 1-RTT packet. It finds the first ACK that includes the packet number and excludes holes. The RTT sample is that packet's send time to the browser's ACK receive event, less the peer's declared ACK delay **only when this packet is the largest acknowledged by that ACK**. This measures a contemporaneous transport RTT independently of the application TimeSync and region tick. The paired comparison deducts another 2 ms from the measured RTT for integer-millisecond NetLog events and ACK-delay quantization. An ACK may arrive after the application response.

On each stream, the analyzer intersects sent ranges with the bytes previously framed by that sender. Partial overlaps and repeated final offsets count. It coalesces ranges belonging to the same client packet before detecting overlaps. It excludes intervals containing repeated ranges at either endpoint or a client packet marked as a retransmission. A 3 ms guard on both sides of the action accounts for clock alignment. Over the first actor's complete session, the trace found 39 server and three client stream repeats in run one, and 32 server and five client repeats in run two. The first run includes a server repeat after timed selections. Server events describe frame construction and client events describe sends and receives. Loss of a datagram carrying only an ACK, probes without repeated data, and the network's precise reason for dropping a packet are outside the reliable-stream test.

Run the same cell and regenerate the compact receipt from the retained endpoint logs with:

```sh
python3 worlds/ville-paris/check-tag-wire.py "$manifest" "$sporting_server" "$credential_issuer" "$out" \
  --sdk-root "$built_checkout" --transports webtransport --quic-trace
python3 worlds/ville-paris/check-tag-quic.py "$out/webtransport"
python3 worlds/ville-paris/test_tag_quic.py
```

In the maintainer's checkout, the compact results are under `bench/out/agent-roadmap/{s4-quic-verified,s4-quic-repeat}/webtransport/transport.json`. Their SHA-256 digests are `9d82434aada5329f55bddc0aa3700f2b760929a5a14f61c1265e05c3a067118b` and `ff1717ec2f513a9b7b74fe785f48453c3684271236fdec1e14dec3a59dcfefc0`. Each binds the probe output, complete NetLog and server log. The first full game receipt has digest `b7eaaddf1356a347e922c1e9e7beeb684ed8c8695056ea6f0447a871d1416a0c`. The second, including the integrated transport summary, has digest `016f3e9b6db3d3e539b235c2e68a3a6db2433df8c2af86e133115b4c9eb35a5e`.

## Moving player on a synthetic multiplayer floor

The two players and one observer use the ordinary sporting gateway on a 12 × 110 m flat floor cooked from two triangles in arbitrary local coordinates. The fixture has no Earth frame. It exercises live movement, tick-specific replication, score and reconnection. The published bridge remains the separate mapped distance and support control. The mapped 100 m quay case remains open.

The second player walks from its assigned spawn to a point 100 m along the local floor axis relative to the first player’s actual spawn. In the moving condition, its own production SDK sends ordinary `paris.stroll/1` intents on the transverse axis through all 24 selections. It reverses on its own replicated position and comes to a stop before the lost-reply exercise. In the stationary condition it stays at its endpoint for the entire selection series. The sessions share the same moving game gate, region binary, SDK and generated content.

Each client retains the second player's position only when its SDK accepts an actual transform update for that entity at the named tick. The check compares the coordinates recorded by all available replicas at each original view tick and each committed result tick. An absent sample stays absent. The moving condition requires more than two metres of transverse travel across the sampled views, multiple changes of direction and an observed view-to-commit displacement above 20 cm. The measured outputs are replicated state and the answers returned by the existing scoring system. Later-pose geometry and rendered views require separate evidence. [Fixture and runner](../worlds/ville-paris/check-tag-playground.py)

```sh
python3 worlds/ville-paris/check-tag-playground.py "$sporting_server" "$credential_issuer" \
  "$out/moving" --sdk-root "$built_checkout"
python3 worlds/ville-paris/check-tag-playground.py "$sporting_server" "$credential_issuer" \
  "$out/stationary" --sdk-root "$built_checkout" --stationary
```

Both moving sessions assigned entities 3 and 4, then entity 5 to the returning player. Each scored 12 tags, eight blocked selections and four misses. All three replicas recovered score 13 and revision 25 from the original lost-reply transaction. One additional WebTransport submission expired at 207.7 ms in the deliberate duplicate control. The trace identified a client retry packet during that submitting interval. The game recorded a refusal and the next fresh operation completed. The latency distribution and QUIC exclusions retain the refused operation separately from the 24 committed selections.

| Moving session, S5 | WebSocket | WebTransport |
|---|---:|---:|
| Stroll intents during play / direction reversals | 258 / 16 | 261 / 16 |
| Observed transverse span | 3.445 m | 3.673 m |
| Player separation across the sampled views | 99.977–99.997 m | 99.978–99.995 m |
| View ticks received identically by all three clients | 24/24 | 24/24 |
| Commit ticks received identically by all three clients | 24/24 | 22/24 |
| View-to-commit displacement, median / maximum | 0.406 / 0.547 m | 0.401 / 0.535 m |
| Displacement above 20 cm on the acting player's replica | 23/24 | 22/24 |
| Committed action p95 | 125.7 ms | 131.8 ms |
| Eligible intervals within independent RTT + 66.67 ms | 23/23 | 22/22 |
| Paired excess p95 on eligible intervals | 34.06 ms | 43.825 ms |

For WebTransport, one observer commit frame and one moving-player commit frame were absent. The acting player's replica had the two named poses for every committed selection. Of 25 WT submissions two intervals contained repeated reliable STREAM data, two lacked a precisely attributable RTT, and exclusions overlap. WebSocket applies the existing namespace TCP retransmission filter. These are short runs on one shared laptop.

The initial stationary pair retained its successful WebSocket cell and an incomplete WebTransport cell. During the intentional cut, the latter failed to see the next journal commit within three seconds. It did not demonstrate recovery. This run supplies no later session verdict and the logs do not establish the cause. Its partial game receipt has SHA-256 `39f4f45f8f03dc87c015431a773b0a1046ba458b5c84bc444f314a63091fa9c0`.

The repeated stationary pair passed on both transports. Transverse span and every observed view-to-commit displacement were zero. All three sessions agreed at 24/24 view ticks in both runs and at 24/24 WS and 22/24 WT commit ticks. Each recovered score 13 and revision 25. The existing gate comparison distinguished historical and commit-time visibility in six of 24 WS selections and five of 23 WT selections with both gate samples. Action p95 was 118.5 ms on WS and 114.5 ms on WT. The independent RTT test passed 22/22 eligible WS selections and 21/21 WT selections.

The local raw files live under `bench/out/agent-roadmap/s4-playground/`. The `moving/replicas.json` summary has SHA-256 `1fd4f6f28cd894905d39f51ff93b8d98af392da049111f87dd11f23e3be7d76d` and the `stationary-repeat/replicas.json` summary has `092b54896281b503a2f64c05760b07d8adbfaf7ec9ed850950adf2b923a45437`. Each binds its underlying game receipt. Both runs cooked fixture manifest `0115efd8e12846e0af8e5eab08f42296f28056d3bcfe03fccb89c1584861df8d` and used the ordinary sporting server `29d49c2e…`.

## Two regional gateways on the mapped bridge

Two ordinary Paris processes shared the score store, regional history, ID ledger and 30 Hz test clock on one Linux host. The shooter's SDK used gateway A. The target, moving gate and observer used B. The target walked 99.98 m on the bridge grid. A assembled its own local and remote poses at the displayed tick. Each round compares the decision with the line through both players and the moving gate at that tick. The obstacle had moved far enough by commit to change the geometric answer in four rounds on each transport.

| S5, 24 committed actions per transport | WebSocket | WebTransport |
|---|---:|---:|
| Tagged / blocked / missed | 12 / 8 / 4 | 12 / 8 / 4 |
| Matching displayed ticks on A, B and observer | 24 | 24 |
| Submit to correlated reply, p50 / p95 / max (ms) | 102.4 / 128.5 / 128.7 | 115.5 / 209.8 / 233.2 |
| Submit until all three replicas saw the credited target revision, p95 (ms) | 200.3 | 239.6 |
| Within application echo RTT + two ticks | 24 / 24 | 22 / 24 |
| Bidirectional outage (ms) | 2,000.7 | 2,001.0 |
| Reconnect admission elapsed (ms) | 281.1 | 841.4 |

The shooter first recorded all 24 actions as pending. During a separate lost-reply trial B and its observer saw the point while A still waited. After reconnect A replayed the original operation and recovered identical result bytes. All three readers finished with 13 points at revision 25. A separate WebTransport request expired and was refused. On WebSocket, 22 intervals had zero namespace TCP retransmissions. All 22 met socket RTT plus two ticks, with 40.03 ms p95 above socket RTT. The first regional WebTransport run recorded application echoes. A separate traced run on the same transport measured the connection's RTT.

Run the wire trial from the repository root using a built SDK checkout. Add `--route-view` and choose another output directory for the actual route page, which checks the draw calls and submits through the ordinary controls. The page recorded two actions per transport. [Rendered results](../worlds/ville-paris/visit/route/sport.md)

```sh
python3 worlds/ville-paris/check-tag-wire.py "$manifest" "$paris_server" "$issuer" "$out" \
  --sdk-root "$built_checkout" --regional --bridge-100m
```

The wire receipt is `bench/out/agent-roadmap/s5-regional-wire/receipt.json`, SHA-256 `6cc05e718d87fbeace406819a32d6fc5b7fea458909284270097e6ed78b11da8`. It records the clocked server binary, manifest, S5 profile, per-action timings, score revisions and original/replayed bytes.

### Attributing the regional WebTransport interval

Add `--transports webtransport --quic-trace` to the wire command and use a fresh output directory. Match the browser's UDP endpoint and the shooter's admission in gateway A's trace, then compare STREAM offsets with the packets received on that connection. The target and observer have separate admissions on B. Reconnection creates another session.

Of 24 committed actions in the traced run, 14 had a uniquely attributable request and ACK with no repeated reliable stream bytes. All 14 met the two-tick allowance above their adjusted QUIC RTT. Their action p95 was 133.8 ms, their adjusted RTT p95 was 107.454 ms, and the conservative p95 of the **paired** excess was 59.177 ms against a 66.667 ms allowance. Ten actions were excluded. Six intervals had repeated server stream data, four had an ambiguous ACK delay and the deliberate duplicate had an ambiguous request packet. One interval had overlapping causes. The trace describes this independent run and does not identify the cause of either slower response in the first run.

The local receipt is `bench/out/agent-roadmap/s5-regional-wire-quic/receipt.json`, SHA-256 `c91c0aed34a5483ef9cddb8a4683dc5487b6195dba37f788f757f48caa56f849`. Its `webtransport/transport.json` records the exclusions per action. The receiver finished with the same 13 points at revision 25 after the two-second outage. [Trace classifier](../worlds/ville-paris/check-tag-quic.py)

For a two-player bandwidth baseline, sum the outgoing game STREAM lengths on the shooter's verified A connection from the first submit to the final reply of the 24 rounds. Over 17.574 s the gateway framed 111,154 bytes (6,325 B/s). Tracking the union of stream offsets and excluding bytes already framed before the window gives 105,268 new bytes. This includes reliable sporting poses, scores, action replies and other game messages on that stream. Datagram motion, transport headers and the other two sockets require separate accounting for a whole-client bandwidth budget.

## From a durable point to the three regional replicas

The four S5 cells below used the same sporting server and public Grenelle bridge course. The shooter connected to A. The target and observer connected to B. In the six-player cells, two additional authenticated players on each gateway moved during the trial. Each cell committed 24 ordinary actions, including 12 points. A separate lost-reply operation recovered the original commit on reconnect.

The score store records a trace timestamp after the atomic replacement and directory fsync, under its transaction lock. Each SDK brackets the first application and read of the exact scored revision using the same host's wall clock. The table gives conservative millisecond intervals to the **last of the three measured clients**. Each percentile uses paired observations for the same point. With 12 points, nearest-rank p95 equals the largest observed delay.

| Players / transport | Time to last score reader, p50 (ms) | Time to last score reader, p95 (ms) | Points with quiet transport intervals | Quiet p95 (ms) |
|---|---:|---:|---:|---:|
| 2 / WebSocket | 79.9–81.9 | 149.9–151.9 | 8/12 | 141.7–143.7 |
| 2 / WebTransport | 79.3–81.3 | 170.9–172.9 | 7/12 | 140.8–142.8 |
| 6 / WebSocket | 85.7–87.7 | 149.8–151.8 | 8/12 | 149.8–151.8 |
| 6 / WebTransport | 114.5–116.5 | 200.0–202.0 | 6/12 | 128.4–130.4 |

On the six-player WebTransport run the shooter's score-copy p95 was 134.4–136.4 ms, the target's 200.0–202.0 ms and the observer's 167.9–169.9 ms. The median reply to the submitted action was 108.5 ms. These are separate events. The observed last reader varied across points. A longer run is needed to estimate tail frequency.

For WebSocket the quiet subset requires zero new TCP retransmissions in the isolated namespace from submission through the read on all three SDKs. For WebTransport the score-delivery audit joins each successful browser admission, account, controlled entity and region-local session with its own UDP endpoint, Quinn handle and received STREAM offsets. For each reader it excludes repeated STREAM bytes or FIN in either direction and client retry packets from commit through the upper bound of that reader's observation with a 3 ms guard. The table requires quiet intervals on all three connections. The per-socket results also report their individual exclusion counts. Earlier losses can still delay delivery on an ordered stream.

To reproduce, add `--score-commit-trace --quic-trace` to the regional bridge command. For six players also add `--score-background-players 4`. Run the following on the completed cells to reproduce the socket-level measurements. The uncompressed server logs and Chromium NetLog are required for the second command.

```sh
python3 worlds/ville-paris/check-tag-score.py "$out/websocket"
python3 worlds/ville-paris/check-score-delivery.py "$out/webtransport"
```

The local sources are `bench/out/agent-roadmap/s5-regional-score-q-0/receipt.json` (SHA-256 `c922699ac6e58dda50c9de569ccb02017b7b044d2526941fc8c01eaa0086a2b0`) and `s5-regional-score-q-4/receipt.json` under the same parent (`77de8e24650405fa24a614bf91a4c7045a391dac109a8b53c3aec369f7db41c3`). Each cell contains the latency observations for every revision. [Score trace analysis](../worlds/ville-paris/check-tag-score.py) · [QUIC recipient attribution](../worlds/ville-paris/check-score-delivery.py)

### Isolating the shooter's connection during a durable point

The compact-pose build repeated the six-player S5 run. All four moving background clients independently applied the 25 revisions and 13 received points. The fault filter recorded the original shooter's local and server ports before admitting another client. The second and third players on A, the target on B and the observer on B read point 13 while the shooter's own result was still pending. After reconnect the correlated result used the same receipt bytes and commit tick.

| Original shooter connection | WebSocket | WebTransport |
|---|---:|---:|
| Bidirectional loss duration (ms) | 2,000.39 | 2,000.57 |
| Dropped downstream / upstream packets | 87 / 4 | 13 / 3 |
| Time to last primary score reader, p95 over 12 points (ms) | 116.6–118.6 | 166.4–168.4 |
| Quiet points / p95 to last reader (ms) | 2 / 88.9–90.9 | 5 / 151.5–153.5 |

A previous trial on the same compact build filtered the whole gateway's outgoing port. Its WebTransport cell completed 24 normal actions. During the lost-reply control, Chromium sent the request and retried the same stream offsets four times. The server trace contained no revision 25. The temporary journal was unavailable after that run, so the evidence cannot establish whether the original request reached adjudication or had expired. This partial result is retained in `bench/out/agent-roadmap/s5-regional-score-q-4-compact/`. The successful isolated trial used server SHA-256 `8d160fed307c23d3d120551f43020d49e5cabe9340ffed444d183765937b89be` and produced `s5-regional-score-q-4-compact-isolated/receipt.json` under the same parent, SHA-256 `f2e173fc4dbcdd9ac33c3e4237beae1defd9491b1effd4dcce951dd7111a1584`. Independent runs and small sample counts preclude assigning the latency difference to the pose encoding.

### First publication on each gateway and delivery to the last score reader

On the 100 m Grenelle bridge, six moving or sporting players and one observer stayed connected for 96 ordinary attempts per transport. Each transport produced 48 target points, 32 blocked attempts and 16 misses. The four background players each applied all 97 action revisions and 49 points including the separate lost-reply control. The public queues accepted every matched enqueue. Each ordinary session received one matching enqueue per measured score field and revision. The reconnected shooter first saw the final target score in an entity snapshot.

The traced boundary brackets acceptance of an exact reliable component by the public FIFO of one gateway session. The signed B minus A interval compares the first acceptance on each gateway, including the background sessions. A browser brackets application to its SDK world and the first typed read. The tables show nearest-rank p95 with timer bounds, in milliseconds. Percentiles for successive stages can come from different points. [Measurement procedure](../knowledge/oracles/regional-score-publication.md)

| Target points | Count | Commit → first queue A | Commit → first queue B | First queue B minus A | Commit → last reader’s queue | Last reader’s queue → SDK | Commit → last of three SDKs |
|---|---:|---:|---:|---:|---:|---:|---:|
| WebSocket, all | 48 | 8.744–8.748 | 95.426–95.428 | 88.145–88.148 | 95.488–95.547 | 66.234–68.236 | 145.841–147.841 |
| WebSocket, quiet | 30 | 29.424–29.427 | 95.426–95.428 | 88.145–88.148 | 95.488–95.547 | 67.080–69.085 | 145.841–147.841 |
| WebTransport, all | 48 | 5.581–5.586 | 123.838–123.847 | 119.745–119.761 | 124.089–124.097 | 163.005–165.006 | 212.347–214.347 |
| WebTransport, quiet | 20 | 5.296–5.299 | 63.897–63.899 | 61.235–61.241 | 63.953–63.959 | 71.777–73.781 | 125.747–127.747 |

The WebSocket quiet predicate covers the namespace from submission through all three reads. The WebTransport predicate covers each of the three identified connections from commit through its own read, with the existing clock guards. In those 20 quiet WebTransport points the target finished last eight times, the observer nine times, and their browser brackets overlapped three times. Their queue-to-read p95 intervals were 48.956–50.964 ms on the target and 71.777–73.781 ms on the observer. Over all 48 points the median signed B minus A gap was 29.6 ms on WebSocket and 27.8 ms on WebTransport.

WebSocket revision 65 reached the first A queue at 159.456–159.458 ms after commit and the first B queue at 164.988–164.991 ms. Another player on B received that first enqueue. The target’s queue accepted the same score at 561.872–561.876 ms and its SDK read it at 617.559–619.559 ms. The observer on B read it at 614.559–616.559 ms. The namespace recorded zero TCP retransmissions across that point. The timestamps establish where this time elapsed. They leave the reason for the gap between B’s session enqueues open. WebTransport’s longest point, revision 73, reached the target’s queue at 189.311–189.320 ms and its SDK at 306.636–308.636 ms. Quinn also emitted repeated game-stream data on that connection during the measurement.

To reproduce, append `--score-publication-trace --score-rounds 96 --score-background-players 4 --quic-trace` to the regional bridge command. The completed local directory is `bench/out/agent-roadmap/s5-regional-publication-q4-48-window`. The receipt SHA-256 is `070ad990a4031de8b98c8f4f2c6ed156f1036a6d572a887d11316c285f394ab1`. The two `score-publication.json` digests are `5bdeb78a44a4cad461fd1af482a250855ce6d188fedcfa6391a040baa583704e` for WebSocket and `19da44dd480f4df49163444a350fd7b09cc96651ea302caddd81f65d4412b0d5` for WebTransport. An earlier attempt in `s5-regional-publication-q4-48` stopped at a TimeSync timeout after one regular point during concurrent local workloads. Its logs remain separate from the 48-point distributions.

### Journal and router stages under matched tracing modes

A single Linux server build served the same Grenelle bridge to six players and an observer. Both regional processes used the same executable, SHA-256 `461180aba1d3b0ef7b2a067e860e3274b7c2bc2fc0537403256e803c8800ac39`. On B the measurement records every attempt to lock the journal and the first successful read of each revision, including decoding and validation. It brackets the actual local target or mirrored shooter component write. On both gateways, one dispatch number ties the region broadcast to the mutex acquisition and each session's FIFO acceptance. The deferred mode collects at most one timestamp pair per open session for that message and writes the trace after releasing the mutex. The synchronous control writes each acceptance inside the mutex. Both compute the component fingerprint once before taking the mutex.

Each ordinary population below contains 48 target points from 96 committed actions. The observers of the same score were the shooter on A, the target on B and the observer on B. The four additional moving sessions received all 97 action revisions and 49 points, including the separate lost-reply control. Values are nearest-rank p95 in milliseconds. The count of busy points indicates at least one failed, nonblocking B transaction attempt whose start fell between the durable commit and the successful B read. The fanout interval ends when the router has called all recipient sinks, before mutex release.

| Mode, transport and sample | Points | Busy points | Commit → B read begins | B read and validation | B ECS write ends → region offers change | B router fanout | Commit → last SDK read |
|---|---:|---:|---:|---:|---:|---:|---:|
| Deferred WS, all | 48 | 18 | 127.889 | 3.897 | 4.183 | 0.030 | 178.562–180.562 |
| Deferred WS, quiet | 31 | 11 | 127.889 | 4.038 | 6.150 | 0.030 | 178.562–180.562 |
| Deferred WT, all | 48 | 17 | 125.563 | 3.338 | 3.512 | 0.034 | 205.624–207.624 |
| Deferred WT, quiet | 26 | 9 | 158.477 | 3.373 | 3.512 | 0.030 | 205.624–207.624 |
| Synchronous WS, all | 48 | 15 | 129.833 | 3.523 | 5.928 | 0.227 | 186.938–188.938 |
| Synchronous WS, quiet | 33 | 12 | 157.312 | 3.523 | 5.928 | 0.227 | 206.868–208.868 |
| Synchronous WT, first, all | 48 | 20 | 157.075 | 3.591 | 3.108 | 0.542 | 237.526–239.526 |
| Synchronous WT, repeat, all | 48 | 19 | 122.846 | 3.646 | 5.838 | 0.503 | 183.139–185.139 |

For the deferred runs, the commit-to-read p95 among points with a busy attempt was 153.296 ms on WS and 189.282 ms on WT. Without an observed busy attempt it was 31.279 ms and 32.533 ms. The first post-commit attempt began within 31.232 ms at p95 on WS and 31.746 ms on WT. On deferred WT, revision 89 encountered five consecutive busy B ticks before its first successful read at 189.282 ms. That point satisfied the quiet connection checks. These observations locate both failed acquisition and time until B's next tick. A’s periodic score reads were uninstrumented in this comparison, so the identity of the competing transaction and CPU scheduling delays remain open.

The p95 measured read-end to local component-write start was under 0.25 ms across the five all-point cells, and the write itself took under 0.04 ms at p95. The region's broadcast-call start to gateway recognition, which includes delivery through the in-process link, took under 1 ms at p95 across those cells. Deferring trace output shortened measured B fanout in this sample. The two synchronous WT repetitions show that end-to-end p95 also varies substantially at the same setting. The earlier 397 ms interval between two B session enqueues on WS revision 65 did not recur in these cells. The experiment does not identify its sole cause.

The oracle checked monotonic order from commit through the first successful read, the actual ECS write, the broadcast, router acquisition and every recipient enqueue. It also matched the exact original recipient roster to the batch counts and checked B's tick sequence for gaps. A changed or absent record for a measured B component, a missing read tick, or a missing recipient fails the audit. Across the five cells the browser wall-clock readings around SDK application agreed with its monotonic callback clock within 1.1 ms. The CPU scheduler's per-task wait accounting was unavailable.

For the deferred WS and WT cells, and the synchronous WS cell, the quiet predicate is the one defined above. On both synchronous WT passes there were game-stream retransmissions during ordinary play. After the last timed action the original shooter's Quinn handle emitted 46 and 50 game-stream frames, respectively, through re-admission. Neither pass had repeated game-stream bytes or FIN in that interval, so the strict QUIC positive control failed. Both sockets recovered the final score with the original receipt. The two WT control rows retain the independently measured raw stage timings. Their quiet classifications remain unknown.

Use the same 96-attempt regional bridge command with `--score-stage-trace deferred` or `--score-stage-trace sync`. Receipts are under `bench/out/agent-roadmap/s5-regional-score-stages-{deferred-full,sync-ws}`; the full deferred receipt has SHA-256 `2158e73c9920a69bfb95d9620a5d507d3557ac2f8eb1a60deab5143b6965cf17`. The two synchronous WT raw stage reports live in `s5-regional-score-stages-{sync-full,sync-repeat}/webtransport/score-stages-raw.json` under the same parent. For those cells run `python3 worlds/ville-paris/check-tag-stages.py CELL sync --unconfirmed-quic`. That replay accepts only the specific missing positive-control observation and suppresses all quiet aggregation. An earlier deferred WS pass in `s5-regional-score-stages-deferred-48` completed its 48 points and cut, then hit a runner timeout waiting for a browser exit specific to QUIC capture. Its raw logs were audited separately and its points are excluded from this table. [Stage oracle](../knowledge/oracles/regional-score-publication.md)

### A scored reliable frame from its public FIFO to the browser

Two independent WebTransport runs on the Grenelle 100 m bridge used the same executable, Chromium SDK, S5 profile, six players and one observer. Each contained 96 ordinary actions, 48 target points and one point recovered after a two-second interruption of the shooter’s connection. For each run the writer and SDK agreed on the exact framed offset range for all 435 score observations across the shooter (A), target (B) and observer (O). The recovering shooter’s first observation came from the new session’s snapshot. The whole-prefix timing below accounts for earlier stream bytes required to deliver the given frame in order. [Frame and STREAM audit](../worlds/ville-paris/check-score-stream.py)

Ordinary target points, p95 in milliseconds. “Quiet” requires all three original connections to pass the existing commit-to-reader guard. Each column reports its own percentile. Writer return means the transport accepted the application’s bytes. Quinn timestamps construction of a STREAM frame and Chromium NetLog timestamps its observation. The cross-clock columns retain their ±3 ms envelope; values crossing zero leave sub-millisecond ordering unresolved.

| Run, window | Reader | Points | FIFO → dequeue | Write call | Return → first STREAM | All score bytes framed → observed | Score complete → continuous prefix | Prefix → SDK stream read |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 1, all | A | 48 | 0.255–0.259 | 0.129 | 7.983 | 46.1–52.1 | 15–17 | −0.6–5.4 |
| 1, all | B | 48 | 0.353 | 0.045 | 23.686 | 45.2–51.2 | 83–85 | 1.0–7.0 |
| 1, all | O | 48 | 0.511–0.512 | 0.064 | 18.391 | 45.8–51.8 | 15–17 | 0.3–6.3 |
| 1, quiet | A | 31 | 0.259–0.261 | 0.134 | 0.779 | 46.1–52.1 | 13–15 | −0.6–5.4 |
| 1, quiet | B | 31 | 0.355–0.356 | 0.017 | 23.686 | 43.4–49.4 | 13–15 | 1.1–7.1 |
| 1, quiet | O | 31 | 0.511–0.512 | 0.086 | 18.391 | 45.1–51.1 | 8–10 | 1.1–7.1 |
| 3, all | A | 48 | 0.257–0.259 | 0.070 | 15.346 | 45.5–51.5 | 12–14 | −0.2–5.8 |
| 3, all | B | 48 | 0.647–0.648 | 0.091 | 19.652 | 44.9–50.9 | 15–17 | 0.7–6.7 |
| 3, all | O | 48 | 1.105–1.106 | 0.051 | 36.496 | 150.0–156.0 | 14–16 | 1.2–7.2 |
| 3, quiet | A | 30 | 0.257–0.259 | 0.285 | 15.346 | 45.6–51.6 | 12–14 | −0.2–5.8 |
| 3, quiet | B | 30 | 0.474 | 0.097 | 2.670 | 41.6–47.6 | 11–13 | 1.6–7.6 |
| 3, quiet | O | 30 | 1.105–1.106 | 0.051 | 0.463 | 45.0–51.0 | 12–14 | 2.2–8.2 |

For 57/144 ordinary point reads in run 1 and 40/144 in run 3, Chromium already held the complete score frame while waiting for lower stream offsets. In run 1 the observer waited a further 122 ms at revision 73; run 3 reached 127 ms on the observer at revision 11. At least one receiver segment straddled an application-frame boundary in 127/144 and 132/144 reads. Repeated offsets left more than one compatible source copy for 12/144 and 14/144 reads. The per-event receipts retain the clipped intersections and each plausible source. On the original shooter socket during the 96 ordinary actions, Quinn framed repeated game data or FIN 175 times in run 1 and 166 in run 3, and the client did so 12 and 10 times. The quiet commit-to-last-SDK-read p95 was 118.6–120.6 and 95.3–97.3 ms; across all points it was 181.3–183.3 and 215.4–217.4 ms.

The historical positive control searches from the end of the last ordinary action to the departure of the original socket. Runs 1 and 3 passed with three and one late repeated STREAM ranges, respectively. All four preceded the unique 64-byte cut request; the latest repeat preceded the durable outage commit by 184 and 125 ms respectively, whereas the cut requests left 70 and 66 ms before it. Run 2 completed all gameplay and recovered its 49th point, but had zero repeats in that historical window. Its transport receipt stays incomplete. During ordinary actions it still recorded 160 server and 19 client game-stream repetitions.

The runner installs a downstream drop before sending the cut request. A narrower check starts 3 ms after the identified cut request’s NetLog transmission and ends 3 ms before the durable commit time plus the measured two-second bidirectional hold. Each of the three runs recorded **zero repeated game-stream offsets or FINs on the shooter during this proven subset of the outage**. Quinn continued constructing fresh ranges (12, 11 and 10 frames, covering 3,260, 3,565 and 3,564 bytes). The firewall counted 13/13/6 downlink and 3/3/3 uplink drops and all three SDK trials recovered the exact committed answer. These observations establish application recovery and leave a blackout-induced retransmission of the shooter’s game stream unconfirmed. [Outage interval audit](../worlds/ville-paris/check-score-outage.py)

Reproduce with the regional bridge wire command plus `--transports webtransport --quic-trace --score-stage-trace deferred --score-both-readers --score-background-players 4 --score-rounds 96 --score-stream-trace`. Use the same instrumented SDK for each run. Local evidence is under `bench/out/agent-roadmap/regional-score-receivers/wt-{1,2,3}/webtransport`. The complete run receipts have SHA-256 `bf7335eb8f2aa62dc333ede2be7c18f9deeadda53befa32125787e303eaff484` and `495476b2815515f907ab58e02b69cd8b22b70954fcec82422dfb475743b3b858`. The intervening incomplete run retains its original logs and the reason for rejection. [Wire runner](../worlds/ville-paris/check-tag-wire.py)

### Mixed reliable poses on the target and absolute poses on its gateway neighbour

Four Grenelle 100 m WebTransport cells used one server and SDK generation, with the S5 profile and the same seven sporting sessions. The cells ran in off, mixed, mixed, off order. In mixed mode only the target (B), moving load-0 (A) and moving load-1 (B) requested suffixes for the reliable sporting display component. The shooter (A), observer (O on B), load-2 and load-3 kept absolute poses. Each new admission reported its own accepted type list in Welcome. The SDK counted actual envelopes before expanding suffixes. The scores themselves used full reliable changes in all four cells. [Negotiation and envelope capture](../worlds/ville-paris/visit/route/check-tag-wire.mjs)

Each cell produced 96 decisions, 48 ordinary target points and a 49th point recovered after a bidirectional interruption. All four background clients applied the ordinary score sequence and the recovered target score. The server and browser agreed on the frame identity for all 435 measured observations per cell. The table gives **reliable game frames / framed bytes** delivered during each ordinary window. It includes the protobuf length prefix, excludes UDP and QUIC headers, and ends before the outage.

| Reader | off-1 | mixed-1 | mixed-2 | off-2 |
|---|---:|---:|---:|---:|
| a | 18,758 / 783,887 | 18,746 / 783,410 | 17,726 / 740,290 | 18,384 / 768,044 |
| b | 18,560 / 780,451 | 18,520 / 498,294 | 17,528 / 471,461 | 18,184 / 764,565 |
| o | 18,560 / 780,451 | 18,552 / 780,113 | 17,528 / 736,854 | 18,192 / 764,898 |
| load-0 | 18,560 / 780,451 | 18,544 / 498,954 | 17,568 / 472,427 | 18,184 / 764,565 |
| load-1 | 18,568 / 780,784 | 18,552 / 499,161 | 17,528 / 471,461 | 18,184 / 764,565 |
| load-2 | 18,560 / 780,451 | 18,552 / 780,113 | 17,536 / 737,187 | 18,184 / 764,565 |
| load-3 | 18,560 / 780,451 | 18,544 / 779,780 | 17,528 / 736,854 | 18,184 / 764,565 |

The ordinary windows lasted 76.7, 76.7, 72.4, 75.2 s in execution order. The seven sockets together received 71.26, 60.24, 60.28, 71.25 kB/s. The target’s mean framed pose sizes in those windows were 42.249, 26.986, 26.982, 42.249 bytes. In the two mixed runs its observer on the same gateway received only absolute poses. Each mixed target also received full changes when a suffix was unavailable or would not shorten the message.

The next table reports the observed number of target score frames that arrived before the corresponding reliable prefix became contiguous. Times are p95 in milliseconds across 48 points per reader and cell. World means the first typed score read after applying the matching received message. The animation time is the first browser callback after the score’s DOM text update. The stream-read, DOM and animation clocks share the browser’s monotonic origin. Comparisons with the host commit retain the wall-clock bracket for World and a ±3 ms guard for the animation callback.

| Cell | Reader (pose format) | Earlier gap / 48 | Complete frame → contiguous p95 | Commit → World p95 | Commit → animation callback p95 |
|---|---|---:|---:|---:|---:|
| off-1 | A (absolute) | 23 | 44–46 | 132.8–134.8 | 134.4–140.4 |
| off-1 | B (absolute) | 19 | 18–20 | 170.5–172.5 | 170.3–176.3 |
| off-1 | O (absolute) | 20 | 85–87 | 185.4–187.4 | 185.6–191.6 |
| mixed-1 | A (absolute) | 18 | 17–19 | 88.9–90.9 | 89.4–95.4 |
| mixed-1 | B (suffix) | 11 | 10–12 | 85.3–87.3 | 90.1–96.1 |
| mixed-1 | O (absolute) | 15 | 12–14 | 108.3–110.3 | 119.3–125.3 |
| mixed-2 | A (absolute) | 22 | 31–33 | 86.7–88.7 | 96.4–102.4 |
| mixed-2 | B (suffix) | 16 | 89–91 | 159.2–161.2 | 160.8–166.8 |
| mixed-2 | O (absolute) | 10 | 54–56 | 196.9–198.9 | 197.1–203.1 |
| off-2 | A (absolute) | 26 | 11–13 | 82.5–84.5 | 82.8–88.8 |
| off-2 | B (absolute) | 16 | 10–12 | 110.1–112.1 | 118.5–124.5 |
| off-2 | O (absolute) | 13 | 8–10 | 91.5–93.5 | 96.7–102.7 |

The target received about 36% fewer reliable bytes per second in each mixed cell. Across all seven sockets, three negotiated readers reduced the combined rate by about 15%. The target’s commit-to-World and animation timings varied between the two mixed repetitions. The observer continued to receive full poses throughout, and also had different tails between repetitions. The four short runs establish the per-socket byte effect and measure the observed latency distribution. Broader transport latency estimates need more independent repetitions.

| Cell | Historical control | All-socket quiet points / 48 | Shooter game-frame repeats inside proven outage |
|---|---|---:|---:|
| off-1 | qualified | 24 | 0 |
| mixed-1 | qualified | 32 | 0 |
| mixed-2 | qualified | 23 | 0 |
| off-2 | unconfirmed | unknown | 0 |

The historical window begins at the end of the last ordinary action and includes preparation before the filter is installed. The narrower outage window begins after the filtered request leaves the original socket. An absent historical witness retains raw byte coverage and marks quiet status unknown. [Outage audit](../worlds/ville-paris/check-score-outage.py)

Run the regional score-stream command with `--score-reader-format off` or `mixed`. Use `python3 worlds/ville-paris/check-score-codec.py --compare ROOT` to verify the four named subdirectories and rebuild the comparison. Raw evidence is in `bench/out/agent-roadmap/regional-mixed-transport`. The four-cell comparison SHA-256 is `353ebe28bcd29148e173d6414cbbe0101894efbb5045843bf3ac83f424a2746b`. The server SHA-256 is `b94e45ea3bc0a92f9caf064095d114f4c75f4629725c0c596b8d9050a4eed0e2` and `session.js` is `7d6f86f61310f141d07a3153cc13440fb3a2e6fb982f4bc696cffb259b393812`. [Comparison and validation](../worlds/ville-paris/check-score-codec.py)

#### Which missing bytes had Quinn already accepted when the score entered the queue?

Two Grenelle S5 runs used the same instrumented server, SDK, Chromium and seven ordinary readers. Each delivered 48 points to the shooter, target and observer. Both recorded the retransmission witness and all three readers observed the recovered score at revision 97 after the shooter rejoined on a new connection. The writer recorded the end of its last completed reliable write and the end of its current offer under the same lock as the score enqueue. These offsets are local to the application stream on each connection. The receiver oracle located every earlier byte still missing just before Chromium observed a contiguous prefix through the score. [Per-session offset measurement](../crates/osage-server/src/gateway.rs) · [Write and gap audit](../worlds/ville-paris/check-score-write-prefix.py)

| Reader format | Delayed observations / 144 | Final missing bytes already accepted / total | Previously established by guarded STREAM or write timing | Enqueues overlapping an open write / 144 |
|---|---:|---:|---:|---:|
| Absolute | 68 | 6,491 / 6,491 | 2,028 | 48 |
| Mixed | 57 | 4,832 / 4,832 | 1,566 | 41 |

All 11,323 final missing bytes lay below the completed-write boundary. Each affected observation contributes its own byte count. At 89 score enqueues the two writer bounds differed, by at most 48 bytes. Acceptance inside those intervals is unknown. No final hole intersected one. Assigning this score priority at enqueue on the same append-only stream could not move it ahead of the observed final holes. The measurement addresses that instant. Earlier scheduling at durable commit and delivery on independent streams require their own trials. A completed write establishes acceptance by wtransport/Quinn. The transport can still buffer, frame and retransmit those bytes before Chromium receives them.

For the absolute run, the p95 commit-to-SDK brackets in milliseconds were 57.1–59.1 on the shooter, 136.8–138.8 on the target and 161.5–163.5 on the observer. For mixed they were 127.3–129.3, 163.1–165.1 and 110.2–112.2. There is one run per format. The direction varies among readers and the 144 observations share a run and score revisions. A latency effect cannot be estimated from these two cells.

Append `--score-writer-bounds` to the regional WebTransport command above with each reader format. The local receipts under `bench/out/agent-roadmap/regional-independent-service/{off-1,mixed-1}/webtransport` include the gap, writer and guarded-priority JSON. The combined comparison SHA-256 is `10d58a2127bab156fc7e981dad6bea39ae6e8819e350d3b53c98c808ec77e121`. Server SHA-256 is `b423cae1bc61db2150720ea0120b541dcaa02b038121eb611ebc8fc0d8af39f9`, and the SDK retained `session.js` SHA-256 `7d6f86f61310f141d07a3153cc13440fb3a2e6fb982f4bc696cffb259b393812`.

#### Received volatile traffic alongside reliable poses

The same four Chromium NetLogs captured incoming QUIC DATAGRAM payload lengths on all seven original connections. The probe supplied the boundaries of the 96-action window. The audit identifies each original socket by its SDK admission, region endpoint and Chromium connection source. It moves each time boundary inward by 3 ms for the lower count and outward by 3 ms for the upper count. Rates use the measured duration of that cell's SDK window. The comparison is receive-side and excludes QUIC/UDP/IP headers, ACKs, control streams and uplink traffic. [Independent datagram audit](../worlds/ville-paris/check-score-datagrams.py)

For this executable, Paris sends a protobuf `ServerMessage` containing a `StateDatagram` without a game length prefix. The pinned wtransport 0.7.2 writer passes the session ID and payload to wtransport-proto 0.7.2. Its HTTP/3 encoder writes a single variable-length quarter stream ID followed by the payload. The captures show RFC HTTP datagrams and only client bidirectional streams 0 (the single extended CONNECT) and 4 (the game) on each measured connection. The quarter stream ID is zero and occupies one byte. Subtracting that byte from each received MESSAGE frame length gives the inferred protobuf size. The remaining bytes can describe multiple volatile component values. [Paris datagram writer](../crates/osage-server/src/webtransport.rs) · [wtransport wrapper](https://docs.rs/crate/wtransport/0.7.2/source/src/datagram.rs) · [HTTP/3 encoder](https://docs.rs/crate/wtransport-proto/0.7.2/source/src/datagram.rs)

Each entry gives reliable game bytes/s observed at the SDK frame boundary, followed by the NetLog-derived bounds for volatile protobuf bytes/s. Reliable game bytes include the framing varint. The volatile measure ends in Chromium’s transport layer.

| Reader | off-1 | mixed-1 | mixed-2 | off-2 |
|---|---:|---:|---:|---:|
| a | 10,217 / 11,767–11,768 | 10,215 / 11,810–11,811 | 10,220 / 11,757–11,758 | 10,217 / 11,744–11,745 |
| b | 10,172 / 11,815–11,816 | 6,498 / 11,768–11,769 | 6,509 / 11,790–11,791 | 10,171 / 11,813–11,814 |
| o | 10,172 / 11,747–11,753 | 10,172 / 11,789–11,795 | 10,173 / 11,785–11,786 | 10,175 / 11,830–11,831 |
| load-0 | 10,172 / 11,757–11,763 | 6,506 / 11,826–11,832 | 6,522 / 11,828–11,829 | 10,171 / 11,798–11,799 |
| load-1 | 10,177 / 11,799–11,800 | 6,509 / 11,746–11,753 | 6,509 / 11,769–11,770 | 10,171 / 11,712–11,713 |
| load-2 | 10,172 / 11,732–11,733 | 10,172 / 11,725–11,726 | 10,177 / 11,762–11,763 | 10,171 / 11,792–11,799 |
| load-3 | 10,172 / 11,784–11,790 | 10,168 / 11,731–11,732 | 10,173 / 11,746–11,747 | 10,171 / 11,781–11,782 |

Across seven readers, the volatile protobuf rate stayed within 82.399–82.480 kB/s. Reliable SDK traffic fell by about 11.0 kB/s in both mixed runs. The sum of received game STREAM and DATAGRAM payload lengths, including STREAM byte overlaps and the HTTP/3 datagram prefix, was about 155.8 kB/s in the two absolute cells and 144.3–144.5 kB/s in the two mixed cells. All rates below use decimal kB/s.

| Cell | Received DATAGRAM frames | QUIC DATAGRAM payload | Volatile protobuf | Reliable SDK | STREAM offsets first seen | Previously seen STREAM offsets |
|---|---:|---:|---:|---:|---:|---:|
| off-1 | 15,797–15,800 | 82.610–82.626 | 82.404–82.421 | 71.256 | 71.238–71.252 | 1.949–1.950 |
| mixed-1 | 15,789–15,792 | 82.605–82.621 | 82.399–82.415 | 60.241 | 60.238–60.253 | 1.605–1.606 |
| mixed-2 | 14,921 | 82.646–82.647 | 82.440–82.441 | 60.282 | 60.271–60.272 | 1.393–1.394 |
| off-2 | 15,491–15,492 | 82.679–82.686 | 82.473–82.480 | 71.246 | 71.245–71.246 | 1.935–1.936 |

STREAM overlap is counted against the complete earlier receive history on that connection. A retransmission whose first copy was lost can be the browser's first observation of that offset. The DATAGRAM events contain lengths and connection identities, with no application sequence, payload or corresponding sender DATAGRAM ledger. They establish observed bytes within the stated bounds. Datagrams lost en route or discarded after transport observation cannot be counted from this evidence. The absent historical repeat witness in off-2 leaves its quiet score classification unknown. Its DATAGRAM observations and original-session identities remain available.

Run `python3 worlds/ville-paris/check-score-datagrams.py ROOT` on the original comparison directory. The separate `datagram-comparison.json` has SHA-256 `5218588cb2500895f4d0ffa9b8f5ff373908b505e5dbb6c4294ecdd330757a02` and binds to the existing `comparison.json` and its saved probe and NetLog hashes.

### Independent reliable score delivery

The two-region Grenelle trial offers `paris.tag_player/1` on a separate reliable WebTransport stream. Four of the seven ordinary sessions request it in the opt-in runs. The shooter on A and target on B both opt in. The observer on B keeps the game stream alongside two of the four moving background players. Every reader still receives the complete initial entity snapshot on the game stream. A new admission after an outage starts with fresh stream offsets. Both streams share connection congestion control and the public outbox. The transport separates their byte ordering once a selected change reaches the writer. [Wire mechanism](../knowledge/algorithms/independent-component-stream.md) · [Acceptance oracle](../worlds/ville-paris/check-score-channel.py)

Each run uses the mapped 100 m bridge, four moving background players, 96 ordinary operations and one deliberately lost reply. The table reports the p95 in milliseconds from durable commit to reading the hit revision from the SDK world. Each reader contributes 48 ordinary hits per run. The final column counts the target frames that arrived in full before the preceding bytes were contiguous on that same connection. All reliable byte rates in the four cells were between 71.23 and 71.28 kB/s across the seven readers, including framing on both application streams.

| WebTransport run | Shooter on A (ms) | Target on B (ms) | Observer on B (ms) | Positive prefix waits, A / B / observer |
|---|---:|---:|---:|---:|
| Game 1 | 140.5–142.5 | 138.4–140.4 | 133.4–135.4 | 23 / 8 / 7 |
| Independent 1 | 53.3–55.3 | 89.6–91.6 | 122.1–124.1 | 0 / 10 / 6 |
| Independent 2 | 59.1–61.1 | 157.8–159.8 | 122.9–124.9 | 0 / 10 / 3 |
| Game 2 | 93.1–95.1 | 82.4–84.4 | 96.0–98.0 | 24 / 6 / 3 |

On A, separating the score removed all observed waits behind a complete target frame, and both independent runs had a lower p95. On B, commit to writer-call p95 stayed between 33.5 and 36.0 ms across formats. The first paired comparison favoured the independent stream and the second favoured the game stream. The two regions have different score-publication paths, and the simultaneous observer on B retained the original connection format throughout. These are two run-level comparisons on one local S5 fixture. The ordinary visit continues to use the game stream by default.

The independent stream still orders the shooter’s action and its credited hit. In all 48 hits in each independent run, A wrote the target change first and B wrote the shooter change first. In each of B’s 20 delayed target reads, Chromium already had the whole target frame and was waiting for the preceding action frame of that same revision. All 402 missing bytes across those reads belonged to that action. The longest interval was 93 ms. In that case the writer calls were separated by 885 µs from the end of one to the start of the next. The traces establish the observed byte ordering. They cannot distinguish a dropped packet from all other causes of late delivery. [Per-revision gap attribution](../worlds/ville-paris/check-score-channel-gaps.py)

The WebSocket control received 48 ordinary hits and the recovered score on its original wire format. Shooter, target and observer p95 ranges were 57.2–59.2, 89.2–91.2 and 93.1–95.1 ms. Across all five runs the commit trace matched 2,175 SDK observations and every reconnect recovered revision 97. An independent pass reconstructed frame contiguity on all 1,740 WebTransport observations. The browser read the completed prefix after 0.8–10.3 ms. The campaign used Chromium 155.0.8059.84, server SHA-256 `cb55abf3b9856809660fd7799aa8769615d113ca435b62f05334ad4184e86cfa` and SDK session module SHA-256 `a09034a7b174c01630f578433b42b021ebf08e3eb11ae611742609613ddea511`. A fresh build matched all 75 SDK and protobuf JavaScript files requested during the runs. The five-cell comparison in `bench/out/agent-roadmap/regional-browser-delivery/comparison.json` has SHA-256 `c2b0309438e87041fd4a9fa97ab3d4e8f4d580d18bae0aa45425ae82419f1a58`. The independent replay is recorded alongside it under `clock-replay/`.

Use the regional `check-tag-wire.py` command above with `--score-background-players 4 --score-rounds 96` and one transport. Name the four sequential WebTransport runs `game-1`, `independent-1`, `independent-2` and `game-2`, supplying the matching `--score-channel game` or `--score-channel independent`. Run the WebSocket control as `websocket` with the independent offer. Rebuild the comparison from the raw logs with `python3 worlds/ville-paris/check-score-channel.py ROOT --compare`.

#### Co-writing same-revision changes on B

Four Grenelle S5 WebTransport cells kept the server, SDK, course, seven original sockets, 96 ordinary actions, 48 hits and recovered revision 97 fixed. All four offered the independent score stream to the shooter A, target B and one load player in each region. The ordinary observer on B and two other load players kept the game stream. Each original socket received the same 96 shooter and 48 target component values. The experiment enabled `--visit-tag-pair-writes` on B only in the middle two runs. The gateway classified the existing full Paris values by epoch, revision, role and entity. When the next record was a compatible target, it wrote the two original length-prefixed records in one call to Quinn. Admission and leave continued to fence every pair. [Writer and lifecycle checks](../crates/osage-server/src/webtransport/independent.rs) · [Regional score-pair oracle](../worlds/ville-paris/check-score-pair-writes.py)

| Ordered cell | Joint target writes / 48 on B | B target observations with a prefix wait | Target-score p95 at shooter A (ms) | At target B (ms) | At ordinary observer B (ms) | Isolated-action p95 at target B (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Separate 1 | 0 | 11 | 68.1–70.1 | 102.1–104.1 | 183.0–185.0 | 98.1–100.1 |
| Joint 1 | 48 | 0 | 66.5–68.5 | 105.9–108.9 | 92.0–94.0 | 108.8–110.8 |
| Joint 2 | 48 | 0 | 136.2–138.2 | 109.4–111.4 | 133.5–135.5 | 103.6–105.6 |
| Separate 2 | 0 | 8 | 58.2–60.2 | 115.7–117.7 | 93.7–95.7 | 112.9–114.9 |

The times are brackets from durable commit to SDK World application. In the separate runs the last missing bytes on B belonged to the shooter's action at the same revision, 223 and 162 bytes counted per delayed observation. A had zero target-prefix waits across the four runs. The ordinary observer had 7, 4, 5 and 2 waits. Each opted-in reader received 2,993 independent application bytes over the ordinary window in every run. The co-write removed the target prefix waits in both trials. Its end-to-end p95 moved in opposite directions relative to the neighbouring controls. The four cells are two trials per setting, with shared commits and network conditions within each trial. The packet-level oracle separately identifies first receipt of both score frames in the same Chromium packet. [Packet evidence](../knowledge/oracles/regional-score-publication.md)

On B's measured target writer, the other score was already in the independent queue for 24 and 20 of 48 hits. In the remaining 24 and 28 cases it arrived while the worker waited. The p95 measured collection interval for hits was 545 and 655 µs. The opted-in B load player also co-wrote all 48 pairs in both trials. For each of the 48 actions with no target change, B requested a one-millisecond timeout. Its measured collection p95 was 2.973 and 2.848 ms, against 1 µs in both separate runs. At p95, main outbox dequeue to start of the independent write rose from 0.657 and 0.656 ms to 3.250 and 3.184 ms. The observed interval includes scheduling and the Tokio timer wakeup. These measurements favor keeping the timer disabled by default.

Two earlier producer-traced Grenelle runs show a route to a timer-free experiment. For all 48 hits in each run, B emitted both changes in one region tick. Its action publication returned 83–269 and 84–247 µs before its target publication began. This establishes a shared tick and two separate producer calls. An explicit batch from that tick would need to preserve the routed order and visibility of each recipient. Rebuild the producer receipts with `python3 worlds/ville-paris/check-score-pair-writes.py CELL --producer` on `regional-independent-service/{off-1,mixed-1}/webtransport`.

For the four-cell replay run the independent S5 command above in order `control-1, pair-1, pair-2, control-2`, adding `--score-pair-writes` for each `pair` run. Recompute from the raw sources with `python3 worlds/ville-paris/check-score-pair-writes.py ROOT`. The local comparison under `bench/out/agent-roadmap/regional-coalesced` has SHA-256 `2918f60018e0578b6a7e0a6c8ee0c69ec376628f92c9bc8be85a289b2477b957`. The server SHA-256 is `df589e9419c4bddc5f6c42adabe97fd4674a49493ca3947b21442867da0bf04e`.

#### Grouping B’s publications at the simulation tick

On Grenelle, region B assembled the visible changes to its negotiated score component at the end of the discrete replication pass. For each eligible reader it submitted the already known shooter/target pair from the same tick as one addressed region-link message. Its two halves stayed individually revocable in the scoped queue. Each unmatched action was submitted during the same pass. The independent stream writer preserved the original framing. The previous writer experiment used a one-millisecond lookahead. This option needs no wall-clock deadline. [Region, admissions and transport rules](../knowledge/algorithms/independent-component-stream.md)

Four alternating S5 trials used the same executable, SDK, course, seed 42 and seven original readers. The B target and the independent load reader on B each received all 48 same-revision groups in the grouped trials. Their 48 isolated actions each took the direct path. All original sockets received the expected 96 action and 48 target values. Every trial recovered revision 97 on the new shooter connection. The target received 2,993 independent application bytes in every ordinary window.

| Trial in order | B pairs in one write / one first-received packet (of 48) | B targets waiting for earlier bytes | B target commit → SDK p95 (ms) | Isolated B action dequeue → first write p95 (µs) |
| --- | ---: | ---: | ---: | ---: |
| Individual 1 | 0 / 20 | 19 | 105.839–107.839 | 609 |
| Tick group 1 | 48 / 48 | 0 | 101.101–103.101 | 371 |
| Individual 2 | 0 / 31 | 10 | 109.059–111.059 | 661 |
| Tick group 2 | 48 / 48 | 0 | 109.938–111.938 | 369 |

The target's last missing prefix in the two controls comprised 381 and 201 bytes from that revision’s shooter action, counted per delayed observation. The maximum waits were 109 and 12 ms. The grouped runs placed each complete pair in one first-sent STREAM range and one first-received authenticated Chromium packet. A had zero target-prefix waits in all four runs. The ordinary observer on B recorded 3, 4, 6 and 1. The target’s end-to-end p95 moved down in the first comparison and the second pair of timing brackets overlapped. These two runs per setting do not establish an end-to-end speedup.

For isolated B actions the measured interval around the writer’s gathering decision was 2 µs at p95 in all four cells. The separately measured timed-lookahead trials above yielded 2,973 and 2,848 µs for that interval. The timestamps start after dequeue. Any wait until B completes the simulation’s discrete replication pass is outside this measurement. The reported packet counts use Quinn STREAM offsets and authenticated Chromium NetLog packet numbers, separately from the application write-call intervals. [Packet oracle](../knowledge/oracles/regional-score-publication.md)

Reproduce the previous S5 command in order `control-1, group-1, control-2, group-2`, adding `--score-tick-group` only in the grouped cells. Verify with `python3 worlds/ville-paris/check-score-pair-writes.py ROOT --tick-group` and `python3 worlds/ville-paris/check-score-pair-packets.py ROOT/CELL/webtransport`. The local proof is under `bench/out/agent-roadmap/regional-tick-group`. The comparison SHA-256 is `2df44c73d831fda423a7f1ee2fcf7e572fa6c19f771cf1e1d1af3572c7e7dc25` and the pinned server SHA-256 is `065719795b8f336eb03511f2c618d611aeb15a6ee3c1d345d06b56038d77f283`.

An offline replay of the three slowest target hits in each grouped run joined the pair's byte range to every Quinn STREAM emission through its first complete receipt. In group 1, revisions 33, 25 and 9 each appeared once, respectively 95.1, 52.5 and 29.2 ms after entry to the measured transport write. In group 2, revision 57 appeared once at 37.0 ms. Revisions 11 and 19 first appeared at 6.6 and 0.3 ms and appeared again at 109.9 and 116.1 ms. All six first complete receipts used one authenticated packet. These six tail observations motivate separately measuring the delay until Quinn first records a group and the delay for byte ranges it emits again. The raw rows and per-revision clock bounds are in `bench/out/agent-roadmap/regional-tick-group/tail-emissions.json`.

#### Where the target’s 192 score pairs spent time

The full replay covers all 48 hits in each alternating Grenelle trial. For each hit it starts the target clock at entry to the target’s own transport write. On a control connection the action and target have separate writes. Quinn timestamps the construction of a STREAM range inside the server. Chromium reports the first authenticated receipt of each byte and the time its complete in-order prefix becomes available. The two clocks have a ±3 ms comparison allowance. [Range replay and tests](../knowledge/oracles/regional-score-publication.md#first-construction-repeated-copies-and-contiguous-receipt)

| B target, 48 hits per run | Write entry → first target STREAM (p50 / p95, ms) | First coverage of all target bytes in Quinn → first complete target receipt (p95, ms) | Pairs with bytes re-emitted before their own receipt | Targets waiting for an earlier prefix |
| --- | ---: | ---: | ---: | ---: |
| Individual 1 | 0.243 / 24.691 | 44.727–50.727 | 2 | 19 |
| Tick group 1 | 0.325 / 29.705 | 44.771–50.771 | 0 | 0 |
| Individual 2 | 0.226 / 28.999 | 44.838–50.838 | 0 | 10 |
| Tick group 2 | 0.252 / 13.348 | 46.280–52.280 | 2 | 0 |

All 192 target writes returned before Quinn first recorded their target bytes. The longest write call took 0.461 ms. In grouped run 1, revision 33 spent 95.132 ms **after return** before its first Quinn range and then 42.336–48.336 ms until authenticated receipt. It ranked first both for time to first construction and for total commit-to-SDK time. In individual run 2 the three slowest total hits also ranked first, second and third for time to first construction. The available traces leave transport scheduling, flow control and host scheduling within that first interval unresolved.

In grouped run 2, revisions 11 and 19 both had 42 bytes constructed a second time before receipt. They ranked seventh and sixteenth for time to first construction, yet occupied the top two positions for total time. Their total timing brackets overlap. Either observed construction could have supplied the received bytes. The compatible intervals from construction of a completing byte to receipt are 28.870–138.188 ms and 26.023–147.797 ms respectively. In individual run 1, revision 15 also repeated both records. Revision 65 repeated the action: the target itself arrived 27.161–33.161 ms after its first construction, then waited another 109 ms for the action to open its prefix. Of the 29 positive target-prefix waits across both controls, 28 opened with an authenticated packet whose number was lower than the target’s. Revision 65 opened with a higher packet number. The receiver packet order and repeated offsets establish these distinctions. Matching a particular received copy to a sender packet would require packet-numbered sender evidence.

The 188 remaining pairs had no repeat recorded before first receipt of their own bytes. The two trials per setting contain both a substantial delay to first construction and slow cases with repeated ranges. These observations support tracing the server's interval after write return and the packet-numbered emissions separately. Reproduce the four-cell result with `python3 worlds/ville-paris/check-score-pair-stages.py ROOT`. The local `regional-tick-group/all-pair-stages.json` has SHA-256 `39cfc4891ff2470a4d97641025a7b4398cc53f3a90df56406f43d8bc40e38eee`.

## Reliable pose traffic at two and eight players

Two local simulators each admitted half the moving players and one unanchored observer. The oracle warmed up each population, sent two numbered walking steps per player per tick and read 48 ticks on every socket, first under public visibility and then with the ordinary spatial policy. All players remained close enough to see one another. The public observers saw the players, while each spatial observer saw the global objects. The measurements are serialized protobuf envelope bytes at the SDK. [Reproduction and timing scope](../knowledge/algorithms/shared-region-tick.md#oracle)

| Players + two observers | Mean reliable B/tick, explicit scale | Mean reliable B/tick, unit scale omitted | Reduction |
|---|---:|---:|---:|
| 2, public | 767.00 | 563.00 | 26.6% |
| 8, public | 5,438.75 | 3,908.75 | 28.1% |
| 2, spatial | 532.25 | 396.25 | 25.6% |
| 8, spatial | 4,499.75 | 3,241.75 | 28.0% |

These totals include all recipients. At eight players a nearby player's reliable average fell from 543.875 to 390.875 B/tick, or 11,726 B/s at 30 Hz after the change. Motion datagram volume was identical in both versions. For a nearby player in spatial mode it added 13,573 B/s, making 25,299 B/s across both channels before transport framing. The Q14 16,000 B/s comparison applies to volatile traffic. Counting both channels is necessary to budget the whole sporting session. [Q14 bandwidth measurements](q14-region-interest.md)

Two repetitions of each encoding delivered 5,376 complete observed views in total. After the change, per-region update p95 ranged from 7.96 to 21.45 ms on the shared host. These short runs establish a payload saving. Their timing variability leaves the CPU effect unresolved. The comparison receipt is `bench/out/agent-roadmap/regional-sport-load/comparison.json`, SHA-256 `74016a62fd86071431ad9e942cd67864b21ce590c4568801bd285e4b7e18b26e`.

### Reusing an unchanged orientation across sporting ticks

The reference at `027be88` sends the absolute quaternion of each sporting body. An isolated candidate compared the four float32 bit patterns to the same entity at the immediately preceding complete tick. When all four matched, it sent a two-byte protobuf field directing the reader to reuse the prior rotation. A changed quaternion, new ID or gap in the regional history forced a full rotation. The production encoder keeps sending absolute rotations. [Experimental patch](../worlds/paris/server/tests/experiments/rotation-reuse.patch)

On the Grenelle bridge, ordinary viewers of 16 nearby moving players received 724.375 reliable bytes per player per tick with the reference and 639.375 with reuse, a reduction of 85 bytes (11.73%). The field accounting moved from 119 quaternion bytes to 34 reuse-marker bytes for each nearby socket, saving five bytes on each of sixteen players and one gate per fixed-heading tick. State datagrams measured 1,124.23 bytes per player per tick on public gateways. Spatial gateways measured 454.06–455.44 on the reference and 454.06 on the candidate. The state encoder was identical in both binaries. [Density and tick measurements](../knowledge/algorithms/shared-region-tick.md#oracle)

Under a turn every eight ticks on the same path, each moving SDK received all three scheduled quaternions. Reliable traffic at 16 players was 777.71 B/player/tick for the reference and 654.38 for the candidate, a reduction of 15.86%. Both encodings sent the same state bytes at this density, 1,177.56 B/player/tick public and 457.91 spatial. All 24,576 expected complete-marker deliveries were observed across the two schedules, two encodings and two repetitions. The p95 ranges varied by population, visibility and repetition. They do not establish a CPU benefit. [Six-cell timing and byte tables](../knowledge/algorithms/shared-region-tick.md#oracle)

The candidate failed the first snapshot on a new v1 SDK connection. The walker faced +0.93 rad at tick 105 before transfer and −0.47 rad at tick 113 after A→B. The reference delivered both exact quaternions. The candidate marked both images complete but supplied no orientation understood by the receiver. A new identity-oriented mesh would be off by 53.29° and 26.93°, respectively. A third SDK control walked 100 m out of scope and re-entered at +0.79 rad. The reference retained that orientation across two adjacent complete displays. The candidate omitted it on re-entry, leaving a 45.26° error for a fresh mesh. With the frozen v1 Three.js page, skipping the draw between the two turns left the mesh 80.214° from its authoritative orientation on the next draw; the absolute sample matched within 0.00001°. [SDK first snapshots](../worlds/paris/server/tests/support/tag_regional_display.rs) · [Old-page draw replay](../worlds/paris/server/tests/experiments/legacy-rotation-cut.mjs)

A future differential format would need to negotiate support per reader, establish a complete pose on every admission and interest re-entry, and restart from a complete pose when the authority or membership changes. The receiver would apply each delta to a known tick and cache the resulting absolute copy independently of its draw loop. Existing v1 clients require their complete absolute values. [Isolated reproduction](../worlds/paris/server/tests/experiments/compare-rotation-reuse.sh)

### Where the sporting and motion channels carry the same geometry

Paris publishes two representations. The regional tag system waits for both regions' samples, assembles the geometry accepted for that tick, and puts a reliable `paris.tag_display/1` on each visible player and the gate. It also puts a completeness marker on the world. A remote player has a presentation-only replica with an ordinary Bevy transform. The generic region publisher independently sends changed transforms and keyframes in `StateDatagram`; spatial sessions select updates under their ordinary budget. A home player's `paris.walk_pose/1` also carries the feet associated with its cumulative input acknowledgement. The regional browser requires each selected sporting pose to share the world marker's tick before it permits a shot, while the walk predictor still consumes the numbered acknowledgement. [Sporting publisher](../worlds/paris/world/src/tag_geometry/display.rs) · [State publisher](../crates/osage-server/src/region.rs) · [Spatial selection](../crates/osage-server/src/region/state_budget.rs) · [Sporting receiver](../worlds/ville-paris/visit/route/tag.js) · [Walking receiver](../worlds/ville-paris/visit/route/prediction.js)

The archived two-region Grenelle corpus contains 64 absolute reliable streams at 2, 8 and 16 players, with public and spatial recipients and three prescribed headings. Every player and gate changed translation on every adjacent measured tick. At 16 players under public visibility, the full player rotation was identical to the preceding tick in 12,096 of 13,536 comparable deliveries. Those repeated rotation fields accounted for 124,992 protobuf bytes, including their inner field framing. Tick, completeness flag, enclosing components and socket framing are excluded from this count. The original corpus records state byte totals but omits state values; proving simultaneous duplication requires capturing both channels.

To collect the complementary absolute streams in a fresh directory, use the existing regional density test. Both capture paths must be fresh because the recorder refuses to overwrite a stream. `PARIS_DESCRIPTORS` is the `paris_descriptors.bin` generated by the Paris world build. The replay checks per-socket delivery totals, canonical message bytes, every visible actor and all 48 world markers on each socket. [SDK capture](../worlds/paris/server/tests/support/tag_regional_load.rs) · [Offline replay](../worlds/ville-paris/check-sport-pose-duplicates.mjs)

```sh
OSAGE_ID_TEST_MANIFEST="$MANIFEST" OSAGE_REGIONAL_LOAD_TURNS=1 OSAGE_REGIONAL_LOAD_SUFFIX=off \
  OSAGE_CODEC_CORPUS="$OUT/source" OSAGE_POSE_STATE_CORPUS="$OUT/state" \
  OSAGE_REGIONAL_LOAD_REPORT="$OUT/capture.json" \
  cargo test -p osage-paris-server --test visit_region_ids sdk_player_density_and_replication_cost -- --ignored
node worlds/ville-paris/check-sport-pose-duplicates.mjs \
  "$OUT/capture.json" "$OUT/source" "$PARIS_DESCRIPTORS" "$OUT/state" > "$OUT/duplicates.json"
```

The cross-channel comparison keys each record by socket, entity and the tick inside the received component or datagram. It compares the decoded float32 translation and quaternion component by component, with an absent sporting scale interpreted as unit scale. It also tries the preceding tick of the same entity as a negative control. The steady-state corpus uses real loopback WebSocket sessions; “state bytes” means serialized StateDatagram protobuf payloads, including envelopes, before WebSocket framing. It does not measure WebTransport retransmissions, browser delay or on-wire TLS/QUIC bytes.

The new recording used manifest `27dcb01d…`, the ordinary three-heading input schedule, two servers and two unanchored observers. Each row below aggregates **player sockets only** over 48 measured ticks. The fourth column includes only the actual reliable pose field of a matching image, with its length prefix. It excludes the tick, complete bit, world marker and component envelope. The last column re-encodes the recorded datagrams with the matching generic transforms of **remote mirrored players only** removed. It preserves every other entry and each datagram's timestamps. It measures the size of that counterfactual with the real SDK codec; a live scheduler could allocate the freed budget to other updates.

| Scope | Players | Reliable poses with same-tick identical Transform / received | Matching reliable pose field B/player/tick | Received reliable / state B/player/tick | Hypothetical mirror-only state reduction B/player/tick |
|---|---:|---:|---:|---:|---:|
| Public | 2 | 288/288 | 84.67 | 147.42 / 206.90 | 55.33 |
| Public | 8 | 3,456/3,456 | 260.67 | 417.54 / 622.90 | 221.33 |
| Public | 16 | 13,056/13,056 | 495.33 | 777.71 / 1,177.56 | 442.67 |
| Spatial | 2 | 288/288 | 84.67 | 147.42 / 206.90 | 55.33 |
| Spatial | 8 | 2,496/3,456 | 188.17 | 417.54 / 452.73 | 160.83 |
| Spatial | 16 | 4,864/13,056 | 184.30 | 777.71 / 457.66 | 148.29 |

At 16 players every same-tick transform present on a player socket matched. The other 8,192 spatial sporting poses had no corresponding transform on that connection and tick. The one-tick-shifted control matched 0/12,784 public and 0/4,768 spatial comparisons. Each unanchored spatial observer received the moving gate's geometry on both channels for all 48 ticks, without any player pose. Its reliable and state means were 57.38 and 67.23 B/tick. Across all 18 public recipients the home region also sent 6,912 walk confirmations whose XYZ matched the sporting translation; 768 were for the receiving player's own actor. These confirmations contain a distinct applied sequence. Their 103,680 matching XYZ bytes overlap the geometry comparison and are not added to the table.

A candidate can retain the reliable complete image as the source for the sporting mesh and test per-connection omission of overlapping volatile mirror transforms only for an accepting receiver. Qualification should compare against an absolute neighbour on the same gateway, including first entry, scope leave/re-entry, simulator transfer, reconnect, dropped datagrams and incomplete sporting frames. Require identical entity membership, mesh translation and rotation at **every selected tick**, the same 100 m clear/blocked results, and unchanged local walk acknowledgements. Measure the actual datagrams under the spatial scheduler and the full accounting at the receiver. The recorded byte difference alone does not establish a bandwidth or latency improvement. [Q14 spatial bandwidth and freshness](q14-region-interest.md) · [Mixed-socket negotiation and seven-client QUIC measurements](#mixed-reliable-poses-on-the-target-and-absolute-poses-on-its-gateway-neighbour)

The local receipt `bench/out/agent-roadmap/grenelle-pose-duplication/duplicates.json` (SHA-256 `eb3d524da82ca93d84ab5b81f9b5ba6ae1451c10d46270c24ac123260b6f0663`) records all 128 input stream hashes and the per-receiver denominators. `historic.json` in the same directory contains the reliable-only replay of the earlier codec corpus.

### Negotiated projection of sporting mirrors

In the regional visit, an opted-in reader (`?tag-display=projected`) reconstructs the ordinary Transform from a flagged, complete absolute sporting pose. The flag means that this connection would receive those exact Transform bytes for that entity at that tick under its regular spatial or public policy. A reliable sporting pose outside that selection carries no flag. The simulation continues to charge the full ordinary state budget, including the bytes later removed. Local players, local acknowledgements, gates and the complete world marker retain their existing streams. The handshake is per session, and snapshots remain self-contained. [Protocol](../spec/README.md#optional-mirror-transform-projection) · [Region selection](../crates/osage-server/src/region.rs) · [Gateway filter](../crates/osage-server/src/mirror_projection.rs)

The real Grenelle WebSocket comparison used the preceding capture command with `OSAGE_REGIONAL_LOAD_PROJECT=off`, `mixed`, or `all`, and `OSAGE_POSE_REFERENCE_CORPUS="$OUT/reference"`. Every socket records its own pre-filter State envelopes alongside the received stream. This matters for spatial scheduling. Across independent launches some recipient/tick selections differed even in controls. The same-connection reference and complete replay isolate the operation. Across the three arms, 64 sockets × 48 held ticks per arm yielded 0, 6,152 and 12,304 certified mirror poses respectively. Each arm retained all 2,496 controlled walk confirmations. For 16 moving players, the all-enabled receiver saved 426.67 protobuf bytes/player/tick under public visibility and 142.32 under spatial visibility against the separate ordinary run. Comparing the same selected packets before and after transformation, and charging the reliable flag, gives 426.67 and 142.92 respectively. The mixed arm's opted-in sockets saved 426.67 and 143.02 on this latter basis. Its ordinary readers paid zero bytes for the operation. Figures exclude observers from per-player means, transport headers and retransmission. No transport-latency result follows from these byte counts. [Same-connection oracle](../worlds/ville-paris/check-sport-projected-mirrors.mjs) · [Capture procedure](../worlds/paris/server/tests/support/tag_regional_load.rs)

In the separate 100 m SDK trial, the target moved laterally by 0.400 m between view 851 and the first point at 855. The gate blocked view 875 at 877. After B→A, the same actor ID 1035 received its second point for view 900 at 904, after another 0.400 m move. Replaying the first action returned its original commit. Separate admissions retained nonidentity rotations under both owners. The two SDKs also exercise dropped and reordered State input, loss of scope, fresh admission floors, absent or malformed poses, and complete mirror reconstruction from the reliable change. A loopback WebTransport check retains the ordinary clock datagram when omission removes its last component. The byte campaign used loopback WebSocket and a held shared clock. Transport loss in a radio network, freshness under congestion and the frame cost of the reader remain separate measurements. [100 m trial](../worlds/paris/server/tests/support/tag_regional.rs) · [Admission and scope](../worlds/paris/server/tests/support/tag_regional_display.rs) · [QUIC check](../crates/osage-server/tests/independent_component.rs)

### Mirror freshness under S5 impairment

Two Grenelle regions ran at a live 30 Hz for four separate cells. On **each** gateway a legacy observer and a projected observer watched the same moving remote body, alongside one authenticated local player. A's player used absolute poses, B's used projection. Each reader applied ordinary Rust SDK messages continuously; the coordinator advanced independently of the readers. The four cells ran WS legacy-first, WT projected-first, WT legacy-first, WS projected-first, swapping observer admission order on both gateways. Each disposable loopback namespace applied 40 ± 10 ms delay in both directions, seed 42, and 2% random loss to UDP. The TCP path had the same delay and jitter. The kernel reported 198 and 232 UDP drops across the two WT cells. [Runner](../worlds/ville-paris/check-mirror-s5.py) · [SDK readers](../worlds/paris/server/examples/mirror_s5_readers.rs)

The table compares the same remote player's generic Transform on each pair. Age runs from the gateway region's State preparation for that tick to the completed SDK World application, using the same host clock. Queue time is an upper bound from immediately before the gateway offered the packet to immediately after the writer popped it. The trace also records the end of the offer, permitting a lower bound. The join uses gateway, session, tick, and either State or the exact entity's reliable display. Bytes are the received protobuf payloads of **all** sporting display and State messages on each observer in the 120-tick window, excluding socket framing, other reliable changes and retransmissions. A slash separates legacy and projected. [Queue instrumentation](../crates/osage-server/src/mirror_timing.rs) · [Audit and timestamp checks](../worlds/ville-paris/audit-mirror-s5.py)

| Cell | Gateway | Applied poses | Display + State bytes | Age at apply p95 (ms) | Pre-writer queue upper p95 (ms) |
|---|---|---:|---:|---:|---:|
| WS legacy-first | A | 120 / 120 | 41,038 / 35,035 | 53.14 / 51.49 | 2.30 / 1.77 |
| WS legacy-first | B | 120 / 120 | 41,038 / 35,035 | 51.83 / 51.07 | 0.79 / 0.76 |
| WT projected-first | A | 119 / 120 | 40,809 / 34,563 | 57.66 / 137.65 | 0.24 / 0.26 |
| WT projected-first | B | 116 / 120 | 40,440 / 34,888 | 55.12 / 121.63 | 0.19 / 0.12 |
| WT legacy-first | A | 116 / 120 | 40,241 / 34,741 | 54.37 / 116.94 | 0.55 / 0.67 |
| WT legacy-first | B | 116 / 120 | 40,180 / 34,945 | 56.07 / 115.47 | 0.36 / 0.52 |
| WS projected-first | A | 120 / 120 | 41,038 / 35,035 | 51.19 / 51.07 | 0.43 / 0.41 |
| WS projected-first | B | 120 / 120 | 41,038 / 35,035 | 51.28 / 50.70 | 0.31 / 0.42 |

The two WT cells delivered all 480 projected observer poses and 467 of 480 ordinary observer poses. Positions matched exactly wherever both applied a pose for the same tick. A second measure sampled the age of the **latest applied** pose 100 ms after each tick's preparation, so a missed or delayed pose remained visible in the next sample. Its WT p95 ranged from 70.0 to 72.3 ms for legacy and 132.7 to 136.6 ms for projected. All 16 sporting shots scored, all six sessions observed every target revision in each cell, and both players received cumulative confirmation of all 192 inputs. Across WT player sockets, 93–95 advancing ACK samples were observed, with p95 ages of 51.2–55.6 ms. These samples can skip intermediate sequences. Four scores per cell are insufficient to rank the formats by score latency. The shots were at local encounter distance on the Grenelle bridge. The earlier held-clock test covers 100 m and obstruction separately.

Under this profile projection reduced received bytes and filled missing pose ticks, while introducing an older p95 generic mirror pose on WT. The small measured gateway outbox delay places the longer tail after writer dequeue. This observation includes reliable stream transport, network buffering and SDK scheduling. Packet retransmission for any individual pose, kernel queue residence by socket, GPU presentation and an uninstrumented latency baseline were outside this capture. No new default follows from this four-cell run; a follow-up can correlate each slow complete reliable frame with its QUIC STREAM byte offsets.

Build the normal server and readers, run the four cells in a fresh directory and replay from the closed logs. `MANIFEST` is the Grenelle 100 m manifest with digest `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`. The recorded run is under `bench/out/agent-roadmap/grenelle-projected-s5`. The first WS capture completed successfully before the offline reducer file was available. Its initial driver exit is retained in `initial.log`; replay of the original immutable inputs produced its audit without repeating the visit.

```sh
cargo build -p osage-paris-server --bin paris-server --example mirror_s5_readers
python3 worlds/ville-paris/check-mirror-s5.py --out "$OUT" --manifest "$MANIFEST" \
  --server "${CARGO_TARGET_DIR:-target}/debug/paris-server" \
  --readers "${CARGO_TARGET_DIR:-target}/debug/examples/mirror_s5_readers"
python3 worlds/ville-paris/audit-mirror-s5.py --campaign "$OUT"
```

#### Same-connection periodic rescue replay

Both WT recordings preserve the absolute clients’ game and State arrivals. The two legacy observers and one legacy player per cell provide six independent reader timelines. Of 705 same-tick mirror samples with both applications observed, State arrived first in 436 and reliable display arrived first in 269. Fourteen State envelopes were absent across 720 ticks. One other envelope on B in the projected-first cell arrived after a newer tick. Its SDK log omitted the stale component values; both possible treatments give the same continuous-age results.

The replay uses each legacy socket’s own application times, retains its complete reliable pose at every tick, and optionally retains its generic State transform on absolute `tick % period == phase`. At each simulated application the newer world tick wins. It integrates age continuously between arrivals across 24.001 socket-seconds, including missed ticks, starting from real warm-up poses. Position error measures translation against the latest prepared regional pose at that instant. A negotiated neighbour supplies same-actor/tick geometry for ticks where the ordinary State was lost; its timestamps never enter another socket’s timeline. The original heading was fixed. This estimates the newest generic pose available to render, outside the sport rule that requires all visibility markers for a shot. [Fixed-delivery replay](../worlds/ville-paris/replay-mirror-rescue.py)

| Retained State copy | Continuous age p95 (ms) | Time older than 100 ms | Translation error p95 (cm) | Received display + State protobuf bytes |
|---|---:|---:|---:|---:|
| None | 144.65 | 12.96% | 5.03 | 208,025 |
| Every tick | 79.19 | 0.39% | 2.72 | 244,759 |
| Every second tick, phases 0 / 1 | 90.39 / 91.83 | 2.54% / 2.99% | 2.72 / 2.72 | 226,497 / 226,287 |
| Every fourth tick, phases 0 / 1 / 2 / 3 | 122.20 / 119.22 / 110.30 / 113.20 | 8.57% / 8.42% / 6.92% / 7.51% | 4.08 / 4.08 / 3.77 / 3.77 | 217,235 / 217,183 / 217,287 / 217,129 |

The byte count retains the two-byte reliable projection flag, each received State envelope and its remaining components. The reduction infers the generic entry width from the measured reliable envelope length and fixed32 field layout, restores implicit unit scale, and checks packet length-prefix changes. All 696 same-gateway/tick comparisons with an actually received projected State confirm the inferred difference. The other ten received ordinary packets have a unique compatible encoded width. These are exact protobuf sizes **conditional on the original delivery set**. Packetization, congestion and loss could change in a live run. Both half-rate phases warrant a transport trial. Reproduce with `python3 worlds/ville-paris/replay-mirror-rescue.py "$OUT" "$OUT/periodic-state.json"`.

#### Half-rate mirror State on live WebTransport

On each of two gateways, two simultaneous projected observers watched the same remote player. A bench-only gateway patch retained the ordinary generic Transform in its existing State datagram on alternating ticks **only for the designated observer**. Both observers continued to receive the complete flagged reliable pose on every selected tick. The stock server ran first with the same reader binary and requested capabilities. It delivered all 480 observer/tick projections, zero mirror State entries, zero duplicate generic changes, four points to all six clients and final walk acknowledgement 192 to each player. Its identically configured observer groups had continuous age p95 of 135.93 and 114.81 ms, illustrating variation between independent sockets. [Experimental patch](../crates/osage-server/tests/experiments/mirror-rescue-wt.patch) · [Runner](../worlds/ville-paris/check-mirror-rescue-s5.py) · [Receipt validator](../worlds/ville-paris/audit-mirror-rescue-s5.py)

Each candidate row combines the two observer pairs over 120 live ticks. AB admits the rescue observer first on both gateways and BA admits the ordinary observer first. Slashes separate ordinary / rescue. Age is time since regional preparation of the newest generic Transform actually applied by the Rust SDK World. Each second of observation carries equal weight. Bytes include every received sporting display and State protobuf payload in the tick window, excluding other components’ reliable messages, framing, QUIC headers and retransmits.

| Retained parity, admission order | Continuous age p95 (ms) | Time over 100 ms | Display + State received (B) | Distinct generic ticks / 240 | Additional equal-tick Changed |
|---|---:|---:|---:|---:|---:|
| Even, AB | 89.43 / 98.64 | 3.91% / 4.68% | 69,480 / 74,769 | 240 / 222 | 0 / 107 |
| Odd, BA | 128.47 / 88.51 | 8.25% / 2.18% | 69,592 / 75,623 | 240 / 228 | 0 / 113 |
| Odd, AB | 118.82 / 92.91 | 6.89% / 3.43% | 69,263 / 74,843 | 240 / 222 | 0 / 111 |
| Even, BA | 148.55 / 97.61 | 13.09% / 4.49% | 69,511 / 74,831 | 240 / 223 | 0 / 113 |
| Pooled, 31.993 observer-seconds per arm | **125.84 / 94.05** | **8.03% / 3.70%** | **277,846 / 300,066** | **960 / 895** | **0 / 444** |

The candidate delivered 463 mirror copies in 480 parity slots. On 227 ticks the State copy first advanced the generic pose. An equal tick with equal geometry caused a second generic change notification on 444 occasions. The SDK suppressed 84 older copies regardless of lane. Thus all 960 reliable images arrived in each arm, yet the rescue reader advanced past 65 intermediate world ticks before using their generic pose. Translation error p95 against the most recently prepared regional pose was 3.77 / 2.72 cm. Every accepted target revision from the 16 actions reached all six sessions. Each of eight player sessions confirmed its 192 inputs. Advancing ACK age p95 ranged from 50.66 to 54.86 ms across those sessions. The two action participants kept their original transport modes in every trial.

This is a measured age/byte trade-off with one reversed age result in four cells and an 8.0% increase in received display + State payload. It covers the single moving mirror at this encounter under the S5 profile. The trace measures SDK applications and aggregate impairment drops; it does not identify an individual dropped packet, a browser animation frame or a crowded scene. A repeated trial with more mirrors can test whether the age difference survives the extra State traffic. A candidate that suppresses equal-tick redundant SDK notifications would need an explicit compatibility check for consumers of those events.

To reproduce, use two separately pinned server binaries and the same current reader executable. In the example below, run from the repository root with a writable absolute `CARGO_TARGET_DIR` and the Grenelle manifest above. `OUT` is a fresh directory. The benchmark archive applies its patch only to its own checkout. The original trial used stock server SHA-256 `3528f3e4…`, experimental server `c3f2db7f…` and readers `021e1865…`. Cell receipts and `comparison.json` live in `bench/out/agent-roadmap/grenelle-mirror-rescue-wt/`.

```sh
mkdir -p "$OUT"
build=$(mktemp -d)
git archive 3663fb3 | tar -x -C "$build"
cargo build --manifest-path "$build/Cargo.toml" -p osage-paris-server --bin paris-server
cp "$CARGO_TARGET_DIR/debug/paris-server" "$OUT/stock"
git -C "$build" apply "$PWD/crates/osage-server/tests/experiments/mirror-rescue-wt.patch"
cargo build --manifest-path "$build/Cargo.toml" -p osage-paris-server --bin paris-server
cp "$CARGO_TARGET_DIR/debug/paris-server" "$OUT/candidate"
cargo build -p osage-paris-server --example mirror_s5_readers
cp "$CARGO_TARGET_DIR/debug/examples/mirror_s5_readers" "$OUT/readers"
python3 worlds/ville-paris/check-mirror-rescue-s5.py --manifest "$MANIFEST" --out "$OUT" \
  --baseline "$OUT/stock" --server "$OUT/candidate" --readers "$OUT/readers"
python3 worlds/ville-paris/audit-mirror-rescue-s5.py --campaign "$OUT"
```

#### Opt-in coalescing of generic mirror callbacks

A client that subscribes to generic motion can opt into one callback for the second delivery of an identical Transform across the reliable projection and State lanes. Use `World::new(&welcome).with_coalesced_mirror_transforms()` in Rust or `new World(welcome, {coalesceMirrorTransforms: true})` in TypeScript. This local choice requires negotiated projection. It compares the entire encoded Transform, including rotation and scale, at the same entity and tick. A newer stationary tick, an equal-tick correction with different bytes, the reliable sporting component, an ordinary untimed write and a same-lane repeat still take their normal paths. A refreshed snapshot or a fresh admission clears the pairing. Existing constructors keep the original callback contract. Both modes advance the State clock and apply other components in the same envelope. [Rust implementation and regressions](../crates/osage-sdk/src/world.rs) · [TypeScript implementation](../packages/sdk-ts/src/world.ts)

Across the eight rescue observer timelines the option reduced generic callbacks from 1,339 to 895 (444 fewer, 33.2%). It retained all 895 distinct applied ticks. It removed zero callbacks on the eight ordinary projected observers or the eight player sockets. The four target revisions on each of the 24 sockets and all 2,880 measured sporting frame ticks matched. Both replicas produced the same event sequence for other components, including 14,260 non-Transform events on tick-bearing measured messages. The page's actual sporting consumer produced the same selectable tick, generation, geometry and player state at each recorded delivery. A separate presentation check using the existing walker animation code, with the sample's own tick supplied on both lanes, kept the same position, velocity baseline and stride speed at every delivery. These checks run on decoded data without a GPU or network session. They do not measure browser frame times or native rendering.

The second equal notification followed the first by a median of 2.46 ms, p95 of 40.00 ms and maximum of 87.78 ms. Consumers that deliberately count packet arrivals or renew an animation deadline on every callback can therefore observe a difference and should retain the ordinary contract or use a packet-level clock. The option changes neither received bytes nor the time the first usable pose becomes available.

The S5 JSONL records the actual delivery order, tick, XYZ, scores, input sequences and generic `Changed` results. It omits some protobuf fields. The replay sets a common identity orientation and unit scale on both lanes, seeds the measured membership/roles and reconstructs game and acknowledgement fields from the observations. As a separate byte-level control, 12,304 full marked poses and their same-socket pre-filter Transform bytes from the earlier Grenelle corpus passed in **both** arrival orders. SDK tests exercise differing rotations/scales at the same XYZ, normal same-lane duplicates, snapshots and re-admission. The receipt records each S5 JSONL hash and the descriptor digest. [Offline consumer replay](../worlds/ville-paris/check-mirror-notifications.mjs)

From the root, build the TypeScript SDK and pass the Paris descriptor set containing `paris.v1.TagDisplay`. For the recorded run, `OUT` is `bench/out/agent-roadmap/grenelle-mirror-rescue-wt` and `WITNESS` is `bench/out/agent-roadmap/grenelle-projected-mirrors/witness/all`.

```sh
npm run build --workspace @osage/sdk
node worlds/ville-paris/check-mirror-notifications.mjs "$OUT" "$WITNESS" "$PARIS_DESCRIPTOR" "$OUT/notifications.json"
```

#### Complete SDK messages under a second S5 loss draw

The next five WebTransport cells used netem seed 73, the same frozen stock and experimental gateway executables as seed 42, and a reader that applies each decoded server message to both Rust World modes. The capture retains the negotiated Welcome, application receive time, opaque component bytes and both Rust Transform callback counts. Re-encoding the outer envelope preserves the data consumed by the SDK. A second pass feeds these messages, in the original order and at the recorded client times, to both TypeScript Worlds and the route's sporting consumer. The Paris descriptor comes from each connection's own Welcome.

All 35,879 received messages matched the packet order and timestamps in the independent reader logs, apart from the final marker whose log row records the terminal state. Both TypeScript modes matched the corresponding Rust Transform callback count per message. The two TypeScript consumers agreed after every packet on membership, the generic poses they received, sporting frames, score revisions and the actor's state. Across all 30 connections they assembled 3,600 measured ticks. The optional setting eliminated 452 duplicate callbacks during the measured intervals and 762 over the full streams. All 32,985 other TypeScript events retained their order and content.

| Retained parity and order | Pose age p95, ordinary / rescue | Shots scored / requested | Expired views |
| --- | ---: | ---: | ---: |
| Even, AB | 127.43 / 85.71 ms | 4 / 4 | 0 |
| Odd, BA | 119.37 / 85.83 ms | 4 / 4 | 0 |
| Odd, AB | 120.25 / 83.90 ms | 3 / 4 | 1 |
| Even, BA | 122.96 / 87.20 ms | 3 / 4 | 1 |

Pooling the original four runs gave **122.75 / 85.52 ms** over 31.99 socket-seconds per arm. Display and State payload rose from 277,677 to 302,940 B (+9.1%). All 960 reliable poses arrived in each arm. The rescue delivered 475 extra datagrams and supplied 310 first applications. The generic consumer saw 911 distinct ticks with the rescue and 960 with ordinary projection. The earlier seed-42 run gave 125.84 / 94.05 ms and +8.0% bytes. Both estimates compare simultaneous readers observing the same two-region game.

The stock control scored four times. The candidate scored 14 times in 16 attempts. In both failed cells the fourth shot returned `view tick expired`; the shooter used the ordinary player connection in every cell. All six clients saw each committed point, both players received their 192 input acknowledgements, and the score journal contained the exact view tick and result or rejection for all 20 attempts including the control. For the two rejections, preparation of the viewed tick to the SDK callback that triggered the shot took 96.907 and 48.007 ms. That callback to reading the reply took 246.587 and 272.950 ms. These intervals include work on both sides of the shot and do not isolate the instant of adjudication. The first attempts and both failures remain in the report. A future trace can timestamp action ingress and the history lookup before evaluating a change to the shot path.

Use a fresh output directory for each seed. The normal audit still requires four scored shots. The optional report accepts a recorded view expiry only after checking every receipt and all six score histories. Both modes check the full projection, datagram and acknowledgement criteria.

```sh
OSAGE_CAPTURE_MIRROR_WORLDS=1 python3 worlds/ville-paris/check-mirror-rescue-s5.py \
    --manifest "$MANIFEST" --out "$OUT" --baseline "$STOCK" --server "$CANDIDATE" \
    --readers "$READERS" --seed 73 --record-expiries
node worlds/ville-paris/check-mirror-worlds.mjs "$OUT" "$OUT/worlds.json" --record-expiries
```

Local receipts are in `bench/out/agent-roadmap/grenelle-mirror-worlds-73/`. The observations use software clocks on one machine and the rescue remains a gateway experiment.

#### Live action clocks under two S5 loss draws

Two five-cell WebTransport campaigns repeated the full-message trial with action clocks enabled in the stock and experimental gateways. Both executables used the region at `bb4e56c`. The experimental executable also used the same half-rate rescue patch. Each campaign ran a control and the four parity/order combinations. All 8 control and 32 experimental actions scored. The audit joined the shooter's callback, gateway ingress, regional history lookup, durable result, queued reply and client receipt for each request. Both SDKs replayed the 71,829 complete application messages. The optional World setting eliminated 452 and 444 duplicate Transform callbacks in the measured intervals.

| Netem seed | Ordinary / rescue pose age p95 | Display and State payload, ordinary / rescue | Logical age of a scored view |
| --- | ---: | ---: | ---: |
| 73 | 134.022 / 86.422 ms | 277,009 / 302,065 B (+9.05%) | 99,999,999–199,999,998 ns |
| 131 | 134.592 / 91.302 ms | 276,231 / 300,846 B (+8.91%) | 99,999,999–166,666,665 ns |

One scored view was only 2 ns inside the 200 ms history limit. Across the 40 actions, SDK trigger to gateway took 30.495–50.223 ms, gateway to region 1.469–34.664 ms and regional ingress to lookup 4.662–14.231 ms on the shared host clock. Neither campaign observed an expiry. The earlier two seed-73 expiries remain in their original report and lack these stage timestamps. A controlled WebSocket stop separately recorded an accepted view at 33.333 ms logical age after 272.157 ms of gateway-to-region delay. [History clock and stop control](../knowledge/algorithms/paris-tag-history.md)

Use the preceding commands in a fresh directory for each seed and set `OSAGE_MIRROR_ACTION_CLOCKS=1` alongside `OSAGE_CAPTURE_MIRROR_WORLDS=1`. Pass `--seed 73` or `--seed 131`. Each cell's `observed.json` retains the per-action joins in `action_timing`. The executable hashes, complete World streams and comparison reports are in `bench/out/agent-roadmap/grenelle-mirror-worlds-clock-{73,131}/`.

#### Queued decisions at fixed view age

The [controlled region test](../worlds/paris/server/tests/support/tag_regional.rs) uses a native WebSocket client with the mapped Grenelle bundle, two linked regions and a single-region reference. Select two adjacent complete SDK views. Queue one or four requests for the older view and then one request for the newer view. Wait for ingress barriers before releasing the common tick. Repeat in order 1, 4, 4, 1 per process. Each batch exercises the same actor and the same journal. The test compares SDK decisions with the reference and checks the target, revision and commit tick on success.

An initial control with repeated valid requests encountered the sporting cooldown on request 602. Using older requests first exercises the rejection and durable recording path without changing cooldown. Each older view is seven ticks old (233,333,331 ns). Every last request uses a six-tick view (199,999,998 ns). The tick clock is externally stepped. Time spent waiting for the barrier and processing earlier requests contributes to elapsed time without adding logical ticks.

Four runs gave 56 joined requests. All 40 older requests expired on age, with no capacity eviction. All 16 newer requests succeeded two ns inside the limit. The [clock checker](../worlds/ville-paris/check-tag-action-clock.py) matches the ordered requests across gateway ingress, region ingress, lookup, eviction, durable result, reply and SDK receipt.

| Earlier requests in the same tick | Last requests | Region ingress to lookup, median (range), ms | Before tick release to SDK read, median (range), ms |
|---|---:|---:|---:|
| 1 | 8 | 5.573 (3.493–7.393) | 12.924 (9.112–16.149) |
| 4 | 8 | 10.348 (6.347–13.577) | 18.447 (14.572–24.624) |

The release sample precedes writing the operator clock file. The client timestamp follows the native read. All measurements use one host. The extra requests also grow the journal and change the amount of work in the region. The samples do not isolate disk latency, contention between independent players or the chance of crossing a tick boundary on a free-running clock. Keep the 200 ms history window.

From the repository root, repeat with a fresh output directory for each run. Omit the manifest variable for the self-contained fixture.

```sh
export OSAGE_ID_TEST_MANIFEST="$(realpath bench/out/agent-roadmap/s4-bridge-100/store/manifests/27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922.json)"
export OSAGE_TAG_TIMING_DIR="$(mktemp -d)"
cargo test --offline --workspace --exclude osage-client --test visit_region_ids \
  walker_handoff::regional_tag::same_tick_queue_preserves_the_sporting_history_boundary -- --exact --nocapture
python3 worlds/ville-paris/check-tag-action-clock.py "$OSAGE_TAG_TIMING_DIR/A.log" \
  "$OSAGE_TAG_TIMING_DIR/score.json" --sdk "$OSAGE_TAG_TIMING_DIR/sdk.json" \
  --output "$OSAGE_TAG_TIMING_DIR/clocks.json"
```

Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/` in `queue-HOJSf9`, `queue-YVJbb2`, `queue-CexSE6` and `queue-hV56NQ`. Group successful actions by `ahead` and read `region_to_lookup_us` and `release_to_sdk_us`. The two earlier S5 expiries remain unattributed.

#### Independent players on a free-running clock

Two native SDK sessions share a continuously ticking Paris region over loopback WebSocket. Both players are stationary during sampling. Each round starts from a common SDK state tick. After 4, 5, 6, 7, 6 and 5 further SDK ticks respectively, compare four rounds per delay in this order — left alone, both, both, right alone. Paired calls run concurrently on separate sockets in one test process. No operator step releases the calls. The trigger records SDK state, which may differ from what a browser draws.

Four Grenelle debug runs gave 144 matching SDK, regional and journal outcomes. Count captures against the recorded frame clock. The expiry column gives the earliest observation of eviction. The region decides every request.

| SDK ticks waited | Solo requests | Paired requests | Ticks at lookup since view | Age at lookup (ms) | Outcome |
| ---: | ---: | ---: | ---: | ---: | --- |
| 4 | 8 | 16 | 5 | 167.010–167.370 | Accepted |
| 5 | 16 | 32 | 6 | 200.420–200.849 | Expired between regional ingress and lookup |
| 6 | 16 | 32 | 7 | 233.886–234.646 | Expired before gateway ingress |
| 7 | 8 | 16 | 8 | 267.374–267.947 | Expired before gateway ingress |

Every request crossed one geometry capture after gateway ingress. All 48 pairs shared a decision tick. Median regional ingress to lookup took 1.339 ms alone, 1.408 ms for the first lookup in a pair and 7.425 ms for the second. Median trigger to SDK read took 39.274 ms alone and 43.755 ms across paired requests. The second lookup waited longer without crossing an additional capture in these runs.

Six stepped intervals totalled 199,999,998 ns in the fixed-age control. All 48 six-interval views here exceeded 200 ms. Keep the elapsed-time limit. A count of ticks alone cannot predict this boundary. Capture timestamps bracket completed history updates and do not locate the start of a frame already underway. These single-host measurements do not establish the cause of the two earlier S5 expiries or measure linked authorities.

From the repository root, use a fresh directory per run. Omit the manifest variable for the self-contained fixture.

```sh
export OSAGE_ID_TEST_MANIFEST="$(realpath bench/out/agent-roadmap/s4-bridge-100/store/manifests/27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922.json)"
export OSAGE_TAG_TIMING_DIR="$(mktemp -d)"
cargo test --offline --workspace --exclude osage-client --test visit_region_ids \
  walker_handoff::regional_tag::live_age::independent_players_at_the_history_boundary -- --ignored --exact --nocapture
python3 worlds/ville-paris/check-tag-action-clock.py "$OSAGE_TAG_TIMING_DIR/region.log" \
  "$OSAGE_TAG_TIMING_DIR/score.json" --sdk "$OSAGE_TAG_TIMING_DIR/sdk.json" \
  --output "$OSAGE_TAG_TIMING_DIR/clocks.json"
python3 worlds/ville-paris/test-tag-action-clock.py
```

Local receipts are in `bench/out/agent-roadmap/regional-tag-expiry/live-{Vb5HLH,mEjuNG,q9vmbO,pfiFXb}/data/`. Pool the actions in `clocks.json` by `trigger_tick - view_tick` and `players_sending`. Split paired `region_to_lookup_us` by `prior_lookups`, which counts strictly earlier timestamps. Preserve ambiguous ingress ordering as described in the [oracle](../knowledge/oracles/tag-live-age.md).

#### Dispatch around the regional inbox cutoff

The [regional receiver](../crates/osage-server/src/region.rs) closes each tick's batch when its next poll finds the inbox empty. Geometry capture comes later. The gateway trace precedes the channel send. A gateway observation after that poll proves the request missed the batch. An earlier observation alone cannot prove admission.

After both SDK sessions reached the fifth tick past the common view, wait a nominal 0, 4, 6, 8, 16, 20, 28, 30, 32 or 36 ms before dispatch. Interleave a fourth-tick control at the complementary delay (36 ms minus the fifth-tick delay). Keep the same solo and paired order. Record the actual time from both clients being ready to each send. The SDK state stays fixed during this pause. Each run retains 60 answers per principal within the journal's 64-entry history.

Four Grenelle debug runs with the empty poll traced yielded 480 matched decisions. The workspace tests ran concurrently with part of the measurement. Each delay contributed 24 requests per SDK age. The 36 ms control deliberately extends beyond a nominal tick.

| Requested wait (ms) | Actual wait (ms) | Decisions one tick later than the next capture | Accepted from fourth tick | Accepted from fifth tick |
| --- | ---: | ---: | ---: | ---: |
| 0, 4, 6, 8, 16, 20 | 0.002–21.754 | 0/288 | 144/144 | 0/144 |
| 28 | 28.146–29.769 | 4/48 | 23/24 | 2/24 |
| 30 | 30.137–31.867 | 44/48 | 2/24 | 0/24 |
| 32, 36 | 32.283–38.671 | 96/96 | 0/48 | 0/48 |

All 336 gateway observations before the poll reached the next decision tick. All 144 after the poll missed it by one tick, including 28 observed before geometry capture. No gateway sample overlapped the poll bracket. The median poll-to-capture interval across requests was bounded by 1.011 and 1.012 ms. All 160 pairs agreed on their decision tick. The observed transition depends on scheduling and load.

Of 238 six-interval views, the two accepted requests (773 and 774 in `sweep-Mvgu8N`) used tick 399 at tick 405, aged 199,630,670 ns. The other 236 ranged from 200,118,827 to 204,350,407 ns and expired. Keep the 200 ms limit. No evidence here identifies the two original S5 expiries.

Repeat with the same manifest as above and a fresh output directory for each run.

```sh
export OSAGE_TAG_TIMING_DIR="$(mktemp -d)"
cargo test --offline --workspace --exclude osage-client --test visit_region_ids \
  walker_handoff::regional_tag::live_age::dispatch_across_the_next_capture -- --ignored --exact --nocapture
python3 worlds/ville-paris/check-tag-action-clock.py "$OSAGE_TAG_TIMING_DIR/region.log" \
  "$OSAGE_TAG_TIMING_DIR/score.json" --sdk "$OSAGE_TAG_TIMING_DIR/sdk.json" \
  --output "$OSAGE_TAG_TIMING_DIR/clocks.json"
```

Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/sweep-{dEeZXW,Ly6lWQ,7SVoNB,Mvgu8N}/data/`. Use the [dispatch audit](../knowledge/oracles/tag-live-age.md#dispatch-sweep) to distinguish the inbox cutoff from the next geometry capture.

#### Linked and single regions on one paced clock

The [linked server configuration](../worlds/paris/server/src/regional_tag.rs) requires an operator tick file. A and B share a ledger and sporting history. A receives the request and B owns the target and gate. A separate single region R runs the matching scene with its own ledger and score. Use a complete SDK display on A, verifying the two player positions and gate against B and R. Each comparison sends the same view to A and R on independent sockets. These are separate trials of the same interaction with independent scores.

Pace five steps at 30 Hz, observing all clients after each step. Once everyone reaches the fifth tick, start a new timer. Schedule the next three releases at intervals of 33,333,333 ns while dispatching both requests after the requested delay. The test records the actual release brackets, send times and reads. It neither waits for admission before release nor assumes simultaneous sends. Only the logical frame intervals are fixed.

Four debug runs on Grenelle gave 80 comparisons, including runs alongside other workspace tests. The median absolute difference between gateway timestamps was 83.5 µs.

| Requested wait (ms) | Both accepted | Only A accepted | Only R accepted | Both expired |
| --- | ---: | ---: | ---: | ---: |
| 0, 20, 26, 28, 30, 31, 32, 33 | 64 | 0 | 0 | 0 |
| 34 | 2 | 6 | 0 | 0 |
| 36 | 2 | 0 | 3 | 3 |

In all nine disagreements, one receiver consumed the request on the sixth interval (199,999,998 ns) and the other on the seventh (233,333,331 ns). In eight of those pairs, both gateway timestamps fell strictly between the two polls. In the ninth, A's gateway observation coincided with the start of R's poll bracket. The order of those two events is unresolved. The 71 pairs decided on the same tick agreed on the outcome. A shared logical clock alone did not align the inboxes. These trials cannot attribute an advantage to either topology or explain the original S5 expiries.

With the same manifest as above, repeat in a fresh directory.

```sh
export OSAGE_TAG_TIMING_DIR="$(mktemp -d)"
cargo test --offline --workspace --exclude osage-client --test visit_region_ids \
  walker_handoff::regional_tag::live_age::linked_and_single_on_the_same_clock -- --ignored --exact --nocapture
python3 worlds/ville-paris/check-tag-linked-clock.py "$OSAGE_TAG_TIMING_DIR"
```

Local [comparison reports](../knowledge/oracles/tag-live-age.md#linked-comparison) are in `bench/out/agent-roadmap/regional-tag-expiry/paced-{y0cE2H,xNd7f7,75ySiU,GCJW5L}/data/linked.json`.

#### Crossing receiver and dispatch order

Start with the same paced A, B and R processes. Alternate the active player between A and B. Use that player's own complete SDK view and the corresponding player in R. The players face opposite ways and B still owns the gate. This changes the receiving authority and player together. For each requested delay from 32 through 36 ms, send A first, R before B, B first, then R before A. Reverse the entire list for the second half. Each SDK send returns before the other starts. Both reads begin after the two sends, without a gateway barrier.

The first six runs used the original gateway trace. Of 240 comparisons, 198 agreed and 42 differed by one tick. In 39 disagreements both gateway samples fell strictly between the two polls. In one, both polls fell between the gateway samples. In two, the gateway sampled the request 50 or 64 µs before its own poll but missed that batch. The trace then wrote the event before submitting the request. That sample cannot establish channel insertion.

The revised opt-in gateway trace brackets the local channel send and writes the event afterwards. The [reader](../knowledge/oracles/tag-live-age.md#crossed-dispatch) also uses the regional receipt as an upper bound if it precedes the sender's return. Six new debug runs on the mapped bridge gave the following results. Builds and tests ran concurrently with parts of both cohorts. Do not compare their rates as a controlled change in performance.

| Receiver | First SDK send | Pairs | Same decision tick | Linked earlier | R earlier |
| --- | --- | ---: | ---: | ---: | ---: |
| A | A | 60 | 45 | 10 | 5 |
| A | R | 60 | 47 | 9 | 4 |
| B | B | 60 | 46 | 8 | 6 |
| B | R | 60 | 46 | 8 | 6 |

The median absolute gap was 285.5 µs between SDK starts and 351.5 µs at gateway ingress. The median absolute separation of the empty polls lay between 1722.5 and 1725.5 µs. Channel sends took a median 7 µs. All 394 sends strictly before the receiving poll reached the sixth interval. The 86 strictly after it reached the seventh. Of 56 differences, 39 placed both sends strictly between the two polls, two placed both polls strictly between the sends, one had overlapping bounds and 14 had interleaved events. No pair differed by more than one tick. Keep the 200 ms limit. Sharing a logical tick number does not synchronize receive cutoffs.

With the manifest from the single-region trial, repeat in fresh directories.

```sh
export OSAGE_TAG_TIMING_DIR="$(mktemp -d)"
cargo test --offline --workspace --exclude osage-client --test visit_region_ids \
  walker_handoff::regional_tag::live_age::both_receivers_in_both_dispatch_orders -- --ignored --exact --nocapture
python3 worlds/ville-paris/check-tag-linked-clock.py "$OSAGE_TAG_TIMING_DIR"
python3 worlds/ville-paris/test-tag-action-clock.py
```

Local directories under `bench/out/agent-roadmap/regional-tag-expiry/` are `cross-{vvVVgT,yqE13g,IbNabu,P6xWWd,qXkimY,fVpH4a}` for the older trace and `enqueue-{24UwDl,iHMukE,JXfM6t,DLgzPJ,LgycIo,3rVECs}` for the revised trace. Each contains input hashes and a `data/linked.json` report.

#### Replaying a common admission deadline

Use the revised send brackets only. Replay both sides of each of the 240 comparisons under one unknown release instant within the original operator write. Sweep 0 through 8 ms in 250 µs increments. The timestamp variant assigns work by channel insertion relative to the deadline even when the original receiver polled later. The hold variant keeps the inbox open until at least the deadline, preserving all originally admitted work. Neither changes the 200 ms history window.

```sh
base=bench/out/agent-roadmap/regional-tag-expiry
python3 worlds/ville-paris/replay-tag-cutoff.py "$base"/enqueue-*/data --output "$base/cutoffs.json"
python3 worlds/ville-paris/test-tag-action-clock.py
```

The [joint interval replay](../knowledge/algorithms/tag-admission-deadline.md) requires strict separation of each original send from its own poll. Baseline had 56 split decisions and 86 late requests. A split is a pair whose members reached different logical ticks. New splits count only pairs that originally agreed. The added wait is the positive part of the deadline minus each receiver's original poll time.

| Method | Delay from release (ms) | Splits / 240 | New splits | Late / 480 | Previously admitted requests deferred | Added wait p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Timestamp | 2 | 16–36 | 10–18 | 155–177 | 82–99 | 0.757–0.948 |
| Hold | 2 | 43–48 | 0 | 73–78 | 0 | 0.757–0.948 |
| Timestamp | 4 | 9–18 | 3–5 | 45–55 | 13–19 | 2.757–2.948 |
| Hold | 4 | 16–20 | 2 | 32–36 | 0 | 2.757–2.948 |
| Timestamp | 7 | 1–3 | 0–1 | 6–9 | 1–4 | 5.757–5.948 |
| Hold | 7 | 3 | 0 | 5 | 0 | 5.757–5.948 |

Hold at 7 ms recovered 81 of 86 late requests in this trace. Its worst added wait was 6.349–6.522 ms. A smaller disagreement count can also arise by expiring more requests, as at 2 ms with timestamps. The replay holds future arrivals fixed. No scheduling cost, contention, later publication delay or peer rendezvous is simulated. Keep the existing receiver pending a paced end-to-end control.

#### Measuring the wait in three processes

Run the [paced oracle](../knowledge/oracles/tag-paced-wait.md) with the same operator clock in two linked regions A and B and a separate reference R. Use the local manifest below for the mapped fixture or omit that export for the synthetic smoke test. Keep the two offset ranges in separate processes to stay within the receipt journal.

```sh
export OSAGE_ID_TEST_MANIFEST="$(realpath bench/out/agent-roadmap/s4-bridge-100/store/manifests/27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922.json)"
root=$(mktemp -d)
for offset in 32 37 37 32 32 37; do
  case "$offset" in
    32) test_name=minimum_wait_on_three_paced_regions ;;
    37) test_name=minimum_wait_near_the_delayed_cutoff ;;
  esac
  export OSAGE_TAG_TIMING_DIR="$(mktemp -d "$root/$offset-XXXXXX")"
  cargo test --offline -p osage-paris-server --features tag-admission-trial --test visit_region_ids \
    "walker_handoff::regional_tag::live_age::$test_name" -- --ignored --exact --nocapture || break
done
python3 worlds/ville-paris/check-tag-linked-clock.py --pace-summary "$root/pace.json" "$root"/??-*/
```

For each offset after SDK readiness, cross receiver, send order and traversal order. Alternate the first treatment. Both arms include file and tracing costs. For three consecutive releases, delay entry into Receive until at least the coordinator stamp plus the chosen floor. A late process can poll immediately. The inbox can still close later than the floor. Keep the 200 ms action window and 30 Hz logical clock.

| Offset (ms) | Floor (ms) | Different decision ticks / 120 pairs | Expired / 240 requests | SDK round trip p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| 32–36 | 0 | 17 | 33 | 41.86 |
| 32–36 | 7 | 0 | 0 | 28.89 |
| 37–41 | 0 | 8 | 228 | 49.90 |
| 37–41 | 7 | 0 | 50 | 46.30 |

Each triple below gives nearest-rank p95 in milliseconds on the first release at the action boundary and the two following releases. Measure poll and publication from each release. Publication ends at the last gateway state offer across sessions. Display assembly includes local journal work and peer rendezvous. Each column covers 240 linked updates per release or 120 for R.

| Offset (ms) | Floor (ms) | Linked poll | Display assembly duration | Linked publication | R publication | Linked offers at or after next release (first / second) |
| --- | ---: | --- | --- | --- | --- | --- |
| 32–36 | 0 | 4.99 / 5.31 / 5.35 | 4.07 / 4.16 / 4.19 | 25.89 / 16.68 / 12.53 | 11.86 / 9.98 / 7.24 | 4 / 2 |
| 32–36 | 7 | 8.05 / 7.98 / 8.15 | 1.45 / 3.48 / 3.79 | 28.54 / 17.40 / 17.14 | 14.35 / 10.83 / 11.51 | 4 / 0 |
| 37–41 | 0 | 4.40 / 5.28 / 5.11 | 4.04 / 3.93 / 4.20 | 11.18 / 21.62 / 12.67 | 7.49 / 9.29 / 6.86 | 0 / 0 |
| 37–41 | 7 | 7.94 / 7.92 / 7.90 | 3.07 / 3.03 / 2.88 | 27.14 / 21.08 / 15.35 | 12.89 / 12.16 / 10.14 | 0 / 0 |

All 2880 linked display assemblies completed. First-release presence assembly p95 changed from 1.36 to 0.99 ms and from 0.79 to 0.99 ms respectively. The paired median delay in first linked publication was 4.82 and 5.78 ms. Six of 960 measured linked updates crossed the following release with zero floor and four with the wait. R never crossed. The third update has no measured successor.

Agreement includes pairs where both requests expired. These debug processes share one host and the first run overlapped other build activity. Gateway offers establish no client receipt time. The coarse offset sweep cannot rule out splits near the shifted boundary or explain the original S5 expiries. Keep the floor experimental.

#### Fine offsets and independent admission phases

Use the same mapped manifest as [the paced comparison](#measuring-the-wait-in-three-processes). Keep the 200 ms logical age window and the shared operator tick. Exercise the [test-only schedule](../knowledge/oracles/tag-paced-wait.md) with a separate absolute receive deadline for each process.

```sh
root=$(mktemp -d)
for i in 1 2 3
do
  export OSAGE_TAG_TIMING_DIR="$root/run-$i"
  mkdir "$OSAGE_TAG_TIMING_DIR"
  cargo test --offline -p osage-paris-server --features tag-admission-trial --test visit_region_ids \
    walker_handoff::regional_tag::live_age::fine_offsets_at_independent_regional_phases \
    -- --ignored --exact --nocapture || break
done
python3 worlds/ville-paris/check-tag-linked-clock.py --pace-summary "$root/summary.json" "$root"/run-*/
```

Set the SDK dispatch target relative to the coordinator stamp at the start of the first release, before writing the three deadline files. This removes variation between readiness and the release from the requested offset. A blocking worker sleeps for the remaining microseconds so the coordinator can keep releasing ticks. Actual dispatch still runs late. Measure that delay at the first SDK trigger in the pair.

Each run has 40 blocks. Cross five offsets, receivers A and B, and both SDK send orders. Reverse the order for the second half. Each block contains an aligned trial with 7 ms floors in A, B and R and a shifted trial with a 6 ms floor in just one process. Advance either the receiving linked region or R. Leave the other linked peer at 7 ms. Keep these deadlines for three updates. Vary which trial goes first. Thus each offset has 24 aligned pairs and 12 pairs for each advance across the three runs. A pair compares one linked decision with its reference decision.

| Target after release (µs) | Aligned splits | Linked advanced splits | R advanced splits | Aligned expiries / 48 | Linked advanced expiries / 24 | R advanced expiries / 24 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 6,000 | 0 | 9 | 9 | 0 | 9 | 9 |
| 6,250 | 0 | 12 | 12 | 0 | 12 | 12 |
| 6,500 | 0 | 12 | 12 | 0 | 12 | 12 |
| 6,750 | 4 | 9 | 9 | 4 | 15 | 15 |
| 7,000 | 5 | 3 | 5 | 39 | 21 | 19 |

| Schedule | Split decisions | Expired requests | First dispatch lateness p95 (µs) | Median linked poll minus R (µs) | First linked publication p95 (ms) | SDK round trip p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Aligned | 9/120 | 43/240 | 342 | 11 | 28.232 | 47.544 |
| Linked advanced | 45/60 | 69/120 | 300 | −1,084.5 | 15.332 | 52.550 |
| R advanced | 47/60 | 67/120 | 273 | 1,124.5 | 27.691 | 44.672 |

All 1,440 linked display assemblies completed. The first two publications in every linked sequence preceded their following releases. The third has no measured successor. These are gateway offers on a single debug host. The p95 dispatch lateness exceeds the requested 250 µs step in every schedule.

Relative to matched aligned trials, advancing the linked receiver introduced 41 splits and resolved three. Advancing R introduced 46 and resolved one. The advanced process alone expired its request in all 92 shifted splits. Both enqueue intervals lay strictly between the two empty polls in 88 of them. Of the nine aligned splits, three had both enqueues between polls, two had both polls between enqueues, one had an overlap and three had other orders.

The coarse sweep missed disagreements even with equal floors. Advancing one floor exposes a much larger sensitivity near the cutoff. The experiment varies when receive can begin, keeping the frame clock and network local. It does not explain the earlier S5 expiries. Keep the floor experimental. Next measure how often real linked enqueues and cutoffs straddle one another under S5, retaining the same timing and expiry checks before evaluating an admission change.

#### Linked inbox polls under S5

Repeat the [six-reader visit](../worlds/ville-paris/check-mirror-s5.py) on the 100 m Grenelle course with the ordinary linked servers, two players and four observers. Reverse observer order on each transport. Use an isolated loopback network per cell with 40 ± 10 ms delay in each direction and 2% UDP loss. Set a fresh output directory for each seed (42 and 73).

```sh
OSAGE_MIRROR_ACTION_CLOCKS=1 python3 worlds/ville-paris/check-mirror-s5.py \
    --manifest "$MANIFEST" --out "$OUT" --seed "$SEED" \
    --server target/debug/paris-server --readers target/debug/examples/mirror_s5_readers
python3 worlds/ville-paris/audit-mirror-s5.py --campaign "$OUT"
```

The [linked poll audit](../knowledge/oracles/tag-live-age.md#linked-s5-polls) matches the SDK trigger, gateway send, regional receipt, geometry lookup, durable result and SDK reply. Each action goes to A. Compare its enqueue interval with the A and B empty inbox polls on the tick before admission and on the deciding tick. The two comparisons share an action. A strict crossing requires the entire enqueue between the two poll brackets on the same logical frame. Report ties as overlaps. B supplies a timing reference only.

| Seed | Actions | Crossings / poll pairs | Overlaps | Largest absolute skew upper bound (µs) | Minimum history margin (ns) |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | 16 | 0 / 32 | 0 | 4,181 | 66,666,668 |
| 73 | 16 | 0 / 32 | 0 | 8,524 | 33,333,335 |

All 32 actions scored. Every enqueue followed both previous polls and preceded both deciding polls. Twelve views were 99,999,999 ns old, nineteen were 133,333,332 ns old and one was 166,666,665 ns old. These visits never sampled the sixth interval at 199,999,998 ns. The earlier S5 expiries remain unexplained. Keep the 200 ms window. Next vary the delay between selecting the view and sending the SDK request under S5, measuring actual send time separately from the original trigger. Preserve continuous reading on all six connections.

Local receipts, including executable hashes and per-cell audits, are in `bench/out/agent-roadmap/regional-tag-expiry/live-s5-57j6Qe/` and `live-s5-73-iqL3SN/`. The visits used existing debug binaries on a busy shared host.

#### Holding the selected view while the SDK keeps reading

Add `--dispatch-delay` to the [linked S5 command](#linked-inbox-polls-under-s5). The [reader](../worlds/paris/server/examples/mirror_s5_readers.rs) freezes the request for the selected view. It schedules sends at 0, 50, 80 and 110 ms after application in AB, in reverse order in BA. It continues reading while waiting. The zero target also uses the timer. Across the 33 positive waits the acting reader applied 335 messages before dispatch, at least one per wait. The [audit](../knowledge/oracles/tag-live-age.md#delayed-sdk-dispatch) keeps measured call start separate from the SDK callback.

The first seed-42 campaign failed in WT AB. The three A readers each observed 172 successive incomplete display markers (ticks 281–452), including all 120 measured ticks (313–432). The three B readers had no incomplete markers in the measured window. Both players reached acknowledgement 192. A could select no action. The strict check failed with `no complete sporting series`. This cell contributes no requests. Its `display-window.json` retains the missing views and matching frame clocks. B's capture followed A's by 17.336 ms at tick 280 and 143.959 ms at 281. In the measured window the difference ranged from 149.387 to 497.228 ms (median 357.254 ms). These timestamps alone cannot locate the original stall.

Seed 73 and a full repeat of seed 42 both passed. The table includes every audited action, retaining the three successful cells from the first run. Eleven visits supplied four actions each. There were 19 accepted and five expired over WebSocket, 13 accepted and seven expired over WebTransport. These cells share the host and the SDK connections within each visit. The unoptimised reader used the existing debug server. Network seed does not control process scheduling.

| Requested wait (ms) | Actual wait range (ms) | Accepted | At 199,999,998 ns | Expired before gateway | Expired after regional receipt |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 0.428–34.864 | 11 | 2 | 0 | 0 |
| 50 | 50.197–58.655 | 11 | 2 | 0 | 0 |
| 80 | 80.599–92.740 | 8 | 6 | 1 | 2 |
| 110 | 110.740–115.806 | 2 | 1 | 3 | 6 |

All eleven sixth-interval views scored. All twelve older views expired. Bound each removal between the end of the eviction tick's input poll and its capture trace. Four intervals lay strictly after dispatch and before gateway ingress. The other eight lay strictly after regional receipt and before lookup, on the deciding tick. No request expired during the SDK timer. Five enqueues crossed the two regions' polls in 88 comparisons, with no ambiguous overlap. Four crossings scored. The sole rejected crossing had already expired before gateway ingress. Only A judged the requests.

Keep the 200 ms window. Investigate recovery when a linked region falls behind by more than one tick and the leading region stops producing complete displays. Test a controlled pause and release while preserving the identities, acknowledgements and history checks. No change to acceptance follows from a delayed SDK call.

Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/dispatch-s5-MCKoVi/{seed-42,seed-73,seed-42-repeat}/`. Re-audit individual cells for the first campaign and use `--campaign` for the two complete campaigns. The original seed-42 failure remains in its log.

#### Recovering the linked display after a B pause

Run the six readers with the ordinary SDK dispatch schedule, targeting a B stop 40 ticks into the measured window. The [driver](../worlds/ville-paris/check-mirror-s5.py) takes the score transaction lock, stops the managed B process, verifies its stopped state and releases the lock. The shared clock and A keep running. This suspends the entire process, including its gateway. No production timer or history limit changes.

```sh
OSAGE_CAPTURE_MIRROR_WORLDS=1 python3 worlds/ville-paris/check-mirror-s5.py \
    --manifest "$MANIFEST" --out "$OUT" --seed 42 --pause-b-ms 160 \
    --server target/debug/paris-server --readers target/debug/examples/mirror_s5_readers
python3 worlds/ville-paris/audit-mirror-s5.py --campaign "$OUT"
node worlds/ville-paris/check-mirror-worlds.mjs "$OUT" "$OUT/worlds.json" --pause --record-expiries
```

All eight visits recorded five captures in A and none in B during the confirmed stop. Both players reached acknowledgement 192 in every visit. The original actor, session, principal and epoch in A issued accepted requests on both sides of each gap. In the first four visits all 16 actions scored. Every A reader received seven incomplete scene markers in a row. B readers received complete markers for all 120 ticks, including updates delivered after the process resumed. This tick coverage does not imply uninterrupted wall-time presentation.

The repeat captured all six World streams per cell. The [replay](../knowledge/oracles/tag-live-age.md#linked-display-recovery) fed the same messages to two TypeScript SDK consumers and checked event counts against Rust. The time range below bounds receipt of the packet that allowed the first complete sporting image in A, relative to the resume syscall. It covers the three A readers. It excludes browser rendering and physical display latency.

| Cell | First incomplete tick | First restored tick | Incomplete ticks in A | B capture gap (ms) | Resume to image packet (ms) |
| --- | ---: | ---: | ---: | ---: | ---: |
| WS AB | 203 | 209 | 6 | 189.771 | 103.306–106.987 |
| WT BA | 350 | 357 | 7 | 195.759 | 128.999–133.122 |
| WT AB | 327 | 334 | 7 | 195.157 | 131.189–133.576 |
| WS BA | 205 | 210 | 5 | 193.506 | 100.030–103.688 |

The first standalone transform update followed the restored marker by one tick in A. All twelve captured A streams already supplied the original remote player's transform through EntityEnter on the restored tick. The sporting consumer invalidated the previous image at incomplete markers and assembled every subsequent complete tick with the player present.

Strict four-score replay failed in WT AB of the repeat. With recorded expiries enabled, the journal and SDK agreed on all 16 results, including the fourth request in that cell. Its view at tick 365 expired at tick 372 and was adjudicated at 373 (266,666,664 ns). The tick-372 capture preceded gateway ingress by 19.856 ms. A post-recovery action had already scored at tick 346. These observations cannot attribute the expiry to the earlier suspension.

The two campaigns are under `bench/out/agent-roadmap/regional-tag-expiry/{peer-pause-g3jCga,peer-worlds-YGtSw3}/`. Only the latter contains World captures. A single 160 ms stop did not reproduce the earlier 172-tick outage. Next measure sustained lag by recording the shared clock lead at each capture and the time each process takes to drain outstanding ticks after resume.

#### Clock lead and recovery under sustained lag

Repeat the [B pause](#recovering-the-linked-display-after-a-b-pause) with `--pause-b-ms 500` and `--pause-b-ms 1000` in fresh directories. The coordinator records both sides of each clock replacement. The [clock audit](../knowledge/oracles/tag-live-age.md#operator-clock-lead) compares releases with the completed history captures and retains ambiguous order. A resumed process has caught up at the first capture whose tick equals the current inclusive release. A later update can fall behind again.

Across four cells per duration, the confirmed stop lasted 500.212–500.220 ms or 1,000.153–1,000.211 ms. A recorded 15 or 30 captures during the stop. B recorded none. At resume, A had one released tick still to capture, B had 16 or 31. A caught up within 7.013 ms in every cell. Each subsequent table row reports the interval from the resume syscall to B's first capture with zero lead, the number of incomplete markers in A and the first complete tick on all six readers.

| Pause (ms) | Cell | B catches up (ms) | B tick | Incomplete ticks | Restored tick |
| ---: | --- | ---: | ---: | ---: | ---: |
| 500 | WS AB | 204.780–205.585 | 224 | 21 | 224 |
| 500 | WT BA | 177.476–177.632 | 346 | 20 | 346 |
| 500 | WT AB | 172.458–172.699 | 395 | 20 | 395 |
| 500 | WS BA | 182.987–183.169 | 221 | 21 | 222 |
| 1,000 | WS AB | 388.967–389.158 | 245 | 41 | 245 |
| 1,000 | WT BA | 379.014–379.591 | 380 | 41 | 380 |
| 1,000 | WT AB | 292.070–292.230 | 354 | 39 | 355 |
| 1,000 | WS BA | 386.539–387.189 | 244 | 42 | 245 |

All eight cells restored the mirror through EntityEnter on the restored tick. B had complete markers throughout the observation window. The second campaign also logged full update durations. The 37–40 whole updates strictly between the first post-resume B capture and its first caught-up capture averaged 7.392–9.163 ms per cell. They occupied 94.2–96.0% of those capture intervals. The first update could include the suspension and the last was still running at capture. These figures exclude both.

The four 500 ms visits passed strict scoring. At 1,000 ms, strict World replay failed on the first WT BA request. The captured view at tick 311 was evicted at 318, 47.871 ms before gateway ingress as measured at capture, then rejected at 320. This preceded the stop at 339. The expiry-aware replay validated the 15 scores and that rejection across all six readers. Both campaigns preserved the player identities and acknowledgement 192. Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/{lag-500-ZrQbc9,lag-1000-qSIjqd}/`.

The earlier failed [WT AB visit](#holding-the-selected-view-while-the-sdk-keeps-reading) has no release trace. Each strictly earlier A poll still proves that its tick had been released when B captured. For B ticks 314–432 this lower bound ranged from 6 to 13 outstanding ticks. Over the 119 intervals from 313 to 432, A took 4,127.865 ms and B took 4,271.450 ms. The same-tick capture gap grew from 183.990 to 327.575 ms. Split the growth using the state preparation timestamp common to all three readers of each region.

| Stage | B minus A over 119 intervals (ms) |
| --- | ---: |
| Capture to state preparation | −6.263 |
| State preparation to next empty poll start | +106.829 |
| Empty poll | +0.019 |
| Poll end to capture | +43.000 |
| Total | +143.585 |

The long outage included continued drift. The two isolated pauses both left enough time to catch up. Measure the end of each update and start of the next under sustained pressure to separate work inside the update from waiting between updates. The aggregate differences do not identify a blocking operation. Keep the 200 ms history window.

#### Time inside and between regional updates

The [shared clock](../knowledge/algorithms/shared-region-tick.md) debug event now measures the interval from the preceding update's return to the next update's start. The polling loop separately times reopening and reading the clock, and time inside each nominal four-millisecond sleep. The remaining gap includes logging the preceding event, checking for exit, loop overhead and scheduling. All fields measure elapsed time. Work inside the update includes any waits within the scheduled systems.

Repeat the [one-second B stop](#clock-lead-and-recovery-under-sustained-lag) with the instrumented binary. The local build used `cargo --config 'profile.dev.package."*".opt-level=0' --config 'profile.dev.debug=0' --config 'profile.dev.incremental=false' build --offline -p osage-paris-server --bin paris-server`. The unoptimised dependencies and changing host load preclude attributing the difference from earlier campaigns to tracing. Use `--seed 42` and `--seed 73` in separate directories.

Each cycle includes the gap preceding its update. The [loop audit](../knowledge/oracles/tag-live-age.md#regional-loop-intervals) excludes the cycles crossing the stop or resume, along with the capture at which the backlog drains. These are pooled cycle means for B across eleven completed visits.

| Period | Cycles | Cycles with sleep | Update (ms) | Gap (ms) | Sleep (ms) | Clock read (ms) | Other gap (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Before stop | 418 | 418 | 15.298 | 18.058 | 17.119 | 0.487 | 0.453 |
| Draining | 560 | 0 | 13.941 | 0.275 | 0 | 0.101 | 0.174 |
| After drain | 287 | 284 | 14.930 | 17.969 | 17.032 | 0.494 | 0.443 |

During catch-up B sampled the clock once per cycle. The preceding sample had already released the next tick in 553 of 560 cases. Updates accounted for 98.07% of the measured catch-up time. B reached zero lead 649–909 ms after resume. A lost 49–56 display ticks per visit. Keep the four-millisecond poll interval. Next split update time around inbox processing, history capture and state preparation to locate work that limits catch-up. These traces cannot establish which system delayed the original 172-tick outage.

The seed-42 campaign failed strict scoring on request four of WT BA. Its view at tick 407 expired at 414, with the capture 53.561 ms before gateway ingress. The decision at 416 followed the restored image at 385. Expiry-aware replay validated the rejection and fifteen scores. The first seed-73 WT AB attempt timed out before the pause boundary. Only two A sessions had joined and no reader series was available. Retain the other three cells and the failure. A full seed-73 repeat passed strict replay. Across completed visits, 43 of 44 actions scored.

Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/loop-igt4qq/{baseline,seed-73,seed-73-repeat}/`. The per-cell `clock-lead.json` contains raw samples and the recovery report retains the period totals.

#### Inside a catch-up update

Repeat the [regional loop trial](#time-inside-and-between-regional-updates) using the same build settings. The pause driver enables `osage_update_stages=trace` alongside the input cutoff, geometry history and shared tick logs. The [stage audit](../knowledge/oracles/tag-live-age.md#inside-a-regional-update) checks each capture against the surrounding update, the complete flag against all three readers, and the state preparation timestamp against all three gateway offers. Fourteen consecutive intervals partition the elapsed wall time. Compare their sum separately with the monotonic duration.

Eleven visits passed strict replay on both transports, with all 44 actions scoring. Each held B for one second. The table pools 552 complete B cycles during catch-up. Their mean wall interval was 13.705 ms. The outer wall stamps spanned 1.02 µs more per cycle on average than the monotonic timer.

| Interval | Mean ms | Share |
| --- | ---: | ---: |
| Update start to inbox | 1.993 | 14.54% |
| Receive through empty poll | 0.045 | 0.33% |
| Poll end to history system | 2.087 | 15.23% |
| Geometry before regional record | 0.173 | 1.26% |
| Regional history record | 4.252 | 31.03% |
| Record end to capture stamp | 0.115 | 0.84% |
| Capture stamp to display system | 0.833 | 6.08% |
| Assemble display objects | 1.344 | 9.81% |
| Install display objects and marker | 0.482 | 3.52% |
| Display end to state system | 0.998 | 7.28% |
| Prepare and queue state | 0.143 | 1.04% |
| State system end to update return | 1.239 | 9.04% |

The regional record had the largest mean in each visit. It also took 4.520 ms across 418 cycles before the stop and 4.764 ms across 295 cycles after catch-up. The operation includes membership and namespace checks, reading the previous slot, validating the geometry and publishing its replacement. The trace cannot assign its entire duration to storage. Preserve the existing journal guarantees while measuring those parts separately.

The first seed-42 WT AB trial failed the four-action check. The measured ticks ran from 281 to 400. The first two triggers used ticks 293 and 315. At recovery the third used 384, leaving fewer than the reader's 22 ticks for the fourth. All three scored. Its 62 complete B catch-up cycles averaged 17.270 ms, including 4.775 ms in the regional record. Keep these timing diagnostics outside the eleven-visit table. Seed 73 and the full seed-42 repeat passed. Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/stages-oUKpcj/{seed-42,seed-73,repeat-42}/`.

### Inside a regional record

Repeat the one-second stop with the same 200 ms history window. The seed-42 campaign passed all four visits and world replays. Across 207 complete B catch-up cycles the regional record averaged 4.475 ms, or 31.11% of elapsed update time. The table divides pooled elapsed time by the cycle count.

| Operation | ms per cycle |
| --- | ---: |
| Membership and namespace checks | 0.274 |
| Acquire slot | 0.127 |
| Read previous snapshot and check tick | 0.311 |
| Validate and copy | 0.018 |
| Prepare temporary file | 0.148 |
| Serialize and flush | 0.250 |
| Synchronize file | 1.289 |
| Close file, open parent and rename | 0.518 |
| Synchronize directory | 1.356 |
| Emit trace and return | 0.183 |

The two synchronization intervals account for 59.11% of record time. They include scheduling delays. The record event itself runs before the enclosing history end stamp, so these measurements cannot establish an untraced speedup. Keep both synchronization calls and the existing failure handling.

Both seed-73 campaigns failed the strict audit. In the first run WS AB, WT AB and WS BA each returned three results. WT BA returned four but the second said `view tick unavailable`. That cell lacks the successful audit required for world replay. The repeat started while the first campaign was still running. Its WS AB and WT BA returned three results each. WT AB and WS BA passed individual audits and world replays. Keep both runs separate from the table. The six failing visits still yielded 340 complete B catch-up cycles averaging 4.959 ms in the record. Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/record-IOfVI0/{seed-42,seed-73,repeat-73}/`.

For seed-73 WT BA request 2, the historical lookup used view 320 at tick 326. B finished recording 320 at 1797279816310173 µs and 325 at 1797279816477998 µs. The region received the request 1.313 ms before the confirmed stop. Lookup began 6.519 ms after that stop and the rejection was recorded 74.028 ms later. B only finished recording 326 after resuming. This fits the two-tick wait for current target presence in `RegionalTagHistory::target_present`. The trace does not identify which call returned `UnknownTick`. Distinguish the historical read from the current presence check before attributing the rejection to either.

### Historical view and current presence

Regional actions now timestamp the end of historical resolution and, when needed, the end of the current identity check. Both stamps travel in the existing recorded event with any pre-commit error. The [clock audit](../knowledge/oracles/tag-live-age.md#regional-decision-checks) joins this event to the saved decision and writes `regional-checks.json` before enforcing the four-result requirement. The protocol, presence deadline and 200 ms history window are unchanged.

The Rust test `retained_view_can_resolve_while_current_presence_is_unavailable` advances both regions to 325 and A alone to 326. At the history boundary A resolves 320 to Bob, but cannot confirm Bob at 326. The same presence check succeeds once B records 326. This reproduces the failure mode independently of reader scheduling. The original seed-73 log lacks the checkpoints needed to attribute that specific rejection.

A fresh seed-73 campaign passed all four visits and world replays. Across its sixteen results, historical resolution took 0.818–2.205 ms and current presence took 0.466–1.510 ms. Two additional isolated WT BA visits passed audit and replay. In the campaign and the two repeats, request 2 was already recorded 83.662, 45.930 and 87.703 ms before the confirmed stop respectively. None exercised a stop during that decision. Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/presence-IltXw7/{seed-73,wt-ba-1,wt-ba-2}/`.

### One tick behind during a decision

The [Linux SDK trial](../worlds/paris/server/tests/support/tag_regional_faults.rs) holds the shared clock, queues a request and its duplicate, confirms B is stopped and advances one tick. A and the single-region control evaluate the same complete view six ticks old (199,999,998 ns). The control tags the intended avatar. A resolves the view but cannot confirm the current target. Its journal contains one rejection, revision zero, no cooldown and no score change.

| Request | Tick relative to decision | Result |
| --- | ---: | --- |
| 411 | 0 | Sequence 1 fails the current presence check |
| 412 | 0 | Same rejection while B is stopped |
| 413 | 1 | Same rejection after B catches up |
| 414 | 2 | Sequence 2 uses the recovered display and scores revision 1 |
| 415 | 3 | Sequence 1 still returns the rejection and leaves the committed bytes unchanged |

The [trace check](../knowledge/oracles/tag-live-age.md#one-tick-behind) finds exactly two new decisions. All three retries bypass geometry. On the flat fixture, historical resolution took 1.529 ms and the unsuccessful presence check took 67.311 ms. On the mapped bridge they took 0.651 ms and 66.976 ms. These are individual WebSocket observations with the local operator clock. They establish the failure mode independently of the earlier WebTransport incident, whose original trace remains ambiguous. The strict S5 four-result requirement and 200 ms window are unchanged. Receipts are under `bench/out/agent-roadmap/regional-tag-expiry/sdk-presence-hCkpQ7/{fresh,fresh-bridge}/`.

### Fourth action eligibility

The [packet replay](../knowledge/oracles/tag-live-age.md#fourth-action-eligibility) covers 30 archived one-second pauses across WebSocket and WebTransport. These are repeated development runs, including two overlapping seed-73 trials. The counts describe these recordings only.

In every visit, A triggered at offsets 12 and 34. One uninterrupted run of incomplete markers began at offset 40. On the first restored tick the reader had both player positions and sent request 3. Every complete marker in the measured window had an eligible pair at some display change, including the return through an entity snapshot.

The last measured offset is 119. With 22 ticks between triggers, request 3 must occur by offset 97. That permits 57 incomplete ticks starting at offset 40. One visit used all 57 and sent request 4 at offset 119. In the six shorter series the first eligible fourth tick fell beyond the window by 1, 1, 1, 2, 3 and 6 ticks. Each captured tail contained the pair at exactly that tick. No fourth request left the reader in those six visits. Of the 24 visits with four responses, 23 passed the strict audit. The remaining visit is the earlier seed-73 WT BA rejection.

For 18 visits the journal trace bounds B's publication of offset 96 against A's assembly of offset 97. The display waits for a missing peer frame only if the previous frame is already present. In five short series B's file sync returned 10.111–48.017 ms after A finished assembly. In the other 13 visits B finished the rename at least 21.101 ms before A began assembly. The older 12 visits lack this timing. These measurements locate a missed deadline without assigning the accumulated delay to any single operation.

Local replays and diagnostics are under `bench/out/agent-roadmap/regional-tag-expiry/eligibility-MFwZAz/` grouped by original campaign. The normal four-result gate, reader spacing and visit duration are unchanged.

### Paired S5 server builds

The [comparison procedure](../knowledge/oracles/tag-live-age.md#paired-s5-server-builds) replays 16 fresh bridge visits. The comparison uses the [unoptimised development baseline](#time-inside-and-between-regional-updates) from the earlier timing runs, including the dependency optimisation override. The repository normally optimises development dependencies at level 2. Build the reader once with the baseline and use that executable throughout. Build the server again with `cargo build --offline --release -p osage-paris-server --bin paris-server`. Keep both journal syncs and the 200 ms history window. Each seed runs both transports and both reader orders with a one-second B pause. Run baseline then release for 42 and reverse the order for 73.

| Measurement | Development baseline | Release |
| --- | ---: | ---: |
| Visits passing strict audit and World replay | 3/8 | 7/8 |
| Fourth requests sent | 4/8 | 8/8 |
| Fourth trigger margin in ticks | −12 to 9 | 19 to 22 |
| B offset 96 published before A starts assembling 97 | 4/8 | 8/8 |
| Confirmed drain p50 in ms, nearest rank | 791.988 | 217.383 |
| Complete catch-up cycles | 446 | 281 |
| Update ms per cycle | 15.602 | 5.825 |
| Gap ms per cycle | 0.290 | 0.136 |
| Regional record ms per cycle | 4.890 | 3.651 |
| File and directory sync ms per cycle | 2.885 | 2.583 |

In all eight pairs the release server drained sooner. The latest upper bound on its publication of offset 96 was 30.443 ms before A began offset 97 assembly. The four baseline visits with seed 42 missed the fourth trigger by 1, 5, 5 and 12 ticks. The seed-73 baseline WT AB visit sent four requests but the second expired at age seven ticks. The ordinary cell audit retained that rejection. Strict scoring requires four successes.

The release WT BA visit with seed 73 had two distinct failures. Request 2 resolved view 337 at tick 343 in 0.608 ms. The current presence check took 67.089 ms and returned `view tick unavailable`. B had published 342 and was stopped at 343. Its next record completed after resume. This is a live instance of the [controlled failure](#one-tick-behind-during-a-decision). Separately B's reader sent its last 24-step batch at offset 117, covering 165–188. The final acknowledgement reached 188. Steps 189–192 were never offered. The input check now distinguishes these missing steps from an outstanding acknowledgement.

The comparison exits unsuccessfully with all six failed visits retained. Changing host load, packet scheduling and the development override limit generalisation. The paired measurements do not identify a single compiler optimisation or establish production latency. Local inputs, hashes, run order and `comparison.json` are under `bench/out/agent-roadmap/regional-tag-expiry/profiles-maeCDK/`.

### The last walk batch after a pause

The [walk replay](../knowledge/oracles/tag-live-age.md#walk-offers-and-acknowledgements) follows the B reader through each of the 16 paired visits. The fixed walker consumes at most two steps per tick. The reader sends at most 24 consecutive steps starting immediately after the highest acknowledgement it has received. It needs acknowledgement 168 to offer step 192.

In release WT BA with seed 73, B's display at offset 39 triggered a batch through step 92. At offset 42 the reader had received acknowledgement 74 and offered through 98. The server reached 98 at offset 58 and stayed there through 83. The display at offset 45 triggered the first batch extending past 98. The reader applied that display 408.310 ms after resume, when B had already prepared State 82 at 406.720 ms. The two streams can arrive in different orders.

The last batch was built on display 117. The newest State received before that display was 116. Holding this observed delivery order fixed, the largest possible acknowledgement from an earlier State at offset T is its applied count plus twice (116 − T). At 81 the bound was exactly 168. At 82 it fell to 166. The next step could not have reached B by then because the triggering display arrived 1.590 ms after State 82 preparation. At 83 the bound fell to 164, which the reader eventually used for its last batch of 165–188.

The server prepared acknowledgement 168 at offset 118, 4.558 ms before the reader applied display 117. The reader applied that acknowledgement 28.604 ms after the display. These are SDK application stamps, not send timestamps. No further offer was due inside the 120 ticks. In the seven other release visits B first offered step 192 at offsets 99–108. The replay shows where the missing steps became unavoidable for this delivery order. It does not establish how changing the dispatch policy would affect packet delivery.

The comparison remains red on the same six visits. Local results are in `bench/out/agent-roadmap/regional-tag-expiry/profiles-maeCDK/walk-comparison.json`. The current presence rejection in this visit is a separate failure.

### One extra walk batch

We tested [one optional B batch](../knowledge/oracles/tag-live-age.md#one-extra-walk-batch-on-b) during recovery from a one-second pause. The ordinary display schedule and the 120-tick window stayed fixed. The threshold counts offered steps still outstanding when a State advances the acknowledgement.

In the 16-visit pilot (`refill-XIGjxC`), threshold 12 fired only on WebTransport for seed 42. Four controls and three trials passed strict replay. WT BA scored four times but acknowledged only 138 steps. The first audit incorrectly required an extra batch even when no State qualified. Replaying the guard now accepts zero in that case. Seed 73 lacked confirmed sustained recovery in all four controls and had an unexpected WT BA trial rejection. We kept the pilot separate and added threshold 18 to exercise WebSocket too.

The fresh Bir-Hakeim series used the same release server and reader throughout. Seed 42 ran control, 12, 18 and seed 73 reversed that order. Each mode covered both transports and both authority orders per seed. The two comparisons share eight controls. Repeats count B input entries with a previously offered sequence number across each mode's eight visits. Extra overlap counts only repeats in the optional packets.

| Mode | Extra batches | Extra overlap | Repeats (WS / WT) | B reached 192 | Fourth margin (ticks) | Four scores | Strict passes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary | 0 | 0 | 5100 (2456 / 2644) | 8/8 | −4 to +20 | 6/8 | 6/8 |
| Threshold 12 | 4 | 42 | 5274 (2448 / 2826) | 8/8 | −14 to +20 | 6/8 | 6/8 |
| Threshold 18 | 8 | 142 | 5260 (2504 / 2756) | 7/8 | +5 to +17 | 8/8 | 7/8 |

All five failures occurred on seed 73. Ordinary WS AB and WT BA and threshold 12 WS BA each returned three scores. Threshold 12 WT AB returned four but strict replay found an expired view. Threshold 18 WT AB also scored four times. Its final offer at display offset 117 covered steps 159–182 and B acknowledged 182. At State 98 the applied count of 130 could no longer reach 168 by the last available State. The reader applied display 63, triggering the first offer beyond 130, 84.954 ms after the server prepared State 98.

Both comparisons exited 1 and retained the failures. Keep the ordinary default. Threshold 18 added 160 repeated entries and still missed ten steps in one visit. Two seeds under varying host load cannot establish a scoring benefit. Next measure how far State leads display during stalls and replay moving scheduled offers to the newer stream within the same packet budget. Local evidence is under `bench/out/agent-roadmap/regional-tag-expiry/refill18-wqRzi2/` in `comparison12.json`, `comparison.json` and the per-visit captures.

### Sharing the walk offer clock

We [replayed the reader](../knowledge/oracles/tag-live-age.md#shared-offer-clock) on the same 24 visits. From offset 40 an advancing State ahead of the latest display may trigger a batch. Both streams observe the same minimum spacing of three ticks. A jump skips missed slots. The 120 ticks admit at most 40 packets. No replay exceeded its recorded display packet count, even after excluding optional refills. Every recorded acknowledgement lay within the prefix already offered in the replay.

For this comparison a stall lasts at least three tick intervals with the same unfinished step count on consecutive States. Lead is measured in ticks at receipt. An earlier trigger means the first batch covering the next step would be built earlier in SDK application time. A batch can already be in flight when a stall begins.

| Capture | Transport | Stalls | Maximum lead | Earlier triggers | Recorded → replay packets | Recorded → replay repeated steps |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Ordinary | WS | 4 | 0 | 0 | 142 → 142 | 2456 → 2456 |
| Ordinary | WT | 8 | 14 | 7 | 150 → 147 | 2644 → 2572 |
| Threshold 12 | WS | 3 | 0 | 0 | 142 → 142 | 2448 → 2448 |
| Threshold 12 | WT | 7 | 15 | 6 | 158 → 148 | 2826 → 2630 |
| Threshold 18 | WS | 2 | 0 | 0 | 144 → 140 | 2504 → 2408 |
| Threshold 18 | WT | 4 | 34 | 3 | 153 → 146 | 2756 → 2602 |

The ordinary WT replay moved 29 offers to State across four visits. No WS offer moved to State. Removing the threshold 18 refill delayed one WS trigger by 7.265 ms. The two refill groups retain acknowledgements influenced by their original extra packets.

In threshold 18 WT AB on seed 73, step 130 persisted from offset 74 to 102. State 71 would have triggered an offer through 148, advancing the first offer beyond 130 by 69.534 ms. With recorded acknowledgements the final batch on State 119 still ends at 186. Only a live trial can measure how moving those offers changes later acknowledgements, completion or scoring. Both strict comparisons still exit 1 for the [original failures](#one-extra-walk-batch). Local outputs are `cadence12.json` and `cadence18.json` beside the original comparisons.

### Live shared walk clock

We enabled the [shared schedule](../knowledge/oracles/tag-live-age.md#live-shared-clock) only on B's player. Seed 42 ran the ordinary reader first, seed 73 the trial first. Both groups used the same release server, reader executable and Bir-Hakeim manifest. Each visit paused B for one second and retained the 120-tick window. Input counts below refer to B. The strict result also requires sustained recovery and successful scoring across the six readers.

| Reader | Transport | Packets | From State | Repeated steps | Acknowledged 192 | Strict passes |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Ordinary | WS | 139 | 0 | 2376 | 4/4 | 3/4 |
| Ordinary | WT | 154 | 0 | 2786 | 4/4 | 4/4 |
| Shared | WS | 134 | 0 | 2272 | 4/4 | 1/4 |
| Shared | WT | 141 | 15 | 2446 | 4/4 | 1/4 |

No visit sent more than 40 batches. Independent SDK decoding agreed with the logged sends. Only three of the four shared WT visits actually triggered a batch on State. The other WT visit and three WS visits failed sustained recovery without using that trigger. The remaining two shared failures did use it. Ordinary WS AB also failed on seed 73. All seven failures lacked a third trigger, so the fourth-action margin is undefined there. The nine complete visits had margins of 8–20 ticks. In shared WS AB on seed 73 the second request also failed current presence after 66.725 ms, following a 0.607 ms historical lookup.

B had no confirmed drain within the window on those same seven visits. The operator clock ended one release ahead of B in the closest case and 52–53 releases ahead in the worst case. The following comparison keeps the partial observations separate. It pools elapsed times by the number of cycles observed in each group. Synchronization covers the file and directory calls inside the record.

| B interval | Visits | Cycles | Update ms | Gap ms | Record ms | Synchronization ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Through confirmed drain | 9 | 369 | 9.579 | 0.162 | 5.574 | 4.263 |
| Through window end without confirmed drain | 7 | 564 | 26.031 | 0.162 | 16.809 | 14.136 |

The one-minute host load at campaign starts ranged from 10.19 to 25.70. Synchronization times include scheduling delays. The totals cannot isolate a reader effect. Keep the ordinary default and both durability barriers. Next compare the time B actually had before A needed the third view with time spent recording and synchronizing in that same interval.

The comparison exited 1 with all seven failures retained. Local captures, digests, order and `comparison.json` are under `bench/out/agent-roadmap/regional-tag-expiry/shared-WeTwEB/`.

### Time available for the third view

The [deadline audit](../knowledge/oracles/tag-live-age.md#third-view-time-budget) reuses the 16 live visits. Four requests must be at least 22 ticks apart, so A needs the third view by offset 97 of 0–119. Compare A's assembly of that view to B's publication at offset 96. This deadline exists even if the third request never fires.

Across visits the shortest lower bound from B resume to assembly was 875.82 ms and the longest upper bound was 994.47 ms. The table sums the clipped intervals across visits in milliseconds. Each record includes both synchronizations. The two rows per group use the latest resume and earliest assembly, then the earliest resume and latest assembly.

| B publication | Visits | Interval | Available | Record | File sync | Directory sync | Outside record |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Early | 9 | Inner | 8144.303 | 2873.895 | 1045.346 | 1156.071 | 5270.408 |
| Early | 9 | Outer | 8161.774 | 2883.142 | 1047.774 | 1159.392 | 5278.632 |
| Late | 7 | Inner | 6507.386 | 4190.177 | 1819.990 | 1726.892 | 2317.209 |
| Late | 7 | Outer | 6523.081 | 4194.099 | 1822.265 | 1727.428 | 2328.982 |

File and directory synchronization together took about 27% of the pooled time in early visits and 54% in late visits. Earlier recovery can leave more time waiting for the clock. These shares include scheduling delays and cannot establish storage throughput.

In shared WT BA with seed 73, B published 1274.131–1275.562 ms late. Measuring all the way to that publication gives 568.160 ms of file sync and 599.427 ms of directory sync. The directory sync of the target record starts after its rename and contributes nothing to that sum. Lateness exceeded the combined intervals by **106.544–107.975 ms**. In the other six late visits the combined intervals exceeded lateness. Subtraction alone cannot predict a different run. Keep both synchronization calls. The largest miss warrants separating work outside synchronization from the backlog already present before suspension.

The strict comparison retained the same seven failures and exited 1. Independent intersections using raw history, record and display timestamps matched both bounds for all 16 visits. See `bench/out/agent-roadmap/regional-tag-expiry/shared-WeTwEB/third-budget.json`.

### Backlog before suspension

The [suspension audit](../knowledge/oracles/tag-live-age.md#suspension-and-work-outside-synchronization) separates B's existing capture lag from the ticks released during the stop. In shared WT BA on seed 73, the operator was already nine ticks ahead at the first measured capture. All 15 other visits started at zero or one. B last captured 358 before the stop. The operator had released 373 by then and reached 403 at resume. The 45 ticks outstanding therefore include 15 already outstanding at the stop and 30 released during it.

| Visits | Count | Pre-stop lead | Ticks released during stop | Ticks from last capture through required publication |
| --- | ---: | ---: | ---: | ---: |
| Shared WT BA, seed 73 | 1 | 15 | 30 | 71 |
| Shared WS AB, seed 73 | 1 | 4–5 | 30–31 | 60 |
| Shared WS BA, seed 42 | 1 | 2 | 30 | 58 |
| Shared WS BA, seed 73 | 1 | 0–1 | 30–31 | 57 |
| Shared WT AB, seed 73 | 1 | 1 | 29–30 | 57 |
| Remaining ordinary and shared visits | 11 | 1 | 30 | 57 |

The bounds share endpoints. Adding independent maxima can double-count a release. The last column counts logical ticks after the last capture through the publication at offset 96. A record can already be in progress at the stop.

For shared WT BA on seed 73, B needed to publish tick 429 before A assembled 430. The interval from resume through the end of update 372 alone lasted 612.489–612.695 ms. It included the interrupted tail of 358 and updates 359–372, with 286.023 ms in synchronization. This measures the work preceding the 57 ticks common to most visits. It cannot predict how long an initially caught-up process would take.

| Elapsed time outside file and directory synchronization through publication | Shared WT BA, seed 73 (ms) | Range over other 15 visits (ms) |
| --- | ---: | ---: |
| Total | 1100.809–1101.910 | 504.662–803.294 |
| Before the regional record within updates | 341.921 | 53.755–265.801 |
| Other record work | 251.074–251.969 | 59.277–172.315 |
| Display assembly | 69.874 | 25.152–38.547 |
| Other work after the record | 417.698–417.904 | 52.504–324.881 |
| Between updates | 20.242 | 6.277–512.294 |

The time between updates includes waiting for the next release in visits that caught up. The extreme visit spent most of its time outside synchronization inside updates. The initial lead also predates both the pause and the experimental State trigger. Trace the period before the first measured capture to establish when this difference appeared.

The strict comparison retained the same seven failures. The release brackets and elapsed-time partitions matched a separate read of the raw traces for all 16 visits. Local output is `bench/out/agent-roadmap/regional-tag-expiry/shared-WeTwEB/suspension.json`.

### B startup through the first measured capture

The [startup audit](../knowledge/oracles/tag-live-age.md#reader-startup) follows B from tick 101 through the first measured capture. For this comparison a sustained lag requires three consecutive captures with at least one later tick definitely released. A tie alone cannot establish that lag. Five of the 16 visits met this definition. The 11 others had no such run.

| Reader | Seed | Cell | First run | Gateway joins before onset | Lag at first measured capture |
| --- | ---: | --- | --- | ---: | ---: |
| Ordinary | 42 | WS AB | 136–140 | 4 | 0 |
| Shared | 73 | WS AB | 112–114 | 1 | 0 |
| Shared | 73 | WT BA | 160–162 | 2 | 9 |
| Shared | 73 | WT AB | 119–123 | 1 | 1 |
| Shared | 73 | WS BA | 149–151 | 5 | 0 |

In shared WT BA the first three runs ended at ticks 162, 229 and 251. B caught up at 252–255. From tick 256 through the first measured capture at 333, every capture was behind. At onset both A observers and both players had joined. B's two observer joins followed. The lag peaked at 14 ticks during this run. Shared WT AB also had a long run after four joins (234–314), caught up at 315 and fell one tick behind again at 316–318.

The table divides total B update time and its two synchronization intervals by the number of whole updates in each period. The comparison column pools the other 15 visits by update count. The first measured update contributes its capture to lag detection and is excluded from startup cost.

| Period | Shared WT BA seed 73 updates | Update / sync (ms) | Other updates | Update / sync (ms) |
| --- | ---: | ---: | ---: | ---: |
| Before first A join | 24 | 24.141 / 9.338 | 152 | 14.963 / 6.713 |
| First A to first B join | 98 | 22.538 / 11.897 | 891 | 14.642 / 7.219 |
| First to last B join | 70 | 34.840 / 17.964 | 550 | 15.970 / 7.547 |
| After last B join | 38 | 30.512 / 16.239 | 327 | 17.801 / 8.296 |
| Crossing a boundary | 2 | 50.938 / 27.757 | 15 | 21.970 / 9.866 |

The extreme visit already had slower updates before any gateway logged a join. During B joins its average update alone exceeded the 33.33 ms tick interval. The State scheduling trial cannot act until offset 40. These measurements do not identify a causal connection cost. The reader currently calls WebTransport discovery once per connection, three times against each gateway. A separate opt-in trial can reuse discovery for the lifetime of those three local connections while preserving the order of the six joins and the 120-tick window.

The comparison exited 1 with the same seven failures. Independent log parsing matched the six join timestamps, sustained runs and update counts and costs on both transports. Local output is `bench/out/agent-roadmap/regional-tag-expiry/shared-WeTwEB/startup.json`.

### One WebTransport discovery per local gateway

The [opt-in trial](../knowledge/oracles/tag-live-age.md#webtransport-discovery-per-gateway) kept six serial SDK connections, independent sessions, the same 30 Hz clock and 120-tick window. Only the reader's discovery schedule changed. Both sides used the same reader and server binaries. Seed 42 ran the control first and seed 73 ran it last. Each visit paused B for one second.

| Seed | Observer order | First lookup to sixth Welcome, ordinary (ms) | Per gateway (ms) | Reduction (ms) |
| --- | --- | ---: | ---: | ---: |
| 42 | BA | 6354.738 | 6306.971 | 47.767 |
| 42 | AB | 5811.373 | 5680.110 | 131.263 |
| 73 | BA | 5829.112 | 4576.810 | 1252.302 |
| 73 | AB | 5498.806 | 5051.842 | 446.964 |

Across four visits per group the lookup count fell from 24 to 8. Total lookup time fell from 3894.015 to 1301.082 ms. The six independent connection calls per visit took 19456.900 ms in aggregate on the control and 20182.459 ms in the trial. Including time between calls, mean elapsed startup fell from 5873.507 to 5403.933 ms. The mean first-to-last gateway join span fell from 4959.712 to 4300.935 ms. B had zero lead at the first measured capture in all eight visits. The earlier nine-tick deficit did not recur in the controls, so this series cannot show that rediscovery caused it.

Both groups passed strict replay in three visits out of four. Both failures occurred in seed 42 AB. The ordinary reader scored four times but B's last offer covered only through step 142 and its final acknowledgement was 122. The trial completed both 192-step walks but request 4 used view 385 at decision tick 392, outside the 200 ms history window. Across the four trials B completed every walk.

For that rejected request, 47.580 ms elapsed from capture to SDK application and 166.601 ms from application to gateway ingress. The other 31 application-to-ingress intervals ranged from 32.524 to 51.380 ms. The gateway received request 4 at 1797284637722803 µs, 18.804 ms after tick 391's final empty poll. The existing receipt does not separate client work from delivery during that long interval. Keep the experiment opt-in and measure the immediate send boundaries before attributing the outlier to transport.

The comparator exited 1 and retained both failures. The eight visits and their digests, run order and comparison are under `bench/out/agent-roadmap/regional-tag-expiry/discovery-ofIuPK/`.

### Immediate action sends

The [send audit](../knowledge/oracles/tag-live-age.md#immediate-action-send) repeats the eight WebTransport visits with timestamps around the SDK call. It preserves the 200 ms logical history and the original trigger. All 25 actual requests have paired send and decision records. Seven potential requests never triggered. The following times in milliseconds include every rejection and partial series.

| Interval | Minimum | Median | Maximum |
| --- | ---: | ---: | ---: |
| Apply display to enter send | 0.038 | 0.128 | 12.915 |
| Inside send | 0.033 | 0.068 | 0.146 |
| Return to gateway ingress | 32.783 | 45.860 | 218.440 |
| Apply display to gateway ingress | 32.967 | 45.936 | 218.641 |

Twenty-one requests reached the gateway before A's final eligible empty poll. Twenty scored. In the remaining one, request 2 in per-gateway seed 73 AB, history succeeded in 0.518 ms and current presence failed after 67.543 ms. The other four requests arrived after the poll and expired. The table gives the two endpoints of the ingress delay relative to that poll.

| Discovery | Seed / order | Request | View → decision | In send (ms) | Return to ingress (ms) | Late by (ms) |
| --- | --- | ---: | --- | ---: | ---: | ---: |
| Per connection | 42 AB | 4 | 382 → 389 | 0.094 | 162.559 | 7.158–7.160 |
| Per gateway | 42 BA | 4 | 383 → 391 | 0.071 | 218.440 | 67.487–67.489 |
| Per gateway | 73 BA | 2 | 318 → 325 | 0.057 | 160.834 | 15.130–15.131 |
| Per gateway | 73 AB | 1 | 298 → 307 | 0.146 | 51.910 | 80.635–80.636 |

In the first three rows the send returned before the final poll. In the fourth, the SDK applied display 298 at 1797284900834268 µs, already 28.394 ms after poll 304 ended. The reader cannot recover that deadline by shortening its send. The three long return-to-ingress intervals include stream delivery, the server's WebTransport reader and the session queue. They cannot identify packet loss or a queue delay by themselves. The earlier discovery trial lacked these stamps, so its 166.601 ms outlier remains unsplit.

Both groups passed strict replay once in four visits. Three visits failed sustained recovery. Ordinary seed 42 AB also stopped at 178 acknowledged steps, alongside its expired action. Per-gateway BA had an expiry on both seeds. The comparator exited 1 with all six failed visits retained. Independent checks matched each trigger, send interval and final poll against the reader and server logs. Local inputs and `comparison.json` are under `bench/out/agent-roadmap/regional-tag-expiry/immediate-uZNliI/`.

### From the last stream read to gateway ingress

The [frame audit](../knowledge/oracles/tag-live-age.md#webtransport-frame-and-queue-timing) repeats the eight WebTransport visits with the same reader and a release server tracing the reliable action stream. Each of the 32 SDK sends matched one server frame and one gateway action on the expected session. All actions were on A. The 200 ms history window, one-second B stop and independent connections stayed unchanged.

| Interval over 32 requests | Minimum (µs) | Lower median (µs) | Maximum (µs) |
| --- | ---: | ---: | ---: |
| SDK send return to final stream read | 30717 | 38593 | 162274 |
| Read to frame extraction | 0 | 2 | 4 |
| Extraction to decoded message | 5 | 8 | 18 |
| Session channel send call | 2 | 4 | 29 |
| Read to gateway ingress, including the preceding three stages | 42 | 95 | 169 |

The upper bound from channel publication to gateway ingress never exceeded 156 µs. Both expired requests were already late when the stream read returned. Both occurred with per-connection discovery and seed 42.

| Order / request | View → decision | Send return to read (ms) | Read after final eligible poll (ms) | Channel publication to ingress (µs) |
| --- | --- | ---: | ---: | ---: |
| BA / 2 | 362 → 369 | 162.274 | 30.712–30.713 | 92–96 |
| AB / 3 | 391 → 399 | 52.723 | 51.500–51.502 | 89–92 |

BA request 2 spent 64.532 ms between view capture and SDK application. The longer interval was on the return path. AB request 3 already spent 197.048 ms reaching SDK application. Matching the triggering entity and tick gives 1.915 ms from capture to server outbox pop, 195.117 ms from pop to SDK read and 0.016 ms to apply. That pop-to-read interval was the longest of 32. The pop stamp precedes stream writing. The elapsed time can include writer work, transport and reader scheduling. A long send-to-read interval likewise does not identify a dropped packet.

The ordinary reader passed two of four strict replays. In BA on seed 42 B also acknowledged only 132 steps. Per-gateway discovery passed four of four. The earlier series produced different failures, so keep discovery opt-in. The comparison exited 1, retaining both failures. A separate raw-log check matched the frame stamps, task IDs, gateway times and poll differences. Local inputs and `comparison.json` are under `bench/out/agent-roadmap/regional-tag-expiry/stream-161Jug/`.

### Triggering display writes and the return path

The [display write audit](../knowledge/oracles/tag-live-age.md#triggering-display-writes) repeated the eight WebTransport visits with the same binaries and enabled public display writer tracing. All 32 triggers matched exactly one accepted game-stream component change. A separate raw capture parse checked the component digest, entity, SDK read stamp and server write interval. All intervals below use local wall time. A zero means both timestamps fell in the same microsecond.

| Trigger path | Minimum (µs) | Lower median (µs) | Maximum (µs) |
| --- | ---: | ---: | ---: |
| View capture to outbox pop | 1349 | 2196 | 16728 |
| Pop to writer dequeue stamp | 9 | 23 | 4139 |
| Dequeue stamp to write call | 0 | 2 | 343 |
| Inside the write call | 0 | 2 | 38 |
| Write return to SDK read | 33916 | 47482 | 147204 |
| Total pop to SDK read | 34009 | 47507 | 151355 |
| SDK read to application | 2 | 11 | 33 |

Two requests expired. Both readers received the triggering display before the last eligible A poll. The arrival of each action frame at the server came after that poll.

| Discovery / seed / order / request | Pop to SDK read (ms) | Remaining at SDK read (ms) | SDK send return to server read (ms) | Server read late by (ms) |
| --- | ---: | ---: | ---: | ---: |
| Per connection / 42 / BA / 2 | 38.423 | 153.120–153.122 | 195.132 | 42.194–42.196 |
| Per gateway / 73 / BA / 4 | 151.355 | 35.280–35.283 | 49.729 | 14.719–14.722 |

The second display spent 4.139 ms between pop and the writer's dequeue stamp, 0.005 ms preparing the write, 0.007 ms inside it and 147.204 ms between return and SDK read. The SDK read stamp follows an asynchronous receiver task and its channel. These measurements do not separate delivery to that task from time waiting for the consumer. Two other displays took over 120 ms from pop to read and still scored. Per-connection 42 BA request 3 reached the server reader just 2.385 ms before the last eligible poll.

Five of eight visits passed strict replay. In seed 42, B acknowledged 190 steps in per-connection BA and 182 in per-gateway AB. The first of those visits also had an expiry. Per-gateway 73 BA completed the walks but missed the fourth score. Keep the 200 ms history and trace the SDK receive boundary next. The comparison exited 1 with all three failures retained under `bench/out/agent-roadmap/regional-tag-expiry/display-ujZ0H4/comparison.json`.

### Rust SDK receipt of triggering displays

The [SDK receive audit](../knowledge/oracles/tag-live-age.md#sdk-stream-receipt) repeated the eight WebTransport visits with timing enabled on A's player. The release server was unchanged. Each of the 32 triggering displays matched a reliable component write, a captured SDK packet and five receive stamps. The SDK consumer reads the message before it applies the display. The interval after the channel reservation includes publication, task scheduling and waiting for the consumer.

| Interval over 32 displays | Minimum (µs) | Lower median (µs) | Maximum (µs) |
| --- | ---: | ---: | ---: |
| Server write return to SDK final chunk | 31336 | 44014 | 135430 |
| Final chunk to frame extraction | 5 | 133 | 1052 |
| Protobuf decode | 2 | 10 | 37 |
| Reserve channel capacity | 0 | 5 | 10 |
| Reservation to consumer receipt | 90 | 593 | 2934 |
| Consumer receipt to reader stamp | 1 | 3 | 7 |
| Final chunk to reader stamp | 133 | 753 | 4007 |

The longest write-to-chunk interval occurred on ordinary discovery, seed 73 AB, request 4. The last chunk arrived 135.430 ms after write return. The reader received the message 1.484 ms later. The gateway still received the action 10.399 ms before the final eligible poll. The longest interval inside the SDK occurred on per-gateway seed 42 AB request 4. It included 1.052 ms before frame extraction and 2.934 ms between channel reservation and receipt. The timing cannot isolate delivery on the network from scheduling before the SDK stream read returns.

All 32 actions scored. Seven visits passed the full replay. In ordinary 42 BA, B's State at offset 84 still acknowledged 102 steps. The reader applied display 45, triggering the next batch beyond 102, 156.095 ms after the preparation of that State. The last batch reached 178 steps at offset 117 and B acknowledged all 178. The fixed delivery replay moved the offer beyond 102 earlier by 499.946 ms using State, but it cannot change recorded acknowledgements. A's four successful actions do not explain B's missing steps. A separate parse of B's captured component bytes matched display 45 to a 0.241 ms server write. The reader received the display 586.470 ms after write return. B's State 45 reached the same reader 499.978 ms before display 45. Even State 84 arrived 86.166 ms before that display. The first four subsequent display triggers (48–57) all repeated steps 103–126. Only A used the timed connection, so there is no SDK task timestamp for B in this visit.

The comparator exited 1 with the incomplete walk retained. Independent parsing checked all component digests, write stamps, SDK time partitions and final poll bounds. Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/sdk-receive-tdqOMh/`. The diagnostic uses a caller-supplied clock. The ordinary SDK entry point samples no timestamps. Both paths carry an optional timing field in the WebTransport queue, with unchanged capacity and datagram drop policy.

## B walk displays and concurrent State

The next eight local WebTransport visits kept the one-second B pause, 120 ticks, three-tick display cadence and 24-step batches. Both players sampled reliable receipt. We used the same server and manifest as the preceding run, both orders for each seed and both discovery modes. All eight B walks reached 192. This run did not reproduce the earlier 178-step failure.

Independent parsing matched all 311 B batches to raw display component digests, server writes and SDK stamps. Of 298 displays with a matching player State, 123 reached the reader after State and 121 still lacked their final SDK chunk when the reader saw State. Thirteen had no matching State in the capture. The median time from write return to the last chunk was 46.465 ms. The median from that chunk to the reader was 0.299 ms and the maximum was 26.350 ms.

| Visit | B display offset | Write return to chunk (ms) | Chunk to reader (ms) | State lead at reader (ms) | Newest State offset | Steps acknowledged |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary 42 BA | 45 | 245.409 | 0.341 | 154.981 | 70 | 104 |
| Ordinary 42 AB | 45 | 252.450 | 0.398 | 165.825 | 69 | 100 |
| Per-gateway 73 BA | 39 | 1148.253 | 1.466 | 1103.057 | 42 | 80 |

In the first two rows, the acknowledgement stayed at 104 over offsets 61–79 and at 100 over 61–80 respectively. The reader already knew those counts when display 45 triggered its next batch. The third row is the longest wait and spans the imposed pause. The interval before the last chunk includes scheduling on either side. These observations cannot establish the gain from changing the walk cadence.

Six visits passed strict replay and 30 of 32 actions scored. Both expiries occurred with per-gateway discovery on seed 42. For BA request 2 and AB request 1, the triggering chunk arrived 33.020 and 147.468 ms or more before the last eligible poll. The interval from SDK send return to server stream read was 37.130 and 228.463 ms. Gateway arrival missed the poll by at least 5.166 and 81.846 ms. Two seeds cannot establish a discovery effect. Measure when the SDK writer takes each action and finishes its write to separate local send backlog from the remaining interval.

The comparator exited 1 and retained both failures under `bench/out/agent-roadmap/regional-tag-expiry/walk-receive-6QqJRS/`. The server, reader and manifest hashes matched before and after the run.

## SDK action writes and server reads

The [send audit](../knowledge/oracles/tag-live-age.md#sdk-action-writes) repeated the preceding eight local visits with both reader orders, two discovery modes and seeds 42 and 73. The SDK builds a length-delimited action and awaits the stream write directly on the caller's task. There is no separate SDK writer queue. The 200 ms history window, 120 ticks and one-second B pause remained fixed.

| Interval over 32 actions | Median µs | Maximum µs |
| --- | ---: | ---: |
| Reader call to SDK entry | 4 | 6 |
| Entry to framed bytes | 11.5 | 16 |
| Stream write | 57 | 354 |
| Write return to reader return | 4 | 18 |
| Write return to server final chunk | 42198.5 | 50822 |

The longest complete send took 363 µs. All 32 actions scored and every gateway arrival preceded the final eligible poll by at least 52.822 ms. The two previous expiries did not recur. This sample cannot locate the source of the previous long interval between send return and server read. The interval includes transport and task scheduling.

Six visits passed strict replay. Both per-gateway AB walks ran short. The following rows report the first display-driven batch extending beyond the stalled step. Each offset is relative to the first measured tick.

| Seed | Stalled step | State plateau | Display | Newest State already seen | Write return to final chunk ms | Chunk to reader ms | Same-tick State lead ms | Final steps |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 42 | 102 | 61–89 | 45 | 78 | 559.579 | 0.330 | 460.474 | 180 |
| 73 | 138 | 91–119 | 63 | 98 | 1545.026 | 2.180 | 1433.713 | 162 |

Replaying a shared clock on the recorded acknowledgements moves those batches earlier by 460.444 and 1247.173 ms respectively. The replay still only offers through steps 182 and 162. Measuring subsequent acknowledgements requires a live comparison with the same discovery schedule on both sides. Independent parsing checked 32 action paths and 315 B display batches. The paired comparison exited 1 with both failures retained under `bench/out/agent-roadmap/regional-tag-expiry/sdk-write-Gsioub/`.

## Shared clock with gateway discovery

The [paired trial](../knowledge/oracles/tag-live-age.md#shared-clock-with-gateway-discovery) kept discovery fixed at two lookups per visit. Both WebTransport orders ran with the display clock first on seed 42 and the shared clock first on seed 73. Both sides used the same release server, reader and manifest. Each visit retained the 120-tick window, 40-packet limit, 24-step batches, one-second B pause and 200 ms history.

| B schedule | Walks at 192 | Packets | Triggered by State | Repeated steps | A scores | Strict passes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Display | 3/4 | 156 | 0 | 2952 | 16/16 | 3/4 |
| Shared | 4/4 | 144 | 40 | 2524 | 15/16 | 3/4 |

Seed 42 BA accounted for both failures. The display control offered through step 150 and received acknowledgement through 126. With the shared clock B finished, but A's first target display arrived too late. Its last chunk arrived 212.576 ms after write return and at least 19.898 ms after the final eligible poll. The SDK took 0.539 ms to deliver the display and 0.050 ms to write the request. The first State-triggered B batch came 1.773 seconds after A read that display.

At that first trigger, A had already received State five ticks ahead of the target display. The next five complete target displays with poses reached the reader within 2.677 ms. The available State tick is a local signal worth testing before dispatch. It does not certify target visibility or the server's deadline. Replay the full eligibility predicate with a limit on the gap between the latest State and the proposed view. Check the effect on all four trigger slots and on the 22-tick spacing before a live trial. Retain the ordinary defaults given the small sample and unchanged strict pass count.

Independent parsing checked all 32 action paths, 260 display batches and 40 State batches. The paired comparison exited 1 with both failures retained under `bench/out/agent-roadmap/regional-tag-expiry/gateway-cadence-RwmYL8/`.

## State lead at display selection

The [view replay](../knowledge/oracles/tag-live-age.md#state-lead-at-display-selection) used 32 paused WebTransport visits from the SDK receipt, B walk receipt, SDK write and shared gateway clock campaigns above. The unbounded plan reproduced all 128 actions and final eligible polls. For each limit, the reader only considers complete views with both poses and the scene marker. It skips a candidate if the highest State tick known at that receipt leads the view by more than the limit. The next eligible tick must remain at least 22 ticks after the last selection.

| Maximum State lead in ticks | Slots | Changed slots | Minimum time from application to poll start (ms) | Slots below 50 ms |
| --- | ---: | ---: | ---: | ---: |
| Unbounded | 128 | 0 | −20.457 | 2 |
| 0 | 128 | 14 | 103.378 | 0 |
| 1 | 128 | 9 | 85.455 | 0 |
| 2 | 128 | 3 | 53.095 | 0 |
| 3 | 128 | 2 | 32.249 | 2 |
| 4 | 128 | 2 | 13.385 | 2 |
| 5 | 128 | 0 | −20.457 | 2 |

Two ticks changed the fewest slots among the limits leaving at least 50 ms in this sample. The 50 ms comparison reflects the upper end of the configured one-way delay before loss recovery and scheduling. It is not a delivery guarantee. In shared seed 42 BA the first two offsets moved from 12 and 34 to 15 and 37. The first margin rose from −20.457 to 78.058 ms. In B walk receipt seed 42 per-gateway BA the second offset moved from 34 to 35, leaving 63.975 ms instead of 32.249 ms. Neither change moved the last two slots. In the remaining expiry, State was a tick behind and the original send path took 228.832 ms from application to gateway. The lead test leaves that view unchanged. Recorded receipts cannot predict new scores. Local plans are under `bench/out/agent-roadmap/regional-tag-expiry/view-lead-gcEu9j/`.

## Live two-tick limit

We reserved seeds 101 and 137 for eight new WebTransport visits with both orders. All visits used gateway discovery, B's shared walk clock, the same manifest, release server and reader, and a one-second pause. The control ran first on seed 101 and last on seed 137. Only the trial set `OSAGE_MIRROR_VIEW_LEAD=2`. Both sides retained the 200 ms history window, 120 ticks and 22-tick spacing.

| Selection | A scores | Walks completed by B | B packets | Strict passes |
| --- | ---: | ---: | ---: | ---: |
| Unbounded | 15/16 | 4/4 | 141 | 3/4 |
| Two ticks | 16/16 | 4/4 | 142 | 4/4 |

The bounded visits never skipped a candidate. The unbounded replay of those same receipts chose identical messages. The difference in passes therefore gives no evidence that the limit improves live scores.

The control on seed 101 BA was the only visit whose replay changed. For request 2, State led by three ticks. The gateway saw the action 3.646 ms before the last eligible poll. The region resolved view 327 at tick 333 with a logical age of 199,999,998 ns. The current presence check took 67.008 ms and rejected the request with `view tick unavailable`. B was paused at 333. The bounded replay shifts offset 34 to 35, leaving 168.552 ms to poll start instead of 43.685 ms. That later deadline cannot establish availability during the pause. The comparator exited 1 with the rejection retained.

After the live run, the reader's selection code was factored into a common live and offline path. The rebuilt Rust reader independently matched the JavaScript World and Python plans on 40 captures, including the 32 earlier visits. All 1,120 selections across seven settings matched in both offset and reader timestamp. This checks which views were chosen. Only actual sends can establish their outcomes. The reader default remains unbounded. Local receipts are under `bench/out/agent-roadmap/regional-tag-expiry/live-view-wXzwEB/` and `view-lead-gcEu9j/`.

## Controlled first view delay

The [reader delay trial](../knowledge/oracles/tag-live-age.md#controlled-stream-delay-at-the-first-view) made State overtake the first candidate in every visit. Both sides held A's reliable stream at the reader from display offset 12 through receipt of State 17. The SDK continued receiving packets. The comparison used both orders on seeds 101 and 137 with the one-second B pause at offset 40, shared walk cadence, two gateway lookups and the original 22-tick spacing. No server policy changed.

### Two ticks

The first held message waited 103.207–175.988 ms across the eight visits. The unbounded reader chose offsets 12 and 34. All four first requests expired. The second expired once more on seed 137 BA, leaving that visit without an accepted action before the pause.

The bounded reader chose offsets 15 and 37. All four first requests scored. The second reached the gateway at least 158.562 ms before the last eligible poll in every visit. All four reached adjudication at offset 40. History succeeded, but current presence was unavailable during B's pause. Those checks took 67.037–67.118 ms. On seed 137 AB, B also ended at 172 of 192 steps.

The controls scored 11/16 and the bounded visits 12/16. Neither group passed a full visit. Independent parsing checked all 32 action paths, 193 display batches and 85 State batches. The comparator exited 1 and retained the failures under `bench/out/agent-roadmap/regional-tag-expiry/held-view-aKjtvV/`. The three-tick replay of these receipts moved the first two views to 14 and 36. It left 41.911–62.735 ms before the first poll deadline. That is close to the observed return trip, so a live trial is needed to evaluate both slots.

### Three ticks

Repeating both arms with the same server, manifest, reader and seeds, the three-tick limit chose offsets 14 and 36 in all four bounded visits. On seed 101 both orders passed strict replay. On seed 137 BA the first action reached the gateway 2.679–2.681 ms after its last poll. On seed 137 AB the second took 50.055 ms from application to gateway with 45.540 ms left until the start of the last pre-pause poll. It reached adjudication at offset 40 and failed current presence. All eight walks completed.

| Campaign | Reader | First action scored | Second action scored | All scores | Strict visits |
| --- | --- | ---: | ---: | ---: | ---: |
| Two ticks | Control | 0/4 | 3/4 | 11/16 | 0/4 |
| Two ticks | Bounded | 4/4 | 0/4 | 12/16 | 0/4 |
| Three ticks | Control | 0/4 | 4/4 | 12/16 | 0/4 |
| Three ticks | Bounded | 3/4 | 3/4 | 14/16 | 2/4 |

Independent parsing checked the second campaign's 32 actions, 211 display batches and 76 State batches. The paired comparison exited 1. Both campaigns retain the original hashes and the final replay in `pairs.json`. The second directory is `bench/out/agent-roadmap/regional-tag-expiry/held-three-xeIouR/`.

### Time available for both pre-pause actions

For each candidate, subtract application time from the earlier of the final history poll and the poll at offset 39. This measures the time left to enter before the scheduled stop at offset 40. An earlier poll does not guarantee current presence. For each pair, take the smaller of those two budgets. Retain only pairs with room for two further complete views under the original spacing and window. This uses future receipts and the known pause for offline analysis only.

There were 21 legal pairs per visit. Offsets 14 and 36 maximized the smaller budget in 15 of 16 visits. In the remaining visit (two-tick campaign, control 137 BA), even the earliest second view was applied 36.836 ms after the start of the last pre-pause poll. Across all 336 pairs, only three visits had any pair leaving at least 50 ms for both actions. In the other 13 the upper poll bound also left less than 50 ms. This comparison uses the upper end of the configured one-way delay as a reference. It excludes any assurance about loss recovery or task scheduling.

Keep the ordinary selection default. The controlled delay exercises the filter, but changing the limit alone cannot provide that budget across these visits. The next check is whether the durable journal and all six readers agree on the score after each rejection, including cells that stopped strict analysis before world replay.

## Score reconciliation after rejections

The [independent score audit](../knowledge/oracles/tag-live-age.md#score-reconciliation-after-a-rejection) replayed all 16 controlled delay visits. The two comparisons still exit 1. The original 14 strict failures and two passes were unchanged. The score check includes the six failed visits where the ordinary audit stopped on missing acceptance across the pause, a current presence rejection or an incomplete walk before full World replay.

All 64 SDK replies matched the durable operations. There were 49 successful tags, ten history expiries and five unavailable current presence checks. Each of the 96 reader captures reproduced all intermediate revisions and ended at the journal totals. Separate binary parsing verified 588 revision changes across the actor and target components. None of the 15 rejected operations advanced the revision.

At the player's receipt of each rejection, 85 of the 90 reader observations had both expected revisions. In five A-side observations the target was absent. It returned 1,082.471–1,143.330 ms later, before any subsequent successful lookup, with the expected score in all five cases. A missing target must remain distinguishable from a visible target with zero points.

| Interval over 49 successful tags | Median ms | p95 ms | Maximum ms |
| --- | ---: | ---: | ---: |
| Regional recorded event to both components on all six readers | 143.659 | 1189.722 | 1811.980 |
| Largest gap between actor and target component receipts on any one reader | 1.245 | 83.733 | 115.440 |

Eleven revisions took at least one second to reach all readers. Of the 294 target score receipts, 18 took at least one second, all on B. In every case the ordered display writes around the score left exactly 18 bytes, the framed score length. Their time bounds were 27–738 µs apart across all 294 receipts.

- Nine late receipts came from three revisions recorded 23.143–27.176 ms before B stopped. All three B sessions in those visits had their lower write bound 3.911–6.651 ms after observed resume.
- For the other nine, the score took at least one second to reach the reader even from the upper write bound. The longest was B-old, three-tick control, seed 137 AB, request 3, revision 2. B wrote the frame between 30.472 and 30.593 ms after recording. Handoff followed 1,781.387–1,781.508 ms later. This includes transport and scheduling in the receiving process.

The local `score-writes.json` reports are in the two campaign directories above. To locate the second group of delays, measure final chunk receipt and SDK delivery for public score changes on all B readers. Keep the display bounds as an independent check.

## Score receipt on all B readers

The [timed score replay](../knowledge/oracles/tag-live-age.md#score-receipt-on-all-b-readers) repeated the three-tick comparison with both orders on seeds 101 and 137. Both arms sampled reliable score and display messages on B-player, B-old and B-new. The release server, course manifest, controlled first-view delay, shared walk clock and one-second pause were unchanged.

The journal recorded 26 tags, five history expiries and one unavailable presence check. Both full passes were bounded BA visits. The unbounded seed 101 AB walk ended at 144/192. The comparison exited 1 with all six failed visits retained. Independent binary parsing checked 48 captures, 32 action replies, 312 public revision changes and all 156 timed B component receipts. Every adjacent display pair left the expected framed length for its component, 16 bytes for the actor and 18 for the target.

| Interval over 78 target revisions on B readers | Median ms | p95 ms | Maximum ms |
| --- | ---: | ---: | ---: |
| Regional recorded event to reader | 78.316 | 1214.848 | 2540.936 |
| Write to SDK final chunk, lower bound | 46.850 | 1177.323 | 2505.771 |
| Write to SDK final chunk, upper bound | 46.956 | 1177.394 | 2506.052 |
| Final chunk to reader | 0.993 | 6.555 | 11.040 |

Eleven target receipts exceeded one second. Six were the second revisions on the two bounded BA visits, one receipt per B reader. Both revisions were recorded before the stop. B wrote them between 2.561 and 6.769 ms after resume, allowing for the timestamp bounds. The final chunks arrived within 49.583 ms of writing.

In the other five cases, even the lower bound from write to final chunk exceeded one second. They came from two control connections. The following counts include only State prepared after the latest possible score write and received before the SDK read returned the score's final byte.

| Visit and reader | Revision | Write to chunk ms | New State messages | Chunk to reader ms |
| --- | ---: | ---: | ---: | ---: |
| 101 AB B-player | 1 | 1098.982–1099.182 | 1 | 1.309 |
| 101 AB B-player | 2 | 2505.771–2506.052 | 59 | 6.555 |
| 101 AB B-player | 3 | 1817.728–1817.939 | 50 | 5.606 |
| 137 BA B-old | 2 | 1814.431–1814.550 | 50 | 3.565 |
| 137 BA B-old | 3 | 1177.323–1177.394 | 32 | 2.881 |

The first write preceded the stop request by at least 61.688 ms and its chunk arrived 36.169 ms after observed resume. The other four writes occurred after resume. Their State counts overlap across revisions on a connection. They establish that the consumer continued processing new traffic during the wait. The measurements cannot distinguish transport recovery from scheduling before the reliable read completes. The maximum final-chunk-to-reader interval for the actor component was 10.916 ms.

The longest wait and the incomplete walk occurred on the same connection. Next compare the delayed stream's display ticks with State receipts, changes in the acknowledged walk prefix and the exact batch triggers on that connection. The reference is the two simultaneous B observers and the successful walks. Local captures, hashes and the final `progress.json` are under `bench/out/agent-roadmap/regional-tag-expiry/score-receive-g60gXH/`.

### Walk progress during a reader gap

Replaying the same eight visits gave seven complete B walks and one incomplete walk. Two visits passed every strict check. The comparison exited 1 and kept six failures, including the incomplete walk. For each B player, take consecutive reads of **any** message from observed resume through application of the last batch trigger. Measure only gaps with both endpoints in that interval.

| Visit | Longest control gap (ms) | Longest bounded gap (ms) |
| --- | ---: | ---: |
| 101 AB | 1652.262 | 62.575 |
| 101 BA | 82.119 | 108.537 |
| 137 AB | 76.255 | 74.438 |
| 137 BA | 101.784 | 79.067 |

On control 101 AB, the player read State at offsets 87 and 100 with no intervening message. All twelve missing State offsets 88–99 had server queue pops for that player, eleven before the gap began. Within offsets 0–119, 21 player State pops fell strictly inside the gap. Each simultaneous observer read 22 State messages and first displays for 23 ticks inside the gap, reaching 124 applied steps. A queue pop establishes neither datagram transmission nor receipt.

At offset 100 all three readers saw 112 applied steps. From State pop to read they took 1586.817 ms (player), 39.816 ms (old observer) and 32.186 ms (new observer). The first display at that offset reached the player 1850.048 ms after its write returned. A second delayed connection gives a useful comparison. On control 137 BA the old observer took 930.896 ms from State pop to read at offset 100 while the player took 47.844 ms and completed the walk.

On the incomplete walk the newest display was still 45 when State 100, 103 and 106 triggered batches through steps 136, 142 and 148. The first extension past 124 came 519.532 ms after the server prepared State 132 with 124 applied. Even at two steps per tick, offset 153 (the newest State available by the last trigger) could then reach only 166, short of the 168 needed to offer all 192 steps. Late displays 109, 112, 115 and 118 each triggered the same steps 133–156. The final receipt acknowledged 144, leaving 12 offered steps unconfirmed and 36 never offered. This bound depends on the observed trigger and receipt order.

Keep the shared cadence. The captures lack the server datagram trace. Next align per-session datagram submission and packetization counters with SDK datagram reads and consumer delivery. These counters alone cannot identify delivery of a particular tick. The local comparison is in `walk-progress.json` beside `progress.json`. An independent join checked all 2,880 reader-ticks against queue logs and JSONL receipts and reproduced the eight maximum gaps.

### Datagram timing and the last walk batch

Eight further isolated WebTransport visits kept the same manifest, server, one-second B pause, shared cadence and two gateway orders. We ran control then bounded on seed 101 and reversed that order on 137. The timed SDK sampled datagram receipt before decoding, after decoding and at consumer dequeue. The paired comparison exited 1. Only the two bounded visits on 137 passed all strict checks. Three visits missed the four-score target, two had unexpected rejections and one had incomplete walk input.

All 2,880 B reader-ticks in the walk window had one accepted submission. Of these, 2,818 had a matching read. The other 62 have no delivery bound. The [FIFO replay](../knowledge/oracles/datagram-packetization.md) puts 167 delivered datagrams at least 100 ms beyond send return before packet construction, including 47 at least one second later. The largest lower bound was 1649.262 ms on B-new in control 137 BA. Across delivered samples, construction to SDK read took at most 80.495 ms and SDK read to consumer dequeue at most 15.913 ms. Independent log parsing checked submissions, sizes, counters, receipt times and bound ordering on all 24 sessions.

In control 137 AB the player received every State in the window. The longest reader gap was 399.432 ms, from State 52 to display 44. Both observers reached 104 applied steps during it. At offset 71, the player saw the following intervals.

| Stage | Elapsed ms |
| --- | ---: |
| Queue pop to send entry | 0.082 |
| Send call | 0.002 |
| Send return to packet construction | 448.659–481.793 |
| Construction to SDK datagram read | 5.694–38.828 |
| SDK read to reader | 0.636 |

The construction bounds share an endpoint with the following interval. At this submission 154 earlier calls had succeeded and the packet counter was 136. The delay was already present before packet construction. This does not identify a transport cause or explain the earlier uninstrumented 144-step result.

State 117 triggered the thirtieth batch through step 190 with 166 applied. No further three-tick slot fit. The server prepared State 118 with 168 applied **4.488 ms before** that trigger. The previous offer already covered 182 steps. State 118 reached the player after three display components for that tick and before a fourth. The fourth could have triggered a batch through 192, 44.299 ms after the original trigger.

A fixed-receipt replay defers a short final slot at 117 or 118 only when the prior offer covers 168 and two steps per remaining tick could reach that threshold. It keeps normal trigger eligibility, batch size and spacing. Across these eight visits and the preceding eight, only control 137 AB in the new campaign changed. The previous 144-step walk still offered only 156. The replay cannot prove delivery or completion. A missing later trigger could leave fewer offered steps. Test this rule on paired live visits before changing the default.

Local inputs, logs and the final `tail.json` are under `bench/out/agent-roadmap/regional-tag-expiry/datagram-5DpYpu/`.

### Live final-slot trial

The [paired final-slot trial](../knowledge/oracles/tag-live-age.md#paired-final-slot-trial) kept both views at lead limit 3, the one-second pause, datagram timing, 120 ticks, three-tick spacing and 24-step batches. Both arms used the same executable within each pair. The ordinary-start reader predates the optional start delay. Every row below covers both gateway orders. We explored later starts after the ordinary workload failed to exercise deferral. These workloads change player position and are reported separately.

| Start offset | Seeds | Visits | Complete B walks | Strict passes | Scored requests | Expired | Unavailable |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 101, 137 | 8 | 7 | 4 | 26/32 | 4 | 2 |
| 16 | 101, 137 | 8 | 3 | 1 | 25/32 | 4 | 3 |
| 14 | 101 | 4 | 2 | 2 | 15/16 | 0 | 1 |
| 13 | 101 | 4 | 4 | 3 | 14/16 | 1 | 1 |
| 18 | 137 | 4 | 3 | 3 | 16/16 | 0 | 0 |

All five comparisons exited 1. None of the 14 enabled visits changed a send. Replaying the option over the 14 controls also produced no changes. There were no replacement opportunities, so these runs cannot establish the probability of missing a replacement or any improvement from the option. Keep the default unchanged. The two independent schedule checks and a separate receipt count agreed on the batches and final acknowledgements. In the nine incomplete walks, 146 steps were never offered. The late-start 16 deferred 101 AB visit also left eight unconfirmed, with 142 offered and 134 acknowledged.

Only one incomplete visit reached 168 applied steps within the window. In the start-14 control 101 BA visit, display 117 triggered the final offer through 186 with 162 applied at State 116. The eligibility test allows only four more steps from offset 117. State 117 reached the reader 6.796 ms later with 164 applied. State 119 finally carried 168 after all four displays for that tick. Waiting on the same display rules alone would still miss that acknowledgement.

Across the recorded workloads, seven of nine incomplete walks and one of nineteen completed walks had the same applied count over at least ten consecutive tick intervals in the post-pause samples. This is an exploratory observation. In the ordinary-start control 137 BA, the count remained at 140 over offsets 89–106. Next join the first batch extending each stalled prefix to its sender and the simulator's input cutoff. Distinguish late offers, late arrivals and inputs already available to the simulator. Preserve the successful visits for comparison.

Local receipts under `bench/out/agent-roadmap/regional-tag-expiry/` are `defer-cAspPJ`, `defer-late-TKdptX`, `defer-14-d7CnWb`, `defer-13-JMRbnM` and `defer-18-7eDEKA` in table order. Each has `comparison.json` and `comparison.log`. One ordinary-start control 137 AB connection closed before the pause boundary. Its failed setup is retained in `control-137/wt-ab`. The comparison uses `retry-137`, combining the repeated AB setup with the original BA visit. The failed setup is outside the 28 measured visits.

### Walk inputs at the regional cutoff

The [input audit](../knowledge/oracles/tag-live-age.md#walk-inputs-at-the-regional-cutoff) first replayed the 28 final-slot visits. In all 96 sampled stalls the first regional input extending the prefix arrived one tick after the final repeated observation. For the eight stalls of at least ten intervals, the trigger application itself was 8.961–679.760 ms beyond the first missed cutoff. Two readers had yet to receive a sufficient acknowledgement. Six already had one. On ordinary-start control 137 BA the reader could extend step 140 at State 77. State 76 had consumed the previous slot. Only 77 and 78 with a sufficient prefix were available before the missed poll. State 81 finally triggered the batch through 148, 503.866 ms after that poll. The region saw it at offset 107.

Eight fresh local visits used the same reader binary, lead limit 3, shared cadence, 120 ticks, two gateway orders and seeds 101 and 137. Tail deferral was off. We switched run order for the second seed. B bracketed its SDK calls and the target server traced the gateway and the fixed walker queue. Delaying the start by 16 ticks changes available movement time and positions during shots. These are separate workloads.

| Start | B walks complete | Strict passes | Shots scored | Stalls | Repeated intervals | Empty ticks confirmed | First late stage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Ordinary | 4/4 | 3/4 | 14/16 | 14 | 59 | 59 | 13 gateway, 1 trigger |
| Offset 16 | 0/4 | 0/4 | 14/16 | 12 | 71 | 75 | 8 gateway, 2 acknowledgement, 2 trigger |

All 267 SDK sends used datagrams. The gateway and regional inbox recorded 266 inputs. One offer through 190 in ordinary 137 BA had no gateway match. In ordinary 137 AB, the first offer extending step 106 went through 114. The gateway observed the later offer through 122 first, then 114 another 0.971 ms later. Two other stalls had repeated candidate endpoints. In all 26 cases, the first incoming extension entered the walker queue and advanced the walker on that same tick. Independent log parsing verified both empty substeps across 134 ticks. Late 137 BA held step 58 beyond the consecutive observations at 49–50. The simulator stayed empty through 54. The four late walks acknowledged every offered step, ending at 186, 180, 174 and 188 in seed then BA/AB order.

The first stall in every visit had an additional two steps available from the next eligible State after a display batch at offset 37 or 39. In the first stalls the simulator was empty for two to six ticks. Moving that batch to the next State could therefore supply only one extra tick at two steps per tick if the rest of the schedule were fixed. Before changing the cadence, replay the earliest feasible send under the 24-step window and the observed send-to-gateway bounds. Track the three-tick minimum spacing and 40-packet budget separately from the best possible gain with those constraints relaxed.

The five archived comparisons retained their failures in `inputs.json` in the directories above. The new comparison exited 1 with five strict failures. Its local captures and `walk-input.json` are under `bench/out/agent-roadmap/regional-tag-expiry/walk-input-rYkbDB/`.

### Earliest walk offers

The [offline schedule replay](../knowledge/algorithms/walk-offer-replay.md) used the same eight timed visits and 26 missed input deadlines. Each candidate sends at application time with the latest acknowledgement plus up to 24 steps. The first send is fixed. Each schedule must offer at least the original terminal prefix and cover recorded service by the closing edge of each corresponding poll even under zero transport delay. The score asks how many first missed polls could see a covering input if the recorded gateway delay bounds transferred to the changed sends. This calculation uses future trace information.

| Eligible triggers | Gap in ticks | Ordinary deadlines | Late-start deadlines | Combined |
| --- | ---: | ---: | ---: | ---: |
| Shared cadence | 3 | 4/14 | 6/12 | 10/26 |
| Shared cadence | None | 4/14 | 6/12 | 10/26 |
| Displays and every advancing State | 3 | 11/14 | 8/12 | 19/26 |
| Displays and every advancing State | None | 11/14 | 8/12 | 19/26 |

Each count is achievable by one offline schedule per visit under the model. The two endpoints of the measured delay interval gave the same best counts. Removing the 40-packet cap changed neither the counts nor the individual earliest offers. Removing spacing moved one individual earliest offer forward in each family without gaining a deadline. Shared eligibility admits earlier offers for 19 stalls. Expanded eligibility does so for 24. Across the four ordinary starts, State 39 could extend step 96 while the current rule first allows State at 40. An earlier submission during a server pause still needs the gateway to resume.

A receipt-order trial preferred advancing State after three ticks and allowed a display fallback after four. Six schedules supported the recorded progress. Two failed the necessary service test even with zero transport time. In ordinary 101 BA the next offer extending 116 came 3.525 ms after the poll serving 117. In late 137 AB the next offer extending 68 came 5.329 ms after the poll serving 69. Keep the existing default. Next compare allowing earlier State triggers separately from postponing display fallback. Require every recorded prefix to remain supported before a live trial.

The [enumeration controls](../worlds/ville-paris/test-tag-action-clock.py) checked all subsequences of eight-candidate fixtures with varying tick order, spacing, service deadlines and caps. An independent pass checked all 128 witness schedules against the raw regional service logs. The full comparison exited 1 with the same five strict failures. Local results are in `bench/out/agent-roadmap/regional-tag-expiry/walk-input-rYkbDB/offer-bounds.json`.

### Walk triggers in receipt order

The same eight traces separate the two changes above. Each rule takes the first eligible trigger without inspecting future packets. We checked every send against the recorded baseline and kept the 40-packet cap and three-tick State spacing.

| State eligibility | Display gap | Supported traces | Early deadlines | Possible deadlines |
| --- | ---: | ---: | ---: | ---: |
| Shared | 3 | 8/8 | 0 | 1 |
| Expanded | 3 | 8/8 | 0 | 1 |
| Shared | 4 | 4/8 | 1 | 2 |
| Expanded | 4 | 6/8 | 7 | 8 |

Deadline counts include only supported traces. The rows have different populations. The one possible baseline deadline reflects timing uncertainty, not a measured recovery. Expanding State eligibility alone changed 26 of 267 trigger selections. Packet counts and final prefixes stayed identical in each visit. Delaying display alone missed three service cutoffs and one terminal prefix. The combined rule missed two service cutoffs. No alternative passed all support checks while improving the deadline count.

Keep the ordinary sender. Next examine the interval from an eligible display to the next advancing State within the same tick. Estimate whether a bounded wait at that slot can improve the prefix without postponing service or moving the next slot. Preserve missing State and timeout cases. The final replay and all witnesses are in `receipt-plans.json` alongside `offer-bounds.json`.

### Waiting inside a walk slot

The [reserved-slot replay](../knowledge/oracles/tag-live-age.md#waiting-inside-a-walk-slot) keeps all 267 slots of the eight timed visits, including the first offer and original spacing. At a display lacking a current acknowledgement it waits for an advancing State from the **same tick**. A newer tick, unchanged acknowledgement, next slot or timeout releases the original batch. The timer wins ties. A successful wait uses the newer acknowledgement plus up to 24 steps. We retained the original start and never waited on a batch already reaching 192.

We scored all 26 stalls first with the previous per-stall transfer bounds and then by shifting each actually observed gateway arrival by its candidate send's wait. The latter preserves the unmatched send and arrival reordering. The lower count requires an arrival before the opening edge for every candidate matching that receipt. The upper count allows one matching candidate by the closing edge. They bound individual opportunities under fixed delays. The final column counts previously executed steps whose first service deadline no longer has a covering arrival, even in the favourable case.

| Wait limit ms | Offers extending farther | Timeouts | Per-stall bounds | Shifted arrivals | Missed service steps |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 0 | 0 | 0–1 | 0 | 0 |
| 1 | 37 | 88 | 1–2 | 1 | 0 |
| 1.5 | 55 | 69 | 3–4 | 3 | 0 |
| 2 | 67 | 57 | 6–7 | 4–6 | 0 |
| 4 | 75 | 47 | 6–7 | 4–6 | 4 |
| 8 | 89 | 32 | 7–8 | 5–7 | 4 |
| 16 | 110 | 11 | 10–11 | 8–10 | 4 |

All 56 replays preserved the terminal prefix and passed the zero-transport service check. The shifted arrival test ruled out the three longest waits. At 2 ms the offered prefix in late 101 AB rose from 180 to 182. No incomplete walk reached 192. Of 127 eligible waits, 67 advanced, 57 expired and one each encountered a newer tick, unchanged acknowledgement or next slot. Independent parsing rechecked 1,869 slot decisions and the service bounds. The comparator exited 1 with the same five strict failures.

A second sensitivity test adds delay only to gateway observations of timed-out sends. For each step take the best covering receipt, using the least favourable matching send for each receipt. The smallest remaining allowance across visits was 1,089 µs at 1 ms, 589 µs at 1.5 ms and 644 µs at 2 ms. The limiting step changes with the wait. In late 101 AB at 2 ms it was step 65.

In three standalone runs on the reader's four-worker Tokio runtime, the measured wakeup delay beyond the requested wait exceeded those respective allowances in 356, 384 and 366 of 384 samples. These measurements had no network traffic. They test timer resolution and scheduling on this host and do not estimate a live failure rate. Keep the existing sender.

Of the 67 advancing States in the 2 ms replay, 47 had finished SDK decoding before the original send began. None of those 47 immediately followed the triggering display in receipt order. Decoding precedes publication to the SDK channel. Next measure the available ordered prefix at send time, including intervening messages and consumer cost, before considering a timer-free alternative.

Local results are in `wait-margin.json` and `timers-p5QuNR/` beside `receipt-plans.json`.

### Published walk messages

Eight new local visits used the same three-tick spacing, held view limit of three and starts at zero or 16 ticks. Seeds 101 and 137 each ran in both gateway orders. With the original sender, six walks on B completed. Control scored 11 of 16 requests and failed all four strict checks (two unexpected rejections and two incomplete scores). Late scored 16 of 16 but both seed 101 walks stopped short. Only late 137 passed in both orders.

Of 269 sends, 162 were eligible display slots and 15 of those had no confirmed unread message. Reading one message never advanced the offer. We replayed two rules. The first reads up to the limit. The second skips the entire scan when the published count exceeds the limit. Both charge elapsed reader time even on unsuccessful scans. Early counts are out of 26 sampled stalls. Uncovered steps lack a receipt that preserves service under every matching send.

| Limit | Skip larger queues | Messages read | Offers advanced | Maximum cost (µs) | Early | Uncovered steps |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 4 | no | 482 | 60 | 6,868 | 5 | 2 |
| 4 | yes | 356 | 59 | 1,332 | 5 | 0 |
| 6 | yes | 417 | 67 | 2,199 | 6 | 0 |
| 8 | yes | 448 | 69 | 5,803 | 6 | 2 |
| 16 | yes | 567 | 77 | 7,921 | 7 | 4 |

At four without the queue check, steps 117 and 118 in late 137 BA depend on which send ending at 122 produced a receipt. At eight even with the check, no match supports steps 95 and 96 in control 137 BA. The four-message check raised the last offer in late 101 BA from 190 to 192 and in AB from 188 to 190. Actual receipt and completion under this rule remain untested.

Independent parsing checked all 4,304 slot decisions across 16 plans and the shifted gateway bounds. The comparator exited 1, retaining six strict failures. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/walk-ready-LVbobX/ready-guard.json`. Try four first in an opt-in paired trial. Six buys one additional early arrival in replay with a higher peak cost. Keep the default sender unchanged.

### Live four-message walk trial

Eight isolated loopback visits held both B starts at offset 16 to exercise the incomplete walks from the preceding trial. Both sides used the same reader and server binaries, a one-second pause, gateway discovery, view lead three, shared three-tick spacing and 40-packet cap. Control ran first for seed 101 and second for 137. Each seed ran both gateway orders.

The opt-in reader takes up to four already published messages in order. It skips larger snapshots and stops at the next slot boundary or a relevant State at or beyond the display tick. Only a same-tick acknowledgement can advance the batch. The reader retains every packet for normal world application in order. Snapshot to send entry includes inspection and batch construction. It excludes later world application, so the earlier offline cost and this interval measure different work.

| Measurement over four visits | Control | Scan |
| --- | ---: | ---: |
| Walk offers | 127 | 125 |
| Reader stall samples | 16 | 14 |
| Regional idle periods | 15 | 15 |
| Regional idle ticks | 62 | 73 |
| Walks completed | 1 | 1 |
| Scored requests out of 16 planned | 10 | 15 |
| Strict passes | 0 | 1 |

The reader scanned 141 messages across 53 slots and advanced 17 offers. Maximum elapsed time was 149 µs. In scan 137 BA the last scan found acknowledgement 168 at offset 118, advancing the offer from 190 to 192. This visit passed. In the six incomplete walks, the actual regional prefix at offset 119 was 158–166. Even instantaneous delivery of that acknowledgement would have left the final 24-step window short. All eight final offers were eventually applied in full.

Independent parsing checked slot spacing, packet counts, gateway receipts and service cutoffs. The comparator exited 1 with seven strict failures. Control 137 AB reached only three requests and control 101 AB missed a score despite completing its walk. Five other visits failed first on incomplete walk input. These few visits give no reliable estimate of a scoring effect. Keep the default sender. Next classify all regional idle ticks by the earliest covering acknowledgement, send, gateway receipt and regional cutoff. Preserve periods missed or split in the reader trace.

Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-four-Y1IzPj/regional.json` with the raw captures and `inputs.sha256`.

### Regional idle ticks

We replayed both eight-visit campaigns from raw captures. After the pause, compare the regional applied prefix at each offset from 41 to 119 with its predecessor. Exclude completed walks. A gap is a consecutive run with no progress. The reader needs both adjacent State samples to see an idle tick.

| Campaign and arm | Regional ticks | Reader ticks | Awaiting acknowledgement | Awaiting send entry | Awaiting gateway receipt |
| --- | ---: | ---: | ---: | ---: | ---: |
| Published messages, start 0 | 45 | 45 | 0 | 2 | 43 |
| Published messages, start 16 | 47 | 46 | 0 | 0 | 47 |
| Live trial, control | 62 | 55 | 0 | 7 | 55 |
| Live trial, scan | 73 | 68 | 1 | 9 | 63 |

The reader missed 13 of 227 ticks across 56 regional gaps. It missed one whole gap and split another. No cutoff straddled a milestone. In 208 ticks a covering batch had entered the SDK before the poll and no covering receipt had reached the gateway by poll close. This interval includes scheduling, transmission and possible loss. The first covering arrival may come from a later send. No tick was attributed to processing after gateway receipt.

The configured one-way delay is 40 ms with 10 ms jitter. At a hypothetical fixed 40 ms, 45 ticks had sufficient time from actual send entry. On 150 more, a sufficient acknowledgement had reached the reader in time but the first covering send entered too late. In the remaining 32, the acknowledgement itself arrived too late. An optimistic server-side reconstruction using the admitted queue tail instead of the applied prefix could move that last boundary on 28 of those ticks. The regional mirror does not expose that hint.

We then optimised one schedule per visit for those 150 ticks with application-time triggers, 24 steps per batch, at least three ticks between sends, at most 40 packets and the same terminal prefix or better. Every opportunity requires arrival strictly before poll opening. Background service uses the actual first poll close for each consumed step. Both schedules start at the original first trigger.

| Trigger eligibility | Background transport | Visits with a schedule | Ticks covered within those visits |
| --- | --- | ---: | ---: |
| Shared | Zero | 16/16 | 123/150 |
| Expanded | Zero | 16/16 | 149/150 |
| Shared | 40 ms | 12/16 | 73/113 |
| Expanded | 40 ms | 13/16 | 129/131 |

Expanded eligibility allows every advancing State inside the walk window. These are offline bounds with fixed feedback. A tick counted here can share a missing step with another tick. Counts do not predict recovered steps. Three expanded schedules could not preserve service at uniform 40 ms. Their visits remain in the evidence. Next locate the binding service cutoffs and compare the offline choices with the first eligible trigger in receipt order. Keep the default sender.

Independent parsing checked all idle ticks and 57 witness schedules against raw inputs, including spacing, service, terminal prefixes and scores. The comparators exited 1 with the same six and seven strict failures. Local reports are `idle-plans.json` in `bench/out/agent-roadmap/regional-tag-expiry/walk-ready-LVbobX/` and `bench/out/agent-roadmap/regional-tag-expiry/live-four-Y1IzPj/`.

### Binding walk cutoffs

For each failed uniform schedule we charged 40 ms to successively longer prefixes of recorded service. Later steps retained their zero-delay checks. A second search measured the greatest constant delay compatible with the complete visit. Both retained the original start, three-tick spacing, terminal prefix and 40-packet cap. All three expanded failures used gateway order AB. Times below are microseconds. The State read and first application columns give time remaining until poll close.

| Visit | Step | Service offset | State read | First application | Maximum uniform delay | Two-tick control at 40 ms |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Published messages, start 0, seed 101 | 103 | 61 | 74,114 | 74,072 | 37,777 | Feasible |
| Published messages, start 16, seed 137 | 75 | 60 | 38,885 | 38,842 | 38,842 | Infeasible |
| Live scan, seed 101 | 69 | 67 | 40,220 | 40,180 | 39,855 | Feasible |

For steps 103 and 69, State offsets 43 and 44 respectively were individually early enough. No three-tick schedule could use them while retaining earlier deadlines and completion. For step 75 even the first sufficient acknowledgement missed the 40 ms budget. Actual covering gateway receipts preceded poll close by 5,070, 5,708 and 3,779 µs in table order. The fixed delay can therefore rule out service that the original transport delivered.

We replayed the first eligible trigger in receipt order with the same three-tick spacing. This includes redundant display sends and uses ordinary application order on scan traces. Each row scores only the visits supported by that receipt rule. The objective always charges 40 ms to the selected idle ticks.

| Triggers | Background delay | Supported visits | Receipt order | Offline optimum on same visits |
| --- | ---: | ---: | ---: | ---: |
| Shared | 0 ms | 15/16 | 0/141 | 114/141 |
| Expanded | 0 ms | 15/16 | 7/141 | 140/141 |
| Shared | 40 ms | 6/16 | 0/49 | 29/49 |
| Expanded | 40 ms | 5/16 | 5/45 | 45/45 |

An independent pass over raw inputs checked all 64 receipt trials, first failing prefixes and maximum delays, including the next microsecond at each limit. Both comparisons exited 1 with the original six and seven strict failures. Local reports are `cutoffs.json` in the same two directories as the [idle plans](#regional-idle-ticks).

Keep the live reader unchanged. Next replay a rule that reserves a display slot for advancing feedback when the display would repeat the previous endpoint. Preserve retransmission opportunities under missing feedback. Compare against the original sends using observed gateway timing and the same service requirements, including visits excluded by the constant-delay model.

### Repeated display offers

We replayed all 521 B slots from the same 16 visits. Only a display repeating the preceding replayed endpoint below 192 can wait. Keep the original slot and its tick. Use the first advancing acknowledgement decoded before expiry and inside the walk window. Retransmit the original batch on timeout or on reaching the next slot, whichever comes first. The compressed variant also ends the wait at 33,333 µs after the preceding replayed send began, one nominal Paris tick. An older retry goes immediately.

The [matching check](../knowledge/algorithms/distinct-receipts.md) considers distinct original sends for every observed gateway receipt and preserves losses. Shift each arrival by the corresponding wait. Require every recorded service deadline to retain coverage, preserve terminal reach and reject overlapping send intervals. Count an idle tick only when all compatible assignments cover its first missing step before poll opening. The table counts early ticks on supported visits only.

| Maximum wait | Unrestricted visits supported | Early ticks | Compressed visits supported | Early ticks |
| --- | ---: | ---: | ---: | ---: |
| 0 | 16 | 0 | 16 | 0 |
| 0.5 ms | 15 | 4 | 16 | 3 |
| 1 ms | 15 | 5 | 16 | 4 |
| 2 ms | 15 | 8 | 16 | 7 |
| 4 ms | 15 | 8 | 16 | 7 |
| 8 ms | 15 | 11 | 16 | 10 |
| 16 ms | 15 | 11 | 16 | 10 |
| 32 ms | 13 | 11 | 16 | 10 |

Every unrestricted nonzero wait left steps 117 and 118 unproven in published-message late 137 BA. The previous offer had started 63,655 µs before this retry. At 32 ms two more visits lost service support. No replay had overlapping send intervals.

At 8 ms with the one-tick limit, 23 slots waited. Twelve advanced, four timed out and seven released at the next slot. The 10 early ticks occurred in four visits. In the live scan campaign these were control 137 AB at offsets 68–70, scan 101 BA at 78–80 and scan 137 AB at 75–77. In the published-message campaign late 101 BA gained offset 67. These ticks can share a missing step. The replay holds later observations fixed and does not establish a completion gain. The shortest margin between a deferred send returning and the next send starting was 104 µs in scan 101 BA.

Independent enumeration by original endpoint checked every compatible receipt assignment within each group, all 7,815 slot decisions and the service and idle deadlines. The comparators exited 1 with the original six and seven strict failures. Local reports are `repeat.json` in the two [regional idle](#regional-idle-ticks) capture directories. Test the compressed 8 ms variant in a paired opt-in trial. Record actual wakeup and next-slot release timing and keep the default reader unchanged.

### Live repeated display offers

Sixteen isolated WebTransport visits compared the original reader with the opt-in compressed repeat wait. Both used the same binaries and manifest, offset 16 start, three-tick spacing, held view limit three, gateway discovery and one-second B pause. Seeds 101 and 137 ran in both gateway orders. Those visits exercised only acknowledgement releases, so we added seeds 42 and 73 in both orders to exercise expiry and next-slot release. The repeat arm ran second on seeds 101 and 42 and first on 137 and 73.

| Measurement | Control | Compressed repeat |
| --- | ---: | ---: |
| Visits | 8 | 8 |
| B offers | 248 | 251 |
| Regional idle ticks | 144 | 132 |
| Idle ticks in the first interruption | 48 | 51 |
| Completed B walks | 2 | 3 |
| Scored requests | 29/32 | 29/32 |
| Strict passes | 2 | 1 |

All 11 waits occurred in AB order. Seven received an advancing acknowledgement, two expired and two released the original batch on the next slot. Both expiries occurred in seed 42 AB. The release decisions exceeded their deadlines by 775 and 787 µs. The longest hold was 8,787 µs. SDK entry followed the release decision by 24–181 µs. The shortest interval from SDK return to the next send was 954 µs. Every walk eventually applied its final offered prefix.

Holding gateway timestamps fixed and removing the additional steps from advancing retries left six steps without timely coverage even under optimistic matching. These were steps 75, 76, 85 and 86 on 101 AB and 109 and 110 on 73 AB. Actual transport and later feedback could change under different sends. Four repeat visits never exercised the rule. The observed completion difference does not establish a benefit.

None of the 11 waits began before the first idle poll. Across all visits the first interruption accounted for 99 of 276 idle ticks. In 14 visits the reader had received an acknowledgement sufficient to extend that prefix more than a second before poll close. Yet the first covering SDK call in every visit began less than 28 ms before poll close or later. Each schedule's last trigger with offset below 40 was at 37. Next test how much changing the early spacing alone could cover with a fixed start, retaining the packet cap and all service cutoffs. Keep the default reader unchanged.

Independent parsing checked all 499 sends, release decisions and observed service against gateway arrivals. The paired comparator exited 1, retaining 11 incomplete walks and two complete walks with missing scores. Local results are in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/comparison.json`. See [the repeat oracle](../knowledge/oracles/tag-live-age.md#live-repeated-display-offers).

### First interval and recovery

The 16 live retry traces each start at offset 16. We changed the minimum gap before the second offer to four or five ticks, then resumed three-tick spacing. Replaying a three-tick first gap reproduced all 499 recorded trigger positions, kinds and application times. These schedules use ordinary application order with no deferred send, including on the retry arm. The recorded acknowledgement stream stays fixed. All 48 schedules respected the 40-packet cap and offered enough steps to explain the observed acknowledgements. On control 73 BA the five-tick gap ended at 188 instead of 192.

We first reconstructed the recorded regional queue from actual inputs, checking both endpoints of the possible initial sequence range for truncated batches. For each hypothetical schedule, deliver every offer at application plus a fixed delay, using the first poll that closes at or after delivery. Enforce contiguous admission, the 48-step limit and two substeps per tick. A schedule passes only if every recorded service prefix is available by the original tick and the terminal offer is preserved. These idealised runs omit transport loss, sender overhead and feedback changes.

| Transfer | Three ticks pass | Four ticks pass | Five ticks pass | Common visits | Moving ticks on common visits, 3 / 4 / 5 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0 ms | 15 | 12 | 13 | 11 | 56 / 52 / 53 |
| 30 ms | 14 | 5 | 7 | 5 | 13 / 14 / 18 |
| 40 ms | 8 | 3 | 4 | 3 | 6 / 8 / 11 |
| 50 ms | 1 | 1 | 1 | 1 | 6 / 6 / 6 |

The last column counts ticks with actual simulated movement inside each visit's first recorded interruption. At 40 ms an offer covering the first missing step preceded poll opening in zero, 11 and 14 visits respectively, before checking later service. One visit in each group was already behind before the interruption. The three common visits had 27 idle ticks in their first interruptions. With no transfer delay the ordinary three-tick rule missed step 110 on retry 73 AB, where the live reader had advanced a repeat.

For each failure we froze all selected triggers below offset 40 and searched for a different advancing continuation. Each candidate retained the spacing, packet limit and terminal target and passed the queue replay before it counted. At 40 ms the shared trigger set recovered one, one and three additional visits respectively. Allowing every advancing State from offset 40 recovered two, two and four additional visits, including the shared successes. Even this offline choice leaves fewer supported visits with either longer first gap than with three ticks.

Keep the original schedule. Next replace recorded acknowledgements with the simulated applied prefix at each received State tick, retaining the observed receipt order. Check that the fixed-feedback result is reproducible and that simulated feedback cannot precede service before considering another live trial.

The [comparison](../knowledge/oracles/tag-live-age.md#first-interval-and-recovery) exited 1 with the same 13 strict failures. An independent step queue checked all 192 schedule and delay combinations. An independent search checked the shortest continuation lengths and infeasibility results. The local report is `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/gap-recovery.json`.

### Simulated acknowledgement feedback

We reran all 192 first-interval scenarios from the 16 live retry visits. Each scenario now also feeds simulated service back into the reader. Across the visits, 1,898 State receipts carried the walker. Each reads the applied prefix at its own tick after the regional poll closes. The reader keeps the greatest acknowledgement seen so far and reconsiders State eligibility. An absent message or absent actor contributes no acknowledgement.

The table reports visits out of 16 for initial gaps of three, four and five ticks in that order. Support requires every recorded service deadline, the terminal offer and the packet cap. Completion requires an acknowledgement of 192. The final column removes spacing and packet limits and sends each advancing endpoint. It measures the number of visits reaching step 192 at the region.

| Transfer | Fixed support | Simulated support | Completed | Supported and completed | Unrestricted |
| --- | --- | --- | --- | --- | ---: |
| 0 ms | 15 / 12 / 13 | 16 / 14 / 16 | 15 / 15 / 15 | 15 / 13 / 15 | 16 |
| 30 ms | 14 / 5 / 7 | 15 / 5 / 8 | 8 / 9 / 12 | 8 / 3 / 6 | 16 |
| 40 ms | 8 / 3 / 4 | 7 / 3 / 4 | 5 / 6 / 7 | 2 / 2 / 3 | 16 |
| 50 ms | 1 / 1 / 1 | 1 / 1 / 1 | 3 / 4 / 5 | 0 / 1 / 1 | 13 |

With a three-tick start and 40 ms transfer, 603 of 1,898 acknowledgement values changed. In retry 42 BA the first difference was at offset 55, where the simulated prefix was 62 instead of 60. The final offer fell from 190 to 188 and service fell behind at offset 131. Faster progress at one tick can shift subsequent triggers.

At zero transfer, control 42 AB stopped at 184 under all three schedules. With a three-tick start, service stayed at 72 over offsets 54–63 and at 76 over offsets 66–76. Sending every extension reached 192. At 40 ms that unrestricted rule required 76–84 offers per visit, exceeding the cap of 40 in every case. The next comparison should isolate packet count from tick spacing and retain retransmission checks. Keep the live sender unchanged.

The [feedback oracle](../knowledge/oracles/tag-live-age.md#simulated-acknowledgement-feedback) retains the original timing, receipt order, missing messages and no-loss transfer model. Actual network feedback can change all of them. A separate chronological merge of reader events and regional poll closes checked all 192 schedules and the unrestricted controls with an explicit queue of step numbers. Removing the feedback reports reproduced every previous first-gap entry exactly. The paired comparator exited 1 with the same 13 strict failures. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/feedback.json`.

### Packet budget and retries

Using the same 16 visits, we crossed three-tick spacing and a 40-packet cap for a rule that sends each endpoint extension. We also expanded State eligibility and tested waiting for six new steps with a display retry after six ticks. The [packet oracle](../knowledge/oracles/tag-live-age.md#packet-budget-and-retries) describes the checks. The table uses 40 ms transfer. Service, completion and their intersection count visits without loss. Retry columns count single losses followed by another offer covering the missing endpoint, among advancing packets only.

| Rule | Packets per visit | Service | Reader at 192 | Both | First retry | Retry at 192 |
| --- | --- | --- | --- | --- | --- | --- |
| Shared | 29–35 | 7 | 5 | 2 | 16/16 | 1/5 |
| Expanded | 29–35 | 6 | 5 | 1 | 16/16 | 1/5 |
| Every extension | 76–84 | 15 | 16 | 15 | 0/16 | 0/16 |
| Cap only | 40 | 0 | 0 | 0 | 0/16 | — |
| Spacing only | 29–33 | 7 | 7 | 3 | 0/16 | 0/7 |
| Both limits | 29–33 | 7 | 7 | 3 | 0/16 | 0/7 |
| Paced | 28–32 | 10 | 15 | 9 | 16/16 | 1/15 |
| Paced with spacing | 26–31 | 7 | 12 | 5 | 16/16 | 1/12 |

The cap alone exhausted the budget before completion at every tested delay. With three-tick spacing the cap never bound on these visits. Losing the first packet stopped all strict extension rules because there was no progress to trigger another send. The paced rule recovered the first endpoint every time. Its joint successes were 15, 11, 9 and 2 at 0, 30, 40 and 50 ms respectively. Removing spacing departs from the current sender contract.

At 40 ms no visit under any rule preserved service and completed under every individual loss. The first loss alone can miss an early deadline. For paced sends 14 of 15 unretried advancing endpoints were 192. Next measure the remaining send opportunities after first offering 192 and test reserving a final repeat within the window and budget. Track early service misses separately from eventual recovery. Keep the live sender unchanged.

A chronological merge of raw poll and receipt events with a step queue independently checked 512 nominal schedules and 4,878 single losses. The earlier first-gap reports matched exactly. The paired comparator exited 1, retaining 11 incomplete walks and two incomplete scoring runs. These are fixed-clock simulations on the original receipts. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/packet-budget.json`.

### Reserved terminal repeat

The [terminal audit](../knowledge/oracles/tag-live-age.md#reserved-terminal-repeat) reserves two of 40 packets for the first offer of step 192 and one repeat. The reader sends the repeat at the next eligible receipt, stopping at offset 119. With spacing enabled it waits for a gap of at least three ticks. The table covers the 16 recorded visits with 40 ms transfer. Each row drops the first offer of 192 on every visit that reached it. Service includes earlier deadlines, so a walk ending short can still match a short recording.

| Rule | Reached 192 before loss | Further trigger | Gap of at least three | Retried | Reader recovered | Service | Both |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Paced | 15 | 12 | 7 | 1 | 1 | 5 | 1 |
| Reserved | 15 | 12 | 7 | 12 | 12 | 9 | 8 |
| Paced with spacing | 12 | 10 | 4 | 1 | 1 | 3 | 1 |
| Reserved with spacing | 12 | 10 | 4 | 4 | 4 | 4 | 3 |

Without spacing the next trigger arrived 668–44,779 µs later. The other three visits first offered 192 at offset 119 and had no further candidate. All six deadline failures under reserved terminal loss began at offsets 50–63, before the dropped packet. Under spacing, six of the ten remaining windows had no candidate far enough from the original send. Neither reservation changed nominal completion or service at any of the four delays. At 40 ms the reserved rules used 28–33 and 26–31 packets respectively.

Only one visit per reserved rule completed under every single loss. For the unspaced rule the 15 nominal completions contributed 454 single drops. Of the 37 incomplete outcomes, three lost the terminal extension, 14 lost the first packet and 20 lost a packet at offsets 36–63. All 34 nonterminal losses received later coverage of their endpoint. A later repeat alone cannot restore the lost time. Next test an early first repeat and additional coverage around the pause separately, retaining the terminal repeat. Measure the first missed deadline and eventual completion for each drop. Keep the live reader unchanged while spacing and single-loss recovery remain unresolved.

An independent chronological queue replay checked 640 nominal schedules and 5,822 individual drops, including candidate counts before trigger filtering. Removing the new window fields reproduced every previous packet-budget case. The paired comparator exited 1 with the original 11 incomplete walks and two incomplete scoring runs. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/terminal-repeat.json`.

### First retry and pause coverage

We crossed a repeat at the next display while the initial offer remains unacknowledged with extra coverage at offsets 36–63. In that interval the reader accepts four new steps or a display after three ticks. Both changes retain the two terminal slots. The [loss audit](../knowledge/oracles/tag-live-age.md#first-retry-and-pause-coverage) distinguishes nominal completion, recovery after dropping packet zero, completion after every individual drop and deadline support. The table counts visits out of 16 at 40 ms. The last column counts incomplete outcomes among individual drops on nominally complete walks only.

| Rule | Packets | Nominal completion | Nominal service | Nominal both | First loss completion | Always complete | Incomplete after drop |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Reserved | 28–33 | 15 | 10 | 9 | 1 | 1 | 37/454 |
| Early | 29–34 | 15 | 10 | 9 | 15 | 7 | 23/469 |
| Pause | 31–40 | 16 | 10 | 10 | 2 | 2 | 26/579 |
| Combined | 32–40 | 16 | 10 | 10 | 16 | 9 | 13/594 |
| Reserved with spacing | 26–31 | 12 | 7 | 5 | 1 | 1 | 41/350 |
| Early with spacing | 27–31 | 11 | 8 | 6 | 4 | 2 | 32/328 |
| Pause with spacing | 28–32 | 10 | 5 | 2 | 1 | 1 | 47/299 |
| Combined with spacing | 28–33 | 8 | 6 | 1 | 2 | 1 | 35/242 |

On all 16 recordings a second display at offset 16 followed the first send by 227–2,041 µs. After losing packet zero, this display allowed 3,367–25,250 µs of slack before first service including the 40 ms transfer. Waiting three ticks made the first possible retry 14,440–200,801 µs late. The two closely spaced sends may share a transport loss. The simulation drops only one offer and keeps receipt clocks fixed.

No visit under these rules met both requirements after every drop. The unspaced combined rule missed nominal deadlines on six visits, first at offsets 55–66. It completed 200 of 211 pause drops and met both requirements on 114. Of all 13 incomplete outcomes, 11 lost a packet during the pause interval, one at offset 70 and one at 119. Nine incomplete outcomes still supported the recorded service. The pause interval was selected from failures on this same sample.

Control 73 BA illustrates a reservation failure. Dropping the combined send at offset 43 left packet 38 offering through step 166 at offset 104. Even full service could then acknowledge only 166, below the 168 needed to offer 192. A diagnostic allowing packet 39 through 172 at offset 107 reached 192 with packet 40 at offset 117. The first deadline miss remained at offset 61. Test reserving a repeat only when the current prefix can reach the terminal endpoint. Compare that change with saving a packet earlier, and check correlated losses of nearby sends before a live trial.

An independent chronological queue replay verified 1,024 nominal schedules and 8,927 single drops. The previous ten rules reproduced their earlier results exactly. The paired comparator exited 1 with 11 incomplete walks and two incomplete scoring runs from the original visits. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/early-pause.json`.

### Reachability and grouped losses

Two [reservation variants](../knowledge/algorithms/walk-offer-replay.md#reachability-and-grouped-losses) recovered control 73 BA after losing the send at offset 43. One allowed packet 39 to cross step 168 when packet 38 fell short. The other waited for a larger extension once after first covering step 120. Both reached 192 with packet 40, preserving the earlier service miss at offset 61. At 40 ms all three unspaced rules completed 16 nominal walks and supported 10. The reachable rule kept all nominal packet counts and the saving rule used nine fewer sends in total.

Each column of failures counts incomplete walks after starting one interruption at each nominal packet in turn on all 16 visits. Durations use application time, including the selected packet and excluding the right endpoint. The last column counts visits that completed without loss and after every individual drop.

| Rule | Starts per duration | Single loss | 1 ms | 5 ms | 20 ms | Always complete under single loss |
| --- | --- | --- | --- | --- | --- | --- |
| Combined | 594 | 13 | 44 | 73 | 85 | 9 |
| Reachable | 594 | 12 | 43 | 72 | 82 | 10 |
| Save | 585 | 12 | 44 | 74 | 89 | 10 |
| Combined with spacing | 484 | 273 | 275 | 283 | 289 | 1 |
| Reachable with spacing | 484 | 273 | 275 | 283 | 289 | 1 |
| Save with spacing | 470 | 269 | 270 | 278 | 283 | 1 |

The spaced variants completed only eight nominal walks each. Three ticks between triggers can still put two sends within one millisecond when the reader drains a backlog. At 5 ms the reachable rule without spacing lost multiple packets on 140 of 594 starts, supported 327 and both supported and completed 305. Only one visit completed for every 5 ms start. The corresponding 20 ms count was zero.

Starting at the first packet, 1 ms removed both initial sends on 15 visits and 5 ms did so on all 16. The unspaced reachable rule completed just two walks at each duration. At 5 ms no visit supported the recorded service after this initial loss. Losing the first terminal extension for 5 ms still allowed 12 completions.

For each first loss, subtract 40 ms from the first poll close with nonzero recorded service. At 1, 5 and 20 ms respectively, 16, 15 and 3 traces left time to send after the interruption by this deadline. Only 8, 6 and 1 had a display in that interval. Next compare a delayed display retry with a timer using the same fixed delay across visits, including reader stalls and packets already acknowledged. These are synthetic loss intervals on recorded application clocks. No live sender change follows from this sample.

The [grouped loss audit](../knowledge/oracles/tag-live-age.md#reachability-and-grouped-losses) retained the earlier 16 rules. An independent chronological queue replay verified 1,280 nominal runs, 11,060 single losses and 9,633 interval starts including 1,466 with multiple losses. The paired comparator exited 1 with the same 11 incomplete walks and two incomplete scoring runs. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/burst-reserve.json`.

### Timing the first retry

Replace the initial repeat of the unspaced reachable rule with either the next display after a minimum wait or one timer. Keep the 40-packet budget and 40 ms transfer. The [first retry audit](../knowledge/oracles/tag-live-age.md#timing-the-first-retry) starts every interruption at packet zero. Each cell gives completed walks and walks meeting both completion and recorded service out of 16. Single drops matched the 1 ms column. Without loss every setting completed all 16 walks and supported 10.

| Wait and trigger | 1 ms interruption | 5 ms interruption | 20 ms interruption |
| --- | --- | --- | --- |
| 1 ms display | 15 / 5 | 12 / 2 | 9 / 0 |
| 1 ms timer | 16 / 10 | 2 / 0 | 2 / 0 |
| 5 ms display | 14 / 4 | 14 / 4 | 10 / 1 |
| 5 ms timer | 16 / 10 | 16 / 10 | 2 / 0 |
| 5 ms timer, 2 ms late | 16 / 9 | 16 / 9 | 2 / 0 |
| 5 ms timer, 10 ms late | 15 / 6 | 15 / 6 | 2 / 0 |
| 20 ms display | 12 / 1 | 12 / 1 | 12 / 1 |
| 20 ms timer | 14 / 3 | 14 / 3 | 14 / 3 |

The loss interval excludes its right endpoint. A timer at exactly 5 ms therefore survives a 5 ms interruption and fails to separate the two sends for any longer interruption until other delays intervene. For waits through 20 ms every nominal trace still needed the initial repeat by the zero-acknowledgement rule. At 100 ms, three nominal timers were suppressed by acknowledgement or intervening progress. With a 10 ms extra delay nine were suppressed. Losing the first packet left every 100 ms timer active and only six walks completed.

Only one simulated wake was pushed back by a measured busy interval, by 9 µs at the 1 ms setting. These traces cannot establish actual timer dispatch under load. Next measure 5 and 20 ms wake delays on the reader runtime, then compare one 5 ms retry with a second cancellable retry at 20 ms. Count the extra packet against the reachable reservation, retain the first missed deadline and test loss starts beyond packet zero.

An independent chronological merge of wake, receipt and poll events verified all 1,280 first-retry cases and the per-arm totals were recomputed from individual runs. The earlier regional progress reports matched exactly after removing these trials. The paired comparison exited 1 with the same 11 incomplete walks and two incomplete scoring runs. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/start-retry.json`.

### Paired start timers

The reader’s `--start-timers` probe slept to absolute deadlines 5 and 20 ms from the same origin for 128 rounds on the four-worker runtime. No sessions were opened. Median elapsed times were 6.275 and 21.481 ms after rounding up to microseconds. The corresponding 95th percentiles were 6.448 and 21.768 ms. One-minute load averages before and after the probe were 7.80 and 7.66. These are isolated wakes under local load. The [paired timer audit](../knowledge/oracles/tag-live-age.md#paired-start-timers) uses the two marginal percentiles as fixed timings and cancels outstanding repeats on progress.

At 40 ms transfer both schedules completed all 16 nominal walks and supported 10. The table uses median wakes. Each nominal packet starts one loss interval per column. Counts give incomplete outcomes. The last column instead counts visits reaching 192 for every individual drop and the nominal walk.

| Timers | Packets | Starts | Single drop | 1 ms | 5 ms | 20 ms | Always complete under single loss |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 5 ms | 32–40 | 594 | 12 | 29 | 58 | 82 | 10 |
| 5 and 20 ms | 33–40 | 608 | 13 | 30 | 59 | 71 | 9 |

Starting a 20 ms interruption on packet zero, the second wake raised completion from 2 to 14 visits. Only two met the recorded service with median wakes, and one with 95th percentile wakes. Across all 20 ms starts, one timer met both goals on 292 of 594 starts and two met both on 297 of 608. The 95th percentile profile reduced the latter count to 296. For 5 ms initial loss both schedules completed all walks and met service on nine. The extra packet consumed a slot on every nominal trace, with five visits reaching 40 packets instead of two.

On control 73 BA, the second timer displaced the extension to 174 at offset 106. Dropping the offer through 168 at offset 103 then stopped progress at 162 and missed the deadline at 116. The reservation rule had treated an offered prefix of 168 as sufficient. It could not tell that packet 38 was lost. Test a fallback for packet 39 based on acknowledgement progress and remaining time. Track whether this sacrifices the terminal repeat on successful deliveries. Keep the live sender unchanged.

A chronological queue replay verified 64 nominal schedules, 2,404 individual losses and 7,212 interruption starts, including 1,404 multiple losses. Earlier packet schedules were unchanged. The paired comparison exited 1 with the original 11 incomplete walks and two incomplete scoring runs. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/` under `dual-pinned.json`, `dual-pinned-load` and `dual-retry.json`. The probe was compiled with the archived reader’s Cargo dependency artifacts.

### Recovering packet 38

Control 73 BA first offered through 168 in packet 38 at offset 103 under two start timers. Packet 37 had reached 162. With packet 38 lost, the first distinguishing State at offset 113 still acknowledged 162. With delivery it acknowledged 164. The last application time allowing a 40 ms transfer before service at offset 116 fell 14,453 µs after that State. The next display missed this limit by 63 µs.

The [packet 39 audit](../knowledge/oracles/tag-live-age.md#recovering-packet-38) compares three triggers. Early used packet 39 at offset 106 even with successful delivery. Losing the sole terminal packet then left the walk at 172 and missed offset 121. Late waited until offset 114 after loss, completed the walk and missed offset 116. The stall trigger took the nonadvancing State at 113, offered through 186 and finished with packet 40 at 118. It preserved every recorded service deadline on this visit.

The table covers both timers at median wake times. Each rule completed 16 nominal walks and supported 10. The count of visits completing under all single drops includes nominal completion. The last column requires completion and service together after an interruption starting at each nominal send.

| Trigger | Nominal terminal repeats | Single drops completing with service | Visits completing under all single drops | 20 ms starts completing with service |
| --- | --- | --- | --- | --- |
| Original | 15 | 357/608 | 9 | 297/608 |
| Early | 14 | 357/608 | 9 | 302/608 |
| Late | 15 | 357/608 | 10 | 301/608 |
| Stall | 15 | 358/608 | 10 | 298/608 |

The stall trigger preserved the nominal send sequence on every visit for both timer counts and both percentiles. With one timer it changed no completion or service outcome. With two timers only the loss starting at packet 38 of control 73 BA changed these outcomes, for the single drop and each of the three interval widths. At the 95th percentile, 297 of 608 starts met both goals at 20 ms with the stall trigger. Late had more joint successes at 20 ms, while stall preserved the deadline on the target loss. This sample provides one recovery example. Validate the selector against the Rust reader offline before testing a live schedule.

A separate chronological replay checked 192 nominal schedules, 7,212 single drops and 21,636 interval starts across the three variants. The paired comparisons exited 1, retaining the original 11 incomplete walks and two incomplete scoring runs. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/packet39.json` and `packet39-stall.json`.

### Offline Rust selector

The [reader selector](../knowledge/modules/walk-selector.md) now constructs walk batches offline using the actual Rust batch constructor. The comparator supplies logged receipt rows, poll close times, the actor and window, measured wake offsets, loss positions and durations. Rust rebuilds service and acknowledgement progress independently. It receives no simulated prefix or expected offer from Python. The original trace identifies the first send and which States contained the walker.

The [selector check](../knowledge/oracles/tag-live-age.md#offline-rust-selector) matched all 19,360 cases on 16 visits. Each visit ran the median and 95th percentile wake profiles with one and two timers, both with and without stall recovery. This covers 128 nominal cases, 4,808 individual drops and 14,424 interval starts. Rust and Python agreed on every field checked across 724,412 offers, 2,296,992 actor samples and 2,772,104 regional ticks. There were 16,592 cases with a terminal repeat and eight sends triggered by a stalled State. All eight were the same control 73 BA loss at the two percentiles and four loss widths.

Removing the selector counters reproduced all earlier progress reports and budget totals. The comparison exited 1 with the original 11 incomplete walks and two incomplete scoring visits. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/selector-check.json`. The reader executable `selector-checked` was built with rustc against the local Cargo artifacts of the archived reference reader.

These checks establish equivalence under recorded clocks and simulated service. The next step is an opt-in B reader adapter that consumes actual observations, cancels pending wakes on acknowledgement and records every dispatch. Keep ordinary cadence as the default. Validate the adapter on a deterministic clock before measuring the effects of scheduling, congestion and altered State delivery.

### Live B selector

The [opt-in adapter](../knowledge/oracles/tag-live-age.md#live-b-selector) preserves the pending SDK read across timer wakes. The deterministic check covered 9,680 schedules with stall recovery among the 19,360 offline comparisons. The adapter matched all 362,214 offer events, including eight stall sends. The archived comparison retained the 11 incomplete walks and two incomplete scoring visits.

A local WebTransport trial ran control, two timers and one timer in that order with seed 101, both player orders, a 1000 ms B pause, view lead 3 and walk delay 16. Python and JavaScript checked dispatches against the captured feedback. All six walks reached acknowledgement 192 without stream fallback or stall sends.

| Schedule | BA packets | AB packets | BA idle ticks | AB idle ticks | Repeated steps across both orders |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ordinary | 34 | 35 | 4 | 7 | 1218 |
| 5 ms | 35 | 37 | 1 | 4 | 1344 |
| 5 and 20 ms | 37 | 38 | 3 | 9 | 1414 |

Both comparisons exited 1. Control BA received only three replies. Control AB and two-timer AB failed to score all four requests. Both one-timer visits and two-timer BA reported an unexpected rejection. Rejections included expired and unavailable view ticks. One timer reduced idle ticks in both orders at a cost of additional packets. One seed and a fixed run order cannot establish a reliable benefit. Ordinary cadence remains the default.

Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-repeat-Vwc6BM/adapter-check.json` and `bench/out/agent-roadmap/regional-tag-expiry/live-selector-Iih1if/{single,dual}.json`.

### Rotated live selector trial

The [paired comparison](../knowledge/oracles/tag-live-age.md#paired-live-selector-results) reused the six seed 101 visits and added 18 visits with identical server, reader and manifest hashes. Each schedule ran both gateway orders. Seed 137 ran two timers, one timer, then control. Seed 42 ran one timer, control, then two timers. Seed 73 repeated the order of seed 101. This rotates the three schedules but leaves the first order represented twice. Host load also varied across runs.

Each arm had eight walks and 32 potential score requests. All 24 walkers confirmed step 192 without stream fallback. The table counts a request that never triggered separately from either rejection reason.

| B schedule | Packets | Repeated steps | Idle ticks | Scored | Expired | Unavailable | Missing | Strict passes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary | 271 | 4730 | 50 | 19 | 7 | 5 | 1 | 1 |
| One timer | 284 | 5274 | 45 | 20 | 5 | 4 | 3 | 1 |
| Two timers | 303 | 5732 | 25 | 17 | 5 | 5 | 5 | 1 |

One timer reduced idle ticks in five matched visits, two timers in seven. The latter halved total idle ticks at the cost of 32 more packets and 1,002 more repeated steps. No trial used a stall dispatch. The sole strict passes were control 137 BA, one timer 42 BA and two timers 137 BA. Ordinary cadence stays the default. These trials changed the selection rule as well as the wake count relative to control.

Every expired request arrived at the gateway after the last history poll. Fifteen were first attempts at offset 14. The other two were the third and fourth requests on different visits. All 14 unavailable views were second attempts at offset 36. They reached the gateway before the history deadline but failed presence at offset 40 or 41 during B's pause. The offline pre-pause search found no pair leaving room for two further eligible views in five visits. In 16 of the remaining 19 visits, offsets 14 and 36 maximized the smaller timing margin.

Three visits failed sustained recovery. One timer 73 AB and two timers 42 BA each triggered two requests. Two timers 73 AB triggered only one, which expired. In this last visit the journal recorded only the requesting player. All three A readers lost the mirror of B by the final marker. SDK replay confirmed the absent actor and the initial zero scores separately. The diagnostic retains all three failures and counts missing slots independently of rejections.

Both comparisons exited 1 with strict failures retained. Replaying the same eight controls produced identical records. Independent reader log checks matched all 858 packet dispatches and all 87 replies. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-selector-Iih1if/{paired-single.json,paired-dual.json,order.log,inputs.sha256}`.

### Timing the first two requests

The [path audit](../knowledge/oracles/tag-live-age.md#timing-the-first-two-requests) replayed the same 24 visits. The 24 first requests selected offset 14. The 23 second requests selected offset 36. For each request, bound enqueue between gateway receipt and the earlier of gateway send completion and regional receipt. Use the earlier of the final history poll and the last poll before suspension at offset 40.

| Stage | First median µs | First p95 µs | Second median µs | Second p95 µs |
| --- | ---: | ---: | ---: | ---: |
| View capture to SDK receipt | 44047 | 95702 | 53786 | 129054 |
| Reader wait during the forced hold | 98578 | 132547 | 0 | 0 |
| Remaining reader wait | 2087 | 8074 | 1 | 3 |
| Read to application | 11 | 23 | 8 | 39 |
| Application to send entry | 124 | 1134 | 84 | 257 |
| SDK send | 94 | 150 | 86 | 336 |
| SDK return to gateway receipt | 41384 | 51989 | 40785 | 49968 |
| Gateway to regional receipt | 18025 | 35021 | 26784 | 79245 |
| Regional receipt to lookup | 7517 | 21746 | 7061 | 10548 |

All 15 first expiries missed the last history poll by at least 49 µs. All 14 second rejections reached the gateway before history expiry but missed the last pre-pause poll by at least 81 µs. Their decisions landed at offsets 40 or 41. Nine requests scored in each slot. No enqueue interval overlapped its cutoff. Among the 23 visits with both requests, eight missed both deadlines, six missed only the first and six missed only the second. Reducing the forced hold alone cannot account for the second misses.

Replay each legal pair with that visit's observed application-to-enqueue costs in request order. Keep the three-tick State lead limit and require two later eligible views. Four visits had no such pair and one lacked a second measured cost. Sixteen visits had negative upper margins for every pair. Only the three strict passes had positive lower margins, with 3723 µs for control 137 BA, 692 µs for one timer 42 BA and 9730 µs for two timers 137 BA. The best lower margin came from offsets 14 and 36 in 18 of 19 priced visits. Moving to 15 and 37 in one timer 73 BA still left a deficit of at least 12220 µs. This is a fixed-cost replay and cannot predict presence on another run.

Independent checks matched all 47 paths to the reader and regional timestamps. Each stage sum matched capture to lookup. Removing the added diagnostics reproduced every previous visit and total. Both comparisons exited 1 with the original strict failures. Evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-selector-Iih1if/{cutoff-single.json,cutoff-dual.json}`.

### Replay without the reader hold

The [SDK order replay](../knowledge/oracles/tag-live-age.md#replay-without-the-reader-hold) validated the held inputs of the 24 rotated visits, then applied the recorded messages in original SDK order to a fresh World. TypeScript rebuilt complete views and State lead. Python selected up to four slots at lead three, with the original 22-tick spacing. Rust independently selected the same ticks and receipt timestamps from temporary reordered captures using the live predicate.

All 24 first views moved from offset 14 to 12. All 23 second views moved from offset 36 to 34. For each chosen display the projection added its measured processing duration to SDK receipt, then reused the measured application-to-enqueue interval for that request. The earlier of history expiry and the last pre-pause poll determined the deadline.

| Request | Before cutoff with hold | Projected before cutoff | Projected after cutoff | Missing |
| --- | ---: | ---: | ---: | ---: |
| First | 9 | 24 | 0 | 0 |
| Second | 9 | 20 | 3 | 1 |

The smallest projected positive lower margin was 360 µs for request one and 10895 µs for request two. The number of selected views remained unchanged in every visit. Nineteen visits selected four views, two selected three, two selected two and one selected just one. Eighteen visits combined four views with two projected timely enqueues. This result fixes the original delivery timeline and cannot establish successful scoring or recovery in a new run.

All previous totals and visit records matched after removing the new projections. Both comparisons exited 1 with the original strict failures. Evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-selector-Iih1if/{sdk-order-single.json,sdk-order-dual.json}`.

### Live held and direct readers

A fresh local WebTransport comparison ran ordinary B cadence at delay 16, one second of B suspension, lead three and both gateway orders. A's reader applied messages directly or used the controlled stream hold. The held reader ran first for seeds 101 and 42, second for 137 and 73. Both sides shared server, reader and manifest hashes. No production default changed.

| A reader | Walks completed | Walk packets | Idle ticks | Scores | Rejected | Missing | Strict passes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Held | 5/8 | 259 | 112 | 25/32 | 6 | 1 | 1/8 |
| Direct | 7/8 | 266 | 95 | 31/32 | 1 | 0 | 6/8 |

The [projection](../knowledge/oracles/tag-live-age.md#replay-without-the-reader-hold) from each new held visit selected the same first two offsets as its direct counterpart, 12 and 34. All 16 direct requests in those slots reached the cutoff with at least 40781 µs to spare and scored. The projection had one late second request on 73 BA. For the third and fourth requests only two offsets matched per slot. One fourth request was present only in the direct trial. The actual recovery timeline changed across runs. Keep the forced delay as a separate stress test.

Both remaining direct failures were in BA order. On seed 42 the fourth request selected offset 107. SDK write completion preceded the final poll by 143517–143519 µs. The server read followed that completion by 257599 µs and the gateway missed the poll by 114165–114167 µs. This interval includes transport and scheduling. The pause audit accepted the expiry but the strict comparator rejected the visit. The launcher now prints the actual score count after a completed pause audit. On seed 73 all four requests scored but B's 29th and final batch at offset 117 covered steps 161–184. The final acknowledgement was 184. Eight steps were never offered.

The comparator exited 1 retaining all failures. The four pairs from the first two seeds reproduced their earlier reports. Independent checks matched trigger ticks, rejection reasons, walk packet counts and final acknowledgements to the SDK logs for all 16 visits. Evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-hold-bL02JY/{inputs.sha256,order.log,paired.json,full.json}`.

### Direct reader failures

The [direct reader diagnostic](../knowledge/oracles/tag-live-age.md#direct-reader-failures) compares each BA failure with the other seven direct visits. All eight fourth requests used the same reader task as the third request in that visit. On seed 42 BA the write-to-read interval was 257599 µs, compared with 34457–51858 µs elsewhere. Eight complete regional polls fell inside the interval at view offsets 2 through 9. Other visits had one or two. The last eligible poll closed at offset 6. The read was 114080–114082 µs late and gateway processing took another 85 µs.

The server completed 32 game writes totalling 1168 bytes to the same player during the interval. The reader processed 28 display messages and eight States. The other seven intervals contained four to eight writes each. These observations establish continued activity in the opposite direction. They cannot distinguish transport delay from scheduling of the incoming stream reader.

On B, replaying 262 admitted offers reproduced both FIFO prefixes across 971 measured ticks. The seven completed walks reached 170–188 applied steps by offset 119 and first observed a prefix of at least 168 at offsets 109–118. Only seed 73 BA fell below the terminal offer bound.

* The three idle periods were offsets 49–54, 61–68 and 79–83. At offset 81 the applied prefix of 92 still allowed exactly 168 by offset 119. At offset 82 the ceiling fell to 166. Another idle tick reduced the final prefix to 164.
* The first batch beyond step 92 covered through 98. Send entry followed the first supporting acknowledgement read by 108488 µs. It preceded poll 82 close by 8257 µs, but gateway receipt followed that close by 34830 µs. Admission occurred at offset 84.
* The 29th offer at offset 117 used acknowledgement 160. Its endpoint was 184 and spacing put the next opportunity at 120. Eleven packet slots remained. Even a batch based on the prefix at offset 119 could only reach 188. The first State reporting 168 came from offset 121.

The comparator exited 1 with all original strict failures. Removing the two diagnostic fields reproduced the previous report exactly. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-hold-bL02JY/diagnostic.json`.

### Earlier State offers

The [receipt replay](../knowledge/oracles/tag-live-age.md#earlier-state-offers) holds all eight direct visits' incoming messages and regional polls fixed. The ordinary control reproduced every original offer, acknowledgement sample and service slot under 85 possible assignments of gateway arrivals to sends. For each assignment the replay tested six minimum advances and three delays, giving 1530 simulated alternatives. Extra offers use advancing actor States, leave the ordinary three-tick clock intact and reserve all remaining ordinary slots within the 40-packet cap.

The measured control completed seven walks with 266 packets and 95 idle ticks. Thresholds of 2, 4 and 6 steps each used 319 packets and failed to complete at least one walk at 50 ms. Thresholds of 8, 10 and 12 completed all eight walks for every delay and assignment. Each table entry sums one result per visit. Ranges reflect ambiguous repeated endpoints.

| Minimum advance | Packets at 30 / 40 / 50 ms | Idle ticks at 30 / 40 / 50 ms | Maximum packets per visit |
| --- | --- | --- | ---: |
| 8 | 288 / 293 / 292 | 81–82 / 86–87 / 88 | 40 |
| 10 | 272 / 274 / 274 | 81–82 / 86–87 / 88 | 36 |
| 12 | 272 / 272 / 272 | 85–86 / 87–88 / 90 | 36 |

On 73 BA the 12-step rule sent an extra batch at offset 48 when the observed prefix reached 60. The endpoint advanced from 72 to 84. The initial six idle ticks at 49–54 remained. At 61–68 two of eight ticks stayed idle. At 79–83 zero, zero and one of five ticks remained idle at the three delays respectively. Total idle ticks including shifted gaps fell from 19 to 13, 14 and 15. The first terminal offer moved to offset 117, 118 or 119 respectively. Every case used 32 packets and observed acknowledgement 192.

Only one send was outside ordinary cadence on that walk, but recomputed feedback moved later offers. At 40 ms, 17 of 32 sends used new receipt events and 78 actor samples changed. Those new sends assume delivery at the specified delay. This sensitivity warrants a live trial of both the 10- and 12-step rules. The 42 BA action stream remains a separate problem.

Removing the new trial fields reproduced the previous report exactly. The comparator exited 1 retaining the original strict failures. Evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-hold-bL02JY/receipts.json`.

### Live State extensions

The [opt-in reader](../knowledge/oracles/tag-live-age.md#live-state-extensions) preserves the ordinary three-tick clock and reserves all remaining ordinary slots before making an extra State send. The Rust predicate matched Python on all 17724 offers in 510 simulated schedules from the original eight direct visits. Removing the parity counters reproduced the earlier comparison exactly.

A fresh direct WebTransport trial ran both gateway orders at delay 16, lead three and a one-second pause. Seed 101 ran ordinary, 10, 12. Seed 137 ran 10, 12, ordinary. Seed 73 ran 12, ordinary, 10. Seed 42 repeated the first order. The same binaries and manifest served all arms. Both comparisons reproduced the same eight controls.

| Minimum advance | Visits with extra sends | Extra sends | Total packets | Idle ticks | Walks completed | Scores | Strict passes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary | 0 | 0 | 260 | 119 | 4/8 | 31/32 | 4/8 |
| 10 | 7 | 9 | 262 | 117 | 5/8 | 30/32 | 3/8 |
| 12 | 2 | 2 | 264 | 127 | 5/8 | 30/32 | 4/8 |

No visit exceeded 36 packets or fell back to streams for walking. Rust replay matched all 526 sends across 10873 display and actor State events in the two extension arms. The SDK and regional checks retained five expired views across the 96 score requests. The 10-step rule completed three walks missed by control but missed two control successes. The 12-step rule gained two and lost one. Six visits assigned to 12 never exercised an extension, including all three incomplete walks in that arm. Keep ordinary cadence as the default.

A separate replay applied the same six thresholds and three delays to the eight fresh controls, using `walk_inputs` with the original poll logs and `receipt_trials` with the new reader. Across 80 possible admission assignments the Rust clock matched another 17276 offers in 480 schedules. Every threshold and delay completed the same four walks as the corresponding controls. The benefit in the first cohort did not repeat.

Nine of the ten incomplete walks had insufficient regional progress to reach 168 by offset 119. The first impossible offset was 76 or 77 in eight cases and 70 in one. The remaining case, ordinary 137 BA, reached 172 by close but received the first qualifying State 651 µs after the last offer at offset 117. These two failure modes require separate treatment.

Both live comparisons and the archive replay exited 1, retaining the original strict failures. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-extension-kF27vL/{archived.json,compare-ten.json,compare-twelve.json,new-controls.json,inputs.sha256,order.log}`.

### First unreachable walk tick

Replaying the same 24 visits with `--compare-extension` produced `window-ten.json` and `window-twelve.json` beside the live reports. Removing the two added progress fields reproduced both original JSON objects exactly. Both comparisons still exited 1. No reader or simulator setting changed.

From the end of poll 69 to the end of 77, eight polls took 46–106 ms. Six of nine runs that lost reachability admitted zero new steps in that interval, compared with none of the other fifteen. The other three admitted steps but still ran empty at the crossing. Every first negative margin occurred on a tick with zero service and an empty queue, 141–245 ms after resume. Full service thereafter could no longer reach 168 by offset 119.

The first sufficient State took 43–128 ms from preparation to SDK transport receipt and another 0.16–3.56 ms to reader receipt. The reader had it 5.46–123.46 ms before the decisive poll ended. Eight first extending sends had started by then. In the 12-step 101 AB run the send started 3.33 ms late. First extending arrivals at the gateway missed by 1.66–46.81 ms. These are milestones across offers, not matched packet latencies. A faster dequeue alone cannot explain the missed windows.

Control 137 BA retained capacity. At offset 117 the SDK decoded the State for step 168 just 151 µs before the last decision. Dequeue followed 440 µs after send completion, reader receipt 442 µs after completion and application 651 µs after the decision. The display used 166 and offered through 190. Channel publication is not timestamped, so availability at decision time remains unknown.

### One earlier admission

The [queue replay](../knowledge/algorithms/walk-offer-replay.md#moving-one-admission) covered eight archived direct visits and 24 fresh visits. It reproduced the observed decisions and regional service under all 339 assignments of admissions to sends. For each empty poll after offset 40 it tried moving one later admission forward, provided the packet had finished sending and covered the next step. It kept the original reader rule, including the configured extension threshold, and the 40-packet cap.

Ten of the eleven incomplete walks lost reachability. Each needed two steps at the first impossible poll to keep 168 reachable at offset 119. Nine had a candidate already sent. The 12-step 101 AB run had none. All nine could recover two steps at that poll. When changed feedback required new sends, the replay priced those separately at 30, 40 and 50 ms. At best seven visits reached 168 by close at 30 or 40 ms, six at 50 ms. None acknowledged 192. Across all empty polls, no single move with only measured send opportunities completed a previously incomplete walk. Other polls requiring new send times remain unpriced.

The final recorded decision in those ten walks used a State from offset 116–118. It needed 4–16 more applied steps at that sample to offer through 192. Control 137 BA instead needed two at sample 116 and already had enough service at 117. A bound based solely on service through offset 119 misses both effects. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-extension-kF27vL/queue-final.json`. These are conditional replays of the original traffic. Strict visit results are unchanged.

### Several earlier admissions

The [multiple admission replay](../knowledge/algorithms/walk-offer-replay.md#several-earlier-admissions) recalculated the last usable State and the remaining service needed at that sample. The 32 visits comprised 21 complete walks, ten with insufficient regional progress and the separate control 137 BA dequeue race. Thirty timing settings across 339 compatible delivery assignments produced 10,170 schedules. All retained the 40-packet cap. Removing the sweep reproduced the previous single-admission report exactly. Assignment ambiguity did not change completion within a visit and setting.

With new sends priced at 40 ms, advancing measured gateway arrivals by up to 5, 10, 15, 20, 30, 40 and 50 ms respectively recovered 2, 2, 5, 7, 9, 10 and 9 walks with no regressions. These optimistic bounds allow nearly instantaneous transport. Larger advances can move the final send to a less useful sample. For the 10-step 137 AB trial, moving from 40 to 50 ms advance shifted that sample from offset 118 to 116 and reduced the final acknowledgement from 192 to 188.

S5 configures 40 ms delay with 10 ms variation. The second sweep retained a minimum transfer time after measured send completion for each moved admission, limited the advance to 50 ms and left faster original arrivals untouched. Each cell below counts recovered / regressed walks against the recorded visits.

| Minimum on moved packets | New sends at 30 ms | New sends at 40 ms | New sends at 50 ms |
| --- | --- | --- | --- |
| 30 ms | 2 / 0 | 2 / 0 | 1 / 1 |
| 40 ms | 1 / 1 | 1 / 1 | 0 / 2 |
| 50 ms | 0 / 0 | 0 / 0 | 0 / 0 |

At 40 ms for both, archived direct 73 BA recovered. Its final decision moved from 117 to 119, using sample 118. Twenty of its 31 sends used new receipt slots. The 12-step 137 AB visit regressed with just one new slot. Its last sample remained 116 but the prefix fell from 172 to 166. Control 137 BA still missed two steps at sample 116. At the 30 ms floor with new sends at 40 ms that control and archived direct 73 BA recovered, leaving all nine fresh regional failures incomplete.

The transfer assumptions and lack of observed losses for new sends limit these results. No reader, network or server defaults changed. The raw visit gates still stand. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-extension-kF27vL/queue-floor.json`.

### Bounded admission hints

The [offline advisory replay](../knowledge/oracles/tag-live-age.md#bounded-admission-hints) used the same 32 visits and 339 assignments. It skipped at most the indicated number of already admitted steps from the latest sampled State when building a batch. Only applied steps counted towards acknowledgement. Every schedule kept the original trigger rule, at most 24 steps per packet, 48 outstanding and 40 packets. A second chronological pass reproduced every simulated queue. Removing the hint results reproduced the prior admission report.

The table counts walks acknowledging 192 under every compatible assignment. The first three columns retain the original losses and arrivals for matched receipt keys and charge a fixed transfer for new sends. The fourth drops all new sends. The last transfers the observed delays and losses by packet ordinal and drops sends beyond the observed packet count.

| Skip limit | 30 ms | 40 ms | 50 ms | Drop new | By ordinal |
| --- | --- | --- | --- | --- | --- |
| 0 | 21 | 21 | 21 | 21 | 21 |
| 2 | 27 | 26 | 25 | 23 | 24 |
| 4 | 31 | 31 | 31 | 28 | 25 |
| 8 | 32 | 32 | 32 | 30 | 26 |
| 12 | 32 | 32 | 32 | 29 | 29 |
| 16 | 32 | 32 | 32 | 28 | 30 |
| 24 | 32 | 32 | 32 | 23 | 29 |

Eight was the smallest tested limit to complete all walks under each fixed delay. At 40 ms it reduced post-pause idle ticks from 458 to 285 and known overlapping steps from 10,364 to 9,536. It used 1,095 sends versus 1,052, with 178 new receipt keys. Dropping every new send recovered ten walks and lost control 73 BA. By ordinal, eight recovered six and lost 10-step 137 BA. The limit-four ordinal result excludes 12-step 101 AB, successful in six of twelve assignments.

Sixteen by ordinal recovered nine walks and lost none. The two remaining 10-step visits, 101 BA and 42 AB, both offered through 192 but acknowledged only 178 and 184. They exceeded the original send counts by five and seven packets, all discarded in this model. Treat this as a sensitivity check. Dropping all new receipt keys instead lost two previously complete walks at sixteen.

The regional mirror still excludes the local fixed-walk advisory. This replay prices neither the extra field nor any change to State delivery or scores. No wire or default changed. Local evidence for 11,865 schedules is in `bench/out/agent-roadmap/regional-tag-expiry/live-extension-kF27vL/queue-hint-loss.json`.

### Authority replay of bounded hints

The [authority test](../knowledge/oracles/tag-live-age.md#replaying-the-authority-queue) exercised the production Rust receive and advancement methods on the 32 recorded visits. Each of the 339 assignments contributed eight schedules per limit. The two sets of 2,712 cases matched on 777,792 ticks and 184,888 arrivals. All 190,046 offers also reproduced the selected base from the same actor sample. Removing the extra transport variants and terminal counters reproduced the prior replay exactly.

The ordinal rule discarding excess sends failed on six visits at eight steps and two at sixteen. Across all assignments of those failures, all 22 terminal packets at eight and all 12 at sixteen exceeded the observed send count. None corresponded to a recorded loss. Keeping measured ordinals unchanged and delivering only the excess packets after 30, 40 or 50 ms completed 32/32 walks at both limits for each delay. This tests the sensitivity to missing observations. It gives no delivery guarantee for extra traffic.

Absent or stale hints returned the ordinary applied base on every exported offer. A synthetic trace also checked fallback after a longer offer, when the next valid acknowledgement can exceed the most recent retry. Neither test establishes that a regional visit can publish the advisory to the right reader. The existing local fixed-walk option still excludes tag mirrors and handoff. No publication or strict visit gate changed. Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-extension-kF27vL/{authority-hints.json,authority-hints.jsonl,authority-lib.log}`.

### Regional WalkPose recipients and bytes

The [six-reader audit](../knowledge/oracles/tag-live-age.md#walkpose-recipients-and-bytes) covered both sides of 32 visits. It decoded 42,738 State messages and reconstructed the FIFO tail at each of 24,268 received poses. No pose carried an advisory. All 128 observer streams received local walking poses. In 15,826 of their 16,163 copies the same player sample was available for comparison and the raw pose bytes matched. No remote walk pose appeared in the opposite region. None of these readers received a walk pose at entity entry.

| Readers | Received State bytes | Walk poses | Added bytes if shared | Added bytes if controller only |
| --- | ---: | ---: | ---: | ---: |
| 64 players | 2,377,946 | 8,105 | 20,327 | 20,327 |
| 64 original observers | 2,347,470 | 8,091 | 20,288 | 0 |
| 64 projected observers | 1,777,215 | 8,072 | 20,249 | 0 |

Re-encoding the complete message with the existing optional field added 2–3 bytes per pose. The largest observed State rose from 237 to 240 bytes. During the 120-tick window each player would receive 208–295 additional bytes, 16,463 in total. WebTransport splits against the connection's negotiated size. These captures establish the incremental payload on delivered samples only. They cannot establish a private channel's budget or future packetization.

The Paris movement system in `worlds/paris/world/src/lib.rs` tests for an owner before publishing a fixed-walk advisory. That test selects an entity. It does not choose a recipient. The shared volatile component then flows into `crates/osage-server/src/region.rs`, where unscoped State is broadcast and spatial State follows the visible entity set. The spatial budget path selects components from the same entity. Reliable entity entry also copies volatile values. Filtering only one datagram path would leave other ways to disclose a hint. The remote display replica in `tag_geometry/display.rs` publishes display geometry without the movement queue.

Controller identity alone cannot establish simulation authority. In `checkpoint.rs` a proxy keeps gateway ownership, and checkpoint installation reconstructs the ordinary pose without the hint. The handoff runtime checks the active region and epoch for input lots. No transfer occurred in these captures. A private trial needs to invalidate a sampled hint on session, role or authority change and exclude it from shared snapshots. The local-only guard in `worlds/paris/server/src/main.rs` remains in force.

Local evidence is in `bench/out/agent-roadmap/regional-tag-expiry/live-extension-kF27vL/hint-bytes.jsonl`. Separate negative checks rejected a changed session, a player substituted for an observer, a displaced substep and a truncated capture.

### Private walking advisory fixture

The [isolated controller fixture](../knowledge/algorithms/walk-private-advisory.md) uses the fixed Paris schedule and checkpoint code with simulated recipient routes. It creates a private payload only for a matching player on the local simulator. The payload carries the actor, session, generation, tick, applied count and admitted tail. It took 12 bytes for actor 2, session 7, generation 1, tick 2, applied 2 and tail 8. This excludes framing and uses small identifiers.

The four tests checked that the following conditions hold together.

* An observer, another actor, another session, another principal and another generation could not take the controller copy. Sampling and dispatch left the public volatile entry bytes unchanged.
* Replacing the owner invalidated pending dispatch and delayed receipt. The fixture waited for six inherited commands to drain before opening a fresh grant. After a new batch, the replacement received applied 10 and tail 14. The prior owner could not take that copy, and a later tick invalidated it.
* The original walker retained its local owner as a proxy but could not dispatch. The restored simulator lacked local ownership. On return a new generation rejected the old copy even at the same tick and applied prefix.
* The receiver rejected invalid queue bounds, stale samples, a mismatched applied prefix and truncated bytes. A controller change in the world invalidated dispatch even with an unchanged session.

The tests supply the generation and call the recipient check directly. A live implementation must establish where that generation changes and where prepared or queued bytes can still be cancelled. The empty-queue condition is a conservative fixture choice and may delay recovery indefinitely under continuous input. The advisory remains test-only. No schema, public pose, local-only guard or network behavior changed.

### Private advisory at gateway dispatch

In `crates/osage-server/src/gateway.rs`, the gateway assigns a fresh session number and opens its checked sink before sending the join. The region acknowledges membership with `Joined`. On disconnect the gateway requests a leave and can wait up to two seconds for the writer to flush. The region removes membership and spatial visibility and sends `Left`. The router removes the sink. Neither removal retracts an already queued delivery.

Walking authority can change while the gateway session remains open. The Paris handoff runtime checks the owner's region and epoch against input lots. The [region link](../knowledge/modules/region-link.md) carries no corresponding authority generation in its ordinary State deliveries. A session number, a join or the disappearance of a replicated entity cannot establish that the same simulator still owns a sample.

The [offline dispatch tests](../knowledge/algorithms/walk-advisory-dispatch.md) encoded and decoded ordinary broadcasts through the real region router and exercised both public and scoped outboxes. The private payload stayed in a separate test slot. Five tests passed.

* A closed route still yielded the original queued public State. Revocation suppressed its private copy.
* A paused writer resumed after a new session had prepared a replacement. Only the replacement committed.
* Transfer and return to the same session and actor invalidated the prepared copy. The observer received byte-identical public State.
* A newer sample superseded an older prepared copy. Repeated preparation and commit did not duplicate output. The scoped queue coalesced two poses while the public queue retained both.
* A different preparation clock, actor, component type, pose payload, tick or reliable delivery could not release the pending sample.

The final synchronous append and revocation share one mutex. The tests inject generation changes and use a memory sink. WebTransport may hold or split State before datagram submission. WebSocket and reliable stream sends can wait for capacity. No assertion here covers bytes already handed to those transports, or a revocation that has yet to reach the gateway. No public protocol or live writer changed.

### Coordinator decisions at advisory dispatch

The [dispatch replay](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) now consumes decisions from a two-region walker journal. The test stages checkpoints for actor 77 on home session 5 and uses the real request and commit operations. A confirmed home sample at tick 12 granted generation 1. Committing transfer to B for tick 13 revoked it, even though the historical proof for tick 12 still named A. Committing the return did not grant anything until the tick 16 checkpoint certified A at epoch 3. The normal pre-movement system processed departure at tick 17 and disabled that grant. The previous checkpoint remained queryable. A second run changed the local owner to session 6 while session 5 left. Neither session could reuse the old operation.

The gateway test replayed all 24 permutations of those four decisions in each outbox. Before the change, discarding a revocation for an unseen grant allowed a delayed installation to revive it. The fixture now remembers the highest revoked generation for the actor, including revocations received before installation. It ignores older decisions and repeated releases. All 48 schedules matched the most recent known decision at each prefix and rejected held writes after final revocation.

This proof covers a single journal and actor lifetime. Epoch numbers need a scope across home restarts. The tests do not prevent commitment before notice of a change arrives. The test trace travels through a local file, with no change to the region link, live writer or walking protocol.

### Dispatch before gateway notification

Hold the grant for actor 77, session 5 at tick 12 and delay every subsequent gateway notification. In five independent runs, the coordinator compared the prepared grant against the current operation and its historical execution proof. A successful comparison recorded the tick in memory inside the same transaction. A second status request saw a busy lock at that point. Returning a proof and appending after unlocking would leave another interval for a transfer.

| Change after preparation | Cached gateway, each outbox | Coordinator sink |
| --- | --- | --- |
| None | One write | Tick 12 |
| Transaction held elsewhere | One write | Dropped, proof available again after release |
| Transfer to B | One write | Dropped |
| Session departure | One write | Dropped |
| Close and reopen A | One write | Dropped on changed home membership |

The [offline replay](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) compares two separate sinks. The gateway commits private bytes to memory using its existing test gate. The coordinator records only a tick. Contention sacrifices a potentially valid advisory. Only lock acquisition uses a try operation, and journal reads can still stall. No live writer holds the journal across transport work.

### Journal contention at dispatch

The [timing replay](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) keeps the tick 12 decision unchanged. B acquires the transaction and reads the record. It signals A immediately before saving that same record through the normal update path, including file and directory sync. A makes one independent attempt per save. A successful attempt must match the prepared grant and invoke the sink. Only a busy lock may skip the sink. The peer never waits for the reader while holding the transaction.

Three local runs per implementation used an unoptimised Rust test crate with existing dependencies and a Btrfs scratch directory on the development volume. Each began with 500 uncontended checks. Reopening the journal and reading the record twice took 474–889 µs at the median across runs (p95 944–1,186 µs). Reusing the coordinator handle and validating ownership against the same locked record took 217–229 µs (p95 264–497 µs). Both changes were made together. The public owner query still obtains its own snapshot.

Both implementations dropped 898 of 900 attempts at the six earliest requested offsets combined. The single-read run added three later offsets. Each row aggregates 50 independent saves per run across three runs.

| Requested offset from signal | Median observed offset across runs | Busy attempts |
| --- | --- | --- |
| Immediate | 72–85 µs | 150/150 |
| 100 µs | 167–174 µs | 150/150 |
| 250 µs | 319–322 µs | 150/150 |
| 500 µs | 572–582 µs | 150/150 |
| 1 ms | 1.075–1.085 ms | 150/150 |
| 2 ms | 2.079–2.086 ms | 148/150 |
| 3 ms | 3.078–3.089 ms | 61/150 |
| 5 ms | 5.081–5.096 ms | 9/150 |
| 10 ms | 10.087–10.095 ms | 0/150 |

From signal to completion the save took 2.956–3.505 ms at the median (p95 4.214–6.428 ms). Successful checks during the sweep took 697–798 µs at the median, busy returns 90–118 µs. Scheduler wakeups affect the offsets. These deliberately aligned attempts cannot estimate live loss or guarantee a safe retry delay. A fixed delay could also outlive the prepared State. The next comparison should use the existing save completion as a dispatch opportunity and measure its effect on lock duration.

### Dispatch after a durable confirmation

The [save replay](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) starts after a round trip, with one archived transfer and A back in charge at epoch 3. A private observer can see the saved record after file and directory sync and before transaction release. The ordinary update path supplies an empty observer. In the test, a peer saw the new tick on disk and could not acquire the transaction until after the observer returned. When the peer then held the transaction, a separate check returned busy. An unchanged operation, a rejected mutation and a failed save before rename never called the observer. The last durable checkpoint survived the failure. Once the save succeeded, only the matching tick and session reached the memory sink.

In three local runs on Btrfs, the unoptimised world test alternated checks under the original lock (A) and separate try-locks (B) in ABBA order. Each run advanced 600 synthetic confirmations from tick 17 through 616. Both checks verified the same actor, session, epoch and tick against the receipt history. Each run recorded all 600 ticks in order with no competing writer during timing.

| Interval | Median range | p95 range |
| --- | --- | --- |
| Additional verification and memory append under the original lock | 271–313 µs | 386–423 µs |
| Separate transaction and append after unlock | 772–830 µs | 913–1,049 µs |
| Entire update including the observer | 3.602–3.810 ms | 4.886–5.302 ms |
| Entire update including a separate check | 4.029–4.320 ms | 5.005–5.628 ms |

The median end-to-end saving was 427–510 µs per run. In one run the observer increased total p95 by 12 µs. The observer extends the original critical section and still scans all committed receipts. Longer histories could change the tradeoff. This experiment records a tick in preallocated memory and does not enqueue a network write or guarantee delivery after a crash.

### Confirmation cost as transfer history grows

The [history experiment](../knowledge/algorithms/walk-confirmation-history.md#oracle) compares a full owner query with a check limited to the latest home confirmation. The coordinator snapshots the operation under a short transaction, then verifies the committed receipt prefix without holding the save lock. The journal writer only appends beyond the committed prefix. Reuse requires the exact return leg, unchanged archive metadata and a valid current checkpoint under the save lock.

On 15 December 2026 three local runs on an i5-1335U used Btrfs scratch space and an unoptimised Rust world test. Each run used the actual transfer request and commit operations with synthetic checkpoints. At each depth both checks ran on 100 successive saves, alternating their order within each transaction. All 1,200 pairs produced matching grants. The two paths shared the filesystem cache. Times below are ranges across runs, in microseconds. Preparation includes the short snapshot transaction and the scan outside it.

| Archived transfers | Preparation once per leg | Full median | Reuse median | Full p95 | Reuse p95 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 744–795 | 228–262 | 104–137 | 369–391 | 220–257 |
| 15 | 1,439–1,701 | 899–949 | 127–146 | 1,014–1,154 | 199–225 |
| 63 | 2,536–3,857 | 3,178–3,345 | 110–157 | 3,381–3,726 | 186–249 |
| 255 | 13,119–13,992 | 11,331–12,862 | 128–173 | 13,031–14,963 | 199–273 |

Replacing an archive with malformed data of equal length, truncating it or removing it suppressed dispatch and prevented fresh preparation. The saved tick survived each failure. A damaged checkpoint, an earlier tick and an obsolete leg after another round trip also failed to authorize a write.

Reuse removes the receipt scan from the confirmation transaction under the writer's append discipline. Metadata checks cannot detect all silent changes to existing bytes. Keep the public historical query on full validation. The Unix experiment is limited to a memory sink. A live implementation would need to prepare away from simulation and drop optional samples while preparation is pending.

### Preparing a return proof in the background

The [Unix worker replay](../knowledge/algorithms/walk-confirmation-history.md#oracle) allows one outstanding scan, including any unread result. After unlock, the simulation can request preparation without waiting. The worker snapshots the current operation with a try-lock, scans the captured prefix after releasing the lock and publishes a result into a single slot. The next durable confirmation polls once and validates any proof against the saved record. A failed or stale proof permits another request. There is no queue of past samples. Shutdown closes both channels and clears the installed proof before joining outside the transaction.

The test withheld a completed epoch 3 result while ticks 17 through 80 saved and the walker travelled away and back. The old result failed at tick 87. The fresh epoch 5 proof authorized ticks 88, 89 and 90. A third round trip invalidated it. Shutdown while the epoch 7 proof was awaiting publication suppressed the result even as the durable record advanced to tick 98. A second schedule forced transaction contention at preparation, recovered on the next request and discarded a published but unread proof on shutdown. Both schedules passed 20 consecutive paired runs with the gateway trace enabled.

The [gateway replay](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) consumed the first schedule's 70 sampled confirmations. Both ordinary and scoped outboxes delivered all 70 synthetic public States unchanged and committed exactly three private samples to memory, at ticks 88–90. The test drains each State immediately. It omits transfer setup ticks and does not model a slow transport. The worker remains a test fixture. It does not keep a membership lease alive, but joining can still wait for filesystem work.

### Home movement during proof preparation

The [confirmation replay](../knowledge/algorithms/walk-confirmation-history.md#oracle) uses an admitted Bevy walker on the static wall grid. The fixture stages a round trip with stationary images of the same actor and starts movement at tick 17. It seals two consecutive numbered strides per tick and runs the coordinator's recovery path for 16 ticks. This path activates the saved walker, executes both physical substeps and reaches the ordinary owner confirmation. The walker moves right, stops and turns. A separate uninterrupted Bevy app consumes the same packets through its normal input schedule.

The four runs cross two choices. B either saves its previous mark independently or writes its exact previous image receipt on its live membership lease for A to fold into the next commit. The preparation worker is either absent or held until tick 25. Each run required one observer call after each durable confirmation with the transaction still held. After every tick the journal showed A finished at the current tick, B at the previous tick, and no pending input batch. The last confirmed image had consumed input 32.

All four sequences of 16 encoded checkpoints were byte-identical. Every decoded checkpoint also matched the uninterrupted app, including velocity and the input queue. Each worker run dropped ticks 17 through 24 and recorded exactly ticks 25 through 32 in memory. Five further repetitions of the matrix passed. The fixture controls the mirror offer directly and uses a static grid. It does not exercise mirror scheduling, a moving panel or transport. Live callers still supply an empty observer.

### Confirmed queue and surviving public poses

The [home replay](../knowledge/algorithms/walk-confirmation-history.md#oracle) now sends four numbered strides at a time with overlapping windows. Every fourth packet repeats only the outstanding pair. Each tick consumes two inputs. The saved queue alternates between three confirmations with two pending steps and one with none. The uninterrupted app and both acknowledgement paths still agreed on all 16 checkpoints with and without the worker.

The [private sample](../knowledge/algorithms/walk-private-advisory.md#oracle) starts with an empty queue on actor 2, session 7, generation 3. After the proof becomes available, the observer reconstructs the queue from the newly saved checkpoint. Ticks 25, 26, 27, 29, 30 and 31 yielded twelve bytes each. The corresponding admitted sequence numbers were 20, 22, 24, 28, 30 and 32. The receiver checked each against the actual public pose and rejected another session and the next tick. The shared component still encoded only the applied count and position.

The [gateway experiment](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) replayed those pose and advisory bytes from a local trace. The State envelope used a synthetic timestamp. The gateway advanced its latest tick even on an empty confirmation. This cancelled a previously prepared writer before the newer public State reached it. Without this advance, a delayed writer could release an old tail after the queue drained.

| States queued before each read | Ordinary public States | Scoped public States | Private ticks in either queue |
| ---: | ---: | ---: | --- |
| 1 | 16 | 16 | 25, 26, 27, 29, 30, 31 |
| 2 | 16 | 8 | 26, 30 |
| 4 | 16 | 4 | None |

All twelve combinations of acknowledgement mode, outbox and read schedule preserved the exact encoded public States for the player and spectator. Both received the same surviving poses. Only the player's memory sink received private bytes. The last row deliberately aligns every read with an empty queue. It is not a prediction of loss under network jitter. No schema or live transport changed.

### Private feedback at the browser sender

The [sender replay](../knowledge/oracles/walk-private-feedback.md) takes bytes from the player outbox and the private memory sink. Twelve schedules delivered 152 public poses and 32 private samples. For the recorded short queues the browser sender made the same offers as applied-only feedback. All histories reached input 32. The replay holds geometry fixed and uses the same numbered input pattern as the home movement fixture.

In separate trials each delivered pose started a full synthetic history of 48 commands. Each matching sample moved the first 24-command packet ahead by two steps. After dropping that packet and repeating the observation the sender offered the oldest 24. Missing feedback, reversed private arrivals, a delay of one surviving State and an epoch change with the original session and actor all kept the oldest prefix. None of the private samples retired any input.

A regression test changed the visit grant after reconciliation but before send. Previously the optional admitted-prefix sender still skipped the first two commands on the replacement grant. The main-thread visit now binds the cursor to its session's walk grant and compares it again at send. A change discards the cursor, sampling marker and retry phase while preserving command history. The visit grant is a local token. The replay supplies regional epochs separately. A same-session authority transfer still needs an explicit signal before a live private receiver can invalidate a cursor. The trace adapter adds no public field or live private channel.

### Regional authority within one visit

The [sender replay](../knowledge/oracles/walk-private-feedback.md) now distinguishes the visit's grant token from the epoch in a coordinator decision. The movement fixture keeps actor 2 and session 7. After input 32 it stages stationary transfer images, commits A to B at tick 35 and B to A at tick 38, and checks that neither commit alone certifies execution. The home simulator resumes at tick 39 with inputs 33 through 36. It applies through 34 and retains two. The gateway revokes the previous grant, installs epoch 5, ignores an older release and forwards the new sample through both outboxes.

The browser fixture holds the same visit grant across decisions for epochs 3, 4 and 5. For each of the 32 earlier private samples it applies the two changes between observation and send, once in order and once with the return first. These 64 schedules kept every pending command until a newer public pose acknowledged it. The next send always began at the oldest unacknowledged input. A late epoch 3 copy could not restore the cursor. The tick 39 pose advanced the applied count to 34 and the new hint reported 36. The partially drained history offered input 35 first. An independent full-window control offered 37 first and retried 35 after loss.

The opt-in predictor accepts increasing regional decisions for the active visit token and actor. A change discards admission and pacing feedback. A delayed hint cannot install an epoch. A valid applied count can still advance independently. The offline adapter supplies the decisions and matches private recipients. The live client has no regional decision feed, and the experiment cannot close the interval before a revocation reaches a reader.

### Addressed authority decisions on the region link

The [link fixture](../crates/osage-server/src/outbox/advisory/authority.rs) uses the existing addressed `ToGateway::Send` and reliable game-stream controls. A test-only component on a separate companion carries the actor, session, epoch, home flag and first tick. Its entry supplies the initial absolute value. Two ordinary component changes carry the departure and return. The fixture uses an unregistered component ID. No production schema or negotiated capability changed.

The [sender oracle](../knowledge/oracles/walk-private-feedback.md) crosses both coordinator acknowledgement paths, ordinary and scoped outboxes, and the in-process and loopback TCP region links. Each combination ran three schedules. The writer received the companion entry before stalling. The spectator and a separate replacement session received no private controls across all 24 runs.

| Schedule | Ordinary writer | Scoped writer |
| --- | --- | --- |
| Continuing session | Entry, departure, return | Entry, departure, return |
| Route closes after departure, before return | Entry, queued departure | Entry, queued departure |
| Companion removed before draining changes | Entry, departure, return, leave | Entry, leave |

The SDK decoded the game-stream envelopes captured after the outbox. The browser replay ran 128 transitions using the decisions recovered from the two link implementations. Reversed delivery is injected after decoding. The region links themselves preserve order. The scoped queue can purge the departure and return on a leave. Removing the active companion must therefore clear the cursor directly. Late changes cannot reopen it. The fixture requires a newer entry for that visit before allowing another sample. A queued decision from a closed visit carries its original grant token at the reader and cannot affect the replacement.

An addressed control is feasible for a continuing member. The router permits addressed sends to an open route even before the region announces membership, so a publisher must check the intended audience. These tests choose recipients explicitly and stop at the outbox. A live publisher still needs a private audience, an actual component schema, a mapping from the admitted companion to its actor and a reader that retains the originating visit token. The control cannot recall an offer sent before revocation arrived.

### Spatial selection of authority decisions

The [spatial fixture](../knowledge/algorithms/walk-authority-audience.md) now drives a Bevy region with a public walker and a companion carrying the test-only authority component. A world system checks the actor's current owner, the decision session and the companion binding before exposing the absolute value. The ordinary membership pass selects the recipient of each entry, change and leave. The replay forwards the resulting addressed controls through the link and outbox tests. The browser fixture finds the decision by component type in an entry that also contains a transform.

Two late arrivals, a player and an observer, received the public actor. Both explicitly subscribed to its companion. Neither received its entry or either subsequent authority change. When ownership changed with the old report still present, the original session received a permission leave. The replacement's fresh companion remained invisible until its own report arrived. Moving that companion 24 m away with a 10 m cell and zero cell radius produced an out-of-scope leave. An update while hidden produced no private delivery. Returning to the anchor cell sent the latest absolute value. The old player and observer had subscribed to the new ID and received none of those controls.

The first controller's four selected controls supplied the [sender replay](../knowledge/oracles/walk-private-feedback.md). All 128 browser transitions passed across in-process and loopback TCP region links. Replacement and visibility events were checked at the region output. The replacement reports and visibility changes are synthetic. The test deliberately uses nearby or subscribed reach to exercise loss of scope. It establishes no production component ID or audience policy.

### Walking authority after a scope exit

The [SDK replay](../knowledge/oracles/walk-private-feedback.md) now follows the replacement through both region links. Its companion entered at tick 40 and returned at tick 42 with the same decision. A visible change at 43 moved authority away. After another scope exit, a hidden decision at 45 brought authority home and appeared in the snapshot at 46.

All eight combinations of link, folding and queue mode passed. A fresh entry object isolated delayed samples, changes and leaves even when the epoch stayed at 6. A synthetic sample for the current home entry let the sender start at command 3 while retaining all 48 commands. Without a usable sample it started at command 1. The SDK ignored changes for the former controller's absent companion.

The fixture drains each replacement control immediately. Reliable message order still matters because a component change carries no entry identifier. The test captures the entry object before delaying a callback. The descriptor and replacement reports remain local to the fixture.

### Delayed reads of walking authority

The [sender replay](../knowledge/oracles/walk-private-feedback.md) now partitions the six reliable replacement controls at every subset of their five boundaries. Each region link supplies one sequence per configuration. Each partition uses a fresh router, outbox, SDK World and predictor. At each selected boundary the writer polls until no delivery is ready. This models a blocked writer at message boundaries, without timing the network.

Across 256 runs, ordinary queues retained all six controls. Scoped queues purged 160 unread controls, comprising 64 initial entries, 32 return entries and 64 changes. Both leaves always survived. In 96 cases the SDK had no corresponding visible entity and correctly produced no leave event. With the writer stalled throughout, the scoped stream contained just two leaves and the final snapshot. Every run recovered epoch 8 at tick 46 and retained all 48 numbered commands. The sample used to test the next send remains synthetic. A live visit still needs to bind the private control to its authenticated session and current walk grant.

### Walking decisions in the shared session listener

The [shared client test](../worlds/ville-paris/visit/route/check-shared.mjs) supplies a local decision descriptor and callbacks to the visit. Each acquired controller gets a new grant. Losing the actor clears the binding. While awaiting a fresh reliable companion entry, a change to the former companion cannot bind the new controller. A session mismatch on the current companion invalidates its cursor. A scope exit permits a fresh entry at the same epoch. The default visit requests no new schema.

The SDK retained a tick 55 datagram when processing a tick 45 entry. Reading the merged replica initially lost the epoch 8 decision. The listener now uses the SDK event to confirm membership and decodes the reliable envelope itself. The test reacquired epoch 8, then reconnected under a different session ID and accepted epoch 6 from that session. With 48 commands pending after command 9, the encoded intents began at 12 with a matching synthetic sample and at 10 after loss of scope or authority. Controller loss suppressed sending. This exercises the SDK with a simulated WebSocket. A production private sample source is still missing.

### Private samples in the shared session

The [listener](../knowledge/algorithms/walk-sample-pairing.md) matches a volatile companion sample and a public walking pose under an accepted home decision. The predictor receives public execution immediately. A matching sample can update only its admission cursor. Each side retains one candidate. A replacement discards both.

The simulated WebSocket carried the Rust sender's pose and private payload bytes in separate State messages. Component IDs were mapped to the test Welcome. Across twelve schedules in both arrival orders, the visit matched 64 samples and emitted 304 intents. All began at the oldest pending command because the history had already started draining. A separate saturated history began at command 12 with a matching sample and retried at 10. Twelve public acknowledgements reduced the history from 48 to 36 despite missing, late, malformed and misaddressed samples. The test also discarded an unmatched sample on revocation.

This remains an opt-in reader using a fixture descriptor. The server still needs a private transport path that preserves the dispatch checks and excludes observers.

### Walking samples at WebSocket handoff

The [writer fixture](../knowledge/algorithms/walk-websocket-writer.md) sends the surviving pose through the same binary frame function as the gateway. A test capability permits a second State frame on the controller's socket. The public frame remained byte-identical on an opted-in spectator's socket. A controller without the capability received only public data.

A 16 KiB component filled an 8 KiB in-memory duplex connection. The test confirmed the public write was pending with a private candidate prepared, replaced the controller and resumed the reader. Only public data reached the original socket. The replacement received its own sample. The lock covers the final check and synchronous handoff. A frame already accepted by the sink remains in flight.

The shared listener replay now feeds the captured binary State frames directly to the SDK. It preserves WebSocket order on one pass and deliberately reverses each pair on another. The 24 runs yielded 328 intents and 88 matches including the return to epoch 5. All 24 returns acknowledged command 34 and retried the 14 commands starting at 35. The live gateway has no private capability negotiation. The test constructs both endpoints locally and supplies the companion ID.

### Spatial membership at WebSocket handoff

The [test writer](../knowledge/algorithms/walk-websocket-writer.md) now reads the companion ID from a spatial entry addressed to the session. A coordinator grant alone left the public pose as the only frame. A selected entry for the successor could not authorize a sample before the new coordinator grant arrived. The original controller used companion 400 and the successor used 401.

Three blocked writes retained their public frames and lost their prepared private samples. The interruptions covered controller replacement, a scope exit followed by re-entry at epoch 6, and a visible departure before the coordinator revoked its grant. The test now leaves one extra home tick after re-entry. The snapshot at 42 suppressed a sample for that tick and the next sample at 43 reached companion 401. The departure moved to 44, the hidden update to 46 and the final entry to 47. A sample at 48 reached the replacement while the original socket received only the public pose.

The fixture supplies ordered region controls directly to the gate. It still needs to check what the writer has actually sent when the outbox discards or delays a companion entry. Delivery after a commit cannot be recalled.

### Written visibility on each WebSocket

The [writer](../knowledge/algorithms/walk-websocket-writer.md) records the reliable entry, updates and leaves that survive its own queue. A successful flush advances the socket's record. Before taking a sample the gate compares this record with the publisher's current decision and snapshot. An opted-in second socket with the same session ID and no written entry received only the public pose. The original socket could still prepare the sample.

The [delayed replay](../knowledge/oracles/walk-private-feedback.md) injected public poses at ticks 41, 43 and 48 into each of 256 schedules. All 768 additional copies sent ahead of the corresponding entry remained public. The ordinary queues retained 384 of their 384 queued poses and the scoped queues retained 336 of 384. Each mode delivered 256 private samples. Both delivered the final sample in all schedules. The earlier samples survived only if the corresponding entry and pose drained before the next loss of visibility or authority.

The probes use synthetic payloads and in-memory WebSockets. The separate movement replay uses the Paris worker's actual samples. Flush establishes ordering on one connection. It cannot prove application receipt or order traffic on a different transport lane.

### Independent walking datagrams

The [dispatch replay](../knowledge/oracles/walk-private-feedback.md) now sends the ordinary and optional State through the WebTransport packetizer separately. All twelve schedules produced the same payloads as the WebSocket writer at a 1,200-byte limit. When only the public envelope fit, the optional sample was dropped. Revoking visibility between the two handoffs also left just the public packet.

An in-memory WebTransport adapter fed independent streams to the SDK. With both ordinary reads and eight outstanding reads, 60 trials per mode yielded 728 movement intents and 124 accepted samples per mode. Each mode included 32 early private arrivals, 32 duplicate pairs and 32 losses on each lane. Early arrivals did not survive companion admission. Private data alone retired no commands. After a missed public pose the next public acknowledgement advanced the retained history.

An identical public copy originally erased a matched cursor. The listener now suppresses an identical pose at the consumed tick while still applying a corrected position at that tick. These trials exercise the packetizer, SDK reader and visit listener. They do not measure a QUIC connection or establish live capability negotiation.

### Walking samples over loopback QUIC

The [two-client replay](../knowledge/oracles/walk-quic-loopback.md) uses actual WebTransport connections on loopback. A test host opens a bidirectional game stream with each Rust SDK client. The SDK's receiver records the lane for every message. The controller's companion entry, two regional changes and permission leave used the reliable stream. The ordinary and private State messages used datagrams.

Three runs of the four queue and folding combinations produced the same counts. For each combination both replicas received 17 byte-identical public poses. Only the controller received seven private samples, including the return at tick 39. The observer never acquired the companion. Permission loss removed it from the controller's replica.

The test host supplies the session IDs, schema and capability. It drains each packet group before the next tick. The local certificate is ephemeral. This exercise establishes neither production negotiation nor loss rates under load.

### Controller replacement over loopback QUIC

The [three-client replay](../knowledge/oracles/walk-quic-loopback.md) now connects the successor before the first movement tick. Both players support private feedback. The public-only observer and the successor received the same 17 public poses while the original player alone received seven private samples. All three connections remained open through permission loss and replacement.

The spatial publisher's addressed controls passed through the router, the recipient's outbox and the reliable game stream. Each socket received nine further public datagrams. Only the successor received the two private samples on companion 401. Tick 43 followed a fresh snapshot at the same epoch. Tick 48 followed a hidden decision change and re-entry at epoch 8. The original controller and the observer retained only the public actor. Across three runs of all four queue and folding combinations, cumulative datagram counts were 33, 26 and 28 for the original controller, observer and successor respectively.

The replacement phase holds the last worker pose fixed and generates synthetic queue samples. It tests recipient selection and visibility. It does not show that a live replacement can resume movement from the original actor's queue.

### Moving controller replacement

The [Paris replay](../knowledge/algorithms/walk-private-advisory.md) now continues from the saved tick 39 queue. Session 7 lost access immediately. Session 10 obtained a local grant after commands 35 and 36 ran once. The replacement resumed at 37. The walker matched the reference through command 52, leaving 53 and 54 queued.

Three runs of all four [QUIC combinations](../knowledge/oracles/walk-quic-loopback.md) delivered identical movement to all three clients. Only the successor received the private tails 44 and 54 at ticks 43 and 48. The browser predictor retained both final commands. The test changes the local owner and injects accepted intents. Region admission of competing inputs and live publication remain untested here.

### Competing inputs after controller replacement

The [region replay](../knowledge/oracles/walk-private-feedback.md) kept both controllers connected and sent competing intents to actor 2 at ticks 41 through 48. Both used the same sequence and batch length. Session 7 requested backward movement while session 10 requested forward movement. The two outbox modes reversed arrival order. Both acknowledgement modes produced the same accepted bytes.

Across 32 pairs the region emitted exactly 32 successor intents and zero former-owner intents. Replaying those receipts through the Paris walker reproduced the entire original motion trace byte for byte, including the pending suffix and the two private tails. The three QUIC clients received the resulting poses. Inputs used the in-process region link with the owner already switched. The gateway and the exact tick of ownership transfer remain separate checks.

### Ownership at the movement inbox boundary

The Paris movement consumer used to accept a message from the previous session when the local owner changed after region receive. An overlapping batch added four backward steps in the regression test. The consumer now requires a matching local owner when reading movement messages. It leaves already accepted steps intact.

The [region replay](../knowledge/oracles/walk-private-feedback.md) queued both players' packets before the switch. Across eight trials the region produced exactly one intent per trial. Switching before receive selected session 10. Switching after receive selected session 7, whose message Paris discarded at consumption. Every replay executed the saved commands 35 and 36 once and matched the reference at tick 40. Only the early switch retained commands 37 through 40.

The switch uses a local Bevy owner change. These trials do not cover the gateway. Early successor inputs can keep the queue nonempty after the last inherited step, delaying private feedback under the current empty-queue rule.

### Continuous successor input

The [private feedback fixture](../knowledge/algorithms/walk-private-advisory.md) records the last inherited command at each controller change. It samples only on a later tick once that command has executed. A nine-tick replay kept six steps queued throughout. Live and checkpoint samples were absent at applied 4 and 6 and agreed from 8 through 20. When the initial session returned before the next player had drained the queue, the boundary moved from 8 to 12.

The region's early switch packet now feeds the [QUIC replay](../knowledge/oracles/walk-quic-loopback.md). At tick 40 the walker had executed 36 and queued through 40. Its successor sample was eligible locally. The reliable entry had the same snapshot tick, so the writer suppressed the sample. The first delivered successor sample remained tick 43. The old player and observer received only public poses after the switch.

The fixture supplies the new generation and captures the boundary in the simulation. The coordinator does not persist this replacement binding. Private publication remains disabled in live regional visits.

### Confirmed queue after worker restart

The [confirmation proof](../knowledge/algorithms/walk-confirmation-history.md) now records the queue end from the first confirmed home image it reads. With six pending steps the first scan saw applied 2 and released the sink at 8. Reopening the journal at applied 8 moved the boundary to 14. This conservative restart needs no new journal field. A region restart invalidated the old membership and a delayed worker result could not authorize a write. Replacing the session in the test journal also invalidated the delayed result.

The proof rejected a lower tick, a rewrite at the same tick, a lower applied count, a shortened queue and a changed pending command. These checks compare observed images. A new worker cannot detect a rollback predating its first read or a session that changed away and back without a recorded generation change.

Three local runs of the unoptimised history experiment used 100 paired checks per history length and run. At 255 archived transfers, preparation took 9.319–15.697 ms once. The p95 under the save lock was 0.282–0.313 ms with reuse and 14.699–15.323 ms for a full scan. This timing fixture uses empty synthetic queues. The six-step restart test measures correctness separately. Live regional publication remains disabled.

### Delayed confirmation after a controller returns

The [confirmation replay](../knowledge/algorithms/walk-confirmation-history.md) held a completed scan from tick 17 while the journal changed session 5 to 10 and back to 5. Before the fix, the worker accepted tick 20 under the old proof. The two switches had left the regional transfer epoch at 3.

The operation now counts controller changes across transfers. The original controller and retries require no additional journal bytes. The cached proof compares the counter separately from membership and simulation ownership. The experimental grant uses the regional epoch plus the controller change count, with a checked addition. The delayed result produced no write. A fresh scan waited for the inherited commands to drain and accepted tick 23 at generation 5. Two further transfers retained the counter and produced generation 7.

In the [outbox replay](../knowledge/algorithms/walk-advisory-dispatch.md), both queue modes discarded the prepared generation 3 sample after the return. Delaying the generation 4 decision until after generation 5 and replaying both revocations left the new sample intact. These four schedules assume that the gateway has observed the return before it writes.

Only the test changes an existing session binding. The live handoff still ends when the home session is lost. An older writer can discard a field it does not understand. Compatibility with mixed writers needs a decision before enabling replacement.

### Previous writers and controller generations

An additive counter allowed an older writer to discard two controller changes. The [confirmation test](../knowledge/algorithms/walk-confirmation-history.md#oracle) reproduced a generation 3 grant for session 5 at tick 16 after a 5 → 10 → 5 round trip. The replacement record should have required generation 5.

The first replacement now stores the counter and a new [walker journal format](decisions.md#d-269--version-the-walker-journal-on-controller-replacement) in one save. The reader rejected a missing or zero counter, missing session, lower format with a positive counter and inconsistent door binding. Both replacement formats round-tripped byte for byte.

On 15 December 2026 two existing local Paris server builds (release SHA-256 prefix `07b03c408209759f`, debug `1dcf7575403f8798`) each attempted four transfers against temporary journals. Each build accepted the additive-field control in formats 2 and 3 and dropped the generation. Both rejected formats 4 and 5 before altering either the journal or the archived receipts. The door cases exercise journal binding only.

A running region that cannot parse the replacement format would stop participating. The check protects saved state but does not establish that both active regions can continue. Live replacement remains disabled.

### Live readers before the first replacement

The [walker coordinator](../knowledge/algorithms/walker-handoff.md#invariants) checks reader support in the transaction that would first write format 4 or 5. Each participant advertises its membership generation on opening and on its own durable updates. The source and destination must still hold their leases. An additional live member must also understand the format. A retired extra member does not block the switch.

The local two-region trial dropped B, reopened it and tested an announcement from the previous generation and a missing announcement. Neither allowed replacement. An ordinary save by A could not speak for B. A fresh save by B allowed the change. The journal and receipt history stayed byte-identical across each refused attempt, including the moving-door journal case. The latter checks stored bindings only.

Both previous Paris server binaries successfully requested the next ordinary transfer and erased the optional reader fields. Each time the attempted replacement waited. The two current coordinators completed the transfer at tick 19 in epoch 4 and renewed their own announcements. These experiments used the earlier administration command and simulated regional membership. They did not run two full servers of different versions or activate live controller replacement.

### Controller replacement at a completed walker tick

The journal binding now refuses to change controllers while a batch is sealed or after the operation has ended. The [replacement experiment](../knowledge/algorithms/walk-confirmation-history.md) prepares against one confirmed image after both regions finish the same tick. It compares the transfer, current memberships, controller, image and local walker again before the save. Only the successful save callback changes the local owner.

At tick 16 the fixture prepared a request. Sealing steps 1 through 4 at tick 17 prevented it from changing either the journal or the local owner. The original controller completed that tick. A new request waited for the mirror acknowledgement. The original request then failed because the image had advanced. After a fresh replacement the successor tried to reverse steps 3 and 4 and add 5 and 6. The walker matched the uninterrupted reference, executing the original 3 and 4 and retaining only 5 and 6. Both separate and folded acknowledgement configurations passed.

A restarted peer, a locally advanced clock, a regional transfer and a 7 → 11 → 7 controller sequence each invalidated an outstanding request. In the three-client replay the binding at tick 39 now comes from the coordinator transaction. The experiment supplies the admitted successor. It does not expose a live command or prove recovery across a failure between the journal save and local owner update.

### Recovery at the controller save boundary

The [recovery trial](../knowledge/algorithms/walk-confirmation-history.md#oracle) exercised separate and folded confirmations on temporary journals. At tick 17 the original controller had executed commands 1 and 2, with 3 and 4 pending. Blocking the temporary file path prevented the save. The journal and local owner stayed unchanged, the successor had no grant, and retrying the same request after removing the obstruction advanced the controller generation exactly once.

A child process then exited inside the successful save callback while it still held the transaction. The journal named session 10 and the local walker still belonged to session 7. Both regional leases disappeared with the process. In each acknowledgement mode the parent ran the actual startup systems with A first and B first. All four recoveries ended the operation at tick 17. The actor was absent at tick 18, the sealed batch slot stayed empty and the confirmed checkpoint and archived receipts were byte-identical across recovery. The optional proof could not reopen.

The experiment covers a process exit after directory synchronization.

### Surviving mirror after home exit

The parent kept B running with the tick 17 replica and no local owner while A exited after saving the change from session 7 to 10. The first run exposed a gap between the exit and B's next update. The experimental confirmation reader could still issue a proof from the journal. Both the reader and the dispatch check now require a live home lease under the journal lock. A separate regression releases the lease while retaining the journal mark and checks that a previously prepared proof cannot be sent.

For both inline and independent peers, A stayed down, registered a new generation, or completed startup before B advanced. Startup ended the operation at tick 17 when it ran first. Otherwise B ended it at tick 18. In all six schedules B withdrew the replica by tick 18 and the confirmed checkpoint stayed byte-identical.

The [outbox trial](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) injected the recorded retirement for each schedule into both queue modes, with either controller's grant and with feedback pending or prepared. No private write committed in these 48 cases. This initial trial supplied retirement directly.

### Regional retirement delivery

The [dispatch fixture](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) now carries each of the 48 cases over both an in-process link and loopback TCP. A dedicated receiver consumes a test-only verdict inside addressed reliable State. The public router receives only the ordinary pose. Staging a new candidate closes the private write until the receiver confirms that exact actor, session, generation and tick. A prepared copy may wait outside the slot. The synchronous commit checks the verdict under the same lock as revocation.

Each of the 96 combinations first receives a stale positive reply. Four continuations then exercise immediate retirement, expiry followed by a late positive reply and retirement, channel closure, and a matching positive control. The expiry interval of five milliseconds is a test parameter. Expiry and disconnection invalidate the local grant even without a retirement. The 96 positive controls each wrote once. The other 288 cases produced no private write.

The sender still constructs verdicts from recorded decisions and synthetic positive controls. A positive reply can be in flight when the home exits. This experiment provides no guarantee against an exit after approval and before commit. No public schema or live private route is enabled.

### Live home approval at gateway commit

The [same-host trial](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) starts a separate Paris world test process. After the return home it executes two of four commands and finishes the peer tick. The eligible callback under the journal transaction supplies the tick 17 grant for actor 2, session 7, generation 3. A pipe pauses this writer while the gateway pins the approved file. The regional test sender forwards the resulting grant over an in-process or loopback TCP link. The pose and private payload are synthetic.

For each link the gateway consumes the positive verdict either before or after a controlled event. The event leaves the home running, exits the process with code 73, saves a change to session 10, or holds the transaction exclusively. The shared-journal gate obtains a nonblocking shared transaction inside the final synchronous commit. It compares device and inode against the open file and checks that the home lease remains held. The four unchanged cases each write once. The twelve interrupted cases discard even a prepared copy. Every case retries the copy.

This relies on atomic file replacement and local access to the journal. Even an unrelated save can suppress feedback. The process may exit after the final lease check. The transaction orders cooperating writers through handoff, with no guarantee of subsequent delivery. A live implementation would need to capture the file identity during approval without pausing the writer or exposing local paths to the client.

### Journal version captured at dispatch

The [revised trial](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) computes SHA-256 over the saved journal inside the eligible dispatch callback. The version travels with the grant on the dedicated regional test link. An unversioned positive reply cannot release a shared-journal sample. The gateway no longer opens the approved file to pin it. In one schedule the home advances to tick 18 before even reporting its tick 17 approval.

Each trial reads the public pose on an in-memory WebSocket before resuming the private write. The two regional links, two verdict orders and two private handoffs (synchronous callback and WebSocket) exercise seven schedules each. All 56 public poses arrived unchanged. The live and byte-identical rewrite controls produced 16 private writes in total. Exit, replacement, transaction contention and the two tick 18 saves suppressed the remaining 40. Repeating the private handoff produced no duplicates.

The experiment delays the private handoff explicitly. The journal check still reads and hashes the entire record synchronously while holding the slot and transaction. A mismatch or busy transaction disables the grant even when the controller is unchanged. The test only covers one private sample per process and uses synthetic pose and feedback bytes.

### Consecutive approvals after a skipped sample

The [same-host fixture](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) now consumes a verdict once, streams the file through SHA-256 on a blocking worker and retains the verified descriptor for that actor, grant and tick. The worker holds neither the slot nor the journal transaction while reading. Commit tries a shared transaction, compares the current device and inode with the descriptor, and checks the lease. A rename after verification invalidates even a byte-identical save. The writer must use atomic replacement. Metadata checks still run synchronously.

A busy transaction or obsolete file consumes the sample. The next tick needs its own positive verdict. The unchanged, busy, early advance and late advance schedules each continued through ticks 18 and 19 in the same Paris process. The applied sequence progressed from 2 to 4 to 6 with two pending commands each time. The gateway rejected both the tick 17 verdict and a prepared copy when replayed against the later samples.

Across 32 continuing schedules the worker paused before file access 64 times. Each pause admitted an exclusive writer transaction and the same socket received its public frame. The 24 schedules recovering from contention or a stale tick delivered both following private frames. The eight unchanged controls delivered tick 18 and revoked the grant during the tick 19 read. No late result reinstated it. In total 56 of the 64 later private frames committed once, with no duplicates.

The trial uses a shared filesystem and synthetic payloads. It exercises controlled interleavings with one outstanding worker per trial. It does not bound the number of readers under sustained load.

### Live Paris poses through queue recovery

The [dispatch trial](../knowledge/algorithms/walk-advisory-dispatch.md#oracle) now checks the public WalkPose against the saved Paris checkpoint and encodes the private queue from that checkpoint inside the eligible callback. Its verdict binds the journal hash to a hash of the component type, pose length, pose bytes and private bytes. Changing either payload prevented verification in the unchanged-home controls. The synchronous commit also checks the prepared copy against the staged payload.

The [sender replay](../knowledge/oracles/walk-private-feedback.md#computation) consumes 28 WebSocket schedules. The Rust receiver checks the full public frame and extracts the committed private component from the received binary frame. Across 84 public poses, 48 private samples reached the sender. Each of the 12 recovery schedules executed the outstanding commands 7 and 8 at tick 20, produced an empty queue, rejected the held tick 19 copy and sent only the public pose. At tick 21 Paris had executed command 10 and admitted through 12. The sender retained the remaining pair. Substituting a tick 19 sample at tick 21 in a separate negative replay left the cursor unset and failed the expected-tail check.

The JavaScript check runs WalkPrediction in Node with a stub movement adapter. Paris performs the movement simulation. The WebSocket uses an in-memory stream and the sender reads receipts after the trial. A connected browser has yet to drive these steps or receive the live updates.

### Chromium to Paris over loopback WebSocket

The [browser trial](../knowledge/oracles/walk-browser-loopback.md) ran four visits in an isolated loopback namespace. Chromium sent numbered WalkSteps using WalkPrediction and SDK Session.sendIntent. The server routed each Intent over the selected regional link and passed its component bytes to a separate Paris world test process. Paris sealed each packet, simulated two steps and compared the confirmed checkpoint with an independent walker receiving the same commands. The private verdict and public pose returned over the regional link. The browser received binary WebSocket frames and reconciled before sending the next packet.

Both directions ran over both in-process and TCP links. For a given direction the five input packets and Paris samples matched byte for byte. Starting at x = 0.15 m, the two trajectories reached x = 0.24333 m and x = 0.05667 m respectively. Each browser received five public poses with applied sequences 2, 4, 6, 8 and 10. Transaction contention suppressed the first private sample. The next two reported tails 6 and 8. The queue drained at tick 20 and refilled with tail 12 at tick 21.

This is a test-only bootstrap with a fixed session, explicit tick boundaries and a stub browser movement adapter. Paris performs the movement simulation. No public protocol, credential flow or visit defaults changed.

### Browser progression on public poses

The [eight-visit loopback trial](../knowledge/oracles/walk-browser-loopback.md) removed the text tick barriers. At each of ticks 17 through 20, the server received the next Intent before reading the private verdict. Chromium reconciled all 40 public poses. For each direction the commands, poses and private payloads matched across both links and both callback schedules.

The WebSocket stayed ordered. Four visits consumed each optional sample immediately. In the other four Chromium deferred the tick 19 callback until the queue drained at tick 20. It deferred the tick 21 callback until after the permission leave. Paris had saved the controller change from session 7 to 10 at generation 4, preserved the checkpoint and refused the old grant. The spatial fixture supplied the permission leave. The second delayed sample still matched the applied sequence and queue length when the browser rejected it. All eight delayed callbacks left the retained inputs and execution cursor untouched.

The sender still uses a test-specific descriptor bootstrap and component decoder. The trial measures ordering with a pose-driven sender. It does not measure continuous timer pacing or rendering.

### Shared browser adapter on loopback

The [Chromium trial](../knowledge/oracles/walk-browser-loopback.md) now uses the shared visit adapter and its SDK World. The browser sends the ordinary Hello. The test server returns a binary Welcome with the Paris schema bundle, two test component types and a fixed fixture identity. The world entity supplies the manifest digest. The actor entry supplies the checkpoint controller and initial pose. The browser has no separate packet decoder. The two optional schemas are shared with the offline listener test.

The eight visits preserved the applied sequence and the delayed callback behavior. After the home replaced the controller, the test server delivered a permission leave and then removed the actor's controller component from the former player's replica. The visit cleared its grant and refused a further send. The server observed the SDK's normal Goodbye followed by WebSocket closure. Browser receipts reached the runner over a separate local HTTP endpoint.

Ten negative Welcome cases exercised the [walking-only admission rule](decisions.md#d-271--allow-an-explicitly-paired-walking-visit-without-another-interaction). The trial still uses an assigned test identity, scripted permission withdrawal and a stub browser movement adapter. It does not exercise a live issuer or a replacement browser controlling the same actor.

### Two browser sessions across controller replacement

The [loopback trial](../knowledge/oracles/walk-browser-loopback.md) kept two SDK connections on one Chromium page through the saved change from session 7 to 10. Both received identical public pose bytes at ticks 17 through 24 in all eight runs. Private samples reached session 7 only at ticks 18, 19 and 21 and session 10 only at ticks 22 and 23. The former controller could still watch the actor and its local send failed.

The successor knew that step 10 had executed. It sent backward steps starting at 11 while Paris already held forward steps 11 and 12. The resulting checkpoints matched a reference walker given only the new suffix starting at 13. Applied sequences advanced through 12, 14 and 16. The server scripted the replica changes. The test does not measure the visual correction when local prediction disagrees with the inherited steps.

### Prediction after a conflicting retry

The [eight loopback runs](../knowledge/oracles/walk-browser-loopback.md) now use separate Rapier walkers on a flat test road. At step 12 the original controller predicted the confirmed z coordinate within 0.001 mm. Its three-dimensional error was 6.14–6.17 mm. The successor predicted 93.33 mm too far along positive z. This matches the relative travel of two opposing 1.4 m/s inputs over two 60 Hz steps.

Replaying steps 13 and 14 changed the successor's predicted z by 92.25–93.33 mm. The displayed point stayed continuous at each acknowledgement. The remaining distance to the current prediction fell to 75.55–76.41 mm after one synthetic frame and 0.766–0.776 mm after 24 frames (400 ms). The entire trace matched across both links and callback schedules for each direction. These measurements exercise the display function with a fixed time step. They do not measure screen presentation latency or movement near a wall.

### Display resets with inherited commands

The [Chromium replay](../knowledge/oracles/walk-browser-loopback.md#longer-inherited-queues) used six saved Paris histories after a controller change. The largest began with two packets of 24 steps and executed two before replacement. Paris retained the original forward commands through every backward retry. The private dispatch stayed ineligible until the last inherited step executed.

Each opposing step contributes about 46.67 mm of separation. Without intervening display time the accumulated offset reached 980 mm after 21 steps and exceeded the one-metre reset threshold at 22. For a burst of 46 commands, reconciliation reset the offset twice, after 22 and 44 steps, by about 1.027 m each time. With only the final acknowledgement the displayed point jumped 2.147 m once. Both burst resets can happen before a single frame is shown.

With two 60 Hz display intervals between 30 Hz updates, the peak retained offset was 283.13 mm across all six lengths and there were no resets. These are synthetic schedules on flat ground. The live two-session trial still uses two inherited commands. The display threshold and production sender remain unchanged.

### Live display pause at the 22-step boundary

Four additional [two-session runs](../knowledge/oracles/walk-browser-loopback.md#live-boundary-at-22-steps) crossed both regional links and both private callback schedules. Session 7 sent 24 forward commands at tick 21. Session 10 retried the 22 outstanding commands backwards. Both sockets received identical public positions through tick 32. No private sample reached the successor. Each saved checkpoint matched a reference using the original forward commands.

For each run two independent Rapier predictions received the same public poses and produced equal positions at every acknowledgement. One updated its display on each Chromium animation frame. The other skipped display updates until the queue drained. In the measured run the continuous path advanced at most 41.63 mm per frame over 37–38 intervals. The paused path moved 1.02559 m at once after 617–667 ms. The result held with immediate and delayed private callbacks. Frame intervals depend on the host.

This isolates display cadence given an already predicted reverse batch. The fixture injects all 22 commands before sending. Whether the production sender can accumulate that lead during a replacement remains open. The measured points are the output of the display function, with no camera or pixel measurements.

### Timed reverse inputs during replacement

The [timed Chromium trial](../knowledge/oracles/walk-browser-loopback.md#timed-inputs-and-delayed-public-delivery) offered one command per 60 Hz interval on both sides of replacement. The test deliberately collected 24 forward offers over about 400 ms before advancing Paris by one tick. That intake pause left 22 inherited commands. The successor used the default visit sender for 22 reverse inputs over 367–368 ms. Each subsequent tick consumed two offers. The former controller continued to receive public poses throughout.

The following paired run varied the WebSocket setting independently of the in-process and TCP regional links. Each row covers one run per link. The last column measures the largest movement between successive calls to the display function on animation frames.

| Successor public delivery | WebSocket TCP_NODELAY | Peak pending commands | Display intervals between first and last successor ACK | Largest frame movement |
|---|---|---:|---:|---:|
| Prompt | Off | 2–3 | 20–21 | 50.3–50.9 mm |
| Prompt | On | 3 | 20 | 50.8–51.0 mm |
| Held until tick 32 | Off | 22 | 3 | 177.7–178.7 mm |
| Held until tick 32 | On | 22 | 0–1 | 1,008.8–1,025.6 mm |

The delayed runs reached 22 outstanding commands with the display running. In this pair of trials only the two tightly grouped bursts reset the display offset. A parallel capsule seeing just the final delayed acknowledgement reset by 1,025.6 mm on both links with either setting. All authoritative checkpoints matched the retained forward commands, and the successor received no private queue samples.

The sample is too small to recommend a socket setting. Timing depends on the host. The fixture imposes an intake pause and a separate public delivery delay. It establishes reachability under those conditions. Whether the independently clocked gateway and Paris schedule can build this inherited queue under load remains open.

### Independent intake and public delivery clocks

The [independent clock trial](../knowledge/oracles/walk-browser-loopback.md#independently-clocked-intake) closed a gateway batch every 1/30 s and advanced Paris even on empty batches. Chromium accumulated steps at 60 Hz with the visit timer's 100 ms cap and one send per wakeup with due input. It produced 24 steps in 22–24 packets over 400–411 ms. Each of the four conditions ran on both the in-process and TCP regional links. Replacement followed the first save admitting step 24.

| Input intake | Public delivery | Peak browser pending | Executed at replacement | Inherited by session 10 |
|---|---|---:|---:|---:|
| Each tick | Each change | 4 | 24 | 0 |
| Each tick | Held until replacement | 24 | 24 | 0 |
| Held until step 24 | Each change | 24 | 2 | 22 |
| Held until step 24 | Held until replacement | 24 | 2 | 22 |

The browser could have 24 outstanding commands while the saved queue was empty. Holding public updates alone produced no inherited steps in this run. Holding inputs before intake delivered the full batch together. Paris spent two commands on the release tick and carried 22 through the controller change. All eight histories advanced through 14 ticks, including startup, and replacement preserved the last confirmed image.

This is a local timing observation. The trial uses a separate Paris process driven by gateway deadlines and a scripted cutoff. It does not establish how often such a delay occurs in service. The regular intake depth can vary with timer phase. The measured distinction is between input already received by the gateway and input admitted to the simulator.

### Intake duration and replacement time

In the [controlled intake replay](../knowledge/oracles/walk-browser-loopback.md#intake-duration-and-replacement-time), the first display reset occurred with 24 forward steps generated before the intake tick. At 60 Hz that is 400 ms from the start of input, or about 383 ms between the first and last generated steps. Paris executed two and preserved 22 across replacement. The successor predicted the opposite direction and received one final pose. The 23-step control reached 980 mm without resetting. The 24-step case jumped 1,026.68 mm. This is a threshold for this input and delivery schedule, not a minimum network delay.

All 78 histories matched the default sender's packet boundaries and the saved Paris queue. Sixteen produced a reset. After generation of 24 steps, delaying replacement by one more 30 Hz tick gave the following results.

| First player's action after intake | Pending at replacement | Forward steps | Successor error | Display reset |
|---|---:|---:|---:|---|
| Continue walking | 22 | 22 | 1,026.66 mm | Yes |
| Release the key and send neutral steps | 22 | 20 | 980.00 mm | No |
| Stop sending | 20 | 20 | 933.33 mm | No |

With continued walking the reset persisted through the last tested offset of 12 ticks. After 30 steps had accumulated the default sender offered only the first 24. Six local steps remained outside the saved queue. Releasing the key then still produced a reset one tick later as the next two previously generated forward steps entered the queue. At four ticks the error had fallen to 979.28 mm. Counting pending commands alone cannot predict a display reset.

In the accompanying live clock run, delaying only public delivery left zero or two inherited steps depending on the link and timer phase. The earlier zero on both links was a single observation. Holding the inputs still left 22 on both links.

### Bounded display after replacement

The [display experiment](../knowledge/oracles/walk-browser-loopback.md#display-response-at-replacement) saves the position reached after 8 or 20 pending steps and keeps it as a temporary display target. Both windows expire at the initial public sequence plus 22. This uses the maximum inherited depth from the default single-packet intake trial. The actual depth stays private. Full physics and numbered offers matched the ordinary sender in all 78 controlled histories.

| Display target | Immediate resets in 78 histories | Largest synthetic 60 Hz frame movement with the bounded target | Stationary frames with 22 matching steps before the first ACK | Peak lag on that matched path |
|---|---:|---:|---:|---:|
| Full | 16 | — | 0 | 0 |
| First 8 pending steps | 0 | 126.89 mm | 14 | 326.66 mm |
| First 20 pending steps | 0 | 177.65 mm | 2 | 46.67 mm |

With matching poses every two steps both windows followed the ordinary display exactly. In the live visits starting with empty queues, prompt intake and delivery also gave zero additional displacement. When the first 24 steps went unacknowledged, the 20-step target fell 93.33 mm behind, compared with 373.33 mm for eight. These are differences between display functions sampled at step boundaries. Neither is a measurement of pixel presentation.

The 20-step window preserves more initial response, but can still move almost 18 cm in one frame. The trial uses a flat road and a single final acknowledgement for inherited steps. It does not cover collision near a corner, longer two-packet histories or a real rendering stall. The option remains experimental and no production visit selects it.

### Live comparison of the 20-step display window

The [paired Chromium trial](../knowledge/oracles/walk-browser-loopback.md#live-display-comparison) used the same animation timestamps, live inputs and public acknowledgements for two independent capsules. The bounded sender drove the successor's SDK connection. The default sender agreed on every packet. Physical endpoints agreed throughout. Each row covers the in-process and TCP regional links with one sample per link and setting.

| Public delivery | WebSocket TCP_NODELAY | Largest full frame | Largest bounded frame | Stationary frames with new input, full / bounded |
|---|---|---:|---:|---:|
| Prompt | Off | 50.91–51.04 mm | 50.91–51.04 mm | 0 / 0 |
| Prompt | On | 50.86–50.88 mm | 50.86–50.88 mm | 0 / 0 |
| Held | Off | 178.69 mm | 174.03 mm | 0 / 2 |
| Held | On | 1,008.84–1,025.59 mm | 176.27–177.77 mm | 0 / 2 |

The four prompt comparisons had identical display points. The held runs produced two stationary frames with the 20-step limit. Both displays converged to within 1 mm after a further 600 ms. The two full-window resets coincided with zero or one display interval inside the acknowledgement burst. A different host schedule could group the poses differently.

The eight preloaded pause controls exposed a separate failure. The bounded display was continuous at each acknowledgement, yet its first update after a 650–733 ms pause travelled 978.52–978.78 mm. The ordinary display travelled 1,025.59 mm. The exponential correction applied nearly the whole accumulated offset on resumption. The application kept receiving poses while display updates were suspended. These measurements cover the display function, not rendered pixels. Keep the candidate opt-in pending a resumption test.

### Limiting the resumed correction

The [resumption trial](../knowledge/oracles/walk-browser-loopback.md#resuming-a-paused-display) compared two 20-step targets in the same live visits. The experimental limit of 180 mm per frame is close to the ordinary first correction for a 980 mm offset at 60 Hz. It scales only the correction vector. Physical motion, acknowledgements, numbered sends and the existing reset above one metre remain unchanged.

Across eight paused runs, display updates stopped for 650–717 ms. Ordinary decay moved 978.52–978.74 mm at resumption and immediately reached less than 1 mm error. With the limit the first update moved 180 mm, leaving 798.92 mm. The residual fell below 1 mm after another 34 frames, or 566.6–566.7 ms. The two regional links and both WebSocket settings produced the same first movement.

All four prompt timed trials produced identical display points across full prediction and both 20-step targets. In three of four delayed trials the correction limit made no further difference to the 20-step target. In the fourth, a 33.3 ms frame coincided with a correction of 263.91 mm. The limited display moved 180 mm. Both 20-step variants still had two stationary frames with new input in each delayed trial.

This experiment exchanges first-frame movement for temporary visual separation from the physical position. The live pause controls finished their inputs before resumption. Verify movement during recovery and clearance near obstacles before considering any production activation.

### Clearance during display recovery

The [moving recovery trial](../knowledge/oracles/walk-browser-loopback.md#clearance-while-moving-again) used a saved Paris reversal and two local Rapier scenes. The physical capsule was already past the corner when the display resumed. Moving sideways during decay carried the old visual offset into the obstacle. Limiting the amount of correction alone did not prevent that crossing.

| Fixture | Runs | Unswept display penetrations | Worst unswept clearance | Minimum swept clearance | Minimum physical clearance |
|---|---:|---:|---:|---:|---:|
| Straight wall | 9 | 0 | 6.35 mm | 6.35 mm | 6.36 mm |
| Outside corner | 9 | 7 | −134.33 mm | 3.25 mm | 80.00 mm |

The candidate checks the straight path from the previous displayed point. At a hit it compares a shortened step and a separately swept tangent. All 18 paired runs retained the same physical positions and sends. The largest frame movement including new input was 180.07 mm. The residual was below 0.01 mm after one second. The ordinary live replacement checks also passed on the flat road with the sweep enabled for the correction-limited candidate.

These fixtures use synthetic display intervals, static walls and no more acknowledgements during the 42 new inputs. They do not establish clearance for moving panels or sloped ground. The production visit still uses ordinary prediction.

### Public poses during corner recovery

Continue the 22-step replacement on a Paris grid with the outside corner removed from walkable space. After sequence 24, advance the same actor by two inputs per tick for 21 ticks. Compare each public pose with the saved position. Replay these poses in Chromium at the same three display rates and three movement delays as above. Deliver a group one input after its last confirmed step, then flush the remainder at step 42.

| Delivery | Poses received | Peak pending | Inputs replayed | Minimum swept clearance | Maximum error after 1 s |
|---|---:|---:|---:|---:|---:|
| Each tick | 21 | 3 | 20 | 3.25 mm | 0.417 mm |
| Four ticks together | 21 | 9 | 80 | 3.34 mm | 0.413 mm |
| Eight ticks together | 21 | 17 | 148 | 3.25 mm | 0.415 mm |
| Latest of eight | 3 | 17 | 2 | 3.25 mm | 0.415 mm |

The unswept display crossed the corner in seven of nine runs per schedule. All 36 swept paths cleared it. Each pair produced identical numbered offers and physical substeps, including replay. The queue emptied at sequence 66 in every case. The largest immediate display displacement on acknowledgement was below 0.001 mm.

The browser controls delivery timing here. Paris consumes each pair once. The next check is to drive the corner with the actual repeated prefixes through the live gateway and record which poses reach the browser.

### Live corner with repeated prefixes

The four preloaded replacements now continue through the corner on the same pair of SDK connections. Shift the grid and both Rapier walls by four strides to account for the original lateral motion. The successor sends each growing prefix through WebSocket. Paris seals pairs in arrival order and compares the saved checkpoint to a walker receiving only fresh inputs. Both sessions received identical public pose bytes through tick 53, applied sequence 74. No successor private samples were needed. The delayed schedule releases groups of four public poses to the successor and flushes the last pose separately.

The [loopback oracle](../knowledge/oracles/walk-browser-loopback.md#live-corner-after-replacement) recorded the following two runs. TCP_NODELAY refers to the WebSocket server socket, independently of the regional link. Counts cover the 42 new inputs after the inherited queue drained.

| TCP_NODELAY | Regional link | Delivery | Peak pending | Replayed movements | Unswept minimum (mm) | Swept minimum (mm) |
|---|---|---|---:|---:|---:|---:|
| Off | In process | Prompt | 4 | 12 | −111.18 | 3.20 |
| Off | TCP | Prompt | 5 | 25 | −111.13 | 3.71 |
| Off | In process | Grouped | 9 | 85 | −89.42 | 3.14 |
| Off | TCP | Grouped | 10 | 92 | −111.18 | 3.05 |
| On | In process | Prompt | 6 | 49 | −105.91 | 3.06 |
| On | TCP | Prompt | 7 | 48 | −105.91 | 4.87 |
| On | In process | Grouped | 10 | 87 | −105.91 | 7.66 |
| On | TCP | Grouped | 11 | 90 | −105.91 | 3.41 |

All eight trials cleared the corner with the display sweep. Each control crossed the wall. The two capsules agreed on every physical movement including replay. No frame waited for space in the 24-input window. Final display error fell below 1 mm within 917 ms of resumption. Scheduling affects these counts. An earlier default run reached 19 pending inputs and 207 replayed movements on the grouped in-process link.

The fixture knows the inherited tail is 32. The ordinary visit cannot infer that tail from the public pose. Before enabling the option, test a window based only on what the incoming client observes. Include ordinary grants and short queues to measure the cost of unnecessary display delay.

### Recovery from observed public positions

The [observed recovery trial](../knowledge/oracles/walk-browser-loopback.md#observed-recovery) starts full prediction with the first public pose. Neither the inherited tail nor a replacement flag is supplied. For the first 48 confirmed inputs, a discrepancy consistent with flat walking can trigger a swept correction limited to 180 mm per frame. The usual one-metre reset still applies to implausible movement. The [eligibility checks](../knowledge/algorithms/walk-handoff-display.md#observed-recovery) are local to the display.

With a fresh controller at sequence zero all eight clocked visits showed zero added lag, including held prefixes of 24. Across six recorded Paris queues, two directions and three delivery schedules, all 36 comparisons preserved numbered sends and physical endpoints. No moving frame stalled. The 18 matched paths had identical displays. For opposing commands the largest displacement at reconciliation was below 0.001 mm. The separation from the physical endpoint is a different measure.

| Opposed commands | Peak separation with only the final pose | Frames to below 1 mm at 60 Hz |
|---:|---:|---:|
| 2 | 94 mm | 23 |
| 20 | 933 mm | 35 |
| 21 | 980 mm | 35 |
| 22 | 1,027 mm | 35 |
| 24 | 1,120 mm | 36 |
| 46 | 2,147 mm | 41 |

The 46-step reversal leaves the view over two metres from the physical walker. With prompt poses the largest separation among all six opposing paths was 284 mm. The 180 mm correction bound applies to each display update and excludes movement from fresh input.

The live corner ran on both regional links with prompt and grouped receipts, with TCP_NODELAY off and on. Both displays used full prediction and observed correction. Only the candidate cast its display shape. All eight controls crossed the wall. The candidate kept at least 3.10 mm clearance and reached less than 1 mm residual within 917 ms. Both sockets agreed through sequence 74. These are isolated loopback measurements on a fixed corner. The page and Worker expose `walk-recovery=observed` as an experiment. A moving door can separate the delayed view and the confirmed walker. Test that case before changing defaults.

### Grenelle door during display recovery

The [mapped door test](../worlds/ville-paris/visit/route/worker.md#display-recovery-at-the-door) exposed two paths through a closed leaf. The display cast queried only Rapier, while the leaf uses the Paris WebAssembly contact solver. After adding a panel query, a matching confirmation 40 steps into continued walking still triggered a 2.33 m reset when the held display exceeded the initial history bound.

The display now checks the selected segment against the current leaf with a 3 mm margin. Confirmations matching the predicted endpoint within 2 mm can preserve an existing sweep when the offset is already large. A half-millimetre refinement at the same sequence also kept the view on the near side. Larger relocations retain the ordinary reset.

| Opposed steps | Further steps | Maximum separation while closed | Frames after opening to below 1 mm at 30 / 60 / 120 Hz |
|---:|---:|---:|---:|
| 22 | 0 | 0.839 m | 18 / 34 / 68 |
| 22 | 48 | 1.959 m | 24 / 40 / 76 |
| 46 | 0 | 1.399 m | 21 / 37 / 73 |
| 46 | 48 | 2.519 m | 27 / 44 / 79 |

Both directions gave the same frame counts. All 24 paths retained at least 2.99 mm of clearance and converged within 900 ms of reopening. The control without the door crossed the plane in every run. When closure itself overlapped the displayed capsule by 143 mm, both directions held position until reopening. These measurements use the actual Grenelle contact mesh with scripted poses and display intervals. A door that stays closed can indefinitely separate the view and walker. The option remains experimental.

### Door scope loss in Chromium

The [replicated door check](../knowledge/oracles/door-recovery.md) ran both crossing directions with the page predictor and the production walking Worker. A loopback Rust WebSocket fixture exchanged SDK messages with Chromium. It verified the walking packets ending at 34 and 58. The fixture scripted the door changes and opposite public endpoint using the mapped Grenelle threshold. It did not simulate a second region or inspect rendered pixels.

On re-entry the page initially reported open revision 1 after closed revision 2, even though collision still treated the panel as unknown. The page now checks the same revision, owner epoch and open flag as the collision replica. Losing scope hides the door while preserving its last accepted version for that entity. The Worker records that version even before the mesh is ready. A replacement entity can start at revision zero.

| Predictor | Direction along door normal | Clearance at scope loss | Time to within 1 mm after opening |
|---|---:|---:|---:|
| Page | −1 | 3.001 mm | 615 ms |
| Page | +1 | 2.997 mm | 615 ms |
| Worker | −1 | 3.001 mm | 616 ms |
| Worker | +1 | 2.997 mm | 616 ms |

The display stopped 325.5 mm from the closed plane and the confirmed walker was 1.12 m beyond it. All four displayed positions held through the obsolete snapshot. The current closed snapshot restored the hinge, and revision 3 opened it. The times are one run with browser animation timestamps. They do not establish a performance difference between the page and Worker.

### Replaying a receipt during the recipient refresh (D-361)

A workspace run ended request 415 with the recipient still at zero
points and revision zero. The same executable passed five isolated
reruns. There was no lock trace from the failure. The action lookup
used an exclusive lock even for a request with an existing receipt.
If the recipient's periodic refresh overlapped this lookup it could
defer reading the previous hit for another tick.

The [reader comparison](../knowledge/algorithms/paris-tag-history.md#contention-on-a-repeated-action)
reproduced exclusion deterministically. Keep the original deadline
and score assertion. The revised Linux test holds a shared guard
during request 415. Reproduce with the [presence replay commands](../knowledge/oracles/tag-live-age.md)
and an empty output directory per trial. Alternate five runs with
OSAGE_ID_TEST_MANIFEST unset and five with the 100 m bridge manifest
`27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`.
Run the store controls separately with
`cargo test -p osage-world-paris --lib tag::store::tests`.

All ten SDK runs rejected the view from tick 107 at tick 113 during
the peer pause. Request 414 used tick 114 and credited the intended
recipient at tick 115. Requests 412, 413 and 415 replayed the same
rejection with no further geometry lookup. At tick 116 the recipient
had one point and revision one. Both journal snapshots and both
regional logs were checked in each run. These controlled local trials
establish read compatibility. They do not determine the original
scheduler interleaving or measure S5 latency under writer load.
