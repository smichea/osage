---
type: Algorithm
title: Bounding camera travel from linked frame times
description: Determine a necessary peak displacement per frame for a horizontal error percentile, allowing clock uncertainty and missed samples.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-notice-draws.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, browser, timing, prediction]
sources:
  - id: restart
    title: Walker motion resolution
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#walker-motion-resolution
generated: { by: "OpenAI/Codex", at: "2026-12-14T17:55:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A delayed camera can miss the regional foot even when every rendered frame reaches the display. Determine whether the frame schedule alone rules out a given peak displacement while keeping horizontal error within 10 cm on 46 of 48 samples.[^restart]

# Idea

Two successful samples at distance D require camera travel of at least D minus twice the tolerance. Divide the positive remainder by the maximum number of linked frame transitions between them. Zero transitions with a positive remainder rules out that pair.

# Method

Sample the most recent regional foot at 60 Hz for 800 ms. For each possible common clock offset, use the earlier frame at a tie for the first endpoint and the later frame for the second. For a free initial position it suffices to check offset bounds and offsets that tie a frame to a sample. Each boundary permits every choice in the adjacent open interval.

Take the largest pair requirement. To reduce it, at least one endpoint must count as a miss. Try deleting either endpoint, recurse until the two misses are spent, and retain the smaller maximum. Minimise again over the clock offsets. A remaining infinite bound means that even unlimited travel between frames cannot satisfy the tolerance.

For the anchored calculation, pin the last linked position strictly before restart for the chosen offset. Add a constraint from this position to every sample with just one tolerance allowance. Only the sample endpoint may be discarded. Also check one offset inside each open interval because a tie at restart can change the anchor.

For a [presentation deadline replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#restart-presentation-deadlines), split the page clock and the display clock separately at every sample tie. Keep a pair of cells only if their offset difference intersects the allowed Chromium alignment range and every presentation follows its completion. A cell is either one exact point or an open interval. The difference is open whenever one cell is open.

Each frame appears at the earlier of recorded presentation and completion plus the chosen delay. Take the later frame index available from those two schedules for each sample, separately for strict and inclusive time comparisons. Reject a replay that moves a changed position before restart. Collapse all consecutive repetitions of the original stationary position into one anchor. This withholds travel credit until the first changed foot. The third sample that would miss on that stationary foot gives the latest possible first change for this grid.

For the swap-start replay, subtract each swap duration from its presentation time. Use one offset for both events. Split the offset range at swap times crossing sample timestamps and also at recorded presentations crossing restart. The latter preserve the actual anchor even when no swap crosses a sample at that offset.

To [locate the first incompatible samples](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#first-incompatible-restart-samples), sort pairs by the later endpoint. Keep pairs whose required distance exceeds the number of available transitions times the four-step allowance including tolerance. Branch on either endpoint of the earliest uncovered pair, spending one miss. An anchor cannot be discarded. After two misses the next uncovered pair proves failure. Take the latest failure among the branches and offsets. A branch covering all pairs prevents this proof.

Bound the required starting displacement by assigning each incompatible anchor pair its remaining distance deficit and all other incompatible pairs infinite cost. Minimise the maximum remaining cost over the same exclusions. An arbitrary starting displacement can improve each anchor distance by at most its length. It cannot change a distance between regional samples. Different anchor pairs may favour incompatible directions.

# Invariants

Keep both schedules in the same frame order. Score completion and display separately with their own clock bounds. The display schedule includes compositor alignment uncertainty. Compare peak displacement between successive linked positions, including any intervening movement that was never shown.

# Cost

For N samples, F frames, E clock candidates and K allowed misses, building time differences takes O(NF) space and work. Each candidate takes O(N log F + 2^K N²) work for fixed small K. Pair storage takes O(N²) space. With two clocks, consider the product of their cell counts. Retain one pair of N-element index vectors per distinct schedule.

# Failure modes

A low bound cannot certify a feasible camera. Different pairs can exploit different choices at the same tie. Both variants grant perfect future information and arbitrary travel direction. Only the free variant allows an unconstrained initial foot. Obstacles and camera handoff rules can only add constraints.

# Alternatives

Use the [early reach bound](walk-early-reach.md) to keep a measured initial position and a fixed travel budget.

# Oracle

The [walking notice audit](../oracles/walk-notice-draws.md) reports both schedules. The admission matrix tests include stationary frames, opposing clock requirements, two discarded samples and a regional jump too large for a held position.

# Reuse

Supply ordered frame times spanning the sample grid and a regional history covering its start. Derive the miss budget from the percentile and grid length before changing the window.

[^restart]: [Walker motion resolution](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#walker-motion-resolution).
