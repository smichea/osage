---
type: Algorithm
title: Paris encoded page cache
description: Reuse verified scene payloads within a reader byte budget.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: three
    title: Three.js r187 Cache
    resource: https://github.com/mrdoob/three.js/blob/r187/src/loaders/Cache.js
  - id: views
    title: Offline controller view comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-walk-views.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:06:43Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Turning the walking camera brings small objects back into view. Releasing every mesh promptly caused 45 page reads for a 24-page scene.

# Idea

Keep private encoded bytes across changes of selection. Continue to retire the decoded geometry at each commit.

# Method

Use the page descriptor as a key in a reader-local insertion-ordered map. Move a hit to the newest position. On a miss copy the supplied byte range if it fits. Run the normal size, digest and decode checks on both paths. After successful decoding evict the oldest entries until the new copy fits. Skip admission for cancelled loads and closed readers.

# Invariants

Retained payload bytes never exceed the configured budget. Entries may include visible pages. A valid page can survive failure of a sibling in the same transaction. Disposal clears the map synchronously. A late completion cannot refill it.

# Cost

The [walking camera](paris-walk-views.md) replay measured the following over 58 frames[^views].

| Budget | Peak retained bytes | Reads | Hits | Evictions | Source bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| Disabled | 0 | 45 | 0 | 0 | 734,003 |
| 12 KiB | 12,251 | 32 | 13 | 12 | 718,849 |
| 16 KiB | 16,215 | 24 | 21 | 0 | 711,438 |
| 32 KiB | 16,215 | 24 | 21 | 0 | 711,438 |

All camera variants decoded 45 pages and peaked at 1,401,916 tracked geometry bytes. At 16 KiB the sum of the two measured peaks is 1,418,131 bytes, close to the fully resident 1,418,272. Map overhead, one candidate copy during admission, source storage, decoding scratch and GPU allocations are outside these counters.

# Failure modes

Large pages bypass retention. Repeated decoding still costs CPU time. The offline source counts measure neither network traffic nor frame latency. The 16 KiB experiment followed the observed 32 KiB peak and needs confirmation on other routes.

# Alternatives

D-583 compares immediate eviction, full residency and Three.js Cache[^three]. Full residency also needed 24 reads and decoded only 24 pages here.

# Oracle

Run `python3 -m unittest test_city_skyline.SkylineTests.test_moving_window` in worlds/ville-paris. Exercise promotion, eviction, private copies, corrupt data, retry, disposal and delayed completion. Run the walking camera oracle for identical visible digests, decoded peaks and pixels. All three budgets matched the reference at every sampled pose.

# Reuse

Set `cacheBytes` on a [city reader](../modules/paris-skyline.md) and inspect `cacheStats()` separately from the geometry snapshot. Default zero preserves the original read behaviour.

[^three]: Three.js exposes explicit removal without an automatic byte limit.
[^views]: The offline test awaits each selection before rendering and compares RGBA pixels.
