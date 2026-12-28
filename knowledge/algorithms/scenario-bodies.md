---
type: Algorithm
title: Placing bodies on accepted journeys
description: Project authorized walking positions between commitments without granting contact or disclosing the route.
resource: https://github.com/smichea/osage/blob/main/crates/osage-server/src/scenario/body.rs
licence: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions
status: draft
tags: [missions, movement, rendering, region]
sources:
  - id: sumo
    title: Eclipse SUMO pedestrian models
    resource: https://sumo.dlr.de/docs/Simulation/Pedestrians.html
  - id: fixed
    title: Glenn Fiedler, Fix Your Timestep!
    resource: https://gafferongames.com/post/fix_your_timestep/
  - id: godot
    title: Godot, using physics interpolation
    resource: https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/using_physics_interpolation.html
  - id: precision
    title: Godot, large world coordinates
    resource: https://docs.godotengine.org/en/stable/tutorials/physics/large_world_coordinates.html
  - id: frames
    title: Osage moving anchors
    resource: https://github.com/smichea/osage/blob/main/knowledge/algorithms/moving-anchors.md
generated: { by: "OpenAI/Codex", at: "2026-12-20T22:32:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->


# Problem

A person accepts a route using private evidence. The region needs a
position during the crossing. A destination would reveal the future.
An instantaneous change of anchor would also grant contact too early.
Holding the previous displayed position until arrival loses every step.

# Idea

Use a fixed-duration walk on approved links[^sumo]. Separate its
current visual point from the authority's [contact rule](position-audit.md).
Interpolate consecutive committed points for display on a faster
regional clock[^fixed]. A world controls who may see the actor and
which links have suitable geometry.

# Method

1. Query the [role](https://github.com/smichea/osage/blob/main/crates/osage-scenario/src/authority.rs)
   at the last committed tick T. Before the first commit, outside
   attendance or for an unknown actor, return nothing.
2. On the chosen journey binary search for the first crossing whose
   arrival is strictly later than T. At rest use the current anchor.
   During a wait use the origin of the next crossing. Do not query
   permission for an unstarted link. Resolve each point in the
   selected moving frame at T[^frames]. At a room with a
   [reserved place](standing-places.md), use the actor's permanent
   point there for rest, waiting and the journey endpoint.
3. On an active crossing require a grant for this link. Use its
   [door course](doorway-paths.md) when present, including its
   refusal to display an unsupported crossing. With a declared
   [size](load-clearance.md), fit the [standing load](loaded-doorways.md)
   and preserve every turn. A reserved plan replaces this fit with
   the precomputed actor and link course. The course duration
   includes that person's [walking time](door-pace.md) when
   declared. A missing or withheld
   course hides the crossing. Other links require
   a straight path. For each straight leg with endpoints A and B at
   T, elapsed ticks e and duration d,
   sample each axis with `A + sign(B − A) floor((|B − A| e + floor(d / 2)) / d)`.
   The unsigned numerator fits in 128 bits for the full input range.
   Rounding a distance keeps the same result under translation.
4. The optional region track stores the previous and current
   committed points. [Reuse the endpoint](committed-body-reuse.md)
   while the host stays on one commit. Recheck permission on
   every sample. Under the default rule, when the
   region runs faster, weight the current point by the remaining
   accumulator phase divided by the region rate. Between commits
   keep both endpoints. Let the final phase saturate. At equal
   rates use the current point directly. Each required door turn gets
   the nearest regional sample, ties going to the earlier one.
   The host alone keeps the waypoint flag. With [traveller
   separation](concurrent-crossings.md), align every committed point
   to its nearest sample. All bodies use the same phase between
   these samples, including bodies on straight legs.
5. On first appearance or a skipped regional step use the current
   point for both ends[^godot]. A missing point clears the interval.
   A track belongs to one host instance even when two hosts share a
   run number. Remove the local origin in integer centimetres before
   converting to floating point[^precision]. Divide the weighted sum
   by 100 times the sum of the two weights for relative metres.

# Invariants

Only the current coordinate leaves the host for display. The actor ID,
route, observations, deadlines and motives stay on the authority.
An authorized world can give the public body a separate replica ID.
A missed sample never extends contact or changes travel. Hiding a
crossing takes effect at departure. Despawn on loss of visibility
and create a fresh track on re-entry.

# Cost

For one body, ordered lookup of a resident, active link, endpoints
and their tracks, plus logarithmic searches in crossing and key
counts. Constant extra space per visual track and one allocation
identity per host. Repeated reads at one commit take constant
work plus another permission check for an active crossing.
The smoother trails a slower authority by one
scenario tick. At 7 Hz this is about 143 ms before any network
buffer. A responsive controlled body can use the direct query.

# Failure modes

A manual link need not represent a traversable straight line. Withhold
the crossing or supply separate geometry for a curve, lift or hidden
passage. A measured centre can be uncertain. A visible trajectory
may allow a viewer to infer intent. A world needs independent
authorization of actors, audience and links. A reserved room
separates stationary people and keeps a lone traveller clear of
them. The track cannot separate simultaneous travellers. World motion on a
moving support can also look like steps to a client measuring only
world-space distance.

# Alternatives

The non-interacting SUMO model supports timed movement. More detailed
models require interaction information missing from this adapter.
The [scripted comparison](../oracles/walking-crowd.md#regional-walkers-20-december-2026)
has no private decisions. Holding a point on the slower clock costs
no interpolation delay. Projecting the next crossing could reveal
a choice before it takes effect.

# Oracle

For D-988 and D-989 see the [doorway comparison](doorway-paths.md#oracle).
Run `cargo test -p osage-world-build --lib frames::`,
`cargo test -p osage-scenario --test positions` and
`cargo test -p osage-server --lib scenario::tests::body:: -- --nocapture`.
D-982 through D-984 used the following controls on 20 December 2026.

- An exhaustive nearest-point oracle checks 10,890 cases at three
  origins. Ties advance toward the target. Extreme endpoints, zero
  duration and extrapolation have separate tests.
- A ferry fixture checks every restored cut, including waiting,
  boarding, travelling on deck and a replaced trip. The regional
  tests cover missing permissions, absence, repeated samples,
  skipped steps, replacement hosts and the end of the run.
- At 7, 30 and 60 Hz the hold control repeated 0, 223 and 514
  positions during the interior of a 1.2 m/s walk at 7 Hz. The
  smoother repeated none. Maximum error against the corresponding
  straight line including nominal delay was 0.429, 0.424 and
  0.426 cm.
- The second rounding to centimetres added 4.293 and 4.604 cm to
  two diagonal paths. Bearings varied by 18.450° and 29.759°.
  Fractional metres gave 0.149 and 0.224 cm with 2.695° and 4.953°
  after float32 placement. Translating the drawing near the integer
  limits initially changed a tie. Rounding relative travel restored
  exact agreement at all 186 samples of both paths.

The [population comparison](../oracles/walking-crowd.md#walking-decisions-20-december-2026)
checks the path through a region, browser and renderer.

# Reuse

Use `osage_scenario::body_position` for current centimetres or
`ScenarioHost::body_track(actor, origin_cm)` once per visibility
grant. Call `sample` after each successful step. Map axes according
to the authored frame. Send only the allowed transform. The
[browser sampler](walking-poses.md) can recover walk phase from the
received path.

[^sumo]: [Eclipse SUMO pedestrian models](https://sumo.dlr.de/docs/Simulation/Pedestrians.html).
[^fixed]: [Glenn Fiedler, Fix Your Timestep!](https://gafferongames.com/post/fix_your_timestep/).
[^godot]: [Godot, using physics interpolation](https://docs.godotengine.org/en/stable/tutorials/physics/interpolation/using_physics_interpolation.html).
[^precision]: [Godot, large world coordinates](https://docs.godotengine.org/en/stable/tutorials/physics/large_world_coordinates.html).
[^frames]: [Osage moving anchors](https://github.com/smichea/osage/blob/main/knowledge/algorithms/moving-anchors.md).
