---
type: Algorithm
title: Learning from personal checks
description: Use earlier predictions checked by one listener to choose an action while a fact remains disputed.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/experience.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, observation, memory, planning]
sources:
  - id: beta
    title: Jøsang and Ismail, The Beta Reputation System
    resource: https://sites.cc.gatech.edu/fac/Charles.Isbell/classes/reading/papers/josang/JI2002-Bled.pdf
  - id: travos
    title: TRAVOS, Trust and Reputation in the Context of Inaccurate Information Sources
    resource: https://kclpure.kcl.ac.uk/portal/en/publications/travos-trust-and-reputation-in-the-context-of-inaccurate-informat/
generated: { by: "OpenAI/Codex", at: "2026-12-20T12:42:27Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Two guides disagree about a meeting. How can a courier choose which
directions to follow without reading the goal verdict, seeing through
walls or turning a guess into knowledge?

# Idea

Use the listener's own comparisons of earlier predictions with later
sightings. A smoothed fraction based on direct results[^beta] ranks
informants for a single goal. The [agenda](private-agenda.md) can act
on that preference while the listener's answer to the question remains
`Conflict`.

# Method

A [scenario](../modules/osage-scenario.md) may declare `Signal.check`
with a goal, a nonempty list of sight IDs and evidence for comparing
the episodes. The [scheduler](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority/assessment.rs)
checks the observer, time, topic, revision and subject. Alternative
positions require one named subject at distinct targets. All graded
forecasts of the same question for this listener and goal must name
the same set of sights. Keep these at a fixed time. A [search](deliberate-search.md)
whose success time varies cannot grade a prediction. Sort reports and sights by ID.

After all observations at the tick, compare an earlier admitted
interpretation with the listener's own admitted sight. Require both
reports to be current and unambiguous for their respective sources.
The question must differ from the goal topic. Record at most one
assessment for each goal, informant and question. A missed sight earns
neither credit nor a penalty.

When testimony about the goal conflicts, score each active source
once by `(matches + 1) / (checks + 2)`. Compare integer cross-products.
Withhold the action if the listener has firsthand evidence in this
dispute, the highest score is at most one half, or the leaders disagree.
Otherwise map the leading value to the goal's response. Only the leading
reports count toward [stated origin](stated-origins.md) requirements.
The proposal separately records the other reports and the checks used.

# Invariants

Beliefs, relay rights and direct policy proposals are unchanged.
The private [explanation](scenario-supports.md) of each check names
both observations. The authored reason for comparing two questions
never supplies a result. No score depends on the speaker's unspoken
meaning, a third party's opinion, objective success or future evidence.

# Cost

For one checked forecast, resolving the question scans R retained
reports with O(log(S + 2)) ordered lookups for S sources. Each
candidate sight adds two ID lookups. Each goal and informant can hold
at most 255 distinct assessments. The compiler rejects larger histories.
The largest product is 256 × 257. A disputed decision scans active
reports and up to 255 assessments per active source, then sorts the
check IDs. Clones share a listener's history until a write copies it.
Listeners with no assessments allocate no history.

# Failure modes

A single lucky prediction can motivate a bad choice. The author must
justify treating the checked questions as comparable and choose a
stable meaning for each. The model neither detects collusion nor
estimates actual truthfulness. A subject outside all sight lines leaves
the question unanswered.

# Alternatives

Ordinary agreement remains sufficient for uncontested reports. Without
checks, disagreement blocks a proposal. Systems such as TRAVOS[^travos]
also consider opinions supplied by others. This policy accepts only
the listener's comparisons.

# Oracle

`cargo test -p osage-minds experience::tests` compares 784 pairs of
small histories to a separate scale with denominator 840. It also
checks the bound, duplicate questions and evidence timing.

`cargo test -p osage-scenario --test personal_checks` holds all four
messages constant. Seeing the traveller at gate 2 makes the courier
choose gate 3 and arrive at tick 25. Seeing the traveller at gate 3
leads to gate 2 at tick 21. Without a sight the courier waits. Both
moving branches yield one match and one mismatch. Neither permits
a relay. Check the same outcomes after reordering, checkpoint restore,
compaction and archive replay. A bounded search needs 26 input frames
to witness success. The [host](../modules/scenario-host.md) compares
both runs with an assigned traveller at three region rates.

# Reuse

Call `Mind::check_report` only after a complete tick of admissions.
The caller guarantees that the later report is a direct sight.
Use `Agenda::decide_with` for the resulting action. Preserve check
records in the same private checkpoint as the observations.

[^beta]: Jøsang and Ismail derive the estimate from positive and negative outcomes.
[^travos]: Teacy and co-authors study trust in the presence of inaccurate opinions.
