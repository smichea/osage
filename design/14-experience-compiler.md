<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Creating an experience from a mission, a place and a time

Design proposal, 2026-12-20. Follow the [local authoring guide](15-authoring-prototype.md)
to exercise the six libraries, preview alternative readings and inspect
a branch. The signatures below describe the intended design. The guide
identifies what is implemented today. The local format is experimental.
The [library example](16-experience-library.md) shows how a short recipe
selects reusable, independently versioned products. The
[planning example](16-experience-library.md#start-with-one-question)
covers a structured request, candidate review, differences between
dates and explicit selection. A local [vocabulary guide](16-experience-library.md#find-a-brief-from-a-few-words)
can now recover candidate sources and open a fresh review.
A [date in a question](16-experience-library.md#ask-for-a-date-or-a-range)
can constrain selection by year, month, day or range. Review records
the normalized request separately from the source period. An overlap
alone leaves the requested precision unresolved.
A [named place or episode](16-experience-library.md#ask-about-a-place-or-episode)
can further restrict the same review. All matched phrases must admit
one interpretation consistent with that reading and the requested date.
General natural-language interpretation and
an interactive map editor remain design goals.

For authoritative update order and the three research comparisons,
see [runtime behaviour](13-situated-missions.md).

## The authoring loop

A world author should be able to write “I am a copyist looking for Lully
at Versailles before the evening performance” and mark the desired
period. The editor returns an editable brief and outstanding questions.
It should offer sourced alternatives with consequences, such as selecting
a documented performance if the first arrival is undated. The author
selects a reading, bounds the playable area, chooses whose role to play
and reviews the necessary inventions. The editor then offers three views.

* A dated map and time slider show which paths, rooms and objects change
  when the date changes. Select an object to inspect its sources and gaps.
* A cast view shows each person's situation, commitments and information
  channels. A “what can this person know now?” preview excludes hidden
  facts. Select a belief to follow its origin.
* A mission timeline shows preconditions, deadlines and possible outcomes.
  Select an outcome to inspect its causal chain. Change one event, rerun
  from the earliest affected point and display the first difference.

The author approves a specific revision. Editing an assumption creates
a new revision. Players can later branch from a saved decision without
regenerating identical geometry. A natural-language assistant may suggest
structured edits. It receives no authority to invent sources, install
assets or execute a world action.

## Build graph

```text
Brief + decisions ──→ alternate scene specifications
                              │
Approved source snapshots ──→ assertions + provenance
                              │
                  dated world model ──→ spaces, objects, affordances
                              │                   │
                        cast and roles ←──────────┘
                              │
                 mission graph + validation
                              │
             immutable package + private initial state
                              │
                   region simulation + journal
                              │
                  checkpoints → forks → comparison
```

These are responsibility boundaries. Start with library functions and
local data. No service per box is required. Each build function accepts
immutable inputs and returns a value or a diagnostic with a code, field
path, affected entities, evidence references and available resolutions.
Generated content must be inspectable before publication.

| Module and proposed interface | Product and ownership | Refusal or recovery |
| --- | --- | --- |
| **Brief** · `expand(text, constraints, catalogue) → Candidate[]` | Alternative identities, events, role, time window, scope, objective and questions. Author chooses the candidate. | Never silently merge similar events, people or place names. |
| **Evidence** · `index(approvedRevisions) → AssertionStore` | Typed claims linked to source passages, provenance, dependencies and allowed uses. Importers are replaceable. | Missing rights exclude a resource. Conflicts produce alternatives. Copies of one source do not count as independent witnesses. |
| **World history** · `resolve(candidate, store, choices) → WorldSlice` | Period-appropriate terrain, structures, objects, weather constraints, institutions, language possibilities and unresolved intervals. | Preserve a gap, request an author choice or build separate hypotheses. Never substitute today's world silently. |
| **Spatial construction** · `buildSpace(slice, reach, seed) → Space` | Metric frame, surfaces, navigation, acoustic and sight barriers, affordances, placement anchors and visual detail recipes. | A missing collision surface blocks a required route. An unverified visual decoration can be omitted. |
| **Population** · `cast(slice, space, roleSpecs, seed) → People` | Stable IDs, bodies, skills, language, schedules, relationships, obligations, private initial memories and possible player roles. | Flag impossible presence, impossible travel, unsupported knowledge and duplicate identities. |
| **Mission** · `compileGoals(authorRules, roles, space, events) → Mission` | Typed triggers and predicates over authoritative events, constraints, deadlines, outcome states and permitted interventions. World owns the rules. | Reject unknown references, contradictory mandatory events and missing event producers. Report feasibility separately. |
| **Assembly** · `link(products, versions) → Package + Report` | Validated references, source lock, world module versions, deterministic seeds, private start state, public asset tiers and test fixtures. | Fail on unresolved required assumptions, leaked private data or a missing playable fallback. |
| **Perception and decisions** · `observe(snapshot, actor) → Observation[]`, `decide(privateState, observations, budget) → Proposals` | Per-actor knowledge, deliberation, messages and proposed actions. The region arbitrates conflicts. | A proposal has no effect until accepted. Waiting for an external model cannot stall the region. |
| **History** · `checkpoint(commit) → Snapshot`, `fork(snapshot, intervention) → Branch`, `compare(a, b) → Difference` | Ordered decisions, hidden state, pending external work, outcomes and causal dependencies. | Reject stale or incompatible snapshots. Never reuse a downstream action just because it happened in the original run. |

## Minimum records shared by the modules

```text
Brief         = placeCandidates, calendarWindow, roleOptions, missionIntent,
                evidencePolicy, playableDuration, interventionPolicy
HistoricalTime = originalExpression, calendar, earliest, latest, precision,
                 localTimeBasis, conversionEvidence?
Assertion     = id, subject, property, value, units, supportVolume?,
                validDuring, knownInCatalogueDuring, sources[], status
Choice        = id, alternatives[], selected?, rationale, authorRevision
Anchor        = id, frame, volumeOrSurface, validDuring, affordances[]
PersonSpec    = id, roleIds[], presence, body, capabilities, goals[],
                obligations[], relationships[], initialEvidence[], policyVersion
Observation   = id, recipient, occurredAt, deliveredAt, channel, claim,
                perceivedSource?, parentEventIds[]
Proposal      = id, actor, verb, arguments, earliestTick, expiresAt,
                privateReasons[], dependencies[]
Commit        = sequence, tick, phase, id, causeIds[], outcome, stateDelta
Mission       = roles[], startCondition, objectives[], forbiddenTransitions[],
                timeBounds, outcomeRules[], permittedInterventions[]
Snapshot      = packageRevision, commitSequence, tick, privateWorldState,
                actors, eventQueue, externalRequests, randomStreams
Intervention  = parentRevision, afterCommit, target, operation, value, reason
```

Use half-open intervals for runtime validity and explicitly identify
uncertain boundaries. Keep historical calendar expressions intact.
The [civil interval resolver](../knowledge/algorithms/uncertain-boundaries.md)
accepts dates to year, month or day precision. In a request the
interval spans all included days. At a source boundary one unknown
day falls within those dates. A scenario may explicitly assume
presence or absence over the whole request if at least one valid
interval supports that interpretation. Preserve the bounds, reason
and approval with the reading. A choice constrains the range of
possible days without requiring the author to supply an exact date.

When multiple endpoints describe the same change, declare a
[shared transition](../knowledge/algorithms/shared-changes.md) in
the setting. One common calendar must satisfy the active links,
interval order and all explicit assumptions. Keep the earliest and
latest feasible dates and the implied membership of each affected
claim available for review. The date solver leaves the original
source precision intact.

Convert to UTC only if a conversion has evidential support. A local
sunset or an ancient watch can instead constrain the scenario clock
relative to an author-selected origin. [Relative events](15-authoring-prototype.md#when-a-bell-sets-the-deadline)
now restrict watches, access and deadlines on any supported reading.
The author can select one time and inspect the implications for later
events without refining the historical date. A source entered in 2026 can
describe an older event without becoming information available to
someone at that event. Separate supported facts, inferences, invented
details, unresolved gaps and deliberate changes. Record the assumptions
behind a single selected realization of an interval. The [single-day
clock](15-authoring-prototype.md#when-the-same-hour-occurs-twice) now
implements this choice for a precise Gregorian reading, including
repeated local hours, an optional civil limit per objective and
[hours of passage](15-authoring-prototype.md#when-a-passage-closes-and-reopens)
that can change which starting positions and journeys are feasible.
For a declared transfer, a [moving deck](15-authoring-prototype.md#when-a-deck-comes-within-reach-twice)
can further limit access on each possible vessel trajectory.

## How generation works

**Bound the world from actions.** Begin with required people, meeting
points, possible routes and observation positions. Grow the region by
what can be reached within the mission horizon using the available modes
of travel. Include what can be seen, heard or communicated from outside
it. Model incoming actors and messages at explicit boundaries. A ship
can sight a coastline well before a landing becomes reachable. Include
the visible coastline without constructing every inland house.

**Construct before decorating.** Resolve physical topology and permitted
access first. A world supplies construction rules for the period. Fit
source-backed landmarks, roads, water and barriers. Synthesize missing
detail from declared distributions conditioned on period and place,
with a separate stable seed per feature. Validate slopes, adjacency,
clearance, doors and sight lines. Reuse this physical model for all
clients. Geometry simplification must not remove a door from the
authoritative route or reveal a secret through a missing wall.

**Create lives before the mission starts.** Resolve one supported
[account of each dated person](16-experience-library.md#change-one-persons-knowledge-at-a-date)
against the same history as the site. Keep their starting position,
policy, language and prior information together. Require evidence
for absence. A missing participant can invalidate a mission.
Compile role obligations
into arrival and departure windows, assign locations and run a bounded
prelude to establish who met whom. A [remembered conversation](15-authoring-prototype.md#when-did-the-copyist-learn-the-word)
can use the speaker's vocabulary when speaking and the listener's
vocabulary and trust at receipt. Keep the individual learning dates
and sources with the selected population. A person can also
[learn a place name](15-authoring-prototype.md#learning-a-word-from-two-encounters)
across the opening cut. Reconstruct the views and hearings that
person actually received. A different path can leave a later word
unintelligible or change its interpretation. Record a private reason
for each initial belief. Generate anonymous background people separately from
historically named actors. A named person's motives remain hypotheses.
Simulate attention, credibility, memory and planning according to the
world's policies. A person can [inspect one location](15-authoring-prototype.md#when-the-lookout-chooses-to-look)
or [ask for a second account](15-authoring-prototype.md#asking-for-another-account)
on an unresolved question. An optional waiting policy tests whether
an available errand should still be possible when the answer returns.
A [correction while waiting](15-authoring-prototype.md#when-a-passenger-changes-plans-on-the-quay)
can revise a destination before the first crossing without undoing a
movement. A [commitment to wait for someone](15-authoring-prototype.md#wait-for-a-late-recipient)
can keep a carrier at a meeting place while a second errand becomes
impossible. The carrier can hear other statements during the wait.
An author may let the person [protect a higher priority errand](15-authoring-prototype.md#decide-when-to-stop-waiting)
using just those reports, the person's own deadlines and estimated
journey times. The actual arrival of the other party stays private.
A [contingency](15-authoring-prototype.md#choose-an-errand-after-an-appointment)
can release a different goal if the carrier still holds the object
when the appointment closes. Only a personal outcome can release
the next intention. An author may separately score the mission.
A person can [remember a personal result](15-authoring-prototype.md#report-the-result-of-an-errand)
as a claim. A second person can act on the account only after
acquiring their own evidence. The two roles can therefore have
different explanations for the same change in behaviour.
A speaker can [check an account before passing it on](15-authoring-prototype.md#check-a-report-before-answering).
Hearing a question can give that person a reason to ask someone
else. The speaker counts distinct origins disclosed to them on
the evidence they currently accept. If the answer comes too late,
the listener may have to act without it.
A messenger can [cite a named account](15-authoring-prototype.md#cite-a-source-at-the-time-of-speaking).
The author supplies the expressions and any explicit readings. The actual
choice depends on evidence the messenger holds at dispatch.
The recipient recognises only the name shared with them. A late
correction can affect the next report without changing one in flight.
A speaker can [choose a different report](15-authoring-prototype.md#let-a-witness-choose-another-account)
while retaining their original belief. An autonomous speaker needs
a second, private reason supplied as a hypothesis by the author.
Keep this choice separate from what the listener understands.
A spoken line can be rendered from an intent and known facts.
Dialogue cannot hand an actor information absent from their
allowed view. External decisions need a version, a recorded
answer, a deadline and a deterministic fallback.

**Compile objectives, not a screenplay.** A delivery might require
possession, an authorized handover and acceptance before a cue. Walking
past the recipient is insufficient. Support partial success, refusal,
late delivery, abandonment and open observation without a win condition.
Report a witness plan for a feasible objective, a demonstrated
contradiction, or unknown if search runs out of budget. Never manufacture
a witness by teleporting someone or disclosing the answer.

**Rebuild by dependency.** A corrected coastline invalidates affected
navigation, sight lines, placements and downstream observations. A
corrected translation may invalidate only interpretations and their
consequences. A new jacket texture normally changes presentation only.
If the world uses the jacket as a recognition cue, encode that semantic
attribute separately and invalidate perception when it changes.

## Internal interfaces and runtime ownership

Start with six Rust library boundaries. The table maps the logical
responsibilities above onto code ownership. Clients need only the
viewer-specific projections and presentation inputs.

| Proposed library | Owns | Inputs it must never need |
| --- | --- | --- |
| `osage-scenario` | Typed brief, identity resolution, revisions, choices, build graph, validation and package assembly | A running renderer or a network account |
| `osage-history` | Source adapters, dates, assertions, conflicting evidence and spatial queries | Game objectives or a preferred ending |
| `osage-world-build` | Construction and population passes, reachability, spawn plans and tier-independent physical assets | Future player choices |
| `osage-minds` | Addressed perception, private state, policy adapters, scheduled deliberation and proposed intents | The full journal, hidden world facts or local rendering timing |
| `osage-mission` | Typed event predicates, time and spatial scopes, outcome evaluation and explanations | A particular quest, religion or scoring policy |
| `osage-run` | Instantiation, commit order, clocks, snapshots, forks, replay and comparison | An active device bridge or a live model service for exact replay |

A world implements period-specific constructors, behaviour policies,
sensing rules, arbitration and objective definitions. The host calls
them through versioned interfaces. Keep editor prompts and source
acquisition outside the execution package. Use the existing
[world module interface](../crates/osage-world-module-api/src/lib.rs)
for the first implementation. Start with one region. A multi-region
checkpoint requires a consistent cut across all regions, including
in-flight deliveries. A datagram capture is insufficient.
For a moving individual preserve [personal memory and pending
observations](18-living-history.md#what-an-individual-can-remember)
with the writer. Replay accepted external contributions up to the fork.

### Build and run operations

```text
plan(brief, catalogueRevision)                 → CandidateSet + Questions
resolve(candidate, authorChoices, evidence)    → WorldSlice + Gaps
assemble(slice, spaceRules, castRules, seeds)  → Space + Population
compile(space, population, objectives, hooks)  → Mission + Diagnostics
seal(buildProducts, authorizedInputs)         → PackageId + BuildReport

start(packageId, roleAssignments, profile)    → RunId + PublicView
advance(runId, admittedInputs)                 → CommitRange + ChangesByViewer
inspect(runId, afterCommit, viewer)            → PermittedHistory
fork(runId, afterCommit, intervention)         → RunId | RebuildRequired
compare(parent, branch, criterion)             → FirstDifference + OutcomeEvidence
```

A package contains a public manifest and a private initial snapshot.
The manifest references approved presentation assets and the version
of the interface exposed to players. The snapshot contains private
motives, pending events, choices and random stream positions. A build
report links each selected fact to its source or explicit invention.
Editors may inspect the report under their own permissions. Do not
ship it as part of the player's normal view.

A branch point follows a committed record, including any independently
processed action between two region ticks. A change to a past cause
requires rebuilding from before that cause. A speculative order issued
now can reuse a checkpoint immediately before its issuance. A changed
castle layout that alters yesterday's meeting cannot. Give every
affected operation a reason for invalidation. Retain unaffected source
products and reset any cached perception derived from changed geometry.

## Replaceable generators

A generator declares its input and output types, version, units,
coordinate system, supported periods, external dependencies and failure
codes. The assembler schedules it only after its required products
exist. A generated result is a proposal until validated. The following
ports allow multiple teams to implement different methods independently.

| Port | Contract | Initial implementation | Possible extension |
| --- | --- | --- | --- |
| Source reader | Approved source → located assertions with excerpts or references | Author-entered claims and explicit source links | Archive, map or text extraction with human review |
| Terrain and structures | Dated supports, materials and constraints → spatial objects with semantic IDs | Hand-authored footprints, routes and volumes | Terrain reconstruction and period-specific procedural building grammars |
| Objects and dress | Role, place, period and resources → functional object and appearance candidates | Curated period-tagged assets with declared use | Generative candidates after provenance and compatibility checks |
| Social population | Roles, places and obligations → people, relationships, schedules and initial evidence | Authored named roles plus seeded background roles | Demographic distributions with documented uncertainty |
| Senses | World state and physical channels → observations addressed to one actor | Occlusion, distance, language and delivery delay | Acoustic propagation, attention and witness reliability |
| Deliberation | Private state and observations → commitments, proposals, private explanations | Small rule and plan library | Learned or language-based policy behind the same restricted inputs |
| Narrative expression | Approved communicative intent and known vocabulary → utterance, gesture or silence | Authored phrases and gestures | Period-aware dialogue with verification of entities and claims |
| Evaluation | Ordered accepted events → objective changes and explanations | Typed temporal predicates | World-supplied evaluators under explicit versioning |

Do not couple a character's identity to its mesh or its decision
provider. A character can be controlled by a person, a scripted policy
or a model at different times. Transfer control at a commit boundary.
Preserve private knowledge, obligations, possessions and authorized
observations. Record the change of controller. If an original human
choice is absent on a branch, wait for that player, assign an explicit
substitute or mark the branch incomplete.

### Example of a single generated record chain

The following IDs identify fictional elements of the Versailles probe.
Their purpose is to show exactly which module can change which value.

| Producer | Output | Dependency |
| --- | --- | --- |
| History | `F1` performance evening, `F2` later gallery excluded | Palace sources below |
| Author | `H1` a meeting moved from A to B, `H2` the attendant saw the move | Declared inventions |
| World construction | `S1` accessible path to B, `S2` sight barrier between copyist and B | Selected geometry and access assumptions |
| Population | `P1` attendant believes B, `P2` copyist still believes A | H1, H2 and the prelude |
| Senses | `O1` copyist hears the attendant at second 40 | Accepted speech, channel and delivery |
| Deliberation | `I1` copyist chooses B | O1, trust, time remaining and private goal |
| Run | `C1` handover accepted at second 110 | I1, S1, movement and the recipient's decision |
| Mission | `R1` delivery succeeded | C1 before the cue |

Delaying O1 leaves F1, F2, H1, H2, S1, S2, P1 and P2 intact. Invalidate
I1, C1 and R1. The copyist can now decide that it is too late to try.
Neither the route nor the original acceptance may be forced. By contrast,
removing S2 may change the copyist's initial knowledge and requires
rerunning the prelude. This distinguishes a changed decision from a
changed reconstruction.

## Five authoring tests

The suggested roles and interventions below are fictional. They are
requirements for the generators, not assertions about historical events.

| Author's starting point | What the editor must resolve | One playable intervention and a falsifiable check |
| --- | --- | --- |
| [Magellan approaching Samar](../research/16-place-time.md) | Distinguish sighting land, landing on another island and meeting people. Represent the ship as a moving frame. | A lookout relays a sighting late. An observer below deck cannot act on it before delivery unless another source is present. |
| Lully arriving at Versailles | Distinguish a first visit from an arrival before a documented fête. Resolve the estate as it was then. | A copyist takes an alternative route. No route may cross a room built later. Recompute arrival and handover. |
| [A day with François Villon](../research/17-human-decisions.md) | A plausible day and encounters require invented timings. Preserve the difference between poetic voice and evidence about a person. | A listener attributes a verse differently. An absent person cannot know of the disagreement until a communication reaches them. |
| [Witnessing the crucifixion of Jesus](../research/17-human-decisions.md) | Preserve separate textual traditions, viewpoints, possible distances and disputed chronology. Allow observation without an imposed win condition. | A witness changes position. Test the change in audibility under a stated acoustic assumption. Do not infer a person's private beliefs or a theological verdict. |
| [Alexander and Darius III](../research/18-mission-replay.md) | Ask whether the author means Issus or Gaugamela. Different battlefields, dates and initial states require different base packages. | A rider delivers an order later. Only units with a causal path to the message may respond. A different outcome is a model result. |

### Worked authoring transaction — Versailles

The [Château de Versailles biography](https://www.chateauversailles.fr/decouvrir/histoire/grands-personnages/lully)
describes Lully coming to Paris and entering royal service. It does
not establish his first arrival at Versailles. The
[festival account](https://www.chateauversailles.fr/decouvrir/histoire/grandes-dates/fetes-plaisirs-ile-enchantee)
documents the festivities of 7–13 May 1664 and the second evening's
performance of *La Princesse d’Élide*. The
[Hall of Mirrors](https://www.chateauversailles.fr/decouvrir/domaine/chateau/galerie-glaces)
was built from 1678. Use these as independent tests of the authoring
interface.

1. For “first arrival”, return an unresolved date and request another
   source. Offer “arrival for the second evening” as a different choice.
   Do not pick it automatically. Record Lully's exact movements as
   conjectural, even if the author selects the documented event.
2. With the second choice accepted, scope the estate and paths around
   the performance, anchored to the evening of 8 May 1664. Exclude
   the later gallery. Require explicit assumptions for access, weather,
   staffing and the character's location.
3. Give the fictional copyist one score and knowledge of a meeting
   place. Give an attendant a revised location. The musician is a role
   with a schedule and discretion to accept or refuse a handover.
4. Define success as a committed acceptance by the intended recipient
   before the cue. A message being sent, receipt by an intermediary or
   arrival at an empty meeting point cannot alone satisfy this goal.
5. Freeze just before the attendant speaks. Compare an early message,
   delayed delivery and an ignored message. Verify why the copyist's
   route changed or stayed the same.

For a small executable control, choose **invented** relative times.
The cue is at second 120. An actor already free to depart needs 70 s
after receiving and believing the message to reach the new location
and complete handover, including arbitration. Reception at 40 s gives
acceptance at 110 s. Reception at 50 s gives acceptance exactly at the
cue and fails the strict deadline. If the actor ignores the message,
there is no automatic handover. In all three histories, the revised
location itself and the cue remain unchanged. No historical travel
measurements are implied.

## Delivery sequence and exit criteria

The [prototype review](17-situated-mission-review.md) links the
counterexamples, design choices and regression tests to these criteria.

1. **One vertical slice without art.** Build a package from a synthetic
   two-route map, three people, one disputed fact and one deadline.
   Reject an unapproved invention, an invalid date and an impossible
   mandatory route. Print the provenance of each approved assumption.
2. **Private knowledge and causality.** Distinguish a missed message,
   a disbelieved message and a late message. An actor with identical
   observations, state and random draws must produce identical proposals
   in worlds differing only by a hidden fact.
3. **Interactive replay.** Restore before and after each commit and
   compare ordered outcomes to an uninterrupted run. Fork at the
   message, verify identical prior history and show the first affected
   observation. A real user can replace a role from that point onward.
4. **Transfer.** Exercise all five briefs by changing only data, world
   rules and policy adapters. Reject any implementation that branches
   on a historical person's name inside a shared library. Require a second
   world to consume the same package interfaces before freezing them.
5. **Device tiers.** Compare authoritative events on the same inputs
   with low and high detail clients. Check interaction latency, frame-time
   percentiles and memory independently. The [skin planner](../knowledge/algorithms/skin-draw-palettes.md),
   [visual cadence](../knowledge/algorithms/visual-animation-cadence.md)
   and [texture limits](../knowledge/modules/osage-content.md) are
   potential presentation controls. None can alter mission outcomes.

### What a private decision changes on screen

The [walking comparison](../knowledge/oracles/walking-crowd.md#walking-decisions-20-december-2026)
checks one path through the device-tier criterion above. The
author supplies two routes, their opening times and the account
a guide holds. A private listener chooses using only the statement
received. The [body projection](../knowledge/algorithms/scenario-bodies.md)
uses the accepted route and contemporary drawing. A separate public
replica carries a transform. The renderer never receives the account
or the listener's intended route.

The two versions change a single memory. This isolates a change of
information while the topology, population and deadline stay fixed.
A separate replay check restores the selected reading. Both tests
use simple, explicit policies. The map has independent straight
links without collision resolution. These controls do not establish
historical fidelity, plausible group behaviour or physical device
performance.

The [room control](15-authoring-prototype.md#lead-a-body-through-the-selected-room-opening)
covers a second kind of journey. A selected wall opening can
require a turn even when the graph has one link. The reconstruction
and the linked program retain the same geometry. For an actor
with a [declared size](../knowledge/algorithms/load-clearance.md)
the available width and height influence placement and routing.
The [visual course](../knowledge/algorithms/loaded-doorways.md)
uses that size and can require two turns. The host preserves
the turns across different clocks. The observer still needs an
unobstructed line of sight. A crossing confers no early contact.

A [shared passage](15-authoring-prototype.md#send-two-people-through-one-opening)
also constrains the number of people crossing together. The
setting supplies a resource ID and a limit. The world collects
decisions first, then admits journeys against prior commitments.
A private receipt records why an evaluated route had to wait.
Individual build-time access remains a bound on what is possible.
A test of one actual order sequence is needed to show the delay.

A setting may also [reserve standing places](15-authoring-prototype.md#keep-the-waiting-people-apart).
Once the population is placed, the compiler uses the dated access
graph and declared body sizes to keep the approaches clear. An
alternate order can leave a place empty. The room used to hear
a message or complete a meeting stays the same.

An optional [separation rule](15-authoring-prototype.md#allow-safe-overlaps)
uses those same paths to decide when people can depart. Two
orders can now differ in completion time even on a door with
unlimited capacity. The author sees which earlier booking made
the route unsafe. The competing order stays out of the role view.

A person or a role may also declare a [walking speed](15-authoring-prototype.md#give-a-traveller-a-walking-speed).
The same doorway can then take different times from different
standing places. The compiler reserves the approaches before
checking assignments, independent travel and possible arrivals
at that pace. A slower traveller can need a different starting
place or miss a rendezvous despite hearing the same report.

A [personal estimate](15-authoring-prototype.md#remember-how-long-a-journey-took)
can change after the traveller experiences a delay. Two people
may get back to the same place together, agree on the message
and choose different errands because one waited longer. Their
experience changes only their private decision. The world still
calculates the actual route from the current conditions.

Inspecting several dates requires validating each population's
individual routes. Only a selected program needs the tables of
relative departures for [simultaneous movement](../knowledge/algorithms/traffic-preparation.md).
Two missions can [share this preparation](16-experience-library.md#compare-two-missions-in-the-same-rooms)
when all reserved places and trajectories coincide. The
world still decides whom to admit first in each run.
