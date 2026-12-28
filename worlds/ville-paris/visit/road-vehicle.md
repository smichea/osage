<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# A regional road vehicle on the Grenelle bridge

The optional `roadVehicle` visit role places a chassis five metres along the first straight route segment. The original route, contact triangles, walker grid and patrols retain their content hashes. The loader verifies the role and the collision file and requires all four wheel rays to hit the named `collider/road` at admission. The cook checks that the departure lies on the documented bridge centreline and orients local +Z from the last IGN vertex toward the first, following the light-vehicle direction on that feature. The archived WFS response is included for offline cooking. Individual lanes and turns at the junctions still require their own observations. [Deck feature](reference/deck-road.geojson) · [Source and licence](reference/deck-road.geojson.license)

```sh
python3 worlds/ville-paris/bundle-road-vehicle.py "$ORIGINAL_MANIFEST" "$STORE" --surface dry-asphalt
cargo run -p osage-paris-server --bin paris-server -- --visit-manifest "$VEHICLE_MANIFEST" \
    --content-url http://127.0.0.1:8000/ --visit-fixed-walk --visit-road-vehicle
```

Enable the driver on one designated region. That process allocates one entity ID at startup and publishes a reliable `paris.road_vehicle/1` containing the authored key, plus the ordinary volatile `osage.transform/1` of the chassis. Its local +Z axis points forwards. The fixed walker schedule advances the chassis twice per region tick. The default pilot holds the brake for one second, commands 45% throttle for two seconds, then holds the brake. A measured pose therefore comes from the four contacts and the rigid-body solver. The option adds neither a player controller nor a pedestrian component. With spatial interest, the vehicle has nearby reach and supplies no interest anchor.

