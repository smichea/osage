---
type: Algorithm
title: Protecting a more important errand during a meeting
description: Let a carrier leave at the last opportunity supported by their own reports, obligations and travel estimates.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/agenda/interruption.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, scheduling, missions, replay]
sources:
  - id: intention
    title: Schut and Wooldridge on reconsidering intentions
    resource: https://cdn.aaai.org/Symposia/Spring/2001/SS-01-03/SS01-03-014.pdf
  - id: preemption
    title: SimPy priority and preemption
    resource: https://simpy.readthedocs.io/en/latest/topical_guides/resources.html
  - id: intervals
    title: OR-Tools routing with time windows
    resource: https://developers.google.com/optimization/routing/vrptw
  - id: decision
    title: Osage D-1007
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1007--protect-the-last-chance-for-a-more-important-errand
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:13:36Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A carrier waits to return a manuscript and learns where to consult
an important document. Leaving immediately may waste the meeting.
Staying until the return is due can cost the consultation. The
carrier knows neither the lender's arrival time nor the actual
travel delay.

# Idea

Choose when to reconsider the commitment[^intention]. Keep the
latest feasible departure[^intervals] for each more important
errand. Leave sooner if the carrier would lose the evidence
needed to choose that destination. Keep this calculation separate
from the world's [contact checks](recipient-wait.md)[^decision].

# Method

1. While the commitment is pending and open, evaluate only open
   goals of strictly greater priority. Use the person's ordinary
   [agenda](private-agenda.md), including source requirements,
   interpretation and [journey estimates](personal-travel-time.md).
   Discard unsupported or already infeasible responses.
2. With exclusive deadline B and estimated duration D, success
   requires t + D < B. After this checked comparison the last
   start B − 1 − D is safe to compute. At that tick flag the
   goal as urgent with reason `Deadline`.
3. Take the earliest expiry among supporting and competing
   reports used in the response. If it is t + 1 and there is
   still time, evaluate the goal again for t + 1 with knowledge
   fixed at t. Flag `Evidence` only if support for the current
   destination disappears. A remaining report can be sufficient.
4. Among urgent goals choose greatest priority, then earliest
   deadline, then smallest ID. Schedule one further review at
   the earliest future last start or tick before a relevant
   expiry inside the meeting. On actual expiry reassess even
   if departure had been refused.
5. The host also wakes a person on changed information, goal
   opening, journey completion and return of control. Arm the
   first review for the tick after a wait or [offer](standing-offers.md)
   begins. Replace the review on change of phase. Remove it
   when the meeting ends and resume any remaining business.
6. Make decisions before movement and contact. A granted trip
   withdraws the commitment to stay, including when a crossing
   is delayed. Keep the unfulfilled obligation. Record the
   meeting, policy evidence and new response as [supports](scenario-supports.md)
   for the attempt. Only acceptance transfers possession.

# Invariants

* Only the carrier's own goals and information can trigger a
  review decision. The other party's entry and consent are
  unavailable to the calculation.
* Equal priority preserves the meeting. An unsuccessful order
  leaves the usual contact and consent checks intact.
* A player can keep waiting. Releasing control rechecks the
  current evidence. A missed opportunity cannot be backdated.

# Cost

For G pending goals, scan O(G) entries per review and pay for
one ordinary appraisal per eligible goal. Scan the reports in
each successful response. Only imminent expiry can require
a second appraisal. Retain the consulted forecasts and at most
one urgent response. For H protected meetings the host stores
O(H) entries, with O(log(H + 1)) index updates. A first change
after sharing a checkpoint may copy O(H) entries. Standing
offers still incur ordinary contact checks every tick.

# Failure modes

A four-tick route believed to take two defeats this rule. With
deadline 12, leaving at 9 means arrival at 13 and loss of both
errands. Immediate departure at 7 would succeed at 11. A lender
entering on the departure tick is also too late for contact.
This rule does not plan a sequence of future journeys or model
the social cost of leaving. An author may separately specify a
[contingency](personal-contingencies.md) for missing either goal.

# Alternatives

