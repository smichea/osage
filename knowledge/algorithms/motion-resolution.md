---
type: Algorithm
title: Moving resolution from completed GPU work
description: Select the source size for a moving WebGL view and withdraw reductions with little measured benefit.
resource: https://github.com/smichea/osage/blob/main/crates/osage-hologram/web/motion-resolution.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, web, performance, resolution]
sources:
  - id: pool
    title: Three.js WebGL timestamp query pool
    resource: https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl-fallback/utils/WebGLTimestampQueryPool.js
  - id: crowd
    title: Existing crowd resolution and optional geometry controller
    resource: https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-crowd.ts
  - id: comparison
    title: Replay of completed drawing costs
    resource: https://github.com/smichea/osage/blob/main/tools/check-motion-budget.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-25T21:36:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

The [fixed moving viewport](spatial-resolve.md) always uses
65% of each dimension in the normal walking comparison. This
can cost unnecessary detail on a fast renderer and still be
too expensive on a slower one. The copy and display filter
can cost more than the saved pixel work.

# Idea

Compare repeated GPU observations with a local time budget.
Time the complete colour pass, including nested reflections,
copy and display reconstruction. Keep a reduced size only
when it meets the threshold or saves useful time. Leave the
motion decision, input and simulation with the caller.

# Method

Start at one, then try 0.65 and 0.5 on both axes. Group
completed observations at one scale into blocks of five.
Use the median. If the first three all exceed the deadline,
the final median must also miss it. Use the three-value median
immediately for a downward trial when eligible. Keep the
five-value median at the floor, during a retry delay and for
recovery. Early and final cost estimates can differ.

Try a lower level above 86% of the target. During a descent
keep the first level whose median reaches that threshold.
If none does, retain the previous best unless a smaller
source saves more than 5%. Return to the better measured
level after an unsuccessful trial at the floor. Delay another
descent for twelve blocks, then up to twelve more while the
cost remains within 5% of the restored reference. This delay
never blocks recovery.

Recover one step after three consecutive blocks under 80% of
the target multiplied by the current to next pixel area ratio.
This assumes all costs grow with area. It can be conservative
when the next step removes the display filter.

An increase can fail if the next grid also increases geometry
or another cost faster than pixel count. Keep the third fast
block's median as a reference. If the very next block triggers
a descent, keep the same recovery boundary and restrict the
first nine blocks at the lower resolution. Require a cost
more than 5% below that reference as well as the usual area
headroom on those blocks. If a subsequent attempt fails with
its reference within 5% of the preceding one, protect 21
blocks instead. With the three confirmation blocks, an
unchanged fast source can retry in 60 or 120 observations.
An immediate improvement can still qualify in 15.

Clear the comparison on a successful first block, a further
descent or reset. Withdrawing an unhelpful reduction does not
start a recovery trial. Pausing discards an unfinished
promotion comparison. After a confirmed failure retain the
smaller source and any remaining delay through a pause.

Use elapsed queries[^pool] in submission order. Only read an
available result. Discard the queue after a scale change and
clear partial observations on a disjoint interval. Recheck
the actual size before drawing. An interrupted or cancelled
draw has no sample. Pause between gestures. If a trial is
unfinished, resume at the best completed level.

# Invariants

Use a single timer owner per context. The disjoint flag is
shared. Avoid starting or ending another owner's active
query. Use only one scale from detail selection through the
copy. Moving at scale one draws directly without a copy.
Restore the full display at rest. Reset the budget when the
output dimensions change or the context is recreated.

# Cost

At most four live queries and five stored block samples. Two
additional medians and one counter track rejected increases. With
four queries pending, keep drawing and omit the measurement.
There is no wait loop or frame readback in the controller.
Query API calls, allocation on size changes, clipping,
reflection, filtering and presentation still cost time.

# Failure modes

A missing extension, zero counter precision, invalid duration
or result older than eight draw opportunities selects the
fixed 65% path. A reset can reacquire the extension. A
temporary conflict skips timing. The caller must report
context loss even while idle. The feedback excludes CPU
setup, input queues and display latency. Consecutive windows
can observe different content. A change in the bottleneck at
the same total cost can be invisible for 120 observations.
When only the cost of the higher grid falls, the smaller grid
can persist until the next trial. Repeated retries remain
possible. The floor can miss the deadline.

The first smaller block can be slow after a failed rise.
This alone cannot distinguish transient load from a high
cost on the larger grid. An early retry can miss again just
before the larger grid becomes affordable. Compare the
[masked failures](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1193--keep-the-full-retry-window-after-a-masked-failure)
at 30 and 60 Hz. Both controllers had the same p95 while
recovering at different times.

# Alternatives

The [crowd controller](crowd-resolution.md)[^crowd] removes
optional geometry first. It uses two slow observations in
twelve for reductions, then a settling period and 48 fast
observations for recovery. Keep it independent. A fixed
choice avoids trials and changes in sampling density.

# Oracle

Run the [browser motion check](../oracles/render-modules.md#motion-viewport)
and the [cost replay](https://github.com/smichea/osage/blob/main/tools/check-motion-budget.mjs)[^comparison].
Compare deadlines, time to recover and reductions under
constant load and repeated bursts. See the [roadmap measurements](https://github.com/smichea/osage/blob/main/design/11-roadmap-review.md#d-1177-and-d-1178--gpu-feedback-during-movement).

# Reuse

Create `motionResolution(gl, targetMs)` once per WebGL2
context. Call `select(width, height)` with physical output
dimensions before selecting detail. Call `draw(render)` once
with a synchronous callback covering the complete colour
pass. Call `pause()` on rest or if a smaller source cannot
be drawn, `reset()` on a new scene or context and `dispose()`
on teardown. For an independent timing source, feed positive
milliseconds to `motionBudget(targetMs).observe` on a retained
instance. When it returns true discard pending results from
the old scale.

[^pool]: [Three.js query implementation](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl-fallback/utils/WebGLTimestampQueryPool.js).
[^crowd]: [Crowd budget implementation](https://github.com/smichea/osage/blob/main/packages/client-three/src/skin-crowd.ts).
[^comparison]: [Paired replay](https://github.com/smichea/osage/blob/main/tools/check-motion-budget.mjs).
