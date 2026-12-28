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
generated: { by: "OpenAI/Codex", at: "2026-12-20T00:02:16Z" }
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

The [walking camera](../modules/grenelle-walk-camera.md) now supplies the eye coordinates for both views. The trailing view retained at least 0.1093 m beyond the near corners in the physical trial and 0.1011 m on the regional grid.

The optional [native rig](../modules/paris-native-camera.md) takes the same eye anchors and must stay within one millimetre of the browser camera at every sample. The largest measured difference was 0.106 mm. This test passes the registered triangles directly to the Rust solver. It does not measure live scene extraction.

The visit capsule completed a 658.701 m return walk on both structural and dressed scenes. From 28,402 eye samples, the continuous clearance to the dressed mesh was at least 0.9528 m, leaving 0.7908 m beyond the 16:9 near-plane corners at any orientation. The independent regional grid centreline gave 0.9546 m. Closing the opening intersected the recorded path at the entrance and exit. The receipts identify the limiting triangles, the height of the roof around the courtyard hole and the earlier controller stall on the bridge. [S6 camera measurement and reproduction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/s6-camera-clearance.md)

## Coplanar bridge contact

A full courtyard–Passy return exposed two browser capsule stalls on the common diagonal of horizontal road triangles 18 and 19. At the first foot position (−4.281817, −1.138032, −22.238350), one Rapier 0.12 edge contact had normal Y=0.687 while both supporting triangles had normal Y=1. On the return, the centre ray reported the foot 0.443 mm below that plane. The controller now retries tangent to the measured supporting face when a zero-motion sweep gives mixed normals from the same road and every witness lies within 1 mm of that plane. If this sweep still has no horizontal movement, it can request a separation bounded by the controller offset, and sweeps every collider again. Separate one-metre-high barriers added to the road mesh or as another collider stop the same two approaches. [Directed regression](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-bridge-diagonal.mjs)

## A published pedestrian crosses both openings

The optional [courtyard patrol cook](https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-courtyard-patrol.py) moves the last of 32 district patrols onto the passage axis. The public observer tracks the actor selected by the authored starting point, then the [geometry check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-courtyard-patrol.py) classifies its positions against the original mapped outer and inner rings. It requires the outward and return crossings, both turnaround points, and enough space for the body between received poses. The original sealed passage also permits regional grid motion but fails the wall clearance check. [Commands and measured margins](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md)

## Day, rain and night at the same eye positions

The ordinary visit exposes a conditions selector and accepts `condition=day`, `rain` or `night` in the URL. Rain darkens the road, quay and courtyard paving. A single depth-tested line mesh draws falling drops and short ripples on exposed collision surfaces. A column under the bridge or a roof ends on its highest surface. The geometry is bounded to 529 nearby columns, uses a spatial index built on first rain selection and freezes its animation for reduced motion. At night the two lights are placed at the world-space centres of the existing linen panels on the dressed entrance. The structural variant has no lanterns. These presentation settings belong to each viewer. [Visit conditions](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/conditions.js)

Run `python3 worlds/ville-paris/check-courtyard-motion.py "$PWD" "$dressed" "$out/conditions-dressed" --conditions` and repeat with the structural manifest. The ordinary page rendered through Chromium SwiftShader. All comparisons fixed the same eye and orientation within each viewpoint. On dressed manifest `a71b45c2…`, taking just the two point lights to zero for one frame changed 288,892 of 314,944 entrance pixels by at least eight RGB levels while leaving the emissive panels active. On the structural control `ceb4c074…` this operation changed zero pixels. Rain changed road roughness from 0.91 to 0.28. Two successive rain frames changed 605 pixels at the dressed entrance and 1,062 in the court. Returning to daylight restored both sampled images exactly. The receipts record the actual lamp positions, visible rain columns, splash segments and complete PNG files. This is a functional software-renderer comparison. [Controlled pixel oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-conditions.mjs)

## Bridge daylight comparison plan, 2026-12-16