Readers on that region can track the same network ID through the drive. Each region that independently enables the flag would create its own simulation, even when both use the same authored key. Cross-region vehicle ownership, crash recovery and restoring the same ID after restarting the driver are outside this trial. The chassis collides with the declared road, numbered building meshes and the optional [island arch](../../../knowledge/oracles/grenelle-road-braking.md#public-pilot-at-a-pier). Vehicle-to-pedestrian collision and avoidance are separate work.

To compare the normal and augmented visits, point the SDK test to both immutable manifests. With no variables it uses a flat synthetic road for CI.

```sh
OSAGE_ROAD_CONTROL_MANIFEST="$ORIGINAL_MANIFEST" OSAGE_ROAD_VEHICLE_MANIFEST="$VEHICLE_MANIFEST" \
  cargo test --offline -p osage-paris-server --test visit_region_ids road_vehicle_ -- --nocapture
```

The network oracle runs real local Paris regions and sends eight numbered player steps. It compares player and passer transforms at the same ticks in the control and augmented visits. A second public SDK socket checks the vehicle ID and chassis pose; a separate run uses spatial interest. An independent vertical intersection against the road triangles checks the chassis height at each sampled SDK pose.

With the historical walking-route heading (`--walking-replay`), the checked S4 source (`27dcb01d…`) retained zero passers, and its augmented visit (`6d07299f…`) added one vehicle. The populated source (`6bd693ba…`) and its augmented visit (`8254377b…`) retained all 32 moving passers in public scope. Vehicle IDs in the two separately initialized runs were 1002 and 1034, respectively. Across eight public observations from ticks 103 through 280, the populated visit matched all 256 passer poses in the control. Both readers saw the same vehicle translate 3.242 m in the authored forward direction. Its centre remained 0.658 m above the road within the precision shown and remained stationary between ticks 250 and 280.

Spatial interest retained its normal bandwidth limit. On the populated run, 174 of 218 sampled passer transforms preceded the enclosing observation tick by one to five ticks. All 218 matched their own source tick in the separate public control. The car's own transform also occasionally preceded the latest region tick. The receipt records both ticks alongside the received position and quaternion. The local receipts are `bench/out/agent-roadmap/grenelle-road-vehicle/sdk-{empty,crowd}-final.json`; the server digest was `670527dc79d195dfa92d027c8932944d8df831e2a8cc2c8b624dcb347f352864`.

On the documented deck heading, the same empty and populated sources produced admissions `1faf9306` and `b20ab06d`. Both SDK readers saw the car move 3.588 m, with all 256 public and 218 nearby passer observations matching the control at their source ticks. The stop and restart were also replayed against the collision triangles on both surfaces. [Directional braking measurements](../../../knowledge/oracles/grenelle-road-braking.md#travel-in-the-documented-traffic-direction)

The standalone trial uses `--deck-station 2.75` to start from rest near the traffic entrance and finish a 100 m drive within the same 106.02 m road feature. The station takes metres from the source endpoint in the permitted direction. [Continuous drive, wheel clearance and reproduction](../../../knowledge/oracles/grenelle-road-braking.md#a-continuous-100-m-drive-on-the-documented-deck)

To run the complete crossing in a normal visit, cook the optional course and start a single vehicle authority. The cook selects the departure at station 2.75. The `roadVehicle.drive` value `grenelle-deck-100m/1` selects the same throttle and brake controller as the native replay. Admission checks the contact-to-visual binding, the ordered road vertices and indices, the departure and the direction. A support loss latches the brake. Existing recipes omit `drive` and retain their short departure.

```sh
manifest=$(python3 worlds/ville-paris/bundle-road-vehicle.py "$ORIGINAL_MANIFEST" "$STORE" --deck-crossing)
cargo run --offline -p osage-paris-server --bin paris-server -- --visit-manifest "$manifest" \
  --content-url "$CONTENT_URL" --visit-fixed-walk --visit-road-vehicle
```

Readers receive `paris.road_vehicle/1` and the chassis Transform through their existing SDK subscriptions. Normal nearby visibility and bandwidth limits apply. [Two public readers, nearby observer and pedestrian control](../../../knowledge/oracles/grenelle-road-braking.md#the-complete-drive-on-the-regional-state-stream)

## Watch the vehicle in the browser

Join as an observer. When the vehicle from the verified manifest enters scope, use **Point de vue** to choose **À bord** or **Suivre le véhicule**. Select **À pied** to return to the pedestrian. Leaving scope also restores walking. The vehicle follows the region's controller. Players can see the procedural body while retaining their walking controls.

The [camera check](../../../knowledge/modules/paris-road-view.md) reuses the output directory from the [regional crossing](../../../knowledge/oracles/grenelle-road-braking.md#the-complete-drive-on-the-regional-state-stream). Run it from the repository root with both surfaces present.

```sh
node worlds/ville-paris/visit/route/check-road-view.mjs "$OUT"
```

Omit the directory for the standalone observer, wall and lifecycle checks. Visual clearance covers the static glTF scene. Wheel spin is inferred from travel and does not measure slip.

## Watch the vehicle in the native client

Use the same visit manifest as the region and its matching mapped street directory. The [street staging helper](../../paris/server/tests/check-grenelle-walk.py) maps the visual, walkHeader and walkHeights entries to route.glb, walk.json and walk.bin.

```sh
paris ws://127.0.0.1:7878 --street "$STREET" --ride "$MANIFEST"
paris ws://127.0.0.1:7878 --street "$STREET" --ride "$MANIFEST" --follow
```

The first command puts the observer aboard. The second follows the vehicle with a simplified body in view. Both modes draw the entire street. The observer waits at the pedestrian start until the region supplies the matching car and returns there if the car leaves scope. See the [camera comparison](../../../knowledge/modules/paris-native-ride.md) for replay inputs and limits.

## Watch a nearby recovery

Join as a player in the native client built with `road-animation`. The region must run the [physical visit driver](../../../knowledge/modules/paris-physical-visit.md). Press **R** while stationary to wait for the nearest recovering walker within 12 m. The [camera](../../../knowledge/modules/paris-recovery-camera.md) follows one rise and returns to walking when the actor resumes its patrol. Press **R** again or use an arrow key to return early. The separate `--ride` observer keeps its vehicle view.

In a shared browser visit with the physical driver and district walkers, join as a player. Click **Suivre un relevé (R)** or press **R** with the canvas focused. A movement key or a second press cancels. The [browser replay](../../../knowledge/modules/grenelle-recovery-view.md) covers both detailed body packets and the pelvis-only fallback.
