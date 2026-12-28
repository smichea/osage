---
type: Module
title: Paris street replay
description: Check a pinned street chain with the physical visit controller.
resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/city_walk.py
licence: MIT OR Apache-2.0
status: draft
tags: [paris, physics, navigation]
sources:
  - id: walker
    title: Visit character controller
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walker.js
  - id: island
    title: Cygnes physical replay
    resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-cygnes-access.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-20T05:34:20Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Purpose

Exercise the actual visit capsule[^walker] along a survey axis or a whole multi-link chain without opening a browser.

# Concepts

The [support audit](paris-street-support.md) provides the elevations and longitudinal gaps. A strict profile and a profile requiring the 10 micrometre sensitivity allowance remain separate throughout the report.

# Architecture

The Python driver collects scene-space bends and the contact witness, including changes of grade. The [Node replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/city-walk.mjs) verifies the manifest, contact bytes and visual reference. One Rapier world tests the prescribed path. The visit controller runs in its own world.

A continuous chain on the tapered visit can also use `--between`
and `--grid-trace` without `--kerbs`. Its local replay uses the
verified visit route, retains its continuous grade class and reports
the grid schedules at top level. Missing pedestrian evidence remains
explicit. This single-chain report is partial and ineligible for
nearest queries. An incomplete grade fails before grid replay.

With `--grid-trace` alone, the D-647 inventory checks every full
continuous profile. The outer `osage.paris.grid-streets/1` report
keeps local replay, endpoint support, schedule outcomes, grade class
and pedestrian evidence separate. A failed schedule rejects its axis.
The 51 exclusions in the terminal fixture include the one stepped
profile tested by the separate kerb replay. Use the ordinary local
report for nearest queries. Set `OSAGE_GRID_INVENTORY` to the
report, `OSAGE_TERMINAL_VISIT` to the D-643 manifest and
`OSAGE_GRID_TRACE` to the Rust grid tracer. Run
`python3 -m unittest -k test_grid_ test_city_walk` to recompute
memberships, endpoint samples, thresholds and totals from the
recorded motion and to test missing and repeated schedules.
Regenerate the inventory separately to exercise the controller.

For the D-660 terminal and island variant, build with
`visit/route/passy_access.py --terminals --island` on the same
linked S6 source. This adds the three original Allée des Cygnes
axes to the grade inventory. The grid oracle expects 25 strict
profiles, 48 exclusions, 200 schedules and supported endpoints.
It still checks individual controller acceptance separately.
Use `--island` or `--between 28 1` for the whole promenade, or `--between 28 26`
for the stop on the ramp. The horizontal targets are unchanged by
[guided commands](../algorithms/paris-street-guidance.md).
Use the same `--guided` choice for an inventory and a search
filtered by that inventory.

On the D-660 terminal island manifest the fixed D-660 run
passed 195 of 200 schedules and 23 axes. D-662 applied correction
everywhere and passed 193 schedules and 20 axes. D-663 recovered
one more schedule and axis. D-664 selected correction only on
23–1. All 200 schedules passed across 25 axes, with 429,664
replayed inputs, no lost support and maximum horizontal, vertical
and endpoint height errors of 23.07, 22.41 and 15.46 mm.
D-665 verified byte-identical receipts for the named promenade
and numeric 28–1 query. The 48 excluded axes still include
the separately measured stepped crossing.

Add `--grid-inventory "$INVENTORY"` to a continuous
`--between START END --grid-trace "$TRACE"` query. The filter
requires a complete inventory bound to this street directory,
manifest and contact. It regenerates profiles and endpoint samples
and checks the recorded thresholds and totals before search.
This reads all pilot geometry pages. The supplied report is local
evidence, without a signature or proof of its provenance. A fresh
[filtered search](../algorithms/paris-street-search.md) replays the
whole chain, records the inventory digest and keeps the original
survey verification flag. Individual successes cannot certify a turn.

D-652 adds ordered intermediate nodes to this filtered query.
Use `--between 4 19 --via 6 24 35 21 47 37` with the terminal
inventory to visit all 22 axes. Each leg must be nonempty and
connected. Concatenate links before sampling the grade. A reversal
does not reset the controller, prediction history or acknowledgement
clock. Only the initial and final nodes are tested as resting stops.

The D-652 trial failed. The static witness cleared all 1,635.010
scene metres. Both direct runs exceeded the lateral bound. Tracking
lost support at stations 291.697 m (17 to 24) and 6.626 m (8 to 4
in reverse). No pursuit retry is allowed after losing support.
Seven of eight grid schedules passed. The delayed forward run
exceeded 50 mm at step index 8100 on 20 to 29 and peaked at
56.027 mm. Grid support held through 378,640 replayed inputs.
The two controllers have distinct gates.

