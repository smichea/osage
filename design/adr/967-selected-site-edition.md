<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# D-967 — Honour a selected plan even if the drawing is missing

Reviewed 2026-12-20. Reuse the [place and time study](../../research/16-place-time.md)
on CityGML versions and XTDB valid and transaction time, and the
[Pleiades distinction between places and locations](https://pleiades.stoa.org/help/technical-intro-places).
The strongest local baseline is [D-933](../../knowledge/algorithms/place-binding.md).
It keeps one place identity across changes of drawing, checks every cited
edition against its frame and carries the plan into the point evidence.
Its candidate search starts with the active identity. An identity-only
drawing can therefore win even when the slice has selected a different
plan for that place. This occurs if the selected drawing is absent from
the input or still cites an earlier identity.

At the boundary between selecting a site and binding its points, require
the unique candidate to honour the selected `site_edition` for the
requested subject. A validated slice has at most one such assertion.
A dated candidate already proves this by direct ID lookup and field
validation. For an identity-only candidate, look for a conflicting
selection in the slice and report its assertion ID with the candidate
ID. Keep existing structural and ambiguity errors. Do not infer a plan
from points or fill a gap with geometry from another identity.

Target zero silent substitutions in both resolver paths, with the
conflicting drawing present or omitted. Check date and revision boundaries,
an unrelated place, and the matching plan with its evidence retained.
Keep legacy results where no edition is selected for this place. Allow
one extra linear scan of selected assertions for an identity-only result
and constant auxiliary space. No per-tick work or change to the wire format.

## Authoring check

The [scenario regression](../../crates/osage-scenario/tests/site_editions.rs)
uses a synthetic July plan whose drawing 11 still cites an identity
that expired at the start of July. The previous build admitted drawing
10 without its own plan. Both planning and explicit compilation now
report `sites: assertion 91 does not identify the edition and frame of site 10`.
Use those IDs to compare the proposed drawing with assertion 91 and
check the named drawing's identity at the requested date. The message
alone does not diagnose why the named drawing was unavailable.
Restoring each drawing's identity and plan yields the same evidence
pair [1, 91] in the review and the compiled dependencies for site 11.
Direct Rust runs passed all 29 history tests and all four scenario
site-edition tests.
