---
type: Algorithm
title: Replaying cumulative walking admissions
description: Bound when each FIFO extension can change the confirmed walking path during a restart.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-door-held.py
licence: MIT OR Apache-2.0
status: draft
tags: [walking, prediction, timing]
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md
    title: Cumulative admission during walking recovery
generated: { by: "OpenAI/Codex", at: "2026-12-13T23:02:50Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A fresh pose can expose only a short confirmed path even though the region has since admitted more commands. Using every later admission immediately at draw time would give the replay information the page cannot yet have[^replay].

# Idea

Deliver a cumulative sequence number after each extension of the regional FIFO. Evaluate all arrival schedules compatible with the measured page clock. Keep each schedule fixed across the visit.

# Method

Start at the first FIFO extension covering the restart command and stop at the original drain window end. For each fixed delivery delay, partition host-minus-page offsets at admission time minus draw time plus delay. Include equality in the interval using the earlier draw. Select the first eligible draw for every notification at the lower endpoint of each interval. For presentation uncertainty retain the closed interval, including its upper endpoint.

During the drain take the greatest of the applied cursor, previous confirmation, latest pose admission and received notifications. On an open panel extend the independently reconstructed path from its last confirmed position. A path of length L already includes L minus one pending commands, so simulation resumes at that zero-based pending index.

Before a fresh pose, use the [four-step and notification comparison](walk-local-opening.md). Then either keep the paced or direct rule, or aim four steps beyond whole elapsed pose periods, capped at the cumulative admission. Keep the same bounded correction and return rule in each branch.

The [early reach comparison](walk-early-reach.md) also tests one or two additional walking steps per draw with the direct target. Restrict additional motion to the interval between usable admission and the first fresh pose.

The [admission clock](walk-admission-clock.md) comparison includes the first admission timestamp and tests four leads before fresh receipt. Later tail notifications retain that time origin.

# Invariants

A notification cannot advance the applied cursor or rewrite pending inputs. Reject a tail beyond the original window. Duplicates and stale updates cannot decrease admission. Every fresh path starts at the latest accepted foot. The known command number equals the applied cursor plus path length minus one.

# Cost

For each delay, compare each extension time with each draw. Each distinct schedule has seven bounded trajectories and four more when admission time is supplied. At a given draw, trajectories with the same tail share the reconstructed extra path.

The [receipt clock](walk-receipt-clock.md) adds a separate set of schedules with three trajectories each. These also split at whole service periods between arrivals.

The [first admission repeat](walk-admission-repeat.md) trades the second or third extension for an earlier copy. Replay each distinct delivery history and clock interval once using the regional estimate.

# Failure modes

Admission proves queueing. It does not imply immediate service. Repeated notifications may lead the region when the queue drains slowly. Fixed successful delivery excludes loss, processing time, congestion and transport feedback.

# Alternatives

Use the first extension alone or rely on pose admission hints throughout the drain.

# Oracle

The [frame replay](../oracles/walk-starts.md) verifies the sender and applied number. The [display audit](../oracles/walk-display-timeline.md) checks the delivered prefix, extra motion, target sequence, reversal, lead and moving error for each clock interval.

# Reuse

Require an ordered actor-specific FIFO trace, one controller lifetime, a fixed drain window and verified local collision inputs. Keep the experiment offline.

[^replay]: [Cumulative admission during walking recovery](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/door-fifo-wait.md#cumulative-admission-during-walking-recovery).
