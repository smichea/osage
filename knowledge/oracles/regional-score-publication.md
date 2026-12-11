---
type: Attested Computation
title: Regional score publication
description: Measures when the two sporting gateways enqueue a committed score and when each public SDK connection reads it.
status: draft
tags: [oracle, replication, transport, gateway]
runtime: shell
parameters:
  - { name: cell, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-tag-publication.py
  receipt: [trace_sha256, transport, summary, rows, rejected_enqueues]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-tag-wire.py
generated: { by: "codex/gpt-6", at: "2026-12-11T12:06:12Z" }
---

# Computation

Run the regional tag wire probe with a Grenelle manifest, server, development credential issuer and output directory. Pass `--regional --bridge-100m --score-publication-trace --quic-trace --score-background-players 4 --score-rounds 96` to collect 48 ordinary points and one lost-reply control per transport. The report includes the first successful publication on each gateway, and the publication and first typed score read on each measured session. Inspect the underlying rows in `score-publication.json`. Rebuild the report from a transport directory using `python3 worlds/ville-paris/check-tag-publication.py CELL`.

Both gateways select the reliable `paris.tag_player/1` type from their negotiated schema. The router fingerprints the component from `EntityEnter` or `ComponentChanged`, timestamps both sides of the public FIFO send and records whether it succeeded. The analysis joins the original region, actor, sequence and durable revision to the receiving session, entity and component digest. The disclosed interval after enqueue includes gateway buffering, transport, browser scheduling and application to the SDK world. A reconnected session can first observe the score through a later snapshot.

The reciprocal clocks share one Linux host. The oracle expands the browser's millisecond bounds and retains all readers that could have finished last. Ordinary revisions and the recovered point have separate rows. TCP's quiet predicate covers the namespace from submission through all three reads. QUIC checks each original connection from commit to its own read. The audit rebuilds the score timings from the server logs and SDK capture, and recomputes traced QUIC classifications from NetLog and Quinn. A changed intermediate receipt, a missing match or an impossible timestamp fails verification. Rejected FIFO sends remain visible.

Run the same bridge probe with `--score-stage-trace deferred` or `--score-stage-trace sync` in place of `--score-publication-trace` to join the B journal read, the actual local or mirrored ECS write, the region's broadcast offer, the gateway's receipt and each individual FIFO acceptance. Both modes use a single component fingerprint prepared before the router mutex. The deferred mode stores up to one timestamp pair per open session for a single dispatch and emits the batch after releasing the mutex. The synchronous control emits those per-session lines inside the mutex. The score file still synchronizes its data and directory before the original commit timestamp.

`python3 worlds/ville-paris/check-tag-stages.py CELL MODE` rebuilds the causal chain from the raw files. The audit checks contiguous dispatch identifiers, the exact original recipient roster, one enqueue per session, the order of all measured boundaries and one score read or failed lock attempt per released B tick. It reports the spread between the browser monotonic callback time and the wall-clock SDK bracket. The queue interval starts at the region's call to broadcast and ends at gateway recognition of that message. Scheduler wait, application processing and competing file-lock holders need separate attribution.

For a recorded regional WebTransport cell whose positive loss control failed, pass `--unconfirmed-quic` to the standalone stage or publication audit. The classifier must reproduce that exact failure from Quinn and NetLog before the audit emits raw timing rows. Those rows have an unknown quiet status and the summary omits the quiet group. The stage audit accepts `--both-readers` independently when both regions recorded their reads.

Periodic sporting refreshes now acquire a shared lock on the transaction file. Commit, action lookup and membership changes use their existing exclusive guards. Each read trace declares its lock mode. A trace without the field is interpreted as the older exclusive reader. The attribution audit permits simultaneous shared reads, and attributes a failed attempt to an overlapping reader only when their modes conflict and the failed attempt falls strictly inside the other region’s proven lock interval.

On a WebTransport-only stage run, add `--score-stream-trace` and `--quic-trace`. The writer timestamps dequeue and both edges of its successful write to the transport. Logical stream offset zero is the first byte of the server’s Welcome. The counter includes every server message sent reliably and each length prefix, including fallback from datagram delivery. The browser independently records the offsets of each decoded frame. The writer trace fingerprints the serialized frame and the chosen reliable component. Bind the socket to its region, admission window, session, UDP tuple, stream ID, Quinn handle and Chromium source before matching any byte ranges.

`python3 worlds/ville-paris/check-score-stream.py CELL` verifies the original control, score publications and intermediate receipts, then clips sender and receiver STREAM observations to each measured application frame. It preserves segments that straddle two frames, extra copies and all compatible sources of arriving bytes. The last byte of a message can arrive before an earlier hole is filled. The output records arrival of the complete frame and availability of the full contiguous prefix separately. Quinn timestamps STREAM construction. Chromium timestamps transport observation with integer-millisecond precision. The host-to-browser comparison uses a 3 ms guard. Neither timestamp measures transmission at the network interface.

For the same session and component bytes, [the browser audit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-score-browser.py) checks the read which completed the length-prefixed frame, protobuf decoding, listener entry, typed World read, DOM text update and first animation callback. It joins each observation to the exact application-stream interval and component digest from the transport audit. The monotonic timestamps have a common browser origin. The two integer wall-clock samples around World application carry a separate 3 ms cross-clock tolerance. The retained DOM output belongs to the wire probe. Its callback records a rendering opportunity for that revision. The rendered Paris route and its input controls have a [separate two-page oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sport.md). A superseded DOM update gets its own outcome and contributes no frame-latency sample.

The two accepted Grenelle/S5 runs at `bench/out/agent-roadmap/regional-score-receivers/{wt-1,wt-3}/webtransport/` each joined 435 observations. Three sockets saw 96 action revisions, 48 target hits and the one recovered target score. Each DOM update kept its revision through the first callback. For ordinary target hits, p95 from completed JS stream read to first animation callback was 1.7/3.5 ms on the shooter, 13.0/14.1 ms on the target and 15.3/14.1 ms on the observer. Listener entry to DOM update was at most 0.3 ms at p95 in these six samples. The text probe ends its measurement inside requestAnimationFrame, before presentation to the display. Rebuild these numbers with `python3 worlds/ville-paris/check-score-browser.py CELL` after validating `score-stream.json`.
