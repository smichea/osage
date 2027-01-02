---
type: Algorithm
title: Verifying paired replay identities
description: Compare verified workloads and authoritative outcomes across presentation tiers.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/replay_identity.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, replay, timing]
sources:
  - id: baseline
    resource: https://github.com/smichea/osage/blob/main/research/18-mission-replay.md
    title: Osage measurement baseline
  - id: priority
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md
    title: D-1026
generated: { by: "Anthropic/Claude", at: "2027-01-01T18:17:21Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Native rendering comparisons require equivalent authoritative workloads. A matching route or final position can conceal different contacts, input cutoffs, intermediate decisions or object changes. Two receipts that omit the same inputs can also agree with each other.

# Idea

Check each run against a plan pinned before it, then compare every committed step before interpreting performance differences.

# Method

Check fixed-width evidence against independently supplied pins. Require each distinct asset digest once and an exact match of the verified list. A plan binds the run identity, step window and expected input cutoff of every step. Validate a receipt against its plan and its paired return observation. Compare exact runs with identical identities, and cross-tier runs with an approved ordered pair of device and executable profiles. Check frame correlations separately.

# Invariants

- Every accepted run covers its planned window with the planned cutoffs.
- Every step identifies the same designated object.
- The return observation agrees with its committed step.
- Shared workload evidence is equal across tiers.
- Presentation cannot precede submission.
- A later matching state cannot erase an earlier divergence.
- The module changes no simulation or presentation state.

# Cost

Construction and comparison are linear in steps, frame validation in frames, and manifest validation in assets. The module borrows all traces and allocates nothing. Limits are 262,144 steps, 1,048,576 frames and 65,536 assets. Hashing, serialization and storage are external costs, and nothing has been measured.

# Failure modes

The module hashes nothing, so it cannot show that the cutoffs match the input digest or that the asset list matches the manifest digest. A plan derived from the receipt under test defeats the check. Incorrect canonicalization can hide or invent differences. A frame check can succeed with every presentation unknown, so it is not evidence of a visible response.

# Alternatives

Comparing final state only misses intermediate divergence. Comparing two receipts without a pinned schedule misses shared omissions. Kart ghosts cover an isolated deterministic participant but not outcomes that depend on others.

# Oracle

Inline tests use invented values: matched controls, identity substitutions, duplicate assets, identically omitted inputs, intermediate divergences, false return views and inconsistent frames. They check the comparison contract only.

# Reuse

The render crate exports this module, but its replay_identity comparison is not yet wired. The shared native client still needs to build plans and receipts and compare them. According to the supplied review, the Paris producer lacks independent build and asset verification, per-input capture, authoritative step outcomes, the return view and recording of failures. The `observed_ns` field from `RunClock` timestamps local walk trace observations. The producer still needs independent timestamps at submission. The epoch-microsecond clock remains unsuitable for them. Synthetic validation does not count as integration. See research/18-mission-replay.md, research/27-frame-costs.md, D-1026 and D-1027.

This contract extends the documented baseline[^baseline] with a check for paired runs[^priority].

[^baseline]: See the [Osage baseline](https://github.com/smichea/osage/blob/main/research/18-mission-replay.md).
[^priority]: See [D-1026](https://github.com/smichea/osage/blob/main/design/decisions.md).
