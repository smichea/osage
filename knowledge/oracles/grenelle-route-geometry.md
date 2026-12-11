---
type: Attested Computation
title: The playable ground between Grenelle and Passy
description: Trace the current walk grid across the mapped Seine and measure its separation from each mapped inner footprint.
status: draft
tags: [oracle, paris, geometry, walking]
runtime: shell
parameters:
  - { name: manifest, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-s6-route-geometry.py
  receipt: [opposite_bank, outbound, mapped_courtyards]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-s6-route-geometry.py
generated: { by: "OpenAI/Codex", at: "2026-12-11T00:00:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

The original bollard manifest `25453c59…` and the full-support manifest `aa2e9830…` use the same published contact triangles, door, bollard and route. The source extract records the original IGN layer queries and their response hashes. It includes 39 building footprints and the Seine polygon `SURF_EAU0000000000144775`. The bridge footprint is Institut Paris Region feature `75056155` (2015). Its local axes are metres east and south. [IGN extract and provenance](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/block.geojson) · [Bridge footprint](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/bridge.geojson)

# Computation

Trace the nine published walking segments towards Grenelle. From the same spawn, traverse 200 m against the manifest's unit bridge direction. Split each segment at every intersected edge of the projected ground triangles, mapped water rings and cell boundaries. For each open interval, determine contact coverage, water membership including polygon holes, and the ground beneath the walker. A cell whose entire 3 × 3 neighbourhood contains finite heights within a 0.40 m range conservatively supports the regional 0.20 m terrain disc throughout that cell on this 0.25 m grid. The checker reports a finite centre separately when this sufficient condition fails. It treats the post's anchor as a geographic point on the road. Walking and object interaction have separate live oracles. [Terrain movement](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/walk.rs) · [Geometry checker](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-s6-route-geometry.py)

For each mapped inner ring, calculate the minimum X/Z separation from every road and quay triangle, including edge crossings and polygon containment. Also trace the straight line from the final Grenelle station towards the nearest point of the nearest inner ring. The result distinguishes an individual failed approach from a gap to **all** published ground. Distances describe the cooked local terrain and recorded outlines. The deck uses an authored cross-section, the route carries nine published height controls, and a footprint hole supplies no entrance or floor elevation. [Surface construction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/build_route.py)

```sh
out=bench/out/agent-roadmap
check=worlds/ville-paris/check-s6-route-geometry.py
python3 "$check" --expect cropped "$out/grenelle-mutable-bollard/store/manifests/25453c59cb3ae019b072d4c05d54819b46c2966173e7f8b45f83f0968fb38949.json"
python3 "$check" --expect full "$out/grenelle-two-client/store/manifests/aa2e9830f694d599301ab62374fee5fe5cb85020a02230b10c0970db28ecd9a5.json"
```

# Measurements

The bollard anchor at (54.2593, 67.1467) lies 1.950 m from the spawn. Towards Grenelle the 93.458 m route passes above the mapped shoreline 18.838 m from the spawn and ends at (112.2285, 88.2203). The authored door hinge is 0.920 m from this station and 21.171 m from the nearest mapped building exterior, `BATIMENT0000000241922884`. Both grids meet the neighbourhood clearance check on all nine segments.

Towards Passy the cropped grid loses the full neighbourhood at 3.050 m and the centre ground at 3.347 m. The extended grid meets the neighbourhood check for all 200 m. In plan view the bridge passes above water for 0–63.582 m and 76.761–188.701 m. The endpoint at (−55.7525, −102.0187) is on the deck inside the mapped bridge footprint, 11.299 m beyond the last water edge. This endpoint establishes arrival above the Passy bank. A ramp onto Avenue du Président Kennedy would require a separate ground connection. The projected contact triangles themselves have a 4.8 µm seam on the Passy leg and a 6.7 µm seam across one Grenelle waypoint. Neither creates an absent grid cell.

| Inner footprint (IGN building ID) | Last Grenelle station to courtyard boundary | Minimum separation from any road/quay triangle |
| --- | ---: | ---: |
| BATIMENT0000000241922939 | 53.504 m | 45.779 m |
| BATIMENT0000000241922924 | 102.722 m | 68.895 m |

Towards the nearer inner ring at (134.2575, 136.9788), the straight line from the last station loses its grid centre at 2.502 m and its surface at 2.570 m. In these two manifests the positive gaps rule out a continuous approach from any other road or quay triangle as well. Local receipts for both variants are in `bench/out/agent-roadmap/grenelle-two-client/geometry/`.

## Traversing the authored entrance

The later manifest `ceb4c074…` adds a floor from route station 4 to the inner ring of `BATIMENT0000000241922939`. The approach follows the retained `TRONROUT0000000330588197` geometry for part of its length. The connection, level, passage and surface dimensions are authored. The 74.061 m centreline has continuous grid clearance. Its endpoint (132.9270, 142.1432) is inside the mapped inner ring by 1.843 m. [Courtyard construction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/build_courtyard.py)

The browser oracle imports the normal page's `createWalker` into isolated loopback Chromium. It loads every collision mesh, including the roof, sidewalls and doorway. From the original spawn it steers the 0.30 m radius capsule at up to 1.4 m/s to route station 4, then through the passage, into the court and back to station 4. Each 60 Hz step uses the production Rapier 0.12.0 controller. Every waypoint requires actual arrival within 18 mm. The oracle records foot positions, support transitions, the number of grounded steps, and any loss of progress. [Browser trial](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-courtyard-motion.mjs)

```sh
out=bench/out/agent-roadmap/grenelle-two-client
visit="$out/courtyard-open/manifests/ceb4c0747cd7c4928fce5eaf9f7bbeef6a868c6e79d8aab6c59bcaa82091fac5.json"
python3 worlds/ville-paris/check-s6-route-geometry.py --expect courtyard "$visit"
python3 worlds/ville-paris/check-courtyard-motion.py "$PWD" "$visit" "$out/geometry/courtyard-open-final"
```

On the corrected scene, the walker arrived at (132.9183, 0.1218, 142.1530) on the courtyard floor at step 5,553. It returned to (83.0424, −0.1768, 111.8361) on the quay at step 8,726. Across 203.015 m of recorded horizontal travel, all steps stayed grounded. Support rays hit road on 2,284 steps, quay on 96 and courtyard floor on 6,346. Removing the floor on a fresh replay lost ray support at step 2,477. Closing the entrance with two triangles spanning its actual jambs blocked the capsule at step 5,168 while the foot still had support. The earlier `efa73dc0…` cook produced this same failure with all its meshes present. Removing just its malformed passage lining allowed the round trip. These controls isolate the doorway obstruction from missing terrain. The test drives the page's physical movement API. Keyboard navigation, multiplayer propagation and visual inspection require their own observations. [Local runner](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-courtyard-motion.py)

## Dressed version of the same courtyard

The optional `--dressed` cook fits an original porte-cochère surround to the two actual jambs and arranges 42 shuttered casements over seven storeys on the inside faces of the mapped ring. Metric UVs place authored staggered stone setts on the existing floor and brick courses on the existing passage. The floor finish adds no raised edge. A subset of the windows carry terracotta flower boxes. The recipe records the painted façades and masonry as artistic choices, the IGN building ID as their placement reference and the SHA-256 of each embedded 256 × 256 PNG. The two new visual assemblies are separate glTF nodes. [Procedural finishes](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/courtyard_dressing.py)

From the same extended bridge input `aa2e9830…`, two independent output directories produced dressed manifest `a71b45c2…`. Rebuilding the plain scene reproduced `ceb4c074…`. The dressed GLB is 2,580,044 bytes, an increase of 1,081,880 bytes. The entrance contributes 348 triangles and the courtyard façades 15,804. The paired checker independently extracts all 39 active collision shapes from each GLB and matches their names, vertices and indices, totalling 5,688 triangles in each. The region's height grid, walking header, door and post model have identical content hashes. The scene, collision and post metadata carry the updated content links. The closest low decorative triangle projects 0.9663 m from the authored walk centreline, leaving over 0.66 m beyond the moving capsule radius. Replaying the dressed browser capsule reached the same courtyard and quay positions on steps 5,553 and 8,726. [Paired scene check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-courtyard-dressing.py) · [Physical replay](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-courtyard-motion.py)

```sh
out=bench/out/agent-roadmap/grenelle-two-client
bridge="$out/store/manifests/aa2e9830f694d599301ab62374fee5fe5cb85020a02230b10c0970db28ecd9a5.json"
cook=worlds/ville-paris/visit/route/build_courtyard.py
plain=$(python3 "$cook" "$bridge" "$out/courtyard-open")
dressed=$(python3 "$cook" "$bridge" "$out/courtyard-dressed" --dressed)
python3 worlds/ville-paris/check-courtyard-dressing.py "$plain" "$dressed"
```

## Eye clearance on the full courtyard and Passy circuit

The visit capsule completed a 658.701 m return walk on both structural and dressed scenes. From 28,402 eye samples, the continuous clearance to the dressed mesh was at least 0.9528 m, leaving 0.7908 m beyond the 16:9 near-plane corners at any orientation. The independent regional grid centreline gave 0.9546 m. Closing the opening intersected the recorded path at the entrance and exit. The receipts identify the limiting triangles, the height of the roof around the courtyard hole and the earlier controller stall on the bridge. [S6 camera measurement and reproduction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/s6-camera-clearance.md)

## Coplanar bridge contact

A full courtyard–Passy return exposed two browser capsule stalls on the common diagonal of horizontal road triangles 18 and 19. At the first foot position (−4.281817, −1.138032, −22.238350), one Rapier 0.12 edge contact had normal Y=0.687 while both supporting triangles had normal Y=1. On the return, the centre ray reported the foot 0.443 mm below that plane. The controller now retries tangent to the measured supporting face when a zero-motion sweep gives mixed normals from the same road and every witness lies within 1 mm of that plane. If this sweep still has no horizontal movement, it can request a separation bounded by the controller offset, and sweeps every collider again. Separate one-metre-high barriers added to the road mesh or as another collider stop the same two approaches. [Directed regression](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bridge-diagonal.mjs)

## A published pedestrian crosses both openings

The optional [courtyard patrol cook](https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-courtyard-patrol.py) moves the last of 32 district patrols onto the passage axis. The public observer tracks the actor selected by the authored starting point, then the [geometry check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-courtyard-patrol.py) classifies its positions against the original mapped outer and inner rings. It requires the outward and return crossings, both turnaround points, and enough space for the body between received poses. The original sealed passage also permits regional grid motion but fails the wall clearance check. [Commands and measured margins](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md)

## Day, rain and night at the same eye positions

The ordinary visit exposes a conditions selector and accepts `condition=day`, `rain` or `night` in the URL. Rain darkens the road, quay and courtyard paving. A single depth-tested line mesh draws falling drops and short ripples on exposed collision surfaces. A column under the bridge or a roof ends on its highest surface. The geometry is bounded to 529 nearby columns, uses a spatial index built on first rain selection and freezes its animation for reduced motion. At night the two lights are placed at the world-space centres of the existing linen panels on the dressed entrance. The structural variant has no lanterns. These presentation settings belong to each viewer. [Visit conditions](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js)

Run `python3 worlds/ville-paris/check-courtyard-motion.py "$PWD" "$dressed" "$out/conditions-dressed" --conditions` and repeat with the structural manifest. The ordinary page rendered through Chromium SwiftShader. All comparisons fixed the same eye and orientation within each viewpoint. On dressed manifest `a71b45c2…`, taking just the two point lights to zero for one frame changed 288,892 of 314,944 entrance pixels by at least eight RGB levels while leaving the emissive panels active. On the structural control `ceb4c074…` this operation changed zero pixels. Rain changed road roughness from 0.91 to 0.28. Two successive rain frames changed 605 pixels at the dressed entrance and 1,062 in the court. Returning to daylight restored both sampled images exactly. The receipts record the actual lamp positions, visible rain columns, splash segments and complete PNG files. This is a functional software-renderer comparison. [Controlled pixel oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-conditions.mjs)
