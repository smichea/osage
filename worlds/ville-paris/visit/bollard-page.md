<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Detaching and revisiting the Grenelle bollard

Run this local page test with the compiled TypeScript SDK and Three.js installed under `BUILT_ROOT`, an `osage-dev-credential` binary in its `target/debug`, and a Paris server with regional bollard support. The worker variant also uses `BUILT_ROOT/bench/out/walk-worker/walk-worker.bundle.js`. Each invocation starts one headless Chromium with SwiftShader in a disposable network namespace with only loopback, a fresh regional journal and a fresh ID ledger.

```sh
cargo build --locked --offline --release --target wasm32-unknown-unknown -p osage-paris-walk-motion
python3 worlds/ville-paris/check-bollard-page.py "$BUILT_ROOT" "$PARIS_SERVER" "$BOLLARD_MANIFEST" "$OUT/main"
python3 worlds/ville-paris/check-bollard-page.py "$BUILT_ROOT" "$PARIS_SERVER" "$BOLLARD_MANIFEST" "$OUT/worker" --walk-worker
```

The probe opens the normal WebSocket route, enters a development A1 credential in its join form, tilts the camera toward the road by dragging the canvas, then clicks **Détacher**. It observes the SDK request, matching successful response and replicated object state. For each state the renderer draws twice at the same camera and animation pose, with the bollard first present and then temporarily hidden. Pixel differences therefore measure that particular object. The probe restores the mesh before capturing a screenshot. It compares model, pivot, orientation, DOM label and button state with the digest-pinned recipe. Reloading the page creates a new session for the same identity, reads the detached state from a new entity snapshot and issues zero detach requests. The durable winner in the journal must match the principal, incarnation and request ID the page sent.

On manifest `25453c59…`, the same object (regional ID 1001) went from anchored revision 0 to detached revision 1. With the camera fixed, its 624 triangles contributed 3,415 pixels upright and 1,420 lying down. The model rotated 90° around its Z axis. The new session spawned at another location and saw 987 changed pixels there. Both the main-thread and worker pages completed this sequence. In worker mode the probe additionally observed the production worker receive its Welcome and wire envelopes and the page send the verified 602-vertex, 624-triangle shape to the worker. The framebuffer test does not measure the collision response of a walking avatar.

The recorded runs are under `bench/out/agent-roadmap/grenelle-mutable-bollard/page-{main,worker}-verified/`. Each directory contains the three PNGs and a JSON receipt with the server, model, probe and image digests. These runs exercise a page reload while the region stays alive. The separate regional SDK recovery trial covers a region process restart. [Page probe](route/check-bollard-page.mjs) · [Server and browser launcher](../check-bollard-page.py)

## Collision checks for the walking capsule

On the same manifest, `node worlds/ville-paris/visit/route/check-bollard-contact.mjs "$MANIFEST"` installs the indexed cast-iron mesh in the normal Three.js and Rapier page components. With two metres of requested walking, the upright post stopped the capsule 0.34 m before its foot. On the parallel track 0.70 m to the side, the capsule advanced 1.99 m. After the post fell across that track it advanced 1.83 m. Removing the post and re-entering with revision 1 reproduced both detached end positions.

The worker can be checked inside its own Rapier world with the following additional browser run. The runner makes a temporary copy of the production bundle, inserts two read-only ray queries after collider placement, and records both bundle hashes. A horizontal ray at 0.85 m hits the standing post at 0.962000 m. After detachment that ray misses, while a ray 0.70 m across and 0.06 m high hits the fallen post at 0.962892 m. The newly joined worker repeats both results. The ordinary browser runs above use the production bundle.

```sh
python3 worlds/ville-paris/check-bollard-worker-contact.py "$BUILT_ROOT" "$SERVER" "$MANIFEST" "$OUTPUT"
```

## Comparing the regional and browser predictors