D-655 and D-656 repeated exactly the same inventory, visit and
chain. The [axis check](../algorithms/passy-axis-support.md)
recovered both tracking runs. Direct pursuit still failed laterally.
With 600 mm lookahead, forward and reverse took 70,151 and 70,124
ticks, with peak lateral errors 22.674 and 23.271 mm respectively.
The witnessed road drop check brought the largest grid horizontal
error from 56.027 to 16.822 mm. All eight schedules passed with
no support loss and maxima of 24.966 mm vertical disagreement,
27.874 mm displayed height error and 1.018 mm final height error.
This is a fixed offline command sequence. No pedestrian permission
has been established by the test.

For the D-666 and D-667 comparison, use the D-660 terminal island
manifest and D-664 guided inventory. The same 16-link filtered
route covers 1,250.149 scene metres from Passy to the far end of
the island. Filtered A* and independent Dijkstra each returned
1,250.027758 projected metres, against 1,017.043485 m on the
unfiltered graph. The shorter chain includes unsupported streets.

```sh
python3 city_walk.py "$STREETS" "$MANIFEST" "$REPORT" --between 4 1 \
  --grid-trace "$TRACE" --guided --grid-inventory "$INVENTORY"
```

With identical contact, endpoints, inventory hash and commands,
D-667 passed eight schedules against six for D-666. Peak
horizontal error fell from 66.713 to 32.879 mm. The independent
vertical peak stayed at 24.838 mm. No support was lost over
289,400 replayed inputs. Local direct pursuit failed laterally
in both directions. Tracking completed in both directions and
the slope-adjusted witness cleared the ramp. The unadjusted
capsule cast still touches the slope at station 553.830 m.
None of the 16 links has affirmative pedestrian evidence.
The D-667 inventory rerun retained all 25 axis verdicts, all
200 schedules and the same aggregate maxima as D-664. The
physical digests changed on 34 schedules. The mixed-route
comparison uses the original D-664 inventory hash in both runs.

To audit a saved chain, additionally set `OSAGE_FILTERED_CHAIN`
and run `python3 -m unittest -k test_filtered_chain test_city_walk`.
The oracle binds the original inventory hash, repeats single-unit
search and endpoint sampling, and checks strict grade, local witness
and schedule membership. It does not regenerate motion.

# Interfaces

Use `--kerbs` with the D-623 tapered visit for a separate
[stepped profile report](../algorithms/paris-stepped-streets.md).
The controller loads the verified route field and checks the exported
lips and sloping edges against the contact geometry. The original
arch and tapered visits have different floor inventories.
Combine `--kerbs --between 4 35` to test the complete 400.122 m
survey chain with no resets at its internal junctions. The
`missing_pedestrian` lists are ordered separately for each direction.
The underlying survey query retains its original verification flag.
Add `--grid-trace` with the Rust trace binary for the separate
[grid replay](paris-street-prediction.md). The optional `--grid-inset`
reports a partial run only when an original endpoint lacks support.

Use the separate [fragment report](../algorithms/paris-street-fragments.md) with `--fragments` for portions of axes excluded from the complete replay. This mode cannot be combined with checkpoint or chain selection.

From `worlds/ville-paris` with the D-504 directory and Passy visit manifest, run

```sh
python3 city_walk.py "$STREET_ROOT" "$MANIFEST" "$REPORT"
python3 city_walk.py "$STREET_ROOT" "$MANIFEST" "$CHAIN" --island
OSAGE_SKYLINE_VISIT="$MANIFEST" python3 -m unittest test_city_walk test_city_support test_city_streets
```

With registered Paris Data, add `--checkpoints` to the full replay command for [checkpoint gaps](../algorithms/paris-checkpoint-gaps.md). The report adds the 20 district controls and eight review sites, direct support prefixes and a separate controller replay for eligible straight connections. This option requires the complete street inventory. The `approach` field reports [endpoint obstruction](../algorithms/paris-endpoint-clearance.md) and any shorter stop separately from the original replay.

When a shorter stop exists, `checkpoints.stop_routes` tests [continuous approaches](../algorithms/paris-stop-routes.md) from both street endpoints. On the Allée des Cygnes the endpoints belong to the entire verified promenade. The separate `through` result keeps the original fixed cast and totals intact.

Add `--trace-dir "$TRACE"` with `--checkpoints` to write the successful [walking traces](../algorithms/paris-walk-stream.md) as a digest-addressed JSON file. Version two carries foot elevations in IGN69 metres alongside the horizontal positions for [walking views](../algorithms/paris-walk-views.md). The report names it in `checkpoints.trace` when accepted runs exist. The [publisher](paris-trace-publisher.md) also writes a replay directory under pages with its digest in checkpoints.trace.directory.

The named option verifies the three original source lines of the Allée des Cygnes. The equivalent numeric option is `--between 28 1` in directory `11fb2b34e3106fe1802e02e8fd844229f6095e873ba64883f6f45d799a0ea584`. Use the directory's own indices for other revisions.

