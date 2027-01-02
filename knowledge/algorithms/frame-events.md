---
type: Algorithm
title: Attributing presented frames to input
description: Correlate player input with reported visible effects while preserving gaps.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/frame_events.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, replay, timing]
sources:
  - id: baseline
    resource: https://github.com/smichea/osage/blob/main/research/27-frame-costs.md
    title: Osage measurement baseline
  - id: priority
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md
    title: D-1026
generated: { by: "Anthropic/Claude", at: "2027-01-01T18:17:22Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Aggregate frame times cannot show which presented frame first responded to a player input. Submitted work can also be mistaken for visible work.

# Idea

Keep a small causal trace joining inputs, committed ticks, frames and presentation outcomes, and refuse to answer when the evidence is incomplete.

# Method

A trace is bound to one run, executable, asset set and scenario. The producer supplies timestamps from one monotonic clock and records each event after its dependencies. Presentation feedback may arrive in any frame order. A commit names its input cutoff. The producer marks each frame that an input visibly changes, including frames later dropped. The query walks marked frames in frame order and returns the first shown one, with pose age and residency when recorded.

# Invariants

- Submission alone never counts as presentation.
- A frame drawing an older tick cannot show a newer input.
- Display times of shown frames never contradict frame order.
- Dropped and unavailable presentation are different results.
- Any refused record, including overflow, disables attribution for that trace.
- The trace uses supplied timestamps and leaves simulation state unchanged. The separate `RunClock` helper reads the monotonic clock when it establishes its origin.

# Cost

Storage is allocated once for at most 4096 events. Each record and lookup scans the stored events, so filling a trace is quadratic in its size. A query also allocates and sorts the marked frames. No timing or memory figure has been measured.

# Failure modes

- An affected frame that the producer never marks looks unaffected. Marking an earlier frame late changes the answer, so query only after marking is complete.
- A pose sampled before scene preparation is refused, which disables the trace.
- Digests are compared, not verified.
- Timestamps from unsynchronised CPU, GPU or display clocks would give wrong intervals.
- Without real display feedback, outcomes must be recorded as unknown.
- Long sessions need the caller to start new traces; an input whose path spans two traces is not attributed.

# Alternatives

Aggregate stage durations are cheaper but cannot order events for one input. A general tracing framework can collect spans but would still need these correlation rules. An external camera measures physical latency, which this trace cannot.

# Oracle

The trace tests cover a matched control, substituted identities, reversed and missing events, late presentation feedback, an older tick, dropped and unknown outcomes, and overflow. A clock regression checks observations one nanosecond before the origin, exactly at the origin and beyond the representable range. Compare the instants directly as well as checking the duration. On Windows, an earlier observation can otherwise yield a zero duration. The writer test checks field preservation and ordering across cloned handles. Physical presentation and input latency still need separate measurements.

# Reuse

The render crate exports this module. The Paris walk trace uses `RunClock` to add `observed_ns` to object rows lacking it. It measures the local observation before the writer lock. Each trace has its own origin, shared by its clones. This timestamp cannot establish simulation order or presentation time. No production FrameTrace events are recorded. Production observations are still lacking for input collection, tick commit, scene preparation, work submission and platform presentation. The source and ordering of presentation feedback, and whether poses are sampled after preparation starts, are unestablished. Paired-run comparison of contacts and input cutoffs (D-1026) is separate work. See research/27-frame-costs.md, research/18-mission-replay.md, D-1026 and D-1027.

This contract extends the documented baseline[^baseline] with a check for paired runs[^priority].

[^baseline]: See the [Osage baseline](https://github.com/smichea/osage/blob/main/research/27-frame-costs.md).
[^priority]: See [D-1026](https://github.com/smichea/osage/blob/main/design/decisions.md).