The deployed application serves its own fixed-step module at `/route/bollard-motion.wasm`. Only a shared visit with a bollard requests it. The page gives the worker the compiled module and verified mesh buffers. On a continuously supported part of the walk grid near either pose, both invoke the regional capsule solver. The browser keeps its full-scene sweep at other objects and where the grid footprint is incomplete. A host without the module can still display the prop and run the previous JavaScript predictor. The bollard status identifies that compatibility mode.

Record the six SDK approaches with the real manifest and pass their log to the browser replay. Each of the 24 comparisons measures the discrepancy **before** applying the matching server acknowledgement. On the recorded 516 inputs the previous browser path reached 375.735 mm, and rounding the input or fixing downward acceleration alone gave no reduction. The shared solver brought the maximum down to 2.278 mm in two captures. The replay requires under 10 mm on these six approaches. This comparison includes the transition from ordinary browser walking into the local furniture solver. It has no simulation of network delay.

```sh
OSAGE_BOLLARD_TEST_MANIFEST="$MANIFEST" cargo test --offline -p osage-paris-server --test visit_region_ids \
  public_steps_cross_the_two_footprints -- --nocapture > sdk-walk.log 2>&1
node worlds/ville-paris/visit/route/check-bollard-contact.mjs "$MANIFEST" sdk-walk.log
node worlds/ville-paris/visit/route/check-bollard-contact.mjs "$MANIFEST" sdk-walk.log \
  target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm
```

## Keyboard prediction in the shipped Wasm

Run the page oracle twice with a built application root containing the Wasm and the bundled worker. Each invocation creates a fresh browser profile, region, journal and isolated loopback network.

```sh
python3 worlds/ville-paris/check-bollard-page.py "$BUILT_ROOT" "$SERVER" "$MANIFEST" "$OUTPUT/main" --motion
python3 worlds/ville-paris/check-bollard-page.py "$BUILT_ROOT" "$SERVER" "$MANIFEST" "$OUTPUT/worker" --motion --walk-worker
```

After the two framebuffer captures at the original camera, Chromium focuses the walk canvas and sends trusted W+A input toward the fallen post. The CDP observer hashes the bytes passed to the actual WebAssembly compiler, checks the resulting module's identity at instantiation and records the original `motion_step` return buffer. In worker mode the page passes this same module to the production worker. Its own debugger context checks that its instance uses the module delivered in that message. The observer delegates each export call to the original implementation. The Wasm, regional server and worker bundle execute from their regular paths. [Motion observer](route/observe-bollard-kernel.mjs)

On manifest `25453c59cb3ae019b072d4c05d54819b46c2966173e7f8b45f83f0968fb38949`, each predictor recorded seven nearby calls returning horizontal motion during keyboard input. The first call started 0.415 m from the upright anchor on the main thread and 0.396 m from it in the worker. Both used the detached geometry, and both sessions recovered bollard 1001 at revision one after reload. This counts export invocations during prediction, including possible pending-input replay. Authoritative accuracy at numbered server acknowledgements is covered separately by the paired replay.

The receipts are `bench/out/agent-roadmap/grenelle-mutable-bollard/page-motion-keys-{main,worker}/receipt.json`. The application binary `target/wasm32-unknown-unknown/release/osage_paris_walk_motion.wasm` had SHA-256 `84f52de31e30121b1ab7d80580397cc4f528a4a923c71bb48d20086302c16ee5`, the worker `bench/out/walk-worker/walk-worker.bundle.js` had `9be57c95b4c5577420d22d09183e210136e43e594f066f95908bcd85bb86aabd`, and the server used for both sessions (`bench/out/agent-roadmap/grenelle-mutable-bollard/paris-server-with-contact`) had `fc19185c54969ae39c40aa9432341894e8fcc703c4b06837f216aa57a9075658`.

A second run against the rebuilt regional binary (SHA-256 `810211ce4b7e7c82f82198c3da43f358d902d9c413578f41332612b9e60dd23d`) reproduced both paths with the same Wasm digest. The main-thread client recorded 24 moving calls and the worker recorded seven. Each browser rejoined object 1001 at revision 1. The corresponding receipts and three screenshots per run are in `bench/out/agent-roadmap/grenelle-mutable-bollard/page-shared-final-{main,worker}/`.
