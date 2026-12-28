---
type: Algorithm
title: Reuse verified road texture conversions
description: Rebuild individual asphalt channels and republish the pinned city inventory.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-asphalt.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, materials, streaming]
sources:
  - id: grid
    title: Local walk grid record cache
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit_bundle.py
  - id: bazel
    title: Bazel remote cache
    resource: https://bazel.build/remote/caching
generated: { by: "OpenAI/Codex", at: "2026-12-20T03:17:48Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Editing one road channel previously invoked three conversions and
repeated unrelated city geometry work.

# Idea

Separate the conversion key from the content digest[^bazel]. Use
the existing local cache envelope[^grid] for each channel.

# Method

Verify the [complete input set](../modules/paris-polyhaven.md) before cache lookup. Hash a canonical JSON list of the platform,
machine architecture and FFmpeg version output digest grouped
together, followed by the command arguments, role and source digest.
Use this key to find a private record beside the inventory store.
Validate the record checksum and key, then hash the named public
object. On a miss convert the original bytes with the same arguments,
publish the derivative atomically and remember its digest.

A material-only cook verifies the inventory and visit digests,
their binding, the common output directory and four layer directory
hashes. Replace only the asphalt field. Publish the resulting
inventory by digest after all three channels succeed.

# Invariants

Check sources even on a hit. Keep older public objects for pinned
readers. The colour quantizer never changes the packed or normal
channels. The default quantizer is 3.

# Cost

Every refresh runs a version probe, parses the asset manifest and
reads the original images. Hits also read and hash the JPEG outputs.
Records accumulate by conversion key. The D-737 trial used 940
record bytes for four conversions. The public store retained both
colour versions.

# Failure modes

A missing or corrupt record or missing or damaged map requires
another conversion. An unwritable private cache permits publication
without reuse. The local index is trusted build state. A version
string cannot identify every possible local encoder patch. The
refresh checks layer directories and assumes their unchanged child
pages remain available. Full content verification is separate.

# Alternatives

D-676 already avoided rewriting identical immutable objects.
The [D-737 comparison](https://github.com/smichea/osage/blob/main/design/decisions.md#d-737--rebuild-only-changed-bridge-texture-channels)
targets the conversion and geometry costs that remained.

# Oracle

From worlds/ville-paris run `python3 -m unittest test_city_inventory`
with the [bridge material fixtures](../modules/paris-city-finish.md#knowledge).
The cache test counts real encoder calls and injects bad metadata,
damaged output and bad cache records. The refresh test rejects a
different visit or store and checks the old files stay untouched.
The [full cook comparison](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md#q19--dress-grenelle-and-passy-on-the-seine)
also checks the edited inventory against a fresh output directory.

# Reuse

Only use the explicit refresh path when unrelated layers are frozen.
A new visit requires a full inventory cook.

[^grid]: Shared immutable publication and record checks from the walk grid.
[^bazel]: The action result refers to output objects by content identity.
