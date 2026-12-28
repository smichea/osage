<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Human decisions under incomplete information

Research proposal, 2026-12-20. No runtime, benchmark or human study is claimed.

**What a source records, what a witness could perceive and what a person
believed are three distinct questions.** The engine should be able to
explain a simulated action from what reached the person, what they
retained, what they wanted and what others did. Replaying a decision
should allow a controlled change to one of those causes.

The unit of simulation is an individual acting under constraints. The model
does not estimate the intelligence, intentions or trustworthiness of a real
player. A human participant retains control of their actions. Worlds choose
which simulated people use these mechanisms and supply their vocabulary,
goals, norms, available actions and consequences.

## Engine boundary today

- [World module API](../crates/osage-world-module-api/src/lib.rs) supplies
  `Tick`, stable replicated identities and the receive, world and replicate
  phases of `RegionSet`. A world can schedule perception and resolution in
  the middle phase. Spatial replication limits what a session receives.
  It cannot establish that an individual saw, understood or recalled a fact.
- [Shared region ticks](../crates/osage-server/src/shared_tick.rs) provide a
  coordination point. Use a logical tick for causal ordering. Never read a
  system clock to decide whether someone noticed a sign.
- [osage-agent](../crates/osage-agent/src/lib.rs) represents a delegated
  participant with session authority. Keep those permissions and approval
  gates intact. An internally simulated person has no such session. A
  proposed choice should pass through the world's action validation without
  fabricating an `IntentReceived` from a user.
- [osage-humans](../crates/osage-humans/src/lib.rs) animates bodies,
  including clip transitions and foot placement. The [pedestrian
  controller](../worlds/paris/world/src/passers.rs) illustrates local
  motion and waiting. A controller can report a failed approach without
  knowing why the person wants to get there. Keep private decisions and
  their memories independent of skinning, display visibility and frame rate.

## Approaches worth comparing

Sources reviewed 2026-12-20. The comparisons below are design hypotheses.

