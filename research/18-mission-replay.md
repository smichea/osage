<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Missions in space and time, replay and alternative decisions

Study, 2026-12-20. Proposed shared engine contract. The historical examples are design
hypotheses. The station is a fictional numerical control. No historical
world, recording service or protocol extension is assumed to exist.

## What repeats?

A mission defines an opportunity to act in a particular place and time.
A run records what actually happened. A branch gives someone a new
opportunity to act from a verified point in that history. The same
mission can yield different runs and different outcomes.

| Request | Preserve | Recompute | Evidence |
| --- | --- | --- | --- |
| Show what was recorded | Authorized observations, order and timing | Local presentation where needed | Coverage, gaps and timing of recorded observations |
| Reproduce the original simulation | Initial state, execution profile, ordered causes, decisions and outside inputs | Authoritative transitions | Same canonical state and committed outcomes after every step |
| Try a different choice | Verified prefix and explicitly fixed external conditions | Everything downstream of the changed decision | Same prefix, identified intervention, independent continuation |
| Repeat the mission with a new participant | Mission revision and declared initial conditions | Decisions, information delivered and consequences | Outcome under the same world-defined criteria |

A video can document one view. It cannot determine what a different
action would have caused. Equal final scores alone cannot establish
an exact replay. Matching simulation states also cannot establish
what a person saw, heard or understood.

## What the repository already supports

- [Kart ghosts](../worlds/kart/components/ghost/src/lib.rs) store
  starting state and the controls applied within each tick.
  [Their scope](../knowledge/modules/kart-ghost.md) excludes a race
  whose outcome depends on other vehicles and items. This is the
  strongest local baseline for an isolated deterministic participant.
- The [shared regional clock](../knowledge/algorithms/shared-region-tick.md)
  releases logical steps. The [world module API](../crates/osage-world-module-api/src/lib.rs)
  also allows an independent action to commit while simulation waits.
  A tick alone cannot identify a cut between two such decisions.
  The [door journal](../knowledge/algorithms/paris-door-events.md)
  gives a concrete precedent for recording stale requests, accepted
  no-ops, changes and later physical application in order.
- [Resident checkpoints](../knowledge/modules/resident-checkpoints.md)
  restore a group over a bounded interruption. A longer interruption
  can return actors to a timetable. That approximation would invalidate
  exact replay of their intervening interactions.
- [The network protocol](../spec/README.md) serves audience-filtered
  snapshots, reliable changes and replaceable state. A client can miss
  intermediate states. Its replica cannot be used as the server's full
  checkpoint. An action request must never be resubmitted to a live
  service by replay.

## Comparison with published approaches

Reviewed on 2026-12-20. These are design comparisons. No performance
comparison with another implementation was run.

