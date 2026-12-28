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
generated: { by: "OpenAI/Codex", at: "2026-12-11T15:25:00Z" }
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

## CPU cost of reliable pose delivery

The 11 December 2026 replay used actual SDK messages from the same Grenelle workload at two, eight and sixteen players. Both regions admitted one observer in addition to their players. The capture exported 64 ordered session streams across the six populations. Each socket observed its complete sporting display for all 48 measured ticks. The capture used the absolute server representation and recorded each reliable protobuf envelope in canonical length-delimited form. The decoded envelope size was checked against the actual WebSocket payload size. The stable population produced only reliable component changes in this interval.

The first captured tick initializes each session’s dictionary. The next 47 ticks contributed 38,916 envelopes to timing. The Rust writer generated both encodings from the same owned messages. Rust restored each compact packet and compared it against its original message. The Node SDK restored and reserialized every compact packet and compared all bytes with the absolute capture. Both checks include the dictionary seed. The four stages measure the following work.

- **Rust encode** runs the actual writer’s suffix selection or ordinary pass-through over already owned messages. **Rust write** also serializes each resulting envelope using prost.
- **JS expand** starts with parsed envelopes and runs the SDK’s reconstruction or ordinary pass-through. **JS read** includes Buf protobuf parsing from the actual wire form. Both JS paths consume the same materialized component lengths and endpoint bytes.

The table reports median main-thread CPU per envelope and aggregate CPU per simulation tick across all recipients on both gateways. Each cell shows absolute / compact. A tick aggregates independent readers in the JS columns. They usually execute in separate clients.

| Visibility | Players | Envelopes/tick | Rust write ns/envelope | Rust write µs/tick | JS read ns/envelope | JS read µs/tick |
|---|---:|---:|---:|---:|---:|---:|
| Public | 2 | 16 | 117 / 268 | 1.9 / 4.3 | 1,625 / 4,306 | 26.0 / 68.9 |
| Public | 8 | 100 | 127 / 302 | 12.7 / 30.2 | 1,672 / 4,500 | 167.2 / 450.0 |
| Public | 16 | 324 | 117 / 328 | 38.0 / 106.2 | 1,686 / 4,399 | 546.2 / 1,425.4 |
| Scoped | 2 | 12 | 113 / 269 | 1.4 / 3.2 | 1,477 / 4,042 | 17.7 / 48.5 |
| Scoped | 8 | 84 | 120 / 297 | 10.1 / 25.0 | 1,512 / 4,102 | 127.0 / 344.6 |
| Scoped | 16 | 292 | 115 / 332 | 33.6 / 96.8 | 1,452 / 3,987 | 424.1 / 1,164.2 |

At 16 public players, selection alone cost 24.8 / 221.9 ns per envelope. JS expansion alone cost 64.7 / 2,474.4 ns. For scoped readers those stages cost 24.6 / 218.2 ns and 65.6 / 2,360.5 ns respectively. At public density 16, the compact form saved 158,832 serialized bytes over the 47 ticks. The median paired extra CPU per tick was 68.6 µs for gateway serialization and 862.3 µs across the 18 JS readers (47.9 µs per reader). The paired 10th–90th percentile intervals were 64.0–71.2 µs and 748.4–950.2 µs. The state channel uses its existing representation and was excluded.

The Linux host had an Intel Core i5-1335U. Both processes were pinned to logical CPU 2, whose SMT sibling is CPU 3. The host was shared and a separate compilation was active. Rust used the release profile with rustc 1.99.0. Node v26.12.0 ran the built TypeScript SDK. Each runtime made two independent invocations with two warm-up pairs then seven measured pairs per cell and stage per invocation. Absolute and compact execution order alternated every pair. Batches contained at least 24,000 envelopes, or 2,400,000 for the inexpensive JS pass-through-only control. Allocation of input packets, cache seeding, disk I/O, and correctness checks preceded the clocks. Serialization and reconstruction allocate their own outputs inside the timed loops. The consumers are included in all timings.

Rust recorded Linux thread CPU time and monotonic elapsed time. Node recorded main-thread user plus system CPU, whole-process CPU, and elapsed time. In the 16-player public compact read, median main-thread CPU was 4.40 µs/envelope, whole-process CPU 5.59 µs, and elapsed time 5.66 µs. The latter two can include helper work and time sharing the core. The replay excludes router queues, transport, volatile updates, simulation, browser scheduling and drawing. The JSON also gives each stage’s elapsed times and 10th–90th percentiles.