| Approach | What to retain | Where it needs additional work |
| --- | --- | --- |
| [Jason BDI](https://jason-lang.github.io/jason/tutorials/hello-bdi/readme.html) and [Jason 3.3.0 messages](https://jason-lang.github.io/api/jason/stdlib/send.html) | Explicit beliefs, goals, plans, intentions and attributed reports. Use this as the principal inspectable baseline. | Plan authors must specify revision, conflicts, interruption and work limits. Knowing who spoke does not establish accuracy. |
| [Kaelbling, Littman and Cassandra, 1998](https://people.csail.mit.edu/lpk/papers/aij98-pomdp.pdf) | A partially observable decision process can value looking for more information. Use an exact finite-horizon solution for a tiny two-platform control with known probabilities. | A joint distribution over a crowd, timetables, preferences and other people's beliefs grows rapidly. Do not equate heuristic scores with calibrated probabilities. |
| [Soar episodic memory](https://soar.eecs.umich.edu/tutorials/soar_tutorial/08/) and [reinforcement learning](https://soar.eecs.umich.edu/soar_manual/05_ReinforcementLearning/) | Separate recall of episodes from updates to action preferences. Require identifiable feedback before learning. | Unbounded retrieval and repeated credit for a persistent reward would bias cost or choice. |
| [OpenSpiel trajectories](https://openspiel.readthedocs.io/en/latest/concepts.html) | Separate observations, chance outcomes and actions for reproducible comparisons. | Osage also needs concurrent decisions, movement delays, regional ownership and delayed messages. |
| [Park et al., 2023](https://arxiv.org/abs/2304.03442) | Compare memory retrieval, reflection and social planning against a richer generative model in offline studies. | A plausible explanation generated after the fact cannot certify causality. Live inference adds latency, model drift and privacy exposure. |

Start with a bounded, event-driven BDI model. Compare it to the same plans
run every tick with identical evidence and random draws. Use an omniscient
shortest-route controller only as an upper bound on task completion. Its
knowledge would invalidate a test of ignorance.

## Minimal shared contract

These are proposed records internal to the engine. No wire schema change
is required for a first experiment.

| Record | Minimum information |
| --- | --- |
| Observation | Stable event ID, recipient, local claim or observed outcome, occurrence and delivery ticks, validity interval if disclosed, channel, immediate source, known provenance, revision if visible, and observation quality |
| Private state | Actor ID, schema version, last processed tick, deduplication state, remembered evidence, current beliefs, goals, commitments, relationships, learned parameters, pending work and next wake tick |
| Decision input | Current tick, private state, ordered newly delivered observations, allowed actions known to the actor, pinned policy version, work allowance and named chance outcomes |
| Decision output | Updated private state, proposed actions or messages with stable IDs, dependencies on evidence, cancellation or reconsideration conditions, next wake tick and private reason codes |
| Resolution | Proposal ID, accepted, rejected or still pending, commit tick and the subset of the outcome perceptible to the actor |

At each tick freeze the authoritative snapshot. Derive observations using
world-supplied sensing rules such as audibility, language, sight lines,
attention and movement. Model a missed announcement as absence of evidence.
Keep undisclosed facts, global revision counters and hidden provenance out
of decision inputs. Even the list of available actions must avoid revealing
a hidden departure. For instance, allow an attempt to board a train whose
presence has yet to be verified.

Deliver due observations in a canonical order by delivery tick and stable
event ID. Apply all evidence for the tick before selecting an action.
Evaluate each person against the same snapshot. Resolve proposals together
under world rules for simultaneous claims, capacity and conflicts. Move
bodies through the existing controllers. Deliver resulting feedback and
messages no earlier than the next tick. Separate dispatch, arrival,
comprehension and acknowledgement. Sending a warning cannot immediately
change the recipient's belief or prove they heard it.

### What changes inside one person

1. **Beliefs and ignorance.** Keep candidate values with evidence IDs and
   distinguish unknown, explicitly negated, supported and disputed claims.
   Expiry removes current support. A dated memory may survive for recall.
   Prefer higher revisions only within a comparable identified source and
   subject. A stale report delivered late cannot roll back a newer one.
   When provenance is visible, count repeated retellings of one observation
   once. Preserve ambiguity when origins are unknown.
2. **Memory.** Keep working facts separate from a bounded history of
   episodes and slower learned summaries. Pin evidence for active
   commitments within a declared limit. Evict expired unpinned entries
   first, then the least recently used with stable ID as tie-breaker.
   If a required fact is forgotten, return to uncertainty. An actor cannot
   query the replay archive to recover a missing memory.
3. **Intentions.** Evaluate feasible plans from known facts, deadlines,
   preferences and estimated effort. Commit until completion, contradictory
   evidence, a failed step, a deadline or a higher-priority interruption.
   Give information-seeking an explicit time cost. A changed destination
   can invalidate a route while preserving the goal of catching the train.
4. **Relations and communication.** Maintain directional, topic-specific
   expectations and explicit commitments. Trust in another traveller's
   directions need not imply willingness to wait for them. Distinguish
   asking, reporting, requesting help and promising. Record who made a
   promise and what would discharge it. Let the world define obligations.
5. **Learning.** Begin with bounded integer success and failure counts for
   a chosen action in a context or a source on a topic. Update once per
   distinct, independently observed resolution. For a test policy, rank
   sources by the smoothed fraction (successes + 1)/(trials + 2), comparing
   integer cross-products. Cap trials and define rescaling and rounding
   in the policy version. A failed transfer alone cannot disprove the
   platform report. A locked gate may instead explain the failure.

The [two-guide control](../design/15-authoring-prototype.md#two-guides-and-one-traveller)
tests this narrow learning rule. It uses the direct outcomes in the
[Beta Reputation System](https://sites.cc.gatech.edu/fac/Charles.Isbell/classes/reading/papers/josang/JI2002-Bled.pdf).
[TRAVOS](https://kclpure.kcl.ac.uk/portal/en/publications/travos-trust-and-reputation-in-the-context-of-inaccurate-informat/)
also deals with inaccurate opinions about others. The control accepts
no opinions about reliability. It compares a listener's earlier
interpretation with a later sighting and retains up to 255 results
per goal and informant. The [oracle](../knowledge/algorithms/personal-checks.md)
checks decisions, private evidence and replay. It leaves the predictive
quality of this policy on real human behaviour open.

The [passenger control](../design/15-authoring-prototype.md#when-a-passenger-changes-plans-on-the-quay)
tests when new evidence may change an intention. Its baseline queues
the report until arrival. A second policy permits a revised target on
the same question strictly before departure. The [oracle](../knowledge/algorithms/reconsider-wait.md)
compares both policies across message delays, a disagreement,
discarded reports and loss of player control. Physical permission is
checked after the choice. This example tests a declared decision rule.
It supplies no behavioural data on a population.

The [lookout control](../design/15-authoring-prototype.md#when-the-lookout-chooses-to-look)
compares seeking one missing answer at a time with the explicit
Look operation in [pomdp_py](https://h2r.github.io/pomdp-py/html/examples.mos.html).
The world supplies candidate views and time limits. The person
checks their own need for information before sampling a view. For
two stationary alternatives, exhaustive finite-horizon planning
ties the cyclic policy under a uniform prior. When the second is
three times as likely, expected attempts are 1.25 for an informed
planner and 1.75 for this policy. The [comparison](../knowledge/algorithms/deliberate-search.md)
uses artificial priors. There is no calibration data for a historical
observer.

## Replay, variants and computational cost

A checkpoint needs the world state, ownership epoch, private records,
in-flight messages and proposals, scheduled expiries, continuation cursors
and policy, sensor and content versions. Record external inputs and
adjudications. Address stochastic choices by scenario seed, stable actor,
event, purpose and draw ordinal. Use fixed-width integer scores, specified
overflow handling and stable tie-breaks. A worker's iteration order must
never select a different draw. Transfer ownership of queues and duplicate
suppression with the actor before allowing the new region to act.

For exact replay compare canonical private and public state at every tick.
An external model's accepted output, delivery tick or timeout must be
recorded. Reuse it only for identical input and version. For a variant,
fork before the changed event, retain the unaffected history, then
recompute dependent observations, decisions and resolutions. Label newly
sampled external outputs and never inject future decisions from the old
branch. Keep private traces access-controlled and separate from public
replication. Use synthetic records for the first study.

| Workload | Scheduling discipline | Consistency requirement |
| --- | --- | --- |
| Ordinary shared play | Wake on relevant delivery, expiry, action completion, interruption or planned deadline. Index dependencies. | Exact comparison against the full-tick baseline for policies whose scores change only at declared wake events. Include time-based threshold crossings. |
| Dense crowds | Bound candidates, evidence retrieval and plan expansions per decision. Save cursors in stable order. Interrupt stale work on new evidence. | Work grants are part of the authority's versioned rules. Never allocate by wall-clock race. If an allowance changes choices, record a distinct simulation variant. |
| Modest client | Lower local pose and rendering costs. Consume the same public motion, speech events and results. | Preserve controls, authoritative decisions, collision timing and deadlines. A low visual rate cannot suppress a sensor event. |
| Offline analysis | Run wider searches or alternate learning rules from a checkpoint. | Compare outcomes and costs with matched inputs. Keep each variant's state and learned parameters isolated. |

An actor that depends on gradual distance changes needs a crossing trigger or
a periodic check. Without evidence that wake conditions are exhaustive,
keep the full-tick baseline. Report queue depth, missed deadlines, p95 and
p99 decision cost, maximum tick cost and bytes per actor including inboxes.
Measure input latency and frame pacing separately on target devices.

## Historical studies

Keep two separate records. The research record identifies a source,
passage, date or date range, type of evidence and competing interpretations.
The simulated person's record contains only what that person could acquire
within the selected scenario. A later text is evidence for an authoring
decision. Its mere existence cannot supply an earlier character with
knowledge. Mark each scenario element as attested in a named source,
inferred under stated assumptions, or invented. Unspecified details may
remain unknown. Do not assign numerical probabilities to traditions
without defensible evidence.

### A day with François Villon

The [Bibliothèque nationale de France authority record](https://catalogue.bnf.fr/ark%3A/12148/cb119284140.public)
identifies Guillaume de Villon as the poet's guardian and records the
poet's disappearance from Paris in January 1463. The date of death is
uncertain. The [text of Le Testament, edited by Louis Thuasne and hosted
by Augsburg University of Applied Sciences](https://www.tha.de/homes/harsch/gallica/Chronologie/15siecle/Villon/vil_test.html)
is dated approximately 1461. Its opening gives the poetic speaker's
account of hardship. A literary first person does not establish a
transcript of Villon's thoughts or an itinerary for any particular day.

Consider a hypothetical day in Paris around the period of the poem. The
following encounters, times, copy and choices are invented research
conditions. The visitor spends the day with a simulated Villon. Test
whether a separate fictional listener can distinguish a remembered verse,
an attribution and confirmation from another person.

| Moment | What enters the model | What must remain uncertain |
| --- | --- | --- |
| Morning | The listener hears a fragment read aloud without an author's name. Store the words actually heard and the reader's identity. | Authorship, the missing lines and the identity of the speaker within the poem. |
| Midday | A companion attributes the fragment to Villon. The listener had promised to return a borrowed copy before evening. | A trusted companion can motivate a question without settling attribution. The historical guardian relationship supplies no automatic trust score. |
| Afternoon | The visitor offers the listener a chance to ask the simulated poet. One branch includes a reply, another an interruption before any reply. | Record a hypothetical reply as testimony in that branch only. Silence is neither consent nor denial. |
| Evening | The listener chooses whether to seek a second copy, return the borrowed one or pass on a qualified report. | Neither the choice nor the reply is a claim about a historical event. Later biographical knowledge remains unavailable. |

Give the listener an explicit policy of seeking independent evidence while
time permits and returning the copy by the agreed deadline. A retelling
from the same reader must not count twice. In a fork where the afternoon
question goes unanswered and time runs out, the return commitment must
survive and the attribution must remain unconfirmed. Moving the visitor
out of earshot changes the visitor's memory without changing what the
listener heard. These checks test information flow and continuity of
commitments. They cannot reconstruct Villon's consciousness.

The [workshop control](../design/15-authoring-prototype.md#asking-for-another-account)
now tests a request to a second reader. Like an asynchronous
[Jason question](https://jason-lang.github.io/api/jason/stdlib/send.html),
the request leaves other intentions available. The [oracle](../knowledge/algorithms/asking.md)
separates the time needed to ask, the time the speaker learns a
possible answer and the time of its return. A later account can
change what the listener knows after starting a different errand.

The [evening exercise](../design/15-authoring-prototype.md#check-a-report-before-answering)
moves the decision to the person asked. An accepted attribution
can remain private while the reader checks whether two accounts
name different origins. Compare that rule with waiting a fixed
time. In [128 matched cases](../knowledge/algorithms/confirming-a-report.md)
the fixed wait allowed 120 premature reports. Checking current
support prevented all 120. Ten answers met the requirement in
time to speak, seven in time for the listener's trip. This tests
a policy for deciding when to speak. A named origin can be wrong,
and the exercise leaves the wording of a qualified answer open.

The [citation control](../design/15-authoring-prototype.md#cite-a-source-at-the-time-of-speaking)
separates the origin stated by a messenger from the messenger's
identity. A report can arrive just as the messenger learns about
another source. Binding its citation to the messenger's knowledge
at arrival would allow the later evidence to affect earlier words.
In [192 matched histories](../knowledge/algorithms/citing-an-account.md)
that choice produced 20 false confirmations. Binding the name
at dispatch removed all 20 and retained the 12 cases in which
the messenger really did have a different account to cite.
This comparison assumes a declared preference between names and
consistent translations. It makes no estimate of deception rates.

The [word learning control](../knowledge/algorithms/learned-words.md)
asks whether hearing the same form in several scenes lets a
listener identify a place. The comparison fixes a single referent
and omits it from one of four views. A unique frequency winner
identifies it in 288 of the 768 cases and makes 120 wrong guesses.
Keeping every referent consistent with the missing view preserves
all 288 successes and abstains on those 120. This conclusion depends
on the assumed error bound. When the same incorrect sign is visible
in both encounters, the copyist can confidently go to the wrong
place. The experiment does not measure how often people make that
mistake.

The optional [waiting policy](../knowledge/algorithms/awaiting-an-answer.md)
compares leaving now to preserving a known fallback until the expected
answer. Like the decision to act or deliberate in [Principles of Intention Reconsideration](https://www.cs.ox.ac.uk/people/michael.wooldridge/pubs/agents2001a.pdf),
the cost of delay matters. In this control the person uses strict
priorities, their own estimated travel times and known expiry times.
A fixed pause would lose the fallback in 96 of the 136 test
configurations with a higher-priority question. The conditional
policy waits in the other 40. An error in the original estimates
can still make the actual errand fail.

### The crucifixion of Jesus Christ

Use the Gospel narratives as distinct textual traditions. In the
[AELF edition of Mark 15:40–41](https://www.aelf.org/bible/Mc/15), the
group of women watching from a distance includes Mary Magdalene.
[John 19:25–27 in the AELF edition](https://www.aelf.org/bible/Jn/19)
places Mary Magdalene among those near the cross and relates words
addressed to Jesus' mother and the disciple. Neither passage gives a
surveyed distance, a complete timeline of each person's movements or an
acoustic measurement. The passages need not describe the same instant.
Do not infer a single camera position, a necessary contradiction or a
historical sequence of movements by combining them.

Construct two separately labelled readings. In each, a fictional
observer has a stated position, line of sight and language competence.
Keep uncertain audibility as a scenario parameter. In the reading based
on John, compare the observer hearing words directly with a branch in
which the observer sees the gathering but receives only a later report.
In the reading based on Mark, preserve the distant observation without
silently importing dialogue from John. Omission from a text does not
establish that something did not happen.

The observer's later account must distinguish direct sight, heard words,
reported speech and uncertainty. Blocking sound while preserving sight
must remove direct auditory evidence. A subsequent report must retain
its own speaker and reception time. Replaying one reading must never
retrieve memories from the other. Keep violence undescribed beyond the
historical subject. Do not invent private thoughts of Jesus or witnesses,
assign motives to populations, or turn theological interpretations into
an engine verdict. Fidelity here concerns explicit sources and the limits
of a viewpoint.

## Synthetic control — a station transfer

All numbers are proposed test inputs. One tick is one second. Léa and
Noor see revision 7 placing train K at platform 2. At tick 10 only Léa
sees revision 8 moving K to platform 5. She has promised to alert Noor.
Her message reaches Noor at tick 12. The test policy accepts this source.
A route takes 14 ticks and boarding closes at tick 30.

- Require Noor to retain platform 2 through tick 11, change route at tick
  12 and arrive at tick 26. At delivery tick 17 the known deadline instead
  calls for the declared fallback.
- Without the message or other cues, Noor's decisions before closure
  must match a no-change control. Duplicates and stale reports must never
  reverse the route. One independent verification, replayed twice, moves
  the test estimate from 1/2 to 2/3 exactly once.
- Restore at tick 11, transfer Noor across regions and permute worker
  order. Require exactly one delivery and unchanged authoritative state,
  even with visual animation disabled.

For a cost control use 1,000 waiting actors over 600 ticks, each with
only an initial decision and one scheduled wake, no intervening observations
or motion and a constant policy. Expect 2,000 evaluations against 600,000
for the full scan. Count the cost of maintaining wake queues and sensing
separately. Repeat with all 1,000 waking together to expose peak cost.
These counts concern decision opportunities alone. They establish neither
CPU savings nor believable human behaviour. Evaluate plausibility with
held-out scenarios and independent observers before making either claim
about realism or generalization.
