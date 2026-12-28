---
type: Module
title: osage-scenario
description: Resolve an authored brief and compile one dated mission into a local execution package.
resource: https://github.com/smichea/osage/tree/main/crates/osage-scenario
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, simulation, missions]
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:27:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Give an author a way to ask what a dated world permits, what each role
knows, and which recorded facts support a particular result. The supplied
world adapter is a small example of these shared contracts.

# Concepts

A brief has candidate readings. Only a justified selection with no
outstanding questions can proceed. Evidence supplies world facts.
Each role has its own observations. One world can accept or refuse a
proposed action without changing what the role knew when choosing.

# Architecture

Resolve evidence, assemble the physical graph and cast, check observations
and producers, then compile objectives. The package pins the resulting
data. Each tick admits control changes, delivers reports and
questions, then tests fixed and selected views. After
[personal checks](../algorithms/personal-checks.md), the authority
processes new questions and dispatches messages.
A [player question](../algorithms/player-questions.md) uses
the role's private information at the previous cut and after
new perceptions. It can select a single possible respondent. A
[player statement](../algorithms/player-statements.md) can release
one matching report if the role still believes the chosen claim.
An [alternative report](../algorithms/alternative-reports.md) requires
a separate instruction or a private motive for autonomous speech.
A role under control decides whether to use that opportunity.
An optional [confirmation rule](../algorithms/confirming-a-report.md)
checks current evidence before a report. A person asked for an
answer can use another inquiry to seek corroboration.
A [citation](../algorithms/citing-an-account.md) can name one
account available at dispatch. The listener counts that name
alongside fixed attributions when weighing their own evidence.
Movement decisions
use the resulting private states. A [speaking opportunity](../algorithms/relay-window.md)
can last until a deadline. [Revisions](../algorithms/report-revisions.md)
can follow send time or preserve explicit versions.
After gathering the destinations the reference authority arbitrates
[finite passages](../algorithms/passage-capacity.md) and
[concurrent room crossings](../algorithms/concurrent-crossings.md) by actor ID
and records competing bookings in the author's audit. Its
[calendar](../algorithms/booking-retirement.md) is private to the run.
Movement, offers and acceptances are distinct facts.
Group [simultaneous events](../algorithms/simultaneous-commitments.md)
within each phase. Commit objectives after processing all accepted
events. A carrier may [wait for a late recipient](../algorithms/recipient-wait.md)
at the chosen anchor. [Standing offers](../algorithms/standing-offers.md)
can remain pending across ticks until a recipient accepts.
An optional [priority rule](../algorithms/priority-wait.md) covers
both phases. `Receipt::interruptions` gives the author the reason
for an attempt. Its outcome belongs to the travel record.
[Personal contingencies](../algorithms/personal-contingencies.md)
release goals after a timely completion or an expired obligation.
The author can read `Receipt::resolutions` and `State::goal_outcome`
separately from mission verdicts.
An optional [outcome memory](../algorithms/outcome-memories.md)
adds evidence to that role after resolution. The author sees
`Receipt::feedback`. A message still requires actual contact.
The [actor schedule](../algorithms/scenario-schedule.md) preserves
tick order and shares unaffected resident pages across checkpoints.
The [private archive](../algorithms/scenario-archive.md) binds the
selected source to state and verifies input replay after restart.
Forward-only [decision memory](../algorithms/decision-memory.md)
can discard superseded claims after admission. The journal preserves
access to earlier states. [Role perceptions](../algorithms/role-perceptions.md)
recover short-lived inputs separately from the player's current briefing.
[Bounded batches](../algorithms/perception-batches.md) can resume
partway through the same receipt without splitting an interpretation.
`Receipt::perception_heads` gives [waiting listeners](../algorithms/role-watch.md)
personal prefixes in one pass. Each truncated prefix has its own
continuation before the first omitted input.

# Interfaces

An authorized editor can inspect a [role briefing](../algorithms/role-briefing.md)
with `role_briefing(&run, actor)` for a present actor at the current cut.
The region derives the actor from the player's assignment.

