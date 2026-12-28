---
type: Attested Computation
title: Measuring a shared minimum wait in Paris
description: Pair two local admission schedules and check linked publication against the following release.
status: draft
tags: [oracle, paris, timing, replication]
runtime: shell
parameters:
  - { name: OSAGE_TAG_TIMING_DIR, type: string, required: true }
  - { name: OSAGE_ID_TEST_MANIFEST, type: string, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/tag_live_age.rs
  receipt: [linked, compare_wait, phase, releases, ready_us, reference_first]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-tag-linked-clock.py
generated: { by: "OpenAI/Codex", at: "2026-12-14T03:46:12Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Computation

Enable the Paris server's opt-in `tag-admission-trial` feature. Run the [two dispatch ranges](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#measuring-the-wait-in-three-processes) in separate empty directories. Keep the two players on their own authorities and the reference on a separate ledger. Repeat each entry of the [crossed comparison](tag-live-age.md#crossed-dispatch) once with zero wait and once with a 7000 µs floor. Alternate which comes first and reverse the dispatch schedule halfway through. Separate runs keep both players' receipts within the journal.

For each of three consecutive releases the coordinator samples the shared host clock, writes the absolute deadline to a tick-specific file and then releases the ordinary operator clock. The [trial system](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/tag/timing.rs) reads the deadline before the region receives messages. It sleeps only for the remaining time. Both schedules pay the file and trace costs. Neither changes the logical frame interval. Unmarked ticks run without an imposed wait.

Validate the deadline and wait bracket in A, B and R against the coordinator stamp and the empty inbox poll. Keep time spent assembling current geometry for target presence separate from [display assembly](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/tag_geometry/regional.rs). Each includes local journal work and possible peer waiting. Measure the final state offer across each region's sessions and retain the interval to the next release for the first two updates. A negative margin indicates overlap. The gateway offer does not prove a socket write, a client read or a displayed frame.

Report nearest-rank p95 separately by tick and arm. Subtract the control from the held observation within each paired block and region before taking a percentile of differences. Report disagreements removed and introduced separately. Unlike the [offline model](../algorithms/tag-admission-deadline.md), waiting before receive lets the queue accumulate until the update begins. It cannot reproduce the processing order or costs of a receiver that drains while waiting.

For [independent phases](https://github.com/smichea/osage/blob/main/design/q15-sporting-network.md#fine-offsets-and-independent-admission-phases) run `fine_offsets_at_independent_regional_phases`. The driver creates separate deadline directories for A, B and R. Each matched block compares a 7 ms floor everywhere with a 6 ms floor in the receiving linked region or the reference. The other two retain 7 ms. Verify each target in each process for all three releases.

With `phase` enabled, use `release_offset_us` and `advanced` in place of readiness offsets and the shared hold. The SDK target runs from 6,000 to 7,000 µs by 250 µs relative to the first coordinator stamp. Verify the mirrored plan, time the actual first SDK dispatch and compare the linked receiver's first poll end with the reference. Group disagreement counts by requested offset and include both expiries when a pair agrees by expiring. Check enqueue interval order separately on split decisions. The shared logical frame duration stays fixed throughout.
