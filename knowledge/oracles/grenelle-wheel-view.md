---
type: Attested Computation
title: Grenelle wheel contact in the visible road mesh
description: Checks the four suspension rays against the visit GLB and renders their supported points before and after braking.
status: draft
tags: [oracle, paris, rendering, physics]
runtime: shell
parameters:
  - { name: dry_manifest, type: string, required: true }
  - { name: wet_manifest, type: string, required: true }
  - { name: braking_json, type: string, required: true }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-road-wheel-view.py
  receipt: [visual_sha256, trace_sha256, manifest_sha256, dry, wet, png_sha256]
attester:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/route/check-road-wheel-view.mjs
generated: { by: "OpenAI/Codex", at: "2026-12-11T16:03:00Z" }
---

# Computation

Run the verified road braking trial to obtain the 60 Hz chassis poses and actual contact points, loads and triangle indices. Then run the following command with the same two manifests and the raw JSON output. A local Chromium with SwiftShader and the installed Three.js package are required. For the public SDK witness, also supply `--sdk-manifest POPULATED_MANIFEST --sdk-receipt PUBLIC_TRIAL_JSON`. [Braking oracle](https://github.com/smichea/osage/blob/main/knowledge/oracles/grenelle-road-braking.md) · [Live region test](https://github.com/smichea/osage/blob/main/worlds/paris/server/tests/support/road_vehicle_visit.rs)

```sh
python3 worlds/ville-paris/check-road-wheel-view.py DRY_MANIFEST WET_MANIFEST \
    braking.json OUTPUT --three /path/to/node_modules/three
```

The loader hashes the manifests, verifies each addressed visual GLB, contact object and vehicle recipe, and checks the scene digest embedded in the contact object. The viewer opens the GLB with the visit's Three.js loader. On the named tarmac mesh it casts four rays from the rotated suspension mounts along chassis-local down. The 1.52 m track and 2.56 m wheelbase are independent test dimensions. Each ray must hit a visible front surface within 0.64 m, and the nearest hit must lie within 1 mm of the recorded wheel contact on the reported triangle. A second face at the same point is permitted at a shared edge. The ray for tick T uses the chassis pose from T−1, when Rapier sampled the wheel. The first record uses the admission pose.

Four colored rings lie 4 mm above the contact points in each diagnostic PNG. The camera includes the rendered district and bridge. Removing each ring separately must change at least 25 of the 640 × 480 framebuffer pixels. Pink and amber mark front left and right, cyan and violet mark rear left and right. The receipt records triangle IDs, the projected wheel positions, axes, motion, per-ring pixel counts and content digests. Raising a reported hit by 5 cm, exchanging fore and aft positions, or changing the face index must fail. For the optional SDK images only the replicated chassis position and quaternion come from the connection. Ray intersections for those images are computed at the observed pose. Tyre loads and actual simulation contacts are available in the braking trace.

## Grenelle reference

In the dry run all 2,020 wheel contacts agreed with the visible road, with a maximum point error of 0.0087 mm. In the wet run all 2,336 agreed within 0.0095 mm. Ten visible triangle indices were exercised in each run. Each PNG compares the visibility of its four marks individually. The parked wet chassis was 23.498 m farther along the declared road direction than its braking-start position; the dry chassis advanced 13.384 m. These are displacements projected along the road axis; the braking oracle separately integrates horizontal path length.

The public SDK trial supplied eight dated transforms for vehicle 1034 in the populated region with 32 pedestrians. Its GLB has a distinct digest from the braking fixture. The oracle loaded the actual populated visual bytes and checked the same road geometry and recipe before rendering. Between the sampled transforms at world ticks 103 and 280 the chassis advanced 3.238 m along the declared forward direction; the server smoke test measures 3.242 m through its sixth sample. Each marker changed 112–388 pixels in the two public SDK views. The images show the footprint against the bridge, deck and lane markings from a diagnostic camera. Local receipts and six PNGs are under `bench/out/agent-roadmap/grenelle-road-vehicle/wheel-view-final/`. The braking input digest was `77448feabf51ef1d94f85c428c24017bc790e2804ba05d37215564fb3f86dff2`, the final SDK receipt digest `48fed3b2ac9e7dbf338a3556c396df1e86c294e694ce74e7b11bfefd3154096c`.

## Vehicle model inventory

The local Osage asset manifest, installed asset tree, native kart bundles and cached Khronos/Quaternius/ORCA models provided no licensed road-car model with attributable scale and axes. Bistro supplies a streetscape (including trolley wheels); its bridge and furniture are distinct assets. The local searches included project-adjacent checkouts, ordinary download, document and 3D-print directories, temporary asset caches and installed model packages. The 23 ZIP directories under the Osage assets and ordinary download/document/3D-print roots contained no identified original road-car kit. These checks describe the files available on this host during the trial.

The adjacent Cinq Vallées checkout contains one concrete acquisition lead. Its initial commit `5aff4c4` records a GLB with SHA-256 `5b5e20e1e2e9b23730e29caf1ec26d9eca573a84cc9ecce208bf1f122d4053ff`. Its source inventory attributes the original geometry to Kenney Car Kit 3.1 (CC0) and records local resizing, bevels and paint/material families. The current compressed GLB (`8da65cc8431dce1715f96591c3d8ef7b7e33ae37d248a8bfe5c7cc55a9795bda`) contains six locally authored cars. The reviewed records did not establish a redistribution grant for either set of project-specific additions. An original licensed archive, or documented permission covering a specified derived mesh, is required before publishing a vehicle role with visual assets. The contact marks in this oracle serve only as geometry annotations.
