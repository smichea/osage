<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Eye and near-plane clearance on the S6 walk

The Q18 camera criterion follows the registered route into the mapped Grenelle courtyard, across the Seine to Passy and back. The loop begins on the road, reaches the court through the authored passage, returns to the original start, crosses to the published Passy checkpoint, then walks back. All waypoints must be reached to within 18 mm. The bollard is detached throughout and the door stays closed. [City quality criteria](../../../design/07-city-scale-quality.md)

The default oracle calls the ordinary visit's Rapier controller and shared bollard movement kernel at 60 Hz, without server corrections. It calls the same camera code as the visit, starting from an anchor 1.65 m above each displayed foot position. The independent `registered-grid` mode follows the published horizontal itinerary at the same maximum walking speed, using interpolated regional grid heights. Each mode compares the structural and dressed manifests and requires identical contact shapes and identical eye coordinates within that pair. The saved trajectory digest hashes the three little-endian binary64 coordinates of every eye in order. [Runner](../check-s6-camera.py) · [Geometry check](route/check-s6-camera.mjs)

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

## Trailing view

Select “Caméra en retrait” to follow from behind. The test aims along each leg with zero pitch. Waypoint admission uses the feet in both modes. The independent geometry checks use the actual camera output. Both scenes produced the same trajectory for each mode. The first-person physical digest stayed unchanged.

| Trailing camera | Samples | Eye path | Largest step | Continuous clearance | Margin beyond near plane |
| --- | ---: | ---: | ---: | ---: | ---: |
| Visit physics | 28,402 | 665.524 m | 46.67 mm | 0.2713 m | 0.1093 m |
| Regional grid centreline | 28,199 | 665.452 m | 46.67 mm | 0.2631 m | 0.1011 m |

The passage walls limit both trajectories. Sealing the opening still detects both crossings. Separately, the mapped door test sends a 1.8 m correction through the panel at eye height. The eye stops about 0.2225 m from the closed panel centre plane in both directions. The open panel admits the full correction. These door results use the acoustic manifest, separate from the two static route scenes.

## Native camera replay

The optional [native runner](../../paris/world/examples/trace_walk_camera.rs) takes the same 60 Hz anchors and headings as the browser. The production Rust camera casts against the contact triangles, closed door and detached post. The geometry checker independently measures the returned eye positions against all indexed surfaces. Require the largest native and browser separation to stay below one millimetre, the scene sweep skin. Use the same 16:9, 64 degree, 10 cm near-plane test volume for both implementations. The interactive native lens defaults to 70 degrees and a 5 cm near distance.

| View | Anchor source | Largest browser difference | Dressed margin beyond near plane |
| --- | --- | ---: | ---: |
| First person | Visit physics | 0.010 mm | 0.7908 m |
| First person | Regional grid | 0.018 mm | 0.7926 m |
| Trailing | Visit physics | 0.106 mm | 0.1093 m |
| Trailing | Regional grid | 0.069 mm | 0.1011 m |

Differences are rounded up to the nearest micrometre. Each native replay matched its structural and dressed trajectory hashes and detected both sealed-portal crossings. The replay exercises the native solver off screen. It does not load the native client's street assets or test live scene placement.

## Reproduce locally

Use the installed Node dependencies, the built visit movement Wasm and the two content-addressed manifests. Set `--node-modules` or `--wasm` for artifacts in another checkout. The grid-only run does not load the movement Wasm.

```sh
out=bench/out/agent-roadmap/grenelle-two-client
plain="$out/courtyard-open/manifests/ceb4c0747cd7c4928fce5eaf9f7bbeef6a868c6e79d8aab6c59bcaa82091fac5.json"
dressed="$out/courtyard-dressed/manifests/a71b45c200ba6287e36a6c254e7257483d7af8ac3b02f0021fb88309798594b6.json"
oracle=worlds/ville-paris/check-s6-camera.py
for camera in eyes follow; do
  for mode in physical registered-grid; do
    prefix="$out/geometry/$camera-$mode"
    python3 "$oracle" "$plain" "$prefix-plain.json" --path-mode "$mode" --camera "$camera" &&
    python3 "$oracle" "$dressed" "$prefix-dressed.json" --path-mode "$mode" --camera "$camera" \
      --reference "$prefix-plain.json" || exit 1
  done
done
route=worlds/ville-paris/visit/route
node "$route/check-walk-camera.mjs"
node "$route/check-door-motion.mjs" bench/out/agent-roadmap/grenelle-door-acoustics/store/manifests/657aec*.json \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
```


