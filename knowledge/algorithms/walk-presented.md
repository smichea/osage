---
type: Algorithm
title: Linking a walking draw to Chromium presentation feedback
description: Join the marked render to its animation, compositor submission and display event before scoring the held foot.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-presented.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: frames
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Following submitted walking frames
generated: { by: "OpenAI/Codex", at: "2026-12-16T05:37:28Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A display event can correspond to an earlier draw while newer frames are already being prepared[^frames].

# Idea

Locate each walking mark inside its animation rendering span. Match its animation identifier to presentation feedback and cross-check the original frame source and sequence against the full compositor report.

# Method

Sort trace events on the marked process by timestamp. Pair asynchronous spans on process, local track and name in time order because Chromium reuses track identifiers. On the marked thread require a single enclosing render and animation. Match its string identifier and track to one presentation with a corresponding display timestamp.

On the compositor side select a fully presented reporter for the original begin-frame source and sequence. Its submission span must end at that same display timestamp. Require a contiguous partition into receipt, waiting for draw, drawing to swap and swap to presentation. Count subsequent walking marks reached at each boundary independently.

# Invariants

Keep missing matches explicit. For a missing display, distinguish feedback before the animation ended from a timestamp without a matching display event. Neither supplies a display time. Never use a partial reporter to complete a full frame. Retain the animation identifier as a string. Require strictly ordered feedback and contiguous draw indices across the held-error window through its successor.

# Cost

Sorting takes O(n log n) for n events. The offline audit scans spans per mark and retains the stage times and observed depth for each matched draw.

# Failure modes

A browser presentation timestamp is local feedback. It cannot verify physical scanout or individual pixels. Adjacent frame lifetimes overlap, so adding their delays overstates elapsed wall time. Swap duration can include waiting.

# Alternatives

The [gap audit](walk-frame-gaps.md) works with simpler traces but cannot assign frame identity on its own.

# Oracle

Use the [display timeline](../oracles/walk-display-timeline.md) with frame reporting enabled. The [join tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-restart.mjs) cover reused tracks, missing feedback, wrong sources, partial reporters, broken boundaries and later draws.

# Reuse

Confirm the trace event names, identifier types and stage ordering on each browser version.

[^frames]: [Following submitted walking frames](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#following-submitted-walking-frames).
