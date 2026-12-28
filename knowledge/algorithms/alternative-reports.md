---
type: Algorithm
title: Choosing a report that differs from belief
description: Let a witness choose different words while preserving their own evidence and the listener's independent decisions.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/communication.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [communication, decisions, control, replay]
sources:
  - id: plan
    title: Jason 3.3.0 send
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: perspectives
    title: It Takes Two to Lie
    resource: https://aclanthology.org/2020.acl-main.353/
  - id: decision
    title: Osage D-1015
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1015--separate-a-speakers-belief-from-the-chosen-report
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A witness expects a patron to hear the answer. Can the witness
change what another person learns without first changing their
own memory? The listener might mistrust the witness or understand
a different claim. The author needs to distinguish those events.

# Idea

Allow a speaker to select attributed content[^plan]. Keep the
sender's choice separate from the listener's perception[^perspectives].
Bind the exception to one documented opportunity and a known
belief. Only the author sees why that choice was possible[^decision].

# Method

1. Attach an optional `AlternativeReport` to a
   [signal](relay-window.md). Require different `believed` and
   `said` values and selected supporting assertions. An optional
   `Motive` requires a second topic and value. The compiler checks
   provenance and retains a dependency for this rule.
2. For an autonomous speaker, resolve the private topic and its
   supporting observations at dispatch. A match for the held value
   enables a further test of the motive in the same mind. Both
   beliefs must be unambiguous and current. Otherwise use ordinary
   speech if the primary topic is known.
3. Under player control, hold that opportunity until a deliberate
   choice. A [statement](player-statements.md) always expresses the
   belief. A separately authorized `osage.scenario.contradict/1`
   identifies recipient, topic, belief and intended meaning.
   Pin the belief before and after the tick's incoming information.
   Use [the same seat](role-delivery.md), instruction slot and
   request ID cache as movement, asking and telling.
4. Admit attempts using the player's own information. Require the
   exact authored pair to dispatch through that opportunity. Test
   due opportunities in their established order and spend the
   choice once, only on dispatch. A failed match cannot revert to
   another meaning. Keep ordinary question, contact and delay rules.
   If a [confirmation rule](confirming-a-report.md) applies, count
   origins only on the held belief before selecting words. Evidence
   for a motive cannot satisfy that rule.
5. For [language](language-contact.md), look up the form of the
   chosen meaning. The speaker needs the ability to express that
   meaning. They need no form for a belief they are withholding.
   Send only the form or, on a direct channel, the chosen value.
   A divergent report cannot [cite](citing-an-account.md) the
   evidence for either the original belief or the private motive.
6. On a divergent send, record `Cause::Contradiction` between the
   [private supports](scenario-supports.md) and dispatch. Its
   parents include the current evidence and either the additional
   motive evidence or the player's earlier choice. The receiver
   applies their own interpretation, admission and agenda.

# Invariants

* No synthetic observation enters the speaker's memory. A listener
  can learn only through the usual channels. Equal wording and
  equal prior information yield equal listener pages here.
* Missing permission for the command denies a request. Missing
  contact or a missing authored alternative does not disclose
  that fact to an authorized player. The reply acknowledges the attempt.
* A correction can invalidate the chosen premise. A retry or
  a restored branch cannot silently switch the intended meaning.
* Empty additions are absent from serialized drafts and frames.
  Only a dispatch creates the private contradiction cause.
  A pending or lost report can still have a private cause.

# Cost

One optional rule per signal and one additional private belief
query for an eligible autonomous speaker with a motive. With N
retained observations and S sources for that motive, the ordered
revision lookup takes O(N log(S + 2)) time. Store its active IDs
with the other evidence. The single dispatch search is unchanged.
No extra message is required. With 256 divergent answers among
512 concurrent roles the private archive grew from 64,969 to
69,104 bytes in the measured exercise.

# Failure modes

A divergent report can happen to be correct. The mechanism
infers neither historical truth nor intent to deceive. No claim
is possible about an unknown or disputed primary topic. An
unavailable expression blocks transmission. An author must
choose credible alternatives and supply a hypothesis for each
motive. No recursive modelling of another person's mind, free
dialogue or strategic search is included.

# Alternatives

Ordinary [controlled speech](player-statements.md) is the
matched comparison. Editing the speaker's memory could change
earlier actions. Changing a listener's vocabulary instead models
a misunderstanding. A general agent plan can select content with
fewer restrictions. The additional checks here preserve private
evidence and reproducible decisions. No claim of greater realism
or higher throughput follows from this comparison.

# Oracle

* Run `cargo test -p osage-scenario --test contingencies feedback:: -- --nocapture`.
  [Matched branches](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/contingencies/alternatives.rs)
  keep the outcome, holder and reception tick fixed across six
  acceptance times, three dispatch ticks and four delays. Both
  accounts reach the reader in all 72 pairs. The reader visits
  opposite desks in 66 pairs. In six the earliest arrival is
  already outside the run. The ordinary controls match automatic
  delivery in all 72 cases. A second source arriving on the
  dispatch tick can confirm or prevent a choice. Delaying a
  motive by one tick can change the report with identical final
  speaker beliefs.
* Run `cargo test -p osage-server --lib scenario::tests::watch::ask:: -- --nocapture`.
  [Two assigned players](https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/tests/ask.rs)
  produce the same listener observations, accounts and advice
  for each meaning under different speaker beliefs. Archives
  match across region rates of 1, 30 and 60 for each history.
  Reverse all 512 assignments and repeat each instruction in
  reverse order. Both the ordinary and mixed exercises preserve
  their respective archive bytes. These are in-process checks.
* Run `cargo test -p osage-scenario-client` and `npm run build && npm test`.
  Cross-check the [Rust](../modules/osage-scenario-client.md)
  and [TypeScript](../modules/browser-participant.md) readers with
  the eight unsigned values from the ordinary statement test.
  Vary all four fields and skip identical belief and report
  values. All 3,584 requests matched in ID, action, target and
  argument bytes. This tests serialization separately from delivery.

# Reuse

Follow the [workshop example](https://github.com/smichea/osage/blob/main/design/15-authoring-prototype.md#let-a-witness-choose-another-account).
Give a [world adapter](../modules/scenario-host.md) a public rule
for who may try each assertion. Keep actual opportunities,
motives and whether the receiver could listen private.

[^plan]: Jason separates addressed content and sender attribution.
[^perspectives]: Peskov et al. (ACL 2020) recorded both participants' judgements separately.
[^decision]: The comparison, constraints and target recorded before implementation.
