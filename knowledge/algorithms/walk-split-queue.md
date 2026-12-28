---
type: Algorithm
title: Prioritizing walking poses in a split state queue
description: Compare transmission order with fixed slots, including displaced components and loss.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-split-queue.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [prediction, walking, replication, timing]
sources:
  - id: split
    resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs
    title: Component boundaries in split state
generated: { by: "OpenAI/Codex", at: "2026-12-13T17:37:22Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A walker can reconcile on one datagram of a split tick[^split]. Serving that datagram sooner consumes capacity that could carry other components.

# Idea

Hold the available transmission times constant. Dispatch the oldest waiting walker datagram first and measure the delay of both classes against arrival order.

# Method

Offer two parts per publication. Assign each offer a slot with a deterministic loss decision and jitter. After a fixed initial wait, serve one datagram per slot. Take the oldest pending pose if priority is enabled and one is available. Otherwise take the head. In the bounded variant the oldest part takes precedence once it has waited eight slots. For a separate control keep loss attached to the original component while jitter follows the slot. Apply delivery to the real prediction window and recompute subsequent offers.

For the loss sweep, keep all component losses fixed except those of the walker within the specified publication interval. Clear that interval or select one tick to lose. In the replacement variant, discard older pending walker parts when a new cumulative pose enters the queue. Record discarded ticks and bytes separately. Keep the eight-slot bound for the other components.

For the repeat experiment, detect two successive published states with the same applied sequence and less than 1 mm horizontal displacement. On the next publication require an advancing sequence and more than 1 mm displacement. At dispatch, if an earlier cumulative pose was superseded and its budget remains unused, retain the first such moving part for one further slot. Cancel the copy if a newer pose or an urgent sibling needs that slot. Decide before applying simulated losses. A duplicate carries the original tick, preparation time and admission hint.

To restore the previous transmission order, serve a waiting sibling in the first available odd slot after the copy. The following even slot begins with a fresh publication and can supersede the delayed cumulative pose. This assumes a known publication phase. Check which pose disappears if both the original and the copy are lost.

# Invariants

Only enqueued parts and the one retained copy may use a slot. Every offer reserves a slot. Loss consumes it. Account for each superseded pose as one unused slot or a same-sized repeat. Keep order within each class. Drain the queue after the last publication. Check payload totals per class and distinguish lost datagrams from lost bytes.

# Cost

The replay scans and removes from a small array in linear time per slot. It retains the full dispatch history for accounting.

# Failure modes

A slot fits either part regardless of size. This omits serialization time, packing, congestion control and link feedback. Replacing a datagram is only valid here because the simulated walker part has no other payload and carries cumulative state. Strict priority could starve other components at higher pose rates. Loss tied to a slot can move between classes. Consecutive losses can remove both transmissions. A late copy can miss the next draw even when it arrives intact.

# Alternatives

Use arrival order or compare with the original independent delivery clock. The latter has no queued service delay.

# Oracle

The [transport replay](../oracles/walk-transport.md) compares service order with both pose placements. [Unit tests](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-walk-split-queue.mjs) cover loss reassignment, fixed losses, repeat cancellation, consecutive losses and bounded display travel.

The [encoded Paris budget](../oracles/walk-split-budget.md) checks the independent-value assumption. Removing a pose from a mixed state can leave its slot occupied. A same-tick copy in a sibling preserves slot count but can trigger two change notifications.

# Reuse

Use this offline control with a monotonic slot clock and complete components. Recheck fairness and byte costs before applying it to another workload.

[^split]: [Split state publication](https://github.com/smichea/osage/blob/main/crates/osage-server/src/webtransport.rs).
