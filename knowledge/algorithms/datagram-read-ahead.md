---
type: Algorithm
title: Bounded WebTransport datagram read-ahead
description: Keep eight reads outstanding on a browser state lane and process their results in issue order.
resource: https://github.com/smichea/osage/blob/main/packages/sdk-ts/src/session.ts
licence: MIT OR Apache-2.0
status: draft
tags: [webtransport, datagrams, browser, replication]
sources:
  - id: courtyard
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Grenelle page recovery and reader timing
generated: { by: "OpenAI/Codex", at: "2026-12-13T09:49:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A busy page can receive a stale pose even when the gateway dequeued its state promptly. In a courtyard trial the browser requested some reads several seconds after the corresponding regional steps[^courtyard].

# Idea

Allow the transport to satisfy several pending requests while the application processes earlier datagrams. Keep the existing single consumer for decoding and event delivery.

# Method

Acquire a single default reader. Fill eight slots with read promises. Await the oldest slot, issue its replacement, deliver the returned bytes and advance around the ring. Attach a rejection handler to each promise as soon as it is created. End the loop when the oldest result indicates closure or failure.

# Invariants

At most eight reads occupy the ring. Deliver results in issue order, even when later promises resolve first. Each result enters the ordinary datagram decoder once. Reliable messages, datagram sends and the default single-read loop are unchanged.

# Cost

Eight promises and at most eight waiting datagrams per reader. Each delivered datagram requires one replacement read. The option adds a promise reaction per read.

# Failure modes

Transport closure can reject every outstanding promise. All rejections are observed. Read-ahead can retain older packets for longer and cannot accelerate the page's rendering or decoding. The relative timing of stream and datagram events can change.

# Alternatives

The default loop requests the next datagram after dispatch returns. Dropping queued states would require a separate check for partial states, since different datagrams can update different components at one tick.

# Oracle

Run `npm test -w @osage/sdk`. The [reader tests](https://github.com/smichea/osage/blob/main/packages/sdk-ts/test/datagram-read.test.ts) resolve the first eight promises backwards, verify ordered delivery after wrapping and exercise simultaneous failure. The [browser observer](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/door-network-writes.mjs) measures peak pending reads on the actual transport. Use the [publication replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#joining-regional-state-to-page-reconciliation) for timing.

Two [counterbalanced pairs](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#feet-at-the-same-instant-and-page-activity) reached sustained agreement earlier with eight requests. Simultaneous horizontal error was 55.99 cm at p95 in every visit. The walking timer kept running during the long waits before read requests. This comparison covers a busy local host with an artificial outage.

The [datagram replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#datagrams-completed-before-a-pose-request) counts earlier fragments and distinct ticks between gateway dequeue and the target read request. Subtract the union of pending read intervals to measure gaps with no outstanding request. A pending promise can include browser scheduling delay. The [packetization oracle](../oracles/datagram-packetization.md) separates server queueing from delay after packet construction. More pending reads cannot release a datagram still in the transport send queue.

# Reuse

Set `datagramReadAhead: true` in the TypeScript SDK connection options. The Grenelle page selects it with `walk-read=ahead` when using the page predictor. WebSocket connections and the Worker keep their current behavior.

[^courtyard]: [Regional state and page reconciliation](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#joining-regional-state-to-page-reconciliation).
