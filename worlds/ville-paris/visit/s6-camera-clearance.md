<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Eye and near-plane clearance on the S6 walk

The Q18 camera criterion follows the registered route into the mapped Grenelle courtyard, across the Seine to Passy and back. The loop begins on the road, reaches the court through the authored passage, returns to the original start, crosses to the published Passy checkpoint, then walks back. All waypoints must be reached to within 18 mm. The bollard is detached throughout and the door stays closed. [City quality criteria](../../../design/07-city-scale-quality.md)

The default oracle calls the ordinary visit's Rapier controller and shared bollard movement kernel at 60 Hz, without server corrections. It places the eye 1.65 m above each resulting foot position. The independent `registered-grid` mode follows the published horizontal itinerary at the same maximum walking speed, using interpolated regional grid heights. Each mode compares the structural and dressed manifests and requires identical contact shapes and identical eye coordinates within that pair. The saved trajectory digest hashes the three little-endian binary64 coordinates of every eye in order. [Runner](../check-s6-camera.py) · [Geometry check](route/check-s6-camera.mjs)

## What the distance guarantees

The checker reconstructs the world coordinates of the active indexed visual geometry and measures its triangles separately from the collision triangles. It also checks the closed door frame and leaf, and the detached bollard model. The roof surrounding the mapped courtyard hole, the passage walls and ceiling, the courtyard floor and the decorative façade each have their own result. An unobstructed ray from the initial eye to the sky establishes an exterior starting point. For each group, the receipt identifies the triangle, the closest eye sample, the nearest point on the surface and the route leg.

If the shortest sampled distance is `d` and the longest step has length `s`, the whole piecewise-linear path stays at least `d − s/2` from the surface. Every point between samples is within half a step of an endpoint. At a 64° vertical field of view, 0.10 m near plane and 16:9 viewport, all four near-plane corners are within 0.162004 m of the eye. Subtracting this enclosing radius covers every yaw and pitch along the path. A negative control closes the actual entrance with two triangles from its jambs up to the lintel while preserving the recorded eye path. It requires a segment intersection on both the outward and return legs.

## Paired result

| Eye trajectory | Eye samples | Length | Largest step | Structural surface clearance | Dressed surface clearance | Dressed margin beyond near plane |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Visit physics | 28,402 | 658.701 m | 26.58 mm | 0.9830 m | 0.9528 m | 0.7908 m |
| Regional grid centreline | 28,199 | 657.960 m | 23.34 mm | 0.9869 m | 0.9546 m | 0.7926 m |

Distances in the last three columns are the continuous lower bounds rounded to four decimals. The two physics runs produced the same trajectory digest `d8725868f01b838c3e9448f9e598576ff0233421c00d7cd8134cd388764c88c4`. The minimum on the dressed scene was the porte-cochère trim among 16,152 extra visual triangles. Both versions have the same 5,688 physical triangles. The physics trajectory cleared the passage ceiling by 1.0839 m, the courtyard floor by 1.6368 m and the roof ring by 22.1136 m. Sealing the entrance cut segments 5,001 and 6,106. Ground-support rays hit throughout, including 47 steps when the controller's grounded flag was false.

An earlier uncorrected controller stopped on a diagonal between two coplanar bridge triangles roughly 95 m short of Passy. A first tangent-only correction reached Passy and stalled on the return. These failures are reproducible with the corresponding walker revisions. The supported sweep used for the table reached Passy at (−55.7525, −102.0187) and returned to (52.6363, 66.0605). Clearance covers static world geometry, the registered path and the specified optics. Freely steered detours, moving actors, client reconciliation offsets, different aspect ratios and hardware frame times require separate measurements.

## Reproduce locally

Use the installed Node dependencies, the built visit movement Wasm and the two content-addressed manifests. Set `--node-modules` or `--wasm` for artifacts in another checkout. The grid-only run does not load the movement Wasm.

```sh
out=bench/out/agent-roadmap/grenelle-two-client
plain="$out/courtyard-open/manifests/ceb4c0747cd7c4928fce5eaf9f7bbeef6a868c6e79d8aab6c59bcaa82091fac5.json"
dressed="$out/courtyard-dressed/manifests/a71b45c200ba6287e36a6c254e7257483d7af8ac3b02f0021fb88309798594b6.json"
oracle=worlds/ville-paris/check-s6-camera.py
for mode in physical registered-grid; do
  python3 "$oracle" "$plain" "$out/geometry/$mode-plain.json" --path-mode "$mode" &&
  python3 "$oracle" "$dressed" "$out/geometry/$mode-dressed.json" --path-mode "$mode" \
    --reference "$out/geometry/$mode-plain.json" || exit 1
done
```
