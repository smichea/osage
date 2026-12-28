---
type: Algorithm
title: Confirming a report before answering
description: Let a witness ask another person and wait for distinct stated origins before passing on a belief.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/inquiry/confirmation.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, decisions, memory, replay]
sources:
  - id: prov
    title: The PROV Ontology
    resource: https://www.w3.org/TR/prov-o/
  - id: copying
    title: Integrating Conflicting Data
    resource: https://www.vldb.org/pvldb/vol2/vldb09-pvldb47.pdf
  - id: ask
    title: Jason 3.3.0 send
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: decision
    title: Osage D-1016
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1016--check-a-report-before-answering-someone
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A witness has a plausible answer but wants another account first.
Two readers may be repeating the same attribution. How can the
witness check it in time without telling the listener what the
other reader said in private?

# Idea

Distinguish a speaker from the origin they cite[^prov]. Let a
person seek evidence by asking an addressed question while other
decisions continue[^ask]. Reuse the [local count](stated-origins.md)
at the instant of speaking. A speaker's reasons to believe, reasons
to speak and [choice of words](alternative-reports.md) can differ[^decision].

# Method

1. Attach a `Confirmation` with a positive minimum and selected
   assertions to a [speaking opportunity](relay-window.md).
   Optionally name other signals in `consult` for a solicited reply.
   Each must return an account on this topic to this speaker through
   a general [inquiry](asking.md). Reject duplicate uses and cycles.
2. At assembly, limit each reserved question by the last tick of
   the local reply window less both nominal delays. Its own
   openings and deadlines still apply. Drop impossible questions.
3. After deliveries, a stationary autonomous speaker who has heard
   the request can seek help while the reply is outstanding.
   `Mind::report_need` returns unknown, conflict, insufficient
   origins or no reason to ask. Share the result among candidates
   for that reply. Apply ordinary question ranking and contact.
4. When a send is possible, count the distinct labels on current
   support for the primary belief. Stop at the minimum. A shortfall
   records `Dispatch::Withheld` and the [private explanation](scenario-supports.md).
   Leave the opportunity open until its deadline. On success
   choose words, check expression and transmit as usual.
5. The author can follow a question back to the request that
   prompted it. The listener receives the direct answer, if one
   arrives, and any [name explicitly cited](citing-an-account.md)
   to them. Each new speaker checks their own evidence afresh.

# Invariants

* Only a delivered request can start a reserved consultation. Asking
  does not add evidence. An absent, ignored or untrusted answer
  cannot supply an origin. Future interventions remain unknown.
* The same threshold applies to an autonomous or deliberate report.
  A motive cannot add an origin. A player's choice lasts one tick.
  Under control the speaker initiates no automatic consultation.
* A person attempts at most one question per tick. Multiple
  confirmations can proceed in parallel for different people.
  Sending or closing the original reply ends further requests for it.
  An answer already in transit can still update the person's memory.

# Cost

For S signals, K reserved consultations and Q scheduled inquiries,
the additional assembly work with reservations takes
O((S + K + Q) log(S + 2)) time and O(S + K) temporary space.
Follow parent links iteratively, visiting each reserved ID once.
Keep K parent links. Without reservations skip the secondary index.
Per tick, check the open inquiries with ordered lookups. Cache at
most one assessment per active parent and repeat the count at
dispatch. For A labels and B supporting reports a count costs
O(B log(A + 2)) time and O(min(B, minimum)) space beyond resolving
the belief. A withheld attempt retains B observation references
plus the rule evidence in the author's receipt.

# Failure modes

A label can be mistaken or invented. Distinct labels cannot
establish independence or truth. A nominally possible answer
can miss a connection. Local deadlines do not predict whether
the first listener will have time to act. A player can answer
through an available opportunity, but cannot select a reserved
consultation using an ordinary question.

# Alternatives

A reply window alone can transmit the first known account.
Delaying the opening can help when the second delivery is
predictable. Inferring copying across many records[^copying]
would require evidence beyond this person's experience.

# Oracle

Run `cargo test -p osage-scenario --test inquiry confirmation -- --nocapture`.
[Matched trials](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/inquiry/confirmation.rs)
use identical incoming testimony for all three policies. Cross four
arrival times with four closing times and eight conditions covering
distinct, repeated, absent, disputed, expired, untrusted, lost
and ignored evidence. The fixed opening is the earliest possible
confirmation. A timely report goes out on the first eligible tick.
Count a trip only if the answer was justified when sent.

| Policy | Cases | Premature reports | Timely reports | Justified trips |
| --- | ---: | ---: | ---: | ---: |
| Ordinary window | 128 | 128 | 0 | 0 |
| Fixed delay | 128 | 120 | 4 | 4 |
| Check origins | 128 | 0 | 10 | 7 |

Separate controls cover a chain of three questions, competing
contacts, manual control, failed confirmation and changed timing
after a fork. With 512 stationary people, 1,024 questions produced
identical receipts and personal views after reversing the input
lists. The nine empty input frames and run binding occupied 1,153
archive bytes. Restore requires the original package. This measures
determinism in one process. It leaves network and rendering costs open.

# Reuse

Follow the [workshop example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#check-a-report-before-answering).
Omit the consultation list when another route supplies evidence.
Omit the entire rule for ordinary speech.

[^prov]: PROV-O distinguishes derivation, quotation and attribution.
[^copying]: Dong, Berti-Equille and Srivastava study dependence across sources.
[^ask]: Jason documents asynchronous use of askOne.
[^decision]: Comparison and target recorded before implementation.
