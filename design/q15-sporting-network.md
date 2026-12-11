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

Two earlier runs used the same course and server binary `d7a80fd5…` before the final startup validation. They reached the same 12/8/4 outcome split on each transport. WebSocket action p95 was 214.7 and 208.4 ms, with paired excess above the application echo of 98.1 ms in both. WebTransport action p95 was 112.9 and 141.4 ms, with corresponding paired excesses of 14.9 and 33.1 ms. The first run did not require a visibility transition before commit. All three pairs are short trials on one shared machine. A rendered pending effect, cross-region handoff and a mapped 100 m baseline require their own evidence.

The maintainer's raw files are `bench/out/agent-roadmap/s4-wire-verified/receipt.json` (SHA-256 `5070edffabbdb45e12ea9f635aa8bc158b3553e6bbd13d8e161093ebc5f01170`), `s4-wire-repeat/receipt.json` (`411dd3ce47a63c2de833ca5a6d65d7b60fab51ad905a648266ed5b5a8d13804d`) and `s4-wire/receipt.json` (`582eaa1e437d920c4e6a9201b93d51a5a9c80aa7f7f9efd3f0bc823c26c8ff70`) under the same parent directory.