The original browser day view uses a constant background and two lights.
The [native sun study](../techniques/sun-shadows.md) uses cascaded
shadow maps to cover a moving camera. For this fixed bridge tile compare
a single world-locked map with Three.js 0.187.0
[PCF filtering](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
The static casters can reuse the depth pass across camera motion. A
moving sun or moving casters would invalidate it. Retain the existing
walker contact layer. Compare the same camera with shadows enabled and
disabled and require a distinct shadow across the road. Returning to the
original day must restore the exact image. Check the original four
walker silhouette comparisons. Record map size, extra draws, software
renderer and limits. Compare a graded sky and distance fog against
the constant background. For asphalt, use metre-scale mipmapped grain
as a control before measured material scans are available. No radiometric
or weather accuracy claim follows from these visual checks.

For the same light study, compare bare extrusions with the existing
[authored courtyard](#dressed-version-of-the-same-courtyard) and the
[observed curtain wall](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/facade/build_facade.py).
The local photograph only identifies one frontage. Reusing the courtyard
geometry everywhere adds triangles and assumes known window locations.
Try an original repeating elevation on plain rectangular walls, scaled
to complete bays and floors. Require no new building draw calls, keep
photographed and textured surfaces, leave all collision data untouched
and label invented openings as illustrative. The distant tile cannot
supply near-field depth or site-specific architectural evidence.

Run on the local reduced district with the built SDK and debug Paris server.

```sh
python3 worlds/ville-paris/check-district-lod.py bench/out/agent-roadmap/district-walker-lod/final/manifests/6bd693ba2c9f9affcef0840fc25048010b841a2a9e51ffb52abcd90930b43f3a.json "$PWD" "$out" --mode daylight
```

On 2026-12-16 Chromium 155.0.8059.84 with SwiftShader rendered the
[low sun](../modules/grenelle-daylight.md) at 1280 × 720. The 2048-square
map cost 36 extra initial draws. The original 201 draws became 238 on
activation and 202 on reuse, including the sky. The illustrative tile
covered 26 meshes. Disabling shadow reception only on the road raised
the red channel by over 12 of 255 at 285,441 pixels. The camera and
orientation matched throughout. The original day and the low sun after
rain each matched their own earlier PNG digest. After restoring day,
the four walker silhouette intersections over union ranged from 0.9836
to 0.9861. The test does not measure live GPU pacing or physical accuracy.

## Grenelle bank comparison plan, 2026-12-16

The original [route cook](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/build_route.py)
ends the upper backdrop 0.30 m before the bridge end. The lower reference
plane continues underneath. In the archived district this leaves a
visible strip and no retaining face. Compare the archived geometry with
a separate visual addition. The [terrain study](../algorithms/land-around-a-track.md)
uses a height field. A regular height field cannot represent a vertical
waterline and a second retaining face at the same horizontal coordinates
as their upper edges. Use the existing paired ribbon construction, split
at every change in the two boundary polylines. Reuse the
[visit frame controls](https://github.com/smichea/osage/blob/main/worlds/ville-paris/pilot_scene.py)
and the archived BD TOPO outer ring from vertex 19 to 10. Fit only
80 m on either side of the bridge axis. Require both seams within 1 mm,
no gaps along the lower surface at 1 m stations, identical collider and
walk data, and a repeatable manifest. Report added bytes and draws on
the same browser view. Vertical offsets, paving and parapets are
illustrative. The [quay coverage](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/quay-coverage.md)
still lacks a surveyed pedestrian level.

The first plain profile closed the gap but left a featureless wall.
Compare with the [courtyard courses](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/courtyard_dressing.py)
using a repeatable joint pattern and metric UVs. Reuse the approach
on the vertical courses, keeping four bank draws, the same faces and
a source and digest for the generated tile. Darken the toe of the wall
with vertex colours. Check UVs at shared edges and the extra bytes.

The oblique control reveals an unbroken lower apron. Follow the
[route ribbons](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/build_route.py)
and the [sector tree kit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/make_sector.py).
Split the surface itself at all bends of the Port de Suffren axis
instead of overlapping an additional road plane. Check the midpoint
against the source axis at every metre. Keep the illustrative tree
row away from the bridge and outside the authored road width.
Report its draw and triangle costs separately from the bank.

## Bank tree comparison plan, 2026-12-16

Compare the existing 36-triangle fixture trees with the local CC0
[Island Tree 02](https://polyhaven.com/a/island_tree_02) by Rob Tuytel
and Rico Cilliers. The [tree cards](../algorithms/tree-cards.md)
are inexpensive from a distant fixed direction but do not retain
branch depth when viewed from above. The existing [walker reduction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/cluster-walker-lod.mjs)
preserves skin and UV constraints that this static silhouette study
can omit. Compare the source geometry to meshoptimizer 1.1.1
[simplifySloppy](https://github.com/zeux/meshoptimizer/tree/v1.1/js)
on each material separately. Require fewer than 24,000 triangles for
one shared tree mesh, a footprint clear of the street, and a visible
trunk and crown from the bridge and river. Measure silhouette overlap
on three orthographic axes and report draw and byte costs. Vertex
colours are authored. The original leaf textures are not sampled.

## Bank mesh results

Use the original 32-walker district and its installed local assets.
Each browser trial takes a fresh output directory. Rebuild the detailed
version in another store and compare manifest bytes for determinism.

```sh
root=bench/out/agent-roadmap
src=worlds/ville-paris
infile=$(realpath "$root"/district-walker-lod/final/manifests/6bd693ba2c9f9affcef0840fc25048010b841a2a9e51ffb52abcd90930b43f3a.json)
out="$root/riverbank-review"
simple=$(python3 "$src/visit/route/build_riverbank.py" "$infile" "$out/basic")
detail=$(python3 "$src/visit/route/build_riverbank.py" "$infile" "$out/trees" --broadleaf)
python3 "$src/check-riverbank.py" "$infile" "$simple"
python3 "$src/check-riverbank.py" "$infile" "$detail"
python3 "$src/check-district-lod.py" "$infile" "$PWD" "$out/initial-view" --mode daylight
python3 "$src/check-district-lod.py" "$simple" "$PWD" "$out/simple-view" --mode daylight
python3 "$src/check-district-lod.py" "$detail" "$PWD" "$out/detail-view" --mode daylight
post=$(realpath "$root"/grenelle-mutable-bollard/store/manifests/25453c59*.json)
bound=$(python3 "$src/visit/route/build_riverbank.py" "$post" "$out/with-bollard")
python3 "$src/check-riverbank.py" "$post" "$bound"
python3 "$src/check-s6-route-geometry.py" "$bound" --expect cropped
```

On 2026-12-16 the [independent cuts](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-riverbank.py)
connected the placed river surface to the upper bank in 161 of 161
sections with a 1 mm tolerance. The end samples move 0.1 mm inward.
Removing the tall wall broke every cut. Horizontal gaps ranged from
9.050 to 74.678 m and measured 30.116 m on the bridge axis. The 676
distinct masonry positions had consistent UVs. At 70 stations the added
road midpoint missed the source polyline by at most 0.003 mm. This
measures numerical agreement with the source, not survey accuracy.
The bollard variant kept its 93.458 m route and cropped grid.

The [bank cook](../modules/grenelle-riverbank.md) adds 1,692 triangles
before trees. The simple kit adds 216 more across six trees. Two
separate broadleaf builds produced the same manifest
`7f6ded3d1442cee3d32448da743829632e0093e117120c6f238401ef2f17ea37`.
Measured calls in the 1280 × 720 browser trial follow. The first
low sun frame includes the static depth pass.

| Version | Extra GLB bytes | First low sun | Reused bridge | Oblique river |
| --- | ---: | ---: | ---: | ---: |
| Input | 0 | 238 | 202 | 204 |
| Bank and fixture trees | 181,896 | 254 | 210 | 212 |
| Bank and broadleaves | 1,069,716 | 257 | 210 | 215 |

The [per-material trial](../algorithms/grenelle-tree-reduction.md) scored
the lowest intersection over union across three projections. The
winner for each part is the larger value in its row.

| Part | Source triangles | Clustering | Edge collapse | Selected triangles |
| --- | ---: | ---: | ---: | ---: |
| Trunk | 27,298 | 0.863 | 0.955 | 1,795 |
| Leaves | 714,744 | 0.509 | 0.443 | 13,476 |
| Branches | 330,171 | 0.272 | 0.406 | 4,872 |

At the first 9 m longitudinal planting offset the nearest projected
vertex was 1.376 m from the road axis. Moving both sets of trees to
13 m placed the closest detailed vertex 4.819 m from the axis.
This checks finite vertices only. The shared mesh still loses fine
branches. These captures compare static shapes under the same camera
and sun. The live walkers can advance between runs.

## Port de Suffren surface trial, 2026-12-16

The 7f6ded3d broadleaf baseline has a flat six metre strip, no kerbs and
no paint. The bridge kit already has a mark material. Compare separate
raised ribbons (as for the road in build_route.py, simple but requiring a
depth offset) with partitioning the asphalt itself. Choose the partition
to avoid overlap and share one paint batch. Follow the visible length and
gap convention of [ASAM OpenDRIVE 1.8.0 §11.8](https://publications.pages.asam.net/standards/ASAM_OpenDRIVE/ASAM_OpenDRIVE_Specification/1.8.0/specification/11_lanes/11_08_road_markings.html)
along cumulative plan distance. Resetting at every triangulation break
would shorten the gaps. Use illustrative 3 m strokes and 5 m gaps, two
continuous edge lines and a 12 cm kerb drop. The source has no lane data.
Target millimetre agreement on full stroke lengths and gaps, 70 kerb
checks, all 161 connected cuts, at most one extra river draw and less than
150 kB additional geometry in the same broadleaf view.

### Surface results

The commands under [bank mesh results](#bank-mesh-results) now build the
marked road. Two detailed builds produced identical manifests
`08a2910030482ac2300f661622bd0d823b09d1fcd0b3f6757ba2b4cc2e7d7d42`.
The original unpainted bundle failed the new stripe check as expected.
Both tree variants passed 161 cuts and paired kerb checks at 70 stations.
All 11 centre intervals and two uninterrupted edge bands matched the
projected source within 0.006 mm. The route stayed at 93.458 m.
The new bank has 2,584 triangles excluding trees (+892) and adds 75,740
bytes to the earlier detailed GLB. First low sun, reused bridge and river
now take 259, 211 and 216 calls respectively. These are software browser
draw counts. The 15 cm stripes still break up at grazing angles at 720p.

## Seine reflection trial, 2026-12-16

The 08a29100 district has a solid shadowed water material. Compare the
installed three.js 0.187.0 [Water](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js)
approach (a mirrored camera, scrolling normal texture and Fresnel mix)
with [Reflector](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Reflector.js)
and Osage's shadowed material. Both support off-screen objects that a
screen-space lookup would miss. Choose Reflector's oblique clip and
projective coordinates, a 640 × 360 target and analytic wave slopes in
world metres to avoid another asset. Preserve shadowed diffuse light.
Reuse the reflection for an unchanged camera and lens while moving the
ripples independently. Expect a second scene pass on motion. Compare
with forced refresh at the same camera, expecting identical pixels with
fewer calls on reuse. Require more than 20,000 changed pixels against
flat water in the river view, zero changes to the upper third, a visible
wave change, view invalidation, and exact day restoration. Keep all
changes within the low sun preset. This tests browser output only.

### Reflection cost trial

Initial full refresh needs 431 calls in the river shot versus 216
with reuse. Compare an otherwise identical pass omitting distant
district pedestrians beyond 35 m in the reflected view only. Keep the
full scene whenever a pedestrian moves closer. Measure full and reduced
images at one simulation instant from each river camera. Target at least
100 fewer calls on refresh and under 0.1% of the frame changed above
five levels on any RGB channel. Retain the full method if this fails.

### Reflection results

Repeat the detailed build and daylight command under [bank mesh results](#bank-mesh-results)
with manifest 08a29100. Inspect lighting in page.json, the four light
images named low, lowFlat, river and flat, and the waves capture. Both
cameras use XZ (58.6, 30) and target (91, −2, 82), at heights 12 and
−3.2. Compare RGB differences above five levels in any channel at
1280 × 720 with the same live walkers held during the comparison.

Both cameras needed 431 calls on full refresh and 303 after skipping
distant passers in the mirror. Two runs found zero differing pixels
above threshold from above and 571 then 541 from below. Walker poses
can change between runs. Against the original water, 202,370 pixels
changed in the higher view and none in the upper third. Reuse held
the same image at 216 calls. Advancing wave time by 200 ms changed
11,378 pixels at 216 calls without refreshing the target. At 260 ms
the target refreshed once. Rain followed by low sun and restoration
of day reproduced the respective starting images. First low sun on
the bridge took 341 calls including shadows, then 211 on reuse.

These are software Chromium draw counts. A moving camera still incurs
87 extra draws in these river views. No hardware frame time or native
tier result follows from this measurement.

## Grenelle frontage trial, 2026-12-16

Compare the flat four-by-four bay tile of the 08a29100 district with
a geometric kit on the exposed bankside elevations. Follow the split
and repeat approach of [Müller et al., 2006](https://www.research-collection.ethz.ch/items/6c6b0884-3dce-408c-af17-48a1e699b588)
using local metre frames and integral bay counts. The installed CC0
[Poly Haven kit](https://polyhaven.com/a/modular_urban_apartments_facade)
uses three metre bays. Its double window and wall (nodes 136 and 80)
alone cost 4,638 triangles per bay. The [Osage view study](https://github.com/smichea/osage/blob/main/research/09-holographic-textures.md)
reduces rendering cost for repeated walls but bakes light and viewing
directions. Prefer simple relief with live sun and mirror responses.
Measure course and balcony depth, unchanged source meshes, triangles,
GLB growth and calls at the two reflection cameras. Aim for at least
eight distinct mapped buildings and 200 bays, fewer than 60 triangles
per bay including trim, under 5 MiB and one extra draw per pass. These
are cost and coverage targets. There is no surveyed window reference.

### Frontage results

Use the input and output variables from [bank mesh results](#bank-mesh-results).

```sh
walls=$(python3 "$src/visit/route/build_riverbank.py" "$infile" "$out/walls" --broadleaf --frontages)
python3 "$src/check-riverbank.py" "$infile" "$walls" --frontages
python3 "$src/check-district-lod.py" "$walls" "$PWD" "$out/walls-view" --mode daylight
```

The first version skipped a neighbouring elevation because the exclusion
extended west of the photographed curtain. Using the decoded curtain
bounds and admitting walls down to 2.1 m raised coverage from 45 to 57
walls. Two builds produced the same manifest
`c3b1b54dd0df14d4e3f766685dbc5940b537c8e8277c385c019c11f2575fc171`.
The [kit](../modules/grenelle-frontages.md) fits 1,249 panes on 15 buildings
with projecting balconies on 18 walls. The independent check recovered
the source corners and verified relief bounds on each wall. All 161 bank
cuts passed. The extra 22,194 triangles cost 17.77 per bay including
shared trim and add 1,520,936 GLB bytes to 08a29100. The river and low
shots each took 305 calls versus 303, including the mirror pass. Reuse
took 217 versus 216. The first low sun frame took 344 versus 341 with
shadow depth. Thin rails and window frames alias at 720p. Neither
photographic accuracy nor GPU timing was measured.

## Grenelle roof trial, 2026-12-16

The 15 frontage buildings in c3b1b54d have flat top triangles. Exclude
the [MCJP measurements](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/roof-observations.md)
from this illustration. [CGAL straight skeleton extrusion, May 2023](https://www.cgal.org/2023/05/09/improved_straight_skeleton/)
offers exact offsets and supports holes. CGAL is absent locally and
the input already supplies triangulated caps. Compare uniform midpoint
refinement against error-driven subdivision inspired by [Garland and
Heckbert, 1995](https://www.cs.cmu.edu/~garland/scape/scape.pdf).
Use distance to the nearest boundary segment, including courtyard edges,
with a steep lower slope and a shallow upper slope. This rounds concave
corners differently from a straight skeleton. Keep commercial caps flat.
Test the same withheld interior positions against the analytic profile,
not against an inferred survey. Target lower RMS error than two rounds
of uniform splitting at comparable triangle count, under 15 cm RMS,
preserved projected area and perimeter, no unmatched interior edges,
under 3 MiB and one extra draw per pass. Compare both ordinary daylight
cameras and an elevated inspection view with the exact same scene.

### Roof shading comparison

The first adaptive mesh shows narrow facets in the elevated camera.
Compare its flat cross-product normals with the local profile gradient
sampled by central differences (10 cm each side, along the horizontal
axes). Sample just inside each corner toward the face centre to retain
the pitch break at the roof edge. Use the same height field, topology
and byte budget. Compare interpolated shading normals against an
independent small-step gradient at the same interior samples. Prefer
lower area-weighted angular error if the skyline remains intact.

### Roof results

Use the variables in [bank mesh results](#bank-mesh-results) and the
frontage manifest from [frontage results](#frontage-results).

```sh
roofs=$(python3 "$src/visit/route/build_riverbank.py" "$infile" "$out/roofs" --broadleaf --roofs)
python3 "$src/check-riverbank.py" "$infile" "$roofs" --frontages
python3 "$src/check-river-roofs.py" "$walls" "$roofs"
python3 "$src/check-district-lod.py" "$walls" "$PWD" "$out/roof-baseline" --mode daylight
python3 "$src/check-district-lod.py" "$roofs" "$PWD" "$out/roof-study" --mode daylight
```

The first adaptive pass missed a point on building 241923032 by
2.84 m with seed 293. Adding quarter-edge samples and a perimeter
allowance reduced the maximum to 0.84 m but used 5,323 surface
triangles against 5,168 allowed. Reducing the allocation per source
triangle from ten to nine brought the [final version](../algorithms/grenelle-roofs.md)
to 5,047 surface triangles plus 698 for closing the rim. On 6,460
samples with seed 294, area-weighted RMS was 0.0734 m versus 0.4364 m
for uniform subdivision. Maximum observed error was 0.756 m. The
corner gradient trial increased average angular error from 4.54° to
5.57°. A 1 cm central difference at each face centre reached 2.30°.
These comparisons share the same analytic field, with no independent
roof height evidence. Slivers remain near the inner corners.

The added GLB cost was 553,556 bytes. Two builds produced manifest
`b928e1280bffaededfcdcd525137edb7f30555415a7b4a2384d0834582b950dd`.
All 15 original outlines and projected areas survived, including
courtyards. The missing rim control was rejected for each building.
The 161 bank cuts passed. In software Chromium both river shots rose
from 305 to 307 calls, reuse from 217 to 218 and the first shadowed
frame from 344 to 347. The elevated camera at (81, 68, 61) aimed at
(136, 16, 143) took 253 then 254 calls. Live walkers can vary.

## Grenelle sampling trial, 2026-12-16

The previous daylight audit disables browser antialiasing. Normal visits
request it. Measure the actual default framebuffer sample count in a
separate audit with antialiasing on. Compare against the same instant,
lens, low sun, scene and pedestrian poses on b928e128. The [native
tiers](../techniques/post-processing.md) use FXAA or temporal history.
The installed [three.js r187 SSAA pass](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/postprocessing/SSAARenderPass.js)
accumulates jittered scene passes. In this reflected view each changed
projection can require a second scene pass. Instead double both axes
once, keep multisample coverage and resolve in linear light with one
bilinear lookup. Trade transient attachment memory and shading rate
for one scene submission and one full-screen draw. Keep the existing
motion reduction and cap offscreen samples by drawing buffer area.

Compare both arms with a 3 × 3 supersampled multisample reference
resolved at pixel centres. Target lower RGB RMS error on each fixed
upper architecture crop (river and elevated views, columns 0–1279,
rows 80–319 and 160–479 respectively), exact restoration on disabling,
and no new scene passes. Report drawing and storage costs separately
from hardware time. The reference is a sampling proxy for this scene.

### Sampling results

Use the [roof manifest](#roof-results) and a fresh output directory.

```sh
python3 "$src/check-district-lod.py" "$roofs" "$PWD" "$out/sampling" --mode sampling
```

The first attempt with one filtered texture lookup failed both crops
(12.28 and 12.08 RMS against 3.93 and 4.09). Offscreen fog had changed
the brightness of distant buildings. The [retained pass](../modules/grenelle-detail-view.md)
uses the installed renderer's display target flag, explicit RGBA8
storage and four linearized samples instead. The reference renders the
original scene directly at 3840 × 2160 with the same four-sample canvas.
The CPU averages each 3 × 3 block in linear light. Score root mean square
error on sRGB channels in the 0–255 range.

| 1280 × 720 crop | Ordinary RMS | Fine RMS | Ordinary calls | Fine calls |
| --- | ---: | ---: | ---: | ---: |
| River | 3.940 | 1.714 | 218 | 219 |
| Skyline | 4.095 | 1.548 | 152 | 153 |

The preceding corrected run measured 3.955 and 1.713 on the river and
4.095 and 1.548 on the skyline. Live actors may differ between runs.
The final run reproduced the fine image exactly with forced reflection
refresh (308 and 226 calls), and after resizing through 640 × 360 and
1921 × 1080. The oversize frame released the render texture. Disabling
returned the texture count from 151 to 150 and reproduced the ordinary
PNG. Forcing the reduced motion path also reproduced the ordinary PNG
at the same buffer size. No GL errors were reported. The default
single-sample daylight and walker checks passed separately. The extra
draw does not measure the cost of four times the shading area.

## Eiffel landmark trial, 2026-12-16

The b928e128 district has no Eiffel landmark. Use [Wikidata Q243](https://www.wikidata.org/wiki/Q243)
(48°51′29.87″ N, 2°17′40.12″ E, CC0) as the pinned centre.
Use the [operator's dimensions](https://www.toureiffel.paris/fr/le-monument/chiffres-cle)
for the 125 m square, 25 m pillars, floors at 57, 115 and 276 m and
330 m tip. The [operator's teaching sheet](https://www.toureiffel.paris/themes/custom/tour_eiffel/assets/Fiches/FR/10_la_tour_en_chiffres.pdf)
places the legs near cardinal directions. [Johns Hopkins, 2005, table 1](https://www.ce.jhu.edu/perspectives/superseded/assignments_06/hw2_eiffel.pdf)
gives 328, 216 and 123 feet across the support and two lower levels.
Treat these as approximate centre spacings and keep the operator's
outer base dimension. The archived bridge-river photograph supplies
visual context only. Material, intermediate profiles and ground datum
are illustrative.

Compare the installed three.js 0.187.0 CylinderGeometry approach per
member with the single indexed material batch of the Grenelle kit.
Retain real square-section geometry for parallax and holes in foot and
aerial views. Share the vertices within each flat face. Target one
tower draw per pass, under 3 MiB additional GLB, bearing agreement
within 0.03° of an independent WGS84 tangent projection from the
bridge centre and a deck viewpoint, and less than 1 cm error on
the target heights and base width. Require a visible silhouette
against the same frame with the tower hidden at foot and 600 m.
Check the full scene and unchanged source colliders separately.

### Eiffel results

Use the input, output and roof manifest from [roof results](#roof-results).

```sh
tower=$(python3 "$src/visit/route/build_riverbank.py" "$infile" "$out/eiffel" --broadleaf --roofs --eiffel)
python3 "$src/check-eiffel.py" "$roofs" "$tower"
python3 "$src/check-riverbank.py" "$infile" "$tower" --frontages
python3 "$src/check-district-lod.py" "$tower" "$PWD" "$out/eiffel-view" --mode landmark
python3 "$src/check-district-lod.py" "$tower" "$PWD" "$out/eiffel-light" --mode daylight
```

Manifest `7c42923f7c66a60415ed51b27f2829d99d1830a3b4a4c179fe7a81737f1cc995`
adds 844,960 bytes for the [tower](../modules/grenelle-eiffel.md) and
terrain (12,296 and 102 triangles). The [geometry check](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-eiffel.py)
found 125.00003 m across the base and 329.99999 m vertically. The
centre projects to (507.688, −286.700). Bearing clockwise from north is
59.8722° from the mean of the four bridge vertices (582.64 m) and
52.2165° from the spawn (575.77 m). Absolute differences from the
Earth-centred projection were 0.00326° and 0.00341°. These compare
coordinate conversions against a shared map pin. The bank check passed
161 cuts. Building the same variant on the bollard source retained the
93.458 m route and cropped grid.

At 1280 × 720, hide only the tower after warming the view, retaining
the sky and cached reflection. Count pixels differing by more than five
levels on any RGB channel. From (52.63806, 0.788, 66.06312), 10,955
pixels changed in daylight, rain and low sun and 10,954 at night.
From (0, 600, 0), 8,017 changed in daylight. Both aim at
(507.688, 150, −286.7). The tower cost one additional draw each time.
In the lower silhouette crop [550,730) × [400,500), 2,588 pixels
darkened by over 30 red levels with the new haze, versus zero with the
original density. The high view exposes the unfinished terrain and
far clipping. The night trial uses the unlit landmark.

## Cygnes trial, 2026-12-16

Pin the [archived IGN extract](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/block.geojson)
already checked by shoreline_controls. The outer water ring from 23 to
59 outlines the available northern reach. The chord back to 23 closes
the extract and does not locate the southern tip. Join the three Allée
des Cygnes axes in order 193966, 193965, 195660. The existing straight
upper bank reaches over the downstream water at ring vertex 20.

Compare a single ribbon between the banks with the installed three.js
0.187.0 ShapeUtils.triangulateShape (Earcut) on the actual outline.
A ribbon needs subdivision and special handling at the concave notch
near 46. Prefer triangulation and check area, exact boundary and the
order of water crossings on the bridge. Fit the existing upper bank
backdrop to 19–21, retaining the original through station −80. Compare
the small fixture tree and the [dense bank tree](../algorithms/grenelle-tree-reduction.md)
with a batched crown and trunk kit. Target under 150 triangles per tree,
under 3 MiB growth and two new draws per ordinary pass. Require four
ordered intersections with the source river ring and the decoded water,
within 1 mm along the bridge centreline. Retain the original contacts.
The objective is a visual island and a map check. Access elevations,
plantings and the lower path width are illustrative.

### Cygnes results

Use the walker input and local assets from the bank trial.

```sh
island=$(python3 "$src/visit/route/build_riverbank.py" "$infile" "$out/island" --broadleaf --roofs --eiffel --cygnes)
python3 "$src/check-riverbank.py" "$infile" "$island" --cygnes --frontages
python3 "$src/check-district-lod.py" "$island" "$PWD" "$out/island-view" --mode island
```

Two cooks produced identical manifests. The clipped polygon covers
15,173.40 m² with 37 edges including the cutoff. The four intersections
at −239.3974, −135.6310, −114.3866 and −30.4156 m agree with the source
within 0.01 mm. This measures numerical agreement with the map.
The path spans 701.60 m. The 118 trees use 92 triangles each.
The island totals 10,991 triangles. Growth over the tower variant
was 795,848 bytes including the bank changes.

At 1280 × 720 on SwiftShader, hiding the island reduced calls from
197 to 196 overhead, 222 to 221 at low sun and 19 to 18 on deck.
31,146, 23,936 and 214,012 pixels respectively changed by more than
5/255 in at least one colour channel. The cached reflection and shadow
stay fixed. The opposite bank stays visible in both samples, so this
isolates one of the two new meshes. No GPU timing or foliage quality
comparison. The cropped bollard route still measures 93.4584 m outbound.

## Cygnes canopy trial, 2026-12-17

The deck faces the first four pairs of solid 92-triangle crowns.
Reuse the [meshoptimizer 1.1.1 comparison](../algorithms/grenelle-tree-reduction.md)
and the installed, hash-checked CC0 Island Tree 02. The same three
materials, source and oblique views apply. Crossed [tree cards](../algorithms/tree-cards.md)
are cheaper at range but expose their planes from above. Test static
sharing of the existing bank mesh at stations 25–58 m. Retain the
solid proxies beyond that range and preserve all roots and heights.
Against the D-298 input, require eight or fewer additional calls,
less than 165,000 additional submitted triangles per main pass,
no visual object growth and at least 10,000 changed deck pixels with
the same view, sampling and light. Check the actual deck silhouette
and distant transition visually. The comparison measures cost and
visibility, without a photographic ground truth.

### Cygnes canopy results

Repeat the island browser command above with the original input and
the following variant. Store the two output directories as control
and side. Compare decoded RGB at the same camera in each.

```sh
variant=$(python3 "$src/visit/route/build_riverbank.py" "$infile" "$out/canopy" --canopy --roofs --eiffel)
python3 "$src/check-riverbank.py" "$infile" "$variant" --canopy --frontages
python3 "$src/check-district-lod.py" "$variant" "$PWD" "$out/side" --mode island
for v in deck golden air reach; do
  magick "$out/control/island-$v.png" "$out/side/island-$v.png" -compose difference -composite \
    -channel RGB -separate +channel -evaluate-sequence max -threshold 1.96078432% \
    -format "$v %[fx:mean*w*h]\\n" info:
done
```

All eight transforms share the bank mesh. The original island fails
the canopy count check. Visual bytes fell from 6,346,848 to 6,295,996.
In the deck day view submissions rose from 19 to 27 calls and 47,200
to 207,608 triangles. The additional 160,408 triangles are also
submitted in both high views. Branches, gaps and irregular crowns
replace solid facets. From above the transition to distant proxies
is visible. The low sun casts branch shadows across the path but
also reveals striping on the ground. No physical GPU timing.

At 1280 × 720, the day deck comparison changed 87,087 pixels by more
than 5/255 in at least one channel in both runs. Air changed 2,506
then 2,466 and reach 1,154 then 1,171. The additional low sun deck
view changed 183,781 pixels in the second run, including shadow and
reflection changes. These counts measure image differences only.

## Island shadow trial, 2026-12-17

Inspect Three.js r187 locally at WebGLShadowMap.getDepthMaterial and
shadowmap_vertex.glsl.js. The [r187 PCF caster selection](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js)
reverses single sided materials but preserves both faces of double
sided materials. The island cap and path have upward normals.
Increasing global depth or normal bias can detach other contact shadows.
Try back face casting for the Cygnes kit only. Keep both sides for
colour and for thin leaves of the shared broadleaf model.

Compare the D-299 low sun deck under the original double sided caster,
the candidate and the same frame with the island batch excluded from
the depth pass. Keep the eight separate tree casters in all three.
In the exposed right lawn patch x 770–829, y 475–509 at 1280 × 720
target a 90% drop in mean absolute green error against the third image.
Require a visible baseline error and retain over 95% of the control
shadow pixels on the path (green loss above 12 versus disabling tree
casting). Keep the same map, bias, main pass draw count and geometry.

### Island shadow results

Run the canopy variant with `--mode island` and `--mode daylight` in
separate output directories. In the island browser receipt inspect
`views.golden.shadow`. Force a fresh shadow map after each caster change.
The reflection stays cached. The path patch covers x 614–667, y 396–471.
On SwiftShader the lawn mean absolute green error fell from 11.1533
to zero on an 8-bit scale. All 3,376 path shadow pixels survived.
The low sun deck stayed at 28 calls and 212,120 triangles and the
day deck PNG matched D-299 byte for byte. The daylight road check
counted 285,462 shadow pixels. The two patches exercise this fixed
camera. They cannot establish contact accuracy elsewhere or rule out
leaks through open surfaces. The remaining water pattern is outside
this test.

## Seine caster trial, 2026-12-17

The [D-300 control](#island-shadow-results) still shows periodic water
bands. Inspect Three.js r187 WebGLShadowMap.renderObject and the
[existing reflection comparison](#seine-reflection-trial-2026-12-16).
PCF allows independent casting and receiving. The horizontal water
surface has no geometry above its own level to shade. Compare excluding
it from shadow depth with double-sided casting at the same camera and
phase. Compared to the back face rule for island solids, this avoids
a depth draw and does not depend on winding. Keep the receiver active
even without the floating point mirror. Do not alter bias or wave phase.

In exposed water x 1000–1239, y 450–519 use disabled water reception
as the fully lit reference. Require nonzero original green error and
at least 90% lower mean absolute error. Check for actual received
shadows in the bank camera, restored day flags and the existing reflection,
animation and shadow checks. Compare submitted draws and low views.

### Negative caster result and wave comparison plan

Both caster errors were zero. Removing the river caster saved one
initial call (364 to 363) but left the grid. The flat material removes
it. Revisit the installed [Three.js Water r187](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js)
normal texture method. Its four drifting scales avoid locking onto a
few directions but require a texture and can repeat. Compare three
drifting samples of one generated periodic slope field against the
five analytic waves. Sum seeded integer Fourier modes once on the CPU,
store both partial derivatives of the same height field, and use
mipmaps for the pixel footprint. Keep the mirror and light unchanged.

In the same 240 by 70 patch, take horizontal differences over four
pixels of green, then peak absolute autocorrelation across horizontal
lags 12–55, normalising by mean square and pair count. The D-300
PNG gives 0.4767 at 14 pixels and RMS 2.2161 levels. Target a 30%
reduction in peak with at least 60% of the RMS and the existing motion
and reflection thresholds. This measures one screen-space repetition
direction, without a claim about wave physics.

### Slope generation comparison

Direct evaluation took 210, 158 and 171 ms in Node with both browser
trials running. The integer modes allow exactly 128 phase indices per
mode modulo the tile size. Compare a lookup table with direct evaluation
on identical seeded inputs. Require identical bytes and reduce cosine
calls from 1,048,576 to 8,192. Compare elapsed times within one process.

### Slope generation results

Four paired Node runs of the direct and lookup implementations took
200/64, 255/74, 156/17 and 164/22 ms respectively, rounded to the
nearest millisecond, under concurrent software rendering. The 32,768
base bytes matched each time (SHA-256 prefix 14db8db5975f).
Only four channel samples reached an endpoint. This comparison covers
initialisation in Node. Browser startup time and GPU cost remain open.

### Paired wave procedure

Use the canopy manifest from the island trial. Run the normal visit
on the software browser at the same fixed cameras.

```sh
for mode in island daylight; do
  python3 "$src/check-district-lod.py" "$variant" "$PWD" "$out/waves-$mode" --mode "$mode"
done
```

The initial two runs used real elapsed time in the deck shader,
giving peak 0.2466 and 0.2498 with RMS 3.4464 and 3.5465. For the
paired check set wave seconds to zero, compile the five original
analytic waves at zero in the browser probe and compare both outputs
in the same scene. The bank camera retains the separate 0.2 second
motion check. Inspect island-old and island-golden, light-oldLow and
light-low, light-oldRiver and light-river. Read the deck values under
`views.golden.shadow` and the bank values under `lighting.waterTest`.

### Paired wave results

At phase zero, peak correlation fell from 0.50642 to 0.29747
(41.3% lower) while RMS increased from 2.2051 to 3.6414.
Changing wave time initially forced a mirror refresh into only one
of the draw counts. Warming the mirror before measuring restored
the deck count of 28 calls and 212,120 triangles with the same PNG.
The path retained all 3,376 control pixels. Disabling water shadow
reception brightened 81,704 pixels by more than eight green levels
in the bank view. The wave motion check changed 11,302 pixels.
Omitting distant walkers in the mirror changed zero pixels at the
bank and 523 in the low view. The restored day image matched exactly.
These results use Chromium SwiftShader. Hardware timing remains open.

## Cygnes pedestrian link trial, 2026-12-17

The IGN BD TOPO extract retrieved 2026-12-07 joins 193966 with the
bridge axis 2005284710. The next two surveyed plan vertices lie at
(−12.619, −122.130) and (−27.472, −117.913) in bridge coordinates.
The model edge is at −12.35, height −1.14. The path is at −4.735.
Neither the flight nor its elevation is surveyed. Compare the D-299
decorative path with an experimental continuous incline between edge
and third vertex. Keep the route start and destination.

Reuse the local [Rapier 0.12 bridge sweep](#coplanar-bridge-contact) and
[walk grid](../algorithms/walk-grid-routing.md) reviewed today.
Rapier snap-to-ground handles a continuous support. Discrete vertical
risers would require a step policy and introduce successive capsule
edges. A second floor below the deck is ambiguous on the single height
grid. Start outside the deck and transfer the lower path to the
collider. Target an uninterrupted round trip along the mapped axis
with a 0.30 m radius, support readings on the bridge and island,
a blocked side exit on the incline and unchanged bytes on all old
grid cells. Check the original contact shapes and patrols separately.
This tests navigation geometry. No claim about public accessibility
or the actual Paris stairs.

### First island replay

Rapier 0.12 stopped at (−69.396843, 91.356606) on level paving,
1.661 mm above it. The original controller only certifies mixed
normals on collider/road. Test the identical 1 mm plane witness
rule on collider/cygnes, retaining the same sweep and excluding all
other contacts. The [native edge study](../algorithms/district-paging.md)
uses internal edge correction on both sides. Keep the existing browser
version and verify lateral barriers and both travel directions.

The certified retry clears the first diagonal. The next stop occurred
at (−417.489929, 463.202179). Replaying the exact direction yielded
a spurious witness at (−18.997, −0.218, 21.075), well off the plane.
Retain the witness check. Compare subdividing the original long
triangles into smaller planar bands against this failure, preserving
the perimeter and aiming for at most 5 m between cross sections.

### Cygnes pedestrian link results

Use the canopy variant from the earlier trial.

```sh
link=$(python3 "$src/visit/route/cygnes_access.py" "$variant" "$out/access")
node "$src/visit/route/check-cygnes-access.mjs" "$link"
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/access-view" --mode access
python3 "$src/test_visit_bundle.py"
```

Both fresh builds produced manifest beb105aa1bc93fbfa78566f32074be9601d8ae2952574a5520e70231ab6ec252.
With the short bands the original road-only retry and the experimental
extended retry produced the same trip. Removed the controller change.
The ordinary capsule travelled 1,545.681 m horizontally in 66,405
simulation steps, from the main spawn to one metre before the final
axis point and back. The support sequence was road, island, road.
The largest vertical difference between feet and cell centre was
51.1 mm. Every tested 3 by 3 neighbourhood was finite. The two wall
attempts travelled 1.752 and 1.908 m laterally under 4.2 m requested
motion. The full height array grew from 214,020 to 25,067,880 bytes.

The first capture revealed self-shadow stripes and exposed rail ends.
Use single sided upward paving and close both rail ends with posts.
The served visit on SwiftShader showed paving and wall contributions
in all three fixed cameras. Hiding them separately changed at least
14,520 and 23,033 pixels respectively in green by over five levels.
Only the local replay covered the entire walk. Server admission and
the grid neighbourhood checks do not prove a live network traversal.

## Cygnes height storage trial, 2026-12-17

The D-302 walkHeights contains 6,266,970 cells, 151,419 occupied.
Python zlib 1.3.2 at its default level gives 184,355 bytes from
25,067,880. [DEFLATE](https://www.rfc-editor.org/rfc/rfc1951)
is a strong sequential baseline but a full decode restores the
25 MB array. Review [Parquet dictionary encoding](https://parquet.apache.org/docs/file-format/data-pages/encodings/)
on 2026-12-17. Parquet uses compressed indices and can fall back to
plain pages. For arbitrary ground queries try fixed-width 16-bit
indices to whole blocks of consecutive float bit patterns, including
holes. No Parquet dependency or wire compatibility. Preserve dense
input by default. A preliminary sweep with 32-bit indices and blocks
of 16, 32, 64, 128 and 256 cells cost 1,771,864, 1,039,244, 771,080,
907,524 and 1,685,124 bytes. Test 64 with 16-bit indices. Require
under 1 MiB for stored heights and resident height payload, identical
float bits and clear cells, route parity and the same ordinary capsule
replay. Count the clearance bitset separately. Check invalid length,
dimension overflow and bad indices. Compare to dense on this fixture
and measure random lookup cost separately from size.

### Height comparison procedure

Use the D-302 inputs and select the updated server. The first
manifest supplied to the Node oracle is compact, the second is the
original dense control. The Rust test needs both manifest paths.

```sh
packed=$(python3 "$src/visit/route/cygnes_access.py" "$variant" "$out/compact" --compact)
node "$src/visit/route/check-cygnes-access.mjs" "$packed" "$link"
OSAGE_DENSE_GRID="$link" OSAGE_PACKED_GRID="$packed" \
  cargo test --release -p osage-world-paris --lib cygnes_storage_parity -- --ignored --nocapture
cargo build -p osage-paris-server --bin paris-server
python3 "$src/check-district-lod.py" "$packed" "$PWD" "$out/compact-view" --mode access
```

The measured run used the release server through a separate built
root pointing its target/debug/paris-server at target/release/paris-server.
The Node reader checks the other manifest roles and reconstructs every
block by comparing it to the dense source. The Rust reader checks float
bits, the fast clearance mask, a route from spawn to (−477, 526) and
its reverse segments. The random query loop uses the same one million
indices in each of four alternating dense and compact runs.

### Height storage results

Compact manifest 466dbbe5178951450ff6f9cbf72e61d16f6d4742e83b41d57b0d9558dffcd10b
contains 97,922 indices and 1,482 dictionary entries. The published
and resident height payload is 575,236 bytes, down 97.7% from the
dense version. The separate 783,376-byte clearance bitset is unchanged.
The dense and compact readers agreed on all 6,266,970 cell bit patterns,
every clearance word and all 17 route points. The Node sweep again
took 66,405 steps. A local region admitted the visit and the three
SwiftShader PNGs matched the original dense captures byte for byte.

| One million random reads, release | 1 | 2 | 3 | 4 |
|---|---:|---:|---:|---:|
| Dense, ms | 13.078 | 12.582 | 12.661 | 12.293 |
| Dictionary, ms | 5.053 | 4.969 | 5.002 | 4.974 |

The loop includes index generation and checksum accumulation. Its
uniform random distribution spans many empty cells. It does not
measure typical walking latency or whole-process memory. The DEFLATE
file remains smaller, at the cost of a separate decoding strategy.

## Cygnes fixed walk over WebSocket, 2026-12-17

The D-303 receipt covers local capsule motion and admission separately.
Compare the same route through the existing fixed walk SDK and region.
Reuse the local check-walk-admission-wire.mjs ingress barrier and
operator clock, plus the 24-input window of WalkPrediction. Unlike
the [admission timing study](../algorithms/walk-admission-clock.md),
steer from the last applied pose and drain each batch. This isolates
geometry from jitter and throughput. Compare dense and packed
authoritative positions at every 60 Hz substep and each drained SDK
pose. Require ordered inputs, all projected waypoints within 5 cm in
plan, return to spawn, a 3.595 m descent, no skipped confirmations
at batch ends and no unsupported local sample. Record prediction
corrections separately. A released clock is not a real-time test.

### WebSocket procedure

Use the dense and compact manifests from the height comparison and
a release build of paris-server. Each invocation starts a new gateway
and a guest player on loopback. Run in an isolated network namespace
with only loopback up. The output directories must be fresh.

```sh
r="$src/visit/route"
for variant in dense compact; do
  manifest="$link"
  if [ "$variant" = compact ]; then manifest="$packed"; fi
  unshare --user --map-root-user --net bash -c 'ip link set lo up && exec node "$@"' -- \
    "$r/check-cygnes-wire.mjs" "$PWD/target/release/paris-server" "$manifest" "$out/wire-$variant"
done
node "$r/check-cygnes-parity.mjs" "$link" "$out/wire-dense" "$packed" "$out/wire-compact"
```

The client reads the server's published descriptors through the SDK.
It offers even batches of at most 24 inputs to the controlled actor.
The clock advances one 30 Hz tick per pair after the same rejected
control request used by the admission oracle confirms ingress. Each
batch must end at the expected applied sequence and drain the prediction
queue. The trace checks the actor and every substep against its
expected tick, hashes the full sequence of f32 coordinates and compares
the end of each batch with its SDK pose. The parity check compares
these hashes, batch poses, correction distances and waypoints. The
local capsule has no door interaction on this route. The pedestrian
turns one metre before the final mapped point.

### Arrival control and correction replay

An initial pair used the authored start as the first segment origin
and returned only to that point. Although the two coordinate streams
matched, this failed the approach check at 0.793 m deviation. The
first guest actually starts on a spiral 0.8 m from the route origin
(see Entrance::place in worlds/paris/world/src/arrivals.rs).
Record the initial SDK transform, require that offset for this fixture
and include both the authored point and actual arrival at each end.
Keep the original 5 cm bound for each confirmed batch's distance
from its target segment and each waypoint.

Replay each exact batch through the local controller, steering from
the previous authoritative coordinates. Recover the vertical, forward
and transverse components and check the recorded error norm before
accepting the next pose.

```sh
node "$r/check-cygnes-prediction.mjs" "$packed" "$out/wire-compact/receipt.json"
```

### WebSocket results

With the assigned arrival included, both release servers returned the
same 66,312 ordered positions and 2,774 drained SDK poses. Each
coordinate stream hashed to
0100bf66ea8fb0005d79799f099b4d99c86f4c02dfb2e0a2c278726f36bd5dcb.
The projected path between acknowledgements measured 1,547.295 m.
The maximum deviation from a target segment was 25.20 mm and the
largest of 30 waypoint errors was 25.67 mm. The guest finished
5.74 mm from its actual spawn in plan. Every local step retained a
support. This is a fixed-clock SDK test on isolated loopback.

Local prediction still differs from the authority. The 95th percentile
of the pre-reconciliation distance was 2.77 mm, but the peak was
113.59 mm at sequence 62,956. Replaying all inputs reproduced each
recorded distance exactly. All 28 uphill batches exceeded 50 mm.
The peak magnitudes by axis on the ascent were 108.95 mm longitudinal,
30.34 mm transverse and 25.05 mm vertical. None of the 28 descending
or 2,718 other batches exceeded 50 mm. The result is identical for
both height representations. These measurements precede visual
smoothing and do not measure displayed error.

## Cygnes uphill prediction trial, 2026-12-17

The [WebSocket results](#websocket-results) isolate all corrections over
50 mm to uphill batches. Inspect the installed @dimforge/rapier3d-compat
0.12.0 controller and [Rapier controller guide](https://rapier.rs/docs/user_guides/javascript/character_controller/)
alongside Godot's [floor_constant_speed and floor_snap_length](https://docs.godotengine.org/en/stable/classes/class_characterbody3d.html).
Rapier slides the requested vector along a climbable surface. The visit
requests gravity even when standing on a ramp. Maintaining speed along
the surface can still lose horizontal progress relative to Walk::slide,
which moves in plan and samples height at the destination.

Compare the unchanged sweep against a second sweep tangent to a
confirmed rising floor after lost progress, retaining the original
horizontal command and all collision filters. Keep the initial result
on flat ground and descent. Require peak pre-reconciliation error below
50 mm for the original 28 uphill batches, no new unsupported samples,
unchanged peak on descent, controls blocking side exits, an uphill wall
and overhead obstruction, and unchanged authoritative coordinates and
timing. Keep the unaltered prediction replay available as a control.

### Uphill replay and obstacles

After the WebSocket procedure, run both controller settings against
the same compact receipt. The default checks every saved distance.
The control disables the uphill retry and requires 28 uphill errors
over 50 mm and at least a twofold peak reduction in the receipt.

```sh
node "$r/check-cygnes-prediction.mjs" "$packed" "$out/wire-compact/receipt.json"
node "$r/check-cygnes-prediction.mjs" "$packed" "$out/wire-compact/receipt.json" --control
node "$r/check-cygnes-access.mjs" "$packed" "$link"
```

With a pre-change receipt use --baseline to reproduce every old
distance and --compare to replay the new controller against that
schedule. The [grounded retry](../algorithms/cygnes-uphill.md) reduced
the peak from 113.59 to 39.02 mm. No uphill batch exceeded 50 mm.
Descent and other peaks stayed at 15.58 and 31.48 mm. Every predicted
step had ground contact and a support. The purely tangent attempt
lost contact. Requiring a grounded second sweep and biasing down by
4 mm retained contact for this trajectory.

In the separate continuous capsule test, 2.8 m of uphill input
advanced 2.693 m on clear ground, 0.695 m against the wall and
1.494 m under the ceiling. Lateral attempts stopped at 1.852 and
1.908 m. These are synthetic obstacles. The access is illustrative
and this trial does not measure screen motion or network jitter.

Fresh dense and compact WebSocket runs matched all 2,774 confirmations
including correction distances. Compared with the pre-change compact
control, all authoritative ticks and positions matched, as did the
66,312-step coordinate hash above. The 95th percentile remained 2.77 mm.

### Delayed uphill confirmations, 2026-12-17

The [grounded retry](../algorithms/cygnes-uphill.md) was tested with
empty history at each new offer. Extend the recorded-input comparison
using the existing [frame analysis](../algorithms/walk-frame-gaps.md)
distinction between simulation and display. Hold the authoritative
path and commands fixed. Compare both controllers at 60 Hz with the
original SDK batches and with synthetic confirmations every two steps
from the same server trace. Add zero, six or twelve steps of delay and
a varying ordered schedule. Require no lost steps, unsupported feet or
backward display travel on the climb, a fully drained queue and a
lower peak display position error than the old controller for each
schedule. Report any case exceeding 50 mm. The synthetic timing
isolates the effect of pending commands from network service.

The 4 mm retry failed three synthetic tick schedules. At 200 ms
the peak rose to 102.06 mm from 90.88 mm, with two backwards steps.
A reset at 62544 led to a stall. At 62954 the capsule was 21.7 mm
above support without a grounded flag. Compare with the existing
[controller](../algorithms/cygnes-uphill.md) and its stall recovery.
Try a second bias only on short or airborne uphill sweeps. Retain
the collision query and prefer grounded forward progress. Keep the
original 50 mm batch limit, obstacle tests and delayed criteria.

Run on the directory with the original server log and receipt.

```sh
node "$r/check-cygnes-delay.mjs" "$packed" "$out/wire-compact"
```

Check the actor, each tick, sequence, coordinate hash and SDK positions
before extracting the 672 climbing commands after sequence 62284.
Reconstruct headings from the original batch boundaries even when
changing delivery cadence. Deliver in order after the local step,
replay remaining commands, then call WalkPrediction.display once.
Compare the returned foot position with the server at the current
input sequence. Include the queue drain after the climb. Count a
negative horizontal dot product with the server step as backwards.
The varying delay cycles through 2, 12, 4 and 8 frames in FIFO order.

Peak 3D distance in millimetres, original gravity controller to D-305.

| Delay | 28 SDK batches | 336 synthetic tick confirmations |
| --- | ---: | ---: |
| 0 ms | 109.62 → 37.78 | 36.61 → 18.75 |
| 100 ms | 127.49 → 39.46 | 67.01 → 26.05 |
| 200 ms | 153.68 → 40.49 | 90.88 → 28.96 |
| Varying | 152.93 → 39.32 | 65.73 → 33.10 |

All eight D-305 runs drained, with no backwards movement or missing
ground support at the sampled positions. The 2,774 original drained
distances still matched exactly. The free capsule control took 66,290
steps. Lateral stops were 1.867 and 1.908 m. Forward travel was
2.693 m clear, 0.695 m against the wall and 1.495 m under the ceiling.
The replay assumes ideal display timing and a recorded input stream.
It does not test packet loss, live input scheduling or camera rendering.

### Live worker trial, 2026-12-17

Extend the delayed comparison using the existing walk-thread transport,
WalkCamera collision sweep and the isolated Chromium harness pattern
from check-live-walk-browser.mjs. Use an ordinary 30 Hz Paris server
clock and the installed SDK worker. Start at the assigned guest pose,
walk to the ramp, descend, turn and climb. Require the authoritative
feet to reach both ends within 25 cm, no backwards displacement over
50 mm during the climb, and a moving follow camera. Record frame gaps,
authority progress and camera travel separately. Latest received poses
are older than the local prediction, so their separation is not the
same-sequence error from the delayed oracle. Use software headless
Chromium with no rendered scene for this first transport measurement.

Use the release server from the WebSocket procedure. Each launch
needs an unused directory. The browser has a temporary profile and
the network namespace must contain only loopback.

```sh
unshare --user --map-root-user --net bash -c 'ip link set lo up && exec node "$@"' -- \
  "$r/check-cygnes-browser.mjs" "$PWD/target/release/paris-server" "$packed" "$out/live"
node "$r/check-cygnes-frames.mjs" "$packed" "$out/live"
```

The runner bundles the existing worker and a small page that steers
toward the route points using displayed feet. Each animation frame
records the time, destination index, last applied sequence, received
XYZ, displayed XYZ, follow camera XYZ and stop flag. Compare every
positive applied sequence with the corresponding actor's server
log. Project progress onto the intended direction in the horizontal
plane and measure the largest backwards step. The camera has a 2.2 m
arm and turns around at the lower end. Its travel includes this turn.

For logged application events, join each positive applied sequence to
the remaining command count on that same server step. Compare the
displayed position with the later recorded server position at applied
plus that count. This is a retrospective measurement. Neither the
pending count nor the future position is fed to the browser. Omit
endpoints beyond the trace from the latter statistic and report counts.
The first run predates this logging and reports zero queue samples.

The first visit delivered 4,905 page frames and 4,886 numbered server
steps. The largest of five landing gaps was 76.7 mm. On the climb the
server advanced 15.633 m horizontally and gained 3.566 m. Displayed
feet advanced 15.633 m and the camera 11.280 m including the turn.
Peak backwards displacements were 1.08 mm for feet and 47.03 mm for
the camera. Frame intervals reached 33.4 ms. Median and peak separation
from the latest received pose were 388.6 and 572.9 mm. A negative
control changed one received X by 20 mm. The coordinate join rejected it.

A second visit with input timing logged 4,908 frames and 4,879
server steps. Uphill backwards foot travel peaked at 0.76 mm.
The following statistics are frame-weighted, after the initial
sample of each leg. Values are median / 95th percentile / maximum.

| Leg | Latest received separation (mm) | Remaining commands | Separation at recorded queue tail (mm) | Tail samples |
| --- | --- | --- | --- | --- |
| Down | 667 / 738 / 739 | 22 / 22 / 22 | 142 / 213 / 285 | 713 of 713 |
| Up | 389 / 756 / 804 | 15 / 22 / 22 | 31 / 302 / 421 | 712 of 725 |

The backlog accounts for much of the typical distance. The remaining
peaks warrant checking command generation against regional service.
The endpoint uses the queue at the reported step. It excludes later
submissions, and the page can already be displaying those commands.
Two visits with different logging cannot isolate the cost of logging
or establish a latency distribution for an external connection.

### Worker queue pacing, 2026-12-17

Reuse the [regional queue study](../algorithms/walk-queue-pacing.md)
and its 398-batch analysis. The page trims one unnumbered step only
with at least two due. A dedicated worker normally has one due,
so compare a small delay to the next deadline with the existing
ordinary worker. Use the same admission hints on both sides.
At four queued commands on a new applied sequence, during continuing
motion outside drain, add 1 ms after issuing all due inputs. This
bounds the expected adjustment at 30 fresh reports per second to
30 ms per second under regular delivery. Do not change commands,
server ticks, the default worker or the page clock.

Compare both directions on the same live route. Seek p95 queue
depth at most six and lower p95 latest-pose separation than the
ordinary worker. Retain the landing, camera and backwards checks,
and keep each leg within 5% of the control elapsed time. Repeat in
reverse order. Record variability and residual separation.

Use four fresh output directories. Both modes enable the same
server admission hint and use the same worker and page bundles.
The default launch without a mode still uses the original server
without the extra hint.

```sh
i=0
for mode in feedback paced paced feedback; do
  i=$((i+1))
  unshare --user --map-root-user --net bash -c 'ip link set lo up && exec node "$@"' -- \
    "$r/check-cygnes-browser.mjs" "$PWD/target/release/paris-server" "$packed" "$out/q$i" "$mode" || exit 1
done
node "$r/check-cygnes-pacing.mjs" "$packed" "$out/q1" "$out/q2" "$out/q3" "$out/q4"
```

The checker recomputes each leg from the receipt and log, requires
matching server and bundle digests and tests the total time as well
as both legs. Empty regional service slots log first = last + 1.
They carry no new public pose. Ignore these slots when attaching
remaining queue depth to the observed applied sequence. The first
control exposed this distinction at tick 1590, sequence 2974.

Both pairs passed with the same server, page and worker digests.
Values run from feedback only to worker pacing. Queue and separation
are 95th percentiles over page frames. Tail uses the retrospective
endpoint of the reported server queue.

| Pair and leg | Queue | Latest separation (mm) | Tail (mm) | Seconds |
| --- | --- | --- | --- | --- |
| First descent | 14 → 4 | 404 → 141 | 70 → 70 | 11.966 → 11.916 |
| First ascent | 17 → 4 | 480 → 135 | 76 → 63 | 11.966 → 11.850 |
| Reverse descent | 13 → 4 | 356 → 141 | 47 → 70 | 11.866 → 11.900 |
| Reverse ascent | 15 → 4 | 388 → 135 | 52 → 63 | 11.816 → 11.833 |

Full visits took 82.063 → 81.730 s and 81.513 → 81.680 s. All
landings stayed within 77 mm. Reusing the same two directories or
reversing the expected clock labels failed the comparison. The
reverse pair increased the residual at the queue tail on both legs.
This supports reducing the reported backlog and latest-pose gap in
these local trials. It does not show a general improvement in
same-sequence accuracy. Keep the experiment opt-in.

### Island masonry, 2026-12-17

Compare the existing solid-colour incline and wall with the local
bridge grain projection and the installed Three.js r187
[bump shader](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/bumpmap_pars_fragment.glsl.js).
The latter uses Mikkelsen's screen-space height differences. A
world XZ grain field would collapse on vertical masonry. Project
along the approach and use height on walls. Reuse one seeded linear
tile for colour modulation and a shallow bump, with mipmaps as on
the bridge. Prefer this to individual stone meshes for these distant
and near views. Target visible joints from both landings with at
least 10,000 changed green samples above five levels in each view,
the same geometry, no new scene draws, under 1.5 MiB of added texture
storage including mipmaps, and the original day material on exit.
Compare the same dense manifest and camera positions in SwiftShader.
The treatment is illustrative and specific to the access variant.

Run on the dense access link from the pedestrian trial.

```sh
node "$src/visit/route/check-cygnes-stone.mjs"
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/masonry" --mode access
```

The [shared tile](../algorithms/cygnes-stone.md) used 1,398,100 bytes
with mipmaps. Its bytes matched at anisotropy limits one and four.
The first draw comparison sampled a hidden wall and a cold shadow
cache. Capture the full visible pass before hiding anything and warm
the control after changing conditions. Compare original geometry and
materials under the same low sun with river time fixed.

| View | Changed green samples | Plain draws | Finished draws |
| --- | ---: | ---: | ---: |
| Bridge | 163,323 | 30 | 30 |
| Island | 188,594 | 29 | 29 |
| Side | 32,579 | 28 | 28 |

Independent pre-change and finished PNGs gave the same difference
counts. Finished captures repeated byte for byte. These are software
frames at 1280 × 720, with no physical tier timing.

### Planted verge trial, 2026-12-17

The [masonry views](#island-masonry-2026-12-17) leave a flat green
fill beside the walk. Compare the installed [kart roadside
scatter](../modules/kart-roadside.md) and [aggregate thinning](../algorithms/aggregate-thinning.md)
with the existing bridge grain projection. Full asset scatter needs
separate geometry and clearance. A tiled surface alone cannot break
the silhouette. Reuse seeded placement and a single filtered texture
on the near island. Bake patches of grass and soil around the eight
detailed trunks and the path, then place a bounded set of short
opaque blades only on mapped grass outside the paving and wall.
Keep distant proxy trees and the water outline. Allow one extra
main scene draw, at most 40,000 blade triangles and under 3 MiB
of mipmapped texture storage. Seek at least 5,000 changed green
samples over five levels on the island landing, with visible blade
coverage and no changed contact data. Keep the existing daylight
switch and masonry comparison. Measure in the same software views.

Use the registered access link. The geometry check also accepts its
compact counterpart.

```sh
node "$src/visit/route/check-cygnes-verge.mjs" "$link"
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/verge" --mode access
```

The first scatter had 8,098 tall, dark tufts. The [revised
verge](../algorithms/cygnes-verge.md) concentrates shorter blades near
the ramp and softens dark backs. Both manifests reproduced 7,931
tufts, 31,724 triangles and identical texture bytes. The checker
projects all 95,172 blade vertices onto the original cap and rejects
any inside the paving or parapets. It also checks the unchanged
cap positions and a repeat build. The texture costs 2,796,204 bytes
with mipmaps. No contact or manifest edits are involved.

| View | Changed green samples | Blade-only changes | Main draws |
| --- | ---: | ---: | ---: |
| Bridge | 32,148 | 3,252 | 30 → 31 |
| Island | 109,930 | 20,259 | 29 → 30 |
| Side | 94,406 | 6,048 | 28 → 29 |

These comparisons disable the blade mesh and restore the plain cap
at the same low sun setting. The day transition hides the blades and
restores the original material. Measurements exclude GPU timing and
do not establish a performance budget on the target devices.

### Moving grove trial, 2026-12-17

The [eight static trees](#cygnes-canopy-results) leave 110 solid
crowns, even at eye level. Compare [tree cards](../algorithms/tree-cards.md)
and [mesh reduction](../algorithms/grenelle-tree-reduction.md) with
the installed Three.js r187 [LOD](https://github.com/mrdoob/three.js/blob/r187/src/objects/LOD.js)
and [InstancedMesh](https://github.com/mrdoob/three.js/blob/r187/src/objects/InstancedMesh.js).
Keep solid crowns at distance and share the existing reduced mesh
around the viewer in one instanced draw. Test a 20 m entry radius,
22 m exit radius, at most eight additional trees and 162,000 extra
main-pass triangles. Preserve roots and heights within 1 mm. Verify
the suppressed indices, both switch directions, no extra resources
in the manifest and identical frames back at the ramp. Require more
than 10,000 changed green samples above five levels along the walk.
Compare interior, distant and reverse views at the same fixed sun.

Use the dense access link. The view checker clears the selection by
leaving low sun, restores the light and renders before the next
camera update to obtain the solid-crown control.

```sh
node "$src/visit/route/check-cygnes-verge.mjs" "$link"
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/grove" --mode grove
```

A first estimate averaged irregular trunk vertices and missed the
root tolerance. The [diameter intersection](../algorithms/cygnes-grove.md)
passed the independent authored radial offset check at every root.
The fixture visits all 110 replacements, checks the switch at 19,
21, 23 and 21 m, compares the retained index ranges and restores
the original buffer. Each near view replaced eight trees, for
160,408 additional main triangles.

| View | Draws | Changed green samples |
| --- | ---: | ---: |
| Walk | 13 → 14 | 562,245 |
| Reach | 6 → 7 | 242,321 |
| Back | 221 → 222 | 678,602 |
| Bridge after return | 31 → 31 | 0 |

An independent before and after pair gave 678,630 on the back view
and matched the other counts. These totals include shadows and
reflections. They show visibility, not photographic accuracy or
physical GPU cost. The abrupt swap and distant solid crowns remain.

### Grove transition trial, 2026-12-17

The [moving grove](#moving-grove-trial-2026-12-17) changes all
covered pixels together at 20 m. Compare the installed Three.js
r187 [alpha hash](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/alphahash_pars_fragment.glsl.js)
and its [shadow material selection](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
Object-space hashes on two unrelated meshes can disagree at the
same pixel. Test complementary ordered screen masks on a shared
4 by 4 lattice, also in the light pass. Preserve opaque depth and
the existing 20/22 m allocation thresholds. Aim for at least 50%
fewer changed green samples above five levels over a 4 cm crossing
of the old threshold. Check intermediate coverage and both ends
with the same camera and light. Keep the eight instance limit, one
extra main draw and at most 162,000 extra triangles. Count shadow
refreshes separately. Ordered patterns can be visible without
temporal filtering.

Run on the dense access link. Retain the pre-transition captures as
the abrupt control. The new checker also tests selected crossings
inside the blend and counts calls to the batch's shadow hook.

```sh
node "$src/visit/route/check-cygnes-verge.mjs" "$link"
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/faded-grove" --mode grove
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/transition" --mode transition
```

The [ordered mask](../algorithms/cygnes-grove.md) passed all 17
coverage states and the 110-root check on both manifest formats.
The camera travels parallel to the path. Distances below refer to
root 8, not the length of the camera segment. Changed samples use
the green channel at 1280 × 720, with an absolute threshold of five.
Each count includes camera motion, filtering and lighting changes.

| Distance to root (m) | Changed samples | Batch shadow draws at second sample |
| --- | ---: | ---: |
| 20.02 → 19.98 | 167,814 | 1 |
| 19.89 → 19.85 | 191,538 | 1 |
| 18.14 → 18.10 | 193,618 | 1 |
| 18.02 → 17.98 | 166,132 | 0 |
| 16.14 → 16.10 | 205,876 | 1 |
| 16.02 → 15.98 | 162,935 | 0 |

The original 20.02 → 19.98 crossing changed 348,524 samples. The
new count there fell by 51.8%. The three sampled mask changes were
below the original switch count. At 20.02, 16.02 and 15.98 m no
green sample differed above threshold between treatments. The
four-view grove comparison retained one extra main draw and submitted
160,592 extra triangles in the three near views. The bridge returned
to identical pixels. The mid-range checker pattern is visible. A
monotonic crossing can spend more shadow updates than the abrupt
control. No target-device timing or claim of perceptual parity.

### Stratified grove mask trial, 2026-12-17

The [ordered handover](#grove-transition-trial-2026-12-17) has exact
4 by 4 counts but a visible checkerboard. Compare the installed
Three.js r187 [interleaved gradient noise](https://github.com/mrdoob/three.js/blob/r187/src/nodes/utils/PostProcessingUtils.js)
with the existing Bayer mask. Test a seeded permutation of ranks
per tile, distributing each group of four ranks across quadrants.
Require exact coverage on aligned 4 by 4 blocks, half coverage on
every aligned 2 by 2 block at midpoint, and lower maximum absolute
midpoint correlation at offsets of one to eight pixels than both
controls. Report sliding window error, storage and repeat length.

Compare four light-space steps with sixteen eye-space steps. Aim to
halve shadow updates over a monotone approach without skipping
reflection updates, changing endpoint images, or losing complementary
coverage. Keep the 20 m crossing target and measure actual shadow
draws at both changing and constant shadow weights. A small mismatch
between visible and shadow coverage is expected inside the band.

Run `node worlds/ville-paris/visit/route/check-grove-ranks.mjs` and
repeat the transition trial above with a fresh output directory.

| Mask | Peak absolute correlation | Sliding 4 × 4 count RMS (pixels) |
| --- | ---: | ---: |
| Bayer | 1.000 | 0.000 |
| Interleaved gradient | 0.979 | 0.758 |
| Stratified | 0.196 | 1.169 |

The 4 KiB rank texture repeats every 64 pixels. Short-range repetition
fell at the cost of less uniform coverage in unaligned windows. Grain
and overlapping silhouettes remain visible. Across one isolated tree
the 1 cm sweep produced four shadow updates per direction for sixteen
visual steps. This measures invalidations, not GPU time.

In the browser the 20.02 → 19.98 m pair retained 167,814 changed green
samples. The 19.89 → 19.85, 18.14 → 18.10 and 16.14 → 16.10 m pairs
changed 168,064, 168,513 and 179,867 samples with no shadow draw.
The additional 19.64 → 19.60 m pair changed 263,000 with one shadow
draw. There is no matched Bayer measurement for that pair. The PNGs
at 20.02, 16.02 and 15.98 m matched the ordered trial byte for byte.

### Shadow coverage spacing trial, 2026-12-17

Compare the four evenly spaced depth changes above with a five-step
quantizer (0, 2, 6, 10, 14, 16). Both reuse the installed
[Three.js r187 shadow cache](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js).
The hypothesis is that smaller steps near the ends reduce the sudden
appearance or disappearance of an entire caster silhouette. Limit
coverage error to two ranks and refreshes to five per isolated pass.
Measure both schedules at the union of their thresholds on the same
4 cm camera pairs. Seek a lower worst changed green count at those
pairs, preserving endpoint images. Report the total over these pairs
as well. Camera motion contributes to these counts.

Use the transition command above. For the rejected variant, replace
both depth rounding operations in the dirty test and the depth
assignment with lookups by eye level in the following table (the
stored value is already scaled). For that run only, set the probe's
expected refresh distances to the five rows marked * in the last
column. In the isolated checker expect five changes and allow exactly
the six output values of the table.

```text
eye    0 1 2 3 4 5 6 7  8  9 10 11 12 13 14 15 16
depth  0 2 2 2 6 6 6 6 10 10 10 10 14 14 14 16 16
```

| End of 4 cm radial pair (m) | Four updates | Five updates |
| ---: | ---: | ---: |
| 19.85 | 168,064 | 217,393 * |
| 19.60 | 263,000 * | 168,322 |
| 19.10 | 170,824 | 263,218 * |
| 18.60 | 254,368 * | 165,102 |
| 18.10 | 168,513 | 245,656 * |
| 17.60 | 251,239 * | 169,721 |
| 17.10 | 161,390 | 251,922 * |
| 16.60 | 254,608 * | 173,561 |
| 16.35 | 174,065 | 217,486 * |
| Sum | 1,866,071 | 1,872,381 |

Each star marks one observed batch shadow submission. The alternative
moved the peak to 19.10 m and failed to lower it (263,218 versus
263,000). The small difference does not establish a perceptual
regression. Retain four updates for the lower submission count.
All 26 views matched for eye position, instance count, main draws and
triangles across runs. PNG hashes matched at 20.02, 16.02 and 15.98 m.
The four-step probe now checks all nine crossing pairs plus controls.

### Fixed sun grove trial, 2026-12-17

The four-update schedule still changes 263,000 green samples on the
worst measured 4 cm pair. Compare it with a stationary set of detailed
casters. The installed Three.js r187 [shadow renderer](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js)
honours dedicated light layers and cached maps. Its [light frustum](https://github.com/mrdoob/three.js/blob/r187/src/lights/LightShadow.js)
allows conservative rejection of whole trees before instancing. A
static proxy-only map would retain solid crown shadows at close range.
Prefer a fixed detailed batch for this fixed light, accepting a higher
initial submission and disagreement with distant visible proxies.
Require zero camera-driven map refreshes, lower maximum and sum over
the same nine pairs, unchanged main draw and triangle counts, exact
caster transforms and no double casting. Report initial shadow cost,
geometry differences at the endpoints and switching behaviour. This
trial excludes dynamic sun, moving vegetation and hardware timing.

With the existing 1.4 texel filter, 41 trees were submitted once and
there were no subsequent map draws. The original 20 m stability gate
failed at 176,488 changed samples (limit strictly below 174,262).
Test a 1.8 texel radius on the access scene, retaining the original
gate. Three.js r187 [PCF filtering](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/shadowmap_pars_fragment.glsl.js)
spreads the same samples over a wider area. Compare the nine pairs
and the 20 m pair. Check shadow contrast on the ground, since softer
leaf shadows can also blur contact detail on the banks.

Also test 1.0 and 1.2 texels as narrower controls, since the shader
rotates five PCF samples per pixel and a wider filter can amplify
screen-space noise. Prefer the radius closest to 1.4 that passes
the original gate and retains ground contrast. Run the full sweep
with the selected value.

The 1.0, 1.2 and 1.8 texel controls failed the 20 m gate. Widen
the sweep to 2.0, 2.2, 2.4 and 2.6 with a minimum 95% of the
starting lower-third green standard deviation (30.588 at 1.4).
Retain a 1.4 control in the same run.

All eight radii failed (best 175,155 at 2.2). Compare the stock five
rotated PCF taps with the separable bilinear grouping described in
[Ignacio Castaño's Shadow Mapping Summary](https://www.ludicon.com/castano/blog/articles/shadow-mapping-summary-part-1/)
(reviewed 2026-12-17). Compute a uniform five-texel box per axis
using nine hardware comparisons on the low sun path and wall only.
At subtexel offset f the six weights are (1-f,1,1,1,1,f).
Group neighbours into three pairs. This costs four additional texture
instructions per shaded receiver fragment. Require the same 20 m and
contrast gates, compare against 1.4 and leave the other receivers
unchanged. A box can soften narrow contacts or reveal square edges.

Use the dense transition, grove and access commands above with
new output directories. For the disk controls, omit the call to
`islandShadow(material)` and set `shadow.radius` on the sun to the
listed value. Contrast is the standard deviation of 8-bit green
over the bottom 240 rows of the 19.98 m image. This includes the
texture and grass, so it cannot isolate the shadow contribution.

| Disk radius (texels) | Changed at 20 m | Contrast |
| ---: | ---: | ---: |
| 1.0 | 181,479 | 31.13 |
| 1.2 | 178,449 | 30.85 |
| 1.4 | 176,488 | 30.59 |
| 1.8 | 175,541 | 30.13 |
| 2.0 | 175,180 | 29.92 |
| 2.2 | 175,155 | 29.73 |
| 2.4 | 175,319 | 29.54 |
| 2.6 | 175,349 | 29.36 |

At 1.4 texels with fixed casters the peak and sum across the nine
pairs were 178,506 and 1,545,942. The separate 20 m gate motivated
the receiver filter trial.

The [box filter](../algorithms/cygnes-pcf.md) passed with 170,380
changed samples at 20 m and 29.65 contrast (96.9% of 1.4).
The earlier camera-dependent map had 167,814 at this pair, so this
particular pair regressed by 2,566. Across the nine update pairs
the peak fell from 263,000 to 171,993 and the sum from 1,866,071
to 1,493,911. In the order of the spacing table the counts were
171,993, 169,722, 171,219, 163,284, 164,828, 163,831, 154,250,
166,111 and 168,673.

All 26 eye positions, visible instance counts, main draws and triangle
counts matched the four-update control. The 20.02, 16.02 and 15.98 m
images all changed as expected with new lighting. The first map drew
the bank once and 41 detailed instances in one batch (825,863 tree
triangles replacing 10,120 proxy triangles). The next 25 views drew
neither into the map. Only these two shadow submissions were counted.
The three access views passed the paving and vegetation checks. The
fixed-caster grove comparison at radius 1.4 retained one extra main
draw near trees and matched the control on the bridge. These are
software-rendered counts, with no target GPU timing or perceptual test.

### Distant crown trial, 2026-12-17

Compare the existing 92-triangle solid proxies with the repository's
[three crossed tree cards](../algorithms/tree-cards.md) method. The
latter uses coverage-preserving CPU mips for large kart forests.
Here one immutable vertex-coloured GLB supplies the tree. Test three
256² orthographic views per model with hardware mips, premultiplied
linear colour and coverage rejection. Reuse the planted bank draw
and depth-independent mask. Prefer fixed planes over a billboard
that rotates during a walk. Expect exaggerated density at plane
intersections, weak overhead views and possible thinning at distance.

On the first eight proxy roots compare both approximations to the same
eight complete models with the same sunlight. Hold camera, ground,
water and other trees constant within each view. Require lower mean
absolute RGB error and higher silhouette intersection over union in
the axial view, report oblique results, and retain all 110 roots and
the 17 visual levels. Target six triangles per tree, no extra main
draw and under 1.1 MiB of texture including mipmaps. Recheck the
fixed sun motion gates. Report one-time generation cost separately.

The unattenuated cards passed the first comparison but the low sun
hits all three planes through the trunk, leaving conspicuous bright
bands. Compare with the kart cards' baked interior attenuation
(up to 45% darkening). Use the existing bank model's brown versus
green albedo as a continuous weight. Aim to lower axial and oblique
RGB error without losing silhouette overlap or increasing draw cost.
Keep coverage and sample positions unchanged. Report the resulting
heuristic as scene-specific.

Albedo correction left broad highlights on the planes. The installed
Three.js r187 meshphysical shader adds direct specular light separately
from diffuse albedo. Compare with suppressing only that direct lobe on
the distant planes, keeping the corrected albedo, all ground shading
and the detailed tree material unchanged. Keep this simplification
only if it reduces both RGB errors and passes the motion gates.

The matte candidate changed 175,113 samples at 20 m. Compare explicit
texture LOD biases of 0, 0.5 and 1.0 at the same pair. A broader
footprint may remove flicker in small coverage holes but can erase
twigs. Prefer the lowest bias passing the original gate with better
RGB and overlap than solid crowns on both views. For these checks
warm the mirror on the empty bank before showing the eight trees.
The previous runs cached the treatment's river reflection, identical
within a comparison but different between oblique runs.

Run on the dense access link with new output directories:

```sh
node "$src/visit/route/check-cygnes-verge.mjs" "$link"
node "$src/visit/route/check-cygnes-verge.mjs" "$packed"
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/crown-shapes" --mode crowns
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/crown-walk" --mode transition
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/crown-batch" --mode grove
```

The shape probe renders the bank prefix alone, with eight original
solid trees, with eight replacements, then with the corresponding
eight detailed casters visible. The permanent access trees remain.
A silhouette includes pixels where any RGB channel differs by more
than five from the empty control. Compare overlap with the detailed
mask and absolute channel error averaged over the entire 1280 × 720
image. Ground, other objects and occlusion affect the mask. No claim
of agreement with surveyed vegetation.

| Treatment | Axial RGB error | Oblique RGB error | Axial IoU | Oblique IoU |
| --- | ---: | ---: | ---: | ---: |
| Solid | 6.481 | 9.442 | 0.518 | 0.545 |
| Plain planes | 4.102 | 7.438 | 0.777 | 0.724 |
| Albedo correction | 3.928 | 7.313 | 0.777 | 0.724 |
| Also suppress direct highlights | 3.753 | 7.230 | 0.777 | 0.724 |

The original plane trial passed all 26 motion frames with 173,977
changes at 20 m. The 110-root check on the dense and packed fixtures
gave matching texture hashes and 20,733, 20,195 and 17,629 covered
texels per layer before minification. One repeated generation in Node
took 230 and 231 ms respectively under concurrent load. These are
synchronous timings with a warm model, excluding upload. The browser
activation time needs separate measurement.

At biases 0, 0.5, 1 and 1.5 the 20 m changes were 175,113, 173,889,
172,031 and 170,442. The probe varied the third argument to the
crown texture lookup only. The half-level filter was the first to
pass. The larger biases were diagnostic controls for further loss
of fine features. The unfiltered matte variant failed the original
threshold even though its static comparison improved.

With the empty reflection control, the retained filter scored 3.733
RGB and 0.778 IoU head-on, 7.157 and 0.726 obliquely. The solid
control scores were unchanged. Axial missing pixels fell from 29,925
to 7,194, while excess pixels rose from 10,912 to 11,883. The
overlapping branches remain too dense in places. The oblique missing
and excess counts fell from 45,850 and 22,166 to 20,122 and 20,323.

The eight-tree comparison saved 688 submitted triangles at equal main
draws (23 axial, 21 oblique). In the ordinary full view at 20.02 m,
the count dropped from 135,493 to 126,033 at 23 draws. All 26
transition samples passed. Changes at the 20 m crossing rose from
170,380 to 173,889 with the new silhouettes. The nine-pair peak
and sum rose from 171,993 and 1,493,911 to 175,229 and 1,521,599.
The fixed map still had one initial submission per caster batch and
zero further submissions. Two more warm texture generations took 323
and 502 ms during concurrent tests. No hardware frame-time conclusion.

### Crown activation trial, 2026-12-17

The [card trial](#distant-crown-trial-2026-12-17) measured 230–502 ms
in repeated Node calls under load. Compare the original JavaScript
bounding-box rasterizer with the local [kart rasterizer](https://github.com/smichea/osage/blob/main/crates/osage-props/src/impostor.rs)
and installed Three.js r187 BufferAttribute accessors. The kart
implementation already hoists colour state and projected coordinates
outside pixel loops. A worker could move the stall to another thread,
but would require either eager work in day mode or a second visible
handover while the trees load. First test extracting small hot loops
and hoisting vertex access and row terms. Preserve barycentric operation
order, exact RGBA8 bytes and card bounds on both GLBs. Target lower
median CPU time over alternating paired runs, no extra texture or
asset, and identical first sunset pixels. Report full activation and
first rendered frame separately under software rendering. Keep these
distinct from a hardware or full navigation benchmark.

The loop changes alone reduced Node medians but did not establish a
browser win. Compare synchronous activation with preparation triggered
by focus or pointer entry on the condition selector. Follow the local
[walking worker](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/walk-thread.js)
for lifetime and cancellation, using a single module worker and
transferred private typed arrays. Keep the renderer's original buffers
attached. Avoid eager preparation for visitors who never use the
selector. Test immediate selection, completed work, repeated intent,
abort and worker failure. Require matching texture bytes, a matching
first sunset frame and no second rasterization on a completed hit.
Measure launch cost and lead time separately from condition change.
Do not count waiting for the worker as a saving.

For a direct rasterizer comparison retain a copy of the pre-change
standalone `cygnes-cards.js` as `original.mjs` below the checkout
so its Three.js import resolves. The optional argument executes
this trusted local baseline. Without it the checker still verifies
the pinned texture SHA-256, bounds, worker transfers and lifecycle.

```sh
r="$src/visit/route"
node "$r/check-cygnes-verge.mjs" "$link" "$out/original.mjs"
node "$r/check-cygnes-verge.mjs" "$packed" "$out/original.mjs"
for i in 1 2 3; do
  modes="start ready"
  if [ "$i" = 2 ]; then modes="ready start"; fi
  for mode in $modes; do
    python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/$mode-$i" --mode "crown-$mode" || exit 1
  done
done
node "$r/check-cygnes-activation.mjs" "$out"/{start-1,ready-1,start-2,ready-2,start-3,ready-3}
```

Alternate module order across eight pairs. Each pair imports fresh
module URLs in the same Node process. First and repeat calls exclude
import, texture upload and GPU work. Wall and process CPU times differ
because JIT compilation and other concurrent work can affect both.

| Manifest and call | Original wall median ms | Candidate wall median ms | Candidate wall range ms | Original CPU median ms | Candidate CPU median ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dense first | 315 | 201 | 129–265 | 433 | 198 |
| Dense repeat | 259 | 188 | 122–257 | 267 | 186 |
| Packed first | 326 | 202 | 188–307 | 441 | 199 |
| Packed repeat | 265 | 200 | 188–237 | 282 | 196 |

All paired runs matched the original RGBA bytes and view metadata.
The direct comparison is against the earlier JS implementation on
the same input. It does not time the Rust kart renderer. The GLB uses
the fast packed RGB path. The page and worker share the same kernel.

For the browser comparison use one fresh isolated Chromium per run.
Warm the day view and read it back before starting the timer. The
ready branch dispatches pointer entry and focus together and waits
for the single worker response before triggering low sun. Lead time
includes launch. Setup measures synchronous work in the change event.
First frame includes setup, render and readback after the change,
excluding lead time. This measures a completed preparation opportunity.
It gives no estimate of how often real visitors provide that much lead.

| Pair | Launch ms | Lead ms | Setup direct / ready ms | First direct / ready ms |
| --- | ---: | ---: | ---: | ---: |
| 1 | 1.9 | 463 | 1,580 / 957 | 8,428 / 8,243 |
| 2 | 4.0 | 358 | 969 / 850 | 7,808 / 8,851 |
| 3 | 2.6 | 266 | 1,142 / 880 | 6,521 / 8,590 |

The six runs and the original synchronous page produced the same
first sunset RGBA SHA-256,
`6445845ba543ef53e7acfd0da670455fe36229e3e963057d47e00d6d5092107e`.
Completed preparation saved 119–623 ms of synchronous setup (paired
median 262 ms). The first complete frame regressed in two of three
pairs (paired median 1,043 ms slower). These are Chromium 155
SwiftShader runs at 1280 × 720 with concurrent compilation. There
is no evidence of improved time to first frame. Hardware costs,
early choices and contention during preparation remain open.

### First sunset pass trial, 2026-12-17

The [activation trial](#crown-activation-trial-2026-12-17) found
first-frame time dominated synchronous setup. Inspect the installed
Three.js r187 WebGLRenderer and WebGLShadowMap, which reset main
draw statistics and restore the target after shadows. Bracket the
outer shadow call and river material callback with a single-pixel
read on the restored canvas. Count actual renderBufferDirect calls
and triangles for each pass. Compare a fresh view with a second
unchanged frame to distinguish cache reuse. Require the existing
first-frame hash. Readbacks serialize work and can distort timing,
so treat these measurements as diagnostics only. Select the next
optimization using both submitted work and timing.

The fixed access frame gave 1,149k shadow triangles in 64 draws
(1,033 ms), 105k mirror triangles in 21 draws (2,438 ms) and 126k
main triangles in 23 draws (4,487 ms). Reuse left only the main view
at 896 ms. The more expensive colour passes submit the sky first and
the river before parts of the visible ground. Compare r187's default
[opaque sorting](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLRenderLists.js)
with late river and sky draws, within the opaque group. Place sky
depth at the far plane to preserve distant geometry. This avoids
a depth prepass and retains ordinary depth rejection. Count colour
changes immediately around each draw in the main framebuffer, a
proxy for covered pixels rather than shader invocation counts.
Require fewer writes on the path, the same final image at eye level,
no added draws, correct restoration on exit, and report a water and
a bridge view. Check direct activation timing independently.

Use the dense access link with the ordinary source. The initial draw order
probe switched the sky material, sky order and water order in the
same page. The retained probe varies only the river order.
For the uninstrumented early run use a checkout with the same files
except for the previous `conditions.js` in the served route.

```sh
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/passes" --mode crown-passes
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/order" --mode sun-order
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/early" --source "$before" --mode crown-start
python3 "$src/check-district-lod.py" "$link" "$PWD" "$out/late" --mode crown-start
```

Rejected combined sky and river trial on the access link

| Camera | Early sky | Late sky | Early water | Late water | Combined decrease | Calls with mirror |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Path | 478,720 | 197,181 | 82,102 | 39,520 | 57.8% | 44 |
| River | 291,717 | 212,128 | 232,204 | 202,929 | 20.8% | 315 |
| Bridge | 272,640 | 217,972 | 186,435 | 140,601 | 21.9% | 63 |

All three views matched exactly in final RGB, draw counts and triangle
counts. Each sky and river column counts RGB changes between two
readbacks immediately around that surface's main draw. The same
pixel can occur in both columns. This undercounts writes identical
to the existing colour and does not measure work in the reflection.

The new single diagnostic run measured 1,018 ms shadow, 2,469 ms
mirror and 4,098 ms main. Its second unchanged frame had no shadow
or mirror draws and took 954 ms in the main pass. The first sunset
RGBA hash matched the [activation control](#crown-activation-trial-2026-12-17).

Three fresh browser pairs, early first in pairs 1 and 3, yielded
the following uninstrumented first-frame times. The control changed
only the served conditions module. All six RGBA hashes matched.

| Pair | Early first ms | Late first ms | Early excluding setup ms | Late excluding setup ms |
| --- | ---: | ---: | ---: | ---: |
| 1 | 7,512 | 7,631 | 6,386 | 6,560 |
| 2 | 9,699 | 9,506 | 7,981 | 8,115 |
| 3 | 8,000 | 7,794 | 6,994 | 6,470 |

Total first-frame time fell in two pairs, while the component after
setup rose in two. Other builds and browser checks ran concurrently.
The reduced colour writes are reproducible. These times do not
establish a speedup or a target hardware budget.

The ordinary island daylight oracle passed both orders on manifest
`070a1241e1ba3baf38c71a1ba3db558b9e76f675b86da233bd1609a802171ef4`.
Separate visits differed even in day mode (1,556 green samples above
five, within rows 368 to 397). Use same-page captures for parity.

Extending the same-page comparison to the aerial camera rejected the
combined trial. At (650,105) and (651,105), measured from the top left,
the late sky changed RGB (250,229,204) to (255,234,209). No water
pixels changed in this view. Forcing sky depth to the far plane
allows ties with far geometry under the default less-or-equal test.
Retaining the original dome projection but drawing it late changed
30,282 pixels. Keep the sky first and test late water alone. Warm the
fixed shadow map before comparing counts, since admission otherwise
includes its creation only in the first measurement.

### Late river results

Repeat `--mode sun-order` on both the island manifest above and the
dense pedestrian link. Keep sky order −1 and change the opaque river
from the original order to one. The matched page restores the original
order on return to day. Counts below are main framebuffer RGB changes
during the water draw alone.

| Camera | Island before / after | Access before / after |
| --- | ---: | ---: |
| Admission | 36,509 / 0 | 36,509 / 0 |
| Path position | 52,094 / 52,094 | 82,102 / 39,520 |
| River | 232,204 / 202,929 | 232,204 / 202,929 |
| Low water | 381,818 / 381,818 | 381,818 / 381,818 |
| Skyline | 0 / 0 | 0 / 0 |
| Bridge | 156,608 / 150,314 | 186,435 / 140,601 |

The path comparison originally required a reduction even in the island
fixture without a path. This failed at equal counts. The retained
oracle checks equality at that camera in the original fixture, a
reduction there with the path present and reductions in both fixtures
from the river and bridge. Both require unchanged sky counts, final
RGB pixels, submitted triangles and draws on all six views. The
original and access totals fell by 8.4% and 16.8% respectively.
The river mirror is still rendered even if no water pixel reaches
the main framebuffer. The combined trial's times above do not apply
to the retained river-only change.

The retained version passed both six-view comparisons. The final
instrumented 20 m access view matched the activation hash. Its first
frame spent 1,006 ms on shadows, 2,558 ms on the mirror and 4,424 ms
on the main view. The sum was 7,988 ms versus 7,958 ms in the initial
control, with the same submission counts. The unchanged second view
had 23 main draws, 126,033 triangles and no mirror or shadow draws.
The diagnostic does not show a first-frame time improvement.

### Passy avenue trial, 2026-12-17

The pinned block has five contiguous landward Avenue du Président
Kennedy axes on the existing Passy bank and no archived Passy building
footprints. Compare the bare bank in the access kit with an optional
visual-only addition. The [Port de Suffren trial](#port-de-suffren-surface-trial-2026-12-16)
uses a fixed bridge-axis section and paint phase by arc length. That
section distorts width on a bend. Compare with the miter joins in the
installed [Three.js r187 SVGLoader](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/SVGLoader.js).
Use common perpendicular offsets with bounded miters and continuous
distance along the five features. Reject folded or disconnected input.
Keep the axis and Rue des Eaux junction from the map. Treat all widths,
heights, paint, crossing location, lights and street furniture as
illustrative. No support or traffic changes.

Target a single extra static draw, under 6,000 triangles and 500 KiB
added GLB bytes. Require 1 mm plan error at the six joins and ends
plus every internal source point, width within 1 mm measured normal
to each segment, no footprint outside the decoded bank, no missing
or changed existing mesh, route, support or grid. Rebuild twice and
compare digests. Check visibility at street, elevated and bridge
cameras by hiding the new batch on the same page. Report a miss
from any camera and leave unmeasured appearance claims open.

### Passy avenue results

From the repository root, set ACCESS to the dense pedestrian link
manifest and OUT to a fresh directory.

```sh
r=worlds/ville-paris/visit/route
a=$(python3 "$r/passy.py" "$ACCESS" "$OUT/a")
b=$(python3 "$r/passy.py" "$ACCESS" "$OUT/b")
cmp "$a" "$b"
python3 "$r/check-passy.py" "$ACCESS" "$a"
python3 worlds/ville-paris/check-district-lod.py "$a" "$PWD" "$OUT/views" --mode passy
```

Both cooks produced manifest
`b25f4fa59cb19b27f2d41abd21e6d8d1b3d10140c83b19e5b0fe176a87503215`.
The decoded mesh added 243,840 bytes and 3,568 triangles. Across
69 strips the maximum source point error was 0.0072 mm and the
maximum perpendicular edge error was 0.0062 mm. These measure float
precision relative to the projected data. All vertices projected
inside the bank cap. Earlier mesh data, contacts, route and support
were unchanged after accounting for the new visual digest.

At 1280 × 720 on SwiftShader, count pixels with any RGB channel
changing by more than five when enabling the street in the same scene.
Count main draws after warming the fixed shadows.

| View | Pixels | Draws before | Draws after |
| --- | ---: | ---: | ---: |
| Street | 385,645 | 15 | 16 |
| Street at sunset | 387,255 | 16 | 17 |
| Above | 143,039 | 13 | 14 |
| Bridge | 6,962 | 14 | 15 |

The double-sided trial showed repeated dark bands at sunset. Switching
to front faces removed the bands in the matched capture while retaining
the lamp shadows. The counts measure visibility only. Realism and
hardware speed remain unmeasured.

### Passy frontage trial, 2026-12-17

The [Grenelle comparison](#grenelle-frontage-trial-2026-12-16) still
applies to the installed modular sample and the live sun. Use its
Müller split-and-repeat baseline and the local Grenelle kit's integral
bays. That kit overlays flat glass in front of existing walls. Here
there are no mapped buildings on the landward side, so build a separate
illustrative variant. Cut openings into the wall and inset glazing by
18 cm to give oblique street views real reveals. Fit a two-pitch roof
directly to each simple four-corner lot instead of the sampled
[courtyard method](#grenelle-roof-trial-2026-12-16). Keep a clear
corridor at Rue des Eaux and the river side open. Never emit surveyed
building IDs, route changes or collision shapes.

Compare against the avenue alone with matched street, sunset, high
and bridge cameras. Target at least 300 bays, less than 60 triangles
per bay including roofs and railings, below 2 MiB growth and one
added main draw. Decode and check glazing depth, bank containment,
street and junction clearance, prior mesh and contact equality.
Check repeatability. These tests cannot establish historical fidelity.

### Passy frontage results

Use the avenue manifest `$a` from the [street check](#passy-avenue-results).

```sh
c=$(python3 "$r/passy_blocks.py" "$a" "$OUT/c")
d=$(python3 "$r/passy_blocks.py" "$a" "$OUT/d")
cmp "$c" "$d"
python3 "$r/check-passy.py" "$a" "$c" --blocks
python3 worlds/ville-paris/check-district-lod.py "$c" "$PWD" "$OUT/blocks" --mode blocks
```

Both runs wrote manifest
`56e1012d40ff7f8288e4bf08ea3ae4b9950d5691920b348a21cd44b57ef53b06`.
The [illustrative blocks](../modules/grenelle-passy-blocks.md) add
1,240,232 bytes and 18,166 triangles across 12 buildings. Dividing by
411 avenue bays gives 44.2 triangles per bay including both side returns.
Maximum absolute deviation from 180 mm depth was 0.0072 mm for the
avenue backing panes, including those covered by doors. All vertices
projected inside the decoded bank. The nearest vertices to the avenue
and Rue des Eaux axes were 6.6000 and 5.9209 m away respectively.
Earlier meshes, route and support passed the same preservation checks
as the street.

| SwiftShader 1280 × 720 | Changed pixels | Main draws before | After |
| --- | ---: | ---: | ---: |
| Street | 227,340 | 16 | 17 |
| Sunset | 632,358 | 17 | 18 |
| Above | 329,109 | 14 | 15 |
| Bridge | 119,545 | 15 | 16 |
| Corner at sunset | 662,966 | 9 | 10 |

The same threshold as the street trial includes changes in cast shadows.
The first corner view exposed blank gables and grass up to the doors.
Added side windows and extended the pavement. The junction still opens
onto grass. Geometry and visibility measurements do not establish a
real-world likeness or hardware frame cost.

### Rue des Eaux trial, 2026-12-17

Use the [bounded miter comparison](#passy-avenue-trial-2026-12-17)
with the same pinned Three.js r187 reference. Two independent swept
ribbons leave the avenue curb across the side street and overlap at
the mouth. Instead split the avenue at the two lip stations, omit the
landward walk there and start a flared section on the existing asphalt
edge. Keep the two mapped segments and junction. Compare to the
[blocks](#passy-frontage-results) with the same cameras, including
a new view down the side street. Use one combined street batch, no
additional main draws in the same frusta, under 500 extra triangles
and 64 KiB growth. Verify a continuous road surface through the mouth,
no residual curb or lamp inside the opening, bank containment and
unchanged buildings, contacts and navigation. Require the projected
bend and far endpoint within 1 mm and repeatable output. The flared
shape, section, paint and pavement remain illustrative.

### Rue des Eaux results

Use the dense access manifest and the original block result `$c` above.

```sh
e=$(python3 "$r/passy_blocks.py" --junction "$ACCESS" "$OUT/e")
f=$(python3 "$r/passy_blocks.py" --junction "$ACCESS" "$OUT/f")
cmp "$e" "$f"
python3 worlds/ville-paris/check-district-lod.py "$c" "$PWD" "$OUT/before" --mode blocks
python3 worlds/ville-paris/check-district-lod.py "$e" "$PWD" "$OUT/after" --mode blocks
python3 "$r/check-passy.py" "$c" "$e" --junction --views "$OUT/before" "$OUT/after"
```

Both outputs had digest
`7da9a80bf693d89ce8f52a1df20f92e008467f633af2b17552e5c34f652ca964`.
The first perimeter check exposed unmatched edge splits at the existing
zebra crossing. Adding 28 triangles there brought total growth to 334
triangles and 21,968 bytes. The two road surfaces share 9.00586 m of
edges and have one outer perimeter. The projected bend and endpoint
differed from the source by at most 0.0040 mm. The centre of the mouth
passed the vertex clearance check. All street vertices projected onto
the bank. Earlier meshes including buildings, route and support were
preserved. The previous avenue and block variants rebuilt identically.

The SwiftShader main draw counts held at 17 on the street, 18 at sunset,
15 above, 16 on the bridge, 9 facing Rue des Eaux and 10 facing the
shops. All six full images changed. The added camera shows the opening
through to the edge of the mapped street. The far end still stops in
open ground. The two endpoints of the source polyline span 62.14 m
along its two segments, including the part inside the avenue.

### Passy weather trial, 2026-12-17

Compare the existing [courtyard lights and rainfall](#day-rain-and-night-at-the-same-eye-positions)
against a fixed street solution on the same Rue des Eaux manifest.
The entrance uses two moving-view point lights. Extending that model
to all fixed bulbs adds a light loop to unrelated surfaces. The installed
[Three.js r187 light map](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_fragment_maps.glsl.js)
adds irradiance before diffuse shading. Its
[emissive map](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/emissivemap_fragment.glsl.js)
can limit visible emission to actual lenses and selected recessed panes.
Prefer one planar irradiance texture and a tiny emission palette for the
static road. Accept missing dynamic shadows and specular lamp reflections.
Extend the existing rain height bins with visual-only surfaces because
the collision model omits these roofs and walks. Keep physics untouched.

Use fixed close, mid and elevated cameras for day, rain and night.
Require identical daylight after cycling, no extra night draws or
point lights over the baseline, over 10,000 changed night pixels at each
view, wet paving, actual drops in the street and dry covered areas.
Budget less than 2 MiB of new texture data and attribute arrays.
Record counts, costs and deficiencies. No photometric reference is available.

### Passy weather results

Use the junction manifest `$e` and a fresh output directory. Disable
only the new adapter in a private copy to reproduce the original
control. Use ImageMagick for RGB decoding in the paired checker.

```sh
r=worlds/ville-paris/visit/route
mkdir -p "$OUT/control/worlds"
cp -R worlds/ville-paris "$OUT/control/worlds/"
sed -i 's/if (weather) passy.push(weather);/if (weather) return;/' "$OUT/control/$r/conditions.js"
python3 worlds/ville-paris/check-district-lod.py "$e" "$PWD" "$OUT/base" --mode weather --source "$OUT/control"
python3 worlds/ville-paris/check-district-lod.py "$e" "$PWD" "$OUT/lit" --mode weather
node "$r/check-passy-weather.mjs" "$OUT/base" "$OUT/lit"
```

The copied control reproduced the original page.json exactly.
At 1280 × 720 on SwiftShader with reduced motion, count a changed
pixel when any channel differs by more than five byte levels.

| View | Rain changes | Rain columns | Night changes | Night draws before and after |
| --- | ---: | ---: | ---: | ---: |
| Corner | 150,946 | 461 | 150,349 | 9 |
| Avenue | 412,338 | 461 | 390,567 | 17 |
| Above | 163,680 | 133 | 137,752 | 15 |

The [adapter](../modules/grenelle-passy-weather.md) classified 20 bulbs
and selected 176 pane backings. Textures and added UV arrays total
1,199,064 bytes, excluding driver storage, material objects and the
separate rainfall index. No point lights were added. Original and
restored day PNG digests matched at all three views. Street roughness
fell from 0.88 to 0.28. The two street views had zero rain columns in
the control. A late synthetic roof stopped all 529 test columns at or
above 12 m while leaving the contact record intact. Abort restored
the original material. These are functional checks. The score does
not measure photometric accuracy, frame time or full-route acceptance.

### Wet Passy highlights trial, 2026-12-17

The [static irradiance map](#passy-weather-results) is independent
of the viewer. Keep it as the diffuse term and compare with its
specular term disabled at the same wet roughness. The installed
[Three.js r187 physical shader](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/lights_physical_pars_fragment.glsl.js)
offers both GGX for punctual sources and LTC for rectangles. Use GGX
for the distant small fixtures, with the same inverse-square falloff
and smooth range cutoff as the installed point lights. Keep the loop
local to the road material. Reusing the scene lights would affect
unrelated surfaces and double the road diffuse term. Defer finite
emitter shape and dynamic occlusion.

Add a combined rain and night preset. Compare two street eyes and an
elevated camera. Require the specular contribution to move with the eye,
a measurable increase near a projected virtual bulb in both street views,
at least 1,000 changed pixels at each street eye, no change to draw or
point light counts and exact dry day restoration. Keep reduced-motion rain
fixed. Check that the ordinary three-condition comparison still passes.

The smooth GGX trial produced broad continuous streaks at street height.
Compare against the [ground variation study](../techniques/ground-variation.md)
which fades high frequencies with distance. For a single street material
use mip-filtered slopes in a small repeat texture with two world-space
scales. Retain the same lamp energy, draw budget, camera probes and dry
control. Target more local variation in the highlighted area, fewer
fully saturated pixels and under 128 KiB additional texture storage.

### Wet Passy highlights results

Use the [junction manifest](#rue-des-eaux-results) for both probes.

```sh
python3 worlds/ville-paris/check-district-lod.py "$e" "$PWD" "$OUT/highlights" --mode highlights
node worlds/ville-paris/visit/route/check-passy-weather.mjs
```

At 1280 × 720, capture the same reduced-motion frame with diffuse
lighting, smooth GGX and the [textured road](../modules/grenelle-passy-weather.md#night-rain).
Count red increases above five levels relative to diffuse. Measure
clipping and mean absolute horizontal first difference of the red
contribution on the common subset where smooth GGX adds over 25 levels.
Clipping means the final red channel reached 255. Coordinates have
their origin at the lower left of the framebuffer.

| Eye | Changed | Common subset | Clipped smooth → grain | Difference smooth → grain | Draws |
| --- | ---: | ---: | ---: | ---: | ---: |
| Building side | 49,911 | 22,480 | 2,684 → 1,258 | 5.60 → 8.57 | 18 |
| River side | 50,966 | 22,585 | 2,721 → 1,117 | 5.26 → 8.09 | 18 |
| Above | 36,239 | 10,938 | 0 → 7 | 3.72 → 14.99 | 16 |

The two-metre lateral move shifted the red contribution's horizontal
centroid from 637.52 to 613.46 pixels. Both street views gained up to
237 red levels within eight pixels of a lamp mirrored through the
road plane. The aerial view missed the clipping target. A first
shader variant returned no highlights. Renaming a GLSL identifier
restored output and the probe now reports shader diagnostics.
The 128-square RGBA8 slope texture takes 87,380 bytes with mipmaps.
Draw and scene point-light counts stayed fixed. All three views
restored dry daylight exactly. The synthetic lifecycle test exercised
entry from rain, texture sharing, repeated selection and disposal.
The extra texture samples and twenty range tests per road fragment
remain unpriced on hardware. The comparison measures local contrast
and clipping, not likeness to a photographed wet road.

### Night landmark trial, 2026-12-17

The [unlit tower](#eiffel-results) was visible against the sky but
low in contrast. Compare a uniform amber emissive material with
the installed Three.js r187 [emissive map approach](#passy-weather-trial-2026-12-17).
The nearby street uses a small palette per pane. At this distance
individual spotlights would add light evaluations to other objects.
Instead use a two-dimensional ramp driven by local height, member tone
and face orientation on the existing tower. Leave terrain sharing the
original material untouched. The lighting design is illustrative.

Measure against the same hidden-tower image in the bridge, Passy and
high views. Target a gain of at least 25 display luma levels in mean
absolute contrast over unlit, at least 10 levels of additional luma
standard deviation over uniform emission on the tower interior pixels,
less than 1% red saturation and zero changes outside tower coverage.
Define interior as pixels that differ by at least 20 red levels between
the uniform and hidden images. Keep one draw, no point lights, less
than 96 KiB of extra texture and UV storage and exact daylight restoration.
Check the rainy night selector too. This is a legibility and variation
test without a measured photometric reference.

### Night landmark results

Run with the [junction manifest](#rue-des-eaux-results) for both
Passy and bridge coverage.

```sh
node worlds/ville-paris/visit/route/check-eiffel-night.mjs
python3 worlds/ville-paris/check-district-lod.py "$e" "$PWD" "$OUT/beacon" --mode beacon
```

SwiftShader, 1280 × 720, reduced motion. Compute display luma from
RGB bytes with weights 0.2126, 0.7152 and 0.0722. Contrast here is
the mean absolute difference from the same scene with the tower
hidden. Spread is the standard deviation of displayed luma across
the mask. The control uses constant linear emission (0.28, 0.11, 0.025).

| Eye | Mask | Contrast off / uniform / ramp | Spread uniform / ramp | Draws hidden / visible |
| --- | ---: | ---: | ---: | ---: |
| Bridge | 10,955 | 16.61 / 52.22 / 50.08 | 14.41 / 28.75 | 38 / 39 |
| Avenue | 15,136 | 16.49 / 51.01 / 47.53 | 15.54 / 27.84 | 16 / 17 |
| Above | 8,039 | 15.05 / 51.69 / 42.86 | 12.42 / 25.21 | 6 / 7 |
| Rainy avenue | 15,545 | 16.52 / 50.84 / 47.70 | 15.99 / 28.11 | 17 / 18 |

The [ramp](../modules/grenelle-eiffel.md#night-material) used 81,952
bytes in texture and UV arrays. Uniform emission had higher contrast
in every view. The ramp increased spread over uniform by 12–15 levels
and contrast over unlit by 27–34. No masked red values reached 255.
No luma changed where both the uniform and original images matched
the hidden image. The tower retained its single draw and added no
point lights. Dry day pixels returned exactly. A synthetic shared
material test verified ground isolation, initial allocation, reuse
and disposal. These checks do not establish an accurate lighting
design, upward light spill or target hardware cost.

### Night Seine trial, 2026-12-17

Reuse the [r187 Water and Reflector comparison](#seine-reflection-trial-2026-12-16)
and the existing filtered slope and 35 m pedestrian cutoff. The tower
can be outside the camera frame even when its reflection is visible.
A mirrored view also allows raised banks to block the reflected image.
Share the same target with low sun rather than allocating another
mirror. Compare against original flat night water and a matched
mirror with only the tower omitted from its refresh. Keep the tower
in the main pass. Verify the bridge eye, a second eye down the deck,
a low camera, rainy night and a landward negative control. Report
which see the tower in water, including misses. Require at least one
river eye with over 250 changed pixels from the tower alone, zero
tower contribution in the landward control, identical warm and
refreshed frames at fixed phase, invalidation on motion and preset
change, exact daylight restoration and no new warm draws. Run the
low sun oracle again. This tests the mapped geometry only.

The first dry and rainy deck PNGs were identical. As in the
[Passy weather trial](#passy-weather-trial-2026-12-17), extend the
highest-surface rain query with a visual mesh. Include the mapped river
plane only in precipitation. Keep the 529-column limit and fixed
fall velocity. Increase the vertical span over water to 14 m to reach
above the bridge eye. Check over 100 changed pixels between dry and
rainy night, exact repeated frames, a synthetic overhead deck that
wins against water, and contact equality.

### Night Seine results

Run with the [junction manifest](#rue-des-eaux-results) and the
[standalone tower manifest](#eiffel-results).

```sh
python3 worlds/ville-paris/check-district-lod.py "$e" "$PWD" "$OUT/river" --mode night-water
python3 worlds/ville-paris/check-district-lod.py "$tower" "$PWD" "$OUT/sun" --mode daylight
node worlds/ville-paris/visit/route/check-passy-weather.mjs
```

At 1280 × 720 on SwiftShader with reduced motion, refresh once with
the landmark hidden, restore it in the main pass and reuse that
mirror. Compare against a complete mirror, counting pixels differing
by over five levels on any channel. Use the same threshold against
the original flat night surface.

| Eye | Against flat | Tower in mirror only | Draws flat / refreshed / reused |
| --- | ---: | ---: | ---: |
| Spawn | 143,022 | 3,281 | 38 / 76 / 38 |
| Second deck view | 408,456 | 8,583 | 26 / 52 / 26 |
| Low | 430,862 | 9,461 | 24 / 48 / 24 |
| Second view in rain | 408,456 | 8,582 | 27 / 54 / 27 |
| Towards buildings | 144 | 0 | 9 / 17 / 9 |

The [shared target](../modules/grenelle-river-light.md) refreshed once
after motion in each case. Each preset change dirtied the mirror.
Every warm PNG matched the fresh one and daylight returned exactly.
The river remains costly when moving, even for the 144-pixel case.
The original rainy deck frame matched dry night. Adding the water
surface produced 529 columns and 2,863 changed pixels between dry
and rainy views. In a separate half-deck test 253 columns stopped
above the deck, 134 drops over open water reached below zero and
65 were higher than four metres. The contact list remained identical.

The separate low sun run reported 202,363 changed water pixels,
zero changes in the upper third, 11,302 wave changes and one
expiration. Full-frame PNGs differed across two independent runs
with the earlier and current adapters. Subtracting each run's flat
RGB bytes from its mirrored frame produced identical signed values
at every channel for both the river and low cameras. This establishes
parity of the water contribution only.

### Night mirror motion trial, 2026-12-17

The [night comparison](#night-seine-results) doubled submissions on a
moving deck view. Baseline is a fresh clipped scene per camera transform.
In the installed [r187 Reflector](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Reflector.js)
the texture matrix stores the previous reflected view and lens. Compare
two single-frame reuse methods. Keep that matrix on world points, or
translate the lookup by the previous eye minus the current eye before
projecting it. The latter preserves rays to distant landmarks. It omits
near-object parallax. Avoid a depth reprojection pass or a second target.
Keep low sun and changes of lens, preset, height, rotation or a near-water
camera on full refresh. At the deck test a 23.33 mm horizontal step
(1.4 m/s at 60 Hz), with a 40 mm maximum drift from the last refresh.
Retain the original 250 ms maximum phase age.

Measure RGB at fixed wave phase against a forced refresh at each pose
in both directions, for spawn, deck, rainy deck and a landward camera.
Target at most 0.3% of the frame with a channel error over five levels,
mean absolute channel error below 0.1 byte and at least 20% fewer
submissions on a straight eight-frame walk. Require refresh at the
distance bound, on view rotation and zoom, and near water. Reject
reuse if neither candidate meets the image limits. Count submissions
separately from hardware time.

The 39 mm lateral stress pose exceeded the 2,764.8-pixel limit on the
deck (3,070) and in rain (3,100). Tighten the cutoff to 25 mm in all
directions, retaining 23.33 mm walking steps. Recheck both signs at
24.9 mm laterally, a 24.9 mm forward step and forced refresh at
39 mm. Keep the error and submission targets unchanged.

### Night mirror motion results

Use the dense [junction manifest](#rue-des-eaux-results). The probe
checks the eye position after setting each view. Its first version
reused the previous inspection camera after a detached draw and failed
the near-water guard. Discard that run.

```sh
python3 worlds/ville-paris/check-district-lod.py "$e" "$PWD" "$OUT/motion" --mode river-motion
```

At 1280 × 720 on SwiftShader with wave phase fixed at zero, compare
against a fresh render at the same camera. Measure both signs of a
23.33 mm step along the bridge, a 24.9 mm step forward and both
signs across it at 24.9 mm. Report the worst frame of each metric
independently. Count a pixel when any channel differs by more than
five byte levels. The mean is over all RGB channels in the frame.

| Eye | Max pixels unchanged lookup | Max pixels translated lookup | Max translated mean | Peak channel error |
| --- | ---: | ---: | ---: | ---: |
| Spawn | 1,415 | 271 | 0.00381 | 86 |
| Second deck view | 3,981 | 2,714 | 0.03006 | 90 |
| Rainy deck | 4,068 | 2,751 | 0.03060 | 90 |
| Landward | 0 | 0 | 0 | 0 |
| Low, forced refresh | 0 | 0 | 0 | 0 |

The [translated lookup](../algorithms/grenelle-river-motion.md)
passed the 0.3% threshold narrowly in rain. Individual pixels can
still jump by 90 levels. The 39 mm lateral case now forces a fresh
pass. The low camera refreshes on every tested displacement. The
quarter-second expiry, stop, height, zoom and yaw guards all refreshed.

The separate eight-frame walk measured 52 calls for each reference
frame. The candidate alternated 52 and 26, totalling 312 instead of
416 submissions (25% fewer). Four frames matched exactly. Reused
frames differed at 848, 603, 837 and 1,005 pixels respectively.
Peak channel error reached 123 on the fourth frame. The highest
frame mean was 0.01320 levels rounded up. This short straight path
is a controlled probe, not a frame-time benchmark or an end-to-end
walk. The fixed night river and low sun probes also passed.

### S6 combined city trial, 2026-12-17

The [courtyard route](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md)
retains the extended walk grid and replicated bollard. The standalone
[Passy junction](#rue-des-eaux-results) uses the shorter pilot with
experimental island support. Avoid copying meshes from that pilot:
its complete frontage includes the building containing the open
passage. Re-run the existing [split and repeat](#grenelle-frontage-trial-2026-12-16)
and [roof](#grenelle-roof-trial-2026-12-16) methods on the actual
dressed courtyard. Exclude the entrance building from both generated
layers. Use the visual island and the full street and landmark package.
Keep the S6 authoritative grid without importing the separate ramp.

Compare with the structural courtyard manifest. Require identical
collision shapes, support files and physical eye trajectory, positive
continuous clearance beyond the near plane in both camera modes,
unchanged route, post and courtyard controls after rebinding, a
reproducible manifest and no generated panel over the entrance.
Test the normal two-client crossing with the fallen post on both
versions. Report actual travel evidence separately from fixed-step
geometry and from any unmeasured hardware budget.

### S6 paired views trial, 2026-12-17

Reuse the [Passy weather trial](#passy-weather-results) fixed exposure
counts, five-level RGB threshold, reduced motion and day restoration
control. Its original cameras all look at the same street. Here anchor
the close view inside the courtyard looking out, place the medium view
at the physical Passy turnaround facing the avenue, and raise a third
camera over the Seine. Compare plain and decorated bundles at the same
poses and time presets. Require nine pairs at 1280 × 720, at least
10,000 changed pixels per pair, identical restored daylight in each
bundle and distinct weather renders. Record dark and bright fractions,
draw calls and visibility problems. This measures the extent and cost
of the change. It cannot score resemblance to a survey photograph.

### S6 combined city results

Follow the [two-bank recipe](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#both-banks-on-the-same-walk).
The [paired checker](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-s6-city.py)
reuses the independent courtyard contact and dressing audit. Two fresh
builds from `a71b45c2…` produced `e82a87d23fe63bd8eef94e6e8d502b4b4f13c8b68075eec4aa17cf33ac33c1c0`.
The builder rejected the structural input `ceb4c074…` for this option.
The visual GLB grows from 1,498,164 bytes for the structural visit to
8,930,572 bytes. Both retain 39 contact shapes and 5,688 physical
triangles. None of the 56 panels or 15 roofs claims the portal building.
The opposite street includes 12 illustrative lots.

| Camera | Samples | Plain near margin (m) | City near margin (m) |
| --- | ---: | ---: | ---: |
| Physical eyes | 28,402 | 0.8210 | 0.7908 |
| Physical follow | 28,402 | 0.1093 | 0.1093 |
| Registered grid eyes | 28,199 | 0.8249 | 0.7926 |

Use `--path-mode registered-grid` for the third pair. The trajectory
digest matched within each pair. The physical eye path measures 658.701 m.
Both physical replays report 47 samples without grounded state and zero
unsupported samples. Sealing the entrance intersected two segments in
each replay. The camera check is independent of browser frame rate.

### S6 paired views results before grading

The nine SwiftShader pairs passed the change and restoration checks.
Changed pixels in day, rain and night order were 370,692 / 368,140 /
365,341 in the court, 601,967 / 601,967 / 601,587 at Passy and
189,880 / 189,881 / 189,795 above the river. Day draw calls rose
from 29 to 52, 8 to 12 and 10 to 28 respectively. The aerial view
revealed the deck disappearing into the lawn. At the Passy stop the
flat bank at −0.82 m covered the physical road at −1.14 m by 32 cm.

### S6 Passy grading trial, 2026-12-17

Compare the flat [island backdrop](../modules/grenelle-cygnes.md)
with the existing [bank cross sections](../modules/grenelle-riverbank.md).
Use the latter's shared station cuts along the pinned polyline, with a
short graded transition back to the flat street base. Moving the whole
bank down would detach the street edge. A rectangular hole would expose
the water below. Require at least 1 cm clearance below the road across
the overlap, less than 5 cm at the physical turnaround, no change to
the water boundary in plan or street base, and the same camera and
contact checks. Compare the same nine images again. This is a local
terrain correction, with no surveyed elevation or access beyond S6.

### S6 Passy grading results

The initial two-client comparison covered the same 58 targets with the
structural and flat-bank city manifests. The witness stayed put. Both
visitors saw post 1001 at revision 1 on return. Last station times
were 539.831 and 555.400 seconds from probe startup, including setup
and photography. The trials overlapped other software rendering jobs.
A first city trial ended on SIGTERM at leg 17 and produced no receipt.

The current `--s6` build gives the graded manifest
`6a9de9a95b1faec19c62ed3e9e76efccdb9cedc31bbfb15a5f41b5b663bd482e`
twice. The [checker](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-s6-city.py)
rejects the old bank at −0.82 m. Intersect the actual lawn and deck
triangles in plan. The 515.54 m² overlap is 2 cm below the driving
surface. The bank follows the mapped water boundary within 1 mm and
the grade stays outside the avenue. The new GLB is 8,935,912 bytes,
5,340 more than the first city build. All three camera replays retain
the margins above. The existing physical deck ends before the avenue.
The remaining strip of grass needs a separate street connection.

| View | Day changed | Rain changed | Night changed | Day calls plain → graded |
| --- | ---: | ---: | ---: | ---: |
| Courtyard | 370,692 | 368,140 | 365,341 | 29 → 52 |
| Passy stop | 326,608 | 326,608 | 326,287 | 8 → 12 |
| Above the Seine | 189,163 | 188,945 | 189,020 | 10 → 28 |

All nine comparisons clear the change threshold with byte-identical
restored daylight. The smaller Passy difference follows from revealing
the shared road. Night has the same draw counts as day. Rain adds one
call to each. The directional view still reveals a flat horizon at
Passy and the aerial view shows the finite terrain boundary. The
scores measure coverage and draw submissions, without a hardware
frame time, human recognisability score or proof of realism.

### S6 bridge approach trial, 2026-12-17

The [graded bank](#s6-passy-grading-results) exposes the full bridge
but leaves grass between its end and the avenue. Reuse the
[Passy junction](../modules/grenelle-passy.md#rue-des-eaux-option)
method of splitting an existing kerb at the new road. A straight
extension to the mean offset would leave a hole on one side and
overlap the other because the avenue runs obliquely. Match every
avenue cut, join the full 24.7 m deck and take the 49 cm rise over
the first ten metres. Retain the physical limit of S6.

Compare against the graded render. Require the projected paved area
to be continuous from the bridge to the avenue, no overlap between
top faces above 1 cm², no buried road or intersection with a lamp
foot, zero new material draws at the Passy stop, unchanged court
pixels, the same physical shapes and positive camera margins. Retain
the graded variant as a repeatable control. Traffic, new walkable
surfaces and surveyed gradients are outside this visual trial.

### S6 bridge approach results

The [optional approach](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#optional-approach-to-the-avenue)
produced `917b90d3a3a4bcb69d111ec4ec9f384cd64805c128e0e503993ee11a57652341`
twice. The visual GLB is 8,947,276 bytes, 11,364 above the graded
control. All three camera trajectory digests and margins matched the
graded replay. The approach is visual. S6 still turns on the deck.

The approach covers 426.243 m² with no internal hole. Take the
intersection of each pair of projected road and lawn triangles and
test the height difference at its vertices. The height difference is
affine on each convex intersection, so the minimum is attained at a
vertex. The smallest measured gap was 0.020 m. No lamp foot overlaps
the approach. Rounding the deck end to millimetres left 19.84 cm²
of overlap. Using the last projected deck vertex reduced the measured
overlap to 0.044 cm² after float32 packing. The checker rejects the
rounded variant `926d0410…`.

Relative to the graded bank, day, rain and night changed 70,874 /
70,591 / 73,264 pixels at the Passy stop and 1,022 / 866 / 1,318
above the river. All three courtyard captures were byte-identical.
Passy retained 12 / 13 / 12 draw calls. This only tests the captured
views, with no GPU time measurement.

### S6 graded two-client replay

After one SIGTERM at leg two, a fresh graded run completed all 58
keyboard targets and both excursions. The witness observed the
fallen post throughout. Both clients ended on revision 1. The
paired checker matched the target arrays, server and probe hashes,
and checked the two photos against each receipt. It rejected a
swapped receipt pair. The last station arrived at 539.831 seconds
for the structural visit and 537.932 seconds for the graded one.
These are wall times from probe start with overlapping software jobs,
not an estimate of a performance difference.

### S6 linked two-client replay

The optional approach completed all 58 walking targets. Last station
time was 531.059 seconds from probe startup. The paired checker
accepted the same two trips out of scope and back, the stationary
witness history and the final fallen post 1001 at revision 1. This
tests the original physical itinerary with the link visible. It does
not extend the walk to the avenue. Rebuilding the earlier island
canopy and Rue des Eaux controls reproduced `cc55dfa8…` and
`7da9a80b…` byte for byte.

### S6 high sun trial, 2026-12-17

Compare the existing [fixed sun](../modules/grenelle-daylight.md)
with the [cascaded alternative](../techniques/sun-shadows.md#how).
The latter allocates more samples near the viewer but requires updates
on a moving camera. For the static S6 structures reuse the installed
Three.js PCF shadow map, with one world-space projection and a fresh
depth pass when changing solar direction. Ordinary day currently
disables this pass. Keep day and sunset available as controls.

Use the linked S6 cameras under high sun. Compare identical lighting
and materials with shadow intensity zero and one. Require at least
10,000 pixels darker by over five RGB levels at the Passy stop and
the court, no more than 1% near-black pixels in either, no additional
steady draws from enabling shadows, one 2048-square map and no depth
update on a repeated frame. Verify exact day and high sun restoration
after switching to low sun and back. Report aerial coverage separately.
These are static structure shadows, without a moving pedestrian pass.

### S6 high sun measurement

Use the [linked visit](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#sun-and-shadow-comparison).
Fix motion for the three equal-camera comparisons. Keep the reflective
water active. Change only the Three.js light shadow intensity to zero
to obtain each control. Count pixels where at least one channel falls
by more than five byte levels. The initial control retained the lit
reflection, understating the aerial difference by six pixels. Forcing
only the control reflection to refresh gave 87 versus 53 draws in the
court. Compare both refresh frames separately from subsequent frames
with the same cached view. Neither comparison includes the initial
static depth cost.

| View | Darker pixels | Near black | Steady calls | Mirror refresh calls |
| --- | ---: | ---: | ---: | ---: |
| Courtyard | 310,454 | 0 | 53 | 87 |
| Passy stop | 249,305 | 0 | 13 | 26 |
| Above river | 43,903 | 0 | 29 | 56 |

At 1280 × 720, intensity zero and one had equal submission counts in
each column. Near black uses weighted byte luminance below 15. The
plain day images matched those captured before the new preset and
restored after each cycle. High sun returned exactly after low sun.
The 2048-square map retained object identity through the three views.
No shadow matrix update or steady reflection refresh was recorded.
The courtyard shows some light bleed along the passage edge. The
static projection cannot resolve every joint or moving shadow. The
test does not measure GPU time, lighting accuracy or moving crowd cost.

The separate low sun `--mode daylight` regression passed on the
[standalone Eiffel fixture](#eiffel-results) with 285,473 shadow
pixels and 11,302 ripple changes. The earlier bare bridge
`6bd693ba…` failed the later river motion requirement of more than
10,000 changed pixels. The previous conditions.js (SHA-256
`fe028a9373b921e9b58d85c87af9153ca36a65480f419b56f2ff5f7d5997e26c`)
and previous route.html, verified against the linked capture inputs
and served with `--source`, reproduced 6,812 changes, as did the
new code. The runs were separate visits. The lit PNGs differed by
more than five levels at 1,138 pixels in a small central region.
The matching motion count does not establish full image equality.
The threshold remains unchanged.

### Seine grazing view trial, 2026-12-17

The [earlier bare bridge](#s6-high-sun-measurement) currently misses
the 0.2 s water motion target. Keep the existing 10,000-pixel limit.
Compare the [trilinear slope field](../algorithms/grenelle-river-slopes.md)
with the fourfold anisotropy used on the bridge road. The installed
Three.js r187 WebGLTextures caps this by the extension limit. A second
candidate follows the normal-driven lighting in the installed
[Water](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js)
and MeshStandardMaterial. Move the sampled wave normal ahead of the
standard lights instead of varying brightness by one world axis.
Keep the phase, projection, tile and three explicit reads. Require the
bare and tower daylight suites, the original island patch correlation
and contrast checks, unchanged reflection cadence and the night motion
budget. Do not select based on the bare scene alone.

### Grazing view negative controls and scatter plan

On the bare bridge, fourfold anisotropy changed 9,156 pixels while
using the wave normal for the standard lights and removing the world-Z
brightness term gave only 2,133. Both miss 10,000. The installed
Three.js Water r187 also uses view-dependent scattering proportional
to the cosine of incidence. Compare a projected response with the
world-Z term. Subtract the flat cosine to preserve the existing tint
on smooth water. Check both the ordinary trilinear and anisotropic
footprints with the same targets, retain the cheaper filter on a tie.

### Slope strength trial

The cosine response produced 1,450 and 1,942 changes respectively.
The body and Fresnel terms can cancel as the view approaches grazing.
Keep the existing illustrative body response for now. Compare the
horizontal normal gain of 1.5 in Three.js Water r187 with unity and
the midpoint 1.25. Apply the gain once to the signed slopes before
normalisation, projection and tint. Select the smallest passing gain.
Require the earlier thresholds and cap the island patch RMS increase
at 35% over 3.6414 to avoid excessive contrast. Preserve trilinear
filtering and all wave velocities. This is an appearance calibration.

### Slope strength results

Use the [paired wave procedure](#paired-wave-procedure). For the
bare bridge use the input manifest from the [original comparison](#bridge-daylight-comparison-plan-2026-12-16)
and for the tower use [Eiffel results](#eiffel-results). For each
strength edit the multiplier on the signed RG8 sample in a private
copy of conditions.js, then pass the copy root to `--source`.

| Strength | Bare bridge motion | Low camera mirror errors |
| --- | ---: | ---: |
| 1.00 | 6,812 | 688 |
| 1.25 | 15,843 | 801 |
| 1.50 | 27,099 | 704 |

Both gains passed the bare scene. Select 1.25 for further checks.
The tower gave 21,021 motion pixels and 567 low camera errors.
Neither scene refreshed the mirror for the 0.2 s phase change.
Both refreshed after 0.26 s. The canopy patch had peak correlation
0.29779 and RMS 4.5456 against 0.50642 and 2.2051 for the analytic
control. RMS grew 24.8% over the previous filtered field. All 3,376
path pixels remained. The threshold on RMS is now checked in the
island probe.

The eight-frame night replay retained 312 calls against 416 for
full redraw. The worst frame differed at 1,025 pixels with the
maximum mean error across frames at 0.01360 byte levels. All seven
invalidation cases refreshed. Repeating the three high sun views on
the linked scene reproduced the court and Passy sun PNGs. The aerial
shadow count changed from 43,903 to 43,902. No extra depth or steady
reflection pass was recorded. No hardware throughput claim follows.

The final bare bridge run from the working tree again measured
15,843 changes. The low camera mirror comparison varied from 801
to 685 pixels across visits. Both are below the 921.6 pixel limit.
The final island probe reproduced the contrast and correlation above.

## Area-stratified bank foliage

Compare [leaf patches](../algorithms/grenelle-leaf-patches.md) with
the graded S6 control. Use the same registered dressed courtyard
and change only the reduction option.

```sh
bank=worlds/ville-paris/visit/route/build_riverbank.py
base=$(python3 "$bank" "$dressed" "$out/control" --s6)
trial=$(python3 "$bank" "$dressed" "$out/patches" --s6 --leaf-patches)
again=$(python3 "$bank" "$dressed" "$out/repeat" --s6 --leaf-patches)
cmp "$trial" "$again"
python3 worlds/ville-paris/check-s6-city.py "$court" "$trial"
python3 worlds/ville-paris/check-s6-route-geometry.py --expect courtyard "$trial"
```

The control reproduced the graded manifest `6a9de9a9…` and the
two patch builds reproduced `71c7ffd1…`. The control and trial GLBs
weighed 8,935,912 and 9,455,136 bytes. The table gives binary
intersection over union with source foliage on the 128-square grid.
The four oblique views are excluded from the three-axis ranking.
The trial flag requires all four gains and 13,476 foliage triangles.

| View | Cluster | Patches |
| --- | ---: | ---: |
| XY | .645 | .708 |
| ZY | .600 | .677 |
| XZ | .509 | .599 |
| +45° | .631 | .710 |
| −45° | .616 | .689 |
| +30° | .643 | .717 |
| −60° | .614 | .687 |

The two physical camera paths matched their structural references
at 28,402 samples each. Near-plane margins were 0.791 m for eyes
and 0.109 m for follow. Both variants used the same optional
[asphalt finish](../modules/grenelle-road-finish.md) in the high sun
[bridge replay](pedestrian-impact.md#bridge-contact-shadows).
The trees are small in this view. The mask comparison measures source
coverage and does not establish a perceptual preference.

## Rain cover in the passage

Run from the checkout with a dressed S6 manifest and an existing
output directory. The optional directory receives the controls and a
standalone slider comparing the view from inside the passage.

```sh
node worlds/ville-paris/visit/route/check-rain-cover.mjs "$city" "$out"
```

Start in rain before GLB admission. Capture the ordinary view, then
hide the surrounding geometry without changing the registered roof.
Hold the lighting fixed within each comparison. Render the authored
floor with dry, blanket wet and [exposure-aware](../algorithms/grenelle-rain-cover.md)
materials. The orthographic view spans 18 by 6 metres along the last
route segment. Sample 32 by 32 pixels at its midpoint and at arrival.
Require a mean absolute green-channel error of at most one code value
against the appropriate control, with over four levels between controls.
Repeat rain after night rain.

In the SwiftShader run on b4cae323 the covered and exposed samples
matched their respective controls exactly. The sums of absolute
differences between controls were 21,699 and 21,677 in rain, 13,026
and 12,905 in night rain. The repeated rain matched. These are local
comparisons under identical lighting. They do not measure physical
reflectance against Cycles.

## Regional shower replay

Use the S6 visit with the road finish and a writable OUT directory.
The Rust test prints the same serialized World payload built for
the regional entity, using a fixture digest. Pass the server descriptor
through the browser decoder and run the clock and image checks.

```sh
route=worlds/ville-paris/visit/route
node_modules/.bin/buf build worlds/paris/world/proto \
  --config '{"version":"v2","modules":[{"path":"worlds/paris/world/proto"},{"path":"spec/proto"}]}' \
  --as-file-descriptor-set -o "$OUT/weather.protoset"
cargo test -p osage-world-paris --lib weather:: -- --nocapture > "$OUT/shower.log"
sed -n 's/^weather_bytes=//p' "$OUT/shower.log" > "$OUT/weather-wire.json"
node "$route/check-shared.mjs" "$OUT/weather.protoset" --require-admission
node "$route/check-regional-weather.mjs" "$OUT/weather.protoset" "$OUT/weather-wire.json" "$city" "$OUT"
```

The [weather sampler](../algorithms/paris-weather.md) must match
all 3,600 phases after five quadrillion periods using unsigned
64-bit tick values. Reject invalid rate, missing initial key,
duplicate key or nonfinite wind. The shared-session fixture checks
entry at snapshot tick 3 and subsequent state tick 12. The browser
draws at seconds 0, 30, 45, 55, 70, 95, 120 and 45 again. Check
the images at the cycle seam and the repeated rainy instant for exact
equality, then switch to manual rain and back to the world.

In the zero-wind control at seconds 70, 95 and 120 the sky matches dry daylight. Sample
32 by 32 green-channel pixels centred on the last route segment
at 67 percent (sheltered) and 98 percent (open), projected from
an eye 53 percent along the segment. Require less than one level
of mean change under cover versus the dry view and more than three
levels of increase between consecutive open samples. The generated
grenelle-meteo.html shows seven captured instants with and without wind.

The fixture encoded 283 bytes including the 32-byte manifest digest
and its tag and length. At seconds 70, 95 and 120 the SwiftShader
replay of the b4cae323 visit measured mean green values of 133.92,
149.16 and 161.18 in the courtyard. The sheltered sample stayed at
162.93 over those frames. The successive 45 s views and the two
cycle endpoints matched byte for byte. The shared-session test uses
a simulated transport. This does not measure live inter-client skew.

In a separate loopback trial, start paris-server with the same visit,
fixed walking, a fresh entity ID ledger and bollard store. Join twice
as guests with joinVisit over WebSocket. After both descriptors arrive,
call ready and sample each weather getter 400 times at 5 ms intervals.
Compare all fields at ticks present in both maps. The dry run agreed
on 71 common ticks. Restarting and joining after 30 seconds agreed on
69 common ticks during increasing rainfall. One guest reached tick 962
with 8.48 mm/h rain and 0.459 wetness. This checks late arrival and
equal-tick agreement independently of packet delivery time.

## Directional rain

Run the regional shower replay above, plus the synthetic geometry check.

```sh
node worlds/ville-paris/visit/route/check-rain-wind.mjs
```

With a roof at 6.4 m, the vertical control placed the shelter edge
at 0 m. A 1.5 m/s wind along X moved the raster edge to 1.40 m
(analytic 1.50 m, allowed error below 0.20 m). Across 36 frames,
17,964 consecutive falling segments advanced by 5 cm per tick.
47 clipped tips met the vertical wall. All 3,226 rings were on the
ground or roof. The 529 samples per frame left contact data unchanged.
On a separate ramp all 98 rings tracked the inclined surface with
the intended 8 mm vertical offset under two-axis wind.

The b4cae323 visit uses both X and Z wind. An independent Three.js
ray from the 98 percent checkpoint clears the courtyard vertically
but reaches the building at Y = 12.70 m along the reverse rain ray.
At 70, 95 and 120 seconds the courtyard stayed at 161.18 under wind
versus 133.92, 149.16 and 161.18 in the vertical control. The passage
stayed at 162.93 in both runs. Require at least 20 levels of contrast
at 70 seconds, then reapply wind and reproduce the original 45 second
PNG exactly. Replacing the uniform objects on a cached program failed
this comparison because the first projection persisted. Update the
existing uniform values when switching between projections.

## Passy rain cover

Use the Rue des Eaux junction manifest from the [junction trial](#rue-des-eaux-results).
The output directory receives the controls, masked frames and an offline
five-view comparison in passy-pluie.html.

```sh
mkdir -p "$OUT"
node worlds/ville-paris/visit/route/check-passy-cover.mjs "$e" "$OUT"
node worlds/ville-paris/visit/route/check-passy-weather.mjs
node worlds/ville-paris/visit/route/check-rain-wind.mjs
```

At the west eye, render the street with and without a horizontal
interceptor at Y = 9 m over the left side of the view. Keep it out
of visual geometry. Hide streaks to isolate the material. In the 960
by 540 SwiftShader framebuffer, use rows 80 through 259 from the
bottom. Compare columns 0 through 449 to a dry clone under the same
light and 510 through 959 to the exposed view. Exclude the filtered
boundary. Require each absolute red error sum below one percent of
the sheltered area's dry versus wet difference.

With the 7da9a80b junction, D-359 gave sheltered errors of 1,793,424
during rain and 1,925,729 during night rain. D-360 gave zero for both
and zero on the exposed side. Disabling only the lamp highlight showed
5,415 pixels of red gain above five levels on the left before shelter,
zero afterwards. The right retained 5,198. Draw counts with the drops
hidden held at 17 and 33 including the night river pass. The street
grid occupied 833 × 959 bytes for vertical rain. Its texture received
one disposal on the change to directional rain.

A second camera faces the first sloping cloth awning in the actual
frontage mesh. Measure mean green on 12 by 12 patches at 0.44, 1.16
and 1.65 m from the wall. The 0.88 m awning covers the first patch.
The last patch crosses from the 1.4 m frontage strip onto the avenue.
The old materials are reconstructed with a dry frontage and uniformly
wet street. In rain the first sample must equal the dry control, with
both others matching the wet control. With the regional wind at the
end of rainfall all three match the dry control.

| Material | 0.44 m | 1.16 m | 1.65 m |
| --- | ---: | ---: | ---: |
| Dry | 116 | 117 | 117 |
| Uniformly wet | 90 | 91 | 92 |
| Previous split | 116 | 117 | 92 |
| Vertical rain | 116 | 91 | 92 |
| Regional wind | 116 | 117 | 117 |

The nearby facade blocks oblique rain in this idealised projection.
The test measures exposure and continuity, without a photometric
reference or a GPU timing claim.

## Passy street materials

Use the Rue des Eaux junction manifest from the [junction trial](#rue-des-eaux-results)
and the existing local CC0 asphalt and concrete assets.

```sh
mkdir -p "$OUT"
r=worlds/ville-paris/visit/route
p=$(python3 worlds/ville-paris/bundle-asphalt.py --passy "$e" "$OUT/street")
q=$(python3 worlds/ville-paris/bundle-asphalt.py --passy "$e" "$OUT/repeat")
cmp "$p" "$q"
node "$r/check-road-finish.mjs"
node "$r/check-passy-cover.mjs" "$e"
node "$r/check-passy-cover.mjs" "$p" "$OUT"
```

The two cooks yielded
`90c3852e67a43f0bf5746231d1f475cf9eadf3ccc9b418542fb3b16ccf614976`.
Concrete adds 899,751 encoded bytes to 1,751,066 for asphalt. The
[material selection](../modules/grenelle-passy-weather.md#optional-mixed-finishes)
keeps the existing street geometry. The test starts each comparison
from the same decoded scene. Disable falling streaks. Check the same
64 by 64 window patch byte for byte and restore the original daylight
images after cycling through rain, night rain, night and low sun.
The gallery passy-materiaux.html contains both 960 by 540 views in
all five conditions. Both versions used nine draws at the shop and
17 on the street for day and rain. The other three presets used
17 and 33 including the reflection pass.

From above, centre 1.2 m squares at 0.70, 2.10 and 6.10 m from the
first shop wall. Measure the standard deviation of the green channel
on 256 by 256 pixels. Require an increase above four levels for each
daylight crop and at least four levels of variation in rain.

| Crop | Original day | Mapped day | Mapped rain |
| --- | ---: | ---: | ---: |
| Frontage pavement | 5.58 | 16.23 | 14.47 |
| Avenue pavement | 0.88 | 18.67 | 10.62 |
| Asphalt | 0.00 | 16.10 | 9.66 |

Centre another square at 1.40 m and compare it with a single horizontal
slab carrying the avenue material and the same lighting coordinates.
Keep the original rain field and hide the model for the reference.
Require a mean absolute green difference below one level and a peak
of at most four. The reference isolates batch continuity and shares
the shader. It cannot establish physical brightness.

| Condition | Original mean | Mapped mean | Mapped peak |
| --- | ---: | ---: | ---: |
| Day | 0 | 0.119 | 2 |
| Rain | 0.007 | 0.067 | 1 |
| Night | 14.659 | 0.070 | 2 |
| Night rain | 12.665 | 0.056 | 1 |

The day and rain differences increased slightly. The untextured
reference has almost constant colour there. Night improved after
extending the shared lamp map. The covered night patch stayed at
89.95 in both dry and wet conditions. The exposed patch at 1.16 m
fell from 94.47 to 74.74. Verify that each of the six textures is
disposed once and both meshes release their lighting coordinates.
The results are from Chromium SwiftShader. Texture bandwidth and
frame timing on physical GPUs remain unmeasured.

## Passy shop windows

Use the six-map manifest from the street trial above. The pavement
comparison disables shop shading to keep its original glass control.

```sh
mkdir -p "$OUT/shop"
node worlds/ville-paris/visit/route/check-passy-shops.mjs "$p" "$OUT/shop"
node worlds/ville-paris/visit/route/check-passy-closing.mjs "$p" "$OUT/shop"
node worlds/ville-paris/visit/route/check-passy-hours.mjs "$p"
node worlds/ville-paris/visit/route/check-passy-sun.mjs "$p"
xdg-open "$OUT/shop/passy-vitrines.html"
```

The [hours trial](../algorithms/passy-hours.md) tests first and last
ticks of all 1,440 minutes at 1, 30, 60 and 1,000 Hz, including
a jump of ten billion days. In Chromium, load the scene at closing,
drop a sample, seek across midnight and compare evening and closed
night frames with their manual controls. Compare day and simulated
morning with their respective earlier frames. Require exact
pixel and draw count matches. Check morning opening separately.
With the current descriptor set, check-shared.mjs feeds two SDK
sessions through test sockets. One reaches tick 5,400 by state
update while the second joins there. Both report closed at 21:00
and open after jumping to tick 25,200 at 08:00.

For [twilight](../algorithms/passy-hours.md#twilight), use the same
960 by 540 eye. Measure mean absolute RGB byte difference between
18:30 and 19:00 as the old step. Compare it with the largest of the
30 consecutive one-minute differences. D-762 SwiftShader measured 67.9894
and 3.4574 respectively. Require a ratio below 0.1 and equal draw
counts. Seek back to 18:45 across a large tick jump and require
identical pixels. The 06:45 background matches that of 18:45.
The tower check verifies linear light contributions at half power,
a fractional minute update and full manual night restoration.

With the [D-764 arc](../algorithms/passy-hours.md#solar-direction)
the corresponding endpoint and peak differences were 56.3876 and
2.7726 levels. The mean RGB difference at 09:00 and 16:30 was
21.1440 at equal power. Replacing the morning direction with the
afternoon direction alone must recover the afternoon image.
The tower test compares 22,499 daylight ticks at 30 Hz against a
quaternion rotation and checks the direction rises and falls once.

For the [moving street shadow](../algorithms/passy-sun.md), look
straight down from Y 13 m, seven metres out from the first awning.
At 960 by 540, cast through pixel centres on a 20 pixel grid.
Keep 558 road or pavement samples per view. Trace towards the
light 25 mm above each point and at four offsets of 35 cm.
Exclude points whose five rays disagree. Classify a shadow by
a green drop over three levels against disabled reception.

| Hour | Blocked | Clear | Missed | Extra |
| --- | ---: | ---: | ---: | ---: |
| 09:00 | 2 | 491 | 2 | 0 |
| 12:45 | 0 | 516 | 0 | 11 |
| 16:30 | 64 | 444 | 0 | 0 |
| 17:30 | 162 | 331 | 0 | 1 |

The back-face control without height rejection disagreed at 23 of
2,010 classified points. Clipping through the pavement reduced this
to 14. The morning and 16:30 masks differed at 58,141 pixels across
the frame. The first draw used two depth submissions plus 19 eye
draws. The next frame reused depth and matched exactly. Re-entry
reused the target. Both target and depth material disposed once.
The river control also refreshes street depth on forced passes.

The closing trial starts with wet late night before loading the visual.
At 4.6 m from the wall, verify the rain state then hide moving drops.
Compare dry and wet nights with [shutters](../algorithms/passy-shops.md#after-hours)
open and closed. At 960 by 540 each closed view changed 72,949 pixels
against the original pane. Disabling frontage emission affected 11,520
pixels in the open pane patch and zero after closing. The wet view
lost a reflection affecting 61,356 pixels. After closing, disabling
either pavement contribution changed zero pixels. Both reopened frames
matched the open controls byte for byte. All views took nine draws.

Look at the first pane from 2.95 m outside the wall, 1.55 m above the
pavement. Move laterally to −2.4, −0.9, −0.45, 0, 0.45, 0.9 and 2.4 m
in daylight and at night. Also check the centre in rain, night rain and
sunset with falling drops hidden. Compare RGB against the original pane
after warming the reflection cache. Independently project quads below
awnings from the mesh onto a canvas, clipping against the near plane.
Require over 10,000 changed pixels per frame and zero outside that mask.

At the five inner positions locate the bright pendant by colour near
the world projection of a point 54 cm right of centre, 158 cm above
the sill and 94 cm behind the pane. Require at least 76 pixels in each
sample, less than two pixels of centroid error and an improvement over
the flat control exceeding two pixels. The two extreme views include
occlusion and only test coverage and draw counts.

Chromium SwiftShader at 960 × 540 on the 90c3852e junction bundle
found 59 panes and zero changed pixels outside them. The largest
error was 0.182 px rounded up, versus 2.99–37.80 px for the painted
control. Draw counts matched in each pair. The day image repeated
exactly after preset switches and abort removed the attribute.
This measures one landmark on one shop. The other shops share the
shader. Image quality and physical GPU cost still need review.

## Passy ground frontage

Run the shop command above. Select the previous façade to isolate
the new surface finish while keeping the room enabled. The street
material trial turns off both features. On the same junction fixture
require 12 doors and 59 shops in the existing 217,992 byte attribute.
Check that the draw count is unchanged in each pair.

In the centred image compare RGB against the previous façade in four
rectangles, using the bottom left as origin. Require more than 1,000
changed pixels on the door (100,160,100,200) and more than 500 on the
stone (250,160,50,200). Require equality on the bottom 90 rows and
the book crop (350,150,260,200). Over five presets SwiftShader gave
11,812 to 17,997 changed door pixels, 9,866 to 9,997 on stone and
zero in both controls. All 17 previous-façade PNGs matched archived
D-363 captures byte for byte on this machine.

In daylight at −45, 0 and +45 cm project points 35% up the slope
from the fold and halfway down the hanging panel. On each side
compare red at 1.06 m from centre with red at 0.9275 m. Require
the cream stripe to exceed the adjacent green by 40 levels. The
twelve differences ranged from 117 to 161. These probes test phase
on the first awning. They do not measure shimmer along a continuous
camera path or the visual accuracy of the illustrative architecture.

## Passy window light

Run `node worlds/ville-paris/visit/route/check-shop-light.mjs`, then
repeat the [shop window command](#passy-shop-windows). The street-only
comparison disables shop lighting along with the interior and façade.

For the numeric test integrate 1,200 × 1,200 midpoint samples on a
2.4 m square pane, skipping the display and bars. Intersect each ray
with the wall before accepting its contribution. Use three orientations,
a second remote window to skew the projection, and 15 points within
the unfaded radius, including the sill, door gap and both sides of
the paving join. Require less than 10% relative error above 0.04 and
less than 0.005 absolute error elsewhere. Check that the 12.5 cm
map improves on 50 cm at x = 1.35 m, z = 0.44 m.

Maximum relative error above 0.04 fell from 9.34% to 2.01%.
Absolute error at that jamb probe fell from 0.00486 to 0.000675.
Some other probes regressed, including x = 1.18 m at the same depth
(0.00260 to 0.00502). This comparison tests geometric irradiance
before tint and material response. Two additional probes exercise the outer fade and
awning clipping region. At 5.25 m the absolute error was 0.00105. At 6.25 m the contribution vanished.

For the first shop, retreat to 4.60 m from the wall and warm the
reflection cache after moving. Compare the mean red channel in
9 × 3 pixel patches 37 cm right of the centre line with the window
contribution enabled and disabled. Require an increase over two
levels in each patch. Chromium SwiftShader gave these differences.

| Condition | Sill −0.09 m | Covered 0.44 m | Frontage 1.35 m | Avenue 1.45 m |
| --- | ---: | ---: | ---: | ---: |
| Night | 11 | 19.44 | 13.56 | 13.63 |
| Night rain | 11 | 19.44 | 11.00 | 11.15 |

The two batches and both night variants shared one 241,941 byte
map with one disposal, no additional draws and no changed pixels
above the bottom 125 rows in the centred close view. The 17 close
controls without window light matched the archived D-364 PNGs.
Rain streaks are hidden for paired measurements. The gallery starts
with the wide view. Select the street lamps alone for comparison.

## Passy wet window reflections

Use the [mixed street manifest](#passy-street-materials) and run

```sh
mkdir -p "$OUT/mirror"
node worlds/ville-paris/visit/route/check-passy-mirror.mjs "$p" "$OUT/mirror"
xdg-open "$OUT/mirror/passy-reflets.html"
```

Use the shared shop camera harness with falling drops hidden. Capture
the same view without window reflections, with a smooth film and with
grain. The baseline retains the D-365 diffuse light and pole highlights.
Require identical draw counts. Reflect the first pendant position in
the horizontal walk at y = −0.50 m and project it independently.
Within 22 pixels on each axis measure the centroid of red increases
above both ten levels and 55% of the local smooth peak. Require over
ten samples and less than two pixels of error. The relative threshold
separates the lamp core from surrounding books at grazing angles.
Require at least six pixels gaining over six red levels with grain
in that region and over 1,000 gaining any red in the full frame.

At 960 × 540 in Chromium SwiftShader, the five lateral offsets between
−0.9 and +0.9 m at 4.6 m from the wall gave a maximum core error
of 0.167 px. The initial fixed ten-level cutoff alone gave up to
1.562 px. The closer view at 3.6 m gave 0.067 px with the core
threshold. Lowering eye height from 1.55 to 0.65 m gave 0.097 px.
Looking down put the source 93 px above the image. Its smooth
reflection was within 0.127 px and the rough patch retained 171
brightened pixels. These centroid errors concern the smooth control
only. The rough image repeated exactly on returning to the first
centred view after dry night and daytime rain. Neither control preset
responded to toggling the reflection.

From 2 m away aim at the mirrored pendant beneath the awning. In the
central 10 × 10 crop the peak smooth red increase was zero with
shelter, then 17 when clearing the cover map in the test. The separate
street and direct-window oracles disable the mirror. All 89 previous
shop captures matched byte for byte with that switch off.

## Passy pedestrian crossing

Use the [street walk procedure](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#walk-to-the-passy-shops).
The registered S6 link 917b90d3 has 39 shapes. Re-extract the four
new shapes and compare all old ones in order. Preserve existing
finite grid values exactly and allow a new surface inside the old
extent only at missing cells. The Python bundle test rejects both
unrequested hole filling and a change to an old finite sample.

Two fresh stores gave 316bb698 for the walk and 0811acf0 for the
mixed street. The 1,280 × 1,441 grid retains the 32 patrols and
uses 644,392 bytes of block-coded heights. Contact grew from 529,005
to 734,534 bytes. No new visual geometry is drawn.

The first route crossed a 15 cm approach kerb on the right ramp.
The foot ray lost support at step 9,838. Change sides on the level
deck at longitudinal coordinate −257.7 m. Follow the left pavement
and cross at station 117.05 m. Drive the Rapier capsule from the
bridge spawn to the shops and back at 1.4 m/s in 60 Hz steps.
Check a finite 3 × 3 grid neighbourhood and a support under the
foot axis at each step. Require less than 4 cm peak disagreement
with the central grid cell. The 545.52 m round trip took 23,441
steps with a peak of 2.62 cm. Pushing straight at a shop wall and
lamp base stopped after 74.2 and 19.2 cm respectively. Feed the
earlier courtyard stops into the guide to check label order. This
trial does not traverse the courtyard physically.

The loopback WebSocket trial starts at the regional guest position
and visits 18 targets including the return. The debug Paris server
acknowledged 23,460 steps in 986 batches. Trace digest 9f6c9005.
There were zero unsupported predicted positions and peak correction
was 63.75 mm. The guest came within 1 cm of the final shop target.
This tests a controlled clock, separately from browser rendering.

In Chromium with SwiftShader, load the rainy night replay at Passy,
hold ArrowUp until the support changes from avenue to frontage and
follow the return link. Require the bridge support and courtyard cue.
The local replay does not grant a regional player a different spawn.

## Passy server barriers

Follow the [visit instructions](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#walk-to-the-passy-shops)
with the optional barriers. The S6 walk digest begins f9975c91 and the
mixed visit begins 4171b350. The height stream remains 644,392 bytes.
Use the same 100 strides of 23 mm in the browser controller and Rust
walk test. Compare the latter with and without the header field in the
same visit. Require less than 12 mm difference to the browser on both
probes and a discrepancy above 50 mm in the control.

| Travel in metres | Height grid | Grid with barriers | Browser |
| --- | ---: | ---: | ---: |
| Shop wall | 0.84521 | 0.74895 | 0.74184 |
| Lamp base | 2.29983 | 0.19987 | 0.19195 |

The old lamp probe exhausted its input without stopping. The browser
retains a controller offset. These are two normal approaches on the
pinned layout. They do not measure grazing contact or vertical
clearance. The Rust probe calls server motion directly.

The separate WebSocket round trip retained trace prefix 9f6c9005
across all 23,460 steps with zero unsupported positions and 63.75 mm
peak correction. This route avoids the barriers. The local Chromium
walk again reached the frontage and returned to Grenelle.

## Passy wall slide

Use the [Passy visit commands](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#walk-to-the-passy-shops)
with the slide cook and the barriers control. Walk hash prefixes
444929a7 and 669fcc68 identify the new plain and mixed visits.
Comparing all cells to f9975c91 finds 266 new samples under the
shop walls at −0.5 m and no change to previously supported cells.
The compact stream takes 641,576 bytes.

From the last shop target, issue 100 strides with 18 mm toward the
wall and 14 mm along the perpendicular in route coordinates. Test
both signs. The nominal tangent travel is 1.4 m. The fitted wall is
slightly skew to this frame. Measure the endpoint in that same frame.

| Tangent travel in metres | Negative | Positive |
| --- | ---: | ---: |
| D-368 server | 0.57969 | 0.57395 |
| Original browser | 0.60135 | 0.68716 |
| D-369 server | 1.39329 | 1.40637 |
| Browser with tangent retry | 1.39298 | 1.40651 |

Projection on D-368 ground alone stalled after 0.95536 m on the
negative run. A position near a grid corner lost footprint support.
With the strip, both controllers exceed 1.35 m. Final XZ differences
were below 5 mm in both directions. The Rust test checks each stride
and compares to recorded browser points within 3 cm. The JavaScript
probe guards those points within 1 mm. Frontal travel remains within
12 mm of the browser at both the wall and lamp. Separate flat-grid
tests check repeated diagonal travel, a second wall interrupting the
slide and straight route rejection. The endpoint comparison covers
one shop and two fixed directions on a level pavement.

The separate Chromium keyboard trial holds ArrowUp, adds ArrowLeft
until the displayed odometer reaches 5 m, then replaces ArrowLeft
with ArrowRight until 7 m. The surface remained Vitrines de Passy at
both checks and the return to Grenelle passed. The odometer reports
total travel including the approach. Only the fixed-input probes
above measure signed slide distances. The loopback circuit retained
trace prefix 9f6c9005 and 23,460 steps with no unsupported positions.

## Passy post corners

Follow the [Passy visit commands](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#walk-to-the-passy-shops).
Use the D-369 mixed visit 669fcc68, the built trace_walk_grid example
and check-passy-posts.mjs. For all 19 lamps and two signals, start
65 cm before the centre along each base axis in both directions.
Issue 60 steps at 1.4 m/s and 60 Hz with the same f32 heading to
the browser walker and server Walk::step. For turns, use a longitudinal
component of 0.9 and the remaining unit vector component away from
the road. For grazing and clear runs, go straight with an outward
offset beyond the side of 26 and 35 cm respectively.

Record peak horizontal disagreement per run and require at most 5 cm.
Both walkers must pass the post centre by 15 cm and the browser must
stay supported. A clear run must end 75 cm past the centre within
5 mm. Check centre distances at every sample to within 1 mm of the
30 cm radius. Measure against the browser base quadrilateral and the
server rectangle separately. Comparing both to the enclosing rectangle
flagged five browser paths, with a worst apparent overlap of 2.28 mm
at a skewed base. This comparison checks positions at 60 Hz, not every
point between samples.

| Turn controller | Browser stops short | Server stops short | Worst gap between controllers |
| --- | ---: | ---: | ---: |
| D-369 | 39 | 1 | 919.54 mm |
| Browser retry only | 0 | 1 | 862.68 mm |
| D-370 | 0 | 0 | 13.57 mm |

The eighth lamp also stalled the old server on a synthetic flat floor
with its original world coordinates. The Rust regression checks that
case without a visit bundle, including all segment and stride bounds.

All 126 D-370 runs passed on the pinned fixture. Maximum disagreement
was 9.03 mm for grazing and 2.31 mm for clear travel. Across 7,560
samples the smallest centre distances were 300.055 mm on the browser
mesh and 300.019 mm on the server box. These tests cover the pavement
side of the posts at walking speed. They do not measure running,
contacts with the signal head or arrivals from the carriageway.

## Passy running visit

Use the [visit instructions](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#walk-to-the-passy-shops).
The browser uses Shift with movement keys for 4 m/s. Releasing Shift
restores walking at 1.65 m/s locally and 1.4 m/s in the shared visit.
The local Chromium test checks that Shift alone leaves the odometer
idle, the course indicator appears on forward input and disappears
on release while movement is still held. The send-window test verifies
a diagonal run between walking inputs and replay after a partial ACK.

The [post probe](#passy-post-corners) sends a batch of independent
sessions through trace_walk_grid. Its original single-session object
still works. Set run to true on a session for 21 running steps.
The browser uses WalkPrediction.move for both paces. Across 126
running paths the largest XZ errors were 14.91 mm turning, 6.27 mm
grazing and 0.20 mm clear. All 126 walking controls still passed.
The shortest sampled centre distance was above 30 cm at both paces.

For the loopback run, use the same 18 targets and controlled clock.
Choose running at each batch start over two metres from the target.
Walk the final approach. Require both paces, over 7,000 running steps,
fewer than 10,000 total, no unsupported predictions and less than
10 cm peak position correction. In 372 batches the guest completed
7,920 running and 832 walking steps. The server trace began d28ce66e
both before and after the [grounded retry](../modules/paris-street-barriers.md#running-comparison).
Peak correction fell from 220.19 to 74.10 mm. The all-walking control
previously peaked at 63.75 mm. This measures a controlled visit and
does not establish latency or frame cost under live traffic.

## Passy kerb crossings

D-618 runs `node visit/route/check-paired-kerbs.mjs MANIFEST TRACE_WALK_GRID`
from worlds/ville-paris against the a58bc Passy arch visit. Use a grid
binary supporting blocks64-v1. Probe each recovered midpoint and both
intersections with the final chord of TRONROUT0000000000193212 normal
to the edge, walking and running both ways. Require initial support,
continuous contact, travel above 1.35 m, final height error within 2 cm,
clearance within 9 cm and browser/grid disagreement within 5 cm in XZ
and 3 cm vertically. Consecutive pairs passed 4/24 including 0/8 at the
intersections. Shared diagonals passed 24/24 including 8/8 there.
Peak disagreement was 1.07 mm horizontally and 9.89 mm vertically.
These are local crossings with a temporary grid header. The entire street remains unverified.

D-619 adds an optional third argument, the manifest from
`passy_access.py LINK OUTPUT --paired-kerbs` (6047fc0e). Its 161 strips
match the browser exactly. Only the strips enter the temporary header,
so both sides still use the same arch visit. Along the actual chord
the flat endpoint control passes 0/8 before pairing and 2/8 after it.
A second control uses the 30 cm lower hemisphere against finite lips
at both endpoints, since 70 cm along a shallow crossing can leave the
foot over the edge. That passes 0/8 before and 4/8 after. All four
remaining failures are at the first lip beside face 628. The browser
retains contact but vertical disagreement peaks at 155 mm. The test
asserts this known discrepancy separately. A green run reproduces
the failure and does not qualify this street for routing.

D-620 supplies the `--tapered` export (2886618e) as the third argument.
In addition to the controls above, sample endpoint support every
millimetre along the two inclined edges. With these identical starting
points and targets the flat strips pass 4/8 oblique probes, the
[sloping edge model](../algorithms/sloping-kerb-contact.md) passes 8/8
and all 24 normal probes remain green. Over a continuous 7 m interval
centred on the two intersections, require at least 6.95 m of progress
with the same height, clearance and contact limits. Server edges alone
leave 2–7 unsupported samples per run. Extending the browser capsule
query to the tapers passes all four runs with zero unsupported samples
and under 9 mm peak vertical disagreement. This covers one taper in
motion. D-621 extends this check to both tapers and the full approach.

Append `--approach` after the D-620 manifest to run D-621. Follow
TRONROUT0000000000193212 for 24.618 m, preserving the bend at 8.905 m.
Use fractional inputs at each chord end. Also traverse 1.4 m across
each taper midpoint. Run both directions at 1.4 and 4 m/s. Check both
positions against the commanded XZ at every 60 Hz substep, allowing
50 mm, alongside the local contact and agreement checks above.

| Controller and grid | Full approach | Taper midpoints | Worst approach deviation |
| --- | ---: | ---: | ---: |
| Original | 0/4 | 0/8 | 10.572 m |
| D-620 | 2/4 | 4/8 | 920.1 mm |
| D-621 local lift and tangent | 4/4 | 8/8 | 16.2 mm |

The D-621 approach reached 13.5 mm horizontal and 11.4 mm vertical
browser/grid disagreement at most. All 36 D-620 local and continuous
cases with geometry-based endpoints still pass. The run uses a temporary
header, a fixed visit, and uninterrupted prediction without network
corrections. Keep the static grade exclusion and route permissions
independent from these physical traversals.

D-622 adds `--approach --reconcile` to the same command. Feed 30 Hz
Rust poses to WalkPrediction immediately and four substeps late.
Check every physical step, including 6,264 replays in the delayed
schedule. Check the applied index and pending queue and acknowledge
the final pose. Before the tangent retry, 11/12 immediate and 9/12
delayed runs passed. Both schedules now pass all twelve.

For D-623 use the a58bc arch manifest as the geometry control, the
debug trace binary and the 6930764e manifest from
`passy_access.py LINK OUTPUT --tapered` as the three arguments.
Append `--approach --reconcile --bundle`. The walker loads the latter
route and contacts with default options and Rust reads its unmodified
grid. Both schedules pass again. Maximum trajectory error is 5.2 mm,
vertical disagreement 19.6 mm and unsupported samples zero. Run
`check-passy-kerbs.mjs` on that same export and trace binary for 456
successful historical traversals and the ceiling and fence checks.

These deterministic corrections do not model packet loss or rendering.
The separately sampled 60 Hz display reaches 40.7 mm vertical error
with immediate updates and 20.4 mm with delayed updates. Physical
agreement does not bound the smoothed view.

D-624 adds `--display` to the D-623 bundle command. Compare ordinary
decay with [transient clearance](../algorithms/passy-display-clearance.md).
Hash the physical coordinates, clearance, contact and grounded flag
from each sweep in order. All 24 trace digests and peak horizontal
display errors agree. For vertical display error e relative to the
Rust pose, measure the peak and root mean square of consecutive changes
in e within each run. Pool the squared changes by schedule.

| Schedule at 60 Hz | Peak error (mm) | Peak change (mm) | RMS change (mm) |
| --- | ---: | ---: | ---: |
| Immediate, ordinary | 40.65 | 16.26 | 3.35 |
| Immediate, transient | 17.74 | 11.92 | 1.63 |
| Four steps late, both | 20.33 | 10.93 | 1.16 |

Run `node --test check-passy-display.mjs` in the route directory for
synthetic 30, 60 and 120 Hz reads, idle decay, a refined pose, a
relocation and legacy, handoff and recovery controls.

Use the [visit instructions](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/courtyard-route.md#walk-to-the-passy-shops).
The new plain and mixed manifests begin 06c544ea and 8de4aa7b.
Only the walkHeader object differs from the D-369 mixed control.
It adds 157 [raised strips](../algorithms/passy-kerb-step.md).

Start three metres along the avenue before each of the 19 lamp bases.
Cross 1.4 m straight or with either sign of a 0.6 along-street
component. Test ascent and descent at 1.4 and 4 m/s in 60 Hz
substeps. Compare uninterrupted browser movement and a second pass
reset to native feet every two steps. The probe checks 456 paths.
Require 5 cm peak XZ agreement, 3 cm peak vertical agreement, 2 cm
final level accuracy and a named support at every sample.

On the first 228 uninterrupted paths, all 114 ascents failed the
endpoint requirements using the D-371 browser. Rapier 0.12.0 with
enableAutostep(0.17,0.32,false) missed all 57 walking ascents and
two running ascents. With only the new browser sweeps, the old grid
still gave a peak vertical discrepancy of 158.04 mm. The final paired
trial passed every path with the following worst differences.

| Mode | Peak XZ | Peak vertical | Final level error |
| --- | ---: | ---: | ---: |
| Continuous | 1.43 mm | 12.25 mm | 1.93 mm |
| Reset every two steps | 8.56 mm | 22.30 mm | 4.01 mm |

Both speeds also stopped under a low ceiling and at a fence in four
synthetic browser probes. The original 545.52 m walk and 252 post
approaches passed. In a separate controlled WebSocket trial the
guest went onto the road and back twice at station 124. The trace
began 4837f631, with 22 targets, 9,064 steps including 8,016 running,
388 acknowledgements, no unsupported predictions and 37.19 mm peak
correction. The detour changes the input sequence and does not
support a speedup or accuracy claim relative to the shorter route.

The separate Chromium keyboard trial walks backwards from the
Passy preview until the displayed odometer reaches 3 m, runs back
to the frontage, releases Shift and changes lateral direction twice.
The observed display reached 13 m at Vitrines de Passy before the
return to Grenelle. The odometer rounds to metres. The numerical
bounds above come from the fixed inputs and native traces.

## Terminal island connection (D-659 and D-660)

From worlds/ville-paris build the linked S6 variant using
`python3 visit/route/passy_access.py "$LINKED" "$OUT" --terminals --island`.
The original `--island` option still produces manifest 4daa1b68.
The combined terminal manifest begins 0ba22c8d. Only the pinned
terminal GLB and the original Passy GLB may enter the combined
connection. The island and viaduct geometry, material indices and
bridge frame agreed before opening the passage.

Split the deck face at the two packed ramp corners in edge order.
Check the original 15 µm seam bound and the upward normals.
This replaces one triangle by three. Add two paving triangles
extending the last four-metre section by 0.75 m along its normal
in the horizontal plane. The cap is illustrative. No new mapped
road or permission is inferred.

Pass the terminal island manifest as the sixth argument to
`visit/route/check-passy-apron.mjs`, after D-623, D-633, the grid
tracer, D-641 and D-643. Compare loaded deck and ramp positions
and indices with contact data. Check the three replacement faces,
other colliders and every previously finite grid value. The
2,491 by 2,939 grid retains all 182,396 D-643 values bit for bit
after shifting 1,211 columns. The end now holds at −4.735 m.
The probe beyond the cap has no support.

## Combined island and Passy

Use the joint procedure in worlds/ville-paris/visit/courtyard-route.md under “From the island to Passy”.
The plain manifest begins 4daa1b68 and the finished one begins
6915baf6. The control is the D-372 finished visit. The 2,489 × 2,937
grid occupies 866,396 bytes in blocks64-v1. After offsetting the
old grid by 1,209 columns, all 182,153 finite samples match bit for
bit. The entrance, patrols, street barriers and raised strips match
the control. The combined visit may fill previously empty samples.

Walk at 1.4 m/s from the bridge along the island and back, then
to the shops and back with one capsule. Exercise the courtyard
guide up to the bridge return with synthetic positions first.
The run-only level sweep stalled on the last bridge leg. Retrying
only when less than 5% of the requested stride remained effective
also stalled. Applying the existing 5% loss threshold at both speeds
and including flat island paving completed 2,091.19 m in 89,715
steps. The largest centre-cell height difference was 53.94 mm.
The shorter control completed 545.52 m with 23.28 mm peak difference.
All 456 kerb crossings and 252 post approaches passed on the joint
grid against the native walk helper.

Use the controlled WebSocket trial to run between stops, walk the
last two metres and cross the raised kerb at station 124 twice.
The road-only level sweep lost 132.58 mm at sequence 17,126 on
the flat allée. Compare the same input sequence after extending
the eligibility check to the island. Require less than 100 mm
correction, zero unsupported predictions and all 50 targets.

The final local WebSocket run reached all 50 targets in 33,232
steps, including 30,672 running. All 1,404 acknowledgements matched
the server log. The server step records matched the road-only
control after removing timestamps. The trace begins fd825ab2.
Peak correction fell to 36.83 mm with zero unsupported predictions.
Separate Chromium keyboard checks visited both local starts and
returned to Grenelle. Neither replay measures public network latency
or establishes visual realism.

## Island weather cycle

Use check-island-weather.mjs with the D-373 finished manifest and
an existing output directory. Set Chromium SwiftShader to 1,152 ×
860 at device scale one. Start from the island shortcut in day,
then select high sun, low sun, rain, night rain, night and day.
Listen for errors and rejected promises. Read the actual scene
through the Three.js renderer observer. Check the same stone tile,
UV coverage, bump map, geometry identities, grass geometry and
verge texture at each stop. The stone roughness changes from
0.81 to 0.28 under both rain presets.

The control changed sky colour but raised a ReferenceError for
mixed in roadSun before loading the stone, verge or shadow map.
Removing the misplaced Passy collection restored both solar views.
The intermediate stone-only extension still lost grass on the
other four presets. The final cycle kept both finishes and passed
all seven stops. The initial and final day PNGs matched byte for
byte in this run (SHA-256 prefix 0d202d5d). The browser check
uses material identities for repeatability across platforms.

In check-cygnes-stone.mjs the 700 m test island uses a separate
rain grid. The bridge keeps 20 cm spacing. Both island meshes
recover their original geometry and material on abort, disposing
the shared tile once. The existing verge oracle reported 7,931
tufts and 31,724 triangles. The road finish browser probe drew
21 calls in both dry and wet samples and restored its dry green
channel mean of 101.52 after rain. These are local functional
checks. GPU performance, surveyed masonry and colour calibration
remain open.

## Island deck edge

Use the D-373 finished manifest with check-road-finish.mjs,
check-cygnes-verge.mjs and check-island-weather.mjs. The controls
are the D-374 view, corrected projection alone and the final panels.
Sample all triangles on the actual road. The 44 vertical triangles
now have positive UV area with a maximum relative error of 0.00816%
against one tile per 16 m². All 248 other triangles retain the
previous coordinates. The overhead dry and restored views both
measured mean green 101.5243 and spread 16.7621 at 21 draws.

The first flange backing extended 5 mm beyond the slab. Reducing
its height from 19 to 17 cm kept every vertex below the top and
within the 1.6 m depth. The final 50 and 9 bays leave a 4.4 m
opening at the 4 m ramp. Removing the buried bottom cap from
each rivet reduced 23,364 triangles to 19,116.

A first side-view check required the mean green channel to change
by over one level. It changed by 0.82. This statistic cancels
brightening against darkening. Place the camera 5 m from the fifth
bay to clear the landing. Compare the same 2 m square with and
without the batch. Require over half of its pixels to change by
at least eight levels in one RGB channel. 52,224 of 65,536 changed
and the mean green channel changed by just 0.71. Draw calls rose
from 14 to 15. The panel batch, geometry and material were released
on abort. The island weather cycle retained the same 59 instances
and enabled shadows only under direct sun. The first and final day
captures matched (SHA-256 prefix fe3674f2). All rendering checks
used SwiftShader. These figures do not predict frame time on a GPU.

## Island staircase

Run check-cygnes-verge.mjs on the D-373 finished manifest. Compare
the cloned [stairs](../algorithms/cygnes-stairs.md) against the source
contact mesh. A single normal per bevel failed on the twisted ramp.
Each bevel triangle now uses its geometric normal. Check orientation,
the unchanged index sequence past the entrance, source positions,
landing points, plan area, and vertical separation at every vertex
and every edge intersection with the old diagonal. The maximum of
an affine difference over each clipped triangle occurs at a vertex.

The 32 drops, 32 bevels and 33 flat strips including the end strips
use 194 triangles in place of two, within one existing material.
The projected area is 61.641767 m² against 61.641766 m² for the
support. Peak separation is 86.591 mm. This bounds the drawn mesh
against the two planes only. It excludes capsule clearance, grid
sampling error, the camera and character animation.

Run check-island-weather.mjs to check the riser count on the live
geometry in all six presets. The road finish test still measures
21 overhead draws and the edge probe 14 and 15 draws. For movement,
check-passy-access.mjs follows the original contact surfaces.

## Island arch

Run cygnes_arch.py on the finished combined island manifest and a
fresh directory. Two runs produced the same manifest
`a58bc4c921999f12e92a20b3c43e2b79934608b69777613d3f02ded293478297`.
Pass this manifest and target/debug/examples/trace_walk_grid to
check-cygnes-arch.mjs. Check the 2,772 triangles against the rail
envelope, the 13.20 m opening and the 4.50 m centre lane. Run
check-passy-access.mjs with the new manifest first and the original
island manifest second to isolate the four added barriers.

On 96 approaches to the 16 pier faces, straight and oblique at both
speeds, the minimum horizontal centre clearance was 300 mm to the
nearest millimetre. Peak browser to server separation was 30.17 mm.
On 16 free crossings, compare each simulation to the intended line
at every tick over 22 m across the deck or 26 m along it. Peak
horizontal position error was 42.37 mm against a 50 mm limit.
This catches false steps on flat road seams without relying on the
two simulations to disagree.

Run check-island-weather.mjs with --arch for the weather cycle.
Repeat with --arch --landing for
the lettering and the view from the top step. Returning to day
reproduced the day image byte for byte. The road finish test
recorded 21 overhead draws and 15 and 16 at the edge. Vehicle
contacts and hardware timings are outside this trial.

## Local stair walker

Run the following against the D-377 manifest and a fresh output directory.

```sh
r=worlds/ville-paris/visit/route
mkdir -p "$out/avatar"
node "$r/check-cygnes-legs.mjs" "$arch"
node "$r/check-island-avatar.mjs" "$arch" "$out/avatar"
```

The [leg trial](../algorithms/cygnes-legs.md) uses the declared district
model in two independent scenes. One omits the visual steps to leave
the mixer pose untouched. At each pose cast vertical rays from above
the same 800 shoe vertices against the rendered triangles in both
comparisons. Bin triangles along the flight for the independent
reference. Test the central 86% of the flight. At rest sample 64
locations in each direction. For locomotion advance the capsule
reference by horizontal distance at 60 Hz. Sample 491 walking and
203 running poses in each direction.

On 2026-12-17 the largest penetration across the 1,516 control poses
was 149.43 mm rounded up. No corrected vertex fell below the mesh.
The largest per-shoe minimum gap at rest was 20.44 mm rounded up.
The change in world ankle orientation stayed below 0.000001 radian.
Check for restored ankle positions after leaving the flight.
These samples do not cover the spaces between vertices, do not
establish horizontal foot locking and do not test all district rigs.

The page trial opens the sunny local island departure, walks, jogs
onto the incline and stops. It checks the clip changes and the return
from first person. Capture the page in Chromium with SwiftShader.
The camera can move between reading a pose and capturing its image.
Use the geometry trial for numerical comparisons.

## Local stair support

D-381 extends the [local stair walker](#local-stair-walker) trial.
Exercise both directions with 60 Hz simulation and three synthetic
presentation clocks. These frequencies do not measure throughput.

```sh
for hz in 30 60 120; do
  node worlds/ville-paris/visit/route/check-cygnes-legs.mjs "$arch" "$hz" || exit 1
done
```

Derive contact intervals from the unmodified ball joints in both
trials. Measure horizontal excursion from the first position of
each forefoot during support. Separately, retain each shoe vertex
while it stays within 10 mm of the drawn surface during support.
Compare the same vertex and frames on the untouched clip. This
selection depends on the fitted shoe. It excludes lifted points
during heel roll. Report maxima across both directions in mm.

| Display Hz | Gait | Ball control | Ball fitted | Vertex control | Vertex fitted |
| --- | --- | ---: | ---: | ---: | ---: |
| 30 | Walk | 49.07 | 22.00 | 63.13 | 12.25 |
| 30 | Jog | 13.08 | 10.00 | 18.63 | 5.26 |
| 60 | Walk | 49.53 | 22.00 | 69.98 | 11.72 |
| 60 | Jog | 13.08 | 10.00 | 19.69 | 8.82 |
| 120 | Walk | 49.53 | 22.00 | 69.98 | 11.72 |
| 120 | Jog | 13.08 | 10.00 | 19.69 | 8.82 |

On 2026-12-17 each cadence covered 44 walking and 18 jogging
support intervals. A trial using only the joint anchor kept ball
drift below 0.001 mm but left up to 24.98 mm of sustained vertex
drift at 60 Hz. The combined correction trades some joint drift
for smaller visible motion. Across 824, 1,516 and 2,904 pose
samples respectively, no sampled shoe vertex penetrated the
flight. During moving support the largest minimum gap was
14.18 mm rounded up. At rest the D-380 limit still applies.
These checks cover straight travel with one body. Turning and
stopping across a lip require separate measurements.

## Stair turns and stops

Repeat the D-381 trial with the additional flag.

```sh
for hz in 30 60 120; do
  node worlds/ville-paris/visit/route/check-cygnes-legs.mjs "$arch" "$hz" --turn || exit 1
done
```

D-382 uses 259 simulation ticks with three 600 ms stops, two
opposite lateral inputs and reversals. Run uphill and downhill at
1.65 and 4 m/s. Use the actual mixer and solver on the ramp sampled
at the scripted root positions. No keyboard or network timing enters
the measurement.

Track the same skinned vertex from the first draw within 10 mm of
the stone until it leaves that band. Include swing and idle because
a blended foot can drag outside the authored support interval. Group
excursions by whether the input is moving or stopped at the end of
the measurement. The interval can begin before that input changed.
The last 100 ms of every stop must show two forefoot elevations at
least 75 mm apart and less than 20 mm of ground clearance for each
shoe. Require at least one foot within 20 mm after eight stop ticks.

| Presentation Hz | Poses | Moving drift mm | Stop drift mm | Largest final gap mm |
| --- | ---: | ---: | ---: | ---: |
| 30 | 520 | 44.88 | 48.50 | 15.62 |
| 60 | 1036 | 37.71 | 48.49 | 15.62 |
| 120 | 2072 | 59.52 | 48.49 | 15.62 |

On 2026-12-17 the D-381 control at 60 Hz reached 1,059.57 mm
while moving and 839.09 mm on stopping. The new trial found no
penetrating shoe vertices. Check the original straight trial as
well. These limits apply to the selected paths. The test allows
flight immediately after a running input ends, and changes of
support can still produce a visible vertical jump. The largest
single-frame change in pelvis correction was 69.34 mm at 30 Hz.

## Stair edge clearance

D-383 and D-384 use the same straight and turning commands above.
Extract the 2,066 unique indexed edges of triangles whose three
vertices belong to the same shoe set. Intersect their projections
with projected edges of the drawn stairs, including bevel diagonals.
Compare the two interpolated elevations at each crossing. This
check uses the rendered triangles independently of the runtime's
lip planes. Parallel segments and mixed boundary faces are outside
the crossing test. Keep the 800 vertex queries as well.

On 2026-12-17 the D-382 control at 60 Hz passed the vertex check
but a shoe edge penetrated by 0.474 mm at downhill rest. The
revised trial detected zero penetrating edges or vertices across
5,244 straight and 3,628 turning poses. Peak sustained vertex
drift in straight travel was 12.25 mm walking and 6.27 mm jogging.
The largest minimum gap during moving support increased from
14.18 to 14.55 mm rounded up, within the 16 mm bound.

| Display Hz | Peak change in pelvis correction during turns and stops, mm (D-382) | D-384, mm |
| --- | ---: | ---: |
| 30 | 69.34 | 46.09 |
| 60 | 39.13 | 25.69 |
| 120 | 24.18 | 24.18 |

Limit the change between draws to under 50 mm at 30 Hz and 30 mm
at the other two rates in the turning trial. This measures the
extra correction applied to the clip. Total pelvis travel also
includes the motion in the clip and the rise of the ramp. The
straight trial still reaches 37.77 mm at 60 and 120 Hz. The
turning drift and final gaps in the table above remain unchanged.

## Stair pivot support

Repeat the [turn and stop trial](#stair-turns-and-stops) and the
straight control. Compare D-384 with D-385 on the same body. Count
a draw as unsupported when the lowest sampled vertex on each
shoe is more than 20 mm above the drawn triangles. Count the
longest consecutive run of such draws per gait too. This includes
intentional flight during a jog. These are geometric measurements,
not force estimates.

| Hz | Moving drift mm, before → after | Stop drift mm, before → after | Unsupported draws, before → after | Total draws |
| --- | ---: | ---: | ---: | ---: |
| 30 | 44.88 → 32.96 | 48.50 → 34.56 | 119 → 112 | 520 |
| 60 | 37.71 → 32.96 | 48.49 → 34.56 | 274 → 239 | 1036 |
| 120 | 59.52 → 32.29 | 48.49 → 34.56 | 583 → 517 | 2072 |

On 2026-12-17 releasing at 0.35 radians with the original 160 ms
step increased the peak moving drift to 72 mm at 120 Hz. The
selected 0.55 radians and 120 ms step reduced total unsupported
draws in every direction, gait and cadence. The longest interval
across the three clocks fell from 175 to 133 ms walking and from
450 to 367 ms jogging, rounded to the nearest millisecond. Require
less than 17% and 38% unsupported draws per trial respectively
and at most 140 and 370 ms consecutively. Require moving drift
below 35 mm, stop drift below 36 mm and single-draw stop drift
below 12 mm.

The per-cadence peak pelvis corrections did not change. At 30 Hz
the largest vertical change of the ball joint between consecutive
draws in the original support band or at idle increased from
145.23 to 155.63 mm. This includes the fitted foot stepping while
the original clip stays low. Some individual paths still regress,
including downhill walking stop drift at 30 Hz (24.51 to 29.1 mm).
The checks do not establish continuous support or physical balance.

## Stair swing height

Run the [straight](#local-stair-support) and [turning](#stair-turns-and-stops)
commands. In D-386 measure signed changes in each forefoot's world
height between every pair of consecutive draws, including drawings
of the same simulation tick. Track the untouched clip in parallel.
The D-385 support test misses some changes just outside its height
band. Keep both tests.

Walking turns on 2026-12-17, maxima over both directions in mm per
draw, from D-385 to D-386.

| Hz | Rise | Descent | Absolute change in original support band or idle |
| --- | ---: | ---: | ---: |
| 30 | 148.79 → 116.67 | 155.63 → 116.67 | 155.63 → 116.67 |
| 60 | 134.38 → 58.33 | 113.56 → 92.22 | 127.58 → 92.22 |
| 120 | 117.78 → 58.33 | 114.21 → 59.78 | 117.78 → 58.33 |

A fixed descent limit of 3.5 m/s during swing delayed landing and
raised the worst 60 Hz jogging descent in turns from 136.93 to
199.3 mm. Allow the source toe's descent and use a separate jogging
limit. The resulting 136.19 mm matches the largest source descent
to two decimal places. At 30 Hz the straight jogging trial still
reaches 233.19 mm down in one draw. The source reaches 205.3 mm.

At 60 Hz the largest straight uphill rise fell from 107.57 to
63.89 mm walking and from 153.35 to 116.67 mm jogging. The turning
trial still counted 112, 239 and 517 unsupported draws in order
of increasing cadence. The tests use fixed routes and a single
body. They do not measure perceived smoothness or GPU throughput.

## District stair support

D-387 uses the same pinned visual geometry and body catalogue as
the [local stair trial](#local-stair-walker).

```sh
for hz in 30 60 120; do
  node worlds/ville-paris/visit/route/check-cygnes-legs.mjs "$arch" "$hz" --district || exit 1
done
```

Drive two instances of the district renderer with identical synthetic
30 Hz packet rows. Only the fitted instance receives the cooked stair
planes. Use appearance seeds 0 and 6 as both regional players and
passers. Cover independent idle placements and forward travel up and
down the central 74% of the ramp at 1.65 and 4 m/s. Check both shoes
against the triangles and edge intersections in the local trial.
Compare displayed root position and orientation, clip name, playback
time and world foot angles against the control. Compare pelvis and
ankles outside the flight, on a one-part physical packet and 2 m
above the same horizontal position.

| Synthetic display Hz | Actor poses | Worst control overlap mm | Fitted overlap mm | Largest idle gap mm |
| --- | ---: | ---: | ---: | ---: |
| 30 | 2640 | 155.49 | 0 | 20.22 |
| 60 | 5024 | 164.63 | 0 | 20.67 |
| 120 | 9792 | 169.61 | 0 | 20.98 |

The 2026-12-18 run exercises the renderer callback in Chromium.
These samples do not cover a live server, arbitrary packet loss,
crowd throughput, reduced detail, lateral traversal or a full
physical recovery on stairs.

## Stair crowd cost

D-388 extends the [district trial](#district-stair-support) with
four lanes of four full-detail actors. Send positions at 30 Hz
during a 1.65 m/s descent. Alternate which view runs first on
successive 60 Hz draws. Time district animation and world matrix
updates in Chromium. Exclude network, asset loading, the renderer
and the pose digest. Record the first draw separately and discard
the first 30 draws before measuring the next 180.

```sh
node worlds/ville-paris/visit/route/check-cygnes-legs.mjs "$arch" 60 --crowd
```

Compare on the same host and browser build. To require equality,
set `CYGNES_POSE_HASH` to the fitted control's hash before running
the candidate. This is the SHA-256 of consecutive Float64 world
matrices for the pelvis and both thighs, calves and feet of each
actor on every timed draw. Different CPU or browser builds can
change floating-point results.

On 2026-12-18 both D-387 runs and all three D-388 validation runs
produced `987b81dbdf4863717c148d5ca16ca0b17fb2c192ee477960741d3d1d9f64ac3e`.
Each line reports one run in milliseconds. The plain view uses
the same input without leg correction.

| Solver | Plain p50 | Fitted first | Fitted p50 | Fitted p95 |
| --- | ---: | ---: | ---: | ---: |
| D-387 | 1.6 | 309.3 | 17.2 | 33.3 |
| D-387 | 1.4 | 281.6 | 16.3 | 20.4 |
| D-388 | 2.8 | 144.1 | 14.5 | 17.9 |
| D-388 | 2.0 | 260.2 | 11.6 | 21.4 |
| D-388 | 1.6 | 120.3 | 7.5 | 8.9 |

The plain-view variation limits cross-run comparisons. Simultaneous
first entry still stalls a frame. These CPU timings do not establish
a whole-scene frame rate or a live multiplayer capacity.

Across the straight, turning and district commands at all three
cadences, all fields of the 102 result rows matched D-387 exactly
(26,328 sampled poses). The matrix digest covers the separate
16-actor walk.

## Stair binding cost

Repeat the [crowd command](#stair-crowd-cost). D-389 times each
call that binds a district skeleton to the flight. The sum of those
intervals is part of the fitted first draw. After timing the walk,
move all actors off the stairs for one draw and then back to the
midpoint for one draw. Require exactly one binding per actor across
the whole test. Check restored joints on exit and renewed foot
adjustment on return.

Three runs per implementation on 2026-12-18, in milliseconds.
Return is a single draw with the existing rigs. The last two
columns are medians over the 180 timed walking draws of each run.

| Solver | Fitted first | Binding | Fitted return | Plain p50 | Fitted p50 |
| --- | ---: | ---: | ---: | ---: | ---: |
| D-388 | 135.6 | 68.5 | 21.5 | 1.6 | 7.8 |
| D-388 | 235.8 | 119.8 | 8.5 | 1.4 | 7.2 |
| D-388 | 125.9 | 66.4 | 9.3 | 1.7 | 7.8 |
| D-389 | 65.9 | 19.5 | 10.2 | 2.1 | 9.6 |
| D-389 | 69.0 | 28.7 | 21.4 | 1.8 | 8.4 |
| D-389 | 112.9 | 23.8 | 9.4 | 3.6 | 17.4 |

All six digests matched D-388. Median binding time fell from 68.5
to 23.8 ms. Both plain and fitted walking draws were slower in
the second series. No improvement in steady-state cost is claimed.
A separate verification with the exit and return pose assertions
also passed. These first frames still exceed a 60 Hz frame budget.

The separate geometry oracle retained its original dominant-bone
selection. All 102 result rows for the 26,328 local and district
poses matched the D-388 measurements field for field.

## Two district guests on the island stairs

D-390 uses the [district stair setup](#district-stair-support)
and the road animation feature with its installed assets. Use a
fresh directory for the region clock, server log and receipt.

```sh
cargo build --release -p osage-paris-server --features road-animation
r=worlds/ville-paris/visit/route
node "$r/check-cygnes-peers.mjs" target/release/paris-server "$arch" "$out/peers"
for hz in 30 60 120; do
  node "$r/check-cygnes-legs.mjs" "$arch" "$hz" --peers "$out/peers/peers.json" || exit 1
done
```

Connect two SDK players to the same loopback WebSocket gateway.
Wait for both admissions, submit two numbered inputs per guest
and release one 30 Hz region tick after both ingress barriers.
Use the SDK replica so that a full entry snapshot can acknowledge
a step just as a state delta can. Wait at each waypoint for both
players. One runs down the approach while the other walks. Swap
roles on the return. Require both to reach the lower landing and
compare each remote transform with the owning player's acknowledged
position at the same tick.

Replay the two observations in Chromium with the original appearance
seeds, packet rotations, translations and regional footfall events.
Compare two district renderers, one with the stair fit and one
without it. Measure the central 74% of the flight within 1.5 m of
its axis. Require both walking and jogging in each direction and
check shoe vertices and edge crossings independently. The server
is live during capture. Presentation uses the captured ticks and
a synthetic clock, so this test does not measure end-to-end delay
or rendered frames per second.

On 2026-12-18 the release server
`e93974301d1890d0c52757b92c9f48d5beac36c5e69aba1f35415ab7ae4e874b`
served manifest
`a58bc4c921999f12e92a20b3c43e2b79934608b69777613d3f02ded293478297`.
The two observers recorded 2,069 and 2,070 remote transforms and
149 regional footfalls each. The largest distance from the owner
acknowledgement was zero. Both guests reached −4.735 m at the lower
waypoint and returned to the starting area. Across the measured
span each walking traversal received 18 landings and each running
traversal received seven.

| Synthetic display Hz | Poses | Largest control overlap mm | Fitted overlap mm |
| --- | ---: | ---: | ---: |
| 30 | 672 | 164.11 | 0 |
| 60 | 1346 | 181.56 | 0 |
| 120 | 2691 | 188.82 | 0 |

All 4,709 sampled poses preserved the root transform and playback
clock. The largest foot orientation difference was below 0.000001
radian. The geometric checks cover the sampled shoe vertices and
edges. They do not measure foot sliding or audio synchronization.

## Shared visit height reader

Use the same packed manifest as the two district guests above.
The browser predictor accepts dense floats and the server's block
dictionary. The test expands a reference grid in a fresh directory
and checks every lookup after structured cloning. It also exercises
unaligned dictionary starts, signed zero, holes and invalid indices.

```sh
node "$r/check-bollard-grid.mjs" "$arch" "$out/grid"
OSAGE_DENSE_GRID="$out/grid/manifests/dense.json" OSAGE_PACKED_GRID="$arch" \
  cargo test -p osage-world-paris --lib cygnes_storage_parity -- --ignored --nocapture
```

All 7,310,193 samples agreed on the combined route. The packed
height file occupied 866,396 bytes and the dense one 29,240,772.
The Rust storage parity test also passed for this pair.

## Concurrent stair browsers

With the same server build and manifest as D-390, run

```sh
node "$r/check-cygnes-live.mjs" target/release/paris-server "$arch" "$out/live"
```

Two separate Chromium profiles join one loopback region through
the visit form. Each sends numbered walking inputs and waits for
the server acknowledgement. At two stops on the stairs, hide
just the remote player and require more than 100 changed pixels
per view. Between stops both guests take another 24 inputs.
Each browser draws on receipt of remote movement and checks
the walking clip. Require drawn triangles and active stair
adjustment in all six views. Save the PNGs and views.json.

On the combined route the four stationary comparisons changed
11,545 to 12,947 pixels each. The two moving frames reported
Walk_Loop with the fit active and 15,148 and 15,890 triangles.
The red shirt view leaves both shoes looking unsupported.
An active fit does not prove weight bearing. These are isolated
audit camera draws on SwiftShader. Sustained frame rate, control
latency and stance sliding still need separate measurements.

## Shoe support and shadows

Repeat the D-390 peer replay above. For each walking pose, take
the lower clearance of the two shoes from independent vertex rays
and edge intersections, before and after fitting. Count a gap when
both shoes clear the steps by more than 20 mm. Retain the separate
penetration tests. Jogging has a flight phase and is exempt from
the support requirement. For both gaits check every generated disc
at its 16 rim vertices against the drawn triangles. Require 6 mm
of clearance within 0.1 mm. Fail if any walking pose generates
no footprint.

| Hz | Walking poses | Raw gaps | Fitted gaps | Peak fitted gap mm | Missing before inset | Missing after inset | Discs both gaits |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 30 | 498 | 6 | 0 | 15.765 | 16 | 0 | 1112 |
| 60 | 996 | 13 | 0 | 14.893 | 25 | 0 | 2220 |
| 120 | 1992 | 27 | 0 | 14.922 | 49 | 0 | 4444 |

The existing leg fit already met the gap threshold. The shadow
change moves the disc centre away from the bevel, leaving the pose
unchanged. All 124,416 rim checks passed. This measures potential
footprints before the instance limit or occlusion.

Repeat D-391 to compare the framebuffer with the shadow batch
hidden and shown without advancing the pose. The four stationary
views changed 273, 434, 167 and 99 pixels at 800 × 540 with one
extra draw and 96 triangles each. In the two moving views the
runtime vertex sampler reported 3.0 and 60.5 mm for one pair of
shoes and 3.0 and 105.9 mm for the other. The runtime figures
use the lip planes. The independent replay also samples the bevel.
These measurements establish proximity and a visible contribution
at rest. They cannot establish load transfer or convincing motion.

## Lateral transfer

Repeat the D-390 peer replay. Keep a walking sample when one
shoe is within 20 mm of the steps and the other clears them by
over 40 mm. Project the supporting ball joint, pelvis and base
of the neck onto the horizontal axis across the stairs. For each
joint compare mean absolute distance to the same fitted ball
joint with and without pose adjustment. In the D-394 control
at 60 Hz the horizontal joint coordinates matched the authored
animation. The changed reach can slightly change which samples
qualify, so both columns below use the D-395 selection.

Require at least 70% coverage, over 10% improvement at the
pelvis and over 15% at the neck in each walking direction.
Bound the peak added lateral pelvis displacement at 22 mm
and the peak neck motion relative to the pelvis at 3 to 15 mm.
Check the neck alongside both feet and pelvis on restoration
in the district test.

| Hz | Direction | Single support samples | Pelvis original mm | Pelvis fitted mm | Neck original mm | Neck fitted mm |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 30 | Down | 229 | 65.54 | 49.33 | 74.66 | 51.14 |
| 30 | Up | 230 | 65.96 | 49.80 | 74.99 | 51.55 |
| 60 | Down | 462 | 65.92 | 50.66 | 74.06 | 51.93 |
| 60 | Up | 439 | 65.75 | 50.17 | 74.15 | 51.55 |
| 120 | Down | 916 | 65.64 | 50.58 | 73.83 | 51.98 |
| 120 | Up | 891 | 65.43 | 50.09 | 73.89 | 51.64 |

These are synthetic display rates. The largest added lateral
pelvis motion was 21.50 mm. The largest added relative neck
motion was 9.70 mm. The 16-person crowd pose digest changed
with the intentional new joint positions to
`c31e7317960fd0db5502263b014b996822d4c9f6fb4c57d92699298735523aad`.
This check does not measure pressure, centre of mass or viewer
preference. A smaller distance alone cannot establish realism.

Requiring this digest again with the other browser tests finished
gave 76.9 ms on first draw, including 22.1 ms of binding, and
10.3 ms on re-entry. Across 180 measured frames the fitted
median was 8.9 ms and the 95th percentile was 17.0 ms. The plain
view gave 1.6 and 3.1 ms respectively. The first draw still
stalls. This CPU measurement excludes rendering and networking.

## Stair approach scheduling

Use the [crowd setup](#stair-crowd-cost) and the combined manifest
above. Draw 32 approach poses from 3 m to 1.45 m above the flight
in plan, offering the browser one idle period per draw. Move the
16 actors onto the four lanes simultaneously. The cold control
disables advance preparation. The interrupted trial reports no
remaining time until the last offer, then allows a single chunk
of the template scan. Require zero early bindings in both controls,
16 in the prepared trial and at most one per offer. Compare pelvis,
neck and foot positions against the plain view throughout the
approach. Fail if a stair fit activates early.

```sh
r=worlds/ville-paris/visit/route
for mode in cold-approach approach interrupted-approach; do
  CYGNES_ENTRY_HASH=ab859d5aad1b5e87dc1d35fb39a554a111c50b87f3cdaa292ce05b70d7d42fa2 \
  CYGNES_POSE_HASH=2c294f9970be345dda684471b844531ac0ff5d921cfd424d04af3c14a362f99a \
    node "$r/check-cygnes-legs.mjs" "$arch" 60 --"$mode" || exit 1
done
```

The two hashes cover the first 30 and following 180 draws using
the same seven world matrices per actor as the crowd test. When
changing browser or CPU, record the cold hashes on that platform
before comparing. All paired and interrupted runs matched.

| Pair | Cold first ms | Prepared first ms | Total idle work ms | Longest callback ms | Reported overruns |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 82.8 | 48.6 | 52.3 | 12.0 | 0 |
| 2 | 87.1 | 42.1 | 49.9 | 10.2 | 0 |
| 3 | 84.7 | 40.4 | 35.8 | 7.6 | 0 |

The median first draw on the stairs fell from 84.7 to 42.1 ms.
Work moves into the approach. This test deliberately offers idle
periods and does not establish how many a busy scene will supply.
An interrupted arrival took 56.5 ms. Direct entry without any
approach still stalled at 129.3 and 158.7 ms in two runs, with
plain first draws at 70.9 and 87.4 ms respectively. Both direct
runs retained the D-395 walking digest. None of these CPU figures
include a rendered frame.

## Direct stair entry work

On the D-390 combined manifest, repeat the direct crowd test in
a fresh browser per mode. Use the same platform for comparisons.

```sh
r=worlds/ville-paris/visit/route
for mode in crowd packed-reads interleaved-reads; do
  CYGNES_ENTRY_HASH=33974bdd10b36c8d06c99cc8da3764c112e04ba07a053aeb564fad12ef98776c \
  CYGNES_POSE_HASH=c31e7317960fd0db5502263b014b996822d4c9f6fb4c57d92699298735523aad \
    node "$r/check-cygnes-legs.mjs" "$arch" 60 --"$mode" || exit 1
done
```

Only time the crowd mode. Require all 16 skeleton evaluations on
the first draw. Sum mixer setup and sampling there using the
district timing hook. Binding is the time inside flight.bind.
First 30 and total include all district draws and world matrix
updates over 30 and 210 frames respectively. This excludes the
comparison view, asset loading, cloning, rendering and pose hashing.
Columns below give independent medians in ms over three runs.

| Variant | First | Binding | Action | Sampling | First 30 | Total | Warm p50 | Warm p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| D-397 control | 78.5 | 25.2 | 15.3 | 1.6 | 466.9 | 2012.9 | 7.6 | 15.0 |
| D-398 packed joint rejection | 82.7 | 23.4 | 22.6 | 1.7 | 440.0 | 1809.0 | 7.4 | 9.8 |
| D-399 three-component palette trial | 98.3 | 38.2 | 19.3 | 1.8 | 484.7 | 2394.3 | 8.4 | 19.4 |
| D-400 mixer root trial | 124.0 | 34.1 | 28.7 | 3.5 | 829.5 | 3111.2 | 13.6 | 22.0 |

D-399 and D-400 each used D-398 as the starting point. Neither
trial was retained. D-400 did not record which skeletons qualified.
The spread of the unrelated action and binding times makes timing
attribution uncertain. D-398 did not reduce median first draw time.

The read modes wrap each distinct skin weight accessor once. The
interleaved control exposes the same joint values through a Three.js
interleaved attribute. The packed reader made 13,480 component reads
versus 75,556 in the control. Both digests matched, including the
first draw. The count is specific to the pinned body assets.

D-402 reuses the four decoded weights of each selected static
vertex. Repeat the two read modes above. Before wrapping the
accessors, use the independent limbVertices traversal to count
the footwear vertices for each distinct body template, excluding
position morphs. The initial estimate assumed 800 per template
and failed at 7,232 reads versus 7,080 predicted. The traversal
found 800 and 762. Require the new count plus four times that
independent sum to equal the D-401 baseline for the same reader.

| Joint reader | D-401 reads | D-402 reads | Saved |
| --- | ---: | ---: | ---: |
| Packed | 13,480 | 7,232 | 6,248 |
| Interleaved | 75,556 | 69,308 | 6,248 |

Both readers preserved the entry and walking digests.

Across three fresh direct crowd runs D-402 reported medians
of 95.3 ms for the first draw, 34.8 ms for binding, 20.8 ms
for action setup and 2.2 ms for sampling. The first 30 draws
took 666.1 ms and all 210 took 2586.7 ms. Warm p50 and p95
were 8.8 and 23.6 ms. These times exceed the earlier D-398
series. The component count reduction does not establish a
faster first draw.

In a separate diagnostic, load the three sampler versions in
one Chromium page and bind the same 16 actors to a fresh flight
per trial. Cycle through all six execution orders six times.
Discard the first cycle. Over the remaining 30 trials the
median binding times were 14.75 ms for D-397, 12.55 ms for
D-398 and 12.45 ms for D-402. D-402 beat D-398 in 17 pairs.
The small difference between those two medians is inconclusive.
This diagnostic excludes animation and all drawing.

## District stair sunlight

Use the [concurrent browser command](#concurrent-stair-browsers)
and repeat the district test from the same directory.

```sh
node "$r/check-cygnes-legs.mjs" "$arch" 60 --district
```

D-403 compares the D-394 contact discs alone against discs plus
[direct sunlight occlusion](../algorithms/recovery-sun.md) on the
stairs. Freeze the camera, rig and light between the two renders.
For the control, displace the capsule shader's range check by
10 km so that it returns full visibility on every island fragment.
Restore the original uniform and count pixels where the summed
RGB values decrease. Require over 100 darker pixels per stationary
view, identical draw and triangle counts and a moving walk pose
with the leg fit active in each browser.

In the district test, check all 120 floats and compare the first
endpoint with a displayed player pelvis within 0.01 mm at the
end of each traversal. Check that leaving the stairs, entering a
physical pose or moving the camera far away clears the caster.

The two browsers at 800 × 540 reported 7,421, 6,058, 6,813 and
6,897 darker pixels. All changed pixels were darker. Draw counts
stayed at 36, 37, 36 and 36 respectively with zero additional
triangles. Both moving frames used Walk_Loop with the stair fit.
All 24 district result rows covering 5,024 poses matched D-402.
The range check isolates the shader contribution. It does not
measure shader cost, agreement with a full silhouette or the
transition between two competing casters.

## Two district sun casters

Repeat [D-403](#district-stair-sunlight) with the combined route
and a third independent guest. Use a fresh output directory.

```sh
node "$r/check-cygnes-live.mjs" target/release/paris-server "$arch" "$out/trio" --trio
node "$r/check-cygnes-legs.mjs" "$arch" 60 --district
```

All three guests traverse the approach via acknowledged walk
commands. Stop the observer between the other two. Move its
camera between two views above the parapet. Check that the
nearest pelvis switches with the camera. In each view disable
each projection separately by displacing its range check.
Require over 100 darkened pixels per player with no brightened
pixels or change in draw or triangle counts. Keep both contact
shadows and actor geometry visible. A lower initial view hid
the treads behind the parapet and produced zero changed pixels.

The district traversal checks both pelvis endpoints and 240
finite floats. Hide each player in turn and check that all 120
floats of the other player survive unchanged. Hide both and
require no projection. Retain the distance, exit and physical
pose checks from D-403.

With the raised camera, one view showed 3,558 and 1,993 darker
pixels for the nearer and farther player respectively. After
switching the nearer player the counts were 2,727 and 2,355.
No pixel brightened. The draw and triangle counts were unchanged
in all four comparisons. All 24 district result rows covering
5,024 poses matched D-403. These fixed views do not measure
the GPU time for the second capsule loop, or selection changes
when a third visible player competes for the two slots.

## Island retaining wall

Use the combined route manifest with digest
`a58bc4c921999f12e92a20b3c43e2b79934608b69777613d3f02ded293478297`.
From the repository root, set MANIFEST to its path and OUT to a fresh directory name.

```sh
route=worlds/ville-paris/visit/route
node "$route/check-cygnes-verge.mjs" "$MANIFEST"
node "$route/check-cygnes-coping.mjs" "$MANIFEST" "$OUT"
```

D-405 extends the [stone courses](../algorithms/cygnes-stone.md).
Check exact corner continuity around 37 edges, finite attributes,
normal direction, UV extent, shared texture and 42 mm facing offset.
Require separation in plan from paving, access walls and all 31,724
grass triangles. The pinned route passed with 7,931 tufts.

In high sun, render the same scene twice per view, toggling only the rim.
Require over 100 changed RGB pixels, one additional draw and 740 extra
triangles per view. At 800 × 540 the software renderer changed 55,715
pixels from the river and 8,175 from the steps. The first pair shows
courses and a darker base replacing flat colour. The second shows
the light top edge above the turf. These measurements isolate the main
pass with existing reflection and shadow state. They give no GPU timing.
The dimensions and water stain are illustrative. The rim has no contact
geometry. D-406 adds the rain response below.

## Island rim in rain

Use the [retaining wall commands](#island-retaining-wall) and the same
manifest. Add the preset cycle with a separate empty directory.

```sh
mkdir "$OUT-weather"
node "$route/check-island-weather.mjs" "$MANIFEST" "$OUT-weather" --arch
node "$route/check-rain-wind.mjs"
```

The coping test also holds the rain scene fixed at (7, −3.3, 39)
looking at (0, −5, 32). Render the dry D-405 material, a uniformly
wet clone and the shared [rain receiver](../algorithms/grenelle-rain-cover.md).
Ignore pixels where the largest absolute RGB channel difference between
controls is below five bytes. Require over 100 pixels within one byte
per channel of each reference. At 800 × 540 the software run matched
9,473 dry pixels under the bridge and 34,358 wet pixels in the open,
with 898 intermediate pixels. All three frames took 31 main pass draws.
The renderer reported the same 1,400 × 1,536 red texture for the path
and rim. This tests visible coverage and resource sharing. It gives
no timing or physical validation of the wet material.

The arch cycle passed day, sun, sunset, rain, night rain, night and
return to day with the same geometry and stone tile. The verge test
drives regional wetness through 0.5, 0.25 and zero, switches back to
rain and checks single disposal of both materials, geometry and tile.
The synthetic wind trial still shifted the shelter edge 1.4 m against
a 1.5 m analytic shift.

## Rainy river

D-407 uses the [island manifest](#island-retaining-wall) and a fresh OUT.

```sh
route=worlds/ville-paris/visit/route
node "$route/check-rain-wind.mjs"
node "$route/check-cygnes-coping.mjs" "$MANIFEST" "$OUT"
mkdir "$OUT-weather"
node "$route/check-island-weather.mjs" "$MANIFEST" "$OUT-weather" --arch
```

With a roof 6.4 m above water and wind (1.5, −0.5) m/s, require
the water rings to lie beyond the shifted edge x = 1.5 m. Decode
the [impact grid](../algorithms/grenelle-river-impacts.md) for 60 ticks.
Match every centre within 4 mm and every radius within 0.2 mm.
1,495 matches had a maximum centre error of 2.53 mm. Replaying tick
zero reproduced the bytes. Check the original material without float
targets, zero strength during drying, material restoration and one
texture disposal on abort.

With reduced motion, look from (7, −4.75, 39) to (3, −5.95, 35)
in manual rain. Keep the lighting and precipitation fixed. Count pixels
with an absolute difference of at least three bytes in any RGB channel.
At 800 × 540 in the software browser, 244,526 pixels changed against
the original flat surface (require over 1,000). The local slope changed
97 pixels against drifting waves alone (require over 20), with 34 hits
in the entire grid. A second full refresh changed zero pixels by this
criterion. The rain lines drew once per main frame and never in the
mirror. Main draws measured 30 with flat water or a reused reflection,
59 with a refreshed mirror either way. The isolated impact effect is
small in this view. The extra pass supplies most of the visible change.
These counts give no GPU timing or physical validation.

## Daytime rain mirror motion

Use the [island manifest](#island-retaining-wall) on the combined route.

```sh
route=worlds/ville-paris/visit/route
node "$route/check-rain-motion.mjs" "$MANIFEST"
node "$route/check-rain-wind.mjs"
```

D-408 repeats the [night motion protocol](#night-mirror-motion-results)
in manual rain. Keep the wave phase at zero and the rain geometry fixed.
Wait for the canvas resize to 1280 × 720 before cloning the camera.
At each eye compare both signs of a 23.33 mm bridge step, 24.9 mm
along the bridge and both signs across it at 24.9 mm. Count pixels
with an error greater than five levels in any RGB channel against
a fresh render at the identical pose. Require at most 0.3% of the
frame (2,764 pixels) and mean absolute channel error under 0.1 byte.

The original deck probe exceeded the pixel budget across the bridge
with both the [distant ray and 7 m feature](../algorithms/grenelle-river-motion.md).
An 8 mm axial cap still allowed 2,937 pixels at −7.9 mm. The final
test keeps total diagonal travel at 24.9 mm and exercises both signs
of a 2.9 mm optical axis component with both transverse signs, then
requires fresh draws at 3.1 mm and −7.9 mm. Check the near-water
fallback separately. The wind test checks preset invalidation, night
mode and the independent regional weather mode.

Worst counts on SwiftShader follow. The first three columns cover
the same five bridge-relative offsets. The last column changes basis
to the camera. The two controls without an axial cap use the
same 25 mm and height limits as night.

| Eye | Distant ray | 7 m model | Guarded ray | Guarded diagonals |
| --- | ---: | ---: | ---: | ---: |
| Deck | 3,996 | 4,151 | 1,197 | 2,187 |
| Facing island | 1,769 | 1,606 | 0 | 1,817 |
| Spawn | 254 | 337 | 254 | 272 |
| Near water, forced refresh | 0 | 0 | 0 | — |

All five bridge-relative offsets at the island forced a refresh.
Across these tests the highest guarded frame mean was 0.06084 byte
rounded up. The eight-frame deck walk at 1.4 m/s and 60 Hz used
344 draws against 456 (24.56% fewer, target 20%). Refreshed frames
matched exactly. Reused frames differed at 1,135, 697, 979 and 1,329
pixels with a peak channel error of 75. Stopping, exceeding the
distance limit, yaw, zoom, height and expiry each triggered a refresh.
This measures submission count with a fixed scene and camera basis.
It does not establish a frame rate gain or bound error under motion
of people, precipitation or waves.

## Regional river loop

D-409 uses the [island manifest](#island-retaining-wall) and the
descriptor set and wire bytes from the [regional shower replay](#regional-shower-replay).
Run with SwiftShader, the water camera at (7, −4.75, 39) looking at
(3, −5.95, 35), and a 768 × 432 frame.

```sh
route=worlds/ville-paris/visit/route
node "$route/check-regional-weather.mjs" "$OUT/weather.protoset" "$OUT/weather-wire.json" "$MANIFEST" --river
node "$route/check-regional-weather.mjs" "$OUT/weather.protoset" "$OUT/weather-wire.json" "$MANIFEST" --still
node "$route/check-regional-weather.mjs" "$OUT/weather.protoset" "$OUT/weather-wire.json" "$MANIFEST" --twilight
node "$route/check-rain-wind.mjs"
```

For D-763 use the combined Passy fixture and reduced motion.
Compare ticks 900 and 901 at dusk and 23,400 and 23,399 at dawn.
Force full mirror weight at the twilight edge for the old material
swap. In both directions 186,823 pixels exceeded five levels in any
channel with the swap and one with the fade. Mean absolute RGB
differences were 30.71635 and 0.00051 byte levels respectively.
Forcing a new mirror at the blended edge gave identical pixels.

At ticks 1,350 through 1,360 the fixed camera refreshed at 1,350,
1,355 and 1,360. Each refresh cost 66 draws including the eye.
Each reused frame took 33. Relative to forced refreshes, the worst
mean error was 0.01952 levels rounded up. No channel exceeded five
levels. Tick 1,800 forced full weight and matched manual night
exactly with frozen waves. The moving-wave test checks regional
phase, holding that phase on a gap and restoring manual velocities.

With D-764, the opposite light directions at the dawn and dusk
midpoints changed 111,573 pixels above five levels. Repeating
with the same direction reduced this to zero. The worst mean
cache error over ticks 1,350 through 1,360 was 0.02445 levels.

Count pixels with a change above five levels in any RGB channel.
Compute mean absolute difference over all RGB channels. Force a
fresh mirror on both sides of the wrap. Compare the original wave
speeds with [whole repeats](../algorithms/grenelle-river-slopes.md)
over the same lighting cycle. Require less than half the original
mean at the seam and at most the sum of both adjacent means.

| Tick pair | Pixels | Mean absolute difference |
| --- | ---: | ---: |
| 3599 to 3600, previous build | 119,396 | 4.76876 |
| 3599 to 3600, original speeds via uniforms | 119,395 | 4.76877 |
| 3598 to 3599, fitted | 7,006 | 0.57454 |
| 3599 to 3600, fitted | 6,946 | 0.57390 |
| 3600 to 3601, fitted | 6,793 | 0.56820 |

Replaying tick zero matched 3600 exactly. Check the three repeat
counts, nearest velocity bounds and original manual speeds in Node.
The sampler matched all 3,600 phases after five quadrillion cycles.

Under reduced motion the previous stationary view retained the
initial reflection through the shower. At tick 1350 it differed from
a forced refresh on 99,909 pixels. With separate mirror age, capture
ticks 0, 1, 7, 8, 1350, 1650, 2100, 2850 and 3600 before a second
pass forcing each reference. Wave time stayed zero. Only ticks 1
and 7 reused the target. All nine RGB frames matched exactly. The
first eight ticks have constant light. During a continuous lighting
change the cached image can still lag by up to 250 ms of phase.
The experiment measures temporal continuity for this camera and
schedule. It provides no hardware timing or measured water speeds.

## Island lanterns

For D-410 use the [combined manifest](#island-retaining-wall) and a
fresh directory. The weather check uses the default island approach
at 1152 × 860 CSS pixels including the page controls.

```sh
route=worlds/ville-paris/visit/route
mkdir "$OUT"
node "$route/check-cygnes-verge.mjs" "$MANIFEST"
node "$route/check-island-weather.mjs" "$MANIFEST" "$OUT" --arch
```

Check the four fixture translations against the two parapet centre
lines, the 2,500 triangle budget, the absence of added point lights
and single disposal on exit from night rain. Exercise a transition
from regional drying directly to night rain. In the browser, cycle
day, high sun, sunset, rain, night rain, night and day. Preserve
the original tile and geometry IDs. Check the emission switch and
the isolated instanced batches against a two-draw budget.

For each night preset isolate the path, wall, ground and grass.
Compare the [local shader](../modules/cygnes-lanterns.md) with its
zero-energy control and with four Three.js point lights independently
placed from the glass instance matrices. Count pixels where the red
channel rose by more than five bytes over the control. Require over
5,000, mean absolute RGB error under one byte against the reference
and peak error at most two. The comparison covers the four receivers
only. Unrelated buildings and characters receive no lamp contribution.

SwiftShader measured 73,863 brighter pixels in dry night and 77,979
in night rain. Peak channel error was one level in both comparisons.
Mean absolute errors were below 0.000003 byte. Each isolated fixture
pass recorded two draws and 1,728 triangles. Extra mirror or shadow
passes can submit the batches again. The six presets and return to day
passed. This test gives no hardware timing or evidence of actual street
lamp locations.

## Walkers under parapet lanterns

For D-411 use the [combined manifest](#island-retaining-wall) and a
fresh directory for the live local walk.

```sh
route=worlds/ville-paris/visit/route
node "$route/check-cygnes-lamp-actors.mjs" "$MANIFEST"
mkdir "$OUT"
node "$route/check-island-avatar.mjs" "$MANIFEST" "$OUT"
```

The first probe loads actual assets and injects player and passer
rows locally. Isolate one walker at a time at the lower pair of
[lanterns](../modules/cygnes-lanterns.md) with the other characters,
scenery and rain lines hidden. At 512 × 512 in SwiftShader, count
pixels with a red increase over five bytes compared with the
original character material. Require over 500 and compare all RGB
channels with four standard point lights on that original material.
Require mean absolute error below one byte, peak at most two and
equal draws across all three treatments.

| Character | Brighter pixels | Peak error | Draws |
| --- | ---: | ---: | ---: |
| Local | 18,130 | 1 | 4 |
| District player | 18,520 | 0 | 4 |
| District passer | 18,520 | 0 | 4 |

Both night presets yielded the same counts with rain lines hidden.
The two district roles use the same appearance. Maximum frame mean
was under 0.000004 byte. A distant passer sharing the outfit kept
its original material. Check hiding, leaving range, re-entry, day
restoration, slot removal and abort. The second probe checks the
actual visit draw order and outfit restoration after a walk and run.
No network latency, shadow coverage or GPU time is measured here.

## Walkers in Passy street shadow

Use the combined avenue and island manifest with district walkers.

```sh
node worlds/ville-paris/visit/route/check-cygnes-lamp-actors.mjs "$MANIFEST" --passy
```

At tick 42,300, refresh the [street projection](../algorithms/passy-sun.md)
once and hide the static scene for the eye. Search the street from
above and require nine rays towards the sun to agree across the
body at 12, 100 and 190 cm. The clear point was (−170, −0.65, −12)
and the shaded point (−172, −0.5, −21). Use the actual rigs with
injected district rows. Step the local animation and place each
rig at each point. Count red differences above five levels against
the unshadowed frame. Removing the moving source measures available
direct light. Enabling reception measures how much it blocks.

| Rig | Sunlit direct pixels | Sunlit blocked | Shaded direct pixels | Shaded blocked |
| --- | ---: | ---: | ---: | ---: |
| Local | 11,719 | 0 | 12,294 | 12,294 |
| District player | 10,638 | 0 | 10,639 | 10,639 |
| District passer | 10,638 | 0 | 10,639 | 10,639 |

Each isolated 512 square frame used four draws. The two initial
depth draws did not repeat. Require original materials, retained
pre-existing reception and cleanup on hiding, removal, manual
override and abort. The probe covers two placements in SwiftShader.
It does not measure continuous boundary motion or actor casting.

## Vehicles in Passy street shadow

Reuse the two placements and cached depth from the walker test.
Inject one stationary vehicle at a time through the detailed
road adapter with identity rotation and the centre 658 mm above
the sampled point. Keep the contact query absent and hide the
street after depth capture. Compare the red channel against
disabled reception and zero direct light, with the same five
level threshold. Require at least 1,000 direct pixels, at most
5% blocked in the open and at least 60% at the shaded centre.

In SwiftShader the lead lost 19,776 of 26,027 direct pixels at
the shaded centre. The seven follower colours lost 69.05% to
75.77%. The open controls lost zero. The nine placement rays
span the pedestrian body. A car extends beyond that volume.
These are coverage counts, not accuracy against a full car mask.

View slots 1 and 7 together from 19 m above the midpoint. Remove
slot 1 to move slot 7 to instance zero. Compositing the two
isolated frames over the empty frame reproduced every RGBA byte
of the pair. One or two followers took 14 eye draws. The original
two depth draws did not repeat. Fixed bridge lighting, municipal
traffic and moving vehicle casting are outside this comparison.

## Passy car projection

Continue the same combined run. Aim down from 13 m above the
clear placement shifted 2 m east and 55 cm north. Hide traffic
from colour rendering and leave the street visible. On an eight
pixel grid in the 512 square crop retain upward-facing street
samples where disabling the sun lowers red by more than five
levels. Trace from each street hit towards the sun against the
actual detailed lead meshes. Compare each ray with the same
threshold on the [projected shadow](../algorithms/passy-car-sun.md).

| Yaw in radians | Both | Miss | Extra | Intersection over union |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 605 | 1 | 7 | 98.69% |
| 1.15 | 547 | 0 | 14 | 97.50% |

Require at least 100 shared samples and 90% overlap. Put seven
followers beyond the crop to move the lead into row eight. Remove
slot three and check compaction. Replace the lead by follower
seven alone. All three controls matched the lead-only image byte
for byte. Emptying the queue restored the street. Eye draw count
stayed fixed and neither initial depth draw repeated.

These are two controlled orientations at 17:30 in SwiftShader.
The check excludes shaded ground, contact patches and vehicle
colour. It does not evaluate temporal aliasing or GPU time.

## Vehicle penumbra

On the same two crops replace only the [source samples](../algorithms/passy-car-sun.md#source-disc)
with the centre ray or the 112 cell centres inside a disc on a
12 × 12 grid. Sum absolute red byte errors against the grid.
Require less than half the centre-ray error with the eight samples.
The mesh overlap above uses the softened result. The centre ray
previously scored 99.02% and 97.68% at the same coverage threshold.

| Yaw | Centre error | Eight-ray error | Intermediate pixels | Uniform neighbourhoods |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 10,096 | 2,103 | 2,346 | 249,713 |
| 1.15 | 8,966 | 1,781 | 1,959 | 249,867 |

Intermediate pixels are more than one red level from both the
ambient and unobstructed values. An initial gate on individual
pixels where the centre and grid rounded to the same byte found
30 and 5 differences above one level. A single rounded value
cannot identify the interior. Check 5 × 5 neighbourhoods with
available direct light above five levels, the same binary centre
mask and equal grid and centre bytes throughout. No interior
sample differed by more than one level. Repeat paints and a
coincident follower reproduced all bytes. This reference tests
angular integration over the same proxy shapes.

## Walkers casting on Passy

The same `--passy` run then shows the street from above. Hide
the rigs after pose selection. Offset district actors by ±1.2 m
along Z from the clear point. At the same red threshold the local
walker darkened 10,352 pixels, the player 10,178 and the passer
10,099. Each retained its contribution in the local plus player
and player plus passer trials. Moving the local walker 0.8 m
along negative Z brightened 10,352 pixels and darkened 8,551.
Require over 99 pixels per contribution and at least 1,000 in
each direction on movement. All street controls used nine eye
draws with no additional depth pass. Removing all poses restored
the empty image byte for byte. With direct sunlight disabled the
pair changed no bytes. This checks movement at two endpoints,
without measuring silhouette error or GPU time.

## Low sun at Passy

Continue the same run at tick 43,200 (18:00). Aim straight down
five metres above a point 7.5 m east and 1.3 m north of the
moved walker on the street. Replace only the early exit for the
two controls. All 512 × 512 RGBA bytes matched evaluating every
segment. The expanded sphere recovered 10,970 pixels above the
five-level red threshold against the six metre cutoff. Require
at least 100. The angle change cost two depth draws once and
each view used nine eye draws.

Force complete direct occlusion wherever the segment loop would
run. Against the empty frame, the same threshold counted 23,639
pixels for the old cutoff, 92,578 for the new bound and 169,589
for the full loop. The new bound excluded 45.4% of these visible
candidates in this crop. This proxy misses unlit and low-contrast
fragments and gives no hardware timing or geometry error estimate.

## Shadows across the frame edge

At the same late angle place a district player and a passer in
turn at the local walker's last position. The municipal selector
without a sun rejects each. Sample each pose with a second camera
facing the rig and force it into the local slot as an independent
selection control. Hide the meshes after sampling. The [Passy
selector](../algorithms/passy-sun.md#offscreen-selection) matches
the forced image byte for byte with 15,720 darkened pixels per
actor, nine eye draws and no additional depth refresh.

Move the overhead camera from 25% to 100% of the displacement
between the passer and the late shadow crop in 12.5 point steps.
Two in-frame and five out-of-frame views matched forced admission
with 10,803 to 23,252 darkened pixels. Reject a downwind miss and
a source 36 m away. Place a second rig below the target to verify
that a farther in-frame actor ranks ahead of the offscreen one.
This tests selection with controlled poses at a fixed time.

## Passy shadow groups

The same `--passy` run compares four simultaneous footprints with
four isolated renders. No red channel differed by more than one
level from the minimum of the four. Removing each pose separately
brightened 10,352, 10,178, 10,099 and 8,642 pixels above the five
level threshold. Eye draws stayed at nine.

At the late angle admit eighteen district rigs in decreasing
distance order beside the local walker. Check the texture for
local priority followed by the nearest fifteen in order. With
no local walker put fifteen in-frame controls below the street
and the final offscreen caster at the previous foot placement.
The sixteenth row darkened 12,990 pixels and reproduced the
single-caster image byte for byte. Emptying the group restored
the empty image. Verify one texture disposal on abort. The probe
isolates selection and projection using injected poses. It does
not measure real crowd cost or sixteen distinct footprints.

## Passy joint transfers

The same run arranges sixteen rigs in a four by four grid at
18:00. Intercept WebGL texSubImage2D calls whose source is the
shared joint array. After each draw, force a full upload and
require identical RGBA bytes at 512 square. Count only the first
draw's joint transfers. All twelve comparisons passed in
SwiftShader. Each retained nine eye draws.

| Step | Frames | Bytes per frame |
| --- | ---: | ---: |
| Populate grid | 1 | 7,680 |
| Repeat, then move camera sideways 70 cm across a rank change | 2 | 0 |
| Substitute one rig, restore it, then rotate one rig | 3 | 480 |
| Rotate two rigs with selection between edits and a single draw | 1 | 7,680 |
| Translate alternating rigs ±7.5 cm along Z per step | 5 | 7,680 |

The five moving steps changed 22,551 to 40,111 red pixels by
more than five levels each. The trace used 55,200 bytes in ten
calls against 92,160 bytes in twelve forced uploads. This is a
controlled transfer comparison with manually moved rigs. It
does not measure frame time, normal gait or context restoration.

## Parapet lantern shadows

Use the [combined manifest](#island-retaining-wall) and a fresh output directory.

```sh
route=worlds/ville-paris/visit/route
node "$route/check-lamp-segments.mjs" "$MANIFEST"
node "$route/check-cygnes-lamp-actors.mjs" "$MANIFEST"
mkdir "$OUT"
node "$route/check-island-avatar.mjs" "$MANIFEST" "$OUT"
```

For [D-412](../algorithms/cygnes-lamp-shadows.md), compare 1,024
fragment distances against independent CPU minimisation along each
limb. Use a finite line for the light path. The initial ray reference
disagreed on parallel cases. Maximum absolute error in SwiftShader
was 6.95e-7 m against the finite reference (limit 1e-4 m). Visibility
was one outside the endpoints, zero with either blocker in the way
and one after clearing both.

Fit a district player and passer on the same flight. Check that the
sun selects the player and the lamps select both. Hide the bodies
after collecting each pose set to isolate the stone in one draw.
Adding the passer to the player darkened 21,212 pixels. Adding the
player to the passer darkened 24,413. Alone against empty stone the
player and passer darkened 30,828 and 27,819 respectively. Check the
active count down to zero.

In the live visit render a fixed local pose twice with the shadow
count disabled and restored. Require more than 100 pixels with red
decreasing by over five bytes in each comparison and equal draw
counts. Neither local frame had a red increase over one byte.

| Night preset | Darker pixels | Draws before and after |
| --- | ---: | ---: |
| Dry | 21,386 | 38 |
| Rain | 16,853 | 39 |

These counts measure the change from unobstructed lighting. Mesh
silhouette accuracy and hardware frame time remain open.

## Passy crossing views

Use the [combined manifest](#island-retaining-wall) and a fresh output directory.

```sh
route=worlds/ville-paris/visit/route
mkdir "$OUT"
node "$route/check-passy-signals.mjs" "$MANIFEST" "$OUT"
node "$route/check-passy-weather.mjs"
node "$route/check-passy-cover.mjs" "$MANIFEST"
```

D-413 compares the [standing figure](../algorithms/passy-signals.md)
against the rectangular lens layout. Isolate the avenue with its
actual street finishes in SwiftShader. Check that the front normals
point across the road and that all 40 remaining red vertices belong
to the surrounds. View each sign from 7.7 m away, 24 cm below the
lens centre. Save the first night view at vertical fields of 2.1
and 16 degrees as stop.png and crossing.png.

At 256 square, count pixels with red minus green above 100. Require
4,000–10,000 in the narrow view and 60–220 in the wider view. Test
the head, torso and legs against the same colour threshold. Require
absolute differences below 40 between the legs, below the head, in
two corners and on a side face seen from 40 cm away.

| Preset | Narrow view, both signs | Wider view, both signs |
| --- | ---: | ---: |
| Day | 7,229 / 7,260 | 146 / 148 |
| Rain | 7,243 / 7,264 | 148 / 148 |
| Night | 7,249 / 7,274 | 148 / 148 |
| Rain at night | 7,249 / 7,274 | 148 / 148 |

Minimum figure sample was 203 and maximum absolute dark sample
was 7. Day samples repeated after the cycle. Check one street draw
and restoration on abort. The attribute occupies 16,220 bytes.
The views measure contrast on isolated geometry. Occlusion from
other batches and hardware timing remain open.

## Passy crossing gate

D-414 combines the [regional arbitration](../algorithms/road-patrol-crossing.md)
with the [signal views](#passy-crossing-views). Supply the [combined manifest](#island-retaining-wall)
and a fresh output directory. Use an absolute output path for Cargo.

```sh
mkdir "$OUT"
PASSY_MANIFEST="$(realpath "$MANIFEST")" PASSY_SIGNAL_TRACE="$(realpath "$OUT")/gate.json" \
  cargo test -p osage-world-paris --test road_queue passy_signal -- --ignored --nocapture
node worlds/ville-paris/visit/route/check-passy-signals.mjs "$MANIFEST" "$OUT" "$OUT/gate.json"
```

Check the manifest and four input hashes. Replace the patrol list
in memory with one pedestrian between route targets 3 and 4 (11.4 m).
Use the avenue triangles for the dry chassis and the original walk
grid for the pedestrian. Author a single straight lane perpendicular
to the crossing, 1.8 m from the centre of the road. Protect a 6 m
length centred on the crossing and a half-width of 1.5 m plus the
walker radius. Observe all 1,020 steps at 60 Hz per run. Check the
patrol stays within one metre of its line and outside the protected
lane during an outstanding vehicle reservation.

Both runs reached 11.36 m. With 600 vehicle red steps, the returning
pedestrian occupied the lane for all 30 potential release steps of
the 120-step vehicle green. The car stayed behind the line. With
480 red steps it gained permission at 481, entered at 514 and
cleared at 644. A phase-only display would have invited walkers at
601. The gate reopened at 645, keeping stop for 44 more steps.

Replay the second run's changes against the same manifest in
SwiftShader. At 7.7 m with a five-degree vertical field, count pixels
with a red or green lead above 100. Require over 700 active pixels,
zero of the other colour, zero on the wrong half and one street draw.
The lower green figures gave 1,498 and 1,507 pixels at steps 1 and
645. Upper red figures gave 1,337 and 1,341 at step 481 under rain.
Explicitly clearing the input returned both to stop. Inspect walk.png
and hold.png. The regional test and browser run separately. The trial
excludes other lanes, live delivery, player compliance and GPU timing.

## Live Passy crossing

D-415 starts the [regional crossing](../modules/passy-drive.md)
on the [combined manifest](#island-retaining-wall). Give each
command a fresh directory under an existing output root.

```sh
cargo build -p osage-paris-server --bin paris-server
route=worlds/ville-paris/visit/route
node "$route/check-passy-live.mjs" target/debug/paris-server "$MANIFEST" "$OUT/sessions"
node "$route/check-passy-live.mjs" target/debug/paris-server "$MANIFEST" "$OUT/page" --page
```

The first probe joins two guest sessions on a local WebSocket. Compare
the first three changes with the [independent crossing trace](#passy-crossing-gate).
The first guest received walk at step 1, stop at 481 and walk at 645.
The second guest joined during that permission and received its original
step 645. Both then received stop at 1,081 and walk at 1,201. Require
over 7 m of X travel by a nearby patrol, over 20 m chassis displacement,
final speed below 0.05 m/s and final positions agreeing within 1 cm.
Close the gateway and check both listeners clear the car.

The second probe runs the normal page in SwiftShader, moving its
camera to 3.8 m from a signal at a 13 degree vertical field. Read
the colour buffer when the material permission changes. Count pixels
in the central strip with a channel lead over 100 in each lens.
Require over 100 of the active colour and under 20 of the other.
Check the last four states including the server shutdown. The first
night run measured 1,959 green pixels, 1,734 red, 1,959 green and
1,734 red after disconnect. Opposite counts were zero throughout.
The sweep leaves network latency, spatial re-entry and GPU time open.

## Rear light cues

Run the road view test and the combined manifest controls.

```sh
node worlds/ville-paris/visit/route/check-road-view.mjs
node worlds/ville-paris/visit/route/check-bridge-promenade.mjs "$MANIFEST"
node worlds/ville-paris/visit/route/check-cygnes-lamp-actors.mjs "$MANIFEST" --passy
```

The [slowing cue](../algorithms/passy-brake-lights.md) uses a
5 to 4.8 m/s change over six solver steps. Check active at 499 ms
and expired at 500 ms. Check municipal compaction, hysteresis,
replacement, mismatched identity and idle expiry. A duplicate
cannot relight an expired cue. In the 512 square SwiftShader
crop the separate lead and seventh follower each gained 612 red
pixels above five levels from behind, with zero changed front
bytes and 14 eye draws. Expiry restored every byte.

The local crossing exercise checks a 90 second wait and two
guided approaches. The three runs saw 308, 244 and 244 steps
with a speed reduction above 0.02 m/s outside parking. Wheel
height errors stayed under 4 mm.

D-778 adds a flat eight-car queue to the Paris world tests.
After 480 red steps the lead reports a hold. On step 481 it
releases while its follower still reports braking. Check positive,
zero, negative and nonfinite solver inputs and the two-byte
optional Boolean round trip for both values. Run check-shared.mjs
with the current descriptor and --require-braking, then with the
older D-747 descriptor without that flag. The simulated sessions
cover opposite commands, duplicate suppression and field absence.
The browser pixel control matches stationary hold with inferred
slowing and explicit release with idle despite falling speed.
The solver, simulated transport and rendering are separate tests.
They do not establish end-to-end live latency or human visibility.

## Passy convoy

D-416 uses the [combined manifest](#island-retaining-wall) and a
[regional queue](../modules/passy-drive.md). Supply fresh subdirectories
under an existing output root.

```sh
PASSY_MANIFEST="$(realpath "$MANIFEST")" cargo test -p osage-world-paris --test road_queue passy_convoy -- --ignored --nocapture
cargo build -p osage-paris-server --bin paris-server
route=worlds/ville-paris/visit/route
node "$route/check-road-view.mjs"
node "$route/check-passy-live.mjs" target/debug/paris-server "$MANIFEST" "$OUT/fleet" --convoy
node "$route/check-passy-live.mjs" target/debug/paris-server "$MANIFEST" "$OUT/street" --convoy --page
```

The first street frame exposed left-hand travel. Reverse the D-414
heading in both modes. Independently project each centre relative to
the middle of the crossing onto the measured forward vector crossed
with up. Require 1.8 m to the right within 10 cm throughout the run.

With a 780-step green the eighth rear remained in the exit at step
2,520. With the straight queue control's 960-step green and a
480-step red, measure the following rear clearances at 60 Hz.

| Cycle | End step | Rear clearances | Remaining |
| --- | ---: | --- | ---: |
| 1 | 1,440 | 644, 870, 1,096, 1,322 | 4 |
| 2 | 2,880 | 2,084, 2,310, 2,536, 2,775 | 0 |

Check each substep through 600 more parking steps. Minimum hull
gap was 1.976 m, minimum wheel load 2,272 N and peak inclination
0.916 degrees. All 32 wheels retained contact. The patrol reached
11.36 m without occupying the protected lane during a reservation.
All eight final speeds were under 0.05 m/s.

The two WebSocket guests saw the same eight identities. The late
guest received the decision made at step 481 and both received
steps 1,441, 1,921 and 2,881. Require all cars to travel over
55 m from the first guest's observation and final positions to agree
within 1 cm. Final centre spacings ranged from 6.085 to 6.093 m.
Closing the region removed all eight vehicles from both sessions.

In the full page wait for the dressed scene before capturing convoy.png.
The [instanced followers](../algorithms/passy-convoy.md) submitted
19 draws for seven vehicles. Seven independent copies of the 19-part
body would submit 133 with every part visible. The Node probe checks
geometry identity, seven colours, signed wheel motion, compaction,
re-entry and disposal. The page checks removal on disconnection.
Timing on hardware, competing lanes and continuous arrivals remain open.

## Compact hatchback

D-417, 2026-12-18. Use the same combined manifest and server as
[Passy convoy](#passy-convoy). Set BEFORE to a directory of D-416
front, side and rear PNGs or omit the last argument for a fresh capture.

```sh
route=worlds/ville-paris/visit/route
node "$route/check-road-view.mjs"
node "$route/check-road-body.mjs" "$MANIFEST" "$OUT/body" "$BEFORE"
node "$route/check-passy-live.mjs" target/debug/paris-server "$MANIFEST" "$OUT/page" --convoy --page
```

The [body](../algorithms/road-body.md) passed face area, footprint,
bonnet height, tyre clearance, glazing and roof checks. At 900 × 500
in SwiftShader, 78,543 front, 52,663 side and 56,653 rear pixels
changed above the summed RGB threshold of 45. Each view went from
19 calls and 724 triangles to 14 and 3,196. The live page counted
14 draws across seven followers. These counts measure visual change
and submission cost. They establish neither realism nor GPU speed.

## Road contact shadows

D-418, 2026-12-18. Repeat the two checks for road view and the live
convoy from [Compact hatchback](#compact-hatchback) in a fresh output
directory. The road test covers all four alpha peaks, a 10% grade,
heading, missing road, an elevated or inverted car, independent slot
removal and resource disposal.

In the SwiftShader page the [contact batch](../algorithms/road-contacts.md)
drew eight patches once. The seven followers still used 14 body calls.
Re-rendering the same frame with the batch hidden brightened 340 pixels
by more than 24 summed RGB levels. Disconnect cleared the patches.
This measures visible shading at the crossing camera only. GPU time
and appearance over discontinuous road surfaces remain unverified.

### Clipped contact shadows

D-419, 2026-12-18. Repeat the D-418 commands above. On the synthetic
road ending at X 0.85 m, the old grid had 22 nonzero samples beyond
the edge. The new rightmost vertex was within 0.1 mm of the edge.
With a 10% grade starting at Z 0.25 m, maximum vertex error relative
to the lifted receiver fell from 175 mm to below 0.1 mm. Both cases
exclude a second deck 0.5 m below. A dense 300-triangle receiver
drops its footprint without damaging the earlier follower.

Two live page captures at different traffic positions drew all eight
contacts in one call. They submitted 92 and 121 triangles respectively
(previously 1,920). The corresponding active buffer ranges are 5,520
and 7,260 bytes per update after allocation, up from 512 bytes of
instance matrices. Hiding the mesh brightened 344 and 730 pixels in
the respective paired frames. The test compares each frame to itself
with shading disabled. These measurements do not establish frame time.

## Passy clearance and stalled input

D-420 and D-421, 2026-12-18. Use the same combined S6 manifest and
local server as [Passy convoy](#passy-convoy). Give each page a new
output directory. The stall check needs POSIX process signals.

```sh
route=worlds/ville-paris/visit/route
PASSY_MANIFEST="$(realpath "$MANIFEST")" cargo test -p osage-world-paris --test road_queue passy_ -- --ignored --nocapture
node "$route/check-road-view.mjs"
node "$route/check-passy-live.mjs" target/debug/paris-server "$MANIFEST" "$OUT/clearance" --convoy --page
node "$route/check-passy-live.mjs" target/debug/paris-server "$MANIFEST" "$OUT/stall" --page --stall
```

Project the 0.20 m patrol disc into each car's horizontal frame.
Subtract the radius from its centre distance to a rectangle with
half width 0.98 m including mirrors and half length 2.05 m. Require
positive separation. The regional minimum was 0.5332 m over 3,480
steps with eight cars. For the page, use displayed passer roots near
the crossing and the lead and seven rendered part matrices. Require
at least four frames and a longitudinal overlap within 4 m laterally.
With the scenery loaded, the closest pair in 15 observed frames had
0.5360 m clearance at slot 3. See closest.png. Sampling varies with
page load. The proxy excludes limbs, gaps between browser frames and
human-controlled players.

The browser test pauses only its own server process with SIGSTOP
during a walking phase. The WebSocket stays open. Resume with SIGCONT
and finally disconnect. SwiftShader showed walk, stop, walk, stop with
1,959 green pixels or 1,734 red pixels and zero opposite pixels in
the measured region. The road view test checks the exact 1,000 ms
boundary, missing or mismatched ticks and the 480-step cap. These
checks concern displayed permission. Patrol priority remains regional.

## Animated Passy clearance

D-422, 2026-12-18. Run the road view and convoy page commands in
[Passy clearance](#passy-clearance-and-stalled-input). The hand
fixture moves a bone through the side panel while keeping the root
disc 0.52 m clear. It requires the [skin probe](../algorithms/passy-clearance.md)
to report zero there and positive separation from another car 9 m
away. The same check then runs with the follower as the near car.
An unreferenced vertex must have no effect.

On the combined manifest, a displayed actor had 9,310 referenced
vertices and 15,890 triangles. In one seven-frame run the minimum
whole-part bound was 0.4856 m. Refining vehicle triangles on those
same 56 pairs raised the bound to 0.5624 m. The probe took 700 ms
total. After sharing each transformed vehicle triangle across body
groups, another five-frame run yielded 0.5602 and 0.6313 m respectively
over 40 pairs. Minimum hand bounds were 0.8290 and 0.9266 m. The
left foot and bumper trim gave the smallest bound. Computation took
459.5 ms excluding image capture and extra rendering. Different
sampled poses preclude a controlled timing comparison.

The page writes skin.png for the lowest refined bound, detail.png
for a second camera on that pose and closest.png for the disc metric.
Require positive bounds for head, torso, both arms, hands, legs and
feet, and all sampled pairs. These are lower bounds at observed
instants. The expensive probe runs only in the injected test script.

## Passy intervals between poses

D-423, 2026-12-18. Use the same combined S6 manifest as the
[animated check](#animated-passy-clearance). Start with a new output
directory. The longer page mode requires an observed longitudinal
sign change relative to the passer for every car, including the lead.
Joining after the lead passes cannot certify a complete run.

```sh
route=worlds/ville-paris/visit/route
PASSY_MANIFEST="$(realpath "$MANIFEST")" cargo test -p osage-world-paris --test road_queue -- --include-ignored --nocapture
node "$route/check-road-view.mjs"
node "$route/check-passy-live.mjs" target/debug/paris-server "$MANIFEST" "$OUT/sweep" --convoy --page --sweep
```

The [interval probe](../algorithms/passy-clearance.md#consecutive-frames)
flagged a hand crossing between clear endpoints and a chassis turning
through the hand. It preserved more than 0.7 m separation during a
shared 5 m translation and found an interior minimum between 0.24 and
0.26 m at a front corner. A missing render breaks history.

The full loopback convoy run saw all eight centres pass the walker.
Forty observed poses produced 320 static comparisons and 312 interval
comparisons. The smallest static bound was 0.4684 m. The interval
minimum was 0.3931 m at slot 7 over 148.9 ms, including 0.038 mm
of rotation allowance. The longest interval was 5.94 s. The injected
probe spent 3.15 s on geometry. Linear skin paths over such long
intervals do not establish the true path of an animated limb.

The independent server test observed 3,480 steps. The D-420 patrol
disc and rectangle had 0.5332 m endpoint clearance and a lower bound
of 0.4841 m across 27,832 adjacent vehicle-step pairs. This run uses
the solver clock and simplified horizontal footprints. It does not
supply missing skin poses to the browser.

## Passy waiting stance

D-424, 2026-12-18. Use the same combined S6 manifest as the
[interval trial](#passy-intervals-between-poses). The full queue
audit sets the view before district culling and requests each draw
explicitly. A render-only camera override leaves shadow selection
at the original eye and gave zero nearby footprints.

```sh
route=worlds/ville-paris/visit/route
node "$route/check-passy-stance.mjs" "$MANIFEST"
node "$route/check-cygnes-legs.mjs" "$MANIFEST" 60 --district
node "$route/check-passy-live.mjs" target/debug/paris-server "$MANIFEST" "$OUT/stance" --convoy --page --sweep
```

The [waiting solver](../algorithms/passy-stance.md) uses contact
triangles extracted from the rendered avenue. The separate stance
test casts downward rays under each referenced dominant foot vertex
on two bodies at four stations and two headings. Idle gaps ranged
from −41.4 to +26.9 mm before fitting and +2.8 to +4.4 mm after.
Each pose kept two shadow centres 6 mm above the local surface within
1 mm and released the fit on a 4 cm step. The district stair regression
also passed at 60 Hz.

The live check writes stance.json. Compare the lowest world vertex
of each displayed foot group to the triangle directly underneath it.
The baseline penetrated 17.8 mm at one waiting line. Require less
than 15 mm absolute gap on both feet after 500 ms with root motion
below 1 mm per coordinate per observation. Of 80 observations, all
43 settled samples had two shadows and the maximum absolute gap
was 3.01 mm or less. All eight cars passed with a positive interval
bound across 632 comparisons. The live sample does not check every
sole edge or impose a contact constraint on swinging feet.

## Passy stops and restarts

D-425, 2026-12-18. Repeat the [waiting stance](#passy-waiting-stance)
and full eight-car interval commands. Also run both samplers on the
combined manifest.

```sh
route=worlds/ville-paris/visit/route
node "$route/check-passy-stance.mjs" "$MANIFEST" --motion
node "$route/check-passy-stance.mjs" "$MANIFEST" --motion --direct
```

At 30 Hz use both models, both directions, four approach lengths,
1.4 m/s travel and 21 stopped samples. Compare the first frame of
each change to the preceding frame. Also check the entire stop and
the first nine restart samples. Measure slip only for the same shoe
vertex within 12 mm of paving in both samples. Report maximum
single-frame travel in millimetres over the sixteen trials.

| Metric | D-424 | D-425 mixer | D-425 direct |
| --- | ---: | ---: | ---: |
| Ankle at clip change | 471.6 | 32.7 | 32.7 |
| Wrist at clip change | 464.8 | 76.7 | 76.7 |
| Ankle over whole window | 471.6 | 167.5 | 167.5 |
| Horizontal sole slip | 404.3 | 11.8 | 11.8 |
| Maximum penetration | 35.7 | 0 | 0 |
| Maximum absolute gap in final four idle frames | 3.0 | 3.0 | 3.0 |

The live convoy run yielded 87 poses, 48 settled observations with
both footprints, and 688 interval checks. The minimum interpolated
clearance bound was 0.395 m. The [blend](../algorithms/passy-stance.md)
adds three pose buffers and runs the shoe solve during walking too.
These figures describe geometry at the stated cadence. They do not
establish subjective realism or a hardware frame budget.

## Passy lateral support

Repeat the [motion checks](#passy-stops-and-restarts) with both
samplers. During the 21 stopped frames per trial, project skinned
sole vertices within 12 mm of the paving onto the lateral axis.
When only one shoe touches, measure the distance of the pelvis
outside that interval, zero inside. Count frames without support
separately. Keep the existing penetration and slip checks.

Both samplers yielded 208 single-support frames and zero unsupported
frames across 16 trials each. D-426 reduced mean error from 117.9
to 89.9 mm (23.8%, target 15%) and peak error from 258.9 to 239.7 mm.
Peak pelvis travel per frame rose from 26.3 to 29.1 mm at 30 Hz.
Peak slip stayed at 11.8 mm and final gap at 3.0 mm. The runtime
adds two lateral projections and smoothstep weights per braking
frame. The large residual offset limits the claim to an improvement
in visual alignment. This test measures neither forces nor balance
of the full body.

The live convoy check failed on a 20-frame run under concurrent
build and browser load. The interval ending at frame 14 spanned
2.25 s and yielded a zero lower bound despite positive sampled
clearance. A repeat with unchanged thresholds passed all eight
cars over 440 intervals (56 frames, minimum bound 395 mm).
Separation across sparse updates remains unresolved.

## Local waypoint camera

Run check-passy-access.mjs and check-island-avatar.mjs with the
combined island manifest. D-481 compares the heading at each return
stop with the next path segment and checks for a forward arrow.
The guide has no bearing after completion. The combined walk
covered 2091.22 m over 89,717 steps.

In the browser, drag the view 145 pixels across and 75 pixels down.
Check that both angles change. Restore the [view](../modules/grenelle-walk-camera.md)
with C and repeat using the button. Both inputs returned the
island opening yaw and pitch to within 0.00001 radians, preserving
the actor position, distance display and keyboard focus. The trial
checks a stationary walker. Held movement can change direction
when the view turns.

## Cygnes bark

Run `check-cygnes-verge.mjs MANIFEST` then
`check-island-avatar.mjs MANIFEST OUTPUT_DIRECTORY` from the route
directory on the combined island and Passy pin. The first checks
the colour partition on the source geometry, material sharing,
restoration and disposal. On 2026-12-18 all 6,667 wood and 13,476
leaf triangles had a constant classification across their vertices.

The second renders the opening twice in the same JavaScript task,
first with plain Three material clones and then with the
[bark shader](../algorithms/cygnes-bark.md). At 1045 × 602 the
red channel changed by more than five levels at 42,383 pixels.
Both frames submitted 41 draws and 209,889 triangles. The centre
580 columns starting at x = 220 had no differences above 2%
in the captured pair. The comparison measures visible coverage,
not realism, GPU time or leaf coverage outside the opening view.

## Cygnes photo walk

On the combined pin, run `check-passy-access.mjs MANIFEST`
from the route directory. Reject early or duplicate shots, hold
the bridge and shop stops, and cancel at the bridge without
losing the next direction. In the 2026-12-18 replay the same
89,717 controller steps that verified the ordinary 2,091.22 m
circuit also drove the [photo walk](../modules/cygnes-photo-trip.md)
from its island start on the return leg. First eligible positions
were at 0, 99.78 and 372.39 m of that walk. The ordinary guide
and the photo guide both finished.

Run `check-island-avatar.mjs MANIFEST OUTPUT_DIRECTORY` for the
browser interaction. Two P events before the next render produced
one island picture at 624 × 360 with 211 sampled red levels.
Cancel and use the button to start again. The browser test covers
the first picture. The later stops are checked by the controller
replay without a framebuffer. Neither test judges composition.

## Guided photo stops

Run `check-passy-access.mjs MANIFEST` against the combined pin.
On 2026-12-18, starting turned away at yaw π, the local
[photo guide](../modules/cygnes-photo-trip.md) reached the bridge
at 100.39 m in 63.18 s of simulation and the shops at 369.88 m
in 232.50 s total, excluding time to take pictures. The largest
turn was 2° per tick to floating point precision. Check support
and clearance on every moving and turning tick. A fixed pose
times out and an inactive or completed album gives no input.
The ordinary replay still covers 2,091.22 m. Differences in
distance reflect corner acceptance and the two stop radii.

Run `check-photo-walk.mjs MANIFEST OUTPUT_DIRECTORY` and repeat
with `personnage` as the third argument. The browser test drives
the photo and follow buttons, interrupts with Escape, resumes
and checks stationary distance at both arrivals. It keeps all
simulation steps, advances the frame clock by 150 ms and skips
WebGL draws between pictures. Compare the three canvas contents,
labels and completion message. This does not measure live frame
time, visual smoothness or reaction to unscripted obstacles.

Both browser views recorded 100 m and 370 m at the two stops
and completed three distinct images. All three trailing shots
reported a visible actor with Idle_Loop. Activate the isolated
tab before exercising focus loss. Without this step the blur
trial and the following Escape trial failed in headless Chrome.
With the active tab the stop button, canvas blur and Escape each
restored the follow button and held the displayed distance for
six frames in both views. The counter rounds to whole metres.

## Bir-Hakeim railing

On the combined arch pin run `check-cygnes-verge.mjs MANIFEST`
and `check-road-finish.mjs MANIFEST`. The [railing](../modules/cygnes-girders.md#bir-hakeim-railing)
adds 19,200 triangles. Check all 38,400 instance vertices against
the original 15 cm handrail width and the piecewise sloped top,
and each member against the 4 m opening. Both sides span 260.32 m.
An initial constant height bound missed the rise at the far end.

The road probe initially reported 23 draws against 21. Sampling
immediately after the road finish and again after dressing with
the long batches hidden gave 21 each. Rendering the complete
scene submitted the limestone coping and railing once each in
this crop. Both passed sphere culling. Green mean and spread
stayed at 101.52 and 16.76. Check the original road budget,
the extra objects by draw callback, dry restoration after rain
and the release of each batch, material and geometry.

At the bridge stop in `check-photo-walk.mjs MANIFEST OUTPUT_DIRECTORY`,
render twice at the same pose with the lattice hidden and visible.
In first person at 684 × 452 the red value changed by more than
five at 7,189 pixels. One additional draw submitted all 19,200
triangles. This comparison shares the static shadow map. It
measures direct coverage and main-pass submissions, not shadow
cost or hardware frame time.

## Paved bridge walk

On the combined arch pin run `check-passy-access.mjs MANIFEST`
and `check-photo-walk.mjs MANIFEST OUTPUT_DIRECTORY personnage`.
D-486 retains the ordinary circuit and moves the [island start](../modules/cygnes-photo-trip.md#paved-island-start)
away from the +8.46 m vehicle spawn axis. The first transverse
crossing adds a corner. The guided capsule reached the bridge
at 116.90 m and the shop at 387.14 m after 243.33 simulated
seconds starting at yaw π. On the road between stations −122
and the bridge photo stop, then back towards station −252,
9,828 controller samples stayed between +10.53 and +10.97 m.
Exclude the approach on the island and the transverse crossings.
The return replay used 9,941 manual controller steps and finished.
The local trial has no moving traffic and establishes no right
of way. The browser displayed 117 m and 387 m with the avatar.

Run `check-road-finish.mjs MANIFEST`. After each camera move let
the rain reflection refresh, then compare the same 256 square
crop at station −150 with and without the [walk finish](../modules/grenelle-road-finish.md#paved-deck-edges).
Red changed by over five levels on 60,346 and 60,148 pixels
at −11 and +11 m dry, and 58,827 and 58,307 in rain. Both
+8.46 m controls had zero such changes. Draw and triangle
counts stayed equal. The added shader work has no GPU timing here.

## Local bridge promenade

On the combined paved pin, run `check-bridge-promenade.mjs MANIFEST`
from the route directory and `check-passer-scope.mjs`. Five stationary
observers on the sidewalk centre each sample 11,500 ticks. A sixth
occupies a lane for 185 seconds and steps aside. The approaching
pedestrian waits 95 cm away, then covers over 1.27 m in one second.
Check position deltas against the 1.28 m/s limit and facing. Compare
root height with an independent Three ray every 43 samples. Clear
the scope after each sequence.

On 2026-12-18 the [closed path](../algorithms/bridge-promenade.md)
produced 210,104 nearby poses from ten actors. The unobstructed
peak was four. Lateral stations ranged from 10.32 to 11.58 m.
The closest sampled pair of nearby centres was 1.25 m apart.
The ray height discrepancy was under 0.001 mm. This measures
the root, not animated feet, and excludes player collisions.

Run `check-photo-walk.mjs MANIFEST OUTPUT_DIRECTORY personnage`
and repeat without the final argument. At the second stop,
compare the same frame with and without the nearby actors and
their contact shadow batch. In the trailing view four actors
were present and three contact shadows submitted. Red changed
by more than five levels at 1,015 pixels. The extra cost was
nine draws and 12,562 triangles in that view. With the player
still, four roots travelled over 65 cm and their left thigh
rotations changed over 0.6 simulated seconds. Disable the
checkbox and verify removal before continuing to the shop.
The [Passy stance](../algorithms/passy-stance.md) shares the
horizontal triangle lookup. Repeat `check-passy-stance.mjs MANIFEST`
after changing it.

In first person the same check recorded 1,437 changed pixels,
nine added draws and 23,628 triangles. Distance and the available
detail tier affect submitted geometry. The browser test skips
intermediate renders and gives no frame time.

### Visitor contact on the bridge

The same promenade trial now drives the actual terrain controller.
Run towards the first of a stopped queue at 4 m/s, check that the
visitor stops within 52 cm and can sidestep and pass by over 3 m.
Repeat the blocked input with an unloaded model and three metres
below the deck. Both inputs must pass through unchanged.

With all nearby actors loaded, the two guided runs starting at
crowd ticks 0 and 380 reached all three photo stops in 14,600 and
14,602 visitor ticks. Across the queue and guided runs the minimum
sampled horizontal separation on the same level was 0.510 m.
The check measures simulated centres after terrain resolution.
It cannot establish clearance between animated limbs.

### Local shoe contact

Run `check-photo-walk.mjs MANIFEST OUTPUT_DIRECTORY personnage`.
At the three stops render twice within a single browser task,
toggling only the local shoe batch. The fixed views recorded 493,
261 and 175 pixels with red differences above five levels, in
travel order. Each showed two footprints for one extra draw and
96 triangles. The four moving bridge actors retained their separate
shadow batch. The full route reached the album at 387 m.
These pixel counts establish a visible contribution at the three
poses. They do not measure foot sliding or frame time.

Run `check-island-avatar.mjs MANIFEST OUTPUT_DIRECTORY` to check
the contact batch disappears when leaving the trailing camera.

For the flat branch, run `node worlds/ville-paris/visit/route/check-shoe-contacts.mjs`.
The synthetic rig checks the measured support height, 115 mm and
57.5 mm radii, loss of one footprint when its shoe lifts, missing
floor, close camera and removal of both objects on abort.

## Island crossing

On the combined paved pin, run `check-road-finish.mjs MANIFEST`
and `check-passy-access.mjs MANIFEST` in the route directory.
The first centres an orthographic 24 × 6 m view at station
−123.13 m and compares the [road paint](../modules/grenelle-road-finish.md#island-crossing)
against a copy with the crossing moved outside the crop.
The 256 × 256 test checks the interior of each gap, the pavements
and the road beyond the ends, allowing for the pixel footprint.

On 2026-12-18 all 22 bars were detected in every preset. In a
20 cm strip around the guide line the red channel rose by more
than five levels at 994 pixels by day and 992 each in rain,
direct sunlight and sunset. No protected pixel changed by more
than five red levels. Draw and triangle counts matched within each
pair. The test does not measure GPU time or distant flicker.

The second check traversed the interior of all 22 stripes at
60 Hz. The largest longitudinal deviation from the crossing
centre on the road was 0.367 m, leaving over 1.13 m beyond
the visitor radius. The photo guide completed 387.14 m.
This checks the static controller path without traffic.

## Island traffic

Run `check-bridge-promenade.mjs MANIFEST` on the combined pin.
Hold the visitor on the [crossing](../algorithms/island-traffic.md)
for a 90 second trial. The car stopped at 117.13 m. A direct run
towards the bumper was constrained at 2.43 m from the centre.
A lower-level input remained unchanged. After release the visitor
returned at 4 m/s and the car stopped again before station 121 m.
The downstream run finished at 210 m. The two crowd offsets still
completed both guided legs in 14,600 and 14,602 steps.

Every tenth tick compare each wheel centre against an independent
vertical ray through the road mesh. The largest radius error was
3.65 mm across the three trials. Wheel phase matched travel and
one contact patch was present. Check removal of all objects on
teardown. This samples the four wheels on the current deck and
does not exercise suspension or impact response.

Run `check-photo-walk.mjs MANIFEST OUTPUT_DIRECTORY` with and
without a final `personnage` argument. In both views the car
stayed within 15 mm of 32.13 m travel for 54 sampled frames and
completed 125 m before the first leg ended. On the tenth held
frame compare the same camera with the car and contact patch
hidden and shown. Red changed by more than five levels at 10,777
pixels in first person and 8,604 in the trailing view. The first
person sample added 13 draws and 2,866 triangles. Both views
reached the three-photo album. This replay advances the simulation
in batches and does not measure frame rate.

Run `check-road-view.mjs` separately to cover regional observer
gating, camera collision, disposal and all seven convoy slots.

## Upstream planting

Run `check-cygnes-verge.mjs MANIFEST` on the combined arch pin.
An independent vertical ray against the Eiffel bank confirmed
58 trunk bases within 1 mm. The minimum successive separation
was 11.599 m. All three card layers used slot zero. Repeating
the placement gave the same transforms. Run `check-road-finish.mjs
MANIFEST` for preset changes and release of the geometry.

Run `check-photo-walk.mjs MANIFEST OUTPUT_DIRECTORY personnage`
and repeat with `--sunset` instead of `personnage`. At the held
car frame render the same view with the trees, without the trees,
then without the tower. Compare pixels where red differs by more
than five levels in each pair. The trailing view in sun measured
2,837 tree pixels and 3,892 tower pixels. First person under low
sun measured 2,281 and 4,707 respectively. Both intersections
were empty. Both comparisons added one draw and 348 triangles.
The tests leave other camera positions and GPU time unmeasured.

## Upstream weather

Run `check-road-finish.mjs MANIFEST` on the combined arch pin.
Open in day mode. Require a later installation of the bank
without constructing the moving solar grove. In the 256 × 256
orthographic view across the river, hide falling drops and
compare with and without the trees at each change. Count red
differences over five levels. The sequence on 2026-12-18 was
3,708 pixels in day, 3,745 in sun, 3,654 in rain, 3,745 each in
sunset, night and night rain, then 3,708 again in day.

The planting added one submission to each sampled colour view.
The same mesh and atlas persisted. Both solar presets referenced
that atlas from the island ground material. The bank never cast
a shadow and teardown released its geometry and atlas once.
This measures neither GPU time nor the initial delay until the
first planted frame.

Run `check-cygnes-verge.mjs MANIFEST` for the worker boundary.
Check one delivery, cancellation by an early synchronous consumer,
fallback after failure and abort before the fallback task runs.
