<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Detaching and revisiting the Grenelle bollard

Run this local page test with the compiled TypeScript SDK and Three.js installed under `BUILT_ROOT`, an `osage-dev-credential` binary in its `target/debug`, and a Paris server with regional bollard support. The worker variant also uses `BUILT_ROOT/bench/out/walk-worker/walk-worker.bundle.js`. Each invocation starts one headless Chromium with SwiftShader in a disposable network namespace with only loopback, a fresh regional journal and a fresh ID ledger.

```sh
python3 worlds/ville-paris/check-bollard-page.py "$BUILT_ROOT" "$PARIS_SERVER" "$BOLLARD_MANIFEST" "$OUT/main"
python3 worlds/ville-paris/check-bollard-page.py "$BUILT_ROOT" "$PARIS_SERVER" "$BOLLARD_MANIFEST" "$OUT/worker" --walk-worker
```

The probe opens the normal WebSocket route, enters a development A1 credential in its join form, tilts the camera toward the road by dragging the canvas, then clicks **Détacher**. It observes the SDK request, matching successful response and replicated object state. For each state the renderer draws twice at the same camera and animation pose, with the bollard first present and then temporarily hidden. Pixel differences therefore measure that particular object. The probe restores the mesh before capturing a screenshot. It compares model, pivot, orientation, DOM label and button state with the digest-pinned recipe. Reloading the page creates a new session for the same identity, reads the detached state from a new entity snapshot and issues zero detach requests. The durable winner in the journal must match the principal, incarnation and request ID the page sent.

On manifest `25453c59…`, the same object (regional ID 1001) went from anchored revision 0 to detached revision 1. With the camera fixed, its 624 triangles contributed 3,415 pixels upright and 1,420 lying down. The model rotated 90° around its Z axis. The new session spawned at another location and saw 987 changed pixels there. Both the main-thread and worker pages completed this sequence. In worker mode the probe additionally observed the production worker receive its Welcome and wire envelopes and the page send the verified 602-vertex, 624-triangle shape to the worker. The framebuffer test does not measure the collision response of a walking avatar.

The recorded runs are under `bench/out/agent-roadmap/grenelle-mutable-bollard/page-{main,worker}-verified/`. Each directory contains the three PNGs and a JSON receipt with the server, model, probe and image digests. These runs exercise a page reload while the region stays alive. The separate regional SDK recovery trial covers a region process restart. [Page probe](route/check-bollard-page.mjs) · [Server and browser launcher](../check-bollard-page.py)
