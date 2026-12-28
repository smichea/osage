---
type: Algorithm
title: Keeping transforms in the same datagram slots
description: Selects ordered cuts that minimize packet count and then slot changes among surviving transforms.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/examples/state_packet_replay.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
sources:
  - id: replay
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#retaining-datagram-slots
    title: Retaining datagram slots
tags: [replication, transport, compression]
generated: { by: "OpenAI/Codex", at: "2026-12-16T00:07:23Z" }
---

<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A changing group boundary can bring two successive updates for the same
entity inside one loss burst[^replay].

# Idea

Remember the index of the last sent part for each transform in the preceding
State. Use that map only to choose cuts. Every part remains self-contained.

# Method

For each prefix ending at value j, try each fitting last part starting at i.
Charge its actual packed size against the byte limit and count transforms
against the count limit. Its zero-based index equals the number of parts
in the best prefix ending at i. Count one move per surviving transform
whose previous index differs. Prefer fewer parts, then fewer cumulative
moves, then lexicographically larger cut positions to fill earlier parts.
Start with an empty prefix. Emit the winning parts in source order.

If no complete partition exists, use the forward greedy splitter and its
reliable remainder. Replace the map after each State using only successful
local sends in sent order. A clock-only packet clears it. Keep each
recipient and byte budget independent.

# Invariants

Future feasible cuts depend only on the remaining values. For a fixed
prefix an extra part can never improve final part count. At equal count
all continuations start at the same slot, so a higher move cost cannot win.
Packed lengths are monotone under extension for the independent layouts
because both possible encodings add fields. This permits stopping at the
first oversized candidate. No receiver acknowledgement or shared map is
needed.

# Cost

The offline Rust reference considers at most quadratic candidate counts
in the number of values. Re-encoding, scanning and copying cut vectors
can make total work cubic for bounded value sizes. Stored cut vectors
use quadratic space and the persistent map uses linear space.

The [sender CPU oracle](/oracles/state-sender-cpu.md) also tests cached
sizes. Store cumulative sums of the encoded repeated field lengths for
both raw and compact components. Subtract two prefix sums, add the State
header and wrap with the field key and varint length. Charge the marker
only on the compact path. The smaller length sizes a candidate in constant
time. The reference still copies cut vectors and scans entities for moves.
A Rust test checks every contiguous slice of mixed values crossing varint
length changes against actual encoding.

The reused-field variant keeps the raw and compact repeated-field bytes
alongside the cumulative lengths. Select the matching range for each cut,
preferring the full representation on ties. Encode the State header once.
Emit the marker only for compact parts and update the slot map directly
from the cut indices. The CPU fixture assumes successful local delivery to
the transport. In the fallback trial preparation reads the map without
changing it. Rebuild slots in successful send order, leaving refused
parts out. If a value cannot fit by itself, scan the cached lengths
forward to collect valid ranges and oversized values. Keep the original
values for stream delivery. A refused clock still needs a reliable frame
even when the list of fallback values is empty.

# Failure modes

No minimum packet spacing is guaranteed. A change of byte budget, order,
part count or component size can force a move. Earlier network losses are
invisible to the sender. Replay callback order may differ from send order.

# Alternatives

Greedy filling from either end avoids the map and the optimization pass.
The preferred direction depends on where membership changes.

# Oracle

The [packet replay](/oracles/state-packets.md) independently finds the
minimum count by forward packing and searches suffixes for the fewest
moves at that count. Compare all emitted bytes, reliable frames and
[burst outcomes](/algorithms/burst-phases.md).

# Reuse

Use with complete independent values and one transform per entity per
State. Reset history at a recipient change. Measure CPU before live use.

[^replay]: See the [spacing regression](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/experiments/quinn-score-sender.md#why-two-entities-share-the-regression).
