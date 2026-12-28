---
type: Attested Computation
title: Braking a four-wheel chassis on the Grenelle road
description: Two tyre calibrations run on the same admitted triangle mesh. Every wheel hit and the stopping path are checked independently.
status: draft
tags: [oracle, physics, paris, road, replay]
runtime: shell
parameters:
  - { name: dry-manifest, type: path, required: true }
  - { name: wet-manifest, type: path, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/road_braking.rs
  receipt: [dry, wet, fresh_admissions_identical]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-road-braking.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T00:28:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Use the Grenelle bridge contact and route of the hash-addressed S4 visit. The vehicle admission takes its initial position five metres along the first published segment and points local +Z in the light-vehicle direction of the verified IGN road axis. The historical walking-route heading can be reproduced with `--walking-replay`. The convex hull is 4.10 × 1.76 × 0.64 m with clipped corners and a mass of 1,250 kg. This is an authored pilot chassis. The dry and wet coefficients, 0.85 and 0.48, are declared V1 calibrations. The receipt measures Osage's simulated stopping distances on this source mesh. [Source manifest cook](https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-road-vehicle.py) · [Solver](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle.rs)

# Computation

Each 1/60 s step casts four rays against the real `collider/road`. The 0.30 m virtual wheel radius and 0.34 m suspension travel determine spring compression. Each wheel applies a compressive 30,000 N/m spring and 3,500 N·s/m damper at its hit point. Throttle and brake act in the contact plane. The magnitude of the combined longitudinal and lateral tyre force is bounded by the wheel's instantaneous normal load times the selected coefficient. Tyre slip relaxes over 0.10 s. All four resultant forces act throughout the Rapier integration substeps on one rigid body, allowing it to pitch and roll. Rapier also resolves the convex chassis against the road triangles. The reported wheel hits, loads and tyre forces refer to the forces applied during that step; the reported chassis pose is its result. [Region integration](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_visit.rs)

The oracle uses the Paris server's normal manifest validation and admission. It allows 180 braked steps for suspension settlement, sets the velocity to 15 m/s along the chassis forward axis and applies full braking. It measures horizontal path length to the first sample below 0.05 m/s followed by two seconds continuously below that threshold. It then releases the brake and commands 65% throttle for 90 ticks. Each run repeats from a fresh admission and compares the full serialised trajectory. This checks reproducibility on the tested build and host. Resuming an interrupted rigid-body simulation from a durable checkpoint is a separate operation.

```sh
python3 worlds/ville-paris/bundle-road-vehicle.py "$GRENELLE_MANIFEST" "$STORE" --surface dry-asphalt
python3 worlds/ville-paris/bundle-road-vehicle.py "$GRENELLE_MANIFEST" "$STORE" --surface wet-asphalt
cargo build --offline -p osage-paris-server --example road_braking
target/debug/examples/road_braking "$DRY_MANIFEST" "$WET_MANIFEST" > braking.json
python3 worlds/ville-paris/check-road-braking.py braking.json "$DRY_MANIFEST" "$WET_MANIFEST" --deck-traffic
```

The independent attester re-reads the source geometry by hash and measures the distance from every reported wheel hit to the finite triangle of the reported index. It also re-integrates horizontal travel from successive chassis positions, checks four contacts throughout and finds the first parked sample again. This scenario covers one vehicle on the mapped bridge roadway. Junction lanes, tyre spin, a kerb traversal, interaction with the pedestrian rig and district traffic remain outside this replay. [Q13 acceptance](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md)


# Measurements

The historical walking-direction runs used the S4 bridge visit `27dcb01d` and contact object `b0f777d0`. The dry admission was `6d07299f` and the wet one `5b7bcb4d`. Horizontal stopping distances below were integrated independently from the chassis positions. Times are counts of completed 60 Hz steps.

| Prototype tyre calibration | Braking distance / time | Peak absolute pitch / roll | Wheel load range | Two-second drift after first stopped sample | Distance in 1.5 s after brake release |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dry asphalt, 0.85 | 13.384 m / 1.900 s | 1.878° / 0.008° | 1,324–4,798 N | 10.5 mm | 2.256 m |
| Wet asphalt, 0.48 | 23.498 m / 3.217 s | 1.026° / 0.009° | 2,080–4,047 N | 5.8 mm | 2.256 m |

The two fresh admissions per surface gave byte-identical JSON traces on this host. At the end of initial settlement the chassis speed was below 0.001 m/s. All 2,020 dry and 2,336 wet wheel hits lay on their reported road triangles to within 0.001 mm. Removing a wheel slot, shortening the stationary interval, suppressing the powered restart, giving a wheel a nonfinite coordinate or displacing a hit by one metre each caused the attester to fail. [Receipt mutation checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_road_braking.py)

## Travel in the documented traffic direction

At the same spawn on the same S4 road, the positive axis of the chassis now points towards the first vertex of IGN feature `TRONROUT0000002005284711`. The original response lists light-vehicle access as `Libre` and travel as `Sens inverse`. The independent check matches its ordered coordinates to the tracked block, then projects the actual chassis motion and all four wheel contacts onto that axis at every step. The dry and wet admissions were `1faf9306` and `5dd249a2`. Each trajectory repeated identically from a fresh admission. [IGN source](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/reference/deck-road.geojson)

| Surface | Stop from 15 m/s | Braking steps at 60 Hz | Restart in 1.5 s | Wheel points on the road |
| --- | ---: | ---: | ---: | ---: |
| Dry | 13.570 m | 115 | 2.409 m | 2,024 |
| Wet | 24.159 m | 198 | 2.422 m | 2,356 |

All wheel stations lay between 25.52 and 54.62 m from the traffic start of the 106.02 m segment. The largest lateral offset from the axis was 0.763 m, rounded up. Every wheel point matched its reported road triangle within one micrometre. The vehicle follows the axis of the surveyed road feature. Locating an individual lane or a junction exit needs additional geometry. Local evidence is in `bench/out/agent-roadmap/grenelle-deck-traffic/`.

## Where a kerb can be tested

The dry vehicle manifest above binds the road mesh to the visible S4 scene. Its road has 228 upward faces, 20 underside faces and 44 vertical faces. Every vertical span measures 1.600000 m to rounding, matching the deck fascia. The maximum top gradient is 6.224%. Across 1,095 pairs of touching or overlapping top-face projections, the largest height discrepancy is 0.00000013 m. The checker evaluates the common vertices and edge intersections of each pair, where the extrema of the planar height difference occur. An adjacent pair with a deliberately omitted 0.15 m riser exercises the discontinuity detector. This covers the drivable road mesh of this manifest. The original fixture's two 0.48 m-wide decorative edge boxes terminate 0.62 m below the deck surface. The road correction uses a central plateau and linear side ramps. The recipe records that the kerb breaklines were unmeasured. These inputs provide no surveyed kerb height and width for a Grenelle vehicle crossing. [Fixture construction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/fixtures/make_sector.py) · [Surface correction](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/correct_surfaces.py)

The engineering control shares the pedestrian stride fixture's 0.15 m raised strip, 2.50 m deep along the approach and 4.00 m across. Four vertical sides close the strip for the chassis. From rest, the production solver settles for 120 steps and crosses with throttle and brake regulating speed toward 1.4 m/s. Three seconds of full braking follow the crossing. Each trial repeats from a new chassis with identical serialized samples.

| Approach | First top step, FL / FR / RL / RR | Maximum centre rise | Peak absolute pitch / roll | Peak single-wheel load |
| --- | --- | ---: | ---: | ---: |
| Flat control, straight | none | 0.013 mm | 0.82° / <0.001° | 3,733 N |
| Raised, straight | 174 / 174 / 283 / 283 | 82.05 mm | 4.07° / <0.001° | 7,553 N |
| Raised, 5° | 172 / 177 / 281 / 287 | 81.30 mm | 3.98° / 1.38° | 9,045 N |

The independent check reconstructs entry and exit per wheel and validates all 7,369 hits against the finite triangles. On the straight drop each wheel briefly loses support for six drive steps. Wheel suspension uses rays along chassis down, so an upright tyre's circular leading edge meeting a vertical riser ahead of its axle is outside the model. This exercise measures the suspension and hull response to sampled support heights. The raised strip has no geographic attribution. [Physics replay](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/road_kerb.rs) · [Geometry and contact checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-road-kerb.py)

```sh
cargo run --offline -p osage-paris-server --example road_kerb > engineering.json
python3 worlds/ville-paris/check-road-kerb.py "$DRY_MANIFEST" engineering.json
```

## A continuous 100 m drive on the documented deck

An explicit `--deck-station 2.75` departure puts the chassis near the permitted traffic entrance on the 106.01987 m IGN axis. The normal server loader creates the car at rest on the same `collider/road` as the earlier braking trial. The independent native driver settles for two seconds, accelerates with straight steering to 8 m/s, slows on approach, then holds full braking for three seconds. It uses ordinary throttle and brake throughout. Each result contains every 60 Hz input, rigid-body state and four contact rays. The distance is final minus initial projected chassis station, measured after suspension settlement. [Driver](https://github.com/smichea/osage/blob/main/worlds/paris/server/examples/road_crossing.rs) · [Independent geometric oracle](https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-road-crossing.py)

| Surface | Signed travel at stop / after hold | Wheel stations on IGN axis | Contact samples | Largest movement during hold |
| --- | ---: | ---: | ---: | ---: |
| Dry | 100.292 / 100.288 m | 1.468–104.325 m | 5,112 | 4.64 mm |
| Wet | 100.313 / 100.309 m | 1.468–104.347 m | 5,120 | 4.49 mm |

Speed passed 0.05 m/s at tick 121, remained above that threshold throughout the approach and stayed below it from ticks 1097 (dry) and 1099 (wet) through the final hold. All wheel contacts carried positive loads and intersected their named source triangles within 0.2 µm. The 32 triangles are part of the historical contact role. The independently projected wheel points stayed within 0.761 m of the axis and on their respective chassis-local rays. The largest discrepancy between a complete-step displacement and trapezoidal integration of its endpoint velocities was 0.291 mm. The oracle rejects a teleport, shortened hold, unsupported wheel, swapped wheel origins, off-face hit and reversed heading. Two fresh admissions per process and a second process per surface produced identical serialized input/state traces on the same machine. The replay exercises the production solver on a single sourced road segment. The regional drive below now uses the same control sequence. No individual traffic lane or continuation into a junction was inferred.

The dry/wet manifests are `a391a728…` and `805509ab…`. Complete local traces and independent reports are in `bench/out/agent-roadmap/grenelle-deck-crossing/`. The source is the unmodified S4 manifest `27dcb01d…`. Repeating the default dry cook and historical-heading cook retained digests `1faf9306…` and `6d07299f…`.

```sh
mkdir -p "$OUT"
for surface in dry wet; do
    manifest=$(python3 worlds/ville-paris/bundle-road-vehicle.py "$SOURCE" "$OUT/store" \
        --surface "$surface-asphalt" --deck-station 2.75)
    cargo run --offline -p osage-paris-server --example road_crossing -- "$manifest" > "$OUT/$surface.json"
    python3 worlds/ville-paris/check-road-crossing.py "$OUT/$surface.json" "$manifest"
    python3 worlds/ville-paris/test_road_crossing.py "$OUT/$surface.json" "$manifest"
done
```

## The complete drive on the regional State stream

The normal Paris server runs the same longitudinal controller when the manifest explicitly selects `grenelle-deck-100m/1` and the vehicle is enabled. The existing dry and wet braking traces remain intact. The new populated dry/wet native traces have exactly the same 60 Hz states and inputs as the earlier empty-road crossings. Their road meshes have identical positions and indices (SHA-256 `81e3486b…` over little-endian coordinates followed by indices). Shifted spawn, reverse orientation, changed mesh, a stale visual binding and an unknown drive were each rejected at server startup.

For each surface, a public regional process served a player and an observer. An independent spatial process served a player with its normal three-by-three cell interest and bandwidth quota. A third process ran the same pedestrian population with no car. Each fixture started at tick 100. After admission, every public sample from tick 103 was recorded through the final hold. The per-entity source tick is also retained on the spatial connection. The same 192 numbered walking inputs moved the three players toward the end of the deck.

| Surface | Signed distance, last public sample | Public samples per reader / exact native comparisons | Distinct spatial source ticks | Passer comparisons | Max parked drift on SDK |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dry | 100.28757 m | 647 / 636 | 630 | 20,704 | 5.18 mm |
| Wet | 100.30920 m | 648 / 637 | 631 | 20,736 | 4.98 mm |

Both independent public replicas received the same vehicle ID 1034 and exact centre/quaternion at every measured tick. The overlap with archived native steps was 6–1276 dry and 6–1278 wet. Each run continued for 11 public frames beyond the archived native trace, for a total of 101 consecutive parked samples. In the separate spatial process the anchored reader kept the vehicle in scope through the whole exercise, lagging the current tick by at most three ticks. Each overlapping spatial pose matched its own native source step. All 32 pedestrian IDs and poses agreed with the vehicle-free process at every tick. The earlier populated short recipe still moved 3.58766 m in its original test. These are region-local loopback observations, with an externally driven simulation clock. They establish neither real-time performance nor cross-region ownership. [Shared controller](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_visit.rs) · [Ordinary SDK readers](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/road_crossing.rs)

The evidence directory is `bench/out/agent-roadmap/grenelle-deck-crossing-sdk/`. Initial experiments retained in that directory requested a trace by a relative path or waited on the first admission tick before a scoped State was due. The recorded runs match complete source ticks from 103 and retain every following tick. Set `SOURCE` to the absolute populated manifest `6bd693ba…` and use an absolute fresh `OUT`.

```sh
mkdir -p "$OUT"
for surface in dry wet; do
    manifest=$(python3 worlds/ville-paris/bundle-road-vehicle.py "$SOURCE" "$OUT/store" \
        --surface "$surface-asphalt" --deck-crossing)
    cargo run --offline -p osage-paris-server --example road_crossing -- "$manifest" > "$OUT/native-$surface.json"
    OSAGE_ROAD_CONTROL_MANIFEST="$SOURCE" OSAGE_DECK_CROSSING_MANIFEST="$manifest" \
      OSAGE_DECK_CROSSING_REPLAY="$OUT/native-$surface.json" OSAGE_DECK_SDK_FRAMES="$OUT/$surface.frames.jsonl" \
      cargo test --offline -p osage-paris-server --test visit_region_ids sdk_full_deck_crossing -- --ignored --nocapture
    python3 worlds/ville-paris/check-road-crossing.py "$OUT/native-$surface.json" "$manifest" \
        --sdk-frames "$OUT/$surface.frames.jsonl"
done
```

## Building surfaces

Run the [admission trials](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/road_buildings.rs) with the retained Grenelle contact object.

```sh
export OSAGE_BUILDING_CONTACT=bench/out/agent-roadmap/grenelle-road-vehicle/store/objects/70e0bdf72ef1fac7fb2a3a2837a25107b637558c2840bc02d88b0154115ffef2.json
cargo test --release --offline -p osage-paris-server --features road-animation --test road_buildings -- --include-ignored --nocapture --skip four_piers
```

On 2026-12-16 the 4 m opening produced the same 90 vehicle states as an empty road. Filling it stopped the centre before z = 6.1 m. The mapped trial added 34 fixed meshes with 5,248 triangles to an artificial level road. At 15 m/s over 100 steps the minimum signed centre distance to the facade of BATIMENT0000000000163895 was 0.8810 m with 22 steps of positive sliding power. Removing only that building gave −0.2925 m and zero positive steps. These distances refer to the centre, so they cannot bound local hull penetration.

Repeating the regional crossing above preserved the archived poses for both public readers over 636 dry and 637 wet samples each. The bridge route runs clear of the facades. This tests the integration of Rapier 0.36.1 with the visit loader. It establishes no speed advantage over another collision solver.

## Island arch

Use the contact object from the [D-377 visit](grenelle-route-geometry.md#island-arch).
With `arch` set to the manifest path, run

```sh
export OSAGE_ARCH_CONTACT="$(dirname "$(dirname "$arch")")/objects/462012a97315cfdf0a5213a430d850627980d41c7d821af970e8d37784c4d616.json"
cargo test --offline -p osage-paris-server --features road-animation --test road_buildings -- four_piers --ignored --nocapture
```

On 2026-12-17, start at station −18 m in the direction of travel
with a forward speed of 12 m/s. Repeat from both ends of the deck.
The control removes only collider/cygnes-arch. All ten controls
reached +22 m after 200 steps with four wheel contacts throughout.
At lateral offsets ±3.25 m the four approaches stopped advancing
at −12.255 m, about 2.055 m from the outer pier face to the chassis
centre. At 0 and ±8.39 m all 1,200 vehicle states matched the
controls exactly. These are geometric probes on dry asphalt.
The offsets imply no traffic directions or permission to drive
there. The trial measures centre travel and leaves local hull
penetration and oblique impacts unmeasured.

### Public pilot at a pier

Use the original finished island manifest and its arch variant.
Build the region test executable together with its server. Supply
the executable path reported by Cargo as VISIT_REGION_IDS.

```sh
cargo test --offline -p osage-paris-server --test visit_region_ids --no-run
PYTHONPATH=worlds/ville-paris python3 worlds/ville-paris/visit/route/check-arch-drive.py \
    "$visit" "$arch" "$VISIT_REGION_IDS"
```

The trial copies both pinned visits to temporary stores and changes
only each roadVehicle departure. Align the front of the chassis
2.50 m from the pier at lateral offset +3.25 m, facing Passy.
Use the normal throttle and brake sequence. The first five public
samples through tick 180 matched between visits. Samples at ticks
210, 250 and 280 differed. The pilot advanced 3.414 m on the open
deck and 2.498 m with masonry. A four metre gap would let this
pilot brake before contact.

In each trial the second reader checked vehicle pose and sound
controls against the first. The non-driving region supplied the
same eight player steps and 256 comparisons of 32 passers.
The visitor launch point and default vehicle departure in the
original stores are unchanged.

## Intermediate grip

Run the Paris world library test
`wetness_preserves_fixed_braking_endpoints_and_varies_grip_between_them`
with `--nocapture`. The straight, level fixture uses 15 m/s and
full braking until the first speed below 0.05 m/s. Longitudinal
travel for 0, 25, 50, 75 and 100 percent wetness was 13.492,
15.134, 17.235, 20.018 and 23.874 m. The two fixed surface
presets gave identical endpoints. On the separate mapped deck
the D-783 rerun preserved 13.570 and 24.159 m in 115 and 198
steps. The interpolation is a simulated grip curve without a
real tyre or water-depth calibration.