Reproduce on Linux by adding `OSAGE_CODEC_CORPUS=OUTPUT/source` to the absolute, turning load test with `OSAGE_REGIONAL_LOAD_REPORT=OUTPUT/capture.json`; start with an empty output directory. Build the TypeScript SDK and the release example `cargo build --release -p osage-proto --example reliable_suffix_cost`. Run the example with `OUTPUT` as its sole argument and redirect stdout to `OUTPUT/rust.jsonl`. Run `node packages/sdk-ts/examples/reliable-suffix-cost.mjs OUTPUT` into `OUTPUT/node.jsonl`. Repeat into `rust-repeat.jsonl` and `node-repeat.jsonl` using the same CPU affinity, then run `python3 worlds/paris/server/tests/experiments/compare-suffix-cost.py OUTPUT`. The original comparison receipt under `bench/out/agent-roadmap/regional-mixed-transport/codec` has SHA-256 `c04b839bac050e9346f1c98bf1c40ca7afbc61e77859e3066a3d99de98559c67`. [Capture and load setup](/algorithms/shared-region-tick.md)

# Failure modes

Invalid lengths, absent bases and unsupported negotiated types invalidate the stream. A fresh reader starts again with absolute snapshots. Datagram corruption is independent of the reliable history.

# Alternatives

Implicit reuse by every viewer failed on unmodified readers at join and re-entry. Absolutes remain the default when the reader omits the capability. [Legacy reader evaluation](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#reusing-an-unchanged-orientation-across-sporting-ticks)

# Oracle

The Rust codec checks exact bytes, lifecycle resets, removals, oversized values and invalid lengths. A scoped outbox test purges queued entries before the writer sees them and verifies that only the latest snapshot can feed a suffix. Real Paris SDK coverage exercises turns, spatial re-entry, ownership transfer, simultaneous legacy and capable WebSocket readers, and reconnection. [Paris reader tests](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_regional_display.rs)

On Grenelle, the frozen v1 TypeScript SDK and negotiated SDK on the same WebSocket gateway observed six identical body values and six identical gate values before and after reconnecting. Both first values arrived in absolute entry snapshots. A turn and a transfer A→B took place with both second-session readers connected. The negotiated reader restored five body changes per connection, while the legacy connection received zero suffixes. A separate scoped player walked 100.0000 m out of range and re-entered at +0.79 radians. Its restored rotation matched the ordinary reference for two adjacent complete displays.

The four original JSON reports and frozen executables are under `bench/out/agent-roadmap/regional-score-receivers/suffix`. The comparison receipt is SHA-256 `f1f4dde0191ebefd3cc8ee6c592fd64d011d5ab92b56de882b712a7da53f486d`. Reproduce using the regional load test with `OSAGE_REGIONAL_LOAD_TURNS=1`, `OSAGE_REGIONAL_LOAD_SUFFIX=off` or `mixed`, and the cooked Grenelle manifest. Name the reports `off-1.json`, `mixed-1.json`, `mixed-2.json` and `off-2.json`, then run the comparison tool on that directory. [Load setup](/algorithms/shared-region-tick.md) · [Report reader](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/compare-suffix-traffic.py)

Four S5 trials also exercised the ordinary sporting pages at a 100 m station. The target alone negotiated suffixes in the middle two runs. Both pages continued rendering the sporting scene and an independent observer continued receiving absolute updates. With both 1280 × 720 pages visible on SwiftShader, the per-page p95 render intervals were 487–544 ms for the absolute runs and 501–543 ms for the compact runs (rounded to whole milliseconds). The measured bandwidth saving therefore leaves frame cadence on the reference laptop open. [Probe and raw window format](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sport-frame-window.mjs) · [Scene and results](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sport.md#frame-intervals-on-two-live-sporting-pages-at-100-m)

A subsequent single-viewport trial timed the ordinary shooter with a separate headless target and spectator on B. Across four S5 runs the 232 submitted draws yielded 232 GPU elapsed queries on SwiftShader. The compact shooter's frame-interval p95 was 147.6 and 247.4 ms against paired absolute results of 196.6 and 295.0 ms. Within each pair the camera and sightline matched. Two repetitions on software leave reference-device performance open. [Single-viewport method and timings](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sport.md#one-visible-sporting-viewport-renderer-thread-and-gpu-timers)

# Reuse

Both SDKs expose the same Hello capability field. A Rust caller sets `hello.capabilities.as_mut().unwrap().suffix_components`; a TypeScript caller sets `hello.capabilities.suffixComponents`. To test sporting pose traffic, offer `paris.tag_display/1`. Diagnostics that need the actual compressed byte size should inspect the wire envelope before reconstruction.

[^wire]: The negotiated wire format and dictionary rules.
