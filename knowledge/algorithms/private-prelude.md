---
type: Algorithm
title: Private prelude
description: Compile opening memories from direct perceptions and dated encounters.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/prelude.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [simulation, observation, memory, population]
sources:
  - id: jason
    title: Jason 3.3.0 message semantics
    resource: https://jason-lang.github.io/api/jason/stdlib/send.html
  - id: study
    title: Human decisions under incomplete information
    resource: https://github.com/smichea/osage/blob/main/research/17-human-decisions.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T04:24:47Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A speaker learns of a changed appointment. Which people already know
when the mission starts? The author needs to explain each memory, even
when two sources disagree or an earlier claim has expired.

# Idea

Simulate only dated private deliveries and speaking opportunities before
the opening tick[^study]. Preserve the immediate source[^jason] and keep
the full chain of supporting IDs in a separate author record.

# Method

Resolve [dated actors](dated-actors.md) first. Their policies and words
apply unless an [earlier profile](earlier-speech.md) covers the event. Reject explicit opening memories
on the selected cast when a prelude is present.
Give each actor a [mind](../modules/osage-minds.md). Start with an empty
memory. Queue direct perceptions and encounters by tick, deliveries first,
then by ID within each phase. A direct perception requires a trusted
self-source. An encounter requires two distinct actors and an explicit
contact decision. For admitted contact, resolve the speaker's topic at
dispatch. Require agreement on a known value and freeze the support IDs.
In a shared code deliver that value. When a language is specified,
deliver its form and use the listener's interpretation. Schedule
delivery strictly later. Apply the observer's trust policy at receipt.
With [word learning](learned-words.md), update listening windows
after all deliveries of one tick. This adds the cost of processing
the listener's simultaneous perceptions and retaining their windows.

At the opening, retain the maximum revision per source and topic even
if it has expired. Keep every active report at that revision, including
disputed alternatives. Reset earlier observation and delivery times to
mission tick zero, subtract the opening tick from remaining expiries
and mark inherited reports as memories. A new delivery at zero can
still supply a fresh reason to act.

# Invariants

A future perception cannot affect an earlier dispatch. Each successful
relay advances delivery time, so following parent IDs backwards always
terminates. A denied encounter contributes no memory. An expired
revision cannot be undone by stale mail. The observer sees the immediate
speaker. Only the privileged author receives the ancestry and outcomes.

# Cost

For N input events the queue handles at most 2N entries in total with
O(log(N + 2)) work per insertion or removal. Empty ticks cost no work.
Add ordered actor lookups, linear trust checks and one evidence query
per admitted speaking opportunity. For R records in the speaker's mind
a query costs O(R log(R + 2) + 1). Copying the policies, retaining
reports and preserving all parent edges require space proportional to
their combined sizes. Parent lists can grow quadratically across many
retellings of a heavily corroborated claim. [Earlier speech](earlier-speech.md)
adds sparse interval lookups and evidence per exchange.

# Failure modes

Reject duplicate actors or event IDs, invented hearsay supplied as direct
perception, invalid dates and deliveries at or after the opening tick.
The host validates presence, audibility, evidence and revision labels.
Each retelling has its own declared expiry. A speaker forgetting a fact
does not automatically make listeners forget. A later change of trust
applies to new deliveries. It cannot change an earlier decision.

# Alternatives

Direct initial records suffice when their origin is already justified.
Jason supports general message processing. This bounded pass reconstructs
one particular mechanism, the evidence for an opening belief under the
same revision and expiry rules used during the mission.

# Oracle

Run `cargo test -p osage-minds prelude::tests`. Compare a live opening
with continuous time across six ticks and two topics, including a stale
delivery after exclusive expiry. Check ordered support IDs, beliefs and
proposals. Reverse the input lists in a two-hop relay. Require the same
opening and exact parent chain 4 → 2 → 90 even though the original
source has since revised its claim. The five controls also cover absent
contact, same-tick relay attempts, disagreement, trust, invalid inputs
and the distinction between recall and fresh evidence at zero.

# Reuse

Reserve every `Prelude::ids()` entry against mission observations,
including blocked attempts. Supply absolute prelude ticks in the mission
clock's units. Use `Prelude::compile(&policies)` for the shared code with
fixed trust, `compile_with` for language and profile histories, or
`compile_for` to include each person's listening rules. Clone each
`Opening::mind(actor)` into its private checkpoint. Use `memories` for
explanations and scheduling expiry wakes. Loading that flattened list
alone loses listening windows, revision history and the distinction between memory and
fresh delivery. Preserve the source prelude with `parents` and `outcomes`
for private inspection. Recompile after changing a prior encounter.

[^jason]: Compare source attribution when a message is received.
[^study]: Use causal delivery and separate what each person knows.
