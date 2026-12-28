---
type: Technique
title: Paris browser memory
description: Sample a Chromium process tree during continuous playback across a district boundary.
resource: https://github.com/smichea/osage/blob/main/packages/sdk-ts/bench/browser-memory.mjs
licence: MIT OR Apache-2.0
tiers: [T1, T2, T3, T4]
status: draft
tags: [memory, paris, streaming]
sources:
  - id: proc
    title: Linux proc filesystem
    resource: https://docs.kernel.org/filesystems/proc.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T16:01:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# What it does

Measure the browser cost of a [municipal replay](../modules/paris-city-replay.md)
including renderers, helpers and shared mappings.

# How

Extend the [region sampler](../oracles/paris-district-load.md) to
dynamic descendants. Traverse parent links from the spawned browser,
read each Linux smaps_rollup[^proc] and repeat the traversal. Require
the same PID set before and after each sample and across measured laps.
Sum RSS, PSS and anonymous PSS independently in KiB. RSS includes a
shared mapping for each process using it. PSS apportions its pages
among users. Retain the process roles to locate changes.

The [city replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-city-replay.mjs)
and [browser role comparison](../algorithms/latest-frame.md) use the
same sampler. The shorter role comparison checks membership within
each sample and records the count separately across observations.

# Settings per tier

Run only as a Linux diagnostic with a readable proc filesystem.
Use the same 640 × 480 software viewport across runs.

# Cost

Two process listings and one rollup and command line per process
per observation. The report includes collection time in milliseconds.

# Limits

Snapshots are asynchronous. Brief peaks and transient processes can
escape them. PSS depends on sharing with other applications. A
short playback window does not establish citywide memory stability
or hardware GPU consumption.

# Oracle

From the route directory use
`OSAGE_CITY_PROCESS_MEMORY=1 node check-city-replay.mjs INVENTORY TRACE DIRECTORY`
with D-837 files. Start 150 ticks before the block containing the
district change. Allow normal animation frames and speculative reads
until at least 360 ticks elapse. Require the district transition and
a trace buffer larger than both endpoint buffers. Take twelve samples
at half-second intervals plus observations before and after playback.
Keep six startup passages and one reference passage separate from
the ten measured repetitions. Compare the last measured start to
the reference start. Reject a missed half-second deadline, reversed
tick order, missing transition or different process membership.
The first two passages alone were insufficient to isolate startup
processes in the initial trial.

The [continuous run](../oracles/paris-run-memory.md) extends this sampler to every outbound running block at one-second intervals.

# Reuse

Keep the server and collector outside the measured process tree.
Compare starts at the same tick separately from playback peaks.

[^proc]: Linux reports proportional and resident totals per process.
