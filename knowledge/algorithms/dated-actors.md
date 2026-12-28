---
type: Algorithm
title: Dated actors in a shared population
description: Select one supported position and private profile per identity or record a supported absence for that visit.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/actor_editions.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, population, history]
sources:
  - id: tei
    title: TEI P5 state
    resource: https://tei-c.org/release/doc/tei-p5-doc/en/html/ref-state.html
  - id: matsim
    title: MATSim HasPlansAndId
    resource: https://raw.githubusercontent.com/matsim-org/matsim-libs/master/matsim/src/main/java/org/matsim/api/core/v01/population/HasPlansAndId.java
  - id: sumo
    title: SUMO person plans
    resource: https://sumo.dlr.de/docs/Specification/Persons.html
  - id: decision
    title: Osage D-1020
    resource: https://github.com/smichea/osage/blob/main/design/decisions.md#d-1020--bind-a-persons-position-and-private-state-to-the-same-dated-record
generated: { by: "OpenAI/Codex", at: "2026-12-21T04:04:57Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A witness understands a word after a period of training. When the
visit falls near the end of training, which words can they understand?
A change of post may also affect where they stand and who can hear
them. A selected seat alone says nothing about either skill or trust.

# Idea

Attach dated accounts to the same person.[^tei] Select one complete
record[^matsim] using the same evidence as the place. Include a
concrete start and presence interval[^sumo] for a present actor.
Compare each version with a complete population authored by hand.[^decision]

# Method

Group `ActorEdition` rows by actor and then local edition ID. Reject
duplicate keys and IDs already owned by a fixed person, placement
role or common cast member. [Groups](shifted-cohorts.md) also reserve
these IDs against reuse. Check references against the full assertion
catalogue and require that the position, member, vocabulary and
recipients of the profile's memories belong to this actor.

After resolving [shared changes](shared-changes.md) and source choices,
keep a row if all selector assertions are in the selected history.
Require one match. Record the edition, attendance and selector support
in the author's reconstruction. An explicit absence ends this step
for that actor. For a present actor, union the selector evidence into
the position, member, vocabulary entries and opening memories.
Each still needs its own supporting evidence.

Run the ordinary [placement](cast-placement.md) and private checks.
The scenario compiler builds minds and validates action producers
against the resulting cast. A [prelude](private-prelude.md) can
select [earlier profiles](earlier-speech.md) for a person's past
vocabulary and trust. Attach one complete schedule to the selected
record or supply it in the common backstory. Only active opening
memories compete with a prelude or reserve observation IDs at this
step. Keep common words and memories under their usual checks.

# Invariants

* Ambiguous attendance blocks construction. Missing evidence cannot
  prove absence. An absent person occupies no slot and has no mind.
* A required action still needs its actor. A missing slot or
  unsupported private input cannot select a different edition.
* A physical preview exposes the selected record to the author.
  Validation of the private simulation requires a review or build.
  Player observations carry no edition selector.
* [Proposal bindings](dated-proposals.md) cover the full population,
  including dormant profiles. Runtime replay needs the same build.

# Cost

For E rows and C common identities, ordered indexing costs
O((E + C) log(2 + E + C)). For R references and H claims,
support checks cost O(R log(2 + H)). Copy the selected profiles
and sort each enlarged evidence list of length k in O(k log(2 + k)).
Repeated selector IDs on different fields count toward these lengths.
The first addition can also copy the shared blueprint and vocabulary.
The flat path borrows common members and memories. No edition lookup
is needed per simulation tick.

# Failure modes

A valid date and a consistent story cannot prove the historical
person's beliefs. Policies are supplied by the author. Selection
happens at construction. Earlier communication profiles need explicit
intervals and evidence. Independently authored profiles may repeat
information.

# Alternatives

A complete population per reading gives independent control over
every participant. One list of alternatives per actor avoids copying
unrelated people and enumerating all combinations. A transition in
the setting can coordinate changes across people and objects.
Ordinary common actors need no alternatives.

# Oracle

Run `cargo test -p osage-scenario --test actor_editions -- --nocapture`.
The [ten checks](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/actor_editions.rs)
include two readings of the same visit. Both agree with independently
authored populations in space, commits and all three private
perception streams. Holding position, sound and starting beliefs
fixed, one extra word changes expiry to completion at tick 8.
A separate conversation checks trust before tick zero. Moving a lesson
between two dated editions changes a prior interpretation and hence
the relay, despite the same vocabulary at the start of play. A split
schedule and foreign or unsupported words are rejected.

The [refit control](https://github.com/smichea/osage/blob/main/design/16-experience-library.md#tie-the-persons-change-to-the-same-event-as-a-refit)
compares both runs with a single linked change against independent
decisions on training and sight conditions. The two
compatible event logs agree. Both mixed cases are possible only
when the change dates are independent.

At 512 actors with 1,024 records the selected positions, initial
beliefs and committed events match an explicit cast. Reversing one
decision changes one initial mind and zero assignments. These
checks measure behaviour and isolation. They do not measure frame
time, historical accuracy or speed relative to another simulator.

# Reuse

Try the [fictional interpreter](https://github.com/smichea/osage/blob/main/design/16-experience-library.md#change-one-persons-knowledge-at-a-date).
Inspect `Review::changes_to` for selections, assignments and private
states separately. A supported absence can free a position for
someone else.

[^tei]: TEI attaches provenance and temporal scope to a state.
[^matsim]: MATSim associates selectable plans with one identity.
[^sumo]: SUMO models person stages and departure conditions.
[^decision]: Source comparison, intended gains and constraints recorded before coding.
