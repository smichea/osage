---
type: Algorithm
title: Publishing visual replacements between frames
description: Keep the current drawable while a replacement waits for upload.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/visual_publication.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [rendering, streaming, memory]
sources:
  - id: paging
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/physical-page-reservations.md
    title: Sharing district collision pages between observers
  - id: web
    resource: https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-stream.mjs
    title: Prepared texture reservations
  - id: goal
    resource: https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md
    title: City streaming and publication requirements
generated: { by: "Anthropic/Claude", at: "2027-01-01T21:19:19Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A prepared visual replacement, such as an incoming-light mapping or a surface-preview binding, must not blank its slot, publish for a previous occupant or lose ownership of a resource still being uploaded.

# Idea

Keep one drawable handle per slot and a bounded table of replacements. Publish only at a frame boundary, and only a replacement that was admitted and acknowledged.

# Method

`stage` takes a slot, its generation, a payload identity, an owned handle and an upload cost. `begin_frame` publishes acknowledged replacements, then sets this frame's allowance. `admit` picks the oldest queued item that fits and charges it once. The caller uploads it and reports `Done` or `Failed` through `settle`.

A replacement moves from queued to submitted to ready, then becomes the drawable. Superseding, cancelling or releasing returns a queued or ready handle at once. A submitted one stays owned until it settles.

# Invariants

- Each slot has at most one wanted replacement.
- A drawable changes only at a later frame boundary, or is removed by `release` or `drain`.
- Abandoned uploads are never published.
- A refused handle is returned at once. An accepted handle is returned at most once, and stays owned until then.
- Held costs never exceed `pending_bytes`.
- Frame identifiers increase. Generations and tickets never wrap.

# Cost

Storage is allocated once: at most 1,024 slot records and 256 replacement records, each record holding at most one handle. Memory behind a handle is not counted. The byte bound covers held replacements, not drawables.

With S slots and P replacement records:

- `new`: O(S+P) time.
- `generation`, `drawable`: O(1).
- `stage`, `admit`, `settle`, `cancel`, `release`, `begin_frame`, `handle` and the pending totals: O(P).
- Admitting everything in one frame: O(P²).
- `drain`: O(S+P).

No latency or throughput was measured.

# Failure modes

- An item costlier than every allowance stays queued until cancelled or superseded.
- A superseding replacement goes to the back of the queue. A slot superseded often, while other demand fills the allowance, can be starved.
- A lost acknowledgement holds its record and bytes indefinitely.
- Repeatedly superseding submitted uploads can fill the bounds and refuse unrelated demand.
- A ticket used with another publisher may name an unrelated replacement.
- A returned drawable may still be in use by the GPU. The owner must wait before destroying it.
- Dropping the publisher drops every handle it holds, including submitted ones. Drain and settle first.

# Alternatives

The web `pin` and `uploadFixed` path is the front-end baseline for prepared textures. It accounts for fixed textures but is not a reusable Rust replacement lifecycle. The physical page reservation and observer generation mechanism is the closest baseline for stale rejection, but concerns shared reads. This module has no dependency on it. A single pending record per slot would be smaller, but could not admit a newer replacement while an older upload is in flight.

# Oracle

The inline tests cover reverse acknowledgement, exact and one-byte-short allowances, repeated frames and acknowledgements, cancellation, slot reuse, upload failure, bounds, exhaustion, drain and unlimited admission. The tests exercise the state machine without submitting GPU work.

# Reuse

The module is exported as `osage_render::visual_publication`. A consumer calls `begin_frame` before drawing, uploads admitted handles, settles them when safe and binds `drawable`. A production consumer still needs to connect the publisher to its frame loop. Fences, destruction, worker scheduling, simulation and hardware qualification remain with the owner.

The Q05 contract[^goal] separates worker and presentation responsibilities. Compare observer generations[^paging] and prepared texture accounting[^web].

[^paging]: [Sharing district collision pages between observers](https://github.com/smichea/osage/blob/main/knowledge/algorithms/physical-page-reservations.md).
[^web]: [Prepared texture reservations](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-stream.mjs).
[^goal]: [City streaming and publication requirements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md).
