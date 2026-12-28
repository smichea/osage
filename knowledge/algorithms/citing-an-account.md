---
type: Algorithm
title: Citing an account when speaking
description: Carry one explicitly named origin through a chain of reports without exposing the speaker's private evidence.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/communication.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, memory, decisions, replay]
sources:
  - id: sender
    title: Jason 3.3.0 send
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: quote
    title: PROV-O quotation
    resource: https://www.w3.org/TR/prov-o/#wasQuotedFrom
  - id: copying
    title: Integrating Conflicting Data — The Role of Source Dependence
    resource: https://www.vldb.org/pvldb/vol2/vldb09-pvldb47.pdf
  - id: decision
    title: Osage D-1017
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1017--let-a-report-cite-the-account-available-when-speaking
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:45:08Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two readers give the same answer. The second may be quoting the
first, or may have heard another account in time to cite it. An
author who fixes an origin on each signal must choose one answer
for both histories before either runs.

# Idea

Keep the immediate sender[^sender] and an explicit citation[^quote]
separate. Determine the latter once when speaking, using only
available evidence and names the speaker can share with this
listener. Freeze it with the message[^decision].

# Method

1. A signal can declare `citation.names` in preference order
   and cite assertions explaining that policy. Each `OriginName`
   translates a label known to the speaker into a name for this
   listener. For the same sender and listener each label must
   retain the same translation. Different labels may collapse
   into one. Reject a fixed listener attribution on the same
   observation, an empty table or a repeated sender label.
2. On a successful [report](relay-window.md), index the origins
   on the speaker's active support. Choose the first name present
   on the preferred list. If several observations support it,
   the smallest observation ID explains the choice. A changed
   statement or absent match travels with no citation.
3. Keep the chosen name with the pending content. The private
   `Cause::Citation` cites the supporting observation and the
   rule evidence. Dispatch retains the complete belief support.
4. After delivery, interpretation and trust, admit the citation
   with the accepted claim using `Mind::observe_live_cited`.
   [Origin counts](stated-origins.md) combine fixed and received
   names in the listener's namespace. A further relay requires
   its own translation.
5. The [perception](role-perceptions.md) and current
   [account](role-briefing.md) can include `cited_origin`.
   [Wire readers](role-delivery.md) opt in for a whole assignment.
   Strip names and deduplicate current accounts again for older
   readers. A different request cannot reuse cached private bytes.

# Invariants

* Incoming evidence can change a future citation. It cannot change
  an answer in flight. A decision and a [confirmation](confirming-a-report.md)
  assess the same labels on the same support.
* Trust and revision order still refer to the direct speaker.
  No table, observation ID, unspoken origin, hidden motive or
  intended meaning accompanies the name.
* A lost, untranslated, ignored, untrusted or superseded report
  conveys no usable citation. An admitted misunderstanding can
  carry the public name on the listener's own interpretation.
* A restored run retains pending and admitted names. An old
  controller cannot fetch the next controller's information.

# Cost

Assembly checks N translations with O(N log(N + 2)) time and
O(N) temporary entries. For S supporting reports and P preferred
names, dispatch adds S label lookups and O((S + P) log(S + 2))
time with O(S) temporary entries. Each lookup uses ordered
indexes of fixed and received labels. One name can accompany
each pending message. In a mind with C live or retained citations,
writing a shared index can first copy C entries. Compaction
prunes the index against retained reports. For R records this
adds O(C log(R + 2)) work when reports are discarded.

# Failure modes

A cited name can be false. Authors can use inconsistent names
for the same source across speakers, or merge sources a listener
cannot distinguish. The check on one pair of people cannot resolve
those ambiguities. A sentence names at most one account. Previously
admitted private reports can outlive a session.

# Alternatives

[Fixed attributions](stated-origins.md) are sufficient when the
origin is invariant. Counting immediate senders can count copies.
Looking through the author's actual graph or inferring dependence
across records[^copying] can use evidence a listener never received.

# Oracle

Run `cargo test -p osage-scenario --test inquiry citations -- --nocapture`.
[Matched histories](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/inquiry/citations.rs)
cross two dispatch ticks, four return delays, six arrival ticks
and four outcomes for the other account. They hold the relayed
words, sender and timing constant across policies. The comparison
at delivery uses the sender's evidence available then, including
the delivery tick. Count a trip only when a distinct name was
available at dispatch and the listener had time to act.

| Policy | Histories | False confirmations | Missed confirmations | Justified trips |
| --- | ---: | ---: | ---: | ---: |
| Always different | 192 | 180 | 0 | 7 |
| Always the same | 192 | 0 | 12 | 0 |
| Choose at delivery | 192 | 20 | 0 | 7 |
| Cite at dispatch | 192 | 0 | 0 | 7 |

With 512 people and 1,024 admitted citations, reversing the input
lists preserves every receipt. A 1,147-byte input archive restores
the same final state with the original package. The archive excludes
that package and the in-memory journal. No frame rate is measured.

Run `cargo test -p osage-minds corroboration::tests -- --nocapture`
for the memory comparison and
`cargo test -p osage-server --lib cited_names` for direct and
spoken messages, page splits, retries and role replacement.
The TypeScript decoder tests include the largest unsigned name.

# Reuse

Try the [two histories](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#cite-a-source-at-the-time-of-speaking).
Give people local names that represent what they could recognise.
Leave the entire rule absent for ordinary speech.

[^sender]: Jason illustrates sender annotation on an addressed belief.
[^quote]: PROV-O distinguishes quotation from other forms of derivation.
[^copying]: Dong, Berti-Equille and Srivastava examine copying across sources.
[^decision]: Source comparison and targets recorded before implementation.
