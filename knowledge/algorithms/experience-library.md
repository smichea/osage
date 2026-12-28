---
type: Algorithm
title: Assembling an experience from a library
description: Resolve a reading against exactly three compatible editions with stable references and keep its private build identity.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/library.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, provenance]
sources:
  - id: asam
    title: ASAM OpenSCENARIO XML catalogue references
    resource: https://publications.pages.asam.net/standards/ASAM_OpenSCENARIO/ASAM_OpenSCENARIO_XML/v1.3.1/09_reuse_mechanisms/09_06_resolve_catalog.html
  - id: usd
    title: Introduction to USD
    resource: https://openusd.org/release/intro.html
  - id: bazel
    title: Skyframe
    resource: https://cr.bazel.build/designs/skyframe.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:03:19Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Authors should be able to change a mission without duplicating an
environment and its inhabitants. A change to an unrelated product
should leave the selected build usable.

# Inputs

A typed catalogue of settings, populations and mission plans and a
recipe describing readings, selections, an intent, optional
[date](question-dates.md) and [subject](question-subjects.md)
constraints and a choice.

# Idea

Keep plans, people and tasks independent until an author selects the
combination. Link the same complete inputs as in a flat draft.

# Method

Start with authored editions or [extract a draft](draft-extraction.md).
Index each kind by name and revision. Reject duplicates. Match a
reading to exactly one triple of references. Compare the ID space,
duration and rate. Expand only these three editions into a complete
draft for the [scenario compiler](../modules/osage-scenario.md).
Attach the selected keys and contract to the execution product.
A preview does not require the author to select an interpretation.
If the recipe has a requested period, check the selected reading's
whole date against it in both history resolution and expansion.
For a subject request, require one explanation of the matched words
on that same reading. Bind both requests to the review. They stay
outside the compiled world.
Keep [presence decisions](uncertain-boundaries.md) on the reading.
The catalogue retains the original date precision of every boundary.
[Shared changes](shared-changes.md) belong to the setting and take
effect only at the declared catalogue revisions.
The population can declare [alternative profiles](dated-actors.md)
per actor. Resolve them against that same setting before placement.
A setting can contain dated sites and a small outdoor patch. The
[planning pass](dated-proposals.md) creates selection rows for the
same three products at different dates.

After validation, two selected missions can share the
[prepared geometry](traffic-preparation.md) for identical
standing plans. The library holds a weak reference to the most
recent selection with simultaneous clearance enabled. Its clones
share that reference. A new run always owns its reservations.

# Invariants

* Every product has a single owner for each of its fields.
* Reading the source catalogue has no runtime side effects.
* The same labels on different content cannot override model equality.
* Changing the selected revisions changes the package even if the
  resulting behaviours are identical.

# Cost

For n editions and k references in a recipe, indexing uses O(n log n)
key comparisons and O(n) records. Resolving a reading takes O(k log k)
checks and three ordered lookups, then copies the selected input
products. The selected population may expand [groups](shifted-cohorts.md)
into individual inputs. Each profile can reserve an independent
[outcome observation](outcome-memories.md) for every member.
An explicit draft avoids this materialization step.

# Failure modes

A missing edition, unresolved reading or incompatible set of units
blocks assembly. An agreed namespace is a contract between producers.
An author can still misuse a known identifier. The compiler checks
existence, types and applicable rules rather than intended semantics.

# Alternatives

ASAM catalogue references[^asam] allow parameterized reuse. OpenUSD
references[^usd] support composition with overrides. The current
library uses fixed versions and checks its complete selected inputs,
following the declared dependency principle in Skyframe[^bazel].
It provides no general layering or incremental build cache.

# Oracle

Run `cargo test -p osage-scenario --test library`. Compare every
commit and the final state to an explicit draft. Replace one mission,
remove an unused edition and change the selected revision. Test
incompatible contracts, source changes and the effect of one
[opening](room-construction.md) on a [relay](language-contact.md).
Replace only the setting with a [channel](dated-terrain.md). Check
unreachable travel, a late arrival, success and blocked sight.

# Reuse

See [the worked example](https://github.com/smichea/osage/blob/main/design/16-experience-library.md).
`Library::link` accepts a world's own event signatures and
`Library::compile` seals the supplied adapter.

[^asam]: ASAM OpenSCENARIO XML 1.3.1, catalogue references.
[^usd]: OpenUSD composition.
[^bazel]: Skyframe dependency evaluation.
