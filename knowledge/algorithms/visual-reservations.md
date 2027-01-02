---
type: Algorithm
title: Reserving visual preparation memory
description: Bound concurrent preparation bytes and share compatible work.
resource: https://github.com/smichea/osage/blob/main/crates/osage-render/src/visual_reservations.rs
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
generated: { by: "OpenAI/Codex", at: "2027-01-01T21:19:19Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Lighting pages and foliage atlases can prepare concurrently. Independent component ceilings cannot constrain their combined storage. Charging every observer separately wastes capacity, while releasing an unfinished preparation when its final observer leaves can admit more work than the available storage permits.

# Idea

Maintain one aggregate ledger for physical preparations and a separate bounded table of observer tickets. Share compatible immutable operations across observers. Keep dispatched preparations charged independently of observer lifetime.

The page lifecycle[^paging] and the prepared-texture reservations[^web] provide the baselines. The ledger accounts for simultaneous input, output and scratch storage across preparation kinds.

# Method

Identify an operation by payload kind and a caller-verified digest covering its inputs, preparation options and format revision.

Check the sum of declared input, output and peak additional scratch using checked arithmetic. An existing operation admits another ticket only when every cost component matches. A distinct operation requires sufficient aggregate bytes and a free physical slot.

Issue a nonrepeating serial for each admission. Combine it with ledger identity and slot index to reject stale handles. Keep the caller's observer generation separate from physical identity.

Allow any surviving queued observer to dispatch once. Cancel individual tickets independently. Release queued work when its final ticket leaves. Keep dispatched work charged until explicit settlement, including failed and abandoned work.

Enumerate recipients before settlement. The consumer checks current observer generations before delivery.

# Invariants

- Outstanding bytes equal the sum of distinct live physical charges.
- Outstanding and historical peak bytes never exceed the configured ceiling.
- Each physical operation has at most one live dispatch.
- Identical observers may hold independently cancellable tickets.
- Reused slots reject earlier tickets and dispatches.
- Failed admission preserves all existing accounting.
- Settlement retires the remaining tickets and releases the charge once.

# Cost

For R physical slots and T ticket slots, admission takes O(R + T). Dispatch, cancellation, accounting and individual ticket checks take O(1). Recipient enumeration and settlement take O(T).

Construction allocates two fixed slot tables and one shared ledger identity. Table storage is R times the size of Option<Job> plus T times the size of Option<Reader>, excluding allocator overhead. Handles retain the ledger identity without retaining its tables. Lifecycle operations allocate no additional collection storage.

Accepted capacities are 1–4,096 physical slots and 1–16,384 tickets. Byte declarations and admission serials use u64. Serial exhaustion refuses further admission. Zero-cost work still consumes metadata.

# Failure modes

Incorrect cost declarations can underestimate physical storage. Digest omissions can make incompatible preparations appear identical. The producer must establish both contracts.

A worker that never settles retains its charge. Cancellation alone provides no evidence that storage has been released. An executor must coordinate settlement with worker shutdown and ownership transfer.

The ledger excludes verification, decoding execution, allocator overhead, retained publication resources, GPU residency, upload scheduling and simulation.

# Alternatives

Independent per-consumer ceilings lack aggregate accounting. Charging duplicate requests separately sacrifices sharing. Immediate cancellation release loses track of active physical work.

The relevant sources are design/07-city-scale-quality.md, knowledge/algorithms/physical-page-reservations.md, knowledge/algorithms/district-http.md and the prepared-texture accounting in crates/osage-procedural/web/surface-stream.mjs. Research/27-frame-costs.md supplies the separate matched-workload measurement requirement.

# Oracle

The inline tests specify a 100-byte aggregate ceiling, exact admission of 60-byte lighting and 40-byte foliage work, and rejection of an additional byte.

Compare one, two and eight consumers of the same physical preparation. Exercise independent withdrawal, cancellation before dispatch, late attachment, reversed settlement, conflicting costs, overflow, exhausted metadata, reused handles and foreign-ledger authority.

Require unchanged unrelated work, one physical charge per compatible operation, no double release and zero outstanding bytes after drain. The unit tests exercise bookkeeping only. Hardware performance remains unmeasured.

# Reuse

The module is exported as `osage_render::visual_reservations`. Lighting-page and foliage-atlas dispatchers would share one ledger and supply independently established preparation costs.

World demand selection remains external. The executor retains dispatch authority until settlement. Prepared outputs require their own ownership accounting before the preparation charge is released. Publication remains a separate decision.

The Q05 contract[^goal] separates worker and presentation responsibilities.

[^paging]: [Sharing district collision pages between observers](https://github.com/smichea/osage/blob/main/knowledge/algorithms/physical-page-reservations.md).
[^web]: [Prepared texture reservations](https://github.com/smichea/osage/blob/main/crates/osage-procedural/web/surface-stream.mjs).
[^goal]: [City streaming and publication requirements](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md).
