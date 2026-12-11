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
generated: { by: "OpenAI/Codex", at: "2026-12-11T00:00:00Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Use the Grenelle bridge contact and route of the hash-addressed S4 visit. The vehicle admission takes its initial position five metres along the first published segment and points local +Z along that segment. The convex hull is 4.10 × 1.76 × 0.64 m with clipped corners and a mass of 1,250 kg. This is an authored pilot chassis. The dry and wet coefficients, 0.85 and 0.48, are declared V1 calibrations. The receipt measures Osage's simulated stopping distances on this source mesh. [Source manifest cook](https://github.com/smichea/osage/blob/main/worlds/ville-paris/bundle-road-vehicle.py) · [Solver](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_vehicle.rs)

# Computation

Each 1/60 s step casts four rays against the real `collider/road`. The 0.30 m virtual wheel radius and 0.34 m suspension travel determine spring compression. Each wheel applies a compressive 30,000 N/m spring and 3,500 N·s/m damper at its hit point. Throttle and brake act in the contact plane. The magnitude of the combined longitudinal and lateral tyre force is bounded by the wheel's instantaneous normal load times the selected coefficient. Tyre slip relaxes over 0.10 s. All four resultant forces act throughout the Rapier integration substeps on one rigid body, allowing it to pitch and roll. Rapier also resolves the convex chassis against the road triangles. The reported wheel hits, loads and tyre forces refer to the forces applied during that step; the reported chassis pose is its result. [Region integration](https://github.com/smichea/osage/blob/main/worlds/paris/world/src/road_visit.rs)

The oracle uses the Paris server's normal manifest validation and admission. It allows 180 braked steps for suspension settlement, sets the velocity to 15 m/s along the chassis forward axis and applies full braking. It measures horizontal path length to the first sample below 0.05 m/s followed by two seconds continuously below that threshold. It then releases the brake and commands 65% throttle for 90 ticks. Each run repeats from a fresh admission and compares the full serialised trajectory. This checks reproducibility on the tested build and host. Resuming an interrupted rigid-body simulation from a durable checkpoint is a separate operation.

```sh
python3 worlds/ville-paris/bundle-road-vehicle.py "$GRENELLE_MANIFEST" "$STORE" --surface dry-asphalt
python3 worlds/ville-paris/bundle-road-vehicle.py "$GRENELLE_MANIFEST" "$STORE" --surface wet-asphalt
cargo build --offline -p osage-paris-server --example road_braking
target/debug/examples/road_braking "$DRY_MANIFEST" "$WET_MANIFEST" > braking.json
python3 worlds/ville-paris/check-road-braking.py braking.json "$DRY_MANIFEST" "$WET_MANIFEST"
```

The independent attester re-reads the source geometry by hash and measures the distance from every reported wheel hit to the finite triangle of the reported index. It also re-integrates horizontal travel from successive chassis positions, checks four contacts throughout and finds the first parked sample again. This scenario covers one vehicle on the mapped bridge roadway. Junction lanes, tyre spin, a kerb traversal, interaction with the pedestrian rig and district traffic remain outside this replay. [Q13 acceptance](https://github.com/smichea/osage/blob/main/design/07-city-scale-quality.md)


# Measurements

Both runs used the S4 bridge visit `27dcb01d` and contact object `b0f777d0`. The dry admission was `6d07299f` and the wet one `5b7bcb4d`. Horizontal stopping distances below were integrated independently from the chassis positions. Times are counts of completed 60 Hz steps.

| Prototype tyre calibration | Braking distance / time | Peak absolute pitch / roll | Wheel load range | Two-second drift after first stopped sample | Distance in 1.5 s after brake release |
| --- | ---: | ---: | ---: | ---: | ---: |
| Dry asphalt, 0.85 | 13.384 m / 1.900 s | 1.878° / 0.008° | 1,324–4,798 N | 10.5 mm | 2.256 m |
| Wet asphalt, 0.48 | 23.498 m / 3.217 s | 1.026° / 0.009° | 2,080–4,047 N | 5.8 mm | 2.256 m |

The two fresh admissions per surface gave byte-identical JSON traces on this host. At the end of initial settlement the chassis speed was below 0.001 m/s. All 2,020 dry and 2,336 wet wheel hits lay on their reported road triangles to within 0.001 mm. Removing a wheel slot, shortening the stationary interval, suppressing the powered restart, giving a wheel a nonfinite coordinate or displacing a hit by one metre each caused the attester to fail. [Receipt mutation checks](https://github.com/smichea/osage/blob/main/worlds/ville-paris/test_road_braking.py)
