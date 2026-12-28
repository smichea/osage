---
type: Algorithm
title: Replace an unstarted journey
description: Authorize an explicit change of plan only during a specific wait at the origin.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/travel.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [simulation, decisions, control, replay]
sources:
  - id: action
    title: ROS 2 actions
    resource: https://design.ros2.org/articles/actions.html
  - id: intention
    title: Jason drop_intention
    resource: https://jason-lang.github.io/api/jason/stdlib/drop_intention.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:01:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A passenger can still be on the quay long after a travel instruction
was accepted. A late cancellation must never return that person
from a sailing boat or replace a different trip.

# Idea

Bind a replacement request to the active instruction[^action].
Changing the intention is distinct from completing a goal[^intention].
Keep both operations in the current authoritative tick.

# Method

While the first departure of an accepted journey is strictly later
than the committed tick, expose that journey's start tick through
the active role's `waiting_since`. Each actor has at most one
instruction per tick. The [host](../modules/scenario-host.md) checks
the session, the current wait and any chosen goal. Key a retry by
request ID and compare the entire instruction, including the wait.

Check again during movement resolution after receiving the tick's
information. An expired wait fails with `StaleWait`. Validate the
new journey before replacing anything. Selecting the original anchor
can withdraw the old request without a new departure. Record the
earlier attempt in the private support graph. For a [limited
passage](passage-capacity.md) or [concurrent crossing](concurrent-crossings.md),
temporarily withdraw only this traveller's capacity and motion
reservations while trying the new route. Restore them on refusal. A later
request can use a released slot on the same tick. Group removals
of arrival callbacks by tick and process them before adding new callbacks.
A replacement may be due at exactly the same instant.

# Invariants

Refusing a replacement preserves the existing trip. An ordinary
order cannot cancel travel. A deliberate stay at the origin creates no
arrival. Only an explicitly [selected goal](chosen-commitment.md) can
be settled on the spot. A replacement at the departure tick is too
late. A stop at an intermediate anchor is never a first departure.

# Cost

No per-tick scan of all trips. For C changed reservations, collect
withdrawals in O(C log(C + 1)) time. Scan each affected arrival
bucket once with a membership lookup per entry. Insert accepted
journeys by due tick. Shared state still incurs the ordinary cost
of copying changed queues while checkpoints retain previous versions.

# Failure modes

A valid wait at admission can end before execution. A successful
movement request still gives no guarantee of mission success.
An incoming controller can observe the current role's open wait.
The previous controller's session, request IDs, private receipts
and future schedule are absent from this projection.

# Alternatives

Use the default noninterruptible order for an action that commits
immediately. A world allowing transfers after the first crossing
would need to preserve the completed prefix and restart at the
actual intermediate location.

# Oracle

`cargo test -p osage-scenario --test waiting` changes the order at
18 ticks for four possible destinations, including an unreachable
one. Each branch survives archive replay. A stale change after an
accepted replacement leaves the new trip intact. A group of 512
actors has 128 stays and exactly 384 unique arrivals with either input
ordering. `cargo test -p osage-server --lib scenario::` checks retries,
change of controller and execution at 1, 10 and 30 region ticks per
second, including a request overtaken by departure.

# Reuse

Call `ScenarioHost::change_wait` on an assigned session. A trusted
simulation uses `Order::travel` or `Order::pursue` followed by
`instead_of_wait`. An optional [policy](reconsider-wait.md) can
trigger the same transition for simulated actors.

[^action]: ROS 2 action cancellation and target identification.
[^intention]: Jason removal of an intention without a new completion event.
