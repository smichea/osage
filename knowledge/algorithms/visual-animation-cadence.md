---
type: Algorithm
title: Visual animation cadence
description: Stagger pose evaluations while preserving the simulation clock.
resource: https://github.com/smichea/osage/blob/main/crates/osage-humans/src/visual_cadence.rs
licence: MIT OR Apache-2.0
status: draft
tags: [animation, scheduling, performance]
sources:
  - id: bevy
    title: Bevy 0.20.1 animation time and target evaluation
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_animation/src/lib.rs
  - id: timer
    title: Bevy 0.20.1 repeating timers
    resource: https://github.com/bevyengine/bevy/blob/v0.20.1/crates/bevy_time/src/timer.rs
  - id: distant
    title: Distant passer skeleton cadence
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/sport.md#experimental-distant-passer-skeleton-cadence
generated: { by: "OpenAI/Codex", at: "2026-12-20T06:31:03Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A crowd can refresh every skeleton together, even with reduced average
animation work. Keep simulation and animation events independent of local
presentation quality.

# Idea

Spread visual pose work across ticks using stable per-rig lanes. Advance
clip clocks separately from target evaluation[^bevy]. Refresh the current
pose once after missing one or more scheduled updates.

# Method

Assign consecutive stable lane numbers to rigs. Given a nonzero interval
P in simulation ticks, schedule a lane on ticks congruent to lane modulo
P. On a visible observation, take the age of the most recent scheduled
boundary as (tick − lane) modulo P. Compute it from unsigned remainders.
Request the current tick if elapsed ticks since the last observation
exceed this age. Record each observation even when holding the pose.
Refresh immediately on first display, return from hiding, changed
interval, clock rewind or explicit invalidation.

# Invariants

At fixed visibility and interval, duplicate ticks request no additional
work. Actor traversal order is irrelevant. A request always names the
current absolute tick. Never throttle inputs, simulation, contact events,
audio or authoritative root movement with this scheduler.

# Cost

Constant time and storage per rig. On 96 synthetic rigs over 60 ticks
after first display, interval three produced 1,920 requests compared
with 5,760 at full rate. Staggering reduced the aligned peak of 96 to
32 per tick at the same reduced total.

# Failure modes

Initial display, cohort reentry and long gaps can synchronize work.
Uneven lanes or rig costs can still cause peaks. Holding a pose can
produce visible steps. Changing the interval every tick forces full
evaluation. Request counts provide no hardware frame-time or input
latency evidence.

# Alternatives

A repeating timer[^timer] can report missed periods. Starting all timers
together aligns their deadlines. The earlier browser experiment[^distant]
accumulated mixer time across distant frames and refreshed upon return.

# Oracle

Run `cargo test -p osage-humans visual_cadence`. Compare against
enumerating all crossed ticks for intervals 1 through 16 in both
actor orders. Exercise hidden intervals, invalidation, duplicate ticks,
rewinds and the largest unsigned timestamp.

# Reuse

Use `osage_humans::VisualCadence::new(lane)` per rig. Call
`sample(tick, NonZeroU64::new(period))` once across views, with the
most demanding visible rate. Zero hides the rig. Call `invalidate()`
on abrupt clip changes. Use the resulting tick to sample already
advanced animation state. The [human plugin](../modules/osage-humans.md)
does not automatically enable pose throttling.

[^bevy]: Compare advance_animations with animate_targets.
[^timer]: Compare Timer::times_finished_this_tick.
[^distant]: The browser experiment used a variable presentation clock.