For an exact Gregorian day a reading may bind a [local clock and civil
deadlines](../algorithms/civil-deadlines.md). An optional
[access rule](../algorithms/civil-access.md) can restrict a crossing
before population. A [boarding rule](../algorithms/boarding.md)
additionally checks the gap through the last tick of a transfer. Inspect the effective windows in the review and
the limits in `Program::timeline`.
A reading may also have a [relative event plan](../algorithms/relative-events.md)
with any supported calendar and precision. It restricts existing
windows for access, deliberate searches and deadlines. Inspect
`Program::relative()` for the source and chosen ranges. Use
`relative: None` on Rust `Reading` and `PeriodDecisions` literals
without these constraints.

Use [question cues](../algorithms/question-cues.md) to retrieve candidate
sources. A supported [date expression](../algorithms/question-dates.md)
in the question becomes `Recipe::requested_date`. Optional
[places and episodes](../algorithms/question-subjects.md) become
`Recipe::requested_subjects`. Check both on one reading before
selection. Save the unselected proposal when crossing a process boundary.
Review its claims and alternatives before calling `Library::choose`.
To seed a library with a complete draft, [extract the three editions](../algorithms/draft-extraction.md)
with independent revision keys.
Use [groups on staggered shifts](../algorithms/shifted-cohorts.md) in a
population to instantiate independent actors before placement.
Declare [dated actors](../algorithms/dated-actors.md) in a draft or
population. `Reconstruction::actor_editions` and `Program::actor_editions`
identify the chosen record for each, including an explicit absence.
Only the selected profiles participate in the private simulation.
For a finite set of dates, [generate alternatives](../algorithms/dated-proposals.md)
using `Library::plan`. `Draft::review` and `Library::review` expose
private cast, initial beliefs, mission, scope and
[construction differences](../algorithms/proposal-changes.md) before
selection. `Program::site` and `Program::terrain` give the selected
positions and relief. `Reconstruction::resolved_context` shows the
bound identity, optional [site edition](../algorithms/place-binding.md)
and period separately from author labels. A reading can carry
[explicit presence assumptions](../algorithms/uncertain-boundaries.md)
for ambiguous source dates. The context shows the retained bounds and
the reason for each assumption, including exclusions. The author sees
[linked changes](../algorithms/shared-changes.md), their feasible date
limits and implied states separately. Omission of
a moving group requires [trajectory evidence](../algorithms/dated-motion.md)
and no surviving members. Omission of
a [manual barrier](../algorithms/dated-barriers.md) requires its own
evidence. Use `Program::visibility` and `Program::range`
to propagate point uncertainty. Raw frame centres have no such check.
`diagnose` inspects accepted events through the last sealed tick,
including late commitments that do not witness an objective.

Use `Draft::from_json`, `Draft::resolve_history` and `Draft::preview`
to inspect a reading before the author decides. After selection, use
`link` with a world's own `Producer` signatures to create a `Program`.
Its cursor checks full event signatures before advancing objectives.
The world owns arbitration and validation of its own policies.
Use `Program::traffic` to get an empty calendar when the selected
plan has a capacity limit or requires traveller separation.
Compilation and linking [prepare the pair tables](../algorithms/traffic-preparation.md)
for overlapping journeys before returning. Preview and review
validate each course independently of those tables.
`Reconstruction::passage_reports` lists the capacity groups.
An [experience library](../algorithms/experience-library.md) can
assemble these products by versioned reference. `Program::impact`
shows which assertions and directly dependent inputs need review.
For the supplied adapter, use `compile` and `Package::report`.
A mobile member with goals can use `travel_memory` to
[estimate a journey](../algorithms/personal-travel-time.md).
The author can follow `Cause::TravelEstimate` from the attempted
action to the earlier journeys and inspect `Receipt::forecasts`.
Use an optional `Backstory` instead of initial `memories` to
derive a [private prelude](../algorithms/private-prelude.md).
`Backstory::earlier` and `ActorProfile::earlier` accept complete
[earlier profiles](../algorithms/earlier-speech.md) on that clock.
Inspect `Package::earlier_event` or `Review::earlier` for the private
outcome and the form and reading, when available.
A member's `learning` rules permit
[learning a word across encounters](../algorithms/learned-words.md).
Review earlier updates in `Package::earlier_lessons` and live ones
in `Receipt::lessons`. Only later deliveries can use a new reading.
Neither these records nor their evidence enter the role projection.
`Package::scope` adds roles, objectives and both directed channels
of a conversation to the
[construction needs](../algorithms/mission-scope.md).
`Package::assess` searches a finite `Trial` for a
[replayable witness](../algorithms/mission-feasibility.md).
Test one role across independently compiled packages with
[`strategy::Study`](../algorithms/participant-strategy.md).
Use [`Study::tolerance`](../algorithms/delayed-observations.md) to
bound extra feedback delay in whole simulation steps.
Run the package in [osage-run](osage-run.md). A controller may
[replace an unstarted journey](../algorithms/replace-wait.md).
On new information a world may let a simulated person
[reconsider the destination](../algorithms/reconsider-wait.md).
Use `role_view` and
`heard_by` for authorized role projections. With the optional
meeting policy, the carrier sees the goal, item, recipient and
whether they have made an offer. The authority schedules checks
separately from this view. `sounds_for` includes
audible forms that the role might not understand. The author may `compare`
two histories at the same cut, inspect the [first changed perception](../algorithms/observer-comparison.md)
of each role and `explain` the recorded support of one fact. [Branch continuation](../algorithms/branch-continuation.md)
can revalidate later recorded inputs on request. Only a
trusted host may submit the control and message changes in a frame.

