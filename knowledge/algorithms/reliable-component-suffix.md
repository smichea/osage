---
type: Algorithm
title: Reliable component suffixes
description: Negotiate lossless byte reuse for individual reliable components and reconstruct absolute values on receipt.
resource: https://github.com/smichea/osage/blob/main/crates/osage-proto/src/suffix.rs
licence: MIT OR Apache-2.0
status: draft
tags: [protocol, replication, compression]
sources:
  - id: wire
    title: osage v0 session and replication protocol
    resource: https://github.com/smichea/osage/blob/main/spec/README.md
generated: { by: "OpenAI/Codex", at: "2026-12-11T12:00:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A reliable sporting pose contains fields that remain identical between ticks. Late and returning readers need a complete first image. Readers on the same gateway can have different capabilities, membership and reference values.

# Idea

Compare the authoritative bytes to the previous reliable value actually offered to this reader for this entity and type. A suffix can end inside a field. The SDK reconstructs the entire original byte string before publishing the ordinary component change.

# Method

The reader offers component names in its Hello and the gateway selects reliable types in its Welcome. The simulation and the inter-region link use ordinary absolute messages throughout. Each transport writer has its own dictionary. The writer takes a surviving reliable packet from its queue, counts identical bytes from the end, then compares the sizes of the full and compact protobuf envelopes. Its choice is specific to this delivery.[^wire] [Wire contract](https://github.com/smichea/osage/blob/main/spec/README.md#optional-reliable-component-suffixes)

# Invariants

Every entry snapshot is absolute and replaces all dictionary values for that entity. Leaving clears the entity. Removing a component clears that key. Reconnecting starts empty. The writer processes queue purges before selecting a base. The decoder processes reliable packets in reception order independently of rendering, prediction and volatile datagrams. A change of authority under a stable entity ID preserves its current authoritative bytes, including any explicitly encoded epoch.

# Cost

Comparison and reconstruction are linear in component size. At most 1,024 values of at most 1,024 bytes occupy the dictionary on each endpoint. A full dictionary permits replacement of existing keys only. Oversized values remove their keys. The TypeScript reader additionally bounds its pre-listener backlog for compact sessions to a 4 MiB accounting budget, charging each frame's wire bytes, restored suffix and 128 bytes of overhead.

On 11 December 2026, two local regional servers ran the Grenelle bridge manifest `27dcb01df65a83672865ba3ef61cc3d04d7cef980a24ed232efe6c82453be922`. Each WebSocket population warmed up for 12 ticks, then walked two substeps per tick and turned every eight ticks for 48 measured ticks. Two unanchored observers joined each population. Each of two baseline runs used only ordinary sessions. Two mixed runs split moving players evenly between ordinary and capable sessions. Runs alternated baseline, mixed, mixed, baseline on a shared Linux host with an unoptimized server. Every socket received all expected displays (12,288 total), and every moving player received all three scheduled quaternions on the movement channel.

| Visibility | Players | Reliable B/player/tick, ordinary | Reliable B/player/tick, capable | State B/player/tick, mixed | Region update p95, baseline ms | Region update p95, mixed ms |
|---|---:|---:|---:|---:|---:|---:|
| Public | 2 | 147.42 | 114.71 | 206.90 | 6.71–8.55 | 7.29–8.20 |
| Public | 8 | 417.54 | 318.75 | 622.90 | 9.13–9.70 | 8.31–9.13 |
| Public | 16 | 777.71 | 590.67 | 1,177.56 | 11.43–11.60 | 10.55–11.82 |
| Spatial | 2 | 147.42 | 114.71 | 206.90 | 7.88–8.71 | 8.17–8.49 |
| Spatial | 8 | 417.54 | 318.75 | 452.14–452.73 | 10.31–11.81 | 10.41–11.43 |
| Spatial | 16 | 777.71 | 590.67 | 457.66–457.91 | 13.85–15.96 | 14.78–15.75 |

At 16 players a capable reader saved 187.04 reliable bytes per tick (24.05%). The reader’s per-body traffic fell from 45.02 to 34.00 bytes, the moving gate from 41.69 to 33.69 and the world marker from 15.69 to 13.02. The calculation includes protobuf envelopes and excludes transport framing. Legacy reliable counts were identical in baseline and mixed populations. Within each mixed cell both reader groups received equal state bytes per player. Tick p95 covers both regions and repetitions. These timings measure regional updates; encoding runs on gateway writers. CPU cost was not isolated.

# Failure modes

Invalid lengths, absent bases and unsupported negotiated types invalidate the stream. A fresh reader starts again with absolute snapshots. Datagram corruption is independent of the reliable history.

# Alternatives

Implicit reuse by every viewer failed on unmodified readers at join and re-entry. Absolutes remain the default when the reader omits the capability. [Legacy reader evaluation](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#reusing-an-unchanged-orientation-across-sporting-ticks)

# Oracle

The Rust codec checks exact bytes, lifecycle resets, removals, oversized values and invalid lengths. A scoped outbox test purges queued entries before the writer sees them and verifies that only the latest snapshot can feed a suffix. Real Paris SDK coverage exercises turns, spatial re-entry, ownership transfer, simultaneous legacy and capable WebSocket readers, and reconnection. [Paris reader tests](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_regional_display.rs)

On Grenelle, the frozen v1 TypeScript SDK and negotiated SDK on the same WebSocket gateway observed six identical body values and six identical gate values before and after reconnecting. Both first values arrived in absolute entry snapshots. A turn and a transfer A→B took place with both second-session readers connected. The negotiated reader restored five body changes per connection, while the legacy connection received zero suffixes. A separate scoped player walked 100.0000 m out of range and re-entered at +0.79 radians. Its restored rotation matched the ordinary reference for two adjacent complete displays.

The four original JSON reports and frozen executables are under `bench/out/agent-roadmap/regional-score-receivers/suffix`. The comparison receipt is SHA-256 `f1f4dde0191ebefd3cc8ee6c592fd64d011d5ab92b56de882b712a7da53f486d`. Reproduce using the regional load test with `OSAGE_REGIONAL_LOAD_TURNS=1`, `OSAGE_REGIONAL_LOAD_SUFFIX=off` or `mixed`, and the cooked Grenelle manifest. Name the reports `off-1.json`, `mixed-1.json`, `mixed-2.json` and `off-2.json`, then run the comparison tool on that directory. [Load setup](/algorithms/shared-region-tick.md) · [Report reader](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/compare-suffix-traffic.py)

# Reuse

Both SDKs expose the same Hello capability field. A Rust caller sets `hello.capabilities.as_mut().unwrap().suffix_components`; a TypeScript caller sets `hello.capabilities.suffixComponents`. To test sporting pose traffic, offer `paris.tag_display/1`. Diagnostics that need the actual compressed byte size should inspect the wire envelope before reconstruction.

[^wire]: The negotiated wire format and dictionary rules.