To repeat with the native trajectory, build the executable and pass it to both members of each pair. Use distinct receipts so the browser runs remain available for comparison.

```sh
cargo build --offline --release -p osage-world-paris --example trace_walk_camera
native=target/release/examples/trace_walk_camera
for camera in eyes follow; do
  for mode in physical registered-grid; do
    prefix="$out/geometry/native-$camera-$mode"
    python3 "$oracle" "$plain" "$prefix-plain.json" --path-mode "$mode" --camera "$camera" --native-camera "$native" &&
    python3 "$oracle" "$dressed" "$prefix-dressed.json" --path-mode "$mode" --camera "$camera" --native-camera "$native" \
      --reference "$prefix-plain.json" || exit 1
  done
done
```

## Archived position comparison

For D-818 use the combined city instead of the earlier courtyard
dressing. After setting `plain` and `oracle` above, set these paths
before running either loop.

```bash
S6=bench/out/agent-roadmap/s6-city
dressed="$S6/combined/manifests/e82a87d23fe63bd8eef94e6e8d502b4b4f13c8b68075eec4aa17cf33ac33c1c0.json"
out=bench/out/agent-roadmap/s6-traces
```

Add `--trace` to each browser and native camera command above.
Skip the registered-grid follow combination for this comparison.
Keep each report with its adjacent `.json.xyz` file of little-endian
binary64 x, y, z coordinates. Use the same manifests and live and
view directories as in the [S6 evidence card](../../../knowledge/oracles/paris-s6-evidence.md).
The following Bash command compares the profiles in order.

```bash
g="$out/geometry"
python3 tools/attest-city.py s6 \
  --plain "$plain" "$S6/plain-live" "$S6/views-plain" "$g"/{eyes-physical,follow-physical,eyes-registered-grid}-plain.json \
  --dressed "$dressed" "$S6/city-replay" "$S6/views-city" "$g"/{eyes-physical,follow-physical,eyes-registered-grid}-dressed.json \
  --native-plain "$g"/native-{eyes-physical,follow-physical,eyes-registered-grid}-plain.json \
  --native-dressed "$g"/native-{eyes-physical,follow-physical,eyes-registered-grid}-dressed.json
```

D-818 measured the same peaks on each variant, with zero-based indices.

| Profile | Samples per variant | Peak separation (mm) | Sample |
| --- | ---: | ---: | ---: |
| Physical eyes | 28,402 | 0.00925 | 5751 |
| Physical follow | 28,402 | 0.10595 | 4884 |
| Grid eyes | 28,199 | 0.01715 | 5702 |

All nine S6 checks passed. The position comparison runs the browser
camera code under Node. It measures neither native rendering nor
the behaviour of two independently driven players.

## Local footstep comparison

The traced browser `eyes-physical` commands also write a `.feet`
file beside each report. Keep it with the JSON and the `.xyz`
file. Use the same combined visit paths as above. From the
repository root, create a separate pair with the road and
courtyard support bindings.

```bash
sound=target/wasm32-unknown-unknown/release/osage_sound_web.wasm
tagger=worlds/ville-paris/bundle-footstep-materials.py
tag_plain=$(python3 "$tagger" "$plain" "$out/material-plain") || exit 1
tag_dressed=$(python3 "$tagger" "$dressed" "$out/material-dressed") || exit 1
python3 "$oracle" "$tag_plain" "$g/tagged-plain.json" --trace || exit 1
python3 "$oracle" "$tag_dressed" "$g/tagged-dressed.json" --trace \
  --reference "$g/tagged-plain.json" || exit 1
python3 tools/attest-city.py s6 \
  --plain "$plain" "$S6/plain-live" "$S6/views-plain" "$g"/{eyes-physical,follow-physical,eyes-registered-grid}-plain.json \
  --dressed "$dressed" "$S6/city-replay" "$S6/views-city" "$g"/{eyes-physical,follow-physical,eyes-registered-grid}-dressed.json \
  --native-plain "$g"/native-{eyes-physical,follow-physical,eyes-registered-grid}-plain.json \
  --native-dressed "$g"/native-{eyes-physical,follow-physical,eyes-registered-grid}-dressed.json \
  --sound-wasm "$sound" \
  --material-test "$tag_plain" "$g/tagged-plain.json" "$tag_dressed" "$g/tagged-dressed.json"
```

The [local replay](../../../knowledge/oracles/paris-s6-footsteps.md)
runs without audio hardware. The comparison requires the archived
control to use the asphalt fallback. For a pair that already
declares paving, omit `--material-test` and keep `--sound-wasm`.
