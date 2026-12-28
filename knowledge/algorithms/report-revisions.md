---
type: Algorithm
title: Corrections in send order
description: Keep a newer statement when delayed messages from the same speaker arrive out of order.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/revisions.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, memory, simulation, replay]
sources:
  - id: itip
    title: RFC 5546 iTIP sequencing
    resource: https://www.rfc-editor.org/rfc/rfc5546.html#section-2.1.5
  - id: observe
    title: RFC 7641 observing resources in CoAP
    resource: https://www.rfc-editor.org/rfc/rfc7641.html#section-4.4
  - id: aiocoap
    title: aiocoap observation handling
    resource: https://github.com/chrysn/aiocoap/blob/master/aiocoap/protocol.py
generated: { by: "OpenAI/Codex", at: "2026-12-21T04:24:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A speaker may reconsider an account between two opportunities to
talk. Waiting for contact changes when the words are spoken. A delayed
statement may reach the listener after its correction. Numbering
reports in order of receipt can then reverse the meaning.

# Idea

Keep explicit versions for named revisions[^itip]. For updates use the
time of sending[^observe]. A simulation with checked, bounded ticks can
avoid the timeout and modular comparison needed by a network receiver
such as aiocoap[^aiocoap].

# Method

With `revision_basis` omitted or set to `fixed`, transmit the
author's `revision`. With `dispatch`, add the tick of the successful
[send](relay-window.md) to that base. `Signal::revision_at` checks
the opportunity and arithmetic. For a [solicited reply](asking.md)
the lower bound also includes the earliest possible arrival of the
request. Use the actual time retained in the
pending report even if the player adds a delay.

The compiler groups signals by speaker, listener and topic as the
listener could understand it. For speech, enumerate all forms the
speaker could use for this topic and look them up in the listener's
[vocabulary](language-contact.md). For an unknown form, include
the [listening rule](learned-words.md)'s possible topic if present.
Only a form with neither reading nor fallback creates no stream. Reject a mixture of fixed and timed revisions or different
bases for timed reports on the same stream. Check the latest possible
send for overflow and require the earliest timed revision to exceed
the listener's [opening revision](decision-memory.md), including
expired accounts. An [earlier spoken message](earlier-speech.md)
sets that floor on the topic actually understood at delivery.
Only the private compiler does this comparison.

# Invariants

* Later speech can replace earlier speech even after delivery order
  changes. An intervention that delays transport leaves the revision
  unchanged. A missing message creates no admitted report.
* All timed statements on a stream from the same tick are peers.
  Two incompatible values remain in dispute. The signal ID never
  gives a statement precedence.
* The speaker has no access to the listener's beliefs. No report
  directly reveals an earlier source behind the immediate speaker.

# Cost

A fixed-only build adds one scan of its signals. In a mixed build,
let S be signals, V vocabulary entries plus listening rules, F matching speaker forms
counted per signal and K possible streams. The compiler takes
O((S + F) log(V + K + 2)) time plus one opening memory query per
timed stream and O(K) temporary space. Each query scans the relevant
listener's retained records and looks up a possible prelude floor.
Delivery needs one checked calculation with no extra mutable state.

# Failure modes

A common base must work for all possible interpretations, including
ones absent on a particular run. A static conflict may therefore
block an unused utterance. Later statements may be inaccurate. This
policy models a source updating an account. It provides no assessment
of honesty or truth and never resolves a disagreement between sources.

# Alternatives

A counter per source and listener would require mutable state in
checkpoints and a further rule for simultaneous reports. Keep fixed
numbers for different tellings of the same version or a quotation
of a much earlier statement.

# Oracle

Run `cargo test -p osage-scenario --test corrections`. For three
reports and 125 delay combinations, an independent scan of the send
times predicted the listener's belief at all 875 cuts. A delayed
first report, a missed correction and a retry after a sighting
exercise distinct paths. All 131 checkpoints of the correction run
matched the final state and receipts. Other tests cover conflicting
interpretations, expired prelude records, input order, overflow,
archive binding and fixed JSON compatibility.

# Reuse

Select `"revision_basis": "dispatch"` in the
[authoring guide](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md).
Keep one base for the entire account. Inspect
[reception and observation](scenario-supports.md) separately.

[^itip]: iTIP sequencing of revisions to one scheduling item.
[^observe]: CoAP Observe sequence numbers and clock ticks.
[^aiocoap]: aiocoap observation ordering and timeouts.
