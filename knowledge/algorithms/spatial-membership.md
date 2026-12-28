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
generated: { by: "OpenAI/Codex", at: "2026-12-20T19:23:33Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A session entering a district needs the current state of its authorized surroundings. Movement, revocation, a delayed datagram and a periodic full refresh must preserve the same visibility boundary.[^q14]

# Idea

At the end of the tick, select candidates from authoritative world data and apply each entity's audience. Compare this set with the session's previous set before delivering changes.

# Method

Index classified entities by the floor of their local X and Z coordinates divided by the cell width. Track owned entities and globals separately. The world can assign a session an anchor and publish its own audience for each entity. Combine the cells around an authorized anchor with eligible globals, owned entities and explicit subscriptions. An entity can opt into subscriptions using `NearbyOrSubscribed`. An absent classification hides the entire entity. A session can hold up to 64 subscription IDs, each naming one `entity/<id>`.

With all classified entities public, D-548 keeps up to four unions of
global and nearby IDs by anchor cell during the current pass. A missing
centre selects globals alone. A restricted audience anywhere disables
sharing for the entire region. The ordinary path merges ownership and
subscriptions on a reader-specific copy. If the public set is unchanged
and no refresh is due, skip lifecycle differences and pending-key pruning.

For a repeated centre with an authorized anchor, require exact equality
of the previous visible IDs and the public union, no refresh, no
subscription and no owned ID outside the union. Clear snapshot markers.
Reuse the union's horizontal positions sampled on first eligible use
within this tick. Sort pairs of squared distance bits and ID in scratch
storage for each reader. This preserves the ascending ID tie break of
the original stable sort. Even an unmoving reader gets a fresh distance
order on every tick.

For each new ID send a reliable full snapshot. D-539 reuses the built
message for the same ID only within one membership pass, after checking
the individual audience. Enable this when two or more sessions have
no previous view or when a refresh is pending for a multi-reader region.
Address each copy to one session. Capability handling stays on that
session's route. Discard the cache before the next update.

When a new ECS entity takes over the same stable ID in one tick, retire the old index entry before announcing its successor. Refresh its entire snapshot for continuing authorized readers, and revoke membership for readers excluded by the successor’s audience. Removing a volatile component from a visible entity sends a new complete snapshot covering that tick, even when the last volatile type disappears. For a departing ID send a leave indicating destruction, a permission change or departure from the area. Forward discrete and volatile changes only to continuing members. A legacy peer receives scoped volatile state on its reliable stream. A peer that negotiated the snapshot floor may use datagrams. [Region link](/modules/region-link.md)

# Invariants

A [stationary transform refresh](transform-refresh.md) adds a
candidate to normal state publication. The same membership and
per-session budget still apply.

The region resolves anchors from its own transforms. Owner, anchor, global and subscription selectors all require an eligible audience. Newly entered entities have one complete snapshot for the current tick. A reconnect starts with an empty membership.

A paced world can optionally install a [remote value projection](remote-translation-check.md). Selection applies it before charging the candidate outside the anchor. It never mutates snapshot or stored values.

# Cost

Each tick scans the region once to synchronize the cell index. Only entities whose membership in a cell, global set or owner set changed rewrite those entries. Per-session selection looks up the square of cells around the anchor and compares sorted ID sets. The region groups volatile values by entity before selecting the subset for each session. It orders continuing entities by squared horizontal distance to their anchor and offers changed transforms first. An observer without an anchor uses stable ID order.

A spatial world can install `VolatileBandwidth` to pace each session’s volatile protobuf data in simulation time. At 16,000 bytes per simulation second, one player received 16,383 volatile bytes at p95 in the S5 WebSocket plateau. The Grenelle pilot selects 14,400 bytes per second to leave headroom for arrival jitter against the 16,000 byte receiver target. Pending entries store only an entity, component type and first-due tick. Each send samples the current value. Older entries normally take priority, with a half-second advance for the anchor’s inputs and distance breaking ties. D-517 lets the world mark a component type with `BackgroundVolatile`. Outside the anchor, a pending key of that type accrues one tick of priority per two elapsed ticks. At equal effective age ordinary keys win, then older background keys. Paris selects WalkPose because the local predictor consumes the acknowledgement and other players also receive Transform. A background key still gains priority while waiting. Under load it can arrive less often, without a hard service deadline. A leave or a fresh snapshot clears the deferred work for that entity. For readers offering [identity defaults](state-identity-defaults.md), charge the shortened Transform before deciding which pending values fit. Large indivisible values borrow from later ticks. Lifecycle messages use their existing reliable path. The budget covers encoded state, while transport overhead and jitter can change the bytes observed in a wall-clock second.

D-531 gives an eligible anchor a bounded first turn when the world selects
a background component. Try its pending Transform followed by that
component. Count the header and actual payload bytes against half the
per-tick allowance and the session's current credit. A value that does
not fit this prefix remains in the age queue. When the prefix would
prevent a queued value fitting even with a fresh allowance, skip the
prefix next tick. The oversized-value debt rule stays unchanged.
The session stores one additional flag. Finding the eligible anchor
can scan the distance order once. A deferred value may need a second
read during normal dispatch.

The public cache evicts the oldest inserted set on overflow. A union
above 1,024 IDs evicts all earlier sets, bounding storage to the largest
union and at most three more sets of 1,024 IDs. Each reused union can
hold one additional ID and horizontal position per member. One scratch
vector of distance keys serves all readers. A miss still copies the
set and runs the ordinary distance sort. Dispersed groups may see
little reuse. Nothing survives the pass except the reader's own view.

The D-539 cache holds at most 1,024 entries of at most 16 components
and 4,096 payload bytes each. This bounds retained payload at 4 MiB
per active region plus message and map storage. Larger entries use
direct construction. Every eligible reader still pays for an owned
copy and queue insertion. The first use of a cached entry requires
one additional copy for the cache.

D-533 sorts up to 64 candidates directly. For a larger set the
[state budget](https://github.com/smichea/osage/blob/main/crates/osage-server/src/region/state_budget.rs)
builds a min-heap of the same tuples and stops removing entries when
the packet closes. Ordering n keys and consuming k of them takes
O(n + k log n) time and O(n) space. A missing value still consumes
a removal. A large allowance can exhaust the heap and erase the gain.

A scoped gateway charges each queued entry its encoded bytes and an allowance for indices and bookkeeping. The per-session limit is 4 MiB of charged entries. State is indexed by entity and component. A newer value replaces the previous one and retains its own tick, timestamp and delivery instruction. Under pressure old-tick volatile entries make way for the nearer current transforms. A leave purges pending state, snapshots and discrete values of that entity before queuing its reliable leave. A reliable message that exceeds the remaining capacity after shedding volatile backlog ends the session with the overload reason. The single in-flight write and network transport buffers are outside the queue accounting.

# Failure modes

A single replicated entity exposes all its components to every member of its audience. A world with differently authorized components can represent them as separate replicated entities. Authorization of an action remains a world rule. A peer that has already received a value while authorized can retain it. Lifecycle changes purge values still waiting in the gateway. An in-flight write can already be in the operating system or transport.

# Alternatives

Small public worlds can use the default region-wide broadcast path.

# Oracle

The [controller replacement check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#controller-replacement-on-a-private-entity) keeps the actor public and restricts a companion to one session. Clear its discrete state on the same tick as ownership and audience change. Verify the permission leave, empty successor snapshot, subsequent update and subscription filtering with a simultaneous observer.

A loopback SDK reader replaces an avatar's ECS backing in one update and sends a subsequent intent to its stable ID. It verifies the new snapshot tick and complete component set, public leave/enter ordering, the scoped replacement admission and permission revocation when its audience changes. [Replacement tests](https://github.com/smichea/osage/blob/main/crates/osage-server/src/region/replacement_tests.rs)

The `region::state_budget` tests compare ordinary and weighted service under 300 ticks of continuous changes from 64 actors, checking byte limits, anchor service, current payloads and the longest wait for both classes. The [district oracle](../oracles/paris-district-load.md) measures SDK arrivals.

For D-539 run
`cargo test --release -p osage-server --lib region::spatial -- --include-ignored --nocapture --test-threads=1`.
Compare the same new global snapshots on the direct and cached paths.
Start with 16 readers and 144 visible entities. Add 48 entities and
either one or 48 new readers. Time the region update through enqueue
and drain outside the timer. Alternate the order over 22 pairs and
discard the first pair. A local optimized run measured medians of
17.84 ms direct and 15.06 ms with reuse for 48 joins. With one new
reader both runs bypassed the cache and measured 4.78 and 4.71 ms.
This excludes concurrent gateway work, network and client decoding.
The [district oracle](../oracles/paris-district-load.md) includes those costs.

D-540 originally measured 6.065 ms direct and 3.124 ms with a single
public union. D-548 extends `measure_steady_views` to rotate three
strategies in the same process, discarding one warm round then timing
21 rounds of ten updates per strategy. Place 64 anchors and 192 public
entities evenly in one, four or 64 cells with radius zero. No movement,
transport or periodic keyframe occurs during measurement.

| Centres | IDs per reader | Direct median (ms) | Single centre median (ms) | D-548 median (ms) |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 192 | 5.602 | 3.148 | 1.325 |
| 4 | 48 | 1.317 | 1.111 | 0.492 |
| 64 | 3 | 0.312 | 0.287 | 0.339 |

In four local release runs the single-centre baseline took 2.697 to
3.392 ms in the one-cell fixture. D-548 took 1.035 to 1.496 ms, a
56–62 percent improvement in paired medians. On 64 distinct centres
no reader can reuse the public union. Differences ranged from 0.005 ms
faster to 0.058 ms slower. This is a whole-update measurement on a
shared host. It cannot separate cache costs from scheduling variance.

The differential test compares ordered continuing IDs and complete
enter and leave messages against direct selection for 16 readers over
18 updates. It includes equal distances, changed positions, one to
eight centres, extra ownership, a restricted audience, a replacement
and a volatile component removal. A separate subscription test checks
reader-specific additions, unclassified objects and revocation.

For D-533 run
`cargo test --release -p osage-server --lib region::state_budget -- --include-ignored --nocapture --test-threads=1`.
Compare the datagram, pending keys and their ages, credit and predictor
deferral with a full sort after each of 400 releases. Rotate visibility,
vary component sizes and introduce missing values and debt. The timing
test alternates order over twelve pairs of 1,000 batches per population,
discards the first pair and reports median nanoseconds per batch.
Each actor dirties two 41-byte components every tick. Each batch has
480 bytes of credit before any debt. This excludes the gateway and
network and uses synthetic payloads. On one local optimized run with
192 actors the median fell from 86,785 to 61,482 ns per batch. With
16 actors both paths sorted directly and measured 5,189 and 5,248 ns.
These figures do not predict end-to-end arrival times.

The `region::spatial` server tests exercise negative cell coordinates, moving anchors and objects, opt-in subscriptions, an unclassified owned object, same-tick permission revocation and an oversized volatile refresh. The `outbox::tests` server oracle applies 512 state updates to two peers, drains one peer at every tick and drains the other after revocation. It records peak charged bytes, coalesced values, purged entries and age. An independent small-budget case checks the overload goodbye. The Paris server's `door` test starts the scoped visit with a player and an observer.

The Grenelle corridor oracle runs two players and an observer through the live gateway. `worlds/ville-paris/check-replication.py` takes a validated visit manifest, its S3 junction receipt, the release `corridor_replication` example and an output directory. It derives a separately hashed visit with the same 32 bidirectional quay patrols, runs two 20-second phases on each transport and records the application payload per session, membership, region tick duration and scoped queue counters. Use `--players 31` to run 31 player sessions plus one observer. Set `OSAGE_CORRIDOR_IDENTITY_DEFAULTS=1` to offer the same compact State encoding as the native Paris reader. The example records the offer in each run. The driver checks distinct controlled actors, the two global entities and the 32 patrollers throughout both phases. Local loopback and S5 netem run in fresh network namespaces. The timings span Bevy’s First to Last schedules and exclude the sleep between ticks. Per-session bytes exclude framing and transport overhead. S5 queue counters cover both directions and handshakes.

The corridor's unanchored spatial observer checks the entity ID in each decoded enter, leave, component change and each individual state value before applying the envelope to its replica. Its allowlist comes from the two authoritative entities carrying the selected visit manifest digest and the Grenelle door component. Validation after the observation interval admits a legitimate state datagram delivered before its reliable enter. A unit regression feeds an early foreign ID that an empty replica would silently discard. The region's membership tests cover per-player permission changes and motion. The observer's fixed allowlist applies only to its own connection.

On 11 December 2026, with two players and 32 moving passers on the populated S3 quay bend, the audit checked every decoded v0 entity reference from the unanchored observer's first post-Welcome message through disconnect or the 400 ms drain. Across both S5 netem trials the authoritative visit descriptor was entity 1 and the door was entity 34.

| S5 transport | Post-Welcome envelopes | Reliable enters | State value references | Foreign references |
|---|---:|---:|---:|---:|
| WebSocket | 45 | 2 | 86 | 0 |
| WebTransport | 43 | 2 | 82 | 0 |

Each global accounted for one enter and 43 state values on WS, or 41 on WT. The observer stayed at two entities throughout both measured phases. The WT traffic class dropped 99 packets across all sessions. Independently, the negative unit control feeds a foreign early state to the same inspector. The observer results cover the observer’s actual connection. Moving-player revocations and per-player filtering are exercised by the deterministic region oracle. The release executable from `606fc81` has SHA-256 `bdf3468be821833986e8b8c553420bc87c0e7f365c87db319a3ee4482a4626cc`, and the runner from `ed10c4a` produced receipt SHA-256 `473230bb583a9ea0966fd7e8c18a095e35821ac3afc99646b19874344d52de85`.

The Linux corridor tick profiler optionally pins the region thread before starting Bevy and the gateway. The load generator inherits a separate mask at process launch. The runner verifies every thread’s actual CPU mask during the measurement and rejects server/client overlap on a physical core. Select masks with `--server-cpus` and `--client-cpus`. The `--profile-ticks` flag also gathers scheduler counters in an unpinned control. Each tick records the wall interval, region thread CPU time and runnable wait, summed CPU time and runnable wait on the Bevy pools, and counter reading time. Waiting for worker completion can overlap the workers’ CPU time. Unrelated host processes continue to use their original masks.

The `predictor_survives_a_resident_crowd_and_yields_to_a_large_remote_value`
test drives 192 moving entities with two changing values each. It
requires both anchor values in every ordinary batch and an eventual
430-byte remote update inside the same 480-byte envelope. The
[district load check](../oracles/paris-district-load.md) also requires
the owner's Transform in each of 149 packed frames for each client.

# Reuse

A world can set its own cell width, radius, allowed audience and follow policy through the world module API.

[^q14]: Osage, [Q14 — Interest, snapshots and prediction](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q14--interest-snapshots-and-prediction).
