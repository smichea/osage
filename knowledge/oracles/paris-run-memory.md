---
type: Attested Computation
title: Paris continuous run memory
description: Check settled frames and Linux process samples across every outbound running block.
status: draft
tags: [oracle, paris, streaming, memory]
runtime: shell
parameters:
  - { name: INVENTORY, type: path, required: true }
  - { name: TRACE, type: path, required: true }
  - { name: DIRECTORY, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-replay.mjs
  receipt: [elapsed, run, width, samples, misses, blocks, districts, regressions, maxGap]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-run-memory.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T05:57:30Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

From worlds/ville-paris use absolute paths for the D-837 inventory,
raw controller trace and prepared directory. Supply the inventory
beside its content folders. The Linux browser needs readable process
rollups. Keep the loopback host and test runner outside its tree.

```sh
out=$(mktemp -d)
OSAGE_CITY_RUN_MEMORY=1 node visit/route/check-city-replay.mjs \
  "$INVENTORY" "$TRACE" "$DIRECTORY" > "$out/run.json"
python3 check-run-memory.py "$out/run.json" "$DIRECTORY"
python3 -m unittest test_run_memory
```

Choose the forward grid run once and start real-time playback.
Aggregate settled draws by trace digest and block index. Record the
first and last tick, number of observed paints, largest settled
tick gap, district transitions and per-block maxima. Sum the
[atlas, encoded cache and trace buffers](../modules/paris-city-replay.md#settled-replay-memory)
at each observation before taking the maximum. Recompute the trace
size from the block width and the three samples of padding on each
side, clipped at both ends. A second decoded block is observable
only while staged for prefetch.

Use the [process sampler](../techniques/paris-browser-memory.md)
once per second. Reject a changing process set inside a reading
and retain the lost slot with its tick. Report membership changes
between successful samples. Recompute process totals and peaks
from individual PID records. Require a sample and a settled draw
in each block, matching trace hashes, ordered ticks, both endpoints
and district changes within the largest settled tick gap.

The checker verifies the directory filename digest. It relies on
the replay host for inventory validation and on the observer for
per-block maxima. A recorded paint does not certify screen presentation.
The sample tick precedes the process scan. Process totals include
browser overhead, and samples may miss short allocations. A single
pass does not establish a repeated-route memory bound.
