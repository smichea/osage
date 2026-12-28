---
type: Algorithm
title: Identity defaults in volatile transforms
description: Omit unit scale and identity rotation for opted-in readers and expand them independently on receipt.
resource: https://github.com/smichea/osage/blob/main/crates/osage-proto/src/projection.rs
licence: MIT OR Apache-2.0
status: draft
tags: [replication, transport, compression]
sources:
  - id: offer
    title: Identity defaults in State
    resource: https://github.com/smichea/osage/blob/main/spec/README.md
generated: { by: "OpenAI/Codex", at: "2026-12-18T12:03:14Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A moving crowd repeats unit scale and often identity rotation. The [spatial scheduler](spatial-membership.md) must pay for those bytes on every selected sample. A value that depends on previous packets can leave the replica wrong after loss.

# Idea

Use the presence of nested protobuf messages as independent flags. Unlike the [fixed layout experiment](state-transform-layouts.md), this preserves the Transform wire type and carries arbitrary translations, rotations and scales through the ordinary encoder.

# Method

The gateway copies the reader offer[^offer] into the region join. Only the paced spatial State writer shortens values. Before charging the encoded length it drops an exact identity quaternion (7 bytes) and an exact unit scale (17 bytes). Translation remains present even at the origin. A fully nonzero position with both defaults costs 17 bytes inside the component, against 41 for the full Transform and 13 for the experimental layout.

The Rust SDK resolves the volatile type ID from Welcome. It records packet size and calls the wire observer before expanding missing fields. A present scale with all coordinates zero is a real zero scale. No previous packet, replica or tick is consulted. Existing replica ordering and snapshot floors still apply.

# Invariants

A reader without the offer retains full transforms. Each shortened sample expands independently, preserving tick, order, entity, other components and every non-default v1 coordinate. A lost or late sample cannot affect expansion.

# Cost

The extra decode and possible re-encode cost CPU per received transform. The server compares up to seven float values. The session keeps one optional type ID and no sample history. The byte savings depend on exact defaults.

# Failure modes

A malformed protobuf value fails the opted-in session. Missing translation does not trigger reconstruction. Unknown nested extensions are outside this v1 canonical encoder comparison. A new transform schema needs its own review before opting in.

# Alternatives

The offline layout table saves four additional bytes on a three-coordinate identity pose. Reliable timed projection requires an independent complete pose source. Dropping repeated values would depend on the receiver having obtained a prior packet.

# Oracle

Run the projection tests in osage-proto and the Paris visit_region_ids test matching identity_defaults. Compare canonical datagram bytes for all four combinations, non-unit coordinates, an unrelated opaque field and repeated expansion. Two simultaneous SDK readers exercise both wire forms. The [district oracle](../oracles/paris-district-load.md) measures gaps and delivered bytes under load.

# Reuse

Set state_identity_defaults only when the receiving path expands samples before consumption. The Paris native reader and the district test opt in. Other readers receive complete values by default.

[^offer]: See the protocol's optional State offer.
