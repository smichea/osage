<!-- SPDX-FileCopyrightText: The osage contributors -->
<!-- SPDX-License-Identifier: CC-BY-SA-4.0 -->

# Opening the courtyard door from a shared visit

The optional courtyard acoustic variant places the visit's single authored door inside the passage. Its `door` role supplies the regional hinge and visible meshes. `frame_yaw_deg` rotates the entire frame about its local Y axis, and an open `paris.door/1` state rotates the leaf inside that frame. Omitting the frame angle keeps the original fixed orientation of historical quay visits. The shared entity is identified by the manifest digest, its stable replicated entity, logical ID, owner and epoch. Sharing the literal `grenelle-door` ID between visits does not identify a physical opening by itself.

The browser trial admits two distinct authenticated clients through their normal route forms to one public region and its durable door journal. The reader stays at the bridge. The writer walks by keyboard from the spawn through the mapped approach to the viewing point at the threshold, then presses the ordinary door button to open and close it. Each client observes each reliable component update. Only the writer receives action receipts.

```sh
built=../osage
bench="$built/bench/out/agent-roadmap"
store="$bench/grenelle-door-acoustics/store"
python3 worlds/ville-paris/check-courtyard-door.py "$built" \
  "$bench/grenelle-bollard-browser-scope/paris-server-shared" \
  "$store/manifests/2c4c9aabe05313b35d36d0e78d081f76a6d88b7a91e949388723e203ae866432.json" \
  "$bench/grenelle-door-acoustics/browser-repeat"
node worlds/ville-paris/visit/route/check-door-frame.mjs "$built"
```

The oracle compares the actual regional transform with the authored hinge, and the four corners of the panel submitted to Three.js with the open and closed acoustic planes. It records the browser image and a same-frame comparison with just the moving leaf hidden, so stationary jambs and the mapped entrance remain visible in both images. The socket state, stable identity, revision, writer pose, mesh and image measurements are saved in `door-states.json`. The initial `EntityEnter` includes a snapshot tick. Subsequent `ComponentChanged` messages carry the revision but no tick. `observed_world_tick` records the client's latest received simulation tick at delivery.

The visitor's proximity is measured by this trial. The door action uses the existing authenticated write rules. The acoustic plane and visible moving leaf do not implement a new obstacle in the regional walking grid. Audio propagation is measured separately by the acoustic replay using the same manifest and state receipt.

On manifest `2c4c9aab…`, the owner was region `courtyard` at epoch 1. The reader's session 1 and writer's session 2 observed entity 1035 at closed revision 0, open revision 1 and closed revision 2. The writer remained 1.887 m horizontally from the centre of the leaf. Removing only the leaf changed 48,044 framebuffer pixels while closed, 10,684 after opening it −90°, and 48,002 after closing again. Both clicks returned OK. The final journal contained exactly the two accepted operations from the writer's incarnation. The three screenshots, paired frames, journal and network receipt are in `bench/out/agent-roadmap/grenelle-door-acoustics/browser-final/`. The SHA-256 of `door-states.json` is `42f388115e924ea3b51be0d8656457e5b987ad62a5af4809142e2146f732e18f`.
