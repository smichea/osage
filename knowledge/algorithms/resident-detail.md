---
type: Algorithm
title: Resident geometry per placement
description: Select ranges for a view under a triangle ceiling while sharing uploaded geometry.
resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/src/detail.rs
licence: MIT OR Apache-2.0
status: draft
tags: [rendering, geometry, lod, budgeting, procedural]
sources:
  - id: design
    title: D-1275 resident geometry selection
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1275--select-resident-geometry-per-placement-under-one-view-budget
  - id: comparison
    title: Alternatives and measured costs
    resource: https://github.com/smichea/osage/blob/main/research/23-view-detail.md
  - id: projection
    title: WebGPU box projection and ordered draw submission in osage-render
    resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/detail.rs
generated: { by: "OpenAI/Codex", at: "2026-12-28T11:36:49Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two placements use the same uploaded geometry. A close one needs much
more detail. Their storage is shared, but every draw spends triangles.

# Idea

Separate [storage](indexed-levels.md) from per-view demand. Price
each visible placement independently. Minimise the maximum of the
requested pixel target and all selected projected deviations.[^design]

# Method

1. Prepare `ResidentLevels` per asset revision. Drop choices with
   equal or worse error at equal or higher cost. Keep the original
   resource keys. The remaining triangle costs increase strictly.
2. Use the actual drawing-buffer viewport. The Bevy adapter projects a
   local box enclosing all alternatives. It discards boxes strictly
   outside one clip plane. On a positive-w box it bounds the projection
   derivative using the corners and the smallest w.[^projection]
3. Give each surviving placement its cheapest level. Report the total
   required if even that exceeds the budget. Schedule at most one
   refinement per placement in a maximum priority queue.
4. Consider the greatest current projected error first. On ties prefer
   retaining detail, then the smaller increment, then earlier inputs.
   Skip steps too expensive for the remaining budget. Stop scheduling at
   the pixel target, except for previously finer choices within the
   retention band.
5. Keep instance records and choices in the same order. Submit consecutive
   compatible ranges through [the tracked pass](indexed-upload.md).

# Invariants

Achieving any threshold at least as large as the target requires every
increment whose starting error exceeds that threshold. They are considered
before any lower priority increments. Failure to afford one rules out that
threshold. Retention below target cannot consume a required increment.
Every admitted placement gets exactly one choice. Neither the asset's
history nor the shared simulation depends on these keys.

# Cost

For L alternatives, preparation takes O(L log L) per resource. For P
visible placements and K queue removals, planning takes O(P + (P + K)
log(P + 1)) time plus previous-key lookup, linear in the levels of
each placement with history. Scratch storage is O(P) and reusable.
The [measurement](https://github.com/smichea/osage/blob/main/research/23-view-detail.md)
counts actual draws, bytes and discrepancies against full detail.[^comparison]

# Failure modes

A box crossing the eye plane has infinite demand for nonzero deviations.
An underestimated displacement, an incompatible seam or material, and
a stale previous key from a different revision all invalidate the input.
An error bound on positions does not bound coverage, colour or frame time.
Under a tight ceiling, equally important placements can switch priority
as the camera moves.

# Alternatives

Use the [shared web allocator](detail-budget.md) when one representation
per resource must be downloaded. Use unconstrained per-placement selection
when the cost of drawing all requested ranges is already covered.

# Oracle

Run `cargo test -p osage-procedural detail::` for exhaustive small
budgets, ordering and camera isolation. Run `cargo test -p osage-render
detail::` for projection, instance offsets and preflight checks.
The indexed example's `--detail` mode compares visible geometry with
the original images and grouped draws with single draws.

# Reuse

Create a `ViewPlanner` once. Submit `Request` values referencing
`ResidentLevels::new` or `ResidentLevels::indexed` and supply a
`ViewBudget`. Keep previous keys by camera, placement and revision.
Resolve simulation history before gathering the requests. Charge shadow
and reflection views separately.

[^design]: D-1275 separates resident resources from per-view triangle costs.
[^comparison]: The direct comparison covers one native opaque pass.
[^projection]: The optional Bevy adapter uses the engine licence.
