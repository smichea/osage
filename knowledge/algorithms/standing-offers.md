---
type: Algorithm
title: Accepting a handover after its offer
description: Keep custody and the task pending until the recipient accepts during uninterrupted contact.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/travel.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [agency, interaction, missions, replay]
sources:
  - id: simpy
    title: SimPy resources
    resource: https://simpy.readthedocs.io/en/latest/topical_guides/resources.html
  - id: jason
    title: Jason agent programming language
    resource: https://github.com/jason-lang/jason
generated: { by: "OpenAI/Codex", at: "2026-12-20T23:52:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A person carrying a manuscript might finish a journey before the
recipient is ready. Merely standing in the same room should neither
return the manuscript nor settle the carrier's obligation.

# Idea

Separate the intention, attempt, offer and transfer. Like a pending
resource request[^simpy], the offer can succeed later or be cancelled.
Its completion condition belongs to the world[^jason].

# Method

An optional goal ID on an offer must name an entry in the sender's
[private agenda](private-agenda.md). An automatic journey or a
[deliberate player choice](chosen-commitment.md) for that goal makes
one attempt on arrival. If the person is already there when the goal
is chosen, use the location check itself. A different goal or an
unrelated player trip cannot initiate that obligation.

After movement, test each sender once, considering new attempts,
[meetings due for a check](recipient-wait.md) and existing offers.
Require the sender to hold the object and both people to remain
present at the same anchor. Keep the original offer
event and place during uninterrupted contact. Commit acceptance only
while the recipient's agreement is active and the task is still open.
Apply the [simultaneous transfers](simultaneous-commitments.md) from
one custody snapshot. Only acceptance retires a handover goal.

With the [priority rule](priority-wait.md) enabled, the carrier
can keep waiting for consent until a more important goal reaches
its last supported departure. Granting a new journey withdraws
that offer even if the first crossing starts later. A refused
journey leaves the usual contact and consent checks in force.

# Invariants

* No synthetic arrival and no duplicate offer on a wake during contact.
* No obligation discloses a recipient's future availability to the sender.
* A departure, loss of custody or exclusive deadline ends the pending
  offer. The goal can remain unfinished.
* Omitting the goal keeps the original one-shot arrival rule and
  precludes waiting for a missing recipient.

# Cost

For P new or outstanding senders, ordered collection and replacement
cost O(P log(P+1)) plus resident, agreement, custody and goal lookups.
The adapter scans the sender's goal list to resolve the named goal.
Pending state occupies O(P) entries and is shared across checkpoints.
The empty case does no population scan.

# Failure modes

A missing recipient on the first attempt does not create an offer.
Without an explicit decision to wait, a fresh attempt needs a
new cause. A broken offer cannot revert to the pre-contact wait. The sample supports one offer per
sender and declared agreements. It does not negotiate new agreements
or model a recipient's preferences.

# Alternatives

An immediate exchange ends on the arrival tick. A planned transfer at
a fixed later tick would still need to recheck possession and contact.

# Oracle

`cargo test -p osage-scenario --test commitments` checks the manuscript
offered on tick 5 and accepted on tick 6. The one-shot control fails to
transfer. Compare every replay cut, a start in the same room, repeated
wakes, an unrelated visit, both departures and an expired offer.
`--test scheduling` also covers two simultaneous transfers.

# Reuse

Inspect `State::outstanding`, `State::unfinished` and the private
[chain of evidence](scenario-supports.md). Use a separate world rule
when an obligation requires delivery confirmation from a third party.

[^simpy]: SimPy documents pending resource requests, triggering and cancellation.
[^jason]: Jason distinguishes goals from events and plans.
