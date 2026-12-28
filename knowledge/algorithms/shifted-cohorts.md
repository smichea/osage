---
type: Algorithm
title: Generating people on staggered shifts
description: Expand one supported post into distinct people with separate schedules, goals and knowledge.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/library/cohorts.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, population, scheduling]
sources:
  - id: mesa
    title: Mesa agent creation
    resource: https://mesa.readthedocs.io/stable/apis/agent.html
  - id: ps
    title: PopulationSim application configuration
    resource: https://activitysim.github.io/populationsim/application_configuration.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T03:41:51Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A roster can include several people with the same job. Repeating
their full policy for every post obscures useful differences. Copying
one person's knowledge or assets creates unearned testimony or goods.

# Idea

Describe the common role once, including support for the size and
schedule of the group. Construct ordinary individual inputs before
[reserving positions](cast-placement.md).

# Method

Sort groups by their first actor ID. Check both ends of each ID range,
the shift of the last member, the number of unreserved authored slots
and the personal windows. Reject overlap with named people, roles and
policies. Reserve [dated actor IDs](dated-actors.md) even when their
selected record specifies an absence. For member i, add i to the
first ID and i times the stagger
to entry, departure and each personal goal window. Relabel any
self-reference in the trust list. Retain the other speakers, passes,
priorities, allowed targets and evidence. Attach the group's support
to each role and policy.

For each [outcome memory](outcome-memories.md), reserve the
inclusive block from its authored observation ID to that ID
plus count minus one. Check the last addition before expanding.
Sort the blocks and reject neighbours that share an ID. For
member i add i to the base observation ID. Keep the goal ID
local and the authored meanings unchanged. The linker checks
for conflicts with all other sources of evidence. A person
receives an observation only when their own commitment resolves.

The profile can share a minimum number of [stated origins](stated-origins.md)
for a goal. Index optional disclosures by absolute actor ID. Move each
list once to the generated member. An omitted listener receives an
empty list. Mission linking then checks each observation against its
actual recipient, including earlier encounters. Only active reports
admitted to that person's memory can count toward the minimum.

# Invariants

* Actors have independent minds, clocks of attendance and control.
* A count never supplies a memory, object, attribution or offer.
* Named obligations and signal recipients retain their original IDs.
* Two listeners may use the same local origin label for different reports.
* The same groups in a different order expand identically.

# Cost

Sorting G groups and checking overlap against R existing IDs costs
O(G log G + (G + R) log(R + 1)) comparisons. Expansion copies one
profile per post and sorts its evidence. For P posts, D disclosure lists
and A attributed observations, ordered validation and attachment add
O((P + D) log(D + 2) + A log(A + 2)) time and O(D + A) temporary space.
With M memory rules across profiles the additional range checks
cost O(M log(M + 1)) time and O(M) temporary space. Each member
needs one addition per copied rule. Placement and evaluating
the distinct agents are further costs. No group interpreter runs
during a tick.

# Failure modes

One count is a claim requiring support. A free position on paper may
be unsuitable on the selected date. An author must declare named
observers, their vocabulary, messages, memories and possessions
separately. Changing a shift does not move scheduled messages with it.
Reject repeated listeners, listeners outside the group and repeated
observation IDs. A report addressed to a different role fails linking.
An unreachable minimum remains a valid choice for a role intended to
wait. Seeing a message without its origin can establish a belief while
leaving the goal blocked.

# Alternatives

Mesa can instantiate agents with common and individual parameters.[^mesa]
PopulationSim fits population data to control totals.[^ps]
These examples have no such historical controls. The authored count
and explicit list of roles remain inspectable.

# Oracle

`cargo test -p osage-scenario --test cohorts -- --nocapture` compares
three shifts with a hand-written cast. All 24 ticks and the final
state agree. Missing one report changes objective 6 alone. A later
worker learns nothing. With a one-origin requirement, compare two
listeners who believe the same destination. Only the listener told an
origin should depart. Miss that report and require neither departure.
Compare all receipts to the explicit cast and check that omission
preserves the old serialized shape. Check order, capacity, overflow, conflicting
IDs and 512 different positions. In that last test compact JSON of
the population is 712 bytes against 173,184 expanded, excluding
positions in the setting, the mission and the input to the planner.
See [placement measurements](cast-placement.md) for preparation cost.

[Three shifts](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/cohorts/outcomes.rs)
with a memory each originally failed on the second repeated ID.
Under [D-1012](https://github.com/smichea/osage/blob/main/design/decisions.md#d-1012--allocate-a-separate-result-observation-for-each-shift)
the approved package, both 24-tick histories and final states
match independent declarations. Losing one report changes
observation 102 from arrival at tick 7 to expiry at 14.
Observations 101 and 103 remain unchanged.
Adding one result mapping to the 512-person case uses 831
bytes of population JSON against 234,112 after expansion.
All 512 observation IDs are distinct through the maximum u64.
The oracle also checks adjacent, overlapping and overflowing
ranges, group order and conflicts with a scheduled message.

# Reuse

Add `Cohort` entries to a versioned `Population` in the
[experience library](experience-library.md). For example, the following
field on a cohort attributes observation 3 only to actor 41.

```json
{"disclosures":[{"actor":41,"attributions":[{"observation":3,"stated_origin":8}]}]}
```

Keep the common member's attribution list empty. Use a separate profile
or a named person where obligations differ. See the [example](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/data/shifts.json).

[^mesa]: Mesa Agent.create_agents.
[^ps]: PopulationSim configuration, seed data and controls.
