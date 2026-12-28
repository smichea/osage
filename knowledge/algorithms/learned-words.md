---
type: Algorithm
title: Learning a word across encounters
description: Infer one private reading from repeated hearings and simultaneous sightings while allowing a bounded number of missing views.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/learning.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, population, learning, perception]
sources:
  - id: cross
    title: Rapid word learning under uncertainty via cross-situational statistics
    resource: https://pubmed.ncbi.nlm.nih.gov/17576281/
  - id: verify
    title: Propose but verify
    resource: https://pmc.ncbi.nlm.nih.gov/articles/PMC3529979/
  - id: alignment
    title: A probabilistic computational model of cross-situational word learning
    resource: https://onlinelibrary.wiley.com/doi/10.1111/j.1551-6709.2010.01104.x
  - id: implementation
    title: Nematzadeh word learning model
    resource: https://github.com/aidanematzadeh/word_learning
  - id: decision
    title: Osage D-1022
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1022--learn-a-reading-from-the-listeners-own-repeated-encounters
generated: { by: "OpenAI/Codex", at: "2026-12-21T04:24:16Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A speaker names a destination twice. The listener sees two possible
places each time. Only one appears in both scenes. Can a later use
of that word send the listener to the right place? What if one of
the earlier views missed the intended referent?

# Idea

Use recurrence across ambiguous situations.[^cross] In a finite
world with a declared bound on missing views, count the distinct
encounters in which each referent was visible. Accept a reading
only when exactly one referent is consistent with that bound.[^decision]

# Method

1. Attach a `Learning` rule per listener and language. Name a topic
   for sights and a topic for future reports. Require evidence,
   `2 <= minimum <= window <= 255` and `2 * misses < minimum`.
2. Interpret every message arriving at this tick using the old
   readings. An [explicit reading](language-contact.md) always wins.
   Collect attended forms outside the explicit vocabulary, grouped
   by listener, language and form. Exclude self and untrusted senders.
3. For each scene topic collect only admitted direct observations
   made and delivered now at the latest revision. Exclude inherited
   memories at tick zero. Preserve all supporting IDs privately.
   Count each value once per scene and each form once per tick.
   Skip an empty view or a view without a corresponding hearing.
4. Retain the last `window` scenes for each form. Before inserting
   a full window's next entry, subtract the oldest contributions
   and erase zero counts. For n retained scenes at or above the
   minimum, require a unique value with count at least
   `n - misses`. Otherwise clear the inferred reading.
5. On a subsequent hearing, use that value on the listener's chosen
   topic. Check attention, trust and [revisions](report-revisions.md)
   as usual. Link the private reading to the retained scenes.
   `Cause::Lesson` identifies each by its lowest supporting sound ID.
   The author can follow each sound and sight independently.

# Invariants

* If the true referent is absent at most `misses` times, it remains
  among the candidates. Any unique candidate must then be correct.
  The majority requirement keeps an eligible value in view in more
  than half of all retained scenes.
* Repetition within a tick adds no votes. Reading updates follow
  the whole delivery group. A newly inferred reading gives no fact,
  adds no ability to speak and never reinterprets an old message.
* The [prelude](private-prelude.md) uses trust and explicit words
  [at receipt](earlier-speech.md). The window survives the cut
  and expiry of the original sightings. Only its clock restarts.
* A checkpoint shares immutable scene arrays. A branch changes
  only its own reading. Restore a checkpoint to query old readings.

# Cost

For a listener with an eligible hearing, scan R retained reports
for revision floors in O(R log(R + 2)) time. Add a linear trust
check per sound and ordered lookups for the reports and groups.
For one updated word, let D be the number of distinct retained values,
A the incoming plus outgoing values and W the window size. Updating
counts costs O(A log(D + A + 2)). Testing uniqueness and emitting
scene references cost O(D + W), plus the supporting ID lists.
A word retains O(W + D) metadata and references to its scene values.
Words with the same simultaneous view share those arrays. The first
write after a fork can copy the person's rule and word maps plus
the changed window. The author journal grows with recorded events.

# Failure modes

A consistently misleading view can produce a wrong destination
when the missing-view bound fails. A shared form for several senses
can mix their evidence. An absent view supplies no negative vote.
Forgetting is driven by subsequent encounters. There is no model
of elapsed-time decay, sound segmentation or free conversation.

# Alternatives

A single proposed hypothesis can be tested at each encounter.[^verify]
The first ambiguous view then needs a choice. Incremental probabilistic
alignment[^alignment] handles richer descriptions and features.
A public implementation documents that approach.[^implementation]
Here a scene has finite values and one form names one referent.
The oracle compares simple rules on that limited problem.

# Oracle

Run `cargo test -p osage-minds --lib learning::tests -- --nocapture`.
All 16,807 ordered five-scene histories over the seven nonempty views
of three values match an independent intersection after dropping
zero or one view. Check all 84,035 prefixes, including eviction,
with minimum three and window four.

Fix referent 1 and take each four-scene sequence in which it is
missing once. The same 768 sequences give the following counts.

| Rule | Correct | Wrong | Undecided |
| --- | ---: | ---: | ---: |
| Unique intersection | 0 | 120 | 648 |
| Unique frequency winner | 288 | 120 | 360 |
| Unique candidate allowing one miss | 288 | 0 | 480 |

In the release build the 512-listener test times three rounds,
one new direct observation and one form per person per round.
Minds are prepared before the timer. The enabled run produces
private lesson records and drops them. Across 21 alternating samples
on one host, min/median/max were 42/43/52 µs without learning
and 427/452/710 µs with it. These measurements exclude the
scenario journal, visibility, networking and presentation.

Run `cargo test -p osage-scenario --test word_learning`. The
[copyist](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#learning-a-word-from-two-encounters)
delivers at tick 110, matching the authored reading on attempts,
events and outcomes throughout the visit. A missed, ignored or
late second sound prevents delivery. Misleading scenes change the
route. Check 131 restored cuts, a private archive round trip,
earlier contacts, simultaneous repetitions, trust and projection.

# Reuse

Configure `Member::learning` or construct a mind with
`Mind::with_learning`. Use `Prelude::compile_for` for earlier scenes.
A custom host calls `Mind::interpret` at delivery and `Mind::learn`
once after the tick's perceptions. Pass actual sounds and sight IDs.
Keep `Lesson` records in the author's private history.

[^cross]: Yu and Smith study learning from statistics across situations.
[^verify]: Compare a learner retaining a single proposed association.
[^alignment]: Fazly, Alishahi and Stevenson describe incremental alignment.
[^implementation]: Compare the documented inputs and features of the model.
[^decision]: Source comparison and matched controls recorded before coding.
