---
type: Algorithm
title: Finding a pedestrian route on the walk grid
description: Searches supported cells between two street positions and shortens the result where the walker's footprint can pass.
resource: https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk/route.rs
licence: MIT OR Apache-2.0
status: draft
tags: [paris, navigation, pedestrians]
sources:
  - id: astar
    title: A Formal Basis for the Heuristic Determination of Minimum Cost Paths
    resource: https://doi.org/10.1109/TSSC.1968.300136
  - id: detour
    title: Detour navigation mesh query interface
    resource: https://recastnav.com/classdtNavMeshQuery.html
generated: { by: "OpenAI/Codex", at: "2026-11-25T01:35:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Problem

An endpoint can be reachable even when walking straight towards it leaves the pavement or pushes the walker against a wall.

# Idea

Plan on the height field used for character movement. Accept a straight segment only when the ground supports the walker's footprint along its length. Keep moving people in the local [encounter calculation](/algorithms/pedestrian-encounters.md).

# Method

Test the straight segment first. Otherwise join each exact endpoint to its cell centre, or the nearest directly reachable neighbouring centre when the first link fails. Run A* on eight neighbours. Charge 1,000,000 units for an axial step and 1,414,214 for a diagonal. On an empty grid each step that reduces both coordinate differences can be diagonal. The remaining steps are axial. Their combined cost is a lower bound when obstacles are present. Every diagonal must pass the same swept-footprint check as an axial step. Break ties by remaining distance and then cell coordinates. Store the parent when a cheaper route reaches a cell.[^astar]

On an immutable street, keep an index of connected floor regions. Direct trips and small detours can finish without building it. Build it when the first coarse search has discovered at least one cell per 128 terrain cells, or when a search needs the finer lattice. Each row and column supplies the length of each continuous strip of finite floor. A cell cannot host the centre of a disc if either strip through it is shorter than its diameter, allowing for coordinate rounding. Measure both spans on the original terrain. Join candidate cells into horizontal runs within stepping height. Join touching runs in consecutive rows when at least one pair of neighbouring heights permits the crossing, including diagonals. Store the final region of each run. Endpoints in different regions cannot connect. On the first expensive query this check can stop a running search. Subsequent queries can reject such a pair before sweeping the direct segment.

If the endpoints share a region but the cell-centre search fails, retry once at half the cell spacing, adding edge midpoints and corners between the original centres. These extra positions can reach the centreline of an even-width corridor. Region membership is only a necessary condition. Every link still needs room for the full body on the original floor.

Traverse each axis’s grid lines in travel order. At each step take the earlier crossing, consuming both axes at a shared corner. Inside each interval the centre has a fixed ground cell. Enumerate the cells in the swept disc's bounding box. A cell whose height differs by more than one step, or has no floor, can block the segment. Compute the nearest distance between the interval and its rectangle using segment endpoints and rectangle corners. Reject penetration inside the radius. Check the height transition between consecutive centre cells. Apply the same sweep to search edges, shortcuts, and the movement step itself. A stationary support query is a zero-length sweep. When the cell width exceeds the radius by enough to absorb world-coordinate rounding, cache one bit per cell whose 3 × 3 neighbourhood is finite and fits within one step of vertical variation. A sweep within or between adjacent cells can use this certificate when every possible centre cell along the segment has the bit. For a longer sweep, an interval can skip individual terrain checks when its centre cell has the bit and the entire footprint bounding box falls within the certified nine cells. The bounds check accounts for rounding at a grid line when a cell is exactly one radius wide. Stop on the first unsupported interval. The immutable grid builds the bits when loaded.

Follow parents backwards from the target. Starting at the first waypoint, try successively farther waypoints until a shortcut fails. Keep the last reachable waypoint and repeat. Ground each retained point. The server then steers towards one waypoint at a time. A patrol reverses within 5 cm of a terminal. Within one metre of an intermediate corner, it tests the line from its actual position to the following waypoint. It turns as soon as the footprint clears that line. This allows two people steering around each other to pass the same corner.

# Invariants

[Static street barriers](../modules/paris-street-barriers.md) can reject a supported position or edge. The floor connectivity index remains a necessary condition for reachability.

A successful route includes the requested horizontal endpoints. An obstructed or disconnected pair returns no route if the search exhausts its reachable cells. A valid coincident pair returns one point. A server patrol requires two distinct points. When an authored patrol endpoint clips an obstacle corner, try standing positions within its original five-centimetre arrival band. Test the same cell at radii of 10, 20, 30, 40 and 49 mm along sixteen directions. The turn at each end is still measured against the authored coordinate. A patrol with no supported endpoint or no connecting route is skipped. Starts must clear previously admitted residents.

# Cost

Only visited cells need parent and cost records. With V visited cells, the heap search on an eight-neighbour graph costs O(V log V) for fixed footprint and cell size. A sweep over K grid lines takes O(K + 1) time for fixed footprint and cell size. It keeps only the next crossing of each axis and uses constant scratch space. Building the index scans the terrain on both axes, using a temporary candidate flag per cell and a temporary parent per run. The stored index keeps row offsets and one interval and component ID per run. Each endpoint lookup is a binary search within its row. Fragmented terrain can approach one run per cell. The finer lattice contains at most four times as many positions as the original. Greedy shortening can reconsider long portions of the route. Paris plans once at startup and reuses the waypoints for the return trip.

# Failure modes

A single height per cell cannot describe stacked floors. The disc represents the horizontal collision body. Overhead clearance requires additional geometry. A narrow passage can still be missed if neither lattice supplies a chain of reachable positions. The smoothed route has no shortest-path guarantee in continuous space. Changes in static geometry require a fresh plan. Moving people can delay or block a patrol at a waypoint.

# Alternatives

Detour takes a polygon navigation mesh and can return a sequence of polygons followed by a straightened path through that corridor. Its sliced query API can distribute search work over several updates. The walk-grid implementation uses the existing Paris street export and ground support rules.[^detour]

# Oracle

Run `cargo test -p osage-world-paris passers::tests`. Cases cover a wall with an opening, opposing walkers, a high step sealing the exit, five rooms in a U and a passage narrower than the body. A 25 cm grid with a right-angle bend checks two opposite patrols through 50 cm and 75 cm passages and rejects a 25 cm passage for a 40 cm body. The region oracle compares run labels with an independent eight-neighbour flood for every pair on 24 generated grids, including exact stepping and width thresholds. A server replay submits an unreachable request followed by one with a 25 cm shortcut and a one-metre bypass. The resident must traverse the wide passage and return. A wall with two open ends checks that a mirrored route, in either direction, is shorter than the geometric lower bound for the competing passage. A server replay measures both legs of the patrol. With the open Bistro grid installed, set `OSAGE_PARIS_WALK_DIR` to its export directory and run `cargo test -p osage-world-paris server_finds_the_bistro_detour -- --ignored --nocapture`. The test configures only the endpoints, runs the server world at 30 Hz and checks support and motion on both legs. Set `OSAGE_ROUTE_TRACE_DIR` to an existing output directory to save the simulated horizontal positions per tick.

# Reuse

`Walk::route(from, to)` accepts horizontal coordinates in metres and returns three-dimensional ground points. A Paris street may declare world-space endpoint pairs in the optional `patrols` field of its `walk.json`. A pair uses the default 0.20 m radius. An entry such as `{"ends":[[2,3],[12,3]],"collision_radius_m":0.35}` selects a finite positive horizontal body radius in metres. The server shares the immutable heights between bodies and reuses one connectivity index per distinct active radius when needed. A radius may reuse the precomputed neighbourhood bits when its disc fits the three-by-three bound. The same profile checks routes, standing positions, shortcuts and each movement step. An empty list requests no residents. Without the field the server chooses the two crossing routes near the entrance on a suitable street.

[^astar]: Hart, Nilsson and Raphael, [A Formal Basis for the Heuristic Determination of Minimum Cost Paths](https://doi.org/10.1109/TSSC.1968.300136), 1968.
[^detour]: Recast Navigation, [dtNavMeshQuery](https://recastnav.com/classdtNavMeshQuery.html).
