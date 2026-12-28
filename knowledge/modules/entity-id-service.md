---
type: Module
title: Entity ID service
description: Reserve blocks from one durable ledger for workers with independent local directories.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/entity_ids/service.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [region, identity, persistence, networking]
sources:
  - id: ledger
    title: Append-only reservation ledger
    resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/entity_ids.rs
  - id: ranges
    title: Reservation process checks
    resource: https://github.com/smichea/osage/blob/main/crates/osage-server/tests/entity_id_ranges.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T11:02:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Allow regions on a trusted host to use the same persistent ID space without sharing access to a writable file. Preserve IDs from earlier versions of the world.

# Concepts

The service is the single authority for a world and its [reservation ledger](../algorithms/entity-id-reservations.md). A worker keeps a local JSON descriptor containing the endpoint, world, version and permanent ledger namespace. A grant is the inclusive range the authority has already reserved. A validation checks an ID against the ledger without allocating one.

# Architecture

The authority pins the ledger file, validates the world and synchronizes its namespace before announcing the descriptor. It takes no block for itself. Each command uses a new TCP connection, a four-byte big-endian length and up to 4096 bytes of JSON. At most 32 commands run at once. The existing ledger code[^ledger] serializes writers and synchronizes the upper bound before the service replies. A read-only validation holds a shared lock. File work runs outside the async executor.

A worker reads the descriptor once, requests an initial block and installs the existing EntityIds shared-reservation callbacks. By default refill and validation are synchronous. The optional [reservation worker](../algorithms/entity-id-prefetch.md) requests one more block during the final quarter. Issuing IDs inside the grant never requires a network response. The client checks the entire echoed request including its fresh 16-byte nonce. A lost or mismatched response supplies no usable IDs. Any committed interval it covered stays consumed.

# Interfaces

Start the common server with `--world NAME --serve-entity-id-ledger PATH ADDR`. Copy the JSON following `entity ID source ` on its announcement line into a dedicated local file for each worker. Pass `--entity-id-source FILE` to each region process. The service and client require loopback addresses. The service accepts port zero for tests. Keep the port fixed across production-like restarts.

# Invariants

The service rejects a request whose descriptor differs from the active one. The underlying ledger must keep its file identity and namespace. Refill requires a higher range. An exhausted client never falls back to local numbering. Validation remains available at the last possible ID. The worker excludes all of its own blocks before asking the authority to validate a remote ID. Object identity still requires the object's durable journal.

# Knowledge

D-512 compares the shared-file provider, the gateway link and latest-value replication. Replaying a previous reservation to a new allocator could duplicate IDs. A repeated request spends a new block instead. The nonce detects a mismatched reply. It does not authenticate a peer.

# Reuse

Run the concurrency, interrupted reply, namespace and exhaustion fixtures[^ranges] and the Paris two-worker check.

```sh
cargo test --offline -p osage-server --test entity_id_ranges
cargo test --offline -p osage-paris-server --test visit_region_ids bollard_tcp_push -- --nocapture
```

Four concurrent workers each issued ten IDs in blocks of three. Both providers returned 40 distinct IDs starting at 101. The authority wrote 16 blocks through 148 with eight unused slots. Dropping a reply after reading its first byte consumed 149 through 151. The next remote worker started at 152 and a local allocator at 155. A separate test restarted the authority on the same port with another namespace and refused both a refill and a fresh client using the old descriptor.

The Paris fixture used two distinct source files and six region starts with 32 IDs per block. The authoritative ceiling moved from 1000 to 1192. Service restart and remote validation consumed no blocks. The interrupted-link run took 558 ms from action to SDK observation with the service and 461 ms with direct ledger access, including a deliberate 350 ms block on receipt storage. Restarting both workers took 97 and 121 ms respectively. After 86 walking inputs both providers produced offsets of −0.358 m while anchored, +0.821 m after delivery and +0.801 m after recovery. These individual measurements include scheduling and process startup. They cannot isolate the cost of a reservation.

# Limits

The ledger and its storage remain a single point of failure. Restoring a stale backup or running authorities from independent copies can duplicate IDs. Connections have no authentication or encryption. A refill adds a connection and round trip to the ledger scan and sync. Connect, send and receive can each wait up to two seconds under ordinary socket timeout semantics. Size blocks for the workload. Worlds using infallible next_id stop on an unavailable refill. This service does not coordinate ownership transfers or move other shared journals.

[^ledger]: The local and service providers both use Ledger::reserve and Ledger::validate.
[^ranges]: The integration tests run an actual authority binary with temporary ledgers.
