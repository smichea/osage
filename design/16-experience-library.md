<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Building several experiences from a shared library

Start from an author's question. Which parts of the world would have to
change to tell a different story at the same place? The [experience
compiler](14-experience-compiler.md) accepts both [complete drafts](15-authoring-prototype.md)
and [references to reusable products](../crates/osage-scenario/src/library.rs).
The author approves a specific interpretation. Cast members start with
only their own information. The consequences of their actions remain
open to simulation.

## Find a brief from a few words

To browse from a short question, start with an author's
[vocabulary guide](../crates/osage-scenario/tests/data/questions.json).
The [index](../knowledge/algorithms/question-cues.md) reports matched
phrases, source revisions and missing cues. To inspect an interpretation
give the draft explicitly. A question never names a file to load.

```sh
data=crates/osage-scenario/tests/data
cargo run --locked -p osage-scenario --example inspect -- \
  --ask "$data/questions.json" "L’arrivée de Lully à Versailles" "$data/score.json"
```

The previous reading approval is cleared. Evidence decisions stay
with their sources. The report shows the chosen assertion, rejected
IDs and rationale. In this example the common setting selects meeting
B (#12) over A (#11). Reading 1 retains a question about
the first visit. Reading 2 proposes an invented errand on a documented
occasion. Inspect the proposed task, beliefs, sources and limitations
before adopting it. A match does not establish that the task answers the
question. Names can also match under negation. A supplied draft
allows checks of [dates](#ask-for-a-date-or-a-range) and
[places or episodes](#ask-about-a-place-or-episode).

| Question in the guide's vocabulary | Draft in the same directory | What remains to decide |
| --- | --- | --- |
| Arrivée de Magellan à Samar | `sighting.json` | Separate the sighting from a landing and a later encounter. Only the shipboard exercise has the required map. |
| Arrivée de Lully à Versailles | `score.json` | A first visit remains undated. A copyist's errand is a different question. |
| Une journée avec François Villon | `verse.json` | Review a fictional attribution dispute and the decision to return a manuscript. |
| La crucifixion du Christ | `witness.json` | Inspect separate proximity and distance assumptions for an anonymous witness. |
| La bataille entre Alexandre le Grand et Darius | `messenger.json` | Inspect both Issus and Gaugamela. The map and the report are controls. |

For a new test, save an unselected proposal and its three editions.
Review both readings. The second command selects one in a new private
file, leaving the proposal unchanged. Neither command starts a run.

```sh
data=crates/osage-scenario/tests/data
private=$(mktemp -d)
question="La bataille entre Alexandre le Grand et Darius"
cargo run --locked -p osage-scenario --example inspect -- \
  --ask "$data/questions.json" "$question" "$data/messenger.json" \
  --review "$private/journey"
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$private/journey/library.json" \
  --choose "$private/journey/recipe.json" 1 "Test the Issus hypothesis first." "$private/issus.json"
```

This example uses the draft revision as the common namespace and
product name with edition 1. Editors can supply their own keys.
The proposal refers to a snapshot. Later changes to the draft do
not alter that copy. Editing an edition in the snapshot invalidates
approval. Check the printed names, documentary decisions, opening
beliefs, signals and time windows before choosing. For an intentional
one-step build, `--ask … DRAFT --choose ID REASON NEW_DIRECTORY`
selects over the current source with no earlier review to compare. The original sentence stays outside
the runtime package. Terminal history may retain the command.

### Ask for a date or a range

An author asks about the two commanders in 333 BCE. The following
review keeps both readings in the editor. Only Issus fits the year
requested. The second command records the author's explicit choice.
The date alone cannot establish what happened.

Build the inspector with `cargo build -p osage-scenario --example inspect`.
Then run from the repository root.

```sh
set -eu
data=crates/osage-scenario/tests/data
private=$(mktemp -d)
inspect=target/debug/examples/inspect
question="La bataille entre Alexandre le Grand et Darius en 333 av. J.-C."
"$inspect" --ask "$data/questions.json" "$question" "$data/messenger.json" \
  --review "$private/battle" > "$private/review.txt"
grep -E 'Requested date|Resolved ·|falls outside' "$private/review.txt"
"$inspect" --library "$private/battle/library.json" \
  --choose "$private/battle/recipe.json" 1 "Test Issus with a fictional messenger." \
  "$private/issus.json"
```

The inspector prints the source calendar and the requested period,
then explains each reading. Repeat with `entre 333 et 331 av. J.-C.`
in a fresh directory. Both exercises now pass the date check.

| Words added to a question | What the date check can establish |
| --- | --- |
| Magellan à Samar **du 16 au 18 mars 1521** | All three dates fit. The landing and meeting still lack a constructible site. |
| Lully à Versailles **avant le 8 mai 1664** | The festival evening falls outside the request. The first visit is still unresolved. |
| François Villon **le 11 février 1461** | The exercise date gives only the year. It partly overlaps the request. No specific day is assigned. |
| La crucifixion du Christ **en 30** | Both imagined witness positions use a fictional date in the requested year. This dates neither the event nor a witness. |
| Alexandre et Darius **après 333 avant notre ère** | The strict boundary excludes Issus. Gaugamela remains available for review. |

Use an absolute year, a full month name and year, a day with a named
month and year, or `YYYY-MM` and `YYYY-MM-DD`. For example,
`8 mai 1664`, `May 8, 1664` and `1664-05-08` identify the same civil
day in the supplied calendar. Bare years have at least four digits.
Use `en 30`, `30 CE` or `30 ap. J.-C.` for a short positive year.
Use a suffix like `333 BCE` or `333 av. J.-C.` for years before
the common era. Never enter a signed year or year zero in prose.
In the recipe, astronomical year −332 represents 333 BCE.

Use `avant`, `après`, `before` or `after` to exclude a boundary
period. Use `entre … et …`, `de … à …`, `between … and …` or
`from … to …` to include both endpoints. A shared era goes at the
end. Spell out both eras when crossing from BCE to CE. The short
`du 16 au 18 mars 1521` form shares the month and year.

With no draft the guide only looks up names. With a draft the
[date check](../knowledge/algorithms/question-dates.md) uses its
calendar and each reading's `when`, falling back to the setting's
date. It never consults today's clock. The proposal saves
`requested_date` with its input bindings. A changed window requires
a new review. The words of the question stay outside the run.
Older proposals preserve their original review. To apply a date
to one, reopen the source with the dated question and review the
new proposal.

This is a small grammar. It has no general understanding of which
event a date qualifies. Extra numbers, alternative dates and some
qualifiers can block recognition. Other phrasing may go undetected.
Check the printed interpretation. For several separate hypotheses,
different calendars or a new date requiring its own evidence, use
the structured planner with the appropriate setting.

### Ask about a place or episode

In the two-battle exercise, a date range may include both battles.
A place can distinguish them. Try this with the example built above.

```sh
data=crates/osage-scenario/tests/data
inspect=target/debug/examples/inspect
"$inspect" --ask "$data/questions.json" \
  "Alexandre et Darius à Issos entre 333 et 331 av. J.-C." "$data/messenger.json"
"$inspect" --ask "$data/questions.json" \
  "Le débarquement de Magellan à Homonhon" "$data/sighting.json"
```

The first review shows `Matching subjects · [Place(101)]` under Issus.
Both dates fit. Gaugamela fails the place check. In the second review,
only the landing cites assertion 2 and names place 102. Its map is
missing. The exercise at sea cannot stand in for the landing.

| Further questions for the same guide | Expected review |
| --- | --- |
| Alexandre et Darius à Gaugamèles en 333 av. J.-C. | One encounter fits the date, another the location. Neither can be selected. |
| Magellan à terre à Homonhon | Both the landing and the encounter qualify. Adding `le 17 mars 1521` leaves the landing. Both still lack a site. |
| Première visite de Lully à Versailles | The first visit is unresolved. The fictional errand cannot answer the question. |
| Une journée avec François Villon dans un atelier imaginaire | The review retains assertion 10 and its invented status. |
| La crucifixion du Christ selon Marc | The guide points to the distant observer exercise. The staging remains invented. |

To add a restriction, give a topic an optional `qualifiers` list.
These two entries belong to the battle topic.

```json
[
  {"name": "Issus", "aliases": ["Issos", "Issus", "Issós"], "target": {"place": 101}},
  {"name": "Gaugamela", "aliases": ["Gaugamèles", "Gaugameles", "Gaugamela"], "target": {"place": 102}}
]
```

Use a unique name within the topic and at least one spelling. Each
target refers to the topic's revision. Use `place` for the reading's
`place_id`, `evidence` for an assertion it explicitly cites, or
`reading` for the interpretation itself. A property of the surrounding
world alone cannot identify an episode. Check every mapping against
the source, including invented and unresolved material.

A phrase may also satisfy a required cue. Two qualifiers may share a
phrase, as with `à terre`. The [subject check](../knowledge/algorithms/question-subjects.md)
keeps both possibilities. Every word covered by qualifiers needs one
explanation within the same reading. In `rencontre à terre`, using
only `à terre` would leave `rencontre` unexplained.

Inspect the printed matches. Undeclared words can go unnoticed.
Use separate positive questions for alternatives or exclusions.
A matched reference alone cannot resolve the history or supply missing
geometry. Use the same review and choice commands as above. The
private recipe carries `requested_subjects` when needed. Changing
or removing it requires a fresh review. Reopen older drafts with
the new guide to apply its vocabulary.

## Start with one question

The [short request](../crates/osage-scenario/tests/data/request.json)
asks whether the same people can complete a relay across a changing
channel. The [catalogue](../crates/osage-scenario/tests/data/library.json)
already contains the drawings, people and task. The author supplies the
place ID, the calendar, the periods of interest and one version of each
product. The reference setting uses a fictional drawing. The procedure
also works with a catalogue of reviewed historical assertions.

```sh
data=crates/osage-scenario/tests/data
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$data/library.json" --plan "$data/request.json"
```

This first command performs static checks only. The plan retains every
date and any error preventing construction. It also shows which evidence,
places and paths change from the preceding usable reading. Numbers are
local to this request, in calendar order. Recheck them when the list
of dates changes. Approval requires a choice and a written reason.
The generated recipe includes checks on the reviewed reading, setting,
population and mission. Reusing an edition label for different inputs
requires a new review. This includes edits to unused samples within a
selected edition. Other library entries can change independently.
These checks detect local changes. They provide no authentication.

For an assertion contested only during one requested period, set
`decisions` in the request. For example, a hypothetical competitor to
claim 13 in 1902 can be resolved with the following field.

```json
"decisions": [
  {"period": {"year": 1902}, "choices": [{"selected": 13, "rationale": "Keep the first surface estimate."}]}
]
```

This example needs an actual conflict. The checked-in catalogue has
none for that claim. Keep shared decisions in the setting only when
they apply to every date. A bad local choice blocks its own reading.
A duplicate or unrequested period invalidates the question. Period
precision matters. A whole year cannot select an individual day.

A source may report that a drawing changed in July. If the query
falls on 15 July, the compiler may ask which drawing was in use.
Put `presence` next to `choices` in the relevant decision list. In
a hand-authored recipe it belongs to the reading. The following
request fragment applies to the fictional drawings in the
[site test](../crates/osage-scenario/tests/site_editions.rs).

```json
{
  "period": {"year":1902,"month":7,"day":15},
  "presence": [
    {"assertion":90, "period":{"year":1902,"month":7,"day":15},
     "present":true, "approved":true, "rationale":"Test a later replacement."},
    {"assertion":91, "period":{"year":1902,"month":7,"day":15},
     "present":false, "approved":true, "rationale":"Keep the first drawing for this visit."}
  ]
}
```

The claims in the test have independent bounds. For a second proposal
on the same day, invert both assumptions and explain the earlier
replacement. A single request still accepts distinct periods only.
Review both results with `changes_to`. Its `assumptions` field includes
exclusions and edits to a reason even when the chosen drawing is
unchanged. The reviewed recipe pins the typed decisions.

```sh
cargo test -p osage-scenario --test site_editions the_same_day -- --nocapture
```

Both readings keep the same people, objectives and travel times.
For drawing 90 the marker is within sight and the report arrives at
tick 8. Drawing 91 moves the marker a centimetre out of range. The
listener never learns the value and the objective expires.

### One decision about a linked refit

In the second control both targets lie within range. A panel
blocks observation in one drawing. The setting's history contains
separate assertions for the outgoing drawing (90), the incoming
drawing (91), the panel (92) and its removal (93). Supply the
following field when these four endpoints record the same change.

```json
"transitions": [
  {"id":71, "known_from":1, "ends":[90,92], "starts":[91,93],
   "approved":true, "rationale":"Both changes belong to one fictional refit"}
]
```

Keep only the presence decision for 90 in the previous request.
A visit before the change implies that 92 still holds and that
91 and 93 do not. Invert that one decision for a second proposal.
In both versions the state of the drawing and panel agrees with
the four separate compatible decisions. Without the link, the
author could combine the old drawing with the new removal record.
The [shared calendar check](../knowledge/algorithms/shared-changes.md)
now rejects this combination. The source of a recorded removal
must still meet the usual admission requirements.

```sh
cargo test -p osage-scenario --test site_editions one_refit -- --nocapture
```

A transition has a unique ID and a half-open catalogue revision
range. Set `known_until` when a link expires. List at least two
distinct assertions in `starts` and `ends` combined. An endpoint
can participate in only one active change. Its other endpoint
can belong to another change. Every member must be available
at the active revision. An open end cannot be linked.

Inspect `WorldSlice::transitions`, `assumptions` and `implied`
when reviewing the result. The first and last feasible event
days may bracket an impossible interior. A link can constrain
multiple records without dating the event exactly. Revising
the justification in the catalogue requires a fresh review.

### Select the road in the original channel catalogue

The following commands use the original catalogue without the refit.
They select the road, write a new private recipe and execute the rules
locally. They never
start a player client. The last argument of the final command delays
one permitted message by one tick in a new branch.

```sh
data=crates/osage-scenario/tests/data
private=$(mktemp -d)
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$data/library.json" --plan "$data/request.json" \
  --review "$private/proposed.json"
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$data/library.json" --choose "$private/proposed.json" 3 \
  "Check the road before changing the relay." "$private/road.json"
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$data/library.json" "$private/road.json" 2 \
  '{"changes":[{"signal":2,"adjustment":{"kind":"delay","extra":1}}]}'
```

A row in `decisions` can optionally carry the same [civil
clock](15-authoring-prototype.md#when-the-same-hour-occurs-twice)
as a reading. Its `period` must be the same exact Gregorian day as
the clock. With no evidence choices, omit `choices`. The review reports
the effective window after applying the deadline. A changed rule
edition or time expression requires a fresh review. For two offset
choices on the same day use two explicit readings in the brief.
The short request accepts one occurrence per distinct date.

### What the compiler can establish

The [terrain constructor](../knowledge/algorithms/dated-terrain.md)
builds three neighbouring cells between two bank markers. A single
middle sample changes. Each cell has a height, a surface and a claim
supporting it during the requested period. A traveller pays the
destination cell's cost. Adjacent steps above the declared limit,
water and rock have no internal path. All three columns affect sight.

| Reading | Middle cell | Earliest possible arrival from spawn | Actual consequence with the relay |
| --- | --- | --- | --- |
| 1 · 1900 | Water | No path | The runner learns the destination. The world refuses the trip. |
| 2 · 1901 | Rough land | Tick 7 | The report arrives at tick 4. Arrival at 11 misses the deadline of 9. |
| 3 · 1902 | Road | Tick 4 | The report arrives at tick 4. Arrival at 8 meets the deadline. |
| 4 · 1903 | Ridge | No path | The high column blocks sight. No one sends the report. |

The third column is a static construction result. The fourth comes
from executing the approved rules. Reusing the exact same population
and mission as the interior example keeps the information flow and
deadline fixed. The [handwritten recipe](../crates/osage-scenario/tests/data/channel.json)
has twelve product references across the four readings. The short
request has three. The two sources produce identical receipts on
all 96 control ticks. Their private build identities remain distinct.

### Calls for an editor

| Author operation | Public Rust entry point | Result |
| --- | --- | --- |
| Find candidate sources | `questions::Index::suggest(text)` and `index.propose(text, draft, namespace, keys)` | Matches with byte ranges and missing cues, then an unselected proposal for the supplied draft |
| Explain a place or episode match | `recipe.requested_subjects.explain(reading)` | One sequence of matching references or a conflict. Still requires source review. |
| Select a reading of a bound proposal | `library.choose(&proposal, id, reason)` | A separately reviewed recipe with a fresh choice |
| Reuse an existing draft | `draft.into_library(namespace, keys)` | Three typed editions and a bound recipe, including unanswered questions |
| Propose a finite list of dates | `Library::plan(&request)` | A private `Plan` with diagnostics for every date |
| Inspect an arbitrary reading | `Draft::review(id)` or `Library::review(&recipe, id)` | Static map, cast, scope, signals, custody, objectives and deadlines |
| Inspect just one person's opening knowledge | `review.initial_belief(actor, topic)` | That person's admitted belief before the first tick |
| Compare dates or assumptions | `earlier.changes_to(&later)` | Added, removed and modified product IDs and changes to earliest travel |
| Select | `plan.choose(id, reason)` | A separate recipe with an author decision |
| Compile | `library.compile(&recipe)` | A private package checked against the selected editions |
| Test one player's decisions across approved builds | `strategy::Study::search(packages, information)` | [Common strategy](15-authoring-prototype.md#can-one-participant-solve-both-versions), finite exhaustion or incomplete coverage |
| Inspect a failure after execution | `diagnose(&run, objective)` | Accepted candidates, their timing and missing prerequisites |

The [planning pass](../knowledge/algorithms/dated-proposals.md) works
over already supplied structured data. It requires a place with a
supported identity and point records in the setting. It does not infer
a date from a person's name. Use an explicit recipe for alternative
places, documentary choices, populations or missions. A valid review
is still a hypothesis about the world. Check the [mission's feasibility](15-authoring-prototype.md#can-an-objective-actually-be-reached)
separately. Full reviews, source references and reports are private.

The [product comparison](../knowledge/algorithms/proposal-changes.md)
requires matching ID conventions, clocks and durations. Inspect earlier
and later products at the returned keys. The report identifies changes
for review. A new landscape or earlier memory requires a separate
build. A permitted input change during a run can instead use the
[private replay mechanism](15-authoring-prototype.md#save-locally-and-compare-after-restart).

## Start from a complete draft

An author with a complete draft can extract three editions without
retyping the map, the starting knowledge or the objectives. For example,
extract the [Versailles brief](../crates/osage-scenario/tests/data/score.json)
into a new private directory and inspect it in a second process.

```sh
data=crates/osage-scenario/tests/data
private=$(mktemp -d)
cargo run --locked -p osage-scenario --example inspect -- \
  --split "$data/score.json" versailles 1 "$private/score"
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$private/score/library.json" --preview "$private/score/recipe.json"
```

The two arguments after the input name give the common ID namespace
and the revision of each product. The example uses that namespace as
the name of each edition within its category. Editors can assign
independent keys with `ProductKeys`. The output directory must be new.
On Unix the example requests mode 0700 on the directory and 0600 on
the files. If a write fails, check for a partial directory before retrying.

Extraction retains any prior choice and reason. It also retains the
open question about a first visit. The [binding](../knowledge/algorithms/draft-extraction.md)
detects changes to the chosen inputs. A different edition requires its
own review. Saved runs still belong to their original source, even
when the new editions reproduce every event.

All five [transfer exercises](15-authoring-prototype.md#five-transfer-controls)
reproduce their direct previews and all 164 ticks of their chosen
readings. Three of the ten candidate readings remain blocked. Two
have no map for the other place and one lacks a date for the first
visit. The separate station rules reproduce both 9,000-tick journeys.

## Change one person's knowledge at a date

A runner needs a translated message. Did the interpreter already
understand the caller's word on 15 July 1902? The qualification is
dated to July. Test both sides of that uncertain boundary while
keeping the map, starting positions, voices, task and day fixed.

A flat draft and a library population both accept `actor_editions`.
Use a stable `actor` and an `id` unique within that person's records.
The selected history must support every assertion in the row's
`evidence`. Exactly one row must qualify per declared actor. Give
the winning row one of these forms.

* For a present actor, supply a `member` and one `start`. Use
  `{"fixed": PERSON}` for a known position or `{"assigned": ROLE}`
  to compete for an eligible slot. Add that person's `vocabulary`
  and opening `memories` inside the same state if they vary.
* For a documented absence, supply `"state":{"kind":"absent"}`.
  The ID remains reserved. No position or mind is created.
  A signal requiring this speaker still blocks compilation.

The following commands use the fictional channel and `jq`. In this
example the edition IDs happen to equal the assertion IDs. Each
hypothesis about assertion 90 also settles 91 through a
[shared change](#one-decision-about-a-linked-refit).

```sh
cargo build --locked -p osage-scenario --example inspect
set -eu
data=crates/osage-scenario/tests/data
work=$(mktemp -d)
inspect=target/debug/examples/inspect
jq '
  .settings[1].data.history |= (
    (.assertions[] | select(.id==10)) as $base |
    {year:1902,month:7} as $month |
    ($base + {subject:20,property:"training",
              rationale:"Fictional qualification in July"}) as $row |
    .assertions += [
      ($row + {id:90,value:"learner",valid_until:$month}),
      ($row + {id:91,value:"qualified",valid_from:$month})
    ] |
    .transitions = [{id:80,known_from:1,ends:[90],starts:[91],
      approved:true,rationale:"One fictional qualification"}]
  ) |
  .populations[0].data |= (
    (.people[] | select(.id==20)) as $body |
    (.cast[] | select(.policy.actor==20)) as $member |
    [.vocabulary[] | select(.actor==20)] as $words |
    .people |= map(select(.id!=20)) |
    .cast |= map(select(.policy.actor!=20)) |
    .vocabulary |= map(select(.actor!=20)) |
    .actor_editions = [
      (90,91) as $id |
      {actor:20,id:$id,evidence:[$id],state:{kind:"present",
       start:{fixed:$body},member:$member,
       vocabulary:($words | map(select($id==91 or .language!=1)))}}
    ]
  )
' "$data/library.json" > "$work/library.json"
for learner in true false; do
  jq --argjson before "$learner" '
    (.brief.readings[] | select(.id==3)) |= (
      .period="15 July 1902" | .when={year:1902,month:7,day:15} |
      .presence=[{assertion:90,period:.when,present:$before,
        approved:true,rationale:"Test the date of the qualification"}]
    )
  ' "$data/channel.json" > "$work/$learner.json"
  "$inspect" --library "$work/library.json" --save "$work/$learner.run" \
    "$work/$learner.json" > "$work/$learner.txt"
  grep -E 'Actor 20 · edition|Expired|Met ' "$work/$learner.txt"
done
```

Edition 90 hears the call without understanding form 100. Objective 5
expires. With edition 91 the runner receives the translation at
tick 4, leaves and reaches the target at tick 8. This isolates
comprehension. The qualification and both language profiles are
author hypotheses.
Changing a hypothesis requires a new build. Each saved history
belongs to the inputs that produced it.

Keep shared positions and cast members outside these alternatives
only for other actors. A common memory or word is checked on every
reading, including those where its owner may be absent. Choose
either a shared prelude or explicit opening memories for the
active cast. To vary [when a word was learned](15-authoring-prototype.md#when-did-the-copyist-learn-the-word)
or who was trusted before the mission, put an `earlier` list
inside the present state. It uses the common backstory clock.
Keep any one actor's entire schedule in that state or in
`backstory.earlier`. Mixing the two locations for that actor blocks
the reading. The [selection rules](../knowledge/algorithms/dated-actors.md)
also cover assigned positions, independent changes at 512 people
and collisions with a generated group.

### Tie the person's change to the same event as a refit

In a second fictional reading the qualification coincides with
the removal of a screen. Reuse the files above. Give the panel and
its removal their own identifiers and support. Add both endpoints
to the existing transition only when the evidence warrants a common
date.

```sh
jq '
  .settings[1].data |= (
    .history.assertions += [
      .history.assertions[] | select(.id==90 or .id==91) |
      .id+=2 | .subject=700 | .property="panel" |
      .value=(if .id==92 then "in place" else "removed" end) |
      .rationale="Fictional panel in the refit"
    ] |
    .barriers=[{id:700,min_cm:[150,0,0],max_cm:[150,100,400],
                evidence:[10,92]}] |
    .barrier_absences=[{barrier:700,evidence:[10,93]}] |
    .history.transitions[0] |= (
      .ends+=[92] | .starts+=[93] |
      .rationale="Fictional qualification on the day the panel came down"
    )
  )
' "$work/library.json" > "$work/linked.json"
for learner in true false; do
  "$inspect" --library "$work/linked.json" "$work/$learner.json" \
    > "$work/linked-$learner.txt"
  grep -E 'Actor 20 · edition|sight 1|Objective 5' "$work/linked-$learner.txt"
done
```

With this link, one decision selects both changes. The learner is
present when panel 700 blocks the observer's view. The qualified
interpreter is present when the observer can see the target.
Both logs from the first tick through the objective match the
corresponding runs with four independent, compatible decisions.

Removing the link admits two more interpretations. With unobstructed
sight, the learner hears the sound and cannot translate it. Behind
the screen the qualified interpreter hears nothing because the observer
never saw the target. Both miss the deadline for different reasons.
Forcing either combination after restoring the link fails the shared
calendar check.

## Populate the same place with a different crew

The [shift request](../crates/osage-scenario/tests/data/shifts.json)
keeps the channel and changes the people and task. One observer has
a chance to reach three runners. A single [profile](../knowledge/algorithms/shifted-cohorts.md)
declares three people, a two-tick spacing and evidence for this choice.
Each has a reserved position, trusts the observer and themselves, and
receives a personal goal whose deadline moves with their shift.

```sh
data=crates/osage-scenario/tests/data
private=$(mktemp -d)
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$data/library.json" --plan "$data/shifts.json" \
  --review "$private/shifts-proposal.json"
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$data/library.json" --choose "$private/shifts-proposal.json" 1 \
  "Test a report and a delayed shift." "$private/crew.json"
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$data/library.json" "$private/crew.json" 2 \
  '{"changes":[{"signal":3,"adjustment":{"kind":"miss"}}]}'
```

| Actor | Present on ticks | Report at tick 2 | After changing signal 3 |
| --- | --- | --- | --- |
| 40 | 0–13 | Learns at 3 and arrives at 7 | Same arrival |
| 41 | 2–15 | Learns at 3 and arrives at 7 | Uninformed, objective 6 expires |
| 42 | 4–17 | Absent at dispatch | Still uninformed |

A roster with 512 runners uses the same mechanism. The
[placement comparison](../knowledge/algorithms/cast-placement.md)
measures the cost of constructing those people. A population still
needs appropriate places, evidence, and individual inputs for each
speaker and each listener. The author supplies the count.

### Give each person a distinct memory of the result

An [outcome memory](15-authoring-prototype.md#report-the-result-of-an-errand)
on the cohort's member defines the meaning of the result for every
shift. Its ID is the first of a block of `count` consecutive observation
IDs. The goal ID stays local to each person. Reserve independent blocks
for additional rules and avoid collisions with all other observations.
The compiler checks those ranges. The rule creates no opening belief.

Run the shift exercise again with a revised catalogue and fresh
approval. The new assumption gives runner 40 observation 101,
runner 41 observation 102 and runner 42 observation 103.

```sh
data=crates/osage-scenario/tests/data
private=$(mktemp -d)
jq '
  (.settings[1].data.history.assertions[] | select(.id == 15)).value +=
    ". Each runner remembers 71 for timely arrival or 72 for expiry."
  | .populations[1].data.cohorts[0].member.outcome_memories =
    [{goal:5,id:101,topic:52,revision:1,met:71,missed:72,evidence:[15]}]
' "$data/library.json" > "$private/library.json"
tool=target/debug/examples/inspect
"$tool" --library "$private/library.json" --plan "$data/shifts.json" \
  --review "$private/proposal.json"
"$tool" --library "$private/library.json" --choose "$private/proposal.json" \
  1 "Test the declared shift memories." "$private/crew.json"
"$tool" --library "$private/library.json" "$private/crew.json" 2 \
  '{"changes":[{"signal":3,"adjustment":{"kind":"miss"}}]}' |
  grep -E 'personal memory|Changed objective'
```

With the report, runners 40 and 41 both remember arrival at 7.
Runner 42 remembers a missed deadline at 16. In the second run
only runner 41 records a different result. Observation 102 now
occurs at tick 14, the last tick of this person's goal. The
author can distinguish an expired task from the missing message
that led to it.

## Separate what the author wants from what the world contains

The [recipe](../crates/osage-scenario/tests/data/recipe.json) states the
intent, candidate readings and selection rationale. Each reading names
three entries in a [local catalogue](../crates/osage-scenario/tests/data/library.json).
The catalogue can be shared across recipes. Entries declare a name,
revision, ID namespace, ticks per second and exclusive duration. All
three chosen entries must agree on units, IDs and duration.

| Reusable product | What belongs here | What its consumers receive |
| --- | --- | --- |
| Setting | Dated assertions, documentary families, coordinates, room plans, openings, paths, barriers and possible starting slots | One supported layout, timed access rules, sight tests and a record of sources |
| Population | Common and dated people, their positions or placement needs, trust, earlier encounters, vocabularies, goals and possessions | A feasible cast and separate private states |
| Mission | Required travel, opportunities to observe or communicate, standing agreements, objectives and deadlines | An authority that evaluates accepted actions, with an optional outcome for each objective |

An author can select a different population without copying the map,
or replace the task without replacing the people. A missing edition is
an error. A setting's historical evidence can be checked while another
product is still being prepared. The acting and perception rules of a
different world can be supplied through [its own adapter](15-authoring-prototype.md#supply-a-different-set-of-world-rules).

```mermaid
flowchart TD
    Q[Question and candidate dates] --> R[One reading]
    S[Setting revision] --> T[Claims at this place and period]
    R --> T
    T --> G[Generate geometry, access and sensory barriers]
    G --> C[Fit roles to places]
    T --> D[Select one account per dated actor]
    P[Population revision] --> D
    D --> C
    C --> B[Build earlier individual memories]
    M[Mission revision] --> V[Validate actions, agreements and objectives]
    B --> V
    A[Author selection with reasons] --> K[Sealed program and world policies]
    V --> K
    K --> L[Private simulation and ordered journal]
    L --> F[Replay a prefix and change one permitted input]
    F --> L
```

## Inspect one construction

The control is entirely fictional. It names two adjacent rooms in a
test drawing. The companion dates are convenient inputs to the time
resolver. No historical survey or real vocabulary is implied.

```sh
data=crates/osage-scenario/tests/data
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$data/library.json" --preview "$data/recipe.json"
```

| Reading | Active geometry | Lesson for the author |
| --- | --- | --- |
| Earlier plan, 1900 | Two rooms with a continuous shared wall | No route or line of sight crosses the wall |
| Revised plan, 1901 | One opening, two directed passages and a lintel | Permission to travel and the ability to see are distinct |
| Observe only, 1901 | Exactly the revised geometry and cast | Observing alone creates no requirement to report or win |

The constructor accepts a single storey of axis-aligned rectangular
rooms with full shared sides. Coordinates are local centimetres, with
positive Z up. Each room declares an observation position, four wall
IDs and supporting claims. Neighbours share the same wall ID. A doorway
declares its horizontal span, height, fragment IDs, traversal time,
window, passes and two directed link IDs. An unsupported opening leaves
a solid wall. Timetables and passes affect movement through an existing
opening. A physical door moving over time needs a different constructor.

The preview includes a [visual course](../knowledge/algorithms/doorway-paths.md)
for each directed door link. Change only `span_cm` in a private copy
of this unpinned test catalogue and inspect the revised plan. The
table uses centimetres and positive Z up. The time at the opening
is relative to an authorized departure.

| Opening | Author's course on link 11 | Observer at tick 1 | Autonomous relay |
| --- | --- | --- | --- |
| [150, 250] | Direct | Sees room 2 | Arrival at tick 8 |
| [310, 390] | Turn at [300, 350, 160] on tick 2 of 4 | Panel 2 blocks sight | Objective expires |
| [10, 90] | Turn at [300, 50, 160] on tick 2 of 4 | Panel 8 blocks sight | Objective expires |

Both rooms remain connected in these three variants. A player
can still order the runner through an offset opening. The observer
has no personal knowledge to transmit from the blocked sight.
The blocker ID is for the author. A hidden course reports the
first obstacle to visual placement. Review the link duration,
integer width or lintel height as indicated before using the course.
A hidden visual crossing leaves logical travel in place.

To try the [load variation](15-authoring-prototype.md#give-the-same-errand-to-someone-carrying-a-load)
without editing the catalogue, run this Bash example with jq.

```bash
data=crates/osage-scenario/tests/data
for width in 60 99 100; do
  cargo run --locked -p osage-scenario --example inspect -- \
    --library <(jq --argjson w "$width" \
      '.populations[0].data.people[2].size = {width_cm:$w,height_cm:185}' \
      "$data/library.json") "$data/recipe.json"
done
```

All three hear the interpreter at tick 4. In these two rooms
the first two runners reach room 2 at tick 8. The 100 cm load
receives `NoPath` and the objective expires. The author sees
which doorway lacks clearance. A real catalogue change should
get a new population revision.

The [documentary graph](../knowledge/algorithms/evidence-lineage.md)
links the invented change to the original drawing. For this reading
`program.impact(80)` reports claims 1 and 12 and the components that
cite them, including the passages and the lintel. An invented change
remains an invention. Two copies of the same original cannot supply
independent corroboration. The graph relies on accurate source-family
declarations and only traces dependencies in the selected build.

## Change traffic without changing the report

Run this control from the repository root in Bash. Give the
two-room setting a capacity of one, then two. Add a visitor in
room 2 with the same pass as the runner. Compare the original
history with a player sending the visitor to room 1 at tick 4.
Both runs use the same plan within each comparison. The inputs
below are transient test variants. Assign new setting and
population revisions to keep them in a library.

```bash
cargo build --offline --locked -p osage-scenario --example inspect
data=crates/osage-scenario/tests/data
order='{"control":[{"actor":15,"manual":true}],"orders":[{"actor":15,"target":1}]}'
for limit in 1 2; do
  target/debug/examples/inspect --library <(
    jq --argjson n "$limit" '
      .settings[0].data.layout.doors[0].passage = {id:8,capacity:$n}
      | .populations[0].data |= (
          .people += [.people[2] | .id = 15 | .at = 2]
          | .cast += [.cast[2] | .role = "visitor" | .policy.actor = 15]
        )
    ' "$data/library.json"
  ) "$data/recipe.json" 4 "$order" --resubmit
done
```

With capacity one the [shared passage](../knowledge/algorithms/passage-capacity.md)
report names links 11 and 12. The author's log shows the
visitor's booking at tick 4, the four-tick wait on link 11 and
a changed result for objective 5. With capacity two the visitor
adds an event but the objective still succeeds. The test only
changes the visitor's order at the branch. A comparison of the
two capacity values requires separate builds.

### Place the waiting people

In the control above, insert these three jq steps immediately after
the passage assignment and before copying the visitor.

```jq
      | .settings[0].data.layout.standing_gap_cm = 6
      | .settings[0].data.layout.doors[0].ticks = 8
      | .populations[0].data.people[].size = {width_cm:54,height_cm:185}
```

The [standing plan](15-authoring-prototype.md#keep-the-waiting-people-apart)
reserves four of nine places in room 1 and two of nine in room 2.
Only the visitor and runner have a pass. Each can reach both rooms.
Each approach has four legs. At capacity one the visitor arrives
at tick 12 and the runner arrives at 20. Both use the same positions
if replayed from a save during the wait. The extra four ticks per
trip come from the edited duration. Remove just the gap to obtain
the same events and times with the original shared positions.
Capacity two allows simultaneous journeys along the same aisle.

### Check opposing journeys

Keep the three edits above and add this step to the same jq filter.

```jq
      | .settings[0].data.layout.separate_travellers = true
```

With capacity one the visitor holds passage 8 from tick 4 until
tick 12. With capacity two the runner's departures at 4 and 5
would each cause contact. The [private report](15-authoring-prototype.md#allow-safe-overlaps)
shows the last attempt at 5, contact during step 6 with the
visitor on link 12 and a retry at 6. The visitor still arrives at
12. The runner arrives at 14, six ticks earlier than with one
place in the passage. The runner hears the same report at tick 4.
The original deadline before tick 9 is already out of reach for
this eight-tick crossing.

### Change one person's pace

Return to the [traffic control](#change-traffic-without-changing-the-report)
with its original four-tick door. Keep the standing gap, sizes
and separation rule from the two variations above. Set the speed
**after** copying the visitor so only the runner receives it.

```jq
      | .populations[0].data.people[2].door_speed_cm_s = 90
```

The [door report](15-authoring-prototype.md#give-a-traveller-a-walking-speed)
shows seven ticks on links 11 and 12 for actor 30. The first
leg crosses 180 cm on one axis and 30 cm on the other. It needs
three whole ticks at 1 Hz. The other legs need one, two and one.
The runner still hears the report at tick 4.

| Visitor order | Capacity | Runner departs | Runner arrives | Cause of waiting |
| --- | ---: | ---: | ---: | --- |
| None | 1 or 2 | 4 | 11 | None |
| At 4 | 2 | 5 | 12 | Contact during step 5 |
| At 4 | 1 | 8 | 15 | Passage full through tick 7 |

In all three cases objective 5 expires before the runner can
arrive. Removing the speed limit in the original run without the
visitor's order restores the arrival at tick 8. These values
exercise the engine on a synthetic plan.

### Compare two missions in the same rooms

Keep the first compiled package alive when building the second
through the same `Library` or a clone. Suppose the second mission
requires a particular runner to reach the other room. The compiler
checks the new trip, evidence and people again. If every reserved
place, course and swept trajectory still matches, the two packages
[share the prepared door conflicts](../knowledge/algorithms/traffic-preparation.md).
Each run gets an empty calendar. A later opening can delay one
mission even when the shared trajectories are identical.

Only the latest selected plan with `separate_travellers` is eligible.
Inspecting a third plan leaves this choice alone. Moving a door or
changing a pace enough to alter a course requires new preparation.
Releasing all owners frees the plan. Starting separate editor
processes or compiling independent flat drafts also costs a fresh
preparation. Keep each mission's own archive binding.

## Trace one conversation and change its timing

```sh
data=crates/osage-scenario/tests/data
cargo run --locked -p osage-scenario --example inspect -- \
  --library "$data/library.json" "$data/recipe.json" 2 \
  '{"changes":[{"signal":2,"adjustment":{"kind":"delay","extra":1}}]}'
```

| Tick | Original | First message delayed by one tick |
| --- | --- | --- |
| 1 | Observer sees the second room | Same |
| 2 | Observer expresses a claim in language 1 | Same form, different delivery time |
| 3 | Interpreter understands, trusts and relays it in language 2 | At the scheduled opportunity the interpreter still lacks the claim |
| 4 | Runner interprets the relay and starts moving | Interpreter finally learns the claim. There is no later speaking opportunity in this input. |
| 8 | Runner arrives before the deadline of 9 | Runner has received no information |
| End | Arrival recorded as evidence | Objective expires |

The [language module](../knowledge/algorithms/language-contact.md)
encodes a known claim as a finite form. Only that form travels through
the language channel. The listener's vocabulary determines a reading.
Trust then controls admission. A person can hear an unfamiliar form,
understand a source they distrust or relay an interpretation that differs
from the speaker's. The listener has no access to the intended value
through this channel. There is no automatic dictionary or free-form
language understanding. Direct semantic reports remain available for
experiments where language is outside the question.

### Let the interpreter wait

A scheduled utterance models one opportunity. To model someone trying
to pass on a message, adjust only signal 3 of a private relay edition.
Keep `"dispatch": 3` and add `"before": 6`. The interpreter now has
ticks 3, 4 and 5 to speak once. Rebuild and review the changed rules.
With the same upstream delay the interpreter learns the claim at 4,
speaks then and the runner hears at 5. Arrival at 9 is too late. In the
fixed version no message reached the runner. Both versions miss the
deadline for different reasons.

The [window](../knowledge/algorithms/relay-window.md) permits waiting for
contact and current knowledge. The actual send fixes the transmitted
value. Any permitted change to the message is supplied at the opening
of the window. A lost message cannot cause a second send. The listener
has no access to unsuccessful attempts.

## Choices that need a new build

Include the selected product revisions in the private package. Changing
one creates a new history root, even if the resulting actions agree.
Editing an unrelated library entry leaves the selected package unchanged.
Changing the time of a permitted intervention within the same build can
share the earlier commits. Keep old source revisions available to rebuild
their packages. The library stores no earlier editions on the author's
behalf.

The [integration tests](../crates/osage-scenario/tests/library.rs)
compare the assembled history to an independent explicit draft. They
also check access denied after successful communication, absent and
mistaken interpretations, earlier geometry, a missing population or
mission, incompatible clocks and revision changes. Run them with
`cargo test --locked -p osage-scenario --test library --test planning`.
