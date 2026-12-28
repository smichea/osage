---
type: Algorithm
title: Committing a walking sample at WebSocket handoff
description: Recheck a prepared private delivery after a blocked public write while keeping network waits outside the grant lock.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/outbox/advisory/writer.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [walking, replication, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#walking-samples-at-websocket-handoff
    title: Walking samples at WebSocket handoff
generated: { by: "OpenAI/Codex", at: "2026-12-15T05:37:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A WebSocket can block between the surviving public pose and its optional private sample. The controller may change while a write is pending.

# Idea

Use the [dispatch gate](walk-advisory-dispatch.md) around the synchronous start of the private frame after transport readiness[^replay].

# Method

Only a test writer with the walking capability asks the gate to prepare a sample against its session and outgoing pose. Send the public frame through the ordinary WebSocket framing function. Use the companion ID from the [spatial publisher](walk-authority-audience.md). The publisher's addressed controls update the visibility record independently of the coordinator grant. An entry, leave or accepted change clears pending and prepared work. A scope exit permits a newer snapshot of the same decision. Permission loss requires a higher epoch.

Each socket starts without a written entry. Apply a control to its own visibility record only after the WebSocket flush succeeds. Compare that record with the publisher's record under the gate lock before taking the pending sample. A pose that overtakes the entry remains public and leaves the sample available for an ordered copy. The comparison includes the snapshot tick even on a return at the same epoch.

Encode a separate State only for a visible home decision with the matching grant and a tick after the snapshot. Include the captured entry and effective tick in the final comparison. Wait for readiness, check the exact grant and tick while holding the gate lock, and start the frame once. Release the lock before flushing.

# Invariants

A reader without the capability receives public data only. An enabled observer cannot consume another session's sample. Public poses do not carry the private component. A replacement invalidates pending work.

# Cost

One extra encoded State and one WebSocket frame per match. A slow reliable connection can delay subsequent public frames.

# Failure modes

A successful flush establishes send order on that socket. It gives no evidence that the remote application processed the entry. A frame already handed to the sink cannot be recalled. The writer uses an in-memory WebSocket with a test-only schema and capability. It does not negotiate a live protocol extension.

# Alternatives

The [independent datagram replay](../oracles/walk-private-feedback.md) shares the preparation and commit checks. Split the public and private State separately with the WebTransport packetizer. Drop an oversized optional sample. Recheck the grant at the synchronous datagram handoff. The browser fixture captures the encoded bytes in memory. A separate [loopback replay](../oracles/walk-quic-loopback.md) sends them on three WebTransport connections using the same gate.

# Oracle

The [Chromium loopback trial](../oracles/walk-browser-loopback.md) drives the same Paris home helper from the browser sender. The server routes real numbered Intent frames and uses the WebSocket writer for both the public pose and the optional private component. Compare all five checkpoints to the independent walker and require identical samples across regional links. The browser offers the next packet on each public pose before the private verdict is read. After tick 21 the same home saves a replacement and verifies that the old session has lost its grant before the permission leave reaches the browser.

Run `cargo test --offline -p osage-server --lib fallback_and_revocation_at_the_websocket_handoff` on Unix. The public frame exceeds the duplex buffer. Require a pending write and a prepared sample before replacing its grant. Drain the public frame and check that the next frame is public too. Repeat the stall across a scope exit and return at the same epoch and across a decision change before revocation. Check that the successor receives a fresh sample on its own companion and a second socket without the entry cannot take the sample even with the same session ID. Run the [shared listener replay](../oracles/walk-private-feedback.md) for controller and spectator comparisons.

# Reuse

Optional deliveries where a synchronous transport handoff can be ordered against local revocation.

[^replay]: [Walking samples at WebSocket handoff](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#walking-samples-at-websocket-handoff).
