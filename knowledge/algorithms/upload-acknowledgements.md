---
type: Algorithm
title: Acknowledging submitted visual uploads
description: Keep queued progress separate from completed uploads.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/upload_acknowledgements.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, streaming, memory]
sources:
  - id: writer
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/native/src/light.rs
    title: Probe light uploads
  - id: publisher
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/visual-publication.md
    title: Visual publication
  - id: goal
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
    title: City streaming and publication requirements
generated: { by: "Anthropic/Claude", at: "2027-01-01T22:02:23Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A region handed to a write queue is not a completed upload. Publishing on queued progress, or accepting an acknowledgement for another operation, can show unfinished or stale content and release resources still in use.

# Idea

Own one `visual_publication::Publisher` and settle its tickets only through tokens issued at admission. Keep queued progress, final submission and backend completion as separate states.

# Method

`stage` records a target and a nonzero extent, which is also the publisher's byte cost. `admit` issues a token. `progress` accepts contiguous regions from zero. `arm` names the submission holding the final region. `complete` requires that same submission. `fail` ends an admitted operation. The publisher handles frame admission, generations, publication and retirement.

A token holds its coordinator's `Arc` identity and a ticket that the publisher never reuses, so another instance cannot alias it.

# Invariants

- Only an armed, fully queued operation can complete.
- Each admitted operation takes one terminal result.
- Superseded, cancelled, released and drained operations keep their handle and charge until that result.
- The previous drawable stays until a wanted completion crosses a frame boundary, or `release` or `drain` removes it.
- There is at most one record per held replacement. Record storage is reserved at construction.

# Cost

Beyond the publisher: at most 256 records, estimated near 64 bytes each on 64-bit targets, and one shared identity allocation. Issuing a token only counts a reference.

With P replacement records and S slots:

- `admit`, `status`, `handle`, `progress`, `arm`, `complete`, `fail`, `unresolved`: O(P).
- `stage`, `begin_frame`, `cancel`, `release`: O(P²), because records are reconciled through the public `Publisher::handle` lookup.
- `drain`: O(S+P²).

A publisher that reported removed tickets would avoid the quadratic step. No timing was measured.

# Failure modes

- Completion is trusted. A synthetic callback defeats the guarantee, and the code cannot detect it.
- Progress and the submission name are producer claims. The module does not see the data or the backend.
- A lost token or completion holds the handle, record and bytes indefinitely.
- Producer obligation for abandoned work: either finish, arm and complete it, or stop writing and call `fail` once nothing is outstanding, including writes not yet submitted.
- Borrowed handles are for writing only. Any clone or shared data the producer keeps is its own to release.
- Retirement does not prove that in-flight draws have finished with a former drawable.
- Shutdown is `drain`, then resolve until `unresolved` is zero. Dropping earlier drops handles still in use.
- Retirement callbacks must not panic.
- A `Target` carries no coordinator identity. Keep targets local to each instance.
- The publisher's starvation and full-table limits still apply.

# Alternatives

`Publisher` alone accepts any `Done` for an admitted ticket, with no progress or submission state. It applies the same byte bound and retention of abandoned uploads. The Paris probe-light path in `light.rs` queues rows through `write_texture` and reports written progress by image, which does not identify an operation or a completion. The physical page reservation baseline also retains cost until release, but is not a dependency.

# Oracle

Inline tests use the real publisher to cover premature completion, gaps and overlaps, duplicates, foreign tokens, reused slots with one image identity, reversed completion, cancellation charges, failure, exact and short allowances, drain and bounds. The tests exercise the interface with a simulated backend.

Three independent boundary tests supplement the inline tests. Three shared handoff tests in the acknowledgement module pass bytes through all four modules. They cover next-frame visibility, cancellation and a mismatched submission. They simulate acquisition and completion and do not measure physical latency.

# Reuse

This module is a sibling of `visual_publication`, behind an engine upload port whose render side registers a submitted-work-done callback after the final rows are submitted. A production completion source is still required. World code, the verifier, GPU fences, reservations and matched performance remain separate work.

Compare the upload queue[^writer] and publisher[^publisher] under the Q05 requirements[^goal].

[^writer]: [Probe light uploads](https://github.com/smichea/osage/blob/main/worlds/paris/native/src/light.rs).
[^publisher]: [Visual publication](https://github.com/smichea/osage/blob/main/knowledge/algorithms/visual-publication.md).
[^goal]: [City streaming and publication requirements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md).
