---
type: Algorithm
title: Matching an author's question to candidate sources
description: Find overlapping names in a local guide and reopen a draft without inheriting an earlier reading approval.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/questions.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, provenance]
sources:
  - id: reconcile
    title: Reconciliation Service API v0.2
    resource: https://www.w3.org/community/reports/reconciliation/CG-FINAL-specs-0.2-20230410/
  - id: spacy
    title: spaCy PhraseMatcher
    resource: https://spacy.io/api/phrasematcher
  - id: aho
    title: Aho–Corasick search in Rust
    resource: https://docs.rs/aho-corasick/latest/aho_corasick/
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:03:19Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A short question may name a person without a known date or mention
two armies that met more than once. Opening an existing source must
not silently choose its previous interpretation.

# Idea

Retrieve every candidate with a declared match, retaining the original
text spans and missing cues. Require explicit review of a supplied
source, even when the words identify only one topic.[^reconcile]

# Method

Tokenize the authored aliases and the question into maximal
alphanumeric sequences, preserving original UTF-8 byte ranges.
Lowercase each token. Store phrases in an ordered trie whose terminal
maps associate a source revision with at most one required cue and
zero or more optional [qualifiers](question-subjects.md). Reject two
distinct required cues of the same source with an identical normalized
phrase. Qualifiers can share aliases with one another or a cue. Walk from
each question token and report every terminal, including overlaps.
Subtract matched cues from each topic's required set. A partial match
remains visible but cannot propose a draft. A qualifier contributes
to the matched spans. It never counts as a missing cue.

Given an explicit draft whose revision has all its cues, clear its
reading choice and [extract its editions](draft-extraction.md).
The [date recognizer](question-dates.md) uses the same tokens and
the explicit source calendar. Keep all readings, including those
outside the requested period. Each has a separate input binding.
The source's documented evidence decisions stay attached. Review
each hypothesis, including its selected claims, rejected alternatives,
rationales and errors. Save the unselected proposal and editions
before a separate approval step. `Library::choose` rechecks the
selected row against its recorded inputs. A new justification and a successful
static build are needed before the library returns a chosen recipe.

# Invariants

* A span refers to the question's original bytes, including punctuation
  between matched words. Duplicated spellings do not duplicate matches.
* Neither match count nor index order decides the interpretation.
* A query grants no access to a file, network, player or run.

# Cost

For N question tokens and maximum alias length L, at most N(L+1)
ordered child lookups, plus tokenization, returned spans and copying
the required cues for each hit topic. Memory includes the token trie
and all hits. Large vocabularies or untrusted long inputs require
application-level bounds.

# Failure modes

Matching names cannot interpret negation or chronology. The separate
date grammar covers a limited set of expressions. Lowercasing does
not perform Unicode normalization, accent folding or inflection.
An author can list spellings explicitly. Missing vocabulary leaves
a gap. A source may be irrelevant even if its names match.

# Alternatives

spaCy PhraseMatcher reports token spans and supports token attributes
such as lowercase text.[^spacy] Aho–Corasick can find overlapping
patterns without restarting at every token.[^aho] The local index
targets small curated inputs and has no performance advantage claimed.

# Oracle

`cargo test -p osage-scenario --test questions` compares the trie
against a direct scan of all 1,093 sequences of up to six tokens over
three symbols. Five French questions recover ten readings across five
supplied drafts. No earlier reading choice survives. An unresolved
first visit, a missing map and a modified edition block selection.
A single spelling of Darius cannot identify both required commanders.
The seven successful choices have 181 steps in total. The
[archive](scenario-archive.md) test includes the starting cut of each
and resumes the unmodified suffix from each of the 188 positions.
The D-919 process control approved two intact proposals and rejected
16 cases across both workflows, covering five kinds of data drift,
removed bindings, repeat selection and a missing reason.

# Reuse

`questions::Index::suggest` works without reading a source.
`Index::propose` requires a draft supplied by the editor. A recognized
date and any matched qualifiers constrain the same reading. Unsupported
numbers or negations can require clarification.
`Library::choose` rechecks a bound proposal. See the [author guide](https://github.com/smichea/osage/blob/main/design/16-experience-library.md).

[^reconcile]: Reconciliation Service API v0.2.
[^spacy]: spaCy PhraseMatcher.
[^aho]: Rust aho-corasick, overlap and match semantics.
