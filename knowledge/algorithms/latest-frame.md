---
type: Algorithm
title: Keeping the latest scene frame
description: Bound outstanding scene snapshots without delaying reliable participation.
resource: https://github.com/smichea/osage/blob/main/packages/sdk-ts/src/latest-frame.ts
licence: MIT OR Apache-2.0
status: draft
tags: [performance, browser, rendering, missions]
sources:
  - id: canvas
    title: OffscreenCanvas with a worker
    resource: https://web.dev/articles/offscreen-canvas
  - id: tokio
    title: Tokio watch
    resource: https://docs.rs/tokio/latest/tokio/sync/watch/index.html
  - id: raf
    title: Window requestAnimationFrame
    resource: https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame
generated: { by: "OpenAI/Codex", at: "2026-12-20T16:21:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A player learns where to go with one tick left to make the decision.
Drawing a long frame on the page delays receipt of the information
and the ability to respond. Forwarding every frame to a worker keeps
the controls live but leaves the player looking at the past.

# Idea

Separate the reliable state of a [browser participant](../modules/browser-participant.md)
from drawing the current scene. Move costly canvas work to a dedicated
worker[^canvas]. As in a latest-value channel[^tokio], a waiting
consumer needs only the most recent complete snapshot.

# Method

Give a renderer a fresh `LatestFrame<T>` and its own reply channel.

1. When idle, submit a complete immutable snapshot with a fresh serial.
   Transfer buffers only when dispatching to the worker.
2. While busy retain a single replacement. New arrivals can displace
   that replacement. The return value of `submit` counts displacements.
3. On draw completion, echo the serial to `complete`. Only the active
   serial can free the renderer. Dispatch the latest waiting snapshot,
   if any, immediately.
4. On disposal or worker failure close the queue, retire the channel
   and clear the canvas. A synchronous send exception closes the queue.

# Invariants

At most one job has reached the renderer and one can be waiting.
A stale or duplicate completion cannot release a newer draw. Never
queue deltas, inputs, prompts, observations, audio cues or order
results here. Such events need their original order and delivery
semantics. The page consumes them independently.

# Cost

Constant work per submit or completion apart from dispatch. The
queue retains one waiting reference. Include the active frame when
budgeting snapshot storage. At two float coordinates per marker
for 512 markers that means up to 8 KiB of outstanding payload.
Snapshot construction, transfer overhead, browser storage and
resources held by the renderer are extra.

# Failure modes

A lost acknowledgement stalls drawing until the owner replaces the
renderer. A worker cannot remove a long draw already in progress.
An expensive page callback can still delay input. A hidden tab can
suspend animation callbacks[^raf]. Keep receipt renewal independent
of these callbacks. Never reuse a transferred buffer or a worker
with an old assignment's private state.

# Alternatives

The main-thread control avoids a worker and message passing. The
ordered worker is the stronger control for responsiveness. It
preserves obsolete snapshots too. Dropping every arrival while busy
can lose the final state if the producer stops before the next draw.

# Oracle

[Queue tests](https://github.com/smichea/osage/blob/main/packages/sdk-ts/test/latest-frame.test.ts)
hold a draw over 512 replacements and check acknowledgement order and
disposal. The [browser test](https://github.com/smichea/osage/blob/main/packages/sdk-ts/test/browser/client.mjs)
uses the same [independently paced region](role-watch.md) for all
schedules. See the [commands](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#compare-drawing-and-control-under-load).
The region commits the cue at tick 40. An automated button press on
the next page animation callback sends a choice based on the received
message. A departure at 41 reaches the appointment at 111, before
the exclusive deadline at 112. Compare all commits to a direct run
with the actual order.

The scene uses a 640 × 360 software canvas. T1 draws one rectangle
per marker and T4 draws four. One injected 950 ms CPU task starts
on the first draw after the routine watch at or beyond tick 36.
The scene has 512 synthetic markers and just one connected participant.

On 20 December 2026 three executions with memory sampling ran on
an Intel Core i5-1335U using Linux, Node 26.12.0 and headless Chromium
155.0.8059.84 with GPU acceleration disabled. Each row gives the median
of three fresh profiles. Other workspace checks ran concurrently.
The main-thread control missed the deadline in all three trials.
All nine worker trials met it at 111. All twelve runs matched direct
execution and received the final watch.

| Draw path | Order tick | Cue to order commit, ms | Peak outstanding | First subsequent snapshot age, ms | Peak sampled PSS, MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Main T1 | 43 | 433.412 | 1 | 0.1 | 387.1 |
| Ordered worker T1 | 41 | 133.374 | 58 | 936.0 | 388.9 |
| Latest worker T1 | 41 | 133.119 | 2 | 2.7 | 391.7 |
| Latest worker T4 | 41 | 133.391 | 2 | 3.8 | 401.3 |

Measure cue to order between region commits. Measure snapshot age on
the page from building the next submitted snapshot to receiving its
draw completion. The main thread stopped producing snapshots during
the stall, so its next snapshot was fresh after a long interruption.
The ordered worker kept 232 KiB of outstanding position payload at
peak. Either bounded worker retained up to 8 KiB. Both displaced a
median of 56 snapshots. The [Linux sampler](../techniques/paris-browser-memory.md)
measured 10 or 11 Chromium processes within each of 60 samples,
costing 24 to 125 ms each. The reduction in outstanding payload did
not produce a measurable reduction in browser PSS.

| Draw path | Page callback gap, ms | Draw completion gap, ms | Cue receipt to scripted input, ms |
| --- | --- | --- | ---: |
| Main T1 | 16.7 / 17.1 / 952.8 | 16.7 / 17.1 / 966.7 | 1.3 |
| Ordered worker T1 | 16.7 / 17.2 / 20.1 | 16.7 / 18.6 / 966.9 | 6.4 |
| Latest worker T1 | 16.7 / 17.2 / 19.4 | 16.7 / 17.9 / 966.8 | 4.3 |
| Latest worker T4 | 16.7 / 16.9 / 20.4 | 16.7 / 17.3 / 966.6 | 3.7 |

Gaps are the per-run median, 95th percentile and maximum, summarized
across runs. The page measures callback times on one local clock.
The main-thread receiver gets its cue late, so its short interval
from receipt to input misses most of its delay. The worker preserves
the opportunity to act. Bounding its queue improves freshness after
the stall. The scene itself still has a gap of nearly one second in
every case. No physical display timing, human reaction time or
network outside loopback is measured here.

# Reuse

Apply to expensive map views, camera snapshots or complete pose
palettes. The [walking crowd test](../oracles/walking-crowd.md)
replaces complete root snapshots while sampling individual walk
phases. Publish prompts over a separate live interface. The
[participation example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#participate-through-the-typescript-sdk)
shows how to send a transferable snapshot to a dedicated worker.

[^canvas]: [OffscreenCanvas with a worker](https://web.dev/articles/offscreen-canvas).
[^tokio]: [Tokio watch](https://docs.rs/tokio/latest/tokio/sync/watch/index.html).
[^raf]: [Animation callbacks](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame).
