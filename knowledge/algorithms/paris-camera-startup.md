---
type: Algorithm
title: Paris camera index startup
description: Prepare the camera hierarchy between draws while serving exact flat queries.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-skyline.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, streaming, rendering]
sources:
  - id: sweep
    title: Preparing a bounded camera sweep while idle
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-idle-sweep.js
  - id: views
    title: Municipal selection comparison
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-camera-index.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-18T19:19:44Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Building the [camera hierarchy](paris-camera-index.md) synchronously can delay the first selection even when the visible set is small.

# Idea

Start with an exhaustive query and use [temporary groups](paris-camera-groups.md) progressively while the private builder runs. Borrow the idle scheduling approach of the walking camera sweep[^sweep]. Directory immutability lets the builder continue through pose changes.

# Method

Through 32 descriptors scan directly. From 33 to 512 build immediately. Larger directories schedule one idle callback with a 100 ms timeout or use a timer if idle scheduling and cancellation are unavailable. These thresholds are implementation choices. A generator checkpoints every 256 descriptor operations across ID preparation, bounds, partition and fallback. Advance at least one chunk per callback. Continue only while elapsed time is below 2 ms and any supplied deadline has over 0.5 ms left. Publish the completed root once.

# Invariants

No hierarchy nodes are built during the first large selection. Before publication the query sees a grouped prefix and a flat suffix. After publication it sees the entire hierarchy. It preserves current local pages, exact visible descriptor identities and insertion order. At most one callback is outstanding. Disposal cancels that callback and releases the generator. A stale callback after disposal cannot restart work.

# Cost

Three D-588 headless Chromium comparisons before grouped selection used fresh tabs, real idle deadlines and one fixed camera on the 16,495-descriptor municipal fixture[^views]. The synchronous control drains the same generator in one call. Times are milliseconds.

| Run | Synchronous first selection | Deferred first selection | Longest build slice | First observed completion | Flat queries |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 146.2 | 17.6 | 2.5 | 845.8 | 51 |
| 2 | 92.5 | 15.8 | 2.4 | 844.5 | 51 |
| 3 | 107.2 | 17.8 | 2.2 | 914.0 | 55 |

The final 5,219 nodes needed 659,272 tests across 339 perspective queries in the Node comparison, matching D-587. The first selection excludes descriptor loading, local window selection, asset reads, decoding and drawing.

# Failure modes

The 2 ms target can be exceeded between checkpoints. Heavy load can leave only timeout callbacks and prolong flat scanning. Single-camera scans exceeded a 60 Hz frame interval in some runs. Multiple views cost additional scans. The measurements do not establish interactive frame rate.

# Alternatives

D-588 compares immediate construction with deferred publication. Immediate construction avoids repeated scans but delays the first view. With no spare callback time, returning exact results takes precedence over preparation speed.

# Oracle

From worlds/ville-paris run with the pinned municipal inventory.

```sh
node visit/route/check-city-camera-index.mjs "$INVENTORY" --browser
python3 -m unittest test_city_skyline.SkylineTests.test_moving_window
```

Check the fixed selection on every animation callback until ready, compare both policies to the exhaustive reference and check 347 camera selections after preparation. The loader fixture exercises exhausted deadlines, coincident centres, idempotent disposal and a stale callback.

# Reuse

The [skyline reader](../modules/paris-skyline.md) owns the builder. For direct tests pass an asynchronous callback scheduler returning a cancellation function as the second argument of `cityCameraIndex`. Explicit null forces synchronous preparation.

[^sweep]: The walking sweep prepares speculative camera work in spare time.
[^views]: The browser test uses local modules and a temporary profile. The Node path exercises the timer fallback.
