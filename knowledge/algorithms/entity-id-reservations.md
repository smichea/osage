---
type: Algorithm
title: Durable region entity ID reservations
description: Two regions of one world allocate disjoint positive entity IDs from a synchronized append-only ledger.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/entity_ids.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [region, identity, replication]
sources:
  - id: q16
    title: Q16 — Two regions with a single writer per object
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T14:36:09Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The protocol carries a world-wide unsigned 64-bit entity ID.[^q16] A local counter starting at one repeats across independent region processes and restarts. Zero is reserved. Preserving IDs from an existing world requires its historical high-water mark, including retired entities.

# Idea

All allocating regions draw from one ledger on storage providing exclusive file locks and durable synchronization. They can open that file directly or use a local [entity ID service](../modules/entity-id-service.md). An operator creates it once with the world name, the ceiling of all legacy allocations and the normal block size. Each process reserves a new interval before serving. After a restart, the unused tail of the previous interval remains reserved indefinitely.

# Method

Take an exclusive lock on the ledger. Validate its version, world name, positive block size and complete reservation records. The first refreshed allocator or service startup appends a random 128-bit ledger namespace under the same lock. Old numeric reservations remain readable, and later refills verify the namespace. Read the highest reserved ID H. Append the upper bound of the next block, capped at the unsigned 64-bit maximum, and synchronize the file before releasing the lock or issuing its first ID H+1. Local allocation then increments within that block. Refill on exhaustion. The initializer creates the file exclusively and synchronizes its parent directory as well. The combined server and the standalone TCP region use the same allocator before announcing readiness.

# Invariants

Allocated IDs stay positive and increase within each allocator. Concurrent regions can issue values in different chronological order. Their intervals stay disjoint. A killed process can waste IDs. An already replicated object retains its ID for its lifetime. The allocator exposes its ledger namespace and the ceiling before its initial block to a recovering world. The Paris door journal verifies both and its canonical path before publishing its previous ID and state. The shared Paris door uses a separate [ownership epoch and durable transfer](/algorithms/door-ownership.md).

# Cost

One lock, a scan of the reservation history, an append and a file synchronization per block. The normal path inside a block runs in memory. Direct refill runs synchronously on the requesting system. Service clients can [prepare a block](entity-id-prefetch.md) in advance. The process and crash tests ran on one Linux host with a local filesystem. A cross-host deployment requires shared storage with equivalent locking and synchronization semantics.

# Failure modes

The region refuses an absent, truncated or inconsistent ledger, an incorrect world or exhausted ID space. Systems using `try_next_id` can handle allocation errors. Existing world systems calling `next_id` fail fast if no new block can be committed. Fully written but unused reservations consume space after a crash. Replacing, truncating, forking or rolling back a ledger can reissue old ranges. All allocating hosts must use the same authority. With direct file access each host must see the same authoritative file. Separate copies of a ledger do not coordinate.

A running region can attach a durable object created by another allocator after this region started. Validate the journal's namespace and numeric ID against a fresh, read-only, shared-locked scan of the same ledger. Reject zero, the historical ceiling and everything below it, unreserved IDs, and all blocks this allocator has held. A full ledger remains readable at its last ID. This proves a reservation; the object journal must establish which object received that ID. The open allocator pins the ledger's file identity. A replacement at the same path closes validation and refill for that process. Independently starting allocators on copies of the same ledger still forks the world.

# Alternatives

The original single-region counter remains the default. An existing world must retire all old allocators before switching. The old counter recorded no durable historical ceiling. Where deployment records cannot bound earlier IDs, the operator cannot safely infer this ceiling from surviving entities alone.

# Oracle

`cargo test --locked -p osage-server --test entity_id_ranges` checks real WebSocket entity enters from two region processes, including a gateway linked by TCP. One process is killed with two unused IDs. Its replacement receives a fresh block. Concurrent refill, a partial last block at the integer limit, a malformed tail and a wrong-world open exercise failure handling. [Test entry point](https://github.com/smichea/osage/blob/main/crates/osage-server/tests/entity_id_ranges.rs)

D-959 also checks the temporary descriptors used by these workers.
Each client owns an exclusively created directory and a file that
starts absent. Four threads each write 16 descriptors. All paths are
distinct and each file retains its own contents through teardown.
On 2026-12-20 the 15 tests passed in 12 runs with four test threads.
An isolated comparison of 40,000 concurrent path requests found
44 collisions with clock-based names and none after directory
reservation. The comparison also preserved a pre-existing directory.
This changes only the test fixtures.

D-691 exercises the [Paris two-region test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/visit_region_ids.rs)
with `OSAGE_ID_TEST_MANIFEST` pointing to the populated D-660 visit.
The three observed IDs are the section, door and owned walker.
The 32 patrols push the first group to 1001, 1034 and 1035 and
the second to 1065, 1098 and 1099. Read the reservation end after
each admission. Require the player in the final 32-ID block, all
three IDs within the corresponding range and six distinct IDs.
The empty fixture retains the exact 1032 and 1064 reservation ends.

# Reuse

Create the ledger before the first allocating region. In this example the operator has independently established that every pre-upgrade ID is at most 1,000,000. Each region takes blocks of 65,536 IDs.

```sh
osage-server --world example --create-entity-id-ledger /srv/osage/example.ids 1000000 65536
osage-server --world example --entity-id-ledger /srv/osage/example.ids --region-only 127.0.0.1:7901
osage-server --world example --entity-id-ledger /srv/osage/example.ids --region-only 127.0.0.1:7902
```

Run the two region commands as separate processes. Each uses its own gateway link. Programmatic hosts can pass an allocator from `entity_ids::allocator` to `serve_with_entity_ids` or `run_region_with_entity_ids`. The shipped demo, Paris and Kart worlds and the server's device spawner request IDs through `EntityIds`. The public `Replicated(u64)` component also permits a world plugin to supply IDs directly, for example to restore a persisted identity. Audit such world-specific allocation before enabling the ledger. Geography, authored mesh identifiers, session IDs and action sequence numbers belong to separate namespaces.

[^q16]: [Q16 — Two regions with a single writer per object](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object)
