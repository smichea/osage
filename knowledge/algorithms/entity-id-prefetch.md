---
type: Algorithm
title: Preparing the next entity ID block
description: Overlap one durable reservation with use of the current block while preserving local ID exclusion.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/entity_ids/service/prefetch.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [region, identity, persistence, latency]
sources:
  - id: ids
    title: Shared reservation callbacks
    resource: https://github.com/smichea/osage/blob/main/crates/osage-world-module-api/src/lib.rs
  - id: ranges
    title: Allocation and rollover tests
    resource: https://github.com/smichea/osage/blob/main/crates/osage-server/tests/entity_id_ranges.rs
  - id: paris
    title: SDK admission with a stalled ledger
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/visit_region_ids.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T11:13:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A spawning system crossing a remote block boundary normally waits for a new connection, a ledger scan and a synchronized write. Waiting for the service on the simulation thread can delay replication.

# Idea

Ask the [entity ID service](../modules/entity-id-service.md) for one more grant while part of the current grant is still available. Keep the existing local counter[^ids] unchanged.

# Method

Expose each committed range in two consecutive pieces. Hold back the final quarter rounded up. When the allocator requests this suffix, enqueue a preparation on a dedicated worker and return the suffix immediately. An interval containing only one ID or ending at the maximum integer is exposed whole. At exhaustion take the prepared range, waiting for an outstanding request if necessary. Issue a normal demand request if preparation failed.

The same worker serializes validation with grants. It rejects IDs within the current full grant, including the hidden suffix, and the next prepared grant. For other IDs it supplies the highest committed bound it knows to remote validation. The allocator remembers already exposed ranges and coalesces consecutive pieces. Another worker may own IDs between two of these ranges.

# Invariants

At most one future block is prepared. Recovery retains the original ledger namespace and ceiling before the initial grant. A skipped or lost response never supplies an ID. Restart permanently abandons the current tail and any prepared block.

# Cost

One thread per enabled allocator and a bounded command queue. The per-ID path remains a local increment. At the prefix boundary it also queues one command. Taking a prepared grant costs a local request and response. With eight-ID blocks an interrupted worker that had issued seven IDs from its block abandoned the eighth and the full next block in the interleaving fixture.

# Failure modes

A burst can exhaust the suffix before the new grant arrives. A validation queued behind a slow preparation can also wait. A failed preparation followed by exhaustion can incur two network waits. An unavailable service never forces a fallback to local numbering. One speculative grant may consume the last IDs other regions need. The mode is opt-in.

# Alternatives

D-513 compares [on-demand grants](entity-id-reservations.md), [ordered read-ahead](datagram-read-ahead.md) and [predictive asset loading](paged-impact-sound.md). Deep queues can waste several durable grants on restart. A single slot bounds that cost for successful reservations.

# Oracle

The rollover fixture[^ranges] waits for the preparation through an ordered validation, then locks the actual authority ledger for up to 120 ms at each of five boundaries. The default allocator took 120.77–120.98 ms. With a prepared block the same calls took 62–130 microseconds and all five completed while the lock was held. Both cases issued 41 IDs and reserved 48. This isolates a ready grant under controlled contention. It does not measure typical server tick percentiles.

The Paris fixture[^paris] gives both modes 100 ms of quiet time before observing the controlled avatar through the regular SDK. Three boundaries used avatar IDs 1009, 1017 and 1025. In each mode the worker reserved 32 IDs in four grants. The timings below include the WebSocket join and replication.

| Authority lock | On demand, ms | Prepared, ms |
| --- | --- | --- |
| None | 65.17, 64.96, 65.12 | 66.20, 64.48, 66.32 |
| 120 ms | 124.47, 124.11, 124.06 | 66.23, 66.37, 64.35 |

The median fell from 124.11 to 66.23 ms during the injected stall. The control showed no improvement. Three joins per case cannot establish a general latency distribution.

# Reuse

Add `--entity-id-prefetch` alongside `--entity-id-source FILE` on a region. Leave it off on the service process.

```sh
cargo test --offline -p osage-server --test entity_id_ranges -- --nocapture
cargo test --offline -p osage-paris-server --test visit_region_ids visit_admission_at_a_remote_id_block_boundary -- --nocapture
```

[^ids]: EntityIds::with_shared_reservations installs the reserve and validation callbacks.
[^ranges]: The same tests check a failed preparation, interleaved allocations and a short final range.
[^paris]: The admission probe checks the world, door and owned avatar at each join.
