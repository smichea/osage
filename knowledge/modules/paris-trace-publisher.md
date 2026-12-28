---
type: Module
title: Paris controller trace publisher
description: Publish immutable controller blocks at cook time and register a replay without reading sample bodies.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_trace.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, replay]
sources:
  - id: host
    title: Local visit host
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/serve-visit.py
  - id: check
    title: Disk and HTTP trace comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_city_trace.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T05:45:49Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Start the [municipal replay](paris-city-replay.md) from an explicitly pinned controller directory. The host[^host] can serve a route without the source JSON.

# Concepts

The source digest identifies the original walk. The directory digest identifies its exact [block encoding](../algorithms/paris-trace-pages.md). Both are in the HTTP descriptor.

# Architecture

The [checkpoint audit](paris-city-walk.md) writes raw trace data and compressed blocks together. The grid
export supplies one projected run at a time. Both paths reuse the
same block encoder as the standalone converter. The source writer
sorts keys and encodes X/Z and height arrays in slices of 4,096
rows, joining their interiors with commas. Hash the exact bytes
as they are written. Finish all session validation before installing
the raw JSON file and finally the directory under pages. Each completed temporary file replaces its target in the same folder. Registration verifies the root digest and inventory binding, validates page counts and sizes and registers paths. Each request checks the actual bytes against the filename before serving immutable content. The browser independently verifies the response.

# Interfaces

A checkpoint audit publishes [district changes](../algorithms/paris-trace-districts.md) automatically. For a separate conversion add `--footprint "$FOOTPRINT"` to the command below, using the matching footprint manifest. Without it the legacy directory has no labels.

From worlds/ville-paris, convert an existing digest-named trace and pass the resulting JSON file to the host.

```sh
directory=$(python3 city_trace.py "$TRACE" "$OUT/pages")
python3 serve-visit.py --city-replay "$INVENTORY" "$directory"
```

With a fresh checkpoint audit use pages followed by the digest in checkpoints.trace.directory and the .json extension. The original trace argument remains supported.

D-671 also accepts four [grid survey](paris-city-walk.md) runs.
Route labels `grid-walk` and `grid-run` distinguish speeds.
On the D-660 visit the 4–35 mixed survey produced 46,334 positions
across 80 blocks. The raw trace used 2,224,381 bytes. Compressed
blocks used 455,301 bytes and the directory used 6,706 bytes.
The forward walk enters district 15 at tick 12,020, the forward
run at 4,210. Both start in district 16. The continuous 28–26
control stays in 15 across all 644 positions. Run
`python3 -m unittest test_city_trace` with `OSAGE_GRID_EXPORT`
set to the replay receipt and `OSAGE_TRACE_DIR` to the export folder
(default `traces` beside the receipt) to check page bytes, digests,
schedule lengths and district changes against raw samples.

# Invariants

The directory is published last. Both paths use the same encoder and produce the same digest for the same input, labelling options and encoder environment. A missing or truncated block fails registration. A same-size altered object fails on request. Only the selected directory and listed objects are served in prepared mode.

# Knowledge

Run `python3 -m unittest test_city_trace` for publication, repair and HTTP checks[^check]. On five alternating local registrations, median city_replay time was 299.442 ms with the original trace and 8.343 ms with prepared pages. Both include inventory registration and exclude interpreter startup. The 103 files used 487,970 logical bytes and 839,680 allocated bytes locally.

## Long export comparison

D-840 repeated each of the four D-837 tracks twenty times by
alternating forward and reversed sample order, omitting the duplicate
point at every seam. This stresses publication on 2,861,844 samples.
It does not replay the controller over the repeated route. On Linux
the peak Python RSS from /proc/self/status (VmHWM) fell from 906,284
to 97,752 KiB in two fresh processes. The previous whole JSON round
trip took 29.18 s and the streamed writer took 28.59 s. Compare
memory here, as concurrent load was uncontrolled for timing.

The 136,154,664-byte raw file, 4,772 block references, district
changes and directory matched byte for byte. The independent
D-837 simulation and publication also retained its complete receipt.
The streaming writer still needs one projected run, directory metadata
and the caller's original input. The standalone JSON converter
continues to load an existing source file in full.

# Reuse

Compare both paths with `node visit/route/check-city-replay.mjs "$INVENTORY" "$TRACE" "$directory"` and the same command without the last argument. The checker uses the original JSON as its independent reference.

# Limits

The operator selects a trusted derived root. Registration cannot prove that the declared source generated those blocks without replaying the cook. Metadata checks scale with block count. Interrupted publication can leave unreferenced objects. Atomic rename provides no power-loss durability guarantee.

[^host]: The host also accepts a raw trace for in-memory preparation.
[^check]: Tests compare stored and in-memory objects and exercise an interrupted or corrupted edition.
