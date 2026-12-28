---
type: Algorithm
title: Independent component stream
description: Deliver selected absolute changes on a second reliable WebTransport stream while retaining the entity admission order.
resource: https://github.com/smichea/osage/blob/main/packages/sdk-ts/src/independent.ts
licence: MIT OR Apache-2.0
status: draft
tags: [protocol, replication, transport]
sources:
  - id: wire
    title: osage v0 session and replication protocol
    resource: https://github.com/smichea/osage/blob/main/spec/README.md
generated: { by: "OpenAI/Codex", at: "2026-12-11T14:20:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A completed reliable score can arrive behind a missing byte of an unrelated earlier update. A reader also needs the complete initial score and the correct entity after a leave and re-entry.

# Idea

Give selected changes an independent ordered prefix on the existing QUIC connection. Keep entity entry and leave on the original game stream. Use the ordinal of the entry to join the two streams within one session.[^wire]

# Method

The accepting writer counts all entity entries and remembers the latest entry ordinal per visible entity. Each selected update carries the entity, its entry ordinal, its full component value or removal, and a contiguous update sequence. The public score retains its world revision. The writer hands the update to a separately draining stream. The reader applies the entry snapshot, then releases updates already received for that entry. Changes that arrive after the corresponding leave are discarded. Reconnection rebuilds the admission map.

# Invariants

A reader cannot apply a future change before its snapshot, count the same ordinal twice, or replay an old admission after a new one. Loss on the independent stream delays later changes on that stream. Both streams share the connection’s congestion window. Full snapshots, unrelated events and unnegotiated readers keep their original delivery path. The transport makes no claim about the order of events on unrelated streams.

# Cost

The two endpoints retain one entry ordinal per visible entity on a negotiated connection. The sender limits queued and in-flight payloads to 4 MiB and the pending queue to 128 items. The reader bounds future-admission messages to 4 MiB including an accounting charge per item. Overload closes the connection. Unknown and volatile type names do not open a stream.

# Failure modes

If the new stream stops making progress, its queue can fill. The writer closes the connection on queue exhaustion or a stream failure. A change received on the original stream for a selected type, a skipped update sequence or an admission belonging to a different entity makes that session unusable. A disk or network trace must identify the stream before comparing byte offsets.

The optional gateway writer experiment lets a world classify absolute component bytes as the first or second record of one epoch and revision. Only two consecutive records for different entities on the negotiated stream can match. Any intervening entity admission, replacement snapshot or leave prevents the match. The writer first probes its own queue. If empty it requests a one-millisecond timeout. It sends a matching pair with one transport write containing the two original length-delimited records. On a mismatch the first is sent alone and the second remains first in line. On timeout or queue closure the last unpaired record is sent alone. The region and the other sessions keep their ordinary ordering. The wall-clock interval around gathering includes scheduling delays. This experiment has no transport or SDK capability of its own.

The regional grouping option uses the ordered discrete changes produced during one simulation tick. The gateway advertises the chosen family in the internal Join only when the reader has negotiated exactly that family on its independent stream. Ordinary readers keep their original replication order. For each opted-in session, the region filters the changes through its continuing visibility for that tick, then matches adjacent first and second values by epoch, revision and distinct entity. New admissions receive their usual snapshots. The region sends each complete pair in an addressed link message and immediately flushes each unmatched value as a single change at the end of the replication pass.

The gateway indexes the two halves separately in its scoped queue. A pending first half is released alone when a different delivery arrives or the session ends. A surviving second half can also travel alone. The independent writer combines bytes only after the two authorized deliveries are present and the two admissions, publication roles and production tick still agree. The reader sees the original framing and ordinals. The writer does not start a gathering timer. The cost can include the remainder of the producer's replication pass and per-selected-session visibility checks. [Region link](/modules/region-link.md)

# Alternatives

Single-stream delivery preserves total reliable ordering and avoids a second stream. The optional suffix encoding reduces repeated component bytes on that stream. Enqueuing a score ahead of unrelated application messages leaves previously accepted stream bytes in place.

# Oracle

The live server test connects a WebTransport reader offering both encodings, an ordinary WebTransport client and a WebSocket client. It checks exact values, negotiation and ordinals over two admissions of the same ID. The SDK test exercises early arrival, duplicate suppression, re-entry, reconnect, stale data and malformed deliveries. [Server test](https://github.com/smichea/osage/blob/main/crates/osage-server/tests/independent_component.rs) · [SDK test](https://github.com/smichea/osage/blob/main/packages/sdk-ts/test/independent.test.ts)

For a negotiated Grenelle cell, run `python3 worlds/ville-paris/check-score-channel-gaps.py CELL` after producing `score-channel.json`. The audit matches the server and Chromium three-byte unidirectional preamble and verifies each subsequent score frame against the SDK's framed payload hash and decoded entity revision. It classifies the last missing bytes before the contiguous prefix reaches each target score. It also records the two writer call intervals and the observed Quinn construction and Chromium arrival ranges.

On both 48-hit trials A wrote the target update immediately before the shooter update for every hit. B wrote the shooter update immediately before the target for every hit. A had zero target-prefix waits in both runs. On B, 10 target scores per run waited for the complete shooter action frame at the same revision, totalling 202 and 200 bytes. B had already dequeued the second update before beginning the first write on 33 and 27 of the 48 hits. These events bound what the application writer knew. Packet loss, common packet boundaries and the effect of combining the two changes require separate evidence. [Score-pair diagnostic](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-score-channel-gaps.py)

# Reuse

Offer independent delivery only for complete component values that can be applied relative to an entity admission. An application that requires order relative to an action reply can continue using the default stream or use its own authoritative revision to join the observations.

[^wire]: [Independent reliable component stream contract](https://github.com/smichea/osage/blob/main/spec/README.md#optional-independent-reliable-component-stream).
