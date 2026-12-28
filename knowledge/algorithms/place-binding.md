---
type: Algorithm
title: Dated place binding
description: Bind a stable place to approved local points and test inclusive distance under bounded uncertainty.
resource: https://github.com/smichea/osage/blob/main/crates/osage-history/src/place.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, provenance, geometry, authoring]
sources:
  - id: pleiades
    title: Pleiades technical introduction to places
    resource: https://pleiades.stoa.org/help/technical-intro-places
  - id: proj
    title: PROJ geocentric to topocentric conversion
    resource: https://proj.org/en/stable/operations/conversions/topocentric.html
  - id: uncertainty
    title: RFC 7459 representation of uncertainty and confidence
    resource: https://www.rfc-editor.org/rfc/rfc7459.html
  - id: prov
    title: W3C PROV-O derivation
    resource: https://www.w3.org/TR/prov-o/#wasDerivedFrom
generated: { by: "OpenAI/Codex", at: "2026-12-21T03:21:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A place name can cover several locations. A catalogue may support a
historical event without identifying a single measured position.
An author needs to know which point records justify an anchor and
whether positional error can change a distance decision.

# Idea

Separate the place from its names and locations[^pleiades]. Specify
a local east, north, up frame[^proj] with a named origin and datum.
Distinguish a spatial bound from a confidence estimate[^uncertainty].
Here each point has a declared maximum displacement in centimetres.

# Method

Start from an [approved slice](../modules/osage-history.md). Filter
site editions by stable place ID. Require a selected assertion whose
subject is that ID and whose property is `place`. Its validity must
already cover the whole requested period at the chosen revision.
Require a unique matching edition.

When the identity spans changes of plan, give each drawing an
`edition_assertion`. Generate the assertion fields with
`Site::edition_fields()`. The property `site_edition` groups competing
drawings for the place under the same evidence choice. For example,
place 4, site 5 and frame `test/1` give the following three fields.

```json
{"subject":4,"property":"site_edition","value":"5 @ test/1"}
```

All drawings for an active identity must either cite a plan or leave
that choice to the identity alone. In the first mode only a site with
its own dated assertion selected is eligible. A gap stays inactive.
Overlapping claims require an explicit choice before binding. In the
second mode two sites with the same identity remain ambiguous even
when only one has complete point coverage. Resolve the plan before
checking its points. Never switch to a different plan to repair a
missing measurement.

An identity-only drawing is usable only if the slice has no selected
`site_edition` for that place. A plan survives a change of identity
when its own dates and catalogue revision still apply. If the drawing
is missing or still cites a previous identity, the fallback drawing
fails with `InvalidEdition`. Even a matching drawing ID requires an
explicit link to the selected assertion. Plans for other places
have no effect.

Use local integer centimetres in the order east, north, up. Require a
record locator and separate coordinate evidence for each point.
Process the [documentary graph](evidence-lineage.md) in source-first
order. Each claim inherits the weakest status among its own declaration
and all required branches[^prov]. Any invented prerequisite requires a
synthetic point. This includes a measurement whose
[dated presence is assumed](uncertain-boundaries.md) or implied by a
[shared change](shared-changes.md). Otherwise any inferred support requires an inferred
point. Surveyed points require supported claims throughout. A missing
documentary family leaves ancestry incomplete without implying invention.

For a surveyed point, one directly cited selected assertion must match
the exact measurement. Use `site.survey_fields(point)` to generate its
subject, property and value. For point 2 of place 4, site edition 5,
in frame `test/1`, a measurement at the origin with a 2 cm bound gives
the following fields.

```json
{"subject":2,"property":"position_cm/4/5","value":"0,0,0 +/- 2 @ test/1"}
```

The three signed integers are east, north and up in centimetres. The
unsigned bound is the maximum Euclidean displacement. The frame ID
follows the final separator verbatim. Keep the exact punctuation and
spacing. The author supplies the assertion ID, applicable dates, source,
rights and approvals independently. Other supported references can
provide context alongside a measurement.

Check the combined status of the coordinate claims. Add the identity
and optional edition assertions to the output for traceability.
They affect the coordinate status only through dependencies of a
coordinate claim. Reject any other direct `place` or `site_edition`
assertion on a point, including an
inferred or synthetic point.
Sort points and evidence by ID.

For distinct points, let d be the distance between reported centres,
e the sum of the two error radii and r the inclusive threshold.
All permitted separations lie within the threshold if d + e ≤ r.
All are outside if d > r + e. Otherwise return `Uncertain`.
For the same point ID, the separation is zero.

Compare squared distances directly. For the inner limit first check
that r − e is nonnegative. For the outer limit expand the square of
the three-term sum into nine unsigned products. Each product fits in
128 bits. Accumulate the low word and a separate count of carries.
Compare the high words first.

# Invariants

Names never serve as keys. No point of another place substitutes for
missing coverage. A place assertion alone cannot authorize coordinates.
The choice of axis order, unit and bound is explicit. Equality at the
inner limit is within range. Equality at the outer limit with positive
uncertainty admits both outcomes.

# Cost

For S site editions, P chosen points and E evidence references,
ordered indexing and sorting take O((S + P + E) log(S + P + E + 1))
plus lookups in the historical slice. Storage is O(S + P + E) plus
copied strings. Locating IDs by scanning a site takes O(P).
Classifying a pair of supplied positions takes constant work.
During graph validation the status calculation adds one stored status
per claim and a comparison per dependency. Shared prerequisites need
no repeat traversal at binding time.
Survey validation formats two temporary strings per measured point and
compares the expected fields with its direct citations.
Each qualified drawing adds one assertion lookup and one extra ID
per point in the result. For A catalogue assertions the scenario
compiler also checks inactive bindings in O((S + A) log(S + 1))
time and O(S) index space when there are qualified drawings.
A unique identity-only candidate adds a single scan of the selected
assertions and constant auxiliary space during binding.

# Failure modes

Missing and inactive places have different diagnostics. A slice alone
cannot distinguish an excluded date from a superseded revision.
Ambiguous editions, invalid frame declarations, duplicate point IDs,
missing locators and unsupported kinds stop binding. A human must still
verify survey provenance, transforms and the validity of the stated
bounds. Assign a new frame ID when changing the origin, orientation
or datum. The assertion refers to that versioned identifier. It cannot
detect reuse of the same ID for a different frame in another catalogue.
The classifier assumes independently varying error balls.
It does not bound [visibility through obstacles](sight-segment.md).

# Alternatives

The [place and time study](https://github.com/smichea/osage/blob/main/research/16-place-time.md)
covers coordinate operations and uncertain evidence. D-887 accepts
already transformed points. A free-standing synthetic stage can test
communication but supplies no binding to a dated site. Automatic
geocoding could silently choose among different places with one name.
D-903 replaces direct status checks for maps with lineage. A direct
check can miss an invention behind a supported intermediate record.
D-911 adds a measurement check because even a fully supported narrative
can establish a sighting without giving a position.

# Oracle

Run `cargo test -p osage-history tests::place`.
The [controls](https://github.com/smichea/osage/blob/main/crates/osage-history/src/tests/place.rs)
check period and revision changes, ambiguous editions, evidence kinds,
missing locators and canonical ordering. All 163,296 small coordinate
and threshold cases agreed with independent square-root bounds.
Separate cases exercise the full signed coordinate span and sums
beyond 128 bits. No geographic accuracy or throughput was measured.

The status check matched 5,120 independent prerequisite closures on
all 1,024 ordered five-node graphs. A shared chain of 4,096 dependencies
propagated an invention iteratively. Other cases check indirect inference,
identity-only references, unknown claims and supported leaves without
a declared family.

On 2026-12-20 the direct Rust tests rejected ten substitutions in both
the plain and lineage-aware resolvers. These changed the place, site,
point, frame, each of three axes, error bound or citation type. A
narrative and another place identity both failed as sole survey evidence.
A second dated edition with its own measurement passed. The same tests
check that an unavailable citation takes precedence over a kind mismatch.

D-933 checks 40 date and revision pairs with two input orders, a
stable identity, a drawing change, a later correction and a gap.
The [relay test](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/site_editions.rs)
compares both readings against separate single-plan inputs. The
first target is exactly 500 cm away and the relay succeeds at tick
8. Moving the target one centimetre beyond that limit prevents the
sighting. Both runs reproduce after saving and loading. Cross-loading
fails. All positions are synthetic and exact for this test.

[D-967](https://github.com/smichea/osage/blob/main/design/adr/967-selected-site-edition.md)
reproduced a fallback to drawing 5 despite plan 30 selecting drawing 6.
The regression checks both resolver paths with drawing 6 present and
omitted across three date and revision pairs. An unrelated plan stays
selected throughout. A further control checks an explicit conflict
choice before and after restoring the evidence link to drawing 5.

# Reuse

Check `Site::references()` against the complete catalogue, including
inactive editions. Check each declared edition against its catalogue
assertion using `Site::check_edition`. Build `place::Resolver` from the selected slice and
its selected lineage records. Keep each record's requirements intact.
Call `resolver.resolve(place_id, sites)` before taking the validated pair
with `into_parts()`. Use `place::resolve` for maps without lineage.
Match the frame ID to the physical blueprint. Map each
point ID, position and evidence to an anchor. Keep the resolved site
for provenance and uncertainty. Use `Site::range` on static points
or `classify` with positions from [moving frames](moving-anchors.md)
and bounds valid at the requested tick.

[^pleiades]: [Pleiades places, names and locations](https://pleiades.stoa.org/help/technical-intro-places).
[^proj]: [Local ENU axes in PROJ](https://proj.org/en/stable/operations/conversions/topocentric.html).
[^uncertainty]: [RFC 7459 on location uncertainty and confidence](https://www.rfc-editor.org/rfc/rfc7459.html).
[^prov]: [PROV-O derivation](https://www.w3.org/TR/prov-o/#wasDerivedFrom).
