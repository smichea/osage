---
type: Algorithm
title: Remembering a personal result
description: Make a timely completion or missed personal deadline available to the person's own later decisions and reports.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/contingency.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [memory, decisions, communication, replay]
sources:
  - id: listener
    title: Jason 3.3.0 GoalListener
    resource: https://jason-lang.github.io/api/jason/asSemantics/GoalListener.html
  - id: send
    title: Jason 3.3.0 send
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: blackboard
    title: py_trees 2.5.0 blackboards
    resource: https://py-trees.readthedocs.io/en/devel/blackboards.html
  - id: result
    title: Osage D-1010
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1010--let-a-person-remember-and-report-a-resolved-commitment
  - id: selection
    title: Osage D-1011
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1011--look-up-feedback-on-the-person-who-just-acted
generated: { by: "OpenAI/Codex", at: "2026-12-21T01:10:53Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A person promises to return a manuscript and to tell a reader
whether the return happened in time. A fixed answer can disagree
with the actual exchange. The reader can be elsewhere, can
misunderstand and can make a decision before hearing anything.

# Idea

Observe a terminal personal result[^listener]. Store the meaning the
person assigns to it as a claim in their own memory. Allow another
person to learn a claim through ordinary attributed speech[^send].
A commitment can also activate a [later goal](personal-contingencies.md)
independently of what the person remembers.

# Method

1. On a cast member, bind one goal to an observation ID, topic,
   revision, a value for each outcome and selected assertions[^result].
   Reserve the ID alongside prior observations, opening memories,
   sights and signals. Check the goal belongs to this person and
   the policy admits self-attributed evidence. Permit at most one
   mapping per goal. Track the goal even without a successor.
2. Finish all choices, arrivals, acceptances and deadline closures.
   Only active goals can resolve. A return requires acceptance.
   An absent response cannot prove failure before the window closes.
3. For each new resolution look up its owner in the cast and find
   the matching local rule[^selection]. Sort matches by observation ID.
   The owner supplies both the source and recipient. Use the resolution
   tick for observation and delivery. Record the selected meaning
   with the authored revision and no expiry.
4. Apply normal [memory admission](decision-memory.md). Keep a private
   record of the observation and admission result. Connect it to
   the [cause](scenario-supports.md) of completion or expiry and the
   rule's assertions. The current [briefing](role-briefing.md)
   can expose a newly admitted claim. The claim can first influence
   action or speech in the following tick.
5. For a scheduled transmission check the speaker's current evidence,
   contact and expression. Hold the report during manual control
   when it relies on this person's outcome memory, unless the
   player [chooses to speak](player-statements.md). Respect the
   original [closing time](relay-window.md). On actual delivery
   the recipient interprets the message and checks their own trust.

# Invariants

* Only the person's own goal supplies the result. No score, predicted
  destination or unreached branch can produce an observation.
* A miss records the elapsed deadline. It cannot say whether the
  recipient refused, was absent or never received the request.
* A late arrival cannot reverse expiry. A stronger prior revision
  can defeat the new account. Equal revisions can conflict.
* On the wire only a current claim can expose the private meaning to
  the owner. Its ID, rule and author evidence remain private. Someone
  else can receive a separate report with its own source and revision.
* The author can compare the first recorded feedback difference
  independently of differences in [external inputs](observer-comparison.md).
  The former includes superseded attempts.

# Cost

For P people, R new personal results and at most K rules per
person, selection costs O(R × (log(P + 1) + K)). Sorting F matches
costs O(F log(F + 1)). Keep O(F) temporary references. The cast
already holds all rules. Programs without mappings skip selection.
Each admission also pays the ordinary private memory and evidence
cost. A manually controlled speaker can need an additional scan of
K rules against the supporting report IDs. No per-tick scan of
unaffected people is necessary.

# Failure modes

A role can use a false earlier claim if the author gave that claim
a higher revision. An ambiguous belief can prevent transmission.
Manual control can outlast the opportunity to report. A current
account can be superseded between reads. It has no separate
transient perception event. The mechanism models an authored
interpretation of a binary result. It cannot infer an explanation,
a historical intention or a message recipient.

# Alternatives

An access-controlled blackboard[^blackboard] can coordinate a team.
Sharing the same key with the reader would need a separate model
of access time and understanding. A fixed prior statement suffices
for an actual initial belief. A continuation alone suffices when
only the next task matters. The measured comparisons below use
Osage implementations.

# Oracle

```sh
cargo test --locked -p osage-minds --lib agenda::contingency
cargo test --locked -p osage-scenario --test contingencies feedback:: -- --nocapture
cargo test --locked -p osage-server --lib the_controller_receives_only_their_own_result
cargo test --locked --release -p osage-scenario --lib authority::contingency::tests::feedback -- --include-ignored --nocapture --test-threads=1
```

[Workshop controls](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/contingencies/feedback.rs)
cross six consent times, three entry settings and four message
delays. The reader chooses the intended desk on 72 of 72 trials.
Either fixed answer gives 36 correct choices. Without any answer
the reader stays put. All four policies use the same dispatch tick.
Changing only the commitment carried by a player on the same walk
changes the private result at 7. After release at 9 the reader first
hears the difference at 11. Both outcomes restore identically at
all 34 cuts and all 34 cross-loads with a changed mapping fail.
Further controls cover simultaneous outcomes, late contact, lost
messages, disagreement, trust and misinterpretation.
The [server control](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/watch.rs)
lets an assigned player act on the final eligible tick with a zero
transient-input budget while a second role remains ignorant.

The [population comparison](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/contingency/tests/feedback.rs)
checks 512 people over 128 ticks. Each resolves two goals from
three possible branches. All 1,024 observations and their order
agree with both alternative selectors and the expected histories.
The full scan skips empty ticks, visiting 150,528 rules over 98
staggered ticks and 4,608 over three simultaneous groups. The
combined index maps a person and goal to an offset before fetching
the rule from the cast. The local search uses the cast alone.

Three release runs on Linux on an Intel Core i5-1335U on 21 December
2026 gave these ranges in microseconds per 128 ticks. Each run uses
21 samples with rotating order, each averaging 16 passes over the
same recorded results. The measurement includes batch selection
and ordering. It excludes index construction, admission, travel,
networking and rendering.

| Starts | Selector | Median | p95 |
|---|---|---:|---:|
| Staggered | Full scan | 1003–1017 | 1055–1089 |
| Staggered | Combined index | 77–78 | 81–85 |
| Staggered | Local search | 45–46 | 48–51 |
| Simultaneous | Full scan | 149–158 | 161–229 |
| Simultaneous | Combined index | 57–60 | 63–100 |
| Simultaneous | Local search | 33–37 | 38–58 |

These results favour local search at three mappings per actor.
Longer individual lists and complete frame costs remain unmeasured.

# Reuse

For a standalone commitment use `Agenda::with_tracked_goals`
and resolve it once. In the reference adapter set
`Member::outcome_memories`. Inspect `Receipt::feedback`,
`Comparison::first_feedback` and the listener's ordinary
perceptions. For [generated shifts](shifted-cohorts.md), supply the first
ID in a distinct consecutive block per mapping.
The [authoring example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#report-the-result-of-an-errand)
replaces one instruction while leaving both policies unchanged.

[^listener]: Goal completion can carry a result distinct from suspension.
[^send]: A received assertion identifies its immediate sender.
[^blackboard]: A central store supports clients with registered access.
[^result]: D-1010 defines the evidence and timing contract.
[^selection]: D-1011 compares the lookup alternatives.
