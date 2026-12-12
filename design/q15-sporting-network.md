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
