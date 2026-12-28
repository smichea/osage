---
type: Module
title: Replaying Paris street commands against the grid
description: Drive a surveyed chain through Rust ground support and browser prediction with timed acknowledgements.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/street-prediction.mjs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, prediction]
sources:
  - id: grid
    title: Rust walk grid trace
    resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/examples/trace_walk_grid.rs
  - id: walker
    title: Walk prediction
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/prediction.js
generated: { by: "OpenAI/Codex", at: "2026-12-20T05:41:06Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Compare the controller on a [stepped survey chain](../algorithms/paris-stepped-streets.md)
with the server height grid. A successful local mesh traversal can
still begin outside the grid's supported footprint.

# Concepts

The original bends prescribe headings, with a fractional final input
on each chord. The Rust tracer[^grid] and local predictor[^walker]
consume the same input magnitude and heading rounded to float32.
Their internal collision checks remain independent.

# Architecture

The Python driver checks both endpoint footprints and interpolated
ground. The Node runner verifies the route, collision, grid header
and height objects, then submits one session per speed and direction.
[Bounded batches](../algorithms/paris-grid-batches.md) continue
long sessions from the last observed grid position. The street
runner stores these paths and their commands in typed blocks.
Other callers retain the ordinary array interface by default. For each trace, deliver a pose every two simulation steps with either
zero or four steps of delay. Inspect each sweep on initial prediction
and during replay, including those never sampled for display. At the
end, drain the pending history and verify stationary display decay.
Each schedule records its first maximum absolute vertical display
error in `displayPeak`. The last local sweep precedes display sampling
and may precede a full correction. Compare its height with the current
base, signed offset, server height and number of pending commands.
Retain one snapshot per schedule.

# Interfaces

Build `cargo build -p osage-world-paris --example trace_walk_grid`.
From worlds/ville-paris use the D-623 tapered manifest and the pinned
street directory.

```sh
python3 city_walk.py "$STREETS" "$MANIFEST" "$REPORT" --kerbs --between 4 35 \
  --grid-trace ../../target/debug/examples/trace_walk_grid
```

Add `--grid-inset` for a separate trial. It moves only rejected
endpoints 308 mm inward. It records both endpoint pairs and reruns
the entire local and grid check on the shortened profile. The
original local witness stays in the top-level replay. Full and inset
grid trials use separate invocations.

For the D-647 inventory run the same command with `--grid-trace`
alone on the terminal visit. The driver samples all endpoint pairs
in one Rust request. Each axis uses one batch of four movement
sessions. The same authoritative samples feed both acknowledgement
delays. Only one axis of movement samples is retained at a time.
Compare the physical digests with the corresponding individual
chains and reject missing, duplicate or unrecognised schedules.

D-661 through D-664 add an optional [guidance mode](../algorithms/paris-street-guidance.md).
The `--guided` flag selects `drift-f32-v1` for a continuous
grid trial. The fixed-heading paths keep their original receipts.
Compare both modes with the exact same itinerary and mesh.
To audit the island receipt set `OSAGE_TERMINAL_VISIT` to the
terminal island manifest, `OSAGE_GRID_TRACE` to the binary and
`OSAGE_ISLAND_CHAIN` to the 28–1 report, then run
`python3 -m unittest test_city_walk.WalkTests.test_terminal_island_chain`.

# Invariants

Require 50 mm maximum horizontal error from the prescribed position
for each implementation, 50 mm horizontal and 30 mm vertical
disagreement, continuous measured support with clearance inside
90 mm, and 20 mm endpoint height error. The full result also needs
both original grid footprints, a local physical witness and all eight
grid schedules. An inset never satisfies that result.

# Knowledge

D-628 failed all eight trials on the 400.122 m chain. Node 4 has
neither ground nor full footprint support on the D-623 grid.
The reverse walk stops about 27 cm early. A 20 cm displacement
finds centre ground but still fails the footprint check. Verify the
24.618 m control with nodes 20 and 14. It passes all eight schedules.

The 399.814 m inset passed 1/8 with the D-629 controller. D-630
extended tangent support to level pavement, still passing only 1/8.
D-631 verifies same-plane Passy contact witnesses before retrying a
stride on a triangle seam. All eight inset schedules passed with
92,552 replayed substeps and no lost support. Grid drift stayed below
13 mm and vertical disagreement below 18 mm. At the pinned running
reset a free stride moved 66.67 mm. A wall 330 mm ahead limited the
centre to 21.80 mm of progress.

The [illustrative extension](grenelle-passy-access.md) supports
the original endpoints. D-632 and D-633 yielded identical shapes,
grid bytes and replay measurements. Both forward runs stalled on
the road at step 5118. The [D-634 retry](../algorithms/sloping-kerb-contact.md)
restored 66.67 mm of travel there and stopped at zero with the wall.
All eight full schedules passed with 92,624 replayed substeps and no
lost support. Maximum horizontal and vertical differences were under
15 and 18 mm respectively. Before D-635 the peak displayed vertical error reached
33.4 mm on the forward run with immediate acknowledgements.
The [bounded display correction](../algorithms/passy-display-clearance.md)
reduced it to 26.1 mm with identical physical digests. The additional
display limits are regression checks for this chain only.

For D-642 to D-644 use `--between 11 6` and `--between 17 24` with
`--grid-trace` on the terminal visit. The original stitched control
fails all 16 schedules at unsupported endpoints. Terminal aprons
recover 15. The remaining delayed reverse run loses stride at step
262 with the foot 4.98 mm below the plane. Bounded recovery restores
all 16. The horizontal peak includes intermediate replay steps and
records the first maximum of server and predicted target errors.

D-645 observed a 49.799 mm horizontal peak on the longer chain
with either Rue des Eaux lift policy. At step 3262, the controller
reported loss of grounding on two coplanar deck contacts. The
[D-646 retry](../algorithms/sloping-kerb-contact.md) reduced the
peak to 18.5 mm. All 24 terminal and long schedules pass, with
20 mm horizontal regression limits on these fixtures only.

In the 22-axis terminal inventory D-647 passed 172/176 schedules.
The verified quay tangent and remote bridge witness check in D-648
recovered the quay runs but exposed a second bridge stall. D-649
prevented a collision-free drop through the level deck. All 176
schedules passed with 267,368 replayed steps, zero lost support
and maxima of 22.08 mm target error, 24.97 mm vertical disagreement
and 27.88 mm displayed height error. The four-session batch matched
the original individual physical digests on nodes 11 to 6 and 17 to
24. No link in this set carries affirmative pedestrian evidence.

D-653 independently checks measured limits and counters in
`city_walk.grid_schedules`. For N steps and lag L, there are
max(0, floor((N − L) / 2)) periodic updates, each replaying
L inputs. Add one final update if the last periodic acknowledgement
leaves inputs outstanding. The final update replays none. Compare
step counts across lags for each speed and direction. The four
archived D-647, D-648, D-649 and D-651 inventories retained
20, 21, 22 and 22 complete schedule sets respectively. Altered
counts and inconsistent pass flags fail even for a single chain.
This consistency check cannot authenticate a local trace.

D-665 checks the measured grid target error independently of
the estimated drift used for guidance. Each pair of delays must
have identical grid error, bounded above by the combined physical
peak. Six control inventories matched across 564 pairs.
The checker also requires one guidance choice per path when the
option is active and checks its 25 mm threshold. It does not
regenerate a fixed-input estimate from a corrected trace.

The D-655 [axis fallback](../algorithms/passy-axis-support.md)
and D-656 witnessed drop check retained all 176 passes on the
terminal inventory. Compared with D-651, 29 physical digests
changed. Three schedule peaks increased horizontally by up to
1.193 mm. Seventeen vertical peaks fell by up to 4.721 mm.
The overall maxima stayed at 22.08 mm horizontal and 24.97 mm
vertical. No lost support was reported.

# Reuse

Set `OSAGE_TAPERED_VISIT` and `OSAGE_GRID_TRACE` for
`python3 -m unittest test_city_kerbs`. Run
`node visit/route/check-passy-reset.mjs "$MANIFEST"` to compare a
level and an inclined reset with the same running stride into a wall.
Also set `OSAGE_APRON_VISIT` to the separate D-633 manifest to
exercise the full chain without moving either endpoint.
Set `OSAGE_STITCHED_VISIT` to D-641 and `OSAGE_TERMINAL_VISIT` to
D-643 for the deck, inventory and terminal tests. Add `--terminals`
to the reset check with the terminal manifest to reproduce the
three-sweep seam, wall and ceiling controls.

# Limits

Display errors
are reported separately. These are offline poses without transport,
packet loss, rendering or live furniture updates.

[^grid]: [Grid tracer](https://github.com/smichea/osage/blob/main/worlds/paris/world/examples/trace_walk_grid.rs).
[^walker]: [Walking display comparison](../algorithms/passy-display-clearance.md).
