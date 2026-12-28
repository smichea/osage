---
type: Module
title: Paris bollard TCP link
description: Deliver the latest public bollard snapshot between local workers without a publication file.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/src/bollard_link.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, networking, replication, persistence]
sources:
  - id: watch
    title: Tokio 1.54.1 watch channel
    url: https://github.com/tokio-rs/tokio/blob/tokio-1.54.1/tokio/src/sync/watch.rs
  - id: fixture
    title: Paris SDK detachment and relay checks
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/bollard.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T10:56:45Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Transmit a durable change between Paris regions on the same trusted host. Keep the owner journal private and write a separate receipt at each neighbour.

# Concepts

The owner can reconstruct the complete public snapshot from the [outbox](paris-bollard-outbox.md). A single retained value[^watch] covers both subscribers already connected and late arrivals. Intermediate revisions would require a different contract.

# Architecture

Owner startup and detachment replace the watch value after the private save. A dedicated runtime accepts up to 32 simultaneous subscribers. Each task clones the current value before serialization, sends the snapshot immediately when ready and refreshes the anchored state once per second. It sends a final detached frame and closes. Each new connection starts with the latest snapshot.

The [replica](paris-bollard-relay.md) obtains its first snapshot during startup. The background reader discards incomplete connections and retries after 100 ms. Once it accepts a detachment, retries only need the local receipt store. Neither the owner tick nor the walking system waits for a network acknowledgement.

# Interfaces

Use `--visit-bollard-listen ADDR` with the owner's private store and `--visit-bollard-subscribe ADDR RECEIPT` on a separate visit. The address must be loopback. A four-byte unsigned big-endian length precedes a JSON body of 1 to 2048 bytes. The two fields are stream and event. An anchored event is null. The connection timeout is one second. A frame has a two-second read or write deadline.

# Invariants

Only the owner accepts the action. Its private winner, file paths and session details stay out of the frame. The subscriber checks the recipe, namespace, external entity reservation, revision and event checksum before changing the local receipt or collision mesh. A different committed receipt blocks the change.

# Knowledge

D-511 compares the [gateway link](region-link.md), Bevy watches and the D-510 file publisher. The TCP mode removes both publication saves and polling reads. It adds one runtime thread on the owner, a socket per subscriber and anchored refresh traffic.

# Reuse

The SDK fixture[^fixture] admits a second region, sends an action with the link live or offline, obstructs the recipient save, stops the owner and checks the recovered component and physical walking path. A separate raw reader checks the actual frames.

```sh
cargo test --offline -p osage-paris-server --bin paris-server --test visit_region_ids bollard -- --nocapture --test-threads=2
```

In the paired flat-fixture run, initial frames were 364 bytes including the prefix. Final frames were 857 bytes live and 858 bytes after an offline commit. Action to SDK observation took 426 and 467 ms respectively, including 350 ms of intentional storage obstruction. Restarting both processes and observing revision one took 125 and 99 ms. Two runs including the initial development check spanned 426–427 ms live and 467–560 ms offline. The file test starts its timer at release of a different obstruction, so its timings cannot rank the transports.

The same 86 inputs stopped 0.358 m before the anchored pivot on both transports. They ended 0.821 m past the fallen pivot over TCP and 0.819 m past it with the file publisher. After restart both reached 0.801 m. The per-run SHA-256 printed by the test covers the recipient event including the ledger namespace and owner tick.

# Limits

Use a trusted loopback interface. The protocol provides no peer authentication or encryption. Both workers require the same durable entity ID authority. Separate [service descriptors](entity-id-service.md) can replace direct access to the ledger file. Startup requires an available first frame. A running subscriber can remain stale through an outage. The fixture does not establish cross-host or city-scale performance.

[^watch]: Each receiver tracks which value it has seen. Slow readers can skip superseded values.
[^fixture]: The owner and neighbour each have their own WebSocket gateway and door store.