## Ordered search areas

Use `--areas` in place of `--between` and `--via` with a verified
grid inventory. The [itinerary search](../algorithms/paris-city-itinerary.md)
selects an entire chain through horizontal discs. Use the exact
directory digest. Coordinates are local projected X/Z metres.
The search can include the independently checked stepped links.
D-837 used the D-660 terminal island visit and D-670 guided inventory.

```sh
cat > "$OUT/areas.json" <<'JSON'
{
  "directory": "11fb2b34e3106fe1802e02e8fd844229f6095e873ba64883f6f45d799a0ea584",
  "areas": [
    {"xz":[825,-1020.31],"radius_m":2},
    {"xz":[930.6,-1106.71],"radius_m":8},
    {"xz":[1065.7,-912.61],"radius_m":7},
    {"xz":[993.6,-986.51],"radius_m":8},
    {"xz":[513.5,-482.61],"radius_m":2}
  ]
}
JSON
python3 city_walk.py "$STREET_ROOT" "$OSAGE_TERMINAL_VISIT" "$OUT/report.json" \
  --areas "$OUT/areas.json" --grid-trace "$OSAGE_GRID_TRACE" \
  --grid-inventory "$OSAGE_GRID_INVENTORY" --guided --allow-kerbs --trace-dir "$OUT/traces"
```

Record first entry tick and gap for each area, separately for both
local controller directions and all four server-grid trajectories.
The replay keeps all eight delay checks. Overlapping areas can share
a sample. A gap between samples remains unverified. Only publish
traces on a complete grid pass with all six ordered visits. The
underlying grid result and pedestrian permission gaps stay separate.
This mode retains full attempt traces until the local and grid
positions are checked, then releases the arrays.

D-837 reproduced the 15 D-670 links and measured 1,235.986148 m.
The selected nodes were 4, 20, 38, 28 and 1. Both executions
produced trace `3b058edb…`. Narrowing the third area to 1 cm
around (1065.70001, -912.61001) still passed all six checks.
At 0.5 mm both local runs missed the third area. All four grid
tracks still hit it. Eight schedule checks passed, the itinerary
failed and no trace was published.

# Invariants

The report preserves the direct replay, any retry and the fixed-path collision separately. Both directions start from the same grade profile in opposite order. The selected graph chain remains a survey query. The 48 excluded axes lacked a complete profile at either threshold.

For eligible sloping floor hits, the offset field adds an independent
[triangle separation check](../algorithms/paris-grade-clearance.md) and
records the new cast separately. The original totals retain their meaning.

Every complete profile also receives the [static sweep cover](../algorithms/paris-sweep-cover.md).
The witness field names the original or adjusted profile when both
static checks agree on clearance. The staticReplay total also requires
controller completion in both directions. The additional precisionReplay
total permits a single-stride retry on witnessed street axes. Read
precisionAttempts and precisionTicks for its cost. None of these
counts grants access.

For D-668 add `--allow-kerbs` to a guided `--grid-inventory`
query such as `--between 4 1`. The output binds the supplied
continuous inventory by SHA-256 and records the freshly computed
`kerb_inventory` and `uses_kerbs`. On mixed routes the grid rows
are under `replay`. Check `full_grid_passed` at the top level
even when all individual edges passed. Set `OSAGE_KERB_ROUTE`
to this receipt along with the terminal visit, grid inventory
and trace binary for `test_city_streets.StreetTests.test_kerb_pairs`.
This recomputes the extra inventory and checks all ordered pairs.
The short 28–26 control kept the continuous replay.

For D-671 add `--trace-dir FOLDER` to a selected full grid replay
(`--between` or `--island`). This keeps the initial command position
and the Rust response at every 60 Hz tick. The two acknowledgment
schedules share one authoritative path per direction and speed.
Only an accepted whole chain gets a [trace directory](paris-trace-publisher.md).
The JSON receipt contains the hashes and raw size under `trace`.
The original checkpoint mode still records local controller samples.
The grid option temporarily holds four extra paths during export.

# Knowledge

[Capsule tracking](../algorithms/paris-capsule-tracking.md) explains the gates, collision probes and failure categories.

# Reuse

The pinned Passy run uses Rapier 0.12.0. The independent island check[^island] also walked 66,286 steps over its authored route. That check uses its own endpoints and walk grid. On the exact survey deck axis the fixed cast cleared and direct forward replay completed. The opposite start had no support at tick zero.

# Limits

The offline world uses the static contact mesh only. Door poses, traffic, moving bollards, navigation permissions and online authority remain outside this check. A successful replay need not follow a legally accessible pedestrian route.

[^walker]: The exported capsule constants come from the same controller used by the visit.
[^island]: The existing island walk checks grid coverage and separately inserts a wall and low ceiling.
