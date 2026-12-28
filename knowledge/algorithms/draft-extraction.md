---
type: Algorithm
title: Extracting a draft
description: Convert an existing mission into three reusable editions and retain its interpretations and provenance.
resource: https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/library/extraction.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [authoring, missions, provenance]
sources:
  - id: asam
    title: ASAM catalogue reference resolution
    resource: https://publications.pages.asam.net/standards/ASAM_OpenSCENARIO/ASAM_OpenSCENARIO_XML/v1.3.1/09_reuse_mechanisms/09_06_resolve_catalog.html
generated: { by: "OpenAI/Codex", at: "2026-12-21T05:03:19Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

Editing a flat source by hand to seed a library can omit a supporting
claim, give two people the same ID or drop an unresolved question.

# Idea

Define an inverse for [library assembly](experience-library.md) on
the typed data of a complete draft. Every field has one owner. The
author chooses the namespace and product keys explicitly.

# Method

Check the structural brief and contract. Destructure the draft and
its blueprint exhaustively. Move dated assertions, spatial constraints,
motion and available slots into the setting. The population owns
positions, policies, vocabulary, possessions and prior information.
Move all [dated actor records](dated-actors.md) into that population,
including absent and currently unsupported alternatives.
The mission owns required journeys, opportunities, speech, agreements
and objectives. Keep the brief, metadata and source revision in the
recipe. Give each reading a selection and bind it to its original
typed inputs as for [dated proposals](dated-proposals.md).
When a question provides a [date](question-dates.md) or names a
[place or episode](question-subjects.md), include the normalized
restrictions in each setting binding. Ordinary extraction preserves
the original recipe format without these fields.

# Invariants

* Reassembling the original products gives the same typed draft.
* Questions, evidence choices and author intent survive export.
* Extraction grants no new consent or world action.
* The private run still identifies the original form of its source.

# Cost

Moving the three products does not clone their fields. For k readings,
the current binding serializes the setting k times and the other
editions once. Additional storage consists of k selections and pins
and a temporary serialization. There is no new runtime mechanism.

# Failure modes

A malformed contract or duplicate reading stops extraction. Unanswered
questions remain available for review and block selection. Updating a
bound edition in place requires a fresh review. The binding is a local
drift check. Someone able to edit all inputs could recompute it.

# Alternatives

ASAM catalogue references permit separately authored records.[^asam]
A manual conversion is flexible but requires another field-by-field
comparison. This operation preserves the original explicit roster.
It never infers a [group](shifted-cohorts.md) from similar roles.

# Oracle

`cargo test -p osage-scenario --lib --test extraction --test connection`
round-trips the five historical exercises and one other authority
through typed JSON. Compare all ten historical readings including
three failures, all 164 commits of the chosen readings and two
9,000-tick journeys under the station rules. An archive from the
original draft must be rejected by the newly sourced package.

# Reuse

Call `Draft::into_library` with `ProductKeys`, then index with
`Library::new`. The [author guide](https://github.com/smichea/osage/blob/main/design/16-experience-library.md)
includes a local export and a separate preview.

[^asam]: ASAM OpenSCENARIO XML 1.3.1, resolving catalogue references.
