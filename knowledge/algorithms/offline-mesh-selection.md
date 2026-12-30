---
type: Algorithm
title: Offline visual mesh selection
description: Evaluate competing static visual meshes with one topology, surface and image policy, then reuse complete results on unchanged inputs.
resource: https://github.com/smichea/osage/blob/main/tools/object-convert/mesh.py
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [objects, geometry, lod, validation]
sources:
  - id: diagnostic
    title: Crater 1.1.0 repair and simplification
    resource: https://github.com/UverseLabs/crater/tree/v1.1.0
  - id: meshopt
    title: meshoptimizer attribute simplification
    resource: https://github.com/zeux/meshoptimizer/tree/v1.1.1
  - id: trame
    title: Trame 2.1 offline graph plans
    resource: https://github.com/smichea/trame/blob/v2.1.0/docs/rust.md
  - id: comparison
    title: Osage offline mesh selection
    resource: https://github.com/smichea/osage/blob/main/research/offline-mesh-selection.md
generated: { by: "OpenAI/Codex", at: "2026-12-30T01:53:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A small index list may tear a seam, alter the perceived colour or
intersect another piece. Rechecking an entire collection after one
material edit wastes preparation time.

# Idea

Put the same geometric and visual limits on every candidate. Treat
material and buffer identities as inputs to a saved Trame graph.
Use the same checks after packaging the chosen pieces together.[^trame]

# Method

1. Inspect the encoded float positions. Join exactly equal positions in
   a separate topology view, treating both signs of zero alike. Retain the
   original corner numbers. Track components and directed boundary edges.
   Count contacts per pair of components and per contact category.[^diagnostic]
2. Try 90%, 75%, 50% and 20% of the original face count. Use
   [Osage endpoint contractions](/algorithms/closed-levels.md), Crater
   edge-constrained placement and the attribute and position controls
   of meshoptimizer with border locks.[^meshopt] For moved vertices, transfer
   attributes through the collapse weights and renormalise directions.
3. Recheck connectivity, Euler characteristic per component, winding,
   directed boundaries and contacts. Enclose the two-sided
   [surface distance](/algorithms/surface-deviation.md). Render orthographic
   depth-tested views in both directions along the axes and body diagonals.
   Use the source frame, base colour, vertex colour, alpha test, diffuse
   texture and interpolated normal. Divide mask disagreement by union area.
   Accumulate linear RGB squared error over the union before taking its root.
4. Among passing lists, minimise triangle count, then extra attribute and
   index bytes, then upper surface distance. Preserve source order on ties.
   Check the combined geometry again when several primitives share a mesh.
5. Connect each primitive to its geometry and policy, material and tools.
   Fingerprint the actual data. Use a Trame plan to follow changed inputs
   to consumers. Cross-check that every directly dependent job is selected.
   Store a checksummed snapshot with atomic replacement.

# Invariants

Only the optional low visual list and its own attributes may be added.
The primary mesh, an existing authored set of levels, collision and sound
bindings stay fixed. A failed candidate never becomes a level. The maximum
of the per-primitive upper bounds encloses the distance of the union.

# Cost

Each target can require four reductions, intersection tests, up to 262,144
distance subdivisions and fourteen 128 by 128 candidate images. Reference
images are reused per primitive. A warm run still reads and hashes inputs,
tools and cached results. The [comparison](https://github.com/smichea/osage/blob/main/research/offline-mesh-selection.md)
reports the measured cases.[^comparison]

# Failure modes

A bad source or incomplete source diagnosis stops conversion. An exhausted
candidate measurement fails closed. Counts within an already crossing pair
of components can hide a change of contact location. The finite image set
can miss a thin feature, specular highlights, a normal map or a moving view.
No animation, scene-level interaction or frame pacing claim follows.
An unavailable planner or an incomplete plan triggers full work on edits.

# Alternatives

Keep the source, supply authored levels, or run the standalone geometric
measurement on an authored pair. The [closed reducer](/algorithms/closed-levels.md)
avoids generating any new vertex attributes.

# Oracle

Use the converter tests for a shared material edit, a single-primitive edit,
a broken snapshot, an interrupted run and a fresh versus cached byte comparison.
The worker tests cover seam identity, manifold checks, contact changes,
closed orientation, image coverage and a colour-only regression.

# Reuse

Follow the [converter commands](https://github.com/smichea/osage/blob/main/tools/object-convert/README.md).
Keep snapshots in local, writable storage. Choose the surface and image
limits for the content being prepared.

[^diagnostic]: Crater geometry diagnostics and weighted vertex provenance.
[^meshopt]: meshoptimizer JavaScript simplifier and border locks.
[^trame]: Trame saved dependency graphs.
[^comparison]: Shared quality limits and measured triangle counts.
