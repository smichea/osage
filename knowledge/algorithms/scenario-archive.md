---
type: Algorithm
title: Reopening a private scenario history
description: Verify a sparse record of a committed prefix against an approved reference model after restart.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/archive.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [simulation, history, replay]
sources:
  - id: spiel
    title: OpenSpiel state recovery
    resource: https://openspiel.readthedocs.io/en/latest/api_reference/game_deserialize_state.html
  - id: temporal
    title: Temporal event history
    resource: https://docs.temporal.io/encyclopedia/event-history
generated: { by: "OpenAI/Codex", at: "2026-12-20T14:34:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A process can lose its in-memory [checkpoints](run-prefix.md). The host
needs to reproduce the same role decisions and pending work without
installing authority state received from the history.

# Idea

Pin the model separately, as required by OpenSpiel state recovery[^spiel].
Record input causes and verify recomputed results in event order[^temporal].
Only a supplied, locally compiled package can execute a history.

# Method

Use the workspace SHA-256 library and a versioned serialization of
the typed draft, including the adapter version and any selected
[library editions](experience-library.md). Keep this binding in the
package and initial state. Check it before every transition.
The reference adapter revision 3 includes [motion evidence](dated-motion.md)
in reports and sightings. Revision 2 introduced explicit report reception,
goal-bound exchanges, simultaneous event groups and expiration at the
last sealed tick of each window. Load old private records only with
their original adapter. Regenerate and review old proposals before
using them with this revision.
Canonicalize the selected [site](place-binding.md) and [terrain](dated-terrain.md)
in that draft. Drawing coordinates and cell samples excluded by selection
do not affect the binding. Other original inputs, including the assertion
catalogue and the brief, remain conservatively bound.

Encode the number of ticks, run ID and immediate branch metadata.
Omit empty frames. Each nonempty frame retains all its simultaneous
actions. Write the first receipt fingerprint and another at each
change of receipt. Encode ordered support pairs to preserve compound
keys. Check the record as a whole. Rebuild from tick zero with empty
frames between recorded changes. At every tick check ordinal, stamp
and receipt, including the absence of a change between boundaries.
A successful restart returns a read-only cursor.

# Invariants

A saved branch uses its original cut. No parent actions past that cut
are inferred. Exact compiled inputs take precedence over a version
label. A different edition cannot inherit private states. A world
must explicitly fork and assign new sessions before acting again.

# Cost

For T ticks, I nonempty frames and R runs of equal receipts, the file
has O(I + R) records plus the input payloads. Restart still executes T
transitions and stores their in-memory journal. The caller limits the
input byte count and simulated steps. There is no constant-time seek.

# Failure modes

A wrong build, invalid branch, unsupported format, checksum error,
out-of-order event, rejected transition or changed receipt aborts
recovery. The archive is private, unencrypted and unauthenticated.
A party able to replace the entire file can also replace checksums.
Keep approved sources and file access under the host's control.
Never expose the archive on a role projection. Bump the adapter
revision when changing its canonical representation or behaviour.

# Alternatives

The [resident checkpoint](../modules/resident-checkpoints.md) records
the full state of a bounded group and can restart from a later tick.
This first archival format uses only deterministic inputs for a
single reference world. It cannot resume distributed state or client
request caches.

# Oracle

`cargo test -p osage-scenario --test archive` compares 131 cuts,
independent launches of the test process and the original and delayed
histories. `cargo test -p osage-scenario --lib archive::` changes the
receipt, inputs and branch metadata. Test direct invocation with a
foreign role set, changed deadline or changed library revision.

`cargo test -p osage-scenario --test questions every_constructible_reading`
loads the seven approved exercises from [five questions](question-cues.md).
All 188 cuts restore the original state, commits and encoded bytes.
Continuing from a fresh writer with the same inputs recovers the final
state and history. All 1,128 cross-build loads return `WrongBuild`,
including attempts on an empty prefix.

# Reuse

Call `archive::save` on an authorized run and `archive::load` with
a separately approved package, byte slice and limits. The
[authoring guide](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md)
has an example of a local comparison after restart.

[^spiel]: OpenSpiel game state deserialization.
[^temporal]: Temporal event history.
