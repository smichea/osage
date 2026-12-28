---
type: Algorithm
title: Documentary origins and downstream revision impact
description: Trace selected assertions to declared source families and reject corroboration by a copy.
resource: https://github.com/smichea/osage/blob/main/crates/osage-history/src/lineage.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [history, provenance, authoring]
sources:
  - id: prov
    title: W3C PROV-DM primary source relation
    resource: https://www.w3.org/TR/prov-dm/#term-primary-source
  - id: ontology
    title: W3C PROV-O revision and derivation
    resource: https://www.w3.org/TR/prov-o/#wasRevisionOf
  - id: study
    title: Place and time research
    resource: https://github.com/smichea/osage/blob/main/research/16-place-time.md
generated: { by: "OpenAI/Codex", at: "2026-12-21T03:21:11Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

Two editions can repeat a single account. An author needs to see both
uses when reviewing a correction and count the common origin once.
A selected inference may also depend on a claim that the editor rejected.

# Idea

Attach explicit genealogy to one [resolved historical slice](../modules/osage-history.md).
The author declares documentary families in context[^prov]. A copy can
refer to its antecedent or share its stable family ID across editions[^ontology].
Keep those IDs distinct from assertion IDs and catalogue revisions[^study].

# Method

1. Index each selected assertion. Accept one optional record per assertion.
   Reject unselected records, duplicate edges and unselected prerequisites.
   Store each dependency in both directions.
2. Allow an origin only on an approved, supported leaf. Leave a claim
   without declared ancestry incomplete. A supported source with
   [assumed membership](uncertain-boundaries.md) or an otherwise
   uncertain membership forced by [shared changes](shared-changes.md)
   keeps its root for impact queries. Its dated use counts as invented
   and incomplete. Documentary edges track declared source dependencies.
   Recheck the temporal links separately when dating changes.
   In source-first topological
   order, mark a derived claim complete only if every parent is complete
   and the claim is free of invention. Reject unresolved cycles.
3. For an explicit corroboration request, require a complete claim and
   at least two direct parents. Walk each parent's ancestry, collecting
   distinct family IDs. Reject any overlap between parent sets.
4. To inspect an assertion, walk toward its parents and return the known
   roots alongside the completeness flag. To review a revision, start
   with every citation of the family and walk toward dependants. Include
   the original citations. Visit each reachable claim once per query.

# Invariants

A copy adds no origin. Reordering records and requirements preserves
the graph. Missing ancestry cannot silently support corroboration.
An invention can still depend on a revised source and appears in impact
results. Documentary approval and dating remain separate checks.

# Cost

For V selected assertions and E distinct dependencies, the graph uses
O(V + E) storage. Indexing and topological processing take
O((V + E) log(V + 1)) ordered-map work. A query uses that same bound
on its reachable subgraph with lookups in the full index. Each explicit
corroboration adds one ancestry query per direct branch. Shared ancestors
may be revisited across queries. No transitive closure is stored.

# Failure modes

A wrong family declaration can conceal common ancestry. Distinct family
IDs carry the author's judgment. URLs, editions and approved rights alone
establish no independence. A missing record yields incomplete coverage.
Impact lists indicate what to review. They do not prove any claim false.

# Alternatives

[D-880](https://github.com/smichea/osage/blob/main/design/decisions.md)
compares direct assertion references and repeated scans with a reverse
index. Repeated scans avoid the extra index but can require one pass per
level on a chain ordered from the last dependent to its source.

# Oracle

Run `cargo test -p osage-history lineage -- --nocapture`. The
[lineage tests](https://github.com/smichea/osage/blob/main/crates/osage-history/src/tests/lineage.rs)
on 2026-12-20 checked all 1024 edge subsets respecting one fixed order
of five claims. All 5120 family impact sets matched independent repeated
scans. Upstream family membership agreed at all 25,600 claim checks.
A 4096-claim chain worked in both directions without recursion.
Other cases cover a rejected alternative, cycles, an invented intermediate
claim and a copy at a different locator. These counts measure logical
coverage. Runtime and memory in production catalogues remain unmeasured.

# Reuse

Select records by assertion ID after resolving the catalogue. Preserve
all edges on each selected record. For example, two citations may declare
`{"assertion":1,"origin":81}` and `{"assertion":2,"origin":81}`.
Then `{"assertion":3,"requires":[1,2],"corroborated":true}` fails.
Omitting the corroboration request retains the dependency on family 81.
Intersect affected claim IDs with the consuming package's references to
locate settings or roles to review.

[^prov]: PROV-DM treats the primary source relationship as contextual.
[^ontology]: PROV-O distinguishes revisions and quotations within derivation.
[^study]: Historical dates and catalogue availability are distinct.
