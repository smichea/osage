<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Author a situated mission

The first implementation of the [experience design](14-experience-compiler.md)
takes a structured brief, evidence and world rules. It can construct
a small dated world, place people, give them different knowledge and
obligations, and show how one change affects a mission. It runs locally
without an account, renderer or model provider.

An author currently supplies the candidate interpretations, source
assessments, usable locations and permitted behaviour. The system can
check those declarations. It cannot authenticate a source, decide a
disputed historical question or reconstruct a historical mind.

To share settings, people and tasks across different briefs, see
[building from a library](16-experience-library.md). Its worked
example generates physical passages and sight barriers from a plan,
then tests a conversation through an interpreter.

## Follow one choice through the engine

Suppose the author wants a copyist to find a musician at Versailles.
The [input](../crates/osage-scenario/tests/data/score.json) offers two
readings. A first arrival is unresolved. A second reading places a
fictional errand on the second evening of the May 1664 festivities.
The [occasion and the later gallery](14-experience-compiler.md#worked-authoring-transaction--versailles)
have separate references. Every route, actor, memory, duration and
agreement in the exercise is an invention.

From the repository root, preview the choices without starting a run.

```sh
cargo run --locked -p osage-scenario --example inspect -- \
  --preview crates/osage-scenario/tests/data/score.json
```

Compare the approved test reading to a ten-tick delay in signal 3.
The cut precedes tick 39. The local clock runs at one tick per second.
This command prints the author report and both histories. It opens
no window and sends no actions to a live region.

```sh
cargo run --locked -p osage-scenario --example inspect -- \
  crates/osage-scenario/tests/data/score.json 39 \
  '{"changes":[{"signal":3,"adjustment":{"kind":"delay","extra":10}}]}'
```

| What the author inspects | Original | Delayed | Ignored | Missed |
| --- | --- | --- | --- | --- |
| Report heard by the copyist | 40 | 50 | 40 | None |
| Believed meeting after delivery | B | B | A | A |
| Arrival followed by an offer | 110 | 120 | None | None |
| Score accepted | 110 | 120 | None | None |
| Accepted **before** 120 | Yes | No | No | No |
| Final holder | Musician | Musician | Copyist | Copyist |

All four cases exercise [the same compiled package](../crates/osage-scenario/tests/authoring.rs).
In the delayed history the musician still receives the score. Objectives
100 and 101 have later witnesses. Only 102 changes its verdict. To test
the last two columns, replace the adjustment object with
`{"kind":"ignore"}` or `{"kind":"miss"}`. A changed room, relationship,
clock or historical source requires a new build.

## Can an objective actually be reached?

An author can list permitted alternatives at a few decision points.
This trial tries the late report first, then the original delivery.
At all other ticks the actors act autonomously. Each frame groups
all simultaneous inputs for that tick.

```sh
cargo run --locked -p osage-scenario --example inspect -- \
  --assess crates/osage-scenario/tests/data/score.json \
  '{"objectives":[102],"attempts":500,"choices":[{"tick":39,"frames":[{"changes":[{"signal":3,"adjustment":{"kind":"delay","extra":10}}]},{}]}]}'
```

In the [construction test](../crates/osage-scenario/tests/construction.rs),
the authority takes 202 transitions to find the successful history.
The first 39 ticks are shared. The late report leads to an unsuccessful
130-tick run. The second choice reaches the objective at tick 110.
The inspector replays the 111 inputs in a fresh run.

* With a budget of 201 the result is unknown. A rejected input also
  prevents a negative proof.
* With only the delayed option and a sufficient budget the objective
  is impossible **within those choices**. A human with another option
  might still succeed.
* An observation-only mission needs no objective or feasibility search.
  The author can inspect observations directly.

## Can one participant solve both versions?

Consider two explicitly approved variants of the copyist exercise.
The musician may be at either desk. The same objective requires that
musician to accept the score before tick 120. Allow an early handover
at either desk and remove the requirement of a particular place.
The copyist has one choice at tick 41. Does the participant have
enough information to make it?

```sh
study_dir=$(mktemp -d)
python3 - "$study_dir" <<'PY'
import json
from pathlib import Path
import sys
for desk in (2, 3):
    draft = json.loads(Path("crates/osage-scenario/tests/data/score.json").read_text())
    draft["revision"] = "two-desks/1"
    claim = 9 + desk
    draft["history"]["choices"] = [dict(selected=claim, rationale="Test this invented appointment.")]
    draft["space"]["required"] = []
    draft["space"]["people"][2].update(at=desk, evidence=[10, claim])
    source = draft["memories"][1]
    source["evidence"] = [10, claim]
    source["observation"]["value"] = desk
    draft["agreements"][0]["start"] = 0
    for goal in draft["objectives"]:
        del goal["place"]
    Path(sys.argv[1], f"desk-{desk}.json").write_text(json.dumps(draft))
PY
cargo run --locked -p osage-scenario --example inspect -- \
  --strategy '{"actor":10,"objectives":[102],"attempts":1024,"choices":[{"tick":41,"targets":[2,3]}]}' \
  "$study_dir/desk-2.json" "$study_dir/desk-3.json"
```

With a fixed destination, the search exhausts both choices in 438
authority transitions. With [the role's inputs](../knowledge/algorithms/participant-strategy.md)
it finds a strategy in 258 transitions and verifies it in two fresh
runs. These are counts to different answers. The first search proves
exhaustion and the second can stop once it has a witness.

| What the player receives at tick 40 | Order at 41 | Acceptance |
| --- | --- | --- |
| The attendant names desk 2 | Go to 2 | Tick 56 |
| The attendant names desk 3 | Go to 3 | Tick 111 |

Try setting the choice to 40. An order for a tick has already been
submitted when that tick's message arrives. Both builds have a
successful route, yet neither choice works in both. At 49 a player
can still use a report from 48 and reach the far desk at 119.
The player who first learns the destination at 49 can arrive there
at 120, outside the objective. The original autonomous copyist can
react inside the step because the authority delivers observations
before evaluating autonomous decisions.

Use `null` among the destinations to allow waiting at a choice.
Unlisted steps always wait. Each search has the stated budget,
charged per attempted transition in one build. A shortfall yields
an undetermined result. For approved recipes, place
`--library CATALOGUE` before `--strategy` and pass recipe paths.
Use consistent identifiers and a destination list the person is
allowed to see. Send no other branch or strategy to an actual player.

### How much delay can the player tolerate?

Keep the appointments above and set the one decision to tick 49.
Leave the original world and delivery schedule alone. Delay what
the participant receives, including the view, briefing, messages
and order results, by the same number of additional whole steps.

```sh
cargo run --locked -p osage-scenario --example inspect -- \
  --tolerance 129 '{"actor":10,"objectives":[102],"attempts":1024,"choices":[{"tick":49,"targets":[2,3]}]}' \
  "$study_dir/desk-2.json" "$study_dir/desk-3.json"
```

The [delay search](../knowledge/algorithms/delayed-observations.md)
uses 864 transitions in three probes. The limit is eight extra ticks.
The message reaches the role at 40 and becomes available to the
participant after tick 48. A decision at 49 then yields acceptance at
64 or 119. With nine extra ticks the message comes back only after
the choice. There is no common destination.

This answer applies to the two builds, listed actions, clock and
perfect memory. At 1 Hz each tick here is a second. This is a
simulation of delayed information. It does not measure a device's
response time. All probes share the specified search budget. Try 863
attempts. The eight-tick plan still verifies but the upper limit
remains unproved.

The [margin of one strategy](../knowledge/algorithms/strategy-margin.md)
helps select probes. It is not necessarily the best margin. If the
player may travel at 41 or wait until 49, a first strategy that
leaves immediately needs every observation on time. Waiting can
recover the full eight ticks. The verifier checks the chosen policy
again through an independent queue of the player's actual inputs.

## Which places and memories need to exist?

`Package::scope` derives a set of places from the approved topology.
For each mobile role it identifies how far the person can travel in
time, given their access and entry time. It keeps all usable links,
even slower ones. It also retains fixed cast positions, goal targets,
required trips, named places in objectives, sight targets and the
endpoints of directed channels. A question and its reply contribute
independently, even when one uses a different medium. The caller can add distant dependencies and incoming
events. The result guides construction of detail. It grants no access
and does not remove walls or in-progress movements from the authority.
In the sighting control, the coast is needed even though no role has
a route to it. Actual visibility is still checked at the observation.

For private knowledge, the author can supply either `memories` or
`backstory`. The latter combines a `prelude` of direct observations
and admitted encounters with a `basis` of supporting assertions for
each event. Its `start` is the earlier clock reading corresponding
to mission tick zero. The [example chronology](../crates/osage-scenario/tests/construction.rs)
reconstructs the same opening information as the two assigned memories.

| Relative tick | Attendant | Copyist |
| --- | --- | --- |
| −8 | Learns meeting A | Knows neither place |
| −6 | Sends A from personal knowledge | Still waiting |
| −5 | Remembers A | Receives A |
| −2 | Learns the change to B | Still believes A |
| 0 | Knows B | Remembers A |
| 40 | Knows B | Has received the update to B |

The original speaker's later knowledge cannot change an earlier message.
Removing the encounter or placing it before the speaker learned A
leaves the copyist uninformed at the start. Only the author's explanation
can follow the support behind the immediate source. Each new chronology
requires a new build. Contact before the opening is explicitly supplied,
and in-flight messages crossing the opening are outside this model.

### When did the copyist learn the word?

An attendant knows where the musician will be. Five ticks before
the visit, the copyist hears the location. Test a lesson completed
at that tick and the same lesson completed one tick later. Both
versions give the copyist the same vocabulary at the start of play.
Only the first conversation can supply an opening memory.

Use the fictional errand in the repository. The command needs
`jq`. All times, skills and relationships here are invented.

```sh
cargo build --locked -p osage-scenario --example inspect
set -eu
data=crates/osage-scenario/tests/data
work=$(mktemp -d)
inspect=target/debug/examples/inspect
for lesson in 5 6; do
  jq --argjson before "$lesson" '
    .memories[1].observation as $account |
    .memories=[] |
    .signals[0].dispatch=49 |
    .cast[0].offer.goal=1 |
    .cast[0].goals=[{id:1,topic:50,opens:0,before:130,
                     estimated_ticks:70,priority:1,evidence:[10]}] |
    .vocabulary=[
      {actor:10,language:4,topic:50,value:3,form:7,
       speak:false,understand:true,evidence:[10]},
      {actor:20,language:4,topic:50,value:3,form:7,
       speak:true,understand:false,evidence:[10,12]}
    ] |
    .backstory={
      prelude:{start:10,observations:[$account],encounters:[
        {id:1,speaker:20,observer:10,topic:50,language:4,
         dispatch:2,delivered:5,revision:1,admitted:true}
      ]},
      basis:[{event:2,evidence:[10,12]},{event:1,evidence:[10]}],
      earlier:[{actor:10,before:$before,trusted:[20],
                vocabulary:[],evidence:[10]}]
    }
  ' "$data/score.json" > "$work/$lesson.json"
  "$inspect" --save "$work/$lesson.run" "$work/$lesson.json" \
    > "$work/$lesson.txt"
  grep -E 'Earlier event 1 |copyist chose|event 3 ·|Objective 102 ' \
    "$work/$lesson.txt"
done
```

| Lesson completed at prelude tick | Event 1 at tick 5 | Departure in the mission | Arrival | Acceptance | Objective 102 |
| --- | --- | ---: | ---: | ---: | --- |
| 5 | Form 7 means location 3 | 0 | 70 | 100 | Met |
| 6 | Heard without understanding | 50 | 120 | 120 | Expired |

The second copyist needs the repeat delivered at mission tick 50.
The deadline excludes tick 120. Both runs transfer the score to
the musician. In the first, the offer stays open because it belongs
to a personal goal. Remove `offer.goal` in the first version and
the offer at 70 is declined. The musician cannot accept before 100.
Early knowledge alone is insufficient.

The prelude clock starts at zero. Its `start` is the cut into the
mission. An actor's first `earlier` row applies from zero up to the
exclusive `before` tick. Sort by this end within the actor. Each
next row starts at the preceding end. The selected mission profile
applies after the last interval, including exactly at that end.
Supply the complete `trusted` list, `vocabulary` and `evidence` in
every row. An empty vocabulary grants no explicit words. Each word needs
its own evidence. The absence of earlier rows keeps the selected
opening profile throughout.

Use `language` on an encounter when understanding matters. The
speaker needs an expression at dispatch. The listener decodes the
frozen form and applies trust at delivery. An earlier misunderstanding
can persist even after a lesson. Omitting `language` declares a
directly shared code. In both cases the author supplies contact
through `admitted`. All deliveries must precede the cut.

Inspect `Review::earlier` or `Package::earlier_event` for the
[private outcome](../knowledge/algorithms/earlier-speech.md). The
participant sees admitted claims in their own briefing. Hearing
before the visit produces no new sound at mission tick zero.

### Learning a word from two encounters

In this fictional errand the attendant calls out a place name three
times. Only the attendant knows its meaning at first. The copyist
can see places 2 and 3 on the first occasion, then places 1 and 3.
Which destination will the copyist choose on hearing the word again?

Build the inspector with `cargo build -p osage-scenario --example inspect`.
Run the following from the repository root with `jq`. Change just
one input at tick 3 to lose the second sound.

```sh
set -eu
work=$(mktemp -d)
inspect=target/debug/examples/inspect
jq '
  .memories |= map(select(.observation.recipient == 20)) |
  .cast[0].policy.trusted += [10] |
  .cast[0].learning = [{language:4,scene_topic:80,topic:50,
                         minimum:2,window:2,misses:0,evidence:[10]}] |
  .vocabulary = [{actor:20,language:4,topic:50,value:3,form:7,
                  speak:true,understand:false,evidence:[10,12]}] |
  .signals[0].language = 4 |
  .signals[0].revision = 3 |
  .signals[0] as $signal |
  .signals += [($signal + {id:4,dispatch:1,revision:1}),
               ($signal + {id:5,dispatch:3,revision:2})] |
  .looks = [
    [[10,2,3],[11,2,2],[12,4,3],[13,4,1]][] as [$id,$tick,$target] |
    {id:$id,tick:$tick,revision:$tick,target:$target,actor:10,
     topic:80,radius_cm:80000,evidence:[10]}
  ]
' crates/osage-scenario/tests/data/score.json > "$work/word.json"
"$inspect" --save "$work/word.run" "$work/word.json" > "$work/intact"
"$inspect" "$work/word.json" 3 \
  '{"changes":[{"signal":5,"adjustment":{"kind":"miss"}}]}' \
  > "$work/missed"
sed -n '/^Run 2 /,$p' "$work/missed" > "$work/branch"
grep -E 'Run |associates form|missed signal|heard signal|copyist chose|Objective 102 ' \
  "$work/intact" "$work/branch"
```

| Tick | Both encounters | Second sound missed |
| ---: | --- | --- |
| 2 | Two possible meanings | Two possible meanings |
| 4 | Place 3 is common to both scenes | The second view supplies no word |
| 40 | Understand the new message and leave for place 3 | Hear the word without an instruction |
| 110 | Deliver the score | The score stays with the copyist |

The copyist's rule associates sights on topic 80 with later messages
on topic 50. It contains neither a form nor a destination. The author
supplies the possible sights and the speaker's words. The engine
checks actual visibility, contact and attention. Set the third sight's
target to 2 and the copyist will learn the wrong destination. Set the
fourth target to 3 as well and the two scenes remain ambiguous.

Use one supported `learning` entry per language on the cast member.
`minimum` counts distinct encounters with a view, `window` bounds
their number per form and `misses` permits that many retained views
to omit the referent. The listener must trust their own perceptions
and the speaker. Only subsequent deliveries use a
[learned reading](../knowledge/algorithms/learned-words.md).
An explicit reading takes precedence. Speaking still requires an
authored expression.

The same rule applies before the mission. Keep completed scenes
when moving into the visit, even if the original views have expired.
For private inspection use `Review::earlier_lessons` and
`Receipt::lessons`. Follow a report through `Cause::Lesson` to see
which actual sounds and sights the listener relied on.

## Module contracts

```mermaid
flowchart TD
    B[Brief and readings] --> C{Author selection}
    H[Approved assertions and catalogue revision] --> T[Dated evidence]
    C --> T
    T --> W[Active anchors, links and placement slots]
    W --> R[Feasible cast and timed routes]
    T --> P[Private prelude and role policies]
    R --> P
    R --> G[Objective producers and deadlines]
    G --> K[Sealed package]
    P --> K
    K --> U[One authority]
    I[Admitted player input] --> U
    U --> O[Addressed observations]
    O --> M[Private proposals]
    M --> A[World arbitration]
    A --> E[Accepted events and objective evidence]
    E --> J[Ordered history and private checkpoints]
    J --> F[One intervention at a cut]
    F --> U
    J --> X[Author comparison]
```

| Library | Author provides | Module creates | Detectable failure |
| --- | --- | --- | --- |
| [osage-scenario](../knowledge/modules/osage-scenario.md) | Intent, readings, explicit selection and rules | Historical preview, physical preview, private package and provenance report | Outstanding question, missing role, unauthorized invention or incompatible producer |
| [osage-history](../knowledge/modules/osage-history.md) | Civil period, calendar, catalogue revision and assertions | Selected claims, alternatives, reasons and gaps | Partial coverage, contradictory choices, invalid date or missing source approval |
| [osage-world-build](../knowledge/modules/osage-world-build.md) | Frame, anchors, slots, travel links, required trips, motion and barriers | Active topology, cast placement, route witnesses and visibility | Inactive support, too few eligible slots, impossible mandatory trip or invalid geometry |
| [osage-minds](../knowledge/modules/osage-minds.md) | Trusted sources, attributed memories, needs, deadlines and private estimates | Beliefs, blocked goals and proposed actions with their evidence | Unknown, disputed, expired or unmapped claims withhold a proposal |
| [osage-mission](../knowledge/modules/osage-mission.md) | Event predicates, prerequisites and windows | Checked objective plan and an incremental cursor with witnesses | Missing producers, cycles, impossible time dependencies or unordered facts |
| [osage-run](../knowledge/modules/osage-run.md) | An immutable model, private initial state and ordered inputs | Recorded transactions, checked restores, explicit forks and first differences | Incompatible build, wrong prefix, changed input or diverging receipt |

The [region host](../knowledge/modules/scenario-host.md) is in
`osage-server`. The library interfaces are experimental. A world can use
the time resolver, physical construction, private minds, objective cursor
or history independently. The [reference adapter](../crates/osage-scenario/src/authority.rs)
owns the demonstration rules for disclosure, travel and exchange.
The shared history has no notion of winning or of a particular subject.

## Supply a different set of world rules

The [station control](../crates/osage-scenario/tests/connection.rs)
uses the compiler with a second authority. Its [input](../crates/osage-scenario/tests/data/connection.json)
contains no exchange policy. Its only accepted event means that a
traveller has boarded. Both travellers can produce it.

1. Declare the possible combinations of verb, actor, recipient and
   object as `Producer` values. Call `link(&draft, &producers)` to
   obtain a `Program`. Linking checks evidence, placement, travel,
   object ownership, references and objective signatures. The world
   validates any additional policy inputs itself.
2. Keep the program in the world's immutable `osage_run::Model`.
   Start with `program.progress()` and the world's own private
   state. Resolve competing actions before passing the ordered
   accepted events to `ProgramProgress::advance`. Even a declared
   producer needs the world's decision to make the event legitimate.
3. Keep the question of what could happen separate from the record
   of what did. A declaration says who can board. Only the world
   knows whether the doors are still open and a place remains.

In the fictional station, the platform changes at tick 3600.
The history is identical up to the choice at 3630. Keeping the old
platform lets traveller 20 take the last place at 7930. Changing to
platform 5 lets traveller 10 board at 7630. Both branches allocate
exactly one place and replay from the same checkpoint. If the two
arrivals coincide with closing at 8100, neither can board. The
announcement and display times are fixed inputs to this test.

## From input to generated world

1. **Declare alternatives.** Give each reading a stable ID, label, place,
   period description, supporting assertion IDs and remaining questions.
   Optional `when`, `presence` and `evidence_choices` declare its effect on the common
   catalogue. `Draft::resolve_history(id)` works before selection.
   `Draft::preview(id)` attempts the physical construction independently.
   Both `link` and `compile` require the author's explicit choice and rationale.
   Captions remain author text. `Reconstruction::resolved_context`
   displays the calendar, the period and the selected name and ID
   if a site is bound. Unbound drawings say so.
2. **Pin two times.** `history.date` accepts a year, year and month, or
   full day. Years use astronomical numbering, so 331 BCE is year -330.
   Assertion ranges are half-open in the declared Julian or Gregorian
   calendar. Each `valid_from` and `valid_until` may itself give only
   the year or month of a change. If every possible interval covers
   only part of the request, use a narrower period. See
   [uncertain changes](#when-the-month-of-a-change-is-known).
   `known_from` and `known_until` refer to the catalogue revision. Keep
   the original expression for that period only. A caption for a
   different date never becomes a source expression. The runtime clock
   starts at zero independently. A reading on one exact Gregorian day
   can supply a [civil clock](#when-the-same-hour-occurs-twice). A name
   or a date alone never establishes an offset.
3. **Choose supports.** Claims with the same subject and property require
   one explicit choice when simultaneously active. Source references
   need a locator, revision, rights description and approval. An inference
   needs a reason. An invented input needs an explicit approval and reason.
   The checked-in approvals describe the synthetic fixtures only. They
   provide no permission to fetch or redistribute third-party content.
4. **Build space and population.** Unselected evidence removes optional
   anchors, dependent links and slots. Unknown IDs are errors. Use
   [actor_editions](16-experience-library.md#change-one-persons-knowledge-at-a-date)
   to select a person's position and private profile together or
   record an absence. For people common to all readings, use
   `space.people` for fixed positions. For generated positions, supply
   `space.placement.roles` and `space.placement.slots`. The
   [placement search](../knowledge/algorithms/cast-placement.md)
   checks attributes, presence, access, capacity and mandatory travel
   together. Inspect the selected slot or the group short of positions.
   Required trips are independent from spawn. They do not prove that
   the entire mission can be executed. To omit a manual panel on some
   dates, declare separate [evidence of absence](../knowledge/algorithms/dated-barriers.md)
   in `barrier_absences`. A gap or conflict blocks the reading. For moving
   anchors, require one [supported trajectory](../knowledge/algorithms/dated-motion.md)
   per group. A missing trajectory cannot stop a ship.
5. **Create private lives.** Each person has one cast record. A prelude
   can contain attributed memories. A `look` supplies an opportunity
   to perceive a target. For a [person sighting](../knowledge/algorithms/named-sight.md),
   give `look.subject` the actor ID and `look.target` the expected anchor.
   A clear view of an empty place then supplies no report. A `signal`
   normally transmits the speaker's current belief. A documented
   [alternative](#let-a-witness-choose-another-account) can change
   the chosen report. Determine its payload at dispatch.
   The source revision identifies a claim.
   An older revision from the same source on the same topic cannot
   reactivate a decision. Two contrary reports at equal revision can
   still conflict. For a speaker updating an account, give the signals
   [`"revision_basis": "dispatch"`](../knowledge/algorithms/report-revisions.md)
   and the same base `revision`. With base 2, sending at tick 4 gives
   revision 6. A report sent at tick 0 and delivered at tick 9 then
   remains older, even if it is the last one received.
   Ignored, untrusted or superseded reports are separate
   reception records. A private
   goal may map a belief such as a poet's identity to a distinct place
   to seek evidence. A person may [recall earlier journeys](#remember-how-long-a-journey-took)
   when estimating a deadline. Current routes and queues stay with
   the authority. An author assertion never enters a mind by itself.
   A [personal contingency](#choose-an-errand-after-an-appointment)
   can activate another intention after an earlier one succeeds
   or runs out of time.
6. **Check the mission.** Link agreed action types to real producers.
   At least one matching emitter must be present in the objective's
   window. [Check attendance again](../knowledge/algorithms/emission-windows.md)
   when each event arrives. This alone proves no agreement or journey.
   In the sample adapter an arrival, an offer and acceptance have
   different signatures. An agreement is a standing instruction of
   the receiver. Check current presence, custody, location and time
   at the exchange. Empty objectives allow observation without scoring.
   Under [grouped events](../knowledge/algorithms/simultaneous-commitments.md),
   `after` requires a strictly earlier group. The adapter handles arrivals,
   then offers, then acceptances. Two peers in one phase cannot satisfy
   each other's prerequisites. Each missed window expires after its
   final eligible tick.
7. **Inspect consequences.** `compare` separates a changed input, hearing,
   accepted event, witness and objective verdict. A proving fact is
   compared by its fields and time. Its event ID is local to the run.
   The [per-role comparison](../knowledge/algorithms/observer-comparison.md)
   reports when each person first experienced a different input. A
   delayed answer can be missing at one tick and arrive a tick later.
   An unseen change may leave this map empty.
   `explain` follows a selected success back through prerequisites, events, travel attempts,
   reports and evidence. Only the author sees the upstream graph.

## When the month of a change is known

Assume a fictional panel was removed sometime in March. The record
uses `{ "year": 1521, "month": 3 }` as a possible last boundary
for the installation and a possible first boundary for its removal.
The first day itself belongs to the new state if the change occurs
on that day. Both reports are synthetic, just like the vessel
geometry. No source supports a real panel or this conversation.

Ask about 16 March. The initial build must stop. A reading can
supply `presence` for each unresolved assertion with the exact
requested period, an approved reason and a feasible `present` flag.
A claim dated only to this month cannot simply be rounded to day one.
The [interval test](../knowledge/algorithms/uncertain-boundaries.md)
requires one possible interval for the entire request. An approved
exclusion still needs source admission. A required obstacle still
needs its own evidence of removal. Any remaining conflict between
claims requires a separate source choice.

This local exercise uses `jq` and a temporary directory. The two
runs keep the same sight target, roles and message policy.

```sh
cargo build -p osage-scenario --example inspect
set -eu
work=$(mktemp -d)
inspect=target/debug/examples/inspect
fixture=crates/osage-scenario/tests/data/sighting.json
jq '
  (.history.assertions[] | select(.id==10)) as $base |
  .history.assertions += [
    ($base + {id:90, subject:700, property:"panel", value:"installed",
      valid_from:{year:1521,month:2,day:1}, valid_until:{year:1521,month:3}}),
    ($base + {id:91, subject:700, property:"panel", value:"removed",
      valid_from:{year:1521,month:3}, valid_until:{year:1521,month:4,day:1}})
  ] |
  .barriers=[{id:700,min_cm:[200,-20,0],max_cm:[200,20,500],evidence:[10,90]}] |
  .barrier_absences=[{barrier:700,evidence:[10,91]}]
' "$fixture" > "$work/open.json"
if "$inspect" "$work/open.json" > "$work/pending" 2>&1; then exit 1; fi
grep 'uncertain coverage' "$work/pending"
for state in true false; do
  jq --argjson installed "$state" '
    .history.date as $day |
    .brief.readings[0].presence = [
      {assertion:90,period:$day,present:$installed,approved:true,
       rationale:"Test whether the fictional panel still stands at observation"},
      {assertion:91,period:$day,present:($installed | not),approved:true,
       rationale:"Use the complementary fictional removal account"}
    ]
  ' "$work/open.json" > "$work/$state.json"
  "$inspect" --save "$work/$state.run" "$work/$state.json" > "$work/$state.txt"
  "$inspect" --load "$work/$state.run" --save "$work/$state.copy" "$work/$state.json" > "$work/$state.replay"
  cmp "$work/$state.run" "$work/$state.copy"
  grep -E 'assumed |Blocked|Clear|UnknownOrDisputed|Sent|heard signal' "$work/$state.txt"
done
if "$inspect" --load "$work/true.run" "$work/false.json" > "$work/cross" 2>&1; then exit 1; fi
tail -1 "$work/cross"
```

With the panel installed, sight is blocked at tick 1 and the lookout
cannot report the marker at tick 2. After removal, sight is clear
and the listener accepts the report at tick 4. Each archive
round-trips byte for byte. Switching the assumed state with the old
archive fails the build check. Inspect the assumed bounds and both
reasons in the author report. A role receives only the consequences
of the reconstruction.

### When two reports describe the same change

The example above treats the two dates independently. Suppose the
installation ended on the day covered by the removal report.
Declare that relationship explicitly. Keep the removal evidence
and make a decision about the installation only. Use the same
shell, temporary directory and executable as in the
[previous exercise](#when-the-month-of-a-change-is-known).

```sh
set -eu
jq '
  .history.transitions = [{
    id:71,known_from:1,ends:[90],starts:[91],approved:true,
    rationale:"Installation ends at the same change recorded as removal"
  }] |
  .brief.readings[0].presence |= .[0:1]
' "$work/true.json" > "$work/shared.json"
jq '.brief.readings[0].presence[0].present = false' \
   "$work/shared.json" > "$work/removed.json"
for state in shared removed; do
  "$inspect" --save "$work/$state.run" "$work/$state.json" > "$work/$state.txt"
  grep -E 'Transition 71|assumed |implied |Blocked|Clear|heard signal' "$work/$state.txt"
  "$inspect" --load "$work/$state.run" --save "$work/$state.copy" "$work/$state.json" > "$work/$state.replay"
  cmp "$work/$state.run" "$work/$state.copy"
done
jq '.brief.readings[0].presence += [(.brief.readings[0].presence[0] | .assertion = 91)]' \
   "$work/shared.json" > "$work/both.json"
if "$inspect" "$work/both.json" > "$work/reason" 2>&1; then exit 1; fi
grep 'no common calendar' "$work/reason"
```

With the panel present on 16 March the earliest feasible removal
is 17 March and the latest is 31 March. With it absent the possible
extremes are 1 and 16 March. The display distinguishes the assumption
for 90 from the implication for 91. Forcing both present fails.
The eligible dates come from this synthetic example. These results
provide no new information about the voyage.

## What a character can conclude

A [dated site](../knowledge/algorithms/place-binding.md) binds a stable
place ID to one selected identity, a local frame and supported points.
A position includes a record locator and a maximum displacement in
centimetres. Rigid translation preserves that bound. The manual
stage remains available for explicitly authored geometry.

If a place retains the same identity through a change in plan, give
each site a different ID and an `edition_assertion`. For site 10 of
place 202 in frame `channel-control/1`, the assertion has subject 202,
property `site_edition` and value `10 @ channel-control/1`. Its dates
and catalogue revision determine when that drawing can be used.
The [two-plan control](../crates/osage-scenario/tests/site_editions.rs)
keeps the name, people, roads and sight range unchanged. A one-centimetre
shift of the second point takes it out of range. Check both readings
and the downstream conversation with the following command.

```sh
cargo test --locked -p osage-scenario --test site_editions
```

A group in `motion` supplies both the permanent list of anchors and
one possible trajectory. Add a `motion_alternatives` list to the
setting or draft to represent another course. In a nine-tick
exercise a row can give a new path for track 1.

```json
{"kind":"translation","track":1,"evidence":[91],
 "keys":[{"tick":0,"offset_cm":[0,0,0]},
         {"tick":8,"offset_cm":[-800,0,0]}]}
```

A different row, `{"kind":"absent","track":1,"evidence":[92]}`,
requires all group members to disappear from the chosen space.
A stationary platform with a crew still needs a constant translation.
Test all three possibilities in the
[synthetic vessel exercise](../crates/osage-scenario/tests/dated_motion.rs).

The shipboard control separates a reported episode from an invented
drawing. The two later episodes have historical readings but no
corresponding positions. An ambiguous position near the lookout's
range or an opaque edge yields `Visibility::Uncertain`. No observation
is admitted. If only voice range is uncertain, the observer may still
know about land while the listener hears nothing. The receipt records
`UncertainRange`. These rules assume exact barriers. They provide no
distance estimate for a real voyage.

A member may require [distinct stated origins](../knowledge/algorithms/stated-origins.md)
before acting on a goal. In the copyist control the two readers can
agree on an attribution while citing a single account. With a threshold
of two, the copyist can believe the claim and still give priority to
returning the borrowed manuscript. With two disclosed origins the
copyist follows the attribution. The author can trace the original
source family independently. Hidden ancestry never supplies the
character with an origin. Labels can be mistaken or deceptive.

### When the lookout chooses to look

A [search](../knowledge/algorithms/deliberate-search.md) can ask when
the point becomes visible without hard-coding the answer. In this
variation of the shipboard control, both the course and the horizon
remain invented. The observer has nine ticks in which to inspect
the point. A separate opportunity to pass the news stops early enough
for the message to arrive.

```sh
watch_dir=$(mktemp -d)
python3 - "$watch_dir" <<'PY'
import json, pathlib, sys
with open("crates/osage-scenario/tests/data/sighting.json") as src:
    draft = json.load(src)
draft["looks"][0].update(tick=0, search={"before": 9}, radius_cm=1_000_000)
draft["signals"][0].update(dispatch=0, before=7)
for speed in (100, 50):
    draft["motion"][0]["keys"][1]["offset_cm"][0] = 8 * speed
    with (pathlib.Path(sys.argv[1]) / f"{speed}.json").open("x") as out:
        json.dump(draft, out)
PY
for speed in 100 50; do
  cargo run --locked -p osage-scenario --example inspect -- "$watch_dir/$speed.json"
done
```

At 100 cm per tick, five attempts fail. The lookout sees the marker
at tick 5, speaks then and the person below deck learns of it at 7.
At 50 cm per tick, the lookout never sees it during this interval.
The listener gains no information about the failed attempts.

For a personal commitment add `"goal": 7` inside `search` on a view
about the same topic as that observer's goal 7. A closed or already
answerable question uses no attention. A disputed report or a need
for a second stated origin can prompt a search. The observed value
is still subject to the usual belief rules. Several open views compete
for one attempt per observer per tick. The author sees each reason
in the receipt. Manual control pauses this policy. Fixed sights apply
as before, including the timed observations used to check forecasts.

### Asking for another account

In a variation of the [Villon workshop](../crates/osage-scenario/tests/data/verse.json)
the listener needs two distinguishable accounts before consulting
a desk. Both readers give the same attribution. The second reader
responds only to a [question](../knowledge/algorithms/asking.md).
A separate obligation is to return a borrowed copy. The exercise
invents all conversation, movements, private decisions and times.

```sh
workshop=$(mktemp -d)
python3 - "$workshop/listener.json" <<'PY'
import json, sys
with open("crates/osage-scenario/tests/data/verse.json") as src:
    draft = json.load(src)
draft["memories"][1]["observation"]["value"] = 701
listener = draft["cast"][0]
listener["goals"][0]["opens"] = 2
listener["goals"][1]["opens"] = 2
listener["requirements"] = [{"goal": 1, "minimum": 2}]
listener["attributions"] = [
    {"observation": 4, "stated_origin": 101},
    {"observation": 5, "stated_origin": 102},
]
draft["signals"][1].update(
    dispatch=3, permitted=["delay", "miss", "ignore"],
    inquiry={"opens": 2, "delay": 1, "medium": {"kind": "together"},
             "goal": 1, "wait": True, "evidence": [10]})
with open(sys.argv[1], "x") as out:
    json.dump(draft, out)
PY
cargo run --locked -p osage-scenario --example inspect -- \
  "$workshop/listener.json" 3 '{"changes":[{"signal":5,"adjustment":{"kind":"delay","extra":1}}]}'
```

Both errands open at tick 2. The listener has heard one reader
and asks the other. The [waiting decision](../knowledge/algorithms/awaiting-an-answer.md)
compares the expected reply time with the priority, estimated travel
and remaining evidence for the other errand. Here the listener can
wait until 4 and still finish the return at 6, before 7.
At 3 the second reader hears the question and can answer it. The
reply reaches the listener at 4. With two stated origins the listener
goes to desk 2 and arrives at 6. With the extra delay the listener
has already left for desk 4 when the answer arrives at 5. The lender
accepts the copy at 6. The same return occurs if both reports carry
origin 101. Neither reader thereby proves the text's historical
authorship.

Try this variant in the same shell. Leaving immediately closes the
opportunity for a spoken answer even though the question reached the
second reader.

```sh
python3 - "$workshop/listener.json" "$workshop/leave.json" <<'PY'
import json, sys
with open(sys.argv[1]) as src:
    draft = json.load(src)
draft["signals"][1]["inquiry"]["wait"] = False
with open(sys.argv[2], "x") as out:
    json.dump(draft, out)
PY
cargo run --locked -p osage-scenario --example inspect -- "$workshop/leave.json"
```

The inquiry and the reply have separate contact checks. Each
participant must be present for delivery. The inquiry assumes
a shared meaning for the topic. It passes no candidate value or
private motive. An interpreted reply still depends on the specified
language and the listener's ordinary evidence policy. The author
may inspect both legs. Only the addressed person receives the
question as a [perception](../knowledge/algorithms/shared-perception-pages.md).

### Two guides and one traveller

In the [invented courtyard](../crates/osage-scenario/tests/data/directions.json)
the player can move a traveller. The courier is autonomous. Both guides
predict which gate the traveller will occupy at second 13 and give
directions for a separate meeting. The courier hears all four statements
at second 1. The first guide predicts gate 2 and recommends gate 3.
The second predicts gate 3 and recommends gate 2.

Run the simulation without a client. The first argument after the
draft selects the tick before which to fork. The replacement frame
assigns and moves only role 40. Later inputs come from the parent.

```sh
draft=crates/osage-scenario/tests/data/directions.json
cargo run --locked -p osage-scenario --example inspect -- "$draft" 0 \
  '{"control":[{"actor":40,"manual":true}],"orders":[{"actor":40,"target":2}]}' --resubmit
```

Change `target` to 3 or omit the fork to compare the three cases.

| Traveller | Courier sees at 13 | Guide scores | Courier's action | Meeting at gate 3 before 100 |
| --- | --- | --- | --- | --- |
| Remains at the start | Neither gate occupied by the traveller | 1/2 and 1/2 | Wait | Missed |
| Gate 2 | Traveller at gate 2 | 2/3 and 1/3 | Reach gate 3 at 25 | Met |
| Gate 3 | Traveller at gate 3 | 1/3 and 2/3 | Reach gate 2 at 21 | Missed |

Each `check` gives a goal, the same two possible sights and evidence
for using this comparison. Shorten both sight ranges to 10 cm to test
what happens if the traveller arrives unseen. The courier waits.
The [preference](../knowledge/algorithms/personal-checks.md) applies to
one goal. The destination remains disputed in all three cases. The
courier cannot repeat it as a fact. The exercise deliberately includes
a bad choice following a correct prediction on another question.

### When a bell sets the deadline

The copyist hands over the score at tick 110. Suppose a curtain rises
twenty seconds after an invented bell. How late can the bell ring
while the handover still misses the cue? All times below are
elapsed seconds in an exercise. The historical reading is unchanged.

Build `cargo build -p osage-scenario --example inspect` and use the
same source for both runs.

```sh
set -eu
data=crates/osage-scenario/tests/data
inspect=target/debug/examples/inspect
private=$(mktemp -d)
jq '.brief.readings[1].relative={
  "sequence":{
    "origin":"Beginning of this invented shift", "evidence":[10],
    "marks":[{"id":1,"label":"First bell"},{"id":2,"label":"Curtain"}],
    "spans":[
      {"id":1,"from":0,"to":1,"min_seconds":85,"max_seconds":100,"evidence":[10]},
      {"id":2,"from":1,"to":2,"min_seconds":20,"max_seconds":20,"evidence":[10]}
    ]},
  "choices":[{"mark":1,"seconds":90,"approved":true,"rationale":"Test a handover on the boundary."}],
  "cutoffs":[{"objective":102,"before":2,"evidence":[10]}]
}' "$data/score.json" > "$private/on.json"
jq '.brief.readings[1].relative.choices[0] |=
  (.seconds=91 | .rationale="Leave one more second.")' "$private/on.json" > "$private/after.json"
for case in on after; do
  "$inspect" --save "$private/$case.run" "$private/$case.json" > "$private/$case.txt"
  grep -E 'Mark 2|Objective 102' "$private/$case.txt"
done
```

The source permits a curtain between 105 and 120 seconds. With the
bell at 90 the handover coincides with the curtain and fails. At 91
the same handover succeeds. Delete `choices` and try compiling again.
The compiler reports the unresolved range. A saved run from one
selection cannot be loaded with the other.

Each reading accepts a [relative plan](../knowledge/algorithms/relative-events.md).
Use positive IDs for marks and spans. Mark zero is the named origin.
A span bounds the number of seconds from one mark to another,
including both limits. Negative seconds are allowed. Each used
mark must have one possible time after all approved choices together.
The whole plan and each restriction need selected evidence.

* `cutoffs` use `objective` and `before` as in the example.
* `access` entries name a directed `link` and an `intervals` list.
  Each pair `{"opens":0,"closes":2}` refers to mark IDs. Existing
  boarding, civil and physical restrictions still hold.
* `watches` entries give a deliberate `look` ID, one `interval`
  with the same fields and `evidence`. The intersection with the
  original search must be nonempty. The observer still needs to
  look and have a clear view.

In the [Julian watch control](../crates/osage-scenario/tests/relative_time.rs)
the marker comes within range at 5. A watch from 4 until 6 permits a
report at 5. A later watch from 6 until 8 delays reception until 8.
A watch beginning at 7 misses the last chance to send. The listener
below deck remains unaware. No estimate of astronomical dawn enters
the simulation.

### When the same hour occurs twice

A reading can supply `clock` with an evidenced [offset table](../knowledge/algorithms/civil-day.md),
a start instant and optional [civil cutoffs](../knowledge/algorithms/civil-deadlines.md).
The table covers three UTC days. Start at midnight UTC on the day before
the selected date and list each change through the end of the following
UTC day. The change applies at the indicated instant. Positive offsets
are east of UTC. The entire run must stay on the selected local day.
A `local` reading requires an explicit offset if ambiguous. An
equivalent `utc` reading gives its own Gregorian date and time.

Use this optional field only for a supported or explicitly hypothesized
clock. The shipboard exercise retains its description of daybreak.
The steps below create two temporary inputs for the courtyard. The
exercise uses the 2025 autumn transition in Europe/Paris. Every
character, deadline, drawing and trip is invented.

```sh
private=$(mktemp -d)
for offset in 7200 3600; do
  python3 - "$private/clock-$offset.json" "$offset" <<'PY'
import json, sys
with open("crates/osage-scenario/tests/data/directions.json") as src:
    draft = json.load(src)
day = {"year": 2025, "month": 10, "day": 26}
draft["history"]["date"] = day
draft["history"]["assertions"].append({
    "id": 12, "subject": 1, "property": "clock", "value": "Meeting before the second 02:30",
    "valid_from": day, "known_from": 1, "status": "invented", "approved": True,
    "rationale": "Synthetic exercise using the Europe/Paris autumn transition in edition 2026e."
})
reading = draft["brief"]["readings"][0]
reading["period"] = "26 October 2025, invented local errand"
def local(minute, second, offset):
    return {"kind": "local", "time": {"hour": 2, "minute": minute, "second": second},
            "offset_seconds": offset}
reading["clock"] = {
    "rules": {"zone": "Europe/Paris", "edition": "2026e", "date": day,
              "initial_offset_seconds": 7200, "changes": [
                  {"at": {"date": day, "time": {"hour": 1, "minute": 0, "second": 0}},
                   "offset_seconds": 3600}]},
    "at": local(29, 35, int(sys.argv[2])), "evidence": [10, 12],
    "cutoffs": [{"objective": 100, "before": local(30, 0, 3600), "evidence": [12]}]
}
with open(sys.argv[1], "x") as out:
    json.dump(draft, out)
PY
  cargo run --locked -p osage-scenario --example inspect -- "$private/clock-$offset.json" 0 \
    '{"control":[{"actor":40,"manual":true}],"orders":[{"actor":40,"target":2}]}' --resubmit
done
```

| Local start | UTC start | Seconds until the second 02:30 | Effective exclusive end | Arrival at tick 25 |
| --- | --- | ---: | ---: | --- |
| 02:29:35 UTC+02 | 00:29:35 | 3,625 | 100 | Met |
| 02:29:35 UTC+01 | 01:29:35 | 25 | 25 | Too late |

The observer waits 13 seconds, then travels for 12 seconds. The
original budget of 100 seconds still applies. The clock cannot extend
it. Both arrivals display 02:30:00 with different offsets. The personal
reports, assessments, destination and movement remain identical.
Use `Program::timeline` to inspect the effective ends and
`clock.at(tick)` for the label and phase within a second. Only the
author's view shows civil evidence. A deadline grants no observation.

### When a passage closes and reopens

Keep the courtyard and clock inputs from the previous control. Remove
the civil deadline and set hours for the route towards gate 3. The
first shift ends as the courier crosses. The second shift ends one
second too soon, then reopens. All three openings refer to link 1.

```sh
for offset in 7200 3600; do
  python3 - "$private/clock-$offset.json" "$private/gate-$offset.json" <<'PY'
import json, sys
with open(sys.argv[1]) as src:
    draft = json.load(src)
draft["history"]["assertions"][-1]["value"] = "Invented shifts at gate 3"
clock = draft["brief"]["readings"][0]["clock"]
clock["evidence"] = [10]
clock["cutoffs"] = []
def local(minute, second, offset):
    return {"kind": "local", "time": {"hour": 2, "minute": minute, "second": second},
            "offset_seconds": offset}
clock["access"] = [{"link": 1, "evidence": [12], "intervals": [
    {"opens": local(29, 20, 7200), "closes": local(30, 0, 7200)},
    {"opens": local(29, 30, 3600), "closes": local(29, 59, 3600)},
    {"opens": local(30, 5, 3600), "closes": local(30, 17, 3600)}
]}]
with open(sys.argv[2], "x") as out:
    json.dump(draft, out)
PY
  cargo run --locked -p osage-scenario --example inspect -- "$private/gate-$offset.json" 0 \
    '{"control":[{"actor":40,"manual":true}],"orders":[{"actor":40,"target":2}]}' --resubmit
done
```

| Start | Effective opening ticks | Decision | Departure | Arrival |
| --- | --- | ---: | ---: | ---: |
| 02:29:35 UTC+02 | [0, 25) | 13 | 13 | 25 |
| 02:29:35 UTC+01 | [0, 24), [30, 42) | 13 | 30 | 42 |

A full 12-second crossing from tick 13 would occupy tick 24. The
second reading therefore requires a 17-second wait at the origin.
The [access rule](../knowledge/algorithms/civil-access.md) affects
movement without changing the courier's reasoning. A link can also
have explicit `openings` in elapsed ticks, each with integer `opens`
and `closes`. Both schedules and the original envelope must admit
the traversal. An empty list means no passage. Neither schedule
creates an opaque barrier. For a generated door, schedule each
direction by its own link ID.

### When a deck comes within reach twice

The [ferry control](../crates/osage-scenario/tests/data/ferry.json)
uses a fictional landing and two dated vessel movements. An attendant
tells a passenger which deck to reach. The passenger has a pass and
needs three seconds to cross. The permitted gap is 100 cm. The two
positions have errors of 4 and 6 cm. The distance between the centres
therefore has to stay within 90 cm through arrival.

```sh
ferry=crates/osage-scenario/tests/data/ferry.json
cargo run --locked -p osage-scenario --example inspect -- "$ferry" 0 \
  '{"changes":[{"signal":1,"adjustment":{"kind":"delay","extra":10}}]}' --resubmit
```

The first approach on day one covers ticks 3 and 4. The next covers
10 through 14. In the reference run the passenger hears the direction
at 1, waits nine seconds on the quay and crosses at 10. The event at
13 meets the objective. Changing only `extra` gives these outcomes.

| Extra message delay | Ready | Departure | Arrival | Before 14 |
| ---: | ---: | ---: | ---: | --- |
| 9 | 10 | 10 | 13 | Yes |
| 10 | 11 | 11 | 14 | Too late |
| 11 | 12 | None | None | No complete crossing |

Selecting the second dated trajectory instead permits departure at
3 and arrival at 6. The prior information is identical. Removing
the instruction leaves the passenger uninformed on either day.

The optional [boarding rule](../knowledge/algorithms/boarding.md)
can only restrict a declared link. It checks every occupied tick
and the arrival sample. The work bound `max_tests` limits the
[contact search](../knowledge/algorithms/contact-windows.md) and
stops compilation with an explicit diagnostic on exhaustion.
It does not control which physical samples count. In an actual
world, suitable crossings, safe speed and safety conditions require
separate validation. These numbers are test data.

### When a passenger changes plans on the quay

A world may let this passenger reconsider a supported destination
while waiting for the first crossing. Add another landing and let
the attendant see it, then report a correction. The two branches
differ only in when the passenger learns of it.

```sh
private=$(mktemp -d)
python3 - "$private/changed.json" <<'PY'
import json, sys
with open("crates/osage-scenario/tests/data/ferry.json") as src:
    draft = json.load(src)
space = draft["space"]
space["anchors"].append({"id": 3, "position_cm": [0,80,0], "evidence": [10]})
space["links"].append({"id":6, "from":1, "to":3, "ticks":2,
                       "opens":0, "closes":20, "evidence":[10]})
study = draft["history"]["assertions"][0]
draft["history"]["assertions"].append(dict(
    study, id=13, property="interruption", value="Reconsider new directions on the quay"))
draft["cast"][0]["reconsider_wait"] = {"evidence":[13]}
draft["looks"] = [{"id":2, "actor":20, "target":3, "tick":3, "radius_cm":500,
                   "topic":50, "revision":2, "evidence":[10]}]
draft["signals"].append(dict(draft["signals"][0], id=3, dispatch=3, delay=1, revision=2))
with open(sys.argv[1], "x") as out:
    json.dump(draft, out)
PY
cargo run --locked -p osage-scenario --example inspect -- "$private/changed.json" 3 \
    '{"changes":[{"signal":3,"adjustment":{"kind":"delay","extra":6}}]}' --resubmit
```

| Correction reaches the passenger | Decision | Only arrival |
| --- | --- | --- |
| Tick 4 | Replace the wait begun at 1 | Other landing, tick 6 |
| Tick 10 | Already crossing, retain the trip | Deck, tick 13 |

In both cases the passenger knows about the correction. A new
[private decision](../knowledge/algorithms/reconsider-wait.md) needs
the new information to support the changed destination. The authority
then tests the route. An unavailable route leaves the previous one
in place. A later response from the deck requires a route from there.

A player may also [replace a wait](../knowledge/algorithms/replace-wait.md)
using the role's own `waiting_since` tick. To stay on the quay, replace
a frame *before* departure with a manual assignment and an order such
as `{"actor":10,"target":1,"replace_wait":1}`. An ordinary travel
order never cancels a previous commitment. Neither controller can
undo a completed crossing by changing plans at an intermediate stop.

### Remember how long a journey took

Add this field to a mobile cast member with personal goals.
Replace 13 with an approved assertion for that policy in the
selected reading.

```json
{ "travel_memory": { "journeys": 10, "evidence": [13] } }
```

The role remembers its last ten completed journeys, including
returns. Choose a limit from 1 to 255. Leaving out the field
keeps the fixed estimate. At a supported destination, the person
budgets at least the goal's `estimated_ticks`. They may allow
more time based on their [upper median elapsed time](../knowledge/algorithms/personal-travel-time.md)
from the same starting point to that destination. A replacement
counts from the new accepted request. A refusal adds no memory.

The [two errands](../crates/osage-scenario/tests/travel_memory.rs)
are a fictional variation on the copyist control. Both travellers
leave the first room at tick 5, arrive at tick 8 and return at tick
10. Their first requests came at different times. At tick 11
each must decide whether to attempt a higher priority errand
before tick 15. The fallback is a different three-tick journey.

| First request | Experienced duration | Expected finish of preferred errand | Choice at 11 |
| ---: | ---: | ---: | --- |
| 0 | 8 | 19 | Take the fallback and arrive at 14 |
| 5 | 3 | 14 | Try the preferred errand |

With the next opening at 9 the second traveller arrives at 14.
Move that opening to 16 and the same decision leads to arrival
at 19. Neither traveller has been told about this change. A player
can still request free travel when the estimate rules out pursuing
the goal.

The `inspect` timeline shows the goal, the matching direction, the
authored floor, the remembered durations and the resulting estimate.
Use `Receipt::forecasts` and `Cause::TravelEstimate` for the
author's audit. The controller receives the revised duration and
advice through the existing private briefing. To repeat the
comparison and check all 21 archive cuts, run

```sh
cargo test --locked -p osage-scenario --test travel_memory
```

To run the same comparison with an autonomous copyist, give the
person two earlier obligations that bring them back at tick 10.
Vary only the opening of the first obligation between 0 and 5.
This Linux example uses a synthetic policy claim derived from
the fictional control. The original draft stays unchanged.

```sh
cargo build --locked -p osage-scenario --example inspect
for start in 0 5; do
  jq --argjson start "$start" '
    def errand($id; $opens; $before; $priority; $ticks; $target):
      {id:$id, topic:50, opens:$opens, before:$before, priority:$priority,
       estimated_ticks:$ticks, targets:[{value:2,target:$target}], evidence:[10]};
    .signals=[] | .objects=[] | .agreements=[]
    | .objectives=[.objectives[0] + {start:10,end:15}]
    | .space.required=[] | .space.links |= .[0:3]
    | .space.links[0].ticks=3
    | .space.links[1] += {ticks:3,openings:[{opens:5,closes:8},{opens:16,closes:130}]}
    | .space.links[2] += {to:1,ticks:1}
    | .history.assertions += [(.history.assertions[] | select(.id==10)) +
        {id:13, subject:10, property:"personal travel",
         value:"Use recent completed journeys to estimate time"}]
    | .cast[0] += {offer:null, travel_memory:{journeys:10,evidence:[13]},
        goals:[errand(1;$start;9;10;3;2),errand(2;9;11;10;1;1),
               errand(4;10;15;9;3;2),errand(5;10;15;1;3;3)]}
  ' crates/osage-scenario/tests/data/score.json |
    target/debug/examples/inspect /dev/stdin |
    grep -E '  11  copyist|Objective 100'
done
```

At tick 11 the first copyist expects an eight-tick journey to
anchor 2. They choose anchor 3 and meet objective 100 at tick 14.
The second expects three ticks to anchor 2 and chooses it. The
world schedules arrival at 19 and objective 100 expires. In the
timeline, `estimates` describes personal knowledge and `scheduled
arrival` comes from the actual route.

### When a person is already there

Handing a role to a player pauses pending reactions. If a credible report
arrives during a journey and the player gives the role back, the person
can use that memory at the first free decision. A later successful player
order or an explicit choice to stay consumes the pending reaction. The
agent still checks the current support before acting.

A location goal can complete without a new arrival. The next goal may
then become eligible on the following tick. For a return obligation, set
`offer.goal` to the corresponding private goal ID, as in the
[manuscript](../crates/osage-scenario/tests/data/verse.json). Only
acceptance settles that obligation. In the [contact control](../crates/osage-scenario/tests/commitments.rs)
the carrier offers at tick 5 and keeps the manuscript until tick 6.
Either person can leave first. Just visiting the lender on another
errand cannot trigger a return. Omitting `goal` retains a single
attempt at arrival.

### Wait for a late recipient

In the [workshop control](../crates/osage-scenario/tests/data/verse.json)
the listener brings a borrowed manuscript to desk 4 at tick 5.
Suppose the lender enters at 6. The obligation closes at 7. A
carrier willing to wait one more tick can still return the copy.

Set `offer.goal` and add `offer.wait_for_recipient` with the
evidence for staying. The goal's existing `before` is the first
tick that is too late. Keep the willingness to wait separate from
the recipient's willingness to accept. Only the latter belongs in
`agreements`. To try both decisions locally, run this Bash example
with jq from the repository root.

```sh
cargo build --locked -p osage-scenario --example inspect
for wait in false true; do
  jq --argjson wait "$wait" '
    .revision = "first-meeting/1"
    | .space.people[4].enters = 6
    | .agreements[0].start = 6
    | .history.assertions += [(.history.assertions[0] +
        {id:11, subject:10, property:"meeting",
         value:"Stay for the lender until the return is due"})]
    | .objectives = [{id:9, start:0, end:7, after:[], actor:50,
                      recipient:10, object:77, place:4, verb:3}]
    | if $wait then .cast[0].offer.wait_for_recipient = {evidence:[11]} else . end
  ' crates/osage-scenario/tests/data/verse.json |
    target/debug/examples/inspect /dev/stdin |
    grep -E 'waits for|NoRecipient|event [0-9]+ ·|Objective 9'
done
```

Both versions arrive at 5. The first records `NoRecipient`
and the objective expires. In the second the listener waits.
The offer and acceptance occur in successive phases of tick 6.
The author's [record](../knowledge/algorithms/recipient-wait.md)
ties the offer to the wait, the original trip and the evidence
for both decisions. The listener never receives the entry time.

By default the carrier keeps listening and puts other travel
on hold until contact. A player can leave by starting a new trip. A rejected
order preserves the wait. First contact starts the ordinary
offer rules. A later departure can break contact before consent.
In the [competing errand test](../crates/osage-scenario/tests/rendezvous.rs)
a report arrives at 7. An uncommitted listener finishes the
second errand at 9. A listener waiting through 11 finishes
it at 14 if it remains open and misses it if it closes at 10.

### Decide when to stop waiting

Suppose the listener learns at tick 7 which desk to consult. The
consultation matters more to the listener than returning the copy.
Both errands close at 12 and the walk takes two ticks. The listener
can afford to stay through tick 8. Leaving at 9 still allows arrival
at 11. The listener has no way to know when the lender will appear.

Set `offer.wait_for_recipient.protect_higher_priority` to `true`
to try this [personal decision rule](../knowledge/algorithms/priority-wait.md).
The waiting policy's evidence should cover the exception too.
It applies both before the offer and while awaiting consent.
Try the two policies with the same invented workshop and reports.

```sh
cargo build --locked -p osage-scenario --example inspect
for protect in false true; do
  jq --argjson protect "$protect" '
    .revision = "two-duties/1"
    | .duration = 18
    | .space.people[].leaves = 18
    | .space.links[].closes = 18
    | .space.links += [(.space.links[0] + {id:5,from:4,to:2})]
    | .space.people[4].enters = 10
    | .agreements[0] += {start:10,end:12}
    | .signals = [.signals[0] + {delay:6}]
    | .cast[0].goals[].before = 12
    | .history.assertions += [(.history.assertions[0] + {
        id:11,subject:10,property:"waiting policy",
        value:"Compare a fixed wait and a last departure"
      })]
    | .cast[0].offer.wait_for_recipient = {
        evidence:[11],protect_higher_priority:$protect
      }
    | .objectives = [
        {id:9,start:0,end:12,after:[],actor:50,recipient:10,object:77,place:4,verb:3},
        {id:10,start:7,end:12,after:[],actor:10,place:2,verb:1}
      ]
  ' crates/osage-scenario/tests/data/verse.json |
    target/debug/examples/inspect /dev/stdin |
    grep -E 'risks missing|event [0-9]+ ·|Objective (9|10) '
done
```

With a fixed wait, the listener returns the copy at 10 and misses
the consultation. With the exception, the author sees
`listener risks missing goal 1` at 9. The listener leaves with
the copy and finishes the consultation at 11. Change both the
lender's entry and consent to 8. Now both policies complete both
errands. Entry at 9 would be too late for the exception because
the decision precedes contact on that tick.

A report about to expire can also bring departure forward if the
listener would lose support for the destination. A replacement
received in time can prevent that. The author sees `Evidence`
for this case and `Deadline` for the time limit. Check whether
the trip was granted. A refused trip preserves the meeting and
the real journey can take longer than expected.

### Choose an errand after an appointment

Suppose a listener has promised to return a manuscript before
tick 8. After returning it, the listener plans to consult a reader
at desk 2. If the appointment passes with the copy still in hand,
the listener plans to leave it for safekeeping at desk 3. Here
the second errand models reaching that desk only. This exercise
makes no claim about a historical person.

Add `contingencies` to the cast member. Each rule links a later
personal `goal` to the same person's earlier goal named by
`after`. Choose `when` as `met` or `missed`. Support the rule with
evidence for the person's intention. All IDs here belong to the
person's agenda. Mission objectives have their own IDs and windows.

The following Bash example uses the same [workshop](../crates/osage-scenario/tests/data/verse.json)
twice. The listener already knows the lender's desk. The two
response tables map that memory to different destinations.

```sh
cargo build --locked -p osage-scenario --example inspect
for consent in 7 8; do
  jq --argjson consent "$consent" '
    .revision = "after-the-appointment/1"
    | .duration = 16
    | .space.people[].leaves = 16
    | .space.links[].closes = 16
    | .space.links += [
        (.space.links[0] + {id:6,from:4,to:2}),
        (.space.links[0] + {id:7,from:4,to:3})
      ]
    | .signals = []
    | .agreements[0] += {start:$consent,end:16}
    | .history.assertions += [(.history.assertions[0] + {
        id:11,subject:10,property:"next errand",
        value:"Wait for the lender, then visit desk 2 if the copy was returned or desk 3 otherwise"
      })]
    | .cast[0] |= (
        (.goals[1] + {before:8}) as $appointment
        | .goals = [$appointment] + ([2,3] | map(. as $dest |
            $appointment + {id:($dest + 10),priority:12,opens:0,before:15,
                            targets:[{value:4,target:$dest}]}))
        | .offer.wait_for_recipient = {evidence:[11]}
        | .contingencies = [
            {goal:12,after:2,when:"met",evidence:[11]},
            {goal:13,after:2,when:"missed",evidence:[11]}
          ]
      )
  ' crates/osage-scenario/tests/data/verse.json |
    target/debug/examples/inspect /dev/stdin |
    grep -E 'personal goal|event [0-9]+ ·'
done
```

| Consent begins | Personal result at the end of 7 | Next departure | Arrival at 10 |
|---:|---|---:|---|
| 7 | Goal 2 met, copy transferred | 8 | Desk 2 for goal 12 |
| 8 | Goal 2 missed, copy retained | 8 | Desk 3 for goal 13 |

Both visits start at desk 4 with an offer at 5. Acceptance on
the last eligible tick counts. An offer alone cannot complete a
return. The other intention stays inactive. An activated goal
still needs its own support, opening, time budget and route.
The person may instead choose a more important eligible goal.

For every goal participating in a [contingency](../knowledge/algorithms/personal-contingencies.md)
or an [outcome memory](#report-the-result-of-an-errand),
`before` also limits actual completion. A simple visit counts
on arrival or on a supported choice at the current place. A free
trip carries no commitment. A late trip still moves the person
and can inform later travel estimates. It cannot change a missed
appointment. A temporary refusal alone does not close a goal.
For other location goals, `before` still limits the estimated
finish and a later arrival can retire the goal.

One condition can release several goals. Give each child a single
condition and leave at least one possible decision tick after
its parent. The compiler rejects cycles and impossible release
times. If actual success comes too late for a particular child,
that child remains inactive. To inspect the outcome use
`State::goal_outcome` or ask `explain` for `Cause::GoalResult`.
Only the author receives this audit.

### Report the result of an errand

A reader wants to know whether a manuscript went back in time.
The carrier needs directions first. If that first message goes
missing, the carrier can still tell the reader about the missed
deadline. The reader chooses a different desk only after hearing
the answer. The times, vocabulary and intentions are invented.

Add an [outcome memory](../knowledge/algorithms/outcome-memories.md)
to the carrier. Its `id` must be a fresh observation ID. The
`goal` belongs to this person and can stand alone. Supply one
`topic`, a `revision`, values for `met` and `missed` and the
assertions justifying this interpretation. The actor must trust
their own perceptions. The result is a self-attributed claim,
subject to the usual revision and disagreement rules. A miss
means the commitment expired. It says nothing about the cause.

The command below compares two runs of a single package. Only
the second run loses the directions sent at tick 1. The radius
of three metres is an explicit communication assumption.

```sh
cargo build --locked -p osage-scenario --example inspect
jq '
  .revision = "a-lost-direction/1"
  | .brief.intent = "Tell a reader whether a copy went back in time."
  | .duration = 16
  | .space.people[].leaves = 16
  | .space.links[].closes = 16
  | .agreements[0] += {start:7,end:16}
  | .history.assertions += [(.history.assertions[0] + {
      id:11,subject:10,property:"delivery report",
      value:"Wait for the lender. Report 71 for a timely return or 72 for a miss. The reader chooses desk 2 or 3 respectively."
    })]
  | .memories[2].observation += {source:30,recipient:30}
  | .cast[0] |= (
      .goals = [(.goals[1] + {before:8})]
      | .offer.wait_for_recipient = {evidence:[11]}
      | .outcome_memories = [
          {goal:2,id:101,topic:52,revision:1,met:71,missed:72,evidence:[11]}
        ]
    )
  | .cast[1] |= (
      .mobile = true
      | .policy.trusted += [10]
      | .goals = [{id:61,topic:52,opens:0,before:16,priority:1,
          estimated_ticks:2,evidence:[11],
          targets:[{value:71,target:2},{value:72,target:3}]}]
    )
  | .signals = [
      (.signals[1] + {topic:51}),
      (.signals[0] + {id:102,source:10,recipient:20,topic:52,
        dispatch:8,delay:2,medium:{kind:"radius",cm:300},evidence:[11]})
    ]
' crates/osage-scenario/tests/data/verse.json |
  target/debug/examples/inspect /dev/stdin 1 '{"changes":[{"signal":5,"adjustment":{"kind":"miss"}}]}' |
  grep -E 'personal memory|event [0-9]+ · first reader|First changed perception'
```

| Tick | Directions received | Directions lost |
|---|---|---|
| 2 | Carrier learns that the lender is at desk 4 | No destination known |
| 7 | Acceptance creates account 71 | Expiry creates account 72 |
| 8 | Carrier reports 71 | Carrier reports 72 |
| 10 | Reader hears 71 and leaves | Reader hears 72 and leaves |
| 12 | Reader reaches desk 2 | Reader reaches desk 3 |

The carrier's controller sees the admitted claim in the current
accounts after tick 7. A personal memory adds no sound or sight.
A scheduled report that relies on it waits for the player's
decision or release of control, subject to the original closing time.
A listener can still miss the message or interpret it differently.
An author can trace `Cause::Observation(101)` to the personal
result and follow the listener's report through
`Cause::Dispatch(102)`. Compare `first_feedback` for the private
record and `first_perceptions` for the two roles' external inputs.

### Let the player answer or stay silent

Take the lookout in the [sighting exercise](../crates/osage-scenario/tests/data/sighting.json).
Let the listener ask about topic 50. At tick 1 the lookout hears
the question and sees anchor 3. Take control at tick 2. First
keep quiet until the end. Then replay that history with just one
new choice at tick 5. Both branches retain player control. The
first command also prints the original automatic run.

```sh
cargo build --locked -p osage-scenario --example inspect
work=$(mktemp -d)
jq '
  .cast[0] += {playable:true,mobile:true}
  | .signals[0] += {
      before:7,
      inquiry:{wait:false,opens:0,delay:1,medium:{kind:"radius",cm:400},evidence:[10]}
    }
' crates/osage-scenario/tests/data/sighting.json > "$work/lookout.json"
inspect=target/debug/examples/inspect
"$inspect" --save "$work/quiet" "$work/lookout.json" 2 \
  '{"control":[{"actor":10,"manual":true}]}' --resubmit
"$inspect" --load "$work/quiet" --save "$work/answer" "$work/lookout.json" 5 \
  '{"statements":[{"actor":10,"recipient":20,"topic":50,"value":3}]}' --resubmit
```

The two controlled histories share five commits. The listener
first sees a difference at tick 7, two ticks after the choice.
The listener learns the lookout's claim through the original
channel. No mission objective changes in this exercise. Inspect
`$work/quiet` and `$work/answer` as private histories.

A statement names a recipient, a topic and the exact value the
speaker believes. In a trusted frame also name the actor. A player
uses their current assignment instead. Movement, asking and
telling share one action per actor in a tick. For a deliberate
answer the question must have arrived in an earlier tick.
Keep the closing time in mind
when authoring the window. An immediate automatic answer can fit
where a player has no time to react. A new conflicting observation
can still invalidate a choice. If the meaning stays the same, an
author can distinguish the evidence at the choice
(`Cause::Statement`) from the evidence at transmission
(`Cause::Dispatch`).

In the preceding errand, a controller who already sees 71 in
their account on topic 52 can use the same mechanism to tell
person 20 at tick 8. The [controlled trials](../knowledge/algorithms/player-statements.md)
compare voluntary disclosure, silence and automatic transmission.

### Ask another player and act on the reply

Two players keep their roles for the entire workshop exercise.
The listener needs a desk for commitment 1 and has no account on
topic 50. The second reader knows 702. The author supplies the
possible exchange, the window, the meanings and a physical route.
The participants decide whether to use them.

```sh
cargo build --locked -p osage-scenario --example inspect
work=$(mktemp -d)
jq '
  .cast[0] |= (
    .playable = true
    | .goals = [(.goals[0] + {opens:0,before:8})]
    | del(.offer)
  )
  | .agreements = []
  | .cast[2] += {playable:true,mobile:true}
  | .signals = [(.signals[1] + {
      dispatch:2,before:5,
      inquiry:{wait:false,opens:1,delay:1,medium:{kind:"together"},
               goal:1,evidence:[10]}
    })]
' crates/osage-scenario/tests/data/verse.json > "$work/desks.json"
inspect=target/debug/examples/inspect
"$inspect" --save "$work/quiet" "$work/desks.json" 0 \
  '{"control":[{"actor":10,"manual":true},{"actor":30,"manual":true}]}' --resubmit
"$inspect" --load "$work/quiet" --save "$work/asked" "$work/desks.json" 1 \
  '{"asks":[{"actor":10,"recipient":30,"topic":50,"commitment":1}]}' --resubmit
"$inspect" --load "$work/asked" --save "$work/answered" "$work/desks.json" 3 \
  '{"statements":[{"actor":30,"recipient":10,"topic":50,"value":702}]}' --resubmit
"$inspect" --load "$work/answered" --save "$work/walk" "$work/desks.json" 5 \
  '{"orders":[{"actor":10,"target":3,"pursue":1}]}' --resubmit
"$inspect" --load "$work/walk" "$work/desks.json" 1 '{}' --resubmit
```

Each saved history adds one choice to the previous run. The last
command removes the question from the completed history and checks
the remaining inputs again. The original history stays intact.

| Tick | With the question | With the question removed |
|---|---|---|
| 1 | Person 10 asks person 30 about topic 50 | Person 10 stays silent |
| 2 | Person 30 hears who asked and which topic | No question arrives |
| 3 | Person 30 chooses to report 702 | Same choice has no solicited channel |
| 4 | Person 10 receives the answer | Person 10 still lacks directions |
| 5 | Commitment 1 supports desk 3 | Pursuing it is refused |
| 7 | Person 10 arrives at desk 3 | No arrival |

A player can still choose ordinary travel without claiming to
pursue the commitment. In the [two-reader test](../crates/osage-server/src/scenario/tests/ask.rs)
the players use only their own pages. Changing the second reader's
account to 701 gives desk 2 with the same clock. A separate test
changes whom the player asks within a single package.

An `asks` entry contains a person and topic, with an optional
`commitment` key local to the asker. Match the return signal's
`source`, `topic` and `inquiry.goal` exactly. Leave out the key for
an inquiry without a goal. The speaker receives only the asker
and topic. A player can seek a missing or disputed answer or
the additional testimony a commitment needs. Check the need at
the last committed tick and after new information. Keep enough
time for the question, both players' decisions, the answer and
travel. A single input spends only one attempt. A later attempt
needs a fresh decision.

### Let a witness choose another account

Continue with `$work/desks.json` and `$inspect` from the preceding
exercise. Both histories give the second reader the same private
attribution, another poet (702). Suppose that reader is willing
to name Villon (701) when expecting a patron to hear. Give this
hypothesis its own invented assertion. It provides no historical
evidence for the attribution, the patron or the reader's motive.

```sh
jq '
  .history.assertions += [(.history.assertions[0] + {
    id:11, subject:30, property:"reported attribution",
    value:"A reader who believes the patron is listening may name Villon.",
    rationale:"Invented incentive. Topic 55 value 1 means the reader expects the patron to hear."
  })]
  | .signals[0].alternative = {
      believed:702, said:701, motive:{topic:55,value:1}, evidence:[11]
    }
  | .memories += [{
      observation:{id:101,recipient:30,source:30,topic:55,value:1,
                   revision:1,observed:0,delivered:0},evidence:[11]
    }]
' "$work/desks.json" > "$work/accounts.json"
jq 'del(.memories[-1])' "$work/accounts.json" > "$work/unaware.json"
"$inspect" --save "$work/aware" "$work/accounts.json"
"$inspect" "$work/unaware.json"
"$inspect" --save "$work/roles" "$work/accounts.json" 0 \
  '{"control":[{"actor":10,"manual":true},{"actor":30,"manual":true}]}' --resubmit
"$inspect" --load "$work/roles" --save "$work/request" "$work/accounts.json" 1 \
  '{"asks":[{"actor":10,"recipient":30,"topic":50,"commitment":1}]}' --resubmit
"$inspect" --load "$work/request" --save "$work/answer" "$work/accounts.json" 3 \
  '{"contradictions":[{"actor":30,"recipient":10,"topic":50,"believed":702,"said":701}]}' --resubmit
"$inspect" --load "$work/answer" --save "$work/visit" "$work/accounts.json" 5 \
  '{"orders":[{"actor":10,"target":2,"pursue":1}]}' --resubmit
"$inspect" --load "$work/visit" "$work/accounts.json" 3 \
  '{"statements":[{"actor":30,"recipient":10,"topic":50,"value":702}]}' --resubmit
```

With the roles acting autonomously, run the two drafts before
comparing the player choices. Only the first draft gives person
30 the private expectation on topic 55. Both ask at tick 1,
answer at 2 and hear the answer at 3. With the expectation, the
listener goes to desk 2. Without it, the listener goes to desk 3.
Both arrive at tick 5. The speaker has no access to the patron's
actual presence, and neither run needs an actor playing the patron.

With both roles assigned, the speaker waits for a decision.
The player can keep silent, use an ordinary `statements` entry or
select the declared alternative. A player can answer starting
one tick after hearing the question. Here the answer at 3
supports desk 2 at tick 4 and the listener chooses it at 5.
In the last replay, the ordinary answer supports desk 3. The
existing instruction to pursue the goal at desk 2 now fails.
The player would need a new choice to pursue it at desk 3.

The optional `alternative` holds one distinct pair of values and
its supporting assertions. Omit `motive` to reserve it for a player.
A motive must concern a different topic. An expired or disputed
motive cannot trigger it. A changed belief invalidates a queued
choice. A missing form for the chosen value prevents transmission.
The author can distinguish a proposed report from one actually
sent. The listener receives only the ordinary communication.
See the [comparison and limitations](../knowledge/algorithms/alternative-reports.md).

### Check a report before answering

In the imaginary workshop, the first reader already has an opinion.
They require a second stated origin before passing the attribution
on. Use the same two readers, with the same opinion, and change
only whether the first reader hears a reply or identifies a new
origin. Build the `inspect` example as above. Run from the repository root.

```sh
work=$(mktemp -d)
inspect=target/debug/examples/inspect
jq '
  .history.assertions += [(.history.assertions[0] + {
    id:11, subject:20, property:"confidence",
    value:"Ask another reader before passing on an attribution"
  })]
  | .memories[1].observation.value = 701
  | .cast[0].goals = [(.cast[0].goals[0] + {opens:0,before:8})]
  | del(.cast[0].offer) | .agreements = []
  | .cast[1].policy.trusted += [30]
  | .cast[1].attributions = [
      {observation:1,stated_origin:101},
      {observation:5,stated_origin:102}
    ]
  | {opens:0,delay:1,medium:{kind:"together"},evidence:[10]} as $ask
  | .signals = [
      (.signals[0] + {before:6,inquiry:($ask + {goal:1}),
        confirmation:{minimum:2,consult:[5],evidence:[11]}}),
      (.signals[1] + {recipient:20,before:5,inquiry:$ask})
    ]
' crates/osage-scenario/tests/data/verse.json > "$work/check.json"
"$inspect" --save "$work/on-time" "$work/check.json"
"$inspect" --load "$work/on-time" --save "$work/lost" "$work/check.json" 1 \
  '{"changes":[{"signal":5,"adjustment":{"kind":"miss"}}]}'
jq '.cast[1].attributions[1].stated_origin = 101' "$work/check.json" > "$work/copy.json"
"$inspect" --save "$work/copy" "$work/copy.json"
```

| Tick | The second reader names a different origin |
| --- | --- |
| 0 | The listener asks reader 20 about the attribution. |
| 1 | Reader 20 hears the question and asks reader 30. The author sees `Withheld` with one of two required origins. |
| 2 | Reader 30 hears the request and replies. Reader 20 still waits. |
| 3 | Reader 20 accepts the second account and answers immediately. |
| 4 | The listener hears reader 20 and sets out for desk 2. |
| 6 | The listener reaches the desk. |

In the fork, the verification is lost. In the last draft the second
reader repeats the first origin. Only in that draft does the first
reader hear the repeated account. In both cases the listener gets
no answer and makes no trip. The original belief can remain intact.
The attribution and all three people's decisions are fictional.

The `confirmation` rule applies to one opportunity. Its `minimum`
counts distinct origins on the speaker's current evidence. Omit
`consult` to rely on evidence that arrives for other reasons.
Otherwise each entry reserves an inquiry about the same topic
for this speaker. Those inquiries become candidates after hearing
the original question. They share the normal limit of one attempt
per person per tick. While a player controls the speaker, these
automatic checks pause. The requirement still applies when the
player chooses what to say. A failed choice must be made again.
See [comparison and costs](../knowledge/algorithms/confirming-a-report.md).

### Cite a source at the time of speaking

In the same fictional workshop, reader 20 gives an attribution
directly to the listener and also to reader 30. A fourth person
can give reader 30 an independent account. Reader 30 repeats the
same words in both histories but prefers to cite the fourth person
if their testimony has arrived. Build `inspect` as above and run
the following from the repository root.

```sh
work=$(mktemp -d)
inspect=target/debug/examples/inspect
jq '
  def cite($from; $to): {origin:$from, cited_as:$to};
  def names($list): {names:$list,evidence:[10]};
  .agreements = [] | del(.cast[0].offer)
  | .cast[0].goals = [(.cast[0].goals[0] + {opens:0,before:8})]
  | .cast[0].requirements = [{goal:1,minimum:2}]
  | .cast[1].attributions = [{observation:1,stated_origin:201}]
  | .cast[2].policy.trusted = [20,40]
  | .space.people[3].enters = 0
  | .cast[3].policy.trusted = [40]
  | .cast[3].attributions = [{observation:2,stated_origin:401}]
  | .memories[1].observation += {recipient:40,source:40,value:701}
  | .signals[0] as $base
  | .signals = [
      ($base + {citation:names([cite(201;101)])}),
      ($base + {id:5,source:30,dispatch:3,
        citation:names([cite(304;102),cite(302;101)])}),
      ($base + {id:7,recipient:30,dispatch:0,
        citation:names([cite(201;302)])}),
      ($base + {id:8,source:40,recipient:30,permitted:["delay"],
        citation:names([cite(401;304)])})
    ]
' crates/osage-scenario/tests/data/verse.json > "$work/readers.json"
"$inspect" --save "$work/early" "$work/readers.json"
"$inspect" --load "$work/early" --save "$work/late" "$work/readers.json" 1 \
  '{"changes":[{"signal":8,"adjustment":{"kind":"delay","extra":2}}]}'
```

| What happened | First run | Reply delayed by two ticks |
| --- | --- | --- |
| Reader 30 hears reader 20 | Tick 1, origin 302 | Same |
| The listener hears reader 20 | Tick 2, origin 101 | Same |
| Reader 30 hears the fourth person | Tick 2, origin 304 | Tick 4, origin 304 |
| Reader 30 speaks to the listener | Tick 3, cites 304 as 102 | Tick 3, cites 302 as 101 |
| The listener hears reader 30 | Tick 4, second distinct origin | Tick 4, same origin again |
| Listener's decision | Goes to desk 2 and arrives at 6 | Waits and misses the deadline |

The local names 302 and 101 represent the same original account.
The listener uses 101 and 102. Neither person needs the other
person's internal vocabulary. The delay changes what reader 30
can cite at tick 3. By tick 4 reader 30 knows both accounts in
both runs. The message in flight still carries its original name.

Use `citation.names` in preference order. The first matching
`origin` on current support supplies the recipient's `cited_as`.
For a given pair of people, keep that translation consistent.
If a signal has such a rule, omit a fixed attribution for its
observation. An unsupported name, a deliberately different
statement or an uninterpreted sound cannot provide corroboration.
A mistaken interpretation can still carry the name. The author
remains responsible for which identities are distinguishable.
See the [comparison and costs](../knowledge/algorithms/citing-an-account.md).

On a supporting host, use `Reader::default().with_citations()`
in Rust or `new scenario.Reader({ citations: true })` in TypeScript.
Keep the option for the assignment. The declared name can appear
as `cited_origin` on admitted messages, understood speech and active
accounts. The ordinary reader continues to receive the previous
format. Changing the option requires a fresh assignment. A player
taking over sees the role's present knowledge and receives only
the new assignment's observations.

### Take over an obligation

The region world can call `ScenarioHost::briefing(session)` after an
assignment commits. The [briefing](../knowledge/algorithms/role-briefing.md)
shows the role's active statements grouped by topic and source. Each
open commitment lists its current response or a reason to wait and
the role's personal comparison counts. A different player's diary and
the author's evidence remain outside this view.

On a host supporting meetings, create a Rust reader with
`Reader::default().with_meetings()` or a browser reader with
`new scenario.Reader({ meetings: true })`. Keep that choice across
reads and retries for the whole assignment. The default omits
this extension for compatibility with earlier hosts and clients.

For the waiting policy above, `current.meeting` identifies the
carrier's goal, recipient and object while the meeting is active.
The `offered` flag changes from false to true on contact if
acceptance is still pending. If the recipient accepts at once,
the next situation may already show the object gone. Check
possessions and open commitments. An absent meeting alone cannot
prove success. To leave, request another destination. The
`waiting_since` field concerns only unstarted travel.

Use `host.order(action, target)` for a simple visit. Use
`host.pursue(action, target, goal)` for a [deliberate commitment](../knowledge/algorithms/chosen-commitment.md).
The player can select a lower-priority goal. The authority rechecks the
response after admitting the next observations. A new disagreement can
cancel the trip. The original request never redirects the player to a
different target.

To reproduce the choice in the private inspector, save a new revision
of the manuscript control. Make the listener playable and let both
readers agree so that the automatic choice is to consult desk 2.
Let the lender accept returns from tick 6. These are assumptions of a
local control, never claims about the historical figures.

```sh
private=$(mktemp -d)
python3 - "$private/choice.json" <<'PY'
import json, sys
with open("crates/osage-scenario/tests/data/verse.json") as src:
    draft = json.load(src)
draft["revision"] = "manuscript-choice/1"
draft["cast"][0]["playable"] = True
draft["memories"][1]["observation"]["value"] = 701
draft["agreements"][0]["start"] = 6
with open(sys.argv[1], "x") as out:
    json.dump(draft, out)
PY
cargo run --locked -p osage-scenario --example inspect -- "$private/choice.json" 3 \
  '{"control":[{"actor":10,"manual":true}],"orders":[{"actor":10,"target":4,"pursue":2}]}' --resubmit
```

Omit `"pursue":2` and the preceding comma for a free visit. Both orders
reach desk 4 at tick 5. Only the deliberate return causes an offer and
acceptance at tick 6. This is an authorized simulation frame. A live
world checks the assignment and handles session requests separately.

### Inspect a recorded outcome

For a private explanation create `Audit::new(&run)`. The method
`explain(Cause::Objective(id))` follows a success to its witnesses,
decisions, reports and [positions](../knowledge/algorithms/position-audit.md).
The position lookup distinguishes `Phase::BeforeTravel` from
`Phase::AfterArrivals` at the same tick. In the
[meeting control](../crates/osage-scenario/tests/positions.rs)
the copyist arrives at 15. When the attendant reaches the same place
at 16, the copyist sees them and asks a question. The attendant's
position still follows from the journey during that observation.
The reply at 17 can refer to the committed arrival. No part of
either journey is added to the other person's perceptions.

After execution, `diagnose(&run, id)` inspects accepted events through
the last sealed tick. Use the same adapter revision that recorded the
run. Revision 3 records motion evidence. It rejects earlier private
archives and requires fresh review of older proposals. For the delayed score,
acceptance at tick 120
changes custody and falls outside the interval ending at 120.
A missed message can leave no acceptance at all. The absence of an
event does not reveal the person's motives. See the [diagnostic
contract](../knowledge/algorithms/objective-diagnosis.md).

## Five transfer controls

These inputs are deliberately small. They test reusable contracts.
None is a claim that the historical episode has been recreated.

| Case and input | Mechanism being tested | Falsifiable check |
| --- | --- | --- |
| [Samar](../crates/osage-scenario/tests/data/sighting.json) · [research](../research/16-place-time.md) | Dated alternatives, moving vessel, direct sight and delayed relay | A hidden target yields no report. A person below deck learns of a visible target at tick 4 or 7. A landing or encounter requires other spatial inputs. |
| [Versailles](../crates/osage-scenario/tests/data/score.json) | Route access, private information, custody and a deadline | A future shortcut is absent. Delivery at the cue changes custody and misses the objective. |
| [Villon](../crates/osage-scenario/tests/data/verse.json) · [research](../research/17-human-decisions.md) | Competing claims and private obligations | A disputed attribution leaves the return commitment available. A single attribution can direct research to another desk. The absent person remains ignorant. |
| [Witness near the crucifixion](../crates/osage-scenario/tests/data/witness.json) · [research](../research/17-human-decisions.md) | Distinct textual motifs and a fictional hearing threshold | The selected reading places the witness at 300 or 301 cm. At a 300 cm limit only the nearer position qualifies. Neither branch imposes a score or a theological conclusion. |
| [Alexander and Darius III](../crates/osage-scenario/tests/data/messenger.json) · [research](../research/18-mission-replay.md) | Different roots, year precision and causally independent actors | A checkpoint cannot move between Issus and Gaugamela. A delayed message changes one runner's arrival while a patrol retains its ordered actions. |

## Three different kinds of change

| Operation | Preserve | Recompute |
| --- | --- | --- |
| Change a reading, geometry or source revision | The source draft and all earlier packages | Resolve the new build and its private prelude. Verify every required reference again. |
| Delay a report or replace a player decision | The selected package and the exact prefix | Apply the authorized intervention once. Recompute the suffix without silently reusing subsequent human commands. |
| Lower rendering detail | The package, region clock, observations and decisions | Client-side presentation only. The prototype has no renderer. |

A restored cursor is read-only beyond the recorded end. To continue
from it, fork under a new ID with a reason and a new input. The original
run remains usable. In a region, the world owns admission and projection.
It selects a playable role for a session, decodes permitted destinations
and calls the host once per consecutive region tick. Replacing the
controller does not transfer another player's session or privileges.
For a live takeover, `cursor.fork_writer(new_id, reason)` preserves
the cut without issuing an order. Create a new `ScenarioHost` with that
writer and admit the replacement before stepping. Once the assignment
commits, `host.belief(session, topic)` returns the role's own current
understanding, excluding other actors' information and the author audit.
`host.stated_origins(session, topic)` counts only the disclosed origins
on the current belief. Leaving the role removes access. Each
world sets the possible channels, ordinary announcements and
permissions. A player can choose where to go, whom to ask and
whether to release a solicited reply or personal result.

For a role that presents the world intermittently, the host can
return [perceptions since the previous read](../knowledge/algorithms/role-perceptions.md).
Use `host.perceptions(session, None, ticks)` with a positive tick
budget. Keep the returned cursor after accepting the complete page.
Pass it back as `Some(&cursor)` next time. Even an empty page can
advance over silent ticks. If several readers are due, the world
can call `host.perception_pages` with their session-to-cursor map
and then deliver each result to its own session. Reset the cursor
on a change of controller and use the incoming role's briefing.
Neither call changes the authority timeline.

For a crowd speaking at once, use
[`host.perception_batch(session, cursor, ticks, events)`](../knowledge/algorithms/perception-batches.md).
The two positive limits bound the number of touched ticks and
addressed inputs. Use its own cursor. If `partial_tick()` is true,
more inputs from the final instant await this role. The adapter can
stage them before presenting a complete instant. Never issue an extra
decision within the tick, or transmit the private cursor. The next
read can change both limits. Use `more` to decide whether another
read is already useful.

For an author comparison use [`branch_at`](../knowledge/algorithms/branch-continuation.md).
Replace the complete group of inputs at a recorded tick. Both histories
stop at the same observed cut, even on a partial replay. The default
`Continuation::Autonomous` refuses to discard any later input or leave
an active player-controlled role without instructions. Append
`--resubmit` after the replacement frame in the inspector to request
`Continuation::Resubmit`. This asks what would happen if the same later
orders were reissued, including idle ticks. The authority rechecks each
one. It can refuse a trip that worked on the original timeline.

## Save locally and compare after restart

The [private history format](../knowledge/algorithms/scenario-archive.md)
records a cut, its immediate parent if present, nonempty input groups
and checks on recomputed receipts. Keep the approved source available
separately. The following three invocations run in separate processes.

```sh
private=$(mktemp -d)
source_file=crates/osage-scenario/tests/data/score.json
cargo run --locked -p osage-scenario --example inspect -- \
  --save "$private/original.json" "$source_file"
cargo run --locked -p osage-scenario --example inspect -- \
  --load "$private/original.json" --save "$private/late.json" \
  "$source_file" 39 '{"changes":[{"signal":3,"adjustment":{"kind":"delay","extra":10}}]}'
cargo run --locked -p osage-scenario --example inspect -- \
  --load "$private/late.json" "$source_file"
```

In the last run the score changes hands at tick 120 and objective
102 has expired. The original still succeeds at tick 110. A replay
cursor is sealed. A world operator supplies fresh IDs for persistent
branches. The inspector uses consecutive IDs for one local comparison.
It creates new files only, with owner-only permissions on Unix.
Archives include private choices. Their checksums detect accidental
changes and provide no sender authentication or confidentiality.
The host sets the resource limits. The example accepts at most 16 MiB
and 200,000 replay ticks. Recovery uses the same adapter revision and
starts from tick zero. It resumes no live sessions.

## Participate through the Rust SDK

A world can offer the [private role binding](../knowledge/modules/osage-scenario-client.md)
over the existing reliable v0 actions. The binding is optional. The
author's input package and run stay in the region. The participant
receives only their role's observations and current situation.

The [complete example](../crates/osage-server/src/scenario/tests/socket.rs)
runs two Rust SDK sessions against a loopback WebSocket gateway and a
Bevy region. The first is a player. The second is an observer that
repeats the player's requests, including the receipt and order.
Run the control without opening a game window.

```sh
cargo test --locked -p osage-server --lib scenario::tests::socket -- --nocapture
```

The same copyist has two possible appointments. A message arrives at
scenario tick 40. The player learns the destination from the message.
In one run the client polls on every tick. In another it reads just
before the message at 39 and then at 48. Both can still issue the
order for tick 49. The near appointment succeeds at 64. The far one
succeeds at 119, the last admissible instant. The test compares each
of 130 commits against direct execution in both versions. The observer
gets a refusal on every request.

### React before the next routine read

A [watch](../knowledge/algorithms/role-watch.md) asks the region to
reply as soon as the participant receives new information. A change
in the role's own situation also counts. The simulated world keeps
running. The client can act even while the read is outstanding.

In the far appointment move the exclusive deadline from 120 to 112.
The client now sets out as soon as it learns the place. Travel takes
70 ticks. For the watch, a routine reply at tick 36 starts a new
interval of up to twelve ticks. The message interrupts that wait.

| Client | Learns the place | Sets out | Arrival | Outcome |
| --- | ---: | ---: | ---: | --- |
| Read every tick | 40 | 41 | 111 | Met |
| Read every nine ticks | 48 | 49 | 119 | Expired |
| Watch with a twelve-tick limit | 40 | 41 | 111 | Met |

The same socket test runs this control. Each client chooses only from
its own delivered message. The authority matches a direct run with the
same orders in all cases. These ticks measure simulated decision time
with controlled input cutoffs. A real network and the player's display
can introduce further delays.

### Measure the time to act on an independent clock

The [paced socket control](../crates/osage-server/src/scenario/tests/socket/realtime.rs)
runs the same short deadline over loopback without waiting for the
client between region updates. The region keeps absolute 30 Hz
deadlines. The scenario runs at 7 Hz. The SDK schedules its reads from
the first page it receives. The watch renews immediately. The client
chooses as soon as the cue reaches it.

```sh
cargo test --release --locked -p osage-server --lib \
  scenario::tests::socket::realtime::live_reader_and_region_use_independent_clocks \
  -- --ignored --nocapture --test-threads=1
```

This optional control takes about 55 seconds. It records the cue
commit, receipt at the SDK, command commit and acknowledgement at the
SDK. The region and client join their timestamps after each run.
The reference uses the actual order time, so scheduler noise can
change the measured outcome without changing the correctness test.
See [measurements and limitations](../knowledge/algorithms/role-watch.md).
Human reaction time, the display and a remote network are outside
this measurement.

### Connect a world

Return `osage_server::scenario::channel::ACTIONS` from the world's
`actions()` or include the supported action names in its list. Install a
`ScenarioHost` with the region's tick rate. In `RegionSet::World`
process joins and departures and assign only authorized human players.
Use the following exchange in the system that owns scenario time.
Here the world permits the copyist to choose either desk.

```rust
use osage_server::scenario::channel::Limits;
use std::num::NonZeroUsize;

let limits = Limits {
    ticks: NonZeroUsize::new(12).unwrap(),
    observations: NonZeroUsize::new(2).unwrap(),
};
let outgoing = host.exchange(&tick, actions.read(), limits, |person, _action, choice| {
    person == 10 && matches!(choice.destination, 2 | 3)
})?;
replies.write_batch(outgoing);
```

Call on every update, including empty input. The exchange includes one
step of the host. It checks choices before the
step and serves reads from the committed state afterward. Reserve this
path for all participant orders. The world still authorizes locations,
selects roles and controls any separate scene replication. Publishing
private state in a replicated component would bypass this separation.

Ordinary `exchange` rejects speech. To authorize answers by the
lookout use the following call in its place. The two callbacks
are independent. Here the world allows the lookout to share a
claim on one topic with the listener. The host checks both the
seat and the actual belief.

```rust
let outgoing = host.exchange_with_speech(
    &tick,
    actions.read(),
    limits,
    |_, _, _| false,
    |person, _action, claim| person == 10 && claim.recipient == 20 && claim.topic == 50,
)?;
replies.write_batch(outgoing);
```

Base permissions on information the role may know. Checking
a hidden listener position here would disclose it through the
response. The simulation tests actual contact at dispatch.

Both preceding adapters decline player questions and alternative
reports. Use `exchange_with_policy` to decide separately for each. For
the two players in the workshop use this rule in place of
either previous exchange. The server checks the assignment
before calling the rule, including on retries.

```rust
use osage_server::scenario::channel::PlayerCommand;

let outgoing = host.exchange_with_policy(
    &tick,
    actions.read(),
    limits,
    |person, _action, command| match command {
        PlayerCommand::Ask(q) => {
            person == 10 && q.recipient == 30 && q.topic == 50 && q.commitment == Some(1)
        }
        PlayerCommand::Tell(c) => person == 30 && c.recipient == 10 && c.topic == 50,
        PlayerCommand::Contradict(c) => {
            person == 30 && c.recipient == 10 && c.topic == 50
                && c.believed == 702 && c.said == 701
        }
        PlayerCommand::Choose(c) => person == 10 && matches!(c.destination, 2 | 3),
    },
)?;
replies.write_batch(outgoing);
```

The last policy allows the witness to try the pair 702 and 701.
The [witness exercise](#let-a-witness-choose-another-account)
also authorizes that pair on a specific opportunity. Use
`PlayerCommand::Contradict(_) => false` where no such action
should be available. Existing exhaustive matches must handle
this new variant. Existing JSON drafts need no change.

### Read and choose

Use one `osage_scenario_client::Reader` per assignment. Wrap each
request in `osage_sdk::v0::client_message::Message::ActionRequest`
and send it through the session. Reserve distinct request IDs across
the session. Route other messages through the usual SDK handlers.

* Call `reader.poll(id)`. Once the matching result arrives, call
  `reader.accept(id, &result)`. Apply its observations in order. Even
  when this vector is empty, keep polling until `current` is present.
  A completed read acknowledges the previous page on the next poll.
  A retry before acceptance asks for the same bytes.
* For live changes use `reader.watch(id)` in place of `poll`. Reissue
  after accepting a page until `reader.finished()`. Keep a single read
  outstanding. The first page and any backlog return immediately. The
  tick limit bounds silence after catch-up. Keep servicing the SDK loop
  independently of rendering. A retry of the same pending request
  keeps the original deadline.
* Choose a permitted destination with `reader.choose(id, choice)`.
  To pursue the role's own advice set `commitment` to its local key.
  To replace a wait supply `replace_since` from the current view.
  The order result describes admission. Subsequent observations and
  possession changes can still change the outcome.
* To seek an answer, use `reader.ask(id, question)` with
  `osage_scenario_client::Ask { recipient, topic, commitment }`.
  The TypeScript reader accepts bigint fields and an optional
  commitment. With `scenario.follow`, use `role.ask(question)`.
  Keep reading while waiting. The answer can come later or
  never arrive. Authorization covers the attempt alone.
* Where the world permits it, choose `reader.tell(id, claim)`
  with `osage_scenario_client::Tell { recipient, topic, value }`.
  Use the recipient allowed by the world and the topic and value
  from the player's own information. The TypeScript reader takes
  the same fields as `bigint`. The handle from `scenario.follow`
  offers `role.tell(claim)` and returns the request ID.
  A successful result acknowledges the attempt even without
  contact. Retry an uncertain request with its original ID
  and identical arguments. A later choice needs a fresh ID.
* If the world allows [another account](#let-a-witness-choose-another-account),
  use `reader.contradict(id, claim)` with
  `osage_scenario_client::Contradict { recipient, topic, believed, said }`.
  The TypeScript reader and `role.contradict(claim)` use the same
  fields as `bigint`. Check the role's own current belief and use
  a world-approved alternative. The assignment supplies the actor.
  An acknowledgement covers the attempt alone.
* On release clear the reader, private display and pending requests.
  The next occupant may inherit the character's beliefs, possessions
  and obligations. Their stream begins at their own assignment.

The [delivery comparison](../knowledge/algorithms/role-delivery.md)
measures successful read payloads. A page is limited to 64 KiB.
On overflow the host tries a smaller prefix from the same receipt.
The current briefing must fit in one reply. It can follow the last
observations on a separate page. If it cannot fit by itself, the
request fails and the last successful receipt remains usable. The host
retains one encoded page and the latest complete situation for change
detection when caught up.

Both readers retain unfinished simultaneous observations. To bound
that storage, use `Reader::with_max_observations_per_tick(n)` in Rust
or `new scenario.Reader({ maxObservationsPerTick: n })` in TypeScript.
The same options object can be passed as the fifth argument of
`scenario.follow`. Rejection leaves the entire page unacknowledged.
Repeating a request can return the same cached page, so the browser
subscription stops on rejection. The default has no per-tick limit.
A slower reader must still meet the mission's
[information deadline](#how-much-delay-can-the-player-tolerate).

## Participate through the TypeScript SDK

Use the [browser participant](../knowledge/modules/browser-participant.md)
with a session that the host has assigned. Keep one allocator for all
action IDs in that session. The example uses a prompt on the page and
a separate handler for the result of an order.

```ts
import { scenario, v0 } from "@osage/sdk";

let sequence = 0n;
const orders = new Set<bigint>();
const off = session.onMessage(({ message }) => {
  if (message.case !== "actionResult") return;
  const { requestId, status } = message.value;
  if (orders.delete(requestId)) showAdmission(requestId, status === v0.ActionStatus.OK);
});
const role = scenario.follow(session, () => ++sequence, (page, finished) => {
  for (const observation of page.observations) showObservation(observation);
  if (page.current) showSituation(page.current);
  if (finished) disableControls();
}, showFailure);

function onDestination(destination: bigint) {
  orders.add(role.choose({ destination }));
}
function release() {
  role.stop();
  off();
  orders.clear();
  clearPrivateDisplay();
}
session.closed().then(release);
```

The display functions belong to the client. Call `release` on a
handover too. Continue the ID sequence for the next occupant. A
subscription renews immediately after each synchronous callback.
Keep costly drawing out of these handlers. The reader needs JSON
reviver source support to decode all 64 bits of a world identifier.

Use [LatestFrame](../knowledge/algorithms/latest-frame.md) for a
dedicated scene worker that accepts complete visual snapshots. Give
the worker its own message channel. Return the serial after each draw.
Only the next waiting snapshot can be replaced. Keep commands,
transient cues and incremental component updates out of this queue.

```ts
import { LatestFrame } from "@osage/sdk";

const frames = new LatestFrame<Float32Array>((snapshot, serial) => {
  worker.postMessage({ snapshot, serial }, [snapshot.buffer]);
});
worker.onmessage = ({ data }) => frames.complete(data.serial);
```

Submit a new, independently owned array with `frames.submit(snapshot)`.
Never edit or reuse a submitted buffer. On disposal close the queue,
terminate the worker and discard its canvas.

### Compare drawing and control under load

Run the [headless browser test](../packages/sdk-ts/test/browser/client.mjs)
with installed workspace dependencies and Chromium. It creates a
temporary profile per run and uses a software canvas on loopback.
Set `OSAGE_BROWSER_MEMORY=1` on Linux for process memory samples.

```sh
npm run build -w @osage/sdk
npm test -w @osage/sdk
cargo test --release --locked -p osage-server --lib \
  scenario::tests::socket::realtime::browser_controls_during_a_slow_draw \
  -- --ignored --nocapture --test-threads=1
```

The four sessions take about 86 seconds here. The page draws synthetic
positions for 512 markers and receives one character's personal stream.
A deliberate 950 ms stall overlaps the message. A scripted button
press uses only the delivered destination on the next page animation
callback. The terminal watch closes the session. The region checks
each commit against direct execution with the actual order. Wall-clock
noise can change whether a command reaches the next tick. Keep this
test separate from deterministic checks.

The follow-up [walking crowd](../knowledge/oracles/walking-crowd.md)
replaces the fixed stall with 512 animated skeletons. Compare the
live joint player, uniform pose sampling and two error limits. The
WebGL2 controls add independently skinned meshes, grouped surfaces
and a fixed-view representation for distant people. A further control
moves the observer and adjusts the number of full meshes from completed
worker draws. It retains all 512 visual roots. Each case uses
the same addressed message and the same mission deadline. These
people provide rendering load for one participant. The separate
[shared wake test](../knowledge/algorithms/role-watch.md) measures
512 assigned listeners.

The [regional variant](../knowledge/oracles/walking-crowd.md#regional-poses-and-first-use)
sends 512 public walking transforms on the same connection as the
participant's private stream. Use `WalkingPoses` to consume accepted
updates before replacing frames in the display queue. The client
has no local schedule for the server's stop and restart. The region
checks the position and phase of a submitted instance at both tiers.
These moving bodies follow the test paths. No observer learns
another participant's private destination through this mechanism.

### Let a role's decision move a body

The [population comparison](../knowledge/oracles/walking-crowd.md#following-an-account-through-a-walking-body)
connects the same scenario host to public body placement. In two
readings of the same synthetic space a guide starts with different
information. The same listener receives the report, chooses a
destination and follows that route through an intermediate wait.
The renderer learns only the body's current public transform. The
other 511 walkers each decide from their own sight. One connected
participant still needs to act on a separate private message.

On the trusted side, authorize the audience, role and representation.
Use [the position query](../knowledge/algorithms/scenario-bodies.md)
after a commit. For a faster region, create a track once per actor
and continuous visibility grant. In this example the drawing uses
east, north and up. The visual world uses east, up and south.

```rust
// While creating the visual replica for an authorized audience.
let mut track = host.body_track(actor, origin_cm);

// After each host step, while the grant remains active.
let position = track.sample(&host, |link| visible_links.contains(&link))
    .map(|[east, north, up]| Vec3::new(east as f32, up as f32, -north as f32));
```

Withhold the replica on `None`. Drop the track when the grant
ends. Only approve a link after inspecting its door course or
checking that a straight crossing is suitable. The host must sample
each step to preserve the turn in an offset opening.
Use a public replica number independent of the private role.
An optional [transform refresh](../knowledge/algorithms/transform-refresh.md)
can keep sparse updates inside a walker's gap limit. For a 7 Hz
authority on a 30 Hz region the track adds one authority tick.
The page's two-tick buffer then adds two region ticks, for a nominal
210 ms combined delay before network and drawing costs. Contact,
orders and deadlines continue to use the current authority tick.

### Lead a body through the selected room opening

The [doorway comparison](../knowledge/algorithms/doorway-paths.md#oracle)
uses the two-room library. Selecting 1900 produces a closed wall.
Selecting 1901 adds two directions of travel. Change the door's
`span_cm` in the later plan from `[150, 250]` to `[310, 390]`.
From room 1 the observer loses direct sight of room 2. A player
holding the right pass can still choose that room. The automatic
relay that needs the sighting no longer gets it.

Inspect `draft.preview(2)?.door_paths` and the compiled program's
`door_paths()`. On link 11 a four-tick crossing now reaches
`[300, 350, 160]` cm two ticks after departure. Contact is possible
only at arrival. Compare two reviews with `changes_to`. The
`door_paths` field identifies edits to the derived courses even
when `links` and earliest arrivals remain unchanged. Consult the
link's own assertion IDs in `dependencies()`.

The default course describes a point. Choose enough time for
the actual travel. Check additional obstacles independently.
A blocked one-tick chord has no intermediate tick for a bend.
A withheld course hides the crossing. It does not withdraw a
logical permission or change a private decision.

### Give the same errand to someone carrying a load

Give a person or placement role a `size` object. The square base
and the standing height include the load. Both values are positive
integers in centimetres. The authored reference point for sight
remains independent. The layout supplies the available space.
For a manual link or anchor use `clearance` with the same fields.
A missing limit leaves the corresponding feature unrestricted.
Keep the measurement with the assertions supporting that person
or feature. Changing a load during the run is outside this model.

The compiler checks placement and every route step. If either
dimension equals its limit, the load touches a boundary and the
route fails. A narrow doorway can still admit a sight line. Inspect
`draft.preview(2)?.door_reports()` for the map and per-size courses.
`DoorPath::for_size` returns the course directly. Its two possible
turns carry elapsed ticks. The role and the viewer receive no
private route description. Keep each sample of the regional track.

Use the [four-room control](../crates/osage-scenario/tests/library.rs)
to separate knowledge from physical feasibility.

| Width | Heard at | Route from room 1 | Arrival | Deadline 9 | Deadline 17 |
| --- | ---: | --- | ---: | --- | --- |
| 60 cm | 4 | 1 → 2 | 8 | Met | Within window |
| 100 cm | 4 | 1 → 3 → 4 → 2 | 16 | Expired | Met |

Both people stand 185 cm tall in these alternative populations.
Only the direct opening is 100 cm wide. All three openings along
the detour are 120 cm wide. Restoring a saved turn requires the
same load as the original journey. A new measurement needs a new
approval. The [movement sweep](../knowledge/algorithms/loaded-doorways.md#oracle)
reports the remaining limits of drawing the load.

### Send two people through one opening

Give a generated door or a hand-authored directed link the
optional field `"passage":{"id":8,"capacity":1}`. All active
links using ID 8 share one slot. Both directions of a generated
door receive the same declaration. Reference the measurement or
assumption in the feature's evidence. Use the same ID across
different links only for an intentionally shared resource.
The limit must be positive and consistent in the selected plan.

Compare the [two-room orders](16-experience-library.md#change-traffic-without-changing-the-report).
The observer looks at tick 1. The interpreter passes on the
report and the runner hears it at 4. In one branch the player
also sends a visitor in the opposite direction at 4.

| Condition | Runner departs | Runner arrives | Objective before tick 9 |
| --- | ---: | ---: | --- |
| Runner alone | 4 | 8 | Met |
| Visitor, capacity two | 4 | 8 | Met |
| Visitor, capacity one | 8 | 12 | Expired |

The visitor has the lower actor ID. The reference authority
uses it to break the tie after both decisions. Network arrival
order and private beliefs cannot move another booking. An
accepted [change before departure](#when-a-passenger-changes-plans-on-the-quay)
can release space for later requests. A failed replacement
keeps the original booking. A released slot never moves another
accepted trip earlier. Waiting at an anchor needs no slot.

In a four-room variation the direct trip takes seven ticks.
After the visitor's crossing it would finish at 18. The runner
takes three other four-tick links and arrives at 16, meeting a
deadline of 17. The chosen destination and its supporting report
remain the same.

Inspect `Reconstruction::passage_reports` for the selected links
and `Attempt::conflicts` for the author's private explanation,
including considered alternatives. The role sees its own wait.
No booking list enters the player's perceptions. The existing
[body track](#let-a-roles-decision-move-a-body) follows the
accepted departure and arrival. This limit covers the entire
crossing. The room plan can separately reserve space for waiting.

A custom authority can obtain a fresh [calendar](../knowledge/algorithms/passage-capacity.md)
with `Program::traffic()` and choose its own order. Keep the
calendar with private run state. The reference adapter
[retires old holds](../knowledge/algorithms/booking-retirement.md)
before granting later requests. Placement probes, mandatory
trips and scope still describe each traveller independently.

### Keep the waiting people apart

Supply `layout.standing_gap_cm` in positive whole centimetres and
declare a [size](../knowledge/algorithms/load-clearance.md) for
everyone who can reach a room. Leave the field absent for the
original projection at the room anchor. The gap separates standing
squares. A moving square only needs to clear the others.

After scheduling and placement, [reserve a place](../knowledge/algorithms/standing-places.md)
for each possible resident in each reachable room, even if they
will arrive later or choose a different route. The pitch is the
widest eligible body there plus the gap. Aisles and an empty
perimeter lead to the door. If the population does not fit, the
author gets the room, capacity, pitch and demand. Check
`Reconstruction::door_reports` for usable courses and omissions.
An opening can permit travel while allowing too few ticks to draw
all the turns. In that case the body disappears during the crossing.

Use the same body track for travel, waiting and arrival. Cancelling
an order leaves everyone else's places alone. Observations,
proximity tests, agreements and mission events still use the
logical anchor. The drawing can reveal gaps in the population,
so keep the plan private and check the audience for each actor.
To reserve the entire aisle for one crossing at a time, give
every crossing using it the same capacity-one passage.

### Allow safe overlaps

Set `layout.separate_travellers` to true with the standing gap
and declared sizes above. The build now requires a drawable
course for each eligible traveller and door. Resolve any missing
turn time or inadequate clearance before running it.

The [admission check](../knowledge/algorithms/concurrent-crossings.md)
compares the moving squares through the whole step. A collision
can delay travel even with an otherwise empty passage. Two doors
can share an approach, so the check includes both. Opening hours
and capacity still apply after each delay. The next traveller may
take a detour. The individual travel estimates remain optimistic.

An editor can call `preview` and `review` without building tables
of conflicting departure times. Both still check that the required
courses can be drawn. Successful `compile` and `link` calls prepare
the tables before returning, so opening a run or admitting its first
traveller needs no such work. When using the spatial module alone,
call `Standing::prepare_traffic` during loading. Otherwise the first
`Traffic::with_standing` prepares the plan. Long paths in a large
crowd can take seconds to prepare. See the [measurements](../knowledge/algorithms/traffic-preparation.md#oracle).

In the private audit inspect the last excluded departure on each
evaluated link. The earlier booking, competing link and earliest
retry explain the delay. Earlier exclusions can involve different
people. A conservative result means that the swept areas of
longer spans overlapped. A more precise test might allow that
departure. The identified time is the start of the affected
interval, which can precede the instant of contact.

Use a continuous regional track for every visible traveller.
The host aligns their clocks even on straight legs. Additional
scenery and external links need their own checks.

### Give a traveller a walking speed

Use `door_speed_cm_s` on a person in `space.people` or a role
in `space.placement.roles`. Supply a positive integer in centimetres
per second. An author choosing 90 for one traveller should support
that assumption in the person's evidence. The engine supplies no
historical walking speed. Set `layout.standing_gap_cm` and the
sizes above. Choose `layout.separate_travellers` independently.

For this person each generated door's duration becomes a minimum.
The [pace calculation](../knowledge/algorithms/door-pace.md)
gives each straight leg enough whole ticks for its horizontal
length at the chosen speed. Increasing the scenario frequency
reduces the extra time from rounding. A long crossing can now
miss a short opening or a deadline. People without this field
keep the authored duration. Manual links have their own timing.
Neither a one-frame displacement nor a gait animation measures
the exact speed between waypoints.

When a paced role has a mandatory trip, the compiler first
reserves places for every eligible start. It checks slot choices
again at the actual speeds. Extra standing places can take floor
area even if the final assignment leaves them empty. Keep the
chosen plan with the cast across every branch. An approved
change to a speed requires a new build.

In Rust, call `Construction::populate_rooms(layout, ticks_per_second)`
after setting access restrictions. Keep the returned space and
standing plan together. `Space::crossing_ticks(actor, link)` gives
the duration before checking hours or reservations. Inspect the
private door report to compare a traveller's crossing time with
the original minimum. Check [the longer journeys](../knowledge/algorithms/departure-windows.md)
against the server's admission budget before using them at scale.

## Evidence and remaining work

```sh
cargo test --locked -p osage-history -p osage-world-build -p osage-minds \
  -p osage-mission -p osage-run -p osage-scenario -- --test-threads=4
cargo test --locked -p osage-server --lib scenario:: -- --test-threads=4
```

The [region tests](../crates/osage-server/src/scenario/tests.rs) compare
five clock ratios to direct simulation and exercise assignment, duplicate
requests and disconnects. The [design exit criteria](14-experience-compiler.md#delivery-sequence-and-exit-criteria)
remain broader. Five data controls use the reference adapter. A second
authority uses the same program contract in a headless integration
test. The interfaces remain experimental.
The region harness runs without sockets. The additional SDK control
uses loopback sockets and fixes the input cutoff for each order.
Surveyed landscape reconstruction, a free-form brief parser, distributed
checkpoints, a full graphical client for authored worlds and hardware
frame budgets remain open. The browser comparison exercises the SDK,
display scheduling and placement from private decisions using
illustrative geometry and scripted participant input.
