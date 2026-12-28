---
type: Algorithm
title: Remembering speech across changes of vocabulary and trust
description: Reconstruct an earlier exchange from the expression available at dispatch and the interpretation and trust at receipt.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/prelude/earlier.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, history, population, memory]
sources:
  - id: gf
    title: Grammatical Framework tutorial
    resource: https://www.grammaticalframework.org/doc/tutorial/gf-tutorial.html
  - id: ontolex
    title: Lexicon Model for Ontologies
    resource: https://www.w3.org/2016/05/ontolex/
  - id: jason
    title: Jason 3.3.0 send
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: asof
    title: DuckDB AsOf Joins
    resource: https://duckdb.org/2023/09/15/asof-joins-fuzzy-temporal-lookups.html
  - id: decision
    title: Osage D-1021
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1021--interpret-a-remembered-conversation-at-the-time-it-took-place
generated: { by: "OpenAI/Codex", at: "2026-12-21T04:24:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A copyist hears a place name before learning the word. At the start
of the visit they know the word. Did they learn the meeting place?
A conversation in a [prelude](private-prelude.md) can otherwise
give someone knowledge they could never have acquired during play.

# Idea

Separate expression[^gf] from a listener's sense of a word[^ontolex].
Keep each report attributed to its immediate speaker[^jason].
Look up the appropriate interval independently at each end of the
exchange.[^asof] Compare memories with uninterrupted live delivery.[^decision]

# Method

Use the selected cast's opening trust lists and [language book](language-contact.md)
as the final profiles. Compile one book per `EarlierProfile`. Index
each row by actor and exclusive end on the prelude clock. The first
end strictly greater than the event tick identifies the active row.
The last end at or before that tick justifies its lower boundary.
Never cross between actors. The first interval starts at zero and
the opening profile applies from the last end. Each row replaces both
authored vocabulary and trust for its interval. A separate
[learned reading](learned-words.md) can persist across periods.
Use it only for forms without an explicit interpretation.

An encounter with a language needs admitted contact and an unambiguous
speaker belief. Resolve the expression at dispatch. Queue the form
and keep its private support. At receipt decode with the listener's
then active vocabulary. Construct a report using the interpreted topic
and value. Apply the trust list at delivery and the ordinary live
[revision check](report-revisions.md). Without a language the two
people share a direct code and still use trust at delivery.

Preserve immediate support IDs on admitted observations. For the
author, retain the form, possible reading, outcome and the union of
contact, interval and word assertions. A later listener can retell
a misunderstanding as a sincerely held belief. The next speaker
must have their own expression for it.

# Invariants

* An end at the delivery tick puts the listener in the next period.
  A change in the speaker's words during transit leaves the form intact.
* Unintelligible speech gives no belief or revision floor. A clear
  interpretation can still be rejected. Later trust or learning alone
  cannot change an earlier admission.
* A correction can expire before opening and still suppress an older
  report on the interpreted topic. A fresh delivery at tick zero
  uses the selected opening policy.
* The author can distinguish missed contact, failure to express,
  failure to interpret, distrust and supersession. An unadmitted
  report supplies no claim at the opening. A sound that was
  unintelligible can still help the listener learn a later reading.

# Cost

For P periods, ordered construction takes O(P log(2 + P)) plus the
cost of compiling the separate books and checking the trusted IDs.
Each endpoint lookup takes O(log(2 + P)). Add word lookup, the
speaker's evidence query and the listener's linear trust test.
Spoken reception checks earlier revisions in the listener's records.
Sorting K references for an event costs O(K log(2 + K)). The
additional storage covers periods, their books and the evidence
and interpretations retained per event. No calendar scan occurs
between events. The live world keeps its ordinary opening policies.

# Failure modes

Reject a duplicate end, an end outside (0, start], unknown people,
foreign or invalid words and missing evidence. The author supplies
the periods and contact. This model does not infer proficiency, date
a lesson from a source or reinterpret a stored recording later.
An encounter cannot span the opening cut. A prior participant must
belong to the selected cast.

# Alternatives

Direct communication suffices for a shared code. Using the opening
vocabulary throughout also works when skills and trust remain fixed.
A full grammar could represent more readings and longer expressions.
This mechanism uses one authored reading per person, language and
form in each period.

# Oracle

Run `cargo test -p osage-minds prelude::speech -- --nocapture`.
The [forward comparison](https://github.com/smichea/osage/blob/main/crates/osage-minds/src/prelude/speech.rs)
scans profiles independently and uses live admission. Across 12,544
synthetic histories, the two opening beliefs differed from that control
in 6,496 cases with direct transmission and 4,928 with fixed opening
profiles. Indexed lookup matched every case, including supports,
revision floors and the proposal after a correction. The cases
deliberately exercise changing competencies. The proportions are
specific to this grid.

For timings run `cargo test --release -p osage-minds prelude::speech::five_hundred -- --nocapture`.
On the development machine on 21 December 2026, 21 alternating
samples of five compilations each gave these times per compilation.
The input has 512 people, 511 exchanges and a cut at the largest
unsigned 64-bit tick. Both versions use the same prepared opening
book. Building earlier books and disposing of the result are included.

| Earlier rows | Min µs | Median µs | Max µs |
| ---: | ---: | ---: | ---: |
| 0 | 462 | 480 | 688 |
| 1,024 | 782 | 807 | 1,179 |

Both versions give identical minds, outcomes and support edges.
With one earlier word removed only actor 300 loses a memory.
This measures preparation on one host. It provides no frame or
network latency guarantee.

Run `cargo test -p osage-scenario --test earlier_speech --test actor_editions`.
On the [fictional errand](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#when-did-the-copyist-learn-the-word)
a lesson one tick later moves acceptance from tick 100 to the
exclusive deadline at 120. Both runs match hand-authored controls
for all 130 commits. A separate pair with identical decisions
keeps the author's different rejection reasons out of all three
participants' perceptions.

# Reuse

Call `Prelude::compile_with` with the selected policies, current book
and earlier rows. In a scenario author the rows in `backstory.earlier`
or on the selected [actor edition](dated-actors.md). Keep a person's
schedule in one location. Use `Package::earlier_event` for private
inspection and `Review::changes_to` to compare earlier outcomes.

[^gf]: GF separates generation and parsing.
[^ontolex]: OntoLex relates lexical entries to contextual senses.
[^jason]: An attributed message identifies the immediate sender.
[^asof]: Compare temporal matching with a nearest inequality.
[^decision]: Source comparison, intended gains and constraints recorded before coding.
