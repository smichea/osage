---
type: Algorithm
title: Waiting for a late recipient
description: Keep a carrier at the intended meeting place until first contact, withdrawal or the last eligible tick.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/rendezvous.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, scheduling, missions, replay]
sources:
  - id: jason
    title: Jason 3.3.0 wait
    resource: https://jason-lang.github.io/api/jason/stdlib/wait.html
  - id: conditions
    title: SimPy condition events
    resource: https://simpy.readthedocs.io/en/latest/topical_guides/events.html
  - id: patience
    title: SimPy resource acquisition with a timeout
    resource: https://simpy.readthedocs.io/en/latest/examples/bank_renege.html
  - id: decision
    title: Osage D-1005, waiting for first contact
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1005--wait-for-a-recipient-before-making-a-handover-offer
generated: { by: "OpenAI/Codex", at: "2026-12-20T23:52:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A person arrives to return a borrowed object. Its lender is absent.
Checking only on arrival can miss the lender by one tick. An author
could prearrange a later attempt, but that time can be wrong after a
player changes either journey.

# Idea

Suspend travel for the intended meeting[^jason]. Race first contact
against a deadline[^conditions][^patience]. Separate the carrier's
willingness to stay from consent to transfer. A private schedule
identifies when contact can change without disclosing a future arrival
to the carrier[^decision].

# Method

1. Bind the offer to one personal goal. Require selected evidence
   for the waiting policy. Only a journey for that goal or an explicit
   decision to pursue it at the current place initiates a meeting.
2. After resolving all arrivals, check both people at the chosen anchor.
   If the holder is present and the recipient is missing, keep the
   actor, recipient, place, start and exclusive deadline. Retain the
   original attempt or arrival as the parent of the wait. Create no
   offer while the recipient is missing.
3. Index each active wait by carrier, by (recipient, carrier) and by
   (next check, carrier). Set the next check to the last eligible tick,
   brought forward to the recipient's entry or the next crossing end
   on an already granted route. A stop partway along a route can
   qualify. Immediate travel on the next link precludes contact.
4. When a trip or [replacement](replace-wait.md) is granted, check
   the traveller's own wait and every carrier waiting for them.
   Merge these IDs with those due now, new arrivals, local attempts
   and existing offers. Resolve each sender once in ascending ID order.
   A new trip by the carrier withdraws the wait even if departure is
   delayed. A refused trip leaves the wait intact.
5. On another miss, replace the scheduled check without renewing the
   deadline. At the final miss report `NoRecipient`. On contact,
   offer the object once and let the [standing offer](standing-offers.md)
   rules handle consent and continuous contact. Apply all transfers
   together after all offers, on one custody snapshot.
6. By default suspend automatic travel. Preserve incoming observations and
   resume the agenda on the following tick once the wait ends. A player
   leaving on another trip resumes ordinary arrival processing.

# Invariants

* Only acceptance transfers custody and completes the obligation.
  A meeting and an outstanding offer are distinct states.
* A repeated decision at the same place cannot extend the wait.
  A broken offer cannot revert to the preceding wait.
* The check calendar belongs to one run. Changing a traveller's
  destination updates every affected visitor in that branch.
* A carrier's [role view](../modules/osage-scenario.md) may disclose
  their own current meeting. It omits the other person's route,
  scheduled check, agreement and evidence.

# Cost

For W active waits the three indexes hold O(W) entries. An idle
tick needs a range lookup in O(log(W + 1)). Each changed journey
adds a lookup and a scan of its affected visitors. Inserting a
carrier into the due set and updating an index cost logarithmic
time. The first write after a checkpoint can copy O(W) entries.
Actual decisions, route lookups, standing offers and the history
have separate costs. Ordinary offers still check contact every tick.

# Failure modes

A carrier can miss a higher priority errand. They do not predict
how long it will take the other person to arrive. By default only
a player can interrupt the wait with a trip. An optional [last
departure rule](priority-wait.md) allows an automatic decision
on the carrier's own evidence. A world with forced relocation
or confiscation needs to notify the indexes on those changes too.
The reference adapter has one outgoing offer per person. Contact
uses a shared logical anchor and does not model attention or reach.

# Alternatives

The previous policy checks on a supported attempt and does not
wait for a missing recipient. A fresh decision can still retry.
Checking every pending pair on every tick is a simple reference
for the new rule. Neither control requires predicting a route in
the person's mind. The measurements compare these Osage variants
only. They make no speed claim against Jason or SimPy.

# Oracle

```sh
cargo test --locked -p osage-scenario --test rendezvous -- --nocapture
cargo test --locked --release -p osage-scenario --lib authority::rendezvous -- --include-ignored --nocapture --test-threads=1
cargo test --locked -p osage-server --lib scenario::tests::watch::
cargo test --locked -p osage-scenario-client
npm test -w @osage/sdk
```

[Workshop tests](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/rendezvous.rs)
vary 12 departure ticks, four deadlines and four consent windows.
The first offer matches an independent scan of after-movement
positions and the analytical first contact in all 192 cases.
The default completes 42 returns and the waiting policy 68.
Another errand closes at 10. The free carrier finishes it at 9.
Waiting through 11 costs that errand, though a later deadline of
17 allows completion at 14. Check all 19 cuts of one run, refusal
under a different policy, an intermediate stop and a changed trip.

[Population tests](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/rendezvous/tests.rs)
compare every exchange receipt, pending meeting and holder with
polling. There are 512 people. With a single recipient entering
at tick 120 the index visits 511 carriers against 61,320. With
256 independent pairs and staggered entry it visits 256 against
14,656. These counts exclude the common initial check.

On 21 December 2026 on an Intel Core i5-1335U, Linux, release,
three runs of 21 alternating samples gave these ranges. Times
cover candidate selection, state cloning and exchanges over **all
120 ticks** in milliseconds. Other work was running on the host.

| Visits | Poll median | Scheduled median | Poll p95 | Scheduled p95 |
| --- | ---: | ---: | ---: | ---: |
| Shared recipient | 19.12–23.09 | 1.06–1.34 | 23.62–27.04 | 1.56–2.28 |
| Staggered | 7.85–8.14 | 2.79–2.85 | 9.15–9.74 | 3.20–3.47 |

The timing excludes assembly, first registration, ordinary travel,
the full journal, network and rendering. Staggered entries pay
for changing shared indexes on many more ticks. The measurement
does not establish an interactive frame rate.

# Reuse

Set `offer.wait_for_recipient` on a goal-bound role. Inspect
`State::awaiting_recipient`, then `State::outstanding`, and trace
`Cause::WaitForRecipient`. A [watch](role-watch.md) can distinguish
waiting and offering for an opted-in player. See the
[authoring example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#wait-for-a-late-recipient).

[^jason]: [Suspending an intention](https://jason-lang.github.io/api/jason/stdlib/wait.html).
[^conditions]: [Combining SimPy events](https://simpy.readthedocs.io/en/latest/topical_guides/events.html).
[^patience]: [A pending request with limited patience](https://simpy.readthedocs.io/en/latest/examples/bank_renege.html).
[^decision]: [Decision and comparison targets](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1005--wait-for-a-recipient-before-making-a-handover-offer).
