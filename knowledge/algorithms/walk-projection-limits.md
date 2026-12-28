---
type: Algorithm
title: Separating walking travel limits from admission gaps
description: Compare a bounded position with its target and confirmed replay path on identical display slots.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Travel and admission gaps on projected draws
generated: { by: "OpenAI/Codex", at: "2026-12-13T22:27:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a restart the page can trail the region even while projecting confirmed commands. The travel budget, target selection and stale admission evidence can each matter on different draws[^replay].

# Idea

Keep the recorded display slots. Compare the [bounded foot](walk-catchup-view.md), its exact destination and all prefix positions confirmed at that draw. Look up later regional commands only after scoring the page.

# Method

For each host millisecond, enumerate compatible displayed draws. A bounded miss is travel limited when the destination is within 10 cm. If another confirmed position meets tolerance, classify it as a selection miss. If every confirmed position is over 10 cm behind along the unit approach direction, classify a short path. Keep remaining cases separate. Count newly introduced misses when the destination misses and the bounded foot passes.

For a short path, find the earliest command beyond the known tail whose recorded regional foot is within tolerance of the reference through the current sample. Check the original pending window. Compare that command's FIFO admission time with the bracketed draw start. Distinguish certain admission with at least 40 ms to spare, other certain admission, uncertain ordering and later admission.

For each draw, count errors for each discrete prefix on samples certainly showing that draw. Sum the minimum counts across draws. This lower bound allows independent choices per draw and ignores ambiguous samples. The [historical floor](walk-replay-floor.md) instead allows blends and independent choices per millisecond.

# Invariants

A lower count requires all compatible displays to agree. An upper count requires just one. Keep the clock bracket of the selected notification branch. The instantaneous comparison replaces only fresh projected draws. Preserve earlier movement and recorded return slots.

# Cost

For each branch and millisecond, search regional and presentation histories, scan compatible frames and test at most 49 positions per projected frame. A short path adds a scan from the known tail to the current regional command.

# Failure modes

A confirmed prefix may miss during only part of its display. Category bounds need not add. The first matching regional command is a retrospective timing diagnostic. Its admission does not guarantee delivery, timely drawing or the same collision result on the page. A single discrete prefix per draw excludes intermediate positions of the bounded capsule.

# Alternatives

Test a different travel allowance or simulate a real notification delivery schedule before proposing a sender change.

# Oracle

The [display audit](../oracles/walk-display-timeline.md) cross-checks the bounded count against the late projection phase and reports lead, reversal, jump and p95 for instantaneous replacement.

# Reuse

Require an ordered regional path, a numbered admission history for the same actor, a known approach direction, complete presentation feedback and a verified replay of every target.

[^replay]: [Travel and admission gaps on projected draws](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#travel-and-admission-gaps-on-projected-draws).
