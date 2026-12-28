<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Life across regions

26 December 2026. The servers responsible for the cubes occupied by a living
individual maintain its state and history. Each individual has one writer
at a given simulation tick. Other servers can observe it, request an action
and prepare to take responsibility. A viewer may reconstruct as much of the
visible individual as its rendering budget permits.

The [source asset decision](decisions.md#d-1254--keep-the-developmental-program-in-a-versioned-asset)
covers one local oak. The proposed regional contract builds on the Paris trials.

## What survives a change of view

* A separate species asset supplies a versioned developmental program and
  constructs visible parts. Pin its revision, the world rule version and
  their parameters in the execution package. Use reviewed code for simulation.
* The individual has a stable world ID, an initial seed and a founding
  event. The seed varies inherited form. Two individuals can share a seed.
* The history records admitted inputs and their consequences in order.
  Keep damage, environmental changes and interactions here. Preserve the
  inputs needed to explain a change, including any external observations.

In the [oak asset](../assets/procedural/oak/src/oak.rs), `Oak::from_seed`
constructs the trunk. `branch` follows a path of persistent fork slots.
`leaf` resolves a slot on a terminal twig without visiting its siblings.
`visit` can skip a whole subtree. [Lineage](../crates/osage-procedural/src/lineage.rs)
derives a visual seed at each address. Cutting branch `[2]` leaves the
address and inherited form of branch `[3]` intact.

The [development example](../assets/procedural/oak/src/history.rs) identifies
a fruit by its tree, twig path, attachment slot and flowering cycle. One
site can be active at a time. Tree-wide cycle numbers prevent an earlier
picking attempt from taking a later fruit. The [geometry adapter](../assets/procedural/oak/src/lib.rs)
builds version 1 branches and leaves at several resolutions without changing
these addresses. Flowers and fruit have no mesh. Growth increments leave
the dimensions of the wood unchanged.

## Development and replay

The oak's `Life` model contains the seed and program version. The world
supplies changes in strictly increasing order of tick and phase. A flower
can ripen, then fall or be picked once. `State::supports` excludes a cut
axis and all descendants. A cut brings down any attached flower or fruit.

Keep the [historical date and catalogue revision](14-experience-compiler.md#minimum-records-shared-by-the-modules)
separate from elapsed simulation time and an individual's age. The current
[civil clock](../crates/osage-history/src/civil.rs) covers one selected
local day. A world spanning seasons needs an explicit calendar mapping
and a schedule of dated inputs. Drawing a frame advances neither clock.

[`osage-run`](../crates/osage-run/src/lib.rs) commits a transition on an
isolated state. `checkpoint` names a prefix of whole transactions.
`restore` checks the model and prefix and replays inputs against recorded
receipts. `fork` preserves that prefix and admits a different next input
under a new run ID. Recompute the consequences on that timeline. Retain
the original rules for replay and record any migration to revised rules.
The current checkpoints live in memory. The [scenario archive](../crates/osage-scenario/src/archive.rs)
illustrates durable reconstruction for a different model.

| Condition | Authority and presentation |
| --- | --- |
| Dormant oak | `Sleep` pauses growth. `visible_branch` keeps the wood. `visible_leaf` returns no blade until `Wake`. |
| Dead oak | `Die` permanently ends development on this timeline. The standing wood, cuts and earlier receipts remain. |
| Outside a viewer's cache | The viewer can discard every mesh. On return it requests the current public state. |
| Region unloaded | Preserve the last committed state, schedule and intervening journal. Resume before admitting interactions. |
| Writer unreachable | Hold dependent actions at the last verified boundary until responsibility can be established. |

## What an individual can remember

The following is a design for animals and people. The oak has no mind.
Describe inherited capacities in the species program. Give the individual
its own sensory range, learned associations, relationships and commitments
as needed. A neuron count may inform an author. It cannot specify which
behaviours a particular model must reproduce. For example, experiments
with [honeybees](https://pubmed.ncbi.nlm.nih.gov/14662375/) distinguish
forms of learning that a single complexity score would hide.

| Behaviour to reproduce | Private state to test | Observable check |
| --- | --- | --- |
| Return to a feeding site | Cues, location and last successful visit | The same individual revisits the site after leaving its region. |
| Avoid a learned danger | Association between a cue and a consequence, with a retention rule | A witness and a newcomer react differently to the same cue. |
| Recognise a familiar individual | Encounters linked to an identity the observer can distinguish | An ambiguous sighting leaves the identity unresolved. |
| Keep a promise | Interlocutor, understood words, obligation and deadline | The speaker can act on the agreement after an interruption. |

Keep three records distinct. The world admits a branch breaking and knows
who broke it. A deer in cover hears a crack from the east. A human witness
sees the person but later misremembers their coat. Deliver only the cues
available to each observer. Forgetting changes recall while the admitted
event remains in the world journal. A later report can change a belief
without changing the original perception.

[osage-minds](../knowledge/modules/osage-minds.md) already distinguishes
delivered evidence, uncertainty, conflicting reports and proposals. Extend
that boundary with species-specific learning rules. Transfer private
state with the authoritative individual, including pending perceptions,
learned parameters and relevant deadlines. A neighbouring viewer receives
observable behaviour. Reconstructing the visible body from a seed or
snapshot grants no access to the individual's memories.

For face-to-face conversation evaluate models such as the one described
by [Nuance Labs](https://www.nuancelabs.ai/press/nuance-labs-series-a-release)
for speech, gaze, expression and interruption. Use the open-source
[Moshi](https://github.com/kyutai-labs/moshi) two-stream spoken dialogue
framework as an audio baseline. Compare the same exchanges with the
existing scripted policy. Score what each participant actually heard
before comparing facial cues. Neither model is integrated here.
Give a model only the current character's authorised context. It may
propose an utterance, gesture or action. The world checks the proposal,
records the model revision, accepted content, timing and any interruption,
then determines exactly what each listener received. A promise interrupted
before its terms were audible must not become a shared agreement.

Replay the recorded contributions without querying a model. A fork may
request new contributions after divergence. Test a model change and a
region transfer mid-conversation against a continuous run. Compare
delivered words, recall, actions and deadlines. A slower client may use
coarser facial animation while preserving meaningful gestures, audible
words and their timing. Measure response latency, missed cues, frame
pacing and private bytes per individual separately.

### A local check with three observers

On 26 December 2026 a small in-memory check used the history-only oak,
`osage-run` and the existing direct policy in `osage-minds`. A script
supplied the following deliveries. It did not infer sight or hearing.
The times and retention intervals are arbitrary test values.

| Tick | Input | Result checked |
| --- | --- | --- |
| 800 | Cut subtree `[2]` of oak 1253. Give the deer a sound direction with exclusive expiry 803. Give the witness a sighting of person 42. | The deer proposes a response to the east, with no identity. Delivery of the sighting to the deer and of the sound to a newcomer both fail the recipient check. |
| 801 | Deliver nothing. Save the witness's private state. | The deer's proposal now cites memory. The newcomer makes no proposal. |
| 802 | A second trusted source tells the witness it was person 43. | The witness reports conflict and the direct policy makes no proposal. Omitting that delivery leaves 42. Replaying it on the saved state yields an equal mind. |
| 803 | Query the deer and replay the oak journal from its initial checkpoint. | The direction has expired and the deer makes no proposal. Subtree `[2]` remains absent. |

This tests addressed delivery, expiry of support and independent replay.
The cut input carries a path. Attribution to a person is supplied by the
scenario. The local oak journal alone cannot establish that attribution.
The check uses no model service, region transfer or animal learning.

## Where a change is decided

The existing [cube grid](../crates/osage-cubes/src/lib.rs) uses fixed
coordinates at 81, 27, 9 and 3 metres. Its `Region` describes a spatial
box. The [world interface](../crates/osage-world-module-api/src/lib.rs)
also supports interest cells for replication. Neither selects a writer.
Add a versioned directory from a fixed ownership grid to logical regions
and from regions to their serving processes. A process may host many regions.

Use the root as a tree's anchor and a stable body origin for an animal.
The owner's journal covers the whole organism. Neighbours intersecting
its canopy, body or reach hold read-only copies. Route an action through
the [session gateway](../crates/osage-region-link/src/lib.rs) to the current
owner. Resolve a cross-border contact once against samples of the same
tick. Assign one solver to the interacting group. If an organ separates
and becomes an independent object, reserve its world ID and link its
origin to the parent's detachment event. Retrying must return the same ID.

## Two servers on 15 September 2041

In this fictional example A owns an oak rooted in its cube. A ripe acorn
hangs over B. Server B owns a deer approaching the boundary. Both see the
same tree. The proposed world records refusals separately from oak inputs.

| Tick | Proposed record |
| --- | --- |
| 800 | B prepares a transfer of the deer to A. Its snapshot includes identity, program, private state, motion, pending inputs and journal position. |
| 801 | B completes its last tick. A confirms the final changes. The coordinator durably assigns the deer to A from tick 802, advancing its ownership epoch. |
| 802 | A advances the deer. B forwards a request to pick the acorn. The world orders a competing fall first. A records the fall once and refuses the pick. |
| 803 | B retries with the same request ID after losing the reply. A returns the recorded outcome. The oak's owner and the deer's ID remain unchanged. |

## Transfer, recovery and retention

[Q16](07-city-scale-quality.md#q16--two-regions-with-a-single-writer-per-object)
defines the verified handoff boundary. The [walker pilot](../worlds/paris/world/src/handoff/mod.rs)
checks both regions' completed ticks and the destination's acknowledgement.
The [shared door](../worlds/paris/world/src/door/authority.rs) distinguishes
ownership epoch from content revision. A stale writer cannot commit.
On restart read the last durable owner and journal position. Before commit
the source retains responsibility. After commit the destination holds it.
Local takeover requires proof of lease loss under lock. A silent process
can still hold its lease. This pilot assumes trusted shared storage and
does not establish recovery across a network partition.

[Q20](07-city-scale-quality.md#q20--stream-and-persist-the-whole-of-paris)
proposes cold regions with snapshots and a tick-indexed journal. Extend
the [resident schedule](../knowledge/modules/paris-residents.md) with
recorded interactions. Commit publication work with the change and deduplicate
delivery. The [door log](../worlds/paris/world/src/door/shared_events.rs)
limits replay to 64 decisions. Preserve older segments separately for
lifetime queries and forks. Test crashes on both sides of the transfer,
duplicate requests and a cold restart against a single-region run.

## Observations and possible histories

The [observation reader](../crates/osage-procedural/web/observation.mjs)
centres each silhouette independently, losing absolute scale. The [ranker](../crates/osage-procedural/web/inverse.mjs)
scores a finite catalogue by intersection over union on known pixels. Fit
the shared program across specimens before fitting the individual. A missing
branch can fit several dates of injury. Keep tied explanations, views,
versions and assumptions in the authoring record. Test a held-out view
when available. A photograph alone never commits an event to a life.