# Invariants

Invalid input cannot consume a queued delivery or replace a controller.
The journal and the diagnostic both expire unsatisfied objectives
after the last eligible tick in each window. Live transmissions require two different people.
A [visual body position](../algorithms/scenario-bodies.md) can lie
between anchors without granting contact. It can only be projected
from a committed state. Door crossings use the
[course from the selected layout](../algorithms/doorway-paths.md).
A declared [size](../algorithms/load-clearance.md) affects placement
and routing. The projected position then follows the
[course for that load](../algorithms/loaded-doorways.md). Where a
layout reserves [standing places](../algorithms/standing-places.md),
`Program::standing` supplies both the endpoints and the courses.
A [walking speed](../algorithms/door-pace.md) on a person or
role also constrains assignments, opening hours and actual travel.
The private door report lists the resulting durations.
Their inventory stays private to the world. The logical location
still determines opportunities to interact.
A [person sighting](../algorithms/named-sight.md) needs actual presence
at a visible anchor. A [deliberate search](../algorithms/deliberate-search.md)
can choose one view per person per tick using only their private
questions. A fixed observation retains its original time.
[Emission checks](../algorithms/emission-windows.md)
constrain producers at linking and when submitting events.
Inactive evidence cannot place an actor. A scheduled speaker
needs a known belief about the topic. A listener receives no upstream
private evidence. A [solicited reply](../algorithms/asking.md)
requires contact for the earlier question and the returning account.
An [optional pause](../algorithms/awaiting-an-answer.md) can defer a
lower-priority choice while the answer is expected. A missed report, an ignored one, an untrusted one
and a superseded one have separate audit results. Free travel has no assigned motive.
A [deliberate commitment](../algorithms/chosen-commitment.md) records
the player's choice and the role's own supporting evidence separately.
An offer alone never transfers an object. Choosing
another build invalidates the run's checkpoints.
The adapter rejects a return offer and acceptance that would produce
identical evidence. Managed rooms can only be directly connected by
their authored doors.

# Knowledge

[Historical evidence](osage-history.md), [physical space](osage-world-build.md),
[private decisions](osage-minds.md), [objectives](osage-mission.md),
[recorded supports](../algorithms/scenario-supports.md),
[spatial evidence](../algorithms/position-audit.md) and
[server control](scenario-host.md) have separate contracts.

# Reuse

Run `cargo test -p osage-scenario` to exercise five sets of authoring
constraints and the independent [boarding authority](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/connection.rs).
The [module design](https://github.com/smichea/osage/blob/main/design/14-experience-compiler.md)
separates the intended authoring workflow from the current prototype.
The local `inspect` example prints a report and a comparison without
starting a client or contacting a service.

# Limits

The author supplies structured data. The adapter has discrete movement,
direct sight, delayed reports, private goals and standing acceptance
rules. It has no free-form language comprehension, human psychological
validation or general terrain reconstruction. Its audit output contains
private state and must stay outside public replication.
