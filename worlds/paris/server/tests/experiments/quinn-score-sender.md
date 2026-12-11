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
