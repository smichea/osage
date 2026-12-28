---
type: Algorithm
title: Language contact
description: Express a private claim and interpret its form using a listener's own vocabulary.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/language.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [simulation, communication, memory]
sources:
  - id: gf
    title: Grammatical Framework tutorial
    resource: https://www.grammaticalframework.org/doc/tutorial/gf-tutorial.html
  - id: ontolex
    title: Lexicon Model for Ontologies
    resource: https://www.w3.org/2016/05/ontolex/
  - id: study
    title: Human decisions under incomplete information
    resource: https://github.com/smichea/osage/blob/main/research/17-human-decisions.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T04:24:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A person may hear a message without knowing its meaning. Two listeners
can disagree about the same words. An interpreter who misunderstood
a claim can pass that misunderstanding to another person.

# Idea

Separate generation from interpretation[^gf] and distinguish a form
from its meaning[^ontolex]. For a finite set of authored propositions,
assign each actor independent abilities to speak and understand.
Apply trust only to the interpretation available to that listener[^study].
For [earlier speech](earlier-speech.md), use each participant's
vocabulary at their end of the exchange.

# Method

Compile one ordered index for each direction. The speaker's key is
(actor, language, topic, value). The listener's key is (actor, language,
form). One form represents a complete proposition. Canonicalize author
references by sorting and deduplicating each entry's evidence.

At dispatch, resolve the speaker's [mind](../modules/osage-minds.md) for
the topic and tick. Require a known belief. For ordinary speech
`Book::encode` looks up its expression. An explicitly authorized
[alternative](alternative-reports.md) uses `Book::express` on the
chosen meaning. Both paths use the same expression index.
A [speaker waiting to convey a claim](relay-window.md) only encodes it
at the first successful send. Earlier failed attempts supply no form.
Record the supporting observation IDs privately. Send the language
and form for interpretation. An optional [cited name](citing-an-account.md)
travels separately and becomes available only on admission. After physical delivery, look up the
listener's own interpretation. If none exists, record a hearing.
It can contribute to [a later reading](learned-words.md).
Otherwise build a new observation from the immediate speaker using the
listener's topic and value. Apply attention and the listener's policy.

# Invariants

A vocabulary entry alone never creates knowledge. A person can understand
a language without speaking it. An interpreter needs their own
evidence on the topic. A relay's immediate support refers to its
own observations. Only the selected meaning needs a spoken form.
Keep the speaker's reasons, author references and other people's readings
out of the delivered content. A misunderstood value can still be trusted.

# Cost

For N entries and at most K evidence IDs per entry, construction takes
O(N log(N + 2) + NK log(K + 2)) time and O(N + NK) space. Each direction
costs O(log(N + 2) + K) per lookup including copying author references.
Encoding also pays for one private belief query and its support IDs.

# Failure modes

Reject duplicate keys in a direction, empty author evidence and entries
with neither ability. Unknown, disputed or inexpressible claims block
dispatch. A missing reading gives no observation. The world validates
actor and language identities, evidence, physical delivery and chronology.
Author the revision visible to the listener consistently with the topic
they understand. Different topics may collapse into one reading.
`Book::listener_topics` enumerates possible interpreted topics per
expressible form for the private [revision check](report-revisions.md).
This includes possible misinterpretations and omits unknown forms.
When a listening rule exists, use `Book::possible_topics` with its
fallback topic to cover words that can be learned later.

# Alternatives

Direct delivery suffices for a shared code. Grammatical Framework can
generate and parse structured utterances with several possible analyses.
This finite table requires one interpretation per listener and form.
It does not infer proficiency, resolve contextual ambiguity or translate
free text.

# Oracle

Run `cargo test -p osage-minds language::tests`. Compare all 24 input
orders of four entries with independent linear search over three actors,
two languages, two topics, three values and three forms. Expect 864
expression and 432 reading matches. In a separate relay, a speaker means
topic 1 value 2. A bilingual listener reads topic 3 value 4 and can
express it in another language only after admission. The third person's
mind must match direct delivery of the second claim. Other controls cover
expiry, conflicting reports and invalid vocabularies.

# Reuse

Compile `language::Book::new(&entries)` inside the authority. Use
`encode(&mind, topic, language, now)` at dispatch. Preserve the resulting
`Speech` for private diagnostics. Call `decode(actor, utterance)` only
after hearing. Use `Mind::interpret` to include learned words.
Feed a successful interpretation to `Mind::observe` in
a new addressed report. Keep author references separate from observation
IDs throughout the causal record.

[^gf]: Compare parsing and linearization in the multilingual grammar examples.
[^ontolex]: The community report distinguishes lexical entries, senses and references.
[^study]: The private decision model separates delivery, comprehension and admission.
