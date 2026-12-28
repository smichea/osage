---
type: Algorithm
title: Personal contingencies
description: Activate a later intention on timely success or expiry of a person's earlier commitment.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/agenda/contingency.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, scheduling, missions, replay]
sources:
  - id: jason
    title: Jason FAQ on plans for handling failure
    resource: https://jason-lang.github.io/doc/faq.html
  - id: trees
    title: py_trees 2.6.0 composites
    resource: https://py-trees.readthedocs.io/en/devel/composites.html
  - id: simpy
    title: SimPy time and scheduling
    resource: https://simpy.readthedocs.io/en/latest/topical_guides/time_and_scheduling.html
  - id: review
    title: Osage D-1008
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1008--let-one-personal-outcome-change-a-later-intention
generated: { by: "OpenAI/Codex", at: "2026-12-21T00:46:31Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A carrier promises to return a manuscript and plans a different errand
if the appointment passes with the copy still in hand. An offer may
never be accepted. A short journey can take longer than expected.
The person should be able to respond to either outcome without knowing
what happened elsewhere in the mission.

# Idea

Attach a continuation to a personal success or failure[^jason].
Keep every effect of actions already taken. A child enters the
ordinary [private agenda](private-agenda.md) only after the parent
resolves. Each goal has one chance to resolve and can activate
several other goals. Store two calendars to avoid consulting every
person's plan on every tick[^review].

# Method

1. Require one local parent and one outcome per conditional goal.
   Check references and policy evidence. Group children by parent
   in stable goal ID order. Start with unconditional goals only.
2. Walk from the roots iteratively. For a parent with earliest
   possible decision E and exclusive deadline B, a success permits
   a child decision from E + 1 and a miss from B. Raise each lower
   bound to the child's own opening. Reject an empty interval or
   any unvisited cycle. The bound assumes no travel or information
   delay and cannot establish feasibility.
3. For each linked goal index the opening, the first later tick at
   which the authored duration no longer fits, and the last eligible
   tick. Check whether the goal is pending before waking its owner.
   Continue to process new evidence, control changes, arrivals and
   [private alarms](priority-wait.md) normally.
4. A supported choice already at the target, actual arrival for
   this commitment or [acceptance](standing-offers.md) can establish
   success. For a return only acceptance counts. Close each still
   pending goal at the end of B − 1 after **all** transfers. The
   resulting miss can occur while travelling. Keep the route and
   learn from the eventual [arrival](personal-travel-time.md).
5. Remove the resolved goal. Insert just the matching children
   that still have a future decision tick. A newly active goal
   whose opening has passed is immediately visible to its own
   [controller](role-briefing.md). It can first execute on the
   following tick. Recheck its evidence and feasibility then.
6. Record the personal result, activated IDs and [causes](scenario-supports.md)
   separately from public events and mission objectives. A successful
   result cites its witness. A missed deadline during a journey
   cites the departure attempt. A later choice cites its predecessor
   and the assertions supporting that condition.

# Invariants

* Only the current person's own elapsed time and actions can resolve
  a goal. A world objective cannot unlock it. A free visit alone,
  temporary refusal or unanswered offer cannot satisfy it.
* A dormant child cannot generate a deadline miss, a travel choice
  or a search. Independent observations remain available as usual.
* Manual control suspends autonomous travel. Time continues to pass.
  A late arrival cannot reverse a missed result.
* Goals with an [outcome memory](outcome-memories.md) also use
  actual deadlines. Other unlinked goals retain ordinary retirement.
  Empty conditions and results are absent from serialized records.

# Cost

For G goals and R conditions the extra ordered indexing work at
assembly is O((G + R) log(G + 1)), plus copying the authored goal
data. Each linked goal contributes at most three calendar entries.
The immutable child lists are shared across checkpoints. A resolution
checks its children, clones the newly enabled goal descriptions and
pays one ordered insertion per child. Private results and release times
take O(G) space. A changed resident page can copy this state. The
reference host scans that member's goals and conditions for provenance
when producing an explanation. The two calendars require ordered tick
lookups and a pending check for each due entry. Scheduling removes
unrelated checks. A synchronized crowd still creates a burst of work.

# Failure modes

A rule can express one condition per child. Combinations of several
independent results, recurring goals and social consequences of a
failure need additional modelling. A late success may leave no tick
for an otherwise valid continuation. The child then stays dormant.
An absence of action establishes only that the deadline passed.
The author cannot infer why a person failed to act from that fact.

# Alternatives

A selector and a sequence can express fallback and continuation
in a behaviour tree[^trees]. Jason can attach recovery to different
kinds of failed plans[^jason]. Here the condition is a single
personal outcome with a strict time limit. Serial event order[^simpy]
could let an expiry beat a valid final acceptance. The reference
authority settles the whole [exchange phase](simultaneous-commitments.md)
before closure. The controls compare Osage implementations only.

# Oracle

```sh
cargo test --locked -p osage-minds --lib agenda::contingency
cargo test --locked -p osage-scenario --test contingencies -- --nocapture
cargo test --locked -p osage-server --lib the_controller_sees_only_the_activated_goal
cargo test --locked --release -p osage-scenario --lib authority::contingency -- --include-ignored --nocapture --test-threads=1
```

[Workshop tests](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/contingencies.rs)
vary six consent ticks, three entry settings and four onward
durations. With the same handover outcome and enough time to
reach either desk, each fixed destination makes 36 correct visits
out of 72 trials. The conditional agenda makes 72. The desired
destination is authored in this invented control. This comparison
tests execution of a contingency and supplies no evidence about
historical preferences.

For consent at 7 and 8 all 34 archive cuts resume to identical
commits. A changed trigger rejects every cut. A traveller arriving
at the exclusive deadline still remembers the five-tick trip on
a later visit. Other controls cover refusal, a search after a local
choice, a change of controller and a forbidden later order in a
fork. When the following errand needs a reader's testimony, only
the successful return prompts a question. Moving a public scoring
deadline changes the mission verdict with identical private choices,
personal results and events. The [server test](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests.rs)
leaves one decision tick for the newly enabled goal at host rates
of 1, 30 and 60 Hz. A different session receives no briefing.

[Population tests](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/contingency/tests.rs)
run 512 people for 128 ticks with staggered and simultaneous starts.
Half arrive on the final eligible tick and half arrive one tick
later. Compare all 1,024 personal outcomes and 1,024 visits in
each run to hand-derived times and destinations. Both calendars
yield the same state and receipt at each tick as rebuilding the
current buckets by scanning 1,536 goal windows on every tick.
The index visits 4,608 entries against 196,608 window checks.
The two methods share the agenda and action resolution code.

On 21 December 2026 on an Intel Core i5-1335U, Linux, release,
one set of 21 alternating samples ran during a workspace build.
Three further sets ran after the build and tests. Ranges give
variation across sets in ms per 128 authority transitions.

| Starts | Scan median | Indexed median | Scan p95 | Indexed p95 |
|---|---:|---:|---:|---:|
| Staggered during build | 10.98 | 9.70 | 14.01 | 13.60 |
| Simultaneous during build | 16.87 | 15.74 | 25.90 | 25.05 |
| Staggered after tests | 5.32–5.74 | 5.17–5.48 | 6.19–7.17 | 5.59–6.01 |
| Simultaneous after tests | 3.17–3.58 | 3.00–3.25 | 3.23–3.90 | 3.07–3.94 |

Medians fell in each pair. With simultaneous starts, the indexed
p95 exceeded the scan in one of the three later sets.

Timings include the scan's temporary buckets and checkpoint isolation.
They exclude initial compilation of calendars, journal persistence,
networking and rendering. The work counts do not measure a speedup
of the same magnitude.

# Reuse

Use `Agenda::with_contingencies` to validate and install the plan.
For standalone goals with recorded outcomes, pass their IDs as
the third argument to `Agenda::with_tracked_goals`.
For `tracks(id)` use `resolve` with the actual tick and
`GoalOutcome::Met` or `GoalOutcome::Missed`. Keep `complete` for
unlinked goals. Save the agenda with the rest of the private state.
See the [authoring example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#choose-an-errand-after-an-appointment)
and the [reference host](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/contingency.rs).

[^jason]: [Jason failure handling](https://jason-lang.github.io/doc/faq.html).
[^trees]: [py_trees composites](https://py-trees.readthedocs.io/en/devel/composites.html).
[^simpy]: [SimPy scheduling](https://simpy.readthedocs.io/en/latest/topical_guides/time_and_scheduling.html).
[^review]: [D-1008](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1008--let-one-personal-outcome-change-a-later-intention).
