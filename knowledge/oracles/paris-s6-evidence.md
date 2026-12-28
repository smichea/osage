---
type: Attested Computation
title: Paired S6 city evidence
description: Check archived Grenelle route observations, two visitor histories, camera clearances and paired images.
status: draft
tags: [oracle, paris, walking, qualification]
runtime: shell
parameters:
  - { name: plain, type: path, required: true }
  - { name: dressed, type: path, required: true }
  - { name: native-plain, type: path, required: false }
  - { name: native-dressed, type: path, required: false }
  - { name: sound-wasm, type: path, required: false }
  - { name: material-test, type: path, required: false }
  - { name: live-footsteps, type: path, required: false }
executor:
  resource: https://github.com/smichea/osage/blob/main/worlds/ville-paris/check-s6-city.py
  receipt: [format, scene, revisions, gates, checks, qualification, unassessed]
attester:
  resource: https://github.com/smichea/osage/blob/main/tools/attest-city.py
generated: { by: "OpenAI/Codex", at: "2026-12-20T04:55:03Z" }
---
<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Inputs

Use the [paired S6 route](grenelle-route-geometry.md#s6-combined-city-results)
before grading. For each variant supply the visit manifest, directory
with the two-client receipt and photos, directory with the nine views,
then three camera reports in physical eyes, physical follow and grid
eyes order. The archived reports are supplied by the existing probes.
Use Node for the producer's JSON representation of contact shapes
and ImageMagick for RGB comparisons.

```sh
python3 tools/attest-city.py s6 \
  --plain "$PLAIN" "$S6/plain-live" "$S6/views-plain" \
    "$S6/eyes-base.json" "$S6/follow-base.json" "$S6/grid-base.json" \
  --dressed "$CITY" "$S6/city-replay" "$S6/views-city" \
    "$S6/eyes-city.json" "$S6/follow-city.json" "$S6/grid-city.json" > s6.json
```

For independent position checks use the [trace recipe](https://github.com/smichea/osage/blob/main/worlds/ville-paris/visit/s6-camera-clearance.md#archived-position-comparison).
Supply both native triples in the same order as the browser triples.

With `--sound-wasm FILE`, supply browser eye reports produced with
`--trace` since D-826. The [local footstep replay](paris-s6-footsteps.md)
checks both walks. To compare the recooks add
`--material-test PLAIN_MANIFEST PLAIN_EYES DRESSED_MANIFEST DRESSED_EYES`.
Only the contact bindings and the dependent bollard reference
may change. Add `--live-footsteps BUILD PLAIN_MAIN PLAIN_WORKER DRESSED_MAIN DRESSED_WORKER`
for the [four live recordings](paris-live-materials.md). These
apply only to the material crossing on the tagged revisions.
No archived image or complete walk result transfers to them.

# Computation

Hash the manifests and every object. Count unique stored bytes per
visit. Require matching physical shapes and the correct dressing
roles. Derive the two excursions from the published paths and
visitor spawn. Compare the 58 recorded goals and increasing ticks.
Check the recorded visitor position within 0.48 m and the camera
within 0.72 m. For the later photos check camera distance, the look
target and the station's tick interval. The position at key release
and the subsequent screenshot may differ while the visitor stops.
Check two separate sessions, visibility changes and the detached
bollard's revision, model and rotation.

Reconstruct the 20 camera stations. Confirm support, matching paired
trajectories, the near plane's clearance and rejection of the sealed
entrance in both directions. Recheck all nine weather and distance
pairs with the original image scorer. These comparisons use trusted
local reports. In trace mode rehash every eye, check the station
coordinates, travel and maximum step, and measure each paired
separation. Require less than 1 mm and agreement with the reported
peak to 1e-12 m. Require consistent hashes for the walker, probe,
physical movement kernel and Rust executable. The intermediate
foot positions, geometry distances and live poses still rely on
the producers. The receipt includes input hashes and failure context.

Exit 0 means the supplied subset passed. Exit 1 indicates a failed
check. Exit 2 covers missing evidence or invalid invocation.
`qualification` remains inconclusive on subset success. The
`unassessed` list names missing release evidence. No pacing or
resident-memory verdict follows from route durations and file sizes.

# Results

2026-12-20, archived Chromium 155 runs, manifests ceb4c074 and
e82a87d2. The six checks passed. Each visit referenced 48 distinct
objects, totalling 48,504,933 and 55,937,908 bytes. The last station
was recorded 539.831 and 555.400 seconds after probe startup.
Maximum live station errors were 0.470 and 0.480 m rounded. The
dressed Passy photo camera was 0.515 m from the target. Each physical
camera report had 28,402 samples and 47 samples without grounded
state, with zero unsupported samples. The smallest near-plane
margin was 0.109 m. Each grid report had 28,199 samples.

In temporary copies, moving the same goal in both runs failed at
station index 6, tick 3010. Removing the sealed portal crossings
failed the physical eye check. Omitting the grid report left its
gate inconclusive. The asset-free tests run with
`python3 -m unittest discover -s tools -p 'test_attest_*.py'`.


D-818 added three passing position checks on the same pair of
manifests. Each variant contributed 85,003 paired positions across
three profiles. Both variants had their largest difference at
sample 4884 of physical follow (0.106 mm rounded). The twelve raw
traces cost 8,160,288 bytes. This leaves render parity open.


D-826 and D-827 passed both additional gates for eleven total.
The optional sound checks cover the isolated local track. Live
cue timing and the other sources remain open.


D-829 added a twelfth passing gate on 164 live material strikes.
The verdict still excludes device latency and the other live cues.
