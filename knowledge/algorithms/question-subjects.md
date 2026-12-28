---
type: Algorithm
title: Places and episodes in a mission question
description: Check overlapping phrases against one interpretation without guessing a location or selecting an account.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/questions/subjects.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, history, provenance]
sources:
  - id: reconcile
    title: Reconciliation Service API v0.2
    resource: https://www.w3.org/community/reports/reconciliation/CG-FINAL-specs-0.2-20230410/
  - id: refine
    title: OpenRefine reconciling
    resource: https://openrefine.org/docs/manual/reconciling
  - id: pleiades
    title: Pleiades places
    resource: https://pleiades.stoa.org/help/technical-intro-places
  - id: ruler
    title: spaCy EntityRuler
    resource: https://spacy.io/api/entityruler
  - id: spans
    title: spaCy SpanRuler
    resource: https://spacy.io/api/spanruler
  - id: pieces
    title: SentencePiece
    resource: https://github.com/google/sentencepiece
  - id: filter
    title: Lucene BooleanClause.Occur
    resource: https://lucene.apache.org/core/9_12_1/core/org/apache/lucene/search/BooleanClause.Occur.html
  - id: decision
    title: Osage D-1024
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1024--match-the-named-place-and-episode-to-the-same-reading
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:02:51Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A question about Issus used to allow a review to approve Gaugamela.
Both readings name Alexander and Darius. A shipboard exercise could
also answer a request for a landing, even though its map never reaches
the island.[^decision]

# Idea

Retrieve candidate [sources by name](question-cues.md) and check
properties on each reading.[^reconcile][^refine] Refer to places by
identity.[^pleiades] Keep overlapping phrases[^spans] until there is
a reading to test. Require one way to explain every word covered by
the phrases exactly once, using references held together by that
reading. A match is a filter with no score.[^filter]

# Method

1. The guide maps optional phrases to a place, a cited assertion
   or an interpretation in a named revision. Keep a required cue and
   any optional targets together at a trie terminal. A single phrase
   may denote several alternatives. Report their original byte spans.
2. On opening a source with all required cues, check that each
   matched target occurs in its readings. For evidence also check
   the source catalogue. Reject recognized negations or disjunctions.
   Locate the start and end of each phrase among the ordered tokens.
3. Sweep the union of the matched intervals. Keep a boundary where a
   phrase starts or ends within that union. Fuse the end and next
   start across each uncovered gap. Store a directed edge from start
   to exclusive end with its target. This forgets word counts inside
   unbroken phrases, so `à terre` and `ashore` can give identical
   requests. Repeated edges with identical targets collapse.
4. Save the ordered adjacency lists as `Recipe::requested_subjects`.
   [Bind the review](draft-extraction.md) to this request and any
   [date](question-dates.md). Omit an empty graph to preserve older
   bindings. Keep all source readings for inspection.
5. On one reading, mark boundary zero reachable. Visit boundaries
   in order. From a reachable start follow edges with matching
   `place_id`, a member of `evidence` or the reading's own ID.
   Record the first predecessor of each reached boundary. A path
   to the last boundary explains every covered interval. Follow
   predecessors backwards to report one explanation.
6. Apply the same checks to history resolution and library expansion.
   The source still has to support the requested civil period, admit
   the evidence, resolve the [place](place-binding.md) and supply
   the other products needed for a mission.

# Invariants

* Every edge advances and stays within the saved graph, including
  edges outside the chosen path. Every compatible disjoint cover
  becomes a path because its intervals meet at consecutive covered
  boundaries. Every complete path yields such a cover by expanding
  the intervals back onto the original tokens.
* The complete set of reachable suffixes at a boundary depends
  only on the reading and the remaining edges. Keeping one incoming
  witness suffices. Ordered edges make it reproducible.
* No choice of alias can combine references from two readings.
  Rewording a place label cannot provide a missing ID.
* The editor retains the question. No phrase, binding or review
  witness enters an actor's perceptions, a participant view or a run.

# Cost

Beyond trie lookup, let N count tokens, M matched optional spans,
Q matched qualifiers and S the total size of the readings, citations
and assertion list. Checking references takes at most O(QS).
Packing costs O(N + M log(N+1) + M log(M+1)) time and O(N+M) space.
For a reading with E citations, B boundaries and A distinct edges,
build the citation set and visit each edge once in
O(B + (E+A) log(E+2)) time. Predecessors and the citation set use
O(B+E) extra space. Reporting a conflict also collects distinct
targets in O(A log(A+1)) time and O(A) space. Binding the review
serializes the graph once per reading.

# Failure modes

A wrong editorial mapping can identify a different place. Unknown
spellings, inflections and most sentence structure have no effect.
A recognized exclusion word anywhere can reject a positive request.
Overlapping qualifiers with no exact cover need clarification.
Untrusted guides and questions still need size limits. A local
binding detects drift while its original review is retained.

# Alternatives

Greedily retaining longer phrases first[^ruler] can discard the only
compatible pair of shorter phrases. Accepting any compatible phrase
can ignore a conflicting location. Requiring every span to fit can
lose valid alternatives. Multiple segmentations also occur in subword
tokenization.[^pieces] Here compatibility with one reading is enough.
There is no probability model.

# Oracle

`cargo test -p osage-scenario --lib questions::subjects -- --nocapture`
compares reachability with enumeration of disjoint subsets on the
original words. Try every assignment of absent, first or second place
to ten spans over four words, then include a fourth option for both
places over six spans on three words. Evaluate both readings. Of
126,290 cases, 73,930 admit a complete explanation.

| Rule | Extra acceptances | Missed acceptances |
| --- | ---: | ---: |
| Any compatible span or empty question | 50,188 | 0 |
| Every span has a compatible target | 136 | 70,560 |
| Longest first, earlier first on ties, require complete coverage | 0 | 21,964 |
| Path for the given reading | 0 | 0 |

These are synthetic comparisons of rules. The greedy control
reproduces only the overlap priority. No external package was timed.

Add `--release` for the dense control. In 21 runs with 512 repetitions
of a word, alias lengths 1 through 16 and 8,072 spans, local
min/median/max were 640/662/804 µs to tokenize, find and pack matches
and 40/43/120 µs to check both readings including a rejection.
The successful explanation uses 32 phrases. This excludes guide
construction, review binding, date parsing and world construction.

`cargo test -p osage-scenario --test subject_questions` checks the
five exercises, homonyms, stale IDs, invalid graphs, unavailable
evidence and changed reviews. Seven compatible selections produce
the same archives with or without the restriction. The seven original
inappropriate choices now fail. The process check reloaded 30 earlier
archives byte for byte and retained seven pre-existing approvals.
A fresh file review rejected removal, broadening and replacement
of its place constraint.

# Reuse

Set `Topic::qualifiers` to an empty vector for a vocabulary with
required cues only. In manual Rust recipes use
`requested_subjects: Default::default()` for an unrestricted request.
Call `Index::propose` with the explicit draft. Use
`SubjectRequest::explain` for a witness and `Library::review` for
a construction check before selection. See the [editor examples](https://github.com/smichea/osage/blob/main/design/16-experience-library.md#ask-about-a-place-or-episode).

[^reconcile]: A query may include property constraints alongside the name.
[^refine]: OpenRefine uses additional columns to help reconcile a name.
[^pleiades]: A place may have several names and locations.
[^ruler]: The entity ruler prefers longer matches and then earlier ones.
[^spans]: A span group can contain overlapping matches.
[^pieces]: SentencePiece supports alternative segmentations.
[^filter]: A FILTER clause is required and contributes no score.
[^decision]: Initial reproductions, sources and targets recorded before implementation.
