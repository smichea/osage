---
type: Attested Computation
title: Single-region control for a transferred walker
description: Replay 48 distinct browser strides and door changes on one Paris region and compare every regional position and both clients’ door revisions.
status: draft
tags: [oracle, walking, replication, region]
runtime: shell
parameters:
  - { name: manifest, type: string, required: true }
  - { name: wasm, type: string, required: true }
  - { name: bin, type: string, required: true }
  - { name: receipt, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-threshold-control.mjs
  receipt: [path, capture, matchedRevisions, actor, door, decisions, steps, views, manifest, serverHash]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-threshold-control.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-16T03:13:34Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Use a successful [browser outage](door-recovery.md) receipt with
`--queued-walker --close-pending --reopen-pending --distinct-headings`.
Supply the original manifest, Paris motion Wasm and the directory
containing the same Paris server and development credential helper.
The built SDK and a Node runtime supporting WebSocket and session
storage are required. Run on isolated Linux loopback.

```sh
TMPDIR=/var/tmp unshare -Urn sh -c 'ip link set lo up && exec node "$@"' node \
  worlds/ville-paris/visit/route/check-threshold-control.mjs \
  "$manifest" "$wasm" "$bin" "$receipt"
```

The runner accepts further receipt paths, each containing one JSON
object. Each run builds the same staged scene in a fresh store, verifies
both manifest digests and the executable digest, and starts only the
courtyard region. The coordinator must have one member and no transfer
operation. The door remains at epoch 1.

Two SDK clients join over WebSocket. The first sends the recorded
commands in two packets before capture. The second applies four
door edits while the clock is held. Compare the actor, door, grant
position, step numbers, ticks, panel states and all three position
components exactly. Check the acknowledged final pose and require
both control clients to observe revisions 0 through 4.

`matchedRevisions` lists edits compared by effective tick. Receipts
with a panel timeline require all four. Earlier receipts preserve
only the closing and reopening ticks inside the 24-tick walk.
The replay does not test transport loss, replacement or frame timing.
[Procedure and results](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/walker-handoff.md#single-region-browser-input-control)
