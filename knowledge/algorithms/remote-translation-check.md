---
type: Algorithm
title: Checking remote walker coordinates at publication
description: Certify the translation in a paced acknowledgement for the current state datagram.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/spatial.rs
licence: MIT OR Apache-2.0
status: draft
tags: [walking, replication, timing]
sources:
  - id: selection
    title: Paced selection of current volatile values
    resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/region/state_budget.rs
  - id: movement
    title: Paris numbered movement
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/lib.rs
generated: { by: "OpenAI/Codex", at: "2026-12-18T14:43:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

During a fixed walk an idle support correction can move a player while
the last applied input and its recorded position stay unchanged.[^movement]
The remote reader can receive this acknowledgement for the first time
after the correction.

# Idea

Use the authoritative translation at the moment of paced selection
to certify coordinates in a private copy for a remote reader.[^selection]

# Method

The fixed spatial visit can install a RemoteVolatileProjection for
WalkPose. Each candidate outside the session anchor is decoded on read.
Require a nonzero applied sequence, finite coordinates and matching
binary32 bits on all three axes. Set current_translation to the result.
Charge the encoded copy to the existing budget. A deferred candidate
will be checked again against the next tick's position.

# Invariants

Stored component bytes, entry snapshots and the anchor's input
acknowledgements stay unchanged. A true flag applies only to XYZ from
that specific State message. Never reuse the flag from an SDK cache
when processing a later tick. The flag says nothing about rotation,
the time of input execution or the current velocity.

# Cost

One decode per selected or attempted remote pose. A true field adds
two bytes before framing and requires re-encoding. The queue retains
no additional history.

# Failure modes

A server without the option sends the default false value. A stale
position, even a one-bit difference, cannot be used. Malformed messages
must be rejected at decode. Additional bytes can change which actor
fits in a datagram.

# Alternatives

An input timestamp rejects stationary positions that are still valid.
Sequence progression alone cannot detect an intervening support change.

# Oracle

The Paris spatial unit test checks non-finite values, differing bits and
forged flags. The two-reader door fixture checks ordinary and keyframe
sends. The [district load oracle](../oracles/paris-district-load.md)
compares coordinates with sender references. [Offline playout](../oracles/paris-district-playout.md)
measures the benefit on completely aligned streams.

# Reuse

A world may use a pure projection for a paced component whose original
bytes must remain available for local reconciliation. Keep selection
and eligibility in the [spatial scheduler](spatial-membership.md).

[^movement]: A numbered input acknowledgement is only updated on execution.
[^selection]: The scheduler samples the current component after choosing a candidate.