[The comparison](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1007--protect-the-last-chance-for-a-more-important-errand)
sets two targets for accurate estimates. Match the timely priority
arrivals of immediate preemption[^preemption] and retain more
handovers. Compare the chosen tick to exhaustive feasible starts
with identical private information. A planner with access to
future contact or actual delays solves a different problem. The
measurements below compare Osage policies only.

# Oracle

```sh
cargo test --locked -p osage-minds --lib agenda::interruption -- --nocapture
cargo test --locked -p osage-scenario --test rendezvous -- --nocapture
cargo test --locked --release -p osage-scenario --lib authority::rendezvous -- --include-ignored --nocapture --test-threads=1
```

[Workshop tests](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/rendezvous/priority.rs)
use an invented meeting at 5, a report at 7 and a two-tick trip.
Vary entry from 6 to 11, consent from entry to 11 and the second
deadline from 10 to 16. The default waits for contact and allows
ordinary decisions during a standing offer. Immediate departure
uses a supported player order at 7 and releases control at 8.

| Policy over 147 cases | Timely consultation | Return | Both |
|---|---:|---:|---:|
| Default | 112 | 62 | 27 |
| Immediate departure | 147 | 7 | 7 |
| Last supported departure | 147 | 77 | 77 |

In every case the last rule completes the return exactly when
consent precedes the last start found by enumeration. Check a
renewal on either side of the decision, disputed reports, player
control, refusal, both meeting stages and the slow route above.
A delayed crossing ends a meeting on booking. Choosing a goal
at the same desk can preserve contact. Both timeouts allow a
new departure on the next tick.
Remembering a prior queue changes the estimate from two to five
and the decision from 13 to 10. All 19 archive cuts recover the
original run and reject the other memory policy.

[Agenda tests](https://github.com/smichea/osage/blob/main/crates/osage-minds/src/agenda/interruption/tests.rs)
compare 2,160 histories of 19 ticks against ordinary responses
now and one tick later on the same information prefix. The
13,979 scheduled reviews reproduce all 41,040 decisions.

[Population tests](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/rendezvous/tests.rs)
compare the entire state and receipt at each of 129 transitions
for 512 people without learned estimates. A single recipient
gives 495 interruptions and 16 acceptances. With 256 pairs there
are 23 interruptions and 233 acceptances. Both agree with forcing
all remaining carriers to reconsider on every tick. Consent starts
at entry, so these runs measure the period before first contact.

On 21 December 2026 on an Intel Core i5-1335U, Linux, release,
each row gives the ranges from three runs of 21 alternating
samples per method, in ms per 129 transitions. Repeat the
measurement after all workspace builds and tests have finished
to see how much the timing varies under load.

| Population | Every tick median | Scheduled median | Every tick p95 | Scheduled p95 |
|---|---:|---:|---:|---:|
| Shared recipient after tests | 31.63–36.06 | 7.98–9.57 | 33.85–39.64 | 9.08–10.54 |
| Separate pairs after tests | 11.74–14.12 | 4.28–5.27 | 12.15–15.33 | 4.48–6.04 |
| Shared recipient during builds | 26.77–95.61 | 6.53–14.59 | 36.08–180.08 | 10.31–20.38 |
| Separate pairs during builds | 10.20–18.33 | 3.69–7.27 | 10.91–20.73 | 4.01–8.61 |

This includes additional writes to wake the carriers in the
every-tick comparison. It excludes registration at tick zero,
persistent storage, networking and rendering. These controls
measure a scheduling choice. They cannot establish historical
behaviour or interactive frame pacing.

# Reuse

Set `offer.wait_for_recipient.protect_higher_priority` in the
[authoring example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#decide-when-to-stop-waiting).
Keep the flag absent for the default. Another host can call
`Agenda::review_wait` with its own meeting ID from the personal
agenda. Use `WaitReview::next_review` alongside ordinary changes
of information. Record the outcome separately from the reason.

[^intention]: [Schut and Wooldridge on reconsidering intentions](https://cdn.aaai.org/Symposia/Spring/2001/SS-01-03/SS01-03-014.pdf).
[^preemption]: [SimPy resources](https://simpy.readthedocs.io/en/latest/topical_guides/resources.html).
[^intervals]: [OR-Tools time windows](https://developers.google.com/optimization/routing/vrptw).
[^decision]: [D-1007](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1007--protect-the-last-chance-for-a-more-important-errand).
