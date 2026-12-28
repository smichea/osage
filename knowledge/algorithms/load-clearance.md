---
type: Algorithm
title: Clearance for a person and their load
description: Route differently sized people on one timed map and require space at their starting positions.
resource: https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/lib.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [navigation, placement, authoring, missions]
sources:
  - id: annotated
    title: Harabor and Botea, Hierarchical Path Planning for Multi-Size Agents in Heterogeneous Environments
    resource: https://www.harabor.net/data/papers/harabor-botea-cig08.pdf
  - id: recast
    title: Recast Navigation height and radius
    resource: https://recastnav.com/structrcConfig.html
generated: { by: "OpenAI/Codex", at: "2026-12-20T20:41:23Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

A runner and a porter both have passes. A small opening saves
eight ticks. The load touches a jamb. Rejecting the short route
after search would miss the long way around.

# Idea

Annotate the shared graph with clearance and compare each
traveller to it during the search[^annotated]. Keep admission
independent of how a client draws the crossing.

# Method

1. Give the person or candidate role an optional size. Width is
   the side of a square aligned with the axes of the floor.
   Height starts at the floor. Include equipment that stays with
   this person for the whole run. Both dimensions are positive
   whole centimetres. The position used for sight stays separate.
2. At a [room anchor](room-construction.md), double the smallest
   distance to any of the four walls. Use this width and the
   ceiling height above the floor. Each door link gets the span
   length and the height from floor to lintel. An author may
   supply limits on other anchors and links.
3. At a constrained location both dimensions must be strictly
   smaller than the available space. Test fixed placements, each
   candidate slot, and arbitrary route origins, including trips
   back to the same point. For [slot assignment](cast-placement.md)
   consider identical rows only with equal sizes and needs.
4. During [timed search](timed-routes.md) check both the link
   and its destination before relaxing an edge. Apply the same
   test during [mission expansion](mission-scope.md). Never
   remove a door from the common map on one traveller's failure.

# Invariants

A square fitting strictly at both anchors and the connecting
opening can reach the opening in the two otherwise empty rooms.
Align inside the first room, cross along the normal, then move
inside the second. Real coordinates suffice for this existence
test. Integer display positions need a separate [course](loaded-doorways.md).

The new restrictions are constant over the visit. Waiting remains
possible at any reachable anchor. Earlier arrival still dominates.
Permissions and schedules remain necessary. The person receives
no new information. Dimensions absent from an old draft stay
absent on serialization. A changed size binds a new build.

# Cost

Two optional integers per person, role, anchor and link. A constrained
search adds a destination lookup in the ordered anchor map and at
most four dimension comparisons per eligible edge. The earlier
asymptotic bounds hold. Different sizes can require the general
slot matcher even in the absence of trip requirements.

# Failure modes

A missing size follows the point rules. An unspecified clearance
places no restriction on the query. A room anchor must have space
even next to an open side. This conservative rule reserves the
person entirely inside the room at rest. The model omits turning
a load sideways, crouching, acceleration, changes of load,
thick doors and moving obstacles. Authors control traversal time.

# Alternatives

Recast can erode walkable space during a build for a given radius
and account for headroom[^recast]. The applicable correctness
reference for this tiny map is one separately filtered graph per
size with every time state retained. D-990 targets the same
reachability on one graph. The comparison measures agreement and
the consequences of ignoring size. It provides no speed comparison
to a navigation mesh.

# Oracle

On 20 December 2026 run

```sh
cargo test -p osage-world-build --lib tests::clearance -- --nocapture
cargo test -p osage-scenario --test library
```

The [independent expansion](https://github.com/smichea/osage/blob/main/crates/osage-world-build/src/tests/clearance.rs)
checks 128 edge subsets, two pass sets, 48 sizes and a point,
and four destinations. Each of 50,176 queries agreed. Across
the last-stop queries 1,292 arrivals took longer than for the
point and 3,546 destinations became unreachable. All reachable
links and earliest times also agreed. Fixed starts, identical
roles, a mixed pair and a required trip test placement.

The [relay](https://github.com/smichea/osage/blob/main/crates/osage-scenario/tests/library.rs)
holds a report fixed. A 99 by 209 cm load fits the 100 by 210 cm
opening. Equality on either axis fails. Four variants replay from
all 25 cuts. In four rooms a 60 cm load arrives at tick 8. At
100 cm the same report leads to three different links and arrival
at 16. Extending the exclusive deadline from 9 to 17 changes the
outcome. Four archives restore on the detour and refuse the
smaller load's package.

# Reuse

Set `Person.size` or `placement::Role.size` to a `Size`. Generated
cohorts inherit the role's dimensions. For a manual feature set
`Anchor.clearance` or `Link.clearance`. The assertions supporting
the respective person or feature must cover the measurement.
Review the changes in people, access, links and trip witnesses.

[^annotated]: [Multi-size path planning](https://www.harabor.net/data/papers/harabor-botea-cig08.pdf).
[^recast]: [Recast configuration](https://recastnav.com/structrcConfig.html).
