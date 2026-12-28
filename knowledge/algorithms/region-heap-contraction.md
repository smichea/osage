---
type: Algorithm
title: Region heap contraction
description: Detect sustained reductions in membership and allocated memory before requesting page release in an instrumented Linux region.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/shared_tick.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [region, simulation, memory]
sources:
  - id: load
    title: Local district load oracle
    resource: https://github.com/smichea/osage/blob/main/knowledge/oracles/paris-district-load.md
  - id: check
    title: Independent load checker
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-district-load.py
generated: { by: "OpenAI/Codex", at: "2026-12-18T20:31:29Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A region that temporarily hosts 64 clients can retain several megabytes after the population returns to 16. The fixed release diagnostic[^load] requires prior knowledge of the dispersal tick and acts on all four processes.

# Idea

Remember the membership at the largest observed heap use. Request release only after a sustained fall in both measures with substantial free arena space.

# Method

With the GNU/Linux region-heap-probe feature and OSAGE_REGION_HEAP set to adaptive, sample at the [shared clock](shared-region-tick.md) midpoint once per logical second. Add allocated arena and mapped bytes from mallinfo2. Record a new high and the current admitted population on a strict increase. Count a low observation when the region has caught up to the coordinator, the original population was positive, at most half remain, use dropped by at least one third and at least 4 MiB, and at least 4 MiB of free arena space is reported. Any other observation resets the streak.

The D-611 experimental mode `adaptive-empty` changes the absolute drop and free arena floors to 3 MiB when the current admitted count is zero. It keeps both at 4 MiB at any positive population. The lower threshold is based on the 3.4 MiB decrease seen on emptying the smaller pilot workers. A zero-player region still runs its residents.

After two consecutive low observations request malloc_trim(0). Forget the high and skip the next 30 observations for decisions, regardless of the allocator's return value. The next comparison needs a new peak. Resetting the peak preserves the selected floor mode.

# Invariants

At most one attempt per eligible drop. No attempt during catch-up. The mode never reads a scenario-specific target tick. Observation and fixed-tick modes retain their separate semantics.

# Cost

Constant decision state and one allocator query per sample. The diagnostic also scans spatial view keys and counts subscriptions. These probes and any release run on the update thread and contribute to step latency.

# Failure modes

A transient spike between samples may go unseen. The process heap includes other threads and allocator caches. A return value of one does not quantify bytes released. The thresholds were selected from a single pilot and a global allocator operation can delay other threads.

# Alternatives

D-604 compares observation alone and a release at tick 480 on every worker. D-603's two-arena controls lacked a complete warm history.

# Oracle

The Rust unit test covers threshold equality, interrupted streaks and a second peak after cooldown. The independent Python checker[^check] recomputes the first trigger from the 22 observations and step membership. The cooldown exceeds the test duration. The pilot expects a single attempt on worker zero. It checks all four workers for stale views, missing members and unexpected subscriptions.

The [continuous district trial](../oracles/paris-district-endurance.md) checks subsequent triggers by skipping thirty samples after each reconstructed release. Four successive concentrations triggered the hub once each. The workers that emptied still exceeded the final RSS gate.

# Reuse

The `adaptive-empty` variant requires the [continuous trial](../oracles/paris-district-endurance.md). Use the [district load oracle](../oracles/paris-district-load.md) with OSAGE_Q20_HEAP set to adaptive and OSAGE_Q20_MEMORY set to 1. This mode is opt-in. Test representative workloads and longer cycles before choosing operating thresholds.

[^load]: The fixed release screen uses the same process, population and timing counters.
[^check]: The attester reads the emitted receipts independently of the Rust state machine.