| Reference | Adopt | Remaining requirement in Osage |
| --- | --- | --- |
| [ASAM OpenSCENARIO XML 1.4.0](https://www.asam.net/standards/detail/openscenario-xml/) | Separate participants and synchronized actions from recorded trajectories. | Keep mission predicates and scoring in the world. A scripted trajectory alone cannot express a participant's evolving information. |
| [CARLA synchrony and time step](https://carla.readthedocs.io/en/latest/adv_synchrony_timestep/) | Use a single logical clock authority and explicit fixed simulation increments. Pin substep settings. | Also capture asynchronous authority decisions and causal order across regions. Fixed time alone cannot guarantee numerical identity. |
| [OpenSpiel game histories](https://github.com/google-deepmind/open_spiel/blob/master/docs/concepts.md) | Model decisions and chance outcomes explicitly, including simultaneous actions. Use a history prefix as the point of departure for a new path. | Bind each decision to its role, available observations, spatial scope and applicable deadline. Continuous physical state requires a restorable checkpoint. |

OpenSpiel provides the clearest decision model. The ordered door
journal is the closest local precedent for exact action replay.
Combining them is a proposal to test against missing and reordered
events. No superiority over those systems has been demonstrated.

## Minimum common interface

The following names describe records and operations, not a wire schema.

| Record | Shared engine responsibility | World responsibility |
| --- | --- | --- |
| Mission revision | Immutable identifiers for the world build, content, rules and initial conditions. Resolve the spatial frame and clock. | Author the location, roles, eligibility, goals, failure conditions and scoring. |
| Run | Allocate an isolated run ID. Bind role assignments, simulation profile, random streams, start checkpoint and observation permissions. | Initialize participants and scenario state. Declare outside dependencies and which can be held fixed. |
| Decision opportunity | Carry a stable ID, role, opening and closing cuts, eligible action schema and references to prior observations. | Decide when the opportunity arises and how to interpret actions, simultaneous choices, timeouts and refusals. |
| Checkpoint and journal | Capture a consistent state and ordered records. Restore, verify, branch and report divergence. | Serialize all state that can affect later decisions, including hidden state and pending work. |
| Outcome | Attach the evaluated rule revision and supporting event IDs to a run. | Determine whether the objective was achieved and why. |

**Space.** Use a versioned frame, units, axis conventions, origin and
transform revision. Identify a volume or set of volumes, with explicit
vertical bounds, boundary convention and optional moving anchors.
Resolve the anchor pose at the evaluation tick. A shared horizontal
position on an overpass and on the platform below must not imply the
same occupancy. The mission boundary is a query scope. Keep outside
actors and events that can affect it, or record their complete boundary
inputs. An incomplete dependency set precludes exact reconstruction.

**Time.** Bind the start instant to a logical epoch, a rational step
duration and a half-open interval of ticks. Pin the civil-time mapping
and timetable revision if a world uses them. Rendering cadence and
wall-clock replay speed are independent of this clock. Define boundary
tests at tick start, after movement or at another named phase. Distinguish
when a change is announced, when it takes effect, when the client can
present it and when a decision commits.

**Operations.** Resolve a mission revision, create a run, append an
authoritative commit, record a role-specific observation, checkpoint,
restore through a specified cut, fork with an intervention, and evaluate
the result. Keep these functions behind a world interface first. A local
implementation can exercise the contract before exposing network messages.

**Branch lineage.** Keep the parent run immutable. A child records its
parent, last included commit, verified prefix, intervention, participant
or policy substitutions and assumptions held fixed. Reusing participants'
recorded commands after an intervention is a fixed-script experiment.
It cannot establish how those people would respond to a changed situation.

## Journals and deterministic replay

Use a snapshot plus an append-only sequence of causes and receipts.
For a first implementation, serialize commits in one isolated authority.
A cut identifies the last included commit sequence and phase, including
commits between released ticks. In a distributed implementation, require
a consistent cut across all participating authorities, including messages
in flight. Preserve per-authority ordering, causal predecessors, ownership
transfers and tie-breaking at conflicting writes. A collection of local
snapshots labelled with the same tick is insufficient.

1. Restore the latest complete checkpoint at or before the cut. Include
   component versions, entity allocation, authority epochs, pending inputs,
   timers, solver state, random state and request deduplication history.
   Pin numerical mode, step order, physics version and assets. Reject an
   unsupported profile or an incomplete snapshot.
2. Replay admitted causes in their recorded order. Include input consumption
   and expiry, joins and departures, information releases, external replies,
   rejected actions and accepted no-ops. Keep request, commit and effective
   times distinct. Preserve a simultaneous decision group atomically.
3. Recompute deterministic outcomes and compare them with recorded receipts.
   Inject recorded results only for explicitly external sources. Never
   both inject and recompute the same effect. Block actual purchases,
   messages, device commands and writes to live state.
4. Compare canonical state after each step and independent commit. Specify
   stable object order, numeric representation and fields covered by the
   comparison. Return the first differing authority, cut and component.
   Unknown inputs, missing records and incompatible versions produce an
   incomplete result. A tolerance-based comparison is a separate mode.

For a variation, the [per-role comparison](../knowledge/algorithms/observer-comparison.md)
can also locate the first experienced change for each individual.
In the workshop exercise the answer arrives at 4 in one history and
at 5 in the other. The listener already acts at 4. In a separate
control, receiving an unrecognized form changes the sound heard
without adding any belief. A comparison of outcomes alone misses
both kinds of information.

Record each random stream's algorithm, version, initialization, owner
and checkpoint cursor. Distinguish shared simulation randomness from
purely visual noise. Changing particle density must leave simulation
draws unchanged. For exact replay, verify draw identity, order and value
or replay recorded external chance outcomes. A seed alone cannot expose
an extra draw made by a different code path. For a branch, preserve
independent scheduled draws by stable event identity where the world
declares that coupling. Draw newly caused events from declared branch
streams. Avoid assigning the old run's next random number to an unrelated
new decision. Treat non-reproducible model outputs as external inputs.

Maintain a separate observation journal scoped by role. Link a source
event to transmission, delivery and confirmed presentation if measured.
Record modality, payload revision, expiry, occlusion or interruption where
relevant, and the mapping uncertainty between local and authority clocks.
An absent presentation record is unknown. A display acknowledgement
cannot prove human comprehension. Restrict access to recordings and
branches just as for live observations. If retention or redaction removes
required evidence, narrow the replay claim. Never expose a hidden future
to the new decision maker.

## Alexander and Darius III, two possible starting points

A request for the battle between Alexander the Great and Darius III
leaves the place and date open. Offer two distinct mission roots.
The [Encyclopaedia Iranica chronology](https://www.iranicaonline.org/articles/chronology-of-iranian-history-part-1/)
places Issus in 333 BCE in present-day Turkey and Gaugamela in 331 BCE
east of present-day Mosul. Alexander defeated Darius III in both
encounters. Sharing the protagonists does not make the second encounter
a replay of the first.

| Root | Spatial and temporal anchor | Participant and proposed task |
| --- | --- | --- |
| Issus (Issos) | A reconstruction of the battlefield at Issus, 333 BCE. Start at the scenario's first encounter between the opposing forces. | A fictional witness must report only what is visible from their assigned position before moving to a second viewpoint. Compare the two accounts against the simulated lines of sight. |
| Gaugamela | A versioned terrain hypothesis east of Mosul, 1 October 331 BCE. Begin before a reported request for assistance. | A fictional messenger near Parmenio must decide whether to relay a report immediately or seek confirmation from a witness. |

The [Iranica entry on Gaugamela](https://www.iranicaonline.org/articles/gaugamela/)
identifies uncertainties about the site and about an appeal for aid
attributed to Parmenio. Receipt by Alexander and any response are
unresolved. Store a source reference and an evidence class for each
reconstruction assumption. Preserve uncertainty in the geographic
anchor and use relative event phases where clock readings are unknown.
An invented local mesh origin, travel time or line of sight belongs
to the scenario model. The recorded precision of a simulation tick
cannot improve the historical precision of its sources.

For the messenger case, hold terrain, positions, prior observations,
weather and the assumed issuance of the appeal fixed. Define a branch
cut just before the messenger's choice. In one run the messenger sets
off directly. In the other the messenger first seeks confirmation.
Measure elapsed logical time to contact, whether the recipient can
receive the report before the modeled decision point, and the next
decision available to that recipient. Distinguish an attempted dispatch,
a successful delivery and a resulting action. A delayed or missing
message can change later movement and what a witness sees. Recompute
those dependencies instead of retaining the recorded outcome.

If a human controls Alexander, the branch must wait for that human's
new decision or explicitly switch to a declared policy. Even the
direct route need not lead to a response. An alternative reconstruction
in which no appeal was issued must diverge earlier, before issuance.
A terrain variant may require a new initial checkpoint. Neither change
can isolate the effect of the messenger's choice. Compare variants
within the same reconstruction before comparing sensitivity across
reconstructions. Exactness concerns repeatability of one modeled run.
No branch establishes what happened in antiquity or predicts a unique
alternative history.

## Numerical control for a connection in a station

Use a fictional station with a local metric frame, two distinct boarding
volumes and a concourse above them. Local coordinates are relative to the
station origin. The world supplies the mapping between the train, its
doors and the assigned platform. The mission begins at 08:00:00 UTC on
a fixed scenario day. One second spans 30 ticks. The mission covers
ticks [0, 9000). The world requires an accepted boarding event for the
correct service before the doors close. Entering a volume alone is
insufficient.

| Tick | Event |
| ---: | --- |
| 0 | Traveller arrives with a connection scheduled from platform 2. |
| 3600 | At 08:02:00 the authority changes departure to platform 5 and publishes a notice. |
| 3603 | The client receives the notice. This is evidence of delivery only. |
| 3606 | In this fixture, the display reports presentation of the revised platform. |
| 3630 | At a junction the traveller chooses the ramp to platform 2. |
| 8100 | At 08:04:30 the world closes boarding before processing new boarding attempts. |
| 9000 | At 08:05:00 the service departs. Departure lies outside the scoring interval. |

One control run misses the service. Fork before the junction decision
and choose platform 5. Recompute movement, congestion, queue order and
boarding. If the traveller occupies the last available place, another
traveller's old boarding receipt cannot be carried forward. The fixed
deadline can remain. A conductor who holds a door in response to a
traveller must decide again. To vary notice timing, fork before the
earliest affected delivery or presentation.

## Falsifiable acceptance criteria

These proposed checks exercise the shared engine. No results are claimed.

| Perturbation | Required observation |
| --- | --- |
| Reuse an Issus checkpoint with the Gaugamela mission revision | Reject the root mismatch before advancing. |
| Delay the messenger past the recipient's decision in the Gaugamela model | Exclude the report from that decision. Recompute future observations. No unrecorded human response may be inferred. |
| Restore from the start and from a checkpoint after the platform update | Identical canonical state and receipts at every common cut through 8999. |
| Swap two conflicting commits in one tick, delete a record or change the random cursor | Reject the input or locate the first divergence. Never report exact completion. |
| Supply the same horizontal position above the platform, then attempt boarding at ticks 8099 and 8100 from the valid location | Reject the wrong level. With all other requirements satisfied, accept only 8099. |
| Deliver the notice without presentation, or present it after the choice | Preserve the authority result and mark prior exposure unconfirmed. Exclude the late notice from the decision's available information. |
| Change only local quality and rendering cadence with the same authoritative inputs | Equal simulation states and outcomes. Report presentation timing and input latency separately, including missing observations. |
| Fork at 3630 with the original inputs and randomness, then with a replacement choice | First continuation matches the original. Second preserves the prefix, invalidates dependent receipts and leaves the parent unchanged. |
| Remove an affected human's response with no substitute | Stop at the unresolved decision. No fabricated outcome and no external side effects. |

Measure checkpoint bytes, journal bytes per simulated second, capture
overhead, recovery time and time to the first divergence. Compare against
an input-only run on the same initial conditions. Increase checkpoint
frequency only after measuring the storage and recovery tradeoff.

## One strategy for several plausible worlds

Review on 2026-12-20. The author's choice here is a **set of
independently approved builds** to test. No probability or historical
ranking is assigned to a build. A single role must meet the specified
objectives in every member of this set. A role gets one common menu
at each decision time. Its earlier decisions and the inputs actually
returned to that role are the only grounds for distinguishing worlds.
A build can vary in its geography, in a deadline, in who has heard a
story or in what a statement means.

| Reference | What works | Limit for this experiment |
| --- | --- | --- |
| [Bounded single-build feasibility](../knowledge/algorithms/mission-feasibility.md) | Replays actual simultaneous groups, distinguishes limited coverage from a proof and returns a witness. | One solution per build may depend on knowing a hidden build ID. |
| [AIMA Python, AND/OR graph search](https://github.com/aimacode/aima-python/blob/master/search.py) | Select one action and handle every possible result. | Fully observable results would reveal even a delivery to a different person. |
| [To, Son and Pontelli, contingent planning as AND/OR forward search](https://www.cs.nmsu.edu/~sto/ICAPS11.pdf) | Plan over sets of still possible states, with branches after sensing. Their planner reasons about disjunctive formulas and prunes the search. | Our authority runs arbitrary deterministic code. An equivalent symbolic encoding and their pruning assumptions are unavailable. |
| [OpenSpiel information states](https://github.com/google-deepmind/open_spiel/blob/master/open_spiel/spiel.h) | Separate possible histories by the person's own actions and observations. Preserve earlier distinctions when the current observations coincide. | Defining an admissible observation and a useful decision menu remains the world's responsibility. |

Use exact finite contingent planning as the strongest correctness
baseline. Enumerate small policy tables independently and compare
existence, then replay each returned policy without access to the
world index. A fixed sequence common to all builds is the comparison
when observations are suppressed. Independent witnesses give a more
permissive bound. Measure both false positives from knowing the build
and false negatives from ignoring usable signals. Require zero
mismatches against exact tables, bounded calls to the authority, and
an inconclusive verdict when the budget leaves unresolved choices.
Replaying an actual authority is intended to improve on these two
weaker author checks. No speed advantage over symbolic planners is
assumed.

The decision problem is limited to positive-length prefixes and a
single role with perfect memory of the declared inputs. All builds
start indistinguishable. A menu can require a first waiting action
to obtain a briefing. An action must work in every still possible
build. After each step, partition only within the current history
using the next observation. A branch may stop when every member
has met the goals. A private success in one build never instructs
the role to stop, and an earlier distinction survives a later
identical observation. This makes the test suitable for hidden
outcomes and durable commitments. A fixed sequence can be tested
using a constant observation.

The policy and any reconstruction of other beliefs are private author
products. A policy is conditional on the declared world set. Even a
correct policy may exploit knowledge of the experiment design that
a participant lacks. It establishes neither human performance nor
historical truth.

## How late can a participant learn the answer?

Reviewed on 2026-12-20. Keep input windows, action admission and the
world's event schedule fixed. Delay only the return of complete,
ordered observations to one occupied seat. No rendering, wall clock,
packet loss or automatic inference about a person's reaction time
enters this model.

* [Gymnasium 1.2.3 DelayObservation](https://github.com/Farama-Foundation/Gymnasium/blob/v1.2.3/gymnasium/wrappers/stateful_observation.py)
  keeps a queue of observations. Use that as the independent replay
  baseline. Represent time before the first delivery explicitly since
  a blank briefing is meaningful. Copying a whole pending queue per
  transition is costly when exploring many alternatives.
* [Safety Shielding under Delayed Observation](https://arxiv.org/abs/2307.02164)
  and its [implementation](https://github.com/filipcano/safety-shields-delayed)
  build on controllers for increasing delays. In their setting,
  solving the harder delay requires being able to solve the easier
  one. Their safety game has a different objective and an explicit
  graph. A private Osage authority computes a transition on demand,
  and the question is finite completion before deadlines.
* [Contingent planning](#one-strategy-for-several-plausible-worlds)
  can use the same search if a role receives only the observation
  from d additional steps ago. For a fixed schedule of actions,
  the shorter delay distinguishes at least the same histories.
  A participant with perfect recall can reproduce the observations
  for a longer delay by withholding newer ones. This includes the
  timing of the decision to stop. If all worlds in a finer group
  already satisfy the goal they may also stop early.

For each declared integer delay, a complete search with a queue or
an equivalent history is the reference. For a maximum tolerated
delay the reference tries every delay up to the cap. Test the two
ends and bisect a proven feasible and infeasible pair to reduce
calls. Stop on an unresolved result and retain only supported bounds.
Use one total transition budget. Measure exact agreement on finite
controls, transitions and ceiling probes, including the cost of the
endpoint checks. Binary search can do more work than a short scan
that stops on the first failure. No comparison to an optimized safety
game solver is intended.

The monotonicity argument assumes fixed delay, aligned clocks, retained
observations, no gaps and the same actions at every delay. It would
require another proof for changes to the world, command timing,
attention, memory loss or other participants' behaviour.

## The delay already allowed by a strategy

The first bisection control in D-955 used 3,035 transitions over nine
probes on the two appointments. Trying all 130 delays used 49,461.
Testing upward only until the first failure used **2,726** and is the
stronger baseline on this exercise. Aim to improve on it by examining
a witnessed strategy before selecting the next delay. Keep bisection
for further solutions. Do not infer the maximum for an entire mission
from one strategy.

On 2026-12-20 compare the delayed-observation review above and the
[adjacent common-prefix property of Kasai et al.](https://users.ime.usp.br/~cris/aulas/19_1_6957/KasaiLAAP2001-LCP.pdf).
The latter concerns suffixes in sorted order. Here the order is a
depth-first walk over labelled branches. Observation paths under
each child form a contiguous group. Action sequences can be in any
order. We only need a lower bound on their pairwise common prefix
from agreement with immediate neighbours.

After an observation splits two plays, count the identical subsequent
actions up to the first different action or stop. If both stop at the
same point with identical actions, the pair imposes no bound. Otherwise
this count is the largest extra observation delay preserving both action
histories. Every pair of leaves gives such a constraint. The minimum
over adjacent leaves is enough. Between any two leaves with a common
history, all intervening leaves share that history. Each adjacent pair
must therefore agree in actions through at least that history plus the
proposed delay. Equality then extends to the two endpoints.

At every boundary between consecutive children compare the rightmost
path of the left child and the leftmost path of the right child. Each
edge is visited in at most one walk of each orientation. The first
edge of a rightmost walk is a non-last child, followed only by last
children. A second such walk cannot reach any of those edges from
another start. The symmetric argument covers leftmost walks. The
calculation takes linear work in the policy tree apart from action
equality, without enumerating leaf pairs. Check it against every pair
on finite trees, including early stops, repeated actions, uninformative
differences and arbitrary child order.

## Which parent states must survive a decision?

For an interactive author the cost of a long walk or wait includes the
states held alive by an unfinished search. The following comparison
applies to both the [single authority](../knowledge/algorithms/mission-feasibility.md)
and [observation groups](../knowledge/algorithms/common-strategy.md).

| Baseline | Property to keep | Cost here |
| --- | --- | --- |
| [OpenSpiel child](https://openspiel.readthedocs.io/en/latest/api_reference/state_child.html) and Osage D-901 | Isolate a speculative transition from a parent that might be used again. | One clone per model call and a state at each depth, even during a mandatory wait. Retaining a shared page can require the child to copy it on its next write. |
| [Gecode depth-first search](https://www.gecode.dev/doc/latest/modeling/search-engines/started/) | Use the remaining space for the last alternative, including a single alternative. | Gecode knows the number of choices. Osage allows a lazy menu with an incomplete end marker. |
| [Gecode recomputation](https://www.gecode.dev/doc/latest/modeling/search-engines/recomputation/) | Keep fewer intermediate states by replaying from selected ancestors. | Repeating authority transitions spends the bounded search budget and changes when it runs out. |

Use Gecode's last-alternative rule as the strongest direct baseline.
For a pure indexed menu keep one next entry. A following input requires
a preserved parent. Either end marker permits moving the last parent's
state. An incomplete list can still contain a witness, but cannot prove
absence. A rejected transition can destroy its own state. If there is a
sibling, the sibling has retained its own state. Within an observation
split disjoint groups own their successors regardless of how many
decisions remain. The delayed observation log belongs to each model and
path, independently of this ownership choice.

Compare exact counts with the clone-per-transition baseline for long
mandatory stretches, failures, multiple alternatives and branches that
end in different observations. Verify the same order, witnesses,
negative results and budget behaviour. A single-successor path should
perform zero state clones. This trades an earlier query and a buffered
input at a branch for fewer states. It need not improve a search with
expensive choices or very small states. There is no target to outperform
Gecode's known-arity implementation.

## Reading many inputs from one instant

A single moment of conversation can carry an arbitrary number of
voices. A client adapter that can handle eight observations at a time
needs to resume even in the middle of this instant. Its choice of
page size must never affect what the characters hear.

| Approach | What it bounds | Remaining work |
| --- | --- | --- |
| [Complete intervals in Osage](../knowledge/algorithms/role-perceptions.md) | Ticks read, with a different cursor per assignment | One tick can still allocate a full crowd's messages. Truncating that page loses the remainder. |
| [Kafka consumer settings](https://kafka.apache.org/40/configuration/consumer-configs/) | Records returned by a poll | The consumer can still fetch and cache more records than it returns. |
| [NATS pull consumers](https://docs.nats.io/learn/jetstream/pull-consumers) | The requested batch size and the time spent waiting | These messages already exist as individual records. A sight or a spoken meaning here depends on the viewer and the committed evidence. |

The full authorized projection sliced into batches is the strongest
local oracle. It costs an intermediate vector as large as the burst.
Starting over and discarding the returned prefix on each call can
make the work quadratic. Resume the ordered merge of sounds and
interpretations, then questions and sights, with private offsets into
the immutable receipt. Advance a completed tick only after checking
the last visible item. A reader must learn nothing from a boundary
about extra messages to a different person. Empty or denied inputs
and the internal offsets stay on the server.

Compare complete output, exact page boundaries, retries, replacement
and silent spans. Keep additional storage per response proportional
to the event limit, regardless of the total burst. Compare work with
a full projection and repeated prefix skipping. The limit concerns
records. It alone bounds neither inspected private inputs, bytes on
a future wire, rendering work, wall time nor input latency.

## Browser participation under a long draw, 20 December 2026

[D-962](../design/decisions.md#d-962--keep-browser-participation-independent-of-scene-drawing)
compares a worker receiving every visual snapshot with one receiving
only the latest pending snapshot. Count the outstanding payload bytes
directly. A count of JavaScript buffers omits canvas storage, queued
messages, workers and shared browser processes. For a separate cost
check reuse the [Paris process tree method](../knowledge/techniques/paris-browser-memory.md)
and [Linux rollup accounting](https://docs.kernel.org/filesystems/proc.html).
Its existing code measures each process before aggregating proportional
set size (PSS). The same host, browser and viewport matter more here
than the absolute numbers. Take independent snapshots at 4, 6, 8, 12
and 16 seconds from browser launch and check membership within each
sample. Record the sample maxima separately from queue capacity.
Sampling has a cost and misses brief peaks. A smaller queue alone
cannot establish a reduction in browser memory.
