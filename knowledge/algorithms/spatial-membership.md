---
type: Algorithm
title: Spatial replication membership
description: Selects authorized entities per session after each world step and sends their lifecycle and state through the gateway.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/region/spatial.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [network, region, replication, interest]
sources:
  - id: q14
    title: Q14 — Interest, snapshots and prediction
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
generated: { by: "OpenAI/Codex", at: "2026-12-11T01:30:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A session entering a district needs the current state of its authorized surroundings. Movement, revocation, a delayed datagram and a periodic full refresh must preserve the same visibility boundary.[^q14]

# Idea

At the end of the tick, select candidates from authoritative world data and apply each entity's audience. Compare this set with the session's previous set before delivering changes.

# Method

Index classified entities by the floor of their local X and Z coordinates divided by the cell width. Track owned entities and globals separately. The world can assign a session an anchor and publish its own audience for each entity. Combine the cells around an authorized anchor with eligible globals, owned entities and explicit subscriptions. An entity can opt into subscriptions using `NearbyOrSubscribed`. An absent classification hides the entire entity. A session can hold up to 64 subscription IDs, each naming one `entity/<id>`.

For each new ID send a reliable full snapshot. When a new ECS entity takes over the same stable ID in one tick, retire the old index entry before announcing its successor. Refresh its entire snapshot for continuing authorized readers, and revoke membership for readers excluded by the successor’s audience. Removing a volatile component from a visible entity sends a new complete snapshot covering that tick, even when the last volatile type disappears. For a departing ID send a leave indicating destruction, a permission change or departure from the area. Forward discrete and volatile changes only to continuing members. A legacy peer receives scoped volatile state on its reliable stream. A peer that negotiated the snapshot floor may use datagrams. [Region link](/modules/region-link.md)

# Invariants

The region resolves anchors from its own transforms. Owner, anchor, global and subscription selectors all require an eligible audience. Newly entered entities have one complete snapshot for the current tick. A reconnect starts with an empty membership.

# Cost

Each tick scans the region once to synchronize the cell index. Only entities whose membership in a cell, global set or owner set changed rewrite those entries. Per-session selection looks up the square of cells around the anchor and compares sorted ID sets. The region groups volatile values by entity before selecting the subset for each session. It orders continuing entities by squared horizontal distance to their anchor and offers changed transforms first. An observer without an anchor uses stable ID order.

A spatial world can install `VolatileBandwidth` to pace each session’s volatile protobuf data in simulation time. At 16,000 bytes per simulation second, one player received 16,383 volatile bytes at p95 in the S5 WebSocket plateau. The Grenelle pilot selects 14,400 bytes per second to leave headroom for arrival jitter against the 16,000 byte receiver target. Pending entries store only an entity, component type and first-due tick. Each send samples the current value. Older entries take priority, with a half-second advance for the anchor’s inputs and distance breaking ties. A leave or a fresh snapshot clears the deferred work for that entity. Large indivisible values borrow from later ticks. Lifecycle messages use their existing reliable path. The budget covers encoded state, while transport overhead and jitter can change the bytes observed in a wall-clock second.

A scoped gateway charges each queued entry its encoded bytes and an allowance for indices and bookkeeping. The per-session limit is 4 MiB of charged entries. State is indexed by entity and component. A newer value replaces the previous one and retains its own tick, timestamp and delivery instruction. Under pressure old-tick volatile entries make way for the nearer current transforms. A leave purges pending state, snapshots and discrete values of that entity before queuing its reliable leave. A reliable message that exceeds the remaining capacity after shedding volatile backlog ends the session with the overload reason. The single in-flight write and network transport buffers are outside the queue accounting.

# Failure modes

A single replicated entity exposes all its components to every member of its audience. A world with differently authorized components can represent them as separate replicated entities. Authorization of an action remains a world rule. A peer that has already received a value while authorized can retain it. Lifecycle changes purge values still waiting in the gateway. An in-flight write can already be in the operating system or transport.

# Alternatives

Small public worlds can use the default region-wide broadcast path.

# Oracle

A loopback SDK reader replaces an avatar's ECS backing in one update and sends a subsequent intent to its stable ID. It verifies the new snapshot tick and complete component set, public leave/enter ordering, the scoped replacement admission and permission revocation when its audience changes. [Replacement tests](https://github.com/smichea/osage/blob/main/crates/osage-server/src/region/replacement_tests.rs)

The `region::spatial` server tests exercise negative cell coordinates, moving anchors and objects, opt-in subscriptions, an unclassified owned object, same-tick permission revocation and an oversized volatile refresh. The `outbox::tests` server oracle applies 512 state updates to two peers, drains one peer at every tick and drains the other after revocation. It records peak charged bytes, coalesced values, purged entries and age. An independent small-budget case checks the overload goodbye. The Paris server's `door` test starts the scoped visit with a player and an observer.

The Grenelle corridor oracle runs two players and an observer through the live gateway. `worlds/ville-paris/check-replication.py` takes a validated visit manifest, its S3 junction receipt, the release `corridor_replication` example and an output directory. It derives a separately hashed visit with the same 32 bidirectional quay patrols, runs two 20-second phases on each transport and records the application payload per session, membership, region tick duration and scoped queue counters. Use `--players 31` to run 31 player sessions plus one observer. The driver checks distinct controlled actors, the two global entities and the 32 patrollers throughout both phases. Local loopback and S5 netem run in fresh network namespaces. The timings span Bevy’s First to Last schedules and exclude the sleep between ticks. Per-session bytes exclude framing and transport overhead. S5 queue counters cover both directions and handshakes.

The corridor's unanchored spatial observer checks the entity ID in each decoded enter, leave, component change and each individual state value before applying the envelope to its replica. Its allowlist comes from the two authoritative entities carrying the selected visit manifest digest and the Grenelle door component. Validation after the observation interval admits a legitimate state datagram delivered before its reliable enter. A unit regression feeds an early foreign ID that an empty replica would silently discard. The region's membership tests cover per-player permission changes and motion. The observer's fixed allowlist applies only to its own connection.

On 11 December 2026, with two players and 32 moving passers on the populated S3 quay bend, the audit checked every decoded v0 entity reference from the unanchored observer's first post-Welcome message through disconnect or the 400 ms drain. Across both S5 netem trials the authoritative visit descriptor was entity 1 and the door was entity 34.

| S5 transport | Post-Welcome envelopes | Reliable enters | State value references | Foreign references |
|---|---:|---:|---:|---:|
| WebSocket | 45 | 2 | 86 | 0 |
| WebTransport | 43 | 2 | 82 | 0 |

Each global accounted for one enter and 43 state values on WS, or 41 on WT. The observer stayed at two entities throughout both measured phases. The WT traffic class dropped 99 packets across all sessions. Independently, the negative unit control feeds a foreign early state to the same inspector. The observer results cover the observer’s actual connection. Moving-player revocations and per-player filtering are exercised by the deterministic region oracle. The release executable from `606fc81` has SHA-256 `bdf3468be821833986e8b8c553420bc87c0e7f365c87db319a3ee4482a4626cc`, and the runner from `ed10c4a` produced receipt SHA-256 `473230bb583a9ea0966fd7e8c18a095e35821ac3afc99646b19874344d52de85`.

The Linux corridor tick profiler optionally pins the region thread before starting Bevy and the gateway. The load generator inherits a separate mask at process launch. The runner verifies every thread’s actual CPU mask during the measurement and rejects server/client overlap on a physical core. Select masks with `--server-cpus` and `--client-cpus`. The `--profile-ticks` flag also gathers scheduler counters in an unpinned control. Each tick records the wall interval, region thread CPU time and runnable wait, summed CPU time and runnable wait on the Bevy pools, and counter reading time. Waiting for worker completion can overlap the workers’ CPU time. Unrelated host processes continue to use their original masks.

# Reuse

A world can set its own cell width, radius, allowed audience and follow policy through the world module API.

[^q14]: Osage, [Q14 — Interest, snapshots and prediction](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q14--interest-snapshots-and-prediction).
