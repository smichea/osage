<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Two-client return to the detached Grenelle bollard

The travelling player and stationary witness each open the ordinary visit page in a fresh Chromium process with a private user-data directory. The two authenticated players connect by WebSocket to one region running fixed walking and spatial interest. The traveller clicks **Détacher** once. Both page replicas must receive revision one and submit the fallen mesh with its authored rotation. The witness issues no game action or keyboard movement during the trip.

The driver presses and releases normal WASD keys on the traveller’s canvas. It reads the player's acknowledged `paris.walk_pose/1` to steer toward each horizontal station and keeps that player on the original socket. With `--cross-passy`, the stations run from the start of the Grenelle route along the extended bridge deck towards Passy at ten-metre intervals, reaching 200 m along the deck axis, then back to the actual player spawn. The option requires a visit cooked with traversable grid support at those stations. The default drive follows the stored route towards the Grenelle quay and retraces it. With `--courtyard-and-passy`, the traveller first follows the first four route stations, then the `courtyard.route_xz` pavement and entrance through to the mapped interior ring. The player retraces these stations to the starting street before the separate Passy excursion. This requires the hash-pinned courtyard role and corrected opening. The camera turns by ordinary drag controls at both distant destinations. The runner saves a Chromium screenshot and camera pose there. `--guide writer-main` runs the travelling player on the main-thread predictor and the witness on the worker. `--guide writer-worker` swaps those roles. Each page records its actual Welcome and poses. The driver checks the visible DOM guide at both destinations and both returns. It records the source digests of the loaded application and guidance scripts. The two-process acceptance checks apply to each excursion.

```sh
python3 worlds/ville-paris/check-bollard-scope.py "$BUILT_ROOT" "$SERVER" "$BRIDGE_MANIFEST" "$OUTPUT/bridge" --cross-passy
python3 worlds/ville-paris/check-bollard-scope.py "$BUILT_ROOT" "$SERVER" "$DRESSED_MANIFEST" "$OUTPUT/writer-main" --courtyard-and-passy --guide writer-main
python3 worlds/ville-paris/check-bollard-scope.py "$BUILT_ROOT" "$SERVER" "$DRESSED_MANIFEST" "$OUTPUT/writer-worker" --courtyard-and-passy --guide writer-worker
```

The SDK records an initial `EntityEnter`, a change to detached revision one, one `EntityLeave` and one new `EntityEnter` for the same public ID on each excursion. The re-entry snapshot supplies the durable revision and original model hash. At the far station, the traveller's bollard panel is hidden and the render submission has hidden the mesh. The witness still submits the fallen mesh and receives no departure. At the original street the traveller's panel and mesh reappear. A hash comparison covers the entire journal between both observations of revision one. This trial observes Three.js render submissions and reliable wire records. The independent framebuffer check measures pixels. The deck crossing establishes traversability of the published walk grid. Its authored support and heights do not constitute a pedestrian survey.

The output contains the independent credentials’ public IDs and session IDs, browser PIDs, the manifest, mesh and executable digests, every acknowledged station, both replicas at the distant station and the final wire event sequence. The receipt contains no credential tokens. [Page and keyboard driver](route/check-bollard-scope.mjs) · [Local two-process launcher](../check-bollard-scope.py) · [Framebuffer and collision controls](bollard-page.md)


## Controls

On the extended-bridge manifest `aa2e9830f694d599301ab62374fee5fe5cb85020a02230b10c0970db28ecd9a5`, two independent trials visited all 40 outbound and return stations. The first used regional server `fc19185c…` and ended at acknowledged input 17,561. The repeat on the shared-kernel server `810211ce…` ended at input 18,101. Each produced one departure and one re-entry, with no additional game action, no session replacement and identical journal bytes. Raw outputs are in `bench/out/agent-roadmap/grenelle-bollard-browser-scope/passy-1` and `passy-shared-1`.

The intermediate courtyard manifest `efa73dc0…` yielded a server pose at the interior station despite a filler closing the street opening at capsule height. Its diagnostic stops at the courtyard. The corrected manifest `ceb4c074…` supplies the continuous physical opening exercised by the separate capsule trial. A server pose inside the footprint alone cannot establish collision clearance.

## Dressed courtyard and Passy return

Manifest `a71b45c200ba6287e36a6c254e7257483d7af8ac3b02f0021fb88309798594b6` and region `810211ce4b7e7c82f82198c3da43f358d902d9c413578f41332612b9e60dd23d` completed both predictor permutations. Each visit covered 60 legs, totalling 659.66 m along the line segments between requested goals. The main-thread traveller finished at acknowledged input 31,296 in 620.896 s from probe start to the last station. The worker traveller finished at 31,758 in 557.589 s. Both recovered bollard 1001 twice at revision one. The stationary witness kept its initial socket, position and detached mesh while the traveller was away. Each run contains one detach action and an unchanged committed journal through the walk.

| Location | Traveller’s guide | Stationary witness’s guide |
| --- | --- | --- |
| Departure | Cour de Grenelle · ↑ 16 m | Cour de Grenelle · ↑ 17 m |
| Inside the courtyard | Retour vers le pont · → 14 m | Cour de Grenelle · ↑ 17 m |
| Back on the bridge | Rive de Passy · → 200 m | Cour de Grenelle · ↑ 17 m |
| Across the Passy bank | Retour à la borne · ← 200 m | Cour de Grenelle · ↑ 17 m |
| Back at the bollard | Circuit terminé · Retour à Grenelle | Cour de Grenelle · ↑ 17 m |

One earlier worker run reached the courtyard according to both the camera and the region, but the DOM did not advance to the return instruction within 40 s. Its driver advanced to each next leg on the acknowledged position alone. That run identifies no specific missed guide station. The accepted worker repeat required a drawn camera position within 0.72 m and an acknowledged position within 0.48 m of each corner before changing direction. The diagnostic remains in `courtyard-dressed-writer-worker`.

The complete records live under `bench/out/agent-roadmap/grenelle-bollard-browser-scope/{courtyard-dressed-writer-main,courtyard-dressed-writer-worker-visual}/` with `receipt.json`, `courtyard.png`, `passy.png` and `guidance.json` in each directory. The served worker bundle had SHA-256 `9be57c95b4c5577420d22d09183e210136e43e594f066f95908bcd85bb86aabd`. Both HTTP requests preceded the replacement of the build file, and the original bundle was subsequently rebuilt byte-for-byte from `523455e`. The worker repeat’s raw `worker_sha256` field was sampled at shutdown and identifies the newer file `d8334645…`. Consult the sibling `worker-provenance.json` and `worker-repro.js` for the original input. The launcher now freezes the served bundle before opening the two pages.

The final dressed run froze the rebuilt worker with the bridge contact correction (`d8334645148a584e1f74e7f5f703ead0dd7d186aa3c318b90164509e11ed77fd`) before serving it. Traveller 1035 completed all 60 keyboard legs in 544.280 s from probe start to the final station, with 31,928 inputs acknowledged by the closing snapshot. The guide displayed the courtyard, bridge, Passy and return stages in order. Witness 1036 stayed on its original session, observed the single committed change and kept the fallen object visible. The traveller saw two interest exits, two re-entries and the same object 1001 at revision 1. The ordinary page captures and receipt are in `bench/out/agent-roadmap/grenelle-two-client/final-release-writer-worker/`.
