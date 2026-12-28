---
type: Algorithm
title: Stated origins
description: Let a person require distinct stated origins before acting on a private belief.
resource: https://github.com/smichea/osage/blob/main/crates/osage-minds/src/corroboration.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [decisions, observation, memory, planning]
sources:
  - id: study
    title: Human decisions under incomplete information
    resource: https://github.com/smichea/osage/blob/main/research/17-human-decisions.md
  - id: prov
    title: The PROV Ontology
    resource: https://www.w3.org/TR/prov-o/
generated: { by: "OpenAI/Codex", at: "2026-12-21T02:47:01Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two trusted readers repeat one account of a poem's authorship. A
listener will postpone returning a borrowed copy only after hearing
two distinct accounts[^study]. Counting readers alone would change
the listener's plans on the strength of a single rumour.

# Idea

Distinguish an immediate speaker from the origin they name[^prov].
Give each listener a local label for each origin they can distinguish.
Require a minimum number of labels for selected goals. Keep the person's
belief and the decision about acting on that belief separate.

# Method

Build one index from goal IDs to positive minima and another from
observation IDs to stated origins. The [private agenda](private-agenda.md)
checks time, agreement and available responses first. For an eligible
goal with a minimum, inspect only the observation IDs that currently
support its proposal. Skip undisclosed origins. Insert the remaining
labels into an ordered set until the minimum is met.

On success keep the complete proposal. Otherwise record
`Uncorroborated { known, required }` and continue ranking other goals.
For example, labels 7, 7 and 9 satisfy a minimum of two. When the report
naming 9 expires, only one distinct origin remains.

Use `Corroboration::count_up_to` for fixed attributions alone.
`Mind::count_origins` combines these with [names received during play](citing-an-account.md)
on the active support for one belief. The agenda, `Mind::report_need`
and [report confirmation](confirming-a-report.md) all use this
count. Without a fixed table only admitted citations count.

# Invariants

Knowledge of a label confers no belief. Rejected, superseded, expired
or undelivered observations contribute nothing. A repeated label adds
no credit regardless of speaker count. Extra labels cannot settle
a dispute. If [personal checks](personal-checks.md) permit a preference,
only the leading reports count. Neither the checked questions nor other
reports count as extra origins. The selected reports retain their
original IDs, including repetitions and unattributed reports. The mechanism never reads hidden ancestry.

`Corroboration::stated_origins` counts all labels on the person's
current support, even when the goal threshold is smaller. The
[region host](../modules/scenario-host.md) exposes the count only
through the assigned seat. It never exports the attribution table.

# Cost

For G goals, R requirements and A fixed attributions, construction takes
O(RG + R log(R + 2) + A log(A + 2)) time and O(R + A) space.
A candidate needs one requirement lookup. Checking S supporting reports
with C retained citations costs at most O(S log(A + C + 2)) additional time and O(min(S, M)) temporary
space for a minimum M. The ordinary agenda path builds no origin sets.

# Failure modes

Reject two labels for one observation, repeated goal requirements, unknown
goals and zero minima. Each observation can name at most one origin.
A role can be deceived by false attribution. Local labels establish
neither independence nor historical accuracy. Never assign one label
per speaker by default. Leave ambiguous provenance undisclosed.

# Alternatives

Ordinary [mind](../modules/osage-minds.md) agreement suffices for goals
that require no corroboration. A private [prelude](private-prelude.md)
can expose actual dependencies for an author's review. Using those
dependencies automatically in a decision would reveal hidden history.

# Oracle

Run `cargo test -p osage-minds corroboration::tests`. Enumerate 64
patterns across three reports. Each is absent, unattributed or assigned
one of two labels. Compare six delivery orders and three minima against
direct presence checks for 1,152 decisions and requests for
confirmation. Require ordinary agenda
parity with empty rules. A separate control verifies that two retellings
leave a fallback obligation available. Another account frees the preferred
goal until expiry, a revision changes the count, and a contradiction
blocks the goal regardless of count.

# Reuse

Call `Corroboration::new(&goals, &requirements, &attributions)` once
per role. Supply `Requirement { goal, minimum }` and
`Attribution { observation, stated_origin }` for explicitly disclosed
accounts. Validate observation identity, recipient and disclosure in the
host. Keep the index private. Use `agenda.decide_with(&mind, now, &rule)`
after all due deliveries and on relevant expiry wakes.

[^study]: The Villon exercise separates a return commitment from an attribution.
[^prov]: PROV-O distinguishes quotation, revision and primary sources.
