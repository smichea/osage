---
type: Attested Computation
title: Draw intervals on the live S6 walk
description: Locate long draw intervals on both the travelling and stationary Grenelle pages.
status: draft
tags: [oracle, paris, walking, qualification]
runtime: shell
parameters:
  - { name: manifest, type: path, required: true }
  - { name: folder, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-bollard-scope.py
  receipt: [format, scene, qualification, measurement, manifest, store, receipt, frames_sha256, browser, build, sources, walk, pages]
attester:
  resource: https://github.com/smichea/osage/blob/main/tools/attest-city.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T05:00:40Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Select one complete courtyard and Passy visit manifest. Use an offline
browser build and a local Paris server with development credentials.
The [scope probe](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bollard-scope.mjs)
drives the traveller with keyboard events. The witness stays at spawn.

```sh
python3 worlds/ville-paris/check-bollard-scope.py "$BUILT" "$SERVER" "$MANIFEST" "$OUT" --courtyard-and-passy --frames
python3 tools/attest-city.py s6-frames "$MANIFEST" "$OUT" > "$OUT/draw-report.json"
```

# Computation

Both headless Chromium processes use SwiftShader. The ordinary animation
loop in [client.js](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/client.js)
calls the probe after drawing. Each page records monotonic time, last
delivered tick and output buffer dimensions. Measurements begin after
the bollard action and end after the final return. Each station marker
comes from that page's clock. The two clocks have independent origins.
Photo capture and steering delays remain in the recording.

Verify the manifest and objects, photos, visitor histories and route
as in the [paired check](paris-s6-evidence.md). Check the trace digest,
actor identities, clocks, dimensions and tick order against all stops.
Reject interruptions and overflow. Sort intervals to compute nearest-rank
percentiles. Attribute each interval to the zero-based destination at
its start. The tail after arrival is separate. Empty legs have no
percentiles. Expose both incomplete boundary intervals separately.
The rolling HUD drops long gaps. This probe retains them. Capture is
linear in draws, bounded at 150,000 rows per page. Offline sorting
costs O(n log n) time and O(n) space.

# Results

Report each page separately. A gap measures time between draw returns,
including scheduling and back pressure. GPU completion, display refresh,
the cause of a stall and release tier performance remain unknown.

D-830 observed tagged dressed manifest `788e24d3…`. Both buffers stayed
at 427 × 252. All 58 markers and both histories passed. Each phase pools
the individual intervals for its destinations, including gaps across
the photo stops. Values below are milliseconds.

| Destination indices | Traveller intervals | Median | p95 | p99 | Witness intervals | Witness p95 |
|---|---:|---:|---:|---:|---:|---:|
| Courtyard 0–8 | 1556 | 44.5 | 218.8 | 255.1 | 362 | 320.1 |
| Return 9–17 | 2825 | 34.4 | 67.5 | 84.2 | 346 | 348.7 |
| Passy 18–37 | 1714 | 85.3 | 222.6 | 260.9 | 562 | 309.2 |
| Return 38–57 | 1024 | 121.5 | 377.9 | 442.0 | 552 | 299.5 |

The traveller's worst interval was 479.4 ms between ticks 10812 and
10827 after the Passy stop. The witness peaked at 789.6 ms between
ticks 6721 and 6744. The traveller's direction changed at the photo.
A controlled comparison at fixed positions is needed to isolate the
cost of looking toward Grenelle.
