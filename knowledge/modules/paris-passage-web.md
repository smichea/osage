---
type: Module
title: Paris browser passage acoustics
description: Route nearby steps and impacts through the connected rooms of a visit.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/passage-web/src/lib.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, audio, wasm, replication]
generated: { by: "OpenAI/Codex", at: "2026-12-16T18:43:46Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Use the [native acoustic graph](paris-acoustic-passage.md) for nearby
contacts without adding a solver to the walk predictor or audio thread.

# Concepts

One WebAssembly instance belongs to one connection. The loaded graph
supersedes the static courtyard recipe for remote contacts. The optional
courtyard demonstration continues to use its authored source.

# Architecture

The visit loads the module only for a world advertising both component
types. The [receiver](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/road-audio.js)
reads the current SDK snapshot after compilation, then refreshes changed
entities before processing onsets. A completed load cannot replace a newer
connection. The client rotates the returned world vector into camera space.

# Interfaces

Copy an encoded Passage into the buffer returned by passage_input, then
call passage_replace with the entity and open flag. Use passage_remove on
departure. Copy the six doubles at the address returned by passage_route
before the next query. Zero means no route data. The first three doubles
are the apparent displacement and the rest are band energy fractions.

# Invariants

Match the door identifier on the same entity. Withdraw the old geometry
on mismatched or invalid replacements. Preserve full unsigned entity IDs.
An empty loaded graph leaves contacts direct.

# Knowledge

[Routing comparison and limits](../algorithms/paris-passage-routing.md)

# Reuse

Run from the repository root with the SDK built and Chromium installed.

```sh
cargo build --release --target wasm32-unknown-unknown -p osage-paris-passage-web -p osage-sound-web
cargo test --release -p osage-world-paris -p osage-paris-server --features road-animation --test road_passages
d=$(dirname "$(ls -t target/release/build/osage-world-paris-*/out/impact_descriptors.bin | head -1)")
w=target/wasm32-unknown-unknown/release
r=worlds/ville-paris/visit/route
node "$r/check-road-audio.mjs" "$w/osage_sound_web.wasm" "$d/impact_descriptors.bin" "$w/osage_paris_passage_web.wasm" "$d"
python3 "$r/check-passage-browser.py" "$d"
```

# Limits

The Chromium trial exercises the visit HTTP handler, streaming loader,
SDK and routing. Node drives the worklet separately with simulated clocks.
The [arrival replay](../oracles/pedestrian-impact.md#connected-courtyard-arrival) also reads the regional geometry and three actual door revisions. A live two-door street and a device listening trial remain open.
