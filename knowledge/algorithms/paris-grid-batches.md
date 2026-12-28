---
type: Algorithm
title: Bounded Paris grid replay batches
description: Carry feet across command batches without resetting a survey trajectory.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/street-prediction.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, prediction]
sources:
  - id: trace
    title: Rust walk grid trace
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/examples/trace_walk_grid.rs
generated: { by: "OpenAI/Codex", at: "2026-12-20T05:41:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

One long [street replay](../modules/paris-street-prediction.md) submits
four sessions. The 32 MiB subprocess output limit can truncate a
city-length batch before prediction receives the grid paths.

# Idea

The Rust tracer[^trace] carries feet between fixed steps. Gait stays
constant and each command specifies magnitude and heading. The last
observed feet therefore suffice to continue the same session.

# Method

Fill each request with at most 160,000 commands in session order.
A cut inside a session sends the final returned point as the next
initial feet. Use each new session's own starting position. Validate
the returned path count, lengths and finite triples. Append each
sample once. Only then run normal prediction and acknowledgement
schedules over the joined paths.

D-839 stores commands, targets and returned positions in blocks
of 4,096 rows in the street runner. Each command already uses two
rounded float32 values. Each target has two float64 values, each
decoded point three. Preserve the JS numeric value returned by the
JSON decoder. Rounding a decimal grid sample to float32 here could
change a display statistic. Guidance overwrites commands in place.
Materialise nested arrays only for one exchange batch, individual
indexed prediction reads and requested trace exports.

# Invariants

Retain every command, order, direction, gait, initial feet and
returned coordinate. Carry no state across unrelated sessions.
A transport failure stops the replay.

# Cost

The transport uses bounded messages for the four standard sessions.
The full inputs, samples, guidance and publication remain linear in
the number of steps. Every new process reloads the grid.
The packed payload uses 48 bytes per complete step plus slack
in the last three blocks per session. A captured session still
materialises a JS array of triples before writing JSON.

# Failure modes

A controller with velocity, dynamic contacts or an internal clock
would require additional continuation state. A successful transport
test says nothing about collision-free passage.

# Alternatives

A larger subprocess buffer holds the full input and response together.
An asynchronous streaming reader would also require a compatible
tracer to avoid buffering the entire batch in Rust.

# Oracle

From worlds/ville-paris run `node --test visit/route/check-street-guidance.mjs`.
Set `OSAGE_AREA_REPLAY` to the [D-837 area report](../modules/paris-city-walk.md#ordered-search-areas),
`OSAGE_GRID_TRACE` to the grid binary and `OSAGE_TERMINAL_VISIT`
to its manifest. Run `python3 -m unittest test_city_itinerary`.

D-838 repeated the local bends twenty times for 24,722.115 scene
metres. All 2,861,840 triples matched a direct invocation with a
256 MiB buffer. Largest response fell from 87,159,569 to 4,877,936
bytes and largest request from 84,460,435 to 4,735,019 bytes.
One comparison took 3.59 s in one process versus 4.25 s in 18
processes. The ordinary D-837 receipt remained byte identical.

For D-839 the same optional test launches the array and typed
layouts in separate Node processes. Each hashes the guidance
decision and every numeric row in the same order as little-endian
doubles. Both digests matched. One comparison reduced peak Node
RSS before digesting from 1,144,620 to 464,388 KiB and elapsed
preparation plus grid exchange from 6.68 to 5.99 s. The peak
excludes child processes and the full local prediction and export
stages. The complete D-837 local, grid and trace receipt remained
byte identical with all eight schedules passing.

# Reuse

Use `gridPaths` for fixed-step offline traces with the same state
contract. The callback receives a batch and returns one path per
submitted session fragment.

[^trace]: [Grid tracer](https://github.com/smichea/osage/blob/main/worlds/paris/world/examples/trace_walk_grid.rs).
